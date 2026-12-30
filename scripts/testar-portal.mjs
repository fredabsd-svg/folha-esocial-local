// Executar após npm run build. Somente páginas sintéticas, sem rede ou conta Gov.br.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { gerarZipSintetico } from '../server/dist/demo/sinteticos.js';
import { executarPortal } from '../server/dist/automacao/portal-web.js';

const zip = await gerarZipSintetico();
const pedido = {
  empresa: '1:98765432',
  documento: '98765432000198',
  inicio: '2026-06-01',
  fim: '2026-06-30',
  somenteConsulta: false,
};
const site = 'https://www.esocial.gov.br';
const cabecalho = `<header>Usuário: 123.456.789-00 Empregador: 98.765.432/0001-98</header>
<style>li ul{display:none}li:hover ul{display:block}</style>
<ul><li><a href="#">Download</a><ul><li><a href="/consulta">Consulta</a></li><li><a href="/solicitar">Solicitação</a></li></ul></li></ul>`;
const tipo = 'Todos os eventos entregues em um determinado período';
const form = `<form action="/salvar"><select name="tipo"><option></option><option value="1">${tipo}</option></select>
<label>Data de entrega do evento - Início *<input name="de"></label>
<label>Data de entrega do evento - Fim *<input name="ate"></label>
<button>Salvar</button></form>`;
const consulta = `<form action="/resultado"><select name="filtro"><option>Todas as Solicitações registradas</option></select><button>Consultar</button></form>`;
const resultado = `<table><thead><tr><th>Número</th><th>Solicitante</th><th>Tipo da Solicitação</th><th>Detalhamento</th><th>Situação</th><th>Data</th><th>Ações</th></tr></thead>
<tbody><tr><td>101</td><td>Teste</td><td>${tipo}</td><td>Data Inicial: 01/06/2026<br>Data Final: 30/06/2026</td><td>Disponível para Baixar</td><td>01/07/2026</td><td><a href="/arquivo" title="Baixar">Baixar</a></td></tr></tbody></table>`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.TEST_CHROMIUM ? { executablePath: process.env.TEST_CHROMIUM } : { channel: 'msedge' }),
});
try {
  for (const modo of [
    'novo',
    'procurador',
    'existente',
    'retomar',
    'sem-pedido',
    'perfil-diferente',
    'assincrono',
    'paginado',
  ]) {
    let salvos = 0,
      baixados = 0,
      consultas = 0;
    const ctrl = new AbortController();
    const ctx = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
    const fases = [];
    const limite = setTimeout(() => ctrl.abort(), 30000);
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'login.esocial.gov.br')
        return route.fulfill({
          contentType: 'text/html',
          body: `<script>setTimeout(()=>location.replace('${site}/inicio'),50)</script>`,
        });
      if (u.origin !== site) return route.abort();
      let body = cabecalho;
      if (modo === 'procurador' && u.pathname === '/inicio')
        body = `<form action="/perfil"><label>Selecione o seu perfil<select name="perfil"><option>Titular</option><option value="pj">Procurador de Pessoa Jurídica - CNPJ</option></select></label><input id="cnpj" name="cnpj"><button>Geral</button></form>`;
      if (u.pathname === '/perfil') {
        assert.equal(u.searchParams.get('cnpj'), pedido.documento);
        assert.equal(u.searchParams.get('perfil'), 'pj');
      }
      if (modo === 'perfil-diferente') body = body.replace('98.765.432', '11.111.111');
      if (u.pathname === '/consulta') {
        body += consulta;
        if (modo === 'assincrono')
          body += `<div id="resposta"><p>Nenhum registro encontrado</p></div>
          <script>document.querySelector('form').addEventListener('submit', e => { e.preventDefault();
          const alerta = document.createElement('div'); alerta.className='alert'; alerta.textContent='Processando'; document.body.append(alerta);
          setTimeout(() => document.querySelector('#resposta').innerHTML = ${JSON.stringify(resultado)}, 1200); });</script>`;
      }
      if (u.pathname === '/resultado') {
        consultas++;
        body +=
          consulta +
          (salvos || modo === 'procurador' || modo === 'existente' || modo === 'retomar' || modo === 'paginado'
            ? resultado
            : '<p>Nenhum registro encontrado</p>');
        if (modo === 'paginado') body += '<nav class="pagination"><a href="?p=2">2</a></nav>';
      }
      if (u.pathname === '/solicitar') body += form;
      if (u.pathname === '/salvar') {
        assert.equal(u.searchParams.get('de'), '01/06/2026');
        assert.equal(u.searchParams.get('ate'), '30/06/2026');
        assert.equal(u.searchParams.get('tipo'), '1');
        salvos++;
      }
      if (u.pathname === '/arquivo') {
        baixados++;
        return route.fulfill({
          body: zip,
          contentType: 'application/zip',
          headers: { 'content-disposition': 'attachment; filename="teste.zip"' },
        });
      }
      return route.fulfill({ body: '<meta charset="utf-8">' + body, contentType: 'text/html' });
    });
    const simulado = { newContext: async () => ctx, isConnected: () => browser.isConnected() };
    try {
      const tarefa = executarPortal(
        simulado,
        { ...pedido, perfil: 'Procurador', somenteConsulta: modo === 'sem-pedido' || modo === 'retomar' },
        (fase) => {
          fases.push(fase);
          if (modo === 'perfil-diferente' && fase === 'perfil') ctrl.abort();
        },
        ctrl.signal,
        10 * 1024 * 1024,
      );
      if (modo === 'sem-pedido') await assert.rejects(tarefa, /Nenhum pedido/);
      else if (modo === 'paginado') await assert.rejects(tarefa, /outras páginas/);
      else if (modo === 'perfil-diferente') {
        await assert.rejects(tarefa, /abort/i);
        assert.equal(consultas, 0);
      } else {
        assert.deepEqual(await tarefa, zip);
        assert.equal(baixados, 1);
      }
      assert.equal(salvos, modo === 'novo' ? 1 : 0);
      console.log('OK', modo, fases.join(' → '));
    } finally {
      clearTimeout(limite);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
