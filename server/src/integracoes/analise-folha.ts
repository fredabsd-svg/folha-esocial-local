/**
 * Ferramentas determinísticas de análise da folha, usadas pelo modelo externo e
 * pelo motor local. Os cálculos são os do domínio; a IA apenas os apresenta.
 */
import { Analise } from './analise/comum.js';
import { detectarAnomalias } from './analise/anomalias.js';
import { detalharDemonstrativo } from './analise/demonstrativo.js';
import { listarMovimentacao } from './analise/movimentacao.js';
import { CRITERIOS, rankingFolha } from './analise/ranking.js';
import { consultarRubrica } from './analise/rubrica.js';
import type { FerramentaIa, ModuloFerramentas } from './ferramentas-base.js';

const COMPETENCIA = {
  type: 'string',
  description: 'AAAA-MM, MM/AAAA ou nome do mês ("agosto/2026"); AAAA para o 13º. Se omitida, usa a competência ativa.',
};

const objeto = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });

const definicoes: FerramentaIa[] = [
  {
    nome: 'detalhar_demonstrativo',
    descricao:
      'Holerite detalhado de um trabalhador em uma competência: cada rubrica com referência, valor, incidências e natureza; totais; bases e INSS, FGTS e IRRF calculados e do eSocial; pagamento (S-1210); e conferências com a explicação de cada diferença.',
    parametros: objeto(
      { trabalhador: { type: 'string', description: 'Nome (ou parte), CPF ou matrícula.' }, competencia: COMPETENCIA },
      ['trabalhador'],
    ),
  },
  {
    nome: 'consultar_rubrica',
    descricao:
      'Consulta uma rubrica por código ou parte da descrição: cadastro S-1010 vigente, incidências, quem recebeu na competência e o total nas competências recentes.',
    parametros: objeto({ busca: { type: 'string', description: 'Código ou parte da descrição.' }, competencia: COMPETENCIA }, ['busca']),
  },
  {
    nome: 'detectar_anomalias_folha',
    descricao:
      'Procura problemas na folha comparando com a competência anterior: variações grandes, rubricas novas ou sumidas, ausentes sem justificativa, líquido negativo, descontos altos, salário diferente do contrato, pagamentos divergentes e totalizadores faltando. Cada achado traz gravidade, valores e o que fazer.',
    parametros: objeto({
      competencia: COMPETENCIA,
      base: { type: 'string', description: 'Competência de comparação. Padrão: a anterior.' },
      limite: { type: 'integer', minimum: 1, maximum: 100, description: 'Máximo de achados (padrão 40).' },
    }),
  },
  {
    nome: 'listar_movimentacao',
    descricao:
      'Admissões, desligamentos (motivo e prazo de pagamento), férias, afastamentos e alterações salariais (S-2206) de um período.',
    parametros: objeto({
      perIni: { ...COMPETENCIA, description: 'Competência inicial do período.' },
      perFim: { ...COMPETENCIA, description: 'Competência final do período.' },
    }),
  },
  {
    nome: 'ranking_folha',
    descricao: 'Ordena os trabalhadores de uma competência por um critério, com posição, valor, participação no total e total.',
    parametros: objeto(
      {
        competencia: COMPETENCIA,
        criterio: { type: 'string', enum: [...CRITERIOS] },
        ordem: { type: 'string', enum: ['maiores', 'menores'], description: 'Padrão: maiores.' },
        limite: { type: 'integer', minimum: 1, maximum: 100, description: 'Padrão 10.' },
      },
      ['criterio'],
    ),
  },
];

const EXECUTORES: Record<string, (a: Analise, args: Record<string, unknown>) => unknown> = {
  detalhar_demonstrativo: detalharDemonstrativo,
  consultar_rubrica: consultarRubrica,
  detectar_anomalias_folha: detectarAnomalias,
  listar_movimentacao: listarMovimentacao,
  ranking_folha: rankingFolha,
};

export const moduloAnaliseFolha: ModuloFerramentas = {
  definicoes,
  executar(nome, args, ctx) {
    if (!Object.hasOwn(EXECUTORES, nome)) throw new Error(`Ferramenta desconhecida: ${nome}`);
    const a = new Analise(ctx);
    const dados = EXECUTORES[nome](a, args ?? {});
    return { dados, acoes: a.acoes() };
  },
};
