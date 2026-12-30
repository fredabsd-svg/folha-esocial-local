/** Códigos de incidência e naturezas de rubrica mais usadas. */
import type { VerbeteEsocial } from '../conhecimento-esocial.js';
import { F } from './fontes.js';

export const TABELAS_VERBETES: VerbeteEsocial[] = [
  {
    id: 'incidencia-cp', categoria: 'incidencia',
    titulo: 'codIncCP: códigos de contribuição previdenciária',
    resumo: 'Define se a rubrica é base de INSS, desconto, salário-maternidade, salário-família ou está suspensa.',
    detalhes: [
      '00 não é base; 11 base mensal; 12 base do 13º; 13 e 14 base só do empregador; 15 e 16 base só do segurado.',
      '21 e 22 salário-maternidade pago pela empresa; 25 e 26 pago pelo INSS; 23, 24, 27 e 28 salário-paternidade.',
      '31 e 32 contribuição descontada (mensal e 13º); 34 SEST; 35 SENAT; 51 salário-família; 91 a 98 suspensão judicial (exigem processo).',
    ],
    fontes: [F.leiaute, F.mos],
    palavras: ['codinccp', 'incidencia inss', 'base de inss', 'codigo previdenciario', 'rubrica sem inss'],
  },
  {
    id: 'incidencia-irrf', categoria: 'incidencia',
    titulo: 'codIncIRRF: códigos de imposto de renda',
    resumo: 'Classifica a rubrica como rendimento tributável, retenção, dedução ou rendimento isento (Tabela 21).',
    detalhes: [
      '9 não é rendimento nem retenção; 11 mensal, 12 13º, 13 férias, 14 PLR (rendimentos).',
      '31 a 34 retenção (mensal, 13º, férias, PLR); 41 a 43 previdência oficial; 46 a 48 previdência complementar; 51 a 54 pensão.',
      '67 plano de saúde; 70 a 79 e 700 em diante, isentos (72 diárias, 73 ajuda de custo, 74 indenização e rescisão, 75 abono pecuniário).',
    ],
    fontes: [F.tabelas, F.mos],
    palavras: ['codincirrf', 'incidencia irrf', 'imposto de renda rubrica', 'tabela 21', 'isento de imposto'],
  },
  {
    id: 'incidencia-fgts', categoria: 'incidencia',
    titulo: 'codIncFGTS: códigos de incidência do FGTS',
    resumo: 'Define se a rubrica entra na base do FGTS.',
    detalhes: [
      '00 não é base; 11 base mensal; 12 base do 13º; 21 base do aviso prévio indenizado.',
      '31 desconto do consignado (obrigatório e exclusivo da natureza 9253).',
      '91, 92 e 93 incidência suspensa por decisão judicial.',
    ],
    fontes: [F.leiaute],
    palavras: ['codincfgts', 'incidencia fgts', 'base de fgts', 'rubrica fgts'],
  },
  {
    id: 'rubrica-naturezas-comuns', categoria: 'rubrica',
    titulo: 'Naturezas de rubrica mais usadas (Tabela 03)',
    resumo: 'Códigos de natureza das verbas do dia a dia na folha.',
    detalhes: [
      'Salário 1000; horas extras 1003; DSR e feriado 1012; adiantamento de férias 1015; férias 1016; terço 1017; abono pecuniário 1023.',
      'Insalubridade 1202; periculosidade 1203; adicional noturno 1205; comissões 1207; salário-família 1409; PLR 1300.',
      'Vale-transporte indenizatório 1810; alimentação em tíquete PAT 1806; 13º 5001; adiantamento de salário 5501; pró-labore de sócios 3508.',
      'Descontos: INSS 9201; IRRF 9203; faltas 9207; vale-transporte 9216; plano de saúde 9219; pensão 9213; consignado 9253.',
      'Rescisão: saldo de salário 6000; 13º sobre aviso 6001; 13º proporcional 6002; aviso indenizado 6003; férias proporcionais 6006; férias vencidas 6007.',
    ],
    fontes: [F.tabelas],
    palavras: ['natureza de rubrica', 'natrubr', 'codigo de natureza', 'tabela 03', 'qual natureza usar', 'horas extras natureza'],
  },
  {
    id: 'rubrica-combinacoes', categoria: 'rubrica',
    titulo: 'Incidências usuais por verba',
    resumo: 'Ponto de partida para parametrizar as rubricas mais comuns; confirme quando a incidência for discutida.',
    detalhes: [
      'Salário, horas extras, DSR e adicionais: INSS 11, IRRF 11, FGTS 11.',
      'Férias gozadas e terço: INSS 11, IRRF 13, FGTS 11. Abono pecuniário: 00, 75, 00.',
      '13º na folha anual: 12, 12, 12. Adiantamento de 13º: sem INSS, FGTS 12.',
      'Aviso prévio indenizado: INSS 00 (entendimento usual), IRRF 74, FGTS 21.',
      'INSS descontado: 31 e IRRF 41. IRRF descontado: IRRF 31. Vale-transporte descontado: 00, 9, 00.',
    ],
    fontes: [F.tabelas, F.mos],
    palavras: ['incidencias da rubrica', 'incide inss', 'incide fgts', 'como parametrizar rubrica', 'ferias incide', 'aviso indenizado incide'],
  },
  {
    id: 'rubrica-tipos', categoria: 'rubrica',
    titulo: 'Tipo de rubrica: provento, desconto, informativa e dedutora',
    resumo: 'tpRubr 1 vencimento, 2 desconto, 3 informativa, 4 informativa dedutora.',
    detalhes: [
      'A informativa não é paga nem descontada, mas pode ser base de tributo ou de FGTS.',
      'A dedutora reduz base e exige justificativa em observação.',
      'Toda verba passa pela folha em rubrica própria, mesmo sem incidência.',
    ],
    fontes: [F.mos],
    palavras: ['tprubr', 'rubrica informativa', 'dedutora', 'tipo de rubrica'],
  },
];
