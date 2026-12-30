/**
 * Pontua as intenções possíveis de uma pergunta e resolve o que se herda das
 * perguntas anteriores ("e em julho?", "e a Maria?").
 */
import type { MensagemChat } from '../ia-provedores.js';
import type { Contexto } from './contexto.js';
import { classificar } from './classificador.js';
import { buscarConhecimento } from '../conhecimento-esocial.js';
import { ler, type Entidades, type Leitura } from './entidades.js';

export type Intencao =
  | 'saudacao' | 'ajuda' | 'diagnostico' | 'resumo' | 'nao_fecha' | 'valor_trabalhador' | 'demonstrativo' | 'ficha_trabalhador'
  | 'lista_trabalhadores' | 'ranking' | 'comparacao' | 'movimentacao' | 'pagamentos' | 'guias' | 'tributo' | 'prova_real' | 'rubrica'
  | 'auditoria_rubricas' | 'consignado' | 'decimo_terceiro' | 'anomalias' | 'pendencias' | 'relatorio' | 'conhecimento' | 'cobranca'
  | 'raio_x' | 'ranking_rubricas' | 'prazo_rescisao' | 'confianca' | 'envios' | 'faltam_importar' | 'fora_do_assunto' | 'desconhecida';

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
  ['cobranca', /\b(redig\w+|escrev\w+|mont\w+|prepar\w+|faz\w*|cri\w+)\b.*\b(recado|mensagem|e-?mail|texto|whatsapp)\b/, 12],
  ['envios', /\b(mandou|mandamos|enviou|enviamos|transmitiu|transmitimos|subiu|subimos)\b.*\b(governo|e-?social)\b/, 12],
  ['faltam_importar', /\b(arquivos?|xmls?|eventos?)\b.*\b(devendo|falta\w*)\b/, 9],
  ['conhecimento', /\b(transmito|envio|mando|sobe|subo)\b.*\b(antes|primeiro)\b|\b(errei|enviado errado|enviei errado|mandei errado)\b|\bcomo (eu )?(arrumo|conserto|corrijo)\b.*\b(evento|envio)\b/, 11],
  ['ranking_rubricas', /\bqua(l|is) (o |os |a |as )?(descontos?|proventos?)\b.*\b(mais|maior|maiores)\b|\bonde (vai|se gasta|gasto|esta indo|vai parar)\b.*\bmais\b/, 11],
  ['prova_real', /\bgoverno\b.*\b(igual|mesmo|bate\w*|confere|diferente)\b|\b(igual|bate\w*|confere)\b.*\bgoverno\b/, 9],
  ['pagamentos', /\b(gente|alguem|trabalhador\w*|pessoas?)\b.*\bsem (receber|pagamento)\b|\breceb\w+\b.*\b(a mais|a menos)\b/, 12],
  ['pagamentos', /\bpag(uei|amos|ou)\b.*\b(diferente|errado|a mais|a menos)\b|\bnao foi pago\b/, 12],
  ['lista_trabalhadores', /\b(todo mundo|cada um|cada trabalhador|de todos)\b/, 10],
  ['conhecimento', /\b(duas vezes|em dobro|duplicad\w+)\b.*\b(evento|envi\w+|mand\w+)|\b(evento|envi\w+|mand\w+)\b.*\b(duas vezes|em dobro|duplicad\w+)\b/, 11],
  ['lista_trabalhadores', /\b(quem|quais|quantos|algum\w*|trabalhador)\b.*\bdependentes?\b|\bquem (e|sao) (o|os|a|as) (?!trabalhador)[a-z]{6,}$/, 10],
  ['guias', /\b(posso|pode|devo|deixar)\b.*\batras\w*/, 9],
  ['anomalias', /\bfora da curva\b/, 9],
  ['lista_trabalhadores', /\b(somos|sao) quantos\b|\bquantos (nos )?somos\b/, 9],
  ['resumo', /\bnumeros (de|da|do)\b/, 6],
  ['envios', /\b(subiu|subiram|foi|foram)\b.*\b(para|pra|pro|no|ao) (o )?e-?social\b|\b(enviei|enviamos|enviad\w*|transmitid\w*|transmiti\w*|envios?)\b.*\b(ultim\w+|hoje|ontem|semana|dias|recente\w*)\b|\b(o que|quais) .*\b(foi|foram) (enviad|transmitid)\w*|\bo que subiu\b.*\b(dias|semana|e-?social)\b|\bmonitor de envios\b/, 12],
  ['faltam_importar', /\bfalta\w*( ainda)?( para| pra| de)? (importar|baixar)\b|\b(eventos?|arquivos?|xmls?) (que )?(faltam|faltando|ausentes?)\b|\bfalta\w* (quais )?(eventos?|arquivos?|xmls?)\b|\bnao (foi|foram) importad\w*/, 12],
  ['conhecimento', /\bordem (de|do|dos|para) (envi\w*|transmi\w*)|\bem que ordem\b|\bsequencia (de|dos) (envio|evento)|\bordem dos eventos\b|\b(qual|o que) (eu )?(envio|mando|transmito) primeiro\b/, 12],
  ['prazo_rescisao', /(?=.*\b(rescis\w*|desligamento|acerto|verbas rescisorias)\b)(?=.*\b(ate quando|ate que dia|prazo|data limite|dia limite|ultimo dia|vence\w*|quando (eu )?(pago|pagar|tenho|preciso|devo)|atrasad\w*)\b)/, 12],
  ['confianca', /\bconfia\w*|\bcerteza\b|\bconfiabilidade\b|\bo que (foi|esta) conferido\b/, 9],
  ['ranking_rubricas', /(?=.*\b(rubricas?|verbas?|lancamentos?)\b)(?=.*\b(mais|maior|maiores|principal|principais|pesa\w*|top)\b)/, 9],
  ['pagamentos', /\b(liquido|pago|pagamento)\b.*\b(nao (esta )?(bat\w+|confere\w*)|difer\w+|divergen\w+)\b.*\b(pago|pagamento|liquido|holerite)\b|\b(nao bate\w*|diferen\w+|divergen\w+)\b.*\b(pago|s-?1210)\b|\b(pago|valor pago)\b.*\b(a mais|a menos|errado)\b/, 10],
  ['guias', /\b(tenho|temos|preciso|devo|falta) (que |de )?(pagar|recolher)\b(?!.*\brescis)|\b(prazos?|obrigacoes) (do|deste|desse|neste|nesse) mes\b|\b(esquecer|perder)\b.*\b(imposto|encargos|guia|prazo)/, 9],
  ['demonstrativo', /\b(quais|que) descontos?\b|\bdescontos? (de que|de quais)\b|\bo que (foi )?descont/, 7],
  ['cobranca', /\bcobr(ar|anca|a|e)\b|\bmensagem (para|pra|pro|ao) |\b(whatsapp|e-?mail) (para|pra|pro|ao) |\b(pedir|pedindo) (os )?(documentos|arquivos|xml)|\b(whatsapp|e-?mail|mensagem)\b.*\b(cliente|contador)\b/, 9],
  ['nao_fecha', /\bnao (esta |estou |consigo |deixa |quer |vai )?(\w+ )?(fech(a|ar|ando|ou))\b|\b(o que |que )?(falta|impede|trava|bloqueia)\w* .*\bfech|\bfolha\b.*\b(travad\w*|presa|emperrad\w*|empacad\w*|agarrad\w*)\b|\bcomo (eu )?fecho\b/, 9],
  ['nao_fecha', /\b(posso|consigo|ja posso|da para|da pra) fechar\b|\bpronta (para|pra) fechar\b|\b(ja )?fechou\b|\besta fechada\b|\bfoi fechada\b|\bfechamento\b/, 5],
  ['raio_x', /\braio[ -]?x\b|\bsaude da (empresa|base)\b|\bnota da empresa\b|\bcomo (esta|vai) a empresa\b|\bempresa nova\b|\bonboarding\b|\b(visao|situacao) geral\b|\bpanorama\b/, 8],
  ['prova_real', /\bprova real\b|\bnao (esta )?bat(e|endo)\b|\bbate(m)? com\b|\b(con|re)cilia|\btotalizador/, 8],
  ['auditoria_rubricas', /\b(audit\w*|revis\w*)\b.*\b(rubricas?|s-?1010)\b|\b(rubricas?|verbas?|incidencias?)\b.*\b(errad\w*|audit\w*|problema|incorret\w*|certas?|parametriz\w*)\b|\bparametriz\w*\b.*\berrad\w*|\bincidencias? (das rubricas|erradas?)\b/, 9],
  ['anomalias', /\banomalia|\bestranh|\bsuspeit|\bfora do (padrao|normal|comum)\b|\balgo (de )?errado\b|\binconsistencia|\bcoisa errada\b/, 8],
  ['pagamentos', /\bquem (ainda )?(nao (recebeu|foi pago)|(ja )?(recebeu|foi pago)(?! (mais|menos|o maior|o menor))|esta sem (receber|pagamento))\b|\bsem (s-?1210|pagamento)\b|\bfalt(a|am|ou|aram) (de )?(pagar|pagamento|s-?1210)\b|\bpagamentos? (pendente|em aberto|faltando|em falta|ausente)|\bja (foi|foram) pag|\bpagamentos? (do|da|de|em) /, 8],
  ['conhecimento', /\bo que (e|sao|significa|quer dizer)\b|\bpara que serve\b|\bpra que serve\b|\bcomo (eu )?(envio|enviar|faco|fazer|retific\w*|exclu\w*|reabr\w*|corrij\w*|corrigir)\b|\brejeic|\brejeitad|\brejeitou\b|\bcdresposta\b|\bcodigo de erro\b|\berro \d{3,4}\b|\bqual o prazo\b|\bprazo (do|da|de|para|pra) (envi|s-?\d|evento|admi|transmit)|\bexplic\w+ (o |a )?(evento|s-?\d)|\bdiferenca entre (o )?s-?\d{4}/, 8],
  ['comparacao', /\bcompar|\bo que mudou\b|\bmudou (de|do|entre|em)\b|\bvariacao\b|\b(aumentou|diminuiu|subiu|caiu|cresceu|reduziu)\b|\b(versus|vs)\b|\bdiferenca (entre|do|para|com)\b.*\b(mes|anterior|passado)|\bdiferenca entre\b|\bem relacao (ao|a) (mes )?(anterior|passado)\b|\bpor que .*\b(maior|menor|diferente)\b/, 8],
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

/**
 * Pergunta de regra ("quando tenho que enviar a admissão?") e não de dado ("quem foi
 * admitido?"). As palavras do assunto são as mesmas; o que muda é o jeito de perguntar.
 */
const DE_REGRA = new RegExp(
  [
    String.raw`\b(quando|ate quando|em que dia|que dia)\b.*\b(tenho que|tem que|preciso|precisa|devo|deve|posso|pode|vou ter que|e para|e pra|envi\w+|inform\w+|transmit\w+|registr\w+)\b`,
    String.raw`\b(qual|quais) (e |sao |seria )?(o |os |a |as )?(prazos?|regras?|formulas?|aliquotas?|faixas?|tabelas?|percentua\w+|multas?|tetos?|limites?|procedimentos?|consequencias?|evento (uso|envio|mando|devo))\b`,
    String.raw`\bcomo (e |sao |que |se |eu )*(calcul\w*|funciona\w*|envi\w+|inform\w+|faz\w*|faco|registr\w+|lanc\w+|desligo|admito|afasto|reabr\w+|retific\w+|exclu\w+|corrig\w+|corrij\w+|cancel\w+|desfa\w+|regulariz\w+|descont\w+|conta\w*)\b`,
    String.raw`\bo que (acontece|ocorre|muda|fazer|faco|eu faco)\b`,
    String.raw`\b(esqueci|esquecemos|deixei|perdi|perdemos|atrasei|atrasamos)\b`,
    String.raw`\be agora$`,
    String.raw`\b(posso|pode|da pra|da para|tenho que|tem que|precisa|preciso|devo|e obrigatorio|sou obrigado a)\b.*\b(enviar|mandar|informar|transmitir|retificar|excluir|reabrir|registrar|parcelar|descontar)\b`,
    String.raw`\b(quantos dias|quanto tempo)\b`,
    String.raw`\b(tem|ter|quem tem) direito\b`,
    String.raw`\b(o que e|o que sao|para que serve|pra que serve|o que significa|quer dizer|diferenca entre)\b`,
    String.raw`\b(incide|incidem|entra na base|entra no calculo)\b`,
    // "terço de férias tem INSS?", "FGTS de aprendiz é quanto?", "cálculo do 13º"
    String.raw`\b(ferias|terco|aviso|13salario|rescisao|abono|insalubridade|hora extra|pro-?labore|diaria|plr|ajuda de custo|vale[ -]transporte)\b.*\b(tem|paga|desconta|sofre|leva)\b.*\b(inss|fgts|irrf|desconto)\b`,
    String.raw`\b(inss|fgts|irrf) (de|do|da|sobre|no|na) (o |a )?(aprendiz\w*|ferias|terco|aviso|13salario|estagiari\w+|pro-?labore|rescisao|soci\w+|autonom\w+|domestic\w+)\b`,
    String.raw`\b(calculo|conta) (do|da|de) (13salario|ferias|inss|irrf|fgts|rescisao|aviso|terco|dsr|hora)\b`,
  ].join('|'),
);
/** Assuntos em que "quando" e "como" já pedem um dado desta empresa. */
const DADO_COM_JEITO_DE_REGRA = new Set<Intencao>(['nao_fecha', 'prazo_rescisao', 'cobranca', 'confianca', 'envios', 'faltam_importar', 'ajuda', 'raio_x', 'prova_real']);

function perguntaDeRegra({ texto, entidades: e }: Leitura, p: Map<Intencao, number>): boolean {
  if (!DE_REGRA.test(texto) || e.trabalhador || e.ambiguos || e.competencias.length || e.faltantes.length || e.vencimentoEm || e.rubrica || e.contraAnterior) return false;
  if (/\b(desta|nesta|dessa|nessa|minha|nossa) (folha|empresa|base)\b/.test(texto)) return false;
  if ([...p.keys()].some((i) => DADO_COM_JEITO_DE_REGRA.has(i))) return false;
  if (/\bprazos?\b.*\bmes\b/.test(texto)) return false;
  // "quando pago o darf?" tem a data desta folha para mostrar
  if (p.has('guias') && /\b(pag\w+|recolh\w+|venc\w+)\b/.test(texto) && !/\bcomo\b/.test(texto)) return false;
  return !!e.evento || buscarConhecimento(texto, 1).length > 0;
}

const DE_PESSOA: Intencao[] = ['valor_trabalhador', 'demonstrativo', 'ficha_trabalhador'];

function pontuar({ texto, entidades: e }: Leitura): Map<Intencao, number> {
  const p = new Map<Intencao, number>();
  const somar = (i: Intencao, v: number) => p.set(i, (p.get(i) ?? 0) + v);
  for (const [i, re, peso] of REGRAS) if (re.test(texto)) p.set(i, Math.max(p.get(i) ?? 0, peso));
  const pessoa = !!(e.trabalhador || e.ambiguos);
  if (pessoa && !p.has('prazo_rescisao')) {
    if (p.has('demonstrativo')) somar('demonstrativo', 4);
    else if (p.has('ficha_trabalhador')) somar('ficha_trabalhador', 4);
    else if (/\bferias\b/.test(texto)) somar('movimentacao', 9);
    else if (/\brescis/.test(texto)) somar('demonstrativo', 9);
    else if (/\b(aument\w+|subiu|reajust\w+|promov\w+|mudou de cargo)\b/.test(texto) && /\b(salario|cargo)\b/.test(texto)) somar('movimentacao', 11);
    else if (e.soDescontos) somar('demonstrativo', 11);
    else if (/\bquanto\b|\bganh|\breceb|\bsalario|\bliquido|\bdesconto|\bprovento|\b(inss|fgts|irrf)\b/.test(texto)) somar('valor_trabalhador', 7);
    else somar('ficha_trabalhador', 3);
  } else if (e.nomeDesconhecido && (p.has('valor_trabalhador') || p.has('demonstrativo'))) {
    somar(p.has('demonstrativo') ? 'demonstrativo' : 'valor_trabalhador', 3);
  }
  if ((e.rubrica || e.termoRubrica) && !e.trabalhador && !p.has('ranking_rubricas')) somar('rubrica', 10);
  if (e.filtro && !pessoa) somar('ranking', 11);
  if (p.has('ranking_rubricas')) p.delete('ranking');
  // pedir o relatório de eventos ausentes é gerar documento
  if (p.has('relatorio') && /\brelatorio|\bpdf\b|\bexcel\b|\bexport|\bimprim/.test(texto)) p.delete('faltam_importar');
  // "diferença entre" só compara quando há meses ou pessoas; entre conceitos é dúvida de regra
  if (/\bdiferenca entre\b/.test(texto) && !e.competencias.length && !e.faltantes.length && !pessoa && !/\bmes(es)?\b|\bfolhas?\b|\bpago\b/.test(texto)) {
    p.delete('comparacao');
    somar('conhecimento', 10);
  }
  if (e.contraAnterior && !p.has('pagamentos')) somar('comparacao', p.has('comparacao') ? 3 : 8);
  if (e.competencias.length >= 2 && !e.intervalo) somar('comparacao', 4);
  if (e.vencimentoEm) somar('guias', 3);
  if (e.evento && !p.has('pagamentos') && !p.has('envios') && !p.has('faltam_importar')) somar('conhecimento', p.has('conhecimento') ? 3 : p.has('auditoria_rubricas') ? 0 : 4);
  // "o que é o FGTS" é pergunta de conceito, não de valor
  if (e.rubrica && p.has('conhecimento') && !e.evento) p.delete('conhecimento');
  if (perguntaDeRegra({ texto, modelo: '', entidades: e }, p)) return new Map([['conhecimento', 14]]);
  if (p.has('conhecimento') && !e.competencias.length && !e.trabalhador) for (const i of ['tributo', 'guias', 'movimentacao', 'rubrica', 'resumo'] as const) p.delete(i);
  return p;
}

/** Peso da semelhança com os exemplos diante das regras (regra forte vale cerca de 0,9). */
const PESO_EXEMPLOS = 1.2;
/** Diferença mínima entre a primeira e a segunda opção para responder sem perguntar. */
const MARGEM = 0.05;

function decidir(leitura: Leitura): Interpretacao {
  const regras = pontuar(leitura);
  const notas = new Map(classificar(leitura.modelo).map((n) => [n.intencao, n.nota]));
  const ordem = REGRAS.map(([i]) => i);
  const lista = [...new Set([...regras.keys(), ...notas.keys()])]
    .map((i) => ({ i, regra: regras.get(i) ?? 0, total: Math.min(regras.get(i) ?? 0, 12) / 10 + PESO_EXEMPLOS * (notas.get(i) ?? 0), nota: notas.get(i) ?? 0 }))
    .sort((a, b) => b.total - a.total || ordem.indexOf(a.i) - ordem.indexOf(b.i));
  const [primeiro, segundo] = lista;
  const e = leitura.entidades;
  const base = { texto: leitura.texto, entidades: e, herdou: false };
  const outras = (de: number) => lista.slice(de).map((x) => x.i).filter((i) => i !== 'fora_do_assunto').slice(0, 3);
  const temRecorte = !!(e.trabalhador || e.ambiguos || e.competencias.length || e.tributo || e.rubrica || e.evento || e.movimento);

  // sem regra, sem nada reconhecido e parecido com conversa de fora: não arriscar
  // quem usa palavra da folha não está fora do assunto, ainda que não tenha sido entendido
  const daFolha = /\b(folha|salario|evento|governo|e-?social|guia|arquivo|trabalhador|imposto|rubrica|verba|desligamento|admissao|empresa|desconto|liquido|dependente|aprendiz|estagiari|socio|pro-?labore|hora|ferias|cargo|holerite|demonstrativo|contrato|vinculo|afastamento|receb|ganh|trabalh)\w*|\b(pag|atras|envi)\w+/.test(leitura.texto);
  if (!regras.size && !daFolha && (primeiro.i === 'fora_do_assunto' || (!temRecorte && primeiro.nota < 0.2))) {
    return { ...base, intencao: 'fora_do_assunto', pontuacao: 0, alternativas: [] };
  }
  // "em junho", "e a Maria?": só há o recorte; o assunto vem da conversa
  const soRecorte = !leitura.modelo.split(' ').some((w) => !/^(x\w+|e|a|o|as|os|em|no|na|de|do|da|mas|agora|entao|tambem)$/.test(w));
  if (!regras.size && soRecorte) return { ...base, intencao: 'desconhecida', pontuacao: 0, alternativas: outras(0) };
  const escolhido = primeiro.i === 'fora_do_assunto' ? segundo : primeiro;
  const rival = lista.find((x) => x !== escolhido && x.i !== 'fora_do_assunto');
  const semSeguranca = !escolhido.regra && (escolhido.nota < 0.22 || escolhido.total - (rival?.total ?? 0) < MARGEM);
  if (semSeguranca) return { ...base, intencao: 'desconhecida', pontuacao: 0, alternativas: outras(0) };
  // entendimento vindo só dos exemplos, mas claro, vale como pergunta nova
  const pontuacao = escolhido.regra || (escolhido.nota >= 0.35 && !/^(e|mas|agora|entao)\b/.test(leitura.texto) ? 5 : 3);
  return { ...base, intencao: escolhido.i, pontuacao, alternativas: outras(1) };
}

function herdar(atual: Interpretacao, antes: Interpretacao): Interpretacao {
  const t = atual.texto;
  const e = atual.entidades;
  const a = antes.entidades;
  const comeca = /^(e|mas|agora|entao|tambem)\b/.test(t);
  const pronome = /\b(ele|ela|dele|dela)\b/.test(t);
  const curta = t.split(' ').length <= 5;
  const temRecorte = !!(e.competencias.length || e.faltantes.length || e.trabalhador || e.ambiguos || e.tributo || e.rubrica || e.movimento || e.ordem);
  const fraca = atual.pontuacao < 5 || atual.intencao === 'desconhecida' || atual.intencao === 'fora_do_assunto';
  if (!comeca && !pronome && !(curta && fraca && temRecorte)) return atual;

  let intencao = atual.intencao;
  if (intencao === 'fora_do_assunto' && !comeca && !temRecorte) return atual;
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
