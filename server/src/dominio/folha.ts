/**
 * Monta a folha de uma competência a partir dos eventos ativos:
 * demonstrativos (S-1200 e verbas do S-2299), pagamentos (S-1210),
 * totalizadores (S-5001/S-5003) e conferências determinísticas.
 */
import {
  arred,
  basePorIncidencia,
  calcularFgts,
  calcularInss,
  calcularIrrf,
  comparar,
  competenciaSeguinte,
  type Comparacao,
  liquido,
  type Resultado,
  cent,
  somar,
  totalPorTipo,
  ultimoDiaMes,
  type TipoIrrf,
} from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Pendencia, RefXml, Val } from '../compartilhado/tipos.js';
import { descrever, COD_CATEG, ehEmpregado, TP_PGTO } from '../esocial/catalogo.js';
import { desc, sel, txt, um, type Ctx } from '../xml/arvore.js';
import {
  afastamentos,
  cadastro,
  contrato,
  desligamento,
  descricaoAfastamento,
  type Contrato,
  type InfoRubrica,
  rubrica,
  vinculoDe,
} from './cadastros.js';
import { type Dados, type EvCarregado, juntarMotivos, num, va, vc, vx } from './dados.js';

export interface ItemRem {
  codRubr: string;
  ideTabRubr: string;
  rub: InfoRubrica;
  qtd: Val;
  fator: Val;
  valor: Val;
  vNum: number | null;
  estab?: string;
  lotacao?: string;
  matricula?: string;
  perRef?: string;
}

export interface Demonstrativo {
  ideDmDev: string;
  origem: 'S-1200' | 'S-2299' | 'S-2399';
  codCateg: Val;
  categ?: string;
  ev: EvCarregado;
  itens: ItemRem[];
  proventos: Val;
  descontos: Val;
  informativas: Val;
  liquido: Val;
  liquidoNum: number | null;
  pagamento?: Pagamento;
  pago: Val;
  dtPgto: Val;
  conferenciaLiquido: Conferencia;
}

export interface Pagamento {
  dtPgto: Val;
  tpPgto: string;
  perRef: string;
  ideDmDev: string;
  vrLiq: Val;
  vNum: number | null;
  ev: EvCarregado;
}

export interface Conferencia {
  id: string;
  titulo: string;
  calculado: Val;
  referencias: Array<{ rotulo: string; val: Val }>;
  status: Comparacao['status'] | 'nao_aplicavel';
  diferenca: Val | null;
  obs?: string;
}

export interface TrabalhadorFolha {
  cpf: string;
  matricula?: string;
  nome: Val;
  cpfVal: Val;
  matriculaVal: Val;
  contrato: Contrato;
  categoria: string;
  situacao: Val;
  estab?: string;
  lotacao?: string;
  dms: Demonstrativo[];
  proventos: Val;
  descontos: Val;
  liquido: Val;
  pago: Val;
  bases: Record<string, Val>;
  conferencias: Conferencia[];
  pendencias: Pendencia[];
  dependentes: Val;
  eventosS1200: EvCarregado[];
}

// ------------------------------------------------------------------ demonstrativos
function itemDe(d: Dados, ev: EvCarregado, it: Ctx, per: string, extra: Partial<ItemRem>): ItemRem {
  const codRubr = txt(it, 'codRubr') ?? '';
  const ideTabRubr = txt(it, 'ideTabRubr') ?? '';
  const valor = vx(ev, um(it, 'vrRubr'), 'moeda');
  return {
    codRubr,
    ideTabRubr,
    rub: rubrica(d, codRubr, ideTabRubr, per),
    qtd: vx(ev, um(it, 'qtdRubr'), 'quantidade', 'Quantidade não informada'),
    fator: vx(ev, um(it, 'fatorRubr'), 'numero', 'Fator não informado'),
    valor,
    vNum: num(valor),
    ...extra,
  };
}

function coletarItens(d: Dados, ev: EvCarregado, dm: Ctx, per: string, tagItem: string, grupoPerApur: string, grupoPerAnt: string): ItemRem[] {
  const itens: ItemRem[] = [];
  for (const est of sel(dm, 'infoPerApur/ideEstabLot')) {
    const estab = txt(est, 'nrInsc');
    const lotacao = txt(est, 'codLotacao');
    if (grupoPerApur) {
      for (const rp of sel(est, grupoPerApur)) {
        const matricula = txt(rp, 'matricula');
        for (const it of sel(rp, tagItem)) itens.push(itemDe(d, ev, it, per, { estab, lotacao, matricula }));
      }
    } else {
      for (const it of sel(est, tagItem)) itens.push(itemDe(d, ev, it, per, { estab, lotacao }));
    }
  }
  for (const periodo of desc(dm, 'idePeriodo')) {
    const perRef = txt(periodo, 'perRef');
    for (const est of sel(periodo, 'ideEstabLot')) {
      const estab = txt(est, 'nrInsc');
      const lotacao = txt(est, 'codLotacao');
      const grupos = grupoPerAnt ? sel(est, grupoPerAnt) : [est];
      for (const rp of grupos) {
        const matricula = txt(rp, 'matricula');
        for (const it of sel(rp, tagItem)) itens.push(itemDe(d, ev, it, per, { estab, lotacao, matricula, perRef }));
      }
    }
  }
  return itens;
}

function pagamentosDeEventos(evs: EvCarregado[]): Pagamento[] {
  const r: Pagamento[] = [];
  for (const ev of evs) {
    for (const ip of sel(ev.raiz, 'ideBenef/infoPgto')) {
      const vrLiq = vx(ev, um(ip, 'vrLiq'), 'moeda');
      r.push({
        dtPgto: vx(ev, um(ip, 'dtPgto'), 'data'),
        tpPgto: txt(ip, 'tpPgto') ?? '',
        perRef: txt(ip, 'perRef') ?? '',
        ideDmDev: txt(ip, 'ideDmDev') ?? '',
        vrLiq,
        vNum: num(vrLiq),
        ev,
      });
    }
  }
  return r;
}

export function pagamentos(d: Dados, cpf: string): Pagamento[] {
  return pagamentosDeEventos(d.doTrabalhador('S-1210', cpf));
}

function agruparPorCpf(evs: EvCarregado[]): Map<string, EvCarregado[]> {
  const mapa = new Map<string, EvCarregado[]>();
  for (const e of evs) {
    if (!e.cpf) continue;
    let l = mapa.get(e.cpf);
    if (!l) mapa.set(e.cpf, (l = []));
    l.push(e);
  }
  return mapa;
}

function montarDm(
  d: Dados,
  tab: Tabelas,
  ev: EvCarregado,
  dm: Ctx,
  origem: Demonstrativo['origem'],
  per: string,
  pgtos: Pagamento[],
  categPadrao?: string,
): Demonstrativo {
  const ideDmDev = txt(dm, 'ideDmDev') ?? '';
  const itens =
    origem === 'S-1200'
      ? coletarItens(d, ev, dm, per, 'itensRemun', 'remunPerApur', 'remunPerAnt')
      : coletarItens(d, ev, dm, per, 'detVerbas', '', '');
  const codCategCtx = um(dm, 'codCateg');
  const codCateg = codCategCtx ? vx(ev, codCategCtx, 'texto') : categPadrao ? { v: categPadrao, o: 'xml' as const, f: 'texto' as const } : va('Categoria não informada', 'texto');
  const base = itens.map((i) => ({ valor: i.vNum, tpRubr: i.rub.tp }));
  const p = totalPorTipo(base, '1');
  const dsc = totalPorTipo(base, '2');
  const inf = totalPorTipo(base, '3');
  const liq = liquido(p, dsc);
  const tpPgtoEsperado = origem === 'S-1200' ? '1' : origem === 'S-2299' ? '2' : '3';
  const candidatos = pgtos.filter((x) => x.ideDmDev === ideDmDev && x.perRef === per);
  const compativeis = candidatos.filter((x) => x.tpPgto === tpPgtoEsperado);
  // Não escolher arbitrariamente entre dois pagamentos do mesmo demonstrativo.
  const pagamento = compativeis.length === 1 ? compativeis[0] : undefined;
  const pago = pagamento?.vrLiq ?? va(
    compativeis.length > 1
      ? `Há ${compativeis.length} pagamentos no S-1210 para o demonstrativo ${ideDmDev}: confira qual vale`
      : `S-1210 com o pagamento do demonstrativo ${ideDmDev} não encontrado`,
    'moeda',
  );
  const cmp = comparar(liq.valor, pagamento?.vNum ?? null, tab.tolerancia, !!liq.ref.incompleto);
  return {
    ideDmDev,
    origem,
    codCateg,
    categ: codCateg.v as string | undefined,
    ev,
    itens,
    proventos: vc(p.valor, p.ref, 'moeda'),
    descontos: vc(dsc.valor, dsc.ref, 'moeda'),
    informativas: vc(inf.valor, inf.ref, 'moeda'),
    liquido: vc(liq.valor, liq.ref, 'moeda'),
    liquidoNum: liq.valor,
    pagamento,
    pago,
    dtPgto: pagamento?.dtPgto ?? va('Data de pagamento não encontrada (S-1210)', 'data'),
    conferenciaLiquido: {
      id: `liquido:${ideDmDev}`,
      titulo: `Líquido do demonstrativo ${ideDmDev}`,
      calculado: vc(liq.valor, liq.ref, 'moeda'),
      referencias: [{ rotulo: `Líquido pago (S-1210, ${descrever(TP_PGTO, pagamento?.tpPgto)})`, val: pago }],
      status: cmp.status,
      diferenca: cmp.diferenca === null ? null : vc(cmp.diferenca, { regra: 'DIFERENCA', versao: '1', formula: 'Valor informado no XML − valor calculado' }, 'moeda'),
    },
  };
}

// ------------------------------------------------------------------ totalizadores
/** Sem base conhecida não há tributo a mostrar: o resultado fica sem valor, nunca 0,00. */
function exigirBase(r: Resultado, base: Resultado): Resultado {
  return base.valor == null ? { valor: null, ref: { ...r.ref, parametros: undefined, memoria: undefined } } : r;
}

const TP_VALOR_5001_SEGURADO = new Set(['11', '12', '13', '14', '19']);
export const fgtsCompensatorio = (tp?: string) => !!tp && /^(?:4[1-9]|50)$/.test(tp);

export function bases5001(evs: EvCarregado[], ind13: string) {
  let total = 0;
  const fontes: RefXml[] = [];
  for (const ev of evs) {
    for (const b of desc(ev.raiz, 'infoBaseCS')) {
      if (txt(b, 'ind13') !== ind13) continue;
      const tpValor = txt(b, 'tpValor') ?? '';
      if (!TP_VALOR_5001_SEGURADO.has(tpValor)) continue;
      total += cent(Number(txt(b, 'valor') ?? 0));
      fontes.push({ tipoEvento: ev.tipo, eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${b.caminho}/valor` });
    }
  }
  return { valor: total / 100, fontes };
}

export function somaFgts5003(evs: EvCarregado[], campo: 'remFGTS' | 'dpsFGTS') {
  let total = 0;
  const fontes: RefXml[] = [];
  for (const ev of evs) {
    const grupos = [...desc(ev.raiz, 'basePerApur'), ...desc(ev.raiz, 'basePerAntE')];
    if (!grupos.length) {
      const avulso = somaCampo([ev], campo);
      total += cent(avulso.valor);
      fontes.push(...avulso.fontes);
    }
    for (const grupo of grupos) {
      const tpValor = txt(grupo, 'tpValorE') ?? txt(grupo, 'tpValor');
      if (fgtsCompensatorio(tpValor)) continue;
      const c = um(grupo, campo + 'E') ?? um(grupo, campo);
      if (c?.no.t === undefined) continue;
      total += cent(Number(c.no.t));
      fontes.push({ tipoEvento: ev.tipo, eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: c.caminho });
    }
  }
  return { valor: total / 100, fontes };
}

function somaCampo(evs: EvCarregado[], nome: string) {
  let total = 0;
  const fontes: RefXml[] = [];
  for (const ev of evs) {
    for (const c of desc(ev.raiz, nome)) {
      total += cent(Number(c.no.t ?? 0));
      fontes.push({ tipoEvento: ev.tipo, eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: c.caminho });
    }
  }
  return { valor: total / 100, fontes };
}

/** Valor somado de campos do XML (origem XML com várias fontes). */
function vxSoma(soma: { valor: number; fontes: RefXml[] }, descricao: string, obsAusente: string): Val {
  if (!soma.fontes.length) return va(obsAusente, 'moeda');
  if (soma.fontes.length === 1) return { v: soma.valor, o: 'xml', f: 'moeda', x: soma.fontes[0] };
  return {
    v: soma.valor,
    o: 'calculado',
    f: 'moeda',
    c: { regra: 'SOMA_XML', versao: '1', formula: `Soma de ${soma.fontes.length} valores do XML: ${descricao}`, fontes: soma.fontes },
  };
}

// ------------------------------------------------------------------ conferências
function conferir(
  id: string,
  titulo: string,
  calc: Resultado,
  refs: Array<{ rotulo: string; val: Val }>,
  tolerancia: number,
): Conferencia {
  const calculado = vc(calc.valor, calc.ref, 'moeda');
  // O totalizador oficial e o desconto efetivo são conferências diferentes.
  // Havendo discordância, mostrar primeiro a referência com a maior diferença.
  const presentes = refs.filter(r => num(r.val) != null);
  const distancia = (r: typeof refs[number]) => Math.abs((num(r.val) ?? 0) - (calc.valor ?? 0));
  const principal = presentes.sort((a,b) => distancia(b) - distancia(a))[0];
  const cmp = comparar(calc.valor, principal ? num(principal.val) : null, tolerancia, !!calc.ref.incompleto?.length);
  return {
    id,
    titulo,
    calculado,
    referencias: principal ? [principal, ...refs.filter(r => r !== principal)] : refs,
    status: cmp.status,
    diferenca:
      cmp.diferenca === null
        ? null
        : vc(cmp.diferenca, { regra: 'DIFERENCA', versao: '1', formula: `${principal?.rotulo} − valor calculado` }, 'moeda'),
  };
}

/**
 * Valor retido (INSS ou IRRF) pelas rubricas: descontos somam e proventos subtraem;
 * rubricas informativas (tpRubr 3 e 4) não entram — mesmo critério do vrDescSeg (S-5001).
 */
export function vxRubricas(itens: ItemRem[], codigos: string[], campo: 'cp' | 'ir' | 'fgts', rotulo: string): Val {
  const comInc = itens.filter((i) => i.rub[campo] && codigos.includes(i.rub[campo]!));
  const sel2 = comInc.filter((i) => i.rub.tp !== '3' && i.rub.tp !== '4');
  const informativas = comInc.length - sel2.length;
  if (!sel2.length) return va(`Nenhuma rubrica de desconto com incidência ${codigos.join('/')} (${rotulo})`, 'moeda');
  if (sel2.some((i) => i.vNum == null)) return va(`Rubrica sem valor entre as de incidência ${codigos.join('/')} (${rotulo})`, 'moeda');
  if (sel2.length === 1 && sel2[0].rub.tp !== '1' && !informativas) return sel2[0].valor;
  return {
    v: sel2.reduce((s, i) => s + (i.rub.tp === '1' ? -1 : 1) * cent(i.vNum!), 0) / 100,
    o: 'calculado',
    f: 'moeda',
    c: {
      regra: 'SOMA_RUBRICAS',
      versao: '2',
      formula: `Σ descontos − Σ proventos das rubricas com incidência ${codigos.join('/')} (${rotulo}); rubricas informativas (tipos 3 e 4) não entram`,
      parametros: informativas ? { rubricasInformativasIgnoradas: informativas } : undefined,
      fontes: sel2.map((i) => i.valor.x!).filter(Boolean),
    },
  };
}

// ------------------------------------------------------------------ situação
function situacaoNaCompetencia(d: Dados, cpf: string, matricula: string | undefined, per: string, dtAdm?: string): Val {
  const fimMes = ultimoDiaMes(per);
  const iniMes = `${per}-01`;
  const deslig = desligamento(d, cpf, matricula);
  // término anterior à admissão atual pertence a outro vínculo
  const dtDeslig = deslig?.dataRef && !(dtAdm && deslig.dataRef < dtAdm) ? deslig.dataRef : undefined;
  const afs = afastamentos(d, cpf, matricula).filter((a) => (a.ini ?? '') <= fimMes && (!a.fim || a.fim >= iniMes));
  let texto = 'Ativo';
  if (dtDeslig && dtDeslig <= fimMes) texto = dtDeslig >= iniMes ? `Desligado em ${dtBr(dtDeslig)}` : `Desligado (${dtBr(dtDeslig)})`;
  else if (afs.length) {
    const a = afs[afs.length - 1];
    texto = `Afastado: ${descricaoAfastamento(a.codMot)} (${dtBr(a.ini)}${a.fim ? ` a ${dtBr(a.fim)}` : ', sem término informado'})`;
  } else if (dtAdm && dtAdm >= iniMes && dtAdm <= fimMes) texto = `Admitido em ${dtBr(dtAdm)}`;
  const fontes: RefXml[] = [];
  if (deslig && dtDeslig) fontes.push({ tipoEvento: deslig.tipo, eventoId: deslig.eventoId, recibo: deslig.recibo, arquivo: deslig.arquivo, campo: 'dtDeslig' });
  for (const a of afs) if (a.evIni) fontes.push({ tipoEvento: 'S-2230', eventoId: a.evIni.eventoId, recibo: a.evIni.recibo, arquivo: a.evIni.arquivo, campo: a.ctxIni?.caminho ?? '' });
  return vc(texto, {
    regra: 'SITUACAO_COMPETENCIA',
    versao: '1',
    formula: 'Desligamento (S-2299/S-2399) até o fim da competência; senão afastamento (S-2230) no período; senão admissão no mês; senão ativo',
    parametros: { competencia: per },
    fontes,
    incompleto: vinculoDe(d, cpf, matricula) ? undefined : ['Vínculo (S-2200/S-2300) não importado'],
  }, 'texto');
}

export function dtBr(s?: string | null) {
  if (!s) return '';
  const [a, m, dd] = s.slice(0, 10).split('-');
  return dd ? `${dd}/${m}/${a}` : `${m}/${a}`;
}

// ------------------------------------------------------------------ FGTS
/** Aprendiz (2%) e empregado (8%) no mesmo mês: cada categoria com a sua alíquota. */
function fgtsPorCategoria(dms: Demonstrativo[], categoria: string, indApuracao: string, per: string, tab: Tabelas, baseTotal: Resultado): Resultado {
  const grupos = new Map<string, ItemRem[]>();
  for (const dm of dms) {
    const c = dm.categ || categoria;
    grupos.set(c, [...(grupos.get(c) ?? []), ...dm.itens]);
  }
  if (grupos.size <= 1) return exigirBase(calcularFgts(baseTotal.valor ?? 0, categoria, per, tab), baseTotal);
  const partes = [...grupos].map(([c, itens]) => {
    const base = basePorIncidencia(
      itens.map((i) => ({ valor: i.vNum, tpRubr: i.rub.tp, codInc: i.rub.fgts })),
      indApuracao === '2' ? ['12'] : ['11', '12', '21'], 'base do FGTS', 'BASE_FGTS_RUBRICAS',
    );
    return { c, r: exigirBase(calcularFgts(base.valor ?? 0, c, per, tab), base), base: base.valor };
  });
  const incompleto = [...new Set(partes.flatMap((p) => p.r.ref.incompleto ?? []))];
  return {
    valor: partes.some((p) => p.r.valor == null) ? null : somar(partes.map((p) => p.r.valor)),
    ref: {
      ...partes[0].r.ref,
      formula: 'Σ por categoria: base do FGTS × alíquota da categoria (truncado em centavos)',
      parametros: { categorias: partes.length },
      memoria: partes.map((p) => ({ descricao: `Categoria ${p.c || 'não informada'}: base ${fmt(p.base)}`, valor: p.r.valor })),
      incompleto: incompleto.length ? incompleto : undefined,
    },
  };
}

// ------------------------------------------------------------------ folha
export interface FiltroFolha {
  cpfs?: string[];
  incluirRescisoes?: boolean;
}

export function montarFolha(d: Dados, tab: Tabelas, per: string, indApuracao = '1', filtro: FiltroFolha = {}): TrabalhadorFolha[] {
  const incluirResc = filtro.incluirRescisoes !== false && indApuracao === '1';
  const s1200 = d.doPeriodo('S-1200', per, indApuracao);
  const s2299 = incluirResc ? d.todos('S-2299').filter((e) => (e.dataRef ?? '').slice(0, 7) === per) : [];
  const s2399 = incluirResc ? d.todos('S-2399').filter((e) => (e.dataRef ?? '').slice(0, 7) === per) : [];
  const cpfs = new Set<string>([...s1200, ...s2299, ...s2399].map((e) => e.cpf!).filter(Boolean));
  const resultado: TrabalhadorFolha[] = [];
  const fimMes = per.length === 7 ? ultimoDiaMes(per) : `${per}-12-31`;

  // Pré-indexação por CPF (O(N) em vez de O(N²))
  const s1200PorCpf = agruparPorCpf(s1200);
  const rescPorCpf = agruparPorCpf([...s2299, ...s2399]);
  const s5001PorCpf = agruparPorCpf(d.doPeriodo('S-5001', per, indApuracao));
  const s5003PorCpf = agruparPorCpf(d.doPeriodo('S-5003', per));
  const usarMapaGlobal = !filtro.cpfs?.length || filtro.cpfs.length > 5;
  const s1210PorCpf = usarMapaGlobal ? d.memo('folha:s1210PorCpf', () => agruparPorCpf(d.todos('S-1210'))) : null;
  const s5002PorCpf = usarMapaGlobal ? d.memo('folha:s5002PorCpf', () => agruparPorCpf(d.todos('S-5002'))) : null;
  const seguinte = per.length === 7 ? competenciaSeguinte(per) : undefined;
  const temS1210Seguinte = !!seguinte && d.doPeriodo('S-1210', seguinte).length > 0;

  for (const cpf of cpfs) {
    if (filtro.cpfs?.length && !filtro.cpfs.includes(cpf)) continue;
    const pgtos = pagamentosDeEventos(s1210PorCpf ? (s1210PorCpf.get(cpf) ?? []) : d.doTrabalhador('S-1210', cpf));
    const pend: Pendencia[] = [];
    const dms: Demonstrativo[] = [];
    const evs1200 = s1200PorCpf.get(cpf) ?? [];
    for (const ev of evs1200) {
      for (const dm of sel(ev.raiz, 'dmDev')) dms.push(montarDm(d, tab, ev, dm, 'S-1200', per, pgtos));
    }
    const evsResc = rescPorCpf.get(cpf) ?? [];
    for (const ev of evsResc) {
      const grupo = ev.tipo === 'S-2299' ? 'infoDeslig/verbasResc/dmDev' : 'infoTSVTermino/verbasResc/dmDev';
      const categ = ev.tipo === 'S-2299' ? contrato(d, cpf, ev.matricula, ev.dataRef ?? fimMes).codCateg.v as string | undefined : txt(ev.raiz, 'ideTrabSemVinculo/codCateg');
      for (const dm of sel(ev.raiz, grupo)) dms.push(montarDm(d, tab, ev, dm, ev.tipo as 'S-2299' | 'S-2399', per, pgtos, categ));
    }
    const matricula = dms.flatMap((x) => x.itens).find((i) => i.matricula)?.matricula ?? evs1200[0]?.matricula ?? evsResc.find((e) => e.tipo === 'S-2299')?.matricula;
    const infoComplem = evs1200[0] ? um(evs1200[0].raiz, 'ideTrabalhador/infoComplem/nmTrab') : undefined;
    const cad = cadastro(d, cpf, fimMes, evs1200[0] ? { ev: evs1200[0], c: infoComplem } : undefined);
    const ctr = contrato(d, cpf, matricula, fimMes);
    const categoria = (dms[0]?.categ ?? (ctr.codCateg.v as string | undefined)) ?? '';
    const primeiroEv = evs1200[0] ?? dms[0]?.ev;

    // totais do trabalhador
    const todosItens = dms.flatMap((x) => x.itens);
    const base = todosItens.map((i) => ({ valor: i.vNum, tpRubr: i.rub.tp }));
    const tp = totalPorTipo(base, '1');
    const td = totalPorTipo(base, '2');
    const tl = liquido(tp, td);
    const pagos = dms.map((x) => x.pagamento).filter(Boolean) as Pagamento[];
    const pagoTotal: Val = pagos.length === 0
      ? va('Nenhum pagamento (S-1210) encontrado para os demonstrativos', 'moeda')
      : pagos.length === 1
        ? pagos[0].vrLiq
        : { v: somar(pagos.map((p) => p.vNum)), o: 'calculado', f: 'moeda', c: { regra: 'SOMA_XML', versao: '1', formula: 'Σ vrLiq dos pagamentos (S-1210) dos demonstrativos', fontes: pagos.map((p) => p.vrLiq.x!).filter(Boolean) } };

    // rubricas sem S-1010
    const semTabela = [...new Set(todosItens.filter((i) => !i.rub.encontrada).map((i) => i.codRubr))];
    if (semTabela.length) {
      pend.push({ nivel: 'alerta', categoria: 'ausente', mensagem: `Rubrica(s) sem S-1010 importado: ${semTabela.join(', ')} — tipo e incidências desconhecidos.`, cpf, competencia: per });
    }
    if (!vinculoDe(d, cpf, matricula)) {
      pend.push({
        nivel: ehEmpregado(categoria) ? 'alerta' : 'info',
        categoria: 'evento_ausente',
        mensagem: `Vínculo do trabalhador (S-2200/S-2300) não consta nos arquivos importados${ehEmpregado(categoria) ? '' : ' (categoria sem vínculo pode não exigir S-2300)'}.`,
        cpf,
        competencia: per,
      });
    }
    for (const dm of dms) {
      if (!dm.pagamento) {
        // a folha mensal costuma ser paga (e informada no S-1210) no mês seguinte
        const tp = dm.origem === 'S-1200' ? '1' : dm.origem === 'S-2299' ? '2' : '3';
        const repetidos = pgtos.filter((x) => x.ideDmDev === dm.ideDmDev && x.perRef === per && x.tpPgto === tp).length;
        if (repetidos > 1) {
          pend.push({ nivel: 'alerta', categoria: 'divergencia', mensagem: `Há ${repetidos} pagamentos no S-1210 para o demonstrativo ${dm.ideDmDev} (${dm.origem}): confira qual vale.`, cpf, competencia: per, eventoId: dm.ev.eventoId });
          continue;
        }
        const mensagem =
          dm.origem === 'S-1200' && seguinte && !temS1210Seguinte
            ? `Pagamento (S-1210) do demonstrativo ${dm.ideDmDev} não encontrado. A folha de ${compBr(per)} normalmente é paga e informada no S-1210 de ${compBr(seguinte)}, que ainda não foi importado.`
            : `Pagamento (S-1210) do demonstrativo ${dm.ideDmDev} (${dm.origem}) não encontrado.`;
        pend.push({ nivel: dm.origem === 'S-1200' && !temS1210Seguinte ? 'info' : 'alerta', categoria: 'evento_ausente', mensagem, cpf, competencia: per, eventoId: dm.ev.eventoId });
      }
      if (dm.conferenciaLiquido.status === 'divergente') {
        pend.push({ nivel: 'erro', categoria: 'divergencia', mensagem: `Líquido pago (S-1210) difere do líquido calculado no demonstrativo ${dm.ideDmDev} em R$ ${fmt(num(dm.conferenciaLiquido.diferenca!))}.`, cpf, competencia: per, eventoId: dm.ev.eventoId });
      }
    }

    // ---- conferências de bases e tributos
    const conf: Conferencia[] = dms.map((x) => x.conferenciaLiquido);
    const bases: Record<string, Val> = {};
    const inc = (campo: 'cp' | 'ir' | 'fgts') => todosItens.map((i) => ({ valor: i.vNum, tpRubr: i.rub.tp, codInc: i.rub[campo] }));
    const s5001 = s5001PorCpf.get(cpf) ?? [];
    const s5003 = s5003PorCpf.get(cpf) ?? [];
    const variasCategorias = new Set(dms.map(dm => dm.categ).filter(Boolean)).size > 1;
    const infoMV = variasCategorias || [...evs1200, ...evsResc].some(e => desc(e.raiz, 'infoMV').length > 0);

    // INSS (mensal e 13º anual)
    bases.cpCalcESocial = vxSoma(somaCampo(s5001, 'vrCpSeg'), 'vrCpSeg (S-5001)', 'S-5001 não importado');
    bases.cpDescSeg = vxSoma(somaCampo(s5001, 'vrDescSeg'), 'vrDescSeg (S-5001)', 'S-5001 não importado');
    if (s5001.length === 0 && evs1200.length) {
      pend.push({ nivel: 'info', categoria: 'evento_ausente', mensagem: 'Totalizador S-5001 não consta nos arquivos importados; bases do eSocial indisponíveis.', cpf, competencia: per });
    }
    if (indApuracao === '2') {
      const base13 = basePorIncidencia(inc('cp'), ['12', '16', '22'], '13º salário', 'BASE_INSS_13');
      bases.cpRubricas = vc(base13.valor, base13.ref, 'moeda');
      bases.cp13Xml = vxSoma(bases5001(s5001, '1'), 'infoBaseCS com ind13=1 e tpValor 11 a 14 ou 19 (S-5001)', 'S-5001 (totalizador) não importado');
      bases.cpXml = bases.cp13Xml;
      bases.inssRubricas = vxRubricas(todosItens, ['32'], 'cp', 'contribuição descontada 13º');
      conf.push(conferir('base_inss13', 'Base do INSS 13º (rubricas × S-5001)', base13, [{ rotulo: 'Base 13º no S-5001', val: bases.cp13Xml }], tab.tolerancia));
      if (!ehEmpregado(categoria) || infoMV) {
        const motivo = infoMV ? 'trabalhador com múltiplos vínculos (infoMV) ou categorias' : `categoria ${categoria || 'desconhecida'} fora da regra progressiva do empregado`;
        bases.inssCalc = va(`Recálculo não aplicável: ${motivo}`, 'moeda');
        conf.push({ id: 'inss13', titulo: 'INSS sobre 13º salário', calculado: bases.inssCalc, referencias: [], status: 'nao_aplicavel', diferenca: null, obs: motivo });
      } else {
        const r13 = exigirBase(calcularInss(base13.valor ?? 0, per, tab), base13);
        if (base13.ref.incompleto) r13.ref.incompleto = [...(r13.ref.incompleto ?? []), ...base13.ref.incompleto];
        bases.inssCalc = vc(r13.valor, r13.ref, 'moeda');
        conf.push(
          conferir('inss13', 'INSS sobre 13º salário (recálculo × XML)', r13, [
            { rotulo: 'INSS calculado pelo eSocial (vrCpSeg)', val: bases.cpCalcESocial },
            { rotulo: 'INSS descontado (vrDescSeg)', val: bases.cpDescSeg },
            { rotulo: 'Rubricas de desconto (codIncCP 32)', val: bases.inssRubricas },
          ], tab.tolerancia),
        );
      }
    } else {
      const baseCP = basePorIncidencia(inc('cp'), ['11', '15', '21'], 'salário de contribuição mensal do segurado', 'BASE_INSS_RUBRICAS');
      bases.cpRubricas = vc(baseCP.valor, baseCP.ref, 'moeda');
      const b5001 = bases5001(s5001, '0');
      bases.cpXml = vxSoma(b5001, 'infoBaseCS com ind13=0 e tpValor 11 a 14 ou 19 (S-5001)', 'S-5001 (totalizador) não importado');
      bases.inssRubricas = vxRubricas(todosItens, ['31'], 'cp', 'contribuição descontada mensal');
      conf.push(conferir('base_inss', 'Base do INSS (rubricas × S-5001)', baseCP, [{ rotulo: 'Base no S-5001', val: bases.cpXml }], tab.tolerancia));
      const base13 = basePorIncidencia(inc('cp'), ['12', '16', '22'], '13º salário', 'BASE_INSS_13');
      const tem13 = (base13.valor ?? 0) > 0;
      if (!ehEmpregado(categoria) || infoMV) {
        const motivo = infoMV ? 'trabalhador com múltiplos vínculos (infoMV) ou categorias' : `categoria ${categoria || 'desconhecida'} fora da regra progressiva do empregado`;
        bases.inssCalc = va(`Recálculo não aplicável: ${motivo}`, 'moeda');
        conf.push({ id: 'inss', titulo: 'INSS do segurado', calculado: bases.inssCalc, referencias: [], status: 'nao_aplicavel', diferenca: null, obs: motivo });
      } else {
        const r = exigirBase(calcularInss(baseCP.valor ?? 0, per, tab), baseCP);
        if (baseCP.ref.incompleto) r.ref.incompleto = [...(r.ref.incompleto ?? []), ...baseCP.ref.incompleto];
        bases.inssCalc = vc(r.valor, r.ref, 'moeda');
        // Com 13º no mesmo mês (rescisão), o S-5001 soma as duas contribuições:
        // o mensal é conferido com as rubricas e o total com o S-5001.
        const refsMensal = tem13
          ? [{ rotulo: 'Rubricas de desconto (codIncCP 31)', val: bases.inssRubricas }]
          : [
              { rotulo: 'INSS calculado pelo eSocial (vrCpSeg)', val: bases.cpCalcESocial },
              { rotulo: 'INSS descontado (vrDescSeg)', val: bases.cpDescSeg },
              { rotulo: 'Rubricas de desconto (codIncCP 31)', val: bases.inssRubricas },
            ];
        conf.push(conferir('inss', 'INSS do segurado - mensal (recálculo × XML)', r, refsMensal, tab.tolerancia));
        if (tem13) {
          const r13 = calcularInss(base13.valor!, per, tab);
          if (base13.ref.incompleto?.length) r13.ref.incompleto = [...(r13.ref.incompleto ?? []), ...base13.ref.incompleto];
          bases.inss13Calc = vc(r13.valor, r13.ref, 'moeda');
          conf.push(
            conferir('inss13', 'INSS sobre 13º salário (recálculo × rubricas)', r13, [
              { rotulo: 'Rubricas de desconto (codIncCP 32)', val: vxRubricas(todosItens, ['32'], 'cp', 'contribuição descontada 13º') },
            ], tab.tolerancia),
          );
          const total: Resultado = {
            valor: r.valor == null || r13.valor == null ? null : somar([r.valor, r13.valor]),
            ref: { regra: 'INSS_MENSAL_MAIS_13', versao: '1', formula: 'INSS mensal recalculado + INSS do 13º recalculado', parametros: { mensal: r.valor, decimo: r13.valor } },
          };
          const falhas = [...(r.ref.incompleto ?? []), ...(r13.ref.incompleto ?? [])];
          if (falhas.length) total.ref.incompleto = [...new Set(falhas)];
          bases.inssTotalCalc = vc(total.valor, total.ref, 'moeda');
          conf.push(
            conferir('inss_total', 'INSS total do mês (recálculo × S-5001)', total, [
              { rotulo: 'INSS calculado pelo eSocial (vrCpSeg)', val: bases.cpCalcESocial },
              { rotulo: 'INSS descontado (vrDescSeg)', val: bases.cpDescSeg },
            ], tab.tolerancia),
          );
        }
      }
      if (tem13) {
        bases.cp13Xml = vxSoma(bases5001(s5001, '1'), 'infoBaseCS com ind13=1 e tpValor 11 a 14 ou 19 (S-5001)', 'S-5001 não importado');
        conf.push(conferir('base_inss13', 'Base do INSS 13º (rubricas × S-5001)', base13, [{ rotulo: 'Base 13º no S-5001', val: bases.cp13Xml }], tab.tolerancia));
      }
    }

    if (indApuracao === '2') bases.inss13Calc = bases.inssCalc;
    bases.inssTotalCalc ??= bases.inssCalc;
    bases.inssTotalRubricas = vxRubricas(todosItens, ['31', '32'], 'cp', 'INSS mensal e 13º');
    bases.irrfTotalRetido = vxRubricas(todosItens, ['31', '32', '33'], 'ir', 'IRRF mensal, férias e 13º');

    // FGTS (mensal e 13º anual; exclui tpValor 41 a 50 do S-5003)
    const baseF = basePorIncidencia(inc('fgts'), indApuracao === '2' ? ['12'] : ['11', '12', '21'], 'base do FGTS', 'BASE_FGTS_RUBRICAS');
    bases.fgtsBaseCalc = vc(baseF.valor, baseF.ref, 'moeda');
    bases.fgtsBaseXml = vxSoma(somaFgts5003(s5003, 'remFGTS'), 'remFGTS (S-5003)', 'S-5003 (totalizador do FGTS) não importado');
    bases.fgtsDepXml = vxSoma(somaFgts5003(s5003, 'dpsFGTS'), 'dpsFGTS (S-5003)', 'S-5003 não importado');
    const rF = fgtsPorCategoria(dms, categoria, indApuracao, per, tab, baseF);
    // base incompleta (incidências desconhecidas) torna o depósito recalculado incompleto,
    // em vez de gerar divergência falsa com o S-5003
    if (baseF.ref.incompleto?.length) rF.ref.incompleto = [...(rF.ref.incompleto ?? []), ...baseF.ref.incompleto];
    bases.fgtsCalc = vc(rF.valor, rF.ref, 'moeda');
    conf.push(conferir('base_fgts', 'Base do FGTS (rubricas × S-5003)', baseF, [{ rotulo: 'remFGTS no S-5003', val: bases.fgtsBaseXml }], tab.tolerancia));
    conf.push(conferir('fgts', 'Depósito do FGTS (recálculo × S-5003)', rF, [{ rotulo: 'dpsFGTS no S-5003', val: bases.fgtsDepXml }], tab.tolerancia));

    // IRRF: regime de caixa (dtPgto do S-1210 quando presente), com apuração em separado
    // para remuneração mensal (11/31/41/46/51), férias (13/33/43/48/53) e 13º (12/32/42/47/52).
    const irItens = inc('ir');
    const tipoPorId = new Set(dms.map(dm => dm.ideDmDev + '|' + (dm.origem === 'S-1200' ? '1' : dm.origem === 'S-2299' ? '2' : '3')));
    const evs5002 = s5002PorCpf ? (s5002PorCpf.get(cpf) ?? []) : d.doTrabalhador('S-5002', cpf);
    const dmS5002 = evs5002
      .flatMap((ev) => sel(ev.raiz, 'ideTrabalhador/dmDev').map((c) => ({ ev, c })))
      .filter(({ c }) => txt(c, 'perRef') === per && tipoPorId.has(txt(c, 'ideDmDev') + '|' + txt(c, 'tpPgto')));
    const s5002Soma = (campo: string): Val => {
      const fontes: RefXml[] = [];
      let total = 0;
      for (const { ev, c } of dmS5002) {
        for (const tot of sel(c, 'totApurMen')) {
          const alvo = um(tot, campo);
          if (alvo?.no.t === undefined) continue;
          total += cent(Number(alvo.no.t));
          fontes.push({ tipoEvento: ev.tipo, eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: alvo.caminho });
        }
      }
      return vxSoma({ valor: total / 100, fontes }, `${campo} (S-5002)`, 'S-5002 (IRRF por trabalhador) deste pagamento não importado');
    };
    const s5002Rend = dmS5002.length ? s5002Soma('vlrRendTrib') : null;
    const s5002Cr = dmS5002.length ? s5002Soma('vlrCRMen') : null;
    const s5002Rend13 = dmS5002.length ? s5002Soma('vlrRendTrib13') : null;
    const s5002Cr13 = dmS5002.length ? s5002Soma('vlrCR13Men') : null;
    if (s5002Rend && (s5002Rend.v !== null || s5002Cr?.v !== null)) {
      bases.irrfRendS5002 = s5002Rend;
      bases.irrfS5002 = s5002Cr!;
      if (s5002Rend.v !== null) {
        const rendMensalFerias = basePorIncidencia(irItens, ['11', '13'], 'rendimentos tributáveis do mês (remuneração + férias)', 'RENDIMENTOS_IRRF');
        conf.push(conferir('rend_irrf', 'Rendimentos tributáveis (rubricas × S-5002)', rendMensalFerias, [{ rotulo: 'vlrRendTrib no S-5002', val: bases.irrfRendS5002 }], tab.tolerancia));
      }
    }
    if (s5002Rend13 && (s5002Rend13.v !== null || s5002Cr13?.v !== null)) {
      bases.irrfRend13S5002 = s5002Rend13;
      bases.irrf13S5002 = s5002Cr13!;
      if (s5002Rend13.v !== null) {
        const rend13 = basePorIncidencia(irItens, ['12'], 'rendimentos tributáveis (13º salário)', 'RENDIMENTOS_IRRF');
        conf.push(conferir('rend_irrf_13', 'Rendimentos tributáveis 13º (rubricas × S-5002)', rend13, [{ rotulo: 'vlrRendTrib13 no S-5002', val: bases.irrfRend13S5002 }], tab.tolerancia));
      }
    }

    const somaDeducaoIr = (cods: string[]) => {
      let total = 0;
      for (const i of todosItens) {
        if (!i.rub.ir || !cods.includes(i.rub.ir) || i.vNum == null) continue;
        if (i.rub.tp === '3' || i.rub.tp === '4') continue;
        total += (i.rub.tp === '1' ? -1 : 1) * cent(i.vNum);
      }
      return Math.max(0, total / 100);
    };

    const compCaixaPara = (cods: string[], tipo: TipoIrrf) => {
      const envolvidos = dms.filter(dm => dm.itens.some(i => i.rub.ir && cods.includes(i.rub.ir)));
      const meses = envolvidos.map(dm => String(dm.pagamento?.dtPgto.v ?? '').slice(0, 7));
      const comp = meses.find(m => m.length === 7) ?? per;
      const motivos: string[] = [];
      if (meses.some(m => m.length !== 7)) motivos.push('IRRF estimado sem data de pagamento de todos os demonstrativos (S-1210).');
      if (new Set(meses.filter(Boolean)).size > 1) motivos.push('Pagamentos em meses distintos exigem apurações separadas por caixa.');
      if (tipo === 'mensal' && pgtos.some(p => p.perRef !== per && String(p.dtPgto.v).startsWith(comp)))
        motivos.push('Há outros pagamentos no mês de caixa. Conferir o acumulado da fonte pagadora.');
      return { comp, motivos };
    };

    const rendFerCheck = basePorIncidencia(irItens, ['13'], 'rendimentos tributáveis (férias)', 'RENDIMENTOS_IRRF');
    const retFerCheck = vxRubricas(todosItens, ['33'], 'ir', 'retenção férias');
    const temFeriasIr = (rendFerCheck.valor ?? 0) > 0 || retFerCheck.v !== null;

    const tipos: Array<{ tipo: TipoIrrf; rend: string[]; ret: string[]; prev: string[]; pens: string[]; priv: string[]; titulo: string }> = [
      { tipo: 'mensal', rend: ['11'], ret: ['31'], prev: ['41'], pens: ['51'], priv: ['46'], titulo: 'IRRF sobre remuneração mensal' },
      ...(temFeriasIr
        ? [{ tipo: 'ferias' as TipoIrrf, rend: ['13'], ret: ['33'], prev: ['43'], pens: ['53'], priv: ['48'], titulo: 'IRRF sobre férias' }]
        : []),
      { tipo: '13', rend: ['12'], ret: ['32'], prev: ['42'], pens: ['52'], priv: ['47'], titulo: 'IRRF sobre 13º salário' },
    ];

    const resIr: Partial<Record<TipoIrrf, Resultado>> = {};
    for (const t of tipos) {
      const rend = t.tipo === 'ferias' ? rendFerCheck : basePorIncidencia(irItens, t.rend, `rendimentos tributáveis (${t.tipo})`, 'RENDIMENTOS_IRRF');
      const retido = t.tipo === 'ferias' ? retFerCheck : vxRubricas(todosItens, t.ret, 'ir', `retenção ${t.tipo}`);
      if ((rend.valor ?? 0) <= 0 && retido.v === null) continue;
      const caixa = compCaixaPara([...t.rend, ...t.ret], t.tipo);
      const r = calcularIrrf(
        {
          competencia: caixa.comp,
          tipo: t.tipo,
          rendimentos: rend.valor ?? 0,
          previdenciaOficial: somaDeducaoIr(t.prev),
          pensao: somaDeducaoIr(t.pens),
          previdenciaPrivada: somaDeducaoIr(t.priv),
          dependentes: cad.dependentesIrrf,
        },
        tab,
      );
      r.ref.incompleto = [
        ...(r.ref.incompleto ?? []),
        ...(rend.ref.incompleto ?? []),
        ...caixa.motivos,
      ];
      if (!r.ref.incompleto.length) delete r.ref.incompleto;
      if (rend.valor == null) r.valor = null;
      resIr[t.tipo] = r;
      const refsIr = [{ rotulo: `Retido (codIncIRRF ${t.ret.join('/')})`, val: retido }];
      if (t.tipo === 'mensal' && !temFeriasIr) {
        refsIr.push({ rotulo: 'IRRF apurado pelo eSocial (S-5002, vlrCRMen)', val: bases.irrfS5002 ?? s5002Soma('vlrCRMen') });
      } else if (t.tipo === '13') {
        refsIr.push({ rotulo: 'IRRF 13º apurado pelo eSocial (S-5002, vlrCR13Men)', val: bases.irrf13S5002 ?? s5002Soma('vlrCR13Men') });
      }
      const sufixoTitulo =
        t.tipo === 'mensal' && !temFeriasIr
          ? '(recálculo × rubricas × S-5002)'
          : t.tipo === '13'
            ? '(recálculo × rubricas × S-5002)'
            : '(recálculo × rubricas)';
      const c = conferir(`irrf_${t.tipo}`, `${t.titulo} ${sufixoTitulo}`, r, refsIr, tab.tolerancia);
      if (c.status === 'sem_referencia' && r.valor === 0 && !r.ref.incompleto?.length) {
        c.status = 'ok';
        c.obs = 'Sem rubrica de retenção; o recálculo também resulta em imposto zero.';
      }
      conf.push(c);
      const bcIr = r.ref.parametros?.baseCalculo;
      bases[`irrf_${t.tipo}_base`] = vc(typeof bcIr === 'number' ? bcIr : null, { ...r.ref, formula: 'Base de cálculo do IRRF (ver memória)' }, 'moeda');
      bases[`irrf_${t.tipo}_calc`] = vc(r.valor, r.ref, 'moeda');
      bases[`irrf_${t.tipo}_retido`] = retido;
    }

    if (temFeriasIr && bases.irrfS5002 && bases.irrfS5002.v !== null) {
      const rMen = resIr.mensal;
      const rFer = resIr.ferias;
      const incSoma = [...(rMen?.ref.incompleto ?? []), ...(rFer?.ref.incompleto ?? [])];
      const somaIr: Resultado = {
        valor: (rMen && rMen.valor == null) || (rFer && rFer.valor == null) ? null : somar([rMen?.valor ?? 0, rFer?.valor ?? 0]),
        ref: {
          regra: 'IRRF_MENSAL_MAIS_FERIAS',
          versao: '1',
          formula: 'IRRF mensal recalculado + IRRF de férias recalculado (comparado ao vlrCRMen consolidado do S-5002)',
          parametros: { mensal: rMen?.valor ?? 0, ferias: rFer?.valor ?? 0 },
          incompleto: incSoma.length ? [...new Set(incSoma)] : undefined,
        },
      };
      conf.push(
        conferir('irrf_total_s5002', 'IRRF total do mês — remuneração + férias (recálculo × S-5002)', somaIr, [
          { rotulo: 'IRRF apurado pelo eSocial (S-5002, vlrCRMen)', val: bases.irrfS5002 },
        ], tab.tolerancia),
      );
    }

    for (const c of conf) {
      if (c.id.startsWith('liquido:')) continue;
      if (c.status === 'divergente') {
        pend.push({ nivel: 'alerta', categoria: 'divergencia', mensagem: `${c.titulo}: diferença de R$ ${fmt(num(c.diferenca ?? undefined))} entre o XML e o recálculo.`, cpf, competencia: per });
      } else if (c.status === 'incompleto') {
        pend.push({ nivel: 'info', categoria: 'calculo_incompleto', mensagem: `${c.titulo}: conferência incompleta — ${juntarMotivos(c.calculado.c?.incompleto) || 'dados insuficientes'}.`, cpf, competencia: per });
      }
    }

    const nomeTxt = typeof cad.nome.v === 'string' ? cad.nome.v : undefined;
    for (const p of pend) p.nome ??= nomeTxt;
    const caminhoCpf =
      primeiroEv?.tipo === 'S-1200'
        ? 'ideTrabalhador/cpfTrab'
        : primeiroEv?.tipo === 'S-2399'
          ? 'ideTrabSemVinculo/cpfTrab'
          : 'ideVinculo/cpfTrab';
    resultado.push({
      cpf,
      matricula,
      nome: cad.nome,
      cpfVal: primeiroEv ? vx(primeiroEv, um(primeiroEv.raiz, caminhoCpf), 'cpf') : { v: cpf, o: 'xml', f: 'cpf' },
      matriculaVal:
        matricula && primeiroEv
          ? vx(primeiroEv, desc(primeiroEv.raiz, 'matricula')[0], 'texto')
          : va('Matrícula não informada (TSVE ou categoria sem matrícula)', 'texto'),
      contrato: ctr,
      categoria,
      situacao: situacaoNaCompetencia(d, cpf, matricula, per.length === 7 ? per : `${per}-12`, ctr.dtAdm.v as string | undefined),
      estab: todosItens[0]?.estab,
      lotacao: todosItens[0]?.lotacao,
      dms,
      proventos: vc(tp.valor, tp.ref, 'moeda'),
      descontos: vc(td.valor, td.ref, 'moeda'),
      liquido: vc(tl.valor, tl.ref, 'moeda'),
      pago: pagoTotal,
      bases,
      conferencias: conf,
      pendencias: pend,
      dependentes: cad.dependentesVal,
      eventosS1200: evs1200,
    });
  }
  return resultado;
}

export const fmt = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function descricaoCategoria(c?: string) {
  return c ? descrever(COD_CATEG, c) : '';
}

export { arred };

function compBr(c: string) {
  const [a, m] = c.split('-');
  return m ? `${m}/${a}` : c;
}
