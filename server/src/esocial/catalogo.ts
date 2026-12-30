/**
 * Catálogo de eventos e de códigos do eSocial usados pelo sistema.
 *
 * As descrições servem para leitura dos relatórios. Fora as tabelas 03 e 19,
 * somente códigos usados por alguma regra estão listados; os demais aparecem
 * apenas pelo código. Confira sempre as tabelas do
 * leiaute vigente (Documentação Técnica do eSocial) — a versão de referência
 * desta implementação é o leiaute S-1.3.
 */

export type GrupoEvento = 'tabela' | 'nao_periodico' | 'periodico' | 'totalizador' | 'exclusao' | 'outro';

export interface InfoEvento {
  codigo: string;
  nome: string;
  grupo: GrupoEvento;
}

export const EVENTOS: Record<string, InfoEvento> = {
  evtInfoEmpregador: { codigo: 'S-1000', nome: 'Informações do empregador/contribuinte', grupo: 'tabela' },
  evtTabEstab: { codigo: 'S-1005', nome: 'Tabela de estabelecimentos, obras ou unidades de órgãos públicos', grupo: 'tabela' },
  evtTabRubrica: { codigo: 'S-1010', nome: 'Tabela de rubricas', grupo: 'tabela' },
  evtTabLotacao: { codigo: 'S-1020', nome: 'Tabela de lotações tributárias', grupo: 'tabela' },
  evtTabProcesso: { codigo: 'S-1070', nome: 'Tabela de processos administrativos/judiciais', grupo: 'tabela' },
  evtRemun: { codigo: 'S-1200', nome: 'Remuneração de trabalhador vinculado ao RGPS', grupo: 'periodico' },
  evtRmnRPPS: { codigo: 'S-1202', nome: 'Remuneração de servidor vinculado ao RPPS', grupo: 'periodico' },
  evtBenPrRP: { codigo: 'S-1207', nome: 'Benefícios - entes públicos', grupo: 'periodico' },
  evtPgtos: { codigo: 'S-1210', nome: 'Pagamentos de rendimentos do trabalho', grupo: 'periodico' },
  evtComProd: { codigo: 'S-1260', nome: 'Comercialização da produção rural pessoa física', grupo: 'periodico' },
  evtContratAvNP: { codigo: 'S-1270', nome: 'Contratação de trabalhadores avulsos não portuários', grupo: 'periodico' },
  evtInfoComplPer: { codigo: 'S-1280', nome: 'Informações complementares aos eventos periódicos', grupo: 'periodico' },
  evtReabreEvPer: { codigo: 'S-1298', nome: 'Reabertura dos eventos periódicos', grupo: 'periodico' },
  evtFechaEvPer: { codigo: 'S-1299', nome: 'Fechamento dos eventos periódicos', grupo: 'periodico' },
  evtAdmPrelim: { codigo: 'S-2190', nome: 'Registro preliminar de trabalhador', grupo: 'nao_periodico' },
  evtAdmissao: { codigo: 'S-2200', nome: 'Cadastramento inicial do vínculo e admissão/ingresso de trabalhador', grupo: 'nao_periodico' },
  evtAltCadastral: { codigo: 'S-2205', nome: 'Alteração de dados cadastrais do trabalhador', grupo: 'nao_periodico' },
  evtAltContratual: { codigo: 'S-2206', nome: 'Alteração de contrato de trabalho/relação estatutária', grupo: 'nao_periodico' },
  evtCAT: { codigo: 'S-2210', nome: 'Comunicação de acidente de trabalho', grupo: 'nao_periodico' },
  evtMonit: { codigo: 'S-2220', nome: 'Monitoramento da saúde do trabalhador', grupo: 'nao_periodico' },
  evtToxic: { codigo: 'S-2221', nome: 'Exame toxicológico do motorista profissional', grupo: 'nao_periodico' },
  evtAfastTemp: { codigo: 'S-2230', nome: 'Afastamento temporário', grupo: 'nao_periodico' },
  evtCessao: { codigo: 'S-2231', nome: 'Cessão/exercício em outro órgão', grupo: 'nao_periodico' },
  evtExpRisco: { codigo: 'S-2240', nome: 'Condições ambientais do trabalho - agentes nocivos', grupo: 'nao_periodico' },
  evtReintegr: { codigo: 'S-2298', nome: 'Reintegração/outros provimentos', grupo: 'nao_periodico' },
  evtDeslig: { codigo: 'S-2299', nome: 'Desligamento', grupo: 'nao_periodico' },
  evtTSVInicio: { codigo: 'S-2300', nome: 'Trabalhador sem vínculo de emprego/estatutário - início', grupo: 'nao_periodico' },
  evtTSVAltContr: { codigo: 'S-2306', nome: 'Trabalhador sem vínculo de emprego/estatutário - alteração contratual', grupo: 'nao_periodico' },
  evtTSVTermino: { codigo: 'S-2399', nome: 'Trabalhador sem vínculo de emprego/estatutário - término', grupo: 'nao_periodico' },
  evtCdBenefIn: { codigo: 'S-2400', nome: 'Cadastro de beneficiário - entes públicos', grupo: 'nao_periodico' },
  evtCdBenefAlt: { codigo: 'S-2405', nome: 'Alteração de dados cadastrais do beneficiário', grupo: 'nao_periodico' },
  evtCdBenIn: { codigo: 'S-2410', nome: 'Cadastro de benefício - entes públicos', grupo: 'nao_periodico' },
  evtCdBenAlt: { codigo: 'S-2416', nome: 'Alteração do cadastro de benefício', grupo: 'nao_periodico' },
  evtReativBen: { codigo: 'S-2418', nome: 'Reativação de benefício', grupo: 'nao_periodico' },
  evtCdBenTerm: { codigo: 'S-2420', nome: 'Cadastro de benefício - término', grupo: 'nao_periodico' },
  evtProcTrab: { codigo: 'S-2500', nome: 'Processo trabalhista', grupo: 'nao_periodico' },
  evtContProc: { codigo: 'S-2501', nome: 'Informações de tributos decorrentes de processo trabalhista', grupo: 'nao_periodico' },
  evtConsolidContProc: { codigo: 'S-2555', nome: 'Solicitação de consolidação das informações de tributos decorrentes de processo trabalhista', grupo: 'nao_periodico' },
  evtExclusao: { codigo: 'S-3000', nome: 'Exclusão de eventos', grupo: 'exclusao' },
  evtExcProcTrab: { codigo: 'S-3500', nome: 'Exclusão de eventos - processo trabalhista', grupo: 'exclusao' },
  evtBasesTrab: { codigo: 'S-5001', nome: 'Informações das contribuições sociais por trabalhador', grupo: 'totalizador' },
  evtIrrfBenef: { codigo: 'S-5002', nome: 'Imposto de renda retido na fonte por trabalhador', grupo: 'totalizador' },
  evtBasesFGTS: { codigo: 'S-5003', nome: 'Informações do FGTS por trabalhador', grupo: 'totalizador' },
  evtCS: { codigo: 'S-5011', nome: 'Informações das contribuições sociais consolidadas por contribuinte', grupo: 'totalizador' },
  evtIrrf: { codigo: 'S-5012', nome: 'Imposto de renda retido na fonte consolidado por contribuinte', grupo: 'totalizador' },
  evtFGTS: { codigo: 'S-5013', nome: 'Informações do FGTS consolidadas por contribuinte', grupo: 'totalizador' },
  evtTribProcTrab: { codigo: 'S-5501', nome: 'Informações consolidadas de tributos decorrentes de processo trabalhista', grupo: 'totalizador' },
  evtFGTSProcTrab: { codigo: 'S-5503', nome: 'Informações do FGTS por trabalhador em processo trabalhista', grupo: 'totalizador' },
  evtAnotJud: { codigo: 'S-8200', nome: 'Anotação judicial do vínculo', grupo: 'nao_periodico' },
  evtBaixa: { codigo: 'S-8299', nome: 'Baixa judicial do vínculo', grupo: 'nao_periodico' },
};

export function infoEvento(tag: string): InfoEvento {
  return EVENTOS[tag] ?? { codigo: tag, nome: `Evento não catalogado (${tag})`, grupo: 'outro' };
}

export const CODIGO_PARA_TAG: Record<string, string> = Object.fromEntries(
  Object.entries(EVENTOS).map(([tag, i]) => [i.codigo, tag]),
);

type Tabela = Record<string, string>;

/** tpRubr (S-1010) */
export const TP_RUBR: Tabela = {
  '1': 'Vencimento, provento ou pensão',
  '2': 'Desconto',
  '3': 'Informativa',
  '4': 'Informativa dedutora',
};

export const IND_APURACAO: Tabela = { '1': 'Mensal', '2': 'Anual (13º salário)' };

/** undSalFixo (S-2200/S-2206) */
export const UND_SAL_FIXO: Tabela = {
  '1': 'Por hora',
  '2': 'Por dia',
  '3': 'Por semana',
  '4': 'Por quinzena',
  '5': 'Por mês',
  '6': 'Por tarefa',
  '7': 'Não aplicável - salário exclusivamente variável',
};

/** tpPgto (S-1210) — subconjunto usado pelas regras */
export const TP_PGTO: Tabela = {
  '1': 'Remuneração apurada no S-1200',
  '2': 'Verbas rescisórias apuradas no S-2299',
  '3': 'Verbas rescisórias apuradas no S-2399',
  '4': 'Remuneração apurada no S-1202',
  '5': 'Benefícios apurados no S-1207',
};

/** codMotAfast (Tabela 18) — subconjunto */
export const MOT_AFAST: Tabela = {
  '01': 'Acidente/doença do trabalho',
  '03': 'Acidente/doença não relacionada ao trabalho',
  '06': 'Aposentadoria por invalidez (incapacidade permanente)',
  '15': 'Gozo de férias ou recesso',
  '17': 'Licença-maternidade',
  '21': 'Licença não remunerada ou sem vencimento',
  '29': 'Serviço militar obrigatório',
  '35': 'Licença-maternidade - antecipação/prorrogação mediante atestado médico',
};
export const COD_MOT_AFAST_FERIAS = '15';

/** mtvDeslig (Tabela 19), completa, conforme o leiaute S-1.3 (NT 07/2026), inclusive códigos encerrados. */
export const MTV_DESLIG: Tabela = {
  '01': 'Rescisão com justa causa, por iniciativa do empregador',
  '02': 'Rescisão sem justa causa, por iniciativa do empregador',
  '03': 'Rescisão antecipada do contrato a termo por iniciativa do empregador',
  '04': 'Rescisão antecipada do contrato a termo por iniciativa do empregado',
  '05': 'Rescisão por culpa recíproca',
  '06': 'Rescisão por término do contrato a termo',
  '07': 'Rescisão do contrato de trabalho por iniciativa do empregado',
  '08': 'Rescisão do contrato de trabalho por interesse do(a) empregado(a), nas hipóteses previstas nos arts. 394 e 483, § 1º, da CLT',
  '09': 'Rescisão por opção do empregado em virtude de falecimento do empregador individual ou empregador doméstico',
  '10': 'Rescisão por falecimento do empregado',
  '11': 'Transferência de empregado para empresa do mesmo grupo empresarial que tenha assumido os encargos trabalhistas, sem que tenha havido rescisão do contrato de trabalho',
  '12': 'Transferência de empregado da empresa consorciada para o consórcio que tenha assumido os encargos trabalhistas, e vice-versa, sem que tenha havido rescisão do contrato de trabalho',
  '13': 'Transferência de empregado de empresa ou consórcio, para outra empresa ou consórcio que tenha assumido os encargos trabalhistas por motivo de sucessão (fusão, cisão ou incorporação), sem que tenha havido rescisão do contrato de trabalho',
  '14': 'Rescisão do contrato de trabalho por encerramento da empresa, de seus estabelecimentos ou supressão de parte de suas atividades ou falecimento do empregador individual ou empregador doméstico sem continuação da atividade',
  '15': 'Rescisão do contrato de aprendizagem por desempenho insuficiente, inadaptação ou ausência injustificada do aprendiz à escola que implique perda do ano letivo',
  '16': 'Declaração de nulidade do contrato de trabalho por infringência ao inciso II do art. 37 da Constituição Federal, quando mantido o direito ao salário',
  '17': 'Rescisão indireta do contrato de trabalho',
  '18': 'Aposentadoria compulsória',
  '19': 'Aposentadoria por idade',
  '20': 'Aposentadoria por idade e tempo de contribuição',
  '21': 'Reforma militar',
  '22': 'Reserva militar',
  '23': 'Exoneração',
  '24': 'Demissão',
  '25': 'Vacância de cargo efetivo',
  '26': 'Rescisão do contrato de trabalho por paralisação temporária ou definitiva da empresa, estabelecimento ou parte das atividades motivada por atos de autoridade municipal, estadual ou federal',
  '27': 'Rescisão por motivo de força maior',
  '28': 'Término da cessão/requisição',
  '29': 'Redistribuição ou Reforma Administrativa',
  '30': 'Mudança de regime trabalhista',
  '31': 'Reversão de reintegração',
  '32': 'Extravio de militar',
  '33': 'Rescisão por acordo entre as partes (art. 484-A da CLT)',
  '34': 'Transferência de titularidade do empregado doméstico para outro representante da mesma unidade familiar',
  '35': 'Extinção do contrato de trabalho intermitente',
  '36': 'Mudança de CPF',
  '37': 'Remoção, em caso de alteração do órgão declarante',
  '38': 'Aposentadoria, exceto por invalidez',
  '39': 'Aposentadoria de servidor estatutário, por invalidez',
  '40': 'Término de exercício de mandato',
  '41': 'Rescisão do contrato de aprendizagem por desempenho insuficiente ou inadaptação do aprendiz',
  '42': 'Rescisão do contrato de aprendizagem por ausência injustificada do aprendiz à escola que implique perda do ano letivo',
  '43': 'Transferência de empregado de empresa considerada inapta por inexistência de fato',
  '44': 'Agrupamento contratual',
  '45': 'Exclusão de militar das Forças Armadas do serviço ativo, com efeitos financeiros',
  '46': 'Exclusão de militar das Forças Armadas do serviço ativo, sem efeitos financeiros',
  '47': 'Rescisão do contrato de trabalho por encerramento da empresa, de seus estabelecimentos ou supressão de parte de suas atividades',
  '48': 'Falecimento do empregador individual sem continuação da atividade',
  '49': 'Falecimento do empregador doméstico sem continuação da atividade',
};

/**
 * Motivos com multa do FGTS e o percentual: Lei 8.036/1990, art. 18, e Decreto
 * 99.684/1990, art. 9º (40%, inclusive na rescisão indireta; 20% na culpa
 * recíproca e na força maior); CLT, art. 484-A (acordo, 20%).
 */
export const MULTA_FGTS_POR_MOTIVO: Record<string, number> = {
  '02': 0.4,
  '03': 0.4,
  '05': 0.2,
  '17': 0.4,
  '27': 0.2,
  '33': 0.2,
};

/** codCateg (Tabela 01) — subconjunto */
export const COD_CATEG: Tabela = {
  '101': 'Empregado - geral',
  '103': 'Empregado - aprendiz',
  '104': 'Empregado - doméstico',
  '111': 'Empregado - contrato de trabalho intermitente',
  '701': 'Contribuinte individual - autônomo em geral',
  '721': 'Contribuinte individual - diretor não empregado, com FGTS',
  '722': 'Contribuinte individual - diretor não empregado, sem FGTS',
  '723': 'Contribuinte individual - empresário, sócio e membro de conselho',
  '901': 'Estagiário',
};

export function ehEmpregado(codCateg?: string | null): boolean {
  return !!codCateg && /^1\d\d$/.test(codCateg);
}

/** natRubr (Tabela 03), completa, conforme o leiaute S-1.3 (NT 07/2026), inclusive naturezas encerradas. */
export const NAT_RUBR: Tabela = {
  '1000': 'Salário, vencimento, soldo',
  '1001': 'Subsídio',
  '1002': 'Descanso semanal remunerado - DSR',
  '1003': 'Horas extraordinárias',
  '1004': 'Horas extraordinárias - Banco de horas',
  '1005': 'Direito de arena',
  '1006': 'Intervalos intra e inter jornadas não concedidos',
  '1007': 'Luvas e premiações',
  '1009': 'Salário-família - Complemento',
  '1010': 'Salário in natura - Pagos em bens ou serviços',
  '1011': 'Sobreaviso e prontidão',
  '1012': 'Descanso semanal remunerado - DSR e feriado',
  '1015': 'Adiantamento de férias',
  '1016': 'Férias',
  '1017': 'Terço constitucional de férias',
  '1018': 'Férias - Abono ou gratificação de férias superior a 20 dias',
  '1019': 'Terço constitucional de férias - Abono ou gratificação de férias superior a 20 dias',
  '1020': 'Férias',
  '1021': 'Férias - Abono ou gratificação de férias superior a 20 dias',
  '1022': 'Férias - Abono ou gratificação de férias não excedente a 20 dias',
  '1023': 'Férias - Abono pecuniário',
  '1024': 'Férias - Dobro na vigência do contrato',
  '1040': 'Licença-prêmio',
  '1041': 'Licença-prêmio indenizada',
  '1050': 'Remuneração de dias de afastamento',
  '1080': 'Stock option',
  '1099': 'Outras verbas salariais',
  '1201': 'Adicional de função / cargo confiança',
  '1202': 'Adicional de insalubridade',
  '1203': 'Adicional de periculosidade',
  '1204': 'Adicional de transferência',
  '1205': 'Adicional noturno',
  '1206': 'Adicional por tempo de serviço',
  '1207': 'Comissões, porcentagens, produção',
  '1208': 'Gueltas ou gorjetas - Repassadas por fornecedores ou clientes',
  '1209': 'Gueltas ou gorjetas - Repassadas pelo empregador',
  '1210': 'Gratificação por acordo ou convenção coletiva',
  '1211': 'Gratificações',
  '1212': 'Gratificações ou outras verbas de natureza permanente',
  '1213': 'Gratificações ou outras verbas de natureza transitória',
  '1214': 'Adicional de penosidade',
  '1215': 'Adicional de unidocência',
  '1216': 'Adicional de localidade',
  '1217': 'Gratificação de curso/concurso',
  '1225': 'Quebra de caixa',
  '1230': 'Remuneração do dirigente sindical',
  '1299': 'Outros adicionais',
  '1300': 'PLR - Participação em Lucros ou Resultados',
  '1350': 'Bolsa de estudo - Estagiário',
  '1351': 'Bolsa de estudo - Médico residente',
  '1352': 'Bolsa de estudo ou pesquisa',
  '1401': 'Abono',
  '1402': 'Abono PIS/PASEP',
  '1403': 'Abono legal',
  '1404': 'Auxílio babá',
  '1405': 'Assistência médica',
  '1406': 'Auxílio-creche',
  '1407': 'Auxílio-educação',
  '1409': 'Salário-família',
  '1410': 'Auxílio - Locais de difícil acesso',
  '1411': 'Auxílio-natalidade',
  '1412': 'Abono permanência',
  '1601': 'Ajuda de custo - Aeronauta',
  '1602': 'Ajuda de custo de transferência',
  '1603': 'Ajuda de custo',
  '1604': 'Ajuda de custo - Acima de 50% da remuneração mensal',
  '1619': 'Ajuda compensatória - Programa Emergencial de Manutenção do Emprego e da Renda',
  '1620': 'Ressarcimento de despesas pelo uso de veículo próprio',
  '1621': 'Ressarcimento de despesas de viagem, exceto despesas com veículos',
  '1623': 'Ressarcimento de provisão',
  '1629': 'Ressarcimento de outras despesas',
  '1650': 'Diárias de viagem',
  '1651': 'Diárias de viagem - Até 50% do salário',
  '1652': 'Diárias de viagem - Acima de 50% do salário',
  '1799': 'Alimentação concedida em pecúnia com caráter indenizatório',
  '1800': 'Alimentação concedida em pecúnia com caráter salarial',
  '1801': 'Alimentação',
  '1802': 'Etapas (marítimos)',
  '1805': 'Moradia',
  '1806': 'Alimentação em ticket ou cartão, vinculada ao PAT',
  '1807': 'Alimentação em ticket ou cartão, não vinculada ao PAT',
  '1808': 'Cesta básica ou refeição, vinculada ao PAT',
  '1809': 'Cesta básica ou refeição, não vinculada ao PAT',
  '1810': 'Vale-transporte ou auxílio-transporte com caráter indenizatório',
  '1811': 'Auxílio-transporte ou auxílio-combustível com caráter salarial',
  '1899': 'Outros auxílios',
  '1901': 'Juros e/ou atualização monetária',
  '2501': 'Prêmios',
  '2502': 'Liberalidades concedidas em mais de duas parcelas anuais',
  '2510': 'Direitos autorais e intelectuais',
  '2801': 'Quarentena remunerada',
  '2901': 'Empréstimos',
  '2902': 'Vestuário e equipamentos',
  '2903': 'Vestuário e equipamentos',
  '2920': 'Reembolsos diversos',
  '2930': 'Insuficiência de saldo',
  '2999': 'Arredondamentos',
  '3501': 'Remuneração por prestação de serviços',
  '3505': 'Retiradas (pró-labore) de diretores empregados',
  '3506': 'Retiradas (pró-labore) de diretores não empregados',
  '3508': 'Retiradas (pró-labore) de proprietários ou sócios',
  '3509': 'Honorários a conselheiros',
  '3510': 'Gratificação (jeton)',
  '3511': 'Gratificação eleitoral',
  '3520': 'Remuneração de cooperado',
  '3525': 'Côngruas, prebendas e afins',
  '4010': 'Complementação salarial de auxílio-doença',
  '4011': 'Complemento de salário-mínimo - RPPS',
  '4050': 'Salário-maternidade',
  '4051': 'Salário-maternidade - 13° salário',
  '4052': 'Salário-paternidade',
  '4053': 'Salário-paternidade - 13° salário',
  '5001': '13º salário',
  '5005': '13° salário complementar',
  '5501': 'Adiantamento de salário',
  '5504': '13º salário - Adiantamento',
  '5510': 'Adiantamento de benefícios previdenciários',
  '6000': 'Saldo de salários na rescisão contratual',
  '6001': '13º salário relativo ao aviso prévio indenizado',
  '6002': '13° salário proporcional na rescisão',
  '6003': 'Indenização compensatória do aviso prévio',
  '6004': 'Férias - Dobro na rescisão',
  '6006': 'Férias proporcionais',
  '6007': 'Férias vencidas na rescisão',
  '6101': 'Indenização compensatória - Multa rescisória 20 ou 40% (CF/88)',
  '6102': 'Indenização do art. 9º da Lei 7.238/1984',
  '6103': 'Indenização do art. 14 da Lei 5.889/1973',
  '6104': 'Indenização do art. 479 da CLT',
  '6105': 'Indenização recebida a título de incentivo a demissão',
  '6106': 'Multa do art. 477 da CLT',
  '6107': 'Indenização por quebra de estabilidade',
  '6108': 'Tempo de espera do motorista profissional',
  '6119': 'Indenização rescisória - Programa Emergencial de Manutenção do Emprego e da Renda',
  '6129': 'Outras verbas não remuneratórias (indenizatórias ou multas)',
  '6901': 'Desconto do aviso prévio',
  '6904': 'Multa prevista no art. 480 da CLT',
  '7001': 'Proventos',
  '7002': 'Proventos - Pensão por morte Civil',
  '7003': 'Proventos - Reserva',
  '7004': 'Proventos - Reforma',
  '7005': 'Pensão Militar',
  '7006': 'Auxílio-reclusão',
  '7007': 'Pensões especiais',
  '7008': 'Complementação de aposentadoria/ pensão',
  '9200': 'Desconto de adiantamentos',
  '9201': 'Contribuição previdenciária',
  '9202': 'Contribuição militar',
  '9203': 'Imposto de Renda Retido na Fonte',
  '9205': 'Provisão de contribuição previdenciária',
  '9207': 'Faltas',
  '9208': 'Atrasos',
  '9209': 'Faltas ou atrasos',
  '9210': 'DSR s/faltas e atrasos',
  '9211': 'DSR sobre faltas',
  '9212': 'DSR sobre atrasos',
  '9213': 'Pensão alimentícia',
  '9214': '13° salário - Desconto de adiantamento',
  '9216': 'Desconto de vale-transporte',
  '9217': 'Contribuição a Outras Entidades e Fundos',
  '9218': 'Retenções judiciais',
  '9219': 'Desconto de assistência médica ou odontológica - Plano coletivo empresarial',
  '9220': 'Alimentação - Desconto',
  '9221': 'Desconto de férias',
  '9222': 'Desconto de outros impostos e contribuições',
  '9223': 'Previdência complementar - Parte do empregado',
  '9224': 'FAPI - Parte do empregado',
  '9225': 'Previdência complementar - Parte do servidor',
  '9226': 'Desconto de férias - Abono',
  '9230': 'Contribuição sindical laboral',
  '9231': 'Mensalidade sindical ou associativa',
  '9232': 'Contribuição sindical - Assistencial',
  '9233': 'Contribuição sindical - Confederativa',
  '9240': 'Alimentação concedida em pecúnia - Desconto',
  '9241': 'Alimentação em ticket ou cartão, vinculada ao PAT - Desconto',
  '9242': 'Alimentação em ticket ou cartão, não vinculada ao PAT - Desconto',
  '9243': 'Cesta básica ou refeição, vinculada ao PAT - Desconto',
  '9244': 'Cesta básica ou refeição, não vinculada ao PAT - Desconto',
  '9250': 'Seguro de vida - Desconto',
  '9253': 'Empréstimos eConsignado - Desconto',
  '9254': 'Empréstimos consignados - Desconto',
  '9255': 'Empréstimos do empregador - Desconto',
  '9258': 'Convênios',
  '9260': 'FIES - Desconto',
  '9270': 'Danos e prejuízos causados pelo trabalhador',
  '9290': 'Desconto de pagamento indevido em meses anteriores',
  '9291': 'Abate-teto',
  '9292': 'Ressarcimento ao erário',
  '9293': 'Honorários advocatícios',
  '9294': 'Redutor EC 41/03',
  '9299': 'Outros descontos',
  '9901': 'Base de cálculo da contribuição previdenciária',
  '9902': 'Total da base de cálculo do FGTS',
  '9903': 'Total da base de cálculo do IRRF',
  '9904': 'Total da base de cálculo do FGTS rescisório',
  '9905': 'Serviço militar',
  '9906': 'Remuneração no exterior',
  '9907': 'Total da contribuição da previdenciária patronal - RPPS',
  '9908': 'FGTS - Depósito',
  '9910': 'Seguros',
  '9911': 'Assistência Médica',
  '9912': 'Desconto de assistência médica ou odontológica - Plano diferente de coletivo empresarial',
  '9928': 'Salário-paternidade pago pela Previdência Social',
  '9929': 'Salário-paternidade pago pela Previdência Social - 13° salário',
  '9930': 'Salário-maternidade pago pela Previdência Social',
  '9931': 'Salário-maternidade pago pela Previdência Social - 13° salário',
  '9932': 'Auxílio-doença acidentário',
  '9933': 'Auxílio-doença',
  '9938': 'Isenção IRRF - 65 anos',
  '9939': 'Outros valores tributáveis',
  '9950': 'Horas extraordinárias - Banco de horas',
  '9951': 'Horas compensadas - Banco de horas',
  '9989': 'Outros valores informativos',
};
export const NAT_FERIAS = new Set(['1016', '1017']);

/** codIncCP — subconjunto */
export const INC_CP: Tabela = {
  '00': 'Não é base de cálculo',
  '11': 'Base de cálculo - salário de contribuição mensal',
  '12': 'Base de cálculo - 13º salário',
  '13': 'Base exclusiva do empregador - mensal',
  '14': 'Base exclusiva do empregador - 13º salário',
  '15': 'Base exclusiva do segurado - mensal',
  '16': 'Base exclusiva do segurado - 13º salário',
  '21': 'Salário-maternidade mensal pago pelo empregador',
  '22': 'Salário-maternidade 13º salário pago pelo empregador',
  '31': 'Contribuição descontada do segurado - mensal',
  '32': 'Contribuição descontada do segurado - 13º salário',
  '51': 'Salário-família',
};

/** codIncIRRF — subconjunto */
export const INC_IRRF: Tabela = {
  '00': 'Rendimento não tributável',
  '09': 'Outras verbas não consideradas como base de cálculo ou rendimento',
  '11': 'Remuneração mensal',
  '12': '13º salário',
  '13': 'Férias',
  '14': 'PLR',
  '31': 'Retenção do IRRF - remuneração mensal',
  '32': 'Retenção do IRRF - 13º salário',
  '33': 'Retenção do IRRF - férias',
  '41': 'Dedução - previdência social oficial - mensal',
  '42': 'Dedução - previdência social oficial - 13º salário',
  '43': 'Dedução - previdência social oficial - férias',
  '46': 'Dedução - previdência privada - mensal',
  '47': 'Dedução - previdência privada - 13º salário',
  '48': 'Dedução - previdência privada - férias',
  '51': 'Pensão alimentícia - mensal',
  '52': 'Pensão alimentícia - 13º salário',
  '53': 'Pensão alimentícia - férias',
};

/** codIncFGTS — subconjunto */
export const INC_FGTS: Tabela = {
  '00': 'Não é base de cálculo do FGTS',
  '11': 'Base de cálculo do FGTS mensal',
  '12': 'Base de cálculo do FGTS 13º salário',
  '21': 'Base de cálculo do FGTS aviso prévio indenizado',
};

/** Códigos de receita (tpCR / CRMen) da DCTFWeb usados no S-5011 e S-5012 */
export const CR_DCTFWEB: Record<string, string> = {
  '108201': 'CP Segurados — Empregados / Trabalhadores avulsos (mensal)',
  '108202': 'CP Segurados — Empregado rural de curto prazo',
  '108221': 'CP Segurados — Empregados / Trabalhadores avulsos (13º salário)',
  '109901': 'CP Segurados — Contribuinte individual (11%)',
  '109902': 'CP Segurados — Contribuinte individual (20%)',
  '113801': 'CP Patronal — Empregados / Trabalhadores avulsos (mensal)',
  '113802': 'CP Patronal — Empregado rural de curto prazo',
  '113804': 'CP Patronal — Contribuintes individuais',
  '113821': 'CP Patronal — Empregados / Trabalhadores avulsos (13º salário)',
  '114101': 'CP Patronal — Adicional aposentadoria especial (GILRAT)',
  '117001': 'Terceiros — Salário-Educação',
  '117601': 'Terceiros — INCRA',
  '118101': 'Terceiros — SENAI',
  '118401': 'Terceiros — SESI',
  '119101': 'Terceiros — SESC',
  '119601': 'Terceiros — SENAC',
  '120001': 'Terceiros — SEBRAE',
  '121301': 'Terceiros — SENAR',
  '121801': 'Terceiros — SESCOOP',
  '122101': 'Terceiros — SEST',
  '122501': 'Terceiros — SENAT',
  '164601': 'CP Patronal — GILRAT (RAT ajustado pelo FAP)',
  '056107': 'IRRF — Trabalho assalariado (mensal, férias e 13º salário)',
  '056108': 'IRRF — Empregado doméstico (mensal, férias e 13º salário)',
  '056111': 'IRRF — Trabalhador rural / segurado especial (13º salário)',
  '056112': 'IRRF — Trabalhador rural / segurado especial (mensal e férias)',
  '056113': 'IRRF — Trabalhador rural / segurado especial (13º rescisório)',
  '058806': 'IRRF — Rendimento do trabalho sem vínculo empregatício',
  '356201': 'IRRF — Participação nos Lucros ou Resultados (PLR)',
};

export function descrever(tabela: Tabela, codigo?: string | null): string {
  if (!codigo) return '';
  // o XML traz "9" e "0" onde as tabelas daqui usam dois dígitos
  const nome = tabela[codigo] ?? (/^\d$/.test(codigo) ? tabela[`0${codigo}`] : undefined);
  return nome ? `${codigo} - ${nome}` : codigo;
}

export function descreverCr(codigo: string): string {
  return descrever(CR_DCTFWEB, codigo);
}

/** Versão do leiaute a partir do namespace (ex.: v_S_01_03_00 → S-1.3). */
export function versaoDoNamespace(ns?: string): string | undefined {
  if (!ns) return undefined;
  const m = /v_S_(\d{2})_(\d{2})_(\d{2})\/?$/.exec(ns);
  if (m) return `S-${Number(m[1])}.${Number(m[2])}${m[3] !== '00' ? '.' + Number(m[3]) : ''}`;
  const m2 = /v(\d{2})_(\d{2})_(\d{2})\/?$/.exec(ns);
  if (m2) return `${Number(m2[1])}.${Number(m2[2])}.${Number(m2[3])}`;
  return undefined;
}

export const CATALOGO_PUBLICO = {
  eventos: EVENTOS,
  tpRubr: TP_RUBR,
  indApuracao: IND_APURACAO,
  undSalFixo: UND_SAL_FIXO,
  tpPgto: TP_PGTO,
  motAfast: MOT_AFAST,
  mtvDeslig: MTV_DESLIG,
  codCateg: COD_CATEG,
  natRubr: NAT_RUBR,
  incCP: INC_CP,
  incIRRF: INC_IRRF,
  incFGTS: INC_FGTS,
  crDctfweb: CR_DCTFWEB,
  observacao:
    'Naturezas de rubrica e motivos de desligamento completos; as demais tabelas trazem só os códigos usados pelo sistema. ' +
    'Códigos não listados aparecem somente pelo número. Confira as tabelas do leiaute vigente.',
};
