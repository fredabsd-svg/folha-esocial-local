/**
 * Pontua as intenções possíveis de uma pergunta e resolve o que se herda das
 * perguntas anteriores ("e em julho?", "e a Maria?").
 */
import type { MensagemChat } from '../ia-provedores.js';
import type { Contexto } from './contexto.js';
import { ler, type Entidades, type Leitura } from './entidades.js';

export type Intencao =
  | 'saudacao' | 'ajuda' | 'diagnostico' | 'resumo' | 'nao_fecha' | 'valor_trabalhador' | 'demonstrativo' | 'ficha_trabalhador'
  | 'lista_trabalhadores' | 'ranking' | 'comparacao' | 'movimentacao' | 'pagamentos' | 'guias' | 'tributo' | 'prova_real' | 'rubrica'
  | 'auditoria_rubricas' | 'consignado' | 'decimo_terceiro' | 'anomalias' | 'pendencias' | 'relatorio' | 'conhecimento' | 'cobranca'
  | 'raio_x' | 'desconhecida';

export interface Interpretacao {
  intencao: Intencao;
  pontuacao: number;
  texto: string;
  entidades: Entidades;
  /** Outras intenções com algum indício, da mais forte para a mais fraca. */
  alternativas: Intencao[];
  herdou: boolean;
}

type Regra = [Intencao, RegExp, number];

// A ordem das intenções desempata: as mais específicas vêm primeiro.
const REGRAS: Regra[] = [
  ['cobranca', /\bcobr(ar|anca|a|e)\b|\bmensagem (para|pra|pro|ao) |\b(whatsapp|e-?mail) (para|pra|pro|ao) |\b(pedir|pedindo) (os )?(documentos|arquivos|xml)|\b(whatsapp|e-?mail|mensagem)\b.*\b(cliente|contador)\b/, 9],
  ['nao_fecha', /\bnao (esta |estou |consigo |deixa |quer |vai )?(\w+ )?(fech(a|ar|ando|ou))\b|\b(o que |que )?(falta|impede|trava|bloqueia)\w* .*\bfech|\bfolha\b.*\b(travad\w*|presa|emperrad\w*|empacad\w*|agarrad\w*)\b|\bcomo (eu )?fecho\b/, 9],
  ['nao_fecha', /\b(posso|consigo|ja posso|da para|da pra) fechar\b|\bpronta (para|pra) fechar\b|\b(ja )?fechou\b|\besta fechada\b|\bfoi fechada\b|\bfechamento\b/, 5],
  ['raio_x', /\braio[ -]?x\b|\bsaude da (empresa|base)\b|\bnota da empresa\b|\bcomo (esta|vai) a empresa\b|\bempresa nova\b|\bonboarding\b|\b(visao|situacao) geral\b|\bpanorama\b/, 8],
  ['prova_real', /\bprova real\b|\bnao (esta )?bat(e|endo)\b|\bbate(m)? com\b|\b(con|re)cilia|\btotalizador/, 8],
  ['auditoria_rubricas', /\b(audit\w*|revis\w*)\b.*\b(rubricas?|s-?1010)\b|\b(rubricas?|incidencias?)\b.*\b(errad\w*|audit\w*|problema|incorret\w*|certas?)\b|\bincidencias? (das rubricas|erradas?)\b/, 9],
  ['anomalias', /\banomalia|\bestranh|\bsuspeit|\bfora do (padrao|normal|comum)\b|\balgo (de )?errado\b|\binconsistencia|\bcoisa errada\b/, 8],
  ['pagamentos', /\bquem (ainda )?(nao )?(recebeu|foi pago|esta sem (receber|pagamento))\b|\bsem (s-?1210|pagamento)\b|\bfalt(a|am|ou|aram) (de )?(pagar|pagamento|s-?1210)\b|\bpagamentos? (pendente|em aberto|faltando|em falta|ausente)|\bja (foi|foram) pag|\bpagamentos? (do|da|de|em) /, 8],
  ['conhecimento', /\bo que (e|sao|significa|quer dizer)\b|\bpara que serve\b|\bpra que serve\b|\bcomo (eu )?(envio|enviar|faco|fazer|retific\w*|exclu\w*|reabr\w*|corrij\w*|corrigir)\b|\brejeic|\brejeitad|\brejeitou\b|\bcdresposta\b|\bcodigo de erro\b|\berro \d{3,4}\b|\bqual o prazo\b|\bprazo (do|da|de|para|pra) (envi|s-?\d|evento|admi|transmit)|\bexplic\w+ (o |a )?(evento|s-?\d)|\bdiferenca entre (o )?s-?\d{4}/, 8],
  ['comparacao', /\bcompar|\bo que mudou\b|\bmudou (de|do|entre|em)\b|\bvariacao\b|\b(aumentou|diminuiu|subiu|caiu|cresceu|reduziu)\b|\b(versus|vs)\b|\bdiferenca entre\b|\bpor que .*\b(maior|menor|diferente)\b/, 8],
  ['ranking', /\b(quem|qual)\b.*\b(mais|menos|maior|menor)\b|\branking\b|\btop \d|\b(maiores|menores)\b|\b(maior|menor) (salario|liquido|desconto|provento|inss|fgts|irrf)\b/, 8],
  ['relatorio', /\brelatorios?\b|\b(exporta|exportar|imprime|imprimir)\b|\b(gera|gerar|gere|emite|emitir)\b|\bpdf\b|\bexcel\b|\bfolha analitica\b|\bextrato\b|\bliquidos a pagar\b|\brelacao de\b/, 7],
  ['guias', /\bguias?\b|\bdarf\b|\bdctfweb\b|\bgfd\b|\bfgts digital\b|\bvenc(e|em|er|eu|imento|imentos|ida|idas)\b|\bquanto (vou|tenho que|preciso|temos que) (pagar|recolher)\b|\brecolhimento\b/, 7],
  ['diagnostico', /\bdiagnostico\b|\btabelas?\b|\bimporta(cao|coes|dos|das|do|r|ram)\b|\bimportei\b|\bquais competencias\b|\bque (meses|competencias)\b|\bquantos eventos\b|\beventos importados\b|\bsistema\b/, 6],
  ['consignado', /\bconsignado\b/, 8],
  ['rubrica', /\brubricas?\b|\bverbas?\b/, 5],
  ['demonstrativo', /\bdemonstrativo\b|\bdetalh\w* (o |a )?(salario|pagamento|folha d[oa]|calculo)|\bcomposicao\b|\bcomo (chegou|foi calculado)\b|\bde onde (vem|saiu)\b/, 7],
  ['movimentacao', /\b(desligamento|admissao|afastamento|movimentac\w*|movimentos)\b|\bferias\b|\brescis/, 6],
  ['pendencias', /\bpenden(c|te)|\bdivergen|\bincomplet|\bproblemas?\b|\berros?\b|\bo que (preciso|tenho que|devo|falta) (resolver|corrigir|arrumar|fazer)\b|\bo que (esta )?(faltando|errado)\b/, 6],
  ['lista_trabalhadores', /\b(quantos|quantas|quais|lista\w*|relacao) (sao )?(os |as )?(trabalhador|pessoas)|\bquem (trabalha|sao os)\b|\btodos os trabalhador/, 7],
  ['ficha_trabalhador', /\b(ficha|cadastro|dados|cargo|historico|matricula|admissao|situacao) (do|da|de) |\bquando (foi |entrou|comecou)/, 5],
  ['tributo', /\b(inss|fgts|irrf|encargos)\b|\bir\b/, 5],
  ['decimo_terceiro', /\b13salario\b/, 4],
  ['valor_trabalhador', /\bquanto\b.*\b(ganh\w*|receb\w*)\b|\b(liquido|salario) (do|da|de) /, 4],
  ['resumo', /\bresumo\b|\bfolha\b|\bproventos\b|\bdescontos\b|\bliquido\b|\bsalarios\b|\btotal(is)?\b|\bquanto (deu|foi|custou|gastei|paguei)\b/, 3],
  ['ajuda', /\bajuda\b|\bo que (voce|vc) (faz|consegue|sabe|pode)\b|\bcomo (voce|vc) (funciona|pode)\b|\bo que (eu )?(posso|da para|da pra) (te )?perguntar\b|\bcomandos\b/, 9],
  ['saudacao', /^(oi+|ola|bom dia|boa tarde|boa noite|e ai|opa|obrigad[oa]|valeu)\b( tudo bem)?( pessoal| copiloto)?$|^tudo bem$/, 9],
];

const MINIMO = 3;

const DE_PESSOA: Intencao[] = ['valor_trabalhador', 'demonstrativo', 'ficha_trabalhador'];

function pontuar({ texto, entidades: e }: Leitura): Map<Intencao, number> {
  const p = new Map<Intencao, number>();
  const somar = (i: Intencao, v: number) => p.set(i, (p.get(i) ?? 0) + v);
  for (const [i, re, peso] of REGRAS) if (re.test(texto)) p.set(i, Math.max(p.get(i) ?? 0, peso));
  if (e.trabalhador || e.ambiguos) {
    if (p.has('demonstrativo')) somar('demonstrativo', 4);
    else if (p.has('ficha_trabalhador')) somar('ficha_trabalhador', 4);
    else if (/\brescis|\bferias\b/.test(texto)) somar('demonstrativo', 9);
    else if (/\bquanto\b|\bganh|\breceb|\bsalario|\bliquido|\bdesconto|\bprovento|\b(inss|fgts|irrf)\b/.test(texto)) somar('valor_trabalhador', 7);
    else somar('ficha_trabalhador', 3);
  } else if (e.nomeDesconhecido && (p.has('valor_trabalhador') || p.has('demonstrativo'))) {
    somar(p.has('demonstrativo') ? 'demonstrativo' : 'valor_trabalhador', 3);
  }
  if (e.rubrica && !e.trabalhador && !p.has('auditoria_rubricas')) somar('rubrica', 6);
  if (e.competencias.length >= 2 && !e.intervalo) somar('comparacao', 4);
  if (e.vencimentoEm) somar('guias', 3);
  if (e.evento && !p.has('pagamentos')) somar('conhecimento', p.has('conhecimento') ? 3 : p.has('auditoria_rubricas') ? 0 : 4);
  // "o que é o FGTS" é pergunta de conceito, não de valor
  if (p.has('conhecimento') && !e.competencias.length && !e.trabalhador) for (const i of ['tributo', 'guias', 'movimentacao', 'rubrica', 'resumo'] as const) p.delete(i);
  return p;
}

function decidir(leitura: Leitura): Interpretacao {
  const pontos = pontuar(leitura);
  const ordem = REGRAS.map(([i]) => i);
  const lista = [...pontos].sort((a, b) => b[1] - a[1] || ordem.indexOf(a[0]) - ordem.indexOf(b[0]));
  const [melhor, pontuacao] = lista[0] ?? ['desconhecida' as Intencao, 0];
  const ok = pontuacao >= MINIMO;
  return {
    intencao: ok ? melhor : 'desconhecida',
    pontuacao,
    texto: leitura.texto,
    entidades: leitura.entidades,
    alternativas: lista.slice(ok ? 1 : 0, 4).map(([i]) => i),
    herdou: false,
  };
}

function herdar(atual: Interpretacao, antes: Interpretacao): Interpretacao {
  const t = atual.texto;
  const e = atual.entidades;
  const a = antes.entidades;
  const comeca = /^(e|mas|agora|entao|tambem)\b/.test(t);
  const pronome = /\b(ele|ela|dele|dela)\b/.test(t);
  const curta = t.split(' ').length <= 5;
  const temRecorte = !!(e.competencias.length || e.faltantes.length || e.trabalhador || e.ambiguos || e.tributo || e.rubrica || e.movimento || e.ordem || e.nomeDesconhecido);
  const fraca = atual.pontuacao < 5 || atual.intencao === 'desconhecida';
  if (!comeca && !pronome && !(curta && fraca && temRecorte)) return atual;

  let intencao = atual.intencao;
  const soRecorte = fraca || (comeca && ['tributo', 'movimentacao', 'decimo_terceiro', 'ficha_trabalhador'].includes(intencao));
  if (soRecorte) {
    intencao = antes.intencao;
    if (e.trabalhador || e.ambiguos || e.nomeDesconhecido) {
      if (!DE_PESSOA.includes(intencao)) intencao = 'valor_trabalhador';
    } else if (e.tributo && !['guias', 'ranking', 'valor_trabalhador', 'comparacao', 'tributo'].includes(intencao)) intencao = 'tributo';
    else if (e.movimento && intencao !== 'movimentacao' && !e.tributo) intencao = 'movimentacao';
  }
  const trocouPessoa = !!(e.trabalhador || e.ambiguos || e.nomeDesconhecido);
  const semComp = !e.competencias.length && !e.faltantes.length && !e.vencimentoEm;
  return {
    ...atual,
    intencao,
    herdou: true,
    entidades: {
      ...e,
      competencias: semComp ? a.competencias : e.competencias,
      faltantes: semComp ? a.faltantes : e.faltantes,
      intervalo: semComp ? a.intervalo : e.intervalo,
      vencimentoEm: semComp ? a.vencimentoEm : e.vencimentoEm,
      trabalhador: trocouPessoa ? e.trabalhador : DE_PESSOA.includes(intencao) || pronome ? a.trabalhador : undefined,
      tributo: e.tributo ?? (intencao === antes.intencao && !trocouPessoa ? a.tributo : undefined),
      medida: e.medida ?? a.medida,
      ordem: e.ordem ?? a.ordem,
      movimento: e.movimento ?? (intencao === 'movimentacao' ? a.movimento : undefined),
      rubrica: e.rubrica ?? (intencao === 'rubrica' ? a.rubrica : undefined),
      evento: e.evento ?? (intencao === 'conhecimento' ? a.evento : undefined),
    },
  };
}

/** Interpreta a pergunta levando em conta as perguntas anteriores da conversa. */
export function interpretar(ctx: Contexto, pergunta: string, historico: MensagemChat[] = []): Interpretacao {
  const anteriores = historico.filter((m) => m.role === 'user').map((m) => m.content);
  // a rota envia a conversa com a pergunta atual no fim
  if (historico.at(-1)?.role === 'user' && historico.at(-1)?.content === pergunta) anteriores.pop();
  let estado: Interpretacao | undefined;
  for (const p of [...anteriores.slice(-6), pergunta]) {
    const comp: string | undefined = estado?.entidades.competencias[0] ?? ctx.ativa;
    let atual = decidir(ler(ctx, p, comp));
    if (estado && estado.intencao !== 'desconhecida') atual = herdar(atual, estado);
    estado = atual;
  }
  return estado!;
}
