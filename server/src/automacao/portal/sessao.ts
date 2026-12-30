// Estado da janela: aba em uso, empregador exibido e localização dos controles.
import type { BrowserContext, Frame, Locator, Page } from 'playwright-core';
import { AvisoPortal, perfilCorreto, portalOficial, type FaseWeb, type PedidoWeb, type Progresso } from './regras.js';
import { fecharAvisos } from './avisos.js';
import { NOME_DOWNLOAD, orientacao, reconhecerTela } from './telas.js';

export type Area = Page | Frame;
export type Sessao = {
  ctx: BrowserContext;
  pagina: Page;
  pedido: PedidoWeb;
  progresso: Progresso;
  fase: FaseWeb;
  sinal: AbortSignal;
  esperar: (ms: number, sinal: AbortSignal) => Promise<void>;
  agora: () => number;
  tempoElementoMs: number;
  limiteAvisoMs: number;
  confirmacaoRecusada: boolean;
  /** A aba passou pela tela de entrada: a sessão caiu, mesmo que o portal já tenha voltado. */
  passouPeloLogin: boolean;
};

export function avisar(s: Sessao, fase: FaseWeb, mensagem: string, detalhe?: { proximaConsulta: string }) {
  s.fase = fase;
  s.progresso(fase, mensagem, detalhe);
}

/** Página principal primeiro, depois os quadros internos do próprio portal. */
export function areas(p: Page): Area[] {
  if (!portalOficial(p.url())) return [];
  return [p, ...p.frames().filter((f) => f !== p.mainFrame() && portalOficial(f.url()))];
}

export async function areaCom(s: Sessao, achar: (a: Area) => Locator): Promise<Area> {
  const fim = Date.now() + s.tempoElementoMs;
  for (;;) {
    for (const a of areas(s.pagina))
      if (
        await achar(a)
          .count()
          .catch(() => 0)
      )
        return a;
    if (Date.now() >= fim) throw new AvisoPortal(orientacao[await reconhecerTela(s.pagina)]);
    await s.pagina.waitForTimeout(200);
  }
}

export function itensDownload(a: Area) {
  return a.locator('a,button,[role="menuitem"]').filter({ hasText: NOME_DOWNLOAD });
}
export function alternadorDeMenu(a: Area) {
  return a
    .locator(
      '.navbar-toggle,.navbar-toggler,button[aria-label="Menu" i],button[aria-label*="abrir menu" i],button[title="Menu" i]',
    )
    .filter({ visible: true });
}
async function temMenu(a: Area) {
  const itens = itensDownload(a);
  if (await itens.filter({ visible: true }).count()) return true;
  // Tela estreita: o menu existe, mas está recolhido.
  return (await itens.count()) > 0 && (await alternadorDeMenu(a).count()) > 0;
}

async function cabecalhoEmpregador(area: Area, principal: boolean) {
  return area.locator('body').evaluate((body, ehPrincipal) => {
    const dados = [...body.querySelectorAll<HTMLElement>('.dados-empregador')].filter((e) => e.getClientRects().length);
    if (dados.length === 1) {
      const texto = dados[0].innerText;
      return /empregador|contribuinte|representado/i.test(texto) ? texto : 'Empregador: ' + texto;
    }
    if (dados.length > 1) return '?';
    const cabecalhos = 'header,#cabecalho,.cabecalho,[role="banner"]';
    const itens = [...body.querySelectorAll<HTMLElement>(cabecalhos)].filter((e) => !e.parentElement?.closest(cabecalhos));
    const t = itens
      .filter((e) => e.getClientRects().length)
      .map((e) => e.innerText)
      .join('\n');
    if (t.trim() || !ehPrincipal) return t.trim();
    return (body as HTMLElement).innerText
      .split(/(?:Empregador\s*\/\s*Contribuinte\s*\n|Você está aqui|Folha de Pagamentos)/i)[0]
      .slice(0, 850);
  }, principal);
}

/** Exige o menu Download e o documento do empregador escolhido, sem cabeçalho divergente. */
export async function empregadorConfere(p: Page, pedido: PedidoWeb) {
  const lista = areas(p);
  let menu = false;
  let confere = false;
  for (const a of lista) {
    if (await temMenu(a)) menu = true;
    const texto = await cabecalhoEmpregador(a, a === p);
    if (perfilCorreto(texto, pedido.documento)) confere = true;
    else if (texto === '?' || (a !== p && /empregador|contribuinte|representado/i.test(texto) && /\d{3}/.test(texto)))
      return false;
  }
  return menu && confere;
}

export async function liberarAvisos(s: Sessao) {
  if (await fecharAvisos(s.pagina)) return;
  avisar(s, s.fase, 'O eSocial abriu um aviso que precisa da sua decisão. Leia e responda na janela aberta.');
  const fim = s.agora() + s.limiteAvisoMs;
  while (s.agora() < fim) {
    await s.esperar(2000, s.sinal);
    if (await fecharAvisos(s.pagina)) return;
  }
  throw new AvisoPortal(orientacao.aviso);
}

export async function conferir(s: Sessao) {
  await liberarAvisos(s);
  if (await empregadorConfere(s.pagina, s.pedido).catch(() => false)) return;
  const tela = await reconhecerTela(s.pagina);
  if (['login', 'sessao-expirada', 'manutencao', 'sem-permissao', 'erro-portal'].includes(tela))
    throw new AvisoPortal(orientacao[tela]);
  throw new AvisoPortal('Sessão ou empregador mudou. Confira o perfil no Web Geral e retome a consulta.');
}

export function botao(a: Area, nome: RegExp) {
  return a.getByRole('button', { name: nome }).or(a.getByRole('link', { name: nome }));
}

export async function selecionar(s: Sessao, padrao: RegExp) {
  const achar = (a: Area) => a.locator('select:visible option').filter({ hasText: padrao });
  const area = await areaCom(s, achar);
  const opcoes = achar(area);
  if ((await opcoes.count()) !== 1)
    throw new AvisoPortal('A lista de opções do eSocial está ambígua. Nenhum pedido enviado.');
  const campo = opcoes.locator('xpath=ancestor::select[1]');
  const valor = await opcoes.evaluate((o) => (o as HTMLOptionElement).value);
  await campo.selectOption(valor);
  return { area, campo, valor };
}
