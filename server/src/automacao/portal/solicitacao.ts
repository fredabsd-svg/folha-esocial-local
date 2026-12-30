import type { Locator } from 'playwright-core';
import { AvisoPortal, br, TIPO_PERIODO, validarDatas } from './regras.js';
import { avisar, botao, conferir, liberarAvisos, selecionar, type Area, type Sessao } from './sessao.js';
import { navegar } from './menu.js';
import { SELETOR_ERRO } from './telas.js';

async function preencherData(area: Area, inicial: boolean, iso: string) {
  const rotulo = inicial ? /data.*(?:in[ií]cio|inicial)/i : /data.*(?:fim|final)/i;
  let campo = area.getByLabel(rotulo).and(area.locator('input:visible'));
  if (!(await campo.count()))
    campo = area.locator(
      inicial
        ? 'input[id*="DataIni" i]:visible,input[id*="DataEntregaIni" i]:visible,input[name*="DtIni" i]:visible'
        : 'input[id*="DataFi" i]:visible,input[id*="DataEntregaFi" i]:visible,input[name*="DtFim" i]:visible',
    );
  if (!(await campo.count()))
    campo = area.locator('label').filter({ hasText: rotulo }).locator('..').locator('input:visible');
  await campo.first().waitFor({ state: 'visible' });
  if ((await campo.count()) !== 1) throw new AvisoPortal('Campos de data ambíguos. Nenhum pedido enviado.');
  if ((await campo.getAttribute('type')) === 'date') await campo.fill(iso);
  else {
    await campo.fill('');
    await campo.pressSequentially(br(iso).replaceAll('/', ''));
    if ((await campo.inputValue()) !== br(iso)) await campo.fill(br(iso));
  }
  await campo.press('Tab');
  return campo;
}

/** `aoEnviar` é chamado antes do clique: depois dele o pedido nunca é reenviado. */
export async function solicitar(s: Sessao, aoEnviar: () => void) {
  const { pedido } = s;
  validarDatas(pedido.inicio, pedido.fim, s.agora());
  await navegar(s, 'Solicitação');
  const tipo = await selecionar(s, TIPO_PERIODO);
  const { area } = tipo;
  const de = await preencherData(area, true, pedido.inicio);
  const ate = await preencherData(area, false, pedido.fim);
  const formulario = tipo.campo.locator('xpath=ancestor::form[1]');
  const salvar = (await formulario.count())
    ? formulario.getByRole('button', { name: /^Salvar$/i }).or(formulario.getByRole('link', { name: /^Salvar$/i }))
    : botao(area, /^Salvar$/i);
  const ok = async (campo: Locator, iso: string) => [iso, br(iso)].includes(await campo.inputValue());
  await conferir(s);
  if (
    !(await ok(de, pedido.inicio)) ||
    !(await ok(ate, pedido.fim)) ||
    (await tipo.campo.inputValue()) !== tipo.valor ||
    (await salvar.count()) !== 1 ||
    !(await salvar.isEnabled())
  )
    throw new AvisoPortal('Não foi possível confirmar filtro e datas no eSocial. Nenhum pedido enviado.');
  avisar(s, 'solicitando', 'Enviando uma solicitação de download. Não repita o pedido.');
  s.confirmacaoRecusada = false;
  aoEnviar();
  await salvar.click();
  await s.pagina.waitForLoadState('domcontentloaded');
  await s.pagina.waitForTimeout(1500);
  if (s.confirmacaoRecusada)
    throw new AvisoPortal(
      'O eSocial pediu uma confirmação que o sistema não responde. Confira o painel de downloads e, se o pedido não aparecer, faça a solicitação você mesmo no portal.',
    );
  await liberarAvisos(s);
  for (const a of [s.pagina, ...s.pagina.frames()])
    if (await a.locator(SELETOR_ERRO).filter({ visible: true }).count())
      throw new AvisoPortal('O portal sinalizou erro. Confira o limite de solicitações e as permissões antes de retomar.');
}
