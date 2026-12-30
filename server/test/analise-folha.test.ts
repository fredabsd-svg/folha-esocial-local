import { beforeAll, describe, expect, it } from 'vitest';
import { calcularInss, calcularIrrf } from '../src/calculo/regras.js';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import { TRABALHADORES_SINTETICOS, zipar } from '../src/demo/sinteticos.js';
import { importarArquivo } from '../src/importacao/importador.js';
import { moduloAnaliseFolha } from '../src/integracoes/analise-folha.js';
import { diferenca, lerCompetencia } from '../src/integracoes/analise/comum.js';
import { mascararPii } from '../src/integracoes/copiloto-dp.js';
import { abrirArmazenamento, armComDemo, cfgTeste, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const [W1, W2, W3, W4] = TRABALHADORES_SINTETICOS;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Saida = any;
function usar(arm: Armazenamento) {
  return async (nome: string, args: Record<string, unknown> = {}, competencia?: string): Promise<{ dados: Saida; acoes: Array<{ rotulo: string; rota: string }> }> => {
    const r = await moduloAnaliseFolha.executar(nome, args, { arm, tab, empresa: EMPRESA, competencia });
    return { dados: r.dados, acoes: r.acoes ?? [] };
  };
}

describe('ferramentas de análise com os dados de demonstração', () => {
  let usarDemo: ReturnType<typeof usar>;
  beforeAll(async () => {
    usarDemo = usar((await armComDemo()).arm);
  });

  it('publica as cinco ferramentas e recusa nome desconhecido', async () => {
    expect(moduloAnaliseFolha.definicoes.map((d) => d.nome)).toEqual([
      'detalhar_demonstrativo',
      'consultar_rubrica',
      'detectar_anomalias_folha',
      'listar_movimentacao',
      'ranking_folha',
    ]);
    await expect(usarDemo('toString')).rejects.toThrow('Ferramenta desconhecida');
  });

  it('detalha o demonstrativo e explica a divergência de R$ 10,00', async () => {
    const { dados, acoes } = await usarDemo('detalhar_demonstrativo', { trabalhador: 'sintetico um', competencia: 'agosto/2026' });
    expect(dados.trabalhador).toEqual({ cpf: W1.cpf, nome: W1.nome, matricula: 'M001' });
    const dm = dados.demonstrativos[0];
    expect(dm.rubricas.map((r: Saida) => [r.codigo, r.tipo, r.valor, r.selo])).toEqual([
      ['1000', 'Provento', 3200, 'XML'],
      ['5000', 'Desconto', 272.58, 'XML'],
      ['5020', 'Desconto', 180, 'XML'],
      ['9000', 'Informativa', 3200, 'XML'],
    ]);
    expect(dm.rubricas[0].incidencias.inss.codigo).toBe('11');
    expect(dados.totais.liquidoCalculado).toEqual({ valor: 2747.42, selo: 'CALC' });
    expect(dados.totais.liquidoPago).toEqual({ valor: 2757.42, selo: 'CALC' });
    expect(dm.pagamento.dataPagamento.valor).toBe('2026-09-04');
    const conf = dados.conferencias.find((c: Saida) => c.status === 'divergente');
    expect(conf.diferenca.valor).toBe(10);
    expect(conf.explicacao).toContain('R$ 10,00 acima');
    expect(acoes.map((a) => a.rota)).toContain(`#/relatorios/resumo/previa/2026-08/${EMPRESA}`);
  });

  it('busca por CPF e matrícula, devolve candidatos quando ambíguo e motivo quando não há', async () => {
    for (const trabalhador of [W1.cpf, 'm001']) {
      expect((await usarDemo('detalhar_demonstrativo', { trabalhador }, '2026-08')).dados.trabalhador.matricula).toBe('M001');
    }
    const amb = (await usarDemo('detalhar_demonstrativo', { trabalhador: 'sint' })).dados;
    expect(amb.encontrado).toBe(false);
    expect(amb.totalCandidatos).toBe(4);
    expect((await usarDemo('detalhar_demonstrativo', { trabalhador: 'ninguem' })).dados.motivo).toBeTruthy();
    await expect(usarDemo('detalhar_demonstrativo', {})).rejects.toThrow('nome, o CPF ou a matrícula');
    // mês sem remuneração não vira zero
    const vazio = (await usarDemo('detalhar_demonstrativo', { trabalhador: 'M003', competencia: '2026-05' })).dados;
    expect(vazio.demonstrativos).toEqual([]);
    expect(vazio.motivo).toContain('05/2026');
  });

  it('os nomes saem em chaves que o mascaramento reconhece', async () => {
    const pedidos: Array<[string, Record<string, unknown>]> = [
      ['detalhar_demonstrativo', { trabalhador: 'M001' }],
      ['detalhar_demonstrativo', { trabalhador: 'sint' }],
      ['consultar_rubrica', { busca: '1000' }],
      ['detectar_anomalias_folha', {}],
      ['listar_movimentacao', { perIni: '2026-06', perFim: '2026-08' }],
      ['ranking_folha', { criterio: 'liquido' }],
    ];
    for (const [nome, args] of pedidos) {
      const texto = JSON.stringify(mascararPii((await usarDemo(nome, args)).dados));
      for (const t of TRABALHADORES_SINTETICOS) {
        expect(texto, nome).not.toContain(t.nome);
        expect(texto, nome).not.toContain(t.cpf);
      }
    }
  });

  it('consulta rubrica por código e por descrição', async () => {
    const r = (await usarDemo('consultar_rubrica', { busca: '1000' }, '2026-08')).dados;
    expect(r.total).toEqual({ valor: 9800, selo: 'CALC' });
    expect(r.trabalhadores.map((t: Saida) => [t.matricula, t.valor])).toEqual([
      ['M002', 5500],
      ['M001', 3200],
      ['M004', 1100],
    ]);
    expect(r.historico.map((h: Saida) => [h.competencia, h.total.valor])).toEqual([
      ['2026-08', 9800],
      ['2026-07', 8133.33],
      ['2026-06', 11470],
    ]);
    expect(r.rubrica.cadastro.evento).toBe('S-1010');
    const varias = (await usarDemo('consultar_rubrica', { busca: 'horas extras' }, '2026-08')).dados;
    expect(varias.rubricas.map((x: Saida) => [x.codigo, x.totalNaCompetencia.valor])).toEqual([
      ['1010', 225],
      ['1020', 45],
    ]);
  });

  it('aponta o pagamento divergente como a anomalia mais grave de 08/2026', async () => {
    const r = (await usarDemo('detectar_anomalias_folha')).dados;
    expect(r.competenciaDeComparacao).toBe('2026-07');
    expect(r.achados[0]).toMatchObject({ tipo: 'pagamento_diferente_liquido', gravidade: 'alta', impactoReais: 10, trabalhador: { matricula: 'M001' } });
    expect(r.achados.find((a: Saida) => a.tipo === 'pagamento_ausente').trabalhador.matricula).toBe('M004');
    const rescisao = r.achados.find((a: Saida) => a.tipo === 'variacao' && a.trabalhador.matricula === 'M003');
    expect(rescisao.gravidade).toBe('baixa');
    expect(rescisao.valores.diferenca_liquido.valor).toBe(6023.73);
    expect(r.achados.some((a: Saida) => a.tipo === 'trabalhador_sumiu')).toBe(false);
  });

  it('lista a movimentação do período', async () => {
    const r = (await usarDemo('listar_movimentacao', { perIni: '06/2026', perFim: '08/2026' })).dados;
    expect(r.admissoes.itens.map((x: Saida) => [x.trabalhador.matricula, x.data, x.salario.valor])).toEqual([['M004', '2026-06-10', 1100]]);
    expect(r.desligamentos.itens[0]).toMatchObject({
      trabalhador: { matricula: 'M003' },
      motivo: { codigo: '02' },
      prazoPagamento: { data: '2026-08-30' },
      pagamento: { valorPago: { valor: 7918.05, selo: 'XML' }, diasAposPrazo: 0 },
    });
    expect(r.ferias.itens[0]).toMatchObject({ trabalhador: { matricula: 'M002' }, dias: 20, prazoPagamento: '2026-07-04' });
    expect(r.alteracoesSalariais.itens[0]).toMatchObject({ salarioAnterior: { valor: 3000 }, salarioNovo: { valor: 3200 }, percentual: 6.67 });
  });

  it('ordena a folha com posição, participação e total', async () => {
    const r = (await usarDemo('ranking_folha', { criterio: 'liquido', limite: 2 })).dados;
    expect(r.total).toEqual({ valor: 16595.71, selo: 'CALC' });
    expect(r.posicoes.map((p: Saida) => [p.posicao, p.trabalhador.matricula, p.valor, p.participacaoPercentual])).toEqual([
      [1, W3.mat, 7918.05, 47.71],
      [2, W2.mat, 4912.74, 29.6],
    ]);
    const he = (await usarDemo('ranking_folha', { criterio: 'horas_extras', competencia: '2026-07' })).dados;
    expect(he.total.valor).toBe(163.64);
    expect(he.qtdSemLancamento).toBe(3);
    const menores = (await usarDemo('ranking_folha', { criterio: 'proventos', ordem: 'menores', limite: 1 })).dados;
    expect(menores.posicoes[0].trabalhador.matricula).toBe(W4.mat);
    await expect(usarDemo('ranking_folha', { criterio: 'altura' })).rejects.toThrow('critério');
  });
});

it('entende os formatos comuns de competência', () => {
  const disponiveis = ['2026-08', '2025-08'];
  for (const s of ['2026-08', '08/2026', '8/26', '202608', 'agosto/2026', 'Agosto de 2026', 'ago 2026', 'agosto']) {
    expect(lerCompetencia(s, disponiveis), s).toBe('2026-08');
  }
  expect(lerCompetencia('2026')).toBe('2026');
  expect(lerCompetencia('13º de 2026')).toBe('2026');
  expect(lerCompetencia('março/2026')).toBe('2026-03');
  expect(lerCompetencia('13/2026')).toBe('2026');
  expect(() => lerCompetencia('14/2026')).toThrow('Mês inválido');
  expect(() => lerCompetencia('ontem')).toThrow('não reconhecida');
});

// ------------------------------------------------------------------ cenários sintéticos
const RAIZ = '98765432';
const EMPREGADOR = `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>${RAIZ}</nrInsc></ideEmpregador>`;
let seq = 0;
function evento(tag: string, corpo: string) {
  seq++;
  const id = `ID1${RAIZ}00000020250101090000${String(seq).padStart(5, '0')}`;
  return {
    nome: `${seq}_${tag}.xml`,
    conteudo: `<?xml version="1.0" encoding="UTF-8"?><eSocial xmlns="http://www.esocial.gov.br/schema/evt/${tag}/v_S_01_03_00"><${tag} Id="${id}">${corpo}</${tag}></eSocial>`,
  };
}
const ide = (extra = '') => `<ideEvento><indRetif>1</indRetif>${extra}<tpAmb>1</tpAmb><procEmi>1</procEmi><verProc>T</verProc></ideEvento>`;
const periodo = (per: string) => `<indApuracao>1</indApuracao><perApur>${per}</perApur>`;

const rubricaXml = (cod: string, nat: string, tp: number, inc: string, ir = inc === '11' ? '11' : '09') =>
  evento(
    'evtTabRubrica',
    `${ide()}${EMPREGADOR}<infoRubrica><inclusao><ideRubrica><codRubr>${cod}</codRubr><ideTabRubr>T1</ideTabRubr><iniValid>2025-01</iniValid></ideRubrica>` +
      `<dadosRubrica><dscRubr>Rubrica ${cod}</dscRubr><natRubr>${nat}</natRubr><tpRubr>${tp}</tpRubr><codIncCP>${inc}</codIncCP><codIncIRRF>${ir}</codIncIRRF><codIncFGTS>${inc}</codIncFGTS></dadosRubrica></inclusao></infoRubrica>`,
  );
const admissao = (cpf: string, mat: string, nome: string, salario: number, dependentes = 0) =>
  evento(
    'evtAdmissao',
    `${ide()}${EMPREGADOR}<trabalhador><cpfTrab>${cpf}</cpfTrab><nmTrab>${nome}</nmTrab>${'<dependente><depIRRF>S</depIRRF></dependente>'.repeat(dependentes)}</trabalhador><vinculo><matricula>${mat}</matricula>` +
      `<infoRegimeTrab><infoCeletista><dtAdm>2025-01-02</dtAdm></infoCeletista></infoRegimeTrab><infoContrato><codCateg>101</codCateg>` +
      `<remuneracao><vrSalFx>${salario.toFixed(2)}</vrSalFx><undSalFixo>5</undSalFixo></remuneracao></infoContrato></vinculo>`,
  );
type Itens = Array<[string, number]>;
const remuneracao = (cpf: string, mat: string, per: string, dms: Array<[string, Itens]>) =>
  evento(
    'evtRemun',
    `${ide(periodo(per))}${EMPREGADOR}<ideTrabalhador><cpfTrab>${cpf}</cpfTrab></ideTrabalhador>` +
      dms
        .map(
          ([id, itens]) =>
            `<dmDev><ideDmDev>${id}</ideDmDev><codCateg>101</codCateg><infoPerApur><ideEstabLot><tpInsc>1</tpInsc><nrInsc>${RAIZ}</nrInsc><codLotacao>L1</codLotacao><remunPerApur><matricula>${mat}</matricula>` +
            itens.map(([c, v]) => `<itensRemun><codRubr>${c}</codRubr><ideTabRubr>T1</ideTabRubr><vrRubr>${v.toFixed(2)}</vrRubr></itensRemun>`).join('') +
            `</remunPerApur></ideEstabLot></infoPerApur></dmDev>`,
        )
        .join(''),
  );
const pagamento = (cpf: string, per: string, id: string, liquido: number) =>
  evento(
    'evtPgtos',
    `${ide(`<perApur>${per}</perApur>`)}${EMPREGADOR}<ideBenef><cpfBenef>${cpf}</cpfBenef><infoPgto><dtPgto>${per}-28</dtPgto><tpPgto>1</tpPgto><perRef>${per}</perRef><ideDmDev>${id}</ideDmDev><vrLiq>${liquido.toFixed(2)}</vrLiq></infoPgto></ideBenef>`,
  );
const totalizadorCp = (cpf: string, per: string) =>
  evento(
    'evtBasesTrab',
    `<ideEvento><nrRecArqBase>1.1.0000000000000000001</nrRecArqBase><indApuracao>1</indApuracao><perApur>${per}</perApur></ideEvento>${EMPREGADOR}<ideTrabalhador><cpfTrab>${cpf}</cpfTrab></ideTrabalhador>`,
  );

async function importar(arquivos: Array<{ nome: string; conteudo: string }>) {
  const arm = await abrirArmazenamento();
  await importarArquivo(arm, cfgTeste(), { nomeArquivo: 'sintetico.zip', dados: await zipar(arquivos), origem: 'demonstracao' });
  return arm;
}

describe('anomalias em cenários sintéticos', () => {
  const cpf = (n: number) => `888000000${String(n).padStart(2, '0')}`;
  let achados: Saida[];
  let ferramenta: ReturnType<typeof usar>;
  const de = (n: number) => achados.filter((a) => a.trabalhador?.cpf === cpf(n));
  const tipo = (n: number, t: string) => de(n).find((a) => a.tipo === t);

  beforeAll(async () => {
    const [jan, fev] = ['2026-01', '2026-02'];
    const salario: Itens = [['1000', 3000]];
    // 11: IRRF descontado como se não houvesse dependente
    const inss = calcularInss(8000, fev, tab).valor!;
    const irrfSemDependente = calcularIrrf(
      { competencia: fev, tipo: 'mensal', rendimentos: 8000, previdenciaOficial: inss, pensao: 0, previdenciaPrivada: 0, dependentes: 0 },
      tab,
    ).valor!;
    const arquivos = [
      rubricaXml('3000', '9201', 2, '31', '41'),
      rubricaXml('3100', '9203', 2, '00', '31'),
      admissao(cpf(11), 'X11', 'Pessoa Kilo', 8000, 1),
      remuneracao(cpf(11), 'X11', fev, [['A', [['1000', 8000], ['3000', inss], ['3100', irrfSemDependente]]]]),
      pagamento(cpf(11), fev, 'A', diferenca(diferenca(8000, inss), irrfSemDependente)),
      rubricaXml('1000', '1000', 1, '11'),
      rubricaXml('1050', '1099', 1, '00'),
      rubricaXml('1090', '1099', 1, '00'),
      rubricaXml('2000', '9200', 2, '00'),
      ...['Alfa', 'Bravo', 'Carlos', 'Delta', 'Eco', 'Fox', 'Golfe', 'Hotel'].map((n, i) => admissao(cpf(i + 1), `X${i + 1}`, `Pessoa ${n}`, i === 6 ? 1000 : 3000)),
      admissao(cpf(9), 'X9', 'Pessoa India', 2000),
      admissao(cpf(10), 'X10', 'Pessoa Julieta', 3000),
      // 1: sem problema, com S-5001
      remuneracao(cpf(1), 'X1', jan, [['A', salario]]),
      remuneracao(cpf(1), 'X1', fev, [['A', salario]]),
      pagamento(cpf(1), fev, 'A', 3000),
      totalizadorCp(cpf(1), fev),
      // 2: some sem explicação
      remuneracao(cpf(2), 'X2', jan, [['A', [...salario, ['1050', 200]]]]),
      // 3: some, mas afastado
      remuneracao(cpf(3), 'X3', jan, [['A', salario]]),
      evento(
        'evtAfastTemp',
        `${ide()}${EMPREGADOR}<ideVinculo><cpfTrab>${cpf(3)}</cpfTrab><matricula>X3</matricula></ideVinculo><infoAfastamento><iniAfastamento><dtIniAfast>2026-01-30</dtIniAfast><codMotAfast>01</codMotAfast></iniAfastamento></infoAfastamento>`,
      ),
      // 4: nunca apareceu na folha
      // 5: desligado em janeiro e remunerado em fevereiro
      evento(
        'evtDeslig',
        `${ide()}${EMPREGADOR}<ideVinculo><cpfTrab>${cpf(5)}</cpfTrab><matricula>X5</matricula></ideVinculo><infoDeslig><mtvDeslig>07</mtvDeslig><dtDeslig>2026-01-15</dtDeslig></infoDeslig>`,
      ),
      remuneracao(cpf(5), 'X5', fev, [['A', salario]]),
      // 6: desconto alto e queda de líquido
      remuneracao(cpf(6), 'X6', jan, [['A', salario]]),
      remuneracao(cpf(6), 'X6', fev, [['A', [...salario, ['2000', 2500]]]]),
      // 7: líquido negativo
      remuneracao(cpf(7), 'X7', fev, [['A', [['1000', 1000], ['2000', 1200]]]]),
      // 8: demonstrativo repetido e rubrica nova
      remuneracao(cpf(8), 'X8', fev, [
        ['A', [...salario, ['1090', 150]]],
        ['B', [...salario, ['1090', 150]]],
      ]),
      // 9: salário da folha diferente do contrato
      remuneracao(cpf(9), 'X9', fev, [['A', [['1000', 2500]]]]),
      // 10: rubrica sem cadastro
      remuneracao(cpf(10), 'X10', fev, [['A', [...salario, ['7777', 100]]]]),
    ];
    ferramenta = usar(await importar(arquivos));
    achados = (await ferramenta('detectar_anomalias_folha', { competencia: '2026-02', limite: 100 })).dados.achados;
  });

  it('não acusa quem está regular', () => {
    expect(de(1)).toEqual([]);
  });

  it('acusa sumiço sem explicação e ignora quem está afastado', () => {
    expect(tipo(2, 'trabalhador_sumiu')).toMatchObject({ gravidade: 'alta', impactoReais: 3200 });
    expect(de(3)).toEqual([]);
    expect(tipo(4, 'admitido_sem_remuneracao')).toMatchObject({ valores: { salarioContratual: { valor: 3000, selo: 'XML' } } });
    expect(tipo(5, 'desligado_com_remuneracao')).toMatchObject({ gravidade: 'alta', detalhe: { dataDesligamento: '2026-01-15' } });
  });

  it('acusa desconto alto, variação e líquido negativo', () => {
    expect(tipo(6, 'desconto_elevado').titulo).toContain('83,3%');
    expect(tipo(6, 'variacao').valores.diferenca_liquido.valor).toBe(-2500);
    expect(tipo(6, 'variacao').criterio).toContain('Heurística');
    expect(tipo(7, 'liquido_negativo')).toMatchObject({ gravidade: 'alta', impactoReais: 200 });
  });

  it('acusa duplicidade, salário divergente, falta de S-5001 e de cadastro', () => {
    expect(tipo(8, 'demonstrativo_duplicado')).toMatchObject({ gravidade: 'media', impactoReais: 3150 });
    expect(tipo(9, 'salario_diferente_contrato').valores.diferenca).toEqual({ valor: 500, selo: 'CALC' });
    expect(tipo(9, 's1200_sem_s5001')).toBeTruthy();
    expect(achados.find((a) => a.tipo === 'rubrica_sem_cadastro').detalhe.codigos).toEqual(['7777']);
    expect(achados.find((a) => a.tipo === 'rubrica_nova' && a.titulo.endsWith('1090')).valores.total.valor).toBe(300);
    expect(achados.find((a) => a.tipo === 'rubrica_sumiu').titulo).toContain('1050');
  });

  it('acusa retenção de IRRF que ignora o dependente', () => {
    expect(tipo(11, 'dependente_sem_uso')).toMatchObject({ gravidade: 'media' });
    expect(tipo(11, 'dependente_sem_uso').impactoReais).toBeGreaterThan(0);
  });

  it('ordena por gravidade e depois por valor', () => {
    const ordem = { alta: 0, media: 1, baixa: 2 } as const;
    const chaves = achados.map((a) => [ordem[a.gravidade as keyof typeof ordem], -(a.impactoReais ?? -1)]);
    expect(chaves).toEqual([...chaves].sort((x, y) => x[0] - y[0] || x[1] - y[1]));
  });

  it('não apresenta soma parcial como total', async () => {
    const r = (await ferramenta('ranking_folha', { criterio: 'liquido', competencia: '2026-02' })).dados;
    expect(r.total.valor).toBeNull();
    expect(r.total.parcial).toBeGreaterThan(0);
    expect(r.posicoes[0].participacaoPercentual).toBeNull();
    expect(r.semDados.itens[0].trabalhador.cpf).toBe(cpf(10));
    const prov = (await ferramenta('detalhar_demonstrativo', { trabalhador: 'X10', competencia: '2026-02' })).dados.totais.proventos;
    expect(prov).toMatchObject({ valor: null, selo: 'AUSENTE', parcial: 3000 });
  });

  it('sem competência anterior não inventa comparação', async () => {
    const r = (await ferramenta('detectar_anomalias_folha', { competencia: '2026-01' })).dados;
    expect(r.comparacaoDisponivel).toBe(false);
    expect(r.achados.some((a: Saida) => ['variacao', 'trabalhador_sumiu', 'rubrica_nova'].includes(a.tipo))).toBe(false);
  });
});

it('responde em tempo aceitável com 100 trabalhadores e 6 competências', async () => {
  const comps = Array.from({ length: 6 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`);
  const arquivos = [rubricaXml('1000', '1000', 1, '11'), rubricaXml('2000', '9200', 2, '00')];
  for (let n = 1; n <= 100; n++) {
    const cpf = `777${String(n).padStart(8, '0')}`;
    arquivos.push(admissao(cpf, `P${n}`, `Carga Numero ${n}`, 2000));
    for (const per of comps) {
      arquivos.push(
        remuneracao(cpf, `P${n}`, per, [['A', [['1000', 2000], ['2000', 100]]]]),
        pagamento(cpf, per, 'A', 1900),
        totalizadorCp(cpf, per),
      );
    }
  }
  const ferramenta = usar(await importar(arquivos));
  const tempos: Record<string, number> = {};
  const pedidos: Array<[string, Record<string, unknown>]> = [
    ['detalhar_demonstrativo', { trabalhador: 'P50', competencia: '2025-06' }],
    ['consultar_rubrica', { busca: '1000', competencia: '2025-06' }],
    ['detectar_anomalias_folha', { competencia: '2025-06' }],
    ['listar_movimentacao', { perIni: '2025-01', perFim: '2025-06' }],
    ['ranking_folha', { criterio: 'liquido', competencia: '2025-06' }],
  ];
  for (const [nome, args] of pedidos) {
    const t0 = performance.now();
    const r = await ferramenta(nome, args);
    tempos[nome] = Math.round(performance.now() - t0);
    if (nome === 'ranking_folha') expect(r.dados.total.valor).toBe(190000);
    if (nome === 'consultar_rubrica') expect(r.dados.total.valor).toBe(200000);
  }
  process.stdout.write(`tempos em ms (100 x 6): ${JSON.stringify(tempos)}\n`);
  // base 6 vezes menor que a de 300 x 12, com o limite reduzido na mesma proporção aproximada
  for (const ms of Object.values(tempos)) expect(ms).toBeLessThan(1600);
}, 240_000);
