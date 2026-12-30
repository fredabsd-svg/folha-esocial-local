/**
 * Inicialização do serviço local.
 *   npm start               → http://127.0.0.1:5178 (abre o navegador)
 *   FOLHA_PORTA=5200        → outra porta
 *   FOLHA_DADOS_DIR=...     → outro diretório de dados
 *   --sem-navegador         → não abre o navegador
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { criarApp, criarEstado } from './app.js';
import { executarRadarDiff } from './automacao/radar-diff.js';
import { WatcherRealtime } from './automacao/watcher-realtime.js';
import { carregarConfig } from './config.js';
import { importarArquivo } from './importacao/importador.js';
import { comLockArquivoPasta, lerArquivoDaPasta, lerConfigPasta, listarPasta } from './servicos/pasta.js';
import { tabelasEfetivas } from './servicos/relatorios.js';
import { log } from './util/log.js';
import { validarPendentes } from './xsd/validador.js';

function abrirNavegador(url: string) {
  const explorerWin = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  const [cmd, args] =
    process.platform === 'win32' ? [explorerWin, [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args as string[], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {
    /* o usuário pode abrir manualmente */
  }
}

async function principal() {
  const cfg = carregarConfig();
  const estado = await criarEstado(cfg);
  estado.watcher = new WatcherRealtime({
    arm: estado.arm,
    cfg,
    aoImportar: async (resumo) => {
      try {
        await validarPendentes(estado.arm);
      } catch (e) {
        log.aviso('Validação XSD pós-watcher não concluída', { erro: (e as Error).message.slice(0, 80) });
      }
      const tab = tabelasEfetivas(estado.arm);
      for (const empChave of resumo.empregadores) {
        try {
          executarRadarDiff(estado.arm, empChave, resumo.importacaoId, tab);
        } catch (e) {
          log.aviso('Radar Diff pós-watcher não concluído', { erro: (e as Error).message.slice(0, 80) });
        }
      }
    },
  });
  await estado.watcher.iniciar();

  const app = await criarApp(estado);
  await app.listen({ host: cfg.host, port: cfg.porta });
  const url = `http://127.0.0.1:${cfg.porta}`;
  log.info(`Folha eSocial Local em ${url} (acesso somente neste computador)`);
  log.info(`Dados locais em: ${estado.arm.dir}`);
  if (cfg.abrirNavegador && !cfg.dev) abrirNavegador(url);

  // Importação automática da pasta monitorada (somente se o usuário ativar)
  let ocupado = false;
  let encerrando = false;
  const timerPasta = setInterval(async () => {
    if (ocupado || encerrando) return;
    const c = lerConfigPasta(estado.arm);
    if (!c.ativo || !c.autoImportar || !c.caminho) return;
    ocupado = true;
    try {
      const arquivos = await listarPasta(estado.arm, cfg.maxUploadBytes);
      let importou = false;
      for (const a of arquivos) {
        if (encerrando) break;
        if (a.jaImportado || (c.ativadoEm && a.modificadoEm < c.ativadoEm)) continue;
        try {
          const exec = await comLockArquivoPasta(estado.arm, a.nome, async () => {
            const dados = await lerArquivoDaPasta(estado.arm, a.nome, cfg.maxUploadBytes);
            await importarArquivo(estado.arm, cfg, { nomeArquivo: a.nome, dados, origem: 'pasta_monitorada' });
          });
          if (exec.executado) importou = true;
        } catch (e) {
          // Um arquivo com problema não pode impedir a importação dos demais.
          log.aviso('Falha ao importar um arquivo da pasta monitorada', { erro: (e as Error).message.slice(0, 100) });
        }
      }
      if (importou && !encerrando) await validarPendentes(estado.arm);
    } catch (e) {
      log.aviso('Falha ao verificar a pasta monitorada', { erro: (e as Error).message.slice(0, 100) });
    } finally {
      ocupado = false;
    }
  }, 15_000);
  timerPasta.unref();

  const encerrar = async () => {
    if (encerrando) return;
    encerrando = true;
    clearInterval(timerPasta);
    try {
      estado.watcher?.parar();
    } catch {
      /* watcher já parado */
    }
    try {
      await app.close();
    } catch {
      /* servidor já fechado */
    }
    try {
      estado.arm.db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* banco já fechado */
    }
    estado.arm.fechar();
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}

principal().catch((e) => {
  const erro = e as NodeJS.ErrnoException;
  log.erro(
    erro.code === 'EADDRINUSE'
      ? 'Falha ao iniciar: a porta já está em uso. O sistema pode já estar aberto em outra janela; feche-a ou defina FOLHA_PORTA com outro número.'
      : `Falha ao iniciar: ${erro.message}`,
  );
  process.exit(1);
});
