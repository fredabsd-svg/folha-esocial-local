/**
 * Conferência dos números da resposta: todo valor em reais e toda contagem citada
 * precisa ter aparecido em uma ferramenta, no contexto ou na pergunta. A IA não
 * calcula, então soma ou diferença feita por ela conta como não encontrada.
 */
import type { VerificacaoResposta } from './ferramentas-base.js';

const NUMERO_BR = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?`;
const CONTAVEIS =
  'trabalhador(?:es|as|a)?|empregad[oa]s?|colaborador(?:es|a|as)?|diverg[êe]ncias?|pend[êe]ncias?|rubricas?|eventos?|compet[êe]ncias?|demonstrativos?|pagamentos?|admiss(?:ão|ões)|desligamentos?|afastamentos?|erros?|alertas?';

/** "1.234,56" e "1234.56" viram 1234.56. */
function paraNumero(bruto: string): number {
  if (/^\d+\.\d{1,2}$/.test(bruto)) return Number(bruto);
  return Number(bruto.replace(/\./g, '').replace(',', '.'));
}

const centavos = (n: number) => Math.round(Math.abs(n) * 100);

interface Citado {
  texto: string;
  centavos: number;
}

/** Valores em reais (com ou sem R$) e contagens seguidas do que está sendo contado. */
export function extrairValores(resposta: string): Citado[] {
  const achados = new Map<string, Citado>();
  const registrar = (texto: string, numero: number) => {
    if (Number.isFinite(numero)) achados.set(texto, { texto, centavos: centavos(numero) });
  };
  let resto = resposta.replace(/```[\s\S]*?```/g, ' ').replace(/\]\([^)]*\)/g, '] ');

  const tirar = (padrao: RegExp, f: (m: RegExpExecArray) => void) => {
    resto = resto.replace(padrao, (...args) => {
      f(args.slice(0, -2) as unknown as RegExpExecArray);
      return ' ';
    });
  };

  // Com R$: aceita sem centavos e com multiplicador ("R$ 18 mil").
  tirar(
    new RegExp(String.raw`R\$\s*-?\s*(\d+\.\d{1,2}(?![\d.,])|${NUMERO_BR})(\s*(?:mil\b|milh(?:ão|ões)))?`, 'g'),
    (m) => {
      const escala = m[2] ? (/milh(ã|õ)/.test(m[2]) ? 1_000_000 : 1000) : 1;
      registrar(`R$ ${m[1]}${m[2] ?? ''}`, paraNumero(m[1]!) * escala);
    },
  );
  // Sem R$: só o que tem cara de dinheiro (duas casas), fora de percentuais, datas, leis e itens.
  tirar(/(?<![\w.,/-])(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}|\d{2,}\.\d{2})(?![\d%]|[.,]\d|\s*%|\/)/g, (m) =>
    registrar(m[1]!, paraNumero(m[1]!)),
  );
  tirar(new RegExp(String.raw`(?<![\w.,/#º°-])(\d{1,6})\s+(?:\*\*)?(${CONTAVEIS})(?![\p{L}])`, 'giu'), (m) =>
    registrar(`${m[1]} ${m[2]}`, Number(m[1])),
  );
  return [...achados.values()];
}

/** Todos os números presentes em um resultado: campos numéricos, textos e tamanhos de lista. */
function coletar(valor: unknown, vistos: Set<number>): void {
  if (typeof valor === 'number') {
    if (Number.isFinite(valor)) vistos.add(centavos(valor));
  } else if (typeof valor === 'string') {
    for (const m of valor.matchAll(/\d+\.\d{1,2}(?![\d.,])|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g)) {
      vistos.add(centavos(paraNumero(m[0])));
    }
  } else if (Array.isArray(valor)) {
    vistos.add(valor.length * 100);
    for (const v of valor) coletar(v, vistos);
  } else if (valor && typeof valor === 'object') {
    for (const v of Object.values(valor)) coletar(v, vistos);
  }
}

export function verificarResposta(
  resposta: string,
  resultadosFerramentas: unknown[],
  contexto: string | string[],
): VerificacaoResposta {
  const citados = extrairValores(resposta);
  const vistos = new Set<number>();
  for (const r of resultadosFerramentas) coletar(r, vistos);
  for (const c of [contexto].flat()) coletar(c, vistos);
  // Lista vazia conta como zero informado apenas quando alguma ferramenta a devolveu (ver coletar).
  const faltando = citados.filter((c) => !vistos.has(c.centavos));
  return {
    status: !citados.length ? 'sem_valores' : faltando.length ? 'atencao' : 'verificado',
    valoresConferidos: citados.length - faltando.length,
    valoresNaoEncontrados: faltando.map((c) => c.texto).slice(0, 20),
  };
}

export function pedidoDeCorrecao(valores: string[]): string {
  return (
    `Conferência automática do sistema: estes valores da sua resposta não aparecem em nenhuma consulta: ${valores.join('; ')}. ` +
    'Consulte as ferramentas para obtê-los ou retire-os (não calcule). Devolva a resposta completa reescrita, sem comentar esta conferência.'
  );
}
