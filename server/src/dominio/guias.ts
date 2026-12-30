/**
 * Espelho Unificado de Guias (DCTFWeb / FGTS Digital) e Prazos Legais.
 *
 * Consolida os eventos de fechamento (S-1299/S-1298) e totalizadores oficiais
 * do governo (S-5011, S-5012, S-5013), cruza com o recálculo determinístico da
 * folha (`montarFolha`) e calcula os prazos legais de recolhimento e pagamento
 * (DCTFWeb, FGTS Digital, rescisões CLT art. 477 §6º e férias CLT art. 145).
 *
 * Ferramenta estritamente de conferência local: não transmite declarações nem
 * substitui os portais oficiais da Receita Federal / MTE.
 */
import { arred, diasEntre, fmtMoeda, somar, somarDias } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { descreverCr, MTV_DESLIG, MULTA_FGTS_POR_MOTIVO } from '../esocial/catalogo.js';
import { desc, txt } from '../xml/arvore.js';
import { cadastro } from './cadastros.js';
import { Dados, num, str } from './dados.js';
import { consolidarFgts5013, somarS5002Periodo } from './totalizadores.js';
import { dtBr, montarFolha, somaFgts5003 } from './folha.js';

export interface ItemReceitaGuia {
  codigo: string;
  descricao: string;
  grupo: 'segurados' | 'patronal' | 'gilrat' | 'terceiros' | 'irrf' | 'outros';
  valor: number;
  suspenso: number;
}

export interface PrazoLegalGuia {
  tipo: 'dctfweb' | 'fgts_digital' | 'rescisao' | 'ferias';
  titulo: string;
  dataLimite: string;
  diasRestantes: number;
  vencido: boolean;
  detalhe: string;
}

export interface EspelhoGuias {
  empresa: string;
  competencia: string;
  prontidao: 'pronta' | 'atencao' | 'bloqueada';
  motivoProntidao: string;
  fechadaS1299: boolean;
  reabertaS1298: boolean;
  dctfweb: {
    disponivel: boolean;
    totalInssS5011: number | null;
    totalSeguradosS5011: number | null;
    totalPatronalS5011: number | null;
    totalTerceirosS5011: number | null;
    totalIrrfS5012: number | null;
    totalEsperadoDarf: number | null;
    somaS5001: number | null;
    somaInssCalc: number | null;
    somaS5002: number | null;
    somaIrrfRetido: number;
    itensInss: ItemReceitaGuia[];
    itensIrrf: ItemReceitaGuia[];
    vencimento: string;
  };
  fgtsDigital: {
    disponivel: boolean;
    totalS5013: number | null;
    baseS5013: number | null;
    somaS5003: number | null;
    somaFgtsCalc: number | null;
    desligamentosComMulta: number;
    vencimento: string;
  };
  prazos: PrazoLegalGuia[];
  avisos: string[];
  avisoLegal: string;
}

const AVISO_LEGAL_PADRAO =
  'Espelho exclusivamente de conferência prévia, gerado localmente a partir dos XMLs do eSocial importados. ' +
  'Não transmite declarações, não emite DARF/GFD e não substitui a conferência, retificação ou transmissão ' +
  'nos portais oficiais da DCTFWeb (e-CAC/Receita Federal) e do FGTS Digital (MTE).';

const CR_FALLBACK: Record<string, string> = {
  '108201': 'CP Segurados — Empregados / Avulsos',
  '108221': 'CP Segurados — Empregados / Avulsos (13º salário)',
  '109901': 'CP Segurados — Contribuintes Individuais (11%)',
  '109902': 'CP Segurados — Contribuintes Individuais (20%)',
  '113801': 'CP Patronal — Empregados / Avulsos',
  '113821': 'CP Patronal — Empregados / Avulsos (13º salário)',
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
  '164601': 'CP Patronal — GILRAT / SAT',
  '164621': 'CP Patronal — GILRAT / SAT (13º salário)',
  '056107': 'IRRF — Rendimento do Trabalho Assalariado (Mensal)',
  '056108': 'IRRF — Rendimento do Trabalho Assalariado (13º / Doméstico)',
  '056109': 'IRRF — Trabalho Assalariado (Rescisão)',
  '056110': 'IRRF — Trabalho Assalariado (Férias)',
  '058806': 'IRRF — Rendimento do Trabalho Sem Vínculo Empregatício',
  '188901': 'IRRF — Rendimentos Recebidos Acumuladamente (RRA)',
  '356201': 'IRRF — Participação nos Lucros ou Resultados (PLR)',
};

/** Transferência, sucessão e mudança cadastral: não há rescisão nem verbas a pagar. */
export const MOTIVOS_SEM_RESCISAO = new Set(['11', '12', '13', '34', '36', '37', '43', '44']);

function descreverCrSeguro(codigo: string): string {
  const limpo = codigo.trim();
  if (!limpo) return 'Código não informado';
  const cat = descreverCr(limpo);
  if (cat && cat !== limpo) return cat;
  return CR_FALLBACK[limpo] ? `${limpo} - ${CR_FALLBACK[limpo]}` : limpo;
}

function classificarGrupoInss(tpCR: string): ItemReceitaGuia['grupo'] {
  const c = tpCR.trim();
  if (/^(1082|1099)/.test(c)) return 'segurados';
  if (/^(1646|1141)/.test(c)) return 'gilrat';
  if (/^(1138|1139|1140|1144|1148|1150)/.test(c)) return 'patronal';
  if (/^(1170|1176|1181|1184|1191|1196|1200|1205|1209|1213|1218|1221|1225|1230)/.test(c)) return 'terceiros';
  return 'outros';
}

function hojeBrasiliaIso(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/** Domingo de Páscoa (algoritmo gregoriano de Meeus). */
function pascoa(ano: number): number {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(ano, Math.floor(n / 31) - 1, (n % 31) + 1);
}

/**
 * Feriados nacionais e bancários, que antecipam o vencimento (o MTE adota o calendário
 * bancário do Banco Central). Feriados estaduais e municipais não entram.
 */
function feriadoBancario(dt: Date): boolean {
  const ano = dt.getUTCFullYear();
  const mmdd = dt.toISOString().slice(5, 10);
  if (['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25'].includes(mmdd)) return true;
  if (mmdd === '11-20') return ano >= 2024; // Lei 14.759/2023
  // segunda e terça de carnaval, sexta-feira santa e Corpus Christi
  return [-48, -47, -2, 60].includes(Math.round((dt.getTime() - pascoa(ano)) / 86_400_000));
}

/**
 * Calcula a data útil anterior para um dia-alvo (ex.: dia 20 do mês seguinte),
 * antecipando fins de semana e feriados nacionais/bancários.
 * `mes` é 1-based (1 = janeiro .. 12 = dezembro).
 */
export function calcularDataUtilAnterior(ano: number, mes: number, dia: number): string {
  const anoNorm = Math.trunc(ano);
  const mesNorm = Math.max(1, Math.min(12, Math.trunc(mes)));
  const ultDia = new Date(Date.UTC(anoNorm, mesNorm, 0)).getUTCDate();
  const diaNorm = Math.max(1, Math.min(ultDia, Math.trunc(dia)));
  const dt = new Date(Date.UTC(anoNorm, mesNorm - 1, diaNorm));
  while (dt.getUTCDay() === 0 || dt.getUTCDay() === 6 || feriadoBancario(dt)) dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function vencimentosDaCompetencia(competencia: string): { dctfweb: string; fgtsDigital: string } {
  const mMensal = /^(\d{4})-(\d{2})$/.exec(competencia.trim());
  if (mMensal) {
    const ano = Number(mMensal[1]);
    const mes = Number(mMensal[2]);
    const anoSeg = mes === 12 ? ano + 1 : ano;
    const mesSeg = mes === 12 ? 1 : mes + 1;
    const dia20 = calcularDataUtilAnterior(anoSeg, mesSeg, 20);
    return { dctfweb: dia20, fgtsDigital: dia20 };
  }
  const mAnual = /^(\d{4})$/.exec(competencia.trim());
  if (mAnual) {
    const ano = Number(mAnual[1]);
    return {
      dctfweb: calcularDataUtilAnterior(ano, 12, 20),
      fgtsDigital: calcularDataUtilAnterior(ano + 1, 1, 20),
    };
  }
  const hoje = hojeBrasiliaIso();
  const [a, m] = hoje.split('-').map(Number);
  const anoSeg = m === 12 ? a + 1 : a;
  const mesSeg = m === 12 ? 1 : m + 1;
  const dia20 = calcularDataUtilAnterior(anoSeg, mesSeg, 20);
  return { dctfweb: dia20, fgtsDigital: dia20 };
}

function agregarItens(
  brutos: Array<{ codigo: string; grupo: ItemReceitaGuia['grupo']; valor: number; suspenso: number }>,
): ItemReceitaGuia[] {
  const mapa = new Map<string, { codigo: string; grupo: ItemReceitaGuia['grupo']; valores: number[]; suspensos: number[] }>();
  for (const it of brutos) {
    const cod = it.codigo.trim() || 'SEM_CR';
    const k = `${cod}|${it.grupo}`;
    let acc = mapa.get(k);
    if (!acc) {
      acc = { codigo: cod, grupo: it.grupo, valores: [], suspensos: [] };
      mapa.set(k, acc);
    }
    if (Number.isFinite(it.valor)) acc.valores.push(it.valor);
    if (Number.isFinite(it.suspenso) && it.suspenso > 0) acc.suspensos.push(it.suspenso);
  }
  return [...mapa.values()]
    .map((a) => ({
      codigo: a.codigo,
      descricao: descreverCrSeguro(a.codigo),
      grupo: a.grupo,
      valor: somar(a.valores),
      suspenso: somar(a.suspensos),
    }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
}

function numSeguro(s?: string | null): number {
  if (s === undefined || s === null || s === '') return 0;
  const n = Number(String(s).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

export function calcularEspelhoGuias(
  arm: Armazenamento,
  empChave: string,
  competencia: string,
  tab: Tabelas,
): EspelhoGuias {
  const comp = competencia.trim();
  const eh13 = /^\d{4}$/.test(comp);
  const indApuracao = eh13 ? '2' : '1';
  const d = new Dados(arm.db, empChave);
  const hoje = hojeBrasiliaIso();
  const vencs = vencimentosDaCompetencia(comp);

  // 1) Fechamento (S-1299) e Reabertura (S-1298)
  const evsFech = d.doPeriodo('S-1299', comp, indApuracao);
  const evsReab = d.doPeriodo('S-1298', comp, indApuracao);
  const ultimoFech = [...evsFech, ...evsReab].sort((a, b) => a.ordem.localeCompare(b.ordem)).pop();
  const fechadaS1299 = ultimoFech?.tipo === 'S-1299';
  const reabertaS1298 = ultimoFech?.tipo === 'S-1298';

  // 2) Folha determinística (cruzamento com S-5001, S-5002, S-5003 e recálculos)
  const listaFolha = montarFolha(d, tab, comp, indApuracao);
  const individuaisCp = d.doPeriodo('S-5001', comp, indApuracao);
  const individuaisIr = d.doPeriodo('S-5002', comp);
  const individuaisFgts = d.doPeriodo('S-5003', comp);
  const somaS5001 = somar(individuaisCp.flatMap(e => desc(e.raiz, 'vrCpSeg').map(n => numSeguro(n.no.t))));
  // trabalhador sem recálculo fica fora dos dois lados da comparação
  const comparavel = (campo: 'inssTotalCalc' | 'fgtsCalc') => {
    const sem = new Set(listaFolha.filter((t) => num(t.bases[campo]) == null).map((t) => t.cpf));
    const com = listaFolha.filter((t) => !sem.has(t.cpf));
    return { sem, soma: com.length ? somar(com.map((t) => num(t.bases[campo]))) : null };
  };
  const inssRecalc = comparavel('inssTotalCalc');
  const fgtsRecalc = comparavel('fgtsCalc');
  const somaInssCalc = inssRecalc.soma;
  const somaS5002 = somarS5002Periodo(individuaisIr);
  const somaIrrfRetido = somar(
    listaFolha.flatMap((t) =>
      eh13
        ? [num(t.bases.irrf_13_retido)]
        : [num(t.bases.irrf_mensal_retido), num(t.bases.irrf_ferias_retido), num(t.bases.irrf_13_retido)],
    ),
  );
  const fgtsIndividual = somaFgts5003(individuaisFgts, 'dpsFGTS');
  const somaS5003 = fgtsIndividual.valor;
  const somaFgtsCalc = fgtsRecalc.soma;

  // 3) S-5011 (INSS Consolidado — base DCTFWeb)
  const s5011 = d.doPeriodo('S-5011', comp, indApuracao);
  const brutosInss: Array<{ codigo: string; grupo: ItemReceitaGuia['grupo']; valor: number; suspenso: number }> = [];
  for (const ev of s5011) {
    for (const cr of desc(ev.raiz, 'infoCRContrib')) {
      const tpCR = txt(cr, 'tpCR') ?? '';
      const vrCR = numSeguro(txt(cr, 'vrCR'));
      const vrSusp = numSeguro(txt(cr, 'vrCRSusp'));
      brutosInss.push({
        codigo: tpCR,
        grupo: classificarGrupoInss(tpCR),
        valor: vrCR,
        suspenso: vrSusp,
      });
    }
  }
  const itensInss = agregarItens(brutosInss);
  const totalInssS5011 = somar(itensInss.map((i) => i.valor));
  const totalSuspensoInss = somar(itensInss.map((i) => i.suspenso));
  const totalSeguradosS5011 = somar(itensInss.filter((i) => i.grupo === 'segurados').map((i) => i.valor));
  const totalPatronalS5011 = somar(
    itensInss.filter((i) => i.grupo === 'patronal' || i.grupo === 'gilrat').map((i) => i.valor),
  );
  const totalTerceirosS5011 = somar(itensInss.filter((i) => i.grupo === 'terceiros').map((i) => i.valor));

  // 4) S-5012 (IRRF Consolidado — base DCTFWeb)
  const s5012 = d.doPeriodo('S-5012', comp);
  const brutosIrrf: Array<{ codigo: string; grupo: ItemReceitaGuia['grupo']; valor: number; suspenso: number }> = [];
  for (const ev of s5012) {
    for (const cr of desc(ev.raiz, 'infoCRContrib')) {
      brutosIrrf.push({
        codigo: txt(cr, 'tpCR') ?? '',
        grupo: 'irrf',
        valor: numSeguro(txt(cr, 'vrCR')),
        suspenso: numSeguro(txt(cr, 'vrCRSusp')),
      });
    }
    for (const cr of desc(ev.raiz, 'infoCRMen')) {
      brutosIrrf.push({
        codigo: txt(cr, 'CRMen') ?? '',
        grupo: 'irrf',
        valor: numSeguro(txt(cr, 'vrCRMen')),
        suspenso: 0,
      });
    }
    for (const cr of desc(ev.raiz, 'infoCRDia')) {
      brutosIrrf.push({
        codigo: txt(cr, 'CRDia') ?? '',
        grupo: 'irrf',
        valor: numSeguro(txt(cr, 'vrCRDia')),
        suspenso: 0,
      });
    }
  }
  const itensIrrf = agregarItens(brutosIrrf);
  const totalIrrfS5012 = somar(itensIrrf.map((i) => i.valor));
  const totalSuspensoIrrf = somar(itensIrrf.map((i) => i.suspenso));

  const dctfwebDisponivel = s5011.length > 0 || s5012.length > 0;
  const totalEsperadoDarf = Math.max(
    0,
    arred(somar([totalInssS5011, -totalSuspensoInss, totalIrrfS5012, -totalSuspensoIrrf])),
  );

  // 5) S-5013 (FGTS Consolidado — base FGTS Digital)
  const s5013 = d.doPeriodo('S-5013', comp);
  const consolidadoFgts = consolidarFgts5013(s5013);
  const baseS5013 = consolidadoFgts.base;
  const totalS5013 = consolidadoFgts.deposito ?? 0;
  const fgtsDisponivel = consolidadoFgts.deposito !== null;

  // 6) Desligamentos (S-2299) com multa FGTS + prazos rescisão (CLT art. 477 §6º) e férias (S-2230 mot. 15)
  const prazos: PrazoLegalGuia[] = [];
  const avisos: string[] = [];

  const diasDctf = diasEntre(hoje, vencs.dctfweb);
  prazos.push({
    tipo: 'dctfweb',
    titulo: `Vencimento estimado do DARF (${comp})`,
    dataLimite: vencs.dctfweb,
    diasRestantes: diasDctf,
    vencido: diasDctf < 0,
    detalhe: dctfwebDisponivel
      ? `DARF esperado: R$ ${fmtMoeda(totalEsperadoDarf)} (INSS S-5011 ${s5011.length ? `R$ ${fmtMoeda(totalInssS5011)}` : '[AUSENTE]'} + IRRF S-5012 ${s5012.length ? `R$ ${fmtMoeda(totalIrrfS5012)}` : '[AUSENTE]'}).`
      : 'S-5011/S-5012 ainda não importados para esta competência.',
  });

  const diasFgts = diasEntre(hoje, vencs.fgtsDigital);
  prazos.push({
    tipo: 'fgts_digital',
    titulo: `Vencimento FGTS Digital (${comp})`,
    dataLimite: vencs.fgtsDigital,
    diasRestantes: diasFgts,
    vencido: diasFgts < 0,
    detalhe: fgtsDisponivel
      ? `FGTS consolidado (S-5013): R$ ${fmtMoeda(totalS5013)} sobre base de R$ ${fmtMoeda(baseS5013)}.`
      : `S-5013 não importado (Σ S-5003: R$ ${fmtMoeda(somaS5003)} · FGTS recalculado: ${somaFgtsCalc == null ? '[AUSENTE]' : `R$ ${fmtMoeda(somaFgtsCalc)}`}).`,
  });

  const prefixoComp = eh13 ? `${comp}-` : comp;
  let desligamentosComMulta = 0;
  for (const ev of d.todos('S-2299')) {
    const dtDeslig = txt(ev.raiz, 'infoDeslig/dtDeslig') ?? ev.dataRef;
    if (!dtDeslig || !/^\d{4}-\d{2}-\d{2}/.test(dtDeslig)) continue;
    const dataIso = dtDeslig.slice(0, 10);
    if (!dataIso.startsWith(prefixoComp)) continue;

    const mtv = txt(ev.raiz, 'infoDeslig/mtvDeslig') ?? '';
    if (MOTIVOS_SEM_RESCISAO.has(mtv)) continue;
    const temMulta = mtv in MULTA_FGTS_POR_MOTIVO;
    if (temMulta) desligamentosComMulta++;

    const dataLimite = somarDias(dataIso, 10);
    const diasRestantes = diasEntre(hoje, dataLimite);
    const nomeTrab = ev.cpf ? str(cadastro(d, ev.cpf, dataIso).nome) : undefined;
    const ident = nomeTrab || (ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId);
    const descMotivo = MTV_DESLIG[mtv] ? `${mtv} - ${MTV_DESLIG[mtv]}` : mtv || 'não informado';
    const pctMulta = MULTA_FGTS_POR_MOTIVO[mtv] === 0.2 ? '20%' : '40%';

    prazos.push({
      tipo: 'rescisao',
      titulo: `Pagamento rescisório — ${ident}`,
      dataLimite,
      diasRestantes,
      vencido: diasRestantes < 0,
      detalhe:
        `Desligamento em ${dtBr(dataIso)} (prazo CLT art. 477 §6º: +10 dias). Motivo: ${descMotivo}.` +
        (temMulta ? ` Gera guia rescisória com multa FGTS (${pctMulta}) no FGTS Digital.` : '') +
        (mtv === '27' ? ' A força maior precisa ser reconhecida pela Justiça do Trabalho.' : ''),
    });
  }

  for (const ev of d.todos('S-2230')) {
    const codMot = txt(ev.raiz, 'infoAfastamento/iniAfastamento/codMotAfast');
    const dtIni = txt(ev.raiz, 'infoAfastamento/iniAfastamento/dtIniAfast');
    if (codMot !== '15' || !dtIni || !/^\d{4}-\d{2}-\d{2}/.test(dtIni)) continue;
    const dataIso = dtIni.slice(0, 10);
    const dataLimite = somarDias(dataIso, -2);
    if (!dataIso.startsWith(prefixoComp) && !dataLimite.startsWith(prefixoComp)) continue;

    const diasRestantes = diasEntre(hoje, dataLimite);
    const nomeTrab = ev.cpf ? str(cadastro(d, ev.cpf, dataIso).nome) : undefined;
    const ident = nomeTrab || (ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId);

    prazos.push({
      tipo: 'ferias',
      titulo: `Pagamento de férias — ${ident}`,
      dataLimite,
      diasRestantes,
      vencido: diasRestantes < 0,
      detalhe: `Início do gozo em ${dtBr(dataIso)} (prazo CLT art. 145: pagamento até 2 dias antes — ${dtBr(dataLimite)}).`,
    });
  }

  prazos.sort((a, b) => a.dataLimite.localeCompare(b.dataLimite));

  // 7) Avisos e cruzamentos determinísticos
  let temDivergenciaCritica = false;
  const tol = Math.max(tab.tolerancia ?? 0.02, 0.05);

  if (reabertaS1298) {
    avisos.push('A competência está REABERTA (S-1298 posterior ao último S-1299). Feche novamente com S-1299 antes de transmitir guias.');
  } else if (!fechadaS1299) {
    avisos.push('Evento de fechamento S-1299 não localizado para esta competência.');
  }

  if (!s5011.length) avisos.push('Totalizador S-5011 (INSS consolidado) não importado.');
  if (!eh13 && !s5012.length) avisos.push('Totalizador S-5012 (IRRF consolidado) não importado.');
  if (!eh13 && !s5013.length) avisos.push('Totalizador S-5013 (FGTS consolidado) não importado.');

  if (totalSuspensoInss > 0 || totalSuspensoIrrf > 0) {
    avisos.push(
      `Há valores com exigibilidade suspensa nos totalizadores (INSS: R$ ${fmtMoeda(totalSuspensoInss)} · IRRF: R$ ${fmtMoeda(totalSuspensoIrrf)}), deduzidos do total esperado do DARF.`,
    );
  }

  if (s5011.length > 0 && individuaisCp.length > 0) {
    const difSeg = arred(totalSeguradosS5011 - somaS5001);
    if (Math.abs(difSeg) > tol) {
      temDivergenciaCritica = true;
      avisos.push(
        `Diferença de R$ ${fmtMoeda(difSeg)} entre a parcela de segurados no S-5011 (R$ ${fmtMoeda(totalSeguradosS5011)}) e Σ S-5001 (R$ ${fmtMoeda(somaS5001)}).`,
      );
    }
  }

  const s5001Comparavel = somar(
    individuaisCp.filter((e) => !inssRecalc.sem.has(e.cpf ?? '')).flatMap((e) => desc(e.raiz, 'vrCpSeg').map((n) => numSeguro(n.no.t))),
  );
  if (inssRecalc.sem.size) {
    avisos.push(`${inssRecalc.sem.size} trabalhador(es) sem recálculo de INSS ficaram fora da comparação com o S-5001.`);
  }
  if (s5001Comparavel > 0 && somaInssCalc != null) {
    const difInssCalc = arred(s5001Comparavel - somaInssCalc);
    if (Math.abs(difInssCalc) > tol) {
      avisos.push(
        `Diferença de R$ ${fmtMoeda(difInssCalc)} entre Σ S-5001 (R$ ${fmtMoeda(s5001Comparavel)}) e Σ INSS recalculado [CALC] (R$ ${fmtMoeda(somaInssCalc)}).`,
      );
    }
  }

  if (s5012.length > 0 && individuaisIr.length > 0) {
    const difIrrf = arred(totalIrrfS5012 - somaS5002);
    if (Math.abs(difIrrf) > tol) {
      temDivergenciaCritica = true;
      avisos.push(
        `Diferença de R$ ${fmtMoeda(difIrrf)} entre S-5012 (R$ ${fmtMoeda(totalIrrfS5012)}) e Σ S-5002 (R$ ${fmtMoeda(somaS5002)}). Lembre-se de que o IRRF segue regime de caixa (S-1210).`,
      );
    }
  }

  if (fgtsDisponivel && fgtsIndividual.fontes.length > 0) {
    const difFgts = arred(totalS5013 - somaS5003);
    if (Math.abs(difFgts) > tol) {
      temDivergenciaCritica = true;
      avisos.push(
        `Diferença de R$ ${fmtMoeda(difFgts)} entre S-5013 (R$ ${fmtMoeda(totalS5013)}) e Σ S-5003 (R$ ${fmtMoeda(somaS5003)}).`,
      );
    }
  }

  const s5003Comparavel = somaFgts5003(individuaisFgts.filter((e) => !fgtsRecalc.sem.has(e.cpf ?? '')), 'dpsFGTS').valor;
  if (fgtsRecalc.sem.size) {
    avisos.push(`${fgtsRecalc.sem.size} trabalhador(es) sem recálculo de FGTS ficaram fora da comparação com o S-5003.`);
  }
  if (s5003Comparavel > 0 && somaFgtsCalc != null) {
    const difFgtsCalc = arred(s5003Comparavel - somaFgtsCalc);
    if (Math.abs(difFgtsCalc) > tol) {
      avisos.push(
        `Diferença de R$ ${fmtMoeda(difFgtsCalc)} entre Σ S-5003 (R$ ${fmtMoeda(s5003Comparavel)}) e Σ FGTS recalculado [CALC] (R$ ${fmtMoeda(somaFgtsCalc)}).`,
      );
    }
  }

  if (desligamentosComMulta > 0) {
    avisos.push(
      `${desligamentosComMulta} desligamento(s) S-2299 com motivo gerador de multa rescisória FGTS (40%/20%) — conferir geração de guia rescisória no FGTS Digital.`,
    );
  }

  const qtdDivergenciasFolha = listaFolha.reduce(
    (acc, t) => acc + t.conferencias.filter((c) => c.status === 'divergente').length,
    0,
  );
  if (qtdDivergenciasFolha > 0) {
    avisos.push(`${qtdDivergenciasFolha} conferência(s) com status DIVERGENTE na folha da competência.`);
  }

  // 8) Prontidão geral
  let prontidao: EspelhoGuias['prontidao'];
  let motivoProntidao: string;
  const parcial = !individuaisCp.length || !itensInss.length || !listaFolha.length ||
    (!eh13 && (!individuaisIr.length || !s5012.length || !fgtsIndividual.fontes.length || !fgtsDisponivel)) ||
    listaFolha.some(t => t.conferencias.some(c => c.status === 'incompleto'));
  avisos.push('Os prazos de recolhimento são estimativas. Confirme feriados, expediente bancário e vencimento da guia oficial.');
  if (parcial) avisos.push('Há dados incompletos ou totalizadores sem par para comparação. Confira a incidência aplicável.');

  if (reabertaS1298) {
    prontidao = 'bloqueada';
    motivoProntidao = 'Competência reaberta (S-1298) sem novo fechamento S-1299.';
  } else if (!fechadaS1299) {
    prontidao = 'bloqueada';
    motivoProntidao = 'Competência sem evento de fechamento S-1299 nos arquivos importados.';
  } else if (!dctfwebDisponivel && !fgtsDisponivel) {
    prontidao = 'bloqueada';
    motivoProntidao = 'Fechamento S-1299 presente, mas nenhum totalizador consolidado (S-5011/S-5012/S-5013) foi importado.';
  } else if (
    temDivergenciaCritica ||
    qtdDivergenciasFolha > 0 ||
    !s5011.length ||
    parcial ||
    desligamentosComMulta > 0
  ) {
    prontidao = 'atencao';
    const razoes: string[] = [];
    if (temDivergenciaCritica) razoes.push('diferença entre totalizadores consolidados e individuais');
    if (qtdDivergenciasFolha > 0) razoes.push(`${qtdDivergenciasFolha} divergência(s) na folha`);
    if (!s5011.length) razoes.push('S-5011 ausente');
    if (parcial) razoes.push('dados incompletos ou totalizadores sem par');
    if (desligamentosComMulta > 0) razoes.push(`${desligamentosComMulta} rescisão(ões) com multa FGTS`);
    motivoProntidao = `Requer conferência antes da emissão: ${razoes.join('; ')}.`;
  } else {
    prontidao = 'pronta';
    motivoProntidao = 'Competência fechada com totalizadores conferidos no escopo desta apuração.';
  }

  // Sem o evento, o total é desconhecido: null, nunca zero (a tela e a IA leriam "nada a pagar").
  return {
    empresa: empChave,
    competencia: comp,
    prontidao,
    motivoProntidao,
    fechadaS1299,
    reabertaS1298,
    dctfweb: {
      disponivel: dctfwebDisponivel,
      totalInssS5011: s5011.length ? totalInssS5011 : null,
      totalSeguradosS5011: s5011.length ? totalSeguradosS5011 : null,
      totalPatronalS5011: s5011.length ? totalPatronalS5011 : null,
      totalTerceirosS5011: s5011.length ? totalTerceirosS5011 : null,
      totalIrrfS5012: s5012.length ? totalIrrfS5012 : null,
      totalEsperadoDarf: dctfwebDisponivel ? totalEsperadoDarf : null,
      somaS5001: individuaisCp.length ? somaS5001 : null,
      somaInssCalc,
      somaS5002: individuaisIr.length ? somaS5002 : null,
      somaIrrfRetido,
      itensInss,
      itensIrrf,
      vencimento: vencs.dctfweb,
    },
    fgtsDigital: {
      disponivel: fgtsDisponivel,
      totalS5013: fgtsDisponivel ? totalS5013 : null,
      baseS5013: fgtsDisponivel ? baseS5013 : null,
      somaS5003: individuaisFgts.length ? somaS5003 : null,
      somaFgtsCalc,
      desligamentosComMulta,
      vencimento: vencs.fgtsDigital,
    },
    prazos,
    avisos,
    avisoLegal: AVISO_LEGAL_PADRAO,
  };
}
