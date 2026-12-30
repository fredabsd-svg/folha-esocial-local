/**
 * Conector Oficial SERPRO Integra Contador (BYOK — Bring Your Own Key).
 *
 * Segurança & Custos:
 * - Todas as credenciais (`consumerKey`, `consumerSecret`) ficam 100% cifradas no cofre
 *   local DPAPI (`arm.salvarCofre('serpro-integra', ...)`).
 * - Tokens OAuth2 / JWT ficam exclusivamente em memória RAM (`WeakMap`), nunca em SQLite/disco.
 * - Hard-Cap mensal de requisições (`serpro_consumo`) impede surpresas na fatura pós-paga.
 * - Zero chamadas automáticas de rede: toda requisição ocorre apenas sob ação explícita do usuário.
 */
import https from 'node:https';
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { calcularEspelhoGuias } from '../dominio/guias.js';
import { log } from '../util/log.js';
import { credenciaisTls } from './certificado.js';
import { lerCertificadoCofre, type CertificadoCofre } from './cofre.js';

export type AmbienteSerpro = 'producao' | 'trial';

export interface ConfigSerproCofre {
  ambiente: AmbienteSerpro;
  consumerKey: string;
  consumerSecret: string;
  contratanteCnpj: string;
  tetoMensalRequisicoes: number;
  custoMedioConsulta: number;
  custoMedioGuia: number;
  atualizadoEm: string;
}

export interface ConfigSerproPublica {
  configurado: boolean;
  ambiente: AmbienteSerpro;
  contratanteCnpj?: string;
  temCredenciais: boolean;
  consumerKeyMascarada?: string;
  tetoMensalRequisicoes: number;
  custoMedioConsulta: number;
  custoMedioGuia: number;
  atualizadoEm?: string;
}

export interface ResumoConsumoSerpro {
  mesRef: string;
  totalRequisicoes: number;
  tetoMensal: number;
  restantes: number;
  custoEstimado: number;
  porServico: Array<{ servico: string; quantidade: number; custoEstimado: number }>;
}

export interface RespostaSerpro<T = unknown> {
  ok: boolean;
  ambiente: AmbienteSerpro;
  statusHttp: number;
  idSistema: string;
  idServico: string;
  mensagens: Array<{ codigo?: string; texto: string }>;
  dados: T | null;
  bruto: unknown;
  consumo: ResumoConsumoSerpro;
}

const NOME_COFRE_SERPRO = 'serpro-integra';
const CHAVE_CFG_LIMITES = 'serpro_integra_limites';
const CHAVE_CFG_CONSUMO_FALLBACK = 'serpro_consumo_ledger';
const SENTINELA_MANTER = '__MANTER__';

export const ENDPOINTS_SERPRO = {
  autenticacao: 'https://autenticacao.sapi.serpro.gov.br/authenticate',
  producao: 'https://gateway.apiserpro.serpro.gov.br/integra-contador/v1',
  trial: 'https://gateway.apiserpro.serpro.gov.br/integra-contador-trial/v1',
} as const;

// Token oficial público de demonstração documentado pelo SERPRO para o ambiente Integra Contador Trial
const SERPRO_TRIAL_BEARER_DEMO = '06aef429-a981-3ec5-a1f8-71d38d86481e';

const PADRAO_TETO_MENSAL = 100;
const PADRAO_CUSTO_CONSULTA = 0.24;
const PADRAO_CUSTO_GUIA = 0.36;

interface SessaoSerproRam {
  ambiente: AmbienteSerpro;
  accessToken: string;
  jwtToken: string;
  expiraEm: number;
}

interface LimitesSerproSalvos {
  ambiente: AmbienteSerpro;
  tetoMensalRequisicoes: number;
  custoMedioConsulta: number;
  custoMedioGuia: number;
}

interface ColunasTabelaConsumo {
  mesCol: string;
  servicoCol: string;
  qtdCol?: string;
  custoCol?: string;
  empCol?: string;
  criadoCol?: string;
}

const cacheSessaoRam = new WeakMap<Armazenamento, SessaoSerproRam>();
const cacheColunasConsumo = new WeakMap<object, ColunasTabelaConsumo | null>();

function lerJsonCofre<T>(buf: Buffer | null): T | null {
  if (!buf || buf.length === 0) return null;
  try {
    return JSON.parse(buf.toString('utf8')) as T;
  } catch {
    return null;
  }
}

function mascararChave(valor: string): string | undefined {
  const limpa = valor.trim();
  if (!limpa) return undefined;
  if (limpa.length <= 4) return '***';
  if (limpa.length <= 8) return `${limpa.slice(0, 2)}...${limpa.slice(-2)}`;
  return `${limpa.slice(0, 3)}...${limpa.slice(-4)}`;
}

function limparDigitos(v: string): string {
  return v.replace(/\D/g, '');
}

function mesRefAtualBrt(agora: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(agora);
    const ano = parts.find((p) => p.type === 'year')?.value ?? String(agora.getUTCFullYear());
    const mes = parts.find((p) => p.type === 'month')?.value ?? String(agora.getUTCMonth() + 1).padStart(2, '0');
    return `${ano}-${mes}`;
  } catch {
    return agora.toISOString().slice(0, 7);
  }
}

function arred2(n: number): number {
  return Math.round(n * 100) / 100;
}

function configParaPublica(cfg: ConfigSerproCofre): ConfigSerproPublica {
  const masked = mascararChave(cfg.consumerKey);
  const temCredenciais = Boolean(cfg.consumerKey.trim() && cfg.consumerSecret.trim());
  return {
    configurado: true,
    ambiente: cfg.ambiente,
    ...(cfg.contratanteCnpj ? { contratanteCnpj: cfg.contratanteCnpj } : {}),
    temCredenciais,
    ...(masked ? { consumerKeyMascarada: masked } : {}),
    tetoMensalRequisicoes: cfg.tetoMensalRequisicoes,
    custoMedioConsulta: cfg.custoMedioConsulta,
    custoMedioGuia: cfg.custoMedioGuia,
    atualizadoEm: cfg.atualizadoEm,
  };
}

async function lerConfigSerproCofre(arm: Armazenamento): Promise<ConfigSerproCofre | null> {
  const raw = await arm.lerCofre(NOME_COFRE_SERPRO);
  const parsed = lerJsonCofre<ConfigSerproCofre>(raw);
  if (!parsed || (parsed.ambiente !== 'producao' && parsed.ambiente !== 'trial')) {
    return null;
  }
  return {
    ambiente: parsed.ambiente,
    consumerKey: typeof parsed.consumerKey === 'string' ? parsed.consumerKey : '',
    consumerSecret: typeof parsed.consumerSecret === 'string' ? parsed.consumerSecret : '',
    contratanteCnpj: typeof parsed.contratanteCnpj === 'string' ? parsed.contratanteCnpj : '',
    tetoMensalRequisicoes:
      typeof parsed.tetoMensalRequisicoes === 'number' && parsed.tetoMensalRequisicoes >= 1
        ? Math.floor(parsed.tetoMensalRequisicoes)
        : PADRAO_TETO_MENSAL,
    custoMedioConsulta:
      typeof parsed.custoMedioConsulta === 'number' && parsed.custoMedioConsulta >= 0
        ? parsed.custoMedioConsulta
        : PADRAO_CUSTO_CONSULTA,
    custoMedioGuia:
      typeof parsed.custoMedioGuia === 'number' && parsed.custoMedioGuia >= 0
        ? parsed.custoMedioGuia
        : PADRAO_CUSTO_GUIA,
    atualizadoEm: typeof parsed.atualizadoEm === 'string' ? parsed.atualizadoEm : new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// 1. Gestão de Configuração BYOK no Cofre DPAPI
// ---------------------------------------------------------------------------

export async function obterConfigSerproPublica(arm: Armazenamento): Promise<ConfigSerproPublica> {
  const cfg = await lerConfigSerproCofre(arm);
  if (!cfg) {
    return {
      configurado: false,
      ambiente: 'trial',
      temCredenciais: false,
      tetoMensalRequisicoes: PADRAO_TETO_MENSAL,
      custoMedioConsulta: PADRAO_CUSTO_CONSULTA,
      custoMedioGuia: PADRAO_CUSTO_GUIA,
    };
  }
  return configParaPublica(cfg);
}

export async function salvarConfigSerpro(
  arm: Armazenamento,
  cfg: Partial<ConfigSerproCofre> & { manterSegredos?: boolean },
): Promise<ConfigSerproPublica> {
  const anterior = await lerConfigSerproCofre(arm);
  const ambiente: AmbienteSerpro =
    cfg.ambiente === 'producao' || cfg.ambiente === 'trial'
      ? cfg.ambiente
      : (anterior?.ambiente ?? 'trial');

  const manter = Boolean(cfg.manterSegredos);
  let consumerKey =
    cfg.consumerKey === undefined || cfg.consumerKey === SENTINELA_MANTER || (manter && !cfg.consumerKey.trim())
      ? (anterior?.consumerKey ?? '')
      : cfg.consumerKey.trim();
  let consumerSecret =
    cfg.consumerSecret === undefined ||
    cfg.consumerSecret === SENTINELA_MANTER ||
    (manter && !cfg.consumerSecret.trim())
      ? (anterior?.consumerSecret ?? '')
      : cfg.consumerSecret.trim();

  const cnpjLimpo =
    cfg.contratanteCnpj !== undefined ? limparDigitos(cfg.contratanteCnpj) : (anterior?.contratanteCnpj ?? '');
  if (cnpjLimpo && cnpjLimpo.length !== 14 && cnpjLimpo.length !== 11) {
    throw new Error('CNPJ/CPF do contratante SERPRO inválido (informe 14 dígitos para CNPJ ou 11 para CPF).');
  }

  const tetoMensalRequisicoes =
    typeof cfg.tetoMensalRequisicoes === 'number' && Number.isFinite(cfg.tetoMensalRequisicoes)
      ? Math.max(1, Math.min(1_000_000, Math.floor(cfg.tetoMensalRequisicoes)))
      : (anterior?.tetoMensalRequisicoes ?? PADRAO_TETO_MENSAL);

  const custoMedioConsulta =
    typeof cfg.custoMedioConsulta === 'number' && Number.isFinite(cfg.custoMedioConsulta) && cfg.custoMedioConsulta >= 0
      ? arred2(cfg.custoMedioConsulta)
      : (anterior?.custoMedioConsulta ?? PADRAO_CUSTO_CONSULTA);

  const custoMedioGuia =
    typeof cfg.custoMedioGuia === 'number' && Number.isFinite(cfg.custoMedioGuia) && cfg.custoMedioGuia >= 0
      ? arred2(cfg.custoMedioGuia)
      : (anterior?.custoMedioGuia ?? PADRAO_CUSTO_GUIA);

  const registro: ConfigSerproCofre = {
    ambiente,
    consumerKey,
    consumerSecret,
    contratanteCnpj: cnpjLimpo,
    tetoMensalRequisicoes,
    custoMedioConsulta,
    custoMedioGuia,
    atualizadoEm: new Date().toISOString(),
  };

  await arm.salvarCofre(NOME_COFRE_SERPRO, Buffer.from(JSON.stringify(registro), 'utf8'));
  // Salva apenas parâmetros não-sensíveis de teto/custo para leitura síncrona pelo medidor de consumo
  arm.salvarConfig(CHAVE_CFG_LIMITES, {
    ambiente: registro.ambiente,
    tetoMensalRequisicoes: registro.tetoMensalRequisicoes,
    custoMedioConsulta: registro.custoMedioConsulta,
    custoMedioGuia: registro.custoMedioGuia,
  } satisfies LimitesSerproSalvos);

  cacheSessaoRam.delete(arm);
  arm.auditar('cofre_serpro_salvo', `ambiente=${registro.ambiente} teto=${registro.tetoMensalRequisicoes}`);
  return configParaPublica(registro);
}

export async function removerConfigSerpro(arm: Armazenamento): Promise<void> {
  await arm.removerCofre(NOME_COFRE_SERPRO);
  arm.removerConfig(CHAVE_CFG_LIMITES);
  cacheSessaoRam.delete(arm);
  arm.auditar('cofre_serpro_removido');
}

// ---------------------------------------------------------------------------
// 2. Controle de Consumo & Hard-Cap Mensal (`serpro_consumo` + fallback)
// ---------------------------------------------------------------------------

function detectarColunasTabelaConsumo(arm: Armazenamento): ColunasTabelaConsumo | null {
  if (cacheColunasConsumo.has(arm.db)) {
    return cacheColunasConsumo.get(arm.db) ?? null;
  }
  try {
    const tab = arm.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'serpro_consumo'`)
      .get() as { name: string } | undefined;
    if (!tab) {
      cacheColunasConsumo.set(arm.db, null);
      return null;
    }
    const cols = (arm.db.prepare(`PRAGMA table_info(serpro_consumo)`).all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    const escolher = (cand: string[]) => cand.find((c) => cols.includes(c));
    const mesCol = escolher(['mes_ref', 'competencia', 'mes']);
    const servicoCol = escolher(['servico', 'id_servico', 'operacao']);
    if (!mesCol || !servicoCol) {
      cacheColunasConsumo.set(arm.db, null);
      return null;
    }
    const info: ColunasTabelaConsumo = {
      mesCol,
      servicoCol,
      qtdCol: escolher(['quantidade', 'requisicoes', 'qtd', 'chamadas']),
      custoCol: escolher(['custo_estimado', 'custo', 'valor_estimado']),
      empCol: escolher(['emp_chave', 'cnpj_cliente', 'contribuinte']),
      criadoCol: escolher(['criado_em', 'em', 'atualizado_em']),
    };
    cacheColunasConsumo.set(arm.db, info);
    return info;
  } catch {
    cacheColunasConsumo.set(arm.db, null);
    return null;
  }
}

interface RegistroConsumoFallback {
  mesRef: string;
  servico: string;
  quantidade: number;
  custoEstimado: number;
}

export function obterConsumoSerpro(arm: Armazenamento, mesRef?: string): ResumoConsumoSerpro {
  const mes = mesRef && /^\d{4}-\d{2}$/.test(mesRef) ? mesRef : mesRefAtualBrt();
  const limites = arm.obterConfig<LimitesSerproSalvos>(CHAVE_CFG_LIMITES, {
    ambiente: 'trial',
    tetoMensalRequisicoes: PADRAO_TETO_MENSAL,
    custoMedioConsulta: PADRAO_CUSTO_CONSULTA,
    custoMedioGuia: PADRAO_CUSTO_GUIA,
  });
  const tetoMensal = Math.max(1, Math.floor(limites.tetoMensalRequisicoes || PADRAO_TETO_MENSAL));

  const porServicoMap = new Map<string, { quantidade: number; custoEstimado: number }>();
  const cols = detectarColunasTabelaConsumo(arm);

  if (cols) {
    try {
      const exprQtd = cols.qtdCol ? `COALESCE(SUM(${cols.qtdCol}), 0)` : 'COUNT(*)';
      const exprCusto = cols.custoCol ? `COALESCE(SUM(${cols.custoCol}), 0)` : '0';
      const linhas = arm.db
        .prepare(
          `SELECT ${cols.servicoCol} AS servico, ${exprQtd} AS quantidade, ${exprCusto} AS custo
             FROM serpro_consumo
            WHERE ${cols.mesCol} = ?
            GROUP BY ${cols.servicoCol}
            ORDER BY quantidade DESC, servico ASC`,
        )
        .all(mes) as Array<{ servico: string; quantidade: number; custo: number }>;
      for (const l of linhas) {
        porServicoMap.set(l.servico, {
          quantidade: Number(l.quantidade) || 0,
          custoEstimado: arred2(Number(l.custo) || 0),
        });
      }
    } catch {
      /* fallback abaixo */
    }
  } else {
    const lista = arm.obterConfig<RegistroConsumoFallback[]>(CHAVE_CFG_CONSUMO_FALLBACK, []);
    for (const item of lista) {
      if (item.mesRef !== mes) continue;
      const atual = porServicoMap.get(item.servico) ?? { quantidade: 0, custoEstimado: 0 };
      atual.quantidade += Number(item.quantidade) || 0;
      atual.custoEstimado = arred2(atual.custoEstimado + (Number(item.custoEstimado) || 0));
      porServicoMap.set(item.servico, atual);
    }
  }

  let totalRequisicoes = 0;
  let custoEstimado = 0;
  const porServico: ResumoConsumoSerpro['porServico'] = [];
  for (const [servico, dados] of porServicoMap.entries()) {
    totalRequisicoes += dados.quantidade;
    custoEstimado = arred2(custoEstimado + dados.custoEstimado);
    porServico.push({ servico, quantidade: dados.quantidade, custoEstimado: dados.custoEstimado });
  }
  porServico.sort((a, b) => b.quantidade - a.quantidade || a.servico.localeCompare(b.servico));

  return {
    mesRef: mes,
    totalRequisicoes,
    tetoMensal,
    restantes: Math.max(0, tetoMensal - totalRequisicoes),
    custoEstimado,
    porServico,
  };
}

function registrarConsumoSerpro(
  arm: Armazenamento,
  servico: string,
  custoUnitario: number,
  cnpjCliente?: string,
  mesRef?: string,
): ResumoConsumoSerpro {
  const mes = mesRef && /^\d{4}-\d{2}$/.test(mesRef) ? mesRef : mesRefAtualBrt();
  const custo = arred2(Math.max(0, custoUnitario));
  const cols = detectarColunasTabelaConsumo(arm);

  if (cols) {
    try {
      const insertCols = [cols.mesCol, cols.servicoCol];
      const insertVals: unknown[] = [mes, servico];
      if (cols.qtdCol) {
        insertCols.push(cols.qtdCol);
        insertVals.push(1);
      }
      if (cols.custoCol) {
        insertCols.push(cols.custoCol);
        insertVals.push(custo);
      }
      if (cols.empCol) {
        insertCols.push(cols.empCol);
        insertVals.push(cnpjCliente ?? '');
      }
      if (cols.criadoCol) {
        insertCols.push(cols.criadoCol);
        insertVals.push(new Date().toISOString());
      }
      arm.db
        .prepare(
          `INSERT INTO serpro_consumo (${insertCols.join(', ')}) VALUES (${insertCols.map(() => '?').join(', ')})`,
        )
        .run(...insertVals);
      return obterConsumoSerpro(arm, mes);
    } catch {
      /* fallback abaixo */
    }
  }

  const lista = arm.obterConfig<RegistroConsumoFallback[]>(CHAVE_CFG_CONSUMO_FALLBACK, []);
  const existente = lista.find((r) => r.mesRef === mes && r.servico === servico);
  if (existente) {
    existente.quantidade += 1;
    existente.custoEstimado = arred2(existente.custoEstimado + custo);
  } else {
    lista.push({ mesRef: mes, servico, quantidade: 1, custoEstimado: custo });
  }
  arm.salvarConfig(CHAVE_CFG_CONSUMO_FALLBACK, lista);
  return obterConsumoSerpro(arm, mes);
}

// ---------------------------------------------------------------------------
// 3. Cliente HTTPS / mTLS + Autenticação Oficial SERPRO (Cache apenas em RAM)
// ---------------------------------------------------------------------------

async function requisicaoHttpsSerpro(
  urlStr: string,
  opcoes: {
    method: 'POST' | 'GET';
    headers: Record<string, string>;
    body?: string;
    cert?: Pick<CertificadoCofre, 'pfxBase64' | 'passphrase'>;
    timeoutMs?: number;
  },
): Promise<{ status: number; texto: string }> {
  const url = new URL(urlStr);
  if (url.protocol !== 'https:') {
    return Promise.reject(new Error('O conector SERPRO permite exclusivamente comunicação HTTPS.'));
  }
  const bodyBuf = opcoes.body !== undefined ? Buffer.from(opcoes.body, 'utf8') : undefined;
  const tls = opcoes.cert
    ? await credenciaisTls(Buffer.from(opcoes.cert.pfxBase64, 'base64'), opcoes.cert.passphrase)
    : {};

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
        res.on('aborted', () => reject(new Error('A conexão com o SERPRO caiu antes do fim da resposta.')));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            texto: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado (30s) ao comunicar com a API oficial SERPRO Integra Contador.'));
    });

    req.on('error', (err: NodeJS.ErrnoException) => {
      reject(new Error(`Falha de comunicação HTTPS/mTLS com SERPRO (${err.code ?? 'rede'}): ${err.message}`));
    });

    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function autenticarSerpro(
  arm: Armazenamento,
  forcarRenovacao = false,
): Promise<{ ambiente: AmbienteSerpro; accessToken: string; jwtToken: string; expiraEm: number }> {
  const cfg = await lerConfigSerproCofre(arm);
  if (!cfg) {
    throw new Error('Conector SERPRO Integra Contador não configurado. Informe suas credenciais nas Configurações.');
  }

  const emCache = cacheSessaoRam.get(arm);
  if (!forcarRenovacao && emCache && emCache.ambiente === cfg.ambiente && emCache.expiraEm > Date.now() + 60_000) {
    return emCache;
  }

  if (cfg.ambiente === 'trial') {
    // Em ambiente trial oficial SERPRO, mTLS não é obrigatório; aceita bearer trial padrão ou OAuth2
    if (!cfg.consumerKey.trim() || !cfg.consumerSecret.trim()) {
      const sessaoTrial: SessaoSerproRam = {
        ambiente: 'trial',
        accessToken: SERPRO_TRIAL_BEARER_DEMO,
        jwtToken: '',
        expiraEm: Date.now() + 30 * 60_000,
      };
      cacheSessaoRam.set(arm, sessaoTrial);
      return sessaoTrial;
    }

    const basic = Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`, 'utf8').toString('base64');
    const resp = await requisicaoHttpsSerpro(ENDPOINTS_SERPRO.autenticacao, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Role-Type': 'TERCEIROS',
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: 'grant_type=client_credentials',
    });

    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`Falha na autenticação OAuth2 SERPRO Trial (HTTP ${resp.status}).`);
    }
    let json: { access_token?: string; jwt_token?: string; expires_in?: number };
    try {
      json = JSON.parse(resp.texto) as typeof json;
    } catch {
      throw new Error('Resposta inválida do servidor de autenticação SERPRO.');
    }
    if (!json.access_token) {
      throw new Error('Resposta de autenticação SERPRO Trial sem access_token.');
    }
    const sessao: SessaoSerproRam = {
      ambiente: 'trial',
      accessToken: json.access_token,
      jwtToken: json.jwt_token ?? '',
      expiraEm: Date.now() + Math.max(60, Number(json.expires_in) || 1800) * 1000,
    };
    cacheSessaoRam.set(arm, sessao);
    return sessao;
  }

  // Ambiente PRODUÇÃO: exige Consumer Key/Secret + mTLS com Certificado Digital e-CNPJ A1 do cofre DPAPI
  if (!cfg.consumerKey.trim() || !cfg.consumerSecret.trim()) {
    throw new Error('Consumer Key e Consumer Secret do SERPRO são obrigatórios em ambiente de produção.');
  }
  const cert = await lerCertificadoCofre(arm);
  if (!cert) {
    throw new Error(
      'Certificado Digital e-CNPJ A1 não encontrado no cofre local. O ambiente de produção do SERPRO exige mTLS A1.',
    );
  }
  const ateMs = Date.parse(cert.validoAte);
  if (!Number.isFinite(ateMs) || ateMs < Date.now()) {
    throw new Error(`O certificado digital A1 (${cert.apelido || cert.titular}) está vencido para mTLS SERPRO.`);
  }

  const basic = Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`, 'utf8').toString('base64');
  const resp = await requisicaoHttpsSerpro(ENDPOINTS_SERPRO.autenticacao, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Role-Type': 'TERCEIROS',
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    cert,
  });

  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(
      `Falha na autenticação mTLS SERPRO Produção (HTTP ${resp.status}). Verifique Consumer Key/Secret e o e-CNPJ A1.`,
    );
  }

  let json: { access_token?: string; jwt_token?: string; expires_in?: number };
  try {
    json = JSON.parse(resp.texto) as { access_token?: string; jwt_token?: string; expires_in?: number };
  } catch {
    throw new Error('Resposta inválida do servidor de autenticação SERPRO.');
  }

  if (!json.access_token) {
    throw new Error('Servidor de autenticação SERPRO não retornou access_token.');
  }

  const sessao: SessaoSerproRam = {
    ambiente: 'producao',
    accessToken: json.access_token,
    jwtToken: json.jwt_token ?? '',
    expiraEm: Date.now() + Math.max(60, Number(json.expires_in) || 1800) * 1000,
  };
  cacheSessaoRam.set(arm, sessao);
  return sessao;
}

// ---------------------------------------------------------------------------
// 4. Invocador Genérico com Hard-Cap Circuit Breaker + Catálogo Oficial
// ---------------------------------------------------------------------------

function tipoDocSerpro(numero: string): 1 | 2 {
  return numero.length === 11 ? 1 : 2;
}

function extrairMensagensSerpro(bruto: unknown): Array<{ codigo?: string; texto: string }> {
  if (!bruto || typeof bruto !== 'object') return [];
  const o = bruto as Record<string, unknown>;
  const lista = Array.isArray(o.mensagens) ? o.mensagens : [];
  const out: Array<{ codigo?: string; texto: string }> = [];
  for (const m of lista) {
    if (m && typeof m === 'object') {
      const mo = m as Record<string, unknown>;
      const texto = typeof mo.texto === 'string' ? mo.texto : JSON.stringify(mo);
      const codigo = typeof mo.codigo === 'string' ? mo.codigo : undefined;
      out.push(codigo ? { codigo, texto } : { texto });
    }
  }
  return out;
}

function interpretarDadosSerpro<T>(bruto: unknown): T | null {
  if (!bruto || typeof bruto !== 'object') return null;
  const o = bruto as Record<string, unknown>;
  if (typeof o.dados === 'string') {
    const trimmed = o.dados.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return trimmed as unknown as T;
    }
  }
  if (o.dados !== undefined && o.dados !== null) {
    return o.dados as T;
  }
  return null;
}

export async function chamarServicoSerpro<T = unknown>(
  arm: Armazenamento,
  params: {
    operacao: 'Consultar' | 'Emitir' | 'Apoiar';
    idSistema: string;
    idServico: string;
    versaoSistema?: string;
    contribuinte: string;
    dados: Record<string, unknown>;
    ehGuia?: boolean;
  },
): Promise<RespostaSerpro<T>> {
  const cfg = await lerConfigSerproCofre(arm);
  if (!cfg) {
    throw new Error('Conector SERPRO Integra Contador não configurado.');
  }

  // Hard-Cap Circuit Breaker anti-surpresa de fatura pós-paga
  const consumoAtual = obterConsumoSerpro(arm);
  if (consumoAtual.totalRequisicoes >= cfg.tetoMensalRequisicoes) {
    throw new Error(
      `Hard-Cap mensal do SERPRO Integra Contador atingido (${consumoAtual.totalRequisicoes}/${cfg.tetoMensalRequisicoes} requisições em ${consumoAtual.mesRef}). ` +
        `A chamada a ${params.idSistema}/${params.idServico} foi bloqueada para evitar cobranças inesperadas.`,
    );
  }

  const contribDig = limparDigitos(params.contribuinte);
  if (contribDig.length !== 14 && contribDig.length !== 11) {
    throw new Error(`Documento do contribuinte inválido para SERPRO: "${params.contribuinte}".`);
  }

  const contratanteDig = cfg.contratanteCnpj || contribDig;
  const sessao = await autenticarSerpro(arm);
  const baseUrl = cfg.ambiente === 'producao' ? ENDPOINTS_SERPRO.producao : ENDPOINTS_SERPRO.trial;
  const url = `${baseUrl}/${params.operacao}`;

  const payload = {
    contratante: { numero: contratanteDig, tipo: tipoDocSerpro(contratanteDig) },
    autorPedidoDados: { numero: contratanteDig, tipo: tipoDocSerpro(contratanteDig) },
    contribuinte: { numero: contribDig, tipo: tipoDocSerpro(contribDig) },
    pedidoDados: {
      idSistema: params.idSistema,
      idServico: params.idServico,
      versaoSistema: params.versaoSistema ?? '1.0',
      dados: JSON.stringify(params.dados),
    },
  };

  const servicoChave = `${params.idSistema}/${params.idServico}`;
  const custoUnitario = params.ehGuia ? cfg.custoMedioGuia : cfg.custoMedioConsulta;
  const enviar = async (credencial: typeof sessao) => {
    try {
      return await requisicaoHttpsSerpro(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${credencial.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(credencial.jwtToken ? { jwt_token: credencial.jwtToken } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      // Sem resposta, o SERPRO pode ter processado e cobrado: conta no teto do mês.
      if (!/ENOTFOUND|ECONNREFUSED|EAI_AGAIN/.test((e as Error).message)) {
        registrarConsumoSerpro(arm, servicoChave, custoUnitario, contribDig);
      }
      throw e;
    }
  };

  let resp = await enviar(sessao);
  // Token revogado antes do prazo: o pedido nem foi processado, então renova e tenta uma vez.
  if (resp.status === 401) resp = await enviar(await autenticarSerpro(arm, true));

  const consumoDepois = registrarConsumoSerpro(arm, servicoChave, custoUnitario, contribDig);

  let bruto: unknown = null;
  try {
    bruto = resp.texto ? JSON.parse(resp.texto) : null;
  } catch {
    bruto = { textoBruto: resp.texto };
  }

  const mensagens = extrairMensagensSerpro(bruto);
  const dados = interpretarDadosSerpro<T>(bruto);
  const ok = resp.status >= 200 && resp.status < 300;

  arm.auditar('serpro_chamada', `amb=${cfg.ambiente} servico=${servicoChave} status=${resp.status}`);
  log.info('Chamada SERPRO Integra Contador concluída', {
    ambiente: cfg.ambiente,
    servico: servicoChave,
    statusHttp: resp.status,
    consumoMes: consumoDepois.totalRequisicoes,
    tetoMensal: consumoDepois.tetoMensal,
  });

  return {
    ok,
    ambiente: cfg.ambiente,
    statusHttp: resp.status,
    idSistema: params.idSistema,
    idServico: params.idServico,
    mensagens,
    dados,
    bruto,
    consumo: consumoDepois,
  };
}

export async function testarConexaoSerpro(
  arm: Armazenamento,
): Promise<{ ok: boolean; ambiente: AmbienteSerpro; latenciaMs: number; detalhe: string }> {
  const inicio = Date.now();
  const cfg = await lerConfigSerproCofre(arm);
  if (!cfg) {
    return {
      ok: false,
      ambiente: 'trial',
      latenciaMs: Date.now() - inicio,
      detalhe: 'Conector SERPRO Integra Contador não configurado no cofre local.',
    };
  }

  try {
    const sessao = await autenticarSerpro(arm, true);
    const latenciaMs = Date.now() - inicio;
    return {
      ok: Boolean(sessao.accessToken),
      ambiente: cfg.ambiente,
      latenciaMs,
      detalhe:
        cfg.ambiente === 'trial'
          ? 'Autenticação SERPRO Trial validada com sucesso.'
          : 'Autenticação OAuth2 + mTLS e-CNPJ A1 na API SERPRO Produção validada com sucesso.',
    };
  } catch (e) {
    return {
      ok: false,
      ambiente: cfg.ambiente,
      latenciaMs: Date.now() - inicio,
      detalhe: (e as Error).message,
    };
  }
}

export async function consultarProcuracoesSerpro(arm: Armazenamento, cnpjCliente: string) {
  const cnpj = limparDigitos(cnpjCliente);
  const cfg = await lerConfigSerproCofre(arm);
  const outorgado = cfg?.contratanteCnpj || cnpj;
  return chamarServicoSerpro(arm, {
    operacao: 'Consultar',
    idSistema: 'PROCURACOES',
    idServico: 'OBTERPROCURACAO41',
    contribuinte: cnpj,
    dados: {
      outorgante: cnpj,
      tipoOutorgante: String(tipoDocSerpro(cnpj)),
      outorgado,
      tipoOutorgado: String(tipoDocSerpro(outorgado)),
    },
  });
}

export async function consultarDctfWebSerpro(
  arm: Armazenamento,
  cnpjCliente: string,
  ano: string,
  mes: string,
) {
  const anoLimpo = ano.replace(/\D/g, '').slice(0, 4);
  const mesLimpo = mes.replace(/\D/g, '').padStart(2, '0').slice(0, 2);
  const paramsDctf = {
    categoria: 'GERAL_MENSAL',
    anoPA: anoLimpo,
    mesPA: mesLimpo,
  };

  const declaracaoCompleta = await chamarServicoSerpro(arm, {
    operacao: 'Consultar',
    idSistema: 'DCTFWEB',
    idServico: 'CONSDECCOMPLETA33',
    contribuinte: cnpjCliente,
    dados: paramsDctf,
  });

  let xmlDeclaracao: RespostaSerpro<unknown> | null = null;
  if (declaracaoCompleta.ok) {
    const consumo = obterConsumoSerpro(arm);
    if (consumo.restantes > 0) {
      xmlDeclaracao = await chamarServicoSerpro(arm, {
        operacao: 'Consultar',
        idSistema: 'DCTFWEB',
        idServico: 'CONSXMLDEC38',
        contribuinte: cnpjCliente,
        dados: paramsDctf,
      });
    }
  }

  return {
    ok: declaracaoCompleta.ok,
    competencia: `${anoLimpo}-${mesLimpo}`,
    declaracaoCompleta,
    xmlDeclaracao,
  };
}

function extrairValorNumericoRecursivo(obj: unknown, chavesAlvo: Set<string>, prof = 0): number | null {
  if (prof > 6 || !obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const achou = extrairValorNumericoRecursivo(item, chavesAlvo, prof + 1);
      if (achou !== null) return achou;
    }
    return null;
  }
  const rec = obj as Record<string, unknown>;
  for (const [k, v] of Object.entries(rec)) {
    if (chavesAlvo.has(k.toLowerCase())) {
      const s = typeof v === 'string' ? v.trim() : '';
      // "1.234,56" (brasileiro) perde os pontos de milhar; "1234.56" fica como está.
      const n =
        typeof v === 'number' ? v : s ? Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s) : NaN;
      if (Number.isFinite(n)) return arred2(n);
    }
  }
  for (const v of Object.values(rec)) {
    const achou = extrairValorNumericoRecursivo(v, chavesAlvo, prof + 1);
    if (achou !== null) return achou;
  }
  return null;
}

function extrairPdfBase64Serpro(dados: unknown): string | undefined {
  if (!dados || typeof dados !== 'object') return undefined;
  const o = dados as Record<string, unknown>;
  for (const k of ['PDFByteArrayBase64', 'pdfByteArrayBase64', 'pdfBase64', 'pdf', 'arquivoBase64']) {
    if (typeof o[k] === 'string' && (o[k] as string).trim().length > 20) {
      return (o[k] as string).trim();
    }
  }
  return undefined;
}

function derivarEmpChaveDeDocumento(doc: string): string {
  const dig = limparDigitos(doc);
  if (dig.length === 14) return `1:${dig.slice(0, 8)}`;
  if (dig.length === 8) return `1:${dig}`;
  return `2:${dig}`;
}

export async function emitirDarfDctfWebSerpro(
  arm: Armazenamento,
  cnpjCliente: string,
  ano: string,
  mes: string,
  tab: Tabelas,
) {
  const anoLimpo = ano.replace(/\D/g, '').slice(0, 4);
  const mesLimpo = mes.replace(/\D/g, '').padStart(2, '0').slice(0, 2);
  const competencia = `${anoLimpo}-${mesLimpo}`;

  const resposta = await chamarServicoSerpro<Record<string, unknown>>(arm, {
    operacao: 'Emitir',
    idSistema: 'DCTFWEB',
    idServico: 'GERARGUIA31',
    contribuinte: cnpjCliente,
    ehGuia: true,
    dados: {
      categoria: 'GERAL_MENSAL',
      anoPA: anoLimpo,
      mesPA: mesLimpo,
    },
  });

  const pdfBase64 = extrairPdfBase64Serpro(resposta.dados);
  const valorDarfApi = extrairValorNumericoRecursivo(
    resposta.dados,
    new Set(['valortotal', 'vrdebito', 'vlrtotal', 'valorapagar', 'valor', 'valordarf']),
  );

  // Cruzamento determinístico automático com o Espelho de Guias local (S-5011 + S-5012)
  const empChave = derivarEmpChaveDeDocumento(cnpjCliente);
  let espelhoLocal: ReturnType<typeof calcularEspelhoGuias> | null = null;
  let valorEspelhoDctfWeb: number | null = null;
  try {
    espelhoLocal = calcularEspelhoGuias(arm, empChave, competencia, tab);
    valorEspelhoDctfWeb = espelhoLocal.dctfweb.disponivel ? espelhoLocal.dctfweb.totalEsperadoDarf : null;
  } catch {
    espelhoLocal = null;
  }

  const diferenca =
    valorDarfApi !== null && valorEspelhoDctfWeb !== null ? arred2(valorDarfApi - valorEspelhoDctfWeb) : null;
  const statusCruzamento: 'batido' | 'divergente' | 'sem_valor_comparavel' =
    diferenca === null ? 'sem_valor_comparavel' : Math.abs(diferenca) <= 0.01 ? 'batido' : 'divergente';

  return {
    ok: resposta.ok,
    competencia,
    empChave,
    pdfBase64,
    valorDarfApi,
    cruzamentoEsocial: {
      status: statusCruzamento,
      valorEspelhoDctfWeb,
      valorDarfApi,
      diferenca,
      espelho: espelhoLocal,
    },
    resposta,
  };
}

export async function consultarSituacaoFiscalSerpro(arm: Armazenamento, cnpjCliente: string) {
  const protocoloResp = await chamarServicoSerpro<Record<string, unknown>>(arm, {
    operacao: 'Apoiar',
    idSistema: 'SITFIS',
    idServico: 'SOLICITARPROTOCOLO91',
    contribuinte: cnpjCliente,
    dados: {},
  });

  const protocolo =
    (protocoloResp.dados && typeof protocoloResp.dados.protocoloRelatorio === 'string'
      ? protocoloResp.dados.protocoloRelatorio
      : undefined) ??
    (protocoloResp.dados && typeof protocoloResp.dados.protocolo === 'string'
      ? protocoloResp.dados.protocolo
      : undefined);

  let relatorioResp: RespostaSerpro<Record<string, unknown>> | null = null;
  if (protocoloResp.ok && protocolo) {
    const consumo = obterConsumoSerpro(arm);
    if (consumo.restantes > 0) {
      relatorioResp = await chamarServicoSerpro<Record<string, unknown>>(arm, {
        operacao: 'Emitir',
        idSistema: 'SITFIS',
        idServico: 'RELATORIOSITFIS92',
        contribuinte: cnpjCliente,
        ehGuia: true,
        dados: { protocoloRelatorio: protocolo },
      });
    }
  }

  return {
    ok: protocoloResp.ok && (relatorioResp ? relatorioResp.ok : true),
    protocolo: protocolo ?? null,
    pdfBase64: relatorioResp ? extrairPdfBase64Serpro(relatorioResp.dados) : undefined,
    solicitacao: protocoloResp,
    relatorio: relatorioResp,
  };
}

export async function consultarCaixaPostalSerpro(arm: Armazenamento, cnpjCliente: string) {
  return chamarServicoSerpro(arm, {
    operacao: 'Consultar',
    idSistema: 'CAIXAPOSTAL',
    idServico: 'MSGCONTRIBUINTE61',
    contribuinte: cnpjCliente,
    dados: {
      statusLeitura: '0',
      indicadorFavorito: '0',
      indicadorPagina: '0',
    },
  });
}

export async function consultarPagamentosSerpro(
  arm: Armazenamento,
  cnpjCliente: string,
  dataInicial: string,
  dataFinal: string,
) {
  return chamarServicoSerpro(arm, {
    operacao: 'Consultar',
    idSistema: 'PAGTOWEB',
    idServico: 'CONSPAGTO71',
    contribuinte: cnpjCliente,
    dados: {
      intervaloDataArrecadacao: {
        dataInicial: dataInicial.slice(0, 10),
        dataFinal: dataFinal.slice(0, 10),
      },
      primeiroDaPagina: 0,
      tamanhoDaPagina: 100,
    },
  });
}
