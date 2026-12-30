/**
 * Base de conhecimento local do copiloto: funciona sem internet e sem modelo de IA.
 * A busca é textual (pontuação no estilo BM25) sobre verbetes curtos com fonte oficial.
 */
import type { FerramentaIa, ModuloFerramentas } from './ferramentas-base.js';
import { CALCULOS_VERBETES } from './conhecimento/calculos.js';
import { EVENTOS_VERBETES } from './conhecimento/eventos.js';
import { CONFERIDO_EM, F } from './conhecimento/fontes.js';
import { PROCESSOS_VERBETES } from './conhecimento/processos.js';
import { CODIGOS_RESPOSTA, REJEICOES_VERBETES } from './conhecimento/rejeicoes.js';
import { TABELAS_VERBETES } from './conhecimento/tabelas.js';

export interface FonteVerbete {
  titulo: string;
  url: string;
}

export interface VerbeteEsocial {
  id: string;
  categoria: 'evento' | 'rejeicao' | 'prazo' | 'incidencia' | 'rubrica' | 'calculo' | 'processo';
  titulo: string;
  resumo: string;
  detalhes: string[];
  comoAgir?: string[];
  fontes: FonteVerbete[];
  palavras: string[];
  /** Números de mensagem ou de resposta que o verbete explica. */
  codigos?: number[];
}

type Resultado = VerbeteEsocial & { pontuacao: number };
type Categoria = VerbeteEsocial['categoria'];

const CATEGORIAS: Categoria[] = ['evento', 'rejeicao', 'prazo', 'incidencia', 'rubrica', 'calculo', 'processo'];

// Funções que montam a base: chamadas na primeira busca, quando os módulos de dados já carregaram.
function todos(): VerbeteEsocial[] {
  return [
    ...EVENTOS_VERBETES,
    ...PROCESSOS_VERBETES,
    ...CALCULOS_VERBETES,
    ...TABELAS_VERBETES,
    ...REJEICOES_VERBETES,
    CODIGOS_RESPOSTA,
  ];
}

// ------------------------------------------------------------------ texto

const VAZIAS = new Set(
  ('a o as os um uma uns umas de do da dos das d no na nos nas em num numa por pra para pro com sem sob sobre ate apos ' +
    'e ou mas se que qual quais quando quanto quanta quantos quantas como onde porque pq isso isto esse essa este esta ' +
    'aquele aquela ele ela eles elas eu voce voces nos meu minha meus minhas seu sua seus suas me te lhe ' +
    'ser sao foi era estar esta estou estao tem ter tenho tinha ha haver vai vou pode posso podem devo deve devem ' +
    'preciso precisa quero queria consigo consegue fazer faco faz feito dar deu ja ainda so tambem muito mais menos ' +
    'ao aos entao agora aqui la tudo todo toda nao sim esocial evento eventos favor ola bom boa dia tarde noite ' +
    'explica explique explicar significa dizer diz falar sobre algum alguma outro outra mesmo mesma ' +
    'funciona serve quem cliente escritorio dei tive teve houve trouxe levou veio ' +
    'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro hoje ontem amanha').split(' '),
);

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Radical aproximado: tira plural e as terminações verbais e nominais mais comuns. */
function radical(p: string): string {
  if (/\d/.test(p) || p.length <= 3) return p;
  let r = p;
  if (/(coes|soes)$/.test(r)) r = `${r.slice(0, -3)}ao`;
  else if (/(ais|eis|ois)$/.test(r) && r.length > 4) r = `${r.slice(0, -2)}l`;
  else if (r.endsWith('ns')) r = `${r.slice(0, -2)}m`;
  else if (/(res|zes)$/.test(r) && r.length > 4) r = r.slice(0, -2);
  else if (r.endsWith('s') && !r.endsWith('ss')) r = r.slice(0, -1);
  const sufixo = ['amento', 'imento', 'acao', 'icao', 'ando', 'endo', 'indo', 'ado', 'ada', 'ido', 'ida', 'ar', 'er', 'ir', 'ou', 'ei', 'a', 'o', 'e']
    .find((s) => r.endsWith(s) && r.length - s.length >= 3);
  return sufixo ? r.slice(0, -sufixo.length) : r;
}

/** Junta as variações de código ("S 1200", "s-1200", "MS 620") e de 13º antes de separar as palavras. */
function preparar(texto: string): string {
  return semAcento(texto)
    .replace(/\b13\s*(?:o|º|°)?\b(?=\s|$|[^\d/.,])/g, '13 ')
    .replace(/\bms[\s.\-_]*0*(\d{1,4})\b/g, (_m, n: string) => `ms${n.padStart(4, '0')}`)
    .replace(/\bs[\s.\-_]{0,2}(\d{4})\b/g, 's$1');
}

function palavrasDe(texto: string): string[] {
  return preparar(texto)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 1 && !VAZIAS.has(p) && !(/^\d{1,2}$/.test(p) && p !== '13'));
}

const radicaisDe = (texto: string) => palavrasDe(texto).map(radical);

/** Expressões do dia a dia traduzidas para o vocabulário dos verbetes. */
const SINONIMOS: Array<[RegExp, string]> = [
  [/\b(mandar|mandei|mandou|mandado)\b.*?\bembora\b|\bdemiti\w*|\bdemitir\b|\bdispensa(r|do)?\b|\bdemissao\b/, 'rescisao desligamento s2299'],
  [/\bholerite\b|\bcontracheque\b/, 'recibo demonstrativo remuneracao s1200'],
  [/\bimposto de renda\b|\bleao\b/, 'irrf'],
  [/\bdecimo terceiro\b|\b13 salario\b|\bgratificacao natalina\b/, '13 decimo terceiro'],
  [/\bconsignado\b|\bemprestimo\b/, 'consignado credito trabalhador 9253'],
  [/\bfolha\b.*\b(nao )?fech\w*|\bfech\w*\b.*\bfolha\b/, 'fechamento s1299'],
  [/\breabri\w*|\breabertura\b/, 'reabertura s1298'],
  [/\bfundo de garantia\b/, 'fgts'],
  [/\bcontrat(ar|ei|ando|acao)\b|\b(registrar|registro)\b.*\b(funcionario|empregado)\b|\badmiti\w*/, 'admissao s2200'],
  [/\batestado\b|\bencostado\b|\blicenca\b/, 'afastamento s2230'],
  [/\baumento\b|\bpromoc\w*/, 'alteracao contratual salario s2206'],
  [/\bendereco\b/, 'dados cadastrais s2205'],
  [/\bapag(ar|uei)\b|\bcancelar\b|\bexclui\w*|\bdeletar\b/, 'exclusao s3000'],
  [/\bcorrig\w*|\bconsert\w*|\berrei\b|\bretific\w*/, 'retificacao corrigir'],
  [/\bfuncionari\w*|\bcolaborador\w*/, 'empregado trabalhador'],
  [/\bxml\b|\bbaix(ar|o)\b/, 'download xml'],
  [/\bbat(e|em|eu)\b|\bdiferen\w*/, 'divergencia diferenca'],
  [/\bpatrao\b|\bfirma\b/, 'empregador'],
  [/\brfb\b/, 'receita federal'],
];

interface Conceito {
  radicais: string[];
  /** Termos vindos só de sinônimo pesam um pouco menos que o que a pessoa escreveu. */
  proprios: Set<string>;
}

function conceitos(consulta: string): Conceito[] {
  let resto = preparar(consulta);
  const lista: Conceito[] = [];
  const porSinonimo: Conceito[] = [];
  for (const [padrao, expansao] of SINONIMOS) {
    const achado = padrao.exec(resto);
    if (!achado) continue;
    const proprios = new Set(radicaisDe(achado[0]));
    porSinonimo.push({ radicais: [...new Set([...proprios, ...radicaisDe(expansao)])], proprios });
    resto = resto.replace(padrao, ' ');
  }
  for (const r of new Set(radicaisDe(resto))) {
    const numero = /^(?:s|ms)?0*(\d{3,4})$/.exec(r)?.[1];
    // Número solto vale tanto como evento quanto como mensagem.
    const variantes = /^\d+$/.test(r) && numero ? [r, `s${numero}`, `ms${numero.padStart(4, '0')}`] : [r];
    lista.push({ radicais: variantes, proprios: new Set(variantes) });
  }
  return [...porSinonimo, ...lista].filter((c) => c.radicais.length);
}

// ------------------------------------------------------------------ índice

interface Documento {
  verbete: VerbeteEsocial;
  frequencia: Map<string, number>;
  /** Termos presentes no título ou nas palavras-chave. */
  fortes: Set<string>;
  tamanho: number;
}

interface Indice {
  documentos: Documento[];
  porTermo: Map<string, number>;
  tamanhoMedio: number;
}

let cache: Indice | undefined;

function indice(): Indice {
  if (cache) return cache;
  const documentos = todos().map((verbete): Documento => {
    const frequencia = new Map<string, number>();
    let tamanho = 0;
    const somar = (texto: string, peso: number) => {
      for (const t of radicaisDe(texto)) {
        frequencia.set(t, (frequencia.get(t) ?? 0) + peso);
        tamanho += peso;
      }
    };
    somar(verbete.titulo, 3);
    somar(verbete.palavras.join(' '), 3);
    somar(verbete.resumo, 1.5);
    somar([...verbete.detalhes, ...(verbete.comoAgir ?? [])].join(' '), 0.5);
    return { verbete, frequencia, tamanho, fortes: new Set(radicaisDe(`${verbete.titulo} ${verbete.palavras.join(' ')}`)) };
  });
  const porTermo = new Map<string, number>();
  for (const d of documentos) for (const t of d.frequencia.keys()) porTermo.set(t, (porTermo.get(t) ?? 0) + 1);
  cache = { documentos, porTermo, tamanhoMedio: documentos.reduce((a, d) => a + d.tamanho, 0) / documentos.length };
  return cache;
}

/** Palavras que aparecem em quase toda pergunta e não dizem de qual assunto se trata. */
const GENERICOS = new Set(radicaisDe('empregado trabalhador funcionario empresa'));

const K1 = 1.2;
const B = 0.6;
/**
 * Fração mínima do "peso" da pergunta que o verbete precisa cobrir. Em pergunta curta com palavra
 * que a base desconhece, essa palavra provavelmente é o assunto: exige-se mais do restante.
 */
const COBERTURA_MINIMA = 0.45;
const COBERTURA_COM_DESCONHECIDA = 0.6;

function pesquisar(consulta: string, limite: number, categoria?: Categoria, minimoFixo?: number): Resultado[] {
  const { documentos, porTermo, tamanhoMedio } = indice();
  const pergunta = conceitos(consulta);
  if (!pergunta.length || limite <= 0) return [];
  const idf = (t: string) => {
    const n = porTermo.get(t) ?? 0;
    return Math.log(1 + (documentos.length - n + 0.5) / (n + 0.5));
  };
  // O peso de um conceito é o do termo mais comum dele; termo desconhecido pesa o máximo.
  const pesos = pergunta.map((c) => {
    const conhecidos = c.radicais.filter((t) => porTermo.has(t));
    const peso = conhecidos.length ? Math.min(...conhecidos.map(idf)) : idf('');
    return c.radicais.some((t) => GENERICOS.has(t)) ? peso * 0.4 : peso;
  });
  const total = pesos.reduce((a, b) => a + b, 0);
  const desconhecida = pergunta.length <= 3 && pergunta.some((c) => !c.radicais.some((t) => porTermo.has(t)));
  const minimo = minimoFixo ?? (desconhecida ? COBERTURA_COM_DESCONHECIDA : COBERTURA_MINIMA);

  const achados: Resultado[] = [];
  for (const d of documentos) {
    if (categoria && d.verbete.categoria !== categoria) continue;
    let pontos = 0;
    let coberto = 0;
    let forte = false;
    pergunta.forEach((c, i) => {
      let melhor = 0;
      for (const t of c.radicais) {
        const f = d.frequencia.get(t);
        if (!f) continue;
        const tf = (f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.tamanho) / tamanhoMedio));
        melhor = Math.max(melhor, idf(t) * tf * (c.proprios.has(t) ? 1 : 0.8) * (GENERICOS.has(t) ? 0.4 : 1));
        if (d.fortes.has(t)) forte = true;
      }
      if (melhor > 0) {
        pontos += melhor;
        coberto += pesos[i];
      }
    });
    const cobertura = coberto / total;
    if (!forte || cobertura < minimo) continue;
    achados.push({ ...d.verbete, pontuacao: Math.round(pontos * cobertura * 1000) / 1000 });
  }
  achados.sort((a, b) => b.pontuacao - a.pontuacao || a.id.localeCompare(b.id));
  const corte = (achados[0]?.pontuacao ?? 0) * 0.35;
  return achados.filter((a) => a.pontuacao >= corte).slice(0, limite);
}

export function buscarConhecimento(consulta: string, limite = 5): Resultado[] {
  return pesquisar(consulta, limite);
}

// ------------------------------------------------------------------ ferramentas

const DEFINICOES: FerramentaIa[] = [
  {
    nome: 'consultar_conhecimento_esocial',
    descricao:
      'Consulta a base local sobre eSocial, folha e departamento pessoal: eventos, prazos, fechamento, retificação, incidências, rubricas, cálculos e totalizadores. Use para regras e procedimentos; não traz dados da empresa.',
    parametros: {
      type: 'object',
      properties: {
        consulta: { type: 'string', description: 'Pergunta ou assunto, em português.' },
        categoria: { type: 'string', enum: CATEGORIAS, description: 'Restringe a uma categoria.' },
      },
      required: ['consulta'],
      additionalProperties: false,
    },
  },
  {
    nome: 'explicar_rejeicao_esocial',
    descricao:
      'Explica rejeição ou advertência do eSocial pelo número da mensagem (ex.: 620 ou MS0620), pelo cdResposta ou pelo texto recebido, com causa provável e correção.',
    parametros: {
      type: 'object',
      properties: {
        codigo: { type: 'string', description: 'Número da mensagem ou do cdResposta.' },
        mensagem: { type: 'string', description: 'Texto do retorno do eSocial, sem CPF nem nomes.' },
      },
      additionalProperties: false,
    },
  },
];

const enxuto = (v: VerbeteEsocial) => ({
  titulo: v.titulo,
  categoria: v.categoria,
  resumo: v.resumo,
  detalhes: v.detalhes,
  comoAgir: v.comoAgir,
  fontes: v.fontes,
});

function texto(valor: unknown, nome: string): string | undefined {
  if (valor === undefined || valor === null || valor === '') return undefined;
  if (typeof valor !== 'string' && typeof valor !== 'number') throw new Error(`O argumento "${nome}" deve ser um texto.`);
  return String(valor).trim().slice(0, 1000) || undefined;
}

function responder(achados: VerbeteEsocial[], semResultado: string, fonte: FonteVerbete) {
  return {
    dados: achados.length
      ? { conferidoEm: CONFERIDO_EM, encontrados: achados.map(enxuto) }
      : { conferidoEm: CONFERIDO_EM, encontrados: [], aviso: semResultado, fontes: [fonte] },
  };
}

function explicar(codigo: string | undefined, mensagem: string | undefined) {
  if (!codigo && !mensagem) throw new Error('Informe o código ou a mensagem da rejeição.');
  // O número também pode vir dentro do próprio texto do retorno ("MS0620 - ...").
  const citado = codigo ?? /\bms[\s.\-_]*(\d{1,4})/i.exec(mensagem ?? '')?.[1];
  const numero = citado ? Number(/^\s*(?:ms)?[\s.\-_]*(\d{1,4})/i.exec(citado)?.[1]) : NaN;
  let achados: VerbeteEsocial[] = [];
  if (Number.isInteger(numero)) {
    const comPrefixo = /^\s*ms/i.test(citado ?? '');
    achados = [...REJEICOES_VERBETES, ...(comPrefixo ? [] : [CODIGOS_RESPOSTA])].filter((v) => v.codigos?.includes(numero));
  }
  // O texto do retorno é longo e cheio de parâmetros: exige-se cobertura menor que numa pergunta.
  if (!achados.length && mensagem) achados = pesquisar(mensagem, 3, 'rejeicao', 0.35);
  return responder(
    achados,
    'Esta rejeição não está na base local. Não presuma a causa: procure o número no documento "Mensagens do Sistema" do eSocial e leia o texto completo e a localização do retorno.',
    F.mensagens,
  );
}

export const moduloConhecimento: ModuloFerramentas = {
  definicoes: DEFINICOES,
  executar(nome, args) {
    if (nome === 'consultar_conhecimento_esocial') {
      const consulta = texto(args.consulta, 'consulta');
      if (!consulta) throw new Error('Informe o que deseja consultar.');
      const categoria = texto(args.categoria, 'categoria');
      if (categoria && !CATEGORIAS.includes(categoria as Categoria)) {
        throw new Error(`Categoria inválida. Use uma destas: ${CATEGORIAS.join(', ')}.`);
      }
      return responder(
        pesquisar(consulta, 3, categoria as Categoria | undefined),
        'Nada encontrado na base local sobre isso. Não responda de memória: oriente a conferir a fonte oficial.',
        F.documentacao,
      );
    }
    if (nome === 'explicar_rejeicao_esocial') {
      return explicar(texto(args.codigo, 'codigo'), texto(args.mensagem, 'mensagem'));
    }
    throw new Error(`Ferramenta desconhecida: ${nome}`);
  },
};
