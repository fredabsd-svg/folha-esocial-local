/**
 * Backup portátil protegido por senha (a senha nunca é armazenada), restauração
 * e exclusão completa dos dados locais.
 */
import { randomBytes } from 'node:crypto';
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Armazenamento } from '../db/armazenamento.js';
import { resolverSituacoes } from '../esocial/resolver.js';
import { chaveDeSenha, cifrar, decifrar } from '../seguranca/cripto.js';

const MAGICO = Buffer.from('FXEBK1');
const TABELAS = [
  'configuracoes',
  'empresas',
  'solicitacoes',
  'importacoes',
  'arquivos_xml',
  'eventos',
  'recibos',
  'rubricas_recibo',
  'ocorrencias',
  'conflitos',
  'complementos',
  'relatorios_gerados',
  'auditoria',
  'conversas_dp',
  'radar_snapshots',
  'radar_alertas',
  'briefings_diarios',
  'workflow_execucoes',
];

/** Erro com mensagem que pode ser mostrada na tela (sem caminhos internos). */
export class ErroBackup extends Error {}

export function validarSenhaBackup(senha: unknown): string {
  if (typeof senha !== 'string' || senha.length < 10 || senha.length > 200) {
    throw new Error('A senha do backup deve ter entre 10 e 200 caracteres.');
  }
  return senha;
}

const MAX_BACKUP_DESCOMPACTADO = 512 * 1024 * 1024;

function validarLogoDataUrl(logo: unknown): string | undefined {
  if (typeof logo !== 'string') return undefined;
  const s = logo.trim();
  if (!s || s.length > 700_000) return undefined;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(s);
  if (!m) return undefined;
  const buf = Buffer.from(m[2], 'base64');
  const ehPng =
    m[1] === 'png' &&
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  const ehJpeg = m[1] === 'jpeg' && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return ehPng || ehJpeg ? s : undefined;
}

function higienizarConfiguracao(linha: Record<string, unknown>): Record<string, unknown> | null {
  const chave = typeof linha.chave === 'string' ? linha.chave : '';
  const valor = typeof linha.valor === 'string' ? linha.valor : '';
  if (!chave) return null;

  if (chave === 'url_portal') {
    try {
      const parsed = JSON.parse(valor);
      if (typeof parsed !== 'string') return null;
      const u = new URL(parsed);
      if (u.protocol !== 'https:' || u.username || u.password || !(u.hostname === 'gov.br' || u.hostname.endsWith('.gov.br'))) {
        return null;
      }
      return { ...linha, valor: JSON.stringify(u.toString()) };
    } catch {
      return null;
    }
  }

  if (chave === 'pasta_monitorada') {
    try {
      const parsed = JSON.parse(valor);
      if (!parsed || typeof parsed !== 'object') return null;
      const obj = parsed as Record<string, unknown>;
      const caminho = typeof obj.caminho === 'string' && !/^(\\\\|\/\/)/.test(obj.caminho.trim()) ? obj.caminho : undefined;
      return {
        ...linha,
        valor: JSON.stringify({
          ...(caminho ? { caminho } : {}),
          ativo: false,
          autoImportar: false,
        }),
      };
    } catch {
      return null;
    }
  }

  if (chave === 'marca') {
    try {
      const parsed = JSON.parse(valor);
      if (!parsed || typeof parsed !== 'object') return null;
      const obj = parsed as Record<string, unknown>;
      const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) || undefined : undefined);
      const marcaLimpa = {
        nome: txt(obj.nome, 150),
        documento: txt(obj.documento, 30),
        endereco: txt(obj.endereco, 200),
        contato: txt(obj.contato, 150),
        logoDataUrl: validarLogoDataUrl(obj.logoDataUrl),
      };
      return { ...linha, valor: JSON.stringify(marcaLimpa) };
    } catch {
      return null;
    }
  }

  return linha;
}

export async function gerarBackup(arm: Armazenamento, senha: string): Promise<Buffer> {
  const db = arm.db;
  const { tabelas, shasOriginais, idsRelatorios } = db.transaction(() => {
    const tabs: Record<string, unknown[]> = {};
    for (const t of TABELAS) tabs[t] = db.prepare(`SELECT * FROM ${t}`).all();
    const shas = (db.prepare('SELECT DISTINCT sha256 FROM importacoes').all() as Array<{ sha256: string }>).map((r) => r.sha256);
    const rels = (db.prepare('SELECT id FROM relatorios_gerados').all() as Array<{ id: number }>).map((r) => r.id);
    return { tabelas: tabs, shasOriginais: shas, idsRelatorios: rels };
  })();
  const originais: Record<string, string> = {};
  for (const sha of shasOriginais) {
    try {
      originais[sha] = (await arm.lerOriginal(sha)).toString('base64');
    } catch {
      /* original ausente: segue */
    }
  }
  const relatorios: Record<string, string> = {};
  for (const id of idsRelatorios) {
    try {
      relatorios[id] = (await arm.lerRelatorio(id)).toString('base64');
    } catch {
      /* segue */
    }
  }
  const json = Buffer.from(JSON.stringify({ formato: 1, geradoEm: new Date().toISOString(), tabelas, originais, relatorios }));
  // Não gerar uma cópia que a restauração recusaria depois.
  if (json.length > MAX_BACKUP_DESCOMPACTADO) {
    throw new ErroBackup('Os dados passam do tamanho que a cópia de segurança suporta (512 MB). Exclua relatórios antigos do histórico e tente de novo.');
  }
  const conteudo = gzipSync(json);
  const sal = randomBytes(16);
  arm.auditar('backup_gerado');
  return Buffer.concat([MAGICO, sal, cifrar(chaveDeSenha(senha, sal), conteudo)]);
}

export async function restaurarBackup(arm: Armazenamento, arquivo: Buffer, senha: string) {
  if (!arquivo.subarray(0, 6).equals(MAGICO)) throw new ErroBackup('Arquivo não é um backup deste sistema.');
  const sal = arquivo.subarray(6, 22);
  let conteudo: { formato: number; tabelas: Record<string, Array<Record<string, unknown>>>; originais: Record<string, string>; relatorios: Record<string, string> };
  try {
    const descompactado = gunzipSync(decifrar(chaveDeSenha(senha, sal), arquivo.subarray(22)), {
      maxOutputLength: MAX_BACKUP_DESCOMPACTADO,
    });
    conteudo = JSON.parse(descompactado.toString('utf8'));
  } catch {
    throw new ErroBackup('Senha incorreta ou backup corrompido.');
  }
  if (conteudo?.formato !== 1) throw new ErroBackup('Versão de backup não suportada.');
  if (!conteudo.tabelas?.eventos || !conteudo.tabelas.importacoes) throw new ErroBackup('Senha incorreta ou backup corrompido.');

  // Primeiro os arquivos (sem apagar nada); o banco só é trocado se todos foram gravados.
  const originaisMantidos = new Set<string>();
  for (const [sha, b64] of Object.entries(conteudo.originais ?? {})) {
    if (!/^[a-f0-9]{64}$/.test(sha)) continue;
    await arm.salvarOriginal(sha, Buffer.from(b64, 'base64'));
    originaisMantidos.add(`${sha}.bin`);
  }
  const relatoriosNovos: number[] = [];
  for (const [idStr, b64] of Object.entries(conteudo.relatorios ?? {})) {
    const id = Number(idStr);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    await arm.prepararRelatorio(id, Buffer.from(b64, 'base64'));
    relatoriosNovos.push(id);
  }

  const db = arm.db;
  db.transaction(() => {
    for (const t of [...TABELAS].reverse()) db.prepare(`DELETE FROM ${t}`).run();
    for (const t of TABELAS) {
      let linhas = conteudo.tabelas?.[t] ?? [];
      if (t === 'configuracoes') {
        linhas = linhas
          .map((l) => higienizarConfiguracao(l))
          .filter((l): l is Record<string, unknown> => l !== null);
      }
      if (!linhas.length) continue;
      const colsTabela = new Set(
        (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name),
      );
      const cols = Object.keys(linhas[0]).filter((c) => /^\w+$/.test(c) && colsTabela.has(c));
      if (!cols.length) continue;
      const ins = db.prepare(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const l of linhas) ins.run(...cols.map((c) => l[c] as never));
    }
  })();

  const dirOriginais = path.join(arm.dir, 'originais');
  if (existsSync(dirOriginais)) {
    for (const nome of await fs.readdir(dirOriginais)) {
      if (!originaisMantidos.has(nome)) {
        await fs.rm(path.join(dirOriginais, nome), { force: true });
      }
    }
  }

  for (const id of relatoriosNovos) await arm.confirmarRelatorio(id);
  const relatoriosMantidos = new Set(relatoriosNovos.map((id) => `${id}.bin`));
  const dirRelatorios = path.join(arm.dir, 'relatorios');
  if (existsSync(dirRelatorios)) {
    for (const nome of await fs.readdir(dirRelatorios)) {
      if (!relatoriosMantidos.has(nome)) {
        await fs.rm(path.join(dirRelatorios, nome), { force: true });
      }
    }
  }

  resolverSituacoes(db);
  arm.auditar('backup_restaurado');
  return { tabelas: Object.fromEntries(TABELAS.map((t) => [t, conteudo.tabelas?.[t]?.length ?? 0])) };
}

/** Apaga todo o diretório de dados (banco, originais, relatórios, esquemas e chave). */
export async function excluirTudo(arm: Armazenamento) {
  const dir = arm.dir;
  arm.fechar();
  // Banco primeiro e chave por último: se algo travar, o que sobrar continua abrindo.
  const ordem = (nome: string) => (nome.startsWith('folha.db') ? 0 : nome.startsWith('chave.') ? 2 : 1);
  for (const item of (await fs.readdir(dir)).sort((a, b) => ordem(a) - ordem(b))) {
    await fs.rm(path.join(dir, item), { recursive: true, force: true });
  }
  return !existsSync(path.join(dir, 'folha.db'));
}

export async function tamanhoDados(dir: string): Promise<{ bytes: number; arquivos: number }> {
  let bytes = 0;
  let arquivos = 0;
  const visitar = async (p: string) => {
    for (const e of await fs.readdir(p, { withFileTypes: true })) {
      const f = path.join(p, e.name);
      if (e.isDirectory()) await visitar(f);
      else {
        bytes += (await fs.stat(f)).size;
        arquivos++;
      }
    }
  };
  if (existsSync(dir)) await visitar(dir);
  return { bytes, arquivos };
}
