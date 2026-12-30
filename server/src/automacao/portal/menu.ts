// Navegação Download > Consulta/Solicitação: hover, clique ou menu recolhido,
// nomes alternativos, quadros internos e destino aberto em outra aba.
import type { Locator } from 'playwright-core';
import { AvisoPortal, portalOficial } from './regras.js';
import { alternadorDeMenu, areas, conferir, itensDownload, type Area, type Sessao } from './sessao.js';
import { orientacao, reconhecerTela } from './telas.js';

export type Destino = 'Consulta' | 'Solicitação';
const nomes = {
  Consulta: {
    noMenu: /^\s*(?:Consulta|Consultar|Consultar Solicita[çc][õo]es|Painel de Download)\s*$/i,
    // Fora do menu Download só valem nomes que não se confundem com outras consultas do portal.
    soltos: /^\s*(?:Consultar Solicita[çc][õo]es|Painel de Download)\s*$/i,
  },
  Solicitação: {
    noMenu: /^\s*(?:(?:Nova )?Solicita[çc][ãa]o|Solicitar(?: Download)?)\s*$/i,
    soltos: /^\s*(?:(?:Nova )?Solicita[çc][ãa]o|Solicitar Download)\s*$/i,
  },
};

const clicaveis = (a: Area | Locator) => a.locator('a,button,[role="menuitem"]');

async function unico(itens: Locator) {
  const visiveis = itens.filter({ visible: true });
  const quantos = await visiveis.count();
  if (!quantos) return null;
  if (quantos > 1) {
    const destinos = await visiveis.evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
    if (new Set(destinos).size !== 1 || !destinos[0] || destinos[0] === '#')
      throw new AvisoPortal('Há mais de uma opção com o mesmo nome no menu do eSocial. Nada foi clicado.');
  }
  return visiveis.first();
}

async function itemVisivel(area: Area, raiz: Locator | null, destino: Destino) {
  const { noMenu, soltos } = nomes[destino];
  if (raiz) {
    const dentro = await unico(clicaveis(raiz.locator('xpath=ancestor::li[1]')).filter({ hasText: noMenu }));
    if (dentro) return dentro;
    const alvo = await raiz.getAttribute('aria-controls');
    if (alvo && /^[\w-]+$/.test(alvo)) {
      const controlado = await unico(clicaveis(area.locator('[id="' + alvo + '"]')).filter({ hasText: noMenu }));
      if (controlado) return controlado;
    }
  }
  const porEndereco = await unico(area.locator('a[href*="download" i]').filter({ hasText: noMenu }));
  return porEndereco ?? (await unico(clicaveis(area).filter({ hasText: soltos })));
}

async function localizar(s: Sessao, destino: Destino) {
  const lista = areas(s.pagina);
  for (const area of lista) {
    let visiveis = itensDownload(area).filter({ visible: true });
    if (!(await visiveis.count()) && (await itensDownload(area).count())) {
      const alternador = alternadorDeMenu(area);
      if ((await alternador.count()) === 1) await alternador.click();
      visiveis = itensDownload(area).filter({ visible: true });
    }
    const raiz = (await visiveis.count()) ? visiveis.first() : null;
    let item = await itemVisivel(area, raiz, destino);
    if (!item && raiz) {
      await raiz.hover();
      item = await itemVisivel(area, raiz, destino);
      if (!item) {
        await raiz.click();
        // O clique pode abrir o submenu na hora ou levar à página do Download.
        await s.pagina.waitForTimeout(400);
        await s.pagina.waitForLoadState('domcontentloaded');
        item = await itemVisivel(area, (await raiz.count().catch(() => 0)) ? raiz : null, destino);
      }
    }
    if (item) return item;
  }
  return null;
}

export async function navegar(s: Sessao, destino: Destino) {
  await conferir(s);
  const fim = Date.now() + s.tempoElementoMs;
  let item = await localizar(s, destino);
  while (!item && Date.now() < fim) {
    await s.pagina.waitForTimeout(300);
    item = await localizar(s, destino);
  }
  if (!item) throw new AvisoPortal(orientacao[await reconhecerTela(s.pagina)]);
  const antes = new Set(s.ctx.pages());
  const novaAba = (await item.getAttribute('target')) === '_blank';
  const abriu = novaAba ? s.ctx.waitForEvent('page', { timeout: s.tempoElementoMs }) : null;
  abriu?.catch(() => {});
  await item.click();
  if (abriu) await abriu;
  else await s.pagina.waitForTimeout(300);
  const aberta = s.ctx.pages().find((p) => !antes.has(p));
  if (aberta) {
    await aberta.waitForLoadState('domcontentloaded');
    if (!portalOficial(aberta.url())) throw new AvisoPortal('O menu abriu um endereço fora do portal oficial.');
    s.pagina = aberta;
  }
  await s.pagina.waitForLoadState('domcontentloaded');
}
