/**
 * Encurta a conversa antes de enviar ao provedor: mantém perguntas e conclusões,
 * resume respostas antigas e nunca mexe na última troca.
 */
import type { MensagemChat } from './ia-provedores.js';

const MAX_MENSAGENS = 24;
const MAX_CARACTERES = 24_000;

function resumir(texto: string): string {
  if (texto.length <= 700) return texto;
  // A conclusão vem no começo; o próximo passo, no fim.
  const inicio = texto.slice(0, 450).replace(/\n[^\n]*$/, '');
  const fim = texto.slice(-200).replace(/^[^\n]*\n/, '');
  return `${inicio}\n[... trecho de resposta antiga omitido ...]\n${fim}`;
}

export function compactarHistorico(mensagens: MensagemChat[]): MensagemChat[] {
  const recentes = mensagens.slice(-MAX_MENSAGENS);
  // Última pergunta, a resposta anterior e a pergunta que a gerou ficam inteiras.
  const intactas = 3;
  const saida = recentes.map((m, i) => {
    if (i >= recentes.length - intactas) return m;
    if (m.role === 'assistant') return { ...m, content: resumir(m.content) };
    return m.content.length > 1000 ? { ...m, content: `${m.content.slice(0, 1000)} [...]` } : m;
  });
  let total = saida.reduce((s, m) => s + m.content.length, 0);
  while (saida.length > intactas && (total > MAX_CARACTERES || saida[0]!.role === 'assistant')) {
    total -= saida.shift()!.content.length;
  }
  return saida;
}
