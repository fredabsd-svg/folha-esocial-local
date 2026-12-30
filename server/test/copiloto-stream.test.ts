import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OpcoesChat } from '../src/integracoes/ferramentas-base.js';

// O motor de IA é simulado: aqui se testa o protocolo da rota, não o provedor.
const motor = vi.hoisted(() => ({
  agir: undefined as undefined | ((opcoes: OpcoesChat) => Promise<string>),
}));
vi.mock('../src/integracoes/copiloto-dp.js', async (original) => ({
  ...(await original<typeof import('../src/integracoes/copiloto-dp.js')>()),
  conversarComCopiloto: async (_arm: unknown, _tab: unknown, _entrada: unknown, opcoes: OpcoesChat = {}) => ({
    resposta: await motor.agir!(opcoes),
    ferramentasUsadas: [{ nome: 'consultar_folha_competencia', argumentos: {}, resumo: 'ok' }],
    acoesSugeridas: [], provedor: 'openai_compat', modelo: 'simulado', mascarouPii: true,
    verificacao: { status: 'atencao', valoresConferidos: 1, valoresNaoEncontrados: ['R$ 9,99'] },
    uso: { entrada: 10, saida: 5 },
  }),
}));

const { criarApp, criarEstado } = await import('../src/app.js');
const { cfgTeste, EMPRESA } = await import('./apoio.js');

const PORTA = 5486;
const headers = { host: `127.0.0.1:${PORTA}`, 'x-folha-local': '1' };
const escopo = { empresa: EMPRESA, competencia: '2026-08' };
const pedido = (content: string, extra = {}) => ({ ...escopo, salvarHistorico: true, mensagens: [{ role: 'user', content }], ...extra });
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;

const stream = (payload: object, cab: Record<string, string> = headers) =>
  app.inject({ url: '/api/copiloto/chat/stream', method: 'POST', headers: cab, payload });
const eventos = (corpo: string) =>
  corpo.split('\n\n').flatMap((bloco) => {
    const m = /^event: (\w+)\ndata: (.*)$/.exec(bloco);
    return m ? [{ evento: m[1], dados: JSON.parse(m[2]) }] : [];
  });
const listar = async (q = '') =>
  (await app.inject({ url: '/api/copiloto/conversas', headers, query: { ...escopo, q } })).json() as { id: string; titulo: string; revisao: number; trecho?: string }[];

beforeAll(async () => {
  estado = await criarEstado({ ...cfgTeste(), porta: PORTA });
  app = await criarApp(estado);
  await app.inject({ url: '/api/demonstracao', method: 'POST', headers });
});
afterAll(async () => {
  app?.server.closeAllConnections();
  await app?.close();
  estado?.arm.fechar();
});

describe('POST /api/copiloto/chat/stream', () => {
  it('mantém as proteções de Host, Origem e cabeçalho local', async () => {
    motor.agir = vi.fn(async () => 'não deveria rodar');
    for (const cab of [
      { host: headers.host },
      { ...headers, host: 'atacante.example' },
      { ...headers, origin: 'http://atacante.example' },
      { ...headers, 'sec-fetch-site': 'cross-site' },
    ]) expect((await stream(pedido('oi'), cab)).statusCode).toBe(403);
    expect(motor.agir).not.toHaveBeenCalled();
  });

  it('responde erro de validação como HTTP comum, antes de abrir o fluxo', async () => {
    const r = await stream({ ...escopo, mensagens: [] });
    expect(r.statusCode).toBe(400);
    expect(r.json().erro).toContain('ao menos uma mensagem');
    expect((await stream(pedido('oi', { conversaId: 'nao-existe', revisao: 1 }))).statusCode).toBe(409);
  });

  it('envia os eventos na ordem, termina com fim e grava verificação e sugestões', async () => {
    motor.agir = async ({ aoEvento }) => {
      aoEvento?.({ tipo: 'ferramenta_inicio', id: '1', nome: 'consultar_folha_competencia' });
      aoEvento?.({ tipo: 'texto', delta: 'Folha ' });
      aoEvento?.({ tipo: 'texto', delta: 'conferida' });
      return 'Folha conferida';
    };
    const r = await stream(pedido('Como está a folha?'));
    expect(r.headers['content-type']).toContain('text/event-stream');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    const ev = eventos(r.body);
    expect(ev.map((e) => e.evento)).toEqual(['evento', 'evento', 'evento', 'fim']);
    const fim = ev.at(-1)!.dados;
    expect(fim.resposta).toBe('Folha conferida');
    expect(fim.uso).toEqual({ entrada: 10, saida: 5 });
    const salva = (await app.inject({ url: `/api/copiloto/conversas/${fim.conversa.id}`, headers, query: escopo })).json();
    expect(salva.mensagens[1].verificacao.valoresNaoEncontrados).toEqual(['R$ 9,99']);
    expect(salva.mensagens[1].sugestoes.length).toBeGreaterThan(0);
  });

  it('avisa a falha do provedor por evento e não grava a conversa', async () => {
    const antes = (await listar()).length;
    motor.agir = async ({ aoEvento }) => {
      aoEvento?.({ tipo: 'texto', delta: 'parcial' });
      throw new Error('Conexão recusada pelo servidor de IA.');
    };
    const ev = eventos((await stream(pedido('vai falhar'))).body);
    expect(ev.at(-1)).toEqual({ evento: 'erro', dados: { mensagem: 'Conexão recusada pelo servidor de IA.' } });
    expect(await listar()).toHaveLength(antes);
  });

  it('cancela o provedor quando o navegador desconecta e não grava o turno', async () => {
    await app.listen({ host: '127.0.0.1', port: PORTA });
    const antes = (await listar()).length;
    let abortado!: () => void;
    const aviso = new Promise<void>((ok) => { abortado = ok; });
    motor.agir = ({ sinal, aoEvento }) => new Promise((ok) => {
      sinal?.addEventListener('abort', () => { abortado(); ok('resposta que chegou tarde'); });
      aoEvento?.({ tipo: 'texto', delta: 'começo' });
    });
    const ctrl = new AbortController();
    const resp = await fetch(`http://127.0.0.1:${PORTA}/api/copiloto/chat/stream`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'x-folha-local': '1', 'content-type': 'application/json' },
      body: JSON.stringify(pedido('pare no meio')),
    });
    const leitor = resp.body!.getReader();
    let recebido = '';
    while (!recebido.includes('começo')) recebido += new TextDecoder().decode((await leitor.read()).value);
    ctrl.abort();
    await aviso;
    await new Promise((ok) => setTimeout(ok, 50));
    expect(await listar()).toHaveLength(antes);
  });
});

describe('configuração do conector', () => {
  it('lista os modelos do formulário sem exigir o modelo e usa o limite padrão ao salvar sem informar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [{ id: 'b' }, { id: 'a' }] })));
    const conector = { provedor: 'openai_compat', baseUrl: 'http://127.0.0.1:9/v1', presetId: 'custom' };
    const lista = await app.inject({ url: '/api/copiloto/modelos', method: 'POST', headers, payload: conector });
    vi.unstubAllGlobals();
    expect(lista.json()).toEqual({ modelos: ['a', 'b'] });
    const salvo = await app.inject({ url: '/api/copiloto/config', method: 'PUT', headers, payload: { ...conector, modelo: 'a' } });
    expect(salvo.json().maxTokens).toBe(8192);
    await app.inject({ url: '/api/copiloto/config', method: 'DELETE', headers });
  });
});

describe('conversas', () => {
  it('busca pelo conteúdo sem diferenciar acentos e permite renomear', async () => {
    motor.agir = async () => 'A rescisão do contrato está completa.';
    const { conversa } = (await app.inject({ url: '/api/copiloto/chat', method: 'POST', headers, payload: pedido('Verifique o caso') })).json();
    const achadas = await listar('RESCISAO');
    expect(achadas.map((c) => c.id)).toEqual([conversa.id]);
    expect(achadas[0].trecho).toContain('rescisão');
    expect(await listar('inexistente-xyz')).toEqual([]);

    const url = `/api/copiloto/conversas/${conversa.id}`;
    const renomear = (titulo: string, revisao: number) =>
      app.inject({ url, method: 'PUT', headers, query: escopo, payload: { titulo, revisao } });
    expect((await renomear('  ', 1)).statusCode).toBe(400);
    expect((await renomear('Caso de agosto', 99)).statusCode).toBe(409);
    expect((await renomear('Caso de agosto', 1)).statusCode).toBe(200);
    expect((await listar('agosto'))[0]).toMatchObject({ titulo: 'Caso de agosto', revisao: 1 });
    // O próximo turno mantém o nome escolhido.
    const depois = (await app.inject({ url: '/api/copiloto/chat', method: 'POST', headers, payload: pedido('E agora?', { conversaId: conversa.id, revisao: 1 }) })).json();
    expect(depois.conversa.titulo).toBe('Caso de agosto');
  });
});
