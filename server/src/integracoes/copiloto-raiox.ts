/**
 * Raio-X determinístico da empresa, auditoria das rubricas S-1010 e rascunho de cobrança.
 */
import { ultimoDiaMes } from '../calculo/regras.js';
import type { Tabelas } from '../calculo/tabelas.js';
import { calcularProvaReal, type ResultadoProvaReal } from '../automacao/prova-real.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { afastamentos, desligamento, empregador, rubrica, versoesTabela, vinculos } from '../dominio/cadastros.js';
import { Dados, num, str } from '../dominio/dados.js';
import { fmt, montarFolha } from '../dominio/folha.js';
import { NAT_RUBR } from '../esocial/catalogo.js';
import { pendenciasCadastro } from '../servicos/consultas.js';
import { desc, txt, um } from '../xml/arvore.js';
import { monitorEnviosEsocial } from './esocial-ws.js';

// ------------------------------------------------------------------ 2. Auditoria S-1010

export interface AlertaRubricaS1010 {
  codRubr: string;
  descricao: string;
  natRubr: string;
  codIncCP: string;
  codIncIRRF: string;
  codIncFGTS: string;
  severidade: 'erro' | 'alerta';
  motivo: string;
}

export interface ResultadoAuditoriaS1010 {
  totalS1010: number;
  semS1010: string[];
  alertas: AlertaRubricaS1010[];
}

/**
 * Naturezas da Tabela 03 cuja verba é salarial sem discussão relevante, para CP e FGTS.
 * Ficam de fora, de propósito, para não mandar o contador mexer em rubrica certa:
 * 1005 (direito de arena, natureza civil), 1006 (intervalo não concedido, incidência discutida),
 * 1009 (complemento de salário-família pago além do valor legal, depende do caso) e
 * 1409 (salário-família, que não é base).
 */
const NAT_SALARIAIS_CP_FGTS = new Set([
  '1000', // Salário, vencimento, soldo
  '1002', // Descanso semanal remunerado
  '1003', // Horas extraordinárias
  '1012', // DSR e feriado
  '1016', // Férias
  '1017', // Terço constitucional de férias
  '1020', // Férias com o adicional constitucional (natureza encerrada em 30/04/2023)
  '1201', // Adicional de função / cargo de confiança
  '1202', // Adicional de insalubridade
  '1203', // Adicional de periculosidade
  '1205', // Adicional noturno
  '1207', // Comissões, porcentagens, produção
  '5001', // 13º salário
]);

/** Retenção de IRRF na Tabela 21: comum, exigibilidade suspensa (90xx) e depósito judicial (98xx). */
const INC_IRRF_RETENCAO = new Set(['31', '32', '33', '34', '9031', '9032', '9033', '9034', '9831', '9832', '9833', '9834']);

/** Os XMLs trazem "9" ou "09", "0" ou "00" para o mesmo código. */
const codInc = (v: string | undefined) => (v ? v.trim().padStart(2, '0') : '');

export function auditarRubricasS1010(arm: Armazenamento, empChave: string): ResultadoAuditoriaS1010 {
  const d = new Dados(arm.db, empChave);
  const mapaS1010 = versoesTabela(d, 'S-1010');
  const alertas: AlertaRubricaS1010[] = [];
  let totalS1010 = 0;

  for (const [chave, lista] of mapaS1010.entries()) {
    if (!lista.length) continue;
    totalS1010++;
    const maisRecente = [...lista].sort((a, b) => b.ini.localeCompare(a.ini))[0];
    const [codRubr] = chave.split('|');
    const dr = um(maisRecente.dados, 'dadosRubrica');

    const descricao = txt(dr, 'dscRubr') ?? `Rubrica ${codRubr}`;
    const natRubr = txt(dr, 'natRubr') ?? '';
    const tpRubr = txt(dr, 'tpRubr') ?? '';
    const codIncCP = codInc(txt(dr, 'codIncCP'));
    const codIncIRRF = codInc(txt(dr, 'codIncIRRF'));
    const codIncFGTS = codInc(txt(dr, 'codIncFGTS'));
    // Servidor em regime próprio tem a contribuição em codIncCPRP, e não em codIncCP/FGTS.
    const regimeProprio = !['', '00'].includes(codInc(txt(dr, 'codIncCPRP')));
    const descNat = NAT_RUBR[natRubr] ? `${natRubr} (${NAT_RUBR[natRubr]})` : natRubr || 'não informada';

    const pushAlerta = (severidade: 'erro' | 'alerta', motivo: string) => {
      alertas.push({
        codRubr,
        descricao,
        natRubr,
        codIncCP,
        codIncIRRF,
        codIncFGTS,
        severidade,
        motivo,
      });
    };

    // Regra 1: Naturezas tipicamente salariais sem incidência de INSS (CP) ou FGTS
    if (NAT_SALARIAIS_CP_FGTS.has(natRubr) && tpRubr === '1' && !regimeProprio) {
      if (codIncCP === '00' || !codIncCP) {
        const sev: 'erro' | 'alerta' = natRubr === '1017' ? 'alerta' : 'erro';
        pushAlerta(
          sev,
          `Natureza salarial ${descNat} parametrizada com codIncCP='${codIncCP || 'vazio'}' (sem incidência de INSS).` +
            (natRubr === '1017'
              ? ' O STF (Tema 985) considera devida a contribuição patronal sobre o terço de férias gozadas desde 15/09/2020.'
              : ' Risco de subapuração previdenciária na DCTFWeb, salvo se for a parcela sem incidência de uma verba desdobrada em duas rubricas.'),
        );
      }

      if (codIncFGTS === '00' || !codIncFGTS) {
        pushAlerta(
          'erro',
          `Natureza salarial ${descNat} parametrizada com codIncFGTS='${codIncFGTS || 'vazio'}' (sem incidência de FGTS). Risco de passivo trabalhista e diferença no FGTS Digital.`,
        );
      }

      if (codIncIRRF === '00' || codIncIRRF === '09') {
        pushAlerta(
          'alerta',
          `Natureza salarial ${descNat} marcada como isenta/não tributável de IRRF (codIncIRRF='${codIncIRRF}'). Confirme se há fundamento legal.`,
        );
      }
    }

    // Regra 2: 13º salário (5001) com incidência mensal (11) em vez de 13º (12)
    if (natRubr === '5001' && tpRubr === '1') {
      if (codIncCP === '11') {
        pushAlerta(
          'alerta',
          `Natureza 5001 (13º salário) com codIncCP='11' (mensal); o código esperado para 13º é '12'.`,
        );
      }
      if (codIncFGTS === '11') {
        pushAlerta(
          'alerta',
          `Natureza 5001 (13º salário) com codIncFGTS='11' (mensal); o código esperado para 13º é '12'.`,
        );
      }
      if (codIncIRRF === '11') {
        pushAlerta(
          'alerta',
          `Natureza 5001 (13º salário) com codIncIRRF='11' (mensal); o esperado para tributação exclusiva de 13º é '12'.`,
        );
      }
    }

    // Regra 3: Desconto de contribuição previdenciária (9201)
    if (natRubr === '9201') {
      if (codIncCP !== '31' && codIncCP !== '32') {
        pushAlerta(
          'erro',
          `Natureza 9201 (Contribuição previdenciária) deve usar codIncCP='31' (mensal) ou '32' (13º). Valor atual: '${codIncCP || 'vazio'}'.`,
        );
      }
      // tpRubr 1 é legítimo: devolução de desconto usa a mesma natureza e incidência do original.
      if (tpRubr === '3' || tpRubr === '4') {
        pushAlerta(
          'alerta',
          `Natureza 9201 está configurada como informativa (tpRubr='${tpRubr}'); o desconto previdenciário usa tpRubr='2' (Desconto).`,
        );
      }
    }

    // Regra 4: Desconto de IRRF (9203)
    if (natRubr === '9203') {
      if (!INC_IRRF_RETENCAO.has(codIncIRRF)) {
        pushAlerta(
          'erro',
          `Natureza 9203 (IRRF) deve usar codIncIRRF='31' (mensal), '32' (13º), '33' (férias) ou '34' (PLR). Valor atual: '${codIncIRRF || 'vazio'}'.`,
        );
      }
      if (tpRubr === '3' || tpRubr === '4') {
        pushAlerta(
          'alerta',
          `Natureza 9203 está configurada como informativa (tpRubr='${tpRubr}'); a retenção de IRRF usa tpRubr='2' (Desconto).`,
        );
      }
    }

    // Regra 5: Rubrica informativa (3/4) usando código de retenção/desconto
    if ((tpRubr === '3' || tpRubr === '4') && (codIncCP === '31' || codIncCP === '32' || codIncIRRF === '31')) {
      pushAlerta(
        'alerta',
        `Rubrica informativa (tpRubr='${tpRubr}') com incidência de desconto/retenção (CP='${codIncCP}', IRRF='${codIncIRRF}').`,
      );
    }
  }

  // Verificar rubricas em uso em S-1200, S-2299 e S-2399 sem S-1010 cadastrado
  const emUso = new Map<string, { codRubr: string; ideTabRubr: string; per: string }>();
  for (const tipo of ['S-1200', 'S-2299', 'S-2399'] as const) {
    for (const ev of d.todos(tipo)) {
      const per = ev.perApur ?? (ev.dataRef ?? '').slice(0, 7);
      for (const it of [...desc(ev.raiz, 'itensRemun'), ...desc(ev.raiz, 'detVerbas')]) {
        const codRubr = txt(it, 'codRubr') ?? '';
        const ideTabRubr = txt(it, 'ideTabRubr') ?? '';
        if (!codRubr) continue;
        const k = `${codRubr}|${ideTabRubr}`;
        if (!emUso.has(k) || per > emUso.get(k)!.per) {
          emUso.set(k, { codRubr, ideTabRubr, per });
        }
      }
    }
  }

  const semS1010Set = new Set<string>();
  for (const [k, info] of emUso.entries()) {
    const versoes = mapaS1010.get(k);
    if (versoes && versoes.length > 0) continue;

    semS1010Set.add(info.codRubr);
    const r = rubrica(d, info.codRubr, info.ideTabRubr, info.per || new Date().toISOString().slice(0, 7));
    const viaRecibo = r.encontrada;

    alertas.push({
      codRubr: info.codRubr,
      descricao: str(r.dsc) ?? `Rubrica ${info.codRubr} (tabela ${info.ideTabRubr || '—'})`,
      natRubr: r.nat ?? '',
      codIncCP: r.cp ?? '',
      codIncIRRF: r.ir ?? '',
      codIncFGTS: r.fgts ?? '',
      severidade: viaRecibo ? 'alerta' : 'erro',
      motivo: viaRecibo
        ? `Rubrica usada em remuneração/rescisão sem evento S-1010 importado (usando incidências parciais do recibo do eSocial; importe o S-1010 para auditoria completa).`
        : `Rubrica usada em remuneração/rescisão sem S-1010 cadastrado e sem dados no recibo; impede conferência de incidências e líquido.`,
    });
  }

  const semS1010 = [...semS1010Set].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  alertas.sort((a, b) => {
    if (a.severidade !== b.severidade) return a.severidade === 'erro' ? -1 : 1;
    return a.codRubr.localeCompare(b.codRubr, 'pt-BR', { numeric: true });
  });

  return { totalS1010, semS1010, alertas };
}

// ------------------------------------------------------------------ 3. Raio-X Determinístico de Empresa Nova

export interface CompetenciaRaioX {
  competencia: string;
  indApuracao: '1' | '2';
  trabalhadores: number;
  proventos: number | null;
  descontos: number | null;
  liquidoCalculado: number | null;
  liquidoPago: number | null;
  fechada: boolean;
  temS5011: boolean;
  temS5012: boolean;
  temS5013: boolean;
  divergencias: number;
  pendencias: number;
}

export interface ItemChecklistOnboarding {
  id: string;
  titulo: string;
  status: 'ok' | 'pendente' | 'alerta';
  detalhe: string;
  rota: string;
}

export interface RaioXEmpresa {
  empresa: {
    chave: string;
    nome: string | null;
    documento: string | null;
    classificacaoTributaria: string | null;
    qtdEstabelecimentos: number;
    qtdLotacoes: number;
  };
  saude: {
    nota: number;
    nivel: 'otima' | 'atencao' | 'critica';
    resumo: string;
  };
  forcaTrabalho: {
    total: number;
    ativos: number;
    desligados: number;
    afastados: number;
    semS2200: number;
  };
  competencias: CompetenciaRaioX[];
  rubricas: ResultadoAuditoriaS1010;
  monitorEnvios: ReturnType<typeof monitorEnviosEsocial>;
  checklistOnboarding: ItemChecklistOnboarding[];
}

export function construirRaioXEmpresa(arm: Armazenamento, empChave: string, tab: Tabelas): RaioXEmpresa {
  const d = new Dados(arm.db, empChave);
  const compsTodas = d
    .competencias()
    .filter((c) => /^\d{4}(-\d{2})?$/.test(c))
    .sort((a, b) => b.localeCompare(a));
  const compRef = compsTodas[0] ?? new Date().toISOString().slice(0, 7);
  const dataRef = compRef.length === 4 ? `${compRef}-12-31` : ultimoDiaMes(compRef);

  // 1) Dados cadastrais da empresa
  const infoEmp = empregador(d, compRef);
  const qtdEstabelecimentos = [...versoesTabela(d, 'S-1005').values()].filter((v) => v.length > 0).length;
  const qtdLotacoes = [...versoesTabela(d, 'S-1020').values()].filter((v) => v.length > 0).length;
  const temS1000 = !!infoEmp.versao;

  // 2) Força de trabalho
  const todosVinculos = vinculos(d);
  const cpfsComVinculo = new Set<string>();
  const matPorCpf = new Map<string, string | undefined>();
  for (const v of todosVinculos) {
    cpfsComVinculo.add(v.cpf);
    if (!matPorCpf.has(v.cpf)) matPorCpf.set(v.cpf, v.matricula);
  }
  const todosCpfs = new Set<string>(cpfsComVinculo);
  for (const tipo of ['S-1200', 'S-2299', 'S-2399'] as const) {
    for (const ev of d.todos(tipo)) {
      if (!ev.cpf) continue;
      todosCpfs.add(ev.cpf);
      if (!matPorCpf.has(ev.cpf) && ev.matricula) matPorCpf.set(ev.cpf, ev.matricula);
    }
  }

  let ativos = 0;
  let desligados = 0;
  let afastados = 0;
  let semS2200 = 0;

  for (const cpf of todosCpfs) {
    const mat = matPorCpf.get(cpf);
    if (!cpfsComVinculo.has(cpf)) semS2200++;
    const desl = desligamento(d, cpf, mat);
    if (desl && (!desl.dataRef || desl.dataRef <= dataRef)) {
      desligados++;
      continue;
    }
    const afs = afastamentos(d, cpf, mat);
    const afastadoAtual = afs.some((a) => (a.ini ?? '') <= dataRef && (!a.fim || a.fim >= dataRef));
    if (afastadoAtual) afastados++;
    else ativos++;
  }

  const forcaTrabalho = {
    total: todosCpfs.size,
    ativos,
    desligados,
    afastados,
    semS2200,
  };

  // 3) Últimas até 12 competências
  const comps12 = compsTodas.slice(0, 12);
  const competencias: CompetenciaRaioX[] = comps12.map((c) => {
    const ind: '1' | '2' = /^\d{4}$/.test(c) ? '2' : '1';
    const folha = montarFolha(d, tab, c, ind);
    const soma = (campo: 'proventos' | 'descontos' | 'liquido' | 'pago') =>
      !folha.length || folha.some(t=>num(t[campo])==null || (campo==='pago' && t.dms.some(dm=>num(dm.pago)==null))) ? null :
      Math.round(folha.reduce((acc, t) => acc + (typeof t[campo].v === 'number' ? (t[campo].v as number) * 100 : 0), 0)) /
      100;
    const fechEvs = [...d.doPeriodo('S-1299', c, ind), ...d.doPeriodo('S-1298', c, ind)].sort((a, b) =>
      a.ordem.localeCompare(b.ordem),
    );
    const ultimoFech = fechEvs[fechEvs.length - 1];
    return {
      competencia: c,
      indApuracao: ind,
      trabalhadores: folha.length,
      proventos: soma('proventos'),
      descontos: soma('descontos'),
      liquidoCalculado: soma('liquido'),
      liquidoPago: soma('pago'),
      fechada: ultimoFech?.tipo === 'S-1299',
      temS5011: d.doPeriodo('S-5011', c, ind).length > 0,
      temS5012: d.doPeriodo('S-5012', c, ind).length > 0,
      temS5013: d.doPeriodo('S-5013', c, ind).length > 0,
      divergencias: folha.reduce((acc, t) => acc + t.pendencias.filter((p) => p.categoria === 'divergencia').length, 0),
      pendencias: folha.reduce((acc, t) => acc + t.pendencias.filter((p) => p.nivel !== 'info').length, 0),
    };
  });

  // 4) Auditoria de rubricas S-1010 e Monitor de Envios (90 dias)
  const rubricas = auditarRubricasS1010(arm, empChave);
  const monitorEnvios = monitorEnviosEsocial(arm, empChave, 90);

  // 5) Cálculo determinístico da nota de saúde (0–100)
  let nota = 100;
  const motivosDesconto: string[] = [];

  if (!temS1000) {
    nota -= 12;
    motivosDesconto.push('S-1000 ausente');
  }
  if (!str(infoEmp.nome)) {
    nota -= 5;
    motivosDesconto.push('razão social não cadastrada');
  }
  if (qtdEstabelecimentos === 0) {
    nota -= 5;
    motivosDesconto.push('sem S-1005');
  }
  if (qtdLotacoes === 0) {
    nota -= 5;
    motivosDesconto.push('sem S-1020');
  }
  if (semS2200 > 0) {
    nota -= Math.min(15, semS2200 * 5);
    motivosDesconto.push(`${semS2200} trabalhador(es) sem S-2200/S-2300`);
  }
  if (rubricas.semS1010.length > 0) {
    nota -= Math.min(15, rubricas.semS1010.length * 5);
    motivosDesconto.push(`${rubricas.semS1010.length} rubrica(s) sem S-1010`);
  }

  const errosRubricas = rubricas.alertas.filter((a) => a.severidade === 'erro').length;
  const alertasRubricas = rubricas.alertas.filter((a) => a.severidade === 'alerta').length;
  if (errosRubricas > 0) {
    nota -= Math.min(15, errosRubricas * 5);
    motivosDesconto.push(`${errosRubricas} erro(s) crítico(s) de incidência no S-1010`);
  }
  if (alertasRubricas > 0) {
    nota -= Math.min(8, alertasRubricas * 2);
  }

  const compsAbertas = competencias.filter((c) => !c.fechada);
  if (competencias.length > 0 && !competencias[0].fechada) {
    nota -= 10;
    motivosDesconto.push(`última competência (${competencias[0].competencia}) sem fechamento S-1299`);
  } else if (compsAbertas.length > 0) {
    nota -= Math.min(8, compsAbertas.length * 3);
    motivosDesconto.push(`${compsAbertas.length} competência(s) sem S-1299`);
  }

  const totalDivergencias = competencias.reduce((acc, c) => acc + c.divergencias, 0);
  if (totalDivergencias > 0) {
    nota -= Math.min(20, totalDivergencias * 4);
    motivosDesconto.push(`${totalDivergencias} divergência(s) de cálculo nas competências`);
  }

  const ultimaComp = competencias[0];
  if (ultimaComp && !ultimaComp.temS5011 && !ultimaComp.temS5012 && !ultimaComp.temS5013) {
    nota -= 5;
    motivosDesconto.push('sem totalizadores S-5011/S-5012/S-5013 na última competência');
  }

  if (competencias.length === 0 && forcaTrabalho.total === 0) {
    nota = Math.min(nota, 40);
    motivosDesconto.push('nenhuma competência ou vínculo importado ainda');
  }

  nota = Math.max(0, Math.min(100, Math.round(nota)));
  const nivel: 'otima' | 'atencao' | 'critica' = nota >= 80 ? 'otima' : nota >= 50 ? 'atencao' : 'critica';
  const resumo =
    motivosDesconto.length === 0
      ? `Base consistente (${nota}/100): cadastros, rubricas, fechamentos e conferências sem alertas relevantes.`
      : `Nota ${nota}/100 (${nivel}): principais pontos — ${motivosDesconto.slice(0, 4).join('; ')}.`;

  // 6) Checklist ordenado de onboarding para empresa nova
  const checklistOnboarding: ItemChecklistOnboarding[] = [
    {
      id: 'cadastro-empresa',
      titulo: 'Cadastro da empresa e S-1000',
      status: temS1000 && str(infoEmp.nome) ? 'ok' : temS1000 || str(infoEmp.nome) ? 'alerta' : 'pendente',
      detalhe:
        temS1000 && str(infoEmp.nome)
          ? `S-1000 ativo (classTrib ${str(infoEmp.classTrib) ?? '—'}) e razão social cadastrada.`
          : `${!temS1000 ? 'Evento S-1000 não importado. ' : ''}${!str(infoEmp.nome) ? 'Informe a razão social no cadastro da empresa.' : ''}`.trim(),
      rota: '#/empresas',
    },
    {
      id: 'tabelas-estrutura',
      titulo: 'Estabelecimentos (S-1005) e Lotações (S-1020)',
      status: qtdEstabelecimentos > 0 && qtdLotacoes > 0 ? 'ok' : qtdEstabelecimentos > 0 || qtdLotacoes > 0 ? 'alerta' : 'pendente',
      detalhe: `${qtdEstabelecimentos} estabelecimento(s) S-1005 e ${qtdLotacoes} lotação(ões) S-1020 ativos.`,
      rota: '#/eventos',
    },
    {
      id: 'rubricas-s1010',
      titulo: 'Auditoria da Tabela de Rubricas (S-1010)',
      status:
        rubricas.semS1010.length > 0 || errosRubricas > 0
          ? 'pendente'
          : alertasRubricas > 0 || rubricas.totalS1010 === 0
            ? 'alerta'
            : 'ok',
      detalhe:
        rubricas.totalS1010 === 0 && rubricas.semS1010.length === 0
          ? 'Nenhum S-1010 importado até o momento.'
          : `${rubricas.totalS1010} rubrica(s) S-1010 ativa(s), ${rubricas.semS1010.length} em uso sem S-1010, ${errosRubricas} erro(s) e ${alertasRubricas} alerta(s) de incidência.`,
      rota: rubricas.semS1010.length > 0 ? '#/complementos' : '#/eventos',
    },
    {
      id: 'vinculos-trabalhadores',
      titulo: 'Vínculos de Trabalhadores (S-2200 / S-2300)',
      status: forcaTrabalho.total === 0 ? 'pendente' : semS2200 > 0 ? 'alerta' : 'ok',
      detalhe:
        forcaTrabalho.total === 0
          ? 'Nenhum trabalhador encontrado nos XMLs.'
          : `${forcaTrabalho.total} trabalhador(es) (${ativos} ativo(s), ${afastados} afastado(s), ${desligados} desligado(s))` +
            (semS2200 > 0 ? `; ${semS2200} sem S-2200/S-2300 importado.` : '.'),
      rota: semS2200 > 0 ? '#/complementos' : '#/trabalhadores',
    },
    {
      id: 'fechamento-competencias',
      titulo: 'Fechamento das Competências (S-1299)',
      status:
        competencias.length === 0
          ? 'pendente'
          : compsAbertas.length === 0
            ? 'ok'
            : !competencias[0].fechada
              ? 'pendente'
              : 'alerta',
      detalhe:
        competencias.length === 0
          ? 'Nenhuma competência periódica (S-1200/S-1299) importada.'
          : compsAbertas.length === 0
            ? `Todas as ${competencias.length} competência(s) analisada(s) possuem fechamento S-1299.`
            : `${compsAbertas.length} de ${competencias.length} competência(s) sem fechamento S-1299 (ex.: ${compsAbertas.slice(0, 3).map((c) => c.competencia).join(', ')}).`,
      rota: '#/painel',
    },
    {
      id: 'totalizadores-governo',
      titulo: 'Totalizadores Consolidados (S-5011 / S-5012 / S-5013)',
      status: !ultimaComp
        ? 'pendente'
        : ultimaComp.temS5011 && ultimaComp.temS5012 && ultimaComp.temS5013
          ? 'ok'
          : 'alerta',
      detalhe: !ultimaComp
        ? 'Sem competência para verificar totalizadores.'
        : `Competência ${ultimaComp.competencia}: S-5011 ${ultimaComp.temS5011 ? 'OK' : 'ausente'} · S-5012 ${ultimaComp.temS5012 ? 'OK' : 'ausente'} · S-5013 ${ultimaComp.temS5013 ? 'OK' : 'ausente'}.`,
      rota: '#/relatorios/resumo',
    },
    {
      id: 'divergencias-calculo',
      titulo: 'Conferência de Líquidos, INSS, FGTS e IRRF',
      status: totalDivergencias === 0 ? 'ok' : 'pendente',
      detalhe:
        totalDivergencias === 0
          ? 'Nenhuma divergência de cálculo detectada nas competências analisadas.'
          : `${totalDivergencias} divergência(s) entre valores dos XMLs e recálculo determinístico. Revise antes de assumir a folha.`,
      rota: '#/pendencias',
    },
    {
      id: 'importar-historico',
      titulo: 'Obter XMLs faltantes no eSocial',
      status: nota >= 85 ? 'ok' : 'alerta',
      detalhe:
        nota >= 85
          ? 'Cobertura documental adequada para conferência rotineira.'
          : 'Importe os pacotes faltantes (tabelas S-1000/S-1010, vínculos S-2200 e totalizadores) para fechar lacunas.',
      rota: '#/obter',
    },
  ];

  return {
    empresa: {
      chave: empChave,
      nome: str(infoEmp.nome) ?? null,
      documento: str(infoEmp.documento) ?? null,
      classificacaoTributaria: str(infoEmp.classTrib) ?? null,
      qtdEstabelecimentos,
      qtdLotacoes,
    },
    saude: { nota, nivel, resumo },
    forcaTrabalho,
    competencias,
    rubricas,
    monitorEnvios,
    checklistOnboarding,
  };
}

// ------------------------------------------------------------------ 3b. Rascunho Determinístico de Cobrança ao Cliente / Contador Anterior

export interface RascunhoCobrancaCliente {
  empresa: string;
  nomeEmpresa: string | null;
  competencia: string | null;
  canal: 'whatsapp' | 'email';
  destinatario: 'cliente' | 'contador_anterior';
  assunto: string;
  mensagem: string;
  totalPendencias: number;
  itensCobrados: Array<{
    categoria: string;
    prioridade: 'alta' | 'media';
    descricao: string;
    origem: '[XML]' | '[CALC]' | '[AUSENTE]';
  }>;
}

export function montarRascunhoCobrancaCliente(
  arm: Armazenamento,
  empChave: string,
  tab: Tabelas,
  opcoes: {
    competencia?: string;
    canal?: 'whatsapp' | 'email';
    destinatario?: 'cliente' | 'contador_anterior';
  } = {},
): RascunhoCobrancaCliente {
  const canal = opcoes.canal === 'email' ? 'email' : 'whatsapp';
  const destinatario = opcoes.destinatario === 'contador_anterior' ? 'contador_anterior' : 'cliente';
  const raioX = construirRaioXEmpresa(arm, empChave, tab);
  const compRef = opcoes.competencia?.trim() || raioX.competencias[0]?.competencia || null;
  const provaReal: ResultadoProvaReal | null = compRef ? calcularProvaReal(arm, empChave, compRef, tab) : null;
  const pendCad = pendenciasCadastro(arm.db, empChave);

  const itensCobrados: RascunhoCobrancaCliente['itensCobrados'] = [];

  if (!raioX.empresa.classificacaoTributaria) {
    itensCobrados.push({
      categoria: 'Cadastro S-1000',
      prioridade: 'alta',
      descricao: 'Evento S-1000 (Informações do Empregador) ausente na base [AUSENTE].',
      origem: '[AUSENTE]',
    });
  }
  if (raioX.empresa.qtdEstabelecimentos === 0 || raioX.empresa.qtdLotacoes === 0) {
    itensCobrados.push({
      categoria: 'Tabelas Estruturais',
      prioridade: 'media',
      descricao: `Tabelas incompletas: ${raioX.empresa.qtdEstabelecimentos} S-1005 e ${raioX.empresa.qtdLotacoes} S-1020 ativos [AUSENTE].`,
      origem: '[AUSENTE]',
    });
  }
  if (raioX.forcaTrabalho.semS2200 > 0) {
    itensCobrados.push({
      categoria: 'Vínculos S-2200 / S-2300',
      prioridade: 'alta',
      descricao: `${raioX.forcaTrabalho.semS2200} trabalhador(es) com folha importada sem evento de admissão/vínculo (S-2200/S-2300) [AUSENTE].`,
      origem: '[AUSENTE]',
    });
  }
  if (raioX.rubricas.semS1010.length > 0) {
    itensCobrados.push({
      categoria: 'Tabela de Rubricas S-1010',
      prioridade: 'alta',
      descricao: `${raioX.rubricas.semS1010.length} rubrica(s) utilizada(s) em folha sem evento S-1010 importado (${raioX.rubricas.semS1010.slice(0, 8).join(', ')}) [AUSENTE].`,
      origem: '[AUSENTE]',
    });
  }
  const errosS1010 = raioX.rubricas.alertas.filter((a) => a.severidade === 'erro');
  if (errosS1010.length > 0) {
    itensCobrados.push({
      categoria: 'Incidências S-1010',
      prioridade: 'alta',
      descricao: `${errosS1010.length} rubrica(s) com alerta crítico de incidência tributária no S-1010 (${errosS1010.slice(0, 5).map((e) => e.codRubr).join(', ')}) [XML].`,
      origem: '[XML]',
    });
  }

  const compsSemFech = raioX.competencias.filter((c) => !c.fechada);
  if (compsSemFech.length > 0) {
    itensCobrados.push({
      categoria: 'Fechamento S-1299',
      prioridade: 'alta',
      descricao: `${compsSemFech.length} competência(s) sem fechamento S-1299 importado (${compsSemFech.slice(0, 4).map((c) => c.competencia).join(', ')}) [AUSENTE].`,
      origem: '[AUSENTE]',
    });
  }

  if (provaReal && provaReal.status !== 'reconciliado') {
    const partesDelta: string[] = [];
    if (provaReal.inss.delta !== null && Math.abs(provaReal.inss.delta) > 0.05) {
      partesDelta.push(`Δ INSS R$ ${fmt(provaReal.inss.delta)}`);
    }
    if (provaReal.fgts.delta !== null && Math.abs(provaReal.fgts.delta) > 0.05) {
      partesDelta.push(`Δ FGTS R$ ${fmt(provaReal.fgts.delta)}`);
    }
    if (provaReal.irrf.delta !== null && Math.abs(provaReal.irrf.delta) > 0.05) {
      partesDelta.push(`Δ IRRF R$ ${fmt(provaReal.irrf.delta)}`);
    }
    itensCobrados.push({
      categoria: `Prova Real (${compRef})`,
      prioridade: 'alta',
      descricao: `${provaReal.diagnostico}${partesDelta.length ? ` [${partesDelta.join(' · ')}]` : ''} [CALC].`,
      origem: '[CALC]',
    });
  }

  if (pendCad.trabalhadores.length > 0 || pendCad.rubricas.length > 0) {
    itensCobrados.push({
      categoria: 'Complementos Cadastrais',
      prioridade: 'media',
      descricao: `${pendCad.trabalhadores.length} trabalhador(es) sem dados cadastrais completos e ${pendCad.rubricas.length} rubrica(s) sem descrição [AUSENTE].`,
      origem: '[AUSENTE]',
    });
  }

  const nomeEmp = raioX.empresa.nome || empChave;
  const saudacao =
    destinatario === 'contador_anterior'
      ? 'Olá! Estamos concluindo a transição/recebimento de folha no eSocial'
      : 'Olá! Estamos concluindo a conferência da folha e dos arquivos do eSocial';
  const assunto = `Pendências de documentos eSocial — ${nomeEmp}${compRef ? ` (${compRef})` : ''}`;

  const linhasMsg: string[] = [];
  if (canal === 'email') {
    linhasMsg.push(`Assunto: ${assunto}`, '');
  }
  linhasMsg.push(`${saudacao} da empresa ${nomeEmp}${compRef ? ` (referência ${compRef})` : ''}.`);

  if (itensCobrados.length === 0) {
    linhasMsg.push(
      '',
      'Boa notícia: não identificamos pendências documentais nem divergências na Prova Real com os XMLs atualmente importados.',
    );
  } else {
    linhasMsg.push('', 'Para fecharmos a conferência sem riscos de divergência em DCTFWeb/FGTS Digital, precisamos dos itens abaixo:');
    itensCobrados.forEach((it, idx) => {
      const marca = canal === 'whatsapp' ? `*${idx + 1}. ${it.categoria}:*` : `${idx + 1}. ${it.categoria}:`;
      linhasMsg.push(`${marca} ${it.descricao}`);
    });
    if (destinatario === 'contador_anterior') {
      linhasMsg.push(
        '',
        'Se possível, pode enviar o pacote ZIP completo do eSocial (XMLs + recibos) ou o CSV de trabalhadores do FGTS Digital? Muito obrigado!',
      );
    } else {
      linhasMsg.push(
        '',
        'Assim que recebermos esses arquivos/confirmações, concluímos a auditoria e liberamos o espelho das guias. Obrigado!',
      );
    }
  }

  return {
    empresa: empChave,
    nomeEmpresa: raioX.empresa.nome,
    competencia: compRef,
    canal,
    destinatario,
    assunto,
    mensagem: linhasMsg.join('\n'),
    totalPendencias: itensCobrados.length,
    itensCobrados,
  };
}

