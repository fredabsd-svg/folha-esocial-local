/**
 * Radar Proativo com Diff Semântico + Briefing Diário.
 *
 * Compara o estado atual da empresa contra o snapshot anterior (`radar_snapshots`)
 * e inspeciona eventos ativos críticos para gerar alertas deduplicados (`radar_alertas`)
 * segundo 8 regras trabalhistas/previdenciárias determinísticas:
 *   1. rescisao_prazo    — S-2299 (exceto transferências) com prazo CLT art. 477 §6º (dtDeslig + 10d)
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
import { createHash } from 'node:crypto';
import { arred, diasEntre, fmtMoeda, somar, somarDias } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento, DB } from '../db/armazenamento.js';
import { versoesTabela } from '../dominio/cadastros.js';
import { Dados } from '../dominio/dados.js';
import { dtBr } from '../dominio/folha.js';
import { consolidarFgts5013 } from '../dominio/totalizadores.js';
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
  /** 2: totalizador ausente é guardado como null (antes era 0). */
  versao?: number;
  criadoEm: string;
  fechamentos: Record<string, 'fechada' | 'reaberta' | 'aberta'>;
  totaisGuias: Record<string, TotaisGuia>;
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

interface TotaisGuia {
  s5011: number | null;
  s5012: number | null;
  s5013: number | null;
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

const compBr = (c: string) => (c.length === 4 ? `13º de ${c}` : dtBr(c));

/** Ausente continua ausente: texto vazio ou inválido vira null, nunca 0. */
function numOuNulo(s?: string | null): number | null {
  if (s === undefined || s === null || s.trim() === '') return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function somarPresentes(valores: Array<number | null>): number | null {
  const presentes = valores.filter((v): v is number => v !== null);
  return presentes.length ? somar(presentes) : null;
}

/** Itens do S-1200 por rubrica; null quando o XML guardado não pode ser lido. */
function itensS1200(arvoreJson: string): Record<string, number> | null {
  try {
    const no = JSON.parse(arvoreJson) as XNode;
    const porRubrica: Record<string, number> = {};
    for (const it of desc(ctx(no, no.n), 'itensRemun')) {
      const cod = txt(it, 'codRubr') ?? '?';
      const vr = numOuNulo(txt(it, 'vrRubr'));
      if (vr !== null) porRubrica[cod] = somar([porRubrica[cod] ?? 0, vr]);
    }
    return porRubrica;
  } catch {
    return null;
  }
}

/** Transferências não encerram o contrato: não há prazo do art. 477 da CLT (Tabela 19). */
const MOTIVOS_SEM_RESCISAO = new Set(['11', '12', '43']);

/** S-2299 que de fato encerra contrato. S-2399 (autônomo, sócio, estagiário) não segue o art. 477. */
function desligamentosComPrazo(d: Dados) {
  return d.todos('S-2299').filter((ev) => !MOTIVOS_SEM_RESCISAO.has(txt(ev.raiz, 'infoDeslig/mtvDeslig') ?? ''));
}

function fimDeSemana(iso: string): boolean {
  const dia = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return dia === 0 || dia === 6;
}

/** Calculado na leitura: um título gravado com "vence em 5 dias" ficaria errado no dia seguinte. */
function tituloDePrazo(tipo: string, prazoEm: string, hoje: string): string {
  const dias = diasEntre(hoje, prazoEm);
  const quando =
    dias < 0 ? `venceu há ${-dias} dia(s)` : dias === 0 ? 'vence hoje' : `vence em ${dias} dia(s)`;
  return `${tipo === 'ferias_prazo' ? 'Pagamento de férias' : 'Pagamento de rescisão'}: ${quando}`;
}

function construirSnapshot(arm: Armazenamento, d: Dados): SnapshotRadar {
  const fechamentos: Record<string, 'fechada' | 'reaberta' | 'aberta'> = {};
  const totaisGuias: Record<string, TotaisGuia> = {};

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

    const s5011 = d.doPeriodo('S-5011', comp, ind);
    const s5012 = d.doPeriodo('S-5012', comp);
    const s5013 = d.doPeriodo('S-5013', comp);
    const v5011: Array<number | null> = [];
    for (const ev of s5011) {
      for (const cr of desc(ev.raiz, 'infoCRContrib')) v5011.push(numOuNulo(txt(cr, 'vrCR')));
    }
    const v5012: Array<number | null> = [];
    for (const ev of s5012) {
      for (const cr of desc(ev.raiz, 'infoCRContrib')) v5012.push(numOuNulo(txt(cr, 'vrCR')));
      for (const cr of desc(ev.raiz, 'infoCRMen')) v5012.push(numOuNulo(txt(cr, 'vrCRMen')));
      for (const cr of desc(ev.raiz, 'infoCRDia')) v5012.push(numOuNulo(txt(cr, 'vrCRDia')));
    }
    if (s5011.length || s5012.length || s5013.length) {
      totaisGuias[comp] = {
        s5011: somarPresentes(v5011),
        s5012: somarPresentes(v5012),
        s5013: consolidarFgts5013(s5013).deposito,
      };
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
    versao: 2,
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
    .prepare(`SELECT id, resumo_json FROM radar_snapshots WHERE emp_chave = ? ORDER BY id DESC LIMIT 1`)
    .get(empChave) as { id: number; resumo_json: string } | undefined;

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

  // Regra 1: rescisao_prazo (S-2299, prazo_em = dtDeslig + 10 dias corridos)
  const desligamentos = desligamentosComPrazo(d);
  for (const ev of desligamentos) {
    const dtDeslig = txt(ev.raiz, 'infoDeslig/dtDeslig') ?? ev.dataRef;
    if (!dtDeslig || !/^\d{4}-\d{2}-\d{2}/.test(dtDeslig)) continue;
    const dataIso = dtDeslig.slice(0, 10);
    const prazoEm = somarDias(dataIso, 10);
    const diasRest = diasEntre(hoje, prazoEm);
    const compEv = dataIso.slice(0, 7);
    const veioNestaImp = impId !== null && ev.importacaoId === impId;
    const relevante = veioNestaImp || diasRest >= -45 || (ultimaComp !== null && compEv === ultimaComp);
    if (!relevante) continue;

    candidatos.push({
      tipo: 'rescisao_prazo',
      severidade: 'prazo',
      titulo: `Pagamento de rescisão até ${dtBr(prazoEm)}`,
      detalhe:
        `Desligamento em ${dtBr(dataIso)} (${ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId}). Prazo legal de pagamento (CLT art. 477 §6º): ${dtBr(prazoEm)}.` +
        (fimDeSemana(prazoEm) ? ' Cai em fim de semana: programe o pagamento para antes.' : ''),
      competencia: compEv,
      cpf: ev.cpf ?? null,
      eventoId: ev.eventoId,
      prazoEm,
      delta: { dtDeslig: dataIso, prazoEm, tipoEvento: ev.tipo },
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
    const depois = itensS1200(ret.arvore_json);
    const antes = ant ? itensS1200(ant.arvore_json) : null;

    // Somar proventos com descontos não diz nada: mostra rubrica a rubrica.
    const rubricasAlteradas: Array<{ codRubr: string; antes: number | null; depois: number | null }> = [];
    if (antes && depois) {
      for (const cod of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
        const va = antes[cod] ?? null;
        const vd = depois[cod] ?? null;
        if (va === null || vd === null || Math.abs(arred(vd - va)) > 0.009) {
          rubricasAlteradas.push({ codRubr: cod, antes: va, depois: vd });
        }
      }
    }

    const valor = (v: number | null) => (v === null ? 'não constava' : `R$ ${fmtMoeda(v)}`);
    const resumoDelta = !antes || !depois
      ? 'Não há o demonstrativo original na base para comparar os valores.'
      : rubricasAlteradas.length === 0
        ? 'Nenhum valor de rubrica mudou em relação ao original.'
        : `${rubricasAlteradas.length} rubrica(s) mudaram: ` +
          rubricasAlteradas
            .slice(0, 3)
            .map((r) => `${r.codRubr} (${valor(r.antes)} → ${r.depois === null ? 'removida' : valor(r.depois)})`)
            .join('; ') +
          (rubricasAlteradas.length > 3 ? '; e outras.' : '.');

    candidatos.push({
      tipo: 'retificacao_valor',
      severidade: rubricasAlteradas.length ? 'alteracao' : 'info',
      titulo: `Folha retificada (${ret.per_apur ? compBr(ret.per_apur) : 'sem competência'})`,
      detalhe: `${ret.cpf ? `CPF ${ret.cpf}. ` : ''}${resumoDelta}`,
      competencia: ret.per_apur,
      cpf: ret.cpf,
      eventoId: ret.evento_id,
      delta: { eventoAnteriorId: ant?.evento_id ?? null, rubricasAlteradas: rubricasAlteradas.slice(0, 20) },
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
      titulo: `Folha reaberta sem novo fechamento (${compBr(comp)})`,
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
      // Snapshots antigos gravavam 0 para totalizador ausente.
      const antigo = (snapAnterior.versao ?? 1) < 2;
      const partes: string[] = [];
      for (const [campo, rotulo] of [
        ['s5011', 'INSS (S-5011)'],
        ['s5012', 'IRRF (S-5012)'],
        ['s5013', 'FGTS (S-5013)'],
      ] as const) {
        const antes = antigo && ant[campo] === 0 ? null : ant[campo];
        const depois = atual[campo];
        // Totalizador que chega pela primeira vez não é alteração de guia.
        if (antes === null) continue;
        if (depois === null) partes.push(`${rotulo}: R$ ${fmtMoeda(antes)} → não consta mais`);
        else if (Math.abs(arred(depois - antes)) > 0.01) {
          partes.push(`${rotulo}: R$ ${fmtMoeda(antes)} → R$ ${fmtMoeda(depois)}`);
        }
      }
      if (partes.length) {
        candidatos.push({
          tipo: 'guia_alterada',
          severidade: 'alteracao',
          titulo: `Valores de guia mudaram (${compBr(comp)})`,
          detalhe: `Os totais da competência ${comp} mudaram: ${partes.join(' · ')}.`,
          competencia: comp,
          delta: { antes: ant, depois: atual },
          rotaAcao: '#/relatorios/resumo',
          dedupChave: `guia_alterada:${empChave}:${comp}:${snapAnteriorRow?.id ?? 0}`,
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

    candidatos.push({
      tipo: 'ferias_prazo',
      severidade: 'prazo',
      titulo: `Pagamento de férias até ${dtBr(prazoEm)}`,
      detalhe:
        `Férias começam em ${dtBr(dataIso)} (${ev.cpf ? `CPF ${ev.cpf}` : ev.eventoId}). Pagamento até 2 dias antes (CLT art. 145): ${dtBr(prazoEm)}.` +
        (fimDeSemana(prazoEm) ? ' Cai em fim de semana: programe o pagamento para antes.' : ''),
      competencia: compEv,
      cpf: ev.cpf ?? null,
      eventoId: ev.eventoId,
      prazoEm,
      delta: { dtIniFerias: dataIso, prazoEm },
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

  // Conta a base inteira (não só a importação), para um único aviso por empresa.
  const semRecibo = arm.db
    .prepare(
      `SELECT COUNT(*) AS n
         FROM eventos e
        WHERE e.emp_chave = ? AND e.situacao = 'ativo' AND e.tipo NOT LIKE 'S-50%' AND e.tipo NOT LIKE 'S-55%'
          AND NOT EXISTS (SELECT 1 FROM recibos r WHERE r.evento_id = e.evento_id)`,
    )
    .get(empChave) as { n: number };
  if (semRecibo.n > 0) {
    candidatos.push({
      tipo: 'anomalia',
      severidade: 'info',
      titulo: `${semRecibo.n} evento(s) sem recibo do eSocial`,
      detalhe: 'Importe os XMLs de retorno (com o número do recibo) para comprovar o envio desses eventos.',
      delta: { semRecibo: semRecibo.n },
      rotaAcao: '#/pendencias',
      dedupChave: `anomalia_sem_recibo:${empChave}:${semRecibo.n}`,
    });
  }

  // Avisos abertos cuja causa deixou de existir são encerrados sozinhos.
  const chaves = new Set(candidatos.map((c) => c.dedupChave));
  const rescisoesVivas = new Set(desligamentos.map((e) => e.eventoId));
  const feriasVivas = new Set(d.todos('S-2230').map((e) => e.eventoId));
  const abertos = arm.db
    .prepare(
      `SELECT id, tipo, evento_id, dedup_chave FROM radar_alertas WHERE emp_chave = ? AND status IN ('novo','visto')`,
    )
    .all(empChave) as Array<{ id: number; tipo: string; evento_id: string | null; dedup_chave: string }>;
  const encerrar = abertos.filter((a) => {
    if (a.tipo === 'reabertura_orfa' || a.tipo === 'anomalia') return !chaves.has(a.dedup_chave);
    // Prazo antigo continua aberto até o usuário resolver: só some se o evento deixou de valer.
    if (a.tipo === 'rescisao_prazo') return !a.evento_id || !rescisoesVivas.has(a.evento_id);
    if (a.tipo === 'ferias_prazo') return !a.evento_id || !feriasVivas.has(a.evento_id);
    return false;
  });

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

  const encerrarAlerta = arm.db.prepare(`UPDATE radar_alertas SET status = 'resolvido' WHERE id = ?`);

  arm.db.transaction(() => {
    for (const a of encerrar) encerrarAlerta.run(a.id);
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

  const hoje = hojeBrasiliaIso();
  for (const a of itens) {
    if (a.prazo_em && (a.tipo === 'rescisao_prazo' || a.tipo === 'ferias_prazo')) {
      a.titulo = tituloDePrazo(a.tipo, a.prazo_em, hoje);
    }
  }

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

interface DestaqueBriefing {
  empresa: string;
  severidade: string;
  titulo: string;
  detalhe: string;
  rota?: string;
  prazo?: string;
}

interface EstatisticasBriefing {
  empresas: number;
  alertasNovos: number;
  criticos: number;
  prazosProximos: number;
  folhasAbertas: number;
}

export interface BriefingDiario {
  dataRef: string;
  usouIa: boolean;
  geradoEm: string;
  /** Sempre calculado localmente. */
  resumoExecutivo: string;
  /** Texto gerado por IA, quando pedido; a tela o mostra identificado como tal. */
  textoIa?: string;
  estatisticas: EstatisticasBriefing;
  destaques: DestaqueBriefing[];
}

/** Recusa texto que traga valor em reais ou data que não estava nos dados enviados. */
export function textoIaFielAosDados(texto: string, dados: string): boolean {
  const trechos = texto.match(/R\$\s?\d[\d.]*(,\d{2})?|\d{2}\/\d{2}\/\d{4}/g) ?? [];
  const limpo = dados.replace(/\s/g, '');
  return trechos.every((t) => limpo.includes(t.replace(/\s/g, '').replace(/\.$/, '')));
}

export async function gerarBriefingDiario(
  arm: Armazenamento,
  _tab: Tabelas,
  opcoes: { forcar?: boolean; usarIa?: boolean } = {},
): Promise<BriefingDiario> {
  const dataRef = hojeBrasiliaIso();
  const temTabelaBriefing = tabelaExiste(arm.db, 'briefings_diarios');

  // A contagem é sempre refeita (um aviso resolvido não pode continuar aparecendo).
  // Só o texto de IA é reaproveitado, e apenas se os dados forem os mesmos.
  const empresasRows = arm.db
    .prepare(`SELECT chave, COALESCE(razao_social, nome_fantasia, chave) AS nome FROM empresas ORDER BY chave`)
    .all() as Array<{ chave: string; nome: string }>;

  const mesAtual = dataRef.slice(0, 7);
  const destaquesFolha: DestaqueBriefing[] = [];
  for (const emp of empresasRows) {
    const d = new Dados(arm.db, emp.chave);
    const ultima = d.competencias()[0];
    if (!ultima) continue;
    const ind = /^\d{4}$/.test(ultima) ? '2' : '1';
    const ultFech = [...d.doPeriodo('S-1299', ultima, ind), ...d.doPeriodo('S-1298', ultima, ind)]
      .sort((a, b) => a.ordem.localeCompare(b.ordem))
      .pop();
    const reaberta = ultFech?.tipo === 'S-1298';
    // O mês em andamento ainda não tem como estar fechado.
    if (ultFech?.tipo === 'S-1299' || (!reaberta && ultima >= mesAtual)) continue;
    destaquesFolha.push({
      empresa: emp.nome,
      severidade: reaberta ? 'critico' : 'prazo',
      titulo: reaberta ? `Folha ${compBr(ultima)} reaberta` : `Folha ${compBr(ultima)} sem fechamento`,
      detalhe: reaberta
        ? 'A folha foi reaberta e ainda não há novo fechamento (S-1299) importado.'
        : 'Há movimento, mas o fechamento (S-1299) não foi importado.',
      rota: '#/painel',
    });
  }

  const feed = listarFeedRadar(arm, { status: 'novo', limite: 500 });
  const urgencia = (a: AlertaRadar) => (a.severidade === 'critico' ? 0 : a.prazo_em ? 1 : 2);
  const ordenados = [...feed.itens].sort(
    (a, b) => urgencia(a) - urgencia(b) || (a.prazo_em ?? '9999').localeCompare(b.prazo_em ?? '9999'),
  );
  const prazosProximos = feed.itens.filter((a) => a.prazo_em && diasEntre(dataRef, a.prazo_em) <= 7).length;

  const destaques: DestaqueBriefing[] = ordenados.slice(0, 10).map((a) => ({
    empresa: a.empresa_nome || a.emp_chave,
    severidade: a.severidade,
    titulo: a.titulo,
    detalhe: a.detalhe,
    ...(a.rota_acao ? { rota: a.rota_acao } : {}),
    ...(a.prazo_em ? { prazo: dtBr(a.prazo_em) } : {}),
  }));
  for (const df of destaquesFolha) {
    if (destaques.length >= 12) break;
    destaques.push(df);
  }

  const estatisticas: EstatisticasBriefing = {
    empresas: empresasRows.length,
    alertasNovos: feed.totalNovos,
    criticos: feed.criticos,
    prazosProximos,
    folhasAbertas: destaquesFolha.length,
  };

  let resumoExecutivo: string;
  if (estatisticas.empresas === 0) {
    resumoExecutivo = 'Ainda não há empresa na base. Importe os XMLs do eSocial para começar a receber avisos.';
  } else {
    const partes = [
      `Em ${dtBr(dataRef)}: ${estatisticas.alertasNovos} aviso(s) novo(s), sendo ${estatisticas.criticos} crítico(s); ` +
        `${estatisticas.prazosProximos} prazo(s) vencido(s) ou dos próximos 7 dias; ${estatisticas.folhasAbertas} folha(s) sem fechamento.`,
    ];
    const primeiro = destaques[0];
    partes.push(primeiro ? `Comece por ${primeiro.empresa}: ${primeiro.titulo}.` : 'Nada urgente hoje.');
    resumoExecutivo = partes.join(' ');
  }

  // Só dados estruturados já calculados; o detalhe (que pode citar CPF) não é enviado.
  const dadosIa = JSON.stringify(
    mascararPii({
      dataDeHoje: dtBr(dataRef),
      totais: estatisticas,
      itens: destaques.slice(0, 8).map((x) => ({
        empresa: x.empresa,
        gravidade: x.severidade,
        assunto: x.titulo,
        ...(x.prazo ? { prazo: x.prazo } : {}),
      })),
    }),
  );
  const assinatura = createHash('sha256').update(dadosIa).digest('hex');

  let textoIa: string | undefined;
  if (temTabelaBriefing && !opcoes.forcar) {
    const cache = arm.db
      .prepare(`SELECT conteudo_json FROM briefings_diarios WHERE data_ref = ? AND usou_ia = 1`)
      .get(dataRef) as { conteudo_json: string } | undefined;
    if (cache) {
      try {
        const c = JSON.parse(cache.conteudo_json) as { textoIa?: string; assinatura?: string };
        if (c.assinatura === assinatura) textoIa = c.textoIa;
      } catch {
        /* cache corrompido: ignora */
      }
    }
  }

  if (!textoIa && opcoes.usarIa && estatisticas.empresas > 0) {
    try {
      const cfgIa = await lerIaCofre(arm);
      if (cfgIa && cfgIa.modelo && cfgIa.baseUrl) {
        const resp = await executarChatComFerramentas(
          cfgIa,
          'Você resume a fila de trabalho de um departamento pessoal. Escreva no máximo 5 linhas em português claro, ' +
            'na ordem de urgência. Use somente o JSON recebido: não calcule, não crie valores, datas, nomes nem obrigações.',
          [{ role: 'user', content: dadosIa }],
          [],
          async () => ({}),
          1,
        );
        const t = resp.resposta?.trim();
        if (t && t.length > 20 && textoIaFielAosDados(t, dadosIa)) textoIa = t;
      }
    } catch {
      /* sem IA: o resumo local já está pronto */
    }
  }

  const geradoEm = new Date().toISOString();
  if (temTabelaBriefing) {
    arm.db
      .prepare(
        `INSERT OR REPLACE INTO briefings_diarios (data_ref, conteudo_json, usou_ia, gerado_em)
         VALUES (?, ?, ?, ?)`,
      )
      .run(dataRef, JSON.stringify({ resumoExecutivo, estatisticas, destaques, textoIa, assinatura }), textoIa ? 1 : 0, geradoEm);
  }

  return {
    dataRef,
    usouIa: Boolean(textoIa),
    geradoEm,
    resumoExecutivo,
    ...(textoIa ? { textoIa } : {}),
    estatisticas,
    destaques,
  };
}
