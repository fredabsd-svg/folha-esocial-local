import { createHash } from 'node:crypto';
import yazl from 'yazl';
import { TABELAS_PADRAO, type ConjuntoTabelas, Tabelas } from '../calculo/tabelas.js';
import type { Documento, Marca } from '../compartilhado/tipos.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { gerarCsv } from '../exportacao/csv.js';
import { nomeArquivo } from '../exportacao/formatar.js';
import { gerarPdf } from '../exportacao/pdf.js';
import { gerarXlsx } from '../exportacao/xlsx.js';
import { aplicarModelo, criarContexto, ErroParametro, type ModeloRelatorio, type Parametros } from '../relatorios/base.js';
import { obterRelatorio } from '../relatorios/registro.js';

export function tabelasEfetivas(arm: Armazenamento): Tabelas {
  return new Tabelas(arm.obterConfig<ConjuntoTabelas>('tabelas_personalizadas', TABELAS_PADRAO));
}

export function marca(arm: Armazenamento): Marca | undefined {
  return arm.obterConfig<Marca | undefined>('marca', undefined);
}

export function modelo(arm: Armazenamento, tipo: string): ModeloRelatorio | undefined {
  return arm.obterConfig<ModeloRelatorio | undefined>(`modelo:${tipo}`, undefined);
}

const PADRAO_PARAM = /^[\p{L}\p{M}\p{N}_:./\- '’]*$/u;

export function normalizarParametros(bruto: Record<string, unknown>): Parametros {
  const p: Parametros = { empresa: '' };
  for (const [k, v] of Object.entries(bruto ?? {})) {
    if (typeof v === 'boolean') p[k] = v;
    else if (typeof v === 'string') {
      const s = v.trim().slice(0, 120);
      if (!PADRAO_PARAM.test(s)) throw new ErroParametro(`Parâmetro inválido: ${k}`);
      p[k] = s;
    }
  }
  if (!p.empresa || !/^[12]:[0-9A-Z]{8,14}$/.test(p.empresa)) throw new ErroParametro('Selecione a empresa.');
  for (const c of ['competencia', 'competenciaBase', 'perIni', 'perFim'] as const) {
    const v = p[c];
    if (v && !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(v)) throw new ErroParametro(`${c} deve estar no formato AAAA-MM`);
  }
  if (p.perIni?.length === 4 || p.perFim?.length === 4) throw new ErroParametro('Selecione mês e ano para o intervalo.');
  if (p.competencia) {
    const indicador = p.competencia.length === 4 ? '2' : '1';
    if (p.indApuracao && p.indApuracao !== indicador) throw new ErroParametro('Apuração incompatível com a competência. Use somente o ano no 13º.');
    p.indApuracao = indicador;
    if (p.competenciaBase && p.competenciaBase.length !== p.competencia.length) throw new ErroParametro('Escolha duas competências do mesmo tipo.');
  }
  if (p.perIni && p.perFim && p.perIni > p.perFim) throw new ErroParametro('Período inicial posterior ao final.');
  return p;
}

export function gerarDocumento(arm: Armazenamento, tipo: string, bruto: Record<string, unknown>): Documento {
  const def = obterRelatorio(tipo);
  if (!def) throw new ErroParametro('Relatório desconhecido.');
  const p = normalizarParametros(bruto);
  if (p.indApuracao === '2' && !def.parametros.some(x => x.id === 'indApuracao')) {
    throw new ErroParametro('Este relatório exige uma competência mensal.');
  }
  const mod = modelo(arm, tipo);
  const cx = criarContexto(arm.db, tabelasEfetivas(arm), p, marca(arm), mod);
  return aplicarModelo(def.gerar(cx), mod);
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};

export async function exportarDocumento(arm: Armazenamento, tipo: string, bruto: Record<string, unknown>, formato: string) {
  if (!Object.hasOwn(MIME, formato)) throw new ErroParametro('Formato inválido.');
  const doc = gerarDocumento(arm, tipo, bruto);
  const buf = formato === 'pdf' ? await gerarPdf(doc) : formato === 'xlsx' ? await gerarXlsx(doc) : gerarCsv(doc);
  const nome = nomeArquivo(tipo, doc.empresa.chave, doc.competencia ?? (doc.parametros.perIni as string | undefined), formato);
  const id = Number(
    arm.db
      .prepare(
        `INSERT INTO relatorios_gerados (tipo, titulo, formato, emp_chave, competencia, parametros_json, gerado_em, tamanho, sha256, qtd_pendencias, nome_arquivo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tipo,
        doc.titulo,
        formato,
        doc.empresa.chave,
        doc.competencia ?? null,
        JSON.stringify(doc.parametros),
        doc.geradoEm,
        buf.length,
        createHash('sha256').update(buf).digest('hex'),
        doc.pendencias.length,
        nome,
      ).lastInsertRowid,
  );
  try {
    await arm.salvarRelatorio(id, buf);
  } catch (e) {
    // sem o arquivo, o item do histórico não abriria
    arm.db.prepare('DELETE FROM relatorios_gerados WHERE id = ?').run(id);
    throw e;
  }
  return { id, buf, nome, mime: MIME[formato] };
}

function sanitizarNomeZip(s: string): string {
  return (
    s
      .replace(/\.\./g, '')
      .replace(/[\\/]+/g, '_')
      .replace(/[^0-9A-Za-z._-]/g, '_')
      .replace(/^_+|_+$/g, '') || 'relatorio'
  );
}

export async function exportarPacoteCompetencia(
  arm: Armazenamento,
  empChave: string,
  opcoes: {
    competencia: string;
    indApuracao?: '1' | '2';
    tipos: string[];
    formato: 'pdf' | 'xlsx' | 'ambos';
    mascararCpf?: boolean;
  },
): Promise<{ nome: string; buffer: Buffer; mime: string }> {
  if (!empChave || !/^[12]:[0-9A-Z]{8,14}$/.test(empChave)) throw new ErroParametro('Selecione a empresa.');
  if (!opcoes.competencia || !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(opcoes.competencia)) {
    throw new ErroParametro('Competência deve estar no formato AAAA-MM (ou AAAA para 13º).');
  }
  if (!['pdf', 'xlsx', 'ambos'].includes(opcoes.formato)) throw new ErroParametro('Formato de pacote inválido.');
  const tiposUnicos = [...new Set((opcoes.tipos ?? []).map((t) => String(t).trim()).filter(Boolean))];
  if (!tiposUnicos.length) throw new ErroParametro('Selecione ao menos um relatório para o pacote.');

  const formatos: Array<'pdf' | 'xlsx'> = opcoes.formato === 'ambos' ? ['pdf', 'xlsx'] : [opcoes.formato];
  const compMensal = opcoes.competencia.length === 4 ? `${opcoes.competencia}-12` : opcoes.competencia;

  const arquivos: Array<{ nome: string; buf: Buffer }> = [];
  for (const tipo of tiposUnicos) {
    const def = obterRelatorio(tipo);
    if (!def) throw new ErroParametro(`Relatório desconhecido: ${tipo}`);
    if (opcoes.competencia.length === 4 && !def.parametros.some(x => x.id === 'indApuracao')) {
      throw new ErroParametro('Relatório incompatível com apuração anual: ' + def.titulo);
    }
    const ehPeriodo = def.parametros.some((p) => p.tipo === 'periodo');
    const params: Record<string, unknown> = ehPeriodo
      ? { empresa: empChave, perIni: compMensal, perFim: compMensal, mascararCpf: !!opcoes.mascararCpf }
      : {
          empresa: empChave,
          competencia: opcoes.competencia,
          indApuracao: opcoes.indApuracao ?? (opcoes.competencia.length === 4 ? '2' : '1'),
          mascararCpf: !!opcoes.mascararCpf,
        };
    const doc = gerarDocumento(arm, tipo, params);
    for (const fmt of formatos) {
      const buf = fmt === 'pdf' ? await gerarPdf(doc) : await gerarXlsx(doc);
      const nomeInterno = sanitizarNomeZip(`${tipo}_${opcoes.competencia}.${fmt}`);
      arquivos.push({ nome: nomeInterno, buf });
    }
  }

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const partes: Buffer[] = [];
    zip.outputStream.on('data', (chunk: Buffer) => partes.push(chunk));
    zip.outputStream.on('end', () => resolve(Buffer.concat(partes)));
    zip.outputStream.on('error', reject);
    for (const arq of arquivos) {
      zip.addBuffer(arq.buf, arq.nome);
    }
    zip.end();
  });

  const nome = sanitizarNomeZip(`pacote-folha-${opcoes.competencia}.zip`);
  return { nome, buffer, mime: 'application/zip' };
}

export { MIME };
