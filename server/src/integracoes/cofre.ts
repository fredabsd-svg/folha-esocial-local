/**
 * Cofre local de credenciais (Certificado Digital A1 e Copiloto de IA).
 *
 * Todo material sensível (PFX em Base64, passphrase e chaves de API) é gravado
 * exclusivamente no cofre cifrado gerenciado por `Armazenamento` (chave-mestra
 * protegida por DPAPI no Windows + AES-256-GCM derivado via HKDF).
 *
 * As funções `*Publico` / `*Publica` garantem que segredos nunca vazem para a UI,
 * logs ou respostas HTTP.
 */
import type { Armazenamento } from '../db/armazenamento.js';

export type TipoProvedorIa = 'openai_compat' | 'gemini' | 'anthropic';

export interface CertificadoCofre {
  apelido: string;
  pfxBase64: string;
  passphrase: string;
  titular: string;
  documento?: string;
  emissor: string;
  validoDe: string;
  validoAte: string;
  serial: string;
  atualizadoEm: string;
}

export interface CertificadoPublico {
  configurado: boolean;
  apelido?: string;
  titular?: string;
  documento?: string;
  emissor?: string;
  validoDe?: string;
  validoAte?: string;
  serial?: string;
  vencido?: boolean;
  diasRestantes?: number;
  atualizadoEm?: string;
}

export interface ConfigIaCofre {
  presetId: string;
  provedor: TipoProvedorIa;
  baseUrl: string;
  modelo: string;
  chaveApi: string;
  mascararPii: boolean;
  temperatura: number;
  maxTokens: number;
  atualizadoEm: string;
}

export interface ConfigIaPublica {
  configurado: boolean;
  presetId?: string;
  provedor?: TipoProvedorIa;
  baseUrl?: string;
  modelo?: string;
  temChave?: boolean;
  chaveMascarada?: string;
  mascararPii: boolean;
  temperatura: number;
  maxTokens: number;
  atualizadoEm?: string;
}

const NOME_COFRE_CERTIFICADO = 'certificado-a1';
const NOME_COFRE_IA = 'copiloto-ia';
const SENTINELA_MANTER_CHAVE = '__MANTER__';
const MS_POR_DIA = 86_400_000;
// Modelos com raciocínio gastam parte deste limite antes de escrever a resposta; 2048 cortava com frequência.
export const MAX_TOKENS_PADRAO = 8192;

function calcularValidade(validoAte: string): { vencido: boolean; diasRestantes: number } {
  const ateMs = Date.parse(validoAte);
  if (!Number.isFinite(ateMs)) {
    return { vencido: true, diasRestantes: 0 };
  }
  const diffMs = ateMs - Date.now();
  const vencido = diffMs < 0;
  const diasRestantes = vencido ? Math.floor(diffMs / MS_POR_DIA) : Math.ceil(diffMs / MS_POR_DIA);
  return { vencido, diasRestantes };
}

function certParaPublico(cert: CertificadoCofre): CertificadoPublico {
  const { vencido, diasRestantes } = calcularValidade(cert.validoAte);
  return {
    configurado: true,
    apelido: cert.apelido,
    titular: cert.titular,
    ...(cert.documento ? { documento: cert.documento } : {}),
    emissor: cert.emissor,
    validoDe: cert.validoDe,
    validoAte: cert.validoAte,
    serial: cert.serial,
    vencido,
    diasRestantes,
    atualizadoEm: cert.atualizadoEm,
  };
}

function mascararChaveApi(chave: string): string | undefined {
  const limpa = chave.trim();
  if (!limpa) return undefined;
  if (limpa.length <= 4) return '***';
  if (limpa.length <= 8) return `${limpa.slice(0, 2)}...${limpa.slice(-2)}`;
  return `${limpa.slice(0, 3)}...${limpa.slice(-4)}`;
}

function iaParaPublica(cfg: ConfigIaCofre): ConfigIaPublica {
  const chaveMascarada = mascararChaveApi(cfg.chaveApi);
  const temChave = Boolean(chaveMascarada);
  return {
    configurado: true,
    presetId: cfg.presetId,
    provedor: cfg.provedor,
    baseUrl: cfg.baseUrl,
    modelo: cfg.modelo,
    temChave,
    ...(chaveMascarada ? { chaveMascarada } : {}),
    mascararPii: cfg.mascararPii,
    temperatura: cfg.temperatura,
    maxTokens: cfg.maxTokens,
    atualizadoEm: cfg.atualizadoEm,
  };
}

function lerJsonSeguro<T>(buf: Buffer | null): T | null {
  if (!buf || buf.length === 0) return null;
  try {
    return JSON.parse(buf.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export async function lerCertificadoCofre(arm: Armazenamento): Promise<CertificadoCofre | null> {
  const raw = await arm.lerCofre(NOME_COFRE_CERTIFICADO);
  const parsed = lerJsonSeguro<CertificadoCofre>(raw);
  if (!parsed || typeof parsed.pfxBase64 !== 'string' || typeof parsed.passphrase !== 'string') {
    return null;
  }
  return parsed;
}

export async function salvarCertificadoCofre(
  arm: Armazenamento,
  cert: CertificadoCofre,
): Promise<CertificadoPublico> {
  const registro: CertificadoCofre = {
    apelido: cert.apelido,
    pfxBase64: cert.pfxBase64,
    passphrase: cert.passphrase,
    titular: cert.titular,
    ...(cert.documento ? { documento: cert.documento } : {}),
    emissor: cert.emissor,
    validoDe: cert.validoDe,
    validoAte: cert.validoAte,
    serial: cert.serial,
    atualizadoEm: cert.atualizadoEm || new Date().toISOString(),
  };
  await arm.salvarCofre(NOME_COFRE_CERTIFICADO, Buffer.from(JSON.stringify(registro), 'utf8'));
  arm.auditar('cofre_certificado_salvo', `serial=${registro.serial}`);
  return certParaPublico(registro);
}

export async function removerCertificadoCofre(arm: Armazenamento): Promise<void> {
  await arm.removerCofre(NOME_COFRE_CERTIFICADO);
  arm.auditar('cofre_certificado_removido');
}

export async function obterCertificadoPublico(arm: Armazenamento): Promise<CertificadoPublico> {
  const cert = await lerCertificadoCofre(arm);
  if (!cert) return { configurado: false };
  return certParaPublico(cert);
}

export async function lerIaCofre(arm: Armazenamento): Promise<ConfigIaCofre | null> {
  const raw = await arm.lerCofre(NOME_COFRE_IA);
  const parsed = lerJsonSeguro<ConfigIaCofre>(raw);
  if (!parsed || typeof parsed.provedor !== 'string' || typeof parsed.modelo !== 'string') {
    return null;
  }
  return parsed;
}

export async function salvarIaCofre(
  arm: Armazenamento,
  cfg: ConfigIaCofre,
): Promise<ConfigIaPublica> {
  let chaveFinal = cfg.chaveApi ?? '';
  if (chaveFinal === SENTINELA_MANTER_CHAVE) {
    const anterior = await lerIaCofre(arm);
    if (anterior && (anterior.baseUrl !== cfg.baseUrl || anterior.provedor !== cfg.provedor)) {
      throw new Error('Informe uma nova chave ao mudar de servidor ou protocolo.');
    }
    chaveFinal = anterior?.chaveApi ?? '';
  }

  const registro: ConfigIaCofre = {
    presetId: cfg.presetId,
    provedor: cfg.provedor,
    baseUrl: cfg.baseUrl,
    modelo: cfg.modelo,
    chaveApi: chaveFinal,
    mascararPii: Boolean(cfg.mascararPii),
    temperatura: Number.isFinite(cfg.temperatura) ? cfg.temperatura : 0.2,
    maxTokens: Number.isFinite(cfg.maxTokens) ? cfg.maxTokens : MAX_TOKENS_PADRAO,
    atualizadoEm: cfg.atualizadoEm || new Date().toISOString(),
  };

  await arm.salvarCofre(NOME_COFRE_IA, Buffer.from(JSON.stringify(registro), 'utf8'));
  arm.auditar('cofre_ia_salvo', `provedor=${registro.provedor} modelo=${registro.modelo}`);
  return iaParaPublica(registro);
}

export async function removerIaCofre(arm: Armazenamento): Promise<void> {
  await arm.removerCofre(NOME_COFRE_IA);
  arm.auditar('cofre_ia_removido');
}

export async function obterIaPublica(arm: Armazenamento): Promise<ConfigIaPublica> {
  const cfg = await lerIaCofre(arm);
  if (!cfg) {
    return {
      configurado: false,
      mascararPii: true,
      temperatura: 0.2,
      maxTokens: MAX_TOKENS_PADRAO,
    };
  }
  return iaParaPublica(cfg);
}
