/**
 * Conector Dataprev Crédito do Trabalhador (eConsignado) + Conferência Offline contra rubrica 9253.
 *
 * Segurança:
 * - Credenciais (`clientId`, `clientSecret`) armazenadas exclusivamente no cofre local DPAPI
 *   (`arm.salvarCofre('dataprev-consignado', ...)`), nunca em colunas SQLite.
 * - `obterConfigDataprevPublica` nunca expõe `clientSecret`.
 * - Tokens OAuth2 ficam exclusivamente em memória RAM (`WeakMap`).
 * - `conferirConsignadosComFolha` é 100% offline/determinística, cruzando qualquer lista de
 *   parcelas contra as rubricas de natureza `9253` importadas no `S-1200` (e rescisões).
 */
import https from 'node:https';
import type { Armazenamento } from '../db/armazenamento.js';
import { rubrica } from '../dominio/cadastros.js';
import { Dados } from '../dominio/dados.js';
import { log } from '../util/log.js';
import { desc, txt } from '../xml/arvore.js';
import { credenciaisTls } from './certificado.js';
import { lerCertificadoCofre, type CertificadoCofre } from './cofre.js';

export interface ConfigDataprevCofre {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  cnpjProcurador: string;
  atualizadoEm: string;
}

export interface ConfigDataprevPublica {
  configurado: boolean;
  baseUrl?: string;
  clientIdMascarado?: string;
  temCredenciais: boolean;
  cnpjProcurador?: string;
  atualizadoEm?: string;
}

export interface ParcelaConsignadoEntrada {
  cpf: string;
  contrato?: string;
  instituicao?: string;
  valorParcela: number;
}

export interface ItemConferenciaConsignado {
  cpf: string;
  contrato?: string;
  instituicao?: string;
  valorEsperado: number;
  valorDescontadoFolha: number;
  diferenca: number;
  status: 'ok' | 'faltando_desconto' | 'divergente' | 'desconto_sem_parcela';
  codigosRubrica: string[];
  observacao: string;
}

export interface ResultadoConferenciaConsignado {
  empresa: string;
  competencia: string;
  naturezaRubrica: '9253';
  totais: {
    parcelasEsperadas: number;
    valorTotalEsperado: number;
    valorTotalDescontadoFolha: number;
    diferencaTotal: number;
    ok: number;
    faltandoDesconto: number;
    divergentes: number;
    descontoSemParcela: number;
  };
  itens: ItemConferenciaConsignado[];
}

const NOME_COFRE_DATAPREV = 'dataprev-consignado';
const SENTINELA_MANTER = '__MANTER__';
const NATUREZA_ECONSIGNADO = '9253';

interface TokenDataprevRam {
  baseUrl: string;
  accessToken: string;
  expiraEm: number;
}

const cacheTokenDataprev = new WeakMap<Armazenamento, TokenDataprevRam>();

function lerJsonCofre<T>(buf: Buffer | null): T | null {
  if (!buf || buf.length === 0) return null;
  try {
    return JSON.parse(buf.toString('utf8')) as T;
  } catch {
    return null;
  }
}

function mascararId(valor: string): string | undefined {
  const limpo = valor.trim();
  if (!limpo) return undefined;
  if (limpo.length <= 4) return '***';
  if (limpo.length <= 8) return `${limpo.slice(0, 2)}...${limpo.slice(-2)}`;
  return `${limpo.slice(0, 3)}...${limpo.slice(-4)}`;
}

function validarBaseUrlDataprev(raw: string): string {
  const limpa = raw.trim().replace(/\/+$/, '');
  let u: URL;
  try {
    u = new URL(limpa);
  } catch {
    throw new Error('URL base da API Dataprev inválida.');
  }
  if (u.protocol !== 'https:') {
    throw new Error('A API Dataprev exige conexão HTTPS.');
  }
  if (u.username || u.password) {
    throw new Error('Não embuta credenciais na URL base da API Dataprev.');
  }
  const host = u.hostname.toLowerCase();
  if (
    /^(127\.|169\.254\.|0\.)/.test(host) ||
    host === 'metadata.google.internal' ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    host === '[::]'
  ) {
    throw new Error('Host não permitido para o conector Dataprev.');
  }
  return u.toString().replace(/\/+$/, '');
}

function arred2(n: number): number {
  return Math.round(n * 100) / 100;
}

function centavos(n: number): number {
  return Math.round(n * 100);
}

function diaAtualBrt(agora: Date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
    }).formatToParts(agora);
    const dia = Number(parts.find((p) => p.type === 'day')?.value);
    if (Number.isFinite(dia) && dia >= 1 && dia <= 31) return dia;
  } catch {
    /* fallback UTC-3 */
  }
  return new Date(agora.getTime() - 3 * 3_600_000).getUTCDate();
}

function configParaPublica(cfg: ConfigDataprevCofre): ConfigDataprevPublica {
  const masked = mascararId(cfg.clientId);
  return {
    configurado: true,
    baseUrl: cfg.baseUrl,
    ...(masked ? { clientIdMascarado: masked } : {}),
    temCredenciais: Boolean(cfg.clientId.trim() && cfg.clientSecret.trim()),
    ...(cfg.cnpjProcurador ? { cnpjProcurador: cfg.cnpjProcurador } : {}),
    atualizadoEm: cfg.atualizadoEm,
  };
}

async function lerConfigDataprevCofre(arm: Armazenamento): Promise<ConfigDataprevCofre | null> {
  const raw = await arm.lerCofre(NOME_COFRE_DATAPREV);
  const parsed = lerJsonCofre<ConfigDataprevCofre>(raw);
  if (!parsed || typeof parsed.baseUrl !== 'string' || !parsed.baseUrl.trim()) {
    return null;
  }
  return {
    baseUrl: parsed.baseUrl,
    clientId: typeof parsed.clientId === 'string' ? parsed.clientId : '',
    clientSecret: typeof parsed.clientSecret === 'string' ? parsed.clientSecret : '',
    cnpjProcurador: typeof parsed.cnpjProcurador === 'string' ? parsed.cnpjProcurador : '',
    atualizadoEm: typeof parsed.atualizadoEm === 'string' ? parsed.atualizadoEm : new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Gestão de Credenciais no Cofre DPAPI
// ---------------------------------------------------------------------------

export async function obterConfigDataprevPublica(arm: Armazenamento): Promise<ConfigDataprevPublica> {
  const cfg = await lerConfigDataprevCofre(arm);
  if (!cfg) {
    return { configurado: false, temCredenciais: false };
  }
  return configParaPublica(cfg);
}

export async function salvarConfigDataprev(
  arm: Armazenamento,
  cfg: Partial<ConfigDataprevCofre> & { manterSegredos?: boolean },
): Promise<ConfigDataprevPublica> {
  const anterior = await lerConfigDataprevCofre(arm);
  const baseUrlBruta = cfg.baseUrl !== undefined ? cfg.baseUrl : (anterior?.baseUrl ?? '');
  if (!baseUrlBruta.trim()) {
    throw new Error('Informe a URL base HTTPS do gateway Dataprev Crédito do Trabalhador.');
  }
  const baseUrl = validarBaseUrlDataprev(baseUrlBruta);

  const manter = Boolean(cfg.manterSegredos);
  const clientId =
    cfg.clientId === undefined || cfg.clientId === SENTINELA_MANTER || (manter && !cfg.clientId.trim())
      ? (anterior?.clientId ?? '')
      : cfg.clientId.trim();
  const clientSecret =
    cfg.clientSecret === undefined || cfg.clientSecret === SENTINELA_MANTER || (manter && !cfg.clientSecret.trim())
      ? (anterior?.clientSecret ?? '')
      : cfg.clientSecret.trim();

  const cnpjProcurador =
    cfg.cnpjProcurador !== undefined
      ? cfg.cnpjProcurador.replace(/\D/g, '')
      : (anterior?.cnpjProcurador ?? '');
  if (cnpjProcurador && cnpjProcurador.length !== 14 && cnpjProcurador.length !== 11) {
    throw new Error('CNPJ/CPF do procurador Dataprev inválido.');
  }

  const registro: ConfigDataprevCofre = {
    baseUrl,
    clientId,
    clientSecret,
    cnpjProcurador,
    atualizadoEm: new Date().toISOString(),
  };

  await arm.salvarCofre(NOME_COFRE_DATAPREV, Buffer.from(JSON.stringify(registro), 'utf8'));
  cacheTokenDataprev.delete(arm);
  arm.auditar('cofre_dataprev_salvo', `host=${new URL(baseUrl).hostname}`);
  return configParaPublica(registro);
}

export async function removerConfigDataprev(arm: Armazenamento): Promise<void> {
  await arm.removerCofre(NOME_COFRE_DATAPREV);
  cacheTokenDataprev.delete(arm);
  arm.auditar('cofre_dataprev_removido');
}

// ---------------------------------------------------------------------------
// 2. Janela Oficial eConsignado (Dias 21 a 25 após fechamento dia 20)
// ---------------------------------------------------------------------------

export function verificarJanelaConsignado(agora: Date = new Date()): {
  naJanelaOficial: boolean;
  diaAtual: number;
  aviso: string;
} {
  const diaAtual = diaAtualBrt(agora);
  if (diaAtual >= 21 && diaAtual <= 25) {
    return {
      naJanelaOficial: true,
      diaAtual,
      aviso: `Dentro da janela oficial do Crédito do Trabalhador / eConsignado (dia ${diaAtual} — período oficial de 21 a 25 do mês). Consulte os contratos e escriture os descontos na natureza 9253.`,
    };
  }
  if (diaAtual < 21) {
    return {
      naJanelaOficial: false,
      diaAtual,
      aviso: `Fora da janela oficial (dia ${diaAtual}): a janela mensal do eConsignado abre do dia 21 ao dia 25, após o fechamento do dia 20. Você ainda pode conferir parcelas já recebidas contra a rubrica 9253.`,
    };
  }
  return {
    naJanelaOficial: false,
    diaAtual,
    aviso: `Janela oficial encerrada neste mês (dia ${diaAtual} — período oficial é de 21 a 25). Verifique se todas as parcelas vigentes já foram lançadas na rubrica 9253 do S-1200 antes do fechamento.`,
  };
}

// ---------------------------------------------------------------------------
// 3. Conferência Determinística Offline: Parcelas × Rubrica 9253 (S-1200)
// ---------------------------------------------------------------------------

/**
 * Cruza deterministicamente (100% offline) uma lista de parcelas do Crédito do
 * Trabalhador (eConsignado) contra as rubricas de natureza `9253` presentes nos
 * eventos `S-1200` (e rescisões `S-2299`/`S-2399`) da competência.
 */
export function conferirConsignadosComFolha(
  arm: Armazenamento,
  empChave: string,
  competencia: string,
  parcelas: ParcelaConsignadoEntrada[],
): ResultadoConferenciaConsignado {
  const d = new Dados(arm.db, empChave);
  const s1200 = d.doPeriodo('S-1200', competencia, '1');
  const s2299 = d.todos('S-2299').filter((e) => (e.dataRef ?? '').slice(0, 7) === competencia);
  const s2399 = d.todos('S-2399').filter((e) => (e.dataRef ?? '').slice(0, 7) === competencia);

  const descontosPorCpf = new Map<string, { centavos: number; codigos: Set<string> }>();

  const acumularEvento = (evs: typeof s1200, tagItem: 'itensRemun' | 'detVerbas') => {
    for (const ev of evs) {
      const cpf = (ev.cpf ?? '').replace(/\D/g, '');
      if (cpf.length !== 11) continue;
      for (const it of desc(ev.raiz, tagItem)) {
        const codRubr = txt(it, 'codRubr') ?? '';
        const ideTabRubr = txt(it, 'ideTabRubr') ?? '';
        const vrRaw = txt(it, 'vrRubr');
        if (!codRubr || vrRaw === undefined) continue;
        const vr = Number(vrRaw.replace(',', '.'));
        if (!Number.isFinite(vr)) continue;

        const r = rubrica(d, codRubr, ideTabRubr, competencia);
        if (r.nat !== NATUREZA_ECONSIGNADO) continue;
        if (r.tp === '3' || r.tp === '4') continue; // ignora informativas

        const sinal = r.tp === '1' ? -1 : 1; // desconto (2) soma; estorno/provento (1) subtrai
        let reg = descontosPorCpf.get(cpf);
        if (!reg) {
          reg = { centavos: 0, codigos: new Set<string>() };
          descontosPorCpf.set(cpf, reg);
        }
        reg.centavos += sinal * centavos(vr);
        reg.codigos.add(codRubr);
      }
    }
  };

  acumularEvento(s1200, 'itensRemun');
  acumularEvento(s2299, 'detVerbas');
  acumularEvento(s2399, 'detVerbas');

  // Agrupa parcelas esperadas por CPF (um trabalhador pode ter mais de um contrato ativo)
  const esperadasPorCpf = new Map<
    string,
    { centavos: number; contratos: Set<string>; instituicoes: Set<string> }
  >();
  for (const p of parcelas) {
    const cpf = (p.cpf ?? '').replace(/\D/g, '');
    if (cpf.length !== 11) continue;
    const valor = Number.isFinite(p.valorParcela) ? Math.max(0, p.valorParcela) : 0;
    let reg = esperadasPorCpf.get(cpf);
    if (!reg) {
      reg = { centavos: 0, contratos: new Set(), instituicoes: new Set() };
      esperadasPorCpf.set(cpf, reg);
    }
    reg.centavos += centavos(valor);
    if (p.contrato?.trim()) reg.contratos.add(p.contrato.trim());
    if (p.instituicao?.trim()) reg.instituicoes.add(p.instituicao.trim());
  }

  const todosCpfs = [...new Set([...esperadasPorCpf.keys(), ...descontosPorCpf.keys()])].sort();
  const itens: ItemConferenciaConsignado[] = [];

  let totalEsperadoCent = 0;
  let totalDescontadoCent = 0;
  let qtdOk = 0;
  let qtdFaltando = 0;
  let qtdDivergente = 0;
  let qtdSemParcela = 0;

  for (const cpf of todosCpfs) {
    const esp = esperadasPorCpf.get(cpf);
    const descFolha = descontosPorCpf.get(cpf);
    const espCent = esp?.centavos ?? 0;
    const folhaCent = Math.max(0, descFolha?.centavos ?? 0);
    const diffCent = folhaCent - espCent;

    totalEsperadoCent += espCent;
    totalDescontadoCent += folhaCent;

    const valorEsperado = espCent / 100;
    const valorDescontadoFolha = folhaCent / 100;
    const diferenca = diffCent / 100;
    const contrato = esp && esp.contratos.size > 0 ? [...esp.contratos].join(', ') : undefined;
    const instituicao = esp && esp.instituicoes.size > 0 ? [...esp.instituicoes].join(', ') : undefined;
    const codigosRubrica = descFolha ? [...descFolha.codigos].sort() : [];

    let status: ItemConferenciaConsignado['status'];
    let observacao: string;

    if (espCent > 0 && folhaCent === 0) {
      status = 'faltando_desconto';
      qtdFaltando++;
      observacao = `Parcela de R$ ${valorEsperado.toFixed(2)} sem desconto correspondente na rubrica natureza 9253 do S-1200.`;
    } else if (espCent === 0 && folhaCent > 0) {
      status = 'desconto_sem_parcela';
      qtdSemParcela++;
      observacao = `Desconto de R$ ${valorDescontadoFolha.toFixed(2)} encontrado na rubrica 9253 sem parcela informada na relação Dataprev.`;
    } else if (Math.abs(diffCent) <= 1) {
      status = 'ok';
      qtdOk++;
      observacao = 'Desconto na rubrica 9253 conferido com a parcela do eConsignado.';
    } else {
      status = 'divergente';
      qtdDivergente++;
      observacao = `Divergência de R$ ${Math.abs(diferenca).toFixed(2)} entre a parcela esperada (R$ ${valorEsperado.toFixed(2)}) e o descontado na folha (R$ ${valorDescontadoFolha.toFixed(2)}).`;
    }

    itens.push({
      cpf,
      ...(contrato ? { contrato } : {}),
      ...(instituicao ? { instituicao } : {}),
      valorEsperado,
      valorDescontadoFolha,
      diferenca,
      status,
      codigosRubrica,
      observacao,
    });
  }

  return {
    empresa: empChave,
    competencia,
    naturezaRubrica: NATUREZA_ECONSIGNADO,
    totais: {
      parcelasEsperadas: esperadasPorCpf.size,
      valorTotalEsperado: arred2(totalEsperadoCent / 100),
      valorTotalDescontadoFolha: arred2(totalDescontadoCent / 100),
      diferencaTotal: arred2((totalDescontadoCent - totalEsperadoCent) / 100),
      ok: qtdOk,
      faltandoDesconto: qtdFaltando,
      divergentes: qtdDivergente,
      descontoSemParcela: qtdSemParcela,
    },
    itens,
  };
}

// ---------------------------------------------------------------------------
// 4. Cliente OAuth2 mTLS + Consulta Online Dataprev eConsignado
// ---------------------------------------------------------------------------

async function requisicaoHttpsDataprev(
  urlStr: string,
  opcoes: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    cert: Pick<CertificadoCofre, 'pfxBase64' | 'passphrase'>;
    timeoutMs?: number;
  },
): Promise<{ status: number; texto: string }> {
  const url = new URL(urlStr);
  if (url.protocol !== 'https:') {
    return Promise.reject(new Error('O conector Dataprev permite exclusivamente HTTPS.'));
  }
  const bodyBuf = opcoes.body !== undefined ? Buffer.from(opcoes.body, 'utf8') : undefined;
  const tls = await credenciaisTls(Buffer.from(opcoes.cert.pfxBase64, 'base64'), opcoes.cert.passphrase);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 443,
        path: `${url.pathname}${url.search}`,
        method: opcoes.method,
        ...tls,
        rejectUnauthorized: true,
        timeout: opcoes.timeoutMs ?? 30_000,
        headers: {
          ...opcoes.headers,
          ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {}),
          'User-Agent': 'FolhaESocialLocal/1.0',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('aborted', () => reject(new Error('A conexão com a Dataprev caiu antes do fim da resposta.')));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            texto: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado (30s) na comunicação com a API Dataprev Crédito do Trabalhador.'));
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      reject(new Error(`Falha mTLS ao comunicar com Dataprev (${err.code ?? 'rede'}): ${err.message}`));
    });

    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

async function obterTokenDataprev(
  arm: Armazenamento,
  cfg: ConfigDataprevCofre,
  cert: CertificadoCofre,
): Promise<string> {
  const emCache = cacheTokenDataprev.get(arm);
  if (emCache && emCache.baseUrl === cfg.baseUrl && emCache.expiraEm > Date.now() + 60_000) {
    return emCache.accessToken;
  }

  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf8').toString('base64');
  const resp = await requisicaoHttpsDataprev(`${cfg.baseUrl}/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    cert,
  });

  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`Falha na autenticação OAuth2 mTLS da Dataprev (HTTP ${resp.status}).`);
  }

  const json = lerRespostaDataprev(resp.texto) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Gateway Dataprev não retornou access_token.');
  }

  cacheTokenDataprev.set(arm, {
    baseUrl: cfg.baseUrl,
    accessToken: json.access_token,
    expiraEm: Date.now() + Math.max(60, Number(json.expires_in) || 1800) * 1000,
  });
  return json.access_token;
}

function resolverCnpjEmpregador(arm: Armazenamento, empChave: string): string {
  const cad = arm.db
    .prepare('SELECT documento_completo, nr_insc FROM empresas WHERE chave = ?')
    .get(empChave) as { documento_completo: string | null; nr_insc: string | null } | undefined;
  const doc = (cad?.documento_completo || cad?.nr_insc || empChave).replace(/\D/g, '');
  if (doc.length >= 8) return doc;
  throw new Error(`Não foi possível determinar o CNPJ/CPF do empregador "${empChave}".`);
}

/** O erro do `JSON.parse` citaria um trecho da resposta, que pode ter CPF. */
function lerRespostaDataprev(texto: string): unknown {
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    throw new Error('A Dataprev respondeu em um formato que não é possível ler.');
  }
}

/** Valor em reais vindo de número ou texto (brasileiro ou decimal); ausente fica ausente. */
function valorEmReais(bruto: unknown): number | null {
  if (typeof bruto === 'number') return Number.isFinite(bruto) && bruto >= 0 ? bruto : null;
  if (typeof bruto !== 'string') return null;
  const s = bruto.trim();
  const n = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  return /^\d+(\.\d+)?$/.test(n) ? Number(n) : null;
}

export function extrairParcelasRespostaDataprev(payload: unknown): {
  parcelas: ParcelaConsignadoEntrada[];
  ignoradas: number;
} {
  const extrairLista = (obj: unknown): unknown[] | null => {
    if (Array.isArray(obj)) return obj;
    if (!obj || typeof obj !== 'object') return null;
    const rec = obj as Record<string, unknown>;
    for (const k of ['parcelas', 'contratos', 'dados', 'items', 'registros', 'consignacoes']) {
      if (Array.isArray(rec[k])) return rec[k] as unknown[];
    }
    return null;
  };

  const lista = extrairLista(payload);
  if (!lista) {
    throw new Error('A resposta da Dataprev não trouxe uma lista de parcelas reconhecida. Nada foi conferido.');
  }

  const out: ParcelaConsignadoEntrada[] = [];
  let ignoradas = 0;
  for (const item of lista) {
    const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const cpfValor = o.cpf ?? o.cpfTrabalhador ?? o.cpfTrab ?? '';
    // Em número, o JSON perde os zeros à esquerda do CPF.
    const cpfBruto =
      typeof cpfValor === 'number' ? String(cpfValor).padStart(11, '0') : String(cpfValor).replace(/\D/g, '');
    const valorNum = valorEmReais(o.valorParcela ?? o.vrParcela ?? o.valorDesconto ?? o.valor);
    if (cpfBruto.length !== 11 || valorNum === null) {
      ignoradas++;
      continue;
    }
    const contrato = typeof o.contrato === 'string'
      ? o.contrato
      : typeof o.numeroContrato === 'string'
        ? o.numeroContrato
        : typeof o.nrContrato === 'string'
          ? o.nrContrato
          : undefined;
    const instituicao = typeof o.instituicao === 'string'
      ? o.instituicao
      : typeof o.nomeInstituicao === 'string'
        ? o.nomeInstituicao
        : undefined;
    out.push({
      cpf: cpfBruto,
      ...(contrato ? { contrato } : {}),
      ...(instituicao ? { instituicao } : {}),
      valorParcela: arred2(valorNum),
    });
  }
  return { parcelas: out, ignoradas };
}

export async function consultarConsignadosDataprev(
  arm: Armazenamento,
  empChave: string,
  competencia: string,
): Promise<{
  ok: boolean;
  empresa: string;
  competencia: string;
  janela: ReturnType<typeof verificarJanelaConsignado>;
  parcelas: ParcelaConsignadoEntrada[];
  conferencia: ResultadoConferenciaConsignado;
  detalhe: string;
}> {
  const cfg = await lerConfigDataprevCofre(arm);
  if (!cfg || !cfg.clientId || !cfg.clientSecret) {
    throw new Error(
      'Conector Dataprev Crédito do Trabalhador não configurado. Salve URL base, Client ID e Client Secret no cofre local.',
    );
  }
  const cert = await lerCertificadoCofre(arm);
  if (!cert) {
    throw new Error('Certificado Digital A1 obrigatório no cofre local para autenticação mTLS com a Dataprev.');
  }
  const ateMs = Date.parse(cert.validoAte);
  if (!Number.isFinite(ateMs) || ateMs < Date.now()) {
    throw new Error(`O certificado digital A1 (${cert.apelido || cert.titular}) está vencido.`);
  }

  const janela = verificarJanelaConsignado();
  const cnpjEmp = resolverCnpjEmpregador(arm, empChave);
  let accessToken = await obterTokenDataprev(arm, cfg, cert);

  const url = `${cfg.baseUrl}/empregadores/${encodeURIComponent(cnpjEmp)}/parcelas?competencia=${encodeURIComponent(competencia)}`;
  const consultar = () =>
    requisicaoHttpsDataprev(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...(cfg.cnpjProcurador ? { 'X-Procurador-CNPJ': cfg.cnpjProcurador } : {}),
      },
      cert,
    });
  let resp = await consultar();
  if (resp.status === 401) {
    cacheTokenDataprev.delete(arm);
    accessToken = await obterTokenDataprev(arm, cfg, cert);
    resp = await consultar();
  }

  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`Erro ao consultar parcelas do eConsignado na Dataprev (HTTP ${resp.status}).`);
  }

  const json = resp.texto ? lerRespostaDataprev(resp.texto) : [];
  const { parcelas, ignoradas } = extrairParcelasRespostaDataprev(json);
  const conferencia = conferirConsignadosComFolha(arm, empChave, competencia, parcelas);

  arm.auditar(
    'dataprev_consignado_consulta',
    `comp=${competencia} parcelas=${parcelas.length} faltando=${conferencia.totais.faltandoDesconto} diverg=${conferencia.totais.divergentes}`,
  );
  log.info('Consulta Dataprev Crédito do Trabalhador concluída', {
    competencia,
    parcelas: parcelas.length,
    faltandoDesconto: conferencia.totais.faltandoDesconto,
    divergentes: conferencia.totais.divergentes,
  });

  return {
    ok: true,
    empresa: empChave,
    competencia,
    janela,
    parcelas,
    conferencia,
    detalhe: `${parcelas.length} parcela(s) recebida(s) da Dataprev e cruzadas contra a rubrica 9253 (${conferencia.totais.ok} conferida(s), ${conferencia.totais.faltandoDesconto} faltando desconto, ${conferencia.totais.divergentes} divergente(s)).${
      ignoradas ? ` ${ignoradas} registro(s) sem CPF ou valor ficaram fora da conferência.` : ''
    }`,
  };
}
