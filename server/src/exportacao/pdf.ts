/**
 * Exportação em PDF (pdfmake com fontes padrão do PDF — nenhum recurso externo).
 * Valores calculados, complementados e ausentes recebem cores distintas e há
 * legenda ao final; a marca d'água "PRÉVIA" identifica o documento como
 * prévia para conferência profissional.
 */
import PdfPrinter from 'pdfmake';
import type { Bloco, Celula, Coluna, Documento, Formato } from '../compartilhado/tipos.js';
import { ehVal, textoCelula } from './formatar.js';

// Tipos estruturais mínimos da definição de documento do pdfmake.
type Content = Record<string, unknown> | string | Content[];
type TableCell = Record<string, unknown> | string;
type TDocumentDefinitions = Record<string, unknown>;

const fontes = {
  Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
};

const COR = {
  calculado: '#5b3fa6',
  complementado: '#8a5a00',
  ausente: '#b42318',
  xml: '#111827',
  borda: '#d2dfdd',
  faixa: '#f2f4f7',
  grupo: '#e1f2ef',
  titulo: '#0b5854',
};

const COLUNAS_ESTREITAS = new Set(['cod', 'mat', 'nat', 'nivel', 'categ', 'cpf', 'per', 'cr']);
const TIPOS_AUTO = new Set(['moeda', 'quantidade', 'numero', 'inteiro', 'data', 'percentual', 'competencia', 'cpf']);

function mascararCpfStr(cpf?: string, mascarar?: boolean): string {
  if (!cpf) return '';
  if (!mascarar) return cpf;
  const s = cpf.replace(/\D/g, '');
  return s.length === 11 ? `***.${s.slice(3, 6)}.${s.slice(6, 9)}-**` : cpf;
}

function validarLogoDataUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/.exec(url.trim());
  if (!m) return undefined;
  try {
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 8) return undefined;
    const ehPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const ehJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return ehPng || ehJpeg ? url.trim() : undefined;
  } catch {
    return undefined;
  }
}

function celulaPdf(c: Celula, tipo?: Formato, opts: { bold?: boolean; alinhar?: string } = {}): TableCell {
  const texto = textoCelula(c, tipo);
  const base: Record<string, unknown> = {
    text: texto,
    alignment: opts.alinhar === 'dir' ? 'right' : opts.alinhar === 'centro' ? 'center' : 'left',
    bold: opts.bold,
  };
  if (ehVal(c)) {
    if (c.o === 'ausente') Object.assign(base, { color: COR.ausente, italics: true });
    else if (c.o === 'calculado') base.color = COR.calculado;
    else if (c.o === 'complementado') base.color = COR.complementado;
  }
  return base as TableCell;
}

function camposPdf(b: Bloco): Content {
  const n = b.colunasCampos ?? 3;
  const linhas: TableCell[][] = [];
  const campos = b.campos ?? [];
  for (let i = 0; i < campos.length; i += n) {
    const lin: TableCell[] = [];
    for (let j = 0; j < n; j++) {
      const c = campos[i + j];
      lin.push(
        c
          ? { stack: [{ text: c.rotulo, fontSize: 6.5, color: '#475467' }, celulaPdf(c.val)], margin: [0, 1, 0, 1] }
          : { text: '' },
      );
    }
    linhas.push(lin);
  }
  return {
    table: { widths: Array(n).fill('*'), body: linhas },
    layout: { hLineWidth: () => 0.4, vLineWidth: () => 0, hLineColor: () => COR.borda, paddingLeft: () => 3, paddingRight: () => 3 },
    margin: [0, 2, 0, 6],
  };
}

function largurasTabela(colunas: Coluna[]): Array<number | string> {
  const temExplicita = colunas.some((c) => typeof c.largura === 'number' && c.largura > 0);
  if (temExplicita) {
    const soma = colunas.reduce((acc, c) => acc + (typeof c.largura === 'number' && c.largura > 0 ? c.largura : 0), 0);
    const todasTem = colunas.every((c) => typeof c.largura === 'number' && c.largura > 0);
    if (todasTem && soma > 0) {
      return colunas.map((c) => `${((c.largura! / soma) * 100).toFixed(1)}%`);
    }
    return colunas.map((c) =>
      typeof c.largura === 'number' && c.largura > 0
        ? c.largura
        : TIPOS_AUTO.has(c.tipo ?? '') || COLUNAS_ESTREITAS.has(c.id)
          ? 'auto'
          : '*',
    );
  }
  const widths = colunas.map((c) => (TIPOS_AUTO.has(c.tipo ?? '') || COLUNAS_ESTREITAS.has(c.id) ? 'auto' : '*'));
  if (!widths.includes('*') && widths.length > 0) widths[widths.length - 1] = '*';
  return widths;
}

function tabelaPdf(b: Bloco): Content {
  const t = b.tabela!;
  if (t.colunas.length > 12 && t.colunas.some(c => /^\d{4}-\d{2}$/.test(c.id))) {
    const fixas = t.colunas.filter(c => !/^\d{4}-\d{2}$/.test(c.id));
    const meses = t.colunas.filter(c => /^\d{4}-\d{2}$/.test(c.id));
    const secoes: Content[] = [];
    for (let i = 0; i < meses.length; i += 6) {
      const colunas = [...fixas.filter(c => c.id !== 'total'), ...meses.slice(i, i + 6)];
      if (i + 6 >= meses.length) colunas.push(...fixas.filter(c => c.id === 'total'));
      secoes.push(tabelaPdf({ ...b, tabela: { ...t, colunas } }));
    }
    return secoes;
  }
  const cab: TableCell[] = t.colunas.map((c) => ({
    text: c.rotulo,
    bold: true,
    fillColor: COR.titulo, color: '#ffffff',
    alignment: c.alinhar === 'dir' ? 'right' : c.alinhar === 'centro' ? 'center' : 'left',
  }));
  const corpo: TableCell[][] = t.linhas.map((l, indice) => {
    const destaque = l.tipo === 'total' || l.tipo === 'subtotal';
    if (l.tipo === 'grupo') {
      const texto = t.colunas
        .map((c) => textoCelula(l.c[c.id] ?? null))
        .filter((x) => x && x !== '—')
        .join(' — ');
      return [{ text: texto, bold: true, colSpan: t.colunas.length, fillColor: COR.grupo }, ...t.colunas.slice(1).map(() => ({ text: '' }))];
    }
    return t.colunas.map((c) => {
      const cel = l.c[c.id];
      const vazio = cel === undefined || (cel === null && destaque);
      const r = vazio ? { text: '' } : celulaPdf(cel ?? null, c.tipo, { bold: destaque, alinhar: c.alinhar });
      if (!destaque && indice % 2 === 1) (r as Record<string, unknown>).fillColor = '#f4f9f8';
      if (destaque) (r as Record<string, unknown>).fillColor = l.tipo === 'total' ? '#c9e6de' : '#f9fafb';
      return r;
    });
  });
  const widths = t.colunas.length === 11 && t.colunas[0].id === 'nome'
    ? ['20%', '10%', '8%', '8%', '8%', '8%', '6%', '10%', '7%', '7%', '8%']
    : largurasTabela(t.colunas);
  return {
    table: { headerRows: 1, widths, body: [cab, ...corpo], dontBreakRows: true },
    layout: {
      hLineWidth: () => 0.3,
      vLineWidth: () => 0.3,
      hLineColor: () => COR.borda,
      vLineColor: () => COR.borda,
      paddingLeft: () => 2,
      paddingRight: () => 2,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
    fontSize: t.colunas.length > 8 ? 7 : 8,
    margin: [0, 2, 0, 6],
  };
}

function assinaturasPdf(assinaturas: string[]): Content {
  const [declaracao, ...linhas] = assinaturas;
  return {
    unbreakable: true,
    stack: [
      { text: declaracao, fontSize: 7.5, margin: [0, 6, 0, 14] },
      {
        columns: linhas.map((l) => ({
          stack: [
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 170, y2: 0, lineWidth: 0.5 }] },
            { text: l, fontSize: 7, margin: [0, 2, 0, 0] },
          ],
        })),
        columnGap: 16,
        margin: [0, 8, 0, 4],
      },
    ],
  };
}

function conteudoBloco(b: Bloco): Content[] {
  const conteudo: Content[] = [];
  if (b.titulo) conteudo.push({ text: b.titulo, style: 'bloco' });
  if (b.subtitulo) conteudo.push({ text: b.subtitulo, fontSize: 7.5, color: '#475467' });
  if (b.campos?.length) conteudo.push(camposPdf(b));
  if (b.tabela) conteudo.push(tabelaPdf(b));
  for (const n of b.notas ?? []) conteudo.push({ text: n, fontSize: 6.8, italics: true, color: '#475467', margin: [0, 0, 0, 2] });
  if (b.assinaturas?.length) conteudo.push(assinaturasPdf(b.assinaturas));
  return conteudo;
}

function renderizarBlocosPdf(blocos: Bloco[]): Content[] {
  const out: Content[] = [];
  for (let i = 0; i < blocos.length; i++) {
    const b = blocos[i];
    const prox = blocos[i + 1];
    // Unifica bloco principal do holerite (recibo) com seu bloco consecutivo de totais/bases/assinaturas
    const unificarRecibo =
      b.destaque === 'recibo' &&
      prox &&
      !prox.titulo &&
      !prox.tabela &&
      !prox.quebraPagina &&
      !prox.destaque &&
      (!!prox.campos?.length || !!prox.assinaturas?.length);

    if (unificarRecibo) {
      const principal = conteudoBloco(b);
      const rodape = conteudoBloco(prox);
      const caixa: Record<string, unknown> = {
        table: {
          widths: ['*'],
          body: [[{ stack: [...principal, { stack: rodape, unbreakable: true }], margin: [4, 4, 4, 4] }]],
        },
        layout: { hLineWidth: () => 0.8, vLineWidth: () => 0.8, hLineColor: () => '#98a2b3', vLineColor: () => '#98a2b3' },
        margin: [0, 4, 0, 6],
      };
      if (b.quebraPagina) caixa.pageBreak = 'before';
      out.push(caixa);
      i++;
      continue;
    }

    const conteudo = conteudoBloco(b);
    const blocoOut: Content[] = [];
    if (b.destaque === 'recibo' || b.destaque === 'memoria') {
      blocoOut.push({
        table: { widths: ['*'], body: [[{ stack: conteudo, margin: [4, 4, 4, 4] }]] },
        layout: { hLineWidth: () => 0.8, vLineWidth: () => 0.8, hLineColor: () => '#98a2b3', vLineColor: () => '#98a2b3' },
        margin: [0, 4, 0, 6],
      });
    } else if (!b.tabela && b.assinaturas?.length) {
      blocoOut.push({ stack: conteudo, unbreakable: true });
    } else {
      blocoOut.push(...conteudo);
    }
    if (b.quebraPagina && blocoOut.length) (blocoOut[0] as Record<string, unknown>).pageBreak = 'before';
    out.push(...blocoOut);
  }
  return out;
}

function construirDefinicao(doc: Documento, logo?: string): TDocumentDefinitions {
  const paisagem = doc.orientacao === 'paisagem';
  const mascarar = !!doc.parametros.mascararCpf;

  const cabecalhoCampos: Content = {
    table: {
      widths: ['*', '*', '*', '*'],
      body: (() => {
        const lin: TableCell[][] = [];
        for (let i = 0; i < doc.cabecalho.length; i += 4) {
          lin.push(
            [0, 1, 2, 3].map((j) => {
              const c = doc.cabecalho[i + j];
              return c ? { stack: [{ text: c.rotulo, fontSize: 6.5, color: '#475467' }, celulaPdf(c.val, undefined, { bold: true })] } : { text: '' };
            }),
          );
        }
        return lin;
      })(),
    },
    layout: 'noBorders',
    margin: [0, 0, 0, 4],
  };

  const omitirPendencias = doc.tipo === 'eventos_ausentes' || doc.tipo === 'divergencias';
  const pend: Content[] = [];
  if (doc.pendencias.length && !omitirPendencias) {
    pend.push({ text: `Pendências (${doc.pendencias.length})`, style: 'bloco', pageBreak: 'before' });
    pend.push({
      table: {
        headerRows: 1,
        widths: ['auto', 'auto', 'auto', '*'],
        body: [
          ['Nível', 'Categoria', 'Trabalhador', 'Descrição'].map((t) => ({ text: t, bold: true, fillColor: COR.faixa })),
          ...doc.pendencias.map((p) => [p.nivel, p.categoria.replace(/_/g, ' '), p.nome || mascararCpfStr(p.cpf, mascarar), p.mensagem]),
        ],
      },
      fontSize: 7,
      layout: { hLineWidth: () => 0.3, vLineWidth: () => 0.3, hLineColor: () => COR.borda, vLineColor: () => COR.borda },
    });
  }

  const detalhesMarca: Content[] = [];
  if (doc.marca?.nome) detalhesMarca.push({ text: doc.marca.nome, bold: true, fontSize: 8 });
  if (doc.marca?.endereco) detalhesMarca.push({ text: doc.marca.endereco, fontSize: 6.2, color: '#475467' });
  const docContato = [doc.marca?.documento, doc.marca?.contato].filter(Boolean).join(' · ');
  if (docContato) detalhesMarca.push({ text: docContato, fontSize: 6.5, color: '#475467' });

  const margemTopo = doc.marca?.endereco ? 78 : 63;
  const periodo = doc.competencia?.length === 4 ? '13º / ' + doc.competencia : (doc.competencia ?? '').split('-').reverse().join('/');
  const contexto = [doc.empresa.nome.v ?? doc.empresa.documento.v, periodo].filter(Boolean).join('  ·  ');

  return {
    pageSize: 'A4',
    pageOrientation: paisagem ? 'landscape' : 'portrait',
    pageMargins: [28, margemTopo, 28, 40],
    info: { title: doc.titulo, creator: 'Folha eSocial Local', producer: 'Folha eSocial Local' },
    defaultStyle: { font: 'Helvetica', fontSize: 7.8 },
    watermark: { text: 'PRÉVIA', fontSize: 96, color: '#98a2b3', opacity: 0.08, bold: true },
    styles: {
      titulo: { fontSize: 13, bold: true, color: COR.titulo },
      bloco: { fontSize: 9, bold: true, color: COR.titulo, margin: [0, 8, 0, 4] },
    },
    header: (pagina: number, total: number) => ({
      margin: [28, 14, 28, 0],
      columns: [
        logo ? { image: logo, fit: [80, 26], width: 90 } : { text: '', width: 1 },
        { stack: [
          { text: String(doc.titulo).slice(0, 85), color: COR.titulo, fontSize: 10, bold: true },
          { text: contexto.slice(0, 95), fontSize: 8, color: '#334c4c', margin: [0, 2, 0, 2] },
          ...detalhesMarca,
        ], width: '*' },
        { text: `Página ${pagina} de ${total}`, alignment: 'right', fontSize: 7, color: '#475467', width: 90 },
      ],
    }),
    footer: () => ({
      margin: [28, 8, 28, 0],
      text: `PRÉVIA PARA CONFERÊNCIA PROFISSIONAL — não é documento oficial do eSocial · Gerado em ${new Date(doc.geradoEm).toLocaleString('pt-BR')} · Folha eSocial Local`,
      fontSize: 6.5,
      color: '#475467',
      alignment: 'center',
    }),
    content: [

      ...(doc.subtitulo ? [{ text: doc.subtitulo, fontSize: 8, color: '#475467' } as Content] : []),
      { canvas: [{ type: 'line', x1: 0, y1: 2, x2: paisagem ? 786 : 539, y2: 2, lineWidth: 1, lineColor: COR.titulo }], margin: [0, 2, 0, 4] },
      cabecalhoCampos,
      {
        table: {
          widths: ['*'],
          body: [[{ text: doc.aviso, fontSize: 7, bold: true, color: '#7a2e0e', fillColor: '#fef0c7', margin: [4, 3, 4, 3] }]],
        },
        layout: {
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
          hLineColor: () => '#f79009',
          vLineColor: () => '#f79009',
        },
        margin: [0, 0, 0, 6],
      },
      ...renderizarBlocosPdf(doc.blocos),
      ...pend,
      {
        table: {
          widths: ['*'],
          body: [
            [
              {
                fillColor: '#f9fafb',
                margin: [4, 3, 4, 3],
                fontSize: 6.6,
                text: [
                  { text: 'Legenda de origem: ', bold: true },
                  { text: '[XML] preto = XML importado · ', color: COR.xml },
                  { text: '[CALC] roxo = calculado pelo sistema (regra/versão na consulta) · ', color: COR.calculado },
                  { text: '[COMP] marrom = complementado pelo usuário · ', color: COR.complementado },
                  { text: '[AUSENTE] vermelho itálico ("ausente") = não encontrado · ', color: COR.ausente, italics: true },
                  { text: '"—" = não se aplica.' },
                ],
              },
            ],
          ],
        },
        layout: { hLineWidth: () => 0.4, vLineWidth: () => 0.4, hLineColor: () => COR.borda, vLineColor: () => COR.borda },
        margin: [0, 10, 0, 0],
      },
    ],
  };
}

function renderizarPdf(printer: PdfPrinter, def: TDocumentDefinitions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const pdf = printer.createPdfKitDocument(def as never);
      const partes: Buffer[] = [];
      pdf.on('data', (c: Buffer) => partes.push(c));
      pdf.on('end', () => resolve(Buffer.concat(partes)));
      pdf.on('error', reject);
      pdf.end();
    } catch (e) {
      reject(e);
    }
  });
}

// As fontes padrão do PDF só desenham o conjunto WinAnsi; fora dele saem caracteres trocados.
const TROCAS: Record<string, string> = { '−': '-', '≥': '>=', '≤': '<=', '≠': 'diferente de', '→': '->', '↔': '<->', '∕': '/', 'Σ': 'Soma de', 'Δ': 'dif.' };
const FORA_WINANSI = /[^\n\r\t\x20-\x7e\xa0-\xffŒœŠšŸŽžƒˆ˜–—‘’‚“”„†‡•…‰‹›€™]/gu;

export function textoParaPdf(s: string): string {
  return s.replace(FORA_WINANSI, (c) => TROCAS[c] ?? (c.normalize('NFD').replace(/[^\x20-\x7e]/g, '') || '?'));
}

export async function gerarPdf(original: Documento): Promise<Buffer> {
  const doc = JSON.parse(JSON.stringify(original), (_, v: unknown) => (typeof v === 'string' ? textoParaPdf(v) : v)) as Documento;
  const printer = new PdfPrinter(fontes);
  const logo = validarLogoDataUrl(doc.marca?.logoDataUrl);
  try {
    return await renderizarPdf(printer, construirDefinicao(doc, logo));
  } catch (e) {
    if (logo) {
      return renderizarPdf(printer, construirDefinicao(doc, undefined));
    }
    throw e;
  }
}
