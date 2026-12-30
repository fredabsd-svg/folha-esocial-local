// Busca do ZIP no eSocial Web Geral. O login é sempre feito pela pessoa; a automação
// só age em endereços oficiais, confere o empregador e envia no máximo um pedido.
import type { Browser, Page } from 'playwright-core';
import { setTimeout as pausa } from 'node:timers/promises';
import { AvisoPortal, portalOficial, type FaseWeb, type PedidoWeb, type Progresso } from './portal/regras.js';
import { avisar, empregadorConfere, type Sessao } from './portal/sessao.js';
import { fecharAvisos } from './portal/avisos.js';
import { escolherPerfil } from './portal/perfil.js';
import { consultar } from './portal/consulta.js';
import { solicitar } from './portal/solicitacao.js';
import { baixar } from './portal/download.js';
import { gerarDiagnostico } from './portal/diagnostico.js';
import { hostDeLogin, orientacao, reconhecerTela, sessaoPerdida, type Tela } from './portal/telas.js';

export { AvisoPortal, classificarLinhas, perfilCorreto, portalOficial, validarDatas } from './portal/regras.js';
export type { FaseWeb, PedidoWeb } from './portal/regras.js';
export { abrirNavegador } from './portal/navegador.js';

export type OpcoesPortal = {
  /** Intervalos entre consultas; o último se repete. */
  intervalosMs?: number[];
  /** Soma máxima das esperas entre consultas. */
  tetoEsperaMs?: number;
  limiteLoginMs?: number;
  limiteAvisoMs?: number;
  maxPaginas?: number;
  tempoElementoMs?: number;
  esperar?: (ms: number, sinal: AbortSignal) => Promise<void>;
  agora?: () => number;
};

const LOGIN = 'https://login.esocial.gov.br/login.aspx';
const INTERVALOS = [30000, 45000, 60000, 90000, 120000];
const MAX_REENTRADAS = 2;

const aguardandoEntrada: Partial<Record<Tela, string>> = {
  'selecao-perfil': 'Selecione o perfil da empresa e o módulo Web Geral na janela aberta.',
  modulo: 'Escolha o módulo Web Geral na janela aberta.',
  manutencao: orientacao.manutencao,
  'sem-permissao': orientacao['sem-permissao'],
  aviso: 'Há um aviso aberto no eSocial. Leia e responda na janela aberta.',
};

/** Espera a pessoa entrar e o cabeçalho mostrar o empregador pedido, em qualquer aba. */
async function aguardarEmpregador(browser: Browser, s: Sessao, limiteMs: number, retomando: boolean) {
  const tentadas = new WeakSet<Page>();
  const fim = s.agora() + limiteMs;
  let ultima: Tela | undefined;
  let anunciada = '';
  while (s.agora() < fim && browser.isConnected() && s.ctx.pages().length) {
    s.sinal.throwIfAborted();
    for (const p of s.ctx.pages()) {
      if (!portalOficial(p.url())) continue;
      await fecharAvisos(p).catch(() => false);
      if (await empregadorConfere(p, s.pedido).catch(() => false)) {
        s.pagina = p;
        return;
      }
      ultima = await reconhecerTela(p);
      if (!tentadas.has(p) && ultima === 'selecao-perfil') {
        tentadas.add(p);
        s.pagina = p;
        await escolherPerfil(s).catch(() => {});
      }
      const mensagem =
        aguardandoEntrada[ultima] ??
        'Selecione o perfil da empresa no Web Geral. Aguardando o documento do empregador e o menu Download.';
      const fase: FaseWeb = retomando && sessaoPerdida(ultima) ? 'login' : 'perfil';
      if (fase + mensagem !== anunciada) {
        anunciada = fase + mensagem;
        avisar(s, fase, mensagem);
      }
    }
    await s.esperar(1200, s.sinal);
  }
  s.sinal.throwIfAborted();
  if (!browser.isConnected() || !s.ctx.pages().length) throw new AvisoPortal('A janela do eSocial foi fechada.');
  const minutos = Math.round(limiteMs / 60000);
  const causa =
    ultima && ultima !== 'desconhecida' && aguardandoEntrada[ultima]
      ? aguardandoEntrada[ultima]
      : 'Verifique o acesso ao Web Geral e se o menu Download aparece para este perfil.';
  throw new AvisoPortal(`Empregador não confirmado em ${minutos} minutos. ${causa}`);
}

function preparar(s: Sessao) {
  const observar = (p: Page) => {
    // Alerta é informativo; confirmação ou pergunta nunca é aceita pelo sistema.
    p.on('dialog', (d) => {
      if (d.type() === 'alert' || d.type() === 'beforeunload') return void d.accept().catch(() => {});
      s.confirmacaoRecusada = true;
      void d.dismiss().catch(() => {});
    });
  };
  s.ctx.on('page', observar);
}
function observarLogin(s: Sessao) {
  const observar = (p: Page) =>
    p.on('framenavigated', (quadro) => {
      if (p === s.pagina && quadro === p.mainFrame() && hostDeLogin(quadro.url())) s.passouPeloLogin = true;
    });
  s.ctx.pages().forEach(observar);
  s.ctx.on('page', observar);
}

export async function executarPortal(
  browser: Browser,
  pedido: PedidoWeb,
  progresso: Progresso,
  sinal: AbortSignal,
  max: number,
  opcoes: OpcoesPortal = {},
) {
  const {
    intervalosMs = INTERVALOS,
    tetoEsperaMs = 10 * 60000,
    limiteLoginMs = 10 * 60000,
    limiteAvisoMs = 3 * 60000,
    maxPaginas = 20,
    tempoElementoMs = 12000,
    agora = Date.now,
  } = opcoes;
  const esperar = opcoes.esperar ?? ((ms, s) => pausa(ms, undefined, { signal: s }));
  const ctx = await browser.newContext({ acceptDownloads: true, locale: 'pt-BR', viewport: null });
  ctx.setDefaultTimeout(tempoElementoMs);
  const janelaFechada = new AbortController();
  const s: Sessao = {
    ctx,
    pagina: undefined as unknown as Page,
    pedido,
    progresso,
    fase: 'login',
    sinal,
    esperar,
    agora,
    tempoElementoMs,
    limiteAvisoMs,
    confirmacaoRecusada: false,
    passouPeloLogin: false,
  };
  preparar(s);
  try {
    s.pagina = await ctx.newPage();
    avisar(
      s,
      'login',
      'Entre pelo Gov.br na janela aberta. Selecione o empregador e o módulo Web Geral. O sistema continuará sozinho.',
    );
    await s.pagina.goto(LOGIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await aguardarEmpregador(browser, s, limiteLoginMs, false);

    const vigiar = (p: Page) =>
      p.once('close', () => {
        if (p === s.pagina) janelaFechada.abort();
      });
    ctx.pages().forEach(vigiar);
    ctx.on('page', vigiar);
    observarLogin(s);
    s.sinal = AbortSignal.any([sinal, janelaFechada.signal]);

    let enviado = pedido.somenteConsulta;
    let esperado = 0;
    let volta = 0;
    let reentradas = 0;
    for (;;) {
      s.sinal.throwIfAborted();
      try {
        avisar(s, 'consulta', 'Conferindo solicitações do período no eSocial.');
        const encontrado = await consultar(s, maxPaginas);
        if (encontrado?.disponivel) {
          avisar(s, 'baixando', 'Baixando o ZIP do período selecionado.');
          return await baixar(s, encontrado.linha, max);
        }
        if (!encontrado && !enviado) {
          await solicitar(s, () => (enviado = true));
          continue;
        }
        if (!encontrado && pedido.somenteConsulta)
          throw new AvisoPortal('Nenhum pedido disponível para esse período. Nenhuma nova solicitação foi enviada.');
        const intervalo = intervalosMs[Math.min(volta++, intervalosMs.length - 1)];
        if (esperado + intervalo > tetoEsperaMs) break;
        esperado += intervalo;
        const hora = new Date(agora() + intervalo).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const detalhe = { proximaConsulta: new Date(agora() + intervalo).toISOString() };
        if (encontrado)
          avisar(
            s,
            'aguardando',
            `Pedido localizado. Próxima consulta às ${hora}. Você também pode parar e retomar mais tarde.`,
            detalhe,
          );
        else
          avisar(
            s,
            'consulta',
            `O envio ainda não apareceu no painel. Nova conferência às ${hora}, sem repetir o pedido.`,
            detalhe,
          );
        await esperar(intervalo, s.sinal);
      } catch (e) {
        if (s.sinal.aborted || reentradas >= MAX_REENTRADAS) throw e;
        const tela = await reconhecerTela(s.pagina);
        if (!sessaoPerdida(tela) && !s.passouPeloLogin) throw e;
        reentradas++;
        avisar(
          s,
          'login',
          'A sessão do eSocial expirou. Entre novamente na mesma janela. Depois o sistema continua sem repetir o pedido.',
        );
        if (tela === 'sessao-expirada') await s.pagina.goto(LOGIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await aguardarEmpregador(browser, s, limiteLoginMs, true);
        s.passouPeloLogin = false;
      }
    }
    throw new AvisoPortal('O ZIP ainda não foi localizado. Retome a consulta mais tarde sem repetir o pedido.');
  } catch (e) {
    // Quem interrompeu foi a pessoa: não é uma falha do portal.
    if (sinal.aborted) throw e;
    const aviso = janelaFechada.signal.aborted
      ? new AvisoPortal('A janela do eSocial foi fechada. Retome a consulta sem repetir o pedido.')
      : e instanceof AvisoPortal
        ? e
        : new AvisoPortal(orientacao[s.pagina && !s.pagina.isClosed() ? await reconhecerTela(s.pagina) : 'desconhecida']);
    aviso.diagnostico = await gerarDiagnostico(ctx, s.pagina, s.fase);
    throw aviso;
  }
}
