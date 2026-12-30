/**
 * Contratos comuns do motor de IA.
 *
 * Cada módulo de ferramentas publica as definições (o que o modelo enxerga) e um
 * executor determinístico. O mesmo executor atende o modelo externo e o motor local,
 * para que as duas formas de consulta devolvam exatamente os mesmos números.
 */
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';

export interface FerramentaIa {
  nome: string;
  descricao: string;
  /** JSON Schema dos argumentos (type: object). */
  parametros: Record<string, unknown>;
}

export interface ContextoFerramenta {
  arm: Armazenamento;
  tab: Tabelas;
  /** Chave da empresa selecionada (ex.: "1:98765432"). Nunca vem do modelo. */
  empresa: string;
  /** Competência ativa (AAAA-MM ou AAAA para 13º). */
  competencia?: string;
}

export interface AcaoFerramenta {
  rotulo: string;
  /** Rota interna, ex.: "#/pendencias". */
  rota: string;
}

export interface ResultadoFerramenta {
  dados: unknown;
  acoes?: AcaoFerramenta[];
}

export interface ModuloFerramentas {
  definicoes: FerramentaIa[];
  /** Lança Error com mensagem clara em português quando o argumento é inválido. */
  executar(
    nome: string,
    args: Record<string, unknown>,
    ctx: ContextoFerramenta,
  ): ResultadoFerramenta | Promise<ResultadoFerramenta>;
}

/** Eventos emitidos durante uma resposta, na ordem em que ocorrem. */
export type EventoChat =
  | { tipo: 'etapa'; mensagem: string }
  | { tipo: 'texto'; delta: string }
  /** O texto parcial recebido até aqui era rascunho antes de usar ferramentas: a tela deve limpá-lo. */
  | { tipo: 'descartar_texto' }
  | { tipo: 'ferramenta_inicio'; id: string; nome: string }
  | { tipo: 'ferramenta_fim'; id: string; nome: string; resumo: string; ms: number; erro?: boolean };

export interface OpcoesChat {
  sinal?: AbortSignal;
  aoEvento?: (evento: EventoChat) => void;
}

export interface UsoTokens {
  entrada: number;
  saida: number;
  /** Tokens de entrada lidos do cache do provedor, quando informado. */
  cache?: number;
}

/** Conferência automática dos números citados na resposta contra os dados consultados. */
export interface VerificacaoResposta {
  status: 'verificado' | 'atencao' | 'sem_valores';
  valoresConferidos: number;
  /** Valores citados que não aparecem em nenhum resultado de ferramenta. */
  valoresNaoEncontrados: string[];
}
