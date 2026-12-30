/**
 * Camada de conversa com os provedores de IA, com `fetch` simulado nos três protocolos.
 * Nenhum provedor real é chamado.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigIaCofre, TipoProvedorIa } from '../src/integracoes/cofre.js';
import type { EventoChat, FerramentaIa } from '../src/integracoes/ferramentas-base.js';
import { serializarFerramenta } from '../src/integracoes/ia-ferramentas.js';
import {
  executarChatComFerramentas,
  listarModelosIa,
  testarConexaoIa,
  TEMPOS_IA,
} from '../src/integracoes/ia-provedores.js';

const CHAVE = 'chave-secreta-de-teste';
const cfg = (provedor: TipoProvedorIa = 'openai_compat', extra: Partial<ConfigIaCofre> = {}): ConfigIaCofre => ({
  presetId: 'custom',
  provedor,
  baseUrl: provedor === 'anthropic' ? 'https://api.anthropic.com/v1' : 'https://exemplo.test/v1',
  modelo: provedor === 'anthropic' ? 'claude-sonnet-5-6' : 'modelo-teste',
  chaveApi: CHAVE,
  mascararPii: true,
  temperatura: 0.2,
  maxTokens: 1000,
  atualizadoEm: '2026-12-30T00:00:00Z',
  ...extra,
});

const FERRAMENTA: FerramentaIa = {
  nome: 'consultar',
  descricao: 'Consulta',
  parametros: {
    type: 'object',
    properties: { dias: { type: 'integer' }, canal: { type: 'string', enum: ['email', 'whatsapp'] }, busca: { type: 'string' } },
    required: ['busca'],
  },
};

type Corpo = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let corpos: Corpo[] = [];
let urls: string[] = [];

function simular(...respostas: Array<Response | ((init: RequestInit) => Response | Promise<Response>)>) {
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    urls.push(url);
    corpos.push(init.body ? (JSON.parse(String(init.body)) as Corpo) : {});
    const r = respostas[Math.min(mock.mock.calls.length, respostas.length) - 1]!;
    return typeof r === 'function' ? r(init) : r.clone();
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

/** Fluxo SSE entregue em pedaços de 7 bytes, para cortar linhas e JSON no meio. */
function sse(eventos: Array<object | string>): Response {
  const bytes = new TextEncoder().encode(
    eventos.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\r\n\r\n`).join(''),
  );
  let i = 0;
  return new Response(
    new ReadableStream({
      pull(c) {
        if (i >= bytes.length) return c.close();
        c.enqueue(bytes.slice(i, (i += 7)));
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

const oa = (message: object, finish_reason = 'stop', usage?: object) => Response.json({ choices: [{ message, finish_reason }], usage });
const oaChamada = (args: string, nome = 'consultar', id = 'a') =>
  oa({ content: null, tool_calls: [{ id, type: 'function', function: { name: nome, arguments: args } }] }, 'tool_calls');

function conversar(c: ConfigIaCofre, opcoes: { executor?: (n: string, a: Record<string, unknown>) => Promise<unknown>; eventos?: EventoChat[]; sinal?: AbortSignal; rodadas?: number; ferramentas?: FerramentaIa[] } = {}) {
  const eventos = opcoes.eventos;
  return executarChatComFerramentas(
    c,
    'Sistema',
    [{ role: 'user', content: 'Pergunta' }],
    opcoes.ferramentas ?? [FERRAMENTA],
    opcoes.executor ?? (async () => ({ total: 2 })),
    opcoes.rodadas ?? 6,
    { sinal: opcoes.sinal, ...(eventos ? { aoEvento: (e: EventoChat) => eventos.push(e) } : {}) },
  );
}

/** Reproduz o que a tela mostraria a partir dos eventos. */
const tela = (eventos: EventoChat[]) =>
  eventos.reduce((t, e) => (e.tipo === 'texto' ? t + e.delta : e.tipo === 'descartar_texto' ? '' : t), '');

const originais = { ...TEMPOS_IA };
beforeEach(() => {
  corpos = [];
  urls = [];
  TEMPOS_IA.esperaBaseMs = 1;
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(TEMPOS_IA, originais);
});

describe('streaming com chamada de ferramenta fragmentada', () => {
  const casos: Array<[TipoProvedorIa, Response, Response]> = [
    [
      'openai_compat',
      sse([
        { choices: [{ delta: { content: 'Vou ver.' } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', type: 'function', function: { name: 'consultar', arguments: '{"bus' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ca":"x","dias":"3"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } },
        '[DONE]',
      ]),
      sse([
        { choices: [{ delta: { content: '<thi' } }] },
        { choices: [{ delta: { content: 'nk>segredo</think>\n\nSão ' } }] },
        { choices: [{ delta: { content: 'dois.' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 20, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 8 } } },
        '[DONE]',
      ]),
    ],
    [
      'anthropic',
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 2, cache_read_input_tokens: 8, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'ASSINATURA' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Vou ver.' } },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'a', name: 'consultar', input: {} } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"busca":"x",' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"dias":"3"}' } },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 2 } },
        { type: 'message_stop' },
      ]),
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 20, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'São ' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'dois.' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
      ]),
    ],
    [
      'gemini',
      sse([
        { candidates: [{ content: { parts: [{ text: 'Vou ver.' }] } }] },
        {
          candidates: [{ content: { parts: [{ functionCall: { id: 'a', name: 'consultar', args: { busca: 'x', dias: '3' } }, thoughtSignature: 'ASSINATURA' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1, thoughtsTokenCount: 1 },
        },
      ]),
      sse([
        { candidates: [{ content: { parts: [{ text: 'pensando', thought: true }, { text: 'São ' }] } }] },
        { candidates: [{ content: { parts: [{ text: 'dois.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4, cachedContentTokenCount: 8 } },
      ]),
    ],
  ];

  it.each(casos)('%s', async (provedor, primeira, segunda) => {
    const executor = vi.fn(async () => ({ total: 2 }));
    simular(() => primeira, () => segunda);
    const eventos: EventoChat[] = [];
    const r = await conversar(cfg(provedor), { eventos, executor });
    expect(r.resposta).toBe('São dois.');
    expect(tela(eventos)).toBe('São dois.');
    expect(eventos.map((e) => e.tipo)).toContain('descartar_texto');
    expect(eventos.filter((e) => e.tipo === 'ferramenta_fim')).toHaveLength(1);
    expect(executor).toHaveBeenCalledWith('consultar', { busca: 'x', dias: 3 });
    expect(r.uso).toMatchObject({ entrada: 30, saida: 6, cache: 8 });
    if (provedor === 'gemini') expect(urls[0]).toContain(':streamGenerateContent?alt=sse');
    else expect(corpos[0]!.stream).toBe(true);
    const segundoPedido = JSON.stringify(corpos[1]);
    if (provedor !== 'openai_compat') expect(segundoPedido).toContain('ASSINATURA');
    expect(segundoPedido).not.toContain('segredo');
  });

  it('cai para o modo sem streaming quando o servidor recusa ou o fluxo se interrompe', async () => {
    for (const primeira of [
      Response.json({ error: { message: 'stream is not supported' } }, { status: 400 }),
      sse([{ choices: [{ delta: { content: 'pela meta' } }] }]),
    ]) {
      corpos = [];
      simular(() => primeira, oa({ content: 'Resposta inteira' }));
      const eventos: EventoChat[] = [];
      const r = await conversar(cfg(), { eventos });
      expect(r.resposta).toBe('Resposta inteira');
      expect(tela(eventos)).toBe('Resposta inteira');
      expect(corpos[1]!.stream).toBeUndefined();
    }
  });

  it('sem aoEvento não pede streaming', async () => {
    simular(oa({ content: 'OK' }));
    await conversar(cfg());
    expect(corpos[0]!.stream).toBeUndefined();
  });
});

describe('corte por limite de tokens', () => {
  it('continua e junta as partes nos três protocolos', async () => {
    const pares: Array<[TipoProvedorIa, object, object]> = [
      ['openai_compat', { choices: [{ message: { content: 'Parte um, ' }, finish_reason: 'length' }] }, { choices: [{ message: { content: 'parte dois.' }, finish_reason: 'stop' }] }],
      ['anthropic', { content: [{ type: 'text', text: 'Parte um, ' }], stop_reason: 'max_tokens' }, { content: [{ type: 'text', text: 'parte dois.' }], stop_reason: 'end_turn' }],
      ['gemini', { candidates: [{ content: { parts: [{ text: 'Parte um, ' }] }, finishReason: 'MAX_TOKENS' }] }, { candidates: [{ content: { parts: [{ text: 'parte dois.' }] }, finishReason: 'STOP' }] }],
    ];
    for (const [provedor, a, b] of pares) {
      simular(Response.json(a), Response.json(b));
      expect((await conversar(cfg(provedor))).resposta).toBe('Parte um, parte dois.');
    }
  });

  it('avisa quando continua cortada após duas continuações', async () => {
    const mock = simular(oa({ content: 'x' }, 'length'));
    const r = await conversar(cfg());
    expect(mock).toHaveBeenCalledTimes(3);
    expect(r.resposta).toContain('xxx');
    expect(r.resposta).toContain('incompleta');
  });

  it('refaz com mais espaço quando o corte pega a chamada de ferramenta', async () => {
    const executor = vi.fn(async () => ({}));
    simular(oa({ content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'consultar', arguments: '{"busca":' } }] }, 'length'), oa({ content: 'ok' }));
    expect((await conversar(cfg(), { executor })).resposta).toBe('ok');
    expect(executor).not.toHaveBeenCalled();
    expect(corpos[1]!.max_tokens).toBe(2000);
  });
});

describe('cancelamento e prazo', () => {
  const pendurado = (init: RequestInit) =>
    new Promise<Response>((_, rejeitar) => init.signal!.addEventListener('abort', () => rejeitar(new DOMException('abortado', 'AbortError'))));

  it('cancela pelo sinal durante o pedido e durante o fluxo', async () => {
    for (const resposta of [pendurado, () => new Response(new ReadableStream({}), { headers: { 'content-type': 'text/event-stream' } })]) {
      const controle = new AbortController();
      const mock = simular(resposta);
      const p = conversar(cfg(), { sinal: controle.signal, eventos: [] });
      setTimeout(() => controle.abort(), 10);
      await expect(p).rejects.toThrow('Consulta cancelada.');
      expect(mock).toHaveBeenCalledTimes(1);
    }
  });

  it('usa prazo maior para servidor local e explica o estouro', async () => {
    TEMPOS_IA.respostaMs = 10;
    TEMPOS_IA.respostaLocalMs = 20;
    simular(pendurado);
    await expect(conversar(cfg())).rejects.toThrow(/aguardando o provedor/);
    await expect(conversar(cfg('openai_compat', { baseUrl: 'http://127.0.0.1:1234/v1' }))).rejects.toThrow(/modelo local/);
  });
});

describe('novas tentativas e mensagens de erro', () => {
  it('repete 429 e 500 até três vezes', async () => {
    const mock = simular(new Response('', { status: 429 }), new Response('', { status: 500 }), new Response('', { status: 503 }), oa({ content: 'OK' }));
    expect((await conversar(cfg())).resposta).toBe('OK');
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it('não insiste sem crédito nem com espera longa', async () => {
    let mock = simular(Response.json({ error: { message: 'You exceeded your quota', code: 'insufficient_quota' } }, { status: 429 }));
    await expect(conversar(cfg())).rejects.toThrow(/sem crédito/);
    expect(mock).toHaveBeenCalledTimes(1);
    mock = simular(new Response('', { status: 429, headers: { 'retry-after': '3600' } }));
    await expect(conversar(cfg())).rejects.toThrow(/Aguarde um minuto/);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('orienta o que fazer sem vazar a chave', async () => {
    simular(Response.json({ error: { message: `Incorrect API key ${CHAVE}` } }, { status: 401 }));
    const erro = await conversar(cfg()).catch((e: Error) => e.message);
    expect(erro).toMatch(/Confira a chave/);
    expect(erro).not.toContain(CHAVE);
    simular(Response.json({ error: { message: 'model not found' } }, { status: 404 }));
    await expect(conversar(cfg())).rejects.toThrow(/Confira o nome do modelo/);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })));
    await expect(conversar(cfg())).rejects.toThrow(/está em execução/);
  });
});

describe('ferramentas', () => {
  const resultadoNoPedido = (i: number) => corpos[i]!.messages.filter((m: Corpo) => m.role === 'tool').at(-1).content as string;

  it('devolve ao modelo erro acionável para argumentos e nome inválidos', async () => {
    const executor = vi.fn(async () => ({}));
    simular(oaChamada('{"busca":'), oaChamada('{"canal":"sms","dias":"abc"}'), oaChamada('{}', 'inventada'), oa({ content: 'fim' }));
    const r = await conversar(cfg(), { executor });
    expect(executor).not.toHaveBeenCalled();
    expect(r.ferramentasUsadas).toEqual([]);
    expect(resultadoNoPedido(1)).toContain('não são um JSON válido');
    expect(resultadoNoPedido(2)).toContain('"dias\\" deve ser número inteiro');
    expect(resultadoNoPedido(2)).toContain('falta o campo obrigatório');
    expect(resultadoNoPedido(2)).toContain('whatsapp');
    expect(resultadoNoPedido(3)).toContain('Nomes válidos: consultar');
    // O histórico devolvido ao servidor não pode levar JSON quebrado.
    expect(corpos[1]!.messages.at(-2).tool_calls[0].function.arguments).toBe('{}');
  });

  it('interrompe o laço na terceira chamada igual, sem reexecutar', async () => {
    for (const provedor of ['openai_compat', 'anthropic', 'gemini'] as const) {
      corpos = [];
      const chamada = {
        openai_compat: { choices: [{ message: { tool_calls: [{ id: 'a', type: 'function', function: { name: 'consultar', arguments: '{"busca":"x"}' } }] } }] },
        anthropic: { content: [{ type: 'tool_use', id: 'a', name: 'consultar', input: { busca: 'x' } }], stop_reason: 'tool_use' },
        gemini: { candidates: [{ content: { parts: [{ functionCall: { name: 'consultar', args: { busca: 'x' } } }] }, finishReason: 'STOP' }] },
      }[provedor];
      const fim = {
        openai_compat: { choices: [{ message: { content: 'síntese' } }] },
        anthropic: { content: [{ type: 'text', text: 'síntese' }] },
        gemini: { candidates: [{ content: { parts: [{ text: 'síntese' }] } }] },
      }[provedor];
      const executor = vi.fn(async () => ({ total: 1 }));
      const mock = simular(Response.json(chamada), Response.json(chamada), Response.json(chamada), Response.json(fim));
      const r = await conversar(cfg(provedor), { executor });
      expect(r.resposta).toBe('síntese');
      expect(mock).toHaveBeenCalledTimes(4);
      expect(executor).toHaveBeenCalledTimes(1);
      expect(r.ferramentasUsadas).toHaveLength(1);
      const ultimo = corpos[3]!;
      // A síntese proíbe novas chamadas sem retirar as ferramentas do pedido.
      expect(ultimo.tools).toBeDefined();
      expect(JSON.stringify(ultimo)).toMatch(/"tool_choice":"none"|"tool_choice":\{"type":"none"\}|"mode":"NONE"/);
    }
  });

  it('executa em paralelo as chamadas da mesma rodada', async () => {
    let ativas = 0;
    let maximo = 0;
    simular(
      oa({ tool_calls: ['a', 'b'].map((id) => ({ id, type: 'function', function: { name: 'consultar', arguments: `{"busca":"${id}"}` } })) }),
      oa({ content: 'ok' }),
    );
    await conversar(cfg(), {
      executor: async () => {
        maximo = Math.max(maximo, ++ativas);
        await new Promise((r) => setTimeout(r, 5));
        ativas--;
        return {};
      },
    });
    expect(maximo).toBe(2);
  });

  it('encurta resultado gigante mantendo JSON válido', async () => {
    const enorme = { competencia: '2026-08', folha: { itens: Array.from({ length: 4000 }, (_, i) => ({ i, rubrica: 'x'.repeat(20) })) } };
    simular(oaChamada('{"busca":"x"}'), oa({ content: 'ok' }));
    await conversar(cfg(), { executor: async () => enorme });
    const enviado = resultadoNoPedido(1);
    expect(enviado.length).toBeLessThanOrEqual(28_000);
    const json = JSON.parse(enviado);
    expect(json._truncado).toMatchObject({ campo: 'folha.itens', total: 4000, enviados: json.folha.itens.length });
    expect(json.competencia).toBe('2026-08');
    for (const v of ['y'.repeat(50_000), { t: 'y'.repeat(50_000) }, Array(9000).fill('abc')]) {
      const s = serializarFerramenta(v);
      expect(s.length).toBeLessThanOrEqual(28_000);
      expect(JSON.parse(s)._truncado).toBeDefined();
    }
  });

  it('reconhece chamada escrita como texto só para ferramentas existentes', async () => {
    const executor = vi.fn(async () => ({}));
    simular(oa({ content: '<tool_call>{"name":"consultar","arguments":{"busca":"x"}}</tool_call>' }), oa({ content: 'ok' }));
    const eventos: EventoChat[] = [];
    expect((await conversar(cfg(), { executor, eventos })).resposta).toBe('ok');
    expect(executor).toHaveBeenCalledWith('consultar', { busca: 'x' });
    expect(tela(eventos)).toBe('ok');
    const exemplo = 'Exemplo: {"name":"consultar","arguments":{}} é o formato.';
    simular(oa({ content: exemplo }));
    expect((await conversar(cfg(), { executor })).resposta).toBe(exemplo);
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it('usa o modo compatibilidade quando o modelo não aceita tools', async () => {
    const semArgumentos: FerramentaIa = { nome: 'resumo', descricao: 'r', parametros: { type: 'object', properties: {} } };
    simular(Response.json({ error: { message: 'this model does not support tools' } }, { status: 400 }), oa({ content: 'ok' }));
    const r = await conversar(cfg(), { ferramentas: [FERRAMENTA, semArgumentos], executor: async () => ({ total: 7 }) });
    expect(r.resposta).toBe('ok');
    expect(corpos[1]!.tools).toBeUndefined();
    expect(corpos[1]!.messages[0].content).toContain('"total":7');
  });
});

describe('particularidades dos provedores', () => {
  it('Anthropic: cache, sem temperature nos modelos atuais, sem recurso cobrado à parte, e recusa', async () => {
    const executor = vi.fn(async () => ({}));
    simular(Response.json({ content: [{ type: 'tool_use', id: 'a', name: 'consultar', input: { busca: 'x' } }], stop_reason: 'refusal' }));
    const r = await conversar(cfg('anthropic'), { executor });
    expect(r.resposta).toMatch(/recusou/);
    expect(executor).not.toHaveBeenCalled();
    expect(corpos[0]!.temperature).toBeUndefined();
    expect(corpos[0]!.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(corpos[0]!.fallbacks).toBeUndefined();
  });

  it('OpenAI: desliga o raciocínio quando há ferramentas em modelos que exigem isso', async () => {
    simular(oa({ content: 'ok' }));
    await conversar(cfg('openai_compat', { baseUrl: 'https://api.openai.com/v1', modelo: 'gpt-6-luna' }));
    expect(corpos[0]!.reasoning_effort).toBe('none');
  });

  it('teste de conexão falha quando o modelo recusa', async () => {
    simular(Response.json({ content: [], stop_reason: 'refusal' }));
    expect((await testarConexaoIa(cfg('anthropic'))).ok).toBe(false);
  });

  it('lista modelos do servidor nos três formatos', async () => {
    simular(Response.json({ data: [{ id: 'b' }, { id: 'a' }] }));
    expect(await listarModelosIa(cfg())).toEqual(['a', 'b']);
    simular(
      Response.json({ models: [{ name: 'models/g1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/emb', supportedGenerationMethods: ['embedContent'] }], nextPageToken: 'p2' }),
      Response.json({ models: [{ name: 'models/g2' }] }),
    );
    expect(await listarModelosIa(cfg('gemini'))).toEqual(['g1', 'g2']);
    const mock = simular(Response.json({ data: [{ id: 'claude-x' }], has_more: false }));
    expect(await listarModelosIa(cfg('anthropic'))).toEqual(['claude-x']);
    expect(mock.mock.calls[0]![1].redirect).toBe('error');
    await expect(listarModelosIa(cfg('openai_compat', { baseUrl: 'http://169.254.169.254/v1' }))).rejects.toThrow(/metadados/);
    simular(Response.json({ error: `chave ${CHAVE} inválida` }, { status: 401 }));
    await expect(listarModelosIa(cfg())).rejects.not.toThrow(CHAVE);
  });
});

describe('servidor HTTP local de verdade', () => {
  it('lê o fluxo pela rede e encerra a conexão ao cancelar', async () => {
    let fechou = false;
    let parar = false;
    const servidor = createServer((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"Olá"}}]}\n\n');
      res.on('close', () => { fechou = true; });
      if (!parar) res.end('data: {"choices":[{"delta":{"content":" mundo"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    const c = cfg('openai_compat', { baseUrl: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v1` });
    try {
      expect((await conversar(c, { eventos: [] })).resposta).toBe('Olá mundo');
      parar = true;
      fechou = false;
      const controle = new AbortController();
      const p = executarChatComFerramentas(c, 'S', [{ role: 'user', content: 'P' }], [], async () => ({}), 1, {
        sinal: controle.signal,
        aoEvento: (e) => { if (e.tipo === 'texto') controle.abort(); },
      });
      await expect(p).rejects.toThrow('Consulta cancelada.');
      await vi.waitFor(() => expect(fechou).toBe(true));
    } finally {
      servidor.closeAllConnections();
      servidor.close();
    }
  });
});
