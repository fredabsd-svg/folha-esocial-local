/**
 * Acesso aos eventos ativos de um empregador e construção de valores com
 * origem rastreável (Val).
 */
import type { Formato, RefCalculo, Val } from '../compartilhado/tipos.js';
import type { DB } from '../db/armazenamento.js';
import { carimboDoId } from '../esocial/extrair.js';
import { ctx, type Ctx, type XNode } from '../xml/arvore.js';

export interface EvCarregado {
  pk: number;
  eventoId: string;
  tipo: string;
  tag: string;
  recibo?: string;
  dhProcessamento?: string;
  arquivo?: string;
  importacaoId?: number;
  perApur?: string;
  cpf?: string;
  matricula?: string;
  dataRef?: string;
  indApuracao?: string;
  operacao?: string;
  nrRecArqBase?: string;
  ordem: string;
  raiz: Ctx;
}

interface LinhaEvento {
  id: number;
  evento_id: string;
  tipo: string;
  tag: string;
  per_apur: string | null;
  cpf: string | null;
  matricula: string | null;
  data_ref: string | null;
  ind_apuracao: string | null;
  operacao: string | null;
  nr_rec_arq_base: string | null;
  arvore_json: string;
  nr_recibo: string | null;
  dh_processamento: string | null;
  arquivo: string | null;
  importacao_id: number | null;
}

export interface Complemento {
  id: number;
  escopo: string;
  referencia: string;
  campo: string;
  valor: string;
  origem: string;
  informado_em: string;
}

export interface LinhaRubricaRecibo {
  evento_id: string;
  tipo_evento: string | null;
  nr_recibo_evento: string | null;
  arquivo: string | null;
  per_apur: string | null;
  nat_rubr: string | null;
  tp_rubr: string | null;
  inc_cp: string | null;
  inc_irrf: string | null;
  inc_fgts: string | null;
}

export class Dados {
  private cache = new Map<string, EvCarregado[]>();
  private cachePeriodo = new Map<string, EvCarregado[]>();
  private cacheTrab = new Map<string, EvCarregado[]>();
  private cachePorTipoPer = new Map<string, Map<string, EvCarregado[]>>();
  private cachePorTipoCpf = new Map<string, Map<string, EvCarregado[]>>();
  private origensArquivo = new Map<number, { arquivo?: string; importacaoId?: number }>();
  private complementosMap: Map<string, Complemento> | null = null;
  private rubRecibo: Map<string, LinhaRubricaRecibo[]> | null = null;
  private memos = new Map<string, unknown>();

  /** Cacheia um resultado derivado pelo tempo de vida desta instância de Dados. */
  memo<T>(chave: string, fn: () => T): T {
    if (this.memos.has(chave)) return this.memos.get(chave) as T;
    const v = fn();
    this.memos.set(chave, v);
    return v;
  }

  private resolverOrigens(pks: number[]): void {
    const faltantes: number[] = [];
    const vistos = new Set<number>();
    for (const pk of pks) {
      if (this.origensArquivo.has(pk) || vistos.has(pk)) continue;
      vistos.add(pk);
      faltantes.push(pk);
    }
    if (!faltantes.length) return;
    for (let i = 0; i < faltantes.length; i += 500) {
      const lote = faltantes.slice(i, i + 500);
      const placeholders = lote.map(() => '?').join(',');
      const rows = this.db
        .prepare(
          `SELECT o.evento_pk, o.importacao_id, i.nome_arquivo || ' › ' || a.caminho AS arquivo
             FROM ocorrencias o
             JOIN arquivos_xml a ON a.id = o.arquivo_xml_id
             JOIN importacoes i ON i.id = o.importacao_id
            WHERE o.evento_pk IN (${placeholders})
            ORDER BY o.evento_pk, o.importacao_id, o.arquivo_xml_id`,
        )
        .all(...lote) as Array<{ evento_pk: number; importacao_id: number; arquivo: string }>;
      for (const r of rows) {
        if (!this.origensArquivo.has(r.evento_pk)) {
          this.origensArquivo.set(r.evento_pk, { arquivo: r.arquivo, importacaoId: r.importacao_id });
        }
      }
      for (const pk of lote) {
        if (!this.origensArquivo.has(pk)) this.origensArquivo.set(pk, {});
      }
    }
  }

  /** Rubricas informadas nos recibos do eSocial (usadas quando falta o S-1010). */
  rubricasDoRecibo(codRubr: string, ideTabRubr: string): LinhaRubricaRecibo[] {
    if (!this.rubRecibo) {
      const linhas = this.db
        .prepare(
          `SELECT rr.cod_rubr, rr.ide_tab_rubr, rr.evento_id, rr.nr_recibo_evento, rr.per_apur, rr.nat_rubr, rr.tp_rubr,
                  rr.inc_cp, rr.inc_irrf, rr.inc_fgts, e.tipo AS tipo_evento, e.id AS evento_pk
             FROM rubricas_recibo rr JOIN eventos e ON e.evento_id = rr.evento_id
            WHERE rr.emp_chave = ? AND e.situacao = 'ativo'`,
        )
        .all(this.empChave) as Array<Omit<LinhaRubricaRecibo, 'arquivo'> & { cod_rubr: string; ide_tab_rubr: string; evento_pk: number }>;
      this.resolverOrigens(linhas.map((l) => l.evento_pk));
      this.rubRecibo = new Map();
      for (const l of linhas) {
        const k = `${l.cod_rubr}|${l.ide_tab_rubr}`;
        if (!this.rubRecibo.has(k)) this.rubRecibo.set(k, []);
        this.rubRecibo.get(k)!.push({
          evento_id: l.evento_id,
          tipo_evento: l.tipo_evento,
          nr_recibo_evento: l.nr_recibo_evento,
          arquivo: this.origensArquivo.get(l.evento_pk)?.arquivo ?? null,
          per_apur: l.per_apur,
          nat_rubr: l.nat_rubr,
          tp_rubr: l.tp_rubr,
          inc_cp: l.inc_cp,
          inc_irrf: l.inc_irrf,
          inc_fgts: l.inc_fgts,
        });
      }
    }
    return this.rubRecibo.get(`${codRubr}|${ideTabRubr}`) ?? [];
  }

  /** Quantas rubricas distintas foram lidas dos recibos. */
  qtdRubricasDoRecibo(): number {
    this.rubricasDoRecibo('', '');
    return this.rubRecibo!.size;
  }

  constructor(
    readonly db: DB,
    readonly empChave: string,
  ) {}

  private carregarSql(whereExtra: string, params: unknown[]): EvCarregado[] {
    const linhas = this.db
      .prepare(
        `SELECT e.id, e.evento_id, e.tipo, e.tag, e.per_apur, e.cpf, e.matricula, e.data_ref, e.ind_apuracao,
                e.operacao, e.nr_rec_arq_base, e.arvore_json, r.nr_recibo, r.dh_processamento,
                e.primeira_importacao_id AS importacao_id, NULL AS arquivo
           FROM eventos e LEFT JOIN recibos r ON r.evento_id = e.evento_id
          WHERE e.emp_chave = ? AND e.situacao = 'ativo' ${whereExtra}`,
      )
      .all(this.empChave, ...params) as LinhaEvento[];
    if (linhas.length) this.resolverOrigens(linhas.map((l) => l.id));
    const evs = linhas.map((l) => this.converter(l));
    evs.sort((a, b) => a.ordem.localeCompare(b.ordem));
    return evs;
  }

  private carregar(tipo: string): EvCarregado[] {
    const c = this.cache.get(tipo);
    if (c) return c;
    const evs = this.carregarSql('AND e.tipo = ?', [tipo]);
    this.cache.set(tipo, evs);
    return evs;
  }

  private converter(l: LinhaEvento): EvCarregado {
    const arvore = JSON.parse(l.arvore_json) as XNode;
    const dh = l.dh_processamento ? l.dh_processamento.replace(/\D/g, '').padEnd(19, '0').slice(0, 19) : '';
    const carimbo = carimboDoId(l.evento_id);
    const orig = this.origensArquivo.get(l.id);
    return {
      pk: l.id,
      eventoId: l.evento_id,
      tipo: l.tipo,
      tag: l.tag,
      recibo: l.nr_recibo ?? undefined,
      dhProcessamento: l.dh_processamento ?? undefined,
      arquivo: orig?.arquivo ?? l.arquivo ?? undefined,
      importacaoId: orig?.importacaoId ?? l.importacao_id ?? undefined,
      perApur: l.per_apur ?? undefined,
      cpf: l.cpf ?? undefined,
      matricula: l.matricula ?? undefined,
      dataRef: l.data_ref ?? undefined,
      indApuracao: l.ind_apuracao ?? undefined,
      operacao: l.operacao ?? undefined,
      nrRecArqBase: l.nr_rec_arq_base ?? undefined,
      ordem: `${dh || carimbo || '0'.repeat(19)}|${carimbo}|${String(l.id).padStart(12, '0')}`,
      raiz: ctx(arvore, arvore.n),
    };
  }

  /** Eventos ativos do tipo, em ordem cronológica. */
  todos(tipo: string): EvCarregado[] {
    return this.carregar(tipo);
  }

  doPeriodo(tipo: string, perApur: string, indApuracao?: string): EvCarregado[] {
    let base: EvCarregado[];
    if (this.cache.has(tipo)) {
      let idx = this.cachePorTipoPer.get(tipo);
      if (!idx) {
        idx = new Map();
        for (const e of this.cache.get(tipo)!) {
          if (!e.perApur) continue;
          let l = idx.get(e.perApur);
          if (!l) idx.set(e.perApur, (l = []));
          l.push(e);
        }
        this.cachePorTipoPer.set(tipo, idx);
      }
      base = idx.get(perApur) ?? [];
    } else {
      const k = `${tipo}|${perApur}`;
      const c = this.cachePeriodo.get(k);
      if (c) base = c;
      else {
        base = this.carregarSql('AND e.tipo = ? AND e.per_apur = ?', [tipo, perApur]);
        this.cachePeriodo.set(k, base);
      }
    }
    return indApuracao === undefined ? base : base.filter((e) => (e.indApuracao ?? '1') === indApuracao);
  }

  doTrabalhador(tipo: string, cpf: string): EvCarregado[] {
    if (this.cache.has(tipo)) {
      let idx = this.cachePorTipoCpf.get(tipo);
      if (!idx) {
        idx = new Map();
        for (const e of this.cache.get(tipo)!) {
          if (!e.cpf) continue;
          let l = idx.get(e.cpf);
          if (!l) idx.set(e.cpf, (l = []));
          l.push(e);
        }
        this.cachePorTipoCpf.set(tipo, idx);
      }
      return idx.get(cpf) ?? [];
    }
    const k = `${tipo}|${cpf}`;
    const c = this.cacheTrab.get(k);
    if (c) return c;
    const evs = this.carregarSql('AND e.tipo = ? AND e.cpf = ?', [tipo, cpf]);
    this.cacheTrab.set(k, evs);
    return evs;
  }

  competencias(): string[] {
    const r = this.db
      .prepare(
        `SELECT DISTINCT c AS per_apur FROM (
           SELECT per_apur AS c FROM eventos WHERE emp_chave = ? AND situacao = 'ativo'
              AND tipo IN ('S-1200','S-1299','S-5001','S-5003') AND per_apur IS NOT NULL
           UNION
           SELECT substr(data_ref, 1, 7) FROM eventos WHERE emp_chave = ? AND situacao = 'ativo'
              AND tipo IN ('S-2299','S-2399') AND data_ref IS NOT NULL
         ) ORDER BY c DESC`,
      )
      .all(this.empChave, this.empChave) as Array<{ per_apur: string }>;
    return r.map((x) => x.per_apur);
  }

  // ---------------------------------------------------------- complementos
  private carregarComplementos(): Map<string, Complemento> {
    if (!this.complementosMap) {
      const lista = this.db
        .prepare(
          `SELECT id, escopo, referencia, campo, valor, origem, informado_em FROM complementos
            WHERE emp_chave = ? AND ativo = 1 ORDER BY id DESC`,
        )
        .all(this.empChave) as Complemento[];
      const mapa = new Map<string, Complemento>();
      for (const c of lista) {
        const k = `${c.escopo}|${c.referencia}|${c.campo}`;
        if (!mapa.has(k)) mapa.set(k, c);
      }
      this.complementosMap = mapa;
    }
    return this.complementosMap;
  }

  complemento(escopo: string, referencia: string, campo: string): Complemento | undefined {
    return this.carregarComplementos().get(`${escopo}|${referencia}|${campo}`);
  }

  empresaCadastro(): { razao_social: string | null; documento_completo: string | null; nome_fantasia: string | null } | undefined {
    return this.db
      .prepare('SELECT razao_social, documento_completo, nome_fantasia FROM empresas WHERE chave = ?')
      .get(this.empChave) as { razao_social: string | null; documento_completo: string | null; nome_fantasia: string | null } | undefined;
  }
}

// ------------------------------------------------------------------ Val
const NUMERICOS: Formato[] = ['moeda', 'numero', 'quantidade', 'percentual'];

export function converter(bruto: string, f?: Formato): string | number {
  if (f && NUMERICOS.includes(f)) {
    const n = Number(bruto.replace(',', '.'));
    return Number.isFinite(n) ? n : bruto;
  }
  if (f === 'inteiro') {
    const n = parseInt(bruto, 10);
    return Number.isFinite(n) ? n : bruto;
  }
  return bruto;
}

/** Valor vindo do XML (ou ausente, se o campo não existir). */
export function vx(ev: EvCarregado | undefined, c: Ctx | undefined, f?: Formato, obsAusente?: string): Val {
  if (!ev) return va(obsAusente ?? 'Evento não encontrado nos arquivos importados', f);
  if (!c || c.no.t === undefined) {
    return va(obsAusente ?? `Campo não informado no ${ev.tipo} (${ev.eventoId})`, f);
  }
  return {
    v: converter(c.no.t, f),
    o: 'xml',
    f,
    x: {
      arquivo: ev.arquivo,
      importacaoId: ev.importacaoId,
      tipoEvento: ev.tipo,
      eventoId: ev.eventoId,
      recibo: ev.recibo,
      campo: c.caminho,
    },
  };
}

export function va(obs: string, f?: Formato, comp?: Val['comp']): Val {
  return { v: null, o: 'ausente', f, obs, comp };
}

export function vc(valor: number | string | null, ref: RefCalculo, f?: Formato): Val {
  if (valor === null) {
    return {
      v: null,
      o: 'ausente',
      f,
      c: ref,
      obs: `Não calculado: ${juntarMotivos(ref.incompleto) || 'dados insuficientes'}`,
    };
  }
  return { v: valor, o: 'calculado', f, c: ref };
}

export function vm(comp: Complemento, f?: Formato): Val {
  return {
    v: converter(comp.valor, f),
    o: 'complementado',
    f,
    m: { complementoId: comp.id, origem: comp.origem, informadoEm: comp.informado_em },
  };
}

/** Valor do XML; se ausente, tenta complemento; se não houver, ausente complementável. */
export function vxOuComp(
  d: Dados,
  ev: EvCarregado | undefined,
  c: Ctx | undefined,
  comp: { escopo: string; referencia: string; campo: string; rotulo: string },
  f?: Formato,
  obsAusente?: string,
): Val {
  const x = vx(ev, c, f, obsAusente);
  if (x.o === 'xml') return x;
  const m = d.complemento(comp.escopo, comp.referencia, comp.campo);
  if (m) return vm(m, f);
  return { ...x, comp };
}

export const num = (v: Val | undefined): number | null => (v && typeof v.v === 'number' ? v.v : null);
export const str = (v: Val | undefined): string | undefined =>
  v && v.v !== null && v.v !== undefined ? String(v.v) : undefined;

/** Une motivos em uma frase: cada um pode ou não terminar com ponto na origem. */
export const juntarMotivos = (motivos: string[] | undefined): string =>
  (motivos ?? []).map((m) => m.trim().replace(/\.+$/, '')).filter(Boolean).join('; ');
