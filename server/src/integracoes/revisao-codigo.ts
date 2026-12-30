import { readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { FerramentaIa } from './ia-provedores.js';

// A escolha é da pessoa no formulário. Nenhum caminho vem dos argumentos do modelo.
const modulos = new Map([
  ['painel', 'web/src/paginas/Painel.tsx'],
  ['chat', 'web/src/paginas/Copiloto.tsx'],
  ['relatorios', 'web/src/paginas/Relatorios.tsx'],
  ['folha', 'server/src/dominio/folha.ts'],
  ['calculos', 'server/src/calculo/regras.ts'],
  ['pdf', 'server/src/exportacao/pdf.ts'],
  ['excel', 'server/src/exportacao/xlsx.ts'],
  ['importacao', 'server/src/importacao/importador.ts'],
]);
const raiz = fileURLToPath(new URL('../../../', import.meta.url));

export function prepararRevisao(modulo: unknown) {
  const arquivo = typeof modulo === 'string' ? modulos.get(modulo) : undefined;
  if (!arquivo) return undefined;
  const ferramenta: FerramentaIa = {
    nome: 'consultar_codigo_selecionado',
    descricao: 'Consulte até 60 linhas de ' + arquivo + ' por vez. Use inicio (linha a partir de 1) ou busca literal. Para propor correções, cite o trecho real, mostre o código substituto e testes. Você não pode alterar arquivos.',
    parametros: { type: 'object', properties: { inicio: { type: 'integer' }, busca: { type: 'string' } } },
  };
  let disponiveis = 4;
  async function ler(args: Record<string, unknown>) {
    if (--disponiveis < 0) throw new Error('Limite de trechos desta mensagem atingido.');
    const destino = path.resolve(await realpath(raiz), arquivo!);
    if (await realpath(destino) !== destino) throw new Error('Arquivo redirecionado. Leitura recusada.');
    const linhas = (await readFile(destino, 'utf8')).split(/\r?\n/);
    const busca = typeof args.busca === 'string' ? args.busca.trim().slice(0, 96) : '';
    let pos = Number(args.inicio ?? 1) - 1;
    if (busca) {
      const i = linhas.findIndex(l => l.toLowerCase().includes(busca.toLowerCase()));
      if (i < 0) return {arquivo, encontrado: false};
      pos = Math.max(0, i - 6);
    }
    if (!Number.isSafeInteger(pos) || pos < 0 || pos >= linhas.length) throw new Error('Linha fora do arquivo.');
    const trecho = linhas.slice(pos, pos + 60).join('\n').slice(0, 7500);
    if (/-----BEGIN .*PRIVATE KEY|\bsk-[a-zA-Z0-9_-]{16,}|(?:password|secret|chaveApi|token)\s*[:=]\s*['"][^'"]{8,}/i.test(trecho)) {
      throw new Error('Trecho potencialmente sensível. Leitura recusada.');
    }
    return {arquivo, inicio:pos + 1, totalLinhas:linhas.length, trecho};
  }
  return {ferramenta, ler};
}
