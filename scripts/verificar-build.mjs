// O Windows pode ter uma compilação de outro checkout com dist/ já existente.
// A assinatura independe do horário dos arquivos e inclui fontes removidas.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// --dependencias: sai com erro se o instalado não for o que o package-lock.json pede
// (atualização por cima de uma versão antiga) ou se o banco não carregar neste Node.
if (process.argv.includes('--dependencias')) {
  const pacotes = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages ?? {};
  for (const [local, info] of Object.entries(pacotes)) {
    if (!local.startsWith('node_modules/') || info.link || info.optional || info.devOptional || info.os || info.cpu) continue;
    const manifesto = join(local, 'package.json');
    if (!existsSync(manifesto) || JSON.parse(readFileSync(manifesto, 'utf8')).version !== info.version) {
      console.log(`Dependência desatualizada: ${local.slice('node_modules/'.length)}`);
      process.exit(1);
    }
  }
  if (pacotes['node_modules/better-sqlite3-multiple-ciphers']) {
    const exigir = createRequire(join(process.cwd(), 'package.json'));
    try {
      const Banco = exigir('better-sqlite3-multiple-ciphers');
      new Banco(':memory:').close();
    } catch {
      console.log('O componente do banco de dados precisa ser reinstalado para esta versão do Node.js.');
      process.exit(1);
    }
  }
  process.exit(0);
}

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
