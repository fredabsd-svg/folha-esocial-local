/**
 * Watcher em Tempo Real de Downloads/Pastas + Event Bus SSE + Notificação Nativa
 * Windows (WinRT Toast, opt-in) + Régua de Cobertura de 35 dias.
 *
 * Privacidade (LGPD):
 * - Desligado por padrão (`ativo: false`), 100% opt-in.
 * - Whitelist estrita em memória: qualquer arquivo que NÃO seja ZIP/XML do eSocial
 *   ou CSV do FGTS Digital é descartado imediatamente em memória, sem gravação,
 *   indexação ou registro de dados pessoais.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, type FSWatcher, promises as fs, realpathSync, statSync, watch } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { diasEntre, iso, somarDias, somarMeses } from '../calculo/regras.js';
import type { Config } from '../config.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { dtBr } from '../dominio/folha.js';
import { importarArquivo, type ResumoImportacao } from '../importacao/importador.js';
import { log } from '../util/log.js';
import { ehZip, lerZip, ZipRejeitadoError } from '../xml/zip.js';
import { type CandidatoTrabalhador, extrairCpfsDeArquivo } from './extrator-cpfs.js';

const execFileAsync = promisify(execFile);

// ------------------------------------------------------------------ SSE Event Bus

export interface EventoSse {
  tipo: string;
  dados: Record<string, unknown>;
  em: string;
}

const assinantesSse = new Set<(ev: EventoSse) => void>();

export function assinarSse(cb: (ev: EventoSse) => void): () => void {
  assinantesSse.add(cb);
  return () => {
    assinantesSse.delete(cb);
  };
}

export function emitirSse(tipo: string, dados: Record<string, unknown>): void {
  const ev: EventoSse = { tipo, dados, em: new Date().toISOString() };
  for (const cb of [...assinantesSse]) {
    try {
      cb(ev);
    } catch {
      /* cliente SSE desconectado não deve interromper os demais */
    }
  }
}

// ------------------------------------------------------------------ Auto-descoberta Downloads Windows

function expandirVariaveisWindows(valor: string): string {
  return valor.replace(/%([^%]+)%/g, (match, nome: string) => {
    const upper = nome.toUpperCase();
    if (upper === 'USERPROFILE') return os.homedir();
    const envVal = process.env[nome] ?? process.env[upper];
    return envVal ?? match;
  });
}

export async function descobrirPastaDownloads(): Promise<string> {
  const padrao = path.join(os.homedir(), 'Downloads');
  if (process.platform !== 'win32') return padrao;

  try {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const regExe = path.join(systemRoot, 'System32', 'reg.exe');
    const chave = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
    const guid = '{374DE290-123F-4565-9164-39C4925E467B}';

    const { stdout } = await execFileAsync(regExe, ['query', chave, '/v', guid], {
      timeout: 3000,
      windowsHide: true,
    });

    const linhas = stdout.split(/\r?\n/);
    for (const linha of linhas) {
      if (!linha.includes(guid)) continue;
      const m = /REG_(?:EXPAND_)?SZ\s+(.+)$/i.exec(linha.trim());
      if (m?.[1]) {
        const expandido = path.resolve(expandirVariaveisWindows(m[1].trim()));
        if (expandido && !/^(\\\\|\/\/)/.test(expandido) && existsSync(expandido)) {
          return expandido;
        }
      }
    }
  } catch {
    /* fallback seguro para ~/Downloads */
  }
  return padrao;
}

// ------------------------------------------------------------------ Notificação Nativa Windows (opt-in)

const SCRIPT_TOAST_PS = [
  'try {',
  '  $raw = [Console]::In.ReadToEnd();',
  '  if (-not $raw) { exit 0 }',
  '  $d = $raw | ConvertFrom-Json;',
  '  $t = [System.Security.SecurityElement]::Escape([string]$d.titulo);',
  '  $m = [System.Security.SecurityElement]::Escape([string]$d.mensagem);',
  '  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;',
  '  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null;',
  '  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument;',
  '  $xml.LoadXml("<toast><visual><binding template=`"ToastText02`"><text id=`"1`">$t</text><text id=`"2`">$m</text></binding></visual></toast>");',
  '  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml);',
  '  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("Folha eSocial Local").Show($toast);',
  '} catch {}',
].join(' ');

export function notificarWindows(titulo: string, mensagem: string): void {
  if (process.platform !== 'win32') return;
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;

  try {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const psExe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(
      psExe,
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', SCRIPT_TOAST_PS],
      {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
      },
    );
    child.on('error', () => {
      /* falha silenciosa sem GUI */
    });
    child.stdin.on('error', () => {
      /* ignora pipe fechado */
    });
    child.stdin.end(JSON.stringify({ titulo: titulo.slice(0, 140), mensagem: mensagem.slice(0, 300) }));
    child.unref();
  } catch {
    /* falha silenciosa */
  }
}

// ------------------------------------------------------------------ Configuração do Watcher

export interface ConfigWatcherRealtime {
  ativo: boolean;
  monitorarDownloads: boolean;
  pastaExtra?: string;
  notificarWindows: boolean;
  atualizadoEm?: string;
}

const CHAVE_CONFIG_WATCHER = 'watcher_realtime';

function normalizarParaComparacao(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function dentroDe(filho: string, pai: string): boolean {
  const rel = path.relative(normalizarParaComparacao(pai), normalizarParaComparacao(filho));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function validarDiretorioSeguro(arm: Armazenamento, bruto: string): string {
  const limpo = String(bruto).trim();
  if (/^(\\\\|\/\/)/.test(limpo)) {
    throw new Error('Caminhos de rede (UNC) não são permitidos.');
  }
  const resolvido = path.resolve(limpo);
  if (!existsSync(resolvido) || !statSync(resolvido).isDirectory()) {
    throw new Error('A pasta informada não existe ou não é um diretório.');
  }
  const realPasta = realpathSync(resolvido);
  const realDados = realpathSync(arm.dir);
  if (dentroDe(realPasta, realDados)) {
    throw new Error('Escolha uma pasta fora do diretório de dados do sistema.');
  }
  return realPasta;
}

export function obterConfigWatcher(arm: Armazenamento): ConfigWatcherRealtime {
  return arm.obterConfig<ConfigWatcherRealtime>(CHAVE_CONFIG_WATCHER, {
    ativo: false,
    monitorarDownloads: true,
    notificarWindows: false,
  });
}

export function salvarConfigWatcher(
  arm: Armazenamento,
  cfg: Partial<ConfigWatcherRealtime>,
): ConfigWatcherRealtime {
  const atual = obterConfigWatcher(arm);
  const novo: ConfigWatcherRealtime = { ...atual };

  if (cfg.ativo !== undefined) novo.ativo = !!cfg.ativo;
  if (cfg.monitorarDownloads !== undefined) novo.monitorarDownloads = !!cfg.monitorarDownloads;
  if (cfg.notificarWindows !== undefined) novo.notificarWindows = !!cfg.notificarWindows;

  if (cfg.pastaExtra !== undefined) {
    const bruto = String(cfg.pastaExtra ?? '').trim();
    if (!bruto) {
      delete novo.pastaExtra;
    } else {
      novo.pastaExtra = validarDiretorioSeguro(arm, bruto);
    }
  }

  novo.atualizadoEm = new Date().toISOString();
  arm.salvarConfig(CHAVE_CONFIG_WATCHER, novo);
  return novo;
}

// ------------------------------------------------------------------ Classe WatcherRealtime

export interface OpcoesWatcherRealtime {
  arm: Armazenamento;
  cfg: Pick<Config, 'limitesXml' | 'limitesZip' | 'maxUploadBytes'>;
  aoImportar?: (resumo: ResumoImportacao) => void | Promise<void>;
  aoDescobrirCpfs?: (dados: { arquivo: string; cpfs: CandidatoTrabalhador[]; nrRecibos: string[] }) => void | Promise<void>;
  /** Sobrescreve a pasta Downloads (útil em testes). */
  pastaDownloadsOverride?: string;
  /** Debounce/espera de estabilidade em ms (padrão 1500ms). */
  estabilidadeMs?: number;
}

export interface StatusWatcherRealtime {
  ativo: boolean;
  config: ConfigWatcherRealtime;
  monitorando: string[];
  arquivosProcessados: number;
  arquivosDescartadosPrivacidade: number;
  ultimoEventoEm?: string;
  erro?: string;
}

const EXT_TEMPORARIAS = /\.(crdownload|tmp|part|download|opdownload|partial)$/i;
const EXT_PERMITIDAS = /\.(zip|xml|csv)$/i;

function sha256(b: Buffer): string {
  return createHash('sha256').update(b).digest('hex');
}

function pareceEsocialXmlBuffer(buf: Buffer): boolean {
  const amostra = buf.subarray(0, Math.min(buf.length, 8192)).toString('latin1');
  return /<\s*(?:[a-z0-9_]+:)?eSocial\b/i.test(amostra) || /esocial\.gov\.br\/schema/i.test(amostra);
}

async function esperar(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export class WatcherRealtime {
  private readonly arm: Armazenamento;
  private readonly cfg: Pick<Config, 'limitesXml' | 'limitesZip' | 'maxUploadBytes'>;
  private readonly aoImportar?: (resumo: ResumoImportacao) => void | Promise<void>;
  private readonly aoDescobrirCpfs?: (dados: { arquivo: string; cpfs: CandidatoTrabalhador[]; nrRecibos: string[] }) => void | Promise<void>;
  private readonly pastaDownloadsOverride?: string;
  private readonly estabilidadeMs: number;

  private watchers: FSWatcher[] = [];
  private monitorando: string[] = [];
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private emProcessamento = new Set<string>();
  /** Arquivos que mudaram enquanto eram processados. */
  private repetir = new Set<string>();
  private adiamentos = new Map<string, number>();
  private inicializacao: Promise<void> = Promise.resolve();
  private csvProcessadosSha = new Set<string>();
  private arquivosProcessados = 0;
  private arquivosDescartadosPrivacidade = 0;
  private ultimoEventoEm?: string;
  private erro?: string;
  private ativoEmExecucao = false;

  constructor(opcoes: OpcoesWatcherRealtime) {
    this.arm = opcoes.arm;
    this.cfg = opcoes.cfg;
    this.aoImportar = opcoes.aoImportar;
    this.aoDescobrirCpfs = opcoes.aoDescobrirCpfs;
    this.pastaDownloadsOverride = opcoes.pastaDownloadsOverride;
    this.estabilidadeMs = opcoes.estabilidadeMs ?? 1500;
  }

  /** Chamadas simultâneas esperam a anterior, senão sobrariam observadores abertos. */
  iniciar(): Promise<void> {
    const proxima = this.inicializacao.then(() => this.abrirPastas());
    this.inicializacao = proxima.catch(() => undefined);
    return proxima;
  }

  private async abrirPastas(): Promise<void> {
    this.parar();
    this.erro = undefined;
    const cfgW = obterConfigWatcher(this.arm);
    if (!cfgW.ativo) return;

    const pastas: string[] = [];
    const vistas = new Set<string>();

    const adicionarPasta = (caminho: string | undefined) => {
      if (!caminho) return;
      try {
        const segura = validarDiretorioSeguro(this.arm, caminho);
        const chave = normalizarParaComparacao(segura);
        if (!vistas.has(chave)) {
          vistas.add(chave);
          pastas.push(segura);
        }
      } catch (err) {
        log.aviso('Pasta ignorada pelo watcher em tempo real', { motivo: (err as Error).message });
      }
    };

    if (cfgW.monitorarDownloads) {
      const dl = this.pastaDownloadsOverride ?? (await descobrirPastaDownloads());
      adicionarPasta(dl);
    }
    if (cfgW.pastaExtra) {
      adicionarPasta(cfgW.pastaExtra);
    }

    for (const dir of pastas) {
      try {
        const w = watch(dir, { persistent: false }, (_tipo, arquivo) => {
          if (!arquivo) return;
          const nome = String(arquivo);
          this.agendarArquivo(dir, nome);
        });
        w.on('error', (err) => {
          this.erro = err.message;
          log.aviso('Erro no watcher de diretório', { erro: err.message });
        });
        this.watchers.push(w);
        this.monitorando.push(dir);
      } catch (err) {
        this.erro = (err as Error).message;
        log.aviso('Falha ao iniciar monitoramento de pasta', { erro: this.erro });
      }
    }

    this.ativoEmExecucao = this.watchers.length > 0;
    if (this.ativoEmExecucao) {
      log.info('Watcher em tempo real iniciado', { pastas: this.monitorando.length });
    }
  }

  parar(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.repetir.clear();
    this.adiamentos.clear();
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        /* já fechado */
      }
    }
    this.watchers = [];
    this.monitorando = [];
    this.ativoEmExecucao = false;
  }

  async reconfigurar(): Promise<void> {
    this.parar();
    await this.iniciar();
  }

  status(): StatusWatcherRealtime {
    return {
      ativo: this.ativoEmExecucao,
      config: obterConfigWatcher(this.arm),
      monitorando: [...this.monitorando],
      arquivosProcessados: this.arquivosProcessados,
      arquivosDescartadosPrivacidade: this.arquivosDescartadosPrivacidade,
      ...(this.ultimoEventoEm ? { ultimoEventoEm: this.ultimoEventoEm } : {}),
      ...(this.erro ? { erro: this.erro } : {}),
    };
  }

  private agendarArquivo(dir: string, nome: string): void {
    const base = path.basename(nome);
    if (!base || base !== nome) return;
    if (base.startsWith('.')) return;
    if (EXT_TEMPORARIAS.test(base)) return;
    if (!EXT_PERMITIDAS.test(base)) return;

    const caminhoCompleto = path.join(dir, base);
    const chave = normalizarParaComparacao(caminhoCompleto);

    const timerAnterior = this.timers.get(chave);
    if (timerAnterior) clearTimeout(timerAnterior);

    const timer = setTimeout(() => {
      this.timers.delete(chave);
      void this.processarArquivo(dir, base, caminhoCompleto);
    }, this.estabilidadeMs);
    timer.unref?.();
    this.timers.set(chave, timer);
  }

  private async lerComEstabilidade(dir: string, caminhoCompleto: string): Promise<Buffer | null> {
    let tamanhoAnt = -1;
    let mtimeAnt = -1;

    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try {
        const st = await fs.lstat(caminhoCompleto);
        if (!st.isFile() || st.isSymbolicLink()) return null;
        if (st.size === 0 || st.size > this.cfg.maxUploadBytes) return null;

        const realArq = await fs.realpath(caminhoCompleto);
        const realDir = await fs.realpath(dir);
        if (!dentroDe(realArq, realDir)) return null;

        if (tamanhoAnt === st.size && mtimeAnt === st.mtimeMs) {
          return await fs.readFile(realArq);
        }
        tamanhoAnt = st.size;
        mtimeAnt = st.mtimeMs;
        await esperar(Math.min(400 * (tentativa + 1), this.estabilidadeMs));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return null;
        if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
          await esperar(400 * (tentativa + 1));
          continue;
        }
        return null;
      }
    }

    // Ainda está sendo gravado ou bloqueado: ler agora traria um arquivo cortado. Tenta depois.
    const vezes = (this.adiamentos.get(caminhoCompleto) ?? 0) + 1;
    this.adiamentos.set(caminhoCompleto, vezes);
    if (this.ativoEmExecucao && vezes <= 20) this.agendarArquivo(dir, path.basename(caminhoCompleto));
    return null;
  }

  /**
   * Classifica o arquivo em memória sob whitelist estrita de privacidade (LGPD).
   * Retorna `null` se não for ZIP/XML do eSocial nem CSV do FGTS Digital.
   */
  private async classificarWhitelistPrivacidade(
    nome: string,
    dados: Buffer,
  ): Promise<'esocial' | 'fgts_digital_csv' | null> {
    const ext = nome.toLowerCase().split('.').pop() ?? '';

    if (ext === 'zip' || ehZip(dados)) {
      if (!ehZip(dados)) return null;
      let temEsocial = false;
      let temFgtsCsv = false;
      try {
        for await (const item of lerZip(dados, this.cfg.limitesZip, ['xml', 'csv'])) {
          if (item.erro !== undefined) continue;
          const subExt = item.nome.toLowerCase().split('.').pop() ?? '';
          if (subExt === 'xml' && pareceEsocialXmlBuffer(item.dados)) {
            temEsocial = true;
            break;
          }
          if (subExt === 'csv') {
            const extCsv = await extrairCpfsDeArquivo(item.nome, item.dados);
            if (extCsv.formatoDetectado === 'fgts_digital_csv') {
              temFgtsCsv = true;
            }
          }
        }
      } catch (err) {
        if (err instanceof ZipRejeitadoError) return null;
        return null;
      }
      if (temEsocial) return 'esocial';
      if (temFgtsCsv) return 'fgts_digital_csv';
      return null;
    }

    if (ext === 'xml') {
      return pareceEsocialXmlBuffer(dados) ? 'esocial' : null;
    }

    if (ext === 'csv') {
      const extCsv = await extrairCpfsDeArquivo(nome, dados);
      return extCsv.formatoDetectado === 'fgts_digital_csv' ? 'fgts_digital_csv' : null;
    }

    return null;
  }

  private async processarArquivo(dir: string, nome: string, caminhoCompleto: string): Promise<void> {
    const chave = normalizarParaComparacao(caminhoCompleto);
    if (this.emProcessamento.has(chave)) {
      this.repetir.add(chave);
      return;
    }
    this.emProcessamento.add(chave);

    try {
      const dados = await this.lerComEstabilidade(dir, caminhoCompleto);
      if (!dados) return;
      this.adiamentos.delete(caminhoCompleto);

      const classificacao = await this.classificarWhitelistPrivacidade(nome, dados);
      if (!classificacao) {
        // Descartado imediatamente em memória — nunca salvo ou indexado (LGPD)
        this.arquivosDescartadosPrivacidade++;
        return;
      }

      const hash = sha256(dados);
      const cfgW = obterConfigWatcher(this.arm);

      if (classificacao === 'esocial') {
        const jaExiste = this.arm.db
          .prepare('SELECT id FROM importacoes WHERE sha256 = ? ORDER BY id LIMIT 1')
          .get(hash) as { id: number } | undefined;
        if (jaExiste) return;

        const resumo = await importarArquivo(this.arm, this.cfg, {
          nomeArquivo: nome,
          dados,
          origem: 'pasta_monitorada',
        });

        this.arquivosProcessados++;
        this.ultimoEventoEm = new Date().toISOString();

        emitirSse('importacao_auto', {
          importacaoId: resumo.importacaoId,
          nomeArquivo: resumo.nomeArquivo,
          novos: resumo.eventos.novos,
          empresas: resumo.empregadores,
        });

        if (this.aoImportar) {
          try {
            await this.aoImportar(resumo);
          } catch (err) {
            log.aviso('Hook aoImportar falhou no watcher', { erro: (err as Error).message });
          }
        }

        if (cfgW.notificarWindows && resumo.eventos.novos > 0) {
          notificarWindows(
            'Folha eSocial Local',
            `${resumo.eventos.novos} novo(s) evento(s) importado(s) automaticamente de ${resumo.nomeArquivo}.`,
          );
        }
        return;
      }

      if (classificacao === 'fgts_digital_csv') {
        if (this.csvProcessadosSha.has(hash)) return;
        if (this.csvProcessadosSha.size > 500) this.csvProcessadosSha.clear();
        this.csvProcessadosSha.add(hash);

        const ext = await extrairCpfsDeArquivo(nome, dados);
        this.arquivosProcessados++;
        this.ultimoEventoEm = new Date().toISOString();

        emitirSse('cpfs_descobertos', {
          arquivo: nome,
          qtdCpfs: ext.cpfs.length,
          qtdRecibos: ext.nrRecibos.length,
        });

        if (this.aoDescobrirCpfs) {
          try {
            await this.aoDescobrirCpfs({ arquivo: nome, cpfs: ext.cpfs, nrRecibos: ext.nrRecibos });
          } catch (err) {
            log.aviso('Hook aoDescobrirCpfs falhou no watcher', { erro: (err as Error).message });
          }
        }

        if (cfgW.notificarWindows && ext.cpfs.length > 0) {
          notificarWindows(
            'Folha eSocial Local',
            `${ext.cpfs.length} trabalhador(es) descoberto(s) no arquivo do FGTS Digital (${nome}).`,
          );
        }
      }
    } catch (err) {
      log.aviso('Falha ao processar arquivo no watcher em tempo real', { erro: (err as Error).message });
    } finally {
      this.emProcessamento.delete(chave);
      if (this.repetir.delete(chave)) await this.processarArquivo(dir, nome, caminhoCompleto);
    }
  }
}

// ------------------------------------------------------------------ Régua de Cobertura de 35 dias

export interface BlocoRegua35Dias {
  inicio: string;
  fim: string;
  inicioBr: string;
  fimBr: string;
  competenciaRef: string;
  eventosNoBloco: number;
  coberto: boolean;
}

export interface ResultadoRegua35Dias {
  empresa: string;
  meses: number;
  totalBlocos: number;
  blocosCobertos: number;
  blocosFaltantes: number;
  percentualCobertura: number;
  blocos: BlocoRegua35Dias[];
}

function extrairDataEvento(row: {
  evento_id: string;
  per_apur: string | null;
  data_ref: string | null;
  dh_processamento: string | null;
  dh_recepcao: string | null;
}): string | null {
  for (const cand of [row.dh_processamento, row.dh_recepcao, row.data_ref]) {
    if (cand && /^\d{4}-\d{2}-\d{2}/.test(cand)) return cand.slice(0, 10);
  }
  const mId = /^ID\d{15}(\d{4})(\d{2})(\d{2})/.exec(row.evento_id);
  if (mId) {
    const ano = Number(mId[1]);
    const mes = Number(mId[2]);
    const dia = Number(mId[3]);
    if (ano >= 2015 && ano <= 2099 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31) {
      return `${mId[1]}-${mId[2]}-${mId[3]}`;
    }
  }
  if (row.per_apur && /^\d{4}-\d{2}$/.test(row.per_apur)) {
    return `${row.per_apur}-15`;
  }
  return null;
}

export function calcularRegua35Dias(
  arm: Armazenamento,
  empChave: string,
  meses = 12,
): ResultadoRegua35Dias {
  const mesesSeguro = Number.isFinite(meses) ? Math.max(1, Math.min(60, Math.floor(meses))) : 12;
  const hoje = iso(new Date());
  const inicioJanela = somarMeses(hoje, -mesesSeguro);

  const rows = arm.db
    .prepare(
      `SELECT e.evento_id, e.per_apur, e.data_ref, r.dh_processamento, r.dh_recepcao
         FROM eventos e
         LEFT JOIN recibos r ON r.evento_id = e.evento_id
        WHERE e.emp_chave = ? AND e.situacao = 'ativo'`,
    )
    .all(empChave) as Array<{
    evento_id: string;
    per_apur: string | null;
    data_ref: string | null;
    dh_processamento: string | null;
    dh_recepcao: string | null;
  }>;

  const datasEventos: string[] = [];
  for (const r of rows) {
    const dt = extrairDataEvento(r);
    if (dt && dt >= inicioJanela && dt <= hoje) {
      datasEventos.push(dt);
    }
  }

  const blocos: BlocoRegua35Dias[] = [];
  let cursor = inicioJanela;

  while (cursor <= hoje) {
    // Bloco de até 35 dias corridos (inclusive: inicio + 34 dias)
    const fimCandidato = somarDias(cursor, 34);
    const fim = fimCandidato <= hoje ? fimCandidato : hoje;
    const meio = somarDias(cursor, Math.floor(diasEntre(cursor, fim) / 2));

    let eventosNoBloco = 0;
    for (const dt of datasEventos) {
      if (dt >= cursor && dt <= fim) eventosNoBloco++;
    }

    blocos.push({
      inicio: cursor,
      fim,
      inicioBr: dtBr(cursor),
      fimBr: dtBr(fim),
      competenciaRef: meio.slice(0, 7),
      eventosNoBloco,
      coberto: eventosNoBloco > 0,
    });

    cursor = somarDias(fim, 1);
  }

  const blocosCobertos = blocos.filter((b) => b.coberto).length;
  const totalBlocos = blocos.length;
  const blocosFaltantes = totalBlocos - blocosCobertos;
  const percentualCobertura = totalBlocos > 0 ? Math.round((blocosCobertos / totalBlocos) * 100) : 0;

  return {
    empresa: empChave,
    meses: mesesSeguro,
    totalBlocos,
    blocosCobertos,
    blocosFaltantes,
    percentualCobertura,
    blocos,
  };
}
