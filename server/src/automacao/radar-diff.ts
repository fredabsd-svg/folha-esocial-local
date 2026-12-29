/**
 * Radar Proativo com Diff Semântico + Briefing Diário.
 *
 * Compara o estado atual da empresa contra o snapshot anterior (`radar_snapshots`)
 * e inspeciona eventos ativos críticos para gerar alertas deduplicados (`radar_alertas`)
 * segundo 8 regras trabalhistas/previdenciárias determinísticas:
 *   1. rescisao_prazo    — S-2299/S-2399 com prazo CLT art. 477 §6º (dtDeslig + 10d)
 *   2. retificacao_valor — S-1200 retificador (ind_retif='2') com delta financeiro real
 *   3. reabertura_orfa   — S-1298 sem S-1299 posterior
 *   4. guia_alterada     — alteração em S-5011/S-5012/S-5013 vs. snapshot anterior
 *   5. exclusao          — S-3000/S-3500 ativo
 *   6. rubrica_alterada  — mutação de codIncCP/codIncIRRF/codIncFGTS em S-1010
 *   7. ferias_prazo      — S-2230 motivo 15 com prazo CLT art. 145 (dtIni - 2d)
 *   8. anomalia          — xsd_status='invalido' ou eventos sem nr_recibo
 *
 * Também gera o Briefing Diário (`briefings_diarios`), 100% determinístico/offline
 * com enriquecimento opcional por IA (sempre passando por `mascararPii`).
 */
import { arred, diasEntre, fmtMoeda, somar, somarDias } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento, DB } from '../db/armazenamento.js';
import { versoesTabela } from '../dominio/cadastros.js';
import { Dados } from '../dominio/dados.js';
import { dtBr } from '../dominio/folha.js';
import { lerIaCofre } from '../integracoes/cofre.js';
import { mascararPii } from '../integracoes/copiloto-dp.js';
import { executarChatComFerramentas } from '../integracoes/ia-provedores.js';
import { ctx, desc, txt, um, type XNode } from '../xml/arvore.js';
import { emitirSse } from './watcher-realtime.js';

export interface AlertaRadar {
  id: number;
  emp_chave: string;
  empresa_nome?: string;
  importacao_id: number | null;
  tipo: string;
  severidade: 'critico' | 'prazo' | 'alteracao' | 'info';
  titulo: string;
  detalhe: string;
  competencia: string | null;
  cpf: string | null;
  evento_id: string | null;
  prazo_em: string | null;
  delta_json: string | null;
  relatorio_id: number | null;
  rota_acao: string | null;
  status: 'novo' | 'visto' | 'resolvido' | 'silenciado';
  criado_em: string;
}

interface SnapshotRubrica {
  dsc: string;
  nat: string;
  tp: string;
  cp: string;
  ir: string;
  fgts: string;
  ini: string;
}

interface SnapshotRadar {
  criadoEm: string;
  fechamentos: Record<string, 'fechada' | 'reaberta' | 'aberta'>;
  totaisGuias: Record<string, { s5011: number; s5012: number; s5013: number }>;
  rubricas: Record<string, SnapshotRubrica>;
  contagens: {
    eventosAtivos: number;
    cpfs: number;
    s2299: number;
    s2230Ferias: number;
    exclusoes: number;
  };
  ultimos: {
    rescisoes: string[];
    ferias: string[];
    exclusoes: string[];
  };
}

interface NovoAlertaInput {
  tipo: string;
  severidade: AlertaRadar['severidade'];
  titulo: string;
  detalhe: string;
  competencia?: string | null;
  cpf?: string | null;
  eventoId?: string | null;
  prazoEm?: string | null;
  delta?: Record<string, unknown> | null;
  relatorioId?: number | null;
  rotaAcao?: string | null;
  dedupChave: string;
}

function tabelaExiste(db: DB, nome: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(nome) as { ok?: number } | undefined;
  return Boolean(row?.ok);
}

function hojeBrasiliaIso(): string {
  return new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
}

function numSeguro(s?: string | null): number {
  if (s === undefined || s === null || s === '') return 0;
  const n = Number(String(s).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function somarItensS1200(arvoreJson: string): {
  totalBruto: number;
  porRubrica: Record<string, number>;
  qtdItens: number;
} {
  try {
    const no = JSON.parse(arvoreJson) as XNode;
    const raiz = ctx(no, no.n);
    const porRubrica: Record<string, number> = {};
    const valores: number[] = [];
    for (const it of desc(raiz, 'itensRemun')) {
      const cod = txt(it, 'codRubr') ?? '?';
      const vr = numSeguro(txt(it, 'vrRubr'));
      valores.push(vr);
      porRubrica[cod] = arred((porRubrica[cod] ?? 0) + vr);
    }
    return { totalBruto: somar(valores), porRubrica, qtdItens: valores.length };
  } catch {
    return { totalBruto: 0, porRubrica: {}, qtdItens: 0 };
  }
}

function construirSnapshot(arm: Armazenamento, d: Dados): SnapshotRadar {
  const fechamentos: Record<string, 'fechada' | 'reaberta' | 'aberta'> = {};
  const totaisGuias: Record<string, { s5011: number; s5012: number; s5013: number }> = {};

  const compsSet = new Set<string>(d.competencias());
  for (const tipo of ['S-1298', 'S-1299', 'S-5011', 'S-5012', 'S-5013'] as const) {
    for (const ev of d.todos(tipo)) {
      if (ev.perApur) compsSet.add(ev.perApur);
    }
  }

  for (const comp of compsSet) {
    const ind = /^\d{4}$/.test(comp) ? '2' : '1';
    const fech = d.doPeriodo('S-1299', comp, ind);
    const reab = d.doPeriodo('S-1298', comp, ind);
    const ult = [...fech, ...reab].sort((a, b) => a.ordem.localeCompare(b.ordem)).pop();
    fechamentos[comp] = ult ? (ult.tipo === 'S-1299' ? 'fechada' : 'reaberta') : 'aberta';

    // S-5011
    const v5011: number[] = [];
    for (const ev of d.doPeriodo('S-5011', comp, ind)) {
      for (const cr of desc(ev.raiz, 'infoCRContrib')) {
        v5011.push(numSeguro(txt(cr, 'vrCR')));
      }
    }
    // S-5012
    const v5012: number[] = [];
    for (const ev of d.doPeriodo('S-5012', comp)) {
      for (const cr of desc(ev.raiz, 'infoCRContrib')) v5012.push(numSeguro(txt(cr, 'vrCR')));
      for (const cr of desc(ev.raiz, 'infoCRMen')) v5012.push(numSeguro(txt(cr, 'vrCRMen')));
      for (const cr of desc(ev.raiz, 'infoCRDia')) v5012.push(numSeguro(txt(cr, 'vrCRDia')));
    }
    // S-5013
    const dps5013: number[] = [];
    const baseVr5013: number[] = [];
    for (const ev of d.doPeriodo('S-5013', comp)) {
      for (const g of desc(ev.raiz, 'infoDpsFGTS')) {
        for (const it of desc(g, 'dpsPerApur')) {
          const s = txt(it, 'vrFGTS') ?? txt(it, 'dpsFGTS');
          if (s !== undefined) dps5013.push(numSeguro(s));
        }
      }
      for (const g of desc(ev.raiz, 'infoBaseFGTS')) {
        for (const it of desc(g, 'basePerApur')) {
          const s = txt(it, 'vrFGTS') ?? txt(it, 'dpsFGTS');
          if (s !== undefined) baseVr5013.push(numSeguro(s));
        }
      }
    }
    const tot5013 = dps5013.length ? somar(dps5013) : baseVr5013.length ? somar(baseVr5013) : 0;
    const tot5011 = somar(v5011);
    const tot5012 = somar(v5012);
    if (tot5011 > 0 || tot5012 > 0 || tot5013 > 0 || d.doPeriodo('S-5011', comp, ind).length || d.doPeriodo('S-5012', comp).length || d.doPeriodo('S-5013', comp).length) {
      totaisGuias[comp] = { s5011: tot5011, s5012: tot5012, s5013: tot5013 };
    }
  }

  // Mapa de rubricas S-1010 (versão mais recente por chave)
  const rubricas: Record<string, SnapshotRubrica> = {};
  for (const [chave, lista] of versoesTabela(d, 'S-1010').entries()) {
    if (!lista.length) continue;
    const ult = [...lista].sort((a, b) => b.ini.localeCompare(a.ini) || b.ev.ordem.localeCompare(a.ev.ordem))[0];
    const dr = um(ult.dados, 'dadosRubrica');
    rubricas[chave] = {
      dsc: txt(dr, 'dscRubr') ?? chave,
      nat: txt(dr, 'natRubr') ?? '',
      tp: txt(dr, 'tpRubr') ?? '',
      cp: txt(dr, 'codIncCP') ?? '',
      ir: txt(dr, 'codIncIRRF') ?? '',
      fgts: txt(dr, 'codIncFGTS') ?? '',
      ini: ult.ini,
    };
  }

  const contRow = arm.db
    .prepare(
      `SELECT COUNT(*) AS evs, COUNT(DISTINCT CASE WHEN cpf IS NOT NULL AND cpf != '' THEN cpf END) AS cpfs
         FROM eventos WHERE emp_chave = ? AND situacao = 'ativo'`,
    )
    .get(d.empChave) as { evs: number; cpfs: number } | undefined;

  const rescisoes = [...d.todos('S-2299'), ...d.todos('S-2399')];
  const ferias = d.todos('S-2230').filter((e) => txt(e.raiz, 'infoAfastamento/iniAfastamento/codMotAfast') === '15');
  const exclusoes = [...d.todos('S-3000'), ...d.todos('S-3500')];

  return {
    criadoEm: new Date().toISOString(),
    fechamentos,
    totaisGuias,
    rubricas,
    contagens: {
      eventosAtivos: contRow?.evs ?? 0,
      cpfs: contRow?.cpfs ?? 0,
      s2299: rescisoes.length,
      s2230Ferias: ferias.length,
      exclusoes: exclusoes.length,
    },
    ultimos: {
      rescisoes: rescisoes.slice(-15).map((e) => e.eventoId),
      ferias: ferias.slice(-15).map((e) => e.eventoId),
      exclusoes: exclusoes.slice(-15).map((e) => e.eventoId),
    },
  };
}

export function executarRadarDiff(
  arm: Armazenamento,
  empChave: string,
  importacaoId?: number | null,
  _tab?: Tabelas,
): { novosAlertas: number; alertas: AlertaRadar[] } {
  if (!tabelaExiste(arm.db, 'radar_snapshots') || !tabelaExiste(arm.db, 'radar_alertas')) {
    return { novosAlertas: 0, alertas: [] };
  }

  const d = new Dados(arm.db, empChave);
  const agoraIso = new Date().toISOString();
  const hoje = hojeBrasiliaIso();
  const impId = importacaoId ?? null;

  // Último snapshot para diff semântico
  const snapAnteriorRow = arm.db
    .prepare(`SELECT resumo_json FROM radar_snapshots WHERE emp_chave = ? ORDER BY id DESC LIMIT 1`)
    .get(empChave) as { resumo_json: string } | undefined;

  let snapAnterior: SnapshotRadar | null = null;
  if (snapAnteriorRow?.resumo_json) {
    try {
      snapAnterior = JSON.parse(snapAnteriorRow.resumo_json) as SnapshotRadar;
    } catch {
      snapAnterior = null;
    }
  }

  const snapAtual = construirSnapshot(arm, d);
  const compsOrdenadas = d.competencias();
  const ultimaComp = compsOrdenadas[0] ?? null;
  const candidatos: NovoAlertaInput[] = [];

  // Regra 1: rescisao_prazo (S-2299 / S-2399 com prazo_em = dtDeslig + 10d)
  for (const ev of [...d.todos('S-2299'), ...d.todos('S-2399')]) {
    const dtDeslig =
      ev.tipo === 'S-2299'
        ? txt(ev.raiz, 'infoDeslig/dtDeslig') ?? ev.dataRef
        : txt(ev.raiz, 'infoTSVTermino/dtTerm') ?? ev.dataRef;
    if (!dtDeslig || !/^\d{4}-\d{2}-\d{2}/.test(dtDeslig)) continue;
    const dataIso = dtDeslig.slice(0, 10);
    const prazoEm = somarDias(dataIso, 10);
    const diasRest = diasEntre(hoje, prazoEm);
    const compEv = dataIso.slice(0, 7);
    const veioNestaImp = impId !== null && ev.importacaoId === impId;
    const relevante = veioNestaImp || diasRest >= -45 || (ultimaComp !== null && compEv === ultimaComp);
    if (!relevante) continue;

    const statusPrazo =
      diasRest < 0
        ? `VENCIDO há ${Math.abs(diasRest)} dia(s)`
        : diasRest === 0
          ? 'VENCE HOJE'
          : `vence em ${diasRest} dia(s)`;

    candidatos.push({
      tipo: 'rescisao_prazo',
      severidade: 'prazo',
      titulo: `Prazo rescisório (${ev.tipo}) — ${statusPrazo}`,
      detalhe: `Desligamento em ${dtBr(dataIso)} (${ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId}). Prazo legal de pagamento (CLT art. 477 §6º): ${dtBr(prazoEm)}.`,
      competencia: compEv,
      cpf: ev.cpf ?? null,
      eventoId: ev.eventoId,
      prazoEm,
      delta: { dtDeslig: dataIso, prazoEm, diasRestantes: diasRest, tipoEvento: ev.tipo },
      rotaAcao: '#/relatorios/rescisao',
      dedupChave: `rescisao_prazo:${empChave}:${ev.eventoId}`,
    });
  }

  // Regra 2: retificacao_valor (S-1200 com ind_retif='2' + delta financeiro real vs evento anterior)
  const retifs = arm.db
    .prepare(
      `SELECT id, evento_id, cpf, per_apur, nr_recibo_retificado, arvore_json, primeira_importacao_id
         FROM eventos
        WHERE emp_chave = ? AND tipo = 'S-1200' AND situacao = 'ativo' AND ind_retif = '2'
        ORDER BY id DESC LIMIT 100`,
    )
    .all(empChave) as Array<{
    id: number;
    evento_id: string;
    cpf: string | null;
    per_apur: string | null;
    nr_recibo_retificado: string | null;
    arvore_json: string;
    primeira_importacao_id: number | null;
  }>;

  const stmtAnteriorPorSub = arm.db.prepare(
    `SELECT id, evento_id, arvore_json FROM eventos WHERE substituido_por = ? ORDER BY id DESC LIMIT 1`,
  );
  const stmtAnteriorPorRecibo = arm.db.prepare(
    `SELECT e.id, e.evento_id, e.arvore_json
       FROM eventos e JOIN recibos r ON r.evento_id = e.evento_id
      WHERE e.emp_chave = ? AND r.nr_recibo = ? AND e.id != ?
      ORDER BY e.id DESC LIMIT 1`,
  );

  for (const ret of retifs) {
    let ant = stmtAnteriorPorSub.get(ret.id) as { id: number; evento_id: string; arvore_json: string } | undefined;
    if (!ant && ret.nr_recibo_retificado) {
      ant = stmtAnteriorPorRecibo.get(empChave, ret.nr_recibo_retificado, ret.id) as
        | { id: number; evento_id: string; arvore_json: string }
        | undefined;
    }
    const depois = somarItensS1200(ret.arvore_json);
    const antes = ant ? somarItensS1200(ant.arvore_json) : null;
    const deltaBruto = antes ? arred(depois.totalBruto - antes.totalBruto) : null;

    const rubricasAlteradas: Array<{ codRubr: string; antes: number; depois: number; delta: number }> = [];
    if (antes) {
      const todasChaves = new Set([...Object.keys(antes.porRubrica), ...Object.keys(depois.porRubrica)]);
      for (const cod of todasChaves) {
        const va = antes.porRubrica[cod] ?? 0;
        const vd = depois.porRubrica[cod] ?? 0;
        const diff = arred(vd - va);
        if (Math.abs(diff) > 0.009) {
          rubricasAlteradas.push({ codRubr: cod, antes: va, depois: vd, delta: diff });
        }
      }
    }

    const resumoDelta =
      antes && deltaBruto !== null
        ? `Total de rubricas variou de R$ ${fmtMoeda(antes.totalBruto)} para R$ ${fmtMoeda(depois.totalBruto)} (Δ ${deltaBruto >= 0 ? '+' : ''}R$ ${fmtMoeda(deltaBruto)}; ${rubricasAlteradas.length} rubrica(s) alterada(s)).`
        : `S-1200 retificador importado (soma de rubricas R$ ${fmtMoeda(depois.totalBruto)}); evento original não consta na base local para comparação direta.`;

    candidatos.push({
      tipo: 'retificacao_valor',
      severidade: deltaBruto !== null && Math.abs(deltaBruto) >= 0.01 ? 'alteracao' : 'info',
      titulo: `Retificação S-1200 (${ret.per_apur ?? '—'})${deltaBruto !== null && Math.abs(deltaBruto) >= 0.01 ? ` · Δ ${deltaBruto >= 0 ? '+' : ''}R$ ${fmtMoeda(deltaBruto)}` : ''}`,
      detalhe: `${ret.cpf ? `CPF ${ret.cpf} — ` : ''}${resumoDelta}`,
      competencia: ret.per_apur,
      cpf: ret.cpf,
      eventoId: ret.evento_id,
      delta: {
        eventoAnteriorId: ant?.evento_id ?? null,
        totalAntes: antes?.totalBruto ?? null,
        totalDepois: depois.totalBruto,
        deltaTotal: deltaBruto,
        rubricasAlteradas: rubricasAlteradas.slice(0, 20),
      },
      rotaAcao: '#/eventos',
      dedupChave: `retificacao_valor:${empChave}:${ret.evento_id}`,
    });
  }

  // Regra 3: reabertura_orfa (S-1298 sem S-1299 posterior)
  for (const [comp, estado] of Object.entries(snapAtual.fechamentos)) {
    if (estado !== 'reaberta') continue;
    const ind = /^\d{4}$/.test(comp) ? '2' : '1';
    const reabs = d.doPeriodo('S-1298', comp, ind);
    const ultReab = reabs[reabs.length - 1];
    candidatos.push({
      tipo: 'reabertura_orfa',
      severidade: 'critico',
      titulo: `Folha reaberta sem novo fechamento (${comp})`,
      detalhe: `Existe evento S-1298 (reabertura) para a competência ${comp} sem S-1299 posterior. As guias da DCTFWeb/FGTS Digital ficam desatualizadas até novo fechamento.`,
      competencia: comp,
      eventoId: ultReab?.eventoId ?? null,
      rotaAcao: '#/painel',
      dedupChave: `reabertura_orfa:${empChave}:${comp}:${ultReab?.eventoId ?? 's1298'}`,
    });
  }

  // Regra 4: guia_alterada (mudança em S-5011 / S-5012 / S-5013 comparada ao snapshot anterior)
  if (snapAnterior) {
    for (const [comp, atual] of Object.entries(snapAtual.totaisGuias)) {
      const ant = snapAnterior.totaisGuias[comp];
      if (!ant) continue;
      const d5011 = arred(atual.s5011 - ant.s5011);
      const d5012 = arred(atual.s5012 - ant.s5012);
      const d5013 = arred(atual.s5013 - ant.s5013);
      if (Math.abs(d5011) > 0.01 || Math.abs(d5012) > 0.01 || Math.abs(d5013) > 0.01) {
        const partes: string[] = [];
        if (Math.abs(d5011) > 0.01) {
          partes.push(`INSS S-5011: R$ ${fmtMoeda(ant.s5011)} → R$ ${fmtMoeda(atual.s5011)} (${d5011 >= 0 ? '+' : ''}R$ ${fmtMoeda(d5011)})`);
        }
        if (Math.abs(d5012) > 0.01) {
          partes.push(`IRRF S-5012: R$ ${fmtMoeda(ant.s5012)} → R$ ${fmtMoeda(atual.s5012)} (${d5012 >= 0 ? '+' : ''}R$ ${fmtMoeda(d5012)})`);
        }
        if (Math.abs(d5013) > 0.01) {
          partes.push(`FGTS S-5013: R$ ${fmtMoeda(ant.s5013)} → R$ ${fmtMoeda(atual.s5013)} (${d5013 >= 0 ? '+' : ''}R$ ${fmtMoeda(d5013)})`);
        }
        candidatos.push({
          tipo: 'guia_alterada',
          severidade: 'alteracao',
          titulo: `Totalizadores de guias alterados (${comp})`,
          detalhe: `Houve alteração nos totalizadores consolidados da competência ${comp}: ${partes.join(' · ')}.`,
          competencia: comp,
          delta: {
            antes: ant,
            depois: atual,
            diferencas: { s5011: d5011, s5012: d5012, s5013: d5013 },
          },
          rotaAcao: '#/relatorios/resumo',
          dedupChave: `guia_alterada:${empChave}:${comp}:${atual.s5011.toFixed(2)}:${atual.s5012.toFixed(2)}:${atual.s5013.toFixed(2)}`,
        });
      }
    }
  }

  // Regra 5: exclusao (S-3000 / S-3500 ativo)
  for (const ev of [...d.todos('S-3000'), ...d.todos('S-3500')]) {
    const tpExcluido = txt(ev.raiz, 'infoExclusao/tpEvento') ?? 'evento';
    const nrRecExcluido = txt(ev.raiz, 'infoExclusao/nrRecEvt') ?? '';
    const perExcluido = txt(ev.raiz, 'infoExclusao/ideFolhaPagto/perApur') ?? ev.perApur ?? null;
    const cpfExcluido = txt(ev.raiz, 'infoExclusao/ideTrabalhador/cpfTrab') ?? ev.cpf ?? null;

    candidatos.push({
      tipo: 'exclusao',
      severidade: 'alteracao',
      titulo: `Exclusão de evento (${ev.tipo} → ${tpExcluido})`,
      detalhe: `Evento ${ev.tipo} excluiu ${tpExcluido}${nrRecExcluido ? ` (recibo ${nrRecExcluido})` : ''}${perExcluido ? ` na competência ${perExcluido}` : ''}.`,
      competencia: perExcluido,
      cpf: cpfExcluido,
      eventoId: ev.eventoId,
      delta: { tpEventoExcluido: tpExcluido, nrReciboExcluido: nrRecExcluido || null },
      rotaAcao: '#/eventos',
      dedupChave: `exclusao:${empChave}:${ev.eventoId}`,
    });
  }

  // Regra 6: rubrica_alterada (mutação de incidência codIncCP / codIncIRRF / codIncFGTS em S-1010)
  if (snapAnterior) {
    for (const [chave, atual] of Object.entries(snapAtual.rubricas)) {
      const ant = snapAnterior.rubricas[chave];
      if (!ant) continue;
      const mudancas: string[] = [];
      if (ant.cp !== atual.cp) mudancas.push(`INSS (codIncCP): ${ant.cp || '—'} → ${atual.cp || '—'}`);
      if (ant.ir !== atual.ir) mudancas.push(`IRRF (codIncIRRF): ${ant.ir || '—'} → ${atual.ir || '—'}`);
      if (ant.fgts !== atual.fgts) mudancas.push(`FGTS (codIncFGTS): ${ant.fgts || '—'} → ${atual.fgts || '—'}`);
      if (mudancas.length > 0) {
        const [codRubr] = chave.split('|');
        candidatos.push({
          tipo: 'rubrica_alterada',
          severidade: 'critico',
          titulo: `Incidência alterada na rubrica ${codRubr} (${atual.dsc})`,
          detalhe: `A parametrização tributária da rubrica ${codRubr} mudou no S-1010: ${mudancas.join('; ')}.`,
          delta: {
            chave,
            codRubr,
            descricao: atual.dsc,
            antes: { codIncCP: ant.cp, codIncIRRF: ant.ir, codIncFGTS: ant.fgts },
            depois: { codIncCP: atual.cp, codIncIRRF: atual.ir, codIncFGTS: atual.fgts },
          },
          rotaAcao: '#/eventos',
          dedupChave: `rubrica_alterada:${empChave}:${chave}:${atual.cp}|${atual.ir}|${atual.fgts}`,
        });
      }
    }
  }

  // Regra 7: ferias_prazo (S-2230 motivo 15 com prazo_em = dtIni - 2d)
  for (const ev of d.todos('S-2230')) {
    const codMot = txt(ev.raiz, 'infoAfastamento/iniAfastamento/codMotAfast');
    const dtIni = txt(ev.raiz, 'infoAfastamento/iniAfastamento/dtIniAfast');
    if (codMot !== '15' || !dtIni || !/^\d{4}-\d{2}-\d{2}/.test(dtIni)) continue;
    const dataIso = dtIni.slice(0, 10);
    const prazoEm = somarDias(dataIso, -2);
    const diasRest = diasEntre(hoje, prazoEm);
    const compEv = dataIso.slice(0, 7);
    const veioNestaImp = impId !== null && ev.importacaoId === impId;
    const relevante = veioNestaImp || diasRest >= -45 || (ultimaComp !== null && compEv === ultimaComp);
    if (!relevante) continue;

    const statusPrazo =
      diasRest < 0
        ? `prazo encerrado há ${Math.abs(diasRest)} dia(s)`
        : diasRest === 0
          ? 'VENCE HOJE'
          : `vence em ${diasRest} dia(s)`;

    candidatos.push({
      tipo: 'ferias_prazo',
      severidade: 'prazo',
      titulo: `Pagamento de férias (S-2230) — ${statusPrazo}`,
      detalhe: `Gozo de férias inicia em ${dtBr(dataIso)} (${ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId}). Pagamento legal até 2 dias antes (CLT art. 145): ${dtBr(prazoEm)}.`,
      competencia: compEv,
      cpf: ev.cpf ?? null,
      eventoId: ev.eventoId,
      prazoEm,
      delta: { dtIniFerias: dataIso, prazoEm, diasRestantes: diasRest },
      rotaAcao: '#/relatorios/ferias',
      dedupChave: `ferias_prazo:${empChave}:${ev.eventoId}`,
    });
  }

  // Regra 8: anomalia (xsd_status = 'invalido' ou eventos sem nr_recibo)
  const invalidos = arm.db
    .prepare(
      `SELECT evento_id, tipo, per_apur, cpf, xsd_mensagem
         FROM eventos
        WHERE emp_chave = ? AND situacao = 'ativo' AND xsd_status = 'invalido'
        ORDER BY id DESC LIMIT 30`,
    )
    .all(empChave) as Array<{
    evento_id: string;
    tipo: string;
    per_apur: string | null;
    cpf: string | null;
    xsd_mensagem: string | null;
  }>;

  for (const inv of invalidos) {
    candidatos.push({
      tipo: 'anomalia',
      severidade: 'critico',
      titulo: `XML inválido no XSD (${inv.tipo})`,
      detalhe: `Evento ${inv.evento_id} falhou na validação de leiaute XSD: ${inv.xsd_mensagem || 'estrutura incompatível'}.`,
      competencia: inv.per_apur,
      cpf: inv.cpf,
      eventoId: inv.evento_id,
      rotaAcao: '#/pendencias',
      dedupChave: `anomalia_xsd:${empChave}:${inv.evento_id}`,
    });
  }

  const semReciboRow = impId !== null
    ? (arm.db
        .prepare(
          `SELECT COUNT(DISTINCT e.evento_id) AS n
             FROM ocorrencias o
             JOIN eventos e ON e.id = o.evento_pk
             LEFT JOIN recibos r ON r.evento_id = e.evento_id
            WHERE o.importacao_id = ? AND e.emp_chave = ? AND e.situacao = 'ativo'
              AND r.evento_id IS NULL AND e.tipo NOT LIKE 'S-50%' AND e.tipo NOT LIKE 'S-55%'`,
        )
        .get(impId, empChave) as { n: number } | undefined)
    : (arm.db
        .prepare(
          `SELECT COUNT(*) AS n
             FROM eventos e
             LEFT JOIN recibos r ON r.evento_id = e.evento_id
            WHERE e.emp_chave = ? AND e.situacao = 'ativo'
              AND r.evento_id IS NULL AND e.tipo NOT LIKE 'S-50%' AND e.tipo NOT LIKE 'S-55%'`,
        )
        .get(empChave) as { n: number } | undefined);

  const qtdSemRecibo = semReciboRow?.n ?? 0;
  if (qtdSemRecibo > 0) {
    candidatos.push({
      tipo: 'anomalia',
      severidade: 'info',
      titulo: `${qtdSemRecibo} evento(s) ativo(s) sem recibo do eSocial`,
      detalhe:
        impId !== null
          ? `A importação nº ${impId} trouxe ${qtdSemRecibo} evento(s) sem protocolo/recibo (nrRecibo). Importe os XMLs de retorno/recibo para garantir rastreabilidade oficial.`
          : `Há ${qtdSemRecibo} evento(s) ativo(s) na base sem recibo oficial (nrRecibo) vinculado.`,
      delta: { semRecibo: qtdSemRecibo, importacaoId: impId },
      rotaAcao: '#/pendencias',
      dedupChave: `anomalia_sem_recibo:${empChave}:${impId ?? 'base'}:${qtdSemRecibo}`,
    });
  }

  // Persistir alertas deduplicados + snapshot em transação atômica
  const insAlerta = arm.db.prepare(
    `INSERT OR IGNORE INTO radar_alertas
       (emp_chave, importacao_id, tipo, severidade, titulo, detalhe, competencia, cpf, evento_id, prazo_em, delta_json, relatorio_id, rota_acao, status, dedup_chave, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?)`,
  );
  const selAlertaPorId = arm.db.prepare(
    `SELECT a.*, COALESCE(emp.razao_social, emp.nome_fantasia, a.emp_chave) AS empresa_nome
       FROM radar_alertas a
       LEFT JOIN empresas emp ON emp.chave = a.emp_chave
      WHERE a.id = ?`,
  );
  const insSnapshot = arm.db.prepare(
    `INSERT INTO radar_snapshots (emp_chave, importacao_id, criado_em, resumo_json) VALUES (?, ?, ?, ?)`,
  );

  const alertasInseridos: AlertaRadar[] = [];

  arm.db.transaction(() => {
    for (const c of candidatos) {
      const r = insAlerta.run(
        empChave,
        impId,
        c.tipo,
        c.severidade,
        c.titulo,
        c.detalhe,
        c.competencia ?? null,
        c.cpf ?? null,
        c.eventoId ?? null,
        c.prazoEm ?? null,
        c.delta ? JSON.stringify(c.delta) : null,
        c.relatorioId ?? null,
        c.rotaAcao ?? null,
        c.dedupChave,
        agoraIso,
      );
      if (r.changes > 0) {
        const inserido = selAlertaPorId.get(Number(r.lastInsertRowid)) as AlertaRadar | undefined;
        if (inserido) alertasInseridos.push(inserido);
      }
    }
    insSnapshot.run(empChave, impId, agoraIso, JSON.stringify(snapAtual));
  })();

  try {
    emitirSse('radar_atualizado', {
      empChave,
      importacaoId: impId,
      novosAlertas: alertasInseridos.length,
    });
  } catch {
    /* SSE opcional */
  }

  return { novosAlertas: alertasInseridos.length, alertas: alertasInseridos };
}

export function listarFeedRadar(
  arm: Armazenamento,
  filtros: {
    empresa?: string;
    status?: string;
    severidade?: string;
    dias?: number;
    limite?: number;
  } = {},
): { totalNovos: number; criticos: number; prazos: number; itens: AlertaRadar[] } {
  if (!tabelaExiste(arm.db, 'radar_alertas')) {
    return { totalNovos: 0, criticos: 0, prazos: 0, itens: [] };
  }

  const where: string[] = [];
  const params: unknown[] = [];

  if (filtros.empresa?.trim()) {
    where.push('a.emp_chave = ?');
    params.push(filtros.empresa.trim());
  }
  if (filtros.status?.trim() && filtros.status !== 'todos') {
    where.push('a.status = ?');
    params.push(filtros.status.trim());
  }
  if (filtros.severidade?.trim() && filtros.severidade !== 'todas') {
    where.push('a.severidade = ?');
    params.push(filtros.severidade.trim());
  }
  if (typeof filtros.dias === 'number' && Number.isFinite(filtros.dias) && filtros.dias > 0) {
    const corte = new Date(Date.now() - Math.min(3650, filtros.dias) * 86_400_000).toISOString();
    where.push('a.criado_em >= ?');
    params.push(corte);
  }

  const limite = Math.max(1, Math.min(500, Math.round(filtros.limite ?? 100)));
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const itens = arm.db
    .prepare(
      `SELECT a.id, a.emp_chave, COALESCE(emp.razao_social, emp.nome_fantasia, a.emp_chave) AS empresa_nome,
              a.importacao_id, a.tipo, a.severidade, a.titulo, a.detalhe, a.competencia, a.cpf,
              a.evento_id, a.prazo_em, a.delta_json, a.relatorio_id, a.rota_acao, a.status, a.criado_em
         FROM radar_alertas a
         LEFT JOIN empresas emp ON emp.chave = a.emp_chave
         ${whereSql}
        ORDER BY
          CASE a.status WHEN 'novo' THEN 0 WHEN 'visto' THEN 1 WHEN 'resolvido' THEN 2 ELSE 3 END,
          CASE a.severidade WHEN 'critico' THEN 0 WHEN 'prazo' THEN 1 WHEN 'alteracao' THEN 2 ELSE 3 END,
          a.criado_em DESC,
          a.id DESC
        LIMIT ?`,
    )
    .all(...params, limite) as AlertaRadar[];

  const empWhere = filtros.empresa?.trim() ? 'AND emp_chave = ?' : '';
  const empParams = filtros.empresa?.trim() ? [filtros.empresa.trim()] : [];

  const cont = arm.db
    .prepare(
      `SELECT
         COUNT(*) AS totalNovos,
         SUM(CASE WHEN severidade = 'critico' THEN 1 ELSE 0 END) AS criticos,
         SUM(CASE WHEN severidade = 'prazo' THEN 1 ELSE 0 END) AS prazos
       FROM radar_alertas
       WHERE status = 'novo' ${empWhere}`,
    )
    .get(...empParams) as { totalNovos: number; criticos: number | null; prazos: number | null } | undefined;

  return {
    totalNovos: cont?.totalNovos ?? 0,
    criticos: cont?.criticos ?? 0,
    prazos: cont?.prazos ?? 0,
    itens,
  };
}

export function atualizarStatusAlerta(
  arm: Armazenamento,
  id: number,
  status: 'novo' | 'visto' | 'resolvido' | 'silenciado',
): boolean {
  if (!tabelaExiste(arm.db, 'radar_alertas')) return false;
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  const r = arm.db.prepare(`UPDATE radar_alertas SET status = ? WHERE id = ?`).run(status, id);
  return r.changes > 0;
}

export async function gerarBriefingDiario(
  arm: Armazenamento,
  _tab: Tabelas,
  opcoes: { forcar?: boolean; usarIa?: boolean } = {},
): Promise<{
  dataRef: string;
  usouIa: boolean;
  geradoEm: string;
  resumoExecutivo: string;
  estatisticas: {
    empresas: number;
    alertasNovos: number;
    criticos: number;
    prazosProximos: number;
    folhasAbertas: number;
  };
  destaques: Array<{ empresa: string; severidade: string; titulo: string; detalhe: string; rota?: string }>;
}> {
  const dataRef = hojeBrasiliaIso();
  const temTabelaBriefing = tabelaExiste(arm.db, 'briefings_diarios');

  // Cache diário (reaproveitado se não forçado e se já atende ao pedido de IA)
  if (!opcoes.forcar && temTabelaBriefing) {
    const cache = arm.db
      .prepare(`SELECT conteudo_json, usou_ia, gerado_em FROM briefings_diarios WHERE data_ref = ?`)
      .get(dataRef) as { conteudo_json: string; usou_ia: number; gerado_em: string } | undefined;
    if (cache?.conteudo_json && (!opcoes.usarIa || cache.usou_ia === 1)) {
      try {
        const parsed = JSON.parse(cache.conteudo_json) as {
          resumoExecutivo: string;
          estatisticas: {
            empresas: number;
            alertasNovos: number;
            criticos: number;
            prazosProximos: number;
            folhasAbertas: number;
          };
          destaques: Array<{ empresa: string; severidade: string; titulo: string; detalhe: string; rota?: string }>;
        };
        return {
          dataRef,
          usouIa: Boolean(cache.usou_ia),
          geradoEm: cache.gerado_em,
          resumoExecutivo: parsed.resumoExecutivo,
          estatisticas: parsed.estatisticas,
          destaques: parsed.destaques,
        };
      } catch {
        /* cache corrompido: recalcula */
      }
    }
  }

  // Coleta determinística multi-empresa
  const empresasRows = arm.db
    .prepare(`SELECT chave, COALESCE(razao_social, nome_fantasia, chave) AS nome FROM empresas ORDER BY chave`)
    .all() as Array<{ chave: string; nome: string }>;

  let folhasAbertas = 0;
  const destaquesFolha: Array<{ empresa: string; severidade: string; titulo: string; detalhe: string; rota?: string }> = [];

  for (const emp of empresasRows) {
    const d = new Dados(arm.db, emp.chave);
    const comps = d.competencias();
    const ultima = comps[0];
    if (!ultima) continue;
    const ind = /^\d{4}$/.test(ultima) ? '2' : '1';
    const ultFech = [...d.doPeriodo('S-1299', ultima, ind), ...d.doPeriodo('S-1298', ultima, ind)]
      .sort((a, b) => a.ordem.localeCompare(b.ordem))
      .pop();
    if (!ultFech || ultFech.tipo !== 'S-1299') {
      folhasAbertas++;
      destaquesFolha.push({
        empresa: emp.nome,
        severidade: ultFech?.tipo === 'S-1298' ? 'critico' : 'prazo',
        titulo:
          ultFech?.tipo === 'S-1298'
            ? `Folha ${ultima} reaberta (S-1298)`
            : `Folha ${ultima} sem fechamento S-1299`,
        detalhe:
          ultFech?.tipo === 'S-1298'
            ? `A última competência (${ultima}) foi reaberta e aguarda novo S-1299.`
            : `A competência ${ultima} possui movimento mas ainda não conta com evento S-1299 importado.`,
        rota: '#/painel',
      });
    }
  }

  const feed = listarFeedRadar(arm, { status: 'novo', limite: 200 });
  const prazosProximos = feed.itens.filter((a) => {
    if (!a.prazo_em) return false;
    const dias = diasEntre(dataRef, a.prazo_em);
    return dias <= 7;
  }).length;

  const destaques: Array<{ empresa: string; severidade: string; titulo: string; detalhe: string; rota?: string }> = [];
  for (const a of feed.itens.slice(0, 10)) {
    destaques.push({
      empresa: a.empresa_nome || a.emp_chave,
      severidade: a.severidade,
      titulo: a.titulo,
      detalhe: a.detalhe,
      ...(a.rota_acao ? { rota: a.rota_acao } : {}),
    });
  }
  for (const df of destaquesFolha) {
    if (destaques.length >= 12) break;
    if (!destaques.some((x) => x.empresa === df.empresa && x.titulo === df.titulo)) {
      destaques.push(df);
    }
  }

  const estatisticas = {
    empresas: empresasRows.length,
    alertasNovos: feed.totalNovos,
    criticos: feed.criticos,
    prazosProximos,
    folhasAbertas,
  };

  // Resumo determinístico (100% offline)
  const partesResumo: string[] = [];
  if (estatisticas.empresas === 0) {
    partesResumo.push('Nenhuma empresa importada na base local ainda. Importe XMLs ou inicie uma assunção de empresa para ativar o monitoramento.');
  } else {
    partesResumo.push(
      `Carteira monitorada em ${dtBr(dataRef)}: ${estatisticas.empresas} empresa(s), ${estatisticas.alertasNovos} alerta(s) novo(s) (${estatisticas.criticos} crítico(s)), ${estatisticas.prazosProximos} prazo(s) próximo(s)/vencido(s) e ${estatisticas.folhasAbertas} folha(s) sem fechamento S-1299.`,
    );
    if (estatisticas.criticos > 0 || estatisticas.prazosProximos > 0) {
      const top3 = destaques
        .slice(0, 3)
        .map((x) => `${x.empresa}: ${x.titulo}`)
        .join(' | ');
      partesResumo.push(`Prioridades imediatas: ${top3}.`);
    } else if (estatisticas.folhasAbertas > 0) {
      partesResumo.push('Acompanhe o fechamento (S-1299) das competências em aberto para liberar o espelho de guias.');
    } else {
      partesResumo.push('Sem alertas críticos ou prazos urgentes em aberto hoje.');
    }
  }

  let resumoExecutivo = partesResumo.join(' ');
  let usouIa = false;

  // Enriquecimento opcional com IA (sempre passando por mascararPii)
  if (opcoes.usarIa) {
    try {
      const cfgIa = await lerIaCofre(arm);
      if (cfgIa && cfgIa.modelo && cfgIa.baseUrl) {
        const contextoSeguro = mascararPii({
          dataRef,
          estatisticas,
          destaques: destaques.slice(0, 10),
        });
        const resp = await executarChatComFerramentas(
          cfgIa,
          'Você é um especialista sênior em Departamento Pessoal (eSocial, DCTFWeb, FGTS Digital). ' +
            'Escreva um briefing matinal conciso (máximo 6 linhas em português do Brasil) priorizando riscos críticos e prazos legais, usando APENAS os números fornecidos. Não invente dados.',
          [
            {
              role: 'user',
              content: `Gere o resumo executivo diário para o escritório com base neste panorama já auditado:\n${JSON.stringify(contextoSeguro)}`,
            },
          ],
          [],
          async () => ({}),
          1,
        );
        if (resp.resposta && resp.resposta.trim().length > 20) {
          resumoExecutivo = resp.resposta.trim();
          usouIa = true;
        }
      }
    } catch {
      /* fallback determinístico silencioso */
    }
  }

  const geradoEm = new Date().toISOString();
  if (temTabelaBriefing) {
    arm.db
      .prepare(
        `INSERT OR REPLACE INTO briefings_diarios (data_ref, conteudo_json, usou_ia, gerado_em)
         VALUES (?, ?, ?, ?)`,
      )
      .run(dataRef, JSON.stringify({ resumoExecutivo, estatisticas, destaques }), usouIa ? 1 : 0, geradoEm);
  }

  return {
    dataRef,
    usouIa,
    geradoEm,
    resumoExecutivo,
    estatisticas,
    destaques,
  };
}
