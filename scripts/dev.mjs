// Modo de desenvolvimento: serviço local (tsx watch, porta 5178) + interface Vite (porta 5173).
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

const env = { ...process.env, FOLHA_DEV: '1', FOLHA_SEM_NAVEGADOR: '1' };

function iniciarWorkspace(ws) {
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    return spawn(comspec, ['/d', '/s', '/c', `npm run dev -w ${ws}`], { stdio: 'inherit', env });
  }
  return spawn('npm', ['run', 'dev', '-w', ws], { stdio: 'inherit', env });
}

const procs = [iniciarWorkspace('server'), iniciarWorkspace('web')];
console.log('\nInterface em desenvolvimento: http://127.0.0.1:5173 (API em http://127.0.0.1:5178)\n');

let encerrando = false;

function encerrarArvore(p) {
  if (!p.pid || p.exitCode !== null || p.killed) return;
  if (process.platform === 'win32') {
    try {
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      execFileSync(taskkill, ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      /* processo já encerrado */
    }
  } else {
    try {
      p.kill('SIGTERM');
    } catch {
      /* processo já encerrado */
    }
  }
}

function parar(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  for (const p of procs) encerrarArvore(p);
  process.exit(codigo);
}

for (const p of procs) {
  p.on('error', () => parar(1));
  p.on('exit', (code) => {
    if (!encerrando) parar(code ?? 1);
  });
}

process.on('SIGINT', () => parar(0));
process.on('SIGTERM', () => parar(0));
