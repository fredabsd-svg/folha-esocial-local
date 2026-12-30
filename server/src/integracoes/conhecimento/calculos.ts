/** Cálculos explicados. Coerentes com as regras de server/src/calculo, que é quem calcula. */
import type { FonteVerbete, VerbeteEsocial } from '../conhecimento-esocial.js';
import { F } from './fontes.js';

function c(id: string, titulo: string, resumo: string, detalhes: string[], fontes: FonteVerbete[], palavras: string[]): VerbeteEsocial {
  return { id: `calculo-${id}`, categoria: 'calculo', titulo, resumo, detalhes, fontes, palavras };
}

export const CALCULOS_VERBETES: VerbeteEsocial[] = [
  c('inss', 'INSS do empregado: cálculo progressivo (2026)',
    'Cada alíquota incide só sobre a parte da base dentro da faixa, até o teto.',
    [
      '2026: até R$ 1.621,00 7,5%; até R$ 2.902,84 9%; até R$ 4.354,27 12%; até R$ 8.475,55 (teto) 14%.',
      'O sistema trunca em centavos a contribuição de cada faixa, como o S-5001.',
      'Competências de outro ano usam a tabela do ano; sem tabela cadastrada o sistema não estima.',
    ], [F.inss2026, F.mos],
    ['inss', 'tabela inss', 'desconto de inss', 'calcular inss', 'teto do inss', 'aliquota previdencia', 'progressivo']),
  c('irrf', 'IRRF mensal: deduções ou desconto simplificado',
    'Base = rendimentos tributáveis menos o maior entre as deduções legais e o desconto simplificado de R$ 607,20.',
    [
      'Tabela de 2026: isento até R$ 2.428,80; 7,5% (parcela 182,16) até 2.826,65; 15% (394,16) até 3.751,05; 22,5% (675,49) até 4.664,68; 27,5% (908,73) acima.',
      'Deduções legais: INSS, dependentes (R$ 189,59 cada), pensão alimentícia e previdência privada.',
      'Férias e 13º são calculados em separado; o 13º é exclusivo na fonte.',
      'O sistema dispensa a retenção de até R$ 10,00, exceto no 13º.',
    ], [F.irrf2026, F.lei9250],
    ['irrf', 'imposto de renda', 'calcular irrf', 'desconto simplificado', 'dependentes', 'tabela progressiva']),
  c('redutor-15270', 'Redução do IRRF da Lei 15.270/2025',
    'Desde 01/2026: zera o imposto para rendimentos até R$ 5.000,00 e reduz de forma decrescente até R$ 7.350,00.',
    [
      'Até R$ 5.000,00: redução de até R$ 312,89, de modo que o imposto seja zero.',
      'De R$ 5.000,01 a R$ 7.350,00: redução = 978,62 - (0,133145 x rendimentos tributáveis do mês), limitada ao imposto.',
      'Acima de R$ 7.350,00 não há redução. A fórmula usa o rendimento tributável, antes das deduções.',
      'O sistema aplica a redução ao 13º isoladamente e às férias em separado (para férias, confirme a orientação da Receita).',
    ], [F.lei15270, F.irrf2026],
    ['isencao ate 5 mil', 'redutor', 'lei 15270', 'isento de imposto de renda', 'reducao do imposto', 'quem ganha 5000']),
  c('fgts', 'FGTS: 8% (2% aprendiz)',
    'Depósito de 8% sobre a base de FGTS; 2% para aprendiz.',
    [
      'O sistema trunca o depósito em centavos, como o S-5003 e o FGTS Digital.',
      'Na dispensa sem justa causa a multa é de 40%; no acordo do art. 484-A, de 20%.',
      'Não incide sobre férias indenizadas, abono pecuniário e a própria multa.',
    ], [F.lei8036, F.clt],
    ['fgts', 'fundo de garantia', 'calcular fgts', 'multa de 40', 'aprendiz 2']),
  c('ferias', 'Férias: dias, terço e abono',
    'Salário (mais médias das variáveis) pelos dias de gozo, acrescido de 1/3.',
    [
      'Faltas injustificadas no período aquisitivo reduzem o direito (CLT, art. 130): até 5 dias, 30; de 6 a 14, 24; de 15 a 23, 18; de 24 a 32, 12; acima de 32, perde.',
      'Abono pecuniário: venda de um terço dos dias; sem INSS e FGTS e isento de IRRF.',
      'Fora do prazo de concessão as férias são pagas em dobro (CLT, art. 137).',
      'O sistema calcula avos de férias por período aquisitivo; fração de 15 dias ou mais conta 1/12. Médias variáveis precisam ser informadas.',
    ], [F.clt],
    ['ferias', 'calcular ferias', 'terco constitucional', 'um terco', 'abono pecuniario', 'vender ferias', 'faltas reduzem ferias']),
  c('decimo-terceiro', '13º salário: avos e tributação',
    '1/12 da remuneração por mês com 15 dias ou mais de trabalho no ano.',
    [
      'Primeira parcela: metade, sem INSS e IRRF (há FGTS). Segunda: valor total menos o adiantamento, com INSS e IRRF calculados em separado.',
      'Na rescisão, o 13º proporcional considera a projeção do aviso indenizado; na justa causa não é devido.',
      'Médias de variáveis não constam nos XML e precisam ser informadas.',
    ], [F.lei4090, F.lei4749],
    ['decimo terceiro', 'calcular 13', 'avos de 13', 'gratificacao natalina', '13 proporcional']),
  c('rescisao', 'Rescisão: verbas por motivo',
    'Saldo de salário sempre; 13º, férias, aviso e multa dependem do motivo.',
    [
      'Sem justa causa: aviso, 13º e férias proporcionais com 1/3, férias vencidas e multa de 40%.',
      'Pedido de demissão: 13º e férias, sem multa; aviso não cumprido pode ser descontado.',
      'Justa causa: saldo de salário e férias vencidas. Acordo (art. 484-A): metade do aviso indenizado e multa de 20%.',
      'Saldo de salário: salário dividido por 30 vezes os dias trabalhados no mês.',
    ], [F.clt, F.lei8036, F.lei12506],
    ['rescisao', 'calcular rescisao', 'verbas rescisorias', 'mandar embora', 'demissao sem justa causa', 'justa causa', 'acordo', 'saldo de salario', 'o que pagar']),
  c('aviso-previo', 'Aviso prévio proporcional: conta',
    'Dias = 30 + 3 por ano completo de serviço, com teto de 90.',
    [
      'Exemplo: 4 anos completos = 30 + 12 = 42 dias.',
      'No indenizado, a data projetada vale para 13º, férias e FGTS; o FGTS incide sobre o aviso.',
    ], [F.lei12506, F.clt],
    ['aviso previo proporcional', 'quantos dias de aviso', 'calcular aviso', 'anos de casa']),
  c('salario-familia-minimo', 'Salário mínimo e base de referência de 2026',
    'Salário mínimo de R$ 1.621,00 em 2026, primeira faixa do INSS.',
    [
      'O piso da categoria e a convenção coletiva prevalecem quando maiores.',
      'Na virada de ano, confirme a nova portaria do INSS e o decreto do salário mínimo.',
    ], [F.inss2026],
    ['salario minimo', 'piso']),
  c('horas-extras-dsr', 'Horas extras e DSR sobre variáveis',
    'Hora extra com adicional mínimo de 50%; as variáveis do mês geram descanso semanal remunerado.',
    [
      'A convenção coletiva pode fixar adicional maior. Domingo e feriado sem folga compensatória são pagos em dobro.',
      'DSR sobre variáveis: total das variáveis dividido pelos dias úteis, multiplicado pelos domingos e feriados.',
      'Verbas habituais refletem em férias, 13º, aviso e FGTS. O sistema não apura ponto: confere o que veio na folha.',
    ], [F.constituicao, F.clt, F.lei605],
    ['horas extras', 'hora extra', 'dsr', 'descanso semanal remunerado', 'adicional de 50', 'banco de horas']),
  c('adicionais', 'Adicional noturno, insalubridade e periculosidade',
    'Noturno urbano de 20% das 22h às 5h; periculosidade de 30%; insalubridade de 10%, 20% ou 40%.',
    [
      'A hora noturna urbana é reduzida (52 minutos e 30 segundos).',
      'Periculosidade incide sobre o salário básico; insalubridade, em regra, sobre o salário mínimo, salvo base maior em norma coletiva.',
      'Os dois não se acumulam: o empregado opta. O enquadramento depende de laudo.',
    ], [F.clt],
    ['adicional noturno', 'hora noturna', 'insalubridade', 'periculosidade', 'calcular adicional']),
  c('vale-transporte', 'Vale-transporte: desconto de até 6%',
    'O empregado participa com até 6% do salário básico; o que passar disso é do empregador.',
    [
      'O desconto se limita ao custo do benefício.',
      'Concedido na forma da lei, não integra salário, INSS nem FGTS.',
    ], [F.lei7418],
    ['vale transporte', 'vt', 'desconto de 6', 'passagem']),
  c('gestante', 'Gestante: estabilidade no emprego',
    'É vedada a dispensa sem justa causa da confirmação da gravidez até cinco meses após o parto.',
    [
      'A regra está no ADCT, art. 10, II, b, da Constituição.',
      'Há outras estabilidades (acidente de trabalho, CIPA, norma coletiva): confira antes de desligar.',
    ], [F.constituicao, F.lei8213],
    ['gravida', 'gestante', 'estabilidade', 'demitir gravida', 'gravidez']),
];
