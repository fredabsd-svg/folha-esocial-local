// Fecha somente avisos informativos. Qualquer coisa que possa confirmar envio,
// exclusão, alteração ou aceite fica para a pessoa decidir.
import type { Frame, Page } from 'playwright-core';
import { portalOficial } from './regras.js';
import { SELETOR_DIALOGO } from './telas.js';

const decisao =
  /\?|\b(?:deseja|confirm\w*|excluir|exclus[aã]o|apagar|remover|enviar|transmitir|alterar|retificar|cancelar|certeza|aceit\w*|concord\w*|autorizo|assinar|declaro|li e)\b|termos? de/i;
const fecha = /^(?:×|x|✕|fechar|close|ok|ciente|entendi|estou ciente)$/i;
const neutro = /^(?:saiba mais|leia mais|mais informa[çc][õo]es)$/i;

/** true quando não restou aviso visível. */
export async function fecharAvisos(pagina: Page) {
  if (!portalOficial(pagina.url())) return true;
  let livre = true;
  for (const quadro of pagina.frames()) {
    if (quadro !== pagina.mainFrame() && !portalOficial(quadro.url())) continue;
    // Um quadro pode ser descartado durante a navegação; a próxima passagem confere de novo.
    if (!(await fecharNoQuadro(quadro).catch(() => true))) livre = false;
  }
  return livre;
}

async function fecharNoQuadro(quadro: Frame) {
  const dialogos = quadro.locator(SELETOR_DIALOGO).filter({ visible: true });
  for (let voltas = 0; voltas < 4; voltas++) {
    if (!(await dialogos.count())) return true;
    const dialogo = dialogos.last();
    const texto = await dialogo.innerText();
    if (decisao.test(texto) || /sess[aã]o (?:foi )?(?:expirou|expirada|encerrada)/i.test(texto)) return false;
    if (await dialogo.locator('input:not([type=hidden]):not([type=button]):not([type=submit]),select,textarea').count())
      return false;
    const controles = dialogo
      .locator('button,a,input[type=button],input[type=submit],[role="button"]')
      .filter({ visible: true });
    const info = await controles.evaluateAll((els) =>
      els.map((e) => {
        const descarta = e.hasAttribute('data-dismiss') || e.hasAttribute('data-bs-dismiss');
        const href = e.getAttribute('href');
        const tipo = (e as HTMLButtonElement).type;
        return {
          nome: ((e as HTMLElement).innerText || (e as HTMLInputElement).value || '').trim(),
          rotulo: (e.getAttribute('aria-label') || e.getAttribute('title') || '').trim(),
          // Botão que envia formulário ou link que sai da página não é um simples "fechar".
          seguro: descarta || !((tipo === 'submit' && e.closest('form')) || (href && !/^(#|javascript:)/i.test(href))),
        };
      }),
    );
    const nomes = info.map((i) => i.nome || i.rotulo);
    if (nomes.some((n) => !fecha.test(n) && !neutro.test(n))) return false;
    const alvo = info.findIndex((i) => i.seguro && fecha.test(i.nome || i.rotulo));
    if (alvo < 0) return false;
    await controles.nth(alvo).click();
    await dialogo.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  }
  return false;
}
