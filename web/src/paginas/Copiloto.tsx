import './Copiloto.css';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api, qs } from '../api';
import {
  Aviso,
  Campo,
  CartaoKpi,
  Erro,
  Etiqueta,
  ModalConfirmacao,
  SemEmpresa,
  Skeleton,
  Tabs,
  Vazio,
} from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, dataHora, documentoEmpresa, moeda } from '../formato';
import {
  IconeAjustes,
  IconeAlerta,
  IconeCheck,
  IconeChave,
  IconeEnviar,
  IconeEscudo,
  IconeLixeira,
  IconeRadar,
  IconeRobo,
  IconeSeta,
  IconeSincronizar,
  IconeSparkles,
  IconeUsuarios,
} from '../icones';

type AbaCopiloto = 'raio-x' | 'chat' | 'config';

interface PresetIa {
  id: string;
  nome: string;
  provedor: string;
  baseUrl: string;
  modeloPadrao: string;
  modelosSugeridos?: string[];
  requerChave: boolean;
  local: boolean;
  descricao: string;
}

interface ConfigCopiloto {
  configurado: boolean;
  presetId?: string;
  provedor?: string;
  baseUrl?: string;
  modelo?: string;
  temChave?: boolean;
  chaveMascarada?: string;
  mascararPii: boolean;
  temperatura: number;
  maxTokens: number;
  atualizadoEm?: string;
}

interface RespConfigCopiloto {
  config: ConfigCopiloto;
  presets: PresetIa[];
}

interface RespTesteIa {
  ok: boolean;
  modelo?: string;
  latenciaMs?: number;
  resposta?: string;
  erro?: string;
}

interface RaioXAlertaRubrica {
  codigo?: string;
  codRubr?: string;
  ideTabRubr?: string;
  descricao?: string;
  dscRubr?: string;
  natureza?: string;
  natRubr?: string;
  tipo?: string;
  tpRubr?: string;
  incCP?: string;
  incIRRF?: string;
  incFGTS?: string;
  codIncCP?: string;
  codIncIRRF?: string;
  codIncFGTS?: string;
  severidade?: string;
  nivel?: string;
  motivo?: string;
  mensagem?: string;
  semS1010?: boolean;
}

interface ChecklistItem {
  id: string;
  titulo: string;
  status: string;
  detalhe: string;
  rota?: string;
}

interface RaioXCompetencia {
  competencia: string;
  trabalhadores?: number;
  proventos?: number;
  descontos?: number;
  liquidoCalculado?: number;
  fechada?: boolean;
  fechamento?: string;
  divergencias?: number;
  pendencias?: number;
}

interface RespRaioX {
  empresa: string | { chave?: string; razaoSocial?: string | null; documento?: string | null };
  saude: {
    nota: number;
    nivel: string;
    resumo: string;
  };
  forcaTrabalho: {
    total: number;
    ativos: number;
    desligados: number;
    afastados: number;
    semS2200: number;
  };
  competencias?: RaioXCompetencia[];
  rubricas: {
    totalS1010: number;
    semS1010: string[];
    alertas: RaioXAlertaRubrica[];
  };
  monitorEnvios?: {
    totais?: {
      ativos?: number;
      retificacoes?: number;
      exclusoes?: number;
      fechamentos?: number;
      semRecibo?: number;
      ultimoEnvio?: string | null;
      ultimoFechamento?: string | null;
    };
    ultimoEnvio?: string | null;
    ultimoFechamento?: string | null;
  };
  checklistOnboarding: ChecklistItem[];
}

interface FerramentaUsada {
  nome: string;
  resumo: string;
}

interface AcaoSugerida {
  rotulo: string;
  rota: string;
}

interface MensagemChat {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  criadoEm: string;
  ferramentasUsadas?: FerramentaUsada[];
  acoesSugeridas?: AcaoSugerida[];
  mascaradoPii?: boolean;
  provedor?: string;
  modelo?: string;
  erro?: boolean;
}

interface ResumoConversa { id: string; titulo: string; revisao: number; atualizada: string }
interface Conversa { id: string; revisao: number; titulo: string; mensagens: MensagemChat[] }

interface RespChat {
  conversa: Conversa;
  resposta: string;
  ferramentasUsadas?: FerramentaUsada[];
  acoesSugeridas?: AcaoSugerida[];
  mascaradoPii?: boolean;
  provedor?: string;
  modelo?: string;
}

const PRESETS_FALLBACK: PresetIa[] = [
  {
    id: 'gemini',
    nome: 'Google Gemini',
    provedor: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modeloPadrao: 'gemini-2.5-flash',
    modelosSugeridos: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    requerChave: true,
    local: false,
    descricao: 'API oficial Google Gemini (rápido e ótimo custo-benefício).',
  },
  {
    id: 'openai',
    nome: 'OpenAI',
    provedor: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    modeloPadrao: 'gpt-4.1-mini',
    modelosSugeridos: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'o4-mini'],
    requerChave: true,
    local: false,
    descricao: 'Modelos GPT da OpenAI via Chat Completions.',
  },
  {
    id: 'anthropic',
    nome: 'Anthropic Claude',
    provedor: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modeloPadrao: 'claude-3-7-sonnet-latest',
    modelosSugeridos: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-sonnet-4-20250514'],
    requerChave: true,
    local: false,
    descricao: 'Claude para análises trabalhistas e explicações detalhadas.',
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
    descricao: 'API OpenAI-compatível com excelente raciocínio técnico.',
  },
  {
    id: 'groq',
    nome: 'Groq',
    provedor: 'openai_compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    modeloPadrao: 'llama-3.3-70b-versatile',
    modelosSugeridos: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
    requerChave: true,
    local: false,
    descricao: 'Inferência ultrarrápida compatível com OpenAI.',
  },
  {
    id: 'openrouter',
    nome: 'OpenRouter',
    provedor: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    modeloPadrao: 'google/gemini-2.5-flash',
    modelosSugeridos: ['google/gemini-2.5-flash', 'anthropic/claude-3.7-sonnet', 'openai/gpt-4.1-mini'],
    requerChave: true,
    local: false,
    descricao: 'Gateway único para dezenas de modelos com uma chave.',
  },
  {
    id: 'lmstudio',
    nome: 'LM Studio Local',
    provedor: 'openai_compat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    modeloPadrao: 'local-model',
    modelosSugeridos: ['local-model', 'qwen2.5-14b-instruct', 'llama-3.1-8b-instruct'],
    requerChave: false,
    local: true,
    descricao: '100% offline neste computador via servidor local LM Studio.',
  },
  {
    id: 'ollama',
    nome: 'Ollama Local',
    provedor: 'openai_compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modeloPadrao: 'qwen2.5:14b',
    modelosSugeridos: ['qwen2.5:14b', 'llama3.1:8b', 'gemma3:12b', 'mistral'],
    requerChave: false,
    local: true,
    descricao: '100% offline neste computador usando modelos locais no Ollama.',
  },
  {
    id: 'custom',
    nome: 'Customizado',
    provedor: 'openai_compat',
    baseUrl: 'http://127.0.0.1:8080/v1',
    modeloPadrao: '',
    modelosSugeridos: [],
    requerChave: false,
    local: false,
    descricao: 'Qualquer endpoint OpenAI-compatível, vLLM, Azure ou gateway interno.',
  },
];

const CHIPS_RAPIDOS: Array<{ texto: string; modoRaioX?: boolean }> = [
  { texto: 'Recebi esta empresa hoje: faça o Raio-X completo e monte meu plano de ação', modoRaioX: true },
  { texto: 'Mostre o diagnóstico do sistema e os períodos disponíveis' },
  { texto: 'Proponha melhorias nos relatórios, com critérios de aceite e testes' },
  { texto: 'O que subiu para o eSocial nos últimos 30 dias?' },
  { texto: 'Audite a tabela de rubricas S-1010 e aponte riscos trabalhistas' },
  { texto: 'Explique todas as pendências e divergências da competência atual' },
  { texto: 'Resuma as rescisões e diga o que falta complementar' },
];

function normalizarAba(raw?: string): AbaCopiloto {
  if (raw === 'chat' || raw === 'config' || raw === 'raio-x') return raw;
  return 'chat';
}

function ehUrlLocal(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(url.trim());
}

function nomeProvedor(provedor?: string): string {
  if (!provedor) return 'OpenAI-compatível';
  const p = provedor.toLowerCase();
  if (p.includes('gemini') || p.includes('google')) return 'Google Gemini';
  if (p.includes('anthropic') || p.includes('claude')) return 'Anthropic Claude';
  return 'OpenAI-compatível';
}

function classeSeveridade(sev?: string): string {
  const s = (sev ?? '').toLowerCase();
  if (s === 'erro' || s === 'alto' || s === 'alta' || s === 'critico' || s === 'crítico') return 'erro';
  if (s === 'alerta' || s === 'medio' || s === 'médio' || s === 'media' || s === 'média') return 'alerta';
  if (s === 'ok' || s === 'baixo' || s === 'baixa') return 'ok';
  return 'info';
}

function rotuloSeveridade(sev?: string): string {
  const s = (sev ?? '').toLowerCase();
  if (s === 'erro' || s === 'alto' || s === 'alta' || s === 'critico' || s === 'crítico') return 'Crítico';
  if (s === 'alerta' || s === 'medio' || s === 'médio' || s === 'media' || s === 'média') return 'Alerta';
  if (s === 'info' || s === 'baixo' || s === 'baixa') return 'Informativo';
  return sev || 'Alerta';
}

function formatarFechamento(v?: string | null): string {
  if (!v) return 'Sem S-1299';
  if (/^\d{4}(-\d{2})?$/.test(v)) return fmtComp(v);
  return dataHora(v);
}

/** Renderizador seguro de texto estruturado em JSX puro (ZERO dangerouslySetInnerHTML). */
function renderInline(texto: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(texto)) !== null) {
    if (m.index > ultimo) {
      tokens.push(texto.slice(ultimo, m.index));
    }
    const trecho = m[0];
    if (trecho.startsWith('**') && trecho.endsWith('**')) {
      tokens.push(<strong key={`b-${k++}`}>{trecho.slice(2, -2)}</strong>);
    } else if (trecho.startsWith('`') && trecho.endsWith('`')) {
      tokens.push(<code key={`c-${k++}`}>{trecho.slice(1, -1)}</code>);
    } else {
      tokens.push(trecho);
    }
    ultimo = m.index + trecho.length;
  }
  if (ultimo < texto.length) {
    tokens.push(texto.slice(ultimo));
  }
  return tokens;
}

function TextoEstruturado({ texto }: { texto: string }) {
  const blocos = useMemo(() => {
    const linhas = texto.replace(/\r\n/g, '\n').split('\n');
    const saida: Array<
      | { tipo: 'h'; nivel: 2 | 3 | 4; conteudo: string }
      | { tipo: 'ul'; itens: string[] }
      | { tipo: 'ol'; itens: string[] }
      | { tipo: 'p'; conteudo: string }
    > = [];

    let i = 0;
    while (i < linhas.length) {
      const linha = linhas[i].trim();
      if (!linha) {
        i += 1;
        continue;
      }

      const hMatch = /^(#{1,3})\s+(.+)$/.exec(linha);
      if (hMatch) {
        const nivel = hMatch[1].length === 1 ? 2 : hMatch[1].length === 2 ? 3 : 4;
        saida.push({ tipo: 'h', nivel, conteudo: hMatch[2].trim() });
        i += 1;
        continue;
      }

      if (/^[-*•]\s+/.test(linha)) {
        const itens: string[] = [];
        while (i < linhas.length && /^[-*•]\s+/.test(linhas[i].trim())) {
          itens.push(linhas[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        saida.push({ tipo: 'ul', itens });
        continue;
      }

      if (/^\d+[.)]\s+/.test(linha)) {
        const itens: string[] = [];
        while (i < linhas.length && /^\d+[.)]\s+/.test(linhas[i].trim())) {
          itens.push(linhas[i].trim().replace(/^\d+[.)]\s+/, ''));
          i += 1;
        }
        saida.push({ tipo: 'ol', itens });
        continue;
      }

      const parag: string[] = [linha];
      i += 1;
      while (
        i < linhas.length &&
        linhas[i].trim() !== '' &&
        !/^(#{1,3}\s+|[-*•]\s+|\d+[.)]\s+)/.test(linhas[i].trim())
      ) {
        parag.push(linhas[i].trim());
        i += 1;
      }
      saida.push({ tipo: 'p', conteudo: parag.join(' ') });
    }
    return saida;
  }, [texto]);

  return (
    <div className="chat-texto">
      {blocos.map((b, idx) => {
        if (b.tipo === 'h') {
          if (b.nivel === 2) return <h3 key={idx}>{renderInline(b.conteudo)}</h3>;
          return <h4 key={idx}>{renderInline(b.conteudo)}</h4>;
        }
        if (b.tipo === 'ul') {
          return (
            <ul key={idx}>
              {b.itens.map((it, j) => (
                <li key={j}>{renderInline(it)}</li>
              ))}
            </ul>
          );
        }
        if (b.tipo === 'ol') {
          return (
            <ol key={idx}>
              {b.itens.map((it, j) => (
                <li key={j}>{renderInline(it)}</li>
              ))}
            </ol>
          );
        }
        return <p key={idx}>{renderInline(b.conteudo)}</p>;
      })}
    </div>
  );
}

/** Medidor circular SVG puro para a Nota de Saúde da Empresa (0-100). */
function MedidorSaude({ nota, nivel }: { nota: number; nivel: string }) {
  const valor = Math.max(0, Math.min(100, Math.round(nota)));
  const r = 44;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - valor / 100);
  const classe = valor >= 80 ? 'ok' : valor >= 50 ? 'alerta' : 'erro';

  return (
    <div className={`raiox-medidor ${classe}`} aria-label={`Nota de saúde: ${valor} de 100 (${nivel})`}>
      <svg viewBox="0 0 108 108" width="108" height="108" role="img" aria-hidden="true">
        <circle cx="54" cy="54" r={r} className="raiox-trilha" strokeWidth="9" fill="none" />
        <circle
          cx="54"
          cy="54"
          r={r}
          className="raiox-progresso"
          strokeWidth="9"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform="rotate(-90 54 54)"
        />
      </svg>
      <div className="raiox-medidor-centro">
        <strong className="num">{valor}</strong>
        <span>/ 100</span>
      </div>
    </div>
  );
}

export function Copiloto({ abaInicial }: { abaInicial?: string }) {
  const {empresa,competencia} = useApp();
  return <SessaoCopiloto key={empresa+'|'+competencia} abaInicial={abaInicial}/>;
}

function SessaoCopiloto({ abaInicial }: { abaInicial?: string }) {
  const { empresa, empresaObj, competencia, versaoDados, ir, notificar } = useApp();
  const [aba, alterarAba] = useState<AbaCopiloto>(() => normalizarAba(abaInicial));
  function setAba(a: AbaCopiloto) { alterarAba(a); ir('copiloto/' + a); }

  useEffect(() => {
    alterarAba(normalizarAba(abaInicial));
  }, [abaInicial]);

  const configReq = useCarregar(() => api.get<RespConfigCopiloto>('/api/copiloto/config'), []);
  const raioXReq = useCarregar(
    () =>
      empresa
        ? api.get<RespRaioX>(`/api/copiloto/raio-x${qs({ empresa })}`)
        : Promise.resolve(null),
    [empresa, versaoDados],
  );

  // Estado do chat (preservado ao trocar de aba)
  const [mensagens, setMensagens] = useState<MensagemChat[]>([]);
  const [textoChat, setTextoChat] = useState('');
  const [enviandoChat, setEnviandoChat] = useState(false);
  const [toolsExpandidas, setToolsExpandidas] = useState<Record<string, boolean>>({});
  const fimChatRef = useRef<HTMLDivElement>(null);

  const [ativa, setAtiva] = useState<Conversa>();
  const [usarModelo, setUsarModelo] = useState(false);
  const [moduloCodigo, setModuloCodigo] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [filtro, setFiltro] = useState('');
  const requisicao = useRef(0);
  const escopo = qs({empresa,competencia});
  const lista = useCarregar(() => empresa
    ? api.get<ResumoConversa[]>('/api/copiloto/conversas'+escopo) : Promise.resolve([]), [empresa,competencia]);
  const nova = () => {
    setModuloCodigo('');
    requisicao.current++;
    setEnviandoChat(false);
    setAbrindo(false);
    setAtiva(undefined);
    setMensagens([]);
    setTextoChat('');
    setToolsExpandidas({});
    setFiltro('');
    requestAnimationFrame(() => document.getElementById('copiloto-input')?.focus());
  };
  const abrir = async (id:string) => {
    const seq = ++requisicao.current;
    setModuloCodigo('');
    setAbrindo(true);
    try {
      const c = await api.get<Conversa>('/api/copiloto/conversas/'+id+escopo);
      if (seq !== requisicao.current) return;
      setAtiva(c);
      setMensagens(c.mensagens);
      setTextoChat('');
      setToolsExpandidas({});
    } catch (e) { notificar((e as Error).message, 'erro'); }
    finally { if(seq === requisicao.current) setAbrindo(false); }
  };
  const excluir = async () => {
    if (!ativa) return;
    try {
      await api.del('/api/copiloto/conversas/'+ativa.id+qs({empresa,competencia,revisao:ativa.revisao}));
      nova();
      lista.recarregar();
    } catch (e) { notificar((e as Error).message, 'erro'); }
    finally { setConfirmar(false); }
  };

  useEffect(() => {
    if (aba === 'chat') {
      const log = fimChatRef.current?.parentElement;
      if (log) log.scrollTop = log.scrollHeight;
    }
  }, [mensagens, enviandoChat, aba]);

  const presets = useMemo(
    () => (configReq.dados?.presets?.length ? configReq.dados.presets : PRESETS_FALLBACK),
    [configReq.dados?.presets],
  );
  const cfg = configReq.dados?.config;

  const iaLocalAtiva = ehUrlLocal(cfg?.baseUrl);

  const enviarMensagem = async (conteudo: string, opcoes?: { modoRaioX?: boolean }) => {
    const limpo = conteudo.trim();
    if (!limpo || enviandoChat || abrindo) return;
    const seq = ++requisicao.current;
    if (!empresa) {
      notificar('Selecione uma empresa antes de conversar com o Copiloto.', 'alerta');
      return;
    }

    const msgUsuario: MensagemChat = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: limpo,
      criadoEm: new Date().toISOString(),
    };
    const historico = [...mensagens, msgUsuario];
    setMensagens(historico);
    setTextoChat('');
    setModuloCodigo('');
    setEnviandoChat(true);

    try {
      const resp = await api.post<RespChat>('/api/copiloto/chat', {
        empresa,
        competencia: competencia || undefined,
        salvarHistorico: true,
        moduloCodigo: usarModelo && cfg?.configurado ? moduloCodigo : undefined,
        conversaId: ativa?.id, revisao: ativa?.revisao,
        local: !usarModelo || !cfg?.configurado,
        mensagens: [{role: 'user',content: limpo}],
        modoRaioX: opcoes?.modoRaioX ?? false,
      });

      lista.recarregar();
      if (seq !== requisicao.current) return;
      setAtiva(resp.conversa);
      setMensagens(resp.conversa.mensagens);
    } catch (e) {
      if (seq !== requisicao.current) return;
      const erro = (e as Error).message;
      setMensagens(mensagens);
      setTextoChat(limpo);
      notificar(erro, 'erro');
    } finally {
      if (seq === requisicao.current) setEnviandoChat(false);
    }
  };

  const dispararPlanoDeAcaoIa = () => {
    setAba('chat');
    if (!enviandoChat) setTextoChat(CHIPS_RAPIDOS[0].texto);
    if (!cfg?.configurado) setTextoChat('Diagnóstico local');
    setUsarModelo(!!cfg?.configurado);
  };

  const alertasRaioX = raioXReq.dados?.rubricas?.alertas?.length ?? 0;

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Copiloto da folha</h1>
          <p>
            Consulte os eventos da empresa, investigue diferenças e abra relatórios da competência.
          </p>
        </div>
        <div className="barra-acoes">
          {cfg?.configurado ? (
            <Etiqueta classe={iaLocalAtiva ? 'ok' : 'info'}>
              <IconeEscudo size={13} />
              <span>
                {iaLocalAtiva
                  ? `IA Local · ${cfg.modelo || 'ativa'}`
                  : `${cfg.modelo || nomeProvedor(cfg.provedor)} · ${cfg.mascararPii ? 'Mascaramento ativo' : 'PII direto'}`}
              </span>
            </Etiqueta>
          ) : (
            <button type="button" className="botao pequeno" onClick={() => setAba('config')}>
              <IconeChave size={14} />
              <span>Configurar IA</span>
            </button>
          )}
        </div>
      </div>

      <Tabs<AbaCopiloto>
        ativa={aba}
        aoMudar={setAba}
        abas={[
          {
            id: 'raio-x',
            rotulo: 'Raio-X de Empresa Nova',
            icone: <IconeRadar size={15} />,
            contagem: alertasRaioX > 0 ? alertasRaioX : undefined,
          },
          {
            id: 'chat',
            rotulo: 'Chat Auditor',
            icone: <IconeSparkles size={15} />,
            contagem: mensagens.length > 0 ? mensagens.length : undefined,
          },
          {
            id: 'config',
            rotulo: 'Conector Universal de IA',
            icone: <IconeAjustes size={15} />,
          },
        ]}
      />

      {aba === 'raio-x' && (
        <AbaRaioX
          empresa={empresa}
          empresaNome={empresaObj?.razao_social ?? null}
          empresaDoc={empresaObj ? documentoEmpresa(empresaObj.chave, empresaObj.documento_completo) : ''}
          dados={raioXReq.dados}
          carregando={raioXReq.carregando}
          erro={raioXReq.erro}
          aoRecarregar={raioXReq.recarregar}
          aoAnalisarComIa={dispararPlanoDeAcaoIa}
          iaConfigurada={!!cfg?.configurado}
          ir={ir}
        />
      )}

      {aba === 'chat' && !empresa && <SemEmpresa />}
      {aba === 'chat' && empresa && (
        <div className="sala-copiloto">
          <aside className="cartao historico-dp" aria-label="Conversas desta empresa e competência">
            <button type="button" className="botao primario" onClick={nova}>＋ Nova conversa</button>
            <strong>Histórico · {fmtComp(competencia) || 'Geral'}</strong>
            <input type="search" aria-label="Buscar conversa pelo título" value={filtro} placeholder="Buscar conversa" onChange={e=>setFiltro(e.target.value)} />
            {lista.erro && <Erro texto={lista.erro} aoTentar={lista.recarregar}/>}
            <div className="conversas-dp">
              {(lista.dados ?? []).filter(c=>c.titulo.toLowerCase().includes(filtro.toLowerCase())).map(c=>
                <button type="button" className="conversa-dp" aria-current={ativa?.id===c.id} key={c.id} disabled={enviandoChat} onClick={()=>abrir(c.id)}>
                  <span>{c.titulo}</span><small>{dataHora(c.atualizada)}</small>
                </button>)}
              {!lista.carregando && !lista.dados?.length && <p className="legenda">As conversas ficam nesta base após a primeira resposta.</p>}
            </div>
          </aside>
          <div className="pilha area-chat-dp">
            <div className="linha modo-dp">
              <select aria-label="Modo de resposta" value={usarModelo && cfg?.configurado ? 'ia' : 'local'} disabled={enviandoChat}
                onChange={e=>{setUsarModelo(e.target.value==='ia');setModuloCodigo('');}}>
                <option value="local">Consultas locais</option>
                <option value="ia" disabled={!cfg?.configurado}>IA · {cfg?.modelo || 'configure o provedor'}</option>
              </select>
              <span className="legenda">{usarModelo && cfg?.configurado ?
                'Ao enviar, o provedor recebe a pergunta, até 12 turnos anteriores e as consultas realizadas. Revise dados sensíveis.' :
                'Respostas por regras locais, sem envio ao provedor.'}</span>
            </div>
            {usarModelo && cfg?.configurado && <details className="revisao-codigo">
              <summary>{moduloCodigo ? 'Código autorizado para a próxima mensagem' : 'Revisão de código opcional'}</summary>
              <label>Arquivo para o modelo consultar nesta mensagem
                <select value={moduloCodigo} disabled={enviandoChat} onChange={e=>setModuloCodigo(e.target.value)}>
                  <option value="">Sem acesso ao código</option>
                  <option value="painel">Painel.tsx</option><option value="chat">Copiloto.tsx</option>
                  <option value="relatorios">Relatorios.tsx</option><option value="folha">folha.ts</option>
                  <option value="calculos">regras.ts</option><option value="pdf">pdf.ts</option>
                  <option value="excel">xlsx.ts</option><option value="importacao">importador.ts</option>
                </select>
              </label>
              <p className="legenda">Ao enviar, você permite ao provedor consultar até quatro trechos do arquivo selecionado. Verifique se ele contém dados privados. A resposta pode incluir código e ficará no histórico. Nenhuma alteração é aplicada.</p>
            </details>}
            {abrindo ? <Skeleton tipo="tabela" linhas={4} /> :
        <AbaChat
          local={!usarModelo || !cfg?.configurado}
          empresa={empresa}
          competencia={competencia}
          cfg={cfg ?? null}
          iaLocalAtiva={iaLocalAtiva}
          mensagens={mensagens}
          texto={textoChat}
          setTexto={setTextoChat}
          enviando={enviandoChat}
          toolsExpandidas={toolsExpandidas}
          setToolsExpandidas={setToolsExpandidas}
          fimChatRef={fimChatRef}
          aoEnviar={enviarMensagem}
          aoLimpar={() => setConfirmar(true)}
          aoIrConfig={() => setAba('config')}
          ir={ir}
        />}
          </div>
          <ModalConfirmacao aberto={confirmar} titulo="Excluir esta conversa?" mensagem="As mensagens desta conversa serão removidas da base atual."
            textoConfirmar="Excluir conversa" perigo aoConfirmar={excluir} aoFechar={()=>setConfirmar(false)}/>
        </div>
      )}

      {aba === 'config' && (
        <AbaConectorIa
          presets={presets}
          config={cfg ?? null}
          carregando={configReq.carregando}
          erro={configReq.erro}
          aoAtualizar={configReq.recarregar}
        />
      )}
    </>
  );
}

// =================================================================== ABA 1: RAIO-X DE EMPRESA NOVA
function AbaRaioX({
  empresa,
  empresaNome,
  empresaDoc,
  dados,
  carregando,
  erro,
  aoRecarregar,
  aoAnalisarComIa,
  iaConfigurada,
  ir,
}: {
  empresa: string;
  empresaNome: string | null;
  empresaDoc: string;
  dados: RespRaioX | null;
  carregando: boolean;
  erro: string | null;
  aoRecarregar: () => void;
  aoAnalisarComIa: () => void;
  iaConfigurada: boolean;
  ir: (r: string) => void;
}) {
  const [filtroChecklist, setFiltroChecklist] = useState<'todos' | 'pendentes' | 'ok'>('todos');
  const [buscaRubrica, setBuscaRubrica] = useState('');

  if (!empresa) return <SemEmpresa />;
  if (carregando && !dados) {
    return (
      <div className="pilha">
        <Skeleton tipo="kpi" />
        <Skeleton tipo="tabela" linhas={5} />
      </div>
    );
  }
  if (erro && !dados) return <Erro texto={erro} aoTentar={aoRecarregar} />;
  if (!dados) return null;

  const saude = dados.saude ?? { nota: 0, nivel: 'Sem dados', resumo: '' };
  const ft = dados.forcaTrabalho ?? { total: 0, ativos: 0, desligados: 0, afastados: 0, semS2200: 0 };
  const rub = { ...dados.rubricas, semS1010: dados.rubricas.semS1010.length };
  const checklist = dados.checklistOnboarding ?? [];
  const monitor = dados.monitorEnvios?.totais ?? dados.monitorEnvios;
  const ultimoFech = monitor?.ultimoFechamento ?? null;
  const ultimoEnvio = monitor?.ultimoEnvio ?? null;

  const divergenciasTotal = (dados.competencias ?? []).reduce((a, c) => a + (c.divergencias ?? 0), 0);
  const pendenciasTotal = (dados.competencias ?? []).reduce((a, c) => a + (c.pendencias ?? 0), 0);
  const checklistPendentes = checklist.filter((c) => c.status !== 'ok').length;
  const totalAlertas = rub.alertas.length + pendenciasTotal;

  const checklistFiltrado = checklist.filter((item) => {
    if (filtroChecklist === 'pendentes') return item.status !== 'ok';
    if (filtroChecklist === 'ok') return item.status === 'ok';
    return true;
  });

  const rubricasFiltradas = rub.alertas.filter((a) => {
    if (!buscaRubrica.trim()) return true;
    const q = buscaRubrica.trim().toLowerCase();
    const alvo = [
      a.codigo ?? a.codRubr,
      a.descricao ?? a.dscRubr,
      a.natureza ?? a.natRubr,
      a.motivo ?? a.mensagem,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return alvo.includes(q);
  });

  const nivelClasse = saude.nota >= 80 ? 'ok' : saude.nota >= 50 ? 'alerta' : 'erro';

  return (
    <div className="pilha">
      {/* Banner executivo */}
      <section className="cartao raiox-banner">
        <div className="raiox-banner-esq">
          <MedidorSaude nota={saude.nota} nivel={saude.nivel} />
          <div className="pilha" style={{ gap: 6 }}>
            <div className="linha" style={{ gap: 8 }}>
              <Etiqueta classe={nivelClasse}>{saude.nivel}</Etiqueta>
              <Etiqueta classe="neutra">Diagnóstico 100% offline</Etiqueta>
            </div>
            <h2>{empresaNome || 'Empresa selecionada'}</h2>
            {empresaDoc && <span className="legenda num">{empresaDoc}</span>}
            <p className="suave" style={{ margin: 0, maxWidth: 680 }}>
              {saude.resumo || 'Análise estrutural da base local importada para entrada de cliente novo.'}
            </p>
          </div>
        </div>
        <div className="raiox-banner-acoes">
          <button type="button" className="botao primario" onClick={aoAnalisarComIa}>
            <IconeSparkles size={16} />
            <span>Analisar com IA e Gerar Plano de Ação</span>
          </button>
          <button type="button" className="botao" onClick={aoRecarregar} disabled={carregando}>
            <IconeSincronizar size={15} />
            <span>{carregando ? 'Atualizando…' : 'Atualizar Raio-X'}</span>
          </button>
          {!iaConfigurada && (
            <span className="legenda">
              O Raio-X funciona offline; para plano de ação narrado por IA, configure o Conector Universal.
            </span>
          )}
        </div>
      </section>

      {/* 4 KPIs */}
      <div className="grade grade-4">
        <CartaoKpi
          titulo="Trabalhadores"
          valor={ft.total.toLocaleString('pt-BR')}
          detalhe={`${ft.ativos} ativos · ${ft.desligados} deslig. · ${ft.afastados} afast.${ft.semS2200 > 0 ? ` · ${ft.semS2200} sem S-2200` : ''}`}
          destaque={ft.semS2200 > 0 ? 'alerta' : 'primario'}
          icone={<IconeUsuarios size={17} />}
          aoClicar={() => ir('trabalhadores')}
        />
        <CartaoKpi
          titulo="Rubricas S-1010"
          valor={rub.totalS1010.toLocaleString('pt-BR')}
          detalhe={`${rub.alertas.length} alerta(s) de incidência · ${rub.semS1010} sem S-1010`}
          destaque={rub.alertas.length > 0 || rub.semS1010 > 0 ? 'alerta' : 'sucesso'}
          icone={<IconeEscudo size={17} />}
        />
        <CartaoKpi
          titulo="Último Fechamento S-1299"
          valor={formatarFechamento(ultimoFech)}
          detalhe={ultimoEnvio ? `Último envio: ${dataHora(ultimoEnvio)}` : 'Sem envios recentes registrados'}
          destaque={ultimoFech ? 'sucesso' : 'alerta'}
          icone={<IconeRadar size={17} />}
          aoClicar={() => ir('obter/monitor')}
        />
        <CartaoKpi
          titulo="Alertas & Divergências"
          valor={totalAlertas.toLocaleString('pt-BR')}
          detalhe={`${divergenciasTotal} divergência(s) · ${checklistPendentes} item(ns) no checklist`}
          destaque={divergenciasTotal > 0 ? 'erro' : totalAlertas > 0 || checklistPendentes > 0 ? 'alerta' : 'sucesso'}
          icone={<IconeAlerta size={17} />}
          aoClicar={() => ir('pendencias')}
        />
      </div>

      {/* Checklist de Entrada de Cliente Novo */}
      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>Checklist de Entrada de Cliente Novo</h2>
            <span className="legenda">
              {checklist.length - checklistPendentes} de {checklist.length} verificações concluídas
            </span>
          </div>
          <div className="barra-acoes">
            <button
              type="button"
              className={`botao pequeno ${filtroChecklist === 'todos' ? 'primario' : ''}`}
              onClick={() => setFiltroChecklist('todos')}
            >
              Todos ({checklist.length})
            </button>
            <button
              type="button"
              className={`botao pequeno ${filtroChecklist === 'pendentes' ? 'primario' : ''}`}
              onClick={() => setFiltroChecklist('pendentes')}
            >
              Pendentes & Alertas ({checklistPendentes})
            </button>
            <button
              type="button"
              className={`botao pequeno ${filtroChecklist === 'ok' ? 'primario' : ''}`}
              onClick={() => setFiltroChecklist('ok')}
            >
              Concluídos ({checklist.length - checklistPendentes})
            </button>
          </div>
        </div>

        {!checklistFiltrado.length ? (
          <p className="suave" style={{ margin: 0 }}>
            Nenhum item nesta visualização do checklist.
          </p>
        ) : (
          <div className="checklist-lista" role="list">
            {checklistFiltrado.map((item) => {
              const st = item.status === 'ok' ? 'ok' : item.status === 'alerta' ? 'alerta' : 'pendente';
              const rotuloSt = st === 'ok' ? 'Concluído' : st === 'alerta' ? 'Atenção' : 'Pendente';
              const classeEtq = st === 'ok' ? 'ok' : st === 'alerta' ? 'alerta' : 'erro';
              return (
                <div key={item.id} className={`checklist-item ${st}`} role="listitem">
                  <div className={`checklist-icone ${st}`} aria-hidden="true">
                    {st === 'ok' ? <IconeCheck size={15} /> : <IconeAlerta size={15} />}
                  </div>
                  <div className="checklist-corpo">
                    <div className="linha" style={{ gap: 8 }}>
                      <strong>{item.titulo}</strong>
                      <Etiqueta classe={classeEtq}>{rotuloSt}</Etiqueta>
                    </div>
                    <p className="pequeno suave" style={{ margin: '2px 0 0' }}>
                      {item.detalhe}
                    </p>
                  </div>
                  {item.rota && (
                    <button
                      type="button"
                      className={`botao pequeno ${st === 'ok' ? '' : 'primario'}`}
                      onClick={() => ir(item.rota!)}
                    >
                      <span>{st === 'ok' ? 'Ver' : 'Resolver'}</span>
                      <IconeSeta size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Auditoria de Rubricas S-1010 */}
      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>Auditoria de Rubricas S-1010</h2>
            <span className="legenda">
              Verificação automática de incidências previdenciárias (CP), IRRF, FGTS e rubricas utilizadas sem S-1010.
            </span>
          </div>
          {rub.alertas.length > 0 && (
            <input
              type="search"
              placeholder="Filtrar rubrica, natureza ou motivo…"
              value={buscaRubrica}
              onChange={(e) => setBuscaRubrica(e.target.value)}
              style={{ minWidth: 240 }}
              aria-label="Filtrar auditoria de rubricas"
            />
          )}
        </div>

        {rub.semS1010 > 0 && (
          <Aviso tipo="alerta" titulo={`${rub.semS1010} rubrica(s) sem evento S-1010 na base local`} className="mb-3">
            Rubricas usadas em remunerações (S-1200/S-2299) sem a tabela S-1010 correspondente impedem a validação completa de incidências. Importe ou sincronize as tabelas S-1010.
          </Aviso>
        )}

        {!rub.alertas.length ? (
          <Aviso tipo="sucesso" titulo="Tabela de rubricas consistente">
            Nenhuma rubrica suspeita de incidência divergente foi identificada na base atual ({rub.totalS1010} rubrica(s) S-1010 analisadas).
          </Aviso>
        ) : (
          <div className="tabela-rolagem" style={{ marginTop: rub.semS1010 > 0 ? 12 : 0 }}>
            <table className="dados">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descrição</th>
                  <th>Natureza</th>
                  <th>Incidências (CP / IRRF / FGTS)</th>
                  <th>Severidade</th>
                  <th>Motivo / Ponto de Atenção</th>
                </tr>
              </thead>
              <tbody>
                {rubricasFiltradas.map((r, i) => {
                  const cod = r.codigo ?? r.codRubr ?? '—';
                  const desc = r.descricao ?? r.dscRubr ?? (r.semS1010 ? 'Sem cadastro S-1010' : '—');
                  const nat = r.natureza ?? r.natRubr ?? '—';
                  const cp = r.incCP ?? r.codIncCP ?? '—';
                  const irrf = r.incIRRF ?? r.codIncIRRF ?? '—';
                  const fgts = r.incFGTS ?? r.codIncFGTS ?? '—';
                  const sev = r.severidade ?? r.nivel ?? 'alerta';
                  const mot = r.motivo ?? r.mensagem ?? 'Verificar enquadramento tributário da rubrica.';
                  return (
                    <tr key={`${cod}-${i}`}>
                      <td className="mono">
                        <strong>{cod}</strong>
                        {r.ideTabRubr && <div className="legenda">{r.ideTabRubr}</div>}
                      </td>
                      <td>{desc}</td>
                      <td className="mono num">{nat}</td>
                      <td>
                        <div className="linha" style={{ gap: 4 }}>
                          <Etiqueta classe="neutra">CP {cp}</Etiqueta>
                          <Etiqueta classe="neutra">IR {irrf}</Etiqueta>
                          <Etiqueta classe="neutra">FGTS {fgts}</Etiqueta>
                        </div>
                      </td>
                      <td>
                        <Etiqueta classe={classeSeveridade(sev)}>{rotuloSeveridade(sev)}</Etiqueta>
                      </td>
                      <td>{mot}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Resumo de Competências (quando retornado) */}
      {!!dados.competencias?.length && (
        <details className="cartao" style={{ padding: 'var(--e4) var(--e5)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            Panorama de competências importadas ({dados.competencias.length})
          </summary>
          <div className="tabela-rolagem" style={{ marginTop: 12 }}>
            <table className="dados">
              <thead>
                <tr>
                  <th>Competência</th>
                  <th className="dir">Trabalhadores</th>
                  <th className="dir">Proventos</th>
                  <th className="dir">Descontos</th>
                  <th className="dir">Líquido</th>
                  <th>Fechamento</th>
                  <th className="dir">Divergências</th>
                </tr>
              </thead>
              <tbody>
                {dados.competencias.map((c) => {
                  const fechada = c.fechada ?? c.fechamento === 'fechada';
                  return (
                    <tr key={c.competencia}>
                      <td className="num"><strong>{fmtComp(c.competencia)}</strong></td>
                      <td className="dir num">{c.trabalhadores ?? '—'}</td>
                      <td className="dir num">{c.proventos !== undefined ? moeda(c.proventos) : '—'}</td>
                      <td className="dir num">{c.descontos !== undefined ? moeda(c.descontos) : '—'}</td>
                      <td className="dir num">{c.liquidoCalculado !== undefined ? moeda(c.liquidoCalculado) : '—'}</td>
                      <td>
                        <Etiqueta classe={fechada ? 'ok' : 'alerta'}>{fechada ? 'Fechada' : 'Aberta'}</Etiqueta>
                      </td>
                      <td className="dir num">
                        {(c.divergencias ?? 0) > 0 ? (
                          <Etiqueta classe="erro">{c.divergencias}</Etiqueta>
                        ) : (
                          '0'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

// =================================================================== ABA 2: CHAT AUDITOR
function AbaChat({
  local, empresa,
  competencia,
  cfg,
  iaLocalAtiva,
  mensagens,
  texto,
  setTexto,
  enviando,
  toolsExpandidas,
  setToolsExpandidas,
  fimChatRef,
  aoEnviar,
  aoLimpar,
  aoIrConfig,
  ir,
}: {
  local: boolean; empresa: string;
  competencia: string;
  cfg: ConfigCopiloto | null;
  iaLocalAtiva: boolean;
  mensagens: MensagemChat[];
  texto: string;
  setTexto: (v: string) => void;
  enviando: boolean;
  toolsExpandidas: Record<string, boolean>;
  setToolsExpandidas: (fn: (prev: Record<string, boolean>) => Record<string, boolean>) => void;
  fimChatRef: React.RefObject<HTMLDivElement | null>;
  aoEnviar: (conteudo: string, opcoes?: { modoRaioX?: boolean }) => void;
  aoLimpar: () => void;
  aoIrConfig: () => void;
  ir: (r: string) => void;
}) {
  if (!empresa) return <SemEmpresa />;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (texto.trim() && !enviando) aoEnviar(texto);
    }
  };

  return (
    <section className="cartao chat-container">
      {/* Cabeçalho do Chat */}
      <div className="chat-cabecalho">
        <div className="linha" style={{ gap: 10 }}>
          <span className="kpi-icone primario">
            <IconeRobo size={18} />
          </span>
          <div>
            <div className="linha" style={{ gap: 8 }}>
              <strong>Chat Auditor eSocial</strong>
              {local ? <Etiqueta classe="neutra">Sem IA</Etiqueta> : cfg?.configurado ? (
                <Etiqueta classe="info">
                  {nomeProvedor(cfg.provedor)} · {cfg.modelo}
                </Etiqueta>
              ) : (
                <Etiqueta classe="alerta">IA não configurada</Etiqueta>
              )}
              {!local && cfg?.configurado &&
                (iaLocalAtiva ? (
                  <Etiqueta classe="ok">
                    <IconeEscudo size={12} />
                    <span>IA Local 100% offline</span>
                  </Etiqueta>
                ) : cfg.mascararPii ? (
                  <Etiqueta classe="ok">
                    <IconeEscudo size={12} />
                    <span>Mascaramento parcial</span>
                  </Etiqueta>
                ) : (
                  <Etiqueta classe="alerta">Sem mascaramento PII</Etiqueta>
                ))}
            </div>
            <span className="legenda">
              {competencia ? `Competência ativa: ${fmtComp(competencia)} · ` : ''}
              Respostas fundamentadas em consultas determinísticas ao banco SQLite local.
            </span>
          </div>
        </div>

        <div className="barra-acoes">
          {!cfg?.configurado && (
            <button type="button" className="botao primario pequeno" onClick={aoIrConfig}>
              <IconeChave size={14} />
              <span>Configurar IA</span>
            </button>
          )}
          <button
            type="button"
            className="botao pequeno"
            onClick={aoLimpar}
            disabled={!mensagens.length || enviando}
          >
            <IconeLixeira size={14} />
            <span>Excluir conversa</span>
          </button>
        </div>
      </div>

      {/* Chips de perguntas rápidas */}
      <div className="chat-chips" aria-label="Sugestões rápidas de auditoria">
        {(local ? ['Resumo da folha','Divergências','Folha analítica','Recibos','Diagnóstico local'].map(texto=>({texto,modoRaioX:false})) : CHIPS_RAPIDOS).map((chip, idx) => (
          <button
            key={idx}
            type="button"
            className="chat-chip"
            disabled={enviando}
            onClick={() => aoEnviar(chip.texto, { modoRaioX: chip.modoRaioX })}
          >
            <IconeSparkles size={13} />
            <span>{chip.texto}</span>
          </button>
        ))}
      </div>

      {/* Área de mensagens */}
      <div className="chat-mensagens" role="log" aria-live="polite" aria-label="Histórico da conversa">
        {!mensagens.length ? (
          <Vazio
            icone={<IconeSparkles size={22} />}
            titulo="Como posso auditar esta empresa hoje?"
            descricao={local ? 'Escolha uma consulta acima. Para perguntas abertas, selecione o modelo de IA.' : 'Pergunte sobre a empresa, peça a comparação de competências ou descreva uma melhoria para o sistema.'}
          />
        ) : (
          mensagens.map((m) => {
            const expandido = !!toolsExpandidas[m.id];
            return (
              <div key={m.id} className={`chat-msg ${m.role} ${m.erro ? 'erro' : ''}`}>
                <div className="chat-balao">
                  <div className="chat-balao-topo">
                    <strong>{m.role === 'user' ? 'Você' : 'Copiloto Auditor'}</strong>
                    <span className="legenda num">{dataHora(m.criadoEm)}</span>
                  </div>

                  {m.role === 'user' ? (
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.content}</p>
                  ) : (
                    <>
                      <TextoEstruturado texto={m.content} />
                      <button type="button" className="botao pequeno" onClick={()=>{
                        const url=URL.createObjectURL(new Blob([m.content],{type:'text/plain;charset=utf-8'}));
                        const a=document.createElement('a');a.href=url;a.download='copiloto-'+m.id+'.txt';a.click();
                        setTimeout(()=>URL.revokeObjectURL(url),1000);
                      }}>Salvar resposta</button>
                    </>
                  )}

                  {/* Badges de ferramentas determinísticas consultadas */}
                  {!!m.ferramentasUsadas?.length && (
                    <div className="chat-ferramentas">
                      <div className="linha" style={{ gap: 6 }}>
                        <span className="legenda">Ferramentas consultadas:</span>
                        {m.ferramentasUsadas.map((f, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className="chat-tool-badge"
                            title={f.resumo}
                            onClick={() =>
                              setToolsExpandidas((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                          >
                            <IconeCheck size={12} />
                            <span>{f.nome}</span>
                          </button>
                        ))}
                      </div>
                      {expandido && (
                        <ul className="chat-tools-detalhe">
                          {m.ferramentasUsadas.map((f, idx) => (
                            <li key={idx}>
                              <strong className="mono">{f.nome}</strong>: {f.resumo}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Botões de ações sugeridas */}
                  {!!m.acoesSugeridas?.length && (
                    <div className="chat-acoes">
                      {m.acoesSugeridas.map((a, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className="botao pequeno"
                          onClick={() => ir(a.rota)}
                        >
                          <span>{a.rotulo}</span>
                          <IconeSeta size={13} />
                        </button>
                      ))}
                    </div>
                  )}

                  {m.role === 'assistant' && !m.erro && (m.modelo || m.provedor) && (
                    <div className="chat-meta-rodape">
                      <span className="legenda">
                        {[m.provedor, m.modelo].filter(Boolean).join(' · ')}
                        {m.mascaradoPii ? ' · PII mascarado (LGPD)' : ''}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {enviando && (
          <div className="chat-msg assistant">
            <div className="chat-balao chat-carregando">
              <div className="carregando" style={{ padding: 0 }}>
                Consultando eventos locais e elaborando resposta técnica…
              </div>
            </div>
          </div>
        )}
        <div ref={fimChatRef} />
      </div>

      {/* Composer */}
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (texto.trim() && !enviando) aoEnviar(texto);
        }}
      >
        <label htmlFor="copiloto-input" className="sr-only">
          Digite sua pergunta ao Copiloto Auditor
        </label>
        <textarea
          id="copiloto-input"
          rows={2} maxLength={16000}
          placeholder="Pergunte sobre folha, rubricas S-1010, divergências, fechamento S-1299 ou rescisões… (Enter envia, Shift+Enter quebra linha)"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={enviando}
        />
        <button
          type="submit"
          className="botao primario"
          disabled={!texto.trim() || enviando}
        >
          <IconeEnviar size={15} />
          <span>{enviando ? 'Enviando…' : 'Enviar'}</span>
        </button>
      </form>
    </section>
  );
}

// =================================================================== ABA 3: CONECTOR UNIVERSAL DE IA
function AbaConectorIa({
  presets,
  config,
  carregando,
  erro,
  aoAtualizar,
}: {
  presets: PresetIa[];
  config: ConfigCopiloto | null;
  carregando: boolean;
  erro: string | null;
  aoAtualizar: () => void;
}) {
  const { notificar } = useApp();

  const [presetId, setPresetId] = useState('gemini');
  const [provedor, setProvedor] = useState('gemini');
  const [baseUrl, setBaseUrl] = useState('https://generativelanguage.googleapis.com/v1beta');
  const [modelo, setModelo] = useState('gemini-2.5-flash');
  const [chaveApi, setChaveApi] = useState('');
  const [mascararPii, setMascararPii] = useState(true);
  const [temperatura, setTemperatura] = useState('0.2');
  const [maxTokens, setMaxTokens] = useState('2048');

  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [resultadoTeste, setResultadoTeste] = useState<RespTesteIa | null>(null);
  const [erroForm, setErroForm] = useState('');

  useEffect(() => {
    if (!config) return;
    if (config.configurado) {
      setPresetId(config.presetId || 'custom');
      setProvedor(config.provedor || 'openai_compat');
      setBaseUrl(config.baseUrl || '');
      setModelo(config.modelo || '');
      setMascararPii(config.mascararPii ?? true);
      setTemperatura(String(config.temperatura ?? 0.2));
      setMaxTokens(String(config.maxTokens ?? 2048));
      setChaveApi('');
    }
  }, [config]);

  const presetAtual = useMemo(
    () => presets.find((p) => p.id === presetId) ?? null,
    [presets, presetId],
  );

  useEffect(() => { setResultadoTeste(null); }, [baseUrl,modelo,provedor,chaveApi]);
  const selecionarPreset = (p: PresetIa) => {
    setChaveApi('');
    setPresetId(p.id);
    setProvedor(p.provedor);
    setBaseUrl(p.baseUrl);
    setModelo(p.modeloPadrao);
    setMascararPii(true);
    setResultadoTeste(null);
    setErroForm('');
  };

  const podeManter = !!config?.temChave && config.baseUrl === baseUrl.trim().replace(/\/+$/, '') && config.provedor === provedor;
  const salvar = async () => {
    if (!podeManter && !chaveApi.trim() && (presetAtual?.requerChave || provedor !== 'openai_compat')) {
      setErroForm('Informe a chave de API deste provedor.');
      return;
    }
    setErroForm('');
    setResultadoTeste(null);
    if (!baseUrl.trim() || !modelo.trim()) {
      setErroForm('Informe a URL Base e o Modelo antes de salvar.');
      return;
    }
    setSalvando(true);
    try {
      const tempNum = Number(temperatura);
      const maxNum = Number(maxTokens);
      await api.put('/api/copiloto/config', {
        presetId,
        provedor,
        baseUrl: baseUrl.trim(),
        modelo: modelo.trim(),
        chaveApi: chaveApi.trim() || undefined,
        manterChave: !chaveApi.trim() && podeManter,
        mascararPii,
        temperatura: Number.isFinite(tempNum) ? tempNum : 0.2,
        maxTokens: Number.isFinite(maxNum) ? Math.round(maxNum) : 2048,
      });
      setChaveApi('');
      notificar('Configuração de IA salva com segurança no cofre DPAPI.');
      aoAtualizar();
    } catch (e) {
      setErroForm((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const testar = async () => {
    setErroForm('');
    setResultadoTeste(null);
    setTestando(true);
    try {
      const r = await api.post<RespTesteIa>('/api/copiloto/testar', {
        presetId, provedor, baseUrl:baseUrl.trim(), modelo:modelo.trim(), chaveApi:chaveApi.trim(),
        manterChave: !chaveApi.trim() && podeManter, mascararPii, temperatura:Number(temperatura), maxTokens:Number(maxTokens),
      });
      setResultadoTeste(r);
      if (r.ok) {
        notificar(`Conexão validada em ${r.latenciaMs ?? 0} ms!`);
      } else {
        notificar(r.erro || 'Falha no teste de conexão com o provedor de IA.', 'erro');
      }
    } catch (e) {
      setResultadoTeste({ ok: false, erro: (e as Error).message });
    } finally {
      setTestando(false);
    }
  };

  const apagar = async () => {
    setApagando(true);
    try {
      await api.del('/api/copiloto/config');
      setConfirmarApagar(false);
      setResultadoTeste(null);
      setChaveApi('');
      notificar('Configuração e chave removidas do cofre DPAPI.');
      aoAtualizar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagando(false);
    }
  };

  if (carregando && !config) return <Skeleton tipo="tabela" linhas={4} />;
  if (erro && !config) return <Erro texto={erro} aoTentar={aoAtualizar} />;

  // Lista única de protocolos preservando o valor do preset ativo
  const protocolos = (() => {
    const base = [
      { id: 'openai_compat', rotulo: 'OpenAI-compatível (Chat Completions)' },
      { id: 'gemini', rotulo: 'Google Gemini' },
      { id: 'anthropic', rotulo: 'Anthropic Claude' },
    ];
    if (provedor && !base.some((x) => x.id === provedor)) {
      return [{ id: provedor, rotulo: nomeProvedor(provedor) }, ...base];
    }
    return base;
  })();

  return (
    <div className="pilha">
      <Aviso tipo="info" titulo="Cofre DPAPI + Privacidade LGPD">
        Sua chave API é cifrada localmente com DPAPI do Windows (vinculada ao seu usuário) e jamais retorna ao navegador em texto puro. Para operação <strong>100% offline</strong> sem envio externo, escolha <strong>LM Studio Local</strong> ou <strong>Ollama Local</strong>.
      </Aviso>

      {/* Grade de Presets */}
      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>Provedores suportados</h2>
            <span className="legenda">Selecione um preset para preencher automaticamente protocolo, URL e modelos sugeridos.</span>
          </div>
          {config?.configurado && config.atualizadoEm && (
            <span className="legenda num">Atualizado em {dataHora(config.atualizadoEm)}</span>
          )}
        </div>

        <div className="presets-grid">
          {presets.map((p) => {
            const ativo = presetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`preset-card ${ativo ? 'ativo' : ''}`}
                aria-pressed={ativo}
                onClick={() => selecionarPreset(p)}
              >
                <div className="preset-card-topo">
                  <strong>{p.nome}</strong>
                  {p.local ? (
                    <Etiqueta classe="ok">100% Local</Etiqueta>
                  ) : p.requerChave ? (
                    <Etiqueta classe="neutra">Nuvem</Etiqueta>
                  ) : (
                    <Etiqueta classe="info">Flexível</Etiqueta>
                  )}
                </div>
                <p className="legenda" style={{ margin: 0 }}>
                  {p.descricao}
                </p>
                {p.modeloPadrao && (
                  <span className="mono legenda" style={{ opacity: 0.85 }}>
                    {p.modeloPadrao}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* Formulário de Configuração */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <h2>Configuração do conector</h2>
          {config?.configurado ? (
            <Etiqueta classe="ok">Configurado no cofre</Etiqueta>
          ) : (
            <Etiqueta classe="neutra">Não configurado</Etiqueta>
          )}
        </div>

        <div className="grade grade-2">
          <Campo rotulo="Protocolo da API" id="ia-provedor">
            <select id="ia-provedor" value={provedor} onChange={(e) => setProvedor(e.target.value)}>
              {protocolos.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.rotulo}
                </option>
              ))}
            </select>
          </Campo>

          <Campo
            rotulo="Modelo"
            id="ia-modelo"
            ajuda={
              presetAtual?.modelosSugeridos?.length
                ? `Sugestões: ${presetAtual.modelosSugeridos.slice(0, 3).join(', ')}`
                : 'Informe o identificador exato do modelo.'
            }
          >
            <input
              id="ia-modelo"
              type="text"
              list="ia-modelos-sugeridos"
              value={modelo}
              onChange={(e) => setModelo(e.target.value)}
              placeholder="Ex.: gemini-2.5-flash ou qwen2.5:14b"
            />
            <datalist id="ia-modelos-sugeridos">
              {(presetAtual?.modelosSugeridos ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Campo>
        </div>

        <Campo
          rotulo="URL Base do Endpoint"
          id="ia-url"
          ajuda={
            ehUrlLocal(baseUrl)
              ? 'Endpoint local (127.0.0.1 / localhost): dados não saem desta máquina.'
              : 'Endpoint HTTPS remoto do provedor selecionado.'
          }
        >
          <input
            id="ia-url"
            type="text"
            value={baseUrl}
            onChange={(e) => { setBaseUrl(e.target.value); setChaveApi(''); }}
            placeholder="https://api.openai.com/v1"
          />
        </Campo>

        <Campo
          rotulo={`Chave API${presetAtual && !presetAtual.requerChave ? ' (opcional para servidor local)' : ''}`}
          id="ia-chave"
          ajuda={
            podeManter
              ? `Salva cifrada no cofre DPAPI: ${config.chaveMascarada || '••••••••'}. Deixe em branco para manter a chave atual.`
              : 'Nunca é gravada em texto puro nem exibida novamente após salvar.'
          }
        >
          <input
            id="ia-chave"
            type="password"
            autoComplete="off"
            value={chaveApi}
            onChange={(e) => setChaveApi(e.target.value)}
            placeholder={podeManter ? 'Deixe em branco para manter a chave salva no cofre' : 'Cole sua chave API aqui'}
          />
        </Campo>

        <div className="grade grade-3">
          <Campo rotulo="Temperatura (0 a 2)" id="ia-temp" ajuda="Valores baixos (0.1–0.3) deixam a auditoria mais precisa.">
            <input
              id="ia-temp"
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={temperatura}
              onChange={(e) => setTemperatura(e.target.value)}
            />
          </Campo>
          <Campo rotulo="Máximo de tokens na resposta" id="ia-tokens" ajuda="Padrão recomendado: 2048 a 4096.">
            <input
              id="ia-tokens"
              type="number"
              step="128"
              min="256"
              max="32768"
              value={maxTokens}
              onChange={(e) => setMaxTokens(e.target.value)}
            />
          </Campo>
          <div className="campo" style={{ justifyContent: 'center' }}>
            <span className="rotulo">Privacidade LGPD</span>
            <label className="checkbox" style={{ marginTop: 4 }}>
              <input
                type="checkbox"
                checked={mascararPii}
                onChange={(e) => setMascararPii(e.target.checked)}
              />
              <span>Mascarar CPFs e nomes (LGPD) antes de enviar à IA</span>
            </label>
          </div>
        </div>

        {erroForm && <Erro texto={erroForm} />}

        {resultadoTeste && (
          <Aviso
            tipo={resultadoTeste.ok ? 'sucesso' : 'erro'}
            titulo={
              resultadoTeste.ok
                ? `Conexão bem-sucedida · ${resultadoTeste.modelo || modelo} (${resultadoTeste.latenciaMs ?? 0} ms)`
                : 'Falha no teste de conexão'
            }
          >
            {resultadoTeste.ok ? (
              <span>Resposta recebida: {resultadoTeste.resposta || 'OK'}</span>
            ) : (
              <span>{resultadoTeste.erro || 'Verifique URL, modelo, chave API ou se o servidor local está ativo.'}</span>
            )}
          </Aviso>
        )}

        <div className="linha" style={{ justifyContent: 'space-between', marginTop: 4 }}>
          <div className="barra-acoes">
            <button type="button" className="botao primario" onClick={salvar} disabled={salvando}>
              <IconeChave size={15} />
              <span>{salvando ? 'Salvando…' : 'Salvar no Cofre DPAPI'}</span>
            </button>
            <button
              type="button"
              className="botao"
              onClick={testar}
              disabled={testando || salvando || !modelo.trim() || !baseUrl.trim()}
              title="Testar com os valores do formulário sem salvar"
            >
              <IconeSincronizar size={15} />
              <span>{testando ? 'Testando…' : 'Testar Conexão'}</span>
            </button>
          </div>

          {config?.configurado && (
            <button
              type="button"
              className="botao perigo"
              onClick={() => setConfirmarApagar(true)}
              disabled={apagando}
            >
              <IconeLixeira size={15} />
              <span>Apagar Configuração do Cofre</span>
            </button>
          )}
        </div>
      </section>

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar configuração de IA do cofre"
        mensagem="Tem certeza de que deseja remover o provedor configurado e apagar a chave API cifrada no cofre DPAPI? O Raio-X offline continuará funcionando normalmente."
        textoConfirmar="Apagar do cofre"
        perigo
        carregando={apagando}
        aoConfirmar={apagar}
        aoFechar={() => setConfirmarApagar(false)}
      />
    </div>
  );
}
