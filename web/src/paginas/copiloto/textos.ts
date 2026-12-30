import { competencia as fmtComp } from '../../formato';

/** O que cada consulta do motor significa para quem está lendo. `true` = vale citar a competência. */
const FERRAMENTAS: Record<string, [string, boolean?]> = {
  diagnosticar_sistema: ['o que há importado nesta base'],
  diagnostico_local: ['o que há importado nesta base'],
  competencias: ['as competências disponíveis'],
  ajuda: ['as consultas disponíveis'],
  consultar_folha_competencia: ['a folha', true],
  comparar_competencias: ['a comparação entre competências'],
  listar_pendencias_divergencias: ['pendências e divergências', true],
  consultar_trabalhador: ['o cadastro do trabalhador'],
  gerar_previa_relatorio: ['a prévia do relatório', true],
  monitor_o_que_subiu: ['os envios ao eSocial'],
  auditar_rubricas_s1010: ['a tabela de rubricas'],
  consultar_rubrica: ['a rubrica'],
  consultar_espelho_guias: ['as guias', true],
  consultar_prova_real: ['a conferência com os totalizadores', true],
  consultar_radar_carteira: ['os avisos e prazos da empresa'],
  preparar_cobranca_cliente: ['o rascunho de cobrança', true],
  obter_raio_x_empresa: ['o Raio-X da empresa'],
  consultar_conhecimento_esocial: ['a base de orientações do eSocial'],
  explicar_rejeicao_esocial: ['o significado da rejeição'],
  detalhar_demonstrativo: ['o demonstrativo de pagamento', true],
  detectar_anomalias_folha: ['valores fora do padrão', true],
  listar_movimentacao: ['admissões, desligamentos e afastamentos', true],
  ranking_folha: ['os maiores valores da folha', true],
  propor_melhoria_sistema: ['os pontos do sistema a melhorar'],
  consultar_codigo_selecionado: ['o arquivo autorizado'],
};

export function nomeConsulta(nome: string, competencia?: string): string {
  const [texto, porCompetencia] = FERRAMENTAS[nome] ?? [nome.replace(/_/g, ' ')];
  return porCompetencia && competencia ? `${texto} de ${fmtComp(competencia)}` : texto;
}

export const ehUrlLocal = (url?: string) =>
  /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(url?.trim() ?? '');

/** Texto corrido, sem marcação, para leitores de tela. */
export const textoSimples = (t: string) =>
  t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*`|>]|-{3,}/g, ' ').replace(/\s+/g, ' ').trim();
