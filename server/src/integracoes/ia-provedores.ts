/**
 * Conector Universal de IA — suporta provedores em nuvem e modelos 100% locais
 * usando exclusivamente `fetch` nativo do Node.js (zero dependências externas).
 *
 * Protocolos suportados:
 * - `openai_compat`: OpenAI, DeepSeek, Groq, OpenRouter, LM Studio, Ollama, endpoints customizados
 * - `gemini`: Google Gemini API (v1beta) com `x-goog-api-key` em header
 * - `anthropic`: Anthropic Messages API (`anthropic-version: 2023-06-01`)
 */
import type { ConfigIaCofre, TipoProvedorIa } from './cofre.js';
import type { FerramentaIa } from './ferramentas-base.js';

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
    modeloPadrao: 'gemini-2.5-flash',
    modelosSugeridos: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    requerChave: true,
    local: false,
    descricao: 'API oficial do Google AI Studio com suporte nativo a tool calling e ampla janela de contexto.',
  },
  {
    id: 'openai',
    nome: 'OpenAI',
    provedor: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    modeloPadrao: 'gpt-4.1-mini',
    modelosSugeridos: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
    requerChave: true,
    local: false,
    descricao: 'Modelos GPT-4.1 e GPT-4o via API oficial da OpenAI.',
  },
  {
    id: 'anthropic',
    nome: 'Anthropic Claude',
    provedor: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modeloPadrao: 'claude-sonnet-4-5',
    modelosSugeridos: ['claude-sonnet-4-5', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    requerChave: true,
    local: false,
    descricao: 'Família Claude via Anthropic Messages API com raciocínio analítico e tool use nativo.',
  },
  {
    id: 'deepseek',
    nome: 'DeepSeek',
    provedor: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    modeloPadrao: 'deepseek-chat',
    modelosSugeridos: ['deepseek-chat', 'deepseek-reasoner'],
    requerChave: true,
    local: false,
    descricao: 'Modelos DeepSeek compatíveis com o padrão OpenAI com excelente custo-benefício.',
  },
  {
    id: 'groq',
    nome: 'Groq',
    provedor: 'openai_compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    modeloPadrao: 'llama-3.3-70b-versatile',
    modelosSugeridos: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'],
    requerChave: true,
    local: false,
    descricao: 'Inferência ultrarrápida em LPU com modelos abertos (Llama, Qwen).',
  },
  {
    id: 'openrouter',
    nome: 'OpenRouter',
    provedor: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    modeloPadrao: 'google/gemini-2.5-flash',
    modelosSugeridos: [
      'google/gemini-2.5-flash',
      'anthropic/claude-sonnet-4.5',
      'openai/gpt-4.1-mini',
      'deepseek/deepseek-chat',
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
}

export type ExecutorFerramenta = (nome: string, args: Record<string, unknown>) => Promise<unknown>;

const TIMEOUT_MS = 45_000;
const MAX_CARACTERES_FERRAMENTA = 28_000;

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

// Repete uma única vez somente quando o provedor indica falha temporária e não houve resposta utilizável.
async function enviarAoProvedor(url: string, init: RequestInit): Promise<Response> {
  const opcoes: RequestInit = { ...init, redirect: 'error' };
  const primeira = await fetch(url, opcoes);
  if (![429,502,503,504,529].includes(primeira.status)) return primeira;
  const pausa = Number(primeira.headers.get('retry-after') ?? '1');
  if (!Number.isFinite(pausa) || pausa < 0 || pausa > 5) return primeira;
  await primeira.body?.cancel();
  await new Promise(resolve => setTimeout(resolve, pausa * 1000));
  return fetch(url, opcoes);
}

// ------------------------------------------------------------------ auxiliares

function sanitizarErro(msg: string, chaveApi?: string): string {
  let out = msg || 'Erro desconhecido ao comunicar com o provedor de IA.';
  if (chaveApi && chaveApi.length >= 6) {
    out = out.split(chaveApi).join('[CHAVE_OCULTADA]');
  }
  return out.slice(0, 600);
}

function erroDeFetch(err: unknown, chaveApi?: string): Error {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      return new Error('Tempo limite excedido (45s) aguardando resposta do provedor de IA.');
    }
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    if (cause?.code === 'ECONNREFUSED') {
      return new Error('Conexão recusada pelo servidor de IA. Verifique se o serviço (ex.: LM Studio/Ollama) está em execução e se a URL está correta.');
    }
    return new Error(sanitizarErro(err.message, chaveApi));
  }
  return new Error(sanitizarErro(String(err), chaveApi));
}

async function lerErroHttp(resp: Response, chaveApi?: string): Promise<string> {
  let detalhe = '';
  try {
    const txt = await resp.text();
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      const errObj = json.error as Record<string, unknown> | string | undefined;
      if (typeof errObj === 'string') detalhe = errObj;
      else if (errObj && typeof errObj === 'object' && typeof errObj.message === 'string') detalhe = errObj.message;
      else if (typeof json.message === 'string') detalhe = json.message;
      else detalhe = txt.slice(0, 350);
    } catch {
      detalhe = txt.slice(0, 350);
    }
  } catch {
    detalhe = resp.statusText;
  }
  const limpo = sanitizarErro(detalhe.trim(), chaveApi);
  if (resp.status === 401 || resp.status === 403) {
    return `Autenticação recusada pelo provedor (${resp.status}): ${limpo || 'verifique a chave de API configurada.'}`;
  }
  if (resp.status === 429) {
    return `Limite de requisições/cota atingido no provedor (429): ${limpo || 'aguarde e tente novamente.'}`;
  }
  return `Erro HTTP ${resp.status} do provedor de IA${limpo ? `: ${limpo}` : ''}`;
}

function resumirResultado(valor: unknown): string {
  if (valor === null || valor === undefined) return 'Sem dados';
  if (typeof valor === 'string') return valor.slice(0, 220);
  if (typeof valor === 'object') {
    const o = valor as Record<string, unknown>;
    if (typeof o.erro === 'string') return `Erro: ${o.erro.slice(0, 200)}`;
    if (typeof o.resumo === 'string') return o.resumo.slice(0, 220);
    const chaves = Object.keys(o);
    const partes: string[] = [];
    for (const k of chaves.slice(0, 6)) {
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

function serializarFerramenta(valor: unknown): string {
  let texto: string;
  try {
    texto = typeof valor === 'string' ? valor : JSON.stringify(valor);
  } catch {
    texto = String(valor);
  }
  if (texto.length <= MAX_CARACTERES_FERRAMENTA) return texto;
  return `${texto.slice(0, MAX_CARACTERES_FERRAMENTA)}\n... [conteúdo truncado por limite de tamanho]`;
}

async function executarFerramentaSegura(
  executor: ExecutorFerramenta,
  nome: string,
  args: Record<string, unknown>,
  ferramentasUsadas: UsoFerramentaIa[],
): Promise<unknown> {
  try {
    const res = await executor(nome, args);
    ferramentasUsadas.push({ nome, argumentos: args, resumo: resumirResultado(res) });
    return res;
  } catch (e) {
    const erro = { erro: e instanceof Error ? e.message : String(e) };
    ferramentasUsadas.push({ nome, argumentos: args, resumo: resumirResultado(erro) });
    return erro;
  }
}

function clampTemp(v: number | undefined, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0.2;
  return Math.min(max, Math.max(0, v));
}

function clampMaxTokens(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 2048;
  return Math.min(32768, Math.max(64, Math.round(v)));
}

function parseArgsJson(bruto: unknown): Record<string, unknown> {
  if (bruto && typeof bruto === 'object' && !Array.isArray(bruto)) {
    return bruto as Record<string, unknown>;
  }
  if (typeof bruto === 'string' && bruto.trim()) {
    try {
      const parsed = JSON.parse(bruto);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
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

// ------------------------------------------------------------------ OpenAI-compatible

interface OpenAiToolCall {
  id: string;
  type?: string;
  function: { name: string; arguments: string };
}

interface OpenAiMsg {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  name?: string;
}

interface OpenAiResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | Array<{ type?: string; text?: string }> | null;
      tool_calls?: OpenAiToolCall[];
    };
    finish_reason?: string;
  }>;
}

function extrairTextoOpenAi(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

async function chatOpenAiCompat(
  cfg: ConfigIaCofre,
  baseUrl: string,
  systemPrompt: string,
  mensagens: MensagemChat[],
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas: number,
): Promise<ResultadoChatIa> {
  const ferramentasUsadas: UsoFerramentaIa[] = [];
  const historico: OpenAiMsg[] = [
    { role: 'system', content: systemPrompt },
    ...mensagens.map((m) => ({ role: m.role, content: m.content })),
  ];

  const toolsPayload = ferramentas.map((f) => ({
    type: 'function' as const,
    function: {
      name: f.nome,
      description: f.descricao,
      parameters: f.parametros,
    },
  }));

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.chaveApi?.trim()) {
    headers.Authorization = `Bearer ${cfg.chaveApi.trim()}`;
  }
  if (baseUrl.includes('openrouter.ai')) {
    headers['X-Title'] = 'Folha eSocial Local';
  }

  let usarTemperatura = true;
  let usarMaxCompletionTokens = false;

  const chamar = async (incluirTools: boolean): Promise<{ ok: true; data: OpenAiResponse } | { ok: false; status: number; erro: string }> => {
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const body: Record<string, unknown> = {
        model: cfg.modelo,
        messages: historico,
      };
      if (usarTemperatura) body.temperature = clampTemp(cfg.temperatura, 2);
      if (usarMaxCompletionTokens) body.max_completion_tokens = clampMaxTokens(cfg.maxTokens);
      else body.max_tokens = clampMaxTokens(cfg.maxTokens);

      if (incluirTools && toolsPayload.length > 0) {
        body.tools = toolsPayload;
        body.tool_choice = 'auto';
      }

      let resp: Response;
      try {
        resp = await enviarAoProvedor(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw erroDeFetch(e, cfg.chaveApi);
      }

      if (!resp.ok) {
        const erro = await lerErroHttp(resp, cfg.chaveApi);
        if (usarTemperatura && erroIndicaSemSuporteTemperatura(resp.status, erro)) {
          usarTemperatura = false;
          continue;
        }
        if (!usarMaxCompletionTokens && erroIndicaMaxCompletionTokens(resp.status, erro)) {
          usarMaxCompletionTokens = true;
          continue;
        }
        return { ok: false, status: resp.status, erro };
      }

      const data = (await resp.json()) as OpenAiResponse;
      return { ok: true, data };
    }
    return { ok: false, status: 400, erro: 'Falha ao negociar parâmetros compatíveis com o modelo de IA.' };
  };

  let suportaTools = toolsPayload.length > 0;

  for (let rodada = 0; rodada < maxRodadas; rodada++) {
    const r = await chamar(suportaTools);
    if (!r.ok) {
      if (suportaTools && erroIndicaSemSuporteTools(r.status, r.erro)) {
        // Fallback automático: provedor/modelo local não suporta `tools`.
        // Coleta contexto determinístico de ferramentas sem argumentos obrigatórios e reenvia direto.
        suportaTools = false;
        const blocosContexto: string[] = [];
        for (const f of ferramentas) {
          const req = (f.parametros as { required?: unknown }).required;
          const semObrigatorios = !Array.isArray(req) || req.length === 0;
          if (semObrigatorios && blocosContexto.length < 2) {
            const dado = await executarFerramentaSegura(executor, f.nome, {}, ferramentasUsadas);
            blocosContexto.push(`### Resultado de ${f.nome}\n${serializarFerramenta(dado)}`);
          }
        }
        if (blocosContexto.length > 0) {
          const contextoLimitado = blocosContexto
            .map((b) => (b.length > 12_000 ? `${b.slice(0, 12_000)}\n... [truncado]` : b))
            .join('\n\n');
          historico[0] = {
            role: 'system',
            content:
              `${systemPrompt}\n\n[Modo compatibilidade sem tool calling — dados reais já consultados automaticamente pelo sistema]:\n` +
              contextoLimitado,
          };
        }
        const retry = await chamar(false);
        if (!retry.ok) throw new Error(retry.erro);
        const textoFallback = extrairTextoOpenAi(retry.data.choices?.[0]?.message?.content).trim();
        return {
          resposta: textoFallback || 'O modelo não retornou conteúdo.',
          ferramentasUsadas,
          provedor: cfg.provedor,
          modelo: cfg.modelo,
        };
      }
      throw new Error(r.erro);
    }

    const msg = r.data.choices?.[0]?.message;
    if (!msg) throw new Error('Resposta vazia do provedor OpenAI-compatível.');

    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length === 0) {
      return {
        resposta: extrairTextoOpenAi(msg.content).trim() || 'O modelo não retornou conteúdo.',
        ferramentasUsadas,
        provedor: cfg.provedor,
        modelo: cfg.modelo,
      };
    }

    historico.push({
      ...msg,
      role: 'assistant',
      content: typeof msg.content === 'string' ? msg.content : extrairTextoOpenAi(msg.content) || null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      const nome = tc.function?.name || '';
      const args = parseArgsJson(tc.function?.arguments);
      const res = await executarFerramentaSegura(executor, nome, args, ferramentasUsadas);
      historico.push({
        role: 'tool',
        tool_call_id: tc.id || `call_${rodada}_${nome}`,
        name: nome,
        content: serializarFerramenta(res),
      });
    }
  }

  // Rodada final de síntese sem novas chamadas de ferramenta
  historico.push({
    role: 'user',
    content: 'Com base nos dados já consultados pelas ferramentas acima, apresente a resposta final consolidada.',
  });
  const finalResp = await chamar(false);
  if (!finalResp.ok) throw new Error(finalResp.erro);
  return {
    resposta: extrairTextoOpenAi(finalResp.data.choices?.[0]?.message?.content).trim() || 'Não foi possível concluir a síntese.',
    ferramentasUsadas,
    provedor: cfg.provedor,
    modelo: cfg.modelo,
  };
}

// ------------------------------------------------------------------ Google Gemini

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  [k: string]: unknown;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { role?: string; parts?: GeminiPart[] };
    finishReason?: string;
  }>;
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

function envolverRespostaGemini(valor: unknown): Record<string, unknown> {
  if (valor && typeof valor === 'object' && !Array.isArray(valor)) {
    const serializado = serializarFerramenta(valor);
    try {
      return JSON.parse(serializado) as Record<string, unknown>;
    } catch {
      return { resultado: serializado };
    }
  }
  return { resultado: valor ?? null };
}

async function chatGemini(
  cfg: ConfigIaCofre,
  baseUrl: string,
  systemPrompt: string,
  mensagens: MensagemChat[],
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas: number,
): Promise<ResultadoChatIa> {
  if (!cfg.chaveApi?.trim()) {
    throw new Error('Informe a chave de API do Google Gemini nas configurações.');
  }

  const ferramentasUsadas: UsoFerramentaIa[] = [];
  const contents: GeminiContent[] = [];
  for (const m of mensagens) {
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    if (!contents.length && role === 'model') continue;
    const ultimo = contents[contents.length - 1];
    if (ultimo && ultimo.role === role) {
      ultimo.parts.push({ text: m.content });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (!contents.length) {
    contents.push({ role: 'user', parts: [{ text: 'Olá.' }] });
  }

  const functionDeclarations = ferramentas.map((f) => ({
    name: f.nome,
    description: f.descricao,
    parameters: limparSchemaGemini(f.parametros),
  }));

  const endpoint = `${baseUrl}/models/${encodeURIComponent(cfg.modelo)}:generateContent`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-goog-api-key': cfg.chaveApi.trim(),
  };

  let usarTemperatura = true;

  const chamar = async (incluirTools: boolean): Promise<GeminiResponse> => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const generationConfig: Record<string, unknown> = {
        maxOutputTokens: clampMaxTokens(cfg.maxTokens),
      };
      if (usarTemperatura) generationConfig.temperature = clampTemp(cfg.temperatura, 2);

      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig,
      };
      if (incluirTools && functionDeclarations.length > 0) {
        body.tools = [{ functionDeclarations }];
      }

      let resp: Response;
      try {
        resp = await enviarAoProvedor(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw erroDeFetch(e, cfg.chaveApi);
      }

      if (!resp.ok) {
        const erro = await lerErroHttp(resp, cfg.chaveApi);
        if (usarTemperatura && erroIndicaSemSuporteTemperatura(resp.status, erro)) {
          usarTemperatura = false;
          continue;
        }
        throw new Error(erro);
      }
      return (await resp.json()) as GeminiResponse;
    }
    throw new Error('Falha ao negociar parâmetros compatíveis com o modelo Gemini.');
  };

  for (let rodada = 0; rodada < maxRodadas; rodada++) {
    const data = await chamar(functionDeclarations.length > 0);
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.filter((p) => p.functionCall && typeof p.functionCall.name === 'string');

    if (calls.length === 0) {
      const texto = parts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!)
        .join('\n')
        .trim();
      return {
        resposta: texto || 'O modelo Gemini não retornou texto na resposta.',
        ferramentasUsadas,
        provedor: cfg.provedor,
        modelo: cfg.modelo,
      };
    }

    contents.push({ role: 'model', parts });
    const respostasParts: GeminiPart[] = [];
    for (const p of calls) {
      const fc = p.functionCall!;
      const args = parseArgsJson(fc.args);
      const res = await executarFerramentaSegura(executor, fc.name, args, ferramentasUsadas);
      respostasParts.push({
        functionResponse: {
          name: fc.name,
          response: envolverRespostaGemini(res),
        },
      });
    }
    contents.push({ role: 'user', parts: respostasParts });
  }

  contents.push({
    role: 'user',
    parts: [{ text: 'Com base nos resultados das ferramentas acima, elabore a resposta final consolidada.' }],
  });
  const finalData = await chamar(false);
  const finalTexto = (finalData.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text!)
    .join('\n')
    .trim();

  return {
    resposta: finalTexto || 'Não foi possível concluir a síntese.',
    ferramentasUsadas,
    provedor: cfg.provedor,
    modelo: cfg.modelo,
  };
}

// ------------------------------------------------------------------ Anthropic Claude

interface AnthropicBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string;
}

interface AnthropicMsg {
  role: 'user' | 'assistant';
  content: string | AnthropicBlock[];
}

interface AnthropicResponse {
  content?: AnthropicBlock[];
  stop_reason?: string;
}

async function chatAnthropic(
  cfg: ConfigIaCofre,
  baseUrl: string,
  systemPrompt: string,
  mensagens: MensagemChat[],
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas: number,
): Promise<ResultadoChatIa> {
  if (!cfg.chaveApi?.trim()) {
    throw new Error('Informe a chave de API da Anthropic nas configurações.');
  }

  const ferramentasUsadas: UsoFerramentaIa[] = [];
  const messages: AnthropicMsg[] = [];
  for (const m of mensagens) {
    if (!messages.length && m.role === 'assistant') continue;
    const ultimo = messages[messages.length - 1];
    if (ultimo && ultimo.role === m.role && typeof ultimo.content === 'string') {
      ultimo.content = `${ultimo.content}\n\n${m.content}`;
    } else {
      messages.push({ role: m.role, content: m.content });
    }
  }
  if (!messages.length) {
    messages.push({ role: 'user', content: 'Olá.' });
  }

  const toolsPayload = ferramentas.map((f) => ({
    name: f.nome,
    description: f.descricao,
    input_schema: f.parametros,
  }));

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': cfg.chaveApi.trim(),
    'anthropic-version': '2023-06-01',
  };

  let usarTemperatura = true;

  const chamar = async (incluirTools: boolean): Promise<AnthropicResponse> => {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const body: Record<string, unknown> = {
        model: cfg.modelo,
        max_tokens: clampMaxTokens(cfg.maxTokens),
        system: systemPrompt,
        messages,
      };
      if (usarTemperatura) body.temperature = clampTemp(cfg.temperatura, 1);
      if (incluirTools && toolsPayload.length > 0) {
        body.tools = toolsPayload;
      }

      let resp: Response;
      try {
        resp = await enviarAoProvedor(`${baseUrl}/messages`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw erroDeFetch(e, cfg.chaveApi);
      }

      if (!resp.ok) {
        const erro = await lerErroHttp(resp, cfg.chaveApi);
        if (usarTemperatura && erroIndicaSemSuporteTemperatura(resp.status, erro)) {
          usarTemperatura = false;
          continue;
        }
        throw new Error(erro);
      }
      return (await resp.json()) as AnthropicResponse;
    }
    throw new Error('Falha ao negociar parâmetros compatíveis com o modelo Anthropic.');
  };

  for (let rodada = 0; rodada < maxRodadas; rodada++) {
    const data = await chamar(toolsPayload.length > 0);
    const blocos = Array.isArray(data.content) ? data.content : [];
    const usos = blocos.filter((b) => b.type === 'tool_use' && typeof b.name === 'string');

    if (usos.length === 0) {
      const texto = blocos
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text!)
        .join('\n')
        .trim();
      return {
        resposta: texto || 'O modelo Claude não retornou texto na resposta.',
        ferramentasUsadas,
        provedor: cfg.provedor,
        modelo: cfg.modelo,
      };
    }

    messages.push({ role: 'assistant', content: blocos });
    const resultados: AnthropicBlock[] = [];
    for (const u of usos) {
      const args = parseArgsJson(u.input);
      const res = await executarFerramentaSegura(executor, u.name!, args, ferramentasUsadas);
      resultados.push({
        type: 'tool_result',
        tool_use_id: u.id || `tool_${rodada}_${u.name}`,
        content: serializarFerramenta(res),
      });
    }
    messages.push({ role: 'user', content: resultados });
  }

  messages.push({
    role: 'user',
    content: 'Com base nos dados já obtidos pelas ferramentas, apresente a resposta final consolidada.',
  });
  const finalData = await chamar(false);
  const finalTexto = (finalData.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!)
    .join('\n')
    .trim();

  return {
    resposta: finalTexto || 'Não foi possível concluir a síntese.',
    ferramentasUsadas,
    provedor: cfg.provedor,
    modelo: cfg.modelo,
  };
}

// ------------------------------------------------------------------ API pública

export async function executarChatComFerramentas(
  cfg: ConfigIaCofre,
  systemPrompt: string,
  mensagens: MensagemChat[],
  ferramentas: FerramentaIa[],
  executor: ExecutorFerramenta,
  maxRodadas = 6,
): Promise<ResultadoChatIa> {
  const baseUrl = validarUrlProvedor(cfg.baseUrl);
  const modelo = (cfg.modelo ?? '').trim();
  if (!modelo) throw new Error('Informe o nome do modelo de IA nas configurações.');

  const preset = PRESETS_IA.find((p) => p.id === cfg.presetId);
  if (preset?.requerChave && !cfg.chaveApi?.trim()) {
    throw new Error(`O provedor ${preset.nome} exige uma chave de API configurada.`);
  }

  const limpo: ConfigIaCofre = { ...cfg, baseUrl, modelo };
  const rodadas = Math.min(12, Math.max(1, Math.round(maxRodadas)));
  const msgsValidas: MensagemChat[] = mensagens.length
    ? mensagens
    : [{ role: 'user', content: 'Olá.' }];

  switch (limpo.provedor) {
    case 'gemini':
      return chatGemini(limpo, baseUrl, systemPrompt, msgsValidas, ferramentas, executor, rodadas);
    case 'anthropic':
      return chatAnthropic(limpo, baseUrl, systemPrompt, msgsValidas, ferramentas, executor, rodadas);
    case 'openai_compat':
      return chatOpenAiCompat(limpo, baseUrl, systemPrompt, msgsValidas, ferramentas, executor, rodadas);
    default:
      throw new Error(`Provedor de IA não suportado: ${String(limpo.provedor)}`);
  }
}

export async function testarConexaoIa(
  cfg: ConfigIaCofre,
): Promise<{ ok: boolean; modelo: string; latenciaMs: number; resposta?: string; erro?: string }> {
  const inicio = Date.now();
  const modelo = (cfg.modelo ?? '').trim();
  try {
    validarUrlProvedor(cfg.baseUrl);
    const res = await executarChatComFerramentas(
      { ...cfg, temperatura: 0, maxTokens: Math.min(cfg.maxTokens || 512, 512) },
      'Você está respondendo a um teste de conectividade. Responda apenas com "OK".',
      [{ role: 'user', content: 'Responda apenas OK.' }],
      [],
      async () => ({}),
      1,
    );
    if (!res.resposta.trim() || /^(O modelo .*não retornou|Não foi possível concluir)/i.test(res.resposta))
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
