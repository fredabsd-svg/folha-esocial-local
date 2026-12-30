/**
 * Limpeza do texto escrito pelo modelo: raciocínio que não deve aparecer e
 * chamadas de ferramenta que alguns modelos locais escrevem como texto.
 */
import { ehObjeto } from './ia-ferramentas.js';

/** Remove blocos <think>/<thinking>, inclusive os que ficaram sem abertura ou sem fechamento. */
export function limparRaciocinio(texto: string): string {
  let t = texto.replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, '');
  // Alguns servidores locais injetam a abertura no modelo do prompt e devolvem só o fechamento.
  t = t.replace(/^[\s\S]*?<\/(think|thinking)>/i, '');
  return t.replace(/<(think|thinking)>[\s\S]*$/i, '');
}

const MARCAS = ['<think>', '<thinking>', '<tool_call>'];

/** Parte do texto parcial que já pode ir para a tela durante o streaming. */
export function trechoSeguro(bruto: string, temFerramentas: boolean): string {
  let t = limparRaciocinio(bruto);
  if (temFerramentas) {
    if (/^\s*[{`]/.test(t)) return '';
    const i = t.indexOf('<tool_call>');
    if (i >= 0) t = t.slice(0, i);
  }
  const abre = t.lastIndexOf('<');
  if (abre >= 0) {
    const fim = t.slice(abre).toLowerCase();
    if (MARCAS.some((m) => m.startsWith(fim))) t = t.slice(0, abre);
  }
  // Espaço no fim pode sumir na resposta final; só é enviado quando vier texto depois.
  return t.trimEnd();
}

export interface ChamadaEmTexto { nome: string; args: unknown }

function comoChamada(json: string, nomes: Set<string>): ChamadaEmTexto | undefined {
  let v: unknown;
  try {
    v = JSON.parse(json.trim());
  } catch {
    return undefined;
  }
  if (!ehObjeto(v) || typeof v.name !== 'string' || !nomes.has(v.name)) return undefined;
  const args = v.arguments ?? v.parameters;
  if (args === undefined) return undefined;
  return { nome: v.name, args };
}

/**
 * Reconhece a chamada só quando é inequívoca: marcada com <tool_call>, ou quando a
 * resposta inteira é o objeto JSON. Um exemplo citado no meio do texto não é executado.
 */
export function extrairChamadasEmTexto(texto: string, nomes: Set<string>): ChamadaEmTexto[] {
  const marcadas = [...texto.matchAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/gi)];
  if (marcadas.length) {
    return marcadas.map((m) => comoChamada(m[1]!, nomes)).filter((c): c is ChamadaEmTexto => Boolean(c));
  }
  const t = texto.trim();
  const bloco = /^```(?:json|tool_call)?\s*([\s\S]*?)\s*```$/i.exec(t);
  const unica = comoChamada(bloco ? bloco[1]! : t, nomes);
  return unica ? [unica] : [];
}
