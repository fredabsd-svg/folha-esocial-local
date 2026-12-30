/**
 * Base das ferramentas de análise: leitura de argumentos, busca de trabalhador,
 * valores com selo de origem e somas em centavos. Todo número vem das funções de
 * domínio (montarFolha, cadastros); aqui só se organiza e compara.
 */
import { cent, competenciaAnterior, ultimoDiaMes } from '../../calculo/regras.js';
import type { Tabelas } from '../../calculo/tabelas.js';
import type { Val } from '../../compartilhado/tipos.js';
import { cadastro, desligamento, vinculos } from '../../dominio/cadastros.js';
import { Dados } from '../../dominio/dados.js';
import { montarFolha, type TrabalhadorFolha } from '../../dominio/folha.js';
import { um } from '../../xml/arvore.js';
import type { AcaoFerramenta, ContextoFerramenta } from '../ferramentas-base.js';

export type Selo = 'XML' | 'CALC' | 'COMP' | 'AUSENTE';

export interface Valor {
  valor: number | null;
  selo: Selo;
  motivo?: string;
  /** Soma do que existe, quando falta alguma parte. Nunca é o total. */
  parcial?: number;
  ressalvas?: string[];
}

const SELOS: Record<Val['o'], Selo> = { xml: 'XML', calculado: 'CALC', complementado: 'COMP', ausente: 'AUSENTE' };

export function valor(v: Val | undefined, motivoPadrao = 'Valor não disponível'): Valor {
  if (!v || typeof v.v !== 'number') return { valor: null, selo: 'AUSENTE', motivo: v?.obs ?? motivoPadrao };
  const r: Valor = { valor: v.v, selo: SELOS[v.o] };
  if (v.c?.incompleto?.length) r.ressalvas = v.c.incompleto;
  return r;
}

/**
 * Para totais de rubricas: o domínio soma o que existe e anota a falta em
 * `incompleto`; essa soma não pode ser apresentada como total.
 */
export function total(v: Val | undefined): Valor {
  const r = valor(v);
  if (r.valor === null || !r.ressalvas) return r;
  return { valor: null, selo: 'AUSENTE', parcial: r.valor, motivo: `Soma parcial: ${r.ressalvas.join('; ')}` };
}

export function texto(v: Val | undefined): { valor: string | null; selo: Selo; motivo?: string } {
  if (!v || v.v === null || v.v === undefined) return { valor: null, selo: 'AUSENTE', motivo: v?.obs ?? 'Não informado' };
  return { valor: String(v.v), selo: SELOS[v.o] };
}

export const somaCent = (vs: number[]) => vs.reduce((s, v) => s + cent(v), 0) / 100;
export const diferenca = (a: number, b: number) => (cent(a) - cent(b)) / 100;

/** Soma que só vira total quando todas as parcelas existem. */
export function somaEstrita(vs: Valor[], motivoVazio = 'Nenhum item'): Valor {
  if (!vs.length) return { valor: null, selo: 'AUSENTE', motivo: motivoVazio };
  const presentes = vs.filter((v) => v.valor !== null);
  const soma = somaCent(presentes.map((v) => v.valor!));
  if (presentes.length === vs.length) return { valor: soma, selo: 'CALC' };
  return {
    valor: null,
    selo: 'AUSENTE',
    parcial: soma,
    motivo: `Soma parcial: ${vs.length - presentes.length} de ${vs.length} item(ns) sem valor`,
  };
}

export const reais = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ------------------------------------------------------------------ argumentos
export const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const FORMATOS_COMP = 'Use AAAA-MM, MM/AAAA, o nome do mês ("agosto/2026") ou AAAA para o 13º.';

/** Aceita os jeitos usuais de escrever uma competência e devolve AAAA-MM ou AAAA. */
export function lerCompetencia(bruto: unknown, disponiveis: string[] = []): string | undefined {
  if (typeof bruto === 'number') bruto = String(bruto);
  if (typeof bruto !== 'string' || !bruto.trim()) return undefined;
  const s = normalizar(bruto);
  const montar = (ano: string, mes: string) => {
    const m = Number(mes);
    if (m < 1 || m > 12) throw new Error(`Mês inválido em "${bruto}". ${FORMATOS_COMP}`);
    return `${ano.length === 2 ? '20' + ano : ano}-${String(m).padStart(2, '0')}`;
  };
  let r: RegExpExecArray | null;
  if (/^\d{4}$/.test(s)) return s;
  if ((r = /^(?:13|13o|13º|decimo terceiro)(?: salario)?(?: de)?[ /-]+(\d{4})$/.exec(s))) return r[1];
  if ((r = /^(\d{4})[-/.]?(0[1-9]|1[0-2])$/.exec(s)) || (r = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/.exec(s))) return montar(r[1], r[2]);
  if ((r = /^(\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s))) return montar(r[2], r[1]);
  if ((r = /^([a-z]{3,9})\.?(?:(?: de)?[ /-]*(\d{4}|\d{2}))?$/.exec(s))) {
    const i = MESES.findIndex((m) => m === r![1] || m.slice(0, 3) === r![1]);
    if (i >= 0) {
      if (r[2]) return montar(r[2], String(i + 1));
      // sem ano: o mês mais recente que existe nos arquivos
      const sufixo = `-${String(i + 1).padStart(2, '0')}`;
      const achada = disponiveis.filter((c) => c.endsWith(sufixo)).sort().pop();
      if (achada) return achada;
      throw new Error(`Não há competência de ${MESES[i]} nos arquivos importados. Informe o ano.`);
    }
  }
  throw new Error(`Competência não reconhecida: "${bruto}". ${FORMATOS_COMP}`);
}

export const compBr = (c: string) => (c.length === 4 ? `13º de ${c}` : `${c.slice(5)}/${c.slice(0, 4)}`);
export const indApuracaoDe = (c: string) => (c.length === 4 ? '2' : '1');
export const anteriorDe = (c: string) => (c.length === 4 ? String(Number(c) - 1) : competenciaAnterior(c));
export const intervaloDe = (c: string) =>
  c.length === 4 ? { ini: `${c}-01-01`, fim: `${c}-12-31` } : { ini: `${c}-01`, fim: ultimoDiaMes(c) };

export function lerLimite(bruto: unknown, padrao: number, maximo: number): number {
  const n = typeof bruto === 'string' ? Number(bruto) : bruto;
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.min(maximo, Math.trunc(n)) : padrao;
}

// ------------------------------------------------------------------ sessão
export interface Pessoa {
  cpf: string;
  matricula: string | null;
  matriculas: string[];
  nome: string | null;
}

/** Identificação de trabalhador nas saídas: as chaves são as que o mascaramento reconhece. */
export interface RefTrabalhador {
  cpf: string;
  nome: string | null;
  matricula: string | null;
}

export type Localizacao =
  | { pessoa: Pessoa }
  | { resposta: { encontrado: false; motivo: string; totalCandidatos?: number; candidatos?: RefTrabalhador[] } };

/** Eventos de vínculo lidos de uma vez, para não consultar o banco trabalhador a trabalhador. */
const TIPOS_CADASTRO = ['S-2200', 'S-2205', 'S-2206', 'S-2230', 'S-2299', 'S-2300', 'S-2306', 'S-2399'];

export class Analise {
  readonly d: Dados;
  readonly tab: Tabelas;
  readonly empresa: string;
  private folhas = new Map<string, TrabalhadorFolha[]>();
  private indice?: Map<string, Pessoa>;
  private acoesMapa = new Map<string, string>();

  constructor(private readonly ctx: ContextoFerramenta) {
    this.d = new Dados(ctx.arm.db, ctx.empresa);
    this.tab = ctx.tab;
    this.empresa = ctx.empresa;
    for (const t of TIPOS_CADASTRO) this.d.todos(t);
  }

  get disponiveis(): string[] {
    return this.d.memo('analise:competencias', () => this.d.competencias());
  }

  competencia(bruto: unknown): string {
    const c =
      lerCompetencia(bruto, this.disponiveis) ??
      lerCompetencia(this.ctx.competencia, this.disponiveis) ??
      this.disponiveis.filter((x) => x.length === 7).sort().pop();
    if (!c) throw new Error('Nenhuma competência disponível para esta empresa. Importe os XMLs da folha.');
    return c;
  }

  folha(per: string): TrabalhadorFolha[] {
    let f = this.folhas.get(per);
    if (!f) this.folhas.set(per, (f = montarFolha(this.d, this.tab, per, indApuracaoDe(per))));
    return f;
  }

  folhaDe(per: string, cpf: string): TrabalhadorFolha | undefined {
    return montarFolha(this.d, this.tab, per, indApuracaoDe(per), { cpfs: [cpf] })[0];
  }

  pessoas(): Map<string, Pessoa> {
    if (this.indice) return this.indice;
    const linhas = this.ctx.arm.db
      .prepare(
        `SELECT DISTINCT cpf, matricula FROM eventos WHERE emp_chave = ? AND situacao = 'ativo' AND cpf IS NOT NULL
          AND tipo IN ('S-1200','S-1210','S-2200','S-2205','S-2206','S-2230','S-2299','S-2300','S-2306','S-2399')`,
      )
      .all(this.empresa) as Array<{ cpf: string; matricula: string | null }>;
    const mats = new Map<string, Set<string>>();
    for (const l of linhas) {
      let s = mats.get(l.cpf);
      if (!s) mats.set(l.cpf, (s = new Set()));
      if (l.matricula) s.add(l.matricula);
    }
    // matrícula de quem só tem S-1200 está dentro do demonstrativo
    for (const v of vinculos(this.d)) if (v.matricula) mats.get(v.cpf)?.add(v.matricula);
    this.indice = new Map();
    for (const [cpf, set] of mats) {
      const temCadastro = this.d.doTrabalhador('S-2200', cpf).length || this.d.doTrabalhador('S-2300', cpf).length;
      const s1200 = temCadastro ? undefined : this.d.doTrabalhador('S-1200', cpf).at(-1);
      const c = cadastro(this.d, cpf, '9999-12-31', s1200 ? { ev: s1200, c: um(s1200.raiz, 'ideTrabalhador/infoComplem/nmTrab') } : undefined);
      const matriculas = [...set];
      this.indice.set(cpf, { cpf, matricula: matriculas[0] ?? null, matriculas, nome: typeof c.nome.v === 'string' ? c.nome.v : null });
    }
    return this.indice;
  }

  ref(cpf: string, matricula?: string): RefTrabalhador {
    const p = this.pessoas().get(cpf);
    return { cpf, nome: p?.nome ?? null, matricula: matricula ?? p?.matricula ?? null };
  }

  /** Nome parcial sem acento, CPF (inteiro ou mascarado) ou matrícula. */
  localizar(bruto: unknown): Localizacao {
    const busca = typeof bruto === 'string' || typeof bruto === 'number' ? String(bruto).trim() : '';
    if (!busca) throw new Error('Informe o nome, o CPF ou a matrícula em "trabalhador".');
    const todas = [...this.pessoas().values()];
    const alvo = normalizar(busca);
    const digitos = busca.replace(/\D/g, '');
    const mascarado = /^\*{3}\.?(\d{3})\.?(\d{3})-?\*{2}$/.exec(busca);
    let achadas: Pessoa[] = [];
    if (mascarado) achadas = todas.filter((p) => p.cpf.slice(3, 9) === mascarado[1] + mascarado[2]);
    else if (/^[\d.\- ]+$/.test(busca) && digitos.length === 11) achadas = todas.filter((p) => p.cpf === digitos);
    if (!achadas.length) achadas = todas.filter((p) => p.matriculas.some((m) => normalizar(m) === alvo));
    if (!achadas.length) {
      const partes = alvo.split(' ');
      const porNome = todas.filter((p) => p.nome && partes.every((x) => normalizar(p.nome!).includes(x)));
      const exatas = porNome.filter((p) => normalizar(p.nome!) === alvo);
      const inteiras = porNome.filter((p) => {
        const palavras = normalizar(p.nome!).split(' ');
        return partes.every((x) => palavras.includes(x));
      });
      achadas = exatas.length ? exatas : inteiras.length ? inteiras : porNome;
    }
    if (achadas.length === 1) return { pessoa: achadas[0] };
    if (!achadas.length) return { resposta: { encontrado: false, motivo: 'Nenhum trabalhador corresponde à busca.' } };
    achadas.sort((a, b) => (a.nome ?? a.cpf).localeCompare(b.nome ?? b.cpf, 'pt-BR'));
    this.acao('Abrir lista de trabalhadores', '#/trabalhadores');
    return {
      resposta: {
        encontrado: false,
        motivo: 'Mais de um trabalhador corresponde à busca. Informe a matrícula ou o CPF.',
        totalCandidatos: achadas.length,
        candidatos: achadas.slice(0, 20).map((p) => ({ cpf: p.cpf, nome: p.nome, matricula: p.matricula })),
      },
    };
  }

  /** Trabalhador sem vínculo encerrado antes do início do período (considera readmissão). */
  desligadoAntes(cpf: string, data: string): string | undefined {
    const meus = vinculos(this.d).filter((v) => v.cpf === cpf);
    const matriculas = meus.length ? meus.map((v) => v.matricula) : [undefined];
    let ultima: string | undefined;
    for (const m of matriculas) {
      const dt = desligamento(this.d, cpf, m)?.dataRef;
      if (!dt || dt >= data) return undefined;
      if (!ultima || dt > ultima) ultima = dt;
    }
    return ultima;
  }

  acao(rotulo: string, rota: string) {
    if (!this.acoesMapa.has(rota)) this.acoesMapa.set(rota, rotulo);
  }

  previa(rotulo: string, tipo: string, per: string) {
    this.acao(rotulo, `#/relatorios/${tipo}/previa/${per}/${this.empresa}`);
  }

  acoes(): AcaoFerramenta[] {
    return [...this.acoesMapa].slice(0, 8).map(([rota, rotulo]) => ({ rotulo, rota }));
  }
}
