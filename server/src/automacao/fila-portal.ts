/**
 * Lista de blocos para períodos longos: um pedido por vez no portal, na ordem,
 * apenas depois que o usuário confirma a lista. A janela autenticada passa de um
 * bloco para o outro e é fechada ao fim da sequência. A lista fica gravada para
 * retomar o que faltou.
 */
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import type { Armazenamento } from '../db/armazenamento.js';
import type { Bloco } from '../compartilhado/periodo-portal.js';
import type { ImportacaoPortal } from './importacao-portal.js';
import { AvisoPortal } from './portal-web.js';

export const TIPO_TODOS = 'Todos os eventos entregues no período';
const CHAVE = 'portal_fila';

export type BlocoFila = Bloco & {
  estado: 'pendente' | 'executando' | 'concluido' | 'erro' | 'interrompido' | 'pulado';
  solicitacaoId?: number;
  importacaoId?: number;
  mensagem?: string;
};
export type Fila = {
  id: string;
  empresa: string;
  documento: string;
  perfil: string;
  somenteConsulta: boolean;
  criadoEm: string;
  blocos: BlocoFila[];
};
type Depois = (empresa: string, importacaoId: number) => void | Promise<void>;

const resolvido = (b: BlocoFila) => b.estado === 'concluido' || b.estado === 'pulado';

export class FilaPortal {
  private rodando = false;
  private parar = false;
  constructor(
    private portal: ImportacaoPortal,
    private arm: () => Armazenamento,
  ) {}

  get ativa() {
    return this.rodando;
  }

  ler(): Fila | null {
    const fila = this.arm().obterConfig<Fila | null>(CHAVE, null);
    if (!fila) return null;
    if (!this.arm().db.prepare('SELECT 1 FROM empresas WHERE chave=?').get(fila.empresa)) {
      this.arm().salvarConfig(CHAVE, null);
      return null;
    }
    // Um bloco "executando" sem sequência em curso é sobra de um encerramento do sistema.
    if (!this.rodando && fila.blocos.some((b) => b.estado === 'executando')) {
      for (const b of fila.blocos)
        if (b.estado === 'executando') {
          b.estado = 'interrompido';
          b.mensagem = 'O sistema foi encerrado durante este bloco. Continue para consultar o mesmo pedido.';
        }
      this.arm().salvarConfig(CHAVE, fila);
    }
    return fila;
  }

  criar(cfg: Config, dados: Omit<Fila, 'id' | 'criadoEm' | 'blocos'>, blocos: Bloco[], depois: Depois) {
    this.exigirLivre();
    const fila: Fila = {
      ...dados,
      id: randomUUID(),
      criadoEm: new Date().toISOString(),
      blocos: blocos.map((b) => ({ ...b, estado: 'pendente' })),
    };
    this.iniciar(fila, cfg, depois);
    return fila;
  }

  /** `pular` descarta o primeiro bloco não concluído (por exemplo, período sem eventos). */
  continuar(cfg: Config, depois: Depois, pular = false) {
    this.exigirLivre();
    const fila = this.ler();
    if (!fila || fila.blocos.every(resolvido)) throw new AvisoPortal('Não há blocos pendentes para continuar.');
    if (pular) {
      const b = fila.blocos.find((x) => !resolvido(x))!;
      b.estado = 'pulado';
      b.mensagem = 'Bloco pulado por você.';
      this.arm().salvarConfig(CHAVE, fila);
    }
    if (!fila.blocos.every(resolvido)) this.iniciar(fila, cfg, depois);
    return fila;
  }

  /** O bloco atual termina (ou é interrompido à parte); os seguintes não começam. */
  pararSequencia() {
    this.parar = true;
  }

  descartar() {
    if (this.rodando) return this.pararSequencia();
    this.arm().salvarConfig(CHAVE, null);
  }

  private exigirLivre() {
    if (this.rodando || this.portal.status?.ativo) throw new AvisoPortal('Já há uma consulta em andamento.');
  }

  private iniciar(fila: Fila, cfg: Config, depois: Depois) {
    this.rodando = true;
    this.parar = false;
    // Até o primeiro "await", tudo roda já: a consulta do 1º bloco sai na resposta da rota.
    void this.rodar(fila, cfg, depois)
      .catch(() => {
        // Banco fechado ou registro removido no meio: a lista gravada permite continuar depois.
      })
      .finally(async () => {
        await this.portal.encerrarJanela();
        this.rodando = false;
      });
  }

  private async rodar(fila: Fila, cfg: Config, depois: Depois) {
    const arm = this.arm();
    arm.salvarConfig(CHAVE, fila);
    for (const bloco of fila.blocos) {
      if (resolvido(bloco)) continue;
      if (this.parar || !arm.db.open) break;
      const { id, status } = this.solicitacaoDoBloco(fila, bloco);
      bloco.solicitacaoId = id;
      if (status === 'importado') {
        bloco.estado = 'concluido';
        bloco.mensagem = 'Este período já tinha sido importado.';
        arm.salvarConfig(CHAVE, fila);
        continue;
      }
      bloco.estado = 'executando';
      bloco.mensagem = undefined;
      arm.salvarConfig(CHAVE, fila);
      this.portal.iniciar(
        arm,
        cfg,
        {
          empresa: fila.empresa,
          documento: fila.documento,
          perfil: fila.perfil,
          inicio: bloco.inicio,
          fim: bloco.fim,
          // Depois de um envio (mesmo incerto) só consultamos: nunca repetir o pedido.
          somenteConsulta: fila.somenteConsulta || ['a_confirmar', 'solicitado', 'disponivel', 'baixado'].includes(status),
        },
        id,
        (importacaoId) => depois(fila.empresa, importacaoId),
        { sequencia: true, manterJanela: fila.blocos.some((b) => b !== bloco && !resolvido(b)) },
      );
      const r = await this.portal.aguardar();
      bloco.estado = r?.fase === 'concluido' ? 'concluido' : r?.fase === 'interrompido' ? 'interrompido' : 'erro';
      bloco.mensagem = r?.mensagem;
      bloco.importacaoId = r?.importacaoId;
      if (!arm.db.open) break;
      arm.salvarConfig(CHAVE, fila);
      if (bloco.estado !== 'concluido') break;
    }
  }

  private solicitacaoDoBloco(fila: Fila, bloco: BlocoFila): { id: number; status: string } {
    const db = this.arm().db;
    const aberta = (s?: { id: number; status: string }) => (s && !['cancelado', 'expirado'].includes(s.status) ? s : undefined);
    const anterior =
      aberta(
        db.prepare('SELECT id, status FROM solicitacoes WHERE id=? AND emp_chave=?').get(bloco.solicitacaoId ?? 0, fila.empresa) as
          | { id: number; status: string }
          | undefined,
      ) ??
      (db
        .prepare(
          `SELECT id, status FROM solicitacoes WHERE emp_chave=? AND documento_confirmado=? AND tipo_solicitacao=?
           AND periodo_inicio=? AND periodo_fim=? AND status IN ('a_confirmar','solicitado','disponivel') ORDER BY id DESC LIMIT 1`,
        )
        .get(fila.empresa, fila.documento, TIPO_TODOS, bloco.inicio, bloco.fim) as { id: number; status: string } | undefined);
    if (anterior) return anterior;
    const agora = new Date().toISOString();
    const id = Number(
      db
        .prepare(
          `INSERT INTO solicitacoes (emp_chave, documento_confirmado, perfil, tipo_solicitacao, periodo_inicio, periodo_fim, status, confirmado_em, atualizado_em)
           VALUES (?, ?, ?, ?, ?, ?, 'aguardando_portal', ?, ?)`,
        )
        .run(fila.empresa, fila.documento, fila.perfil, TIPO_TODOS, bloco.inicio, bloco.fim, fila.criadoEm, agora).lastInsertRowid,
    );
    this.arm().auditar('solicitacao_registrada', `id=${id}`);
    return { id, status: 'aguardando_portal' };
  }
}
