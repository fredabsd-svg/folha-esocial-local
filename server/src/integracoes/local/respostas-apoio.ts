/** Conhecimento do eSocial, saudação, ajuda, diagnóstico e perguntas não entendidas. */
import { EVENTOS } from '../../esocial/catalogo.js';
import { definicoes } from '../../relatorios/registro.js';
import { buscarConhecimento } from '../conhecimento-esocial.js';
import { compBr, type Contexto } from './contexto.js';
import type { Intencao, Interpretacao } from './intencoes.js';
import type { Resposta } from './resposta.js';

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
};

const GRUPOS: Record<string, string> = {
  tabela: 'evento de tabela', nao_periodico: 'evento não periódico', periodico: 'evento periódico', totalizador: 'totalizador devolvido pelo eSocial', exclusao: 'evento de exclusão', outro: 'evento',
};

export function conhecimento(ctx: Contexto, it: Interpretacao, pergunta: string): Resposta {
  const codigo = it.entidades.evento;
  const achados = buscarConhecimento(codigo ? `${codigo} ${pergunta}` : pergunta, 4);
  // com código na pergunta, um verbete de outro evento confundiria
  const doCodigo = codigo ? achados.filter((v) => `${v.titulo} ${v.palavras.join(' ')}`.toUpperCase().includes(codigo)) : achados;
  const [melhor, ...resto] = doCodigo;
  const comuns = {
    ferramentas: ['consultar_conhecimento_esocial'],
    acoes: [{ rotulo: 'Ver eventos importados', rota: '#/eventos' }],
    sugestoes: codigo === 'S-1299' ? ['Por que a folha não fecha?', 'O que é o evento S-1298?'] : ['Por que a folha não fecha?', 'O que é o evento S-1299?'],
  };
  const evento = codigo ? Object.values(EVENTOS).find((e) => e.codigo === codigo) : undefined;
  const naBase = evento
    ? (ctx.arm.db.prepare("SELECT count(*) n FROM eventos WHERE emp_chave = ? AND tipo = ? AND situacao = 'ativo'").get(ctx.empresa, codigo) as { n: number }).n
    : 0;
  const linhaBase = evento ? [`Nesta base há ${naBase} evento(s) ${codigo} ativo(s).`] : [];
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
      linhas: [
        ...linhaBase,
        ...(codigo === 'S-1298' || codigo === 'S-1299' ? ['Aqui, a competência aparece como fechada ou reaberta conforme o mais recente entre S-1299 e S-1298 importados.'] : []),
      ],
      fazer: ['Para regra de prazo ou de rejeição, confira o Manual de Orientação do eSocial no gov.br.'],
    };
  }
  return {
    ...comuns,
    conclusao: codigo
      ? `Não conheço o código ${codigo} entre os eventos do eSocial que o sistema cataloga.`
      : 'Não tenho um verbete sobre isso na base local e prefiro não afirmar uma regra sem fonte.',
    fazer: ['Consulte o Manual de Orientação do eSocial no gov.br.', 'Se é uma rejeição, informe o código e a mensagem exatos do retorno.'],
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
    e.nomeDesconhecido && `o nome "${e.nomeDesconhecido}", que não está cadastrado`,
  ].filter(Boolean);
  const proximas = [...new Set([...it.alternativas, 'resumo', 'pendencias', 'nao_fecha', 'guias'] as Intencao[])]
    .map((i) => EXEMPLOS[i])
    .filter((x): x is string => !!x)
    .slice(0, 3);
  const verbetes = buscarConhecimento(pergunta, 3);
  return {
    conclusao: entendi.length
      ? `Entendi ${entendi.join(' e ')}, mas não o que você quer saber.`
      : 'Não identifiquei um assunto da folha ou do eSocial nessa pergunta.',
    linhas: [...proximas.map((p) => `Você quis dizer: "${p}"`), ...verbetes.map((v) => `Sobre o eSocial: ${v.titulo}`)],
    fazer: ['Para pergunta aberta, configure um modelo de inteligência artificial no Copiloto.'],
    acoes: [{ rotulo: 'Configurar modelo', rota: '#/copiloto/config' }],
    ferramentas: ['ajuda'],
    sugestoes: proximas,
  };
}
