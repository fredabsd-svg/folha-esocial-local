/**
 * Consultas para a interface: painel, eventos, trabalhadores e importações.
 */
import { ultimoDiaMes } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento, DB } from '../db/armazenamento.js';
import { afastamentos, cadastro, contrato, descricaoAfastamento, desligamento, rubrica, vinculos } from '../dominio/cadastros.js';
import { desc, txt, um } from '../xml/arvore.js';
import { Dados, type EvCarregado } from '../dominio/dados.js';
import { montarFolha, pagamentos, type TrabalhadorFolha } from '../dominio/folha.js';
import { infoEvento } from '../esocial/catalogo.js';

/**
 * Carrega de uma vez os eventos cadastrais. Sem isso, cada trabalhador dispara
 * uma consulta própria por tipo de evento (N+1).
 */
function precarregarCadastros(d: Dados) {
  for (const t of ['S-2200', 'S-2205', 'S-2206', 'S-2300', 'S-2306', 'S-2230', 'S-2299', 'S-2399']) d.todos(t);
}

const memorias = new WeakMap<DB, { revisao: string; valores: Map<string, unknown> }>();

/** Reaproveita um resultado derivado enquanto nada for gravado na base. */
function memorizar<T>(db: DB, chave: string, calcular: () => T): T {
  const { n } = db.prepare('SELECT total_changes() AS n').get() as { n: number };
  const revisao = `${n}|${String(db.pragma('data_version', { simple: true }))}`;
  let memoria = memorias.get(db);
  if (!memoria || memoria.revisao !== revisao || memoria.valores.size > 200) {
    memoria = { revisao, valores: new Map() };
    memorias.set(db, memoria);
  }
  if (!memoria.valores.has(chave)) memoria.valores.set(chave, calcular());
  return memoria.valores.get(chave) as T;
}

/** Vínculo que vale na data: o de início mais recente até ela (cobre readmissão). */
function vinculoPrincipal<T extends { dtInicio?: string }>(lista: T[], ateData: string): T | undefined {
  const ordenados = [...lista].sort((a, b) => (a.dtInicio ?? '').localeCompare(b.dtInicio ?? ''));
  return ordenados.filter((v) => (v.dtInicio ?? '') <= ateData).pop() ?? ordenados[0];
}

/** Nome informado no próprio S-1200 (trabalhador sem S-2200/S-2300). */
function nomeDaRemuneracao(eventos: EvCarregado[]) {
  for (let i = eventos.length - 1; i >= 0; i--) {
    const c = um(eventos[i].raiz, 'ideTrabalhador/infoComplem/nmTrab');
    if (c) return { ev: eventos[i], c };
  }
  return undefined;
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/**
 * Competência de folha de um evento: remuneração, fechamento, totalizador ou rescisão.
 * Pagamento (S-1210) fica de fora: o mês que só tem pagamento não é a última folha.
 */
const COMPETENCIA_FOLHA = `CASE
  WHEN tipo IN ('S-1200','S-1298','S-1299','S-5001','S-5003') THEN per_apur
  WHEN tipo IN ('S-2299','S-2399') THEN substr(data_ref, 1, 7)
END`;

export function listarEmpresas(db: DB) {
  const empresas = db.prepare('SELECT * FROM empresas ORDER BY coalesce(razao_social, chave)').all() as Array<Record<string, unknown>>;
  const stats = db
    .prepare(
      `SELECT emp_chave, count(*) AS eventos, count(DISTINCT cpf) AS trabalhadores, max(${COMPETENCIA_FOLHA}) AS ultima
         FROM eventos WHERE situacao = 'ativo' GROUP BY emp_chave`,
    )
    .all() as Array<{ emp_chave: string; eventos: number; trabalhadores: number; ultima: string }>;
  const m = new Map(stats.map((s) => [s.emp_chave, s]));
  return empresas.map((e) => {
    const chave = String(e.chave ?? '');
    return { ...e, chave, estatisticas: m.get(chave) ?? { eventos: 0, trabalhadores: 0, ultima: null } };
  });
}

export function competencias(db: DB, empresa: string) {
  return new Dados(db, empresa).competencias();
}

export interface ResumoCarteiraEmpresa {
  emp_chave: string;
  fechada_ultima: boolean;
  tem_s1010: boolean;
  tem_s2200: boolean;
  xsd_invalidos: number;
  conflitos: number;
  pendencias_estimadas: number;
}

/**
 * Resumo agregado de toda a carteira em 1 única consulta SQL por emp_chave,
 * evitando montar a folha para N empresas.
 */
export function resumoCarteira(arm: Armazenamento): Map<string, ResumoCarteiraEmpresa> {
  const linhas = arm.db
    .prepare(
      `WITH ev_agg AS (
         SELECT
           emp_chave,
           max(CASE WHEN situacao = 'ativo' THEN ${COMPETENCIA_FOLHA} END) AS ultima_comp,
           max(CASE WHEN situacao = 'ativo' AND tipo = 'S-1010' THEN 1 ELSE 0 END) AS tem_s1010,
           max(CASE WHEN situacao = 'ativo' AND tipo IN ('S-2200','S-2300') THEN 1 ELSE 0 END) AS tem_s2200,
           sum(CASE WHEN situacao = 'ativo' AND xsd_status = 'invalido' THEN 1 ELSE 0 END) AS xsd_invalidos
         FROM eventos
         WHERE emp_chave IS NOT NULL
         GROUP BY emp_chave
       ),
       conf_agg AS (
         SELECT e.emp_chave, count(*) AS conflitos
         FROM conflitos c
         JOIN eventos e ON e.evento_id = c.evento_id
         WHERE e.emp_chave IS NOT NULL
         GROUP BY e.emp_chave
       ),
       fech_ultima AS (
         SELECT
           a.emp_chave,
           CASE
             WHEN a.ultima_comp IS NULL THEN 0
             WHEN (
               SELECT e2.tipo FROM eventos e2 LEFT JOIN recibos r2 ON r2.evento_id = e2.evento_id
               WHERE e2.emp_chave = a.emp_chave
                 AND e2.situacao = 'ativo'
                 AND e2.per_apur = a.ultima_comp
                 AND e2.tipo IN ('S-1299','S-1298')
               ORDER BY coalesce(replace(replace(replace(substr(r2.dh_processamento, 1, 19), '-', ''), 'T', ''), ':', ''), substr(e2.evento_id, 18, 19)) DESC,
                 substr(e2.evento_id, 18, 19) DESC, e2.id DESC
               LIMIT 1
             ) = 'S-1299' THEN 1
             ELSE 0
           END AS fechada_ultima
         FROM ev_agg a
       )
       SELECT
         emp.chave AS emp_chave,
         coalesce(f.fechada_ultima, 0) AS fechada_ultima,
         coalesce(a.tem_s1010, 0) AS tem_s1010,
         coalesce(a.tem_s2200, 0) AS tem_s2200,
         coalesce(a.xsd_invalidos, 0) AS xsd_invalidos,
         coalesce(c.conflitos, 0) AS conflitos,
         (
           coalesce(a.xsd_invalidos, 0) +
           coalesce(c.conflitos, 0) +
           (CASE WHEN a.ultima_comp IS NOT NULL AND coalesce(f.fechada_ultima, 0) = 0 THEN 1 ELSE 0 END) +
           (CASE WHEN a.ultima_comp IS NOT NULL AND coalesce(a.tem_s1010, 0) = 0 THEN 1 ELSE 0 END) +
           (CASE WHEN a.ultima_comp IS NOT NULL AND coalesce(a.tem_s2200, 0) = 0 THEN 1 ELSE 0 END) +
           (CASE WHEN emp.razao_social IS NULL OR trim(emp.razao_social) = '' THEN 1 ELSE 0 END)
         ) AS pendencias_estimadas
       FROM empresas emp
       LEFT JOIN ev_agg a ON a.emp_chave = emp.chave
       LEFT JOIN conf_agg c ON c.emp_chave = emp.chave
       LEFT JOIN fech_ultima f ON f.emp_chave = emp.chave`,
    )
    .all() as Array<{
    emp_chave: string;
    fechada_ultima: number;
    tem_s1010: number;
    tem_s2200: number;
    xsd_invalidos: number;
    conflitos: number;
    pendencias_estimadas: number;
  }>;

  const mapa = new Map<string, ResumoCarteiraEmpresa>();
  for (const l of linhas) {
    mapa.set(l.emp_chave, {
      emp_chave: l.emp_chave,
      fechada_ultima: l.fechada_ultima === 1,
      tem_s1010: l.tem_s1010 === 1,
      tem_s2200: l.tem_s2200 === 1,
      xsd_invalidos: l.xsd_invalidos,
      conflitos: l.conflitos,
      pendencias_estimadas: l.pendencias_estimadas,
    });
  }
  return mapa;
}

export function painel(db: DB, tab: Tabelas, empresa?: string, selecionada?: string) {
  const contagensEventos = db
    .prepare(
      `SELECT
         coalesce(sum(CASE WHEN situacao = 'ativo' THEN 1 ELSE 0 END), 0) AS ativos,
         coalesce(sum(CASE WHEN situacao <> 'ativo' THEN 1 ELSE 0 END), 0) AS inativos
       FROM eventos`,
    )
    .get() as { ativos: number; inativos: number };
  const geral = {
    empresas: (db.prepare('SELECT count(*) n FROM empresas').get() as { n: number }).n,
    importacoes: (db.prepare('SELECT count(*) n FROM importacoes').get() as { n: number }).n,
    eventos: contagensEventos.ativos,
    eventosInativos: contagensEventos.inativos,
    relatorios: (db.prepare('SELECT count(*) n FROM relatorios_gerados').get() as { n: number }).n,
  };
  const ultimasImportacoes = db
    .prepare('SELECT id, nome_arquivo, importado_em, status, qtd_eventos, qtd_eventos_novos, periodo_inicio, periodo_fim FROM importacoes ORDER BY id DESC LIMIT 6')
    .all();
  if (!empresa) return { geral, ultimasImportacoes };
  const d = new Dados(db, empresa);
  const periodos = d
    .competencias()
    .filter((c) => /^\d{4}(-\d{2})?$/.test(c))
    .sort((a, b) => b.localeCompare(a));
  // Limita o custo sem ocultar o período selecionado.
  const inicio = Math.max(0, periodos.indexOf(selecionada ?? '') - 20);
  const comps = periodos.slice(inicio, inicio + 24);
  const porTipo = db
    .prepare(`SELECT tipo, count(*) n FROM eventos WHERE emp_chave = ? AND situacao = 'ativo' GROUP BY tipo ORDER BY tipo`)
    .all(empresa);
  const marcaTabelas = JSON.stringify(tab);
  const resumirCompetencia = (c: string) => {
    const ind = /^\d{4}$/.test(c) ? '2' : '1';
    const f = montarFolha(d, tab, c, ind);
    const fech = [...d.doPeriodo('S-1299', c, ind), ...d.doPeriodo('S-1298', c, ind)].sort((a, b) => a.ordem.localeCompare(b.ordem)).pop();
    // Sem demonstrativo não há total: ausente, e não zero.
    const soma = (k: 'proventos' | 'descontos' | 'liquido') =>
      f.length ? f.reduce((a, t) => a + (typeof t[k].v === 'number' ? Math.round((t[k].v as number) * 100) : 0), 0) / 100 : null;
    const dms = f.flatMap(t => t.dms);
    const pagos = dms.filter(dm => typeof dm.pago.v === 'number');
    const conciliados = pagos.filter(dm => ['ok', 'arredondamento'].includes(dm.conferenciaLiquido.status));
    return {
      competencia: c,
      demonstrativos: dms.length,
      pagamentosIdentificados: pagos.length,
      conciliados: conciliados.length,
      incompletos: f.filter(t => t.conferencias.some(cf => cf.status === 'incompleto')).length,
      totaisParciais: f.some(t => [t.proventos, t.descontos, t.liquido].some(v => typeof v.v !== 'number' || !!v.c?.incompleto?.length)),
      trabalhadores: f.length,
      proventos: soma('proventos'),
      descontos: soma('descontos'),
      liquido: soma('liquido'),
      pago: pagos.length ? pagos.reduce((a,dm) => a + Math.round(Number(dm.pago.v) * 100), 0) / 100 : null,
      divergencias: f.reduce((a, t) => a + t.pendencias.filter((p) => p.categoria === 'divergencia').length, 0),
      pendencias: f.reduce((a, t) => a + t.pendencias.filter((p) => p.nivel !== 'info').length, 0),
      fechamento: fech ? (fech.tipo === 'S-1299' ? 'fechada' : 'reaberta') : 'sem S-1299',
    };
  };
  const resumo = comps.map((c) => memorizar(db, `painel|${empresa}|${c}|${marcaTabelas}`, () => resumirCompetencia(c)));
  return { geral, ultimasImportacoes, empresa: { porTipo, competencias: comps, resumo, totalPeriodos: periodos.length } };
}

export interface FiltroEventos {
  empresa?: string;
  tipo?: string;
  cpf?: string;
  q?: string;
  rubrica?: string;
  perIni?: string;
  perFim?: string;
  situacao?: string;
  importacao?: string;
  pagina?: string;
}

export function buscarEventos(db: DB, f: FiltroEventos) {
  const cond: string[] = [];
  const args: unknown[] = [];
  if (f.empresa) {
    cond.push('e.emp_chave = ?');
    args.push(f.empresa);
  }
  if (f.tipo) {
    cond.push('e.tipo = ?');
    args.push(f.tipo);
  }
  if (f.cpf) {
    cond.push('e.cpf LIKE ?');
    args.push(`%${f.cpf.replace(/\D/g, '')}%`);
  }
  if (f.situacao) {
    cond.push('e.situacao = ?');
    args.push(f.situacao);
  }
  if (f.perIni) {
    cond.push("coalesce(e.per_apur, substr(e.data_ref,1,7)) >= ?");
    args.push(f.perIni);
  }
  if (f.perFim) {
    cond.push("coalesce(e.per_apur, substr(e.data_ref,1,7)) <= ?");
    args.push(f.perFim);
  }
  if (f.rubrica) {
    cond.push('e.arvore_json LIKE ?');
    args.push(`%{"n":"codRubr","t":"${f.rubrica.replace(/["%_\\]/g, '')}"}%`);
  }
  if (f.importacao) {
    cond.push('e.id IN (SELECT evento_pk FROM ocorrencias WHERE importacao_id = ?)');
    args.push(Number(f.importacao));
  }
  if (f.q) {
    const q = f.q.replace(/["\\]/g, '');
    const padrao = `%${q.replace(/[%_]/g, '\\$&')}%`;
    const digitos = /^[\d.\-/\s]+$/.test(q) ? q.replace(/\D/g, '') : '';
    // Recorta só o valor de nmTrab: um LIKE no JSON inteiro casaria texto de outros campos.
    const marca = '"n":"nmTrab","t":"';
    const resto = `substr(e.arvore_json, instr(e.arvore_json, '${marca}') + ${marca.length})`;
    const nome = `CASE WHEN instr(e.arvore_json, '${marca}') > 0 THEN substr(${resto}, 1, instr(${resto}, '"') - 1) END`;
    cond.push(`(e.evento_id LIKE ? ESCAPE '\\' OR e.cpf LIKE ? ESCAPE '\\' OR e.matricula LIKE ? ESCAPE '\\' OR ${nome} LIKE ? ESCAPE '\\')`);
    args.push(padrao, digitos ? `%${digitos}%` : padrao, padrao, padrao);
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) n FROM eventos e ${where}`).get(...args) as { n: number }).n;
  const pagina = Math.max(1, Number(f.pagina ?? 1) || 1);
  const itens = db
    .prepare(
      `SELECT e.id, e.evento_id, e.tipo, e.tag, e.emp_chave, e.cpf, e.matricula, e.per_apur, e.ind_apuracao, e.data_ref, e.ind_retif,
              e.situacao, e.situacao_motivo, e.versao_leiaute, e.xsd_status, e.origem, r.nr_recibo
         FROM eventos e LEFT JOIN recibos r ON r.evento_id = e.evento_id ${where}
        ORDER BY coalesce(e.per_apur, e.data_ref) DESC, e.tipo, e.id DESC LIMIT 100 OFFSET ?`,
    )
    .all(...args, (pagina - 1) * 100) as Array<Record<string, unknown>>;
  return { total, pagina, itens: itens.map((i) => ({ ...i, nome_evento: infoEvento(String(i.tag ?? '')).nome })) };
}

export function detalheEvento(db: DB, id: number) {
  const e = db.prepare('SELECT * FROM eventos WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!e) return undefined;
  const recibo = db.prepare('SELECT * FROM recibos WHERE evento_id = ?').get(e.evento_id);
  const ocorrencias = db
    .prepare(
      `SELECT o.importacao_id, i.nome_arquivo, i.importado_em, a.caminho FROM ocorrencias o
         JOIN importacoes i ON i.id = o.importacao_id JOIN arquivos_xml a ON a.id = o.arquivo_xml_id
        WHERE o.evento_pk = ? ORDER BY o.importacao_id`,
    )
    .all(id);
  const relacionados = e.chave_natural
    ? db
        .prepare(
          `SELECT id, evento_id, tipo, situacao, situacao_motivo FROM eventos
            WHERE (substituido_por = ? OR id = ? OR chave_natural = ?) AND id <> ? ORDER BY id`,
        )
        .all(id, e.substituido_por ?? -1, e.chave_natural, id)
    : db
        .prepare(
          `SELECT id, evento_id, tipo, situacao, situacao_motivo FROM eventos
            WHERE (substituido_por = ? OR id = ?) AND id <> ? ORDER BY id`,
        )
        .all(id, e.substituido_por ?? -1, id);
  const conflitos = db.prepare('SELECT * FROM conflitos WHERE evento_id = ?').all(e.evento_id);
  const { arvore_json, ...resto } = e;
  return {
    ...resto,
    nome_evento: infoEvento(String(e.tag)).nome,
    arvore: JSON.parse(String(arvore_json)),
    recibo,
    ocorrencias,
    relacionados,
    conflitos,
  };
}

export function listarTrabalhadores(db: DB, tab: Tabelas, empresa: string, competencia?: string, q?: string) {
  const d = new Dados(db, empresa);
  precarregarCadastros(d);
  const todosVinculos = vinculos(d);
  const vinculosPorCpf = new Map<string, typeof todosVinculos>();
  const cpfs = new Set<string>();
  for (const v of todosVinculos) {
    cpfs.add(v.cpf);
    const lista = vinculosPorCpf.get(v.cpf);
    if (lista) lista.push(v);
    else vinculosPorCpf.set(v.cpf, [v]);
  }
  const s1200PorCpf = new Map<string, EvCarregado[]>();
  for (const e of d.todos('S-1200')) {
    if (!e.cpf) continue;
    cpfs.add(e.cpf);
    const lista = s1200PorCpf.get(e.cpf);
    if (lista) lista.push(e);
    else s1200PorCpf.set(e.cpf, [e]);
  }
  const anual = competencia?.length === 4;
  const refData = competencia ? ultimoDiaMes(anual ? competencia + '-12' : competencia) : new Date().toISOString().slice(0, 10);
  const folha = new Map<string, TrabalhadorFolha>(competencia ? montarFolha(d, tab, competencia, anual ? '2' : '1').map((t) => [t.cpf, t]) : []);
  for (const cpf of folha.keys()) cpfs.add(cpf);
  const termo = q ? semAcento(q.trim()) : '';
  // Só trata a busca como CPF quando ela é um número: "M001" não pode casar com todo CPF que contenha 001.
  const termoDigitos = /^[\d.\-\s]+$/.test(termo) ? termo.replace(/\D/g, '') : '';
  const r = [];
  for (const cpf of cpfs) {
    const vinc = vinculosPorCpf.get(cpf) ?? [];
    const s1200s = s1200PorCpf.get(cpf) ?? [];
    const principal = vinculoPrincipal(vinc, refData);
    const mat = principal?.matricula ?? s1200s[0]?.matricula;
    const cad = cadastro(d, cpf, refData, nomeDaRemuneracao(s1200s));
    if (termo) {
      const bate =
        semAcento(String(cad.nome.v ?? '')).includes(termo) ||
        (!!termoDigitos && cpf.includes(termoDigitos)) ||
        semAcento(mat ?? '').includes(termo);
      if (!bate) continue;
    }
    const ctr = contrato(d, cpf, mat, refData);
    const desl = desligamento(d, cpf, mat);
    const desligado = !!desl?.dataRef && desl.dataRef <= refData;
    let ultimaRemuneracao: string | null = null;
    for (const e of s1200s) {
      if (e.perApur && (!ultimaRemuneracao || e.perApur > ultimaRemuneracao)) ultimaRemuneracao = e.perApur;
    }
    const f = folha.get(cpf);
    const admissaoFutura = typeof ctr.dtAdm.v === 'string' && ctr.dtAdm.v > refData;
    r.push({
      cpf,
      nome: cad.nome,
      matricula: mat ?? null,
      categoria: ctr.codCateg.v,
      cargo: ctr.cargo.v,
      admissao: ctr.dtAdm.v,
      desligamento: desl?.dataRef ?? null,
      desligadoNaCompetencia: desligado,
      temVinculo: vinc.length > 0,
      ultimaRemuneracao,
      situacao:
        f?.situacao.v ??
        (desligado ? 'Desligado' : admissaoFutura ? 'Admitido depois da competência' : vinc.length ? 'Com vínculo' : 'Sem vínculo importado'),
      liquido: f?.liquido.v ?? null,
      pendencias: f ? f.pendencias.filter((p) => p.nivel !== 'info').length : null,
    });
  }
  return r.sort((a, b) => String(a.nome.v ?? a.cpf).localeCompare(String(b.nome.v ?? b.cpf), 'pt-BR'));
}

export function detalheTrabalhador(db: DB, tab: Tabelas, empresa: string, cpf: string) {
  const d = new Dados(db, empresa);
  const hoje = new Date().toISOString().slice(0, 10);
  const vinc = vinculos(d).filter((v) => v.cpf === cpf);
  const mat = vinculoPrincipal(vinc, hoje)?.matricula;
  const cad = cadastro(d, cpf, hoje, nomeDaRemuneracao(d.doTrabalhador('S-1200', cpf)));
  const historicoContratual = [
    ...d.doTrabalhador('S-2200', cpf),
    ...d.doTrabalhador('S-2206', cpf),
    ...d.doTrabalhador('S-2300', cpf),
    ...d.doTrabalhador('S-2306', cpf),
  ]
    .sort((a, b) => (a.dataRef ?? '').localeCompare(b.dataRef ?? ''))
    .map((e) => {
      const c = contrato(d, cpf, e.matricula, e.dataRef ?? hoje);
      return { eventoPk: e.pk, tipo: e.tipo, data: e.dataRef, cargo: c.cargo, salario: c.salario, categoria: c.codCateg };
    });
  const afs = afastamentos(d, cpf, mat).map((a) => ({
    inicio: a.ini ?? null,
    fim: a.fim ?? null,
    motivo: a.codMot ? `${a.codMot} - ${descricaoAfastamento(a.codMot)}` : null,
    periodoAquisitivo: a.perAquisIni ? `${a.perAquisIni} a ${a.perAquisFim}` : null,
    eventoPk: a.evIni?.pk ?? a.evFim?.pk,
  }));
  const desl = desligamento(d, cpf, mat);
  const rescisoes = [...d.doTrabalhador('S-2299', cpf), ...d.doTrabalhador('S-2399', cpf)]
    .filter(e => e.dataRef).map(e => e.dataRef!.slice(0, 7) + '|1');
  const comps = [...new Set([
    ...d.doTrabalhador('S-1200', cpf).filter(e => e.perApur).map(e => e.perApur + '|' + (e.indApuracao ?? '1')),
    ...rescisoes,
  ])].sort().reverse();
  const remuneracoes = comps.map((k) => {
    const [per, ind] = k.split('|');
    const t = montarFolha(d, tab, per, ind, { cpfs: [cpf] })[0];
    return {
      competencia: per,
      indApuracao: ind,
      proventos: t?.proventos,
      descontos: t?.descontos,
      liquido: t?.liquido,
      pago: t?.pago,
      demonstrativos: t?.dms.map((x) => x.ideDmDev) ?? [],
      divergencias: t?.pendencias.filter((p) => p.categoria === 'divergencia').length ?? 0,
      incompletas: t?.conferencias.filter((c) => c.status === 'incompleto').length ?? 0,
      semPagamento: t?.dms.filter((x) => !x.pagamento).length ?? 0,
    };
  });
  return {
    cpf,
    nome: cad.nome,
    nascimento: cad.nascimento,
    dependentesIrrf: cad.dependentesVal,
    vinculos: vinc.map((v) => ({ matricula: v.matricula, origem: v.origem, inicio: v.dtInicio, categoria: v.codCateg, eventoPk: v.ev.pk })),
    historicoContratual,
    afastamentos: afs,
    desligamento: desl ? { data: desl.dataRef, tipo: desl.tipo, eventoPk: desl.pk } : null,
    remuneracoes,
    pagamentos: pagamentos(d, cpf).map((p) => ({ dtPgto: p.dtPgto, tpPgto: p.tpPgto, perRef: p.perRef, ideDmDev: p.ideDmDev, vrLiq: p.vrLiq, eventoPk: p.ev.pk })),
    eventos: db
      .prepare(
        `SELECT id, evento_id, tipo, per_apur, data_ref, situacao FROM eventos WHERE emp_chave = ? AND cpf = ? ORDER BY coalesce(per_apur, data_ref) DESC, tipo`,
      )
      .all(empresa, cpf),
  };
}

/**
 * O que falta no cadastro para os relatórios ficarem completos: trabalhadores sem
 * S-2200/S-2300 (nome, cargo, salário, admissão, dependentes) e rubricas sem
 * descrição (S-1010 não importado). Inclui os já complementados, para edição.
 */
export function pendenciasCadastro(db: DB, empresa: string) {
  const d = new Dados(db, empresa);
  precarregarCadastros(d);
  const hoje = new Date().toISOString().slice(0, 10);
  const cpfs = new Map<string, string | undefined>();
  for (const t of ['S-1200', 'S-2299', 'S-2206', 'S-1210']) for (const e of d.todos(t)) if (e.cpf && !cpfs.has(e.cpf)) cpfs.set(e.cpf, e.matricula);
  const todosVinculos = vinculos(d);
  const cpfsComVinculo = new Set<string>();
  for (const v of todosVinculos) {
    cpfs.set(v.cpf, v.matricula);
    cpfsComVinculo.add(v.cpf);
  }
  const trabalhadores = [];
  for (const [cpf, mat] of cpfs) {
    const temVinculo = cpfsComVinculo.has(cpf);
    const cad = cadastro(d, cpf, hoje, nomeDaRemuneracao(d.doTrabalhador('S-1200', cpf)));
    const ctr = contrato(d, cpf, mat, hoje);
    const campos = { nome: cad.nome, cargo: ctr.cargo, cbo: ctr.cbo, salario: ctr.salario, data_admissao: ctr.dtAdm, dependentes_irrf: cad.dependentesVal };
    if (temVinculo && Object.values(campos).every((v) => v.o === 'xml' || v.o === 'calculado')) continue;
    trabalhadores.push({ cpf, matricula: mat ?? null, temVinculo, campos });
  }
  const chaves = new Map<string, { codRubr: string; ideTabRubr: string; per: string }>();
  for (const tipo of ['S-1200', 'S-2299']) {
    for (const ev of d.todos(tipo)) {
      for (const it of [...desc(ev.raiz, 'itensRemun'), ...desc(ev.raiz, 'detVerbas')]) {
        const codRubr = txt(it, 'codRubr') ?? '';
        const ideTabRubr = txt(it, 'ideTabRubr') ?? '';
        const per = ev.perApur ?? (ev.dataRef ?? '').slice(0, 7);
        const k = `${codRubr}|${ideTabRubr}`;
        if (!chaves.has(k) || per > chaves.get(k)!.per) chaves.set(k, { codRubr, ideTabRubr, per });
      }
    }
  }
  const rubricas = [];
  for (const { codRubr, ideTabRubr, per } of chaves.values()) {
    const r = rubrica(d, codRubr, ideTabRubr, per);
    if (r.dsc.o === 'xml') continue;
    rubricas.push({ codRubr, ideTabRubr, natureza: r.nat ?? null, tipo: r.tp ?? null, descricao: r.dsc, origemDados: r.encontrada ? 'recibo' : 'nenhum' });
  }
  rubricas.sort((a, b) => a.codRubr.localeCompare(b.codRubr, 'pt-BR', { numeric: true }));
  trabalhadores.sort((a, b) => (a.matricula ?? a.cpf).localeCompare(b.matricula ?? b.cpf, 'pt-BR', { numeric: true }));
  return { trabalhadores, rubricas };
}

/** Diagnóstico de cobertura: quais eventos-chave faltam para relatórios completos. */
export function coberturaEmpresa(db: DB, empresa: string) {
  const n = (tipo: string) =>
    (db.prepare("SELECT count(*) n FROM eventos WHERE emp_chave = ? AND tipo = ? AND situacao = 'ativo'").get(empresa, tipo) as { n: number }).n;
  const rubRecibo = (db.prepare('SELECT count(DISTINCT cod_rubr) n FROM rubricas_recibo WHERE emp_chave = ?').get(empresa) as { n: number }).n;
  const emp = db.prepare('SELECT razao_social FROM empresas WHERE chave = ?').get(empresa) as { razao_social: string | null } | undefined;
  const pend = memorizar(db, `cadastro|${empresa}`, () => pendenciasCadastro(db, empresa));
  return {
    s1000: n('S-1000'),
    s1010: n('S-1010'),
    rubricasDoRecibo: rubRecibo,
    s2200: n('S-2200') + n('S-2300'),
    razaoSocial: !!emp?.razao_social,
    trabalhadoresSemCadastro: pend.trabalhadores.filter((t) => !t.temVinculo && t.campos.nome.o === 'ausente').length,
    rubricasSemDescricao: pend.rubricas.filter((r) => r.descricao.o !== 'complementado').length,
  };
}

export function detalheImportacao(db: DB, id: number) {
  const imp = db.prepare('SELECT * FROM importacoes WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!imp) return undefined;
  const arquivos = db.prepare('SELECT id, caminho, tamanho, status, mensagem, qtd_eventos FROM arquivos_xml WHERE importacao_id = ? ORDER BY id').all(id);
  const porTipo = db
    .prepare(
      `SELECT e.tipo, e.situacao, count(*) n FROM ocorrencias o JOIN eventos e ON e.id = o.evento_pk
        WHERE o.importacao_id = ? GROUP BY e.tipo, e.situacao ORDER BY e.tipo`,
    )
    .all(id);
  const xsd = db
    .prepare(
      `SELECT e.xsd_status, count(*) n FROM ocorrencias o JOIN eventos e ON e.id = o.evento_pk WHERE o.importacao_id = ? GROUP BY e.xsd_status`,
    )
    .all(id);
  const competencias = db
    .prepare(
      `SELECT e.emp_chave, e.per_apur, e.tipo, count(DISTINCT e.cpf) trabalhadores, count(*) n FROM ocorrencias o JOIN eventos e ON e.id = o.evento_pk
        WHERE o.importacao_id = ? AND e.tipo IN ('S-1200','S-1210','S-1299','S-2299','S-5001','S-5002','S-5003','S-5011','S-5012','S-5013') GROUP BY e.emp_chave, e.per_apur, e.tipo ORDER BY e.per_apur`,
    )
    .all(id);
  const solicitacao = imp.solicitacao_id ? db.prepare('SELECT * FROM solicitacoes WHERE id = ?').get(imp.solicitacao_id) : null;
  const { resumo_json, ...resto } = imp;
  return { ...resto, resumo: resumo_json ? JSON.parse(String(resumo_json)) : null, arquivos, porTipo, xsd, competencias, solicitacao };
}
