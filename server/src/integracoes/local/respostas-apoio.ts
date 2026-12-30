/** Conhecimento do eSocial, saudação, ajuda, diagnóstico e perguntas não entendidas. */
import { EVENTOS } from '../../esocial/catalogo.js';
import { definicoes } from '../../relatorios/registro.js';
import { buscarConhecimento, moduloConhecimento, type VerbeteEsocial } from '../conhecimento-esocial.js';
import { compBr, type Contexto } from './contexto.js';
import type { Intencao, Interpretacao } from './intencoes.js';
import { chamarFerramenta, pl, type Resposta } from './resposta.js';

export const EXEMPLOS: Partial<Record<Intencao, string>> = {
  resumo: 'Resumo da folha',
  nao_fecha: 'Por que a folha não fecha?',
  guias: 'Quais guias vencem este mês?',
  comparacao: 'Compare os dois últimos meses',
  movimentacao: 'Quem foi demitido?',
  ranking: 'Quem ganha mais?',
  pendencias: 'Quais são as pendências?',
  anomalias: 'Tem alguma anomalia?',
  tributo: 'Quanto de INSS e FGTS?',
  prova_real: 'A prova real bate?',
  auditoria_rubricas: 'Audite as rubricas',
  relatorio: 'Quais relatórios posso gerar?',
  conhecimento: 'O que é o evento S-1299?',
  cobranca: 'Mensagem de cobrança para o cliente',
  raio_x: 'Raio-x da empresa',
  diagnostico: 'Diagnóstico da base',
  lista_trabalhadores: 'Quais trabalhadores existem?',
  pagamentos: 'Quem não recebeu?',
  ranking_rubricas: 'Qual rubrica pesa mais?',
  prazo_rescisao: 'Até quando pago a rescisão?',
  confianca: 'Posso confiar nesses números?',
  envios: 'O que subiu para o eSocial nos últimos 30 dias?',
  faltam_importar: 'Quais eventos faltam importar?',
  demonstrativo: 'Holerite de um trabalhador',
  valor_trabalhador: 'Quanto um trabalhador ganhou?',
};

const GRUPOS: Record<string, string> = {
  tabela: 'evento de tabela', nao_periodico: 'evento não periódico', periodico: 'evento periódico', totalizador: 'totalizador devolvido pelo eSocial', exclusao: 'evento de exclusão', outro: 'evento',
};

/** Tira o enunciado da pergunta, que confunde a busca ("qual a diferença entre..."). */
const termosDeBusca = (p: string) =>
  p.replace(/\b(qual (é |e )?a diferen[çc]a entre|o que (é|e|são|sao|significa)|para que serve|me expli(ca|que)|como funciona|qual (é|e)? ?[oa]?)\b/gi, ' ').replace(/[?]/g, ' ').trim() || p;

/** Perguntas práticas ditas sem o vocabulário do verbete. */
const REESCRITAS: Array<[RegExp, string]> = [
  [/\bcomo\b.*\b(retific|corrig|corrij|cancel|exclu|desfa)\w+/, 'retificar ou excluir evento enviado errado'],
  [/\b(errei|enviad\w+ errad\w+|enviei errad\w+|mandei errad\w+|arrumo|conserto|corrijo|duas vezes|duplicad\w+)\b/, 'retificar ou excluir evento enviado errado'],
  [/\bordem\b|\bsequencia\b|\b(transmito|envio|mando|sobe|subo)\b.*\b(antes|primeiro)\b/, 'ordem de envio dos eventos'],
];

export async function conhecimento(ctx: Contexto, it: Interpretacao, pergunta: string): Promise<Resposta> {
  const codigo = it.entidades.evento;
  const comuns = {
    ferramentas: ['consultar_conhecimento_esocial'],
    acoes: [{ rotulo: 'Ver eventos importados', rota: '#/eventos' }],
    sugestoes: codigo === 'S-1299' ? ['Por que a folha não fecha?', 'O que é o evento S-1298?'] : ['Por que a folha não fecha?', 'O que é o evento S-1299?'],
  };
  const rejeicao = !codigo && /\brejei|\berro\b|\bms ?\d|\bcdresposta\b|\bcodigo de erro\b|\bmensagem\b/.test(it.texto);
  if (rejeicao) {
    const numero = it.texto.match(/\b(?:ms)? ?(\d{2,4})\b/)?.[1];
    const tool = await chamarFerramenta(ctx, moduloConhecimento, 'explicar_rejeicao_esocial', { codigo: numero, mensagem: pergunta });
    const d = tool?.dados as { encontrados: VerbeteEsocial[]; fontes?: Array<{ titulo: string; url: string }> } | undefined;
    const v = d?.encontrados[0];
    const sobre = { ...comuns, ferramentas: ['explicar_rejeicao_esocial'] };
    if (v) {
      return { ...sobre, conclusao: `${v.titulo}: ${v.resumo}`, linhas: [...v.detalhes.slice(0, 5), ...v.fontes.slice(0, 2).map((f) => `Fonte: ${f.titulo} ${f.url}`)], fazer: v.comoAgir?.slice(0, 4) };
    }
    return {
      ...sobre,
      conclusao: `${numero ? `A rejeição ${numero}` : 'Essa rejeição'} não está na base local, e não vou presumir a causa.`,
      linhas: (d?.fontes ?? []).map((f) => `Onde conferir: ${f.titulo} ${f.url}`),
      fazer: ['Cole aqui o texto completo do retorno do eSocial, sem CPF nem nomes, ou procure o número no documento de mensagens do sistema.'],
    };
  }
  const busca = REESCRITAS.find(([re]) => re.test(it.texto))?.[1] ?? termosDeBusca(pergunta);
  const comoConsertar = /\bcomo\b.*\b(retific|corrig|corrij|cancel|desfa)\w+/.test(it.texto);
  const achados = buscarConhecimento(codigo && !comoConsertar ? `${codigo} ${busca}` : busca, codigo ? 40 : 5);
  if (codigo) achados.push(...buscarConhecimento(codigo, 10).filter((v) => !achados.some((a) => a.id === v.id)));
  // com código na pergunta, um verbete de outro evento confundiria; rejeição só quando se pergunta por uma
  const validos = achados.filter((v) => v.categoria !== 'rejeicao' && (!codigo || comoConsertar || `${v.titulo} ${v.palavras.join(' ')}`.toUpperCase().includes(codigo)));
  const [melhor, ...resto] = validos;
  const evento = codigo ? Object.values(EVENTOS).find((e) => e.codigo === codigo) : undefined;
  const naBase = evento
    ? (ctx.arm.db.prepare("SELECT count(*) n FROM eventos WHERE emp_chave = ? AND tipo = ? AND situacao = 'ativo'").get(ctx.empresa, codigo) as { n: number }).n
    : 0;
  const linhaBase = evento ? [`Nesta base há ${pl(naBase, `evento ${codigo} ativo`, `eventos ${codigo} ativos`)}.`] : [];
  if (melhor) {
    return {
      ...comuns,
      conclusao: `${melhor.titulo}: ${melhor.resumo}`,
      linhas: [...melhor.detalhes.slice(0, 5), ...linhaBase, ...melhor.fontes.slice(0, 2).map((f) => `Fonte: ${f.titulo} ${f.url}`), ...resto.slice(0, 2).map((v) => `Veja também: ${v.titulo}`)],
      fazer: melhor.comoAgir?.slice(0, 4),
    };
  }
  if (evento) {
    return {
      ...comuns,
      conclusao: `${codigo} é o evento "${evento.nome}" (${GRUPOS[evento.grupo]}).`,
      linhas: linhaBase,
      fazer: ['Para regra de prazo ou de rejeição, confira o Manual de Orientação do eSocial no gov.br.'],
    };
  }
  return {
    ...comuns,
    conclusao: codigo
      ? `Não conheço o código ${codigo} entre os eventos do eSocial que o sistema cataloga.`
      : 'Não tenho um verbete sobre isso na base local e prefiro não afirmar uma regra sem fonte.',
    fazer: ['Consulte o Manual de Orientação do eSocial no gov.br.'],
  };
}

export function foraDoAssunto(): Resposta {
  return {
    conclusao: 'Só trato da folha de pagamento e do eSocial desta empresa; sobre isso não sei responder.',
    linhas: ['Posso mostrar a folha, os trabalhadores, as guias, as pendências ou explicar um evento do eSocial.'],
    acoes: [{ rotulo: 'Ver painel', rota: '#/painel' }],
    ferramentas: ['ajuda'],
    sugestoes: ['Resumo da folha', 'Quais guias vencem este mês?', 'O que o copiloto sabe fazer?'],
  };
}

export function ajuda(saudacao: boolean): Resposta {
  return {
    conclusao: saudacao ? 'Olá. Pergunte sobre a folha, trabalhadores, guias ou o eSocial desta empresa.' : 'Respondo, sem internet, perguntas sobre os XMLs importados desta empresa.',
    linhas: [
      'Folha: resumo, comparação entre meses, tributos, pagamentos e pendências',
      'Pessoas: quanto ganhou, holerite, ficha, admissões, desligamentos e férias',
      'Obrigações: por que não fecha, guias e vencimentos, prova real, auditoria de rubricas',
      `Documentos: ${definicoes().length} relatórios, mensagem de cobrança, raio-x e diagnóstico`,
    ],
    acoes: [{ rotulo: 'Ver painel', rota: '#/painel' }],
    ferramentas: ['ajuda'],
    sugestoes: ['Resumo da folha', 'Por que a folha não fecha?', 'Quais guias vencem este mês?'],
  };
}

export function naoEntendi(ctx: Contexto, it: Interpretacao, pergunta: string): Resposta {
  const e = it.entidades;
  const entendi = [
    e.competencias.length && `competência ${e.competencias.map(compBr).join(', ')}`,
    e.tributo && `tributo ${e.tributo.toUpperCase()}`,
    e.trabalhador && `trabalhador ${e.trabalhador.nome ?? e.trabalhador.matricula}`,
  ].filter(Boolean);
  const proximas = [...new Set([...it.alternativas, 'resumo', 'pendencias', 'nao_fecha', 'guias'] as Intencao[])]
    .map((i) => EXEMPLOS[i])
    .filter((x): x is string => !!x)
    .slice(0, 3);
  const verbetes = buscarConhecimento(pergunta, 3);
  return {
    conclusao: entendi.length
      ? `Entendi ${entendi.join(' e ')}, mas não o que você quer saber.`
      : 'Não entendi com segurança o que você quer saber sobre a folha ou o eSocial.',
    linhas: [...proximas.map((p) => `Você quis dizer: "${p}"`), ...verbetes.map((v) => `Sobre o eSocial: ${v.titulo}`)],
    fazer: ['Para pergunta aberta, configure um modelo de inteligência artificial no Copiloto.'],
    acoes: [{ rotulo: 'Configurar modelo', rota: '#/copiloto/config' }],
    ferramentas: ['ajuda'],
    sugestoes: proximas,
  };
}
