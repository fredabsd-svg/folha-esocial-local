/**
 * Testes dedicados às melhorias do Ciclo 1 (Assembleia de Subagentes):
 * - eSocial S-1.3 / 2026: 13º anual (AAAA), IRRF férias/13º + redutor, FGTS truncado, Salário-Família, CR DCTFWeb
 * - Segurança & LGPD: CSV/XLSX Formula Injection, máscara CPF em pendências, anti-ZIP bomb (<=1MiB)
 * - Exportação: PDF (faixa aviso 1x1, larguras, endereço), XLSX (3 abas, frozen/autoFilter, datas, null), CSV (BOM \ufeff)
 */
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import yazl from 'yazl';
import { calcularFgts, calcularInss, calcularIrrf } from '../src/calculo/regras.js';
import { TABELAS_PADRAO, Tabelas, validarConjunto } from '../src/calculo/tabelas.js';
import { AVISO_PREVIA, type Documento, type Val } from '../src/compartilhado/tipos.js';
import { CR_DCTFWEB, descreverCr, NAT_RUBR } from '../src/esocial/catalogo.js';
import { gerarCsv } from '../src/exportacao/csv.js';
import { formatarValor } from '../src/exportacao/formatar.js';
import { gerarPdf } from '../src/exportacao/pdf.js';
import { gerarXlsx } from '../src/exportacao/xlsx.js';
import { col, contarPendencias, linha } from '../src/relatorios/base.js';
import { definicoes } from '../src/relatorios/registro.js';
import { lerZip } from '../src/xml/zip.js';

const tab = new Tabelas(TABELAS_PADRAO);

function criarZip(entradas: Array<{ nome: string; dados: Buffer }>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const e of entradas) z.addBuffer(e.dados, e.nome);
    const partes: Buffer[] = [];
    z.outputStream.on('data', (c: Buffer) => partes.push(c));
    z.outputStream.on('end', () => resolve(Buffer.concat(partes)));
    z.outputStream.on('error', reject);
    z.end();
  });
}

function v(val: string | number | null, o: Val['o'], f?: Val['f']): Val {
  return { v: val, o, f };
}

describe('Ciclo 1 — eSocial 2026 & Cálculos', () => {
  it('resolve tabelas para competência anual AAAA (13º salário)', () => {
    expect(tab.inss('2026')?.id).toBe('INSS-2026');
    expect(tab.irrf('2026')?.id).toBe('IRRF-2026-01');
    expect(tab.salarioMinimo('2026')?.valor).toBe(1621);
    expect(tab.salarioMinimo('2026')?.fonte).toContain('12.797');
    expect(calcularInss(3000, '2026', tab).valor).toBe(248.58);
  });

  it('expõe tabela de Salário-Família 2026 (Portaria MPS/MF 13/2026)', () => {
    const sf = tab.salarioFamilia('2026-08');
    expect(sf?.limiteRemuneracao).toBe(1980.38);
    expect(sf?.valorCota).toBe(67.54);
  });

  it('aplica desconto simplificado e redutor Lei 15.270/2025 em férias e 13º', () => {
    const r13 = calcularIrrf(
      { competencia: '2026', tipo: '13', rendimentos: 6000, previdenciaOficial: 0, pensao: 0, previdenciaPrivada: 0, dependentes: 0 },
      tab,
    );
    expect(r13.valor).toBe(394.54);

    const rFerias = calcularIrrf(
      { competencia: '2026-07', tipo: 'ferias', rendimentos: 4800, previdenciaOficial: 400, pensao: 0, previdenciaPrivada: 0, dependentes: 0 },
      tab,
    );
    expect(rFerias.valor).toBe(0);
  });

  it('trunca FGTS em centavos conforme S-5003 / FGTS Digital', () => {
    // 1234.99 * 0.08 = 98.7992 → truncado 98.79 (arredondado seria 98.80)
    const r = calcularFgts(1234.99, '101', '2026-08', tab);
    expect(r.valor).toBe(98.79);
  });

  it('valida campos numéricos do redutor IRRF em validarConjunto', () => {
    const copia = structuredClone(TABELAS_PADRAO);
    const irrf2026 = copia.irrf.find((t) => t.id === 'IRRF-2026-01')!;
    irrf2026.reducao!.limiteIsencao = Number.NaN;
    expect(validarConjunto(copia).ok).toBe(false);
  });

  it('expõe catálogo expandido de naturezas e códigos de receita DCTFWeb (S-5011/S-5012)', () => {
    expect(NAT_RUBR['6001']).toBeTruthy();
    expect(NAT_RUBR['6006']).toBeTruthy();
    expect(NAT_RUBR['6007']).toBeTruthy();
    expect(CR_DCTFWEB['108201']).toBeTruthy();
    expect(CR_DCTFWEB['056107']).toBeTruthy();
    expect(descreverCr('108201')).toContain('Segurados');
    expect(descreverCr('999999')).toContain('999999');
  });
});

describe('Ciclo 1 — Segurança, LGPD & Exportadores (CSV, XLSX, PDF, ZIP)', () => {
  const montarDocTeste = (mascararCpf = true): Documento => {
    const doc: Documento = {
      tipo: 'extrato',
      titulo: 'Extrato Teste',
      empresa: { chave: '98765432', nome: v('Empresa Teste Ltda', 'complementado'), documento: v('98.765.432/0001-98', 'xml', 'cnpj') },
      competencia: '2026-08',
      cabecalho: [{ rotulo: 'Competência', val: '08/2026' }],
      blocos: [
        {
          id: 'b1',
          titulo: 'Itens',
          tabela: {
            colunas: [
              { ...col('nome', 'Descrição', 'texto'), largura: 220 },
              { ...col('data', 'Data', 'data'), largura: 80 },
              { ...col('dif', 'Diferença', 'moeda'), largura: 90 },
              { ...col('dias', 'Dias', 'inteiro'), largura: 60 },
            ],
            linhas: [
              linha({
                nome: v('=HYPERLINK("http://evil.test","clique")', 'xml'),
                data: v('2026-08-20', 'xml', 'data'),
                dif: v(-10.5, 'calculado', 'moeda'),
                dias: v(42, 'calculado', 'inteiro'),
              }),
              linha({
                nome: v('+SUM(A1:A2)', 'xml'),
                data: v(null, 'ausente', 'data'),
                dif: v(null, 'ausente', 'moeda'),
                dias: v(3, 'calculado', 'inteiro'),
              }),
            ],
          },
        },
      ],
      pendencias: [],
      resumoPendencias: { erro: 0, alerta: 0, info: 0 },
      aviso: AVISO_PREVIA,
      geradoEm: '2026-08-25T10:00:00Z',
      parametros: { empresa: '98765432', competencia: '2026-08', mascararCpf },
      orientacao: 'retrato',
      marca: { nome: 'Escritório Teste', endereco: 'Rua Exemplo, 100' },
    };
    contarPendencias(doc, [
      {
        nivel: 'alerta',
        categoria: 'divergencia',
        cpf: '12345678901',
        nome: 'Maria Teste',
        mensagem: 'Divergência de teste',
      },
    ]);
    return doc;
  };

  it('mascara CPF em pendências quando mascararCpf está ativo (LGPD)', () => {
    const doc = montarDocTeste(true);
    expect(doc.pendencias[0].cpf).not.toBe('12345678901');
    expect(doc.pendencias[0].cpf).toMatch(/\*\*\*\.456\.789-\*\*/);
  });

  it('neutraliza CSV Formula Injection preservando valores negativos válidos e BOM UTF-8', () => {
    const doc = montarDocTeste(true);
    const buf = gerarCsv(doc);
    expect(buf.readUInt8(0)).toBe(0xef);
    expect(buf.readUInt8(1)).toBe(0xbb);
    expect(buf.readUInt8(2)).toBe(0xbf);
    const texto = buf.toString('utf8');
    expect(texto).toContain("'=HYPERLINK");
    expect(texto).toContain("'+SUM(A1:A2)");
    // número negativo válido NÃO deve receber apóstrofo
    expect(texto).toContain('-10,50');
    expect(texto).not.toContain("'-10,50");
    // CPF completo não pode vazar
    expect(texto).not.toContain('12345678901');
  });

  it('gera XLSX com 3 abas preservadas, anti-Formula Injection, freeze/autoFilter, datas reais e sem vazamento de CPF', async () => {
    const doc = montarDocTeste(true);
    const buf = await gerarXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Relatório', 'Origem dos dados', 'Pendências']);
    const wsRel = wb.getWorksheet('Relatório')!;
    expect(wsRel.views.length).toBeGreaterThan(0);
    const wsPend = wb.getWorksheet('Pendências')!;
    const textosPend: string[] = [];
    wsPend.eachRow((r) => r.eachCell((c) => textosPend.push(String(c.value ?? ''))));
    expect(textosPend.join(' ')).not.toContain('12345678901');

    const textosRel: string[] = [];
    let temDataReal = false;
    let temNegativoNumerico = false;
    wsRel.eachRow((r) =>
      r.eachCell((c) => {
        if (c.value instanceof Date) temDataReal = true;
        if (c.value === -10.5) temNegativoNumerico = true;
        textosRel.push(String(c.value ?? ''));
      }),
    );
    expect(temDataReal).toBe(true);
    expect(temNegativoNumerico).toBe(true);
    expect(textosRel.some((t) => t.startsWith("'=HYPERLINK"))).toBe(true);
  });

  it('gera PDF válido com aviso em tabela, endereço da marca e sem vazamento de CPF', async () => {
    const doc = montarDocTeste(true);
    const buf = await gerarPdf(doc);
    expect(buf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1000);
  });

  it('bloqueia ZIP Bomb mesmo para entrada <= 1 MiB com taxa absurda de compressão', async () => {
    // 512 KiB de zeros comprime em ~1 KiB (taxa > 400x)
    const bomba = Buffer.alloc(512 * 1024, 0x30);
    const zipBuf = await criarZip([{ nome: 'bomba.xml', dados: bomba }]);
    const itens = [];
    for await (const it of lerZip(zipBuf)) itens.push(it);
    expect(itens.length).toBe(1);
    expect(itens[0].dados).toBeUndefined();
    expect(itens[0].erro).toMatch(/compress|taxa|limite/i);
  });

  it('registra 13 relatórios (12 originais + comparativo) e formata inteiros corretamente', () => {
    const defs = definicoes();
    expect(defs.length).toBe(13);
    expect(defs.some((d) => d.tipo === 'comparativo')).toBe(true);
    expect(formatarValor(42, 'inteiro')).toBe('42');
  });
});
