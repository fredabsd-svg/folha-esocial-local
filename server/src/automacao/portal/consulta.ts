// Consulta dos pedidos registrados, percorrendo todas as páginas do resultado.
import type { Locator } from 'playwright-core';
import { AvisoPortal, classificarLinhas, FILTRO_TODAS, normal, painelIlegivel, SEM_REGISTROS } from './regras.js';
import { botao, conferir, selecionar, type Area, type Sessao } from './sessao.js';
import { navegar } from './menu.js';
import { orientacao, reconhecerTela, SELETOR_ERRO } from './telas.js';

export const incompleta =
  'Não consegui ler todas as páginas de pedidos do eSocial. Nenhuma nova solicitação foi enviada. Confira o painel de downloads.';

const CAIXA_PAGINAS = '.pagination,.paginacao,.br-pagination,.dataTables_paginate,nav[aria-label*="pagina" i]';

function tabelaPedidos(a: Area) {
  return a
    .locator('table:visible')
    .filter({ hasText: /Tipo da Solicita[çc][ãa]o/i })
    .filter({ hasText: /Detalhamento/i });
}
const linhasDe = (a: Area) =>
  tabelaPedidos(a)
    .locator('tbody tr')
    .filter({ has: a.locator('td') });

async function lerPagina(a: Area) {
  const tabela = tabelaPedidos(a);
  if ((await tabela.count()) !== 1) throw new AvisoPortal(painelIlegivel);
  const cab = await tabela.locator('tr').first().locator('th,td').allInnerTexts();
  if (
    !/tipo da solicitacao/.test(normal(cab[2] ?? '')) ||
    !/detalhamento/.test(normal(cab[3] ?? '')) ||
    !/situacao/.test(normal(cab[4] ?? '')) ||
    !/acoes/.test(normal(cab.at(-1) ?? ''))
  )
    throw new AvisoPortal(painelIlegivel);
  return linhasDe(a).evaluateAll((rows) => rows.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText)));
}

function controlesDePagina(a: Area) {
  return a
    .locator(
      CAIXA_PAGINAS.split(',')
        .flatMap((c) => [c + ' a', c + ' button'])
        .join(',') + ',a[rel="next"],a[rel="prev"]',
    )
    .filter({ visible: true });
}

async function lerControles(a: Area) {
  const controles = controlesDePagina(a);
  const itens = await controles.evaluateAll((els) =>
    els.map((e) => ({
      texto: (e as HTMLElement).innerText.trim(),
      rotulo: (e.getAttribute('aria-label') || e.getAttribute('title') || '').trim(),
      rel: e.getAttribute('rel') ?? '',
      desabilitado:
        e.hasAttribute('disabled') ||
        e.getAttribute('aria-disabled') === 'true' ||
        !!e.closest('.disabled') ||
        e.classList.contains('disabled'),
    })),
  );
  const marcada = a.locator(CAIXA_PAGINAS).locator('.active,.current,[aria-current="page"]').filter({ visible: true });
  const atual = (await marcada.count()) ? Number((await marcada.first().innerText()).match(/\d+/)?.[0]) || null : null;
  return { controles, itens, atual };
}
type Controles = Awaited<ReturnType<typeof lerControles>>;

function acharControle(c: Controles, sentido: 'proxima' | 'anterior', numeroDaPagina: number) {
  const proxima = sentido === 'proxima';
  const palavra = proxima ? /^(?:pr[oó]xim|seguinte|next)/i : /^(?:anterior|previous|prev)/i;
  const numero = String(numeroDaPagina + (proxima ? 1 : -1));
  const criterios: ((i: Controles['itens'][number]) => boolean)[] = [
    (i) => i.rel === (proxima ? 'next' : 'prev'),
    (i) => palavra.test(i.texto) || palavra.test(i.rotulo),
    (i) => i.texto === numero,
    (i) => (proxima ? /^[›>]$/ : /^[‹<]$/).test(i.texto),
    // Sem números, o sinal duplo é o único avanço; com números costuma significar "última".
    (i) => !c.itens.some((x) => /^\d+$/.test(x.texto)) && (proxima ? i.texto === '»' : i.texto === '«'),
  ];
  for (const criterio of criterios) {
    const n = c.itens.findIndex(criterio);
    if (n >= 0) return c.itens[n].desabilitado ? null : c.controles.nth(n);
  }
  return null;
}

/** Clica em um controle de paginação e espera a tabela mudar. */
async function mudarPagina(s: Sessao, a: Area, controle: Locator, anterior: string) {
  await controle.click();
  const fim = Date.now() + s.tempoElementoMs;
  while (Date.now() < fim) {
    await s.pagina.waitForTimeout(200);
    try {
      if (await a.locator('[aria-busy="true"]:visible,.loading:visible').count()) continue;
      const linhas = await lerPagina(a);
      if (linhas.length && JSON.stringify(linhas) !== anterior) return linhas;
    } catch {
      // A tabela some enquanto a página é trocada.
    }
  }
  throw new AvisoPortal(incompleta);
}

async function percorrer(s: Sessao, a: Area, maxPaginas: number) {
  let controles = await lerControles(a);
  // O portal pode lembrar a última página visitada: a leitura precisa começar da primeira.
  if (controles.atual && controles.atual > 1) {
    const primeira = controles.itens.findIndex((i) => i.texto === '1' && !i.desabilitado);
    if (primeira < 0) throw new AvisoPortal(incompleta);
    await mudarPagina(s, a, controles.controles.nth(primeira), JSON.stringify(await lerPagina(a)));
  }
  const paginas = [await lerPagina(a)];
  const vistas = new Set([JSON.stringify(paginas[0])]);
  for (;;) {
    controles = await lerControles(a);
    const proxima = acharControle(controles, 'proxima', paginas.length);
    if (!proxima) {
      if (controles.itens.some((i) => /^\d+$/.test(i.texto) && Number(i.texto) > paginas.length))
        throw new AvisoPortal(incompleta);
      return paginas;
    }
    if (paginas.length >= maxPaginas) throw new AvisoPortal(incompleta);
    const linhas = await mudarPagina(s, a, proxima, JSON.stringify(paginas.at(-1)));
    if (vistas.has(JSON.stringify(linhas))) throw new AvisoPortal(incompleta);
    vistas.add(JSON.stringify(linhas));
    paginas.push(linhas);
    await conferir(s);
  }
}

async function voltarPara(s: Sessao, a: Area, paginas: string[][][], destino: number) {
  let atual = paginas.length - 1;
  while (atual > destino) {
    const c = await lerControles(a);
    const direto = c.itens.findIndex((i) => i.texto === String(destino + 1) && !i.desabilitado);
    const controle = direto >= 0 ? c.controles.nth(direto) : acharControle(c, 'anterior', atual + 1);
    if (!controle) throw new AvisoPortal(incompleta);
    await mudarPagina(s, a, controle, JSON.stringify(paginas[atual]));
    atual = direto >= 0 ? destino : atual - 1;
  }
  if (JSON.stringify(await lerPagina(a)) !== JSON.stringify(paginas[destino]))
    throw new AvisoPortal('O painel de pedidos mudou durante a leitura. Retome a consulta.');
}

export async function consultar(s: Sessao, maxPaginas: number) {
  await navegar(s, 'Consulta');
  const filtro = await selecionar(s, FILTRO_TODAS);
  const { area } = filtro;
  await conferir(s);
  const consultarBotao = botao(area, /^Consultar$/i).and(area.locator(':visible'));
  if (
    (await consultarBotao.count()) !== 1 ||
    !(await consultarBotao.isEnabled()) ||
    (await filtro.campo.inputValue()) !== filtro.valor
  )
    throw new AvisoPortal(orientacao.consulta);
  // O painel pode manter o resultado anterior enquanto uma consulta AJAX está em andamento.
  // Só aceitamos uma nova página ou alteração na própria região de resultados.
  type Observacao = Window & { __folhaPainel?: { atualizado: boolean; observer: MutationObserver } };
  await area.evaluate((vazio) => {
    const w = window as Observacao;
    const resultado = (node: Node) => {
      const el = node instanceof Element ? node : node.parentElement;
      if (!el) return false;
      const tabela = el.closest('table') ?? el.querySelector('table');
      const cab = tabela?.querySelector('tr')?.textContent ?? '';
      if (/tipo da solicita[çc][ãa]o/i.test(cab) && /detalhamento/i.test(cab) && tabela?.querySelector('tbody td'))
        return true;
      return new RegExp(vazio, 'i').test(node.textContent ?? '');
    };
    const observer = new MutationObserver((mudancas) => {
      if (mudancas.some((m) => (m.type === 'characterData' ? resultado(m.target) : [...m.addedNodes].some(resultado)))) {
        if (w.__folhaPainel) w.__folhaPainel.atualizado = true;
        observer.disconnect();
      }
    });
    w.__folhaPainel = { atualizado: false, observer };
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  }, SEM_REGISTROS.source);
  try {
    await consultarBotao.click();
    // Uma navegação completa descarta o observador da página anterior.
    await area.waitForFunction(() => (window as Observacao).__folhaPainel?.atualizado !== false, null, {
      timeout: s.tempoElementoMs,
    });
    await area.waitForLoadState('domcontentloaded');
    await area.locator('[aria-busy="true"]:visible,.loading:visible').first().waitFor({ state: 'hidden' });
  } catch {
    const tela = await reconhecerTela(s.pagina);
    throw new AvisoPortal(
      ['login', 'sessao-expirada', 'manutencao', 'sem-permissao'].includes(tela)
        ? orientacao[tela]
        : 'Não foi possível confirmar a atualização do painel. Retome a consulta antes de enviar outro pedido.',
    );
  } finally {
    await area
      .evaluate(() => {
        const w = window as Observacao;
        w.__folhaPainel?.observer.disconnect();
        delete w.__folhaPainel;
      })
      .catch(() => {});
  }
  if (await area.locator(SELETOR_ERRO).filter({ visible: true }).count())
    throw new AvisoPortal('O eSocial indicou erro ao consultar os pedidos. Confira o perfil e as permissões.');
  const vazio = area.getByText(SEM_REGISTROS).first();
  await tabelaPedidos(area)
    .or(vazio)
    .first()
    .waitFor({ state: 'visible' })
    .catch(async () => {
      throw new AvisoPortal(orientacao[await reconhecerTela(s.pagina)]);
    });
  await conferir(s);
  if (!(await tabelaPedidos(area).count())) {
    if (await controlesDePagina(area).count()) throw new AvisoPortal(incompleta);
    return null;
  }
  const paginas = await percorrer(s, area, maxPaginas);
  const todas = paginas.flat();
  if (!todas.length && !(await vazio.isVisible())) throw new AvisoPortal(painelIlegivel);
  const resultado = classificarLinhas(todas, s.pedido);
  if (!resultado) return null;
  let indice = resultado.i;
  let pagina = 0;
  while (indice >= paginas[pagina].length) indice -= paginas[pagina++].length;
  if (resultado.disponivel) await voltarPara(s, area, paginas, pagina);
  return { area, linha: linhasDe(area).nth(indice), disponivel: resultado.disponivel };
}
