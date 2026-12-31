/**
 * Ponte MCP do Folha eSocial Local — SOMENTE LEITURA.
 *
 * O programa de IA inicia este arquivo e conversa com ele pela entrada e saída padrão
 * (JSON-RPC, uma mensagem por linha). A ponte repassa as consultas ao Folha eSocial
 * aberto neste computador (127.0.0.1) e só conhece dois endereços dele: a lista de
 * consultas e a execução de uma consulta. Não abre porta, não acessa a internet e não
 * tem dependências. Nada além do protocolo pode ser escrito na saída padrão.
 */
import { createInterface } from 'node:readline';

const PORTA = /^\d{2,5}$/.test(process.env.FOLHA_PORTA ?? '') ? process.env.FOLHA_PORTA : '5178';
const BASE = `http://127.0.0.1:${PORTA}/api/mcp/`;
const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];
const FECHADO = 'O Folha eSocial não está aberto neste computador. Abra o iniciar.bat e tente de novo.';

const SITUACAO = {
  nome: 'verificar_conexao_folha',
  descricao: 'Diz se o Folha eSocial está aberto e com a consulta por outra IA ligada. Use quando outra consulta falhar.',
  parametros: { type: 'object', properties: {}, required: [] },
};

let cliente = '';
let conhecidas = null;
let disponivel = false;
let iniciado = false;

const enviar = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

async function pedir(rota, corpo) {
  let resp;
  try {
    resp = await fetch(BASE + rota, {
      method: corpo ? 'POST' : 'GET',
      headers: { 'x-folha-local': '1', ...(corpo ? { 'content-type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(corpo ? 120_000 : 5_000),
    });
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' ? 'O Folha eSocial demorou demais para responder. Tente um período ou filtro menor.' : FECHADO);
  }
  const json = await resp.json().catch(() => null);
  if (resp.status === 404) throw new Error('O Folha eSocial aberto é de uma versão antiga. Atualize e abra de novo.');
  if (!resp.ok || !json) throw new Error(json?.erro || 'O Folha eSocial não conseguiu responder.');
  return json;
}

/** Com o sistema fechado, as definições vêm da versão compilada: a IA já conhece as consultas. */
async function consultas() {
  try {
    conhecidas = await pedir('ferramentas');
    disponivel = true;
  } catch {
    disponivel = false;
    if (!conhecidas) {
      try {
        const m = await import(new URL('../server/dist/integracoes/mcp.js', import.meta.url).href);
        conhecidas = { instrucoes: m.INSTRUCOES_MCP, ferramentas: m.definicoesMcp() };
      } catch {
        return { instrucoes: FECHADO, ferramentas: [] };
      }
    }
  }
  return conhecidas;
}

const paraMcp = (f) => ({
  name: f.nome,
  description: f.descricao,
  inputSchema: f.parametros,
  annotations: { title: f.nome.replaceAll('_', ' '), readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
});

const textoDe = (texto, erro = false) => ({ content: [{ type: 'text', text: texto }], ...(erro ? { isError: true } : {}) });

async function situacao() {
  try {
    const r = await pedir('ferramentas');
    return textoDe(r.ativo
      ? 'Folha eSocial aberto e pronto para consulta (somente leitura).'
      : 'Folha eSocial aberto, mas a consulta por outra IA está desligada. Ligue em Copiloto › Outra IA.');
  } catch (e) {
    return textoDe(e.message);
  }
}

const erroRpc = (code, message) => Object.assign(new Error(message), { code });

async function atender(metodo, params) {
  switch (metodo) {
    case 'initialize': {
      cliente = [params?.clientInfo?.name, params?.clientInfo?.version].filter((x) => typeof x === 'string').join(' ');
      const { instrucoes } = await consultas();
      return {
        protocolVersion: VERSOES.includes(params?.protocolVersion) ? params.protocolVersion : VERSOES[0],
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'folha-esocial-local', title: 'Folha eSocial (somente leitura)', version: '1.0.0' },
        instructions: instrucoes,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: [...(await consultas()).ferramentas, SITUACAO].map(paraMcp) };
    case 'tools/call': {
      const nome = params?.name;
      if (typeof nome !== 'string') throw erroRpc(-32602, 'Informe o nome da consulta.');
      if (nome === SITUACAO.nome) return situacao();
      try {
        const { dados } = await pedir('consultar', { nome, argumentos: params.arguments ?? {}, cliente });
        return textoDe(JSON.stringify(dados));
      } catch (e) {
        return textoDe(e.message, true);
      }
    }
    default:
      throw erroRpc(-32601, `Método não disponível: ${metodo}`);
  }
}

async function receber(msg) {
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') return;
  if (msg.id === undefined || msg.id === null) {
    if (msg.method === 'notifications/initialized') iniciado = true;
    return;
  }
  try {
    enviar({ id: msg.id, result: await atender(msg.method, msg.params) });
  } catch (e) {
    enviar({ id: msg.id, error: { code: e.code ?? -32603, message: e.message || 'Erro interno.' } });
  }
}

const linhas = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendentes = 0;
let fim = false;
const sair = () => fim && !pendentes && process.exit(0);
linhas.on('line', async (linha) => {
  if (!linha.trim()) return;
  let msg;
  try {
    msg = JSON.parse(linha);
  } catch {
    enviar({ id: null, error: { code: -32700, message: 'Mensagem inválida.' } });
    return;
  }
  pendentes++;
  await Promise.all([msg].flat().map(receber));
  pendentes--;
  sair();
});
linhas.on('close', () => {
  fim = true;
  sair();
});
process.stdout.on('error', () => process.exit(0));

// Sistema aberto depois do programa de IA: avisa para ele reler a lista de consultas.
setInterval(async () => {
  if (!iniciado || disponivel) return;
  await consultas();
  if (disponivel) enviar({ method: 'notifications/tools/list_changed' });
}, 15_000).unref();
