/**
 * Motor local do copiloto: entendimento das perguntas (intenção e entidades),
 * contexto da conversa e valores conferidos contra o domínio.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import { Dados, num } from '../src/dominio/dados.js';
import { montarFolha } from '../src/dominio/folha.js';
import { moduloAnaliseFolha } from '../src/integracoes/analise-folha.js';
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
  ['qual a capital da França?', 'desconhecida'],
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
    const pos = ['S-1299', 'sem S-1210', 'divergência(s)', 'Totalizadores ausentes'].map((x) => r.indexOf(x));
    expect(pos.every((p, i) => p >= 0 && (!i || p > pos[i - 1]))).toBe(true);
  });

  it('comparação explica a diferença pelas rubricas', async () => {
    const [a, b] = ['2026-07', '2026-08'].map((c) => soma(folha(c).map((t) => num(t.liquido))));
    const r = (await perguntar('compare julho com agosto')).resposta;
    expect(r).toContain(brl((Math.round(b * 100) - Math.round(a * 100)) / 100));
    expect(r).toContain('Aviso prévio indenizado: +R$ 3.080,00');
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

describe('ferramentas de análise', () => {
  const originais = { definicoes: moduloAnaliseFolha.definicoes, executar: moduloAnaliseFolha.executar };
  afterEach(() => Object.assign(moduloAnaliseFolha, originais));
  const publicar = (executar: typeof moduloAnaliseFolha.executar) =>
    Object.assign(moduloAnaliseFolha, {
      definicoes: [{ nome: 'detectar_anomalias_folha', descricao: '', parametros: { type: 'object', properties: { competencia: {} } } }],
      executar,
    });

  it('usa a ferramenta publicada, passando só o que ela declara', async () => {
    let recebido: unknown;
    publicar((_nome, args) => {
      recebido = args;
      return { dados: { anomalias: [{ descricao: 'Achado da ferramenta' }] } };
    });
    const r = await perguntar('tem alguma anomalia em agosto?');
    expect(recebido).toEqual({ competencia: '2026-08' });
    expect(r.resposta).toContain('Achado da ferramenta');
    expect(r.ferramentasUsadas[0].nome).toBe('detectar_anomalias_folha');
  });

  it('segue pelo domínio quando a ferramenta falha', async () => {
    publicar(() => {
      throw new Error('falhou');
    });
    const r = await perguntar('tem alguma anomalia em agosto?');
    expect(r.resposta).toContain('R$ 10,00');
  });
});
