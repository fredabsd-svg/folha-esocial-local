import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import type { Config } from '../config.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { extrairDoDocumento } from '../esocial/extrair.js';
import { importarArquivo } from '../importacao/importador.js';
import { lerXml } from '../xml/arvore.js';
import { ehZip, lerZip } from '../xml/zip.js';
import { abrirNavegador, AvisoPortal, executarPortal, type FaseWeb, type PedidoWeb } from './portal-web.js';

export async function validarPacote(dados: Buffer, cfg: Config, empresa: string, sinal: AbortSignal) {
  if (dados.length > cfg.maxUploadBytes || !ehZip(dados))
    throw new AvisoPortal('O portal não retornou um ZIP válido dentro do limite de tamanho.');
  let total = 0;
  for await (const item of lerZip(dados, cfg.limitesZip)) {
    sinal.throwIfAborted();
    if (item.erro !== undefined) {
      if (item.erro.startsWith('Ignorado')) continue;
      throw new AvisoPortal('O pacote contém uma entrada inválida. Verifique o download manualmente.');
    }
    const { eventos, recibos } = extrairDoDocumento(lerXml(item.dados, cfg.limitesXml));
    if (
      !eventos.length ||
      eventos.some((e) => e.empChave !== empresa || e.tpAmb === '2') ||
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

  iniciar(arm: Armazenamento, cfg: Config, pedido: PedidoWeb, solicitacaoId: number, depois: (id: number) => void) {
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
    depois: (id: number) => void,
  ) {
    const atualizar = (fase: EstadoPortal['fase'], mensagem: string) => {
      estado.fase = fase;
      estado.mensagem = mensagem;
    };
    const status = (valor: string) => {
      const r = arm.db
        .prepare('UPDATE solicitacoes SET status=?, atualizado_em=? WHERE id=? AND emp_chave=?')
        .run(valor, new Date().toISOString(), estado.solicitacaoId, pedido.empresa);
      if (!r.changes) throw new AvisoPortal('Solicitação local indisponível. Operação interrompida.');
    };
    const progresso = (fase: FaseWeb, mensagem: string) => {
      sinal.throwIfAborted();
      atualizar(fase, mensagem);
      if (fase === 'aguardando') status('solicitado');
      if (fase === 'baixando') status('disponivel');
    };
    const prazo = setTimeout(() => void this.navegador?.close().catch(() => {}), 25 * 60000);
    try {
      const browser = (this.navegador = await this.abrir());
      sinal.throwIfAborted();
      const dados = await executarPortal(browser, pedido, progresso, sinal, cfg.maxUploadBytes);
      sinal.throwIfAborted();
      atualizar('validando', 'Conferindo o empregador dos XMLs antes de importar.');
      await browser.close();
      await validarPacote(dados, cfg, pedido.empresa, sinal);
      sinal.throwIfAborted();
      status('baixado');
      atualizar('importando', 'Importando os eventos e conciliando duplicidades.');
      const r = await importarArquivo(arm, cfg, {
        nomeArquivo: 'esocial-' + pedido.inicio + '-' + pedido.fim + '.zip',
        dados,
        origem: 'portal_esocial',
        solicitacaoId: estado.solicitacaoId,
      });
      estado.importacaoId = r.importacaoId;
      depois(r.importacaoId);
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
      if (arm.db.open) arm.auditar('portal_esocial', 'id=' + estado.solicitacaoId + ' fase=' + estado.fase);
    }
  }
}
