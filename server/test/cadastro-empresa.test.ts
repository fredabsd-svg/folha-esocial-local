import { afterAll, beforeAll, expect, it } from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { cfgTeste } from './apoio.js';

const headers = { host: '127.0.0.1:5178', 'x-folha-local': '1' };
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;
beforeAll(async () => {
  estado = await criarEstado({ ...cfgTeste(), porta: 5178 });
  app = await criarApp(estado);
});
afterAll(async () => {
  await app?.close();
  estado?.arm.fechar();
});

it('campo em branco é apagado e campo omitido é mantido no cadastro da empresa', async () => {
  const criada = await app.inject({
    url: '/api/empresas', method: 'POST', headers,
    payload: { tpInsc: '1', documento: '98765432000198', razaoSocial: 'Empresa Teste', nomeFantasia: 'Fantasia', observacoes: 'anotação' },
  });
  expect(criada.statusCode).toBe(200);
  const url = '/api/empresas/' + criada.json().id;
  expect((await app.inject({ url, method: 'PUT', headers, payload: { nomeFantasia: '' } })).statusCode).toBe(200);
  const [e] = (await app.inject({ url: '/api/empresas', headers })).json();
  expect(e).toMatchObject({ razao_social: 'Empresa Teste', nome_fantasia: null, observacoes: 'anotação' });
});
