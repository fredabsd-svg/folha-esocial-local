/** Formato comum das respostas do motor local: conclusão, números com selo, tabela e próximos passos. */
import type { Val } from '../../compartilhado/tipos.js';
import { dtBr } from '../../dominio/folha.js';
import type { AcaoFerramenta, ModuloFerramentas } from '../ferramentas-base.js';
import type { Contexto } from './contexto.js';

export interface Resposta {
  conclusao: string;
  /** Texto pronto, mostrado como está (ex.: mensagem para o cliente). */
  corpo?: string;
  linhas?: string[];
  tabela?: { colunas: string[]; linhas: string[][] };
  fazer?: string[];
  acoes: AcaoFerramenta[];
  sugestoes: string[];
  ferramentas: string[];
}

export const MAX_LINHAS = 12;

export const brl = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? '[AUSENTE]' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

const SELOS = { xml: '[XML]', calculado: '[CALC]', complementado: '[COMP]', ausente: '[AUSENTE]' } as const;

export function valor(v: Val | null | undefined): string {
  if (!v || v.v == null || v.o === 'ausente') return '[AUSENTE]';
  const texto = v.f === 'moeda' && typeof v.v === 'number' ? brl(v.v)
    : v.f === 'data' && typeof v.v === 'string' ? dtBr(v.v) : String(v.v);
  return `${texto} ${SELOS[v.o]}${v.c?.incompleto?.length ? ' (incompleto)' : ''}`;
}

export const centavos = (v: number) => Math.round(v * 100);

/** Soma em centavos; devolve null se faltar qualquer parcela (ausente nunca vira zero). */
export function somaCompleta(valores: Array<number | null | undefined>): number | null {
  if (!valores.length || valores.some((v) => v == null || !Number.isFinite(v))) return null;
  return valores.reduce<number>((s, v) => s + centavos(v!), 0) / 100;
}

/** Soma só o que existe; `faltam` diz quantas parcelas ficaram de fora. */
export function somaPresentes(valores: Array<number | null | undefined>): { valor: number | null; faltam: number } {
  const tem = valores.filter((v): v is number => v != null && Number.isFinite(v));
  return { valor: somaCompleta(tem), faltam: valores.length - tem.length };
}

export const comSelo = (v: number | null, selo: '[XML]' | '[CALC]') => (v == null ? '[AUSENTE]' : `${brl(v)} ${selo}`);

export const nomeDe = (n: unknown, cpf: string) =>
  typeof n === 'string' && n ? n : `CPF ***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;

const celula = (s: string) => s.replace(/\|/g, '/').replace(/\s+/g, ' ');

export function redigir(r: Resposta, notas: string[] = []): string {
  const blocos = [r.conclusao];
  if (notas.length) blocos.push(notas.join(' '));
  if (r.corpo) blocos.push(r.corpo);
  if (r.linhas?.length) blocos.push(r.linhas.map((l) => (/^(\d+\.|-) /.test(l) ? l : `- ${l}`)).join('\n'));
  const t = r.tabela;
  if (t && t.linhas.length >= 3) {
    const corpo = t.linhas.slice(0, MAX_LINHAS);
    blocos.push(
      [t.colunas, t.colunas.map(() => '---'), ...corpo].map((l) => `| ${l.map(celula).join(' | ')} |`).join('\n') +
        (t.linhas.length > MAX_LINHAS ? `\n\nFicaram de fora ${t.linhas.length - MAX_LINHAS} linhas; abra a tela para ver todas.` : ''),
    );
  } else if (t?.linhas.length) {
    blocos.push(t.linhas.map((l) => `- ${l.map((c, i) => (i ? `${t.colunas[i]}: ${c}` : c)).join(' · ')}`).join('\n'));
  }
  if (r.fazer?.length) blocos.push(['**O que fazer agora**', ...r.fazer.map((f) => `- ${f}`)].join('\n'));
  return blocos.join('\n\n');
}

/**
 * Chama uma ferramenta determinística se o módulo a publicar, passando só os
 * argumentos que ela declara. Sem ferramenta ou com erro, quem chama segue com o domínio.
 */
export async function chamarFerramenta(ctx: Contexto, modulo: ModuloFerramentas, nome: string, args: Record<string, unknown>, comp?: string) {
  const def = modulo.definicoes.find((d) => d.nome === nome);
  if (!def) return undefined;
  const aceitos = Object.keys((def.parametros.properties ?? {}) as Record<string, unknown>);
  const filtrados = Object.fromEntries(Object.entries(args).filter(([k, v]) => v !== undefined && aceitos.includes(k)));
  try {
    return await modulo.executar(nome, filtrados, { arm: ctx.arm, tab: ctx.tab, empresa: ctx.empresa, competencia: comp });
  } catch {
    return undefined;
  }
}

/** Frases legíveis de um resultado de formato desconhecido (mensagem, descrição ou título de cada item). */
export function frasesDe(dados: unknown): string[] {
  if (!dados || typeof dados !== 'object') return [];
  const lista = Array.isArray(dados) ? dados : Object.values(dados as Record<string, unknown>).find((v) => Array.isArray(v) && v.length && typeof v[0] === 'object');
  if (!Array.isArray(lista)) return [];
  return lista.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const o = item as Record<string, unknown>;
    const texto = ['mensagem', 'descricao', 'titulo', 'motivo'].map((k) => o[k]).find((v): v is string => typeof v === 'string' && !!v);
    if (!texto) return [];
    const quem = [o.nome, o.trabalhador].find((v): v is string => typeof v === 'string' && !!v);
    return [quem && !texto.includes(quem) ? `${quem}: ${texto}` : texto];
  });
}
