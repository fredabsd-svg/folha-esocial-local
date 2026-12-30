import type { Documento } from '../compartilhado/tipos.js';
import { descreverOrigem, ehVal, formatarValor, ROTULO_ORIGEM, textoCelula } from './formatar.js';

const NUMERO_FORMATADO = /^\s*-?(\d{1,3}(\.\d{3})*|\d+)(,\d+)?%?\s*$/;
const FORMULA_INICIAL = /^[\t\r\n ]*[=+\-@]/;

function neutralizarCsv(s: string): string {
  if (!s || NUMERO_FORMATADO.test(s)) return s;
  return FORMULA_INICIAL.test(s) ? `'${s}` : s;
}

const esc = (s: string) => {
  const safe = neutralizarCsv(s);
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

function mascararCpfStr(cpf?: string, mascarar?: boolean): string {
  if (!cpf) return '';
  if (!mascarar) return cpf;
  const s = cpf.replace(/\D/g, '');
  return s.length === 11 ? `***.${s.slice(3, 6)}.${s.slice(6, 9)}-**` : cpf;
}

/**
 * CSV com separador ";" e vírgula decimal (padrão do Excel em pt-BR), UTF-8 com BOM.
 * Cada tabela do relatório é exportada com seu cabeçalho; cada coluna de valor
 * ganha uma coluna "(origem)" com a classificação XML/Calculado/Complementado/Ausente.
 */
export function gerarCsv(doc: Documento, comOrigem = true): Buffer {
  const linhas: string[] = [];
  const add = (cols: string[]) => linhas.push(cols.map(esc).join(';'));
  const mascarar = !!doc.parametros.mascararCpf;
  add([doc.titulo]);
  for (const c of doc.cabecalho) add([c.rotulo, textoCelula(c.val)]);
  add([doc.aviso]);
  linhas.push('');
  for (const b of doc.blocos) {
    if (b.titulo) add([b.titulo]);
    if (b.campos?.length) {
      add(['Campo', 'Valor', ...(comOrigem ? ['Origem', 'Detalhe da origem'] : [])]);
      for (const c of b.campos) {
        add([c.rotulo, textoCelula(c.val), ...(comOrigem ? (ehVal(c.val) ? [ROTULO_ORIGEM[c.val.o], descreverOrigem(c.val)] : ['', '']) : [])]);
      }
    }
    if (b.tabela) {
      const cab: string[] = [];
      for (const col of b.tabela.colunas) {
        cab.push(col.rotulo);
        if (comOrigem) cab.push(`${col.rotulo} (origem)`);
      }
      add(['Tipo de linha', ...cab]);
      for (const l of b.tabela.linhas) {
        const vals: string[] = [];
        for (const col of b.tabela.colunas) {
          const cel = l.c[col.id] ?? null;
          vals.push(cel === null && l.tipo && l.tipo !== 'dados' ? '' : textoCelula(cel, col.tipo));
          if (comOrigem) vals.push(ehVal(cel) ? ROTULO_ORIGEM[cel.o] : '');
        }
        add([l.tipo ?? 'dados', ...vals]);
      }
    }
    for (const n of b.notas ?? []) add([n]);
    linhas.push('');
  }
  const omitirPendencias = doc.tipo === 'eventos_ausentes' || doc.tipo === 'divergencias';
  if (doc.pendencias.length && !omitirPendencias) {
    add(['Pendências']);
    add(['Nível', 'Categoria', 'Trabalhador', 'Competência', 'Descrição']);
    for (const p of doc.pendencias) {
      add([p.nivel, p.categoria, p.nome || formatarValor(mascararCpfStr(p.cpf, mascarar), 'cpf'), p.competencia ?? '', p.mensagem]);
    }
  }
  return Buffer.concat([Buffer.from('\ufeff', 'utf8'), Buffer.from(linhas.join('\r\n'), 'utf8')]);
}
