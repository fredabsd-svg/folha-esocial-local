import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import type { Config } from '../config.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { extrairDoDocumento } from '../esocial/extrair.js';
import { importarArquivo } from '../importacao/importador.js';
import { lerXml, texto, type XNode } from '../xml/arvore.js';
import { ehZip, lerZip } from '../xml/zip.js';
import {
  abrirNavegador,
  AvisoPortal,
  executarPortal,
  type FaseWeb,
  type PedidoWeb,
  type SessaoPortal,
} from './portal-web.js';

export async function validarPacote(dados: Buffer, cfg: Config, empresa: string, sinal: AbortSignal) {
  sinal.throwIfAborted();
  if (dados.length > cfg.maxUploadBytes || !ehZip(dados))
    throw new AvisoPortal('O portal não retornou um ZIP válido dentro do limite de tamanho.');
  let total = 0;
  for await (const item of lerZip(dados, cfg.limitesZip)) {
    sinal.throwIfAborted();
    if (item.erro !== undefined) {
      if (item.erro.startsWith('Ignorado')) continue;
      throw new AvisoPortal('O pacote contém uma entrada inválida. Verifique o download manualmente.');
    }
    const raiz = lerXml(item.dados, cfg.limitesXml);
    const { eventos, recibos } = extrairDoDocumento(raiz);
    // Totalizadores incluídos em um retorno podem omitir tpAmb. Exija o
    // recibo do evento de produção no mesmo retorno e a referência a ele.
    const totaisVerificados = new Set<string>();
    const haTotalSemAmbiente = eventos.some((e) => !e.tpAmb && e.origem === 'totalizador_no_recibo');
    const visitar = (no: XNode) => {
      if (no.n === 'retornoEvento') {
        const ambiente = texto(no, 'recepcao/tpAmb');
        if (ambiente && ambiente !== '1')
          throw new AvisoPortal('Recibo de outro ambiente. Importação automática bloqueada.');
      }
      if (no.n === 'retornoProcessamentoDownload' && haTotalSemAmbiente) {
        const contexto = extrairDoDocumento(no);
        const pais = contexto.eventos.filter((e) => e.origem === 'evento');
        if (pais.length === 1 && pais[0].empChave === empresa && pais[0].tpAmb === '1') {
          const recibosPai = contexto.recibos.filter(
            (r) => r.eventoId === pais[0].eventoId && (!r.empChave || r.empChave === empresa),
          );
          for (const e of contexto.eventos) {
            if (
              e.origem === 'totalizador_no_recibo' &&
              e.tipo.startsWith('S-50') &&
              !e.tpAmb &&
              e.empChave === empresa &&
              e.nrRecArqBase &&
              recibosPai.some((r) => r.nrRecibo === e.nrRecArqBase)
            )
              totaisVerificados.add(e.eventoId + ':' + e.hash);
          }
        }
      }
      for (const filho of no.c ?? []) visitar(filho);
    };
    visitar(raiz);
    if (
      !eventos.length ||
      eventos.some(
        (e) => e.empChave !== empresa || (e.tpAmb !== '1' && !totaisVerificados.has(e.eventoId + ':' + e.hash)),
      ) ||
      recibos.some((r) => (r.empChave && r.empChave !== empresa) || !eventos.some((e) => e.eventoId === r.eventoId))
    ) {
      throw new AvisoPortal(
        'O ZIP contém XML sem evento, de outra empresa ou de outro ambiente. Importação automática bloqueada.',
      );
    }
    total += eventos.length;
  }
  if (!total) throw new AvisoPortal('Nenhum evento identificado no pacote recebido.');
}

export type EstadoPortal = {
  id: string;
  solicitacaoId: number;
  empresa: string;
  inicio: string;
  fim: string;
  ativo: boolean;
  fase: FaseWeb | 'abrindo' | 'validando' | 'importando' | 'concluido' | 'erro' | 'interrompido';
  mensagem: string;
  importacaoId?: number;
  iniciadoEm?: string;
  faseDesde?: string;
  terminadoEm?: string;
  /** Etapa em que a consulta parou, quando não concluiu. */
  faseFalha?: EstadoPortal['fase'];
  jaAguardou?: boolean;
  diagnostico?: string;
};

export const PRAZO_CONSULTA_MS = 25 * 60_000;
const CHAVE_DIAGNOSTICOS = 'portal_diagnosticos';
const CHAVE_EM_ANDAMENTO = 'portal_em_andamento';

export function lerDiagnosticos(arm: Armazenamento): Record<string, string> {
  return arm.obterConfig<Record<string, string>>(CHAVE_DIAGNOSTICOS, {});
}
function gravarDiagnostico(arm: Armazenamento, id: number, texto?: string) {
  const todos = lerDiagnosticos(arm);
  if (texto) todos[id] = texto;
  else if (todos[id]) delete todos[id];
  else return;
  arm.salvarConfig(CHAVE_DIAGNOSTICOS, Object.fromEntries(Object.entries(todos).slice(-30)));
}

// Os detalhes vêm do módulo do portal; CPF, CNPJ e sequências longas saem por precaução.
const semDocumentos = (s: string) =>
  s.replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\d{11,}/g, '[omitido]');

function montarDiagnostico(estado: EstadoPortal, erro: unknown) {
  const bruto = (erro as { diagnostico?: unknown } | null)?.diagnostico;
  const detalhes = typeof bruto === 'string' ? bruto : bruto ? JSON.stringify(bruto) : '';
  return [
    'Folha eSocial Local: diagnóstico da busca no portal',
    'Quando: ' + new Date().toISOString(),
    'Pedido local: ' + estado.solicitacaoId,
    'Período de entrega: ' + estado.inicio + ' a ' + estado.fim,
    'Etapa em que parou: ' + (estado.faseFalha ?? estado.fase),
    'Mensagem: ' + estado.mensagem,
    ...(erro instanceof Error && !(erro instanceof AvisoPortal) ? ['Tipo do erro: ' + erro.name] : []),
    ...(detalhes ? ['Detalhes: ' + semDocumentos(detalhes).slice(0, 4000)] : []),
  ].join('\n');
}

/**
 * A consulta vive só na memória. Se o sistema foi encerrado no meio dela, a marca
 * gravada no início permite explicar no histórico o que aconteceu.
 */
export function recuperarConsultaEncerrada(arm: Armazenamento) {
  const marca = arm.obterConfig<{ solicitacaoId: number; inicio: string; fim: string } | null>(CHAVE_EM_ANDAMENTO, null);
  if (!marca) return;
  gravarDiagnostico(
    arm,
    marca.solicitacaoId,
    'Folha eSocial Local: diagnóstico da busca no portal\nPedido local: ' +
      marca.solicitacaoId +
      '\nPeríodo de entrega: ' +
      marca.inicio +
      ' a ' +
      marca.fim +
      '\nMensagem: O sistema foi encerrado durante a consulta. Use Retomar; um pedido já enviado ao eSocial continua válido.',
  );
  arm.salvarConfig(CHAVE_EM_ANDAMENTO, null);
}

type OpcoesSequencia = {
  /** Consulta de uma lista de blocos: pode usar a janela deixada pelo bloco anterior. */
  sequencia?: boolean;
  /** Há outro bloco depois: não fechar o navegador se este baixar e importar. */
  manterJanela?: boolean;
};

export class ImportacaoPortal {
  private atual: EstadoPortal | null = null;
  private controle?: AbortController;
  private navegador?: Browser;
  private tarefa?: Promise<void>;
  private reserva?: { navegador: Browser; sessao: SessaoPortal; empresa: string };
  constructor(private abrir = abrirNavegador) {}
  get status() {
    return this.atual;
  }
  /** Resolve quando a consulta iniciada por último terminar. */
  async aguardar() {
    const estado = this.atual;
    await this.tarefa;
    return estado;
  }

  iniciar(
    arm: Armazenamento,
    cfg: Config,
    pedido: PedidoWeb,
    solicitacaoId: number,
    depois: (id: number) => void | Promise<void>,
    opcoes: OpcoesSequencia = {},
  ) {
    if (this.atual?.ativo) throw new AvisoPortal('Já há uma consulta em andamento.');
    const estado: EstadoPortal = {
      id: randomUUID(),
      solicitacaoId,
      empresa: pedido.empresa,
      inicio: pedido.inicio,
      fim: pedido.fim,
      ativo: true,
      fase: 'abrindo',
      mensagem: 'Abrindo uma janela exclusiva para o eSocial…',
      iniciadoEm: new Date().toISOString(),
      faseDesde: new Date().toISOString(),
    };
    recuperarConsultaEncerrada(arm);
    arm.salvarConfig(CHAVE_EM_ANDAMENTO, { solicitacaoId, inicio: pedido.inicio, fim: pedido.fim });
    this.atual = estado;
    this.controle = new AbortController();
    this.tarefa = this.executar(arm, cfg, pedido, estado, this.controle.signal, depois, opcoes);
    return estado;
  }
  async parar() {
    if (this.atual?.fase !== 'importando') {
      this.controle?.abort();
      await this.navegador?.close().catch(() => {});
    }
    await this.tarefa;
    await this.encerrarJanela();
  }
  /** Fecha a janela guardada entre os blocos de uma lista. */
  async encerrarJanela() {
    const reserva = this.reserva;
    this.reserva = undefined;
    await reserva?.navegador.close().catch(() => {});
  }
  limpar() {
    if (!this.atual?.ativo) this.atual = null;
  }
  private async executar(
    arm: Armazenamento,
    cfg: Config,
    pedido: PedidoWeb,
    estado: EstadoPortal,
    sinal: AbortSignal,
    depois: (id: number) => void | Promise<void>,
    opcoes: OpcoesSequencia,
  ) {
    const atualizar = (fase: EstadoPortal['fase'], mensagem: string) => {
      if (fase === 'erro' || fase === 'interrompido') estado.faseFalha = estado.fase;
      else if (fase !== estado.fase) estado.faseDesde = new Date().toISOString();
      if (fase === 'aguardando') estado.jaAguardou = true;
      estado.fase = fase;
      estado.mensagem = mensagem;
    };
    const status = (valor: string) => {
      const r = arm.db
        .prepare(
          `UPDATE solicitacoes SET status = CASE
          WHEN status IN ('disponivel', 'baixado', 'importado') AND ? = 'solicitado' THEN status
          WHEN status IN ('baixado', 'importado') AND ? = 'disponivel' THEN status
          ELSE ? END, atualizado_em=? WHERE id=? AND emp_chave=?`,
        )
        .run(valor, valor, valor, new Date().toISOString(), estado.solicitacaoId, pedido.empresa);
      if (!r.changes) throw new AvisoPortal('Solicitação local indisponível. Operação interrompida.');
    };
    const progresso = (fase: FaseWeb, mensagem: string) => {
      sinal.throwIfAborted();
      atualizar(fase, mensagem);
      // Marcar antes do clique evita repetir o envio se a sessão cair sem resposta.
      if (fase === 'solicitando') status('a_confirmar');
      if (fase === 'aguardando') status('solicitado');
      if (fase === 'baixando') status('disponivel');
    };
    let prazoEsgotado = false;
    let falha: unknown;
    const prazo = setTimeout(() => {
      // Depois do download a janela já não é necessária; o prazo não interrompe a gravação.
      if (estado.fase === 'validando' || estado.fase === 'importando') return;
      prazoEsgotado = true;
      void this.navegador?.close().catch(() => {});
    }, PRAZO_CONSULTA_MS);
    try {
      // Confirme a solicitação antes de abrir o navegador ou enviar qualquer pedido.
      const existente = arm.db
        .prepare('SELECT id FROM solicitacoes WHERE id=? AND emp_chave=?')
        .get(estado.solicitacaoId, pedido.empresa);
      if (!existente) throw new AvisoPortal('Solicitação local indisponível. Operação interrompida.');
      sinal.throwIfAborted();
      let reserva = opcoes.sequencia ? this.reserva : undefined;
      if (reserva && (reserva.empresa !== pedido.empresa || !reserva.navegador.isConnected())) {
        await this.encerrarJanela();
        reserva = undefined;
      }
      if (reserva) this.reserva = undefined;
      const browser = (this.navegador = reserva?.navegador ?? (await this.abrir()));
      sinal.throwIfAborted();
      let sessao: SessaoPortal | undefined;
      const dados = await executarPortal(browser, pedido, progresso, sinal, cfg.maxUploadBytes, {
        sessao: reserva?.sessao,
        guardarSessao: opcoes.manterJanela ? (s) => (sessao = s) : undefined,
      });
      sinal.throwIfAborted();
      atualizar('validando', 'Conferindo o empregador dos XMLs antes de importar.');
      if (!sessao) await browser.close();
      await validarPacote(dados, cfg, pedido.empresa, sinal);
      sinal.throwIfAborted();
      // O ZIP ainda está somente em memória; mantenha a disponibilidade do portal
      // até o importador persistir o original e concluir a importação.
      atualizar('importando', 'Importando os eventos e conciliando duplicidades.');
      const r = await importarArquivo(arm, cfg, {
        nomeArquivo: 'esocial-' + pedido.inicio + '-' + pedido.fim + '.zip',
        dados,
        origem: 'portal_esocial',
        solicitacaoId: estado.solicitacaoId,
      });
      estado.importacaoId = r.importacaoId;
      if (sessao) {
        // Passa para a reserva: o encerramento desta consulta não fecha a janela.
        this.reserva = { navegador: browser, sessao, empresa: pedido.empresa };
        this.navegador = undefined;
      }
      try {
        await depois(r.importacaoId);
      } catch {
        throw new AvisoPortal(
          'Importação registrada. Falha na atualização das conferências. Abra a importação antes de repetir a busca.',
        );
      }
      if (r.status !== 'concluida' || r.eventos.conflitos) {
        atualizar('erro', 'A importação requer conferência. Abra os detalhes para revisar erros ou conflitos.');
      } else {
        atualizar(
          'concluido',
          r.arquivos.lidos + ' XMLs lidos. ' + r.eventos.novos + ' eventos novos e ' + r.eventos.repetidos + ' repetidos.',
        );
      }
    } catch (e) {
      falha = e;
      if (sinal.aborted)
        atualizar('interrompido', 'Consulta local interrompida. Um pedido já enviado ao eSocial continua válido.');
      else if (prazoEsgotado)
        atualizar(
          'erro',
          'A consulta passou de 25 minutos e a janela foi fechada. Retome mais tarde sem enviar outro pedido.',
        );
      else if (e instanceof Error && e.name === 'AbortError')
        atualizar('erro', 'A janela do eSocial foi fechada durante a espera. Use Retomar para consultar o mesmo pedido.');
      else
        atualizar(
          'erro',
          e instanceof AvisoPortal
            ? e.message
            : 'Não foi possível concluir a etapa. Verifique o acesso ao Web Geral e consulte pedidos existentes antes de tentar de novo.',
        );
    } finally {
      clearTimeout(prazo);
      await this.navegador?.close().catch(() => {});
      this.navegador = undefined;
      estado.terminadoEm = new Date().toISOString();
      try {
        if (arm.db.open) {
          if (estado.fase !== 'concluido') estado.diagnostico = montarDiagnostico(estado, falha);
          gravarDiagnostico(arm, estado.solicitacaoId, estado.diagnostico);
          arm.salvarConfig(CHAVE_EM_ANDAMENTO, null);
        }
      } catch {
        // O diagnóstico é apoio; a consulta termina de qualquer forma.
      }
      estado.ativo = false;
      // Auditoria não deve deixar uma rejeição assíncrona sem tratamento.
      try {
        if (arm.db.open) arm.auditar('portal_esocial', 'id=' + estado.solicitacaoId + ' fase=' + estado.fase);
      } catch {
        // O resultado da consulta já está definido.
      }
    }
  }
}
