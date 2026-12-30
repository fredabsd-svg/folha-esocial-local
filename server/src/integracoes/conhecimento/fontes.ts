/**
 * Fontes oficiais usadas pela base de conhecimento. Os endereços foram conferidos na data
 * abaixo; ao revisar o conteúdo, atualize a data junto.
 */
import type { FonteVerbete } from '../conhecimento-esocial.js';

export const CONFERIDO_EM = '2026-12-30';

const ESOCIAL = 'https://www.gov.br/esocial/pt-br/documentacao-tecnica';
const PLANALTO = 'https://www.planalto.gov.br/ccivil_03';
const MTE = 'https://www.gov.br/trabalho-e-emprego/pt-br';

const fonte = (titulo: string, url: string): FonteVerbete => ({ titulo, url });

export const F = {
  mos: fonte('Manual de Orientação do eSocial (MOS) S-1.3, consolidado até a NO 13/2026', `${ESOCIAL}/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-13-2026.pdf`),
  mensagens: fonte('eSocial: Mensagens do Sistema, versão 2.5 (abril/2026)', `${ESOCIAL}/manuais/998566-mensagensdosistema-v2-5.pdf`),
  desenvolvedor: fonte('Manual de Orientação do Desenvolvedor do eSocial, versão 1.16', `${ESOCIAL}/manuais/996775-manualorientacaodesenvolvedoresocialv1-16.pdf`),
  documentacao: fonte('eSocial: Documentação Técnica', ESOCIAL),
  leiaute: fonte('Leiautes do eSocial S-1.3 (NT 07/2026, rev. 20/10/2026)', `${ESOCIAL}/leiautes-esocial-versao-s-1-3-nt-07-2026-rev-20-10-2026/index.html`),
  tabelas: fonte('Tabelas do eSocial S-1.3 (NT 07/2026, rev. 20/10/2026)', `${ESOCIAL}/leiautes-esocial-versao-s-1-3-nt-07-2026-rev-20-10-2026/tabelas.html`),
  webGeral: fonte('eSocial: Manual do módulo Web Geral', 'https://www.gov.br/esocial/pt-br/empresas/manual-web-geral'),
  fgtsDigital: fonte('Manual de Orientação do FGTS Digital, versão 1.50 (20/03/2026)', `${MTE}/servicos/empregador/fgtsdigital/manual-e-documentacao-tecnica/manual-do-orientacao-do-fgts-digital-versao-1-50-20-03-2026.pdf`),
  consignado: fonte('MTE: Crédito do Trabalhador, manual de orientação do empregador', `${MTE}/assuntos/credito-do-trabalhador/empregador/manual-operacional-do-empregador`),
  portariaMte: fonte('Portaria Consolidada MTE nº 1/2025 (registro, CTPS Digital, CAGED e RAIS)', `${MTE}/assuntos/legislacao/portarias-1/portarias-vigentes-3/PDFPortariaMTEConsolidadan1de17dedezembrode2025compiladaem20.01.2026.pdf`),
  dctfweb: fonte('gov.br: Declarar débitos e créditos tributários federais (DCTFWeb)', 'https://www.gov.br/pt-br/servicos/declarar-debitos-e-creditos-tributarios-federais'),
  irrf2026: fonte('Receita Federal: tabelas do imposto de renda de 2026', 'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026'),
  inss2026: fonte('INSS: tabela de contribuição mensal', 'https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal'),
  clt: fonte('CLT (Decreto-Lei nº 5.452/1943), texto compilado', `${PLANALTO}/decreto-lei/del5452compilado.htm`),
  constituicao: fonte('Constituição Federal', `${PLANALTO}/constituicao/constituicao.htm`),
  lei7418: fonte('Lei nº 7.418/1985 (vale-transporte), compilada', `${PLANALTO}/leis/l7418compilado.htm`),
  lei605: fonte('Lei nº 605/1949 (repouso semanal remunerado)', `${PLANALTO}/leis/l0605.htm`),
  lei4090: fonte('Lei nº 4.090/1962 (13º salário)', `${PLANALTO}/leis/l4090.htm`),
  lei4749: fonte('Lei nº 4.749/1965 (pagamento do 13º salário)', `${PLANALTO}/leis/l4749.htm`),
  lei8036: fonte('Lei nº 8.036/1990 (FGTS)', `${PLANALTO}/leis/l8036consol.htm`),
  lei8212: fonte('Lei nº 8.212/1991 (custeio da Previdência)', `${PLANALTO}/leis/l8212compilado.htm`),
  lei8213: fonte('Lei nº 8.213/1991 (benefícios da Previdência)', `${PLANALTO}/leis/l8213compilado.htm`),
  lei9250: fonte('Lei nº 9.250/1995 (imposto de renda da pessoa física)', `${PLANALTO}/leis/l9250.htm`),
  lei10820: fonte('Lei nº 10.820/2003 (crédito consignado), compilada', `${PLANALTO}/leis/2003/l10.820compilado.htm`),
  lei12506: fonte('Lei nº 12.506/2011 (aviso prévio proporcional)', `${PLANALTO}/_ato2011-2014/2011/lei/l12506.htm`),
  lei15270: fonte('Lei nº 15.270/2025 (redução do imposto de renda)', `${PLANALTO}/_ato2023-2026/2025/lei/l15270.htm`),
  trtFerias: fonte('TRT-3: comunicação de férias fora do prazo', 'https://portal.trt3.jus.br/internet/conheca-o-trt/comunicacao/noticias-juridicas/importadas-2015-2016/ausencia-de-comunicacao-de-ferias-no-prazo-legal-constitui-infracao-administrativa-e-nao-gera-pagamento-em-dobro-05-08-2016-06-00-acs'),
} as const;
