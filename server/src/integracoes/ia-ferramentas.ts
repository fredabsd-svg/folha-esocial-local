/**
 * Preparo das chamadas de ferramenta pedidas pelo modelo: conferência dos
 * argumentos contra o JSON Schema declarado e redução de resultados grandes
 * sem quebrar o JSON.
 */
import type { FerramentaIa } from './ferramentas-base.js';

export const MAX_CARACTERES_FERRAMENTA = 28_000;

const AVISO_CORTE =
  'Lista incompleta por limite de tamanho: não some, conte nem conclua ausência a partir dela. Refine a consulta.';

export function ehObjeto(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// ------------------------------------------------------------------ argumentos

interface Esquema {
  type?: string | string[];
  properties?: Record<string, Esquema>;
  required?: string[];
  enum?: unknown[];
  items?: Esquema;
}

export type ArgumentosConferidos =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; erro: string };

const NOMES_TIPO: Record<string, string> = {
  string: 'texto',
  integer: 'número inteiro',
  number: 'número',
  boolean: 'verdadeiro ou falso',
  array: 'lista',
  object: 'objeto',
  null: 'nulo',
};

function doTipo(valor: unknown, tipo: string): boolean {
  switch (tipo) {
    case 'string': return typeof valor === 'string';
    case 'integer': return Number.isSafeInteger(valor);
    case 'number': return typeof valor === 'number' && Number.isFinite(valor);
    case 'boolean': return typeof valor === 'boolean';
    case 'array': return Array.isArray(valor);
    case 'object': return ehObjeto(valor);
    case 'null': return valor === null;
    default: return true;
  }
}

/** Só converte quando não há ambiguidade ("3" para 3); qualquer outra coisa volta ao modelo. */
function converter(valor: unknown, tipo: string): unknown {
  if (typeof valor === 'string') {
    const t = valor.trim();
    if (tipo === 'integer' && /^-?\d+$/.test(t) && Number.isSafeInteger(Number(t))) return Number(t);
    if (tipo === 'number' && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    if (tipo === 'boolean' && /^(true|false)$/i.test(t)) return t.toLowerCase() === 'true';
  }
  if (tipo === 'string' && (typeof valor === 'number' || typeof valor === 'boolean')) return String(valor);
  return valor;
}

function conferirValor(valor: unknown, esquema: Esquema, campo: string, erros: string[]): unknown {
  const tipos = esquema.type === undefined ? [] : Array.isArray(esquema.type) ? esquema.type : [esquema.type];
  let v = valor;
  if (tipos.length && !tipos.some((t) => doTipo(v, t))) {
    for (const t of tipos) {
      const c = converter(v, t);
      if (doTipo(c, t)) { v = c; break; }
    }
    if (!tipos.some((t) => doTipo(v, t))) {
      erros.push(`"${campo}" deve ser ${tipos.map((t) => NOMES_TIPO[t] ?? t).join(' ou ')}`);
      return v;
    }
  }
  if (Array.isArray(esquema.enum) && !esquema.enum.includes(v)) {
    const igual = esquema.enum.find((e) => String(e).toLowerCase() === String(v).trim().toLowerCase());
    if (igual === undefined) erros.push(`"${campo}" deve ser um destes: ${esquema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
    else v = igual;
  }
  if (Array.isArray(v) && esquema.items) return v.map((item, i) => conferirValor(item, esquema.items!, `${campo}[${i}]`, erros));
  if (ehObjeto(v) && esquema.properties) return conferirObjeto(v, esquema, `${campo}.`, erros);
  return v;
}

function conferirObjeto(
  valor: Record<string, unknown>,
  esquema: Esquema,
  prefixo: string,
  erros: string[],
): Record<string, unknown> {
  const saida: Record<string, unknown> = { ...valor };
  const obrigatorios = esquema.required ?? [];
  for (const [nome, sub] of Object.entries(esquema.properties ?? {})) {
    // null em campo opcional é o jeito de alguns modelos dizerem "não informado".
    if (saida[nome] === null && !obrigatorios.includes(nome)) delete saida[nome];
    if (saida[nome] === undefined) continue;
    saida[nome] = conferirValor(saida[nome], sub, `${prefixo}${nome}`, erros);
  }
  for (const nome of obrigatorios) {
    if (saida[nome] === undefined || saida[nome] === null) erros.push(`falta o campo obrigatório "${prefixo}${nome}"`);
  }
  return saida;
}

/** `bruto` é o que o modelo enviou: texto JSON (formato OpenAI) ou objeto já montado. */
export function conferirArgumentos(ferramenta: FerramentaIa, bruto: unknown): ArgumentosConferidos {
  let valor = bruto;
  if (valor === undefined || valor === null || (typeof valor === 'string' && !valor.trim())) valor = {};
  if (typeof valor === 'string') {
    try {
      valor = JSON.parse(valor);
    } catch {
      return { ok: false, erro: `Os argumentos de "${ferramenta.nome}" não são um JSON válido. Chame de novo enviando um único objeto JSON completo.` };
    }
  }
  if (!ehObjeto(valor)) {
    return { ok: false, erro: `Os argumentos de "${ferramenta.nome}" devem ser um objeto JSON, por exemplo {}.` };
  }
  const erros: string[] = [];
  const args = conferirObjeto(valor, ferramenta.parametros as Esquema, '', erros);
  if (erros.length) return { ok: false, erro: `Argumentos inválidos para "${ferramenta.nome}": ${erros.join('; ')}. Corrija e chame de novo.` };
  return { ok: true, args };
}

/** Texto estável para reconhecer a mesma chamada independentemente da ordem das chaves. */
export function chaveDeChamada(nome: string, args: unknown): string {
  const ordenar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(ordenar);
    if (!ehObjeto(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenar(v[k])]));
  };
  return `${nome}:${JSON.stringify(ordenar(args)) ?? ''}`;
}

// ------------------------------------------------------------------ resultados

interface Corte { campo: string; total: number; enviados: number }

interface ListaAchada { dono: Record<string, unknown> | unknown[]; chave: string | number; campo: string; lista: unknown[]; tamanho: number }

function maiorLista(raiz: Record<string, unknown>): ListaAchada | undefined {
  let maior: ListaAchada | undefined;
  const visitar = (dono: Record<string, unknown> | unknown[], chave: string | number, valor: unknown, campo: string): void => {
    if (Array.isArray(valor)) {
      const tamanho = JSON.stringify(valor).length;
      if (valor.length > 0 && (!maior || tamanho > maior.tamanho)) maior = { dono, chave, campo, lista: valor, tamanho };
      valor.forEach((item, i) => visitar(valor, i, item, `${campo}[${i}]`));
    } else if (ehObjeto(valor)) {
      for (const [k, v] of Object.entries(valor)) visitar(valor, k, v, campo ? `${campo}.${k}` : k);
    }
  };
  for (const [k, v] of Object.entries(raiz)) visitar(raiz, k, v, k);
  return maior;
}

function montarCorte(cortes: Map<string, Corte>): Record<string, unknown> {
  const [primeiro, ...outros] = [...cortes.values()].sort((a, b) => b.total - b.enviados - (a.total - a.enviados));
  return { ...primeiro, ...(outros.length ? { outros: outros.slice(0, 10) } : {}), aviso: AVISO_CORTE };
}

/** Serializa o resultado de uma ferramenta; acima do limite encurta listas, mantendo JSON válido. */
export function serializarFerramenta(valor: unknown, limite = MAX_CARACTERES_FERRAMENTA): string {
  let texto: string;
  try {
    texto = typeof valor === 'string' ? valor : (JSON.stringify(valor) ?? 'null');
  } catch {
    texto = JSON.stringify({ erro: 'Resultado da ferramenta não pôde ser convertido para texto.' });
  }
  if (texto.length <= limite) return texto;

  const comoTexto = (): string => {
    let n = Math.max(0, limite - 400);
    for (;;) {
      const saida = JSON.stringify({ _truncado: { campo: 'resultado', total: texto.length, enviados: n, aviso: AVISO_CORTE }, trecho: texto.slice(0, n) });
      if (saida.length <= limite || n === 0) return saida;
      n = Math.floor(n * 0.8);
    }
  };
  if (typeof valor === 'string') return comoTexto();

  let dados: unknown = JSON.parse(texto);
  if (Array.isArray(dados)) dados = { itens: dados };
  if (!ehObjeto(dados)) return comoTexto();

  const cortes = new Map<string, Corte>();
  for (;;) {
    const saida = JSON.stringify(cortes.size ? { _truncado: montarCorte(cortes), ...dados } : dados);
    if (saida.length <= limite) return saida;
    const achada = maiorLista(dados);
    if (!achada) return comoTexto();
    const enviados = Math.floor(achada.lista.length / 2);
    const total = cortes.get(achada.campo)?.total ?? achada.lista.length;
    cortes.set(achada.campo, { campo: achada.campo, total, enviados });
    (achada.dono as Record<string | number, unknown>)[achada.chave] = achada.lista.slice(0, enviados);
  }
}

export function resumirResultado(valor: unknown): string {
  if (valor === null || valor === undefined) return 'Sem dados';
  if (typeof valor === 'string') return valor.slice(0, 220);
  if (typeof valor === 'object') {
    const o = valor as Record<string, unknown>;
    if (typeof o.erro === 'string') return `Erro: ${o.erro.slice(0, 200)}`;
    if (typeof o.resumo === 'string') return o.resumo.slice(0, 220);
    const partes: string[] = [];
    for (const k of Object.keys(o).slice(0, 6)) {
      const v = o[k];
      if (typeof v === 'number' || typeof v === 'boolean') partes.push(`${k}=${v}`);
      else if (typeof v === 'string') partes.push(`${k}=${v.slice(0, 40)}`);
      else if (Array.isArray(v)) partes.push(`${k}=[${v.length}]`);
    }
    if (partes.length) return partes.join(' · ').slice(0, 220);
  }
  try {
    return JSON.stringify(valor).slice(0, 220);
  } catch {
    return 'Resultado obtido';
  }
}
