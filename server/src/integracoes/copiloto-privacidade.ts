/**
 * Privacidade do Copiloto: o provedor de IA só enxerga apelidos ("Trabalhador #1",
 * "Matrícula #1", CPF parcial). O apelido volta a ser o dado real apenas aqui, no
 * computador do escritório, na hora de mostrar a resposta.
 */
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { empregador } from '../dominio/cadastros.js';
import { Dados, str } from '../dominio/dados.js';
import { listarTrabalhadores } from '../servicos/consultas.js';
import { desc, txt } from '../xml/arvore.js';

const CHAVES_CPF = new Set(['cpf', 'cpfTrab', 'cpfVal', 'cpfBenef', 'cpf_trabalhador']);
const CHAVES_NOME_TRAB_DIRETA = new Set(['nmTrab', 'nomeTrabalhador', 'trab', 'nmDep']);
const CHAVES_CONTEXTO_TRAB = new Set([
  'cpf',
  'cpfVal',
  'cpfTrab',
  'matricula',
  'matriculaVal',
  'vinculos',
  'dependentesIrrf',
  'admissao',
  'desligamento',
  'categoria',
  'situacao',
  'remuneracoes',
]);
const PAIS_NAO_TRAB = new Set(['empresa', 'rubricas', 'rubrica', 'alertas', 'checklistOnboarding', 'monitorEnvios']);

export const APELIDO_EMPRESA = 'Razão Social #1';
const APELIDO_DOCUMENTO = 'CNPJ #1';

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const chaveNome = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

export function mascararCpfEmTexto(texto: string): string {
  // Formatado, com espaços ou corrido. A vírgula não é separador, para não confundir com dinheiro.
  let s = texto.replace(
    /(?<![\d.,])\d{3}[. ]?(\d{3})[. ]?(\d{3}) ?[-–./ ]? ?\d{2}(?![\d]|[.,]\d)/g,
    '***.$1.$2-**',
  );
  s = s.replace(/(?<!\d)\d{3}\.(\d{3})\.(\d{3})-\d{2}(?!\d)/g, '***.$1.$2-**');
  return s.replace(/(?<!\d)\d{3}(\d{3})(\d{3})\d{2}(?!\d)/g, '***.$1.$2-**');
}

export function mascararCpfCampo(valor: string): string {
  const dig = valor.replace(/\D/g, '');
  if (dig.length === 11) return `***.${dig.slice(3, 6)}.${dig.slice(6, 9)}-**`;
  return mascararCpfEmTexto(valor);
}

function apelidoParaNome(nomeBruto: string, mapa: Map<string, string>): string {
  const limpo = nomeBruto.trim();
  if (!limpo || /^(Trabalhador|Dependente) #\d+$/i.test(limpo)) return limpo;
  const chave = chaveNome(limpo);
  let apelido = mapa.get(chave);
  if (!apelido) {
    apelido = `Trabalhador #${new Set(mapa.values()).size + 1}`;
    mapa.set(chave, apelido);
  }
  return apelido;
}

function ehObjetoVal(o: Record<string, unknown>): boolean {
  return (
    'v' in o &&
    'o' in o &&
    typeof o.o === 'string' &&
    (o.o === 'xml' || o.o === 'calculado' || o.o === 'complementado' || o.o === 'ausente')
  );
}

function ehObjetoTrabalhador(o: Record<string, unknown>, chavePai?: string): boolean {
  if (chavePai && PAIS_NAO_TRAB.has(chavePai)) return false;
  if (chavePai === 'trabalhador' || chavePai === 'trabalhadores') return true;
  return Object.keys(o).some((k) => CHAVES_CONTEXTO_TRAB.has(k));
}

/** Expressão que casa o nome com ou sem acento e com qualquer espaçamento. */
function padraoNome(nomeNorm: string): string {
  const classes: Record<string, string> = {
    A: '[AÁÀÂÃÄ]',
    E: '[EÉÈÊË]',
    I: '[IÍÌÎÏ]',
    O: '[OÓÒÔÕÖ]',
    U: '[UÚÙÛÜ]',
    C: '[CÇ]',
    N: '[NÑ]',
  };
  let out = '';
  for (const ch of nomeNorm) {
    if (ch === ' ') out += '\\s+';
    else out += classes[ch] ?? ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return out;
}

const comFronteira = (alternativas: string) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternativas})(?![\\p{L}\\p{N}_])`, 'giu');

function substituirNomesConhecidos(texto: string, mapa: Map<string, string>): string {
  const nomes = [...mapa.keys()].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
  if (!nomes.length || texto.length < 3) return texto;
  return texto.replace(comFronteira(nomes.map(padraoNome).join('|')), (achado) => mapa.get(chaveNome(achado)) ?? achado);
}

/**
 * Mascara dados pessoais (CPFs, nomes e razão social) preservando valores, códigos de
 * rubrica, eventos e divergências. `mapaNomes` acumula os apelidos entre chamadas.
 */
export function mascararPii(valor: unknown, mapaNomes: Map<string, string> = new Map()): unknown {
  const ehNome = (chave?: string, objPai?: Record<string, unknown>, chavePai?: string) =>
    !!chave &&
    (CHAVES_NOME_TRAB_DIRETA.has(chave) || (chave === 'nome' && !!objPai && ehObjetoTrabalhador(objPai, chavePai)));
  const ehRazaoSocial = (chave?: string, chavePai?: string) =>
    chave === 'nomeEmpresa' || chave === 'razaoSocial' || (chavePai === 'empresa' && chave === 'nome');

  // Passo 1: registrar os nomes antes, para que textos livres anteriores ao campo recebam o mesmo apelido.
  const razoes = new Set<string>();
  const coletar = (v: unknown, chave?: string, objPai?: Record<string, unknown>, chavePai?: string): void => {
    if (typeof v === 'string') {
      if (ehNome(chave, objPai, chavePai)) apelidoParaNome(v, mapaNomes);
      else if (ehRazaoSocial(chave, chavePai) && v.trim().length >= 3) razoes.add(v.trim());
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) coletar(item, undefined, undefined, chave);
      return;
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (ehObjetoVal(o) && typeof o.v === 'string') {
        coletar(o.v, chave, objPai, chavePai);
        return;
      }
      for (const [k, val] of Object.entries(o)) coletar(val, k, o, chave);
    }
  };
  coletar(valor);

  const textoLivre = (v: string) => {
    let s = mascararCpfEmTexto(v);
    for (const razao of razoes) s = s.replace(comFronteira(padraoNome(chaveNome(razao))), APELIDO_EMPRESA);
    return substituirNomesConhecidos(s, mapaNomes);
  };

  const escalar = (v: string, chave?: string, objPai?: Record<string, unknown>, chavePai?: string): string => {
    if (chave && CHAVES_CPF.has(chave)) return mascararCpfCampo(v);
    if (ehNome(chave, objPai, chavePai)) return apelidoParaNome(v, mapaNomes);
    if (ehRazaoSocial(chave, chavePai)) return v.trim() ? APELIDO_EMPRESA : v;
    if (chavePai === 'empresa' && chave === 'documento') return v.trim() ? APELIDO_DOCUMENTO : v;
    return textoLivre(v);
  };

  const caminhar = (v: unknown, chave?: string, objPai?: Record<string, unknown>, chavePai?: string): unknown => {
    if (typeof v === 'string') return escalar(v, chave, objPai, chavePai);
    if (Array.isArray(v)) return v.map((item) => caminhar(item, undefined, undefined, chave));
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      // Objeto `Val` ({v, o}) diretamente em um campo de CPF, nome ou empresa.
      if (ehObjetoVal(o) && typeof o.v === 'string') return { ...o, v: escalar(o.v, chave, objPai, chavePai) };
      const copia: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(o)) copia[k] = caminhar(val, k, o, chave);
      return copia;
    }
    return v;
  };

  return caminhar(valor);
}

// ------------------------------------------------------------------ Apelidos da empresa selecionada

/** Partículas e palavras de folha que também são nome ou sobrenome: nunca valem sozinhas. */
const NUNCA_SOZINHAS = new Set(
  ('DA DE DO DAS DOS E DI DU VAN VON FILHO FILHA NETO NETA JUNIOR SOBRINHO TRABALHADOR TRABALHADORA APRENDIZ ' +
    'SOCIO SOCIA ESTAGIARIO ESTAGIARIA FUNCIONARIO FUNCIONARIA EMPREGADO EMPREGADA SINTETICO SINTETICA ' +
    'UM DOIS TRES QUATRO DIAS MES PAZ LUZ SOL MAR BASE TOTAL VALOR').split(' '),
);
/** Nomes que também são palavras comuns: só contam com inicial maiúscula. */
const TAMBEM_PALAVRA = new Set(
  'VITORIA ROSA BELA FRANCO BRANCO LEAL BOM CAMPOS RAMOS CRUZ COSTA LIMA PINTO PRADO SERRA ROCHA MATOS PENA'.split(' '),
);

export interface Privacidade {
  ativa: boolean;
  /** Para pergunta e histórico: pega também primeiro nome e sobrenome digitados à mão. */
  mascararTexto(texto: string): string;
  /** Para resultados de ferramentas. */
  mascarar(valor: unknown): unknown;
  /** Volta os apelidos ao dado real, somente para exibir nesta máquina. */
  desmascarar(texto: string): string;
  desmascararValor<T>(valor: T): T;
  /** Traduz apelidos recebidos do modelo nos argumentos das ferramentas. */
  resolverArgumentos(args: Record<string, unknown>): Record<string, unknown>;
}

function mapearTextos<T>(valor: T, f: (s: string) => string): T {
  if (typeof valor === 'string') return f(valor) as T;
  if (Array.isArray(valor)) return valor.map((v) => mapearTextos(v, f)) as T;
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mapearTextos(v, f)])) as T;
  }
  return valor;
}

const identidade: Privacidade = {
  ativa: false,
  mascararTexto: (t) => t,
  mascarar: (v) => v,
  desmascarar: (t) => t,
  desmascararValor: (v) => v,
  resolverArgumentos: (a) => a,
};

/** Quem já recebeu apelido, na ordem. Mantém "Trabalhador #3" sendo a mesma pessoa quando a base muda. */
export interface OrdemApelidos {
  cpfs: string[];
  matriculas: string[];
}

export function criarPrivacidade(
  arm: Armazenamento,
  tab: Tabelas,
  empresa: string,
  ativa: boolean,
  ordem?: OrdemApelidos,
): Privacidade {
  if (!ativa) return identidade;

  const d = new Dados(arm.db, empresa);
  const mapaNomes = new Map<string, string>();
  const reais = new Map<string, string>(); // apelido -> dado real
  const matriculas = new Map<string, string>(); // matrícula real -> apelido
  const cpfs = new Map<string, string | null>(); // CPF mascarado -> CPF real (null se ambíguo)
  const nomesPorCpf = new Map<string, string[]>();

  const pessoas = listarTrabalhadores(arm.db, tab, empresa);
  // Matrícula que saiu da base continua ocupando o número dela.
  for (const m of ordem?.matriculas ?? []) {
    const apelido = `Matrícula #${matriculas.size + 1}`;
    matriculas.set(m, apelido);
    reais.set(apelido, m);
  }
  const registrarNome = (cpf: string, nome: string) => {
    const lista = nomesPorCpf.get(cpf) ?? [];
    if (!lista.some((n) => chaveNome(n) === chaveNome(nome))) lista.push(nome);
    nomesPorCpf.set(cpf, lista);
  };
  for (const p of pessoas) {
    const nome = str(p.nome);
    if (nome) registrarNome(p.cpf, nome);
    const mascara = mascararCpfCampo(p.cpf);
    cpfs.set(mascara, cpfs.has(mascara) && cpfs.get(mascara) !== p.cpf ? null : p.cpf);
    if (p.matricula && !matriculas.has(p.matricula)) {
      const apelido = `Matrícula #${matriculas.size + 1}`;
      matriculas.set(p.matricula, apelido);
      reais.set(apelido, p.matricula);
    }
  }
  // Nomes antigos ou que só aparecem em um evento também precisam ser reconhecidos.
  for (const tipo of ['S-2200', 'S-2205', 'S-2300'] as const) {
    for (const ev of d.todos(tipo)) {
      for (const bloco of desc(ev.raiz, 'trabalhador')) {
        const nome = txt(bloco, 'nmTrab');
        if (nome && ev.cpf) registrarNome(ev.cpf, nome);
      }
    }
  }

  const parciais = new Map<string, Set<string>>(); // trecho do nome -> apelidos possíveis
  const conhecidos = ordem?.cpfs ?? [];
  const emOrdem = [...conhecidos, ...[...nomesPorCpf.keys()].filter((c) => !conhecidos.includes(c))];
  for (const cpf of emOrdem) {
    const nomes = nomesPorCpf.get(cpf);
    if (!nomes) {
      // Pessoa excluída da base: o número fica reservado para não passar a outra.
      mapaNomes.set(`\u0000${cpf}`, `Trabalhador #${new Set(mapaNomes.values()).size + 1}`);
      continue;
    }
    const apelido = apelidoParaNome(nomes[0]!, mapaNomes);
    reais.set(apelido, nomes[0]!);
    for (const nome of nomes) {
      mapaNomes.set(chaveNome(nome), apelido);
      const partes = chaveNome(nome).split(' ');
      const uteis = partes.filter((p) => p.length >= 3 && !NUNCA_SOZINHAS.has(p));
      const trechos = [...uteis];
      if (partes.length > 2) {
        trechos.push(`${partes[0]} ${partes[1]}`, `${partes[0]} ${partes[partes.length - 1]}`);
      }
      for (const t of trechos) {
        if (t.length < 3) continue;
        const donos = parciais.get(t) ?? new Set<string>();
        donos.add(apelido);
        parciais.set(t, donos);
      }
    }
  }

  if (ordem) {
    ordem.cpfs = emOrdem;
    ordem.matriculas = [...matriculas.keys()];
  }

  const infoEmp = empregador(d, d.competencias()[0] ?? new Date().toISOString().slice(0, 7));
  const razao = str(infoEmp.nome)?.trim();
  const documento = str(infoEmp.documento)?.trim();
  const termosEmpresa: Array<[RegExp, string]> = [];
  if (razao && razao.length >= 3) {
    reais.set(APELIDO_EMPRESA, razao);
    const curto = razao.replace(/\s+(LTDA\.?|ME|EPP|EIRELI|S\/?A\.?|SLU)(\s|$).*$/i, '').trim();
    for (const t of new Set([razao, curto])) {
      if (t.length >= 5) termosEmpresa.push([comFronteira(padraoNome(chaveNome(t))), APELIDO_EMPRESA]);
    }
  }
  const dig = (documento ?? empresa.split(':')[1] ?? '').replace(/\D/g, '');
  if (dig.length >= 8) {
    reais.set(APELIDO_DOCUMENTO, documento ?? dig);
    // Raiz de 8 dígitos, com ou sem pontuação, seguida ou não de filial e dígitos verificadores.
    const raiz = `${dig.slice(0, 2)}\\.?${dig.slice(2, 5)}\\.?${dig.slice(5, 8)}`;
    termosEmpresa.push([new RegExp(`(?<![\\d.])${raiz}(?:\\/?\\d{4}-?\\d{2})?(?!\\d)`, 'g'), APELIDO_DOCUMENTO]);
  }

  const apelidoParcial = (chave: string): string | undefined => {
    const donos = parciais.get(chave);
    if (!donos) return undefined;
    const lista = [...donos];
    return lista.length === 1 ? lista[0] : `[nome comum a ${lista.join(' e ')}]`;
  };

  const trocarParciais = (texto: string, dePergunta: boolean): string => {
    const chaves = [...parciais.keys()].sort((a, b) => b.length - a.length);
    if (!chaves.length) return texto;
    return texto.replace(comFronteira(chaves.map(padraoNome).join('|')), (achado: string, pos: number) => {
      const chave = chaveNome(achado);
      const maiuscula = achado[0] !== achado[0]!.toLowerCase();
      if (!chave.includes(' ')) {
        // Em dados do sistema só vale com inicial maiúscula; na pergunta, também em minúsculas.
        if ((!dePergunta || TAMBEM_PALAVRA.has(chave)) && !maiuscula) return achado;
        if (dePergunta && TAMBEM_PALAVRA.has(chave) && /(^|[.!?]\s*)$/.test(texto.slice(0, pos))) return achado;
      }
      return apelidoParcial(chave) ?? achado;
    });
  };

  const trocarMatriculas = (texto: string): string =>
    texto.replace(/(v[ií]nculo \()([^)]+)(\))/gi, (tudo, a: string, m: string, b: string) => (matriculas.has(m) ? a + matriculas.get(m) + b : tudo)).replace(
      /(matr[ií]culas?|matr\.)(\s*(?:n[º°.]|:|#)?\s*)([A-Za-z0-9._/-]*[A-Za-z0-9])/gi,
      (tudo, rotulo: string, meio: string, valor: string) => {
        const apelido = matriculas.get(valor);
        return apelido && !meio.includes('#') ? `${rotulo} ${apelido}` : tudo;
      },
    );

  const texto = (t: string, dePergunta: boolean): string => {
    let s = t;
    // O Id do evento carrega a raiz do CNPJ do empregador.
    s = s.replace(/\bID[12][0-9A-Z]{14}\d{19}\b/g, '[id do evento]');
    for (const [padrao, apelido] of termosEmpresa) s = s.replace(padrao, apelido);
    s = mascararCpfEmTexto(s);
    s = substituirNomesConhecidos(trocarMatriculas(s), mapaNomes);
    return trocarParciais(s, dePergunta);
  };

  const mascarar = (valor: unknown): unknown => {
    const base = mascararPii(valor, mapaNomes);
    const caminhar = (v: unknown, chave?: string): unknown => {
      if (typeof v === 'string') {
        if (chave === 'matricula' || chave === 'matriculaVal' || chave === 'mat') return matriculas.get(v) ?? (v ? 'Matrícula não listada' : v);
        if (chave === 'nascimento') return '[omitido]';
        return texto(v, false);
      }
      if (Array.isArray(v)) return v.map((x) => caminhar(x, chave));
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (ehObjetoVal(o) && typeof o.v === 'string') return { ...o, v: caminhar(o.v, chave) };
        // Campo de relatório ({ rotulo, val }): o assunto está no rótulo, não na chave.
        const rotulo = typeof o.rotulo === 'string' ? semAcento(o.rotulo).toLowerCase() : '';
        const assunto = /^matricula/.test(rotulo) ? 'matricula' : /nascimento/.test(rotulo) ? 'nascimento' : undefined;
        return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, caminhar(x, k === 'val' && assunto ? assunto : k)]));
      }
      return v;
    };
    return caminhar(base);
  };

  const desmascarar = (t: string): string =>
    t
      .replace(/\b(Trabalhador|Matr[ií]cula|Raz[ãa]o Social|CNPJ)\s*(?:n[º°]\s*)?#\s*(\d+)/gi, (tudo, tipo: string, n: string) => {
        const base = semAcento(tipo).toLowerCase();
        const rotulo = base.startsWith('trab') ? 'Trabalhador' : base.startsWith('matr') ? 'Matrícula' : base === 'cnpj' ? 'CNPJ' : 'Razão Social';
        return reais.get(`${rotulo} #${n}`) ?? tudo;
      })
      .replace(/\*{3}\.\d{3}\.\d{3}-\*{2}/g, (m) => {
        const c = cpfs.get(m);
        return c ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : m;
      });

  return {
    ativa: true,
    mascararTexto: (t) => texto(t, true),
    mascarar,
    desmascarar,
    desmascararValor: (v) => mapearTextos(v, desmascarar),
    resolverArgumentos: (args) =>
      mapearTextos(args, (s) => {
        const mascara = /^\*{3}\.\d{3}\.\d{3}-\*{2}$/.exec(s.trim());
        if (mascara && cpfs.get(s.trim()) === null) throw new Error('Identificador ambíguo. Informe a matrícula.');
        return desmascarar(s);
      }),
  };
}

// ------------------------------------------------------------------ Desmascaramento em streaming

const PREFIXOS = ['trabalhador #', 'matrícula #', 'matricula #', 'razão social #', 'razao social #', 'cnpj #'];

/** Posição a partir da qual o fim do texto ainda pode virar um apelido com o próximo pedaço. */
function inicioDeApelidoIncompleto(texto: string): number {
  for (let i = Math.max(0, texto.length - 24); i < texto.length; i++) {
    if (i > 0 && /\p{L}/u.test(texto[i - 1]!) && /\p{L}/u.test(texto[i]!)) continue;
    const resto = texto.slice(i);
    const baixo = resto.toLowerCase();
    if (PREFIXOS.some((p) => p.startsWith(baixo) || (baixo.startsWith(p) && /^\d*$/.test(baixo.slice(p.length))))) return i;
    // CPF parcial: ***.456.789-**
    if (/^\*{1,3}$|^\*{3}\.\d{0,3}$|^\*{3}\.\d{3}\.\d{0,3}$|^\*{3}\.\d{3}\.\d{3}-\*?$/.test(resto)) return i;
  }
  return texto.length;
}

export function criarDesmascaradorStream(desmascarar: (texto: string) => string) {
  let resto = '';
  return {
    /** Devolve o trecho que já pode ir para a tela. */
    empurrar(delta: string): string {
      resto += delta;
      const corte = inicioDeApelidoIncompleto(resto);
      const pronto = resto.slice(0, corte);
      resto = resto.slice(corte);
      return pronto ? desmascarar(pronto) : '';
    },
    finalizar(): string {
      const saida = resto ? desmascarar(resto) : '';
      resto = '';
      return saida;
    },
    descartar(): void {
      resto = '';
    },
  };
}
