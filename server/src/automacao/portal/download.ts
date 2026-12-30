import type { Download, Locator, Page } from 'playwright-core';
import { readFile, stat } from 'node:fs/promises';
import { AvisoPortal, classificarLinhas, painelIlegivel, portalOficial } from './regras.js';
import { avisar, conferir, type Sessao } from './sessao.js';

/** Um ZIP interrompido perde o registro final (assinatura PK\x05\x06). */
export function zipCompleto(dados: Buffer) {
  return (
    dados.length >= 22 &&
    dados.readUInt16LE(0) === 0x4b50 &&
    dados.subarray(-65557).includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  );
}

// O portal pode entregar o arquivo na própria aba ou em uma nova.
function aguardarDownload(s: Sessao) {
  let terminar = () => {};
  const promessa = new Promise<Download>((resolve, reject) => {
    const receber = (d: Download) => resolve(d);
    const observar = (p: Page) => p.on('download', receber);
    const limite = setTimeout(() => reject(new AvisoPortal('O download não começou. Retome a consulta.')), 60000);
    const cancelar = () => reject(s.sinal.reason);
    s.ctx.pages().forEach(observar);
    s.ctx.on('page', observar);
    s.sinal.addEventListener('abort', cancelar, { once: true });
    terminar = () => {
      clearTimeout(limite);
      s.ctx.off('page', observar);
      s.ctx.pages().forEach((p) => p.off('download', receber));
      s.sinal.removeEventListener('abort', cancelar);
    };
  });
  return { promessa, terminar: () => terminar() };
}

export async function baixar(s: Sessao, linha: Locator, max: number) {
  for (let tentativa = 1; ; tentativa++) {
    await conferir(s);
    const acao = linha.locator('td').last().locator('a:visible,button:visible,input[type=image]:visible');
    if ((await acao.count()) !== 1) throw new AvisoPortal(painelIlegivel);
    const descricao = await acao.evaluate((e) =>
      [e.textContent, e.getAttribute('title'), e.getAttribute('aria-label')].join(' ').trim(),
    );
    if (descricao && !/baixar|download/i.test(descricao)) throw new AvisoPortal(painelIlegivel);
    const atual = await linha.locator('td').allInnerTexts();
    if (!classificarLinhas([atual], s.pedido)?.disponivel) throw new AvisoPortal(painelIlegivel);
    const espera = aguardarDownload(s);
    let download: Download;
    try {
      [download] = await Promise.all([espera.promessa, acao.click()]);
    } finally {
      espera.terminar();
    }
    try {
      if (!portalOficial(download.url())) throw new AvisoPortal('Origem do download não reconhecida.');
      if (!(await download.failure())) {
        const caminho = await download.path();
        if ((await stat(caminho)).size > max) throw new AvisoPortal('O ZIP excede o tamanho permitido. Reduza o período.');
        const dados = await readFile(caminho);
        if (zipCompleto(dados)) return dados;
      }
    } finally {
      await download.delete().catch(() => {});
    }
    if (tentativa === 2)
      throw new AvisoPortal('O download do ZIP falhou duas vezes ou veio incompleto. Retome a consulta mais tarde.');
    avisar(s, 'baixando', 'O download falhou no meio. Tentando mais uma vez.');
  }
}
