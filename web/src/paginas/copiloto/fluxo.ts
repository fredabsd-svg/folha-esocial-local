import type { EventoChat } from '../../../../server/src/integracoes/ferramentas-base';
import { ErroApi } from '../../api';
import type { RespChat } from './tipos';

/**
 * Pergunta ao Copiloto recebendo a resposta aos poucos. Usa fetch (e não EventSource)
 * porque é um POST e precisa do cabeçalho de proteção da aplicação.
 */
export async function conversarAoVivo(
  corpo: unknown,
  sinal: AbortSignal,
  aoEvento: (evento: EventoChat) => void,
): Promise<RespChat> {
  const r = await fetch('/api/copiloto/chat/stream', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Folha-Local': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: sinal,
  });
  if (!r.ok || !r.body) {
    const j = (await r.json().catch(() => null)) as { erro?: string } | null;
    throw new ErroApi(r.status, j?.erro ?? `Erro ${r.status}`);
  }
  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let resto = '';
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    const blocos = (resto + value).split('\n\n');
    resto = blocos.pop() ?? '';
    for (const bloco of blocos) {
      const tipo = /^event: (.+)$/m.exec(bloco)?.[1];
      const dados = /^data: (.*)$/m.exec(bloco)?.[1];
      if (!tipo || !dados) continue;
      if (tipo === 'evento') aoEvento(JSON.parse(dados) as EventoChat);
      else if (tipo === 'fim') return JSON.parse(dados) as RespChat;
      else if (tipo === 'erro') throw new ErroApi(400, (JSON.parse(dados) as { mensagem: string }).mensagem);
    }
  }
  throw new ErroApi(0, 'A conexão com o programa foi interrompida antes do fim da resposta.');
}
