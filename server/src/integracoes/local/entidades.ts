/** Extrai da pergunta competência, trabalhador, rubrica, evento, tributo e demais recortes. */
import { competenciaSeguinte } from '../../calculo/regras.js';
import { type Contexto, type Pessoa, type Rubrica } from './contexto.js';
import { canonizar, COMUNS, corrigir, distancia, ehPalavraConhecida, MESES, MESES_CURTOS, normalizar } from './texto.js';

export type Medida = 'liquido' | 'proventos' | 'descontos' | 'inss' | 'fgts' | 'irrf';
export type Movimento = 'admitidos' | 'desligados' | 'ferias' | 'afastados';

export interface Entidades {
  /** Competências pedidas que existem na base, na ordem em que foram citadas. */
  competencias: string[];
  /** Competências pedidas que não foram importadas. */
  faltantes: string[];
  /** Explicação de como um termo relativo foi resolvido. */
  notas: string[];
  intervalo: boolean;
  trabalhador?: Pessoa;
  ambiguos?: Pessoa[];
  nomeDesconhecido?: string;
  rubrica?: Rubrica;
  evento?: string;
  tributo?: 'inss' | 'fgts' | 'irrf';
  medida?: Medida;
  ordem?: 'maior' | 'menor';
  movimento?: Movimento;
  /** AAAA-MM do vencimento, quando a pergunta é sobre o que vence em um mês. */
  vencimentoEm?: string;
  limite?: number;
  /** "ganha mais de 5 mil". */
  filtro?: { op: '>' | '<'; valor: number };
  /** A pergunta quer a lista dos descontos, não o total. */
  soDescontos?: boolean;
  /** Nome de rubrica citado que não existe nesta empresa. */
  termoRubrica?: string;
  /** Comparação "com o mês anterior": o anterior é a base, não o mês analisado. */
  contraAnterior?: boolean;
}

export interface Leitura {
  /** Texto normalizado, corrigido e com sinônimos unificados. */
  texto: string;
  /** Texto com nomes, meses e códigos trocados por marcadores, para o classificador. */
  modelo: string;
  entidades: Entidades;
}

const mesAnterior = (c: string) => {
  const [a, m] = c.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
};

// ------------------------------------------------------------------ trabalhador
/** "Marco" é nome em "o Marco ganhou" e mês em "folha de março". */
const usadoComoNome = (tokens: string[], parte: string, nome: string[]) =>
  tokens.some((t, i) => t === parte && (/^(o|do|ao|pro|seu)$/.test(tokens[i - 1] ?? '') || nome.includes(tokens[i + 1] ?? '')));
function acharTrabalhador(ctx: Contexto, texto: string): { achado?: Pessoa; ambiguos?: Pessoa[]; usados: Set<string> } {
  const usados = new Set<string>();
  const pessoas = ctx.pessoas();
  const digitos = texto.match(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/)?.[0].replace(/\D/g, '');
  const porCpf = digitos ? pessoas.find((p) => p.cpf === digitos) : undefined;
  if (porCpf) return { achado: porCpf, usados };
  const tokens = texto.split(' ').map((t) => t.replace(/[^a-z0-9]/g, ''));
  const porMat = pessoas.filter((p) => {
    const m = p.matricula ? normalizar(p.matricula) : '';
    return !!m && /\d/.test(m) && (tokens.includes(m) ? /[a-z]/.test(m) || /matricula/.test(texto) : false);
  });
  if (porMat.length === 1) {
    usados.add(normalizar(porMat[0].matricula!));
    return { achado: porMat[0], usados };
  }

  const pontuados = pessoas
    .map((p) => {
      let pontos = 0;
      let distintivo = false;
      let casados = 0;
      const palavras: string[] = [];
      const partes = normalizar(p.nome ?? '').split(' ').filter((x) => x.length >= 2 && !/^(de|da|do|das|dos|e)$/.test(x));
      for (const parte of partes) {
        const exato = tokens.includes(parte) && !(MESES.includes(parte) && !usadoComoNome(tokens, parte, partes));
        const aprox = !exato && parte.length >= 4
          ? tokens.find((t) => t.length >= 4 && !ehPalavraConhecida(t) && distancia(t, parte, 1) <= 1)
          : undefined;
        if (!exato && !aprox) continue;
        pontos += exato ? 1 : 0.8;
        casados++;
        palavras.push(exato ? parte : aprox!);
        if (!COMUNS.has(parte) && parte !== 'trabalhador' && parte !== 'trabalhadora') distintivo = true;
      }
      // "o trabalhador um": o último nome é palavra comum, mas vem colado ao tratamento
      const ultimo = partes.at(-1);
      const colado = !!ultimo && partes.length > 1 && new RegExp(`\\b${partes[0]} ${ultimo}\\b`).test(texto);
      return { p, pontos, palavras, ok: distintivo || casados >= 3 || colado };
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.pontos - a.pontos);
  if (!pontuados.length) return { usados };
  const melhores = pontuados.filter((x) => x.pontos >= pontuados[0].pontos - 0.05);
  for (const x of melhores) for (const w of x.palavras) usados.add(w);
  return melhores.length === 1 ? { achado: melhores[0].p, usados } : { ambiguos: melhores.map((x) => x.p), usados };
}

/** Palavra que ocupa o lugar de um nome ("o holerite do Joao") e não é de ninguém cadastrado. */
function nomeNaoCadastrado(texto: string): string | undefined {
  const re = /\b(?:o|a|do|da|de|ao|pro|pra) ([a-z]{3,})\b/g;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    const p = m[1];
    if (!ehPalavraConhecida(p) && !COMUNS.has(p) && corrigir(p) === p) return p;
    re.lastIndex = m.index + 1;
  }
  return undefined;
}

// ------------------------------------------------------------------ competência
interface Citada {
  pos: number;
  comp: string;
  nota?: string;
}

function acharCompetencias(ctx: Contexto, texto: string, anterior?: string): { citadas: Citada[]; vencimentoEm?: string; intervalo: boolean } {
  const citadas: Citada[] = [];
  let resto = texto;
  const consumir = (re: RegExp, fn: (m: RegExpExecArray) => Citada[] | undefined) => {
    for (const m of [...resto.matchAll(re)]) {
      const r = fn(m as RegExpExecArray);
      if (!r) continue;
      citadas.push(...r);
      resto = resto.slice(0, m.index) + ' '.repeat(m[0].length) + resto.slice(m.index! + m[0].length);
    }
  };
  const mensais = ctx.competencias.filter((c) => c.length === 7);
  const ultima = mensais[0];
  const anoRef = ultima?.slice(0, 4) ?? ctx.hoje.slice(0, 4);
  const anoCheio = (a: string) => (a.length === 2 ? `20${a}` : a);
  const doMes = (mes: number, ano?: string) => {
    const mm = String(mes).padStart(2, '0');
    if (ano) return `${anoCheio(ano)}-${mm}`;
    return mensais.find((c) => c.endsWith(`-${mm}`)) ?? `${anoRef}-${mm}`;
  };

  consumir(/\b(20\d\d)-(0[1-9]|1[0-2])\b/g, (m) => [{ pos: m.index, comp: `${m[1]}-${m[2]}` }]);
  consumir(/\b\d{1,2}\/(0?[1-9]|1[0-2])\/(20\d\d)\b/g, (m) => [{ pos: m.index, comp: doMes(+m[1], m[2]) }]);
  consumir(/\b(0?[1-9]|1[0-2])\/(20\d\d|\d\d)\b/g, (m) => [{ pos: m.index, comp: doMes(+m[1], m[2]) }]);
  consumir(/13salario(?: (?:de |do ano de )?(20\d\d))?/g, (m) =>
    m[1] ? [{ pos: m.index, comp: m[1] }] : undefined,
  );
  consumir(new RegExp(`\\b(${MESES.join('|')})\\b(?: ?/ ?| de | )?(20\\d\\d|\\d\\d\\b)?`, 'g'), (m) => [
    { pos: m.index, comp: doMes(MESES.indexOf(m[1]) + 1, m[2]) },
  ]);
  consumir(new RegExp(`\\b(${MESES_CURTOS.join('|')})(?: ?/ ?| de )(20\\d\\d|\\d\\d)\\b`, 'g'), (m) => [
    { pos: m.index, comp: doMes(MESES_CURTOS.indexOf(m[1]) + 1, m[2]) },
  ]);

  const atual = ctx.hoje.slice(0, 7);
  const relativo = (pos: number, pedido: string, nome: string): Citada[] => {
    if (mensais.includes(pedido)) return [{ pos, comp: pedido, nota: `"${nome}" é ${pedido.slice(5)}/${pedido.slice(0, 4)}.` }];
    if (!ultima) return [{ pos, comp: pedido }];
    return [{
      pos,
      comp: ultima,
      nota: `"${nome}" seria ${pedido.slice(5)}/${pedido.slice(0, 4)}, que não foi importado; usei a competência mais recente, ${ultima.slice(5)}/${ultima.slice(0, 4)}.`,
    }];
  };
  consumir(/\bmes passado\b/g, (m) => relativo(m.index, mesAnterior(atual), 'mês passado'));
  consumir(/\bmes anterior\b/g, (m) =>
    anterior && anterior.length === 7
      ? [{ pos: m.index, comp: mesAnterior(anterior) }]
      : relativo(m.index, mesAnterior(atual), 'mês anterior'),
  );
  consumir(/\b(este|esse|neste|nesse|deste|desse|no) mes( atual)?\b|\bmes atual\b|\bmes corrente\b/g, (m) => relativo(m.index, atual, 'este mês'));
  consumir(/\bproximo mes\b|\bmes que vem\b/g, (m) => [{ pos: m.index, comp: competenciaSeguinte(atual) }]);
  consumir(/\bultim[oa] (mes|competencia|folha)\b/g, (m) => (ultima ? [{ pos: m.index, comp: ultima }] : undefined));
  let intervalo = false;
  consumir(/\b(?:(?:no|em|de|durante o) (20\d\d)|(este|esse|no) ano)\b/g, (m) => {
    const ano = m[1] ?? ctx.hoje.slice(0, 4);
    if (citadas.length) return undefined;
    intervalo = true;
    const doAno = mensais.filter((c) => c.startsWith(ano)).reverse();
    return doAno.length ? doAno.map((comp) => ({ pos: m.index, comp })) : [{ pos: m.index, comp: `${ano}-01` }];
  });

  citadas.sort((a, b) => a.pos - b.pos);
  if (citadas.length === 2 && !/compar|diferenca|mudou|versus| vs /.test(texto) && /\b(de|entre|desde)\b.*\b(a|ate|e)\b/.test(texto)) {
    const [ini, fim] = [citadas[0].comp, citadas[1].comp].sort();
    const meio = mensais.filter((c) => c >= ini && c <= fim).reverse();
    if (meio.length >= 2) {
      intervalo = true;
      citadas.splice(0, 2, ...meio.map((comp, i) => ({ pos: i, comp })));
    }
  }

  // "o que vence em X" fala da data de pagamento, não da competência da folha
  let vencimentoEm: string | undefined;
  if (/\bvenc(e|em|er|eu|eram|imentos? (em|de|deste|desse|neste|nesse))\b/.test(texto)) {
    if (/\b(este|esse|neste|nesse|deste|desse) mes\b|\bmes atual\b|\bhoje\b|\bmes\b$/.test(texto)) vencimentoEm = atual;
    else if (/\b(proximo mes|mes que vem)\b/.test(texto)) vencimentoEm = competenciaSeguinte(atual);
    else if (/\bmes (passado|anterior)\b/.test(texto)) vencimentoEm = mesAnterior(atual);
    else {
      const m = texto.match(new RegExp(`\\b(?:em|no mes de) (${MESES.join('|')})\\b(?: de (20\\d\\d))?`));
      if (m) vencimentoEm = `${m[2] ?? anoRef}-${String(MESES.indexOf(m[1]) + 1).padStart(2, '0')}`;
    }
    if (vencimentoEm) return { citadas: [], vencimentoEm, intervalo: false };
  }
  return { citadas, intervalo };
}

// ------------------------------------------------------------------ rubrica
function acharRubrica(ctx: Contexto, texto: string): Rubrica | undefined {
  const rubricas = ctx.rubricas();
  const cod = texto.match(/\b(?:rubrica|verba|codigo)(?: de codigo| numero| n)? ([a-z]*\d[a-z0-9]*)\b/)?.[1];
  if (cod) return rubricas.find((r) => normalizar(r.codigo) === cod) ?? { codigo: cod.toUpperCase(), descricao: null };
  // hífen e plural não mudam o nome da rubrica ("vale transporte" é "Vale-transporte")
  const semPlural = (s: string) => s.split(/[ -]+/).map((w) => w.replace(/s$/, '')).join(' ');
  const q = ` ${semPlural(texto)} `;
  const achadas = rubricas
    .map((r) => ({ r, d: semPlural(canonizar(normalizar(r.descricao ?? '')).replace(/ ?\d+%.*$/, '')) }))
    // nomes de tributos e salário têm consultas próprias, a não ser que se fale da rubrica
    .filter((x) => x.d.length >= 5 && (/\b(rubrica|verba)/.test(texto) || !/^(inss|irrf|fgts|salario|13salario|feria)\b/.test(x.d)) && q.includes(` ${x.d} `))
    .sort((a, b) => b.d.length - a.d.length);
  return achadas[0]?.r;
}

const RELATIVO = /\b(?:(?:o )?mes (?:anterior|passado)|o anterior|o passado)\b/g;
const comparaComAnterior = (t: string) =>
  /\bcompar|\bdiferen(c|t)|\bmudou\b|\bversus\b|\bvs\b|\bem relacao\b|\bvariacao\b|\b(aumentou|diminuiu|subiu|caiu|cresceu)\b/.test(t) && new RegExp(RELATIVO.source).test(t);

function mascarar(texto: string, nomes: Set<string>, e: Entidades): string {
  let t = texto
    .split(' ')
    .map((p) => (nomes.has(p) ? 'xpessoa' : p))
    .join(' ')
    .replace(/\bs[- ]?[1-8]\d{3}\b/g, 'xevento')
    .replace(new RegExp(`\\b(${MESES.join('|')})\\b( de \\d{2,4}| ?/ ?\\d{2,4})?|\\b(${MESES_CURTOS.join('|')})/\\d{2,4}|\\b\\d{1,2}/\\d{2,4}\\b|\\b20\\d\\d-\\d\\d\\b`, 'g'), 'xmes')
    .replace(/\b\d[\d.,]*\b/g, 'xnum')
    .replace(/\bxpessoa( xpessoa)+\b/g, 'xpessoa')
    .replace(/\btrabalhador xpessoa\b/g, 'xpessoa');
  const rub = e.rubrica?.descricao ? normalizar(e.rubrica.descricao).replace(/ ?\d+%.*$/, '') : e.termoRubrica;
  if (rub) t = t.replace(rub, 'xrubrica');
  return t;
}

export function ler(ctx: Contexto, pergunta: string, compAnterior?: string): Leitura {
  const cru = normalizar(pergunta);
  const pessoa = acharTrabalhador(ctx, cru);
  // "não quero relatório, quero o líquido": o que foi recusado não conta
  const texto = canonizar(corrigir(cru, pessoa.usados)).replace(/\bnao (quero|preciso)( de| do| da| um| o| a)? \w+/g, '').trim();
  // nome de pessoa que também é mês não vira competência
  const semRelativo = comparaComAnterior(texto) ? texto.replace(RELATIVO, ' ') : texto;
  const comps = acharCompetencias(ctx, [...pessoa.usados].filter((w) => MESES.includes(w)).reduce((t, w) => t.replace(w, ''), semRelativo), compAnterior);

  const e: Entidades = { competencias: [], faltantes: [], notas: [], intervalo: comps.intervalo, vencimentoEm: comps.vencimentoEm };
  for (const c of comps.citadas) {
    const destino = ctx.competencias.includes(c.comp) ? e.competencias : e.faltantes;
    if (!destino.includes(c.comp)) destino.push(c.comp);
    if (c.nota) e.notas.push(c.nota);
  }
  e.trabalhador = pessoa.achado;
  e.ambiguos = pessoa.ambiguos;
  if (!pessoa.achado && !pessoa.ambiguos) e.nomeDesconhecido = nomeNaoCadastrado(cru);

  const ev = texto.match(/\bs[- ]?([1-8]\d{3})\b/)?.[1] ?? texto.match(/\bevento (\d{4})\b/)?.[1];
  if (ev && !/^20[23]\d$/.test(ev)) e.evento = `S-${ev}`;
  e.tributo = /\binss\b/.test(texto) ? 'inss' : /\bfgts\b/.test(texto) ? 'fgts' : /\birrf\b|\bir\b/.test(texto) ? 'irrf' : undefined;
  e.rubrica = acharRubrica(ctx, texto);
  e.medida = e.tributo
    ?? (/\bliquido\b|\bganh|\breceb/.test(texto) ? 'liquido'
      : /\bdesconto/.test(texto) ? 'descontos'
        : /\bprovento|\bbruto\b|\bsalario/.test(texto) ? 'proventos' : undefined);
  if (/\b(menos|menor|menores|mais barato)\b/.test(texto)) e.ordem = 'menor';
  else if (/\b(mais|maior|maiores|top)\b/.test(texto)) e.ordem = 'maior';
  e.movimento = /\bdesligamento\b|\brescis/.test(texto) ? 'desligados'
    : /\badmissao\b/.test(texto) ? 'admitidos'
      : /\bferias\b/.test(texto) ? 'ferias'
        : /\bafastamento\b/.test(texto) ? 'afastados' : undefined;
  const n = texto.match(/\btop (\d{1,2})\b|\b(\d{1,2}) (maiores|menores)\b/);
  if (n) e.limite = Number(n[1] ?? n[2]);
  const f = texto.match(/\b(mais|acima|superior|maior|menos|abaixo|inferior|menor)(?:es)? (?:de |que |a |do que )?(?:r\$ ?)?(\d[\d.]*(?:,\d\d)?)( mil\b| k\b)?/);
  if (f) {
    const valor = Number(f[2].replace(/\./g, '').replace(',', '.')) * (f[3] ? 1000 : 1);
    if (valor >= 100) e.filtro = { op: /^(mais|acima|superior|maior)$/.test(f[1]) ? '>' : '<', valor };
  }
  e.soDescontos = /\bdescont/.test(texto) && /\b(quais|que|lista\w*|detalh\w*|cada)\b/.test(texto);
  if (!e.rubrica) {
    const t = texto.match(/\b(?:rubrica|verba) (?:de |do |da )?((?!de\b|do\b|da\b)[a-z]{4,}(?: (?:de )?[a-z]{4,})??)(?= esta| ta| e | certa| correta| errada| em | no | na |$)/)?.[1];
    if (t && !/^(esta|certa|errada|correta|pesa|mais|folha|maior|tem|pagamento|desconto|parametriz|cadastrad|lancad|informad|usad)/.test(t)) e.termoRubrica = t;
  }
  e.contraAnterior = comparaComAnterior(texto);
  return { texto, modelo: mascarar(texto, pessoa.usados, e), entidades: e };
}
