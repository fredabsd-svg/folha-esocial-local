/**
 * Agente "Recebi uma Empresa Nova" — Orquestrador de Assunção em 6 Etapas.
 *
 * Persiste o estado completo na tabela `workflow_execucoes` e transmite
 * progresso em tempo real via SSE (`workflow_progresso`):
 *   1. Ingestão & Descoberta de CPFs (XML/ZIP + extrator universal PDF/CSV/XLSX/TXT + manuais)
 *   2. Sincronização Cirúrgica A1 (com QuotaGuard — respeitando janela dias 1–7 e cota diária)
 *   3. Auditoria Determinística (Raio-X, S-1010, Prova Real e Espelho de Guias)
 *   4. Kit ZIP da Última Competência (resumo, líquidos, divergências, eventos ausentes em PDF)
 *   5. Dossiê & Mensagem Pronta de Cobrança (WhatsApp/E-mail + resumo IA opcional com LGPD)
 *   6. Baseline do Radar Proativo (snapshot inicial e detecção de alertas)
 */
import { createHash } from 'node:crypto';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento, DB } from '../db/armazenamento.js';
import { Dados } from '../dominio/dados.js';
import { calcularEspelhoGuias, type EspelhoGuias } from '../dominio/guias.js';
import { importarArquivo } from '../importacao/importador.js';
import { lerCertificadoCofre, lerIaCofre } from '../integracoes/cofre.js';
import { auditarRubricasS1010, construirRaioXEmpresa, mascararPii } from '../integracoes/copiloto-dp.js';
import { sincronizarEmpresaEsocial } from '../integracoes/esocial-ws.js';
import { executarChatComFerramentas } from '../integracoes/ia-provedores.js';
import { pendenciasCadastro } from '../servicos/consultas.js';
import { exportarPacoteCompetencia } from '../servicos/relatorios.js';
import { LIMITES_XML_PADRAO } from '../xml/arvore.js';
import { ehZip, LIMITES_ZIP_PADRAO } from '../xml/zip.js';
import { extrairCpfsEmLote } from './extrator-cpfs.js';
import { calcularProvaReal, type ResultadoProvaReal } from './prova-real.js';
import { executarRadarDiff } from './radar-diff.js';
import { emitirSse } from './watcher-realtime.js';

export interface EtapaWorkflow {
  id: string;
  titulo: string;
  status: 'pendente' | 'em_andamento' | 'concluida' | 'aviso' | 'erro';
  detalhe: string;
}

export interface ExecucaoWorkflow {
  id: number;
  tipo: string;
  emp_chave: string;
  status: 'em_andamento' | 'aguardando_cpfs' | 'concluido' | 'erro';
  etapa_atual: string;
  progresso: number;
  etapas: EtapaWorkflow[];
  resultado?: {
    notaSaude: number;
    nivelSaude: string;
    ultimaCompetencia: string | null;
    cpfsDescobertos: number;
    recibosDescobertos: number;
    provaReal?: unknown;
    espelhoGuias?: unknown;
    kitRelatorioId?: number;
    kitNome?: string;
    mensagemCobranca: string;
    resumoIa?: string;
  };
  iniciado_em: string;
  concluido_em: string | null;
}

const LIMITE_COTA_DIARIA_WS = 1800;

function tabelaExiste(db: DB, nome: string): boolean {
  const row = db
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(nome) as { ok?: number } | undefined;
  return Boolean(row?.ok);
}

function dataBrasiliaAtual(): { dataBrt: string; diaDoMes: number } {
  const brt = new Date(Date.now() - 3 * 3_600_000);
  const dataBrt = brt.toISOString().slice(0, 10);
  const diaDoMes = brt.getUTCDate();
  return { dataBrt, diaDoMes };
}

function normalizarEmpChave(empresa: string, documento?: string): { empChave: string; tpInsc: '1' | '2'; nrInsc: string } {
  const limpa = (empresa || documento || '').trim();
  const m = /^([12]):(\d{8,14})$/.exec(limpa);
  if (m) {
    const tp = m[1] as '1' | '2';
    const nr = tp === '1' && m[2].length === 14 ? m[2].slice(0, 8) : m[2];
    return { empChave: `${tp}:${nr}`, tpInsc: tp, nrInsc: nr };
  }
  const dig = limpa.replace(/\D/g, '');
  if (dig.length === 14 || dig.length === 8) {
    const nr = dig.slice(0, 8);
    return { empChave: `1:${nr}`, tpInsc: '1', nrInsc: nr };
  }
  if (dig.length === 11) {
    return { empChave: `2:${dig}`, tpInsc: '2', nrInsc: dig };
  }
  throw new Error(`Identificador de empresa inválido: "${empresa}". Informe CNPJ (14 dígitos), CPF (11 dígitos) ou chave "1:12345678".`);
}

function garantirEmpresaCadastrada(
  arm: Armazenamento,
  info: { empChave: string; tpInsc: '1' | '2'; nrInsc: string },
  razaoSocial?: string,
  documento?: string,
): void {
  const agora = new Date().toISOString();
  const docLimpo = documento ? documento.replace(/\D/g, '') : null;
  const razaoLimpa = razaoSocial?.trim() || null;

  arm.db
    .prepare(
      `INSERT INTO empresas (tp_insc, nr_insc, chave, razao_social, documento_completo, origem_cadastro, cadastrado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, 'assuncao_agente', ?, ?)
       ON CONFLICT(chave) DO UPDATE SET
         razao_social = COALESCE(excluded.razao_social, empresas.razao_social),
         documento_completo = COALESCE(excluded.documento_completo, empresas.documento_completo),
         atualizado_em = excluded.atualizado_em`,
    )
    .run(info.tpInsc, info.nrInsc, info.empChave, razaoLimpa, docLimpo, agora, agora);
}

function pareceXmlOuZip(nome: string, dados: Buffer): boolean {
  if (ehZip(dados)) return true;
  if (/\.xml$/i.test(nome)) return true;
  const inicio = dados.subarray(0, 256).toString('utf8').trimStart();
  return inicio.startsWith('<?xml') || inicio.startsWith('<eSocial');
}

function consultarCotaDiariaWs(arm: Armazenamento, empChave: string, dataBrt: string): number {
  if (!tabelaExiste(arm.db, 'ws_cota_diaria')) return 0;
  const row = arm.db
    .prepare(`SELECT usadas FROM ws_cota_diaria WHERE emp_chave = ? AND data_brt = ?`)
    .get(empChave, dataBrt) as { usadas: number } | undefined;
  return row?.usadas ?? 0;
}

function registrarUsoCotaWs(arm: Armazenamento, empChave: string, dataBrt: string, incremento: number): void {
  if (!tabelaExiste(arm.db, 'ws_cota_diaria') || incremento <= 0) return;
  arm.db
    .prepare(
      `INSERT INTO ws_cota_diaria (emp_chave, data_brt, usadas, atualizado_em)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(emp_chave, data_brt) DO UPDATE SET
         usadas = ws_cota_diaria.usadas + excluded.usadas,
         atualizado_em = excluded.atualizado_em`,
    )
    .run(empChave, dataBrt, incremento, new Date().toISOString());
}

function extrairLacunaProvaReal(provaReal: unknown): {
  temLacuna: boolean;
  resumoLacuna: string | null;
  acaoRecomendada: string | null;
} {
  if (!provaReal || typeof provaReal !== 'object') {
    return { temLacuna: false, resumoLacuna: null, acaoRecomendada: null };
  }
  const p = provaReal as Partial<ResultadoProvaReal> & Record<string, unknown>;
  const status = typeof p.status === 'string' ? p.status.toLowerCase() : '';
  const deltaInss =
    p.inss && typeof p.inss === 'object' && typeof p.inss.delta === 'number' ? p.inss.delta : 0;
  const deltaFgts =
    p.fgts && typeof p.fgts === 'object' && typeof p.fgts.delta === 'number' ? p.fgts.delta : 0;

  const temLacuna =
    status === 'faltam_clt' ||
    status === 'faltam_socios_tsve' ||
    status === 'faltam_ambos' ||
    status === 'divergencia_calculo' ||
    Math.abs(deltaInss) > 0.05 ||
    Math.abs(deltaFgts) > 0.05;

  const diagnostico = typeof p.diagnostico === 'string' && p.diagnostico.trim() ? p.diagnostico.trim() : null;
  const acao =
    typeof p.acaoRecomendada === 'string' && p.acaoRecomendada.trim() ? p.acaoRecomendada.trim() : null;

  const resumo =
    diagnostico ??
    (temLacuna
      ? `Diferença detectada na Prova Real (INSS Δ ${deltaInss.toFixed(2)}, FGTS Δ ${deltaFgts.toFixed(2)}).`
      : null);

  return { temLacuna, resumoLacuna: resumo, acaoRecomendada: acao };
}

function montarMensagemCobranca(params: {
  empChave: string;
  razaoSocial: string | null;
  ultimaCompetencia: string | null;
  raioX: ReturnType<typeof construirRaioXEmpresa>;
  espelho: EspelhoGuias | null;
  provaReal: unknown;
  pendCad: ReturnType<typeof pendenciasCadastro>;
  cpfsDescobertos: number;
}): string {
  const { empChave, razaoSocial, ultimaCompetencia, raioX, espelho, provaReal, pendCad, cpfsDescobertos } = params;
  const nomeEmp = razaoSocial || empChave;
  const itens: string[] = [];

  if (!razaoSocial) {
    itens.push('• Confirmar Razão Social completa e CNPJ matriz da empresa (não vêm no S-1000).');
  }
  if (!raioX.empresa.classificacaoTributaria) {
    itens.push('• Enviar XML do evento S-1000 (Informações do Empregador) vigente.');
  }
  if (raioX.empresa.qtdEstabelecimentos === 0) {
    itens.push('• Enviar XML da tabela S-1005 (Estabelecimentos/Obras).');
  }
  if (raioX.empresa.qtdLotacoes === 0) {
    itens.push('• Enviar XML da tabela S-1020 (Lotações Tributárias).');
  }
  if (raioX.rubricas.semS1010.length > 0) {
    const amostra = raioX.rubricas.semS1010.slice(0, 10).join(', ');
    const extra = raioX.rubricas.semS1010.length > 10 ? ` (+${raioX.rubricas.semS1010.length - 10})` : '';
    itens.push(`• Enviar XMLs da Tabela de Rubricas S-1010 para os códigos em uso: ${amostra}${extra}.`);
  }
  const errosS1010 = raioX.rubricas.alertas.filter((a) => a.severidade === 'erro').length;
  if (errosS1010 > 0) {
    itens.push(`• Revisar parametrização de ${errosS1010} rubrica(s) S-1010 com erro crítico de incidência (INSS/FGTS/IRRF).`);
  }
  if (raioX.forcaTrabalho.semS2200 > 0) {
    itens.push(`• Enviar XMLs de admissão/vínculo (S-2200 / S-2300) de ${raioX.forcaTrabalho.semS2200} trabalhador(es) sem cadastro completo.`);
  }

  const abertas = raioX.competencias.filter((c) => !c.fechada).map((c) => c.competencia);
  if (abertas.length > 0) {
    itens.push(`• Enviar eventos de fechamento S-1299 e totalizadores (S-5011/S-5012/S-5013) das competências: ${abertas.slice(0, 6).join(', ')}.`);
  }

  if (espelho) {
    if (!espelho.dctfweb.disponivel) {
      itens.push(`• Enviar totalizadores S-5011 e S-5012 da competência ${espelho.competencia} para conferência da DCTFWeb.`);
    }
    if (!espelho.fgtsDigital.disponivel) {
      itens.push(`• Enviar totalizador S-5013 da competência ${espelho.competencia} para conferência do FGTS Digital.`);
    }
  }

  const lacuna = extrairLacunaProvaReal(provaReal);
  if (lacuna.temLacuna) {
    itens.push(
      `• Enviar relação completa de CPFs ativos/desligados da competência ${ultimaCompetencia ?? 'mais recente'} (folha anterior, SEFIP/GFIP ou planilha): ${lacuna.resumoLacuna ?? 'há diferença entre os totalizadores consolidados e os trabalhadores importados (Prova Real Δ)'}` +
        (lacuna.acaoRecomendada ? ` (${lacuna.acaoRecomendada})` : '') +
        '.',
    );
  } else if (raioX.forcaTrabalho.total === 0) {
    itens.push(
      `• Enviar relação de CPFs dos trabalhadores (PDF da última folha, planilha CSV/XLSX ou XMLs S-2200/S-1200) para completarmos a busca no eSocial${cpfsDescobertos > 0 ? ` (já identificamos ${cpfsDescobertos} CPF(s))` : ''}.`,
    );
  }

  if (pendCad.trabalhadores.length > 0) {
    itens.push(`• Confirmar dados cadastrais complementares (nome/cargo/admissão/dependentes) de ${pendCad.trabalhadores.length} trabalhador(es).`);
  }

  if (itens.length === 0) {
    return (
      `Olá! Concluímos a conferência inicial de recebimento da empresa ${nomeEmp}` +
      `${ultimaCompetencia ? ` (última competência ${ultimaCompetencia})` : ''}.\n\n` +
      `A base eSocial está íntegra (nota de saúde ${raioX.saude.nota}/100) e não há pendências documentais imediatas para solicitar ao escritório anterior.`
    );
  }

  return (
    `Olá! Estamos concluindo a assunção de folha da empresa ${nomeEmp}` +
    `${ultimaCompetencia ? ` (referência ${ultimaCompetencia})` : ''}. ` +
    `Para finalizarmos a auditoria e conferência das guias (nota atual ${raioX.saude.nota}/100), precisamos dos seguintes itens:\n\n` +
    itens.join('\n') +
    `\n\nAssim que recebermos esses arquivos/informações, concluímos o fechamento do diagnóstico inicial. Obrigado!`
  );
}

function deserializarWorkflow(row: {
  id: number;
  tipo: string;
  emp_chave: string;
  status: string;
  etapa_atual: string;
  progresso: number;
  etapas_json: string;
  resultado_json: string | null;
  iniciado_em: string;
  concluido_em: string | null;
}): ExecucaoWorkflow {
  let etapas: EtapaWorkflow[] = [];
  let resultado: ExecucaoWorkflow['resultado'] | undefined;
  try {
    etapas = JSON.parse(row.etapas_json) as EtapaWorkflow[];
  } catch {
    etapas = [];
  }
  if (row.resultado_json) {
    try {
      resultado = JSON.parse(row.resultado_json) as ExecucaoWorkflow['resultado'];
    } catch {
      resultado = undefined;
    }
  }
  return {
    id: row.id,
    tipo: row.tipo,
    emp_chave: row.emp_chave,
    status: row.status as ExecucaoWorkflow['status'],
    etapa_atual: row.etapa_atual,
    progresso: row.progresso,
    etapas,
    ...(resultado ? { resultado } : {}),
    iniciado_em: row.iniciado_em,
    concluido_em: row.concluido_em,
  };
}

export async function executarAssuncaoEmpresa(
  arm: Armazenamento,
  tab: Tabelas,
  opcoes: {
    empresa: string;
    razaoSocial?: string;
    documento?: string;
    arquivos?: Array<{ nome: string; dados: Buffer }>;
    cpfsManuais?: string[];
    sincronizarA1?: boolean;
    ambiente?: 'producao' | 'restrita';
    gerarResumoIa?: boolean;
  },
): Promise<ExecucaoWorkflow> {
  const empInfo = normalizarEmpChave(opcoes.empresa, opcoes.documento);
  const empChave = empInfo.empChave;
  garantirEmpresaCadastrada(arm, empInfo, opcoes.razaoSocial, opcoes.documento);

  const iniciadoEm = new Date().toISOString();
  const etapas: EtapaWorkflow[] = [
    { id: 'ingestao_cpfs', titulo: '1. Ingestão & Descoberta de CPFs', status: 'pendente', detalhe: 'Aguardando início.' },
    { id: 'sincronizacao_a1', titulo: '2. Sincronização Cirúrgica A1', status: 'pendente', detalhe: 'Aguardando etapa anterior.' },
    { id: 'auditoria_deterministica', titulo: '3. Auditoria Determinística', status: 'pendente', detalhe: 'Aguardando etapa anterior.' },
    { id: 'kit_zip', titulo: '4. Kit ZIP da Última Competência', status: 'pendente', detalhe: 'Aguardando etapa anterior.' },
    { id: 'dossie_cobranca', titulo: '5. Dossiê & Mensagem Pronta de Cobrança', status: 'pendente', detalhe: 'Aguardando etapa anterior.' },
    { id: 'baseline_radar', titulo: '6. Baseline do Radar Proativo', status: 'pendente', detalhe: 'Aguardando etapa anterior.' },
  ];

  const temTabelaWf = tabelaExiste(arm.db, 'workflow_execucoes');
  let wfId = 0;
  if (temTabelaWf) {
    wfId = Number(
      arm.db
        .prepare(
          `INSERT INTO workflow_execucoes (tipo, emp_chave, status, etapa_atual, progresso, etapas_json, resultado_json, iniciado_em, concluido_em)
           VALUES ('assuncao_empresa', ?, 'em_andamento', 'ingestao_cpfs', 0, ?, NULL, ?, NULL)`,
        )
        .run(empChave, JSON.stringify(etapas), iniciadoEm).lastInsertRowid,
    );
  }

  let statusGeral: ExecucaoWorkflow['status'] = 'em_andamento';
  let etapaAtual = 'ingestao_cpfs';
  let progresso = 0;
  let resultadoFinal: ExecucaoWorkflow['resultado'] | undefined;
  let concluidoEm: string | null = null;

  const atualizarEstado = (etapaId?: string, novoStatus?: EtapaWorkflow['status'], detalhe?: string, prog?: number) => {
    if (etapaId) {
      etapaAtual = etapaId;
      const e = etapas.find((x) => x.id === etapaId);
      if (e) {
        if (novoStatus) e.status = novoStatus;
        if (detalhe !== undefined) e.detalhe = detalhe;
      }
    }
    if (typeof prog === 'number') progresso = prog;

    if (temTabelaWf && wfId > 0) {
      arm.db
        .prepare(
          `UPDATE workflow_execucoes
              SET status = ?, etapa_atual = ?, progresso = ?, etapas_json = ?, resultado_json = ?, concluido_em = ?
            WHERE id = ?`,
        )
        .run(
          statusGeral,
          etapaAtual,
          progresso,
          JSON.stringify(etapas),
          resultadoFinal ? JSON.stringify(resultadoFinal) : null,
          concluidoEm,
          wfId,
        );
    }

    try {
      emitirSse('workflow_progresso', {
        id: wfId,
        tipo: 'assuncao_empresa',
        empChave,
        status: statusGeral,
        etapaAtual,
        progresso,
        etapas,
      });
    } catch {
      /* SSE opcional */
    }
  };

  try {
    // =========================================================================
    // ETAPA 1 — Ingestão & Descoberta de CPFs
    // =========================================================================
    atualizarEstado('ingestao_cpfs', 'em_andamento', 'Importando XMLs/ZIPs e extraindo CPFs e recibos...', 5);

    const arquivosEntrada = opcoes.arquivos ?? [];
    const outrosParaExtrator: Array<{ nome: string; dados: Buffer }> = [];
    let qtdImportados = 0;
    let qtdNovosEventos = 0;
    let ultimaImportacaoId: number | null = null;
    const avisosIngestao: string[] = [];

    for (const arq of arquivosEntrada) {
      if (pareceXmlOuZip(arq.nome, arq.dados)) {
        try {
          const resImp = await importarArquivo(
            arm,
            { limitesXml: LIMITES_XML_PADRAO, limitesZip: LIMITES_ZIP_PADRAO },
            { nomeArquivo: arq.nome, dados: arq.dados, origem: 'upload' },
          );
          qtdImportados++;
          qtdNovosEventos += resImp.eventos.novos;
          ultimaImportacaoId = resImp.importacaoId;
          if (resImp.status === 'rejeitada' || resImp.eventos.encontrados === 0) {
            outrosParaExtrator.push(arq);
          }
        } catch (e) {
          avisosIngestao.push(`${arq.nome}: ${(e as Error).message}`);
          outrosParaExtrator.push(arq);
        }
      } else {
        outrosParaExtrator.push(arq);
      }
    }

    const cpfsSet = new Set<string>();
    const recibosSet = new Set<string>();

    // CPFs manuais informados
    for (const bruto of opcoes.cpfsManuais ?? []) {
      const dig = String(bruto).replace(/\D/g, '');
      if (dig.length === 11) cpfsSet.add(dig);
    }

    // Extrator universal para arquivos não-eSocial (PDF, CSV, XLSX, TXT, etc.)
    if (outrosParaExtrator.length > 0) {
      try {
        const extraido = await extrairCpfsEmLote(outrosParaExtrator);
        for (const item of extraido.cpfs ?? []) {
          const bruto = typeof item === 'string' ? item : item?.cpf ?? '';
          const dig = String(bruto).replace(/\D/g, '');
          if (dig.length === 11) cpfsSet.add(dig);
        }
        for (const r of extraido.nrRecibos ?? []) {
          if (r) recibosSet.add(String(r));
        }
        for (const av of extraido.avisos ?? []) avisosIngestao.push(av);
      } catch (e) {
        avisosIngestao.push(`Extrator de CPFs: ${(e as Error).message}`);
      }
    }

    // CPFs já presentes nos eventos da empresa
    const cpfsExistentes = arm.db
      .prepare(`SELECT DISTINCT cpf FROM eventos WHERE emp_chave = ? AND cpf IS NOT NULL AND cpf != ''`)
      .all(empChave) as Array<{ cpf: string }>;
    for (const row of cpfsExistentes) {
      const dig = row.cpf.replace(/\D/g, '');
      if (dig.length === 11) cpfsSet.add(dig);
    }

    const cpfsDescobertos = cpfsSet.size;
    const recibosDescobertos = recibosSet.size;

    atualizarEstado(
      'ingestao_cpfs',
      avisosIngestao.length > 0 && qtdImportados === 0 && cpfsDescobertos === 0 ? 'aviso' : 'concluida',
      `${qtdImportados} arquivo(s) eSocial processado(s) (${qtdNovosEventos} evento(s) novo(s)); ` +
        `${cpfsDescobertos} CPF(s) e ${recibosDescobertos} recibo(s) descoberto(s).` +
        (avisosIngestao.length ? ` Avisos: ${avisosIngestao.slice(0, 2).join(' | ')}` : ''),
      18,
    );

    // =========================================================================
    // ETAPA 2 — Sincronização Cirúrgica A1 (com QuotaGuard)
    // =========================================================================
    atualizarEstado('sincronizacao_a1', 'em_andamento', 'Verificando certificado A1 e regras do QuotaGuard...', 22);

    if (!opcoes.sincronizarA1) {
      atualizarEstado(
        'sincronizacao_a1',
        'aviso',
        'Sincronização A1 não solicitada; prosseguindo com os dados locais importados.',
        35,
      );
    } else {
      const { dataBrt, diaDoMes } = dataBrasiliaAtual();
      const cert = await lerCertificadoCofre(arm);
      const usadasHoje = consultarCotaDiariaWs(arm, empChave, dataBrt);

      if (!cert) {
        atualizarEstado(
          'sincronizacao_a1',
          'aviso',
          'Certificado A1 não configurado no cofre local — etapa ignorada sem abortar o diagnóstico.',
          35,
        );
      } else if (Date.parse(cert.validoAte) < Date.now()) {
        atualizarEstado(
          'sincronizacao_a1',
          'aviso',
          `Certificado A1 (${cert.apelido || cert.titular}) está vencido — sincronização adiada.`,
          35,
        );
      } else if (diaDoMes >= 1 && diaDoMes <= 7) {
        atualizarEstado(
          'sincronizacao_a1',
          'aviso',
          `QuotaGuard ativo (dia ${diaDoMes} do mês — janela de fechamento dias 1–7): sincronização automática em lote adiada para preservar a cota do eSocial.`,
          35,
        );
      } else if (usadasHoje >= LIMITE_COTA_DIARIA_WS) {
        atualizarEstado(
          'sincronizacao_a1',
          'aviso',
          `QuotaGuard: cota diária de segurança atingida (${usadasHoje}/${LIMITE_COTA_DIARIA_WS} consultas em ${dataBrt}).`,
          35,
        );
      } else {
        try {
          const ambiente = opcoes.ambiente ?? 'producao';
          const resSync = await sincronizarEmpresaEsocial(arm, {
            empresa: empChave,
            ambiente,
            modo: 'empresa_nova',
          });
          registrarUsoCotaWs(arm, empChave, dataBrt, Math.max(1, resSync.consultados));
          if (resSync.importacaoId) ultimaImportacaoId = resSync.importacaoId;

          // Sincronizar CPFs descobertos fora da base (lote cirúrgico limitado)
          const cpfsNaBase = new Set(
            (
              arm.db
                .prepare(`SELECT DISTINCT cpf FROM eventos WHERE emp_chave = ? AND cpf IS NOT NULL AND cpf != ''`)
                .all(empChave) as Array<{ cpf: string }>
            ).map((r) => r.cpf.replace(/\D/g, '')),
          );
          const cpfsParaBuscar = [...cpfsSet].filter((c) => !cpfsNaBase.has(c)).slice(0, 20);
          let baixadosExtras = 0;
          for (const cpfTrab of cpfsParaBuscar) {
            if (consultarCotaDiariaWs(arm, empChave, dataBrt) >= LIMITE_COTA_DIARIA_WS) break;
            const rTrab = await sincronizarEmpresaEsocial(arm, {
              empresa: empChave,
              ambiente,
              modo: 'trabalhador',
              cpfTrab,
            });
            registrarUsoCotaWs(arm, empChave, dataBrt, Math.max(1, rTrab.consultados));
            baixadosExtras += rTrab.novosImportados;
            if (rTrab.importacaoId) ultimaImportacaoId = rTrab.importacaoId;
          }

          atualizarEstado(
            'sincronizacao_a1',
            resSync.ok ? 'concluida' : 'aviso',
            `Sincronização A1 (${ambiente}): ${resSync.novosImportados + baixadosExtras} evento(s) novo(s) importado(s)` +
              (resSync.erros.length ? ` · Avisos: ${resSync.erros.slice(0, 2).join('; ')}` : '.'),
            35,
          );
        } catch (e) {
          atualizarEstado(
            'sincronizacao_a1',
            'aviso',
            `Falha de comunicação com WebService A1 (${(e as Error).message}); prosseguindo com dados locais.`,
            35,
          );
        }
      }
    }

    // =========================================================================
    // ETAPA 3 — Auditoria Determinística
    // =========================================================================
    atualizarEstado(
      'auditoria_deterministica',
      'em_andamento',
      'Executando Raio-X, auditoria S-1010, Prova Real e Espelho de Guias...',
      42,
    );

    const raioX = construirRaioXEmpresa(arm, empChave, tab);
    const audS1010 = auditarRubricasS1010(arm, empChave);
    const d = new Dados(arm.db, empChave);
    const comps = d.competencias();
    const compComMov = raioX.competencias.find((c) => c.trabalhadores > 0)?.competencia ?? null;
    const ultimaCompetencia = compComMov ?? raioX.competencias[0]?.competencia ?? comps[0] ?? null;

    let provaReal: unknown = undefined;
    let espelhoGuias: EspelhoGuias | null = null;

    if (ultimaCompetencia) {
      try {
        provaReal = calcularProvaReal(arm, empChave, ultimaCompetencia, tab);
      } catch (e) {
        provaReal = { erro: (e as Error).message, competencia: ultimaCompetencia };
      }
      try {
        espelhoGuias = calcularEspelhoGuias(arm, empChave, ultimaCompetencia, tab);
      } catch {
        espelhoGuias = null;
      }
    }

    atualizarEstado(
      'auditoria_deterministica',
      'concluida',
      `Saúde ${raioX.saude.nota}/100 (${raioX.saude.nivel}) · ${raioX.forcaTrabalho.total} trabalhador(es) · ` +
        `${audS1010.alertas.length} alerta(s) S-1010` +
        (ultimaCompetencia ? ` · Ref.: ${ultimaCompetencia}` : ' · Sem competência com movimento ainda.'),
      58,
    );

    // =========================================================================
    // ETAPA 4 — Kit ZIP da Última Competência
    // =========================================================================
    atualizarEstado('kit_zip', 'em_andamento', 'Gerando pacote PDF (resumo, líquidos, divergências, ausentes)...', 64);

    let kitRelatorioId: number | undefined;
    let kitNome: string | undefined;

    if (ultimaCompetencia && raioX.competencias.some((c) => c.competencia === ultimaCompetencia && c.trabalhadores > 0)) {
      try {
        const indApur: '1' | '2' = /^\d{4}$/.test(ultimaCompetencia) ? '2' : '1';
        const pacote = await exportarPacoteCompetencia(arm, empChave, {
          competencia: ultimaCompetencia,
          indApuracao: indApur,
          tipos: ['resumo', 'liquidos', 'divergencias', 'eventos_ausentes'],
          formato: 'pdf',
        });
        const sha = createHash('sha256').update(pacote.buffer).digest('hex');
        const geradoEm = new Date().toISOString();
        const pendenciasComp =
          raioX.competencias.find((c) => c.competencia === ultimaCompetencia)?.pendencias ?? 0;

        kitRelatorioId = Number(
          arm.db
            .prepare(
              `INSERT INTO relatorios_gerados (tipo, titulo, formato, emp_chave, competencia, parametros_json, gerado_em, tamanho, sha256, qtd_pendencias, nome_arquivo)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              'kit_assuncao',
              `Kit de Assunção (${ultimaCompetencia})`,
              'zip',
              empChave,
              ultimaCompetencia,
              JSON.stringify({
                empresa: empChave,
                competencia: ultimaCompetencia,
                indApuracao: indApur,
                tipos: ['resumo', 'liquidos', 'divergencias', 'eventos_ausentes'],
                formato: 'pdf',
              }),
              geradoEm,
              pacote.buffer.length,
              sha,
              pendenciasComp,
              pacote.nome,
            ).lastInsertRowid,
        );
        await arm.salvarRelatorio(kitRelatorioId, pacote.buffer);
        kitNome = pacote.nome;

        atualizarEstado(
          'kit_zip',
          'concluida',
          `Kit ZIP gerado (${pacote.nome}, ${(pacote.buffer.length / 1024).toFixed(1)} KB) e salvo para download em 1 clique.`,
          75,
        );
      } catch (e) {
        atualizarEstado(
          'kit_zip',
          'aviso',
          `Não foi possível gerar o Kit ZIP automaticamente: ${(e as Error).message}`,
          75,
        );
      }
    } else {
      atualizarEstado(
        'kit_zip',
        'aviso',
        'Nenhuma competência com trabalhadores/movimento para gerar o Kit ZIP.',
        75,
      );
    }

    // =========================================================================
    // ETAPA 5 — Dossiê & Mensagem Pronta de Cobrança
    // =========================================================================
    atualizarEstado('dossie_cobranca', 'em_andamento', 'Elaborando mensagem de cobrança e dossiê executivo...', 82);

    const pendCad = pendenciasCadastro(arm.db, empChave);
    const mensagemCobranca = montarMensagemCobranca({
      empChave,
      razaoSocial: raioX.empresa.nome,
      ultimaCompetencia,
      raioX,
      espelho: espelhoGuias,
      provaReal,
      pendCad,
      cpfsDescobertos,
    });

    let resumoIa: string | undefined;
    if (opcoes.gerarResumoIa) {
      try {
        const cfgIa = await lerIaCofre(arm);
        if (cfgIa && cfgIa.modelo && cfgIa.baseUrl) {
          const contextoSeguro = mascararPii({
            empresa: raioX.empresa,
            saude: raioX.saude,
            forcaTrabalho: raioX.forcaTrabalho,
            ultimaCompetencia,
            rubricasAlertas: audS1010.alertas.slice(0, 15),
            provaReal,
            espelhoGuias: espelhoGuias
              ? {
                  prontidao: espelhoGuias.prontidao,
                  motivoProntidao: espelhoGuias.motivoProntidao,
                  dctfweb: {
                    totalEsperadoDarf: espelhoGuias.dctfweb.totalEsperadoDarf,
                    totalInssS5011: espelhoGuias.dctfweb.totalInssS5011,
                    totalIrrfS5012: espelhoGuias.dctfweb.totalIrrfS5012,
                  },
                  fgtsDigital: {
                    totalS5013: espelhoGuias.fgtsDigital.totalS5013,
                    desligamentosComMulta: espelhoGuias.fgtsDigital.desligamentosComMulta,
                  },
                  avisos: espelhoGuias.avisos,
                }
              : null,
          });
          const respIa = await executarChatComFerramentas(
            cfgIa,
            'Você é um especialista em Departamento Pessoal preparando um parecer executivo de assunção de empresa nova. ' +
              'Seja objetivo (máximo 8 linhas em português), destaque riscos críticos de rubricas, guias e eventos faltantes, sem inventar números.',
            [
              {
                role: 'user',
                content: `Elabore o resumo executivo da assunção com base neste dossiê auditado:\n${JSON.stringify(contextoSeguro)}`,
              },
            ],
            [],
            async () => ({}),
            1,
          );
          if (respIa.resposta?.trim()) resumoIa = respIa.resposta.trim();
        }
      } catch {
        /* resumo IA é opcional */
      }
    }

    atualizarEstado(
      'dossie_cobranca',
      'concluida',
      `Mensagem pronta de cobrança gerada${resumoIa ? ' com síntese executiva via IA (LGPD mascarado)' : ' (modo determinístico offline)'}.`,
      90,
    );

    // =========================================================================
    // ETAPA 6 — Baseline do Radar Proativo
    // =========================================================================
    atualizarEstado('baseline_radar', 'em_andamento', 'Criando snapshot inicial do Radar Proativo...', 95);

    let radarResumo = { novosAlertas: 0 };
    try {
      radarResumo = executarRadarDiff(arm, empChave, ultimaImportacaoId, tab);
    } catch {
      /* segue sem abortar */
    }

    const lacunaFinal = extrairLacunaProvaReal(provaReal);
    const semMovimento = raioX.forcaTrabalho.total === 0 && raioX.competencias.length === 0;
    const precisaCpfs = semMovimento || (raioX.forcaTrabalho.total === 0 && lacunaFinal.temLacuna);

    statusGeral = precisaCpfs ? 'aguardando_cpfs' : 'concluido';
    concluidoEm = new Date().toISOString();
    resultadoFinal = {
      notaSaude: raioX.saude.nota,
      nivelSaude: raioX.saude.nivel,
      ultimaCompetencia,
      cpfsDescobertos,
      recibosDescobertos,
      ...(provaReal !== undefined ? { provaReal } : {}),
      ...(espelhoGuias ? { espelhoGuias } : {}),
      ...(kitRelatorioId !== undefined ? { kitRelatorioId } : {}),
      ...(kitNome ? { kitNome } : {}),
      mensagemCobranca,
      ...(resumoIa ? { resumoIa } : {}),
    };

    atualizarEstado(
      'baseline_radar',
      'concluida',
      `Baseline criado no Radar Proativo (${radarResumo.novosAlertas} alerta(s) inicial(is)).` +
        (precisaCpfs
          ? ' Nenhum trabalhador ou movimento localizado — aguardando lista de CPFs para completar a busca.'
          : ''),
      100,
    );

    arm.auditar(
      'assuncao_empresa',
      `emp=${empChave} status=${statusGeral} nota=${raioX.saude.nota} cpfs=${cpfsDescobertos}`,
    );

    return {
      id: wfId,
      tipo: 'assuncao_empresa',
      emp_chave: empChave,
      status: statusGeral,
      etapa_atual: etapaAtual,
      progresso: 100,
      etapas,
      resultado: resultadoFinal,
      iniciado_em: iniciadoEm,
      concluido_em: concluidoEm,
    };
  } catch (e) {
    statusGeral = 'erro';
    concluidoEm = new Date().toISOString();
    atualizarEstado(etapaAtual, 'erro', (e as Error).message, progresso);
    return {
      id: wfId,
      tipo: 'assuncao_empresa',
      emp_chave: empChave,
      status: 'erro',
      etapa_atual: etapaAtual,
      progresso,
      etapas,
      ...(resultadoFinal ? { resultado: resultadoFinal } : {}),
      iniciado_em: iniciadoEm,
      concluido_em: concluidoEm,
    };
  }
}

export function obterExecucaoWorkflow(arm: Armazenamento, id: number): ExecucaoWorkflow | null {
  if (!tabelaExiste(arm.db, 'workflow_execucoes')) return null;
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row = arm.db
    .prepare(
      `SELECT id, tipo, emp_chave, status, etapa_atual, progresso, etapas_json, resultado_json, iniciado_em, concluido_em
         FROM workflow_execucoes
        WHERE id = ?`,
    )
    .get(id) as
    | {
        id: number;
        tipo: string;
        emp_chave: string;
        status: string;
        etapa_atual: string;
        progresso: number;
        etapas_json: string;
        resultado_json: string | null;
        iniciado_em: string;
        concluido_em: string | null;
      }
    | undefined;
  return row ? deserializarWorkflow(row) : null;
}

export function listarExecucoesWorkflow(
  arm: Armazenamento,
  empChave?: string,
  limite = 20,
): ExecucaoWorkflow[] {
  if (!tabelaExiste(arm.db, 'workflow_execucoes')) return [];
  const lim = Math.max(1, Math.min(200, Math.round(limite)));
  const rows = empChave?.trim()
    ? (arm.db
        .prepare(
          `SELECT id, tipo, emp_chave, status, etapa_atual, progresso, etapas_json, resultado_json, iniciado_em, concluido_em
             FROM workflow_execucoes
            WHERE emp_chave = ?
            ORDER BY id DESC
            LIMIT ?`,
        )
        .all(empChave.trim(), lim) as Array<{
        id: number;
        tipo: string;
        emp_chave: string;
        status: string;
        etapa_atual: string;
        progresso: number;
        etapas_json: string;
        resultado_json: string | null;
        iniciado_em: string;
        concluido_em: string | null;
      }>)
    : (arm.db
        .prepare(
          `SELECT id, tipo, emp_chave, status, etapa_atual, progresso, etapas_json, resultado_json, iniciado_em, concluido_em
             FROM workflow_execucoes
            ORDER BY id DESC
            LIMIT ?`,
        )
        .all(lim) as Array<{
        id: number;
        tipo: string;
        emp_chave: string;
        status: string;
        etapa_atual: string;
        progresso: number;
        etapas_json: string;
        resultado_json: string | null;
        iniciado_em: string;
        concluido_em: string | null;
      }>);
  return rows.map(deserializarWorkflow);
}
