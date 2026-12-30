/**
 * Conector oficial do WebService de Download do eSocial (SOAP 1.1 + mTLS A1 + XMLDSig)
 * e Monitor "O que subiu para o eSocial".
 *
 * Implementa:
 * - Consultas de identificadores (Empregador, Tabelas e Trabalhador), 50 por resposta,
 *   com continuação a partir de `dhUltimoEvtRetornado`
 * - Retomada: identificadores já listados e ainda não baixados ficam guardados
 * - Fatiamento automático em janelas de até 30 dias respeitando margem oficial de 65 min
 * - Solicitação de download em lotes de até 50 eventos por chamada
 * - Deduplicação contra a tabela local `eventos` e importação integrada via `importarArquivo`
 * - Monitor "O que subiu para o eSocial" (funciona com XMLs sincronizados ou importados)
 */
import https from 'node:https';
import type { Armazenamento } from '../db/armazenamento.js';
import { CODIGO_PARA_TAG, EVENTOS } from '../esocial/catalogo.js';
import { importarArquivo } from '../importacao/importador.js';
import { log } from '../util/log.js';
import { acharNo, LIMITES_XML_PADRAO, parseXml, serializar, texto, type XNode } from '../xml/arvore.js';
import { LIMITES_ZIP_PADRAO } from '../xml/zip.js';
import { assinarXmlEsocial, credenciaisTls, extrairCertificadoPfx } from './certificado.js';
import { lerCertificadoCofre, type CertificadoCofre } from './cofre.js';

export type AmbienteEsocial = 'producao' | 'restrita';

export const ENDPOINTS_ESOCIAL = {
  producao: {
    consultarIdentificadores:
      'https://webservices.download.esocial.gov.br/servicos/empregador/dwlcirurgico/WsConsultarIdentificadoresEventos.svc',
    solicitarDownload:
      'https://webservices.download.esocial.gov.br/servicos/empregador/dwlcirurgico/WsSolicitarDownloadEventos.svc',
  },
  restrita: {
    consultarIdentificadores:
      'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/dwlcirurgico/WsConsultarIdentificadoresEventos.svc',
    solicitarDownload:
      'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/dwlcirurgico/WsSolicitarDownloadEventos.svc',
  },
} as const;

const NS_CONSULTA_SERVICO =
  'http://www.esocial.gov.br/servicos/empregador/consulta/identificadores-eventos/v1_0_0';
const NS_DOWNLOAD_SERVICO =
  'http://www.esocial.gov.br/servicos/empregador/download/solicitacao/v1_0_0';

const NS_SCHEMA_EMPREGADOR =
  'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/empregador/v1_0_0';
const NS_SCHEMA_TABELA =
  'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/tabela/v1_0_0';
const NS_SCHEMA_TRABALHADOR =
  'http://www.esocial.gov.br/schema/consulta/identificadores-eventos/trabalhador/v1_0_0';
const NS_SCHEMA_DOWNLOAD_ID =
  'http://www.esocial.gov.br/schema/download/solicitacao/id/v1_0_0';
const NS_SCHEMA_DOWNLOAD_RECIBO =
  'http://www.esocial.gov.br/schema/download/solicitacao/nrRecibo/v1_0_0';
const NS_RETORNO_PROCESSAMENTO =
  'http://www.esocial.gov.br/schema/download/retornoProcessamento/v1_0_0';

const MAX_DIAS_JANELA_MS = 30 * 86_400_000;
const MARGEM_MINUTOS_ESOCIAL_MS = 65 * 60 * 1000;
const TAMANHO_LOTE_DOWNLOAD = 50;

export const COTA_DIARIA_DEFENSIVA = 8;
export const COTA_DIARIA_OFICIAL = 10;

/**
 * Respostas depois das quais insistir só gastaria a cota diária: bloqueio, limite,
 * permissão, filtro inválido (403–411, 417) ou falha temporária do governo (301–310).
 * Códigos da seção 7.7/7.8 do Manual de Orientação do Desenvolvedor (v1.16).
 */
const CODIGOS_PARADA_DETERMINISTICA = new Set([
  '301', '307', '308', '309', '310', '403', '404', '405', '407', '409', '410', '411', '417',
]);
/** Parada sem resposta do eSocial (rede, tempo esgotado, resposta ilegível). */
const PARADA_COMUNICACAO = 'comunicacao';

const ORIENTACAO_RESPOSTA: Record<string, string> = {
  '301': 'Erro no sistema do eSocial. Tente novamente mais tarde.',
  '307': 'O eSocial não conseguiu consultar o CNPJ/CPF agora. Tente novamente mais tarde.',
  '308': 'O eSocial não conseguiu processar agora. Tente novamente mais tarde.',
  '309': 'A consulta de procuração da Receita Federal está indisponível. Tente novamente mais tarde.',
  '310': 'A consulta de procuração da Caixa está indisponível. Tente novamente mais tarde.',
  '403': 'O download não é aceito neste período do mês (dias 1 a 7).',
  '404': 'Já há uma solicitação deste empregador em andamento. Aguarde alguns minutos.',
  '405': 'O limite diário do eSocial acabou. Tente novamente amanhã.',
  '407': 'Falta procuração eletrônica para este tipo de evento, ou o certificado não é do representante legal.',
  '409': 'A data final precisa ser pelo menos uma hora anterior à atual.',
  '410': 'O intervalo de datas passou de 31 dias.',
  '411': 'O certificado não pertence a este empregador (mesmo CNPJ base) nem ao representante legal ou procurador.',
  '417': 'O eSocial recusou a estrutura do pedido. Não repita; avise o suporte do sistema.',
};

function descreverResposta(cd: string, desc: string): string {
  const orientacao = ORIENTACAO_RESPOSTA[cd];
  return `[${cd || 'ERRO'}] ${desc || 'Resposta não reconhecida do eSocial.'}${orientacao ? ` ${orientacao}` : ''}`;
}

const TIPOS_TABELA_PADRAO = ['S-1000', 'S-1005', 'S-1010', 'S-1020'];
const TIPOS_EMPREGADOR_PADRAO = ['S-1299', 'S-1298', 'S-5011', 'S-5012', 'S-5013'];

// ---------------------------------------------------------------------------
// QuotaGuard (MOD v1.15/v1.16): Calendar Guard + Ledger Diário + Mutex + OID Sócio
// ---------------------------------------------------------------------------

export interface StatusCotaEsocial {
  dataBrt: string;
  usadas: number;
  limiteDefensivo: number;
  limiteOficial: number;
  restantes: number;
  janelaFechamento: boolean;
}

interface ColunasTabelaCota {
  empCol: string;
  dataCol: string;
  qtdCol: string;
  atualizadoCol?: string;
  ultimoStatusCol?: string;
}

const cacheColunasCota = new WeakMap<object, ColunasTabelaCota | null>();
const cotaMemoriaFallback = new WeakMap<Armazenamento, Map<string, number>>();
const mutexPorEmpregador = new Map<string, Promise<void>>();

function obterPartesDataBrt(agora: Date = new Date()): {
  ano: string;
  mes: string;
  diaBrt: number;
  dataBrt: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(agora);
    const ano = parts.find((p) => p.type === 'year')?.value ?? String(agora.getUTCFullYear());
    const mes = parts.find((p) => p.type === 'month')?.value ?? String(agora.getUTCMonth() + 1).padStart(2, '0');
    const diaStr = parts.find((p) => p.type === 'day')?.value ?? String(agora.getUTCDate()).padStart(2, '0');
    return { ano, mes, diaBrt: Number(diaStr), dataBrt: `${ano}-${mes}-${diaStr}` };
  } catch {
    const brt = new Date(agora.getTime() - 3 * 3_600_000);
    const ano = String(brt.getUTCFullYear());
    const mes = String(brt.getUTCMonth() + 1).padStart(2, '0');
    const diaBrt = brt.getUTCDate();
    return { ano, mes, diaBrt, dataBrt: `${ano}-${mes}-${String(diaBrt).padStart(2, '0')}` };
  }
}

/**
 * Calendar Guard oficial do MOD eSocial v1.15/v1.16:
 * Nos dias 1º a 7 de cada mês (horário de Brasília - America/Sao_Paulo), o WebService de
 * Download Cirúrgico bloqueia consultas com `cdResposta 403` (janela de fechamento).
 */
export function verificarJanelaFechamentoEsocial(agora: Date = new Date()): {
  bloqueado: boolean;
  diaBrt: number;
  motivo?: string;
} {
  const { diaBrt } = obterPartesDataBrt(agora);
  if (diaBrt >= 1 && diaBrt <= 7) {
    return {
      bloqueado: true,
      diaBrt,
      motivo:
        `Janela de fechamento do eSocial (dia ${diaBrt} em BRT): entre os dias 1º e 7 o WebService de Download ` +
        `Cirúrgico rejeita chamadas com cdResposta 403 (MOD v1.15/v1.16). Utilize a Pasta Vigia (Watcher) ou ` +
        `importação manual da pasta Downloads nesses dias, ou retome a sincronização automática a partir do dia 8.`,
    };
  }
  return { bloqueado: false, diaBrt };
}

function detectarColunasTabelaCota(arm: Armazenamento): ColunasTabelaCota | null {
  if (cacheColunasCota.has(arm.db)) {
    return cacheColunasCota.get(arm.db) ?? null;
  }
  try {
    const tabela = arm.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ws_cota_diaria'`)
      .get() as { name: string } | undefined;
    if (!tabela) {
      cacheColunasCota.set(arm.db, null);
      return null;
    }
    const cols = (arm.db.prepare(`PRAGMA table_info(ws_cota_diaria)`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const escolher = (candidatos: string[]) => candidatos.find((c) => cols.includes(c));
    const empCol = escolher(['emp_chave', 'cnpj_raiz', 'empresa']);
    const dataCol = escolher(['data_brt', 'data_ref', 'data', 'dia']);
    const qtdCol = escolher(['usadas', 'chamadas', 'qtd', 'quantidade', 'requisicoes', 'contador']);
    if (!empCol || !dataCol || !qtdCol) {
      cacheColunasCota.set(arm.db, null);
      return null;
    }
    const info: ColunasTabelaCota = {
      empCol,
      dataCol,
      qtdCol,
      atualizadoCol: escolher(['atualizado_em', 'ultima_chamada_em']),
      ultimoStatusCol: escolher(['ultimo_cd_resposta', 'ultimo_status']),
    };
    cacheColunasCota.set(arm.db, info);
    return info;
  } catch {
    cacheColunasCota.set(arm.db, null);
    return null;
  }
}

function lerUsadasCota(arm: Armazenamento, empChave: string, dataBrt: string): number {
  const cols = detectarColunasTabelaCota(arm);
  if (cols) {
    try {
      const row = arm.db
        .prepare(`SELECT ${cols.qtdCol} AS n FROM ws_cota_diaria WHERE ${cols.empCol} = ? AND ${cols.dataCol} = ?`)
        .get(empChave, dataBrt) as { n?: number } | undefined;
      if (row && typeof row.n === 'number' && Number.isFinite(row.n)) {
        return Math.max(0, Math.floor(row.n));
      }
      return 0;
    } catch {
      /* fallback memória abaixo */
    }
  }
  const mapa = cotaMemoriaFallback.get(arm);
  return mapa?.get(`${empChave}|${dataBrt}`) ?? 0;
}

function gravarUsadasCota(
  arm: Armazenamento,
  empChave: string,
  dataBrt: string,
  novoTotal: number,
  ultimoCdResposta?: string,
): number {
  const totalSeguro = Math.max(0, Math.floor(novoTotal));
  const cols = detectarColunasTabelaCota(arm);
  if (cols) {
    try {
      const agoraIso = new Date().toISOString();
      const sets = [`${cols.qtdCol} = ?`];
      const valsUpdate: unknown[] = [totalSeguro];
      if (cols.atualizadoCol) {
        sets.push(`${cols.atualizadoCol} = ?`);
        valsUpdate.push(agoraIso);
      }
      if (cols.ultimoStatusCol && ultimoCdResposta !== undefined) {
        sets.push(`${cols.ultimoStatusCol} = ?`);
        valsUpdate.push(ultimoCdResposta);
      }
      valsUpdate.push(empChave, dataBrt);
      const res = arm.db
        .prepare(`UPDATE ws_cota_diaria SET ${sets.join(', ')} WHERE ${cols.empCol} = ? AND ${cols.dataCol} = ?`)
        .run(...valsUpdate);
      if (res.changes === 0) {
        const insertCols = [cols.empCol, cols.dataCol, cols.qtdCol];
        const insertVals: unknown[] = [empChave, dataBrt, totalSeguro];
        if (cols.atualizadoCol) {
          insertCols.push(cols.atualizadoCol);
          insertVals.push(agoraIso);
        }
        if (cols.ultimoStatusCol) {
          insertCols.push(cols.ultimoStatusCol);
          insertVals.push(ultimoCdResposta ?? null);
        }
        arm.db
          .prepare(
            `INSERT INTO ws_cota_diaria (${insertCols.join(', ')}) VALUES (${insertCols.map(() => '?').join(', ')})`,
          )
          .run(...insertVals);
      }
      return totalSeguro;
    } catch {
      /* fallback memória abaixo */
    }
  }
  let mapa = cotaMemoriaFallback.get(arm);
  if (!mapa) {
    mapa = new Map<string, number>();
    cotaMemoriaFallback.set(arm, mapa);
  }
  mapa.set(`${empChave}|${dataBrt}`, totalSeguro);
  return totalSeguro;
}

/**
 * Consulta o ledger diário (BRT) de chamadas ao WebService de Download do eSocial para o empregador.
 * Reserva margem defensiva de 2 chamadas sobre o teto oficial de 10/dia (`cdResposta 405`).
 */
export function obterStatusCotaEsocial(
  arm: Armazenamento,
  empChave: string,
  agora: Date = new Date(),
): StatusCotaEsocial {
  const { dataBrt } = obterPartesDataBrt(agora);
  const { bloqueado } = verificarJanelaFechamentoEsocial(agora);
  let chaveNormalizada = empChave.trim();
  try {
    chaveNormalizada = interpretarEmpresa(empChave).empChave;
  } catch {
    /* mantém chave original se já for customizada */
  }
  const usadas = lerUsadasCota(arm, chaveNormalizada, dataBrt);
  return {
    dataBrt,
    usadas,
    limiteDefensivo: COTA_DIARIA_DEFENSIVA,
    limiteOficial: COTA_DIARIA_OFICIAL,
    restantes: Math.max(0, COTA_DIARIA_DEFENSIVA - usadas),
    janelaFechamento: bloqueado,
  };
}

function consumirCotaEsocial(
  arm: Armazenamento,
  empChave: string,
  agora: Date = new Date(),
): { permitido: boolean; status: StatusCotaEsocial } {
  const statusAtual = obterStatusCotaEsocial(arm, empChave, agora);
  if (statusAtual.usadas >= COTA_DIARIA_DEFENSIVA) {
    return { permitido: false, status: statusAtual };
  }
  const novoTotal = gravarUsadasCota(arm, empChave, statusAtual.dataBrt, statusAtual.usadas + 1);
  return {
    permitido: true,
    status: {
      ...statusAtual,
      usadas: novoTotal,
      restantes: Math.max(0, COTA_DIARIA_DEFENSIVA - novoTotal),
    },
  };
}

function marcarCotaEsgotadaServidor(
  arm: Armazenamento,
  empChave: string,
  cdResposta: string,
  agora: Date = new Date(),
): void {
  const { dataBrt } = obterPartesDataBrt(agora);
  const atual = lerUsadasCota(arm, empChave, dataBrt);
  gravarUsadasCota(arm, empChave, dataBrt, Math.max(atual, COTA_DIARIA_OFICIAL), cdResposta);
}

function devolverCotaEsocial(arm: Armazenamento, empChave: string): void {
  const { dataBrt } = obterPartesDataBrt();
  gravarUsadasCota(arm, empChave, dataBrt, lerUsadasCota(arm, empChave, dataBrt) - 1);
}

/** Identificadores listados e ainda não baixados: evita gastar a cota listando de novo. */
function chavePendentes(ambiente: AmbienteEsocial, empChave: string): string {
  return `esocial_ws_pendentes:${ambiente}:${empChave}`;
}

async function comMutexEmpregador<T>(chave: string, fn: () => Promise<T>): Promise<T> {
  const anterior = mutexPorEmpregador.get(chave) ?? Promise.resolve();
  let liberar!: () => void;
  const atual = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const encadeado = anterior.then(() => atual);
  mutexPorEmpregador.set(chave, encadeado);
  await anterior;
  try {
    return await fn();
  } finally {
    liberar();
    if (mutexPorEmpregador.get(chave) === encadeado) {
      mutexPorEmpregador.delete(chave);
    }
  }
}

/**
 * Extrai o CPF do sócio/responsável legal de um certificado ICP-Brasil e-CNPJ A1
 * via OID `2.16.76.1.3.4` (Responsável PJ: `ddmmyyyy` + 11 dígitos CPF) ou, como
 * fallback para e-CPF, via OID `2.16.76.1.3.1`.
 */
export function extrairCpfSocioCertificado(certDerBase64OuBuf: string | Buffer): string | undefined {
  const buf = Buffer.isBuffer(certDerBase64OuBuf)
    ? certDerBase64OuBuf
    : Buffer.from(
        certDerBase64OuBuf
          .replace(/-----BEGIN CERTIFICATE-----/g, '')
          .replace(/-----END CERTIFICATE-----/g, '')
          .replace(/\s+/g, ''),
        'base64',
      );
  if (!buf.length) return undefined;

  const lerValorAposOid = (oidBytes: Buffer): string | undefined => {
    let inicioBusca = 0;
    while (inicioBusca < buf.length) {
      const idx = buf.indexOf(oidBytes, inicioBusca);
      if (idx < 0) return undefined;
      let pos = idx + oidBytes.length;
      for (let passo = 0; passo < 3 && pos + 2 <= buf.length; passo++) {
        const tag = buf[pos++];
        let len = buf[pos++];
        if (len & 0x80) {
          const nBytes = len & 0x7f;
          if (nBytes === 0 || nBytes > 4 || pos + nBytes > buf.length) break;
          len = 0;
          for (let i = 0; i < nBytes; i++) len = (len << 8) | buf[pos++];
        }
        if (tag === 0xa0) continue; // explicit context tag [0]
        if (tag === 0x04 || tag === 0x0c || tag === 0x13 || tag === 0x16) {
          if (pos + len <= buf.length) {
            return buf.subarray(pos, pos + len).toString('utf8').trim();
          }
          break;
        }
        break;
      }
      inicioBusca = idx + 1;
    }
    return undefined;
  };

  // Prioridade: OID 2.16.76.1.3.4 (Responsável PJ / Sócio) -> fallback 2.16.76.1.3.1 (PF)
  const oids = [
    Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x04]),
    Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01]),
  ];

  for (const oid of oids) {
    const raw = lerValorAposOid(oid);
    if (!raw) continue;
    let cpf: string | undefined;
    if (raw.length >= 19) {
      const fatia = raw.slice(8, 19).replace(/\D/g, '');
      if (fatia.length === 11) cpf = fatia;
    }
    if (!cpf) {
      const apenasDigitos = raw.replace(/\D/g, '');
      if (apenasDigitos.length === 11) cpf = apenasDigitos;
      else if (apenasDigitos.length >= 19) cpf = apenasDigitos.slice(8, 19);
    }
    if (cpf && cpf.length === 11 && !/^(\d)\1{10}$/.test(cpf)) {
      return cpf;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Utilitários de data/XML
// ---------------------------------------------------------------------------

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizarNrInsc(tpInsc: '1' | '2', nrInsc: string): string {
  const digitos = nrInsc.replace(/\D/g, '');
  if (tpInsc === '1' && digitos.length === 14) {
    return digitos.slice(0, 8);
  }
  return digitos;
}

/** Brasília não tem horário de verão desde 2019. */
const DESLOCAMENTO_BRT_MS = 3 * 3_600_000;

/** Lê a data como relógio de Brasília, representado nos campos UTC. */
function parseDataHoraUtc(valor: string, fimDoDia: boolean): number {
  const s = valor.trim();
  const mData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (mData) {
    return Date.UTC(
      Number(mData[1]),
      Number(mData[2]) - 1,
      Number(mData[3]),
      fimDoDia ? 23 : 0,
      fimDoDia ? 59 : 0,
      fimDoDia ? 59 : 0,
    );
  }
  const mIsoSemTz = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (mIsoSemTz) {
    return Date.UTC(
      Number(mIsoSemTz[1]),
      Number(mIsoSemTz[2]) - 1,
      Number(mIsoSemTz[3]),
      Number(mIsoSemTz[4]),
      Number(mIsoSemTz[5]),
      Number(mIsoSemTz[6] ?? '0'),
    );
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) {
    throw new Error(`Data/hora inválida: "${valor}".`);
  }
  return ms - DESLOCAMENTO_BRT_MS;
}

function formatarDataHoraEsocial(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

/**
 * Fatia um intervalo em janelas de no máximo 30 dias e limita `dtFim` a no máximo
 * `agora - 65 minutos`, conforme exigência oficial do WebService do eSocial.
 */
export function fatiarJanelas30Dias(
  dtIni: string,
  dtFim: string,
  agora: Date = new Date(),
): Array<{ dtIni: string; dtFim: string }> {
  const iniMs = parseDataHoraUtc(dtIni, false);
  const fimSolicitadoMs = parseDataHoraUtc(dtFim, true);
  // O eSocial lê dtIni/dtFim sem fuso, no horário de Brasília: o teto precisa estar no mesmo relógio.
  const limiteMs =
    Math.floor((agora.getTime() - DESLOCAMENTO_BRT_MS - MARGEM_MINUTOS_ESOCIAL_MS) / 1000) * 1000;
  const fimMs = Math.min(fimSolicitadoMs, limiteMs);

  if (iniMs > fimMs) return [];

  const janelas: Array<{ dtIni: string; dtFim: string }> = [];
  let cursor = iniMs;
  while (cursor <= fimMs) {
    const blocoFim = Math.min(fimMs, cursor + MAX_DIAS_JANELA_MS - 1000);
    janelas.push({
      dtIni: formatarDataHoraEsocial(cursor),
      dtFim: formatarDataHoraEsocial(blocoFim),
    });
    cursor = blocoFim + 1000;
  }
  return janelas;
}

// ---------------------------------------------------------------------------
// Builders de XML de consulta, download e envelope SOAP
// ---------------------------------------------------------------------------

export function montarXmlConsultaEmpregador(params: {
  tpInsc: '1' | '2';
  nrInsc: string;
  tpEvt: string;
  perApur: string;
}): string {
  const nr = normalizarNrInsc(params.tpInsc, params.nrInsc);
  return (
    `<eSocial xmlns="${NS_SCHEMA_EMPREGADOR}">` +
    `<consultaIdentificadoresEvts>` +
    `<ideEmpregador><tpInsc>${escXml(params.tpInsc)}</tpInsc><nrInsc>${escXml(nr)}</nrInsc></ideEmpregador>` +
    `<consultaEvtsEmpregador><tpEvt>${escXml(params.tpEvt)}</tpEvt><perApur>${escXml(params.perApur)}</perApur></consultaEvtsEmpregador>` +
    `</consultaIdentificadoresEvts>` +
    `</eSocial>`
  );
}

export function montarXmlConsultaTabela(params: {
  tpInsc: '1' | '2';
  nrInsc: string;
  tpEvt: string;
  dtIni?: string;
  dtFim?: string;
  chEvt?: string;
}): string {
  const nr = normalizarNrInsc(params.tpInsc, params.nrInsc);
  let corpo = `<tpEvt>${escXml(params.tpEvt)}</tpEvt>`;
  if (params.chEvt) corpo += `<chEvt>${escXml(params.chEvt)}</chEvt>`;
  if (params.dtIni) corpo += `<dtIni>${escXml(params.dtIni)}</dtIni>`;
  if (params.dtFim) corpo += `<dtFim>${escXml(params.dtFim)}</dtFim>`;
  return (
    `<eSocial xmlns="${NS_SCHEMA_TABELA}">` +
    `<consultaIdentificadoresEvts>` +
    `<ideEmpregador><tpInsc>${escXml(params.tpInsc)}</tpInsc><nrInsc>${escXml(nr)}</nrInsc></ideEmpregador>` +
    `<consultaEvtsTabela>${corpo}</consultaEvtsTabela>` +
    `</consultaIdentificadoresEvts>` +
    `</eSocial>`
  );
}

export function montarXmlConsultaTrabalhador(params: {
  tpInsc: '1' | '2';
  nrInsc: string;
  cpfTrab: string;
  dtIni: string;
  dtFim: string;
}): string {
  const nr = normalizarNrInsc(params.tpInsc, params.nrInsc);
  const cpf = params.cpfTrab.replace(/\D/g, '');
  return (
    `<eSocial xmlns="${NS_SCHEMA_TRABALHADOR}">` +
    `<consultaIdentificadoresEvts>` +
    `<ideEmpregador><tpInsc>${escXml(params.tpInsc)}</tpInsc><nrInsc>${escXml(nr)}</nrInsc></ideEmpregador>` +
    `<consultaEvtsTrabalhador>` +
    `<cpfTrab>${escXml(cpf)}</cpfTrab>` +
    `<dtIni>${escXml(params.dtIni)}</dtIni>` +
    `<dtFim>${escXml(params.dtFim)}</dtFim>` +
    `</consultaEvtsTrabalhador>` +
    `</consultaIdentificadoresEvts>` +
    `</eSocial>`
  );
}

export function montarXmlDownloadPorId(params: {
  tpInsc: '1' | '2';
  nrInsc: string;
  ids: string[];
}): string {
  const nr = normalizarNrInsc(params.tpInsc, params.nrInsc);
  const tagsIds = params.ids.map((id) => `<id>${escXml(id.trim())}</id>`).join('');
  return (
    `<eSocial xmlns="${NS_SCHEMA_DOWNLOAD_ID}">` +
    `<download>` +
    `<ideEmpregador><tpInsc>${escXml(params.tpInsc)}</tpInsc><nrInsc>${escXml(nr)}</nrInsc></ideEmpregador>` +
    `<solicDownloadEvtsPorId>${tagsIds}</solicDownloadEvtsPorId>` +
    `</download>` +
    `</eSocial>`
  );
}

export function montarXmlDownloadPorRecibo(params: {
  tpInsc: '1' | '2';
  nrInsc: string;
  recibos: string[];
}): string {
  const nr = normalizarNrInsc(params.tpInsc, params.nrInsc);
  const tagsRecibos = params.recibos.map((r) => `<nrRec>${escXml(r.trim())}</nrRec>`).join('');
  return (
    `<eSocial xmlns="${NS_SCHEMA_DOWNLOAD_RECIBO}">` +
    `<download>` +
    `<ideEmpregador><tpInsc>${escXml(params.tpInsc)}</tpInsc><nrInsc>${escXml(nr)}</nrInsc></ideEmpregador>` +
    `<solicDownloadEventosPorNrRecibo>${tagsRecibos}</solicDownloadEventosPorNrRecibo>` +
    `</download>` +
    `</eSocial>`
  );
}

export function montarEnvelopeSoap(
  metodo: string,
  namespaceServico: string,
  tagParametro: string,
  xmlAssinado: string,
): string {
  const corpoXml = xmlAssinado.replace(/^\uFEFF/, '').replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, '').trim();
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:v1="${escXml(namespaceServico)}">` +
    `<soapenv:Header/>` +
    `<soapenv:Body>` +
    `<v1:${metodo}>` +
    `<v1:${tagParametro}>${corpoXml}</v1:${tagParametro}>` +
    `</v1:${metodo}>` +
    `</soapenv:Body>` +
    `</soapenv:Envelope>`
  );
}

// ---------------------------------------------------------------------------
// Parsers das respostas SOAP do eSocial
// ---------------------------------------------------------------------------

function coletarNosPorNome(no: XNode, nome: string, out: XNode[] = []): XNode[] {
  if (no.n === nome) out.push(no);
  for (const f of no.c ?? []) coletarNosPorNome(f, nome, out);
  return out;
}

function extrairFault(raiz: XNode): { cdResposta: string; descResposta: string } | null {
  const fault = acharNo(raiz, (n) => n.n === 'Fault');
  if (!fault) return null;
  const code = texto(fault, 'faultcode') ?? texto(fault, 'Code/Value') ?? 'SOAP_FAULT';
  const msg =
    texto(fault, 'faultstring') ??
    texto(fault, 'Reason/Text') ??
    'Falha SOAP retornada pelo servidor do eSocial.';
  return { cdResposta: code, descResposta: msg };
}

export function extrairRespostaConsulta(xmlResposta: string): {
  cdResposta: string;
  descResposta: string;
  qtdeTotal: number;
  dhUltimo?: string;
  itens: Array<{ id: string; nrRec?: string }>;
} {
  const raiz = parseXml(xmlResposta);
  const fault = extrairFault(raiz);
  if (fault) {
    return { ...fault, qtdeTotal: 0, itens: [] };
  }

  const retorno = acharNo(raiz, (n) => n.n === 'retornoConsultaIdentificadoresEvts') ?? raiz;
  const statusNo = acharNo(retorno, (n) => n.n === 'status');
  const cdResposta = texto(statusNo, 'cdResposta') ?? '';
  const descResposta = texto(statusNo, 'descResposta') ?? '';

  const blocoIds = acharNo(retorno, (n) => n.n === 'retornoIdentificadoresEvts');
  const nosIdent = [
    ...coletarNosPorNome(blocoIds ?? retorno, 'identificador'),
    ...coletarNosPorNome(blocoIds ?? retorno, 'identificadorEvt'),
  ];

  const vistos = new Set<string>();
  const itens: Array<{ id: string; nrRec?: string }> = [];
  for (const ident of nosIdent) {
    const id = texto(ident, 'id')?.trim();
    if (!id || vistos.has(id)) continue;
    vistos.add(id);
    const nrRec = texto(ident, 'nrRec')?.trim();
    itens.push(nrRec ? { id, nrRec } : { id });
  }

  const qtdeDeclarada = Number(texto(blocoIds, 'qtdeTotEvtsConsulta'));
  const qtdeTotal = Number.isFinite(qtdeDeclarada) && qtdeDeclarada >= 0 ? qtdeDeclarada : itens.length;

  const dhUltimo = texto(blocoIds, 'dhUltimoEvtRetornado')?.trim();
  return { cdResposta, descResposta, qtdeTotal, ...(dhUltimo ? { dhUltimo } : {}), itens };
}

function extrairIdEvento(no: XNode): string | undefined {
  const evt = acharNo(no, (n) => /^evt[A-Z]/.test(n.n) && Boolean(n.a?.Id));
  return evt?.a?.Id;
}

export function extrairXmlsDownload(xmlResposta: string): {
  cdResposta: string;
  descResposta: string;
  arquivos: Array<{ nome: string; xml: string }>;
  /** Itens pedidos que o eSocial devolveu sem o arquivo (202 não encontrado, 401 inválido). */
  recusados: Array<{ cdResposta: string; descResposta: string }>;
} {
  const raiz = parseXml(xmlResposta);
  const fault = extrairFault(raiz);
  if (fault) {
    return { ...fault, arquivos: [], recusados: [] };
  }

  const retorno =
    acharNo(raiz, (n) => n.n === 'retornoSolicitacaoDownloadEvento') ??
    acharNo(raiz, (n) => n.n === 'retornoProcessamentoDownload') ??
    raiz;

  const statusTopo = retorno.c?.find((f) => f.n === 'status') ?? acharNo(retorno, (n) => n.n === 'status');
  const cdResposta = texto(statusTopo, 'cdResposta') ?? '';
  const descResposta = texto(statusTopo, 'descResposta') ?? '';

  const arquivos: Array<{ nome: string; xml: string }> = [];
  let nosArquivo = coletarNosPorNome(retorno, 'arquivo');
  if (!nosArquivo.length) {
    // Variante sem o invólucro <arquivo>: cada <evento> traz o XML do evento e, ao lado, o <recibo>.
    nosArquivo = coletarNosPorNome(retorno, 'evento').map((ev) => {
      const filhos = (ev.c ?? []).filter((f) => f.n !== 'recibo');
      const recibo = (ev.c ?? []).find((f) => f.n === 'recibo');
      const evento: XNode = { ...ev, c: filhos };
      return { n: 'arquivo', c: recibo ? [evento, recibo] : [evento] } as XNode;
    });
  }

  let seq = 0;
  const recusados: Array<{ cdResposta: string; descResposta: string }> = [];
  for (const arq of nosArquivo) {
    // Formato do XSD RetornoSolicitacaoDownloadEventos v1_0_0: <arquivo><status/><evt Id/><rec nrRec/></arquivo>.
    const evt = arq.c?.find((f) => f.n === 'evt');
    const rec = arq.c?.find((f) => f.n === 'rec');
    const stArq = arq.c?.find((f) => f.n === 'status');
    if (stArq && !evt && !arq.c?.some((f) => f.n !== 'status')) {
      recusados.push({
        cdResposta: texto(stArq, 'cdResposta') ?? '',
        descResposta: texto(stArq, 'descResposta') ?? '',
      });
      continue;
    }
    if (evt) {
      seq++;
      const eventoId = evt.a?.Id ?? extrairIdEvento(evt) ?? `evento-${seq}`;
      const nome = `${eventoId.replace(/[^A-Za-z0-9._-]/g, '_')}.xml`;
      const xml =
        `<eSocial xmlns="${NS_RETORNO_PROCESSAMENTO}">` +
        `<retornoProcessamentoDownload>` +
        serializar({ n: 'evento', ns: NS_RETORNO_PROCESSAMENTO, c: evt.c }, NS_RETORNO_PROCESSAMENTO) +
        (rec?.c?.length
          ? serializar({ n: 'recibo', ns: NS_RETORNO_PROCESSAMENTO, c: rec.c }, NS_RETORNO_PROCESSAMENTO)
          : '') +
        `</retornoProcessamentoDownload>` +
        `</eSocial>`;
      arquivos.push({ nome, xml });
      continue;
    }
    const evNo = arq.c?.find((f) => f.n === 'evento');
    const recNo = arq.c?.find((f) => f.n === 'recibo');
    const procNo = arq.c?.find((f) => f.n === 'retornoProcessamentoDownload');
    const esocialDireto = arq.c?.find((f) => f.n === 'eSocial');

    if (evNo) {
      seq++;
      const eventoId = extrairIdEvento(evNo) ?? `evento-${seq}`;
      const nome = `${eventoId.replace(/[^A-Za-z0-9._-]/g, '_')}.xml`;
      const xml =
        `<eSocial xmlns="${NS_RETORNO_PROCESSAMENTO}">` +
        `<retornoProcessamentoDownload>` +
        serializar(evNo) +
        (recNo ? serializar(recNo) : '') +
        `</retornoProcessamentoDownload>` +
        `</eSocial>`;
      arquivos.push({ nome, xml });
    } else if (procNo) {
      seq++;
      const eventoId = extrairIdEvento(procNo) ?? `evento-${seq}`;
      const nome = `${eventoId.replace(/[^A-Za-z0-9._-]/g, '_')}.xml`;
      const xml = `<eSocial xmlns="${NS_RETORNO_PROCESSAMENTO}">${serializar(procNo)}</eSocial>`;
      arquivos.push({ nome, xml });
    } else if (esocialDireto) {
      seq++;
      const eventoId = extrairIdEvento(esocialDireto) ?? `evento-${seq}`;
      const nome = `${eventoId.replace(/[^A-Za-z0-9._-]/g, '_')}.xml`;
      arquivos.push({ nome, xml: serializar(esocialDireto) });
    }
  }

  return { cdResposta, descResposta, arquivos, recusados };
}

// ---------------------------------------------------------------------------
// Cliente HTTPS mTLS oficial do eSocial
// ---------------------------------------------------------------------------

const MAX_BYTES_RESPOSTA = 64 * 1024 * 1024;

/** `chegouAoEsocial` falso: o pedido nunca saiu, então não conta no limite diário. */
class ErroComunicacao extends Error {
  constructor(
    msg: string,
    readonly chegouAoEsocial: boolean,
  ) {
    super(msg);
  }
}

async function enviarSoapEsocial(
  urlStr: string,
  soapAction: string,
  envelope: string,
  cert: Pick<CertificadoCofre, 'pfxBase64' | 'passphrase'>,
): Promise<string> {
  const url = new URL(urlStr);
  const body = Buffer.from(envelope, 'utf8');
  const tls = await credenciaisTls(Buffer.from(cert.pfxBase64, 'base64'), cert.passphrase);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        ...tls,
        rejectUnauthorized: true,
        timeout: 30_000,
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${soapAction}"`,
          'Content-Length': body.length,
          'User-Agent': 'FolhaESocialLocal/1.0',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_BYTES_RESPOSTA) {
            req.destroy(new Error('Resposta do eSocial maior que o esperado.'));
            return;
          }
          chunks.push(chunk);
        });
        // Conexão cortada no meio não dispara `end`: sem isto a sincronização ficaria presa.
        res.on('aborted', () => reject(new ErroComunicacao('A conexão com o eSocial caiu antes do fim da resposta.', true)));
        res.on('error', () => reject(new ErroComunicacao('A conexão com o eSocial caiu antes do fim da resposta.', true)));
        res.on('end', () => {
          const resposta = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            resolve(resposta);
            return;
          }
          // Respostas 500 de SOAP frequentemente carregam <soap:Fault> estruturado
          if (resposta.includes('Envelope') && resposta.includes('Fault')) {
            resolve(resposta);
            return;
          }
          reject(new ErroComunicacao(`HTTP ${status} retornado pelo WebService do eSocial.`, true));
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado (30s) na comunicação com o WebService do eSocial.'));
    });

    req.on('error', (err: NodeJS.ErrnoException) => {
      const msg = err.message || String(err);
      if (/UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT|CERT_HAS_EXPIRED/i.test(`${err.code ?? ''} ${msg}`)) {
        reject(new ErroComunicacao(`Falha na validação TLS do servidor do eSocial: ${msg}`, false));
        return;
      }
      if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(`${err.code ?? ''} ${msg}`)) {
        reject(
          new ErroComunicacao(`Não foi possível conectar ao WebService do eSocial (${err.code ?? 'rede'}).`, false),
        );
        return;
      }
      reject(new ErroComunicacao(`Erro de comunicação com o eSocial: ${msg}`, true));
    });

    req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Empacotador ZIP (STORE, sem compressão, 100% nativo) para importação atômica
// ---------------------------------------------------------------------------

const TABELA_CRC32 = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = TABELA_CRC32[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function criarZipEmMemoria(arquivos: Array<{ nome: string; dados: Buffer }>): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let offset = 0;

  for (const arq of arquivos) {
    const nomeBuf = Buffer.from(arq.nome, 'utf8');
    const dados = arq.dados;
    const crc = crc32(dados);

    const local = Buffer.alloc(30 + nomeBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(0, 8); // method STORE
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0, 12); // mod date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dados.length, 18);
    local.writeUInt32LE(dados.length, 22);
    local.writeUInt16LE(nomeBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nomeBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nomeBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dados.length, 20);
    central.writeUInt32LE(dados.length, 24);
    central.writeUInt16LE(nomeBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nomeBuf.copy(central, 46);

    locais.push(local, dados);
    centrais.push(central);
    offset += local.length + dados.length;
  }

  const centralBuf = Buffer.concat(centrais);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(arquivos.length, 8);
  eocd.writeUInt16LE(arquivos.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locais, centralBuf, eocd]);
}

// ---------------------------------------------------------------------------
// Orquestrador de sincronização com o eSocial
// ---------------------------------------------------------------------------

export interface OpcoesSincronizacao {
  empresa: string;
  ambiente?: AmbienteEsocial;
  modo: 'empresa_nova' | 'tabelas' | 'periodo' | 'trabalhador' | 'recibos';
  perIni?: string;
  perFim?: string;
  dtIni?: string;
  dtFim?: string;
  cpfTrab?: string;
  cpfsExtras?: string[];
  recibos?: string[];
  tipos?: string[];
  ignorarJanelaFechamento?: boolean;
}

export interface ResultadoSincronizacao {
  ok: boolean;
  ambiente: AmbienteEsocial;
  modo: string;
  consultados: number;
  jaExistentes: number;
  baixados: number;
  novosImportados: number;
  importacaoId?: number;
  cotaRestante?: number;
  bloqueadoJanelaFechamento?: boolean;
  codigoParada?: string;
  cpfSocioDetectado?: boolean;
  etapas: Array<{ etapa: string; status: 'ok' | 'aviso' | 'erro'; detalhe: string; quantidade: number }>;
  erros: string[];
}

function interpretarEmpresa(empresa: string): { tpInsc: '1' | '2'; nrInsc: string; empChave: string } {
  const limpa = empresa.trim();
  const m = /^([12]):(\d{8,14})$/.exec(limpa);
  if (m) {
    const tpInsc = m[1] as '1' | '2';
    const nrInsc = normalizarNrInsc(tpInsc, m[2]);
    return { tpInsc, nrInsc, empChave: `${tpInsc}:${nrInsc}` };
  }
  const digitos = limpa.replace(/\D/g, '');
  if (digitos.length === 14 || digitos.length === 8) {
    const nrInsc = digitos.slice(0, 8);
    return { tpInsc: '1', nrInsc, empChave: `1:${nrInsc}` };
  }
  if (digitos.length === 11) {
    return { tpInsc: '2', nrInsc: digitos, empChave: `2:${digitos}` };
  }
  throw new Error(`Identificador de empresa inválido: "${empresa}". Use o formato "1:12345678" ou CNPJ/CPF.`);
}

function listarCompetencias(perIni?: string, perFim?: string): string[] {
  const agora = new Date(Date.now() - DESLOCAMENTO_BRT_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const fimPadrao = `${agora.getUTCFullYear()}-${pad(agora.getUTCMonth() + 1)}`;
  const dIniPadrao = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - 2, 1));
  const iniPadrao = `${dIniPadrao.getUTCFullYear()}-${pad(dIniPadrao.getUTCMonth() + 1)}`;

  const ini = perIni && /^\d{4}-\d{2}$/.test(perIni) ? perIni : iniPadrao;
  const fim = perFim && /^\d{4}-\d{2}$/.test(perFim) ? perFim : perIni && /^\d{4}-\d{2}$/.test(perIni) ? perIni : fimPadrao;

  const [y1, m1] = ini.split('-').map(Number);
  const [y2, m2] = fim.split('-').map(Number);
  const out: string[] = [];
  let y = y1;
  let m = m1;
  let limite = 0;
  while ((y < y2 || (y === y2 && m <= m2)) && limite < 60) {
    out.push(`${y}-${pad(m)}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    limite++;
  }
  return out;
}

function consultarIdsExistentes(arm: Armazenamento, ids: string[]): Set<string> {
  const existentes = new Set<string>();
  const tamanhoChunk = 400;
  for (let i = 0; i < ids.length; i += tamanhoChunk) {
    const lote = ids.slice(i, i + tamanhoChunk);
    const placeholders = lote.map(() => '?').join(',');
    const linhas = arm.db
      .prepare(`SELECT evento_id FROM eventos WHERE evento_id IN (${placeholders})`)
      .all(...lote) as Array<{ evento_id: string }>;
    for (const l of linhas) existentes.add(l.evento_id);
  }
  return existentes;
}

function consultarRecibosExistentes(arm: Armazenamento, recibos: string[]): Set<string> {
  const existentes = new Set<string>();
  const tamanhoChunk = 400;
  for (let i = 0; i < recibos.length; i += tamanhoChunk) {
    const lote = recibos.slice(i, i + tamanhoChunk);
    const placeholders = lote.map(() => '?').join(',');
    const linhas = arm.db
      .prepare(`SELECT nr_recibo FROM recibos WHERE nr_recibo IN (${placeholders})`)
      .all(...lote) as Array<{ nr_recibo: string }>;
    for (const l of linhas) existentes.add(l.nr_recibo);
  }
  return existentes;
}

function ehSucessoEsocial(cdResposta: string): boolean {
  return cdResposta === '200' || cdResposta === '201' || cdResposta === '202';
}

function ehCodigoParadaDeterministica(cdResposta: string): boolean {
  const cd = cdResposta.trim();
  // Sem código numérico (SOAP Fault, resposta vazia) não dá para saber o motivo: não insistir.
  return !/^\d+$/.test(cd) || CODIGOS_PARADA_DETERMINISTICA.has(cd);
}

export async function sincronizarEmpresaEsocial(
  arm: Armazenamento,
  opcoes: OpcoesSincronizacao,
): Promise<ResultadoSincronizacao> {
  const ambiente: AmbienteEsocial = opcoes.ambiente ?? 'producao';
  let emp: { tpInsc: '1' | '2'; nrInsc: string; empChave: string };
  try {
    emp = interpretarEmpresa(opcoes.empresa);
  } catch (e) {
    const msg = (e as Error).message;
    return {
      ok: false,
      ambiente,
      modo: opcoes.modo,
      consultados: 0,
      jaExistentes: 0,
      baixados: 0,
      novosImportados: 0,
      etapas: [{ etapa: 'validacao', status: 'erro', detalhe: msg, quantidade: 0 }],
      erros: [msg],
    };
  }

  return comMutexEmpregador(emp.empChave, () => executarSincronizacaoComMutex(arm, emp, opcoes));
}

async function executarSincronizacaoComMutex(
  arm: Armazenamento,
  emp: { tpInsc: '1' | '2'; nrInsc: string; empChave: string },
  opcoes: OpcoesSincronizacao,
): Promise<ResultadoSincronizacao> {
  const ambiente: AmbienteEsocial = opcoes.ambiente ?? 'producao';
  const etapas: ResultadoSincronizacao['etapas'] = [];
  const erros: string[] = [];
  const cotaAtual = () => obterStatusCotaEsocial(arm, emp.empChave).restantes;

  const resultadoErro = (
    msg: string,
    etapa = 'validacao',
    extra: Partial<ResultadoSincronizacao> = {},
  ): ResultadoSincronizacao => {
    etapas.push({ etapa, status: 'erro', detalhe: msg, quantidade: 0 });
    erros.push(msg);
    return {
      ok: false,
      ambiente,
      modo: opcoes.modo,
      consultados: 0,
      jaExistentes: 0,
      baixados: 0,
      novosImportados: 0,
      cotaRestante: cotaAtual(),
      etapas,
      erros,
      ...extra,
    };
  };

  // 0. Calendar Guard (dias 1..7 BRT -> cdResposta 403 no eSocial)
  const janelaFech = verificarJanelaFechamentoEsocial();
  if (janelaFech.bloqueado && ambiente !== 'restrita' && !opcoes.ignorarJanelaFechamento) {
    return resultadoErro(janelaFech.motivo!, 'janela_fechamento', {
      bloqueadoJanelaFechamento: true,
      codigoParada: '403',
    });
  }

  // 0b. Quota Ledger pré-checagem (teto defensivo 8/10)
  const statusInicialCota = obterStatusCotaEsocial(arm, emp.empChave);
  if (statusInicialCota.restantes <= 0) {
    return resultadoErro(
      `Limite defensivo diário de chamadas ao WebService do eSocial atingido (${statusInicialCota.usadas}/${COTA_DIARIA_DEFENSIVA} em ${statusInicialCota.dataBrt}; teto oficial ${COTA_DIARIA_OFICIAL}/dia cdResposta 405). Aguarde a virada do dia (BRT) ou use a Pasta Vigia/Downloads.`,
      'cota_diaria',
      { cotaRestante: 0, codigoParada: '405' },
    );
  }

  const certCofre = await lerCertificadoCofre(arm);
  if (!certCofre) {
    return resultadoErro(
      'Nenhum certificado digital A1 configurado no cofre local. Cadastre o certificado antes de sincronizar.',
      'certificado',
    );
  }

  const ateMs = Date.parse(certCofre.validoAte);
  if (!Number.isFinite(ateMs) || ateMs < Date.now()) {
    return resultadoErro(
      `O certificado digital A1 (${certCofre.apelido || certCofre.titular}) está vencido.`,
      'certificado',
    );
  }

  let certInfo: Awaited<ReturnType<typeof extrairCertificadoPfx>>;
  try {
    certInfo = await extrairCertificadoPfx(Buffer.from(certCofre.pfxBase64, 'base64'), certCofre.passphrase);
    etapas.push({
      etapa: 'certificado',
      status: 'ok',
      detalhe: `Certificado A1 válido carregado (${certInfo.titular}).`,
      quantidade: 1,
    });
  } catch (e) {
    return resultadoErro(`Falha ao carregar o certificado digital A1: ${(e as Error).message}`, 'certificado');
  }

  const docCert = (certInfo.documento ?? '').replace(/\D/g, '');
  if (emp.tpInsc === '1' && docCert.length === 14 && docCert.slice(0, 8) !== emp.nrInsc) {
    etapas.push({
      etapa: 'certificado',
      status: 'aviso',
      detalhe:
        'O certificado é de outro CNPJ. A consulta só funciona se ele tiver procuração eletrônica deste empregador.',
      quantidade: 0,
    });
  }

  // Extração automática de CPF do sócio responsável via OID ICP-Brasil 2.16.76.1.3.4
  const cpfSocio = extrairCpfSocioCertificado(certInfo.certDerBase64);

  const urls = ENDPOINTS_ESOCIAL[ambiente];
  const idsEncontrados = new Set<string>();
  const arquivosBaixados: Array<{ nome: string; dados: Buffer }> = [];
  let paradoPorCota = false;
  let codigoParada: string | undefined;
  let motivoParada: string | undefined;
  let recibosConsultados = 0;
  let recibosJaExistentes = 0;
  const chavePend = chavePendentes(ambiente, emp.empChave);
  const pendentes = new Set(arm.obterConfig<string[]>(chavePend, []));
  if (opcoes.modo !== 'recibos') for (const id of pendentes) idsEncontrados.add(id);

  const podeContinuarSoap = (): boolean => !paradoPorCota && !codigoParada;

  const registrarParadaDeterministica = (cdResposta: string, descResposta: string) => {
    codigoParada = cdResposta.trim() || PARADA_COMUNICACAO;
    motivoParada = descreverResposta(codigoParada, descResposta);
    if (codigoParada === '405') {
      marcarCotaEsgotadaServidor(arm, emp.empChave, codigoParada);
    }
  };

  const tentarConsumirCota = (reservarParaDownload = false): boolean => {
    const status = obterStatusCotaEsocial(arm, emp.empChave);
    const minimoNecessario = reservarParaDownload && idsEncontrados.size > 0 ? 2 : 1;
    if (status.restantes < minimoNecessario) {
      paradoPorCota = true;
      return false;
    }
    const consumo = consumirCotaEsocial(arm, emp.empChave);
    if (!consumo.permitido) {
      paradoPorCota = true;
      return false;
    }
    return true;
  };

  const registrarFalhaComunicacao = (e: unknown): string => {
    codigoParada = PARADA_COMUNICACAO;
    motivoParada = `${(e as Error).message} A sincronização foi interrompida para não gastar o limite diário.`;
    if (e instanceof ErroComunicacao && !e.chegouAoEsocial) devolverCotaEsocial(arm, emp.empChave);
    return motivoParada;
  };

  /**
   * Uma consulta e, quando a mensagem aceita `dtIni`, as páginas seguintes: o eSocial
   * devolve no máximo 50 identificadores por vez (manual, seção 7.7.17).
   */
  const consultarSoap = async (
    metodo: string,
    tagParametro: string,
    montarXml: (dtIni?: string) => string,
    paginavel: boolean,
  ): Promise<{ ok: boolean; qtd: number; faltando: number; aviso?: string; erro?: string; parado?: boolean }> => {
    let dtIni: string | undefined;
    let qtd = 0;
    let faltando = 0;
    const vistos = new Set<string>();
    for (;;) {
      const primeira = dtIni === undefined;
      if (!podeContinuarSoap()) {
        return { ok: !primeira, qtd, faltando, parado: true };
      }
      if (!tentarConsumirCota(true)) {
        return {
          ok: true,
          qtd,
          faltando,
          parado: true,
          aviso: `Cota defensiva diária (${COTA_DIARIA_DEFENSIVA}/${COTA_DIARIA_OFICIAL}) reservada para download dos eventos já listados.`,
        };
      }
      try {
        const assinado = assinarXmlEsocial(montarXml(dtIni), certInfo.chavePrivadaPem, certInfo.certDerBase64);
        const envelope = montarEnvelopeSoap(metodo, NS_CONSULTA_SERVICO, tagParametro, assinado);
        const soapAction = `${NS_CONSULTA_SERVICO}/ServicoConsultarIdentificadoresEventos/${metodo}`;
        const respostaXml = await enviarSoapEsocial(urls.consultarIdentificadores, soapAction, envelope, certCofre);
        const parsed = extrairRespostaConsulta(respostaXml);
        const cd = parsed.cdResposta;

        if (cd === '406' || /nenhum evento|n[aã]o foram encontrados/i.test(parsed.descResposta)) {
          return { ok: true, qtd, faltando: 0, aviso: parsed.descResposta || 'Nenhum evento encontrado.' };
        }
        if (ehSucessoEsocial(cd) || cd === '203') {
          let novos = 0;
          for (const item of parsed.itens) {
            idsEncontrados.add(item.id);
            if (!vistos.has(item.id)) {
              vistos.add(item.id);
              novos++;
            }
          }
          qtd += novos;
          faltando = Math.max(0, parsed.qtdeTotal - parsed.itens.length);
          if (faltando > 0 && paginavel && novos > 0 && parsed.dhUltimo && parsed.dhUltimo !== dtIni) {
            dtIni = parsed.dhUltimo;
            continue;
          }
          return { ok: true, qtd, faltando };
        }
        if (ehCodigoParadaDeterministica(cd)) {
          registrarParadaDeterministica(cd, parsed.descResposta);
          return { ok: false, qtd, faltando, parado: true, erro: motivoParada };
        }
        return { ok: false, qtd, faltando, erro: descreverResposta(cd, parsed.descResposta) };
      } catch (e) {
        return { ok: false, qtd, faltando, parado: true, erro: registrarFalhaComunicacao(e) };
      }
    }
  };

  /** Avisa quando o eSocial tinha mais eventos do que foi possível listar. */
  const avisarIncompleto = (rotulo: string, faltando: number) => {
    if (faltando <= 0) return;
    etapas.push({
      etapa: 'consulta_incompleta',
      status: 'aviso',
      detalhe: `${rotulo}: o eSocial informou mais ${faltando} evento(s) que não foram listados.`,
      quantidade: faltando,
    });
  };

  // 1. Prioridade máxima: Download em lote por número de recibo (1 chamada = até 50 XMLs!)
  const recibosLimpos = [
    ...new Set((opcoes.recibos ?? []).map((r) => r.trim()).filter((r) => r.length > 0)),
  ];
  if (opcoes.modo === 'recibos' && recibosLimpos.length === 0) {
    return resultadoErro('Informe ao menos um número de recibo em "recibos" para o modo recibos.', 'download_recibos');
  }

  if (recibosLimpos.length > 0 && podeContinuarSoap()) {
    recibosConsultados = recibosLimpos.length;
    const jaTemRec = consultarRecibosExistentes(arm, recibosLimpos);
    recibosJaExistentes = jaTemRec.size;
    const recibosNovos = recibosLimpos.filter((r) => !jaTemRec.has(r));

    if (recibosNovos.length === 0) {
      etapas.push({
        etapa: 'download_recibos',
        status: 'ok',
        detalhe: `Todos os ${recibosLimpos.length} recibo(s) informados já constam na base local.`,
        quantidade: 0,
      });
    } else {
      let baixadosRecibo = 0;
      let errosRecibo = 0;
      const totalLotes = Math.ceil(recibosNovos.length / TAMANHO_LOTE_DOWNLOAD);

      for (let i = 0; i < recibosNovos.length && podeContinuarSoap(); i += TAMANHO_LOTE_DOWNLOAD) {
        if (!tentarConsumirCota(false)) break;
        const lote = recibosNovos.slice(i, i + TAMANHO_LOTE_DOWNLOAD);
        const xmlRec = montarXmlDownloadPorRecibo({ tpInsc: emp.tpInsc, nrInsc: emp.nrInsc, recibos: lote });
        try {
          const assinado = assinarXmlEsocial(xmlRec, certInfo.chavePrivadaPem, certInfo.certDerBase64);
          const envelope = montarEnvelopeSoap(
            'SolicitarDownloadEventosPorNrRecibo',
            NS_DOWNLOAD_SERVICO,
            'solicitacao',
            assinado,
          );
          const soapAction = `${NS_DOWNLOAD_SERVICO}/ServicoSolicitarDownloadEventos/SolicitarDownloadEventosPorNrRecibo`;
          const respXml = await enviarSoapEsocial(urls.solicitarDownload, soapAction, envelope, certCofre);
          const parsed = extrairXmlsDownload(respXml);

          if (parsed.recusados.length > 0) {
            erros.push(
              `Download por recibo: ${parsed.recusados.length} recibo(s) sem arquivo (${parsed.recusados[0].descResposta || parsed.recusados[0].cdResposta}).`,
            );
          }
          if (parsed.arquivos.length > 0) {
            for (const arq of parsed.arquivos) {
              arquivosBaixados.push({ nome: arq.nome, dados: Buffer.from(arq.xml, 'utf8') });
              baixadosRecibo++;
            }
          } else if (ehCodigoParadaDeterministica(parsed.cdResposta)) {
            errosRecibo++;
            registrarParadaDeterministica(parsed.cdResposta, parsed.descResposta);
            erros.push(`Download por recibo: ${motivoParada}`);
            break;
          } else if (!ehSucessoEsocial(parsed.cdResposta)) {
            errosRecibo++;
            erros.push(
              `Download por recibo lote ${Math.floor(i / TAMANHO_LOTE_DOWNLOAD) + 1}/${totalLotes}: [${parsed.cdResposta || 'ERRO'}] ${parsed.descResposta}`,
            );
          }
        } catch (e) {
          errosRecibo++;
          erros.push(
            `Download por recibo lote ${Math.floor(i / TAMANHO_LOTE_DOWNLOAD) + 1}/${totalLotes}: ${registrarFalhaComunicacao(e)}`,
          );
        }
      }

      etapas.push({
        etapa: 'download_recibos',
        status: errosRecibo === totalLotes ? 'erro' : errosRecibo > 0 || paradoPorCota ? 'aviso' : 'ok',
        detalhe: `${baixadosRecibo} XML(s) baixado(s) diretamente por recibo (${recibosJaExistentes} já existentes).`,
        quantidade: baixadosRecibo,
      });
    }
  }

  // 2. Consulta de tabelas (prioridade 2)
  if ((opcoes.modo === 'tabelas' || opcoes.modo === 'empresa_nova') && podeContinuarSoap()) {
    const tiposTab =
      opcoes.tipos?.filter((t) => t.startsWith('S-10'))?.length
        ? opcoes.tipos.filter((t) => t.startsWith('S-10'))
        : TIPOS_TABELA_PADRAO;
    let totalTab = 0;
    let errosTab = 0;
    let executadasTab = 0;
    // As datas são opcionais nas tabelas e o eSocial recusa intervalos acima de 31 dias (410):
    // fora disso, a consulta vai sem filtro.
    let periodoTab: { dtIni: string; dtFim: string } | undefined;
    if (opcoes.dtIni && opcoes.dtFim) {
      const janelas = fatiarJanelas30Dias(opcoes.dtIni, opcoes.dtFim);
      if (janelas.length === 1) periodoTab = janelas[0];
    }
    for (const tpEvt of tiposTab) {
      if (!podeContinuarSoap()) break;
      const r = await consultarSoap(
        'ConsultarIdentificadoresEventosTabela',
        'consultaEventosTabela',
        (dtIni) =>
          montarXmlConsultaTabela({
            tpInsc: emp.tpInsc,
            nrInsc: emp.nrInsc,
            tpEvt,
            dtIni: dtIni ?? periodoTab?.dtIni,
            dtFim: periodoTab?.dtFim,
          }),
        true,
      );
      if (r.parado && !r.erro && r.qtd === 0) break;
      avisarIncompleto(`Tabela ${tpEvt}`, r.faltando);
      executadasTab++;
      totalTab += r.qtd;
      if (!r.ok && r.erro) {
        errosTab++;
        erros.push(`Tabela ${tpEvt}: ${r.erro}`);
      }
      if (r.parado) break;
    }
    etapas.push({
      etapa: 'consulta_tabelas',
      status: executadasTab > 0 && errosTab === executadasTab ? 'erro' : errosTab > 0 || paradoPorCota ? 'aviso' : 'ok',
      detalhe: `Consultadas ${executadasTab}/${tiposTab.length} tabelas (${tiposTab.join(', ')}).`,
      quantidade: totalTab,
    });
  }

  // 3. Consulta de eventos do empregador / fechamentos por competência (prioridade 3)
  if ((opcoes.modo === 'periodo' || opcoes.modo === 'empresa_nova') && podeContinuarSoap()) {
    const tiposEmp =
      opcoes.tipos?.filter((t) => !t.startsWith('S-10'))?.length
        ? opcoes.tipos.filter((t) => !t.startsWith('S-10'))
        : TIPOS_EMPREGADOR_PADRAO;
    const competencias = listarCompetencias(opcoes.perIni, opcoes.perFim);
    let totalEmp = 0;
    let errosEmp = 0;
    let totalChamadas = 0;

    for (const perApur of competencias) {
      if (!podeContinuarSoap()) break;
      for (const tpEvt of tiposEmp) {
        if (!podeContinuarSoap()) break;
        const r = await consultarSoap(
          'ConsultarIdentificadoresEventosEmpregador',
          'consultaEventosEmpregador',
          () => montarXmlConsultaEmpregador({ tpInsc: emp.tpInsc, nrInsc: emp.nrInsc, tpEvt, perApur }),
          // A consulta por competência não tem filtro de data para continuar a lista.
          false,
        );
        if (r.parado && !r.erro) break;
        avisarIncompleto(`${tpEvt} (${perApur})`, r.faltando);
        totalChamadas++;
        totalEmp += r.qtd;
        if (!r.ok && r.erro) {
          errosEmp++;
          erros.push(`${tpEvt} (${perApur}): ${r.erro}`);
        }
        if (r.parado) break;
      }
    }
    etapas.push({
      etapa: 'consulta_empregador',
      status:
        totalChamadas > 0 && errosEmp === totalChamadas ? 'erro' : errosEmp > 0 || paradoPorCota ? 'aviso' : 'ok',
      detalhe: `Consultadas ${competencias.length} competência(s) (${competencias[0] ?? '-'} a ${competencias[competencias.length - 1] ?? '-'}).`,
      quantidade: totalEmp,
    });
  }

  // 4. Consulta por trabalhador (janelas de 30 dias — prioridade 4, após recibos/tabelas/fechamentos)
  const cpfsExtrasLimpos = [
    ...new Set((opcoes.cpfsExtras ?? []).map((c) => c.replace(/\D/g, '')).filter((c) => c.length === 11)),
  ];
  const deveConsultarTrabalhador =
    opcoes.modo === 'trabalhador' ||
    opcoes.modo === 'empresa_nova' ||
    (opcoes.modo !== 'recibos' && cpfsExtrasLimpos.length > 0);

  if (deveConsultarTrabalhador && podeContinuarSoap()) {
    const agora = new Date();
    const dtFimRef = opcoes.dtFim ?? agora.toISOString();
    const dtIniRef =
      opcoes.dtIni ?? new Date(agora.getTime() - 90 * 86_400_000).toISOString().slice(0, 10);

    const cpfsSet = new Set<string>();
    if (opcoes.modo === 'trabalhador') {
      const cpfLimpo = (opcoes.cpfTrab ?? '').replace(/\D/g, '');
      if (cpfLimpo.length !== 11 && cpfsExtrasLimpos.length === 0) {
        return resultadoErro(
          'Informe um CPF válido (11 dígitos) para sincronizar por trabalhador.',
          'consulta_trabalhador',
        );
      }
      if (cpfLimpo.length === 11) cpfsSet.add(cpfLimpo);
      for (const c of cpfsExtrasLimpos) cpfsSet.add(c);
    } else {
      for (const c of cpfsExtrasLimpos) cpfsSet.add(c);
      if (opcoes.modo === 'empresa_nova') {
        const linhas = arm.db
          .prepare(`SELECT DISTINCT cpf FROM eventos WHERE emp_chave = ? AND cpf IS NOT NULL AND cpf != '' LIMIT 500`)
          .all(emp.empChave) as Array<{ cpf: string }>;
        for (const l of linhas) {
          const limpo = l.cpf.replace(/\D/g, '');
          if (limpo.length === 11) cpfsSet.add(limpo);
        }
        if (cpfSocio) {
          cpfsSet.add(cpfSocio);
        }
      }
    }

    const cpfs = [...cpfsSet];
    if (cpfs.length === 0) {
      etapas.push({
        etapa: 'consulta_trabalhador',
        status: 'aviso',
        detalhe: 'Nenhum trabalhador conhecido na base local ou informado em cpfsExtras para consulta individual.',
        quantidade: 0,
      });
    } else {
      const janelas = fatiarJanelas30Dias(dtIniRef, dtFimRef, agora);
      let totalTrab = 0;
      let errosTrab = 0;
      let chamadas = 0;
      let cpfsConsultados = 0;

      for (const cpfTrab of cpfs) {
        if (!podeContinuarSoap()) break;
        let consultouEste = false;
        for (const janela of janelas) {
          if (!podeContinuarSoap()) break;
          const r = await consultarSoap(
            'ConsultarIdentificadoresEventosTrabalhador',
            'consultaEventosTrabalhador',
            (dtIni) =>
              montarXmlConsultaTrabalhador({
                tpInsc: emp.tpInsc,
                nrInsc: emp.nrInsc,
                cpfTrab,
                dtIni: dtIni ?? janela.dtIni,
                dtFim: janela.dtFim,
              }),
            true,
          );
          if (r.parado && !r.erro && r.qtd === 0) break;
          avisarIncompleto(`Trabalhador (${janela.dtIni.slice(0, 10)})`, r.faltando);
          consultouEste = true;
          chamadas++;
          totalTrab += r.qtd;
          if (!r.ok && r.erro) {
            errosTrab++;
            erros.push(`Trabalhador (${janela.dtIni.slice(0, 10)}): ${r.erro}`);
          }
          if (r.parado) break;
        }
        if (consultouEste) cpfsConsultados++;
      }

      etapas.push({
        etapa: 'consulta_trabalhador',
        status: chamadas > 0 && errosTrab === chamadas ? 'erro' : errosTrab > 0 || paradoPorCota ? 'aviso' : 'ok',
        detalhe:
          `Consultado(s) ${cpfsConsultados}/${cpfs.length} trabalhador(es) em ${janelas.length} janela(s) de até 30 dias` +
          (cpfSocio && opcoes.modo === 'empresa_nova' ? ' (inclui CPF do sócio via OID 2.16.76.1.3.4).' : '.'),
        quantidade: totalTrab,
      });
    }
  }

  // 5. Deduplicação contra a base local
  const todosIds = [...idsEncontrados];
  const existentes = consultarIdsExistentes(arm, todosIds);
  const idsNovos = todosIds.filter((id) => !existentes.has(id));

  // Guarda o que falta baixar antes de tentar: se algo interromper, a próxima vez retoma daqui.
  const aBaixar = new Set(opcoes.modo === 'recibos' ? pendentes : idsNovos);
  const salvarPendentes = () => {
    if (aBaixar.size) arm.salvarConfig(chavePend, [...aBaixar].slice(0, 5000));
    else arm.removerConfig(chavePend);
  };
  salvarPendentes();
  /** Lotes respondidos: só saem da lista depois que a importação der certo. */
  const respondidos: string[] = [];

  if (todosIds.length > 0 || opcoes.modo !== 'recibos') {
    etapas.push({
      etapa: 'deduplicacao',
      status: 'ok',
      detalhe: `${todosIds.length} evento(s) listado(s); ${existentes.size} já existe(m) localmente; ${idsNovos.length} novo(s) para download.`,
      quantidade: idsNovos.length,
    });
  }

  // 6. Download em lotes de até 50 IDs (mesmo se cota foi reservada durante consultas)
  if (idsNovos.length > 0 && !codigoParada) {
    // Se parou consultas apenas para preservar margem de download, permite baixar enquanto houver cota real
    paradoPorCota = false;
    let errosLote = 0;
    let baixadosPorId = 0;
    const totalLotes = Math.ceil(idsNovos.length / TAMANHO_LOTE_DOWNLOAD);

    for (let i = 0; i < idsNovos.length && podeContinuarSoap(); i += TAMANHO_LOTE_DOWNLOAD) {
      if (!tentarConsumirCota(false)) break;
      const lote = idsNovos.slice(i, i + TAMANHO_LOTE_DOWNLOAD);
      const xmlDl = montarXmlDownloadPorId({ tpInsc: emp.tpInsc, nrInsc: emp.nrInsc, ids: lote });
      try {
        const assinado = assinarXmlEsocial(xmlDl, certInfo.chavePrivadaPem, certInfo.certDerBase64);
        const envelope = montarEnvelopeSoap(
          'SolicitarDownloadEventosPorId',
          NS_DOWNLOAD_SERVICO,
          'solicitacao',
          assinado,
        );
        const soapAction = `${NS_DOWNLOAD_SERVICO}/ServicoSolicitarDownloadEventos/SolicitarDownloadEventosPorId`;
        const respXml = await enviarSoapEsocial(urls.solicitarDownload, soapAction, envelope, certCofre);
        const parsed = extrairXmlsDownload(respXml);

        if (ehSucessoEsocial(parsed.cdResposta) && parsed.arquivos.length + parsed.recusados.length > 0) {
          respondidos.push(...lote);
        }
        if (parsed.recusados.length > 0) {
          erros.push(
            `Download: ${parsed.recusados.length} evento(s) não entregue(s) pelo eSocial (${parsed.recusados[0].descResposta || parsed.recusados[0].cdResposta}).`,
          );
        }
        if (parsed.arquivos.length > 0) {
          for (const arq of parsed.arquivos) {
            arquivosBaixados.push({ nome: arq.nome, dados: Buffer.from(arq.xml, 'utf8') });
            baixadosPorId++;
          }
        } else if (ehCodigoParadaDeterministica(parsed.cdResposta)) {
          errosLote++;
          registrarParadaDeterministica(parsed.cdResposta, parsed.descResposta);
          erros.push(`Download lote ${Math.floor(i / TAMANHO_LOTE_DOWNLOAD) + 1}/${totalLotes}: ${motivoParada}`);
          break;
        } else if (!ehSucessoEsocial(parsed.cdResposta)) {
          errosLote++;
          erros.push(
            `Download lote ${Math.floor(i / TAMANHO_LOTE_DOWNLOAD) + 1}/${totalLotes}: [${parsed.cdResposta || 'ERRO'}] ${parsed.descResposta}`,
          );
        }
      } catch (e) {
        errosLote++;
        erros.push(
          `Download lote ${Math.floor(i / TAMANHO_LOTE_DOWNLOAD) + 1}/${totalLotes}: ${registrarFalhaComunicacao(e)}`,
        );
      }
    }

    etapas.push({
      etapa: 'download',
      status: errosLote === totalLotes ? 'erro' : errosLote > 0 || paradoPorCota ? 'aviso' : 'ok',
      detalhe: `${baixadosPorId} XML(s) baixado(s) em ${totalLotes} lote(s).`,
      quantidade: baixadosPorId,
    });
  }

  if (paradoPorCota && !codigoParada) {
    etapas.push({
      etapa: 'cota_diaria',
      status: 'aviso',
      detalhe: `Sincronização pausada graciosamente no limite defensivo diário (${COTA_DIARIA_DEFENSIVA}/${COTA_DIARIA_OFICIAL} chamadas BRT) para evitar bloqueio cdResposta 405.`,
      quantidade: 0,
    });
  }

  // 7. Importação integrada dos XMLs baixados
  let importacaoId: number | undefined;
  let novosImportados = 0;

  if (arquivosBaixados.length > 0) {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const ehUnico = arquivosBaixados.length === 1;
      const nomeArquivo = ehUnico ? arquivosBaixados[0].nome : `esocial-sync-${emp.nrInsc}-${stamp}.zip`;
      const dados = ehUnico ? arquivosBaixados[0].dados : criarZipEmMemoria(arquivosBaixados);

      const resumo = await importarArquivo(
        arm,
        { limitesXml: LIMITES_XML_PADRAO, limitesZip: LIMITES_ZIP_PADRAO },
        { nomeArquivo, dados, origem: 'upload' },
      );
      importacaoId = resumo.importacaoId;
      novosImportados = resumo.eventos.novos;
      if (resumo.status !== 'rejeitada') {
        for (const id of respondidos) aBaixar.delete(id);
        salvarPendentes();
      }

      etapas.push({
        etapa: 'importacao',
        status: resumo.status === 'rejeitada' ? 'erro' : resumo.arquivos.comErro > 0 ? 'aviso' : 'ok',
        detalhe: `Importação nº ${resumo.importacaoId}: ${resumo.eventos.novos} evento(s) novo(s), ${resumo.recibos} recibo(s).`,
        quantidade: resumo.eventos.novos,
      });
      if (resumo.status === 'rejeitada' && resumo.mensagem) {
        erros.push(resumo.mensagem);
      }
    } catch (e) {
      const msg = `Falha ao importar XMLs baixados: ${(e as Error).message}`;
      erros.push(msg);
      etapas.push({ etapa: 'importacao', status: 'erro', detalhe: msg, quantidade: 0 });
    }
  }

  if (arquivosBaixados.length === 0 && respondidos.length > 0) {
    for (const id of respondidos) aBaixar.delete(id);
    salvarPendentes();
  }
  if (aBaixar.size > 0) {
    etapas.push({
      etapa: 'pendentes',
      status: 'aviso',
      detalhe: `${aBaixar.size} evento(s) já listado(s) ficaram guardados e serão baixados na próxima sincronização, sem nova consulta.`,
      quantidade: aBaixar.size,
    });
  }

  const cotaRestanteFinal = cotaAtual();
  const totalConsultados = todosIds.length + recibosConsultados;
  const totalJaExistentes = existentes.size + recibosJaExistentes;

  arm.auditar(
    'sincronizacao_esocial',
    `modo=${opcoes.modo} amb=${ambiente} consultados=${totalConsultados} baixados=${arquivosBaixados.length} novos=${novosImportados} cotaRestante=${cotaRestanteFinal}`,
  );
  log.info('Sincronização eSocial concluída', {
    modo: opcoes.modo,
    ambiente,
    consultados: totalConsultados,
    baixados: arquivosBaixados.length,
    novos: novosImportados,
    cotaRestante: cotaRestanteFinal,
    erros: erros.length,
  });

  const temEtapaErroTotal = etapas.some((e) => e.status === 'erro');
  return {
    ok: !temEtapaErroTotal || novosImportados > 0,
    ambiente,
    modo: opcoes.modo,
    consultados: totalConsultados,
    jaExistentes: totalJaExistentes,
    baixados: arquivosBaixados.length,
    novosImportados,
    cotaRestante: cotaRestanteFinal,
    ...(codigoParada ? { codigoParada } : {}),
    ...(cpfSocio ? { cpfSocioDetectado: true } : {}),
    ...(importacaoId !== undefined ? { importacaoId } : {}),
    etapas,
    erros,
  };
}

// ---------------------------------------------------------------------------
// Monitor "O que subiu para o eSocial"
// ---------------------------------------------------------------------------

export interface ResumoMonitorEnvios {
  empresa: string;
  dias: number;
  totais: {
    ativos: number;
    retificacoes: number;
    exclusoes: number;
    fechamentos: number;
    semRecibo: number;
    ultimoEnvio: string | null;
    ultimoFechamento: string | null;
  };
  porCategoria: Array<{ categoria: string; rotulo: string; quantidade: number }>;
  linhaDoTempo: Array<{
    id: number;
    eventoId: string;
    tipo: string;
    nomeTipo: string;
    categoria: string;
    perApur: string | null;
    cpf: string | null;
    situacao: string;
    retificacao: boolean;
    recibo: string | null;
    dataHora: string | null;
  }>;
}

const ROTULOS_CATEGORIA: Record<string, string> = {
  tabela: 'Tabelas e cadastro da empresa',
  admissao_vinculo: 'Admissões e alterações contratuais',
  afastamento_sst: 'Afastamentos e SST',
  desligamento: 'Desligamentos e términos',
  folha_pagamento: 'Folha e pagamentos',
  fechamento: 'Fechamento e reabertura',
  totalizador: 'Totalizadores do governo',
  exclusao: 'Exclusões',
  processo_trabalhista: 'Processos trabalhistas',
  outro: 'Outros eventos',
};

function classificarCategoriaEvento(tipo: string): string {
  if (tipo.startsWith('S-10')) return 'tabela';
  if (tipo === 'S-1298' || tipo === 'S-1299') return 'fechamento';
  if (tipo.startsWith('S-12')) return 'folha_pagamento';
  if (tipo === 'S-2299' || tipo === 'S-2399' || tipo === 'S-8299') return 'desligamento';
  if (['S-2210', 'S-2220', 'S-2221', 'S-2230', 'S-2231', 'S-2240'].includes(tipo)) return 'afastamento_sst';
  if (['S-2190', 'S-2200', 'S-2205', 'S-2206', 'S-2298', 'S-2300', 'S-2306', 'S-8200'].includes(tipo)) {
    return 'admissao_vinculo';
  }
  if (tipo.startsWith('S-25')) return 'processo_trabalhista';
  if (tipo === 'S-3000' || tipo === 'S-3500') return 'exclusao';
  if (tipo.startsWith('S-50') || tipo.startsWith('S-55')) return 'totalizador';
  return 'outro';
}

function nomeEventoCatalogo(tag: string, tipo: string): string {
  const porTag = EVENTOS[tag];
  if (porTag) return porTag.nome;
  const tagCatalogo = CODIGO_PARA_TAG[tipo];
  if (tagCatalogo && EVENTOS[tagCatalogo]) return EVENTOS[tagCatalogo].nome;
  return tipo;
}

interface LinhaEventoMonitor {
  id: number;
  evento_id: string;
  tipo: string;
  tag: string;
  per_apur: string | null;
  cpf: string | null;
  situacao: string;
  ind_retif: string | null;
  criado_em: string | null;
  nr_recibo: string | null;
  dh_processamento: string | null;
  dh_recepcao: string | null;
}

/**
 * Monta o resumo do monitor "O que subiu para o eSocial" para uma empresa nos
 * últimos `dias` dias (padrão 30), funcionando tanto após sincronização via WS
 * quanto com XMLs importados manualmente.
 */
export function monitorEnviosEsocial(
  arm: Armazenamento,
  empChave: string,
  dias = 30,
): ResumoMonitorEnvios {
  const diasValidos = Math.max(1, Math.min(3650, Math.floor(Number.isFinite(dias) ? dias : 30)));
  const corteMs = Date.now() - diasValidos * 86_400_000;

  const linhas = arm.db
    .prepare(
      `SELECT e.id, e.evento_id, e.tipo, e.tag, e.per_apur, e.cpf, e.situacao, e.ind_retif, e.criado_em,
              r.nr_recibo, r.dh_processamento, r.dh_recepcao
         FROM eventos e
         LEFT JOIN recibos r ON r.evento_id = e.evento_id
        WHERE e.emp_chave = ?
        ORDER BY COALESCE(r.dh_processamento, r.dh_recepcao, e.criado_em) DESC, e.id DESC`,
    )
    .all(empChave) as LinhaEventoMonitor[];

  const contagemCategorias = new Map<string, number>();
  const linhaDoTempo: ResumoMonitorEnvios['linhaDoTempo'] = [];

  let ativos = 0;
  let retificacoes = 0;
  let exclusoes = 0;
  let fechamentos = 0;
  let semRecibo = 0;
  let ultimoEnvio: string | null = null;
  let ultimoEnvioMs = -Infinity;
  let ultimoFechamento: string | null = null;
  let ultimoFechamentoMs = -Infinity;

  for (const row of linhas) {
    const dataHora = row.dh_processamento || row.dh_recepcao || row.criado_em || null;
    const ts = dataHora ? Date.parse(dataHora) : NaN;
    if (Number.isFinite(ts) && ts < corteMs) continue;

    const categoria = classificarCategoriaEvento(row.tipo);
    const retificacao = row.ind_retif === '2';

    contagemCategorias.set(categoria, (contagemCategorias.get(categoria) ?? 0) + 1);

    if (row.situacao === 'ativo') ativos++;
    if (retificacao) retificacoes++;
    if (row.tipo === 'S-3000' || row.tipo === 'S-3500') exclusoes++;
    if (row.tipo === 'S-1299') {
      fechamentos++;
      if (dataHora && Number.isFinite(ts) && ts > ultimoFechamentoMs) {
        ultimoFechamentoMs = ts;
        ultimoFechamento = dataHora;
      } else if (dataHora && ultimoFechamento === null) {
        ultimoFechamento = dataHora;
      }
    }
    if (!row.nr_recibo && !row.tipo.startsWith('S-50') && !row.tipo.startsWith('S-55')) {
      semRecibo++;
    }

    if (dataHora && Number.isFinite(ts) && ts > ultimoEnvioMs) {
      ultimoEnvioMs = ts;
      ultimoEnvio = dataHora;
    } else if (dataHora && ultimoEnvio === null) {
      ultimoEnvio = dataHora;
    }

    if (linhaDoTempo.length < 500) {
      linhaDoTempo.push({
        id: row.id,
        eventoId: row.evento_id,
        tipo: row.tipo,
        nomeTipo: nomeEventoCatalogo(row.tag, row.tipo),
        categoria,
        perApur: row.per_apur,
        cpf: row.cpf,
        situacao: row.situacao,
        retificacao,
        recibo: row.nr_recibo,
        dataHora,
      });
    }
  }

  const porCategoria = [...contagemCategorias.entries()]
    .map(([categoria, quantidade]) => ({
      categoria,
      rotulo: ROTULOS_CATEGORIA[categoria] ?? categoria,
      quantidade,
    }))
    .sort((a, b) => b.quantidade - a.quantidade || a.categoria.localeCompare(b.categoria));

  return {
    empresa: empChave,
    dias: diasValidos,
    totais: {
      ativos,
      retificacoes,
      exclusoes,
      fechamentos,
      semRecibo,
      ultimoEnvio,
      ultimoFechamento,
    },
    porCategoria,
    linhaDoTempo,
  };
}
