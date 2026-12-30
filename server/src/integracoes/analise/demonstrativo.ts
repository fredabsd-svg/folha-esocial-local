import { num } from '../../dominio/dados.js';
import { descricaoTipo } from '../../dominio/cadastros.js';
import type { Conferencia, Demonstrativo, ItemRem, TrabalhadorFolha } from '../../dominio/folha.js';
import { INC_CP, INC_FGTS, INC_IRRF, NAT_RUBR } from '../../esocial/catalogo.js';
import { compBr, diferenca, reais, somaEstrita, texto, total, valor, type Analise, type Valor } from './comum.js';

const MAX_RUBRICAS = 100;

const BASES: Array<[string, string]> = [
  ['cpRubricas', 'Base do INSS pelas rubricas'],
  ['cpXml', 'Base do INSS no eSocial (S-5001)'],
  ['inssCalc', 'INSS recalculado'],
  ['cpCalcESocial', 'INSS calculado pelo eSocial (S-5001)'],
  ['cpDescSeg', 'INSS descontado informado (S-5001)'],
  ['inssTotalRubricas', 'INSS descontado nas rubricas'],
  ['inss13Calc', 'INSS do 13º recalculado'],
  ['fgtsBaseCalc', 'Base do FGTS pelas rubricas'],
  ['fgtsBaseXml', 'Base do FGTS no eSocial (S-5003)'],
  ['fgtsCalc', 'FGTS recalculado'],
  ['fgtsDepXml', 'FGTS no eSocial (S-5003)'],
  ['irrf_mensal_base', 'Base do IRRF mensal'],
  ['irrf_mensal_calc', 'IRRF mensal recalculado'],
  ['irrf_ferias_base', 'Base do IRRF de férias'],
  ['irrf_ferias_calc', 'IRRF de férias recalculado'],
  ['irrf_13_base', 'Base do IRRF do 13º'],
  ['irrf_13_calc', 'IRRF do 13º recalculado'],
  ['irrfTotalRetido', 'IRRF retido nas rubricas'],
  ['irrfS5002', 'IRRF apurado pelo eSocial (S-5002)'],
  ['irrf13S5002', 'IRRF do 13º apurado pelo eSocial (S-5002)'],
];

const incidencia = (tabela: Record<string, string>, cod: string | undefined) =>
  cod === undefined ? { codigo: null, motivo: 'Incidência desconhecida (S-1010 não importado)' } : { codigo: cod, descricao: tabela[cod.padStart(2, '0')] ?? null };

function itemRubrica(i: ItemRem) {
  const qtd = num(i.qtd);
  const fator = num(i.fator);
  return {
    codigo: i.codRubr,
    tabela: i.ideTabRubr,
    descricao: texto(i.rub.dsc).valor,
    origemDescricao: texto(i.rub.dsc).selo,
    tipo: i.rub.tp ? descricaoTipo(i.rub.tp) : null,
    referencia: qtd === null && fator === null ? null : { quantidade: qtd, fator },
    competenciaDeReferencia: i.perRef ?? null,
    ...valor(i.valor),
    incidencias: { inss: incidencia(INC_CP, i.rub.cp), irrf: incidencia(INC_IRRF, i.rub.ir), fgts: incidencia(INC_FGTS, i.rub.fgts) },
    natureza: i.rub.nat ? { codigo: i.rub.nat, descricao: NAT_RUBR[i.rub.nat] ?? null } : null,
  };
}

export function explicar(c: Conferencia): string {
  const ref = c.referencias[0];
  const calc = num(c.calculado);
  const informado = num(ref?.val);
  switch (c.status) {
    case 'divergente':
    case 'arredondamento': {
      const dif = diferenca(informado!, calc!);
      return (
        `${ref.rotulo}: ${reais(informado!)}. Calculado pelo sistema: ${reais(calc!)}. ` +
        `O valor informado está ${reais(Math.abs(dif))} ${dif > 0 ? 'acima' : 'abaixo'} do calculado.` +
        (c.status === 'arredondamento' ? ' Diferença de centavos, compatível com arredondamento.' : '')
      );
    }
    case 'ok':
      return 'Os valores conferem.';
    case 'incompleto':
      return `Não é possível conferir: ${(c.calculado.c?.incompleto ?? [c.calculado.obs ?? 'dados insuficientes']).join('; ')}.`;
    case 'sem_referencia':
      return `Não há valor no eSocial para comparar: ${ref?.val.obs ?? 'informação não importada'}.`;
    default:
      return `Não se aplica: ${c.obs ?? 'regra não se aplica a este trabalhador'}.`;
  }
}

function conferencia(c: Conferencia) {
  const calculo = c.calculado.c;
  return {
    titulo: c.titulo,
    status: c.status,
    calculado: valor(c.calculado),
    informados: c.referencias.map((r) => ({ rotulo: r.rotulo, ...valor(r.val) })),
    diferenca: c.diferenca ? valor(c.diferenca) : null,
    explicacao: explicar(c),
    // memória só onde há o que explicar, para a resposta não crescer à toa
    calculo:
      calculo && c.status !== 'ok'
        ? { regra: calculo.regra, formula: calculo.formula, memoria: calculo.memoria ?? null, fonte: calculo.tabela?.fonte ?? null }
        : calculo
          ? { regra: calculo.regra, formula: calculo.formula }
          : null,
  };
}

function demonstrativo(dm: Demonstrativo) {
  return {
    identificador: dm.ideDmDev,
    origem: dm.origem,
    rubricas: dm.itens.slice(0, MAX_RUBRICAS).map(itemRubrica),
    totalRubricas: dm.itens.length,
    proventos: total(dm.proventos),
    descontos: total(dm.descontos),
    informativas: total(dm.informativas),
    liquidoCalculado: valor(dm.liquido),
    pagamento: {
      evento: 'S-1210',
      dataPagamento: texto(dm.dtPgto),
      valorPago: valor(dm.pago),
    },
  };
}

export function detalharDemonstrativo(a: Analise, args: Record<string, unknown>) {
  const loc = a.localizar(args.trabalhador);
  if ('resposta' in loc) return loc.resposta;
  const per = a.competencia(args.competencia);
  const { cpf } = loc.pessoa;
  a.previa(`Resumo da folha (${compBr(per)})`, 'resumo', per);
  a.acao('Ver ficha do trabalhador', `#/trabalhadores/${cpf}`);
  const t: TrabalhadorFolha | undefined = a.folhaDe(per, cpf);
  if (!t) {
    const comps = [...new Set(a.d.doTrabalhador('S-1200', cpf).map((e) => e.perApur).filter(Boolean))].sort().reverse();
    return {
      encontrado: true,
      trabalhador: a.ref(cpf),
      competencia: per,
      demonstrativos: [],
      motivo: `Não há S-1200 nem verbas rescisórias deste trabalhador em ${compBr(per)}.`,
      competenciasComRemuneracao: comps.slice(0, 24),
    };
  }
  return {
    encontrado: true,
    trabalhador: a.ref(cpf, t.matricula),
    competencia: per,
    categoria: t.categoria || null,
    situacao: texto(t.situacao).valor,
    cargo: texto(t.contrato.cargo),
    salarioContratual: valor(t.contrato.salario),
    dependentesIrrf: valor(t.dependentes),
    demonstrativos: t.dms.map(demonstrativo),
    totais: {
      proventos: total(t.proventos),
      descontos: total(t.descontos),
      liquidoCalculado: valor(t.liquido),
      // só há total pago quando todos os demonstrativos têm o S-1210
      liquidoPago: somaEstrita(t.dms.map((x): Valor => valor(x.pago))),
    },
    bases: BASES.filter(([k]) => t.bases[k]).map(([k, rotulo]) => ({ rotulo, ...valor(t.bases[k]) })),
    conferencias: t.conferencias.map(conferencia),
    pendencias: t.pendencias.map((p) => p.mensagem),
  };
}
