/**
 * Motor local do copiloto: entendimento das perguntas (intenção e entidades),
 * contexto da conversa e valores conferidos contra o domínio.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import { Dados, num } from '../src/dominio/dados.js';
import { montarFolha } from '../src/dominio/folha.js';
import { montarRascunhoCobrancaCliente } from '../src/integracoes/copiloto-raiox.js';
import { todosOsExemplos, treinar } from '../src/integracoes/local/classificador.js';
import { consultaLocal, interpretarPergunta } from '../src/integracoes/consulta-local.js';
import type { MensagemChat } from '../src/integracoes/ia-provedores.js';
import { armComDemo, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const HOJE = '2026-09-15';
let arm: Armazenamento;
beforeAll(async () => {
  ({ arm } = await armComDemo());
});

interface Esperado {
  comp?: string[];
  faltam?: string[];
  mat?: string;
  tributo?: string;
  evento?: string;
  mov?: string;
  rubrica?: string;
  venc?: string;
}
type Caso = [string, string, Esperado?];

const CASOS: Caso[] = [
  ['oi', 'saudacao'],
  ['bom dia', 'saudacao'],
  ['o que você faz?', 'ajuda'],
  ['ajuda', 'ajuda'],
  ['resumo da folha', 'resumo'],
  ['Resumo da folha de agosto', 'resumo', { comp: ['2026-08'] }],
  ['me mostra a folha de jun/26', 'resumo', { comp: ['2026-06'] }],
  ['total de proventos 07/2026', 'resumo', { comp: ['2026-07'] }],
  ['quanto deu a folha no mês passado?', 'resumo', { comp: ['2026-08'] }],
  ['folha 2026-06', 'resumo', { comp: ['2026-06'] }],
  ['resumo de junho a agosto', 'resumo', { comp: ['2026-06', '2026-07', '2026-08'] }],
  ['resmo da folha de agsoto', 'resumo', { comp: ['2026-08'] }],
  ['folha de maio', 'resumo', { faltam: ['2026-05'] }],
  ['por que a folha não fecha?', 'nao_fecha'],
  ['pq a folha nao ta fechando', 'nao_fecha'],
  ['o que falta pra fechar agosto?', 'nao_fecha', { comp: ['2026-08'] }],
  ['posso fechar a folha?', 'nao_fecha'],
  ['julho já fechou?', 'nao_fecha', { comp: ['2026-07'] }],
  ['nao consigo fechar a folah', 'nao_fecha'],
  ['quanto a Sintética Dois ganhou em agosto?', 'valor_trabalhador', { mat: 'M002', comp: ['2026-08'] }],
  ['qual o salário líquido do Sintético Um?', 'valor_trabalhador', { mat: 'M001' }],
  ['quanto o aprendiz recebeu em julho', 'valor_trabalhador', { mat: 'M004', comp: ['2026-07'] }],
  ['liquido do tres em agosto', 'valor_trabalhador', { mat: 'M003', comp: ['2026-08'] }],
  ['qto ganhou o Aprendis Sintético', 'valor_trabalhador', { mat: 'M004' }],
  ['quanto ganhou a matricula M002', 'valor_trabalhador', { mat: 'M002' }],
  ['salário líquido do CPF 999.000.001-88', 'valor_trabalhador', { mat: 'M001' }],
  ['INSS do Sintético Um', 'valor_trabalhador', { mat: 'M001', tributo: 'inss' }],
  ['quanto a Ana ganhou em agosto?', 'valor_trabalhador', { comp: ['2026-08'] }],
  ['holerite do Sintético Três', 'demonstrativo', { mat: 'M003' }],
  ['contracheque da Sintética Dois de julho', 'demonstrativo', { mat: 'M002', comp: ['2026-07'] }],
  ['contra cheque do aprendiz', 'demonstrativo', { mat: 'M004' }],
  ['olerite do sintetico um', 'demonstrativo', { mat: 'M001' }],
  ['rescisão do sintético três', 'demonstrativo', { mat: 'M003' }],
  ['ficha do Sintético Um', 'ficha_trabalhador', { mat: 'M001' }],
  ['quando foi admitido o aprendiz?', 'ficha_trabalhador', { mat: 'M004' }],
  ['quantos funcionários tem?', 'lista_trabalhadores'],
  ['quais trabalhadores existem', 'lista_trabalhadores'],
  ['quem ganha mais?', 'ranking'],
  ['quem tem o menor líquido em julho', 'ranking', { comp: ['2026-07'] }],
  ['top 3 maiores salários', 'ranking'],
  ['qual funcionário tem mais descontos?', 'ranking'],
  ['compare julho com agosto', 'comparacao', { comp: ['2026-07', '2026-08'] }],
  ['o que mudou de junho para julho?', 'comparacao', { comp: ['2026-06', '2026-07'] }],
  ['por que a folha de agosto ficou maior?', 'comparacao', { comp: ['2026-08'] }],
  ['diferença entre jun/26 e ago/26', 'comparacao', { comp: ['2026-06', '2026-08'] }],
  ['compara os dois últimos meses', 'comparacao'],
  ['quem foi demitido?', 'movimentacao', { mov: 'desligados' }],
  ['quem foi mandado embora em agosto', 'movimentacao', { mov: 'desligados', comp: ['2026-08'] }],
  ['teve algum desligamento?', 'movimentacao', { mov: 'desligados' }],
  ['quem foi admitido em junho?', 'movimentacao', { mov: 'admitidos', comp: ['2026-06'] }],
  ['quem está de férias?', 'movimentacao', { mov: 'ferias' }],
  ['tem alguém afastado?', 'movimentacao', { mov: 'afastados' }],
  ['demitidso de agosto', 'movimentacao', { mov: 'desligados', comp: ['2026-08'] }],
  ['quem não recebeu?', 'pagamentos'],
  ['tem pagamento pendente em agosto?', 'pagamentos', { comp: ['2026-08'] }],
  ['eventos sem S-1210', 'pagamentos'],
  ['quais guias vencem este mês?', 'guias', { venc: '2026-09' }],
  ['guias de agosto', 'guias', { comp: ['2026-08'] }],
  ['quando vence o DARF?', 'guias'],
  ['o que vence em agosto', 'guias', { venc: '2026-08' }],
  ['quanto tenho que recolher de FGTS?', 'guias', { tributo: 'fgts' }],
  ['vencimento da dctfweb de julho', 'guias', { comp: ['2026-07'] }],
  ['qual o FGTS de julho?', 'tributo', { tributo: 'fgts', comp: ['2026-07'] }],
  ['quanto de INSS em agosto', 'tributo', { tributo: 'inss', comp: ['2026-08'] }],
  ['irrf de junho', 'tributo', { tributo: 'irrf', comp: ['2026-06'] }],
  ['encargos da folha', 'tributo'],
  ['imposto de renda retido em agosto', 'tributo', { tributo: 'irrf', comp: ['2026-08'] }],
  ['a prova real bate?', 'prova_real'],
  ['o INSS não está batendo', 'prova_real', { tributo: 'inss' }],
  ['confere os totalizadores de julho', 'prova_real', { comp: ['2026-07'] }],
  ['audite as rubricas', 'auditoria_rubricas'],
  ['tem rubrica com incidência errada?', 'auditoria_rubricas'],
  ['rubrica 1010', 'rubrica', { rubrica: '1010' }],
  ['quanto pagamos de horas extras em agosto?', 'rubrica', { rubrica: '1010', comp: ['2026-08'] }],
  ['quanto de vale transporte em julho', 'rubrica', { rubrica: '5020', comp: ['2026-07'] }],
  ['tem desconto de consignado?', 'consignado'],
  ['quanto de 13º em 2026?', 'decimo_terceiro'],
  ['tem alguma anomalia?', 'anomalias'],
  ['algo estranho na folha de agosto?', 'anomalias', { comp: ['2026-08'] }],
  ['quais são as pendências?', 'pendencias'],
  ['explica as divergências de agosto', 'pendencias', { comp: ['2026-08'] }],
  ['o que preciso corrigir?', 'pendencias'],
  ['pendencais de julho', 'pendencias', { comp: ['2026-07'] }],
  ['gerar folha analítica', 'relatorio'],
  ['quais relatórios tem?', 'relatorio'],
  ['exporta os líquidos a pagar de agosto', 'relatorio', { comp: ['2026-08'] }],
  ['emite o extrato de julho em pdf', 'relatorio', { comp: ['2026-07'] }],
  ['o que é o evento S-1298?', 'conhecimento', { evento: 'S-1298' }],
  ['para que serve o S-1210', 'conhecimento', { evento: 'S-1210' }],
  ['S-3000', 'conhecimento', { evento: 'S-3000' }],
  ['erro 1734 no envio', 'conhecimento'],
  ['qual o prazo do S-2200?', 'conhecimento', { evento: 'S-2200' }],
  ['como retificar um S-1200?', 'conhecimento', { evento: 'S-1200' }],
  ['mensagem de cobrança para o cliente', 'cobranca'],
  ['faz um email pro contador anterior pedindo os xml', 'cobranca'],
  ['raio-x da empresa', 'raio_x'],
  ['como está a empresa?', 'raio_x'],
  ['diagnóstico do sistema', 'diagnostico'],
  ['quais competências foram importadas?', 'diagnostico'],
  ['qual a capital da França?', 'fora_do_assunto'],
  // Escritas depois das regras prontas (teste cego: 14 de 20 antes dos ajustes).
  ['me fala quanto saiu de salário líquido no total em julho', 'resumo', { comp: ['2026-07'] }],
  ['a folha de agosto tá travada, o que eu faço?', 'nao_fecha', { comp: ['2026-08'] }],
  ['cadê o contracheque da dois?', 'demonstrativo', { mat: 'M002' }],
  ['o três foi desligado quando?', 'movimentacao', { mat: 'M003' }],
  ['quanto vai dar o darf de agosto', 'guias', { comp: ['2026-08'] }],
  ['quanto depositar de fundo de garantia esse mês', 'tributo', { tributo: 'fgts' }],
  ['teve gente nova na empresa em junho?', 'movimentacao', { comp: ['2026-06'], mov: 'admitidos' }],
  ['alguém saiu de ferias em julho', 'movimentacao', { comp: ['2026-07'], mov: 'ferias' }],
  ['qual colaborador custa mais caro', 'ranking'],
  ['de julho pra agosto a folha cresceu quanto?', 'comparacao', { comp: ['2026-07', '2026-08'] }],
  ['o que ta pendente nessa empresa', 'pendencias'],
  ['as rubricas estão certas?', 'auditoria_rubricas'],
  ['imprime os recibos de agosto', 'relatorio', { comp: ['2026-08'] }],
  ['o que significa o evento de reabertura?', 'conhecimento'],
  ['escreve um whatsapp pedindo os arquivos pro cliente', 'cobranca'],
  ['os valores batem com o governo?', 'prova_real'],
  ['quanto o sintetico um leva pra casa', 'valor_trabalhador', { mat: 'M001' }],
  ['salario da sintetica dois mes passado', 'valor_trabalhador', { mat: 'M002', comp: ['2026-08'] }],
  ['me dá um panorama geral', 'raio_x'],
  ['faltou pagar alguém?', 'pagamentos'],
];

function conferir([pergunta, intencao, esp = {}]: Caso, historico: MensagemChat[] = []): string | null {
  const it = interpretarPergunta(arm, EMPRESA, tab, pergunta, undefined, historico, HOJE);
  const e = it.entidades;
  const pessoa = e.trabalhador?.matricula ?? undefined;
  const erros: string[] = [];
  const dif = (nome: string, obtido: unknown, esperado: unknown) => {
    if (JSON.stringify(obtido) !== JSON.stringify(esperado)) erros.push(`${nome}=${JSON.stringify(obtido)}`);
  };
  dif('intencao', it.intencao, intencao);
  if (esp.comp) dif('comp', e.competencias, esp.comp);
  if (esp.faltam) dif('faltam', e.faltantes, esp.faltam);
  if (esp.mat) dif('mat', pessoa, esp.mat);
  if (esp.tributo) dif('tributo', e.tributo, esp.tributo);
  if (esp.evento) dif('evento', e.evento, esp.evento);
  if (esp.mov) dif('mov', e.movimento, esp.mov);
  if (esp.rubrica) dif('rubrica', e.rubrica?.codigo, esp.rubrica);
  if (esp.venc) dif('venc', e.vencimentoEm, esp.venc);
  return erros.length ? `${pergunta} -> ${erros.join(' ')}` : null;
}

const perguntar = (pergunta: string, historico: MensagemChat[] = [], competencia?: string) =>
  consultaLocal(arm, EMPRESA, tab, pergunta, competencia, historico, HOJE);

describe('entendimento das perguntas', () => {
  it(`acerta a intenção e as entidades de ${CASOS.length} perguntas`, () => {
    const falhas = CASOS.map((c) => conferir(c)).filter(Boolean);
    expect(CASOS.length).toBeGreaterThanOrEqual(80);
    expect(falhas).toEqual([]);
  });

  it('nunca devolve a recusa genérica e sempre sugere próximos passos', async () => {
    for (const [pergunta] of CASOS) {
      const r = await perguntar(pergunta);
      expect(r.resposta, pergunta).not.toContain('Para perguntas abertas, selecione um modelo no conector');
      expect(r.sugestoes.length, pergunta).toBeGreaterThan(0);
      expect(r.acoesSugeridas.every((a) => a.rota.startsWith('#/')), pergunta).toBe(true);
    }
  });
});

describe('contexto da conversa', () => {
  const conversa = (...perguntas: string[]): MensagemChat[] => perguntas.map((content) => ({ role: 'user', content }));
  const herdados: Array<[string[], Caso]> = [
    [['resumo da folha de agosto'], ['e em julho?', 'resumo', { comp: ['2026-07'] }]],
    [['resumo da folha de agosto'], ['e o FGTS?', 'tributo', { tributo: 'fgts', comp: ['2026-08'] }]],
    [['quais guias vencem este mês?'], ['e o FGTS?', 'guias', { tributo: 'fgts', venc: '2026-09' }]],
    [['quanto o Sintético Um ganhou em agosto?'], ['e a Sintética Dois?', 'valor_trabalhador', { mat: 'M002', comp: ['2026-08'] }]],
    [['quanto o Sintético Um ganhou em agosto?'], ['e no mês anterior?', 'valor_trabalhador', { mat: 'M001', comp: ['2026-07'] }]],
    [['quanto o Sintético Um ganhou em agosto?'], ['e o holerite dele?', 'demonstrativo', { mat: 'M001', comp: ['2026-08'] }]],
    [['holerite do Sintético Três', 'e o do Sintético Um?'], ['em junho', 'demonstrativo', { mat: 'M001', comp: ['2026-06'] }]],
    [['quem foi admitido em junho?'], ['e desligado?', 'movimentacao', { mov: 'desligados', comp: ['2026-06'] }]],
    [['quem ganha mais em julho?'], ['e quem ganha menos?', 'ranking', { comp: ['2026-07'] }]],
    [['o que é o evento S-1298?'], ['quanto de INSS em julho?', 'tributo', { tributo: 'inss', comp: ['2026-07'] }]],
  ];
  it.each(herdados)('herda de %j', (anteriores, caso) => {
    expect(conferir(caso, conversa(...anteriores))).toBeNull();
  });

  it('aceita o histórico que já termina na pergunta atual', () => {
    expect(conferir(['e em julho?', 'resumo', { comp: ['2026-07'] }], conversa('resumo da folha de agosto', 'e em julho?'))).toBeNull();
  });
});

describe('respostas conferidas em valor contra o domínio', () => {
  const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
  const folha = (comp: string) => montarFolha(new Dados(arm.db, EMPRESA), tab, comp);
  const trab = (comp: string, mat: string) => folha(comp).find((t) => t.matricula === mat)!;
  const soma = (vs: Array<number | null>) => vs.reduce<number>((s, v) => s + Math.round(v! * 100), 0) / 100;

  it('líquido, pago e divergência de um trabalhador', async () => {
    const t = trab('2026-08', 'M001');
    const r = (await perguntar('quanto o Sintético Um ganhou em agosto?')).resposta;
    expect(r).toContain(`${brl(num(t.liquido)!)} [CALC] em 08/2026`);
    expect(r).toContain(`Pago (S-1210): ${brl(num(t.pago)!)} [XML]`);
    expect(r).toContain('R$ 10,00');
    expect(r).toContain('IRRF: [AUSENTE]');
  });

  it('resumo mantém o total pago ausente quando falta um S-1210', async () => {
    const r = (await perguntar('Resumo da folha')).resposta;
    expect(r).toContain(brl(soma(folha('2026-08').map((t) => num(t.liquido)))));
    expect(r).toContain('S-1210');
    expect(r).toContain('[AUSENTE] documentação incompleta');
  });

  it('roteiro de fechamento em ordem de prioridade', async () => {
    const r = (await perguntar('por que a folha não fecha?')).resposta;
    const pos = ['S-1299', 'sem S-1210', 'divergência de valor', 'Totalizadores ausentes'].map((x) => r.indexOf(x));
    expect(pos.every((p, i) => p >= 0 && (!i || p > pos[i - 1]))).toBe(true);
  });

  it('comparação explica a diferença pelas rubricas', async () => {
    const [a, b] = ['2026-07', '2026-08'].map((c) => soma(folha(c).map((t) => num(t.liquido))));
    const r = (await perguntar('compare julho com agosto')).resposta;
    expect(r).toContain(brl((Math.round(b * 100) - Math.round(a * 100)) / 100));
    expect(r).toContain('| Aviso prévio indenizado | não houve | R$ 3.080,00 | +R$ 3.080,00 |');
    expect(r).toContain('| Trabalhador | Líquido 07/2026 | Líquido 08/2026 | Diferença |');
  });

  it('demitido, demonstrativo, rubrica, ranking e FGTS', async () => {
    expect((await perguntar('quem foi demitido?')).resposta).toContain('Trabalhador Sintético Três (20/08/2026)');
    const t3 = trab('2026-08', 'M003');
    const dm = (await perguntar('holerite do Sintético Três')).resposta;
    for (const i of t3.dms[0].itens) expect(dm).toContain(brl(i.vNum!));
    expect((await perguntar('quanto pagamos de horas extras em agosto?')).resposta).toContain('R$ 225,00 [CALC]');
    expect((await perguntar('quem ganha mais em agosto?')).resposta).toContain(`Trabalhador Sintético Três tem o maior valor de líquido em 08/2026: ${brl(num(t3.liquido)!)}`);
    const fgts = soma(folha('2026-08').map((t) => num(t.bases.fgtsDepXml)));
    expect((await perguntar('qual o FGTS de agosto?')).resposta).toContain(`FGTS de 08/2026: ${brl(fgts)} [CALC]`);
  });

  it('guia sem totalizador aparece ausente, nunca zero', async () => {
    const r = (await perguntar('guias de agosto')).resposta;
    expect(r).toContain('[AUSENTE] sem S-5011/S-5012');
    expect(r).not.toContain('R$ 0,00');
    expect((await perguntar('a prova real bate?')).resposta).toContain('faltam os totalizadores');
  });

  it('formata quantidade e data sem transformar em dinheiro', async () => {
    const r = (await perguntar('ficha da Sintética Dois')).resposta;
    expect(r).toContain('Dependentes para IRRF: 1 [CALC]');
  });

  it('não troca o mês pedido por outro', async () => {
    const r = (await perguntar('resumo da folha de maio')).resposta;
    expect(r).toContain('Não há dados de 05/2026');
    expect(r).not.toContain('R$');
  });

  it('usa a competência selecionada e avisa como leu "mês passado"', async () => {
    expect((await perguntar('resumo da folha', [], '2026-06')).resposta).toContain('A folha de 06/2026');
    const r = await consultaLocal(arm, EMPRESA, tab, 'folha do mês passado', undefined, [], '2026-12-30');
    expect(r.resposta).toContain('não foi importado; usei a competência mais recente, 08/2026');
  });

  it('pede para escolher quando o nome serve a mais de um', async () => {
    const r = await perguntar('quanto ganhou o sintético?');
    expect(r.resposta).toContain('Qual deles?');
    expect(r.resposta).toContain('| M001 |');
  });

  it('sem entender, diz o que entendeu e oferece três consultas', async () => {
    const r = await perguntar('banana em agosto');
    expect(r.resposta).toContain('Entendi competência 08/2026');
    expect(r.resposta.match(/Você quis dizer/g)).toHaveLength(3);
  });

  it('funciona sem nenhum arquivo importado', async () => {
    const r = await consultaLocal(arm, '1:00000000', tab, 'resumo da folha', undefined, [], HOJE);
    expect(r.resposta).toContain('Importe os XMLs');
  });
});

const na = async (pergunta: string) => {
  const it = interpretarPergunta(arm, EMPRESA, tab, pergunta, '2026-08', [], '2026-12-30');
  const r = await consultaLocal(arm, EMPRESA, tab, pergunta, '2026-08', [], '2026-12-30');
  return { intencao: it.intencao, texto: r.resposta };
};

// Falhas vistas em uso, perguntadas com a competência 08/2026 selecionada.
describe('perguntas que já falharam', () => {
  it.each(['to com medo de esquecer algum imposto, o que tenho que pagar?', 'quais são os prazos do mês'])('%s → guias e vencimentos', async (q) => {
    const r = await na(q);
    expect(r.intencao).toBe('guias');
    expect(r.texto).toContain('18/09/2026');
    expect(r.texto).toContain('30/08/2026');
  });

  it('quem recebeu mais é ranking', async () => {
    const r = await na('quem recebeu mais?');
    expect(r.intencao).toBe('ranking');
    expect(r.texto).toContain('Trabalhador Sintético Três tem o maior valor de líquido');
  });

  it('desconto de quê lista cada desconto', async () => {
    const r = await na('a sintética dois teve desconto de quê?');
    expect(r.texto).toContain('INSS (R$ 609,30), IRRF (R$ 247,96)');
    expect(r.texto).not.toContain('Salário base');
  });

  it('retificar ou excluir é conhecimento, não comparação', async () => {
    const r = await na('qual a diferença entre retificar e excluir evento?');
    expect(r.intencao).toBe('conhecimento');
    expect(r.texto).toContain('Retificação ou exclusão');
  });

  it('qual rubrica pesa mais ordena rubricas', async () => {
    const r = await na('qual rubrica pesa mais?');
    expect(r.intencao).toBe('ranking_rubricas');
    expect(r.texto).toContain('Salário base é a rubrica de maior valor em 08/2026: R$ 9.800,00');
  });

  it('líquido contra valor pago mostra a diferença do S-1210', async () => {
    const r = await na('por que o líquido não bate com o que foi pago?');
    expect(r.intencao).toBe('pagamentos');
    expect(r.texto).toContain('R$ 10,00 acima do calculado');
  });

  it('prazo da rescisão dá a data por pessoa', async () => {
    const r = await na('até quando pago a rescisão?');
    expect(r.texto).toContain('A rescisão de Trabalhador Sintético Três deve ser paga até 30/08/2026');
    expect(r.texto).toContain('28/08/2026');
  });

  it('posso confiar diz o conferido, o divergente e o ausente', async () => {
    const r = await na('posso confiar nesses números?');
    for (const t of ['Conferido:', 'Divergente: Trabalhador Sintético Um', 'Ausente: totalizadores S-5011']) expect(r.texto).toContain(t);
  });

  it('rubrica que não existe é dita como inexistente', async () => {
    const r = await na('a rubrica de insalubridade tá certa?');
    expect(r.texto).toContain('Não existe rubrica "insalubridade" nesta empresa');
  });

  it('rubrica que existe é localizada e conferida', async () => {
    const r = await na('a rubrica de vale transporte tá certa?');
    expect(r.texto).toContain('A rubrica 5020 (Vale-transporte)');
    expect(r.texto).toContain('Incidência INSS');
  });

  it('rejeição fora da base não tem causa inventada', async () => {
    const r = await na('deu erro 1050 no envio');
    expect(r.texto).toContain('A rejeição 1050 não está na base local');
    expect(r.texto).toContain('gov.br');
  });

  it.each(['O que mudou em relação ao mês anterior?', 'como ficou comparado ao mês passado', 'agosto versus o anterior', 'qual a diferença do mês passado pra cá', 'por que subiu em relação ao mês passado?'])(
    '%s → compara 07/2026 com 08/2026',
    async (q) => {
      const r = await na(q);
      expect(r.intencao).toBe('comparacao');
      expect(r.texto).toContain('de 07/2026 (R$ 11.635,65) para 08/2026');
    },
  );

  it('o que subiu para o eSocial é sobre envios', async () => {
    const r = await na('O que subiu para o eSocial nos últimos 30 dias?');
    expect(r.intencao).toBe('envios');
    expect(r.texto).toContain('30 dias');
    expect(r.texto).not.toContain('líquido');
  });

  it.each(['Quais eventos faltam importar?', 'O que falta importar?'])('%s → lista o que falta', async (q) => {
    const r = await na(q);
    expect(r.intencao).toBe('faltam_importar');
    for (const t of ['| S-1299 |', '| S-5011 |', '| S-1210 | Pagamento de Aprendiz Sintético Quatro |']) expect(r.texto).toContain(t);
  });

  it.each(['Qual é a ordem de envio dos eventos?', 'Em que ordem devo enviar os eventos?'])('%s → conhecimento', async (q) => {
    const r = await na(q);
    expect(r.intencao).toBe('conhecimento');
    expect(r.texto).toContain('Ordem de envio dos eventos');
  });

  it('pergunta de fora do assunto não vira nome de pessoa', async () => {
    const r = await na('qual a capital da França?');
    expect(r.texto).toContain('Só trato da folha de pagamento e do eSocial');
    expect(r.texto.toLowerCase()).not.toContain('frança');
    expect(r.texto).not.toContain('trabalhador "');
  });

  it('filtra por valor', async () => {
    const r = await na('quem ganha mais de 5 mil');
    expect(r.texto).toContain('1 trabalhador tem mais de R$ 5.000,00');
    expect(r.texto).not.toContain('Sintética Dois');
  });

  it('anomalias agrupam repetidas e dizem a causa conhecida', async () => {
    const r = await na('tem alguma anomalia?');
    expect(r.texto).toContain('porque houve rescisão em 08/2026');
    expect(r.texto.match(/Rubricas que entraram/g)).toHaveLength(1);
    expect(r.texto).not.toContain('Rubrica usada em');
  });
});

describe('qualidade do texto', () => {
  it('concorda número, usa mês/ano e nunca mostra a chave da empresa', async () => {
    for (const [pergunta] of CASOS) {
      const r = await perguntar(pergunta, [], '2026-08');
      expect(r.resposta, pergunta).not.toMatch(/\((s|es|ns)\)/);
      expect(r.resposta, pergunta).not.toMatch(/(?<![\d/.-])20\d\d-(0[1-9]|1[0-2])(?![\d-])/);
      expect(r.resposta, pergunta).not.toContain('1:98765432');
    }
  });

  it('mensagem ao cliente sai em linguagem comum', () => {
    for (const destinatario of ['cliente', 'contador_anterior'] as const) {
      const r = montarRascunhoCobrancaCliente(arm, EMPRESA, tab, { competencia: '2026-08', destinatario, canal: 'email' });
      expect(r.mensagem).toContain('08/2026');
      expect(r.mensagem).not.toMatch(/\[(AUSENTE|CALC|XML)\]|Prova Real|1:98765432|S-\d{4}|2026-08|\(s\)/);
    }
  });
});

// Escritas depois das regras prontas. Como teste cego: 23 de 40 intenções e 22 de 40
// respostas certas antes dos ajustes; ficam aqui só para não regredir.
const INEDITAS: Array<[string, string, string?]> = [
  ['qual o montante líquido que sai do caixa em agosto?', 'resumo', '16.595,71'],
  ['me dá os números de julho', 'resumo', '07/2026'],
  ['o que tá impedindo de encerrar a competência?', 'nao_fecha', 'S-1299'],
  ['dá pra mandar o fechamento já?', 'nao_fecha', 'ponto'],
  ['quanto o aprendiz botou no bolso em julho', 'valor_trabalhador', '1.017,50'],
  ['preciso do salário da sintética dois', 'valor_trabalhador', '4.912,74'],
  ['abre o contracheque do três', 'demonstrativo', 'Aviso prévio'],
  ['o que abateram do sintético um?', 'demonstrativo', 'Vale-transporte'],
  ['em que função o sintético um está registrado?', 'ficha_trabalhador', 'Assistente administrativo'],
  ['desde quando a sintética dois está com a gente?', 'ficha_trabalhador', '15/08/2023'],
  ['somos quantos aqui?', 'lista_trabalhadores', '4 trabalhadores'],
  ['quem é o mais bem pago?', 'ranking', 'Trabalhador Sintético Três'],
  ['quem tem o contracheque mais magro', 'ranking', 'Aprendiz'],
  ['alguém ganha abaixo de 2 mil?', 'ranking', 'Aprendiz'],
  ['onde vai mais dinheiro nessa folha?', 'ranking_rubricas', 'Salário base'],
  ['qual desconto come mais?', 'ranking_rubricas', 'INSS'],
  ['de um mês pro outro, a despesa com pessoal subiu?', 'comparacao', '07/2026'],
  ['contrasta junho e agosto pra mim', 'comparacao', '06/2026'],
  ['alguém pediu as contas ou foi mandado embora?', 'movimentacao', 'Sintético Três'],
  ['chegou funcionário novo em junho?', 'movimentacao', 'Aprendiz'],
  ['o dia limite pra acertar com o rapaz que saiu', 'prazo_rescisao', '30/08/2026'],
  ['tem salário que ainda não caiu?', 'pagamentos', 'Aprendiz'],
  ['paguei diferente do que estava no holerite de alguém?', 'pagamentos', '10,00'],
  ['quando tenho que recolher as contribuições de agosto?', 'guias', '18/09/2026'],
  ['o que não posso deixar atrasar', 'guias', '/09/2026'],
  ['quanto ficou a previdência em julho?', 'tributo', '07/2026'],
  ['quanto vai de fundo de garantia', 'tributo|guias', '1.235,33'],
  ['o que a receita apurou é igual ao que a folha diz?', 'prova_real', 'totalizadores'],
  ['a verba de salário base incide fgts?', 'rubrica', 'Incidência FGTS'],
  ['tem alguma verba parametrizada errado?', 'auditoria_rubricas', '17 rubricas'],
  ['bate o olho na folha e me diz se tem algo fora da curva', 'anomalias', 'rescisão'],
  ['lista tudo que preciso arrumar', 'pendencias', 'S-1299'],
  ['esses cálculos são de confiança?', 'confianca', 'Conferido'],
  ['que arquivo ainda tô devendo pro sistema?', 'faltam_importar', 'S-1299'],
  ['o escritório mandou alguma coisa pro governo essa semana?', 'envios', '7 dias'],
  ['errei um valor num evento já enviado, como arrumo?', 'conhecimento', 'etifica'],
  ['o que transmito antes: admissão ou rubrica?', 'conhecimento', 'S-1000'],
  ['redige um recado pro dono da empresa pedindo o que está faltando', 'cobranca', 'Olá!'],
  ['solta um PDF da folha de julho', 'relatorio', '07/2026'],
  ['me recomenda um restaurante', 'fora_do_assunto', 'Só trato'],
];
describe('perguntas ditas de outro jeito', () => {
  it.each(INEDITAS)('%s', async (pergunta, esperada, trecho) => {
    const it = interpretarPergunta(arm, EMPRESA, tab, pergunta, '2026-08', [], HOJE);
    expect(esperada.split('|')).toContain(it.intencao);
    const r = await consultaLocal(arm, EMPRESA, tab, pergunta, '2026-08', [], HOJE);
    expect(r.resposta).toContain(trecho);
  });
});

describe('classificador por exemplos', () => {
  it('tem de 15 a 25 frases por intenção', () => {
    const porIntencao = new Map<string, number>();
    for (const e of todosOsExemplos()) porIntencao.set(e.intencao, (porIntencao.get(e.intencao) ?? 0) + 1);
    for (const [i, n] of porIntencao) {
      expect(n, i).toBeGreaterThanOrEqual(15);
      expect(n, i).toBeLessThanOrEqual(25);
    }
  });

  it('validação cruzada deixando um de fora', () => {
    const ex = todosOsExemplos();
    let primeira = 0;
    let duas = 0;
    ex.forEach((e, i) => {
      const r = treinar(ex.filter((_, j) => j !== i))(e.frase);
      if (r[0].intencao === e.intencao) primeira++;
      if (r.slice(0, 2).some((x) => x.intencao === e.intencao)) duas++;
    });
    process.stdout.write(`deixar um de fora: ${ex.length} frases, 1ª opção ${primeira}, entre as 2 primeiras ${duas}\n`);
    // piso de regressão do classificador sozinho; o motor soma as regras a ele
    expect(primeira / ex.length).toBeGreaterThan(0.62);
    expect(duas / ex.length).toBeGreaterThan(0.76);
  }, 60_000);
});

describe('pergunta de regra x pergunta de dado', () => {
  it.each([
    'quando tenho que enviar a admissão?',
    'como é calculado o inss?',
    'o que acontece se eu fechar sem o s-1210?',
    'terço de férias tem inss?',
    'quantos dias de aviso tem direito?',
    'como retifico um s-1200?',
    'como cancelo uma rescisão enviada?',
    'mandei o evento duas vezes',
    'esqueci de enviar o s-1200 de um funcionário',
  ])('%s → conhecimento', async (q) => {
    const r = await na(q);
    expect(r.intencao).toBe('conhecimento');
    expect(r.texto).toMatch(/Fonte: /);
  });
  it.each([
    ['quem entrou esse ano?', 'movimentacao', 'Aprendiz Sintético Quatro'],
    ['quem são os aprendizes?', 'lista_trabalhadores', '1 trabalhador de 4'],
    ['quem tem dependente?', 'lista_trabalhadores', 'Trabalhadora Sintética Dois (1)'],
    ['tem gente sem receber?', 'pagamentos', 'sem S-1210'],
    ['me dá o líquido de todo mundo', 'lista_trabalhadores', 'R$ 4.912,74'],
    ['quando pago o darf?', 'guias', '18/09/2026'],
    ['férias da Trabalhadora Sintética Dois', 'movimentacao', '06/07/2026'],
    ['o que é rubrica 1010?', 'rubrica', 'Horas extras'],
  ])('%s → %s', async (q, intencao, trecho) => {
    const r = await na(q);
    expect(r.intencao).toBe(intencao);
    expect(r.texto).toContain(trecho);
  });
});
