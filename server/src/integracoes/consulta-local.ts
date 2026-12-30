/**
 * Motor local do Copiloto (modo padrão, sem chave de API): interpreta a pergunta
 * em português e responde com os valores das funções de domínio.
 */
import type { Armazenamento } from '../db/armazenamento.js';
import type { Tabelas } from '../calculo/tabelas.js';
import { Dados } from '../dominio/dados.js';
import { definicoes } from '../relatorios/registro.js';
import type { MensagemChat } from './ia-provedores.js';
import { compBr, Contexto } from './local/contexto.js';
import { interpretar, type Interpretacao } from './local/intencoes.js';
import { redigir, type Resposta } from './local/resposta.js';
import * as apoio from './local/respostas-apoio.js';
import * as folha from './local/respostas-folha.js';
import * as obrigacoes from './local/respostas-obrigacoes.js';
import * as pessoas from './local/respostas-pessoas.js';

export function diagnosticoLocal(arm: Armazenamento, empresa: string, tab: Tabelas, comp?: string) {
  const periodos = new Dados(arm.db,empresa).competencias();
  const c = comp || periodos[0];
  return {
    competencias: periodos, selecionada: c ?? null, eventosAtivos: arm.db.prepare(
      "SELECT tipo,count(*) AS quantidade FROM eventos WHERE emp_chave=? AND situacao='ativo' GROUP BY tipo ORDER BY tipo"
    ).all(empresa),
    tabelas: c ? { inss: tab.inss(c)?.id ?? null, irrf: tab.irrf(c)?.id ?? null, fgts: tab.fgts(c)?.id ?? null } : null,
    relatorios: definicoes().map(r=>r.tipo),
  };
}

function diagnostico(ctx: Contexto, comp: string | undefined): Resposta {
  const info = diagnosticoLocal(ctx.arm, ctx.empresa, ctx.tab, comp);
  const eventos = info.eventosAtivos as Array<{ tipo: string; quantidade: number }>;
  return {
    conclusao: `${ctx.competencias.length === 1 ? 'Há 1 competência importada' : `Há ${ctx.competencias.length} competências importadas`}: ${ctx.competencias.map(compBr).join(', ') || 'nenhuma'}.`,
    linhas: [
      `Tabelas de ${comp ? compBr(comp) : 'período ainda não escolhido'}: ${Object.entries(info.tabelas ?? {}).map(([k, v]) => `${k.toUpperCase()} ${v || '[AUSENTE]'}`).join(', ') || '[AUSENTE]'}`,
      `${info.relatorios.length} relatórios disponíveis`,
    ],
    tabela: { colunas: ['Evento [XML]', 'Quantidade ativa'], linhas: eventos.map((x) => [x.tipo, String(x.quantidade)]) },
    acoes: [{ rotulo: 'Ver eventos', rota: '#/eventos' }, { rotulo: 'Ver importações', rota: '#/importacoes' }],
    ferramentas: ['diagnostico_local'],
    sugestoes: ['Raio-x da empresa', 'Resumo da folha'],
  };
}

const PRECISA_DE_PESSOA = ['valor_trabalhador', 'demonstrativo', 'ficha_trabalhador'];

/** Pede que se escolha o trabalhador, ou diz que o nome citado não existe. */
function escolherPessoa(ctx: Contexto, it: Interpretacao): Resposta {
  const e = it.entidades;
  const lista = e.ambiguos ?? ctx.pessoas();
  const nomes = lista.map((p) => [p.nome ?? '[AUSENTE]', p.matricula ?? '[AUSENTE]']);
  return {
    conclusao: e.ambiguos
      ? `Há ${lista.length} trabalhadores que combinam com o que você escreveu. Qual deles?`
      : e.nomeDesconhecido
        ? `Não encontrei trabalhador "${e.nomeDesconhecido}" nesta empresa.`
        : 'De qual trabalhador? Diga o nome, o CPF ou a matrícula.',
    tabela: { colunas: ['Trabalhador', 'Matrícula'], linhas: nomes },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }],
    ferramentas: ['consultar_trabalhador'],
    sugestoes: lista.slice(0, 3).map((p) => (it.intencao === 'demonstrativo' ? `Holerite de ${p.nome ?? p.matricula}` : `Quanto ganhou ${p.nome ?? p.matricula}?`)),
  };
}

async function responder(ctx: Contexto, it: Interpretacao, pergunta: string): Promise<{ r: Resposta; notas: string[] }> {
  const e = it.entidades;
  const i = it.intencao;
  const sem = (r: Resposta) => ({ r, notas: [] as string[] });

  if (i === 'saudacao' || i === 'ajuda') return sem(apoio.ajuda(i === 'saudacao'));
  if (i === 'conhecimento') return sem(await apoio.conhecimento(ctx, it, pergunta));
  if (i === 'fora_do_assunto') return sem(apoio.foraDoAssunto());
  if (i === 'desconhecida') return sem(apoio.naoEntendi(ctx, it, pergunta));

  const ativa = ctx.ativa && ctx.competencias.includes(ctx.ativa) ? ctx.ativa : undefined;
  const comp = e.competencias[0] ?? ativa ?? ctx.competencias[0];
  if (i === 'diagnostico') return sem(diagnostico(ctx, comp));
  if (!comp) {
    return sem({
      conclusao: 'Importe os XMLs para começar.',
      acoes: [{ rotulo: 'Importar arquivos', rota: '#/importacoes' }, { rotulo: 'Obter XMLs', rota: '#/obter' }],
      ferramentas: ['competencias'],
      sugestoes: ['O que é o evento S-1299?'],
    });
  }
  // responder sobre outro mês no lugar do pedido induziria a erro
  if (e.faltantes.length && !e.competencias.length && !e.vencimentoEm) {
    return sem({
      conclusao: `Não há dados de ${e.faltantes.map(compBr).join(', ')} nesta empresa [AUSENTE].`,
      linhas: [`Competências importadas: ${ctx.competencias.map(compBr).join(', ')}.`],
      fazer: ['Importe os XMLs dessa competência ou pergunte sobre uma das importadas.'],
      acoes: [{ rotulo: 'Importar arquivos', rota: '#/importacoes' }, { rotulo: 'Obter XMLs', rota: '#/obter' }],
      ferramentas: ['competencias'],
      sugestoes: [`Resumo da folha de ${compBr(ctx.competencias[0])}`, 'Diagnóstico da base'],
    });
  }
  const notas = [...e.notas];
  if (e.faltantes.length && e.competencias.length) notas.push(`Sem dados de ${e.faltantes.map(compBr).join(', ')}; ficaram de fora.`);

  if ((PRECISA_DE_PESSOA.includes(i) && !e.trabalhador) || (e.ambiguos && !['movimentacao', 'ranking'].includes(i))) {
    return { r: escolherPessoa(ctx, it), notas };
  }
  if (e.nomeDesconhecido && !e.trabalhador && i === 'movimentacao' && /\b(do|da) /.test(it.texto)) return { r: escolherPessoa(ctx, it), notas };

  const r = await (async (): Promise<Resposta> => {
    switch (i) {
      case 'resumo': return folha.resumo(ctx, it, comp);
      case 'nao_fecha': return folha.naoFecha(ctx, comp);
      case 'pendencias': return folha.pendencias(ctx, comp);
      case 'pagamentos': return folha.pagamentos(ctx, it, comp);
      case 'tributo': return folha.tributos(ctx, it, comp);
      case 'comparacao': return folha.comparacao(ctx, it);
      case 'decimo_terceiro': return folha.decimoTerceiro(ctx, it);
      case 'anomalias': return folha.anomalias(ctx, comp);
      case 'valor_trabalhador': return pessoas.valorTrabalhador(ctx, it, comp);
      case 'demonstrativo': return pessoas.demonstrativo(ctx, it, comp);
      case 'ficha_trabalhador': return pessoas.ficha(ctx, it);
      case 'lista_trabalhadores': return /\bdependentes?\b/.test(it.texto) ? pessoas.dependentes(ctx, comp) : pessoas.listaTrabalhadores(ctx, comp, it.texto);
      case 'ranking': return pessoas.ranking(ctx, it, comp);
      case 'movimentacao': return pessoas.movimentacao(ctx, it);
      case 'rubrica': return pessoas.consultaRubrica(ctx, it, comp);
      case 'consignado': return pessoas.consignado(ctx, it, comp);
      case 'guias': return obrigacoes.guias(ctx, it, comp);
      case 'prova_real': return obrigacoes.provaReal(ctx, comp);
      case 'auditoria_rubricas': return obrigacoes.auditoriaRubricas(ctx);
      case 'relatorio': return obrigacoes.relatorio(ctx, it, comp);
      case 'cobranca': return obrigacoes.cobranca(ctx, it, comp);
      case 'raio_x': return obrigacoes.raioX(ctx);
      case 'ranking_rubricas': return pessoas.rankingRubricas(ctx, it, comp);
      case 'prazo_rescisao': return pessoas.prazoRescisao(ctx, it);
      case 'confianca': return folha.confianca(ctx, comp);
      case 'faltam_importar': return folha.faltamImportar(ctx, comp);
      case 'envios': return obrigacoes.envios(ctx, it);
    }
  })();
  return { r, notas };
}

const hojeBrasilia = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

/** Só a interpretação, para conferir o entendimento sem montar a resposta. */
export function interpretarPergunta(arm: Armazenamento, empresa: string, tab: Tabelas, pergunta: string, competencia?: string, historico?: MensagemChat[], hoje = hojeBrasilia()) {
  return interpretar(new Contexto(arm, empresa, tab, competencia, hoje), pergunta, historico);
}

export async function consultaLocal(
  arm: Armazenamento,
  empresa: string,
  tab: Tabelas,
  entrada: string,
  competencia?: string,
  historico?: MensagemChat[],
  hoje = hojeBrasilia(),
) {
  const ctx = new Contexto(arm, empresa, tab, competencia || undefined, hoje);
  const it = interpretar(ctx, entrada, historico);
  const { r, notas } = await responder(ctx, it, entrada);
  return {
    resposta: redigir(r, notas),
    modelo: 'Consulta local',
    provedor: 'local',
    mascarouPii: false,
    ferramentasUsadas: r.ferramentas.map((nome) => ({ nome, resumo: 'Processado localmente', argumentos: {} })),
    acoesSugeridas: r.acoes,
    sugestoes: r.sugestoes.slice(0, 3),
  };
}
