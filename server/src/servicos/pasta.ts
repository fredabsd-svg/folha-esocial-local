/**
 * Pasta monitorada: lista ZIP/XML de uma pasta escolhida pelo usuário (por
 * exemplo, a pasta de Downloads) para importar os arquivos baixados do portal.
 * Os arquivos da pasta nunca são alterados, movidos ou apagados.
 */
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs, existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Armazenamento } from '../db/armazenamento.js';

export interface ConfigPasta {
  caminho?: string;
  ativo: boolean;
  autoImportar: boolean;
  ativadoEm?: string;
}

export interface ArquivoPasta {
  nome: string;
  tamanho: number;
  modificadoEm: string;
  jaImportado: boolean;
  importacaoId?: number;
}

const cacheSha = new Map<string, { size: number; mtimeMs: number; sha: string }>();
const emImportacao = new Set<string>();

function normalizarParaComparacao(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function dentroDe(filho: string, pai: string): boolean {
  const rel = path.relative(normalizarParaComparacao(pai), normalizarParaComparacao(filho));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function sha256Stream(caminho: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(caminho);
    s.on('data', (chunk) => h.update(chunk));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

export function lerConfigPasta(arm: Armazenamento): ConfigPasta {
  return arm.obterConfig<ConfigPasta>('pasta_monitorada', { ativo: false, autoImportar: false });
}

export function salvarConfigPasta(arm: Armazenamento, c: Partial<ConfigPasta>): ConfigPasta {
  const atual = lerConfigPasta(arm);
  const novo: ConfigPasta = { ...atual };
  if (c.caminho !== undefined) {
    const bruto = String(c.caminho).trim();
    // Sem isto, um caminho vazio ou relativo apontaria para a pasta do próprio programa.
    if (!bruto || !path.isAbsolute(bruto)) throw new Error('Informe o caminho completo da pasta.');
    if (/^(\\\\|\/\/)/.test(bruto)) throw new Error('Caminhos de rede (UNC) não são permitidos.');
    const p = path.resolve(bruto);
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new Error('A pasta informada não existe.');
    const realPasta = realpathSync(p);
    const realDados = realpathSync(arm.dir);
    if (dentroDe(realPasta, realDados)) {
      throw new Error('Escolha uma pasta fora do diretório de dados do sistema.');
    }
    novo.caminho = realPasta;
    // Numa pasta nova, só os arquivos que chegarem a partir de agora entram sozinhos.
    if (realPasta !== atual.caminho) novo.ativadoEm = new Date().toISOString();
  }
  if (c.ativo !== undefined) {
    novo.ativo = !!c.ativo;
    if (novo.ativo && !atual.ativo) novo.ativadoEm = new Date().toISOString();
  }
  if (c.autoImportar !== undefined) {
    novo.autoImportar = !!c.autoImportar;
    if (novo.autoImportar && !atual.autoImportar) novo.ativadoEm = new Date().toISOString();
  }
  if (novo.ativo && !novo.caminho) throw new Error('Informe a pasta antes de ativar.');
  arm.salvarConfig('pasta_monitorada', novo);
  return novo;
}

export async function listarPasta(arm: Armazenamento, maxBytes: number): Promise<ArquivoPasta[]> {
  const cfg = lerConfigPasta(arm);
  if (!cfg.caminho || !existsSync(cfg.caminho)) return [];
  let realDir: string;
  try {
    realDir = await fs.realpath(cfg.caminho);
  } catch {
    return [];
  }
  const realDados = realpathSync(arm.dir);
  if (dentroDe(realDir, realDados)) return [];
  const entradas = await fs.readdir(realDir, { withFileTypes: true });
  const r: ArquivoPasta[] = [];
  const porSha = arm.db.prepare('SELECT id FROM importacoes WHERE sha256 = ? ORDER BY id LIMIT 1');
  for (const e of entradas) {
    if (!e.isFile() || e.isSymbolicLink() || !/\.(zip|xml)$/i.test(e.name)) continue;
    const p = path.join(realDir, e.name);
    try {
      const st = await fs.lstat(p);
      if (!st.isFile() || st.isSymbolicLink() || st.size > maxBytes) continue;
      const realArq = await fs.realpath(p);
      if (!dentroDe(realArq, realDir)) continue;
      const cached = cacheSha.get(realArq);
      let sha: string;
      if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs) {
        sha = cached.sha;
      } else {
        sha = await sha256Stream(realArq);
        if (cacheSha.size > 2000) cacheSha.clear();
        cacheSha.set(realArq, { size: st.size, mtimeMs: st.mtimeMs, sha });
      }
      const imp = porSha.get(sha) as { id: number } | undefined;
      r.push({ nome: e.name, tamanho: st.size, modificadoEm: st.mtime.toISOString(), jaImportado: !!imp, importacaoId: imp?.id });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') continue;
      throw err;
    }
  }
  return r.sort((a, b) => b.modificadoEm.localeCompare(a.modificadoEm)).slice(0, 300);
}

export async function lerArquivoDaPasta(arm: Armazenamento, nome: string, maxBytes: number): Promise<Buffer> {
  const cfg = lerConfigPasta(arm);
  if (!cfg.caminho) throw new Error('Pasta não configurada.');
  if (nome !== path.basename(nome) || !/\.(zip|xml)$/i.test(nome)) throw new Error('Nome de arquivo inválido.');
  const realDir = await fs.realpath(cfg.caminho);
  const realDados = realpathSync(arm.dir);
  if (dentroDe(realDir, realDados)) throw new Error('Pasta monitorada inválida.');
  const p = path.join(realDir, nome);
  const st = await fs.lstat(p);
  if (!st.isFile() || st.isSymbolicLink()) throw new Error('Arquivo inválido ou link simbólico não permitido.');
  const realArq = await fs.realpath(p);
  if (
    !dentroDe(realArq, realDir) ||
    normalizarParaComparacao(path.dirname(realArq)) !== normalizarParaComparacao(realDir)
  ) {
    throw new Error('Arquivo fora da pasta monitorada.');
  }
  if (st.size > maxBytes) throw new Error('Arquivo excede o tamanho máximo permitido.');
  return fs.readFile(realArq);
}

export async function comLockArquivoPasta<T>(
  arm: Armazenamento,
  nome: string,
  fn: () => Promise<T>,
): Promise<{ executado: true; resultado: T } | { executado: false }> {
  const cfg = lerConfigPasta(arm);
  const chave = `${normalizarParaComparacao(cfg.caminho ?? '')}|${normalizarParaComparacao(nome)}`;
  if (emImportacao.has(chave)) return { executado: false };
  emImportacao.add(chave);
  try {
    return { executado: true, resultado: await fn() };
  } finally {
    emImportacao.delete(chave);
  }
}
