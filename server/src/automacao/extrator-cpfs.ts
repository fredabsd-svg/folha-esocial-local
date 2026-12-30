/**
 * Extrator Universal de Onboarding (CPFs, recibos e CNPJs) para múltiplos
 * formatos contábeis, bancários, de ponto e governamentais.
 *
 * Tudo roda 100% em memória local (sem envio externo e sem gravação em disco).
 * Suporta: ZIP/XML do eSocial (inclusive S-2220 de clínicas SST), CSV do FGTS
 * Digital, DIRF.dec, CNAB 240, AFD Portaria MTP 671/2021, SEFIP.RE (aviso PIS),
 * Excel (.xlsx), PDF (FlateDecode puro em Node.js) e CSV/texto genérico.
 */
import ExcelJS from 'exceljs';
import zlib from 'node:zlib';
import { ctx, desc, lerXml, LIMITES_XML_PADRAO, txt } from '../xml/arvore.js';
import { ehZip, lerZip, LIMITES_ZIP_PADRAO, ZipRejeitadoError } from '../xml/zip.js';

export interface CandidatoTrabalhador {
  cpf: string;
  nome?: string;
  matricula?: string;
  admissao?: string;
  salario?: number;
  origemArquivo: string;
  confianca: 'alta' | 'media';
}

export type FormatoDetectadoExtracao =
  | 'esocial_zip'
  | 'esocial_xml'
  | 'fgts_digital_csv'
  | 'dirf_dec'
  | 'cnab240'
  | 'afd_671'
  | 'excel'
  | 'csv_texto'
  | 'pdf'
  | 'sefip_re'
  | 'desconhecido';

export interface ResultadoExtracaoCpfs {
  arquivo: string;
  formatoDetectado: FormatoDetectadoExtracao;
  cpfs: CandidatoTrabalhador[];
  nrRecibos: string[];
  cnpjsEncontrados: string[];
  ehEsocialImportavel: boolean;
  avisos: string[];
  pisSefip?: Array<{ pis: string; nome?: string; admissao?: string }>;
}

const REGEX_RECIBO_ESOCIAL = /\b\d\.\d\.\d{19}\b/g;
const REGEX_CONTADOR_ENTORNO =
  /\b(contador(?:a)?|crc(?:\/[a-z]{2})?|contabilidade|respons[aá]vel\s+t[eé]cnico|respons[aá]vel\s+legal|procurador(?:a)?|escrit[oó]rio\s+cont[aá]bil)\b/i;
const PALAVRAS_CABECALHO_NOME = new Set([
  'nome',
  'trabalhador',
  'funcionario',
  'funcionário',
  'empregado',
  'colaborador',
  'beneficiario',
  'beneficiário',
  'cpf',
  'matricula',
  'matrícula',
  'origem',
  'recibo',
  'fgts',
  'admissao',
  'admissão',
  'salario',
  'salário',
  'valor',
  'total',
  'subtotal',
  'empresa',
  'cnpj',
  'razao social',
  'razão social',
]);

/**
 * PIS, telefone, conta e afins também têm 11 dígitos e cerca de 1 em cada 100 passa na
 * validação de CPF. O rótulo (na linha ou no cabeçalho da coluna) diz o que o número é.
 */
const REGEX_ROTULO_NAO_CPF =
  /(?<![a-zà-ú])(pis|pasep|nit|nis|telefone|tel|fone|celular|cel|whats(?:app)?|conta|c\/c|ag[eê]ncia|cnh|renavam|t[ií]tulo(?: de eleitor)?|protocolo|boleto|pedido)\s*(?:\/\s*(?:pasep|nit|nis)\s*)?(?:n[º°o.]{0,2}\s*)?[.:#=-]?\s*(?:\+?55\s*)?$/i;
const REGEX_COLUNA_NAO_CPF =
  /^(?:(?:n|no|num|numero)(?: do)? )?(pis|pasep|nit|nis|telefone|tel|fone|celular|cel|whatsapp|conta|agencia|cnh|renavam|titulo|protocolo|boleto|pedido)\b/;

function ehColunaNaoCpf(cabecalho: string): boolean {
  const h = normalizarCabecalho(cabecalho);
  return !/\bcpf\b/.test(h) && REGEX_COLUNA_NAO_CPF.test(h);
}

// ------------------------------------------------------------------ Validações Mod-11

/** Valida CPF (11 dígitos, rejeita sequências repetidas e valida os 2 DVs Módulo 11). */
export function validarCpfMod11(cpf: string): boolean {
  const d = cpf.replace(/\D/g, '');
  if (d.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(d)) return false;

  let soma1 = 0;
  for (let i = 0; i < 9; i++) soma1 += (d.charCodeAt(i) - 48) * (10 - i);
  const r1 = (soma1 * 10) % 11;
  const dv1 = r1 === 10 ? 0 : r1;
  if (dv1 !== d.charCodeAt(9) - 48) return false;

  let soma2 = 0;
  for (let i = 0; i < 10; i++) soma2 += (d.charCodeAt(i) - 48) * (11 - i);
  const r2 = (soma2 * 10) % 11;
  const dv2 = r2 === 10 ? 0 : r2;
  return dv2 === d.charCodeAt(10) - 48;
}

function validarCnpjMod11(cnpj: string): boolean {
  const d = cnpj.replace(/\D/g, '');
  if (d.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(d)) return false;

  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, ...p1];
  let s1 = 0;
  for (let i = 0; i < 12; i++) s1 += (d.charCodeAt(i) - 48) * p1[i];
  const r1 = s1 % 11;
  const dv1 = r1 < 2 ? 0 : 11 - r1;
  if (dv1 !== d.charCodeAt(12) - 48) return false;

  let s2 = 0;
  for (let i = 0; i < 13; i++) s2 += (d.charCodeAt(i) - 48) * p2[i];
  const r2 = s2 % 11;
  const dv2 = r2 < 2 ? 0 : 11 - r2;
  return dv2 === d.charCodeAt(13) - 48;
}

// ------------------------------------------------------------------ Auxiliares de texto e normalização

function decodificarTexto(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function normalizarCabecalho(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function limparNome(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const limpo = raw
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—:;|/.,\d\s]+/, '')
    .replace(/[-–—:;|/.,\s]+$/, '')
    .trim();
  if (limpo.length < 3 || limpo.length > 120) return undefined;
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]{2}/.test(limpo)) return undefined;
  if (/^\d[\d.,/\-\s]*$/.test(limpo)) return undefined;
  if (PALAVRAS_CABECALHO_NOME.has(limpo.toLowerCase())) return undefined;
  if (PALAVRAS_CABECALHO_NOME.has(normalizarCabecalho(limpo))) return undefined;
  return limpo;
}

function normalizarData(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const ddmmaaaa = /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  if (ddmmaaaa) {
    const dd = Number(ddmmaaaa[1]);
    const mm = Number(ddmmaaaa[2]);
    const aaaa = Number(ddmmaaaa[3]);
    if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 && aaaa >= 1950 && aaaa <= 2100) {
      return `${ddmmaaaa[3]}-${ddmmaaaa[2]}-${ddmmaaaa[1]}`;
    }
  }
  return undefined;
}

function normalizarNumeroMoeda(raw: string | number | undefined): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  if (!raw) return undefined;
  const limpo = raw.replace(/[R$\s]/g, '').trim();
  if (!limpo) return undefined;
  // Formato brasileiro 1.234,56
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(limpo) || /^\d+,\d{1,2}$/.test(limpo)) {
    const n = Number(limpo.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  // Formato decimal 1234.56
  if (/^\d+(\.\d{1,2})?$/.test(limpo)) {
    const n = Number(limpo);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

function extrairRecibosDeTexto(texto: string, destino: Set<string>): void {
  REGEX_RECIBO_ESOCIAL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REGEX_RECIBO_ESOCIAL.exec(texto)) !== null) {
    destino.add(m[0]);
  }
}

function extrairCnpjsDeTexto(texto: string, destino: Set<string>): void {
  const fmt = /(?<![\d/])(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})(?!\d)/g;
  let m: RegExpExecArray | null;
  while ((m = fmt.exec(texto)) !== null) {
    const d = m[1].replace(/\D/g, '');
    if (validarCnpjMod11(d)) destino.add(d);
  }
  const iso14 = /(?<!\d)(\d{14})(?!\d)/g;
  while ((m = iso14.exec(texto)) !== null) {
    if (validarCnpjMod11(m[1])) destino.add(m[1]);
  }
}

function deduplicarCandidatos(lista: CandidatoTrabalhador[]): CandidatoTrabalhador[] {
  const mapa = new Map<string, CandidatoTrabalhador>();
  for (const item of lista) {
    const cpf = item.cpf.replace(/\D/g, '');
    if (!validarCpfMod11(cpf)) continue;
    const atual = mapa.get(cpf);
    if (!atual) {
      mapa.set(cpf, { ...item, cpf });
      continue;
    }
    const confianca = atual.confianca === 'alta' || item.confianca === 'alta' ? 'alta' : 'media';
    const nome = atual.nome ?? item.nome;
    const matricula = atual.matricula ?? item.matricula;
    const admissao = atual.admissao ?? item.admissao;
    const salario = atual.salario ?? item.salario;
    mapa.set(cpf, {
      ...atual,
      confianca,
      ...(nome ? { nome } : {}),
      ...(matricula ? { matricula } : {}),
      ...(admissao ? { admissao } : {}),
      ...(salario !== undefined ? { salario } : {}),
    });
  }
  return [...mapa.values()];
}

function extrairNomeNaMesmaLinha(linha: string, inicioMatch: number, fimMatch: number): string | undefined {
  const antes = linha.slice(Math.max(0, inicioMatch - 70), inicioMatch).trim();
  const depois = linha.slice(fimMatch, Math.min(linha.length, fimMatch + 70)).trim();

  // Tenta nome logo após o CPF (ex.: "123.456.789-01 - MARIA DA SILVA")
  const segDepois = depois.split(/[;|\t]/)[0]?.replace(/^[-–—:\s]+/, '').trim();
  if (segDepois) {
    const mDepois = /^([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'\s.]{2,80}?)(?:\s{2,}|\s+\d|$)/.exec(segDepois);
    const cand = limparNome(mDepois?.[1] ?? segDepois);
    if (cand && cand.includes(' ')) return cand;
  }

  // Tenta nome logo antes do CPF (ex.: "MARIA DA SILVA - 123.456.789-01")
  const segAntes = antes.split(/[;|\t]/).pop()?.replace(/[-–—:\s]+$/, '').trim();
  if (segAntes) {
    const mAntes = /([A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'\s.]{2,80})$/.exec(segAntes);
    const cand = limparNome(mAntes?.[1] ?? segAntes);
    if (cand && cand.includes(' ')) return cand;
  }
  return undefined;
}

function extrairCpfsDeTextoLivre(
  texto: string,
  origemArquivo: string,
  opcoes: { filtrarContador?: boolean; confianca?: 'alta' | 'media' } = {},
): { cpfs: CandidatoTrabalhador[]; nrRecibos: Set<string>; cnpjs: Set<string> } {
  const candidatos: CandidatoTrabalhador[] = [];
  const nrRecibos = new Set<string>();
  const cnpjs = new Set<string>();

  extrairRecibosDeTexto(texto, nrRecibos);
  extrairCnpjsDeTexto(texto, cnpjs);

  // Mascara chaves de 44 dígitos (NF-e/CT-e) e CNPJs formatados para jamais vazar substring
  const sanitizado = texto
    .replace(/\b\d{44}\b/g, ' '.repeat(44))
    .replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, (s) => ' '.repeat(s.length));

  const linhas = sanitizado.split(/\r?\n/);
  const reCpf = /(?<![\d/])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?!\d)/g;

  // Planilha em texto: colunas cujo cabeçalho é PIS, telefone, conta...
  const cabecalho = linhas.find((l) => l.trim().length > 0) ?? '';
  const separador = [';', '\t', '|', ','].find((s) => cabecalho.includes(s));
  const colunasIgnoradas = new Set<number>();
  if (separador) {
    cabecalho.split(separador).forEach((c, idx) => {
      if (ehColunaNaoCpf(c)) colunasIgnoradas.add(idx);
    });
  }

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    reCpf.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = reCpf.exec(linha)) !== null) {
      const bruto = m[1];
      const dig = bruto.replace(/\D/g, '');
      if (!validarCpfMod11(dig)) continue;
      // Com pontuação de CPF não há dúvida; só os 11 dígitos soltos precisam do contexto.
      if (!bruto.includes('.')) {
        const antes = linha.slice(Math.max(0, m.index - 40), m.index);
        if (REGEX_ROTULO_NAO_CPF.test(antes)) continue;
        if (separador && colunasIgnoradas.has(linha.slice(0, m.index).split(separador).length - 1)) continue;
      }

      if (opcoes.filtrarContador) {
        const linhaAnt = i > 0 ? linhas[i - 1] : '';
        const entorno = `${linhaAnt} ${linha.slice(Math.max(0, m.index - 80), Math.min(linha.length, m.index + bruto.length + 80))}`;
        if (REGEX_CONTADOR_ENTORNO.test(entorno)) continue;
      }

      const nome = extrairNomeNaMesmaLinha(linha, m.index, m.index + bruto.length);
      candidatos.push({
        cpf: dig,
        ...(nome ? { nome } : {}),
        origemArquivo,
        confianca: opcoes.confianca ?? (bruto.includes('.') ? 'alta' : 'media'),
      });
    }
  }

  return { cpfs: deduplicarCandidatos(candidatos), nrRecibos, cnpjs };
}

// ------------------------------------------------------------------ 1/2. XML e ZIP eSocial

function pareceXmlEsocial(dados: Buffer): boolean {
  const amostra = dados.subarray(0, Math.min(dados.length, 8192)).toString('latin1');
  return /<\s*(?:[a-z0-9_]+:)?eSocial\b/i.test(amostra) || /esocial\.gov\.br\/schema/i.test(amostra);
}

function extrairDeXmlEsocial(
  nomeArquivo: string,
  dados: Buffer,
): { cpfs: CandidatoTrabalhador[]; nrRecibos: string[]; cnpjs: string[]; ehEsocial: boolean; avisos: string[] } {
  const cpfs: CandidatoTrabalhador[] = [];
  const recibos = new Set<string>();
  const cnpjs = new Set<string>();
  const avisos: string[] = [];

  if (!pareceXmlEsocial(dados)) {
    return { cpfs: [], nrRecibos: [], cnpjs: [], ehEsocial: false, avisos };
  }

  try {
    const arvore = lerXml(dados, LIMITES_XML_PADRAO);
    const raiz = ctx(arvore, arvore.n);

    // CNPJs / inscrições de empregadores
    for (const emp of desc(raiz, 'ideEmpregador')) {
      const nr = txt(emp, 'nrInsc')?.replace(/\D/g, '');
      if (nr && (nr.length === 8 || nr.length === 14)) cnpjs.add(nr);
    }
    for (const nrNode of desc(raiz, 'nrInsc')) {
      const nr = nrNode.no.t?.replace(/\D/g, '');
      if (nr && nr.length === 14 && validarCnpjMod11(nr)) cnpjs.add(nr);
    }

    // Recibos oficiais
    for (const tagRec of ['nrRecibo', 'nrRecArqBase', 'nrReciboRetificado']) {
      for (const n of desc(raiz, tagRec)) {
        const v = n.no.t?.trim();
        if (v) recibos.add(v);
      }
    }

    // Nome, matrícula, admissão e salário associados no mesmo XML (S-2200, S-2300, S-1200, S-2220 SST, S-1210, etc.)
    const nomeGlobal = limparNome(txt(desc(raiz, 'nmTrab')[0]) ?? txt(desc(raiz, 'nmBenefic')[0]));
    const matGlobal = desc(raiz, 'matricula')[0]?.no.t?.trim();
    const admGlobal = normalizarData(desc(raiz, 'dtAdm')[0]?.no.t ?? desc(raiz, 'dtInicio')[0]?.no.t);
    const salGlobal = normalizarNumeroMoeda(desc(raiz, 'vrSalFx')[0]?.no.t);

    for (const tagCpf of ['cpfTrab', 'cpfBenef']) {
      for (const n of desc(raiz, tagCpf)) {
        const dig = n.no.t?.replace(/\D/g, '') ?? '';
        if (!validarCpfMod11(dig)) continue;
        cpfs.push({
          cpf: dig,
          ...(nomeGlobal ? { nome: nomeGlobal } : {}),
          ...(matGlobal ? { matricula: matGlobal } : {}),
          ...(admGlobal ? { admissao: admGlobal } : {}),
          ...(salGlobal !== undefined ? { salario: salGlobal } : {}),
          origemArquivo: nomeArquivo,
          confianca: 'alta',
        });
      }
    }

    return {
      cpfs: deduplicarCandidatos(cpfs),
      nrRecibos: [...recibos],
      cnpjs: [...cnpjs],
      ehEsocial: true,
      avisos,
    };
  } catch (err) {
    avisos.push(`XML eSocial (${nomeArquivo}) não pôde ser analisado integralmente: ${(err as Error).message}`);
    return { cpfs: [], nrRecibos: [], cnpjs: [], ehEsocial: true, avisos };
  }
}

async function extrairDeZip(nomeArquivo: string, dados: Buffer): Promise<ResultadoExtracaoCpfs> {
  const cpfs: CandidatoTrabalhador[] = [];
  const recibos = new Set<string>();
  const cnpjs = new Set<string>();
  const avisos: string[] = [];
  let encontrouEsocial = false;
  let encontrouFgtsCsv = false;
  let pareceXlsx = false;

  try {
    for await (const item of lerZip(dados, LIMITES_ZIP_PADRAO, ['xml', 'csv', 'txt', 'dec', 're'])) {
      if (item.erro !== undefined) {
        if (!item.erro.startsWith('Ignorado:')) {
          avisos.push(`${item.nome}: ${item.erro}`);
        }
        continue;
      }
      if (/^xl\/workbook\.xml$/i.test(item.nome) || /\[Content_Types\]\.xml$/i.test(item.nome)) {
        pareceXlsx = true;
      }
      const ext = item.nome.toLowerCase().split('.').pop() ?? '';
      const origemInterna = `${nomeArquivo} › ${item.nome}`;
      if (ext === 'xml') {
        const resXml = extrairDeXmlEsocial(origemInterna, item.dados);
        if (resXml.ehEsocial) {
          encontrouEsocial = true;
          cpfs.push(...resXml.cpfs);
          for (const r of resXml.nrRecibos) recibos.add(r);
          for (const c of resXml.cnpjs) cnpjs.add(c);
          avisos.push(...resXml.avisos);
        }
      } else if (ext === 'csv' || ext === 'txt' || ext === 'dec' || ext === 're') {
        const sub = await extrairCpfsDeArquivo(origemInterna, item.dados);
        if (sub.formatoDetectado === 'fgts_digital_csv') encontrouFgtsCsv = true;
        cpfs.push(...sub.cpfs);
        for (const r of sub.nrRecibos) recibos.add(r);
        for (const c of sub.cnpjsEncontrados) cnpjs.add(c);
        avisos.push(...sub.avisos);
      }
    }
  } catch (err) {
    if (err instanceof ZipRejeitadoError) {
      avisos.push(`ZIP rejeitado por segurança: ${err.message}`);
    } else {
      avisos.push(`Erro ao ler ZIP: ${(err as Error).message}`);
    }
  }

  // Caso um .xlsx tenha sido renomeado para .zip
  if (!encontrouEsocial && !encontrouFgtsCsv && cpfs.length === 0 && pareceXlsx) {
    return extrairDeExcel(nomeArquivo, dados);
  }

  const formatoDetectado: FormatoDetectadoExtracao = encontrouEsocial
    ? 'esocial_zip'
    : encontrouFgtsCsv
      ? 'fgts_digital_csv'
      : cpfs.length > 0
        ? 'csv_texto'
        : 'desconhecido';

  return {
    arquivo: nomeArquivo,
    formatoDetectado,
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [...recibos],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: encontrouEsocial,
    avisos,
  };
}

// ------------------------------------------------------------------ 3. CSV FGTS Digital e CSV estruturado

function parseLinhaCsv(linha: string, sep: string): string[] {
  const campos: string[] = [];
  let atual = '';
  let emAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (emAspas) {
      if (ch === '"') {
        if (linha[i + 1] === '"') {
          atual += '"';
          i++;
        } else {
          emAspas = false;
        }
      } else {
        atual += ch;
      }
    } else if (ch === '"') {
      emAspas = true;
    } else if (ch === sep) {
      campos.push(atual.trim());
      atual = '';
    } else {
      atual += ch;
    }
  }
  campos.push(atual.trim());
  return campos;
}

function detectarSeparadorCsv(linhas: string[]): string {
  const amostra = linhas.slice(0, 10).join('\n');
  const contP = (amostra.match(/;/g) ?? []).length;
  const contV = (amostra.match(/,/g) ?? []).length;
  const contT = (amostra.match(/\t/g) ?? []).length;
  if (contT > contP && contT > contV && contT >= 2) return '\t';
  if (contP >= contV && contP >= 2) return ';';
  if (contV >= 2) return ',';
  return ';';
}

function tentarExtrairCsvEstruturado(
  nomeArquivo: string,
  texto: string,
): ResultadoExtracaoCpfs | null {
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (linhas.length < 2) return null;

  const sep = detectarSeparadorCsv(linhas);
  let idxCab = -1;
  let cabNorm: string[] = [];

  for (let i = 0; i < Math.min(12, linhas.length); i++) {
    const cols = parseLinhaCsv(linhas[i], sep).map(normalizarCabecalho);
    if (cols.length >= 2 && cols.some((c) => c === 'cpf' || c.startsWith('cpf ') || c.includes('cpf trabalhador') || c.includes('cpf do trabalhador'))) {
      idxCab = i;
      cabNorm = cols;
      break;
    }
  }
  if (idxCab < 0) return null;

  const acharCol = (pred: (h: string) => boolean) => cabNorm.findIndex(pred);
  const colCpf = acharCol((h) => h === 'cpf' || h.includes('cpf'));
  const colNome = acharCol((h) => h.includes('trabalhador') || h === 'nome' || h.includes('nome ') || h.includes('funcionario') || h.includes('empregado'));
  const colMat = acharCol((h) => h.includes('matricula'));
  const colAdm = acharCol((h) => h.includes('admissao') || h.includes('dt adm') || h.includes('data inicio'));
  const colSal = acharCol((h) => h.includes('salario') || h.includes('remuneracao'));
  const colRecibo = acharCol((h) => h.includes('recibo') || h.includes('nrrecibo') || h.includes('origem'));

  const cabTexto = linhas.slice(0, idxCab + 1).join(' ');
  const cabNormTotal = normalizarCabecalho(cabTexto);
  const ehFgtsDigital =
    /fgts/.test(cabNormTotal) ||
    /relacao de trabalhadores/.test(cabNormTotal) ||
    (colCpf >= 0 && colNome >= 0 && colRecibo >= 0) ||
    (colCpf >= 0 && cabNorm.some((h) => h.includes('valor fgts') || h.includes('base fgts') || h.includes('tipo de valor') || h.includes('deposito')));

  const cpfs: CandidatoTrabalhador[] = [];
  const recibos = new Set<string>();
  const cnpjs = new Set<string>();

  extrairCnpjsDeTexto(texto, cnpjs);

  for (let i = idxCab + 1; i < linhas.length; i++) {
    const cols = parseLinhaCsv(linhas[i], sep);
    for (const c of cols) extrairRecibosDeTexto(c, recibos);
    if (colRecibo >= 0 && cols[colRecibo]) {
      const vRec = cols[colRecibo].trim();
      if (/\d\.\d\.\d{15,}/.test(vRec)) {
        const m = /\d\.\d\.\d{15,}/.exec(vRec);
        if (m) recibos.add(m[0]);
      }
    }

    const brutoCpf = cols[colCpf] ?? '';
    const dig = brutoCpf.replace(/\D/g, '');
    const cpfPad = dig.length >= 9 && dig.length <= 11 ? dig.padStart(11, '0') : dig;
    if (!validarCpfMod11(cpfPad)) continue;

    const nome = colNome >= 0 ? limparNome(cols[colNome]) : undefined;
    const matricula = colMat >= 0 ? cols[colMat]?.trim() || undefined : undefined;
    const admissao = colAdm >= 0 ? normalizarData(cols[colAdm]) : undefined;
    const salario = colSal >= 0 ? normalizarNumeroMoeda(cols[colSal]) : undefined;

    cpfs.push({
      cpf: cpfPad,
      ...(nome ? { nome } : {}),
      ...(matricula ? { matricula } : {}),
      ...(admissao ? { admissao } : {}),
      ...(salario !== undefined ? { salario } : {}),
      origemArquivo: nomeArquivo,
      confianca: 'alta',
    });
  }

  return {
    arquivo: nomeArquivo,
    formatoDetectado: ehFgtsDigital ? 'fgts_digital_csv' : 'csv_texto',
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [...recibos],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos: [],
  };
}

// ------------------------------------------------------------------ 4. DIRF.dec

function tentarExtrairDirf(nomeArquivo: string, texto: string): ResultadoExtracaoCpfs | null {
  const linhas = texto.split(/\r?\n/);
  const temAssinatura = linhas.some((l) => /^(DIRF|BPFDEC|BPJDEC|DECPJ|IDREC)\|/i.test(l.trim()));
  if (!temAssinatura) return null;

  const cpfs: CandidatoTrabalhador[] = [];
  const cnpjs = new Set<string>();

  for (const linha of linhas) {
    const l = linha.trim();
    if (!l) continue;
    if (/^BPFDEC\|/i.test(l)) {
      const partes = l.split('|');
      const dig = (partes[1] ?? '').replace(/\D/g, '').padStart(11, '0');
      if (validarCpfMod11(dig)) {
        const nome = limparNome(partes[2]);
        cpfs.push({
          cpf: dig,
          ...(nome ? { nome } : {}),
          origemArquivo: nomeArquivo,
          confianca: 'alta',
        });
      }
    } else if (/^(DECPJ|BPJDEC)\|/i.test(l)) {
      const partes = l.split('|');
      const cnpj = (partes[1] ?? '').replace(/\D/g, '');
      if (validarCnpjMod11(cnpj)) cnpjs.add(cnpj);
    }
  }

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'dirf_dec',
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos: [],
  };
}

// ------------------------------------------------------------------ 5. CNAB 240 Bancário

function tentarExtrairCnab240(nomeArquivo: string, texto: string): ResultadoExtracaoCpfs | null {
  const linhas = texto.split(/\r?\n/).filter((l) => l.length > 0);
  const linhas240 = linhas.filter((l) => l.length >= 238 && l.length <= 242);
  if (linhas240.length < 2) return null;

  const temHeader = linhas240.some((l) => l[7] === '0');
  const temSegAB = linhas240.some((l) => l[7] === '3' && (l[13] === 'A' || l[13] === 'B'));
  if (!temHeader && !temSegAB) return null;

  const cpfs: CandidatoTrabalhador[] = [];
  const cnpjs = new Set<string>();
  let ultimoNomeSegA: string | undefined;

  for (const l of linhas240) {
    // Header de arquivo (pos 8 = '0') ou Header de lote (pos 8 = '1'): CNPJ da empresa
    if ((l[7] === '0' || l[7] === '1') && l[17] === '2') {
      const cnpj = l.slice(18, 32).replace(/\D/g, '');
      if (validarCnpjMod11(cnpj)) cnpjs.add(cnpj);
    }
    // Segmento A: nome do favorecido nas posições 44..73 (0-based 43..73)
    if (l[7] === '3' && l[13] === 'A') {
      ultimoNomeSegA = limparNome(l.slice(43, 73));
      continue;
    }
    // Segmento B: linha[13] === 'B' e tipo inscrição linha[17] === '1' (CPF)
    if (l[13] === 'B' && l[17] === '1') {
      // Posições 19-32 (1-based) => 0-based 18..32, últimos 11 dígitos
      const campoInsc = l.slice(18, 32).replace(/\D/g, '');
      const cpf = campoInsc.slice(-11);
      if (validarCpfMod11(cpf)) {
        const nomeSegB = limparNome(l.slice(32, 62));
        const nome = ultimoNomeSegA ?? nomeSegB;
        cpfs.push({
          cpf,
          ...(nome ? { nome } : {}),
          origemArquivo: nomeArquivo,
          confianca: 'alta',
        });
      }
      ultimoNomeSegA = undefined;
    }
  }

  if (!temSegAB && cpfs.length === 0) return null;

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'cnab240',
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos: [],
  };
}

// ------------------------------------------------------------------ 6. AFD Portaria MTP 671/2021

function tentarExtrairAfd671(nomeArquivo: string, texto: string): ResultadoExtracaoCpfs | null {
  const linhas = texto.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.length >= 20);
  if (linhas.length === 0) return null;

  const linhasAfd = linhas.filter((l) => /^\d{9}[1-7]/.test(l));
  if (linhasAfd.length < 1) return null;

  // Confirma assinatura AFD (header 0000000001 ou linhas tipo 5/7 com formato Portaria 671)
  const temCabecalhoAfd = linhas.some((l) => /^0{9}1[12]\d{14}/.test(l));
  const temTipo5ou7 = linhasAfd.some((l) => l[9] === '5' || l[9] === '7');
  if (!temCabecalhoAfd && !temTipo5ou7) return null;
  if (!temCabecalhoAfd && linhasAfd.length / linhas.length < 0.5) return null;

  const cpfs: CandidatoTrabalhador[] = [];
  const cnpjs = new Set<string>();

  for (const l of linhasAfd) {
    const tipo = l[9];
    if (tipo === '1' && l[10] === '1') {
      const cnpj = l.slice(11, 25).replace(/\D/g, '');
      if (validarCnpjMod11(cnpj)) cnpjs.add(cnpj);
      continue;
    }

    if (tipo === '5') {
      // Portaria 671/2021 (REP-C/REP-A/REP-P):
      // 9 NSR + '5' + 24 dhGravacao (YYYY-MM-DDTHH:mm:ss-0300) + 1 operacao (I/A/E) + 12 CPF (0 + 11 dig) + 52 nome
      let cpfEncontrado: string | undefined;
      let nomeEncontrado: string | undefined;

      const m671 = /^\d{9}5\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}[IAE](\d{11,12})(.{0,80})/.exec(l);
      if (m671) {
        const cand = m671[1].slice(-11);
        if (validarCpfMod11(cand)) {
          cpfEncontrado = cand;
          nomeEncontrado = limparNome(m671[2].slice(0, 52));
        }
      }

      if (!cpfEncontrado) {
        // Variante compacta: 9 NSR + '5' + 12 ddMMyyyyHHmm + 1 operacao + 12 CPF/PIS + 52 nome
        const mComp = /^\d{9}5\d{12}[IAE](\d{11,12})(.{0,80})/.exec(l);
        if (mComp) {
          const cand = mComp[1].slice(-11);
          if (validarCpfMod11(cand)) {
            cpfEncontrado = cand;
            nomeEncontrado = limparNome(mComp[2].slice(0, 52));
          }
        }
      }

      if (cpfEncontrado) {
        cpfs.push({
          cpf: cpfEncontrado,
          ...(nomeEncontrado ? { nome: nomeEncontrado } : {}),
          origemArquivo: nomeArquivo,
          confianca: 'alta',
        });
      }
    } else if (tipo === '7') {
      // Marcação REP-P: 9 NSR + '7' + 24 dhMarcacao + 12 CPF (0 + 11 dig) + ...
      const m7 = /^\d{9}7\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}(\d{11,12})/.exec(l);
      let cpfEncontrado: string | undefined;
      if (m7) {
        const cand = m7[1].slice(-11);
        if (validarCpfMod11(cand)) cpfEncontrado = cand;
      } else {
        // Fallback: busca CPF após NSR + timestamp (a partir do índice 22)
        const resto = l.slice(22, 60);
        const mFallback = /(\d{11})/.exec(resto);
        if (mFallback && validarCpfMod11(mFallback[1])) cpfEncontrado = mFallback[1];
      }
      if (cpfEncontrado) {
        cpfs.push({
          cpf: cpfEncontrado,
          origemArquivo: nomeArquivo,
          confianca: 'alta',
        });
      }
    }
  }

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'afd_671',
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos: [],
  };
}

// ------------------------------------------------------------------ 7. SEFIP.RE (GFIP)

function tentarExtrairSefipRe(nomeArquivo: string, texto: string): ResultadoExtracaoCpfs | null {
  const linhas = texto.split(/\r?\n/).filter((l) => l.length > 0);
  const temReg00 = linhas.some((l) => l.startsWith('00') && l.length >= 300);
  const regs30 = linhas.filter((l) => l.startsWith('30') && l.length >= 123);
  if (!temReg00 || (regs30.length === 0 && !/\.re$/i.test(nomeArquivo))) return null;

  const cnpjs = new Set<string>();
  const pisMapa = new Map<string, { pis: string; nome?: string; admissao?: string }>();

  for (const l of linhas) {
    if (l.startsWith('10') && l.length >= 17) {
      const cnpj = l.slice(3, 17).replace(/\D/g, '');
      if (validarCnpjMod11(cnpj)) cnpjs.add(cnpj);
    } else if (l.startsWith('30') && l.length >= 123) {
      // Posições 33-43 (1-based) = PIS (0-based 32..43)
      // Posições 44-51 (1-based) = Data Admissão DDMMAAAA (0-based 43..51)
      // Posições 54-123 (1-based) = Nome (0-based 53..123)
      const pis = l.slice(32, 43).replace(/\D/g, '');
      const adm = normalizarData(l.slice(43, 51).trim());
      const nome = limparNome(l.slice(53, 123));
      if (pis.length === 11 && !pisMapa.has(pis)) {
        pisMapa.set(pis, {
          pis,
          ...(nome ? { nome } : {}),
          ...(adm ? { admissao: adm } : {}),
        });
      }
    }
  }

  const pisSefip = [...pisMapa.values()];
  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'sefip_re',
    cpfs: [],
    nrRecibos: [],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos: [
      `O arquivo SEFIP.RE (GFIP) identifica trabalhadores por PIS/PASEP e não contém CPF. Foram localizados ${pisSefip.length} registro(s) de PIS; para importar CPFs, utilize o CSV do FGTS Digital, XMLs do eSocial, DIRF.dec, CNAB 240, AFD 671 ou planilha Excel.`,
    ],
    pisSefip,
  };
}

// ------------------------------------------------------------------ 8. Excel (.xlsx)

function textoCelulaExcel(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : '';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  if (typeof valor === 'boolean') return valor ? 'true' : 'false';
  if (typeof valor === 'object') {
    if ('richText' in valor && Array.isArray(valor.richText)) {
      return valor.richText.map((r) => r.text ?? '').join('').trim();
    }
    if ('result' in valor && valor.result !== undefined) {
      return textoCelulaExcel(valor.result as ExcelJS.CellValue);
    }
    if ('text' in valor && typeof valor.text === 'string') {
      return valor.text.trim();
    }
  }
  return String(valor).trim();
}

/** O ExcelJS descompacta tudo na memória: confere antes os limites contra "zip bomb". */
async function conferirTamanhoXlsx(dados: Buffer): Promise<void> {
  const limites = { ...LIMITES_ZIP_PADRAO, maxEntradas: 10_000, maxBytesTotal: 200 * 1024 * 1024 };
  for await (const item of lerZip(dados, limites, ['xml', 'rels'])) {
    if (item.erro !== undefined && /zip bomb|tamanho máximo/i.test(item.erro)) {
      throw new Error(`planilha recusada por segurança (${item.erro})`);
    }
  }
}

async function extrairDeExcel(nomeArquivo: string, dados: Buffer): Promise<ResultadoExtracaoCpfs> {
  const cpfs: CandidatoTrabalhador[] = [];
  const recibos = new Set<string>();
  const cnpjs = new Set<string>();
  const avisos: string[] = [];

  try {
    await conferirTamanhoXlsx(dados);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dados as unknown as Parameters<typeof wb.xlsx.load>[0]);

    wb.eachSheet((ws) => {
      let colCpfCab = -1;
      let colNomeCab = -1;
      let colMatCab = -1;
      let colAdmCab = -1;
      let colSalCab = -1;
      const colunasIgnoradas = new Set<number>();

      ws.eachRow((row, rowNumber) => {
        const valores: Array<{ col: number; texto: string; bruto: ExcelJS.CellValue }> = [];
        row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
          const t = textoCelulaExcel(cell.value);
          if (t) valores.push({ col: colNumber, texto: t, bruto: cell.value });
        });
        if (!valores.length) return;

        // Detecta linha de cabeçalho nas primeiras 15 linhas
        if (rowNumber <= 15 && colCpfCab < 0) {
          for (const v of valores) if (ehColunaNaoCpf(v.texto)) colunasIgnoradas.add(v.col);
          const achouCpf = valores.find((v) => {
            const h = normalizarCabecalho(v.texto);
            return h === 'cpf' || h.includes('cpf trabalhador') || h.includes('cpf do trabalhador') || h.startsWith('cpf ');
          });
          if (achouCpf) {
            colCpfCab = achouCpf.col;
            colNomeCab =
              valores.find((v) => {
                const h = normalizarCabecalho(v.texto);
                return h === 'nome' || h.includes('trabalhador') || h.includes('nome ') || h.includes('funcionario') || h.includes('empregado');
              })?.col ?? -1;
            colMatCab = valores.find((v) => normalizarCabecalho(v.texto).includes('matricula'))?.col ?? -1;
            colAdmCab = valores.find((v) => normalizarCabecalho(v.texto).includes('admissao'))?.col ?? -1;
            colSalCab =
              valores.find((v) => {
                const h = normalizarCabecalho(v.texto);
                return h.includes('salario') || h.includes('remuneracao');
              })?.col ?? -1;
            return;
          }
        }

        const porCol = new Map<number, { texto: string; bruto: ExcelJS.CellValue }>();
        for (const v of valores) {
          porCol.set(v.col, v);
          extrairRecibosDeTexto(v.texto, recibos);
          extrairCnpjsDeTexto(v.texto, cnpjs);
        }

        for (const v of valores) {
          const dig = v.texto.replace(/\D/g, '');
          // Ignora CNPJs de 14 dígitos e chaves longas
          if (dig.length === 14 || dig.length > 14) continue;

          let cpfValido: string | undefined;
          let confianca: 'alta' | 'media' = 'media';

          if (v.col === colCpfCab) {
            const pad = dig.length >= 9 && dig.length <= 11 ? dig.padStart(11, '0') : dig;
            if (validarCpfMod11(pad)) {
              cpfValido = pad;
              confianca = 'alta';
            }
          } else if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(v.texto.trim()) && validarCpfMod11(dig)) {
            cpfValido = dig;
            confianca = 'alta';
          } else if (
            // Havendo coluna CPF, número solto em outra coluna não é CPF.
            colCpfCab < 0 &&
            !colunasIgnoradas.has(v.col) &&
            /^\d{11}$/.test(v.texto.trim()) &&
            validarCpfMod11(dig)
          ) {
            cpfValido = dig;
            confianca = 'media';
          }

          if (!cpfValido) continue;

          const nome =
            (colNomeCab > 0 ? limparNome(porCol.get(colNomeCab)?.texto) : undefined) ??
            limparNome(porCol.get(v.col + 1)?.texto) ??
            limparNome(porCol.get(v.col - 1)?.texto);
          const matricula = colMatCab > 0 ? porCol.get(colMatCab)?.texto || undefined : undefined;
          const admissao = colAdmCab > 0 ? normalizarData(porCol.get(colAdmCab)?.texto) : undefined;
          const salCel = colSalCab > 0 ? porCol.get(colSalCab) : undefined;
          const salario = salCel
            ? normalizarNumeroMoeda(typeof salCel.bruto === 'number' ? salCel.bruto : salCel.texto)
            : undefined;

          cpfs.push({
            cpf: cpfValido,
            ...(nome ? { nome } : {}),
            ...(matricula ? { matricula } : {}),
            ...(admissao ? { admissao } : {}),
            ...(salario !== undefined ? { salario } : {}),
            origemArquivo: `${nomeArquivo} › ${ws.name}`,
            confianca,
          });
        }
      });
    });
  } catch (err) {
    avisos.push(`Falha ao ler planilha Excel: ${(err as Error).message}`);
  }

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'excel',
    cpfs: deduplicarCandidatos(cpfs),
    nrRecibos: [...recibos],
    cnpjsEncontrados: [...cnpjs],
    ehEsocialImportavel: false,
    avisos,
  };
}

// ------------------------------------------------------------------ 9. PDF puro em Node.js

const MAX_PDF_INFLATE_BYTES = 32 * 1024 * 1024;

function decodificarStringPdfLiteral(bruto: string): string {
  let out = '';
  for (let i = 0; i < bruto.length; i++) {
    const ch = bruto[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const prox = bruto[++i];
    if (prox === undefined) break;
    if (prox === 'n') out += '\n';
    else if (prox === 'r') out += '\r';
    else if (prox === 't') out += '\t';
    else if (prox === 'b') out += '\b';
    else if (prox === 'f') out += '\f';
    else if (prox === '(' || prox === ')' || prox === '\\') out += prox;
    else if (prox === '\r' || prox === '\n') {
      if (prox === '\r' && bruto[i + 1] === '\n') i++;
    } else if (/[0-7]/.test(prox)) {
      let oct = prox;
      if (/[0-7]/.test(bruto[i + 1] ?? '')) oct += bruto[++i];
      if (/[0-7]/.test(bruto[i + 1] ?? '')) oct += bruto[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += prox;
    }
  }
  return out;
}

function decodificarStringPdfHex(hex: string): string {
  const limpo = hex.replace(/\s+/g, '');
  const par = limpo.length % 2 === 1 ? `${limpo}0` : limpo;
  if (par.length < 2) return '';
  const bytes = Buffer.from(par, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  return bytes.toString('latin1');
}

function extrairTextoDeConteudoPdf(conteudo: string): string {
  const fragmentos: string[] = [];

  const extrairLiterais = (trecho: string) => {
    let i = 0;
    while (i < trecho.length) {
      const ch = trecho[i];
      if (ch === '(') {
        let prof = 1;
        let j = i + 1;
        while (j < trecho.length && prof > 0) {
          if (trecho[j] === '\\') {
            j += 2;
            continue;
          }
          if (trecho[j] === '(') prof++;
          else if (trecho[j] === ')') prof--;
          j++;
        }
        const literal = trecho.slice(i + 1, j - 1);
        const dec = decodificarStringPdfLiteral(literal);
        if (dec) fragmentos.push(dec);
        i = j;
      } else if (ch === '<' && trecho[i + 1] !== '<') {
        const fim = trecho.indexOf('>', i + 1);
        if (fim > i + 1) {
          const hex = trecho.slice(i + 1, fim);
          if (/^[0-9A-Fa-f\s]+$/.test(hex)) {
            const dec = decodificarStringPdfHex(hex);
            if (dec) fragmentos.push(dec);
          }
          i = fim + 1;
        } else {
          i++;
        }
      } else if ((ch === 'T' && (trecho[i + 1] === 'd' || trecho[i + 1] === 'D' || trecho[i + 1] === '*')) || ch === '\n') {
        fragmentos.push('\n');
        i += ch === 'T' ? 2 : 1;
      } else {
        i++;
      }
    }
  };

  // Processa blocos BT...ET prioritariamente
  const reBtEt = /\bBT\b([\s\S]*?)\bET\b/g;
  let achouBt = false;
  let m: RegExpExecArray | null;
  while ((m = reBtEt.exec(conteudo)) !== null) {
    achouBt = true;
    extrairLiterais(m[1]);
    fragmentos.push('\n');
  }

  // Fallback caso o stream contenha literais Tj/TJ sem BT explícito
  if (!achouBt && /\)\s*Tj|\[\s*\(/.test(conteudo)) {
    extrairLiterais(conteudo);
  }

  return fragmentos
    .join(' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

function extrairDePdf(nomeArquivo: string, dados: Buffer): ResultadoExtracaoCpfs {
  const avisos: string[] = [];
  const latin1 = dados.toString('latin1');
  const textosExtraidos: string[] = [];
  let bytesDescomprimidosTotal = 0;

  let pos = 0;
  while (pos < latin1.length) {
    const idxStream = latin1.indexOf('stream', pos);
    if (idxStream < 0) break;

    // Verifica separador antes de 'stream' (não pode ser 'endstream')
    if (idxStream >= 3 && latin1.slice(idxStream - 3, idxStream) === 'end') {
      pos = idxStream + 6;
      continue;
    }

    let inicioDados = idxStream + 6;
    if (latin1[inicioDados] === '\r' && latin1[inicioDados + 1] === '\n') inicioDados += 2;
    else if (latin1[inicioDados] === '\n') inicioDados += 1;
    else if (latin1[inicioDados] === '\r') inicioDados += 1;
    else {
      pos = idxStream + 6;
      continue;
    }

    const idxFim = latin1.indexOf('endstream', inicioDados);
    if (idxFim < 0) break;

    const cabecalhoObj = latin1.slice(Math.max(0, idxStream - 512), idxStream);
    const ehFlate = /\/FlateDecode\b|\/Fl\b/.test(cabecalhoObj);
    const ehImagem = /\/Subtype\s*\/Image\b|\/DCTDecode\b|\/JPXDecode\b/.test(cabecalhoObj);

    if (!ehImagem && bytesDescomprimidosTotal < MAX_PDF_INFLATE_BYTES) {
      let fimDados = idxFim;
      while (fimDados > inicioDados && (dados[fimDados - 1] === 0x0a || dados[fimDados - 1] === 0x0d)) {
        fimDados--;
      }
      const bruto = dados.subarray(inicioDados, fimDados);
      if (ehFlate && bruto.length > 2) {
        const limiteRestante = Math.max(1024, MAX_PDF_INFLATE_BYTES - bytesDescomprimidosTotal);
        let inflado: Buffer | null = null;
        try {
          inflado = zlib.inflateSync(bruto, { maxOutputLength: limiteRestante });
        } catch {
          try {
            inflado = zlib.inflateRawSync(bruto, { maxOutputLength: limiteRestante });
          } catch {
            inflado = null;
          }
        }
        if (inflado) {
          bytesDescomprimidosTotal += inflado.length;
          const txtStream = extrairTextoDeConteudoPdf(inflado.toString('latin1'));
          if (txtStream) textosExtraidos.push(txtStream);
        }
      } else if (!ehFlate && bruto.length > 0 && bruto.length < 4 * 1024 * 1024) {
        const txtStream = extrairTextoDeConteudoPdf(bruto.toString('latin1'));
        if (txtStream) textosExtraidos.push(txtStream);
      }
    }

    pos = idxFim + 9;
  }

  // Também analisa blocos BT...ET fora de streams comprimidos (PDFs simples)
  const direto = extrairTextoDeConteudoPdf(latin1);
  if (direto) textosExtraidos.push(direto);

  const textoFinal = textosExtraidos.join('\n').trim();
  if (textoFinal.length < 10 && dados.length > 5 * 1024) {
    avisos.push(
      'Este PDF parece escaneado (somente imagem, sem camada de texto pesquisável) ou protegido por criptografia. Nenhum texto pôde ser extraído.',
    );
  }

  const livre = extrairCpfsDeTextoLivre(textoFinal, nomeArquivo, { filtrarContador: true });

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'pdf',
    cpfs: livre.cpfs,
    nrRecibos: [...livre.nrRecibos],
    cnpjsEncontrados: [...livre.cnpjs],
    ehEsocialImportavel: false,
    avisos,
  };
}

// ------------------------------------------------------------------ API Pública

export async function extrairCpfsDeArquivo(
  nomeArquivo: string,
  dados: Buffer,
): Promise<ResultadoExtracaoCpfs> {
  const ext = nomeArquivo.toLowerCase().split('.').pop() ?? '';

  if (!dados || dados.length === 0) {
    return {
      arquivo: nomeArquivo,
      formatoDetectado: 'desconhecido',
      cpfs: [],
      nrRecibos: [],
      cnpjsEncontrados: [],
      ehEsocialImportavel: false,
      avisos: ['Arquivo vazio.'],
    };
  }

  // 1. Excel (.xlsx) — também começa com PK\x03\x04
  if (ext === 'xlsx' && ehZip(dados)) {
    return extrairDeExcel(nomeArquivo, dados);
  }

  // 2. ZIP (eSocial, FGTS Digital zipado ou lote misto)
  if (ehZip(dados)) {
    return extrairDeZip(nomeArquivo, dados);
  }

  // 3. PDF (%PDF-)
  const cabPdf = dados.subarray(0, Math.min(dados.length, 1024)).toString('ascii');
  if (cabPdf.startsWith('%PDF-') || (ext === 'pdf' && cabPdf.includes('%PDF-'))) {
    return extrairDePdf(nomeArquivo, dados);
  }

  // 4. XML eSocial (inclui S-2220 de clínicas SST, S-1200, S-2200, S-2300, S-5001, etc.)
  if (ext === 'xml' || pareceXmlEsocial(dados)) {
    const resXml = extrairDeXmlEsocial(nomeArquivo, dados);
    if (resXml.ehEsocial) {
      return {
        arquivo: nomeArquivo,
        formatoDetectado: 'esocial_xml',
        cpfs: resXml.cpfs,
        nrRecibos: resXml.nrRecibos,
        cnpjsEncontrados: resXml.cnpjs,
        ehEsocialImportavel: true,
        avisos: resXml.avisos,
      };
    }
  }

  // Rejeita binários não suportados (muitos bytes NUL nos primeiros 2 KB)
  const amostraBin = dados.subarray(0, Math.min(dados.length, 2048));
  let nulos = 0;
  for (let i = 0; i < amostraBin.length; i++) if (amostraBin[i] === 0) nulos++;
  const ehUtf16 =
    (dados.length >= 2 && dados[0] === 0xff && dados[1] === 0xfe) ||
    (dados.length >= 2 && dados[0] === 0xfe && dados[1] === 0xff);
  if (!ehUtf16 && nulos > amostraBin.length * 0.1) {
    return {
      arquivo: nomeArquivo,
      formatoDetectado: 'desconhecido',
      cpfs: [],
      nrRecibos: [],
      cnpjsEncontrados: [],
      ehEsocialImportavel: false,
      avisos: ['Formato binário não reconhecido para extração de CPFs.'],
    };
  }

  const texto = decodificarTexto(dados);

  // 5. DIRF.dec / .txt
  const dirf = tentarExtrairDirf(nomeArquivo, texto);
  if (dirf) return dirf;

  // 6. SEFIP.RE (GFIP)
  const sefip = tentarExtrairSefipRe(nomeArquivo, texto);
  if (sefip) return sefip;

  // 7. CNAB 240 Bancário
  const cnab = tentarExtrairCnab240(nomeArquivo, texto);
  if (cnab) return cnab;

  // 8. AFD Portaria MTP 671/2021
  const afd = tentarExtrairAfd671(nomeArquivo, texto);
  if (afd) return afd;

  // 9. CSV FGTS Digital ou CSV estruturado
  const csvEst = tentarExtrairCsvEstruturado(nomeArquivo, texto);
  if (csvEst) return csvEst;

  // 10. Texto / CSV genérico
  const livre = extrairCpfsDeTextoLivre(texto, nomeArquivo);
  if (livre.cpfs.length > 0 || livre.nrRecibos.size > 0 || livre.cnpjs.size > 0 || ext === 'csv' || ext === 'txt') {
    return {
      arquivo: nomeArquivo,
      formatoDetectado: 'csv_texto',
      cpfs: livre.cpfs,
      nrRecibos: [...livre.nrRecibos],
      cnpjsEncontrados: [...livre.cnpjs],
      ehEsocialImportavel: false,
      avisos: [],
    };
  }

  return {
    arquivo: nomeArquivo,
    formatoDetectado: 'desconhecido',
    cpfs: [],
    nrRecibos: [],
    cnpjsEncontrados: [],
    ehEsocialImportavel: false,
    avisos: ['Nenhum CPF ou formato reconhecido encontrado neste arquivo.'],
  };
}

export async function extrairCpfsEmLote(
  arquivos: Array<{ nome: string; dados: Buffer }>,
): Promise<{
  cpfs: CandidatoTrabalhador[];
  nrRecibos: string[];
  cnpjsEncontrados: string[];
  resultados: ResultadoExtracaoCpfs[];
  avisos: string[];
}> {
  const resultados: ResultadoExtracaoCpfs[] = [];
  const todosCpfs: CandidatoTrabalhador[] = [];
  const recibos = new Set<string>();
  const cnpjs = new Set<string>();
  const avisos: string[] = [];

  for (const arq of arquivos) {
    const res = await extrairCpfsDeArquivo(arq.nome, arq.dados);
    resultados.push(res);
    todosCpfs.push(...res.cpfs);
    for (const r of res.nrRecibos) recibos.add(r);
    for (const c of res.cnpjsEncontrados) cnpjs.add(c);
    for (const a of res.avisos) avisos.push(`${arq.nome}: ${a}`);
  }

  return {
    cpfs: deduplicarCandidatos(todosCpfs),
    nrRecibos: [...recibos].sort(),
    cnpjsEncontrados: [...cnpjs].sort(),
    resultados,
    avisos,
  };
}
