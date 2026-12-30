/**
 * Copiloto DP: conversa com o modelo usando ferramentas determinísticas.
 *
 * O cálculo e as conferências são do motor local; o modelo só consulta, explica e tem
 * os números conferidos depois. Raio-X e auditoria S-1010 funcionam sem IA.
 */
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { Dados } from '../dominio/dados.js';
import { normalizarCompetencia } from './copiloto-competencia.js';
import { montarContexto } from './copiloto-contexto.js';
import { enxugar, limitarResultado, montarRegistro, normalizarArgumentos, propostaDeMelhoria, type ContextoCopiloto } from './copiloto-ferramentas.js';
import { compactarHistorico } from './copiloto-historico.js';
import { criarDesmascaradorStream, criarPrivacidade } from './copiloto-privacidade.js';
import { criarSystemPrompt, INSTRUCAO_RAIO_X, PEDIDO_RAIO_X } from './copiloto-prompt.js';
import { pedidoDeCorrecao, verificarResposta } from './copiloto-verificacao.js';
import { lerIaCofre, type TipoProvedorIa } from './cofre.js';
import type { OpcoesChat, UsoTokens, VerificacaoResposta } from './ferramentas-base.js';
import {
  executarChatComFerramentas,
  type FerramentaIa,
  type MensagemChat,
  type ResultadoChatIa,
  type UsoFerramentaIa,
} from './ia-provedores.js';
import { prepararRevisao } from './revisao-codigo.js';

export { mascararPii } from './copiloto-privacidade.js';
export { verificarResposta } from './copiloto-verificacao.js';
export * from './copiloto-raiox.js';

/**
 * Ferramentas oferecidas sempre; a de código só existe quando a pessoa escolhe um arquivo.
 * É função porque o Radar e o Copiloto se importam mutuamente.
 */
export const ferramentasPadrao = (): FerramentaIa[] => [...montarRegistro().values()].map((f) => f.definicao);

export interface AcaoSugerida {
  rotulo: string;
  rota: string;
}

export interface ResultadoCopiloto {
  resposta: string;
  ferramentasUsadas: UsoFerramentaIa[];
  acoesSugeridas: AcaoSugerida[];
  provedor: TipoProvedorIa;
  modelo: string;
  mascarouPii: boolean;
  verificacao?: VerificacaoResposta;
  uso?: UsoTokens;
}

const ROTULOS_ROTA: Record<string, string> = {
  painel: 'Abrir Painel',
  obter: 'Obter XMLs (eSocial)',
  importacoes: 'Ver Importações',
  eventos: 'Explorar Eventos',
  trabalhadores: 'Ver Trabalhadores',
  relatorios: 'Abrir Relatórios',
  pendencias: 'Revisar Pendências e Divergências',
  complementos: 'Preencher Complementos',
  empresas: 'Cadastro de Empresas',
  configuracoes: 'Abrir Configurações',
};

function extrairAcoesDoTexto(texto: string, registrar: (rotulo: string, rota: string) => void): void {
  for (const m of texto.matchAll(/#\/([a-z0-9_-]+(?:\/[a-z0-9_-]+){0,2})/gi)) {
    const rotulo = ROTULOS_ROTA[m[1]!.split('/')[0]!.toLowerCase()];
    if (rotulo && !m[1]!.endsWith('/previa')) registrar(rotulo, `#/${m[1]}`);
  }
}

const somarUso = (a?: UsoTokens, b?: UsoTokens): UsoTokens | undefined => {
  if (!a || !b) return a ?? b;
  const cache = a.cache === undefined && b.cache === undefined ? {} : { cache: (a.cache ?? 0) + (b.cache ?? 0) };
  return { entrada: a.entrada + b.entrada, saida: a.saida + b.saida, ...cache };
};

export async function conversarComCopiloto(
  arm: Armazenamento,
  tab: Tabelas,
  entrada: {
    empresa: string;
    competencia?: string;
    mensagens: MensagemChat[];
    moduloCodigo?: unknown;
    modoRaioX?: boolean;
  },
  opcoes: OpcoesChat = {},
): Promise<ResultadoCopiloto> {
  const empresa = (entrada.empresa ?? '').trim();
  if (!empresa) {
    throw new Error('Selecione uma empresa antes de conversar com o Copiloto DP.');
  }

  const cfg = await lerIaCofre(arm);
  if (!cfg || !cfg.modelo || !cfg.baseUrl) {
    throw new Error(
      'Conector de IA não configurado. Acesse a aba "Conector Universal de IA" nas Configurações para escolher um provedor (Gemini, OpenAI, Claude, DeepSeek, Groq, OpenRouter, LM Studio ou Ollama) e salvar suas credenciais no cofre local.',
    );
  }

  const disponiveis = new Dados(arm.db, empresa).competencias();
  const pedida = entrada.competencia?.trim();
  const competencia = pedida ? normalizarCompetencia(pedida, disponiveis) : disponiveis[0];
  const privacidade = criarPrivacidade(arm, tab, empresa, cfg.mascararPii);
  const ctx: ContextoCopiloto = { arm, tab, empresa, competencia, mascararPii: cfg.mascararPii };

  const acoes = new Map<string, AcaoSugerida>();
  const registrarAcao = (rotulo: string, rota: string) => {
    if (!acoes.has(rota)) acoes.set(rota, { rotulo, rota });
  };

  const revisao = prepararRevisao(entrada.moduloCodigo);
  const registro = montarRegistro();
  if (revisao) {
    registro.set(propostaDeMelhoria.definicao.nome, propostaDeMelhoria);
    registro.set(revisao.ferramenta.nome, {
      definicao: revisao.ferramenta,
      executar: async (args) => ({ dados: await revisao.ler(args) }),
    });
  }

  /** O que o modelo recebeu das ferramentas, para conferir os números depois. */
  const resultados: unknown[] = [];
  const executor = async (nome: string, args: Record<string, unknown>): Promise<unknown> => {
    opcoes.sinal?.throwIfAborted();
    const escolhida = registro.get(nome);
    if (!escolhida) throw new Error(`Ferramenta desconhecida: ${nome}`);
    try {
      const preparados = normalizarArgumentos(privacidade.resolverArgumentos(args), disponiveis);
      const { dados, acoes: novas } = await escolhida.executar(preparados, ctx);
      for (const a of novas ?? []) registrarAcao(a.rotulo, a.rota);
      // O trecho de código é do próprio sistema e não pode ser alterado.
      let saida = dados;
      if (nome !== revisao?.ferramenta.nome) {
        saida = enxugar(dados);
        if (cfg.mascararPii) saida = JSON.parse(JSON.stringify(privacidade.mascarar(saida) ?? null).split(empresa).join('empresa ativa'));
      }
      saida = limitarResultado(saida);
      resultados.push(saida);
      return saida;
    } catch (e) {
      const mensagem = e instanceof Error ? e.message : String(e);
      throw new Error(cfg.mascararPii ? privacidade.mascararTexto(mensagem) : mensagem);
    }
  };

  const originais: MensagemChat[] = entrada.mensagens?.length
    ? entrada.mensagens
    : [{ role: 'user', content: entrada.modoRaioX ? PEDIDO_RAIO_X : 'Apresente um resumo da situação atual desta empresa.' }];
  // A conversa salva guarda os nomes reais: tudo passa pela máscara a cada envio.
  const mensagens = compactarHistorico(originais).map((m) => ({ role: m.role, content: privacidade.mascararTexto(m.content) }));

  const contexto = montarContexto(arm, tab, empresa, competencia);
  const pergunta = mensagens.at(-1)!.content;
  const extra = entrada.modoRaioX ? `\n${INSTRUCAO_RAIO_X}` : '';
  mensagens[mensagens.length - 1] = {
    role: mensagens.at(-1)!.role,
    content: `${pergunta}\n\n<contexto_do_sistema>\n${contexto}${extra}\n</contexto_do_sistema>`,
  };

  // Na tela, que é local, os apelidos voltam a ser nomes, inclusive no texto que chega aos pedaços.
  const fluxo = criarDesmascaradorStream(privacidade.desmascarar);
  const soltar = () => {
    const delta = fluxo.finalizar();
    if (delta) opcoes.aoEvento?.({ tipo: 'texto', delta });
  };
  const eventos: OpcoesChat = {
    sinal: opcoes.sinal,
    aoEvento:
      opcoes.aoEvento &&
      ((evento) => {
        if (evento.tipo === 'texto') {
          const delta = fluxo.empurrar(evento.delta);
          if (delta) opcoes.aoEvento?.({ tipo: 'texto', delta });
          return;
        }
        if (evento.tipo === 'descartar_texto') fluxo.descartar();
        else soltar();
        opcoes.aoEvento?.(privacidade.desmascararValor(evento));
      }),
  };

  const system = criarSystemPrompt(cfg.mascararPii);
  const ferramentas = [...registro.values()].map((f) => f.definicao);
  const chamar = async (msgs: MensagemChat[], rodadas: number) => {
    const r: ResultadoChatIa & { uso?: UsoTokens } = await executarChatComFerramentas(
      cfg,
      system,
      msgs,
      ferramentas,
      executor,
      rodadas,
      eventos,
    );
    soltar();
    return r;
  };

  const resultado = await chamar(mensagens, 6);
  let resposta = resultado.resposta;
  let uso = resultado.uso;
  const usadas = [...resultado.ferramentasUsadas];
  const conferir = (texto: string) => verificarResposta(texto, resultados, [contexto, pergunta]);
  let verificacao = conferir(resposta);

  if (verificacao.status === 'atencao') {
    opcoes.aoEvento?.({ tipo: 'etapa', mensagem: 'Conferindo os valores citados' });
    opcoes.aoEvento?.({ tipo: 'descartar_texto' });
    try {
      const correcao = await chamar(
        [...mensagens, { role: 'assistant', content: resposta }, { role: 'user', content: pedidoDeCorrecao(verificacao.valoresNaoEncontrados) }],
        3,
      );
      uso = somarUso(uso, correcao.uso);
      usadas.push(...correcao.ferramentasUsadas);
      const nova = conferir(correcao.resposta);
      const falhou = /^(O modelo .*não retornou|Não foi possível concluir)/i.test(correcao.resposta);
      if (!falhou && nova.valoresNaoEncontrados.length < verificacao.valoresNaoEncontrados.length) {
        resposta = correcao.resposta;
        verificacao = nova;
      }
    } catch (e) {
      // A primeira resposta já existe e segue marcada para conferência; cancelamento continua valendo.
      if (opcoes.sinal?.aborted) throw e;
    }
  }

  resposta = privacidade.desmascarar(resposta);
  extrairAcoesDoTexto(resposta, registrarAcao);

  return {
    resposta,
    ferramentasUsadas: privacidade.desmascararValor(usadas),
    acoesSugeridas: [...acoes.values()].slice(0, 8),
    provedor: resultado.provedor,
    modelo: resultado.modelo,
    mascarouPii: cfg.mascararPii,
    verificacao: privacidade.desmascararValor(verificacao),
    ...(uso ? { uso } : {}),
  };
}
