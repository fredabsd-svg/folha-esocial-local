/** Revisão de cálculo: cada teste reproduz um defeito corrigido. */
import { describe, expect, it } from 'vitest';
import { calcularProvaReal } from '../src/automacao/prova-real.js';
import { basePorIncidencia, calcularFgts, calcularInss, calcularIrrf, totalPorTipo } from '../src/calculo/regras.js';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import { cadastro } from '../src/dominio/cadastros.js';
import { Dados, type EvCarregado } from '../src/dominio/dados.js';
import { montarFolha } from '../src/dominio/folha.js';
import { calcularDataUtilAnterior, calcularEspelhoGuias } from '../src/dominio/guias.js';
import { ctx, parseXml } from '../src/xml/arvore.js';
import { armComDemo, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const CPF = '11111111111';
let seq = 0;
const ev = (tipo: string, xml: string, extra: Partial<EvCarregado> = {}): EvCarregado => {
  const id = `${tipo}-${++seq}`;
  return { pk: seq, eventoId: id, tipo, tag: tipo, cpf: CPF, ordem: String(seq).padStart(6, '0'), raiz: ctx(parseXml('<evt>' + xml + '</evt>')), ...extra };
};

/** Fonte de eventos em memória: só o que a folha consulta. */
class DadosMemoria extends Dados {
  constructor(private eventos: EvCarregado[]) {
    super(undefined as never, EMPRESA);
  }
  override todos(tipo: string) {
    return this.eventos.filter((e) => e.tipo === tipo);
  }
  override doPeriodo(tipo: string, per: string) {
    return this.todos(tipo).filter((e) => e.perApur === per);
  }
  override doTrabalhador(tipo: string, cpf: string) {
    return this.todos(tipo).filter((e) => e.cpf === cpf);
  }
  override complemento() {
    return undefined;
  }
  override rubricasDoRecibo() {
    return [];
  }
}

const s1010 = (cod: string, tp: string, fgts = '11') =>
  ev('S-1010', `<infoRubrica><inclusao><ideRubrica><codRubr>${cod}</codRubr><ideTabRubr>T</ideTabRubr><iniValid>2024-01</iniValid></ideRubrica>` +
    `<dadosRubrica><tpRubr>${tp}</tpRubr><codIncCP>11</codIncCP><codIncIRRF>11</codIncIRRF><codIncFGTS>${fgts}</codIncFGTS></dadosRubrica></inclusao></infoRubrica>`,
    { operacao: 'inclusao', cpf: undefined });
const item = (cod: string, v: number) => `<itensRemun><codRubr>${cod}</codRubr><ideTabRubr>T</ideTabRubr><vrRubr>${v}</vrRubr></itensRemun>`;
const dmDev = (ide: string, categ: string, itens: string) =>
  `<dmDev><ideDmDev>${ide}</ideDmDev><codCateg>${categ}</codCateg><infoPerApur><ideEstabLot><remunPerApur><matricula>M1</matricula>${itens}</remunPerApur></ideEstabLot></infoPerApur></dmDev>`;
const s1200 = (dms: string) => ev('S-1200', dms, { perApur: '2026-08' });

describe('ausente nunca vira zero', () => {
  it('totais e bases sem nenhuma rubrica identificada ficam sem valor', () => {
    const t = totalPorTipo([{ valor: 1000 }], '1');
    expect(t.valor).toBeNull();
    const b = basePorIncidencia([{ valor: 1000 }], ['11'], 'base', 'B');
    expect(b.valor).toBeNull();
    // com parte identificada, o total parcial continua visível e marcado como incompleto
    const p = basePorIncidencia([{ valor: 1000 }, { valor: 500, tpRubr: '1', codInc: '11' }], ['11'], 'base', 'B');
    expect(p.valor).toBe(500);
    expect(p.ref.incompleto).toBeTruthy();
  });
  it('rubrica sem S-1010 não gera INSS nem FGTS recalculado de R$ 0,00', () => {
    const t = montarFolha(new DadosMemoria([s1200(dmDev('A', '101', item('X', 3000)))]), tab, '2026-08')[0];
    expect(t.proventos.v).toBeNull();
    expect(t.bases.inssCalc.v).toBeNull();
    expect(t.bases.fgtsCalc.v).toBeNull();
  });
});

describe('FGTS por categoria', () => {
  it('aprendiz e empregado no mesmo mês usam cada um a sua alíquota', () => {
    const d = new DadosMemoria([s1010('S', '1'), s1200(dmDev('A', '103', item('S', 1000)) + dmDev('B', '101', item('S', 2000)))]);
    const t = montarFolha(d, tab, '2026-08')[0];
    expect(t.bases.fgtsCalc.v).toBe(180); // 1.000 × 2% + 2.000 × 8%
    expect(t.bases.fgtsBaseCalc.v).toBe(3000);
  });
});

describe('novo vínculo do mesmo trabalhador', () => {
  const s2200 = (mat: string, data: string, nome: string, deps: number) =>
    ev('S-2200', `<trabalhador><nmTrab>${nome}</nmTrab>${'<dependente><depIRRF>S</depIRRF></dependente>'.repeat(deps)}</trabalhador>` +
      `<vinculo><infoRegimeTrab><infoCeletista><dtAdm>${data}</dtAdm></infoCeletista></infoRegimeTrab><infoContrato><codCateg>101</codCateg></infoContrato></vinculo>`,
      { matricula: mat, dataRef: data });

  it('usa o cadastro da admissão mais recente, não o da primeira', () => {
    const d = new DadosMemoria([s2200('M0', '2020-01-02', 'Nome Antigo', 0), s2200('M1', '2026-03-02', 'Nome Atual', 2)]);
    const c = cadastro(d, CPF, '2026-08-31');
    expect(c.nome.v).toBe('Nome Atual');
    expect(c.dependentesIrrf).toBe(2);
    expect(cadastro(d, CPF, '2021-01-31').dependentesIrrf).toBe(0);
  });
  it('término de estágio anterior (sem matrícula) não marca o vínculo novo como desligado', () => {
    const d = new DadosMemoria([
      s1010('S', '1'),
      ev('S-2399', '', { dataRef: '2025-12-31' }),
      s2200('M1', '2026-03-02', 'Fulano', 0),
      s1200(dmDev('A', '101', item('S', 2000))),
    ]);
    expect(montarFolha(d, tab, '2026-08')[0].situacao.v).toBe('Ativo');
  });
});

describe('pagamentos', () => {
  it('dois S-1210 para o mesmo demonstrativo são informados como duplicidade, não como ausência', () => {
    const s1210 = () => ev('S-1210', '<ideBenef><infoPgto><dtPgto>2026-09-05</dtPgto><tpPgto>1</tpPgto><perRef>2026-08</perRef><ideDmDev>A</ideDmDev><vrLiq>1000</vrLiq></infoPgto></ideBenef>', { perApur: '2026-09' });
    const t = montarFolha(new DadosMemoria([s1010('S', '1'), s1200(dmDev('A', '101', item('S', 2000))), s1210(), s1210()]), tab, '2026-08')[0];
    expect(t.dms[0].pago.v).toBeNull();
    expect(t.dms[0].pago.obs).toMatch(/2 pagamentos/);
    expect(t.pendencias.some((p) => /2 pagamentos/.test(p.mensagem))).toBe(true);
  });
});

describe('guias', () => {
  it('antecipa o dia 20 em feriado nacional ou bancário', () => {
    expect(calcularDataUtilAnterior(2026, 11, 20)).toBe('2026-11-19'); // Consciência Negra
    expect(calcularDataUtilAnterior(2019, 6, 20)).toBe('2019-06-19'); // Corpus Christi
    expect(calcularDataUtilAnterior(2023, 2, 20)).toBe('2023-02-17'); // Carnaval
    expect(calcularDataUtilAnterior(2023, 11, 20)).toBe('2023-11-20'); // antes da Lei 14.759
    expect(calcularDataUtilAnterior(2026, 9, 20)).toBe('2026-09-18');
  });

  const trocarMotivo = async (motivo: string) => {
    const { arm } = await armComDemo();
    const l = arm.db.prepare("SELECT id, arvore_json FROM eventos WHERE tipo = 'S-2299'").get() as { id: number; arvore_json: string };
    const novo = l.arvore_json.replace(/("n":"mtvDeslig"[^}]*?"t":")\d+(")/, `$1${motivo}$2`);
    expect(novo).not.toBe(l.arvore_json);
    arm.db.prepare('UPDATE eventos SET arvore_json = ? WHERE id = ?').run(novo, l.id);
    const g = calcularEspelhoGuias(arm, EMPRESA, '2026-08', tab);
    arm.fechar();
    return g;
  };
  it('transferência e sucessão (motivos 11 a 13) não criam prazo de rescisão', async () => {
    const g = await trocarMotivo('13');
    expect(g.prazos.filter((p) => p.tipo === 'rescisao')).toHaveLength(0);
  });
  it('rescisão indireta (17) conta multa de 40% e força maior (27) de 20%', async () => {
    const g17 = await trocarMotivo('17');
    expect(g17.fgtsDigital.desligamentosComMulta).toBe(1);
    expect(g17.prazos.find((p) => p.tipo === 'rescisao')?.detalhe).toContain('40%');
    const g27 = await trocarMotivo('27');
    expect(g27.prazos.find((p) => p.tipo === 'rescisao')?.detalhe).toContain('20%');
  });
  it('trabalhador sem recálculo não gera diferença falsa entre S-5001 e o recalculado', async () => {
    const { arm } = await armComDemo();
    const l = arm.db.prepare("SELECT id, arvore_json FROM eventos WHERE tipo = 'S-1200' AND per_apur = '2026-07' AND cpf = '99900000269'").get() as { id: number; arvore_json: string };
    arm.db.prepare('UPDATE eventos SET arvore_json = ? WHERE id = ?').run(l.arvore_json.replace(/("n":"codCateg"[^}]*?"t":")\d+(")/, '$1723$2'), l.id);
    const g = calcularEspelhoGuias(arm, EMPRESA, '2026-07', tab);
    expect(g.avisos.join(' ')).not.toMatch(/INSS recalculado \[CALC\]/);
    expect(g.avisos.join(' ')).toMatch(/sem recálculo/);
    arm.fechar();
  });
});

describe('prova real', () => {
  it('S-5001 de empregado faltando com FGTS conferido não é atribuído a sócio', async () => {
    const { arm } = await armComDemo();
    const base = arm.db.prepare("SELECT * FROM eventos WHERE tipo = 'S-5001' AND per_apur = '2026-07' AND situacao = 'ativo' LIMIT 1").get() as Record<string, unknown>;
    const soma = (tipo: string, campo: string) => new Dados(arm.db, EMPRESA).doPeriodo(tipo, '2026-07')
      .flatMap((e) => [...JSON.stringify(e.raiz.no).matchAll(new RegExp(`"n":"${campo}"[^}]*?"t":"([\\d.]+)"`, 'g'))])
      .reduce((a, m) => a + Math.round(Number(m[1]) * 100), 0) / 100;
    const cp = soma('S-5001', 'vrCpSeg');
    const fgts = soma('S-5003', 'dpsFGTS');
    const inserir = (tipo: string, xml: string) => {
      const linha: Record<string, unknown> = { ...base, id: null, evento_id: `ID-${tipo}`, tipo, tag: tipo, cpf: null, chave_natural: null, arvore_json: JSON.stringify(parseXml('<evt>' + xml + '</evt>')) };
      const cols = Object.keys(linha);
      arm.db.prepare(`INSERT INTO eventos (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => linha[c]));
    };
    inserir('S-5011', `<infoCRContrib><tpCR>108201</tpCR><vrCR>${cp}</vrCR></infoCRContrib>`);
    inserir('S-5013', `<infoBaseFGTS><basePerApur><tpValor>11</tpValor><vrFGTS>${fgts}</vrFGTS></basePerApur></infoBaseFGTS>`);
    arm.db.prepare("DELETE FROM eventos WHERE tipo = 'S-5001' AND per_apur = '2026-07' AND cpf = '99900000269'").run();
    const r = calcularProvaReal(arm, EMPRESA, '2026-07', tab);
    expect(r.fgts.delta).toBe(0);
    expect(r.status).toBe('faltam_clt');
    arm.fechar();
  });
});

describe('limites conferidos à mão', () => {
  it.each([
    ['2026-01', 1621.01, 121.57], ['2026-01', 2902.84, 236.93], ['2026-01', 4354.27, 411.1], ['2026-01', 8475.55, 988.07],
    ['2026-01', 8475.56, 988.07], ['2025-01', 8157.41, 951.62], ['2024-01', 7786.02, 908.85], ['2024-01', 1412, 105.9],
  ])('INSS %s sobre %d = %d', (comp, base, esperado) => {
    expect(calcularInss(base, comp, tab).valor).toBe(esperado);
  });
  it('exemplo 4 da Receita Federal (Lei 15.270/2025)', () => {
    expect(calcularIrrf({ competencia: '2026-01', tipo: 'mensal', rendimentos: 6000, previdenciaOficial: 649.6, pensao: 0, previdenciaPrivada: 0, dependentes: 0 }, tab).valor).toBe(382.88);
  });
  it('FGTS trunca em centavos', () => {
    expect(calcularFgts(1621.01, '101', '2026-01', tab).valor).toBe(129.68);
    expect(calcularFgts(1621.01, '103', '2026-01', tab).valor).toBe(32.42);
  });
});

describe('totalizador ausente', () => {
  it('o espelho de guias devolve null, e não zero, quando o governo ainda não enviou o total', async () => {
    const { arm } = await armComDemo();
    const g = calcularEspelhoGuias(arm, EMPRESA, '2026-08', tab);
    expect(g.dctfweb).toMatchObject({ disponivel: false, totalInssS5011: null, totalIrrfS5012: null, totalEsperadoDarf: null });
    expect(g.fgtsDigital).toMatchObject({ disponivel: false, totalS5013: null, baseS5013: null });
    expect(g.dctfweb.somaS5001).toBeGreaterThan(0);
    arm.fechar();
  });
});
