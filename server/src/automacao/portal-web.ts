import type { Browser, Locator, Page } from 'playwright-core';
import { setTimeout as pausa } from 'node:timers/promises';
import { stat, readFile } from 'node:fs/promises';

export type PedidoWeb = {
  empresa: string;
  documento: string;
  perfil?: string;
  inicio: string;
  fim: string;
  somenteConsulta: boolean;
};
export type FaseWeb = 'login' | 'perfil' | 'consulta' | 'solicitando' | 'aguardando' | 'baixando';
type Progresso = (fase: FaseWeb, mensagem: string) => void;
export class AvisoPortal extends Error {}
const br = (iso: string) => iso.split('-').reverse().join('/');
const normal = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const periodo = /^todos os eventos entregues (?:em (?:um )?(?:determinado )?|no )periodo$/;
const erroTela =
  'Não reconheci a tela do eSocial. Confira a empresa, o módulo Web Geral e as permissões de Download. Use a opção manual se o portal mudou.';

export function validarDatas(inicio: string, fim: string, agora = Date.now()) {
  const data = (s: string) => {
    const n = Date.parse(s + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(n) || new Date(n).toISOString().slice(0, 10) !== s)
      throw new AvisoPortal('Informe as duas datas de entrega válidas.');
    return n;
  };
  const dia = 86400000;
  const de = data(inicio),
    ate = data(fim);
  if (de > ate || ate - de >= 185 * dia) throw new AvisoPortal('Escolha um intervalo de 1 a 185 dias.');
  const limite = (Math.floor((agora - 3 * 3600000) / dia) - 2) * dia;
  if (ate > limite)
    throw new AvisoPortal('A última data de entrega permitida é ' + br(new Date(limite).toISOString().slice(0, 10)) + '.');
}

export function portalOficial(url: string) {
  const u = new URL(url);
  return (
    u.protocol === 'https:' &&
    !u.port &&
    !u.username &&
    !u.password &&
    ['www.esocial.gov.br', 'portal.esocial.gov.br', 'esocial.gov.br', 'webgeral.esocial.gov.br'].includes(u.hostname)
  );
}

// Só compara o empregador exibido no cabeçalho. Desconsidera documentos de
// trabalhadores, do usuário conectado e do solicitante nas linhas de resultado.
export function perfilCorreto(cabecalho: string, documento: string) {
  const texto = normal(cabecalho).toUpperCase();
  const parte = texto.split(
    /\b(?:EMPREGADOR(?:\s*\/\s*CONTRIBUINTE)?|REPRESENTADO|CONTRIBUINTE)(?:\s*\((?:CPF|CNPJ)\))?(?:\s*[:\-]\s*|\s+(?=\d))/,
  );
  const alvo = (parte.length > 1 ? parte.at(-1)! : texto).split(/\b(?:USUARIO|PROCURADOR|RESPONSAVEL|TITULAR)\s*[:\-]/)[0];
  const cnpjs = alvo.match(/\b[A-Z0-9]{2}\.?[A-Z0-9]{3}\.?[A-Z0-9]{3}\/?[A-Z0-9]{4}-?\d{2}\b/g) ?? [];
  if (documento.length === 11 && (parte.length === 1 || cnpjs.length)) return false;
  const docs = documento.length === 11 ? (alvo.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g) ?? []) : cnpjs;
  const unicos = new Set(docs.map((x) => x.replace(/[./-]/g, '')));
  return unicos.size === 1 && [...unicos][0].slice(0, documento.length) === documento;
}

function menu(p: Page) {
  return p
    .locator('a:visible,button:visible,[role="menuitem"]:visible')
    .filter({ hasText: /^\s*Downloads?\s*$/i })
    .first();
}
async function perfil(p: Page, pedido: PedidoWeb) {
  if (!portalOficial(p.url()) || !(await menu(p).isVisible())) return false;
  const topo = await p.locator('body').evaluate((body) => {
    const itens = [...body.querySelectorAll<HTMLElement>('header,#cabecalho,.cabecalho,[role="banner"],.dados-empregador')];
    const t = itens
      .filter((e) => e.getClientRects().length)
      .map((e) => e.innerText)
      .join('\n');
    return (
      t.trim() ||
      (body as HTMLElement).innerText
        .split(/(?:Empregador\s*\/\s*Contribuinte\s*\n|Você está aqui|Folha de Pagamentos)/i)[0]
        .slice(0, 850)
    );
  });
  return perfilCorreto(topo, pedido.documento);
}
async function conferir(p: Page, pedido: PedidoWeb) {
  if (!(await perfil(p, pedido)))
    throw new AvisoPortal('Sessão ou empregador mudou. Confira o perfil no Web Geral e retome a consulta.');
}
async function navegar(p: Page, pedido: PedidoWeb, destino: 'Consulta' | 'Solicitação') {
  await conferir(p, pedido);
  const raiz = menu(p);
  const link = raiz
    .locator('xpath=ancestor::li[1]')
    .locator('a,button')
    .filter({ hasText: new RegExp('^\\s*' + destino + '\\s*$', 'i') });
  const alternativa = p
    .locator('a:visible,button:visible')
    .filter({
      hasText:
        destino === 'Consulta'
          ? /^\s*(Consulta|Consultar Solicitações|Painel de Download)\s*$/i
          : /^\s*(Nova )?Solicitação\s*$/i,
    });
  await raiz.hover();
  if (!(await link.first().isVisible()) && !(await alternativa.first().isVisible())) await raiz.click();
  const item = (await link.first().isVisible()) ? link : alternativa;
  await item.first().waitFor({ state: 'visible' });
  if ((await item.count()) !== 1) throw new AvisoPortal(erroTela);
  await item.click();
  await p.waitForLoadState('domcontentloaded');
}

async function selecionar(p: Page, padrao: RegExp) {
  const opcoes = p.locator('select:visible option').filter({ hasText: padrao });
  await opcoes.first().waitFor({ state: 'attached' });
  if ((await opcoes.count()) !== 1) throw new AvisoPortal(erroTela);
  const campo = opcoes.locator('xpath=ancestor::select[1]');
  const valor = await opcoes.evaluate((o) => (o as HTMLOptionElement).value);
  await campo.selectOption(valor);
  return { campo, valor };
}
function botao(p: Page, nome: RegExp) {
  return p.getByRole('button', { name: nome }).or(p.getByRole('link', { name: nome }));
}
async function preencherData(p: Page, inicial: boolean, iso: string) {
  const rotulo = inicial ? /data.*(?:in[ií]cio|inicial)/i : /data.*(?:fim|final)/i;
  let campo = p.getByLabel(rotulo).and(p.locator('input:visible'));
  if (!(await campo.count()))
    campo = p.locator(
      inicial
        ? 'input[id*="DataIni" i]:visible,input[id*="DataEntregaIni" i]:visible,input[name*="DtIni" i]:visible'
        : 'input[id*="DataFi" i]:visible,input[id*="DataEntregaFi" i]:visible,input[name*="DtFim" i]:visible',
    );
  if (!(await campo.count())) campo = p.locator('label').filter({ hasText: rotulo }).locator('..').locator('input:visible');
  await campo.waitFor({ state: 'visible' });
  if ((await campo.getAttribute('type')) === 'date') await campo.fill(iso);
  else {
    await campo.fill('');
    await campo.pressSequentially(br(iso).replaceAll('/', ''));
    if ((await campo.inputValue()) !== br(iso)) await campo.fill(br(iso));
  }
  await campo.press('Tab');
  return campo;
}
async function solicitar(p: Page, pedido: PedidoWeb, progresso: Progresso) {
  await navegar(p, pedido, 'Solicitação');
  const tipo = await selecionar(p, /^\s*Todos os eventos entregues (?:em (?:um )?(?:determinado )?|no )per[ií]odo\s*$/i);
  const de = await preencherData(p, true, pedido.inicio);
  const ate = await preencherData(p, false, pedido.fim);
  const formulario = tipo.campo.locator('xpath=ancestor::form[1]');
  const salvar = (await formulario.count())
    ? formulario.getByRole('button', { name: /^Salvar$/i }).or(formulario.getByRole('link', { name: /^Salvar$/i }))
    : botao(p, /^Salvar$/i);
  const ok = async (campo: Locator, iso: string) => [iso, br(iso)].includes(await campo.inputValue());
  await conferir(p, pedido);
  if (
    !(await ok(de, pedido.inicio)) ||
    !(await ok(ate, pedido.fim)) ||
    (await tipo.campo.inputValue()) !== tipo.valor ||
    (await salvar.count()) !== 1 ||
    !(await salvar.isEnabled())
  )
    throw new AvisoPortal('Não foi possível confirmar filtro e datas no eSocial. Nenhum pedido enviado.');
  progresso('solicitando', 'Enviando uma solicitação de download. Não repita o pedido.');
  await salvar.click();
  await p.waitForLoadState('domcontentloaded');
  await p.waitForTimeout(1500);
  if (await p.locator('.alert-danger:visible,.validation-summary-errors:visible,.mensagem-erro:visible').count())
    throw new AvisoPortal('O portal sinalizou erro. Confira o limite de solicitações e as permissões antes de retomar.');
}

export function classificarLinhas(linhas: string[][], pedido: PedidoWeb) {
  const ativas: number[] = [];
  let pendente = false;
  for (const [i, cols] of linhas.entries()) {
    if (cols.length === 1 && /nenhum|sem registros/i.test(cols[0])) continue;
    if (cols.length < 7) throw new AvisoPortal(erroTela);
    if (!periodo.test(normal(cols[2]))) continue;
    const situacao = normal(cols[4]);
    if (/expirad|cancelad|excedido|nenhum evento|sem eventos|erro/.test(situacao)) {
      if (
        cols[3].includes(br(pedido.inicio)) &&
        cols[3].includes(br(pedido.fim)) &&
        /excedido|nenhum evento|sem eventos/.test(situacao)
      )
        throw new AvisoPortal('O portal indicou volume excedido ou ausência de eventos. Revise o intervalo.');
      continue;
    }
    if (/^baixad[oa]$/.test(situacao)) continue;
    const datas = cols[3].match(/\d{2}\/\d{2}\/\d{4}/g) ?? [];
    if (datas.length !== 2 || datas[0] !== br(pedido.inicio) || datas[1] !== br(pedido.fim)) {
      pendente = true;
      continue;
    }
    if (!/^(disponivel( para baixar| para download)?|solicitad[oa]|em processamento|processando)$/.test(situacao))
      throw new AvisoPortal('Situação não reconhecida. Confira o pedido no painel de downloads.');
    ativas.push(i);
  }
  if (ativas.length > 1) throw new AvisoPortal('Mais de um pedido corresponde ao período. Confira no portal.');
  if (!ativas.length && pendente)
    throw new AvisoPortal(
      'Já existe uma solicitação de outro período ou com datas não reconhecidas. Confira o painel do eSocial.',
    );
  if (!ativas.length) return null;
  const i = ativas[0];
  return { i, disponivel: normal(linhas[i][4]).startsWith('disponivel') };
}

async function consultar(p: Page, pedido: PedidoWeb) {
  await navegar(p, pedido, 'Consulta');
  await selecionar(p, /Todas as solicitações registradas/i);
  await conferir(p, pedido);
  await botao(p, /^Consultar$/i).click();
  const tabela = p
    .locator('table:visible')
    .filter({ hasText: /Tipo da Solicita[çc][ãa]o/i })
    .filter({ hasText: /Detalhamento/i });
  const vazio = p
    .getByText(
      /nenhum(?:a)? (?:registro|solicitação|resultado) (?:foi )?(?:encontrad[oa]|registrad[oa])|não (?:há|existem) solicitações/i,
    )
    .first();
  await tabela.or(vazio).first().waitFor({ state: 'visible' });
  await conferir(p, pedido);
  if (!(await tabela.count()) && (await vazio.isVisible())) return null;
  const linhas = tabela.locator('tbody tr').filter({ has: p.locator('td') });
  const cab = await tabela.locator('tr').first().locator('th,td').allInnerTexts();
  if (
    !/tipo da solicitacao/.test(normal(cab[2] ?? '')) ||
    !/detalhamento/.test(normal(cab[3] ?? '')) ||
    !/situacao/.test(normal(cab[4] ?? '')) ||
    !/acoes/.test(normal(cab.at(-1) ?? ''))
  )
    throw new AvisoPortal(erroTela);
  const itens = await linhas.evaluateAll((rows) =>
    rows.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText)),
  );
  if (!itens.length && !(await vazio.isVisible())) throw new AvisoPortal(erroTela);
  const resultado = classificarLinhas(itens, pedido);
  if (!resultado && (await p.locator('.pagination a:visible, a[rel=next]:visible').count()))
    throw new AvisoPortal('Há outras páginas de pedidos. Confira o painel antes de criar outra solicitação.');
  if (!resultado) return null;
  return { linha: linhas.nth(resultado.i), disponivel: resultado.disponivel };
}

async function baixar(p: Page, pedido: PedidoWeb, linha: Locator, max: number) {
  await conferir(p, pedido);
  const acao = linha.locator('td').last().locator('a:visible,button:visible,input[type=image]:visible');
  if ((await acao.count()) !== 1) throw new AvisoPortal(erroTela);
  const descricao = await acao.evaluate((e) =>
    [e.textContent, e.getAttribute('title'), e.getAttribute('aria-label')].join(' ').trim(),
  );
  if (descricao && !/baixar|download/i.test(descricao)) throw new AvisoPortal(erroTela);
  const atual = await linha.locator('td').allInnerTexts();
  if (!classificarLinhas([atual], pedido)?.disponivel) throw new AvisoPortal(erroTela);
  const [download] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), acao.click()]);
  try {
    if (!portalOficial(download.url())) throw new AvisoPortal('Origem do download não reconhecida.');
    const caminho = await download.path();
    if ((await stat(caminho)).size > max) throw new AvisoPortal('O ZIP excede o tamanho permitido. Reduza o período.');
    return await readFile(caminho);
  } finally {
    await download.delete().catch(() => {});
  }
}

// Apenas a tela de seleção já autenticada, uma vez por janela. Se faltar
// algum rótulo ou o documento completo, o usuário pode escolher manualmente.
async function escolherPerfil(p: Page, pedido: PedidoWeb) {
  if (!portalOficial(p.url()) || !pedido.perfil || pedido.documento.length === 8) return;
  const pj = pedido.empresa.startsWith('1:');
  const opcao = pedido.perfil.startsWith('Procurador')
    ? pj
      ? /^Procurador de Pessoa Jurídica\s*[-–]\s*CNPJ$/i
      : /^Procurador de Pessoa Física\s*[-–]\s*CPF$/i
    : pedido.perfil.startsWith('Responsável') && pj
      ? /^Responsável Legal do CNPJ perante a RFB$/i
      : pedido.perfil.startsWith('Titular')
        ? /^Acessar o meu eSocial \(Titular\)$/i
        : null;
  if (
    !opcao ||
    !(await p
      .getByText(/Selecione (?:o )?seu perfil/i)
      .first()
      .isVisible())
  )
    return;
  if ((await p.locator('select:visible option').filter({ hasText: opcao }).count()) !== 1) return;
  const { campo, valor } = await selecionar(p, opcao);
  if (!pedido.perfil.startsWith('Titular')) {
    const doc = p.locator(
      pj
        ? 'input[id*="cnpj" i]:visible, input[name*="cnpj" i]:visible'
        : 'input[id*="cpf" i]:visible, input[name*="cpf" i]:visible',
    );
    await doc.waitFor({ state: 'visible', timeout: 2500 });
    if (!portalOficial(p.url()) || !['text', 'tel', 'number'].includes((await doc.getAttribute('type')) || 'text')) return;
    await doc.fill('');
    await doc.pressSequentially(pedido.documento);
    if ((await doc.inputValue()).replace(/[.\/-]/g, '') !== pedido.documento) return;
  }
  const geral = botao(p, /^(?:Web )?Geral$/i);
  const continuar = botao(p, /^Continuar$/i);
  const acao = (await geral.isVisible()) ? geral : continuar;
  if (
    portalOficial(p.url()) &&
    (await campo.inputValue()) === valor &&
    (await acao.count()) === 1 &&
    (await acao.isEnabled())
  )
    await acao.click();
}

export async function executarPortal(
  browser: Browser,
  pedido: PedidoWeb,
  progresso: Progresso,
  sinal: AbortSignal,
  max: number,
) {
  const ctx = await browser.newContext({ acceptDownloads: true, locale: 'pt-BR', viewport: null });
  ctx.setDefaultTimeout(12000);
  const janela = await ctx.newPage();
  progresso(
    'login',
    'Entre pelo Gov.br na janela aberta. Selecione o empregador e o módulo Web Geral. O sistema continuará sozinho.',
  );
  await janela.goto('https://login.esocial.gov.br/login.aspx', { waitUntil: 'domcontentloaded', timeout: 60000 });
  let pagina: Page | undefined;
  const tentadas = new WeakSet<Page>();
  const fimLogin = Date.now() + 10 * 60000;
  while (Date.now() < fimLogin && browser.isConnected() && ctx.pages().length) {
    sinal.throwIfAborted();
    for (const p of ctx.pages()) {
      if (!portalOficial(p.url())) continue;
      if (await perfil(p, pedido).catch(() => false)) {
        pagina = p;
        break;
      }
      if (
        !tentadas.has(p) &&
        (await p
          .getByText(/Selecione (?:o )?seu perfil/i)
          .first()
          .isVisible()
          .catch(() => false))
      ) {
        tentadas.add(p);
        await escolherPerfil(p, pedido).catch(() => {});
      }
      progresso(
        'perfil',
        'Selecione o perfil da empresa no Web Geral. Aguardando o documento do empregador e o menu Download.',
      );
    }
    if (pagina) break;
    await pausa(1200, undefined, { signal: sinal });
  }
  if (!pagina)
    throw new AvisoPortal('Janela fechada ou perfil não reconhecido em 10 minutos. Verifique o acesso ao Web Geral.');
  const desconectado = new AbortController();
  pagina.once('close', () => desconectado.abort());
  const encerrado = AbortSignal.any([sinal, desconectado.signal]);
  let enviado = pedido.somenteConsulta;
  for (let tentativa = 0; tentativa <= 10; tentativa++) {
    sinal.throwIfAborted();
    progresso('consulta', 'Conferindo solicitações do período no eSocial.');
    const encontrado = await consultar(pagina, pedido);
    if (encontrado?.disponivel) {
      progresso('baixando', 'Baixando o ZIP do período selecionado.');
      return baixar(pagina, pedido, encontrado.linha, max);
    }
    if (!encontrado && !enviado) {
      await solicitar(pagina, pedido, progresso);
      enviado = true;
      continue;
    }
    if (!encontrado && pedido.somenteConsulta)
      throw new AvisoPortal('Nenhum pedido disponível para esse período. Nenhuma nova solicitação foi enviada.');
    if (tentativa === 10) break;
    progresso('aguardando', 'Aguardando o ZIP. Nova consulta em um minuto. Você também pode parar e retomar mais tarde.');
    await pausa(60000, undefined, { signal: encerrado });
  }
  throw new AvisoPortal('O ZIP ainda não foi localizado. Retome a consulta mais tarde sem repetir o pedido.');
}

export async function abrirNavegador(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: false, chromiumSandbox: true, timeout: 20000 });
    } catch {
      /* tenta o outro navegador instalado */
    }
  }
  throw new AvisoPortal(
    'Não consegui abrir o Edge ou Chrome. Verifique a instalação do navegador e as permissões do computador.',
  );
}
