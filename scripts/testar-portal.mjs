// Executar após npm run build. Somente páginas sintéticas, sem rede ou conta Gov.br.
// O HTML abaixo é uma suposição sobre o portal; não substitui a homologação com um perfil real.
// Para rodar só alguns cenários: node scripts/testar-portal.mjs iframe modal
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
const tipo = 'Todos os eventos entregues em um determinado período';
const topo = '<header>Usuário: 123.456.789-00 Empregador: 98.765.432/0001-98</header>';
const itens = (alvo = '') =>
  `<li><a href="/consulta"${alvo}>Consulta</a></li><li><a href="/solicitar"${alvo}>Solicitação</a></li>`;

const menus = {
  hover: (alvo) =>
    `<style>li ul{display:none}li:hover ul{display:block}</style><ul><li><a href="#">Download</a><ul>${itens(alvo)}</ul></li></ul>`,
  clique: () =>
    `<ul><li><a href="#" onclick="document.getElementById('sub').hidden=false;return false">Download</a><ul id="sub" hidden>${itens()}</ul></li></ul>`,
  celular: () =>
    `<button class="navbar-toggle" aria-label="Menu" onclick="document.getElementById('nav').hidden=false">≡</button>
<nav id="nav" hidden><ul><li><a href="#" onclick="document.getElementById('sub').hidden=false;return false">Download</a><ul id="sub" hidden>${itens()}</ul></li></ul></nav>`,
};

const form = `<form action="/salvar"><select name="tipo"><option></option><option value="1">${tipo}</option></select>
<label>Data de entrega do evento - Início *<input name="de"></label>
<label>Data de entrega do evento - Fim *<input name="ate"></label>
<button>Salvar</button></form>`;
const consulta = `<form action="/resultado"><select name="filtro"><option>Todas as Solicitações registradas</option></select><button>Consultar</button></form>`;

const linha = (n, situacao = 'Disponível para Baixar', periodo = ['01/06/2026', '30/06/2026'], alvo = '') =>
  `<tr><td>${n}</td><td>Teste</td><td>${tipo}</td><td>Data Inicial: ${periodo[0]}<br>Data Final: ${periodo[1]}</td><td>${situacao}</td><td>01/07/2026</td><td>${
    situacao.startsWith('Disponível') ? `<a href="/arquivo" title="Baixar"${alvo}>Baixar</a>` : ''
  }</td></tr>`;
const tabela = (corpo) =>
  `<table><thead><tr><th>Número</th><th>Solicitante</th><th>Tipo da Solicitação</th><th>Detalhamento</th><th>Situação</th><th>Data</th><th>Ações</th></tr></thead><tbody>${corpo}</tbody></table>`;
const antiga = (n) => linha(n, 'Baixado', ['01/01/2026', '31/01/2026']);
const vazio = '<p>Nenhum registro encontrado</p>';

// Paginação no próprio navegador, como uma tabela do tipo DataTables.
function paginado(paginas) {
  return `<div id="r"></div><nav class="pagination" id="pg"></nav><script>
const paginas=${JSON.stringify(paginas.map((c) => tabela(c)))};let atual=1;
function ir(n){atual=n;document.getElementById('r').innerHTML=paginas[n-1];
document.getElementById('pg').innerHTML='<a href="#" data-n="'+(n-1)+'" class="'+(n===1?'disabled':'')+'">Anterior</a>'
+paginas.map((_,i)=>'<a href="#" data-n="'+(i+1)+'" class="'+(i+1===n?'active':'')+'">'+(i+1)+'</a>').join('')
+'<a href="#" data-n="'+(n+1)+'" class="'+(n===paginas.length?'disabled':'')+'">Próxima</a>';}
document.getElementById('pg').addEventListener('click',e=>{e.preventDefault();const n=Number(e.target.dataset.n);
if(n>=1&&n<=paginas.length)setTimeout(()=>ir(n),100);});ir(1);</script>`;
}

const modal = (texto, botoes) =>
  `<div role="dialog" id="m" style="position:fixed;inset:0;background:#fff;z-index:9">${texto}${botoes
    .map((b) => `<button type="button" onclick="document.getElementById('m').remove()">${b}</button>`)
    .join('')}</div>`;

/** Cada cenário descreve o que o portal simulado faz e o resultado esperado. */
const cenarios = {
  novo: { salvos: 1 },
  procurador: { jaExiste: true },
  existente: { jaExiste: true },
  retomar: { jaExiste: true, somenteConsulta: true },
  'sem-pedido': { somenteConsulta: true, erro: /Nenhum pedido/ },
  'perfil-diferente': { erro: /abort/i },
  assincrono: { jaExiste: true },
  'pagina-repetida': { jaExiste: true, extra: '<nav class="pagination"><a href="?p=2">2</a></nav>', erro: /todas as páginas/ },
  'pedido-na-pagina-2': { paginas: [antiga(1) + antiga(2), linha(3)] },
  'pedido-na-pagina-3-de-4': { paginas: [antiga(1), antiga(2), linha(3), antiga(4)] },
  'nenhum-em-3-paginas': { paginas: [antiga(1), antiga(2), antiga(3)], aposSalvar: true, salvos: 1 },
  'paginas-demais': { paginas: [antiga(1), antiga(2), linha(3)], opcoes: { maxPaginas: 2 }, erro: /todas as páginas/ },
  'dois-iguais': { paginas: [linha(1), linha(2)], erro: /Mais de um pedido/ },
  'sessao-expirada': { expira: 'na-consulta', salvos: 1 },
  'mensagem-de-sessao': { expira: 'mensagem', salvos: 1 },
  'sessao-cai-no-salvar': { expira: 'no-salvar', salvos: 1, nunca: true, erro: /ainda não foi localizado/ },
  'envio-nunca-aparece': { nunca: true, salvos: 1, erro: /ainda não foi localizado/ },
  'modal-informativo': { jaExiste: true, modal: modal('Comunicado: novo manual publicado.', ['Fechar']) },
  'modal-de-confirmacao': { modal: modal('Deseja excluir o pedido anterior?', ['OK', 'Cancelar']), erro: /exige sua decisão/ },
  'confirmacao-nativa': { confirmar: true, erro: /pediu uma confirmação/ },
  'menu-por-clique': { menu: 'clique', salvos: 1 },
  'menu-de-celular': { menu: 'celular', salvos: 1 },
  'menu-em-nova-aba': { alvoMenu: ' target="_blank"', salvos: 1 },
  iframe: { quadro: true, salvos: 1 },
  'zip-em-nova-aba': { jaExiste: true, alvoArquivo: ' target="_blank"' },
  'download-interrompido': { jaExiste: true, truncar: 1, baixados: 2 },
  'download-sempre-cortado': { jaExiste: true, truncar: 9, baixados: 2, erro: /falhou duas vezes/ },
  manutencao: { paginaConsulta: '<h1>Sistema em manutenção</h1>', semCabecalho: true, erro: /manutenção/ },
  'sem-permissao': { paginaConsulta: '<p>Você não possui permissão para acessar esta funcionalidade.</p>', semCabecalho: true, erro: /permissão/ },
  'janela-fechada': { nunca: true, fechar: true, salvos: 1, erro: /fechada/ },
  'dois-blocos-um-login': { jaExiste: true, blocos: 2, baixados: 2 },
  'sessao-expira-entre-blocos': { jaExiste: true, blocos: 2, baixados: 2, expiraEntreBlocos: true },
};

const pedidos = process.argv.slice(2);
const browser = await chromium.launch({
  headless: true,
  // Nenhum endereço é resolvido fora das rotas simuladas.
  args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  ...(process.env.TEST_CHROMIUM ? { executablePath: process.env.TEST_CHROMIUM } : { channel: 'msedge' }),
});
let falhas = 0;
try {
  for (const [nome, c] of Object.entries(cenarios)) {
    if (pedidos.length && !pedidos.includes(nome)) continue;
    let salvos = 0,
      baixados = 0,
      consultas = 0,
      logins = 0,
      expirou = false,
      derrubar = false,
      virtual = 0;
    const ctrl = new AbortController();
    const ctx = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
    const fases = [];
    const esperas = [];
    const limite = setTimeout(() => ctrl.abort(), 45000);
    const irAoLogin = '<script>location.replace("https://login.esocial.gov.br/login.aspx")</script>';
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      const html = (body) => route.fulfill({ body: '<meta charset="utf-8">' + body, contentType: 'text/html' });
      if (u.hostname === 'login.esocial.gov.br') {
        // No segundo acesso a pessoa demora para entrar, como no portal real.
        const demora = ++logins > 1 ? 1500 : 50;
        return html(`<input type="password"><script>setTimeout(()=>location.replace('${site}/inicio'),${demora})</script>`);
      }
      if (u.origin !== site) return route.abort();
      const menu = menus[c.menu ?? 'hover'](c.alvoMenu);
      let body = topo + menu;
      if (c.quadro) {
        if (u.pathname === '/inicio')
          return html(
            `${topo}${menus.hover(' target="conteudo"')}<iframe name="conteudo" src="/vazio" width="900" height="600"></iframe>`,
          );
        body = '';
      }
      if (nome === 'procurador' && u.pathname === '/inicio')
        body = `<form action="/perfil"><label>Selecione o seu perfil<select name="perfil"><option>Titular</option><option value="pj">Procurador de Pessoa Jurídica - CNPJ</option></select></label><input id="cnpj" name="cnpj"><button>Geral</button></form>`;
      if (u.pathname === '/perfil') {
        assert.equal(u.searchParams.get('cnpj'), pedido.documento);
        assert.equal(u.searchParams.get('perfil'), 'pj');
      }
      if (nome === 'perfil-diferente') body = body.replace('98.765.432', '11.111.111');
      if (c.semCabecalho && u.pathname === '/consulta') return html(c.paginaConsulta);
      if (u.pathname === '/consulta' && derrubar) {
        derrubar = false;
        return html(irAoLogin);
      }
      if (u.pathname === '/consulta') {
        body += consulta;
        if (c.modal) body += c.modal;
        if (nome === 'assincrono')
          body += `<div id="resposta"><p>Nenhum registro encontrado</p></div>
          <script>document.querySelector('form').addEventListener('submit', e => { e.preventDefault();
          const alerta = document.createElement('div'); alerta.className='alert'; alerta.textContent='Processando'; document.body.append(alerta);
          setTimeout(() => document.querySelector('#resposta').innerHTML = ${JSON.stringify(tabela(linha(101)))}, 1200); });</script>`;
      }
      if (u.pathname === '/resultado') {
        consultas++;
        if (c.expira && c.expira !== 'no-salvar' && salvos && !expirou) {
          expirou = true;
          return html(c.expira === 'mensagem' ? '<h1>Sua sessão expirou</h1>' : irAoLogin);
        }
        body += consulta;
        const pronto = c.jaExiste || (salvos && !c.nunca);
        // Com expiração, o pedido ainda está em processamento na primeira consulta.
        const situacao = c.expira && !expirou ? 'Solicitado' : 'Disponível para Baixar';
        if (c.paginas) {
          const p = [...c.paginas];
          if (c.aposSalvar && salvos) p[2] += linha(9);
          body += paginado(p);
        } else body += pronto ? tabela(linha(101, situacao, undefined, c.alvoArquivo)) : vazio;
        if (c.extra) body += c.extra;
      }
      if (u.pathname === '/solicitar') {
        body += form;
        if (c.confirmar) body += `<script>document.querySelector('form').onsubmit=()=>confirm('Confirma o envio?')</script>`;
      }
      if (u.pathname === '/salvar') {
        assert.equal(u.searchParams.get('de'), '01/06/2026');
        assert.equal(u.searchParams.get('ate'), '30/06/2026');
        assert.equal(u.searchParams.get('tipo'), '1');
        salvos++;
        if (c.expira === 'no-salvar') return html(irAoLogin);
      }
      if (u.pathname === '/arquivo') {
        baixados++;
        return route.fulfill({
          body: baixados <= (c.truncar ?? 0) ? zip.subarray(0, zip.length >> 1) : zip,
          contentType: 'application/zip',
          headers: { 'content-disposition': 'attachment; filename="teste.zip"' },
        });
      }
      return html(body);
    });
    const simulado = { newContext: async () => ctx, isConnected: () => browser.isConnected() };
    try {
      let erro, dados, sessao;
      const rodar = (extras = {}) =>
        executarPortal(
          simulado,
          { ...pedido, perfil: 'Procurador', somenteConsulta: !!c.somenteConsulta },
          (fase, mensagem, detalhe) => {
            fases.push(fase);
            if (detalhe) assert.match(mensagem, /às \d{2}:\d{2}/);
            if (nome === 'perfil-diferente' && fase === 'perfil') ctrl.abort();
          },
          ctrl.signal,
          10 * 1024 * 1024,
          {
            tempoElementoMs: 4000,
            limiteAvisoMs: 6000,
            agora: () => Date.now() + virtual,
            esperar: async (ms, sinal) => {
              virtual += ms;
              if (ms >= 30000) esperas.push(ms);
              if (c.fechar && ms >= 30000) await ctx.pages()[0].close();
              sinal.throwIfAborted();
              await new Promise((r) => setTimeout(r, 30));
            },
            ...c.opcoes,
            ...extras,
          },
        );
      try {
        dados = await rodar(c.blocos ? { guardarSessao: (v) => (sessao = v) } : {});
        if (c.blocos) {
          assert.ok(sessao, 'o primeiro bloco deve entregar a janela');
          assert.equal(logins, 1);
          derrubar = !!c.expiraEntreBlocos;
          assert.deepEqual(await rodar({ sessao }), zip);
          assert.equal(logins, c.expiraEntreBlocos ? 2 : 1, 'logins');
          assert.equal(ctx.pages().length, 1, 'a mesma aba');
        }
      } catch (e) {
        erro = e;
      }
      if (c.erro) {
        assert.ok(erro, 'deveria falhar');
        assert.match(String(erro), c.erro);
        if (nome !== 'perfil-diferente') {
          assert.match(erro.diagnostico, /Etapa:/);
          assert.doesNotMatch(erro.diagnostico, /98\.?765|123\.456|\?/);
        }
      } else {
        if (erro) throw erro;
        assert.deepEqual(dados, zip);
      }
      assert.equal(salvos, c.salvos ?? 0, 'cliques em Salvar');
      assert.equal(baixados, c.baixados ?? (c.erro ? 0 : 1), 'downloads');
      if (nome === 'perfil-diferente') assert.equal(consultas, 0);
      if (c.expira) assert.equal(logins, 2, 'deve pedir novo login uma vez');
      if (nome === 'envio-nunca-aparece') {
        assert.deepEqual(esperas, [30000, 45000, 60000, 90000, 120000, 120000, 120000]);
      }
      console.log('OK', nome, [...new Set(fases)].join(' → '));
    } catch (e) {
      falhas++;
      console.log('FALHOU', nome, fases.join(' → '), '\n', e.message, e.diagnostico ?? '');
    } finally {
      clearTimeout(limite);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
assert.equal(falhas, 0, falhas + ' cenário(s) falharam');
