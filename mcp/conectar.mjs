/**
 * Inclui (ou, com --remover, retira) o Folha eSocial na configuração do Claude para
 * computador. Só mexe na entrada "folha-esocial" e guarda uma cópia do arquivo antes.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NOME = 'folha-esocial';
const ARQUIVO = 'claude_desktop_config.json';
const remover = process.argv.includes('--remover');
const ponte = path.join(path.dirname(fileURLToPath(import.meta.url)), 'folha-mcp.mjs');

/** Pastas do Claude: a instalação comum e a da Microsoft Store, que lê de outro lugar. */
function pastas() {
  if (process.platform === 'darwin' && !process.env.APPDATA) return [path.join(os.homedir(), 'Library', 'Application Support', 'Claude')];
  if (process.platform !== 'win32' && !process.env.APPDATA) return [path.join(os.homedir(), '.config', 'Claude')];
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const pacotes = path.join(local, 'Packages');
  const loja = existsSync(pacotes)
    ? readdirSync(pacotes).filter((p) => /^Claude_/i.test(p)).map((p) => path.join(pacotes, p, 'LocalCache', 'Roaming', 'Claude'))
    : [];
  return [path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Claude'), ...loja];
}

const alvos = pastas().filter((p, i) => existsSync(p) || (i > 0 && existsSync(path.resolve(p, '..', '..', '..'))));
if (!alvos.length) {
  console.log('Não encontrei o Claude neste computador. Instale e abra o Claude uma vez, depois execute de novo.');
  console.log('Para outro programa de IA, copie a configuração em Copiloto > Outra IA.');
  process.exit(1);
}

let falhas = 0;
for (const pasta of alvos) {
  const arquivo = path.join(pasta, ARQUIVO);
  try {
    let cfg = {};
    const havia = existsSync(arquivo);
    if (havia) {
      const texto = readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '');
      cfg = texto.trim() ? JSON.parse(texto) : {};
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new SyntaxError('formato');
    }
    const servidores = { ...(cfg.mcpServers ?? {}) };
    if (remover) {
      if (!(NOME in servidores)) continue;
      delete servidores[NOME];
    } else {
      const porta = process.env.FOLHA_PORTA?.trim();
      servidores[NOME] = { command: process.execPath, args: [ponte], ...(porta ? { env: { FOLHA_PORTA: porta } } : {}) };
    }
    mkdirSync(pasta, { recursive: true });
    if (havia) copyFileSync(arquivo, `${arquivo}.antes-do-folha`);
    // Grava ao lado e troca de uma vez: queda de energia não deixa o arquivo pela metade.
    writeFileSync(`${arquivo}.novo`, JSON.stringify({ ...cfg, mcpServers: servidores }, null, 2));
    renameSync(`${arquivo}.novo`, arquivo);
    console.log(`${remover ? 'Retirado de' : 'Configurado em'}: ${arquivo}`);
  } catch (e) {
    falhas++;
    console.log(e instanceof SyntaxError
      ? `Não alterei ${arquivo}: o arquivo já estava com erro de formato.`
      : `Não consegui gravar em ${arquivo}. Feche o Claude e tente de novo.`);
  }
}
if (falhas === alvos.length) process.exit(1);
console.log(remover
  ? 'Pronto. Abra o Claude de novo.'
  : 'Pronto. Agora: 1) deixe o Folha eSocial aberto; 2) ligue a consulta em Copiloto > Outra IA; 3) abra o Claude.');
