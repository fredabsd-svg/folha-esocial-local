/**
 * Exportação em XLSX: aba do relatório, aba "Origem dos dados" (rastreabilidade
 * de cada valor) e aba "Pendências". Números são gravados como números e datas
 * válidas como Date com formato dd/mm/yyyy.
 */
import ExcelJS from 'exceljs';
import type { Celula, Documento, Formato } from '../compartilhado/tipos.js';
import { descreverOrigem, ehVal, numeroCelula, ROTULO_ORIGEM, textoCelula } from './formatar.js';

const FORMATO_NUM: Partial<Record<Formato, string>> = {
  moeda: '#,##0.00',
  numero: '#,##0.####',
  quantidade: '#,##0.##',
  inteiro: '0',
  percentual: '0.00%',
};

const FORMATOS_VAZIO_NULL = new Set<Formato>(['moeda', 'numero', 'quantidade', 'inteiro', 'percentual', 'data']);
const FORMULA_INICIAL = /^[\t\r\n ]*[=+\-@]/;

const BORDA_SUTIL: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD0D5DD' } },
  left: { style: 'thin', color: { argb: 'FFD0D5DD' } },
  bottom: { style: 'thin', color: { argb: 'FFD0D5DD' } },
  right: { style: 'thin', color: { argb: 'FFD0D5DD' } },
};

function sanitizarTexto(s: string): string {
  return FORMULA_INICIAL.test(s) ? `'${s}` : s;
}

function parseDataIso(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

function mascararCpfStr(cpf?: string, mascarar?: boolean): string {
  if (!cpf) return '';
  if (!mascarar) return cpf;
  const s = cpf.replace(/\D/g, '');
  return s.length === 11 ? `***.${s.slice(3, 6)}.${s.slice(6, 9)}-**` : cpf;
}

function ajustarLarguras(ws: ExcelJS.Worksheet, maxCols: number, limiteMax = 52) {
  for (let i = 1; i <= maxCols; i++) {
    const col = ws.getColumn(i);
    let maior = 10;
    col.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value;
      if (v === null || v === undefined) return;
      let len = 10;
      if (v instanceof Date) len = 12;
      else if (typeof v === 'number') len = 14;
      else if (typeof v === 'string') len = Math.min(limiteMax, v.length + 2);
      if (len > maior) maior = len;
    });
    col.width = Math.max(10, Math.min(limiteMax, maior));
  }
}

export async function gerarXlsx(doc: Documento): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Folha eSocial Local';
  wb.created = new Date(doc.geradoEm);
  const mascarar = !!doc.parametros.mascararCpf;

  const ws = wb.addWorksheet('Relatório', {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: doc.orientacao === 'paisagem' ? 'landscape' : 'portrait',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const origem = wb.addWorksheet('Origem dos dados', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  origem.columns = [
    { header: 'Bloco', key: 'bloco', width: 28 },
    { header: 'Linha', key: 'linha', width: 8 },
    { header: 'Campo / coluna', key: 'campo', width: 26 },
    { header: 'Valor', key: 'valor', width: 18 },
    { header: 'Origem', key: 'origem', width: 14 },
    { header: 'Evento', key: 'evento', width: 10 },
    { header: 'Id do evento', key: 'id', width: 38 },
    { header: 'Recibo', key: 'recibo', width: 24 },
    { header: 'Campo no XML', key: 'campoXml', width: 46 },
    { header: 'Arquivo', key: 'arquivo', width: 44 },
    { header: 'Regra / fórmula / observação', key: 'regra', width: 64 },
  ];
  origem.getRow(1).font = { bold: true };
  origem.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } };
  origem.autoFilter = { from: 'A1', to: 'K1' };

  let r = 1;
  const escrever = (valores: Array<string | number | null>, estilo?: Partial<ExcelJS.Style>) => {
    const row = ws.getRow(r++);
    valores.forEach((v, i) => {
      const cell = row.getCell(i + 1);
      cell.value = typeof v === 'string' ? sanitizarTexto(v) : v;
      if (estilo) Object.assign(cell, { style: { ...cell.style, ...estilo } });
      if (typeof v === 'string' && v.length > 48) {
        cell.alignment = { ...(cell.alignment ?? {}), wrapText: true };
      }
    });
    return row;
  };

  const registrarOrigem = (bloco: string, linhaNum: number, campo: string, c: Celula) => {
    if (!ehVal(c)) return;
    const row = origem.addRow({
      bloco: sanitizarTexto(bloco),
      linha: linhaNum,
      campo: sanitizarTexto(campo),
      valor: sanitizarTexto(textoCelula(c)),
      origem: ROTULO_ORIGEM[c.o],
      evento: c.x?.tipoEvento ?? '',
      id: c.x?.eventoId ?? '',
      recibo: c.x?.recibo ?? '',
      campoXml: c.x?.campo ?? '',
      arquivo: sanitizarTexto(c.x?.arquivo ?? ''),
      regra: sanitizarTexto(c.o === 'xml' ? '' : descreverOrigem(c)),
    });
    row.getCell(11).alignment = { wrapText: true };
  };

  const gravarCelula = (cell: ExcelJS.Cell, c: Celula, tipo?: Formato) => {
    const f = (ehVal(c) ? c.f : undefined) ?? tipo;
    if (c === null || c === undefined) {
      cell.value = f && FORMATOS_VAZIO_NULL.has(f) ? null : '—';
      return;
    }
    const n = numeroCelula(c);
    if (n !== null) {
      cell.value = n;
      if (f && FORMATO_NUM[f]) cell.numFmt = FORMATO_NUM[f]!;
    } else if (f === 'data') {
      const bruto = ehVal(c) ? (c.o !== 'ausente' && typeof c.v === 'string' ? c.v : null) : typeof c === 'string' ? c : null;
      const dt = bruto ? parseDataIso(bruto) : null;
      if (dt) {
        cell.value = dt;
        cell.numFmt = 'dd/mm/yyyy';
      } else {
        cell.value = sanitizarTexto(textoCelula(c, tipo));
      }
    } else {
      const txtVal = textoCelula(c, tipo);
      cell.value = sanitizarTexto(txtVal);
      if (txtVal.length > 40) cell.alignment = { ...(cell.alignment ?? {}), wrapText: true };
    }
    if (ehVal(c)) {
      if (c.o === 'ausente') cell.font = { italic: true, color: { argb: 'FFB42318' } };
      else if (c.o === 'calculado') cell.font = { color: { argb: 'FF5B3FA6' } };
      else if (c.o === 'complementado') cell.font = { color: { argb: 'FF8A5A00' } };
    }
  };

  escrever([doc.titulo], { font: { bold: true, size: 14, color: { argb: 'FF0B5854' } } });
  for (const c of doc.cabecalho) {
    const row = ws.getRow(r++);
    row.getCell(1).value = sanitizarTexto(c.rotulo);
    row.getCell(1).font = { bold: true };
    gravarCelula(row.getCell(2), c.val);
    registrarOrigem('Cabeçalho', row.number, c.rotulo, c.val);
  }
  const linhaAviso = escrever([doc.aviso], {
    font: { bold: true, color: { argb: 'FF7A2E0E' } },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF0C7' } },
  });
  const fimCabecalho = linhaAviso.number;
  r++;

  let maxCols = 4;
  let cabPrimeiraTabela = 0;
  let colsPrimeiraTabela = 0;
  let fimPrimeiraTabela = 0;

  doc.blocos.forEach((b, bi) => {
    const nomeBloco = b.titulo ?? `Bloco ${bi + 1}`;
    if (b.titulo) escrever([b.titulo], { font: { bold: true, size: 11, color: { argb: 'FF0B5854' } } });
    for (const c of b.campos ?? []) {
      const row = ws.getRow(r++);
      row.getCell(1).value = sanitizarTexto(c.rotulo);
      row.getCell(1).font = { bold: true, color: { argb: 'FF344054' } };
      gravarCelula(row.getCell(2), c.val);
      registrarOrigem(nomeBloco, row.number, c.rotulo, c.val);
    }
    if (b.tabela) {
      const t = b.tabela;
      maxCols = Math.max(maxCols, t.colunas.length);
      const cab = ws.getRow(r++);
      if (!cabPrimeiraTabela && t.colunas.length > 0) {
        cabPrimeiraTabela = cab.number;
        colsPrimeiraTabela = t.colunas.length;
        const total = t.linhas.findIndex(l => l.tipo === 'total');
        fimPrimeiraTabela = cab.number + (total < 0 ? t.linhas.length : total);
        ws.pageSetup.printTitlesRow = cab.number + ':' + cab.number;
      }
      cab.height = 30;
      t.colunas.forEach((c, i) => {
        const cell = cab.getCell(i + 1);
        cell.value = sanitizarTexto(c.rotulo);
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B5854' } };
        cell.alignment = { horizontal: c.alinhar === 'dir' ? 'right' : c.alinhar === 'centro' ? 'center' : 'left', wrapText: true };
        cell.border = BORDA_SUTIL;
      });
      for (const l of t.linhas) {
        const row = ws.getRow(r++);
        const destaque = l.tipo === 'total' || l.tipo === 'subtotal' || l.tipo === 'grupo';
        t.colunas.forEach((c, i) => {
          const cel = l.c[c.id];
          const cell = row.getCell(i + 1);
          cell.border = BORDA_SUTIL;
          if (l.tipo === 'grupo') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2F2ED' } };
          else if (l.tipo === 'total') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC9E6DE' } };
          else if (!destaque && row.number % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5FAF9' } };
          else if (l.tipo === 'subtotal') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF9FAFB' } };
          if (cel === undefined || (cel === null && destaque)) {
            cell.value = null;
            return;
          }
          gravarCelula(cell, cel ?? null, c.tipo);
          if (c.alinhar === 'dir') cell.alignment = { ...(cell.alignment ?? {}), horizontal: 'right' };
          else if (c.alinhar === 'centro') cell.alignment = { ...(cell.alignment ?? {}), horizontal: 'center' };
          if (destaque) cell.font = { ...(cell.font ?? {}), bold: true };
          registrarOrigem(nomeBloco, row.number, c.rotulo, cel ?? null);
        });
      }
    }
    for (const n of b.notas ?? []) escrever([n], { font: { italic: true, color: { argb: 'FF475467' } } });
    for (const a of b.assinaturas ?? []) escrever([a]);
    r++;
  });

  // Legenda de cores na aba Relatório
  const legendaRow = ws.getRow(r++);
  legendaRow.getCell(1).value = 'Legenda de origem:';
  legendaRow.getCell(1).font = { bold: true, size: 9, color: { argb: 'FF344054' } };
  legendaRow.getCell(2).value = 'Preto = XML importado';
  legendaRow.getCell(2).font = { size: 9, color: { argb: 'FF111827' } };
  legendaRow.getCell(3).value = 'Roxo = Calculado';
  legendaRow.getCell(3).font = { size: 9, color: { argb: 'FF5B3FA6' } };
  legendaRow.getCell(4).value = 'Marrom = Complementado · Vermelho itálico = Ausente';
  legendaRow.getCell(4).font = { size: 9, italic: true, color: { argb: 'FF8A5A00' } };

  ajustarLarguras(ws, maxCols, 52);
  ws.views = [{ showGridLines: false, state: 'frozen', ySplit: cabPrimeiraTabela <= 12 ? cabPrimeiraTabela || fimCabecalho : fimCabecalho }];
  if (cabPrimeiraTabela && colsPrimeiraTabela > 0) {
    ws.autoFilter = {
      from: { row: cabPrimeiraTabela, column: 1 },
      to: { row: fimPrimeiraTabela, column: colsPrimeiraTabela },
    };
  }

  const pend = wb.addWorksheet('Pendências', {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  pend.columns = [
    { header: 'Nível', key: 'nivel', width: 10 },
    { header: 'Categoria', key: 'categoria', width: 20 },
    { header: 'Trabalhador', key: 'trab', width: 32 },
    { header: 'CPF', key: 'cpf', width: 16 },
    { header: 'Competência', key: 'comp', width: 13 },
    { header: 'Descrição', key: 'msg', width: 80 },
  ];
  pend.getRow(1).font = { bold: true };
  pend.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } };
  pend.autoFilter = { from: 'A1', to: 'F1' };
  for (const p of doc.pendencias) {
    const row = pend.addRow({
      nivel: p.nivel,
      categoria: p.categoria,
      trab: sanitizarTexto(p.nome ?? ''),
      cpf: sanitizarTexto(mascararCpfStr(p.cpf, mascarar)),
      comp: p.competencia ?? '',
      msg: sanitizarTexto(p.mensagem),
    });
    row.getCell(6).alignment = { wrapText: true };
  }
  ajustarLarguras(pend, 6, 80);
  for (const aba of [origem, pend]) {
    aba.pageSetup.printTitlesRow = '1:1';
    aba.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B5854' } };
    aba.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    aba.getRow(1).height = 22;
    aba.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, aba.rowCount), column: aba.columnCount } };
  }
  for (const aba of [ws, origem, pend]) aba.headerFooter.oddFooter = '&LFolha eSocial Local&R&P / &N';
  ws.getRow(linhaAviso.number).height = 30;
  ws.mergeCells(linhaAviso.number, 1, linhaAviso.number, maxCols);
  ws.mergeCells(1, 1, 1, maxCols);
  // Modelos com várias tabelas independentes não devem repetir cabeçalhos incorretos.
  if (doc.blocos.filter(b => b.tabela).length > 1) delete ws.pageSetup.printTitlesRow;
  ws.getRow(1).height = 24;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
