import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import type { Config } from '../config.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { extrairDoDocumento } from '../esocial/extrair.js';
import { importarArquivo } from '../importacao/importador.js';
import { lerXml, texto, type XNode } from '../xml/arvore.js';
import { ehZip, lerZip } from '../xml/zip.js';
import { abrirNavegador, AvisoPortal, executarPortal, type FaseWeb, type PedidoWeb } from './portal-web.js';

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

type EstadoPortal = {
  id: string;
  solicitacaoId: number;
  empresa: string;
  inicio: string;
  fim: string;
  ativo: boolean;
  fase: FaseWeb | 'abrindo' | 'validando' | 'importando' | 'concluido' | 'erro' | 'interrompido';
  mensagem: string;
  importacaoId?: number;
};

export class ImportacaoPortal {
  private atual: EstadoPortal | null = null;
  private controle?: AbortController;
  private navegador?: Browser;
  private tarefa?: Promise<void>;
  constructor(private abrir = abrirNavegador) {}
  get status() {
    return this.atual;
  }

  iniciar(
    arm: Armazenamento,
    cfg: Config,
    pedido: PedidoWeb,
    solicitacaoId: number,
    depois: (id: number) => void | Promise<void>,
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
    };
    this.atual = estado;
    this.controle = new AbortController();
    this.tarefa = this.executar(arm, cfg, pedido, estado, this.controle.signal, depois);
    return estado;
  }
  async parar() {
    if (this.atual?.fase !== 'importando') {
      this.controle?.abort();
      await this.navegador?.close().catch(() => {});
    }
    await this.tarefa;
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
  ) {
    const atualizar = (fase: EstadoPortal['fase'], mensagem: string) => {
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
    const prazo = setTimeout(() => void this.navegador?.close().catch(() => {}), 25 * 60000);
    try {
      // Confirme a solicitação antes de abrir o navegador ou enviar qualquer pedido.
      const existente = arm.db
        .prepare('SELECT id FROM solicitacoes WHERE id=? AND emp_chave=?')
        .get(estado.solicitacaoId, pedido.empresa);
      if (!existente) throw new AvisoPortal('Solicitação local indisponível. Operação interrompida.');
      sinal.throwIfAborted();
      const browser = (this.navegador = await this.abrir());
      sinal.throwIfAborted();
      const dados = await executarPortal(browser, pedido, progresso, sinal, cfg.maxUploadBytes);
      sinal.throwIfAborted();
      atualizar('validando', 'Conferindo o empregador dos XMLs antes de importar.');
      await browser.close();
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
      if (sinal.aborted)
        atualizar('interrompido', 'Consulta local interrompida. Um pedido já enviado ao eSocial continua válido.');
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
