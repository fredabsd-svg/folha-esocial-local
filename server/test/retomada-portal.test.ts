import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { ImportacaoPortal } from '../src/automacao/importacao-portal.js';
import { erroPeriodoPortal, limiteEntrega, ultimasEntregas } from '../src/compartilhado/periodo-portal.js';
import { cfgTeste, EMPRESA } from './apoio.js';

const dados = {
  empresa: EMPRESA,
  perfil: 'Titular',
  confirmado: true,
  documentoConfirmado: '98765432000198',
  tipoSolicitacao: 'Todos os eventos entregues no período',
  periodoInicio: '2026-06-01',
  periodoFim: '2026-06-30',
};
const headers = { host: '127.0.0.1:5178', 'x-folha-local': '1' };
const base = '/api/solicitacoes';
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;
let id: number;
const registrar = (campos: object) => app.inject({ url: base, method: 'POST', headers, payload: { ...dados, ...campos } });
const situacao = (status: string) => app.inject({ url: base + '/' + id, method: 'PUT', headers, payload: { status } });
const lista = async () => (await app.inject({ url: base + '?empresa=' + EMPRESA, method: 'GET', headers })).json();
const retomar = (campos: object = {}) => registrar({ automatico: true, retomarId: id, somenteConsulta: true, ...campos });
describe('retomada de solicitações de XML por identificador local', () => {
  beforeEach(async () => {
    estado = await criarEstado({ ...cfgTeste(), porta: 5178 });
    app = await criarApp(estado);
    vi.spyOn(ImportacaoPortal.prototype, 'iniciar').mockImplementation((_arm, _cfg, pedido, solicitacaoId) => ({
      id: 'teste',
      solicitacaoId,
      empresa: pedido.empresa,
      inicio: pedido.inicio,
      fim: pedido.fim,
      ativo: true,
      fase: 'abrindo',
      mensagem: 'Teste',
    }));
    await app.inject({ url: '/api/empresas', method: 'POST', headers, payload: { documento: dados.documentoConfirmado } });
    id = (await registrar({})).json().id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    estado.arm.fechar();
  });

  it('mantém ID, confirmação e observação originais, sem permitir novo envio', async () => {
    await app.inject({
      url: base + '/' + id,
      method: 'PUT',
      headers,
      payload: { observacao: 'Manter', status: 'disponivel' },
    });
    const [antes] = await lista();
    const r = await retomar();
    expect(r.statusCode).toBe(200);
    expect(r.json().id).toBe(id);
    expect(vi.mocked(ImportacaoPortal.prototype.iniciar).mock.calls[0][2]).toMatchObject({
      somenteConsulta: true,
      empresa: EMPRESA,
    });
    expect(await lista()).toMatchObject([
      { id, status: 'disponivel', observacao: 'Manter', confirmado_em: antes.confirmado_em },
    ]);
  });
  it('bloqueia troca de pedido, empresa, datas e modo de envio', async () => {
    await app.inject({ url: '/api/empresas', method: 'POST', headers, payload: { documento: '11111111000100' } });
    for (const caso of [
      { empresa: '1:11111111', documentoConfirmado: '11111111000100' },
      { periodoInicio: '2026-06-02' },
      { periodoFim: '2026-06-29' },
      { periodoFim: '2026-06-30extra' },
      { retomarId: id + 1 },
      { retomarId: 0 },
      { somenteConsulta: false },
      { somenteConsulta: 'false' },
      { automatico: false },
      { confirmado: false },
    ])
      expect((await retomar(caso)).statusCode).toBeGreaterThanOrEqual(400);
    expect(ImportacaoPortal.prototype.iniciar).not.toHaveBeenCalled();
    expect(await lista()).toHaveLength(1);
  });
  it('impede reenvio de um pedido já solicitado ou disponível', async () => {
    for (const status of ['a_confirmar', 'solicitado', 'disponivel']) {
      await situacao(status);
      expect((await registrar({ automatico: true })).statusCode).toBe(409);
      expect((await retomar()).statusCode).toBe(200);
    }
    expect(await lista()).toHaveLength(1);
  });
  it('não reabre registros encerrados ou excluídos', async () => {
    for (const status of ['cancelado', 'expirado', 'importado']) {
      await situacao(status);
      expect((await retomar()).statusCode).toBe(409);
    }
    await app.inject({ method: 'DELETE', url: base + '/' + id, headers });
    expect((await retomar()).statusCode).toBe(409);
    expect(ImportacaoPortal.prototype.iniciar).not.toHaveBeenCalled();
    expect(await lista()).toHaveLength(0);
  });
});

it('calcula os atalhos de entrega em Brasília e respeita o limite inclusivo', () => {
  const t = Date.parse('2026-01-03T02:59:59Z');
  expect(limiteEntrega(t)).toBe('2025-12-31');
  expect(limiteEntrega(t + 1000)).toBe('2026-01-01');
  expect(ultimasEntregas(7, t)).toEqual({ inicio: '2025-12-25', fim: '2025-12-31' });
  for (const dias of [7, 30, 90, 185, 186]) {
    const { inicio, fim } = ultimasEntregas(dias, t);
    expect(!!erroPeriodoPortal(inicio, fim, t)).toBe(dias > 185);
  }
});
