// O Windows pode ter uma compilação de outro checkout com dist/ já existente.
// A assinatura independe do horário dos arquivos e inclui fontes removidas.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const marca = 'server/dist/versao-local.txt';
const assinatura = createHash('sha256');
function incluir(caminho) {
  assinatura.update(caminho).update('\0').update(readFileSync(caminho)).update('\0');
}
function percorrer(pasta) {
  for (const item of readdirSync(pasta, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
    const local = join(pasta, item.name);
    if (item.isDirectory()) percorrer(local);
    else if (item.isFile()) incluir(local);
  }
}
for (const dir of ['server/src','web/src','web/public']) percorrer(dir);
for (const arq of ['package.json','package-lock.json','web/package.json','server/package.json',
  'web/index.html','web/vite.config.ts','web/tsconfig.json','server/tsconfig.json']) {
  if (existsSync(arq)) incluir(arq);
}
const atual = assinatura.digest('hex');
if (process.argv.includes('--registrar')) writeFileSync(marca, atual);
else if (!existsSync(marca) || readFileSync(marca,'utf8') !== atual) process.exitCode = 1;
