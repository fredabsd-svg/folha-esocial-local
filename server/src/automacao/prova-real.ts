/**
 * Prova Real Matemática Δ (Delta):
 * Confronta a soma dos totalizadores individuais dos trabalhadores importados
 * (Σ S-5001, Σ S-5003, Σ S-5002) com os totalizadores oficiais consolidados da
 * empresa no fechamento (S-5011, S-5013, S-5012).
 *
 * Permite provar matematicamente se 100% da folha está coberta ou exatamente
 * qual perfil de trabalhador está faltando (CLT/aprendiz vs sócio/autônomo TSVE).
 */
import { arred, cent, somar } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { Dados, type EvCarregado, num } from '../dominio/dados.js';
import { fmt, montarFolha } from '../dominio/folha.js';
import { desc, txt, um } from '../xml/arvore.js';

export type StatusProvaReal =
  | 'reconciliado'
  | 'faltam_clt'
  | 'faltam_socios_tsve'
  | 'faltam_ambos'
  | 'divergencia_calculo'
  | 'sem_totalizadores';

export interface ResultadoProvaReal {
  empresa: string;
  competencia: string;
  status: StatusProvaReal;
  temS5011: boolean;
  temS5012: boolean;
  temS5013: boolean;
  trabalhadoresConhecidos: number;
  inss: { consolidadoS5011: number | null; somaS5001: number; delta: number | null };
  fgts: { consolidadoS5013: number | null; somaS5003: number; delta: number | null };
  irrf: { consolidadoS5012: number | null; somaS5002: number; delta: number | null };
  diagnostico: string;
  acaoRecomendada: string;
}

const TOLERANCIA = 0.05;
const TP_FGTS_EXCLUIDOS = new Set(['41', '42', '43', '44']);

function somarS5001PorCr(evs: EvCarregado[]): { total: number; cr1082: number; cr1099: number } {
  let totalCent = 0;
  let cr1082Cent = 0;
  let cr1099Cent = 0;
  for (const ev of evs) {
    const infoCpCalc = desc(ev.raiz, 'infoCpCalc');
    if (infoCpCalc.length) {
      for (const ic of infoCpCalc) {
        const tpCR = txt(ic, 'tpCR') ?? '';
        const vr = Number(txt(ic, 'vrCpSeg') ?? 0);
        const c = cent(vr);
        totalCent += c;
        if (tpCR.startsWith('1082')) cr1082Cent += c;
        else if (tpCR.startsWith('1099')) cr1099Cent += c;
      }
    } else {
      for (const vrNode of desc(ev.raiz, 'vrCpSeg')) {
        totalCent += cent(Number(vrNode.no.t ?? 0));
      }
    }
  }
  return { total: totalCent / 100, cr1082: cr1082Cent / 100, cr1099: cr1099Cent / 100 };
}

function somarS5003Regular(evs: EvCarregado[]): number {
  let totalCent = 0;
  for (const ev of evs) {
    const grupos = [...desc(ev.raiz, 'basePerApur'), ...desc(ev.raiz, 'basePerAntE')];
    if (grupos.length) {
      for (const g of grupos) {
        const tpValor = txt(g, 'tpValor');
        if (tpValor && TP_FGTS_EXCLUIDOS.has(tpValor)) continue;
        const dps = um(g, 'dpsFGTS');
        if (dps?.no.t !== undefined) totalCent += cent(Number(dps.no.t));
      }
    } else {
      for (const dps of desc(ev.raiz, 'dpsFGTS')) {
        totalCent += cent(Number(dps.no.t ?? 0));
      }
    }
  }
  return totalCent / 100;
}

function somarS5002Periodo(evs: EvCarregado[]): number {
  let totalCent = 0;
  for (const ev of evs) {
    for (const tot of desc(ev.raiz, 'totApurMen')) {
      const vMen = txt(tot, 'vlrCRMen');
      if (vMen !== undefined) totalCent += cent(Number(vMen));
      const v13 = txt(tot, 'vlrCR13Men');
      if (v13 !== undefined) totalCent += cent(Number(v13));
    }
    for (const totDia of desc(ev.raiz, 'totApurDia')) {
      const vDia = txt(totDia, 'vlrCRDia');
      if (vDia !== undefined) totalCent += cent(Number(vDia));
    }
  }
  return totalCent / 100;
}

function extrairS5011(evs: EvCarregado[]): {
  presente: boolean;
  segurados: number | null;
  cr1082: number;
  cr1099: number;
  temInfoCRContrib: boolean;
  temSeguradosCR: boolean;
  totalTodosCR: number;
} {
  if (!evs.length) {
    return {
      presente: false,
      segurados: null,
      cr1082: 0,
      cr1099: 0,
      temInfoCRContrib: false,
      temSeguradosCR: false,
      totalTodosCR: 0,
    };
  }
  const valsSeg: number[] = [];
  const vals1082: number[] = [];
  const vals1099: number[] = [];
  const valsTodos: number[] = [];
  let temInfoCRContrib = false;

  for (const ev of evs) {
    for (const cr of desc(ev.raiz, 'infoCRContrib')) {
      temInfoCRContrib = true;
      const tpCR = txt(cr, 'tpCR') ?? '';
      const vrCR = Number(txt(cr, 'vrCR') ?? 0);
      valsTodos.push(vrCR);
      if (/^(1082|1099)/.test(tpCR)) {
        valsSeg.push(vrCR);
        if (tpCR.startsWith('1082')) vals1082.push(vrCR);
        else if (tpCR.startsWith('1099')) vals1099.push(vrCR);
      }
    }
  }

  return {
    presente: true,
    segurados: somar(valsSeg),
    cr1082: somar(vals1082),
    cr1099: somar(vals1099),
    temInfoCRContrib,
    temSeguradosCR: valsSeg.length > 0,
    totalTodosCR: somar(valsTodos),
  };
}

function extrairS5013(evs: EvCarregado[]): { presente: boolean; deposito: number | null } {
  if (!evs.length) return { presente: false, deposito: null };
  const dpsValores: number[] = [];
  const baseValores: number[] = [];

  for (const ev of evs) {
    for (const grupoDps of desc(ev.raiz, 'infoDpsFGTS')) {
      for (const item of desc(grupoDps, 'dpsPerApur')) {
        const tp = txt(item, 'tpDps') ?? txt(item, 'tpValor') ?? '';
        if (tp && TP_FGTS_EXCLUIDOS.has(tp)) continue;
        const vrStr = txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
        if (vrStr !== undefined) dpsValores.push(Number(vrStr));
      }
    }
    for (const grupoBase of desc(ev.raiz, 'infoBaseFGTS')) {
      for (const item of desc(grupoBase, 'basePerApur')) {
        const tp = txt(item, 'tpValor') ?? '';
        if (tp && TP_FGTS_EXCLUIDOS.has(tp)) continue;
        const vrStr = txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
        if (vrStr !== undefined) baseValores.push(Number(vrStr));
      }
    }
  }

  const deposito = dpsValores.length ? somar(dpsValores) : baseValores.length ? somar(baseValores) : 0;
  return { presente: true, deposito };
}

function extrairS5012(evs: EvCarregado[]): { presente: boolean; irrf: number | null } {
  if (!evs.length) return { presente: false, irrf: null };
  const valores: number[] = [];

  for (const ev of evs) {
    for (const cr of desc(ev.raiz, 'infoCRContrib')) {
      const vr = txt(cr, 'vrCR');
      if (vr !== undefined) valores.push(Number(vr));
    }
    for (const cr of desc(ev.raiz, 'infoCRMen')) {
      const vr = txt(cr, 'vrCRMen');
      if (vr !== undefined) valores.push(Number(vr));
    }
    for (const cr of desc(ev.raiz, 'infoCRDia')) {
      const vr = txt(cr, 'vrCRDia');
      if (vr !== undefined) valores.push(Number(vr));
    }
  }

  return { presente: true, irrf: somar(valores) };
}

export function calcularProvaReal(
  arm: Armazenamento,
  empChave: string,
  competencia: string,
  tab: Tabelas,
): ResultadoProvaReal {
  const indApuracao = competencia.length === 4 ? '2' : '1';
  const d = new Dados(arm.db, empChave);
  const lista = montarFolha(d, tab, competencia, indApuracao);

  const cpfsLista = new Set<string>(lista.map((t) => t.cpf));
  const cpfsConhecidos = new Set<string>(cpfsLista);

  // Soma individual pela folha montada + eventuais totalizadores S-5001/S-5003 de CPFs sem S-1200 importado
  const s5001Periodo = d.doPeriodo('S-5001', competencia, indApuracao);
  const s5003Periodo = d.doPeriodo('S-5003', competencia);
  const s5002Periodo = d.doPeriodo('S-5002', competencia);

  for (const e of [...s5001Periodo, ...s5003Periodo, ...s5002Periodo]) {
    if (e.cpf) cpfsConhecidos.add(e.cpf);
  }

  const somaS5001Lista = somar(lista.map((t) => num(t.bases.cpCalcESocial)));
  const s5001Extras = s5001Periodo.filter((e) => !e.cpf || !cpfsLista.has(e.cpf));
  const somaS5001 = somar([somaS5001Lista, somarS5001PorCr(s5001Extras).total]);
  const s5001PorCr = somarS5001PorCr(s5001Periodo);

  const somaS5003Lista = somar(lista.map((t) => num(t.bases.fgtsDepXml)));
  const s5003Extras = s5003Periodo.filter((e) => !e.cpf || !cpfsLista.has(e.cpf));
  const somaS5003 = somar([somaS5003Lista, somarS5003Regular(s5003Extras)]);

  const somaS5002Lista = somar(
    lista.flatMap((t) => [num(t.bases.irrfS5002), num(t.bases.irrf13S5002)]),
  );
  // S-5012 opera por regime de caixa (perApur); quando há S-5002 no mesmo perApur, usa essa soma;
  // caso contrário usa a soma vinculada aos demonstrativos da folha.
  const somaS5002 = s5002Periodo.length > 0 ? somarS5002Periodo(s5002Periodo) : somaS5002Lista;

  // Totalizadores consolidados da empresa
  const s5011 = extrairS5011(d.doPeriodo('S-5011', competencia, indApuracao));
  const s5012 = extrairS5012(d.doPeriodo('S-5012', competencia));
  const s5013 = extrairS5013(d.doPeriodo('S-5013', competencia));

  const temS5011 = s5011.presente;
  const temS5012 = s5012.presente;
  const temS5013 = s5013.presente;

  const deltaInss = s5011.segurados === null ? null : arred(s5011.segurados - somaS5001);
  const deltaFgts = s5013.deposito === null ? null : arred(s5013.deposito - somaS5003);
  const deltaIrrf = s5012.irrf === null ? null : arred(s5012.irrf - somaS5002);

  const baseResultado = {
    empresa: empChave,
    competencia,
    temS5011,
    temS5012,
    temS5013,
    trabalhadoresConhecidos: cpfsConhecidos.size,
    inss: { consolidadoS5011: s5011.segurados, somaS5001, delta: deltaInss },
    fgts: { consolidadoS5013: s5013.deposito, somaS5003, delta: deltaFgts },
    irrf: { consolidadoS5012: s5012.irrf, somaS5002, delta: deltaIrrf },
  };

  if (!temS5011 && !temS5012 && !temS5013) {
    return {
      ...baseResultado,
      status: 'sem_totalizadores',
      diagnostico:
        'Nenhum totalizador consolidado da empresa (S-5011, S-5012 ou S-5013) foi importado para esta competência.',
      acaoRecomendada:
        'Importe o fechamento da competência (S-1299 com os recibos totalizadores S-5011, S-5012 e S-5013) para executar a prova real matemática.',
    };
  }

  const notaS5011SemSeg =
    temS5011 && s5011.temInfoCRContrib && !s5011.temSeguradosCR
      ? ` Observação: o S-5011 possui CRs (total R$ ${fmt(s5011.totalTodosCR)}), mas nenhum código de segurados (1082/1099 — apenas patronal/terceiros).`
      : '';

  const todosOk =
    (deltaInss === null || Math.abs(deltaInss) <= TOLERANCIA) &&
    (deltaFgts === null || Math.abs(deltaFgts) <= TOLERANCIA) &&
    (deltaIrrf === null || Math.abs(deltaIrrf) <= TOLERANCIA);

  if (todosOk) {
    return {
      ...baseResultado,
      status: 'reconciliado',
      diagnostico: `Prova real aprovada: 100% da folha conciliada com os totalizadores oficiais do eSocial!${notaS5011SemSeg}`,
      acaoRecomendada:
        'Nenhuma pendência de cobertura identificada nesta competência. Os relatórios e conferências estão respaldados pelos totalizadores oficiais.',
    };
  }

  const inssFalta = deltaInss !== null && deltaInss > TOLERANCIA;
  const fgtsFalta = deltaFgts !== null && deltaFgts > TOLERANCIA;
  const irrfFalta = deltaIrrf !== null && deltaIrrf > TOLERANCIA;
  const algumNegativo =
    (deltaInss !== null && deltaInss < -TOLERANCIA) ||
    (deltaFgts !== null && deltaFgts < -TOLERANCIA) ||
    (deltaIrrf !== null && deltaIrrf < -TOLERANCIA);

  const delta1082 = temS5011 ? arred(s5011.cr1082 - s5001PorCr.cr1082) : 0;
  const delta1099 = temS5011 ? arred(s5011.cr1099 - s5001PorCr.cr1099) : 0;

  // 1. Falta FGTS e INSS (ou ambos CLT + sócios/TSVE)
  if (fgtsFalta && inssFalta) {
    if (delta1099 > TOLERANCIA) {
      return {
        ...baseResultado,
        status: 'faltam_ambos',
        diagnostico:
          `Faltam empregados CLT/aprendizes (Δ FGTS R$ ${fmt(deltaFgts)}) e também sócios pró-labore/autônomos TSVE (Δ INSS total R$ ${fmt(deltaInss)}, incluindo R$ ${fmt(delta1099)} em CR 1099).${notaS5011SemSeg}`,
        acaoRecomendada:
          'Importe o CSV do FGTS Digital ou XMLs do período no Drop Universal para localizar os CPFs CLT faltantes e informe os CPFs de sócios/autônomos (S-2300/S-1200) para completar o download.',
      };
    }
    return {
      ...baseResultado,
      status: 'faltam_clt',
      diagnostico:
        `Falta(m) empregado(s) CLT/aprendiz ou nova admissão não capturada nesta competência (Δ FGTS R$ ${fmt(deltaFgts)} e Δ INSS R$ ${fmt(deltaInss)}).${notaS5011SemSeg}`,
      acaoRecomendada:
        'Baixe a Relação de Trabalhadores (CSV) no FGTS Digital ou solicite os XMLs S-1200/S-2200 do período no Portal eSocial para importar os trabalhadores faltantes.',
    };
  }

  // 2. Falta apenas FGTS (ex.: S-5011 ausente ou aprendiz/CLT sem retenção previdenciária)
  if (fgtsFalta) {
    return {
      ...baseResultado,
      status: 'faltam_clt',
      diagnostico:
        `Falta(m) empregado(s) CLT/aprendiz ou nova admissão não capturada nesta competência (Δ FGTS R$ ${fmt(deltaFgts)}).${notaS5011SemSeg}`,
      acaoRecomendada:
        'Importe o CSV do FGTS Digital para identificar os CPFs com depósito de FGTS nesta competência e baixe os respectivos eventos S-1200/S-2200.',
    };
  }

  // 3. Δ INSS > 0,05 ou Δ IRRF > 0,05, com |Δ FGTS| <= 0,05 (ou S-5013 ausente)
  if (inssFalta || irrfFalta) {
    const fgtsZerado = deltaFgts !== null && Math.abs(deltaFgts) <= TOLERANCIA;
    if (fgtsZerado) {
      const partesDelta: string[] = [];
      if (inssFalta) partesDelta.push(`Δ INSS R$ ${fmt(deltaInss)}`);
      if (irrfFalta) partesDelta.push(`Δ IRRF R$ ${fmt(deltaIrrf)}`);
      return {
        ...baseResultado,
        status: 'faltam_socios_tsve',
        diagnostico:
          `FGTS 100% conciliado, mas há diferença em tributos sem FGTS (${partesDelta.join(' · ')}): falta(m) sócio(s) pró-labore ou autônomo(s) S-2300/S-1200.${notaS5011SemSeg}`,
        acaoRecomendada:
          'Informe o(s) CPF(s) dos sócios (pró-labore) ou prestadores autônomos (TSVE) — ou importe a DIRF.dec / CNAB 240 — e baixe seus S-1200/S-1210 no Portal eSocial.',
      };
    }

    // Sem S-5013: usa a quebra do S-5011 entre CR 1082 (empregados) e CR 1099 (contribuintes individuais)
    if (delta1082 > TOLERANCIA && delta1099 > TOLERANCIA) {
      return {
        ...baseResultado,
        status: 'faltam_ambos',
        diagnostico:
          `Faltam empregados CLT (CR 1082: Δ R$ ${fmt(delta1082)}) e sócios/contribuintes individuais (CR 1099: Δ R$ ${fmt(delta1099)}).${notaS5011SemSeg}`,
        acaoRecomendada:
          'Importe os XMLs S-1200/S-5001 faltantes (empregados e sócios/TSVE) e o S-5013 do fechamento para confirmação completa.',
      };
    }
    if (delta1082 > TOLERANCIA && delta1099 <= TOLERANCIA) {
      return {
        ...baseResultado,
        status: 'faltam_clt',
        diagnostico:
          `Falta(m) empregado(s) CLT/avulso no S-5011 (CR 1082: Δ R$ ${fmt(delta1082)}).${notaS5011SemSeg}`,
        acaoRecomendada:
          'Importe o CSV do FGTS Digital ou os XMLs S-1200 faltantes da competência para completar os empregados.',
      };
    }
    return {
      ...baseResultado,
      status: 'faltam_socios_tsve',
      diagnostico:
        `Falta(m) sócio(s) pró-labore, autônomo(s) S-2300 ou pagamento(s) S-1210/S-5002 não capturados (${inssFalta ? `Δ INSS R$ ${fmt(deltaInss)}` : `Δ IRRF R$ ${fmt(deltaIrrf)}`}).${notaS5011SemSeg}`,
      acaoRecomendada:
        'Verifique sócios (pró-labore), autônomos (TSVE) e pagamentos S-1210 da competência (regime de caixa do IRRF) ainda não importados.',
    };
  }

  // 4. Algum delta negativo (soma individual maior que o totalizador consolidado)
  if (algumNegativo) {
    const detalhes: string[] = [];
    if (deltaInss !== null && Math.abs(deltaInss) > TOLERANCIA) detalhes.push(`Δ INSS R$ ${fmt(deltaInss)}`);
    if (deltaFgts !== null && Math.abs(deltaFgts) > TOLERANCIA) detalhes.push(`Δ FGTS R$ ${fmt(deltaFgts)}`);
    if (deltaIrrf !== null && Math.abs(deltaIrrf) > TOLERANCIA) detalhes.push(`Δ IRRF R$ ${fmt(deltaIrrf)}`);
    return {
      ...baseResultado,
      status: 'divergencia_calculo',
      diagnostico:
        `A soma dos totalizadores individuais excede o consolidado oficial (${detalhes.join(' · ')}). Pode haver retificação, exclusão (S-3000) ou fechamento (S-1299) mais recente ainda não importado.${notaS5011SemSeg}`,
      acaoRecomendada:
        'Importe os eventos S-3000 (exclusões), retificadores e o S-1299/S-5011/S-5012/S-5013 mais recente da competência para sincronizar a base.',
    };
  }

  return {
    ...baseResultado,
    status: 'divergencia_calculo',
    diagnostico: `Divergência detectada entre os totalizadores individuais e consolidados.${notaS5011SemSeg}`,
    acaoRecomendada: 'Revise os eventos e totalizadores importados nesta competência.',
  };
}
