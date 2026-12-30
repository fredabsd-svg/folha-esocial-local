import type { VerificacaoResposta } from '../../../../server/src/integracoes/ferramentas-base';

export interface PresetIa {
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

export interface ConfigCopiloto {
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

export interface RespConfigCopiloto {
  config: ConfigCopiloto;
  presets: PresetIa[];
}

export interface MensagemConversa {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  criadoEm: string;
  ferramentasUsadas?: { nome: string; resumo: string }[];
  acoesSugeridas?: { rotulo: string; rota: string }[];
  mascaradoPii?: boolean;
  provedor?: string;
  modelo?: string;
  verificacao?: VerificacaoResposta;
  sugestoes?: string[];
}

export interface ResumoConversa {
  id: string;
  titulo: string;
  revisao: number;
  atualizada: string;
  trecho?: string;
}

export interface Conversa {
  id: string;
  titulo: string;
  revisao: number;
  mensagens: MensagemConversa[];
}

export interface RespChat {
  conversa: Conversa;
}

export interface Passo {
  id: string;
  texto: string;
  estado: 'andando' | 'feito' | 'erro';
}

/** Turno que ainda não está no histórico: respondendo, interrompido ou com erro. */
export interface TurnoPendente {
  pergunta: string;
  parcial: string;
  passos: Passo[];
  estado: 'respondendo' | 'parado' | 'erro';
  modoRaioX: boolean;
  erro?: string;
  status?: number;
}
