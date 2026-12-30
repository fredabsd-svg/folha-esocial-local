/**
 * Conector Universal de IA — suporta provedores em nuvem e modelos 100% locais
 * usando exclusivamente `fetch` nativo do Node.js (zero dependências externas).
 *
 * Protocolos suportados:
 * - `openai_compat`: OpenAI, DeepSeek, Groq, OpenRouter, LM Studio, Ollama, endpoints customizados
 * - `gemini`: Google Gemini API (v1beta) com `x-goog-api-key` em header
 * - `anthropic`: Anthropic Messages API (`anthropic-version: 2023-06-01`)
 */
import { MAX_TOKENS_PADRAO, type ConfigIaCofre, type TipoProvedorIa } from './cofre.js';
import type { EventoChat, FerramentaIa, OpcoesChat, UsoTokens } from './ferramentas-base.js';
import {
  chaveDeChamada,
  conferirArgumentos,
  ehObjeto,
  resumirResultado,
  serializarFerramenta,
} from './ia-ferramentas.js';
import { extrairChamadasEmTexto, limparRaciocinio, trechoSeguro } from './ia-texto.js';

export interface PresetIa {
  id: string;
  nome: string;
  provedor: TipoProvedorIa;
  baseUrl: string;
  modeloPadrao: string;
  modelosSugeridos: string[];
  requerChave: boolean;
  local: boolean;
  descricao: string;
}

export const PRESETS_IA: PresetIa[] = [
  {
    id: 'gemini',
    nome: 'Google Gemini',
    provedor: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modeloPadrao: 'gemini-3.8-flash',
    modelosSugeridos: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'],
    requerChave: true,
    local: false,
    descricao: 'API oficial do Google AI Studio com suporte nativo a tool calling e ampla janela de contexto.',
  },
  {
    id: 'openai',
    nome: 'OpenAI',
    provedor: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    modeloPadrao: 'gpt-6-luna',
    modelosSugeridos: ['gpt-6-luna', 'gpt-5.6-terra'],
    requerChave: true,
    local: false,
    descricao: 'Modelos GPT via API oficial da OpenAI.',
  },
  {
    id: 'anthropic',
    nome: 'Anthropic Claude',
    provedor: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modeloPadrao: 'claude-sonnet-5-6',
    modelosSugeridos: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'],
    requerChave: true,
    local: false,
    descricao: 'Família Claude via Anthropic Messages API com raciocínio analítico e tool use nativo.',
  },
  {
    id: 'deepseek',
    nome: 'DeepSeek',
    provedor: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    modeloPadrao: 'deepseek-flash',
    modelosSugeridos: ['deepseek-flash', 'deepseek-v4-pro'],
    requerChave: true,
    local: false,
    descricao: 'Modelos DeepSeek compatíveis com o padrão OpenAI com excelente custo-benefício.',
  },
  {
    id: 'groq',
    nome: 'Groq',
    provedor: 'openai_compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    modeloPadrao: 'openai/gpt-oss-120b',
    modelosSugeridos: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    requerChave: true,
    local: false,
    descricao: 'Inferência ultrarrápida em LPU com modelos abertos (GPT-OSS, Qwen).',
  },
  {
    id: 'openrouter',
    nome: 'OpenRouter',
    provedor: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    modeloPadrao: 'anthropic/claude-sonnet-5.6',
    modelosSugeridos: [
      'anthropic/claude-sonnet-5.6',
      'google/gemini-3.8-flash',
      'openai/gpt-6.1-terra',
      'deepseek/deepseek-v4-flash',
    ],
    requerChave: true,
    local: false,
    descricao: 'Gateway único compatível com OpenAI para dezenas de modelos em nuvem.',
  },
  {
    id: 'lmstudio',
    nome: 'LM Studio (100% Local)',
    provedor: 'openai_compat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    modeloPadrao: 'local-model',
    modelosSugeridos: ['local-model'],
    requerChave: false,
    local: true,
    descricao: 'Executa modelos localmente na sua máquina via servidor OpenAI-compatível do LM Studio — nenhum dado sai do computador.',
  },
  {
    id: 'ollama',
    nome: 'Ollama (100% Local)',
    provedor: 'openai_compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modeloPadrao: 'qwen2.5:14b',
    modelosSugeridos: ['qwen2.5:14b', 'qwen2.5:7b', 'llama3.1:8b', 'mistral:7b'],
    requerChave: false,
    local: true,
    descricao: 'Executa modelos localmente com Ollama — privacidade total offline sem chave de API.',
  },
  {
    id: 'custom',
    nome: 'Endpoint Customizado',
    provedor: 'openai_compat',
    baseUrl: '',
    modeloPadrao: '',
    modelosSugeridos: [],
    requerChave: false,
    local: false,
    descricao: 'Qualquer servidor compatível com OpenAI, Gemini ou Anthropic (proxy corporativo, vLLM, Azure, etc.).',
  },
];

export type { FerramentaIa } from './ferramentas-base.js';

export interface MensagemChat {
  role: 'user' | 'assistant';
  content: string;
}

export interface UsoFerramentaIa {
  nome: string;
  argumentos: Record<string, unknown>;
  resumo: string;
}

export interface ResultadoChatIa {
  resposta: string;
  ferramentasUsadas: UsoFerramentaIa[];
  provedor: TipoProvedorIa;
  modelo: string;
  /** Soma de todas as rodadas; ausente quando o provedor não informa. */
  uso?: UsoTokens;
}

export type ExecutorFerramenta = (nome: string, args: Record<string, unknown>) => Promise<unknown>;

/** Prazos em milissegundos. O Node encerra sozinho conexões paradas por 300 s; ficamos abaixo disso. */
export const TEMPOS_IA = {
  /** Resposta inteira, sem streaming. */
  respostaMs: 180_000,
  respostaLocalMs: 290_000,
  /** Streaming: tempo máximo sem chegar nada. */
  inatividadeMs: 120_000,
  inatividadeLocalMs: 290_000,
  testeMs: 60_000,
  testeLocalMs: 180_000,
  listarMs: 20_000,
  esperaBaseMs: 1_000,
  esperaTotalMs: 30_000,
};

const MAX_NOVAS_TENTATIVAS = 3;
const MAX_CONTINUACOES = 2;
const MAX_TOKENS_TETO = 32_768;

const HOSTS_METADADOS_BLOQUEADOS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'fd00:ec2::254',
]);

/**
 * Valida e normaliza a URL base de um provedor de IA.
 * - Exige `http:` ou `https:`
 * - Bloqueia credenciais embutidas na URL (`user:pass@host`)
 * - Bloqueia endpoints de metadados de nuvem (SSRF)
 */
export function validarUrlProvedor(url: string): string {
  const limpa = (url ?? '').trim();
  if (!limpa) throw new Error('Informe a URL base do provedor de IA.');

  let u: URL;
  try {
    u = new URL(limpa);
  } catch {
    throw new Error('URL do provedor de IA inválida.');
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('A URL do provedor deve usar protocolo http:// ou https://.');
  }
  if (u.username || u.password) {
    throw new Error('Credenciais embutidas na URL não são permitidas.');
  }

  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    HOSTS_METADADOS_BLOQUEADOS.has(host) ||
    host.startsWith('169.254.') ||
    host.endsWith('.metadata.google.internal')
  ) {
    throw new Error('Endereço de metadados de nuvem bloqueado por segurança.');
  }

  if (u.search || u.hash) throw new Error('Informe a URL base sem parâmetros ou fragmentos.');
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(host))
    throw new Error('Para provedores externos, use HTTPS.');
  return u.toString().replace(/\/+$/, '');
}

// ------------------------------------------------------------------ erros e rede

function sanitizarErro(msg: string, chaveApi?: string): string {
  let out = msg || 'Erro desconhecido ao comunicar com o provedor de IA.';
  const chave = chaveApi?.trim();
  if (chave && chave.length >= 4) out = out.split(chave).join('[CHAVE_OCULTADA]');
  return out.slice(0, 600);
}

function ehLocal(baseUrl: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname);
}

function erroCancelado(sinal: AbortSignal): Error {
  const motivo: unknown = sinal.reason;
  if (motivo instanceof Error && motivo.name === 'TimeoutError') return erroDeTempo();
  const e = new Error('Consulta cancelada.');
  e.name = 'AbortError';
  return e;
}

function erroDeTempo(local = false): Error {
  const e = new Error(
    local
      ? 'Tempo limite excedido: o modelo local não respondeu. Confira se ele terminou de carregar ou escolha um modelo menor.'
      : 'Tempo limite excedido aguardando o provedor de IA. Tente de novo ou escolha um modelo mais rápido.',
  );
  e.name = 'TimeoutError';
  return e;
}

function codigoDeRede(err: unknown): string | undefined {
  return (err as { cause?: { code?: string } } | undefined)?.cause?.code;
}

function erroDeRede(err: unknown, local: boolean, chaveApi?: string): Error {
  const codigo = codigoDeRede(err);
  if (codigo === 'ECONNREFUSED') {
    return new Error('Conexão recusada pelo servidor de IA. Verifique se o serviço (ex.: LM Studio/Ollama) está em execução e se a URL está correta.');
  }
  if (codigo === 'ENOTFOUND' || codigo === 'EAI_AGAIN') {
    return new Error('Endereço do provedor de IA não encontrado. Confira a URL base e a conexão com a internet.');
  }
  if (codigo === 'UND_ERR_HEADERS_TIMEOUT' || codigo === 'UND_ERR_BODY_TIMEOUT') return erroDeTempo(local);
  const msg = err instanceof Error ? err.message : String(err);
  return new Error(`Falha de rede ao falar com o provedor de IA: ${sanitizarErro(msg, chaveApi)}`);
}

/** Prazo reiniciável, somado ao cancelamento pedido por quem chamou. */
function criarRelogio(ms: number, local: boolean, sinal?: AbortSignal) {
  const controle = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const cancelar = () => controle.abort(erroCancelado(sinal!));
  const tocar = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controle.abort(erroDeTempo(local)), ms);
  };
  if (sinal?.aborted) cancelar();
  else sinal?.addEventListener('abort', cancelar, { once: true });
  tocar();
  return {
    sinal: controle.signal,
    tocar,
    parar() {
      clearTimeout(timer);
      sinal?.removeEventListener('abort', cancelar);
    },
  };
}

type Relogio = ReturnType<typeof criarRelogio>;

/** Espera a promessa, mas abandona se o sinal disparar. */
function ateOSinal<T>(promessa: Promise<T>, sinal?: AbortSignal): Promise<T> {
  if (!sinal) return promessa;
  return new Promise<T>((resolve, reject) => {
    const abortar = () => reject(sinal.reason instanceof Error ? sinal.reason : erroCancelado(sinal));
    if (sinal.aborted) { abortar(); promessa.catch(() => {}); return; }
    sinal.addEventListener('abort', abortar, { once: true });
    promessa.then(resolve, reject).finally(() => sinal.removeEventListener('abort', abortar));
  });
}

interface Conexao {
  baseUrl: string;
  local: boolean;
  chave: string;
  sinal?: AbortSignal;
  aviso?: (mensagem: string) => void;
}

function esperaSugerida(resp: Response | undefined, tentativa: number): number {
  const cabecalho = resp?.headers.get('retry-after');
  if (cabecalho !== null && cabecalho !== undefined) {
    const segundos = Number(cabecalho);
    if (Number.isFinite(segundos)) return Math.max(0, segundos * 1000);
    const data = Date.parse(cabecalho);
    if (Number.isFinite(data)) return Math.max(0, data - Date.now());
  }
  return TEMPOS_IA.esperaBaseMs * 2 ** tentativa;
}

async function semCredito(resp: Response): Promise<boolean> {
  if (resp.status !== 429) return false;
  const corpo = await resp.clone().text().catch(() => '');
  return /insufficient_quota|insufficient balance|credit balance|billing/i.test(corpo);
}

/**
 * Envia e repete só falha temporária ocorrida antes de qualquer resposta utilizável
 * (429, 5xx e queda de conexão). Devolve o relógio para proteger a leitura do corpo.
 */
async function enviar(
  conexao: Conexao,
  url: string,
  init: RequestInit,
  prazoMs: number,
): Promise<{ resp: Response; relogio: Relogio }> {
  let esperado = 0;
  for (let tentativa = 0; ; tentativa++) {
    const relogio = criarRelogio(prazoMs, conexao.local, conexao.sinal);
    let resp: Response | undefined;
    let falha: unknown;
    try {
      relogio.sinal.throwIfAborted();
      resp = await ateOSinal(fetch(url, { ...init, redirect: 'error', signal: relogio.sinal }), relogio.sinal);
    } catch (e) {
      falha = e;
    }
    if (relogio.sinal.aborted) {
      relogio.parar();
      throw relogio.sinal.reason;
    }
    const temporaria = resp
      ? resp.status === 429 || resp.status === 529 || (resp.status >= 500 && resp.status !== 501 && resp.status !== 505)
      : ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(codigoDeRede(falha) ?? '');
    const pausa = esperaSugerida(resp, tentativa);
    const repetir =
      temporaria &&
      tentativa < MAX_NOVAS_TENTATIVAS &&
      esperado + pausa <= TEMPOS_IA.esperaTotalMs &&
      !(resp && (await semCredito(resp)));
    if (!repetir) {
      if (resp) return { resp, relogio };
      relogio.parar();
      throw erroDeRede(falha, conexao.local, conexao.chave);
    }
    relogio.parar();
    // Sem `await`: com o corpo duplicado, o cancelamento só conclui quando as duas cópias terminam.
    resp?.body?.cancel().catch(() => {});
    esperado += pausa;
    conexao.aviso?.('O provedor está ocupado. Tentando de novo em instantes…');
    await ateOSinal(new Promise((r) => setTimeout(r, pausa)), conexao.sinal);
  }
}

async function lerErroHttp(resp: Response, conexao: Conexao): Promise<string> {
  let detalhe = '';
  let codigo = '';
  try {
    const txt = await resp.text();
    detalhe = txt.slice(0, 350);
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      const erro = json.error;
      if (typeof erro === 'string') detalhe = erro;
      else if (ehObjeto(erro)) {
        if (typeof erro.message === 'string') detalhe = erro.message;
        codigo = `${String(erro.code ?? '')} ${String(erro.type ?? '')}`;
      } else if (typeof json.message === 'string') detalhe = json.message;
    } catch {
      // corpo não é JSON: fica o texto bruto
    }
  } catch {
    detalhe = resp.statusText;
  }
  const limpo = sanitizarErro(detalhe.trim(), conexao.chave);
  const marca = `${codigo} ${limpo}`;
  const s = resp.status;
  const com = (base: string, extra: string) => `${base}${limpo ? `: ${limpo}` : ''}. ${extra}`;
  if (s === 401 || s === 403) {
    return com(`Autenticação recusada pelo provedor (${s})`, 'Confira a chave de API nas configurações de IA.');
  }
  if (s === 402 || /insufficient_quota|insufficient balance|credit balance|billing/i.test(marca)) {
    return com(`Conta sem crédito no provedor (${s})`, 'Adicione saldo na conta do provedor ou use outro provedor.');
  }
  if (s === 429) return com('Limite de requisições/cota atingido no provedor (429)', 'Aguarde um minuto e tente de novo.');
  if (/context.length|context.window|maximum context|prompt is too long|too many tokens/i.test(marca)) {
    return com(`A conversa ficou grande demais para o modelo (${s})`, 'Comece uma nova conversa ou escolha um modelo com janela maior.');
  }
  if (/requires? the responses api|use \/v1\/responses|v1\/responses/i.test(marca)) {
    return com(`Este modelo não aceita ferramentas por este tipo de conexão (${s})`, 'Escolha outro modelo nas configurações de IA.');
  }
  if (s === 404 || /model_not_found|model.{0,60}(not found|does not exist|not exist)/i.test(marca)) {
    return com(`Modelo ou endereço não encontrado (${s})`, 'Confira o nome do modelo na lista do provedor e a URL base.');
  }
  if (s >= 500) return com(`O provedor de IA está com falha (erro HTTP ${s})`, 'Tente de novo em alguns minutos.');
  return `Erro HTTP ${s} do provedor de IA${limpo ? `: ${limpo}` : ''}`;
}

/** Lê um fluxo SSE entregando o conteúdo de cada linha `data:` já interpretada. */
async function lerSse(resp: Response, relogio: Relogio, aoDado: (dado: Record<string, unknown>) => void): Promise<{ fim: boolean }> {
  const leitor = resp.body!.getReader();
  const decodificador = new TextDecoder();
  let resto = '';
  let fim = false;
  const linha = (l: string) => {
    if (!l.startsWith('data:')) return;
    const bruto = l.slice(5).trim();
    if (!bruto) return;
    if (bruto === '[DONE]') { fim = true; return; }
    const dado: unknown = JSON.parse(bruto);
    if (ehObjeto(dado)) aoDado(dado);
  };
  try {
    for (;;) {
      const { done, value } = await ateOSinal(leitor.read(), relogio.sinal);
      if (done) break;
      relogio.tocar();
      resto += decodificador.decode(value, { stream: true });
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop() ?? '';
      linhas.forEach(linha);
    }
    linha(resto + decodificador.decode());
  } finally {
    leitor.cancel().catch(() => {});
  }
  return { fim };
}

// ------------------------------------------------------------------ contrato dos adaptadores

interface ChamadaModelo { id: string; nome: string; args: unknown }

interface Rodada {
  /** Texto visível, sem raciocínio. */
  texto: string;
  chamadas: ChamadaModelo[];
  fim: 'ok' | 'tokens' | 'recusa' | 'bloqueio' | 'pausa' | 'refazer';
  /** Mensagem do assistente no formato do protocolo, para devolver sem alterações. */
  assistente: unknown;
  uso?: UsoTokens;
}

interface Pedido {
  /** Falso na síntese: as ferramentas continuam declaradas, mas não podem ser chamadas. */
  permitirChamadas: boolean;
  maxTokens: number;
  aoTexto?: (delta: string) => void;
}

interface ResultadoParaModelo { id: string; nome: string; conteudo: string; erro: boolean }

interface Adaptador {
  semTexto: string;
  pedir(pedido: Pedido): Promise<Rodada>;
  anexarAssistente(rodada: Rodada): void;
  anexarResultados(resultados: ResultadoParaModelo[]): void;
  anexarPedido(texto: string): void;
  /** Só existe no protocolo compatível com OpenAI (modelos locais sem `tools`). */
  dispensarFerramentas?(contexto: string): void;
}

class SemSuporteFerramentas extends Error {}

/** Falha do próprio fluxo (não é cancelamento nem prazo): vale repetir sem streaming. */
class FluxoFalhou extends Error {}

interface Protocolo<D> {
  url: string;
  urlFluxo: string;
  corpo(fluxo: boolean): Record<string, unknown>;
  headers(): Record<string, string>;
  /** Ajusta parâmetros que o servidor recusou. Verdadeiro = tentar de novo. */
  ajustar(status: number, erro: string): boolean;
  /** Monta a resposta completa a partir dos pedaços do fluxo. */
  montador(aoTexto: (delta: string) => void): { receber(dado: Record<string, unknown>): void; concluir(marcaDeFim: boolean): D | undefined };
}

interface EstadoFluxo { ativo: boolean }

/** Um pedido ao provedor, com negociação de parâmetros e queda para o modo sem streaming. */
async function pedirResposta<D>(
  conexao: Conexao,
  protocolo: Protocolo<D>,
  estado: EstadoFluxo,
  aoTexto?: (delta: string) => void,
): Promise<D> {
  for (let ajuste = 0; ajuste < 8; ajuste++) {
    const fluxo = estado.ativo && Boolean(aoTexto);
    const prazo = fluxo
      ? (conexao.local ? TEMPOS_IA.inatividadeLocalMs : TEMPOS_IA.inatividadeMs)
      : (conexao.local ? TEMPOS_IA.respostaLocalMs : TEMPOS_IA.respostaMs);
    const { resp, relogio } = await enviar(
      conexao,
      fluxo ? protocolo.urlFluxo : protocolo.url,
      { method: 'POST', headers: protocolo.headers(), body: JSON.stringify(protocolo.corpo(fluxo)) },
      prazo,
    );
    try {
      if (!resp.ok) {
        const erro = await lerErroHttp(resp, conexao);
        if (protocolo.ajustar(resp.status, erro)) continue;
        if (fluxo && ([404, 405, 501].includes(resp.status) || (resp.status === 400 || resp.status === 422) && /\bstream/i.test(erro))) {
          estado.ativo = false;
          continue;
        }
        if (erroIndicaSemSuporteTools(resp.status, erro)) throw new SemSuporteFerramentas(erro);
        throw new Error(erro);
      }
      if (fluxo && resp.body && /event-stream/i.test(resp.headers.get('content-type') ?? '')) {
        try {
          const montador = protocolo.montador(aoTexto!);
          const { fim } = await lerSse(resp, relogio, (d) => montador.receber(d));
          const dados = montador.concluir(fim);
          if (dados === undefined) throw new FluxoFalhou('Fluxo interrompido.');
          return dados;
        } catch (e) {
          if (relogio.sinal.aborted) throw relogio.sinal.reason;
          estado.ativo = false;
          continue;
        }
      }
      try {
        return (await ateOSinal(resp.json(), relogio.sinal)) as D;
      } catch (e) {
        if (relogio.sinal.aborted) throw relogio.sinal.reason;
        throw new Error('O provedor de IA devolveu uma resposta que não é JSON. Confira a URL base.', { cause: e });
      }
    } finally {
      relogio.parar();
    }
  }
  throw new Error('Falha ao negociar parâmetros compatíveis com o modelo de IA.');
}

function clampTemp(v: number | undefined, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0.2;
  return Math.min(max, Math.max(0, v));
}

function clampMaxTokens(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return MAX_TOKENS_PADRAO;
  return Math.min(MAX_TOKENS_TETO, Math.max(64, Math.round(v)));
}

function erroIndicaSemSuporteTools(status: number, textoErro: string): boolean {
  if (status !== 400 && status !== 422 && status !== 501) return false;
  return /\b(tool|tools|tool_choice|function|functions|function_call)\b/i.test(textoErro) &&
    /(not support|unsupported|does not support|unknown|invalid|unrecognized|não suport|cannot use)/i.test(textoErro);
}

function erroIndicaSemSuporteTemperatura(status: number, textoErro: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /\btemperature\b/i.test(textoErro) &&
    /(deprecated|unsupported|not support|does not support|invalid|not allowed|only the default|cannot be|não suport)/i.test(textoErro);
}

function erroIndicaMaxCompletionTokens(status: number, textoErro: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /\bmax_tokens\b/i.test(textoErro) &&
    /(max_completion_tokens|unsupported|deprecated|not support|does not support)/i.test(textoErro);
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function montarUso(entrada: number, saida: number, cache: number): UsoTokens | undefined {
  if (!entrada && !saida) return undefined;
  return { entrada, saida, ...(cache ? { cache } : {}) };
}

interface Partida {
  conexao: Conexao;
  cfg: ConfigIaCofre;
  systemPrompt: string;
  mensagens: MensagemChat[];
  ferramentas: FerramentaIa[];
}

// ------------------------------------------------------------------ OpenAI-compatible

interface OpenAiToolCall {
  id: string;
  type?: string;
  function: { name: string; arguments: string };
  [k: string]: unknown;
}

interface OpenAiMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: unknown;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  name?: string;
  [k: string]: unknown;
}

interface OpenAiResponse {
  choices?: Array<{ message?: OpenAiMsg; finish_reason?: string | null }>;
  usage?: Record<string, unknown>;
}

const CAMPOS_RACIOCINIO = ['reasoning_content', 'reasoning_details', 'reasoning'];

function extrairTextoOpenAi(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => (ehObjeto(p) && p.type !== 'thinking' && p.type !== 'reasoning' && typeof p.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n');
}

function montadorOpenAi(aoTexto: (delta: string) => void) {
  let texto = '';
  let raciocinio = '';
  let fim: string | null = null;
  let recebeu = false;
  let usage: Record<string, unknown> | undefined;
  let recusa = '';
  const detalhes: unknown[] = [];
  const chamadas: OpenAiToolCall[] = [];
  const porIndice = new Map<number, OpenAiToolCall>();
  return {
    receber(dado: Record<string, unknown>) {
      if (dado.error) throw new FluxoFalhou('Erro no fluxo.');
      if (ehObjeto(dado.usage)) usage = dado.usage;
      const escolha = Array.isArray(dado.choices) ? (dado.choices[0] as Record<string, unknown> | undefined) : undefined;
      if (!escolha) return;
      if (typeof escolha.finish_reason === 'string') fim = escolha.finish_reason;
      const d = escolha.delta;
      if (!ehObjeto(d)) return;
      recebeu = true;
      const pedaco = extrairTextoOpenAi(d.content);
      if (pedaco) {
        texto += pedaco;
        aoTexto(pedaco);
      }
      if (typeof d.refusal === 'string') recusa += d.refusal;
      if (typeof d.reasoning_content === 'string') raciocinio += d.reasoning_content;
      if (Array.isArray(d.reasoning_details)) detalhes.push(...(d.reasoning_details as unknown[]));
      for (const bruto of Array.isArray(d.tool_calls) ? (d.tool_calls as unknown[]) : []) {
        if (!ehObjeto(bruto)) continue;
        const { index, id, function: fn, ...extras } = bruto;
        const funcao = ehObjeto(fn) ? fn : {};
        // Servidores sem `index` mandam uma chamada inteira por vez, identificada por id ou nome.
        const ultima = chamadas[chamadas.length - 1];
        let alvo = typeof index === 'number'
          ? porIndice.get(index)
          : ultima && !(typeof id === 'string' && id !== ultima.id) && !funcao.name ? ultima : undefined;
        if (!alvo) {
          alvo = { id: '', type: 'function', function: { name: '', arguments: '' } };
          chamadas.push(alvo);
          if (typeof index === 'number') porIndice.set(index, alvo);
        }
        Object.assign(alvo, extras);
        if (typeof id === 'string' && id) alvo.id = id;
        if (typeof funcao.name === 'string' && !alvo.function.name) alvo.function.name = funcao.name;
        if (typeof funcao.arguments === 'string') alvo.function.arguments += funcao.arguments;
        else if (ehObjeto(funcao.arguments)) alvo.function.arguments = JSON.stringify(funcao.arguments);
      }
    },
    concluir(marcaDeFim: boolean): OpenAiResponse | undefined {
      if (!recebeu || (!fim && !marcaDeFim)) return undefined;
      const message: OpenAiMsg = { role: 'assistant', content: texto || null };
      if (raciocinio) message.reasoning_content = raciocinio;
      if (detalhes.length) message.reasoning_details = detalhes;
      if (recusa) message.refusal = recusa;
      if (chamadas.length) message.tool_calls = chamadas;
      return { choices: [{ message, finish_reason: fim }], usage };
    },
  };
}

function adaptadorOpenAi({ conexao, cfg, systemPrompt, mensagens, ferramentas }: Partida): Adaptador {
  const historico: OpenAiMsg[] = [
    { role: 'system', content: systemPrompt },
    ...mensagens.map((m) => ({ role: m.role, content: m.content })),
  ];
  let tools = ferramentas.map((f) => ({
    type: 'function' as const,
    function: { name: f.nome, description: f.descricao, parameters: f.parametros },
  }));
  const nomes = new Set(ferramentas.map((f) => f.nome));
  const host = new URL(conexao.baseUrl).hostname;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (conexao.chave) headers.Authorization = `Bearer ${conexao.chave}`;
  if (host === 'openrouter.ai') headers['X-Title'] = 'Folha eSocial Local';

  let usarTemperatura = true;
  let usarMaxCompletionTokens = false;
  let usarUsoNoFluxo = true;
  // Na OpenAI, do GPT-5.4 em diante ferramentas em /chat/completions só funcionam sem raciocínio.
  let semRaciocinio = host === 'api.openai.com' && /^gpt-(5\.[4-9]|[6-9])/.test(cfg.modelo);
  let tentouSemRaciocinio = semRaciocinio;
  let devolverRaciocinio = true;
  const estado: EstadoFluxo = { ativo: true };

  const protocolo = (p: Pedido): Protocolo<OpenAiResponse> => ({
    url: `${conexao.baseUrl}/chat/completions`,
    urlFluxo: `${conexao.baseUrl}/chat/completions`,
    headers: () => headers,
    corpo(fluxo) {
      const body: Record<string, unknown> = { model: cfg.modelo, messages: historico };
      if (usarTemperatura) body.temperature = clampTemp(cfg.temperatura, 2);
      if (usarMaxCompletionTokens) body.max_completion_tokens = p.maxTokens;
      else body.max_tokens = p.maxTokens;
      if (tools.length) {
        body.tools = tools;
        body.tool_choice = p.permitirChamadas ? 'auto' : 'none';
        if (semRaciocinio) body.reasoning_effort = 'none';
      }
      if (fluxo) {
        body.stream = true;
        if (usarUsoNoFluxo) body.stream_options = { include_usage: true };
      }
      return body;
    },
    ajustar(status, erro) {
      if (status !== 400 && status !== 422) return false;
      if (usarTemperatura && erroIndicaSemSuporteTemperatura(status, erro)) {
        usarTemperatura = false;
        return true;
      }
      if (!usarMaxCompletionTokens && erroIndicaMaxCompletionTokens(status, erro)) {
        usarMaxCompletionTokens = true;
        return true;
      }
      if (usarUsoNoFluxo && /stream_options|include_usage/i.test(erro)) {
        usarUsoNoFluxo = false;
        return true;
      }
      if (/reasoning_effort/i.test(erro)) {
        if (semRaciocinio) { semRaciocinio = false; return true; }
        if (!tentouSemRaciocinio) { semRaciocinio = tentouSemRaciocinio = true; return true; }
      }
      if (devolverRaciocinio && /reasoning(_content|_details)?\b/i.test(erro)) {
        devolverRaciocinio = false;
        for (const m of historico) for (const campo of CAMPOS_RACIOCINIO) delete m[campo];
        return true;
      }
      return false;
    },
    montador: montadorOpenAi,
  });

  return {
    semTexto: 'O modelo não retornou conteúdo.',
    async pedir(p) {
      const data = await pedirResposta(conexao, protocolo(p), estado, p.aoTexto);
      const escolha = data.choices?.[0];
      const msg = escolha?.message;
      if (!msg) throw new Error('Resposta vazia do provedor OpenAI-compatível.');

      let texto = limparRaciocinio(extrairTextoOpenAi(msg.content));
      let toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (!toolCalls.length && tools.length && p.permitirChamadas) {
        const escritas = extrairChamadasEmTexto(texto, nomes);
        if (escritas.length) {
          toolCalls = escritas.map((c, i) => ({
            id: `call_texto_${historico.length}_${i}`,
            type: 'function',
            function: { name: c.nome, arguments: typeof c.args === 'string' ? c.args : JSON.stringify(c.args) },
          }));
          texto = '';
        }
      }
      const chamadas = toolCalls.map((tc, i) => ({
        id: tc.id || `call_${historico.length}_${i}`,
        nome: tc.function?.name || '',
        args: tc.function?.arguments as unknown,
      }));

      const assistente: OpenAiMsg = { ...msg, role: 'assistant', content: texto || null };
      if (!devolverRaciocinio) for (const campo of CAMPOS_RACIOCINIO) delete assistente[campo];
      if (chamadas.length) {
        assistente.tool_calls = toolCalls.map((tc, i) => ({
          ...tc,
          id: chamadas[i]!.id,
          // Argumento quebrado devolvido como veio faz o servidor recusar o histórico inteiro.
          function: { name: chamadas[i]!.nome, arguments: jsonDeObjeto(chamadas[i]!.args) },
        }));
      } else delete assistente.tool_calls;

      const fim = escolha.finish_reason;
      const u = data.usage ?? {};
      const detalhes = ehObjeto(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
      return {
        texto: texto || (typeof msg.refusal === 'string' ? msg.refusal : ''),
        chamadas,
        fim: fim === 'length' ? 'tokens' : fim === 'content_filter' ? 'bloqueio' : 'ok',
        assistente,
        uso: montarUso(num(u.prompt_tokens), num(u.completion_tokens), num(detalhes.cached_tokens) || num(u.prompt_cache_hit_tokens)),
      };
    },
    anexarAssistente(r) {
      historico.push(r.assistente as OpenAiMsg);
    },
    anexarResultados(resultados) {
      for (const r of resultados) historico.push({ role: 'tool', tool_call_id: r.id, name: r.nome, content: r.conteudo });
    },
    anexarPedido(texto) {
      historico.push({ role: 'user', content: texto });
    },
    dispensarFerramentas(contexto) {
      tools = [];
      if (contexto) {
        historico[0] = {
          role: 'system',
          content: `${systemPrompt}\n\n[Modo compatibilidade sem tool calling — dados reais já consultados automaticamente pelo sistema]:\n${contexto}`,
        };
      }
    },
  };
}

function jsonDeObjeto(args: unknown): string {
  if (ehObjeto(args)) return JSON.stringify(args);
  if (typeof args === 'string') {
    try {
      if (ehObjeto(JSON.parse(args))) return args;
    } catch {
      return '{}';
    }
  }
  return '{}';
}

// ------------------------------------------------------------------ Google Gemini

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: unknown };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  [k: string]: unknown;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{ content?: { role?: string; parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: Record<string, unknown>;
}

/** Remove chaves de JSON Schema não aceitas pelo endpoint v1beta do Gemini. */
function limparSchemaGemini(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(limparSchemaGemini);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === 'additionalProperties' || k === '$schema' || k === 'default') continue;
    out[k] = limparSchemaGemini(v);
  }
  return out;
}

function montadorGemini(aoTexto: (delta: string) => void) {
  const parts: GeminiPart[] = [];
  let finishReason: string | undefined;
  let promptFeedback: GeminiResponse['promptFeedback'];
  let usageMetadata: Record<string, unknown> | undefined;
  return {
    receber(dado: Record<string, unknown>) {
      if (dado.error) throw new FluxoFalhou('Erro no fluxo.');
      const d = dado as GeminiResponse;
      if (d.usageMetadata) usageMetadata = d.usageMetadata;
      if (d.promptFeedback) promptFeedback = d.promptFeedback;
      const c = d.candidates?.[0];
      if (c?.finishReason) finishReason = c.finishReason;
      for (const p of c?.content?.parts ?? []) {
        if (typeof p.text === 'string' && !p.thought && p.text) aoTexto(p.text);
        const ultima = parts[parts.length - 1];
        const juntavel = typeof p.text === 'string' && ultima && typeof ultima.text === 'string' &&
          Boolean(ultima.thought) === Boolean(p.thought) && !ultima.thoughtSignature;
        if (juntavel) {
          ultima.text += p.text!;
          if (p.thoughtSignature) ultima.thoughtSignature = p.thoughtSignature;
        } else parts.push({ ...p });
      }
    },
    concluir(): GeminiResponse | undefined {
      if (!finishReason && !promptFeedback?.blockReason) return undefined;
      return { candidates: [{ content: { role: 'model', parts }, finishReason }], promptFeedback, usageMetadata };
    },
  };
}

function adaptadorGemini({ conexao, cfg, systemPrompt, mensagens, ferramentas }: Partida): Adaptador {
  if (!conexao.chave) throw new Error('Informe a chave de API do Google Gemini nas configurações.');

  const contents: GeminiContent[] = [];
  for (const m of mensagens) {
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    if (!contents.length && role === 'model') continue;
    const ultimo = contents[contents.length - 1];
    if (ultimo && ultimo.role === role) ultimo.parts.push({ text: m.content });
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (!contents.length) contents.push({ role: 'user', parts: [{ text: 'Olá.' }] });

  const functionDeclarations = ferramentas.map((f) => ({
    name: f.nome,
    description: f.descricao,
    parameters: limparSchemaGemini(f.parametros),
  }));
  const modelo = encodeURIComponent(cfg.modelo.replace(/^models\//, ''));
  const headers = { 'Content-Type': 'application/json', 'x-goog-api-key': conexao.chave };
  let usarTemperatura = true;
  const estado: EstadoFluxo = { ativo: true };

  const protocolo = (p: Pedido): Protocolo<GeminiResponse> => ({
    url: `${conexao.baseUrl}/models/${modelo}:generateContent`,
    urlFluxo: `${conexao.baseUrl}/models/${modelo}:streamGenerateContent?alt=sse`,
    headers: () => headers,
    corpo() {
      const generationConfig: Record<string, unknown> = { maxOutputTokens: p.maxTokens };
      if (usarTemperatura) generationConfig.temperature = clampTemp(cfg.temperatura, 2);
      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig,
      };
      if (functionDeclarations.length) {
        body.tools = [{ functionDeclarations }];
        if (!p.permitirChamadas) body.toolConfig = { functionCallingConfig: { mode: 'NONE' } };
      }
      return body;
    },
    ajustar(status, erro) {
      if (!usarTemperatura || !erroIndicaSemSuporteTemperatura(status, erro)) return false;
      usarTemperatura = false;
      return true;
    },
    montador: montadorGemini,
  });

  return {
    semTexto: 'O modelo Gemini não retornou texto na resposta.',
    async pedir(p) {
      const data = await pedirResposta(conexao, protocolo(p), estado, p.aoTexto);
      const candidato = data.candidates?.[0];
      // As partes voltam ao servidor como vieram: as assinaturas de raciocínio são obrigatórias.
      const parts = candidato?.content?.parts ?? [];
      const chamadas = parts
        .filter((x) => x.functionCall && typeof x.functionCall.name === 'string')
        .map((x) => ({ id: x.functionCall!.id ?? '', nome: x.functionCall!.name, args: x.functionCall!.args }));
      const texto = limparRaciocinio(
        parts.filter((x) => typeof x.text === 'string' && !x.thought).map((x) => x.text!).join('\n'),
      );
      const motivo = candidato?.finishReason ?? '';
      let fim: Rodada['fim'] = 'ok';
      if (motivo === 'MAX_TOKENS') fim = 'tokens';
      else if (motivo === 'MALFORMED_FUNCTION_CALL') fim = 'refazer';
      else if (data.promptFeedback?.blockReason || /SAFETY|RECITATION|BLOCKLIST|PROHIBITED|SPII/.test(motivo)) fim = 'bloqueio';
      const u = data.usageMetadata ?? {};
      return {
        texto,
        chamadas,
        fim,
        assistente: { role: 'model', parts } satisfies GeminiContent,
        uso: montarUso(num(u.promptTokenCount), num(u.candidatesTokenCount) + num(u.thoughtsTokenCount), num(u.cachedContentTokenCount)),
      };
    },
    anexarAssistente(r) {
      const content = r.assistente as GeminiContent;
      if (content.parts.length) contents.push(content);
    },
    anexarResultados(resultados) {
      contents.push({
        role: 'user',
        parts: resultados.map((r) => {
          let response: unknown = r.conteudo;
          try {
            response = JSON.parse(r.conteudo);
          } catch {
            // resultado em texto puro
          }
          return {
            functionResponse: {
              ...(r.id ? { id: r.id } : {}),
              name: r.nome,
              response: ehObjeto(response) ? response : { resultado: response },
            },
          };
        }),
      });
    },
    anexarPedido(texto) {
      const ultimo = contents[contents.length - 1];
      if (ultimo?.role === 'user') ultimo.parts.push({ text: texto });
      else contents.push({ role: 'user', parts: [{ text: texto }] });
    },
  };
}

// ------------------------------------------------------------------ Anthropic Claude

interface AnthropicBlock {
  type: string;
  text?: string;
  thinking?: string;
  signature?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: string;
  is_error?: boolean;
  [k: string]: unknown;
}

interface AnthropicMsg {
  role: 'user' | 'assistant';
  content: string | AnthropicBlock[];
}

interface AnthropicResponse {
  content?: AnthropicBlock[];
  stop_reason?: string;
  usage?: Record<string, unknown>;
}

function montadorAnthropic(aoTexto: (delta: string) => void) {
  const blocos: AnthropicBlock[] = [];
  const parciais = new Map<number, string>();
  let stopReason: string | undefined;
  let usage: Record<string, unknown> = {};
  return {
    receber(dado: Record<string, unknown>) {
      if (dado.type === 'error') throw new FluxoFalhou('Erro no fluxo.');
      const i = num(dado.index);
      if (dado.type === 'message_start' && ehObjeto(dado.message) && ehObjeto(dado.message.usage)) {
        usage = { ...dado.message.usage };
      } else if (dado.type === 'content_block_start' && ehObjeto(dado.content_block)) {
        blocos[i] = { ...(dado.content_block as AnthropicBlock) };
      } else if (dado.type === 'content_block_delta' && ehObjeto(dado.delta) && blocos[i]) {
        const d = dado.delta;
        const bloco = blocos[i]!;
        if (typeof d.text === 'string') {
          bloco.text = (bloco.text ?? '') + d.text;
          aoTexto(d.text);
        } else if (typeof d.thinking === 'string') bloco.thinking = (bloco.thinking ?? '') + d.thinking;
        else if (typeof d.signature === 'string') bloco.signature = (bloco.signature ?? '') + d.signature;
        else if (typeof d.partial_json === 'string') parciais.set(i, (parciais.get(i) ?? '') + d.partial_json);
      } else if (dado.type === 'content_block_stop' && blocos[i] && parciais.get(i)) {
        const bruto = parciais.get(i)!;
        try {
          blocos[i]!.input = JSON.parse(bruto);
        } catch {
          blocos[i]!.input = bruto;
        }
      } else if (dado.type === 'message_delta') {
        if (ehObjeto(dado.delta) && typeof dado.delta.stop_reason === 'string') stopReason = dado.delta.stop_reason;
        if (ehObjeto(dado.usage)) usage = { ...usage, ...dado.usage };
      }
    },
    concluir(): AnthropicResponse | undefined {
      if (!stopReason) return undefined;
      return { content: blocos.filter(Boolean), stop_reason: stopReason, usage };
    },
  };
}

function adaptadorAnthropic({ conexao, cfg, systemPrompt, mensagens, ferramentas }: Partida): Adaptador {
  if (!conexao.chave) throw new Error('Informe a chave de API da Anthropic nas configurações.');

  const messages: AnthropicMsg[] = [];
  for (const m of mensagens) {
    if (!messages.length && m.role === 'assistant') continue;
    const ultimo = messages[messages.length - 1];
    if (ultimo && ultimo.role === m.role && typeof ultimo.content === 'string') ultimo.content = `${ultimo.content}\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  if (!messages.length) messages.push({ role: 'user', content: 'Olá.' });

  const tools = ferramentas.map((f) => ({ name: f.nome, description: f.descricao, input_schema: f.parametros }));
  const oficial = new URL(conexao.baseUrl).hostname === 'api.anthropic.com';
  // Os modelos atuais só aceitam a amostragem padrão; os demais são renegociados se recusarem.
  let usarTemperatura = !/claude-(opus-(4-8|5)|sonnet-5|haiku-5|fable|mythos)/.test(cfg.modelo);
  let usarCache = true;
  // Recusa dos classificadores de segurança: o próprio serviço repete em outro modelo Claude.
  let usarReserva = oficial && /^claude-(opus-5|sonnet-5-[56]|fable-5-[12])/.test(cfg.modelo);
  const estado: EstadoFluxo = { ativo: true };

  const protocolo = (p: Pedido): Protocolo<AnthropicResponse> => ({
    url: `${conexao.baseUrl}/messages`,
    urlFluxo: `${conexao.baseUrl}/messages`,
    headers: () => ({
      'Content-Type': 'application/json',
      'x-api-key': conexao.chave,
      'anthropic-version': '2023-06-01',
      ...(usarReserva ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    }),
    corpo(fluxo) {
      // Ferramentas e instruções não mudam entre rodadas: é o que mantém o cache e o raciocínio válidos.
      const body: Record<string, unknown> = {
        model: cfg.modelo,
        max_tokens: p.maxTokens,
        system: usarCache ? [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }] : systemPrompt,
        messages,
      };
      if (usarCache && oficial) body.cache_control = { type: 'ephemeral' };
      if (usarTemperatura) body.temperature = clampTemp(cfg.temperatura, 1);
      if (usarReserva) body.fallbacks = 'default';
      if (tools.length) {
        body.tools = tools;
        if (!p.permitirChamadas) body.tool_choice = { type: 'none' };
      }
      if (fluxo) body.stream = true;
      return body;
    },
    ajustar(status, erro) {
      if (status !== 400 && status !== 422) return false;
      if (usarTemperatura && erroIndicaSemSuporteTemperatura(status, erro)) {
        usarTemperatura = false;
        return true;
      }
      if (usarReserva && /fallback|anthropic-beta/i.test(erro)) {
        usarReserva = false;
        return true;
      }
      if (usarCache && /cache_control/i.test(erro)) {
        usarCache = false;
        return true;
      }
      return false;
    },
    montador: montadorAnthropic,
  });

  return {
    semTexto: 'O modelo Claude não retornou texto na resposta.',
    async pedir(p) {
      const data = await pedirResposta(conexao, protocolo(p), estado, p.aoTexto);
      const blocos = Array.isArray(data.content) ? data.content : [];
      const chamadas = blocos
        .filter((b) => b.type === 'tool_use' && typeof b.name === 'string')
        .map((b, i) => ({ id: b.id || `tool_${messages.length}_${i}`, nome: b.name!, args: b.input }));
      const texto = blocos.filter((b) => b.type === 'text' && typeof b.text === 'string').map((b) => b.text!).join('\n');
      const motivo = data.stop_reason;
      let fim: Rodada['fim'] = 'ok';
      if (motivo === 'max_tokens' || motivo === 'model_context_window_exceeded') fim = 'tokens';
      else if (motivo === 'refusal') fim = 'recusa';
      else if (motivo === 'schema_enforcement_failed') fim = 'refazer';
      else if (motivo === 'pause_turn') fim = 'pausa';
      // `input` precisa ser objeto no histórico; o texto quebrado segue só para o erro devolvido ao modelo.
      const assistente = blocos.map((b) => (b.type === 'tool_use' && !ehObjeto(b.input) ? { ...b, input: {} } : b));
      const u = data.usage ?? {};
      const cache = num(u.cache_read_input_tokens);
      return {
        texto: limparRaciocinio(texto),
        chamadas,
        fim,
        assistente: { role: 'assistant', content: assistente } satisfies AnthropicMsg,
        uso: montarUso(num(u.input_tokens) + num(u.cache_creation_input_tokens) + cache, num(u.output_tokens), cache),
      };
    },
    anexarAssistente(r) {
      const msg = r.assistente as AnthropicMsg;
      if (msg.content.length) messages.push(msg);
    },
    anexarResultados(resultados) {
      messages.push({
        role: 'user',
        content: resultados.map((r) => ({
          type: 'tool_result',
          tool_use_id: r.id,
          content: r.conteudo,
          ...(r.erro ? { is_error: true } : {}),
        })),
      });
    },
    anexarPedido(texto) {
      const ultimo = messages[messages.length - 1];
      if (ultimo?.role === 'user' && Array.isArray(ultimo.content)) ultimo.content.push({ type: 'text', text: texto });
      else messages.push({ role: 'user', content: texto });
    },
  };
}

// ------------------------------------------------------------------ laço agêntico único

const PEDIDO_SINTESE = 'Com base nos dados já consultados pelas ferramentas acima, apresente a resposta final consolidada.';
const PEDIDO_CONTINUACAO = 'Continue exatamente de onde o texto parou, sem repetir, sem recomeçar e sem comentar a interrupção.';
const AVISO_CORTADA = '\n\n[Aviso: a resposta foi cortada pelo limite de tamanho e está incompleta. Peça para continuar ou aumente o limite de saída nas configurações de IA.]';

function somarUso(total: UsoTokens | undefined, novo: UsoTokens | undefined): UsoTokens | undefined {
  if (!novo) return total;
  const cache = (total?.cache ?? 0) + (novo.cache ?? 0);
  return {
    entrada: (total?.entrada ?? 0) + novo.entrada,
    saida: (total?.saida ?? 0) + novo.saida,
    ...(cache ? { cache } : {}),
  };
}

async function conduzirConversa(
  adaptador: Adaptador,
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas: number,
  maxTokensInicial: number,
  opcoes: OpcoesChat,
): Promise<{ resposta: string; ferramentasUsadas: UsoFerramentaIa[]; uso?: UsoTokens }> {
  const { sinal, aoEvento } = opcoes;
  // Falha na tela que acompanha não pode derrubar a consulta.
  const emitir = (e: EventoChat) => {
    try {
      aoEvento?.(e);
    } catch {
      /* ouvinte desconectado */
    }
  };
  const ferramentasUsadas: UsoFerramentaIa[] = [];
  const porNome = new Map(ferramentas.map((f) => [f.nome, f]));
  const vezes = new Map<string, number>();
  const memoria = new Map<string, Promise<{ valor: unknown; falhou: boolean }>>();
  let idEvento = 0;
  let naTela = '';
  let temFerramentas = ferramentas.length > 0;

  const mostrar = (pedaco: string) => {
    const trecho = naTela ? pedaco : pedaco.trimStart();
    if (!trecho) return;
    naTela += trecho;
    emitir({ tipo: 'texto', delta: trecho });
  };
  const descartar = () => {
    if (!naTela) return;
    naTela = '';
    emitir({ tipo: 'descartar_texto' });
  };

  interface Executada { valor: unknown; falhou: boolean; uso?: UsoFerramentaIa }

  const rodar = async (chamada: ChamadaModelo): Promise<Executada> => {
    const id = `f${++idEvento}`;
    const inicio = Date.now();
    emitir({ tipo: 'ferramenta_inicio', id, nome: chamada.nome });
    const encerrar = (r: Executada): Executada => {
      emitir({ tipo: 'ferramenta_fim', id, nome: chamada.nome, resumo: resumirResultado(r.valor), ms: Date.now() - inicio, ...(r.falhou ? { erro: true } : {}) });
      return r;
    };
    const ferramenta = porNome.get(chamada.nome);
    const conferidos = ferramenta
      ? conferirArgumentos(ferramenta, chamada.args)
      : { ok: false as const, erro: `A ferramenta "${chamada.nome}" não existe. Nomes válidos: ${[...porNome.keys()].join(', ') || 'nenhum'}.` };
    const chave = chaveDeChamada(chamada.nome, conferidos.ok ? conferidos.args : chamada.args);
    vezes.set(chave, (vezes.get(chave) ?? 0) + 1);
    if (!conferidos.ok) return encerrar({ valor: { erro: conferidos.erro }, falhou: true });

    const anterior = memoria.get(chave);
    if (anterior) return encerrar(await anterior);
    const execucao = (async () => {
      try {
        return { valor: await executor(chamada.nome, conferidos.args), falhou: false };
      } catch (e) {
        return { valor: { erro: e instanceof Error ? e.message : String(e) } as unknown, falhou: true };
      }
    })();
    memoria.set(chave, execucao);
    const r = await ateOSinal(execucao, sinal);
    // Falha pode ser passageira: não fica memorizada.
    if (r.falhou) memoria.delete(chave);
    return encerrar({ ...r, uso: { nome: chamada.nome, argumentos: conferidos.args, resumo: resumirResultado(r.valor) } });
  };

  const rodarTodas = async (chamadas: ChamadaModelo[]): Promise<Executada[]> => {
    const feitas = await Promise.all(chamadas.map(rodar));
    for (const f of feitas) if (f.uso) ferramentasUsadas.push(f.uso);
    return feitas;
  };

  let texto = '';
  let uso: UsoTokens | undefined;
  let maxTokens = maxTokensInicial;
  let rodadas = 0;
  let continuacoes = 0;
  let pausas = 0;
  let refez = false;
  let forcarSintese = false;

  emitir({ tipo: 'etapa', mensagem: 'Analisando a pergunta…' });

  for (;;) {
    if (sinal?.aborted) throw erroCancelado(sinal);
    const permitirChamadas = !forcarSintese && rodadas < maxRodadas && !texto;
    let bruto = '';
    let enviado = '';
    const aoTexto = aoEvento
      ? (delta: string) => {
          bruto += delta;
          const seguro = trechoSeguro(bruto, temFerramentas);
          if (seguro.startsWith(enviado)) {
            mostrar(seguro.slice(enviado.length));
            enviado = seguro;
          }
        }
      : undefined;

    let r: Rodada;
    try {
      r = await adaptador.pedir({ permitirChamadas, maxTokens, aoTexto });
    } catch (e) {
      if (!(e instanceof SemSuporteFerramentas) || !temFerramentas || !adaptador.dispensarFerramentas) throw e;
      // Modelo sem `tools`: o sistema consulta o que não exige argumentos e envia como contexto.
      temFerramentas = false;
      const semObrigatorios = ferramentas.filter((f) => {
        const req = (f.parametros as { required?: unknown }).required;
        return !Array.isArray(req) || req.length === 0;
      }).slice(0, 2);
      const feitas = await rodarTodas(semObrigatorios.map((f) => ({ id: '', nome: f.nome, args: {} })));
      adaptador.dispensarFerramentas(
        feitas.map((f, i) => `### Resultado de ${semObrigatorios[i]!.nome}\n${serializarFerramenta(f.valor, 12_000)}`).join('\n\n'),
      );
      continue;
    }
    uso = somarUso(uso, r.uso);

    if (r.fim === 'recusa') {
      texto = 'O modelo recusou responder a este pedido. Reformule a pergunta ou escolha outro modelo nas configurações de IA.';
      break;
    }
    if (r.fim === 'pausa' && pausas++ < 3) {
      adaptador.anexarAssistente(r);
      continue;
    }
    if (r.fim === 'refazer' && !refez) {
      refez = true;
      descartar();
      mostrar(texto);
      continue;
    }
    if (r.chamadas.length && permitirChamadas && r.fim === 'ok') {
      descartar();
      adaptador.anexarAssistente(r);
      emitir({ tipo: 'etapa', mensagem: 'Consultando os dados da empresa…' });
      const feitas = await rodarTodas(r.chamadas);
      adaptador.anexarResultados(
        r.chamadas.map((c, i) => ({ id: c.id, nome: c.nome, conteudo: serializarFerramenta(feitas[i]!.valor), erro: feitas[i]!.falhou })),
      );
      rodadas++;
      // Três vezes a mesma chamada é laço: não adianta continuar consultando.
      forcarSintese = [...vezes.values()].some((n) => n >= 3);
      if (forcarSintese || rodadas >= maxRodadas) adaptador.anexarPedido(PEDIDO_SINTESE);
      emitir({ tipo: 'etapa', mensagem: 'Preparando a resposta…' });
      continue;
    }
    if (r.fim === 'tokens' && continuacoes < MAX_CONTINUACOES) {
      continuacoes++;
      if (r.texto.trim() && !r.chamadas.length) {
        texto += r.texto;
        adaptador.anexarAssistente(r);
        adaptador.anexarPedido(PEDIDO_CONTINUACAO);
      } else {
        // Cortou antes do texto ou no meio de uma chamada: refaz com mais espaço.
        maxTokens = Math.min(MAX_TOKENS_TETO, maxTokens * 2);
        descartar();
        mostrar(texto);
      }
      continue;
    }
    texto += r.texto;
    if (r.fim === 'bloqueio' && !texto.trim()) {
      texto = 'O modelo não retornou resposta: o filtro de segurança do provedor bloqueou o pedido. Reformule a pergunta.';
    } else if (r.fim === 'bloqueio') {
      texto += '\n\n[Aviso: o provedor interrompeu a resposta pelo filtro de segurança.]';
    } else if (r.fim === 'tokens') {
      texto = texto.trim()
        ? texto.trimEnd() + AVISO_CORTADA
        : 'O modelo não retornou conteúdo antes de atingir o limite de tamanho. Aumente o limite de saída nas configurações de IA.';
    }
    break;
  }

  const resposta = texto.trim() || (rodadas ? 'Não foi possível concluir a síntese.' : adaptador.semTexto);
  // A tela termina sempre igual à resposta devolvida, com ou sem streaming.
  if (aoEvento) {
    if (!resposta.startsWith(naTela)) descartar();
    mostrar(resposta.slice(naTela.length));
  }
  return { resposta, ferramentasUsadas, ...(uso ? { uso } : {}) };
}

// ------------------------------------------------------------------ API pública

function prepararConexao(cfg: ConfigIaCofre, sinal?: AbortSignal): Conexao {
  const baseUrl = validarUrlProvedor(cfg.baseUrl);
  const preset = PRESETS_IA.find((p) => p.id === cfg.presetId);
  if (preset?.requerChave && !cfg.chaveApi?.trim()) {
    throw new Error(`O provedor ${preset.nome} exige uma chave de API configurada.`);
  }
  return { baseUrl, local: ehLocal(baseUrl), chave: cfg.chaveApi?.trim() ?? '', sinal };
}

export async function executarChatComFerramentas(
  cfg: ConfigIaCofre,
  systemPrompt: string,
  mensagens: MensagemChat[],
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas = 6,
  opcoes: OpcoesChat = {},
): Promise<ResultadoChatIa> {
  const conexao = prepararConexao(cfg, opcoes.sinal);
  const modelo = (cfg.modelo ?? '').trim();
  if (!modelo) throw new Error('Informe o nome do modelo de IA nas configurações.');
  conexao.aviso = (mensagem) => {
    try {
      opcoes.aoEvento?.({ tipo: 'etapa', mensagem });
    } catch {
      /* ouvinte desconectado */
    }
  };

  const partida: Partida = {
    conexao,
    cfg: { ...cfg, baseUrl: conexao.baseUrl, modelo },
    systemPrompt,
    mensagens: mensagens.length ? mensagens : [{ role: 'user', content: 'Olá.' }],
    ferramentas,
  };
  const criar = { openai_compat: adaptadorOpenAi, gemini: adaptadorGemini, anthropic: adaptadorAnthropic }[cfg.provedor];
  if (!criar) throw new Error(`Provedor de IA não suportado: ${String(cfg.provedor)}`);

  const r = await conduzirConversa(
    criar(partida),
    ferramentas,
    executor,
    Math.min(12, Math.max(1, Math.round(maxRodadas))),
    clampMaxTokens(cfg.maxTokens),
    opcoes,
  );
  return { ...r, provedor: cfg.provedor, modelo };
}

/** Modelos que o servidor configurado oferece de fato, para a pessoa escolher na tela. */
export async function listarModelosIa(cfg: ConfigIaCofre, sinal?: AbortSignal): Promise<string[]> {
  const conexao = prepararConexao(cfg, sinal);
  const { chave, baseUrl } = conexao;
  if (!chave && cfg.provedor !== 'openai_compat') throw new Error('Informe a chave de API para listar os modelos.');

  const headers: Record<string, string> =
    cfg.provedor === 'gemini' ? { 'x-goog-api-key': chave }
      : cfg.provedor === 'anthropic' ? { 'x-api-key': chave, 'anthropic-version': '2023-06-01' }
        : chave ? { Authorization: `Bearer ${chave}` } : {};
  const nomes = new Set<string>();
  let consulta = cfg.provedor === 'gemini' ? '?pageSize=1000' : cfg.provedor === 'anthropic' ? '?limit=1000' : '';

  for (let pagina = 0; pagina < 10; pagina++) {
    const { resp, relogio } = await enviar(conexao, `${baseUrl}/models${consulta}`, { method: 'GET', headers }, TEMPOS_IA.listarMs);
    let json: unknown;
    try {
      if (!resp.ok) throw new Error(await lerErroHttp(resp, conexao));
      json = await ateOSinal(resp.json(), relogio.sinal).catch(() => {
        throw new Error('O servidor não devolveu uma lista de modelos. Confira a URL base.');
      });
    } finally {
      relogio.parar();
    }
    const corpo = ehObjeto(json) ? json : {};
    const lista = cfg.provedor === 'gemini' ? corpo.models : corpo.data;
    if (!Array.isArray(lista)) throw new Error('O servidor não devolveu uma lista de modelos. Confira a URL base.');
    for (const item of lista as unknown[]) {
      if (!ehObjeto(item)) continue;
      if (cfg.provedor === 'gemini') {
        const metodos = item.supportedGenerationMethods;
        if (Array.isArray(metodos) && !metodos.includes('generateContent')) continue;
        if (typeof item.name === 'string') nomes.add(item.name.replace(/^models\//, ''));
      } else if (typeof item.id === 'string') nomes.add(item.id);
    }
    if (cfg.provedor === 'gemini' && typeof corpo.nextPageToken === 'string' && corpo.nextPageToken) {
      consulta = `?pageSize=1000&pageToken=${encodeURIComponent(corpo.nextPageToken)}`;
    } else if (cfg.provedor === 'anthropic' && corpo.has_more === true && typeof corpo.last_id === 'string') {
      consulta = `?limit=1000&after_id=${encodeURIComponent(corpo.last_id)}`;
    } else break;
  }
  return [...nomes].sort().slice(0, 1000);
}

export async function testarConexaoIa(
  cfg: ConfigIaCofre,
): Promise<{ ok: boolean; modelo: string; latenciaMs: number; resposta?: string; erro?: string }> {
  const inicio = Date.now();
  const modelo = (cfg.modelo ?? '').trim();
  try {
    const local = ehLocal(validarUrlProvedor(cfg.baseUrl));
    const res = await executarChatComFerramentas(
      // Folga para o raciocínio de modelos atuais; um "OK" consome muito menos que isso.
      { ...cfg, temperatura: 0, maxTokens: Math.min(cfg.maxTokens || 2048, 2048) },
      'Você está respondendo a um teste de conectividade. Responda apenas com "OK".',
      [{ role: 'user', content: 'Responda apenas OK.' }],
      [],
      async () => ({}),
      1,
      { sinal: AbortSignal.timeout(local ? TEMPOS_IA.testeLocalMs : TEMPOS_IA.testeMs) },
    );
    if (!res.resposta.trim() || /^(O modelo .*(não retornou|recusou)|Não foi possível concluir)/i.test(res.resposta))
      throw new Error('Modelo sem resposta textual. Verifique o modelo e o limite de saída.');
    return {
      ok: true,
      modelo: res.modelo,
      latenciaMs: Date.now() - inicio,
      resposta: res.resposta.slice(0, 200),
    };
  } catch (e) {
    return {
      ok: false,
      modelo,
      latenciaMs: Date.now() - inicio,
      erro: sanitizarErro(e instanceof Error ? e.message : String(e), cfg.chaveApi),
    };
  }
}
