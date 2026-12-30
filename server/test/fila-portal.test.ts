import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import { cfgTeste, EMPRESA } from './apoio.js';
import { gerarZipSintetico } from '../src/demo/sinteticos.js';

const mocks = vi.hoisted(() => ({ portal: vi.fn(), importar: vi.fn(), abrir: vi.fn() }));
vi.mock('../src/automacao/portal-web.js', async (original) => ({
  ...(await original<typeof import('../src/automacao/portal-web.js')>()),
  executarPortal: mocks.portal,
  abrirNavegador: mocks.abrir,
}));
vi.mock('../src/importacao/importador.js', async (original) => ({
  ...(await original<typeof import('../src/importacao/importador.js')>()),
  importarArquivo: mocks.importar,
}));
import { criarApp, criarEstado } from '../src/app.js';
import { AvisoPortal } from '../src/automacao/portal-web.js';
import { dividirPeriodo, diasNoPeriodo, erroPeriodoLongo, janelaCompetencia } from '../src/compartilhado/periodo-portal.js';

const documento = '98765432000198';
const headers = { host: '127.0.0.1:5178', 'x-folha-local': '1' };
const pedido = {
  empresa: EMPRESA,
  perfil: 'Titular',
  confirmado: true,
  documentoConfirmado: documento,
  periodoInicio: '2025-01-01',
  periodoFim: '2025-12-31',
  blocos: 2,
};
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;

const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });
const obter = async (url: string) => (await app.inject({ method: 'GET', url, headers })).json();
const andamento = () => obter('/api/portal/automatico');
const parada = () => vi.waitFor(async () => expect((await andamento()).filaAtiva).toBe(false), { timeout: 4000 });
const estados = async () => (await andamento()).fila.blocos.map((b: { estado: string }) => b.estado);
const sucesso = { importacaoId: 7, status: 'concluida', eventos: { conflitos: 0, novos: 1, repetidos: 0 }, arquivos: { lidos: 1 } };

beforeEach(async () => {
  estado = await criarEstado({ ...cfgTeste(), porta: 5178 });
  app = await criarApp(estado);
  mocks.abrir.mockResolvedValue({ close: vi.fn().mockResolvedValue(undefined) } as unknown as Browser);
  mocks.importar.mockResolvedValue(sucesso);
  const zip = await gerarZipSintetico();
  mocks.portal.mockResolvedValue(zip);
  await post('/api/empresas', { documento });
});
afterEach(async () => {
  await app.close();
  estado.arm.fechar();
  vi.resetAllMocks();
});

describe('períodos do portal', () => {
  it('divide em blocos consecutivos sem sobreposição nem buraco', () => {
    const blocos = dividirPeriodo('2024-01-01', '2025-06-30');
    expect(blocos[0].inicio).toBe('2024-01-01');
    expect(blocos.at(-1)!.fim).toBe('2025-06-30');
    expect(blocos.every((b) => diasNoPeriodo(b.inicio, b.fim) <= 185)).toBe(true);
    expect(blocos.reduce((s, b) => s + diasNoPeriodo(b.inicio, b.fim), 0)).toBe(diasNoPeriodo('2024-01-01', '2025-06-30'));
    for (let i = 1; i < blocos.length; i++) expect(diasNoPeriodo(blocos[i - 1].fim, blocos[i].inicio)).toBe(2);
    expect(dividirPeriodo('2025-01-01', '2025-07-04')).toHaveLength(1);
    expect(dividirPeriodo('2025-01-01', '2025-07-05')).toHaveLength(2);
  });
  it('limita a quantidade de blocos e mantém as demais recusas', () => {
    const agora = Date.parse('2026-06-15T12:00:00Z');
    expect(erroPeriodoLongo('2023-01-01', '2025-12-31', agora)).toBe('');
    expect(erroPeriodoLongo('2022-01-01', '2025-12-31', agora)).toMatch(/6 blocos/);
    expect(erroPeriodoLongo('2026-06-01', '2026-06-20', agora)).toMatch(/última data/);
    expect(erroPeriodoLongo('', '2026-06-01', agora)).toMatch(/datas/);
    expect(erroPeriodoLongo('2026-02-01', '2026-01-01', agora)).toMatch(/posterior/);
  });
  it('traduz competência em janela de entrega e avisa quando o limite corta', () => {
    const agora = Date.parse('2026-12-30T12:00:00Z');
    expect(janelaCompetencia('2026-06', '2026-06', 0, agora)).toMatchObject({ inicio: '2026-06-01', fim: '2026-07-31', cortado: false });
    expect(janelaCompetencia('2025-12', '2025-12', 0, agora).fim).toBe('2026-01-31');
    expect(janelaCompetencia('2026-06', '2026-06', 30, agora).fim).toBe('2026-08-30');
    expect(janelaCompetencia('2026-06', '2026-06', 'limite', agora).fim).toBe('2026-12-28');
    expect(janelaCompetencia('2026-12', '2026-12', 0, agora)).toMatchObject({ fim: '2026-12-28', cortado: true });
    expect(janelaCompetencia('2027-01', '2027-01', 0, agora).erro).toMatch(/ainda não/);
    expect(janelaCompetencia('2026-07', '2026-06', 0, agora).erro).toBeTruthy();
    expect(janelaCompetencia('', '2026-06', 0, agora).erro).toBeTruthy();
  });
});

describe('lista de blocos', () => {
  it('exige documento, autorização e a mesma quantidade de blocos confirmada', async () => {
    for (const mudanca of [{ confirmado: false }, { documentoConfirmado: '98765432000197' }, { blocos: 3 }, { perfil: '' }])
      expect((await post('/api/portal/fila', { ...pedido, ...mudanca })).statusCode).toBeGreaterThanOrEqual(400);
    expect(mocks.portal).not.toHaveBeenCalled();
  });
  it('executa um bloco por vez, na ordem, e registra um pedido para cada', async () => {
    const r = await post('/api/portal/fila', pedido);
    expect(r.statusCode).toBe(200);
    expect(r.json().consulta).toMatchObject({ ativo: true, inicio: '2025-01-01' });
    await parada();
    expect(await estados()).toEqual(['concluido', 'concluido']);
    expect(mocks.portal.mock.calls.map((c) => [c[1].inicio, c[1].fim])).toEqual([
      ['2025-01-01', '2025-07-04'],
      ['2025-07-05', '2025-12-31'],
    ]);
    expect(await obter('/api/solicitacoes?empresa=' + EMPRESA)).toHaveLength(2);
  });
  it('para no bloco que falha, guarda diagnóstico sem documentos e retoma sem repetir o envio', async () => {
    mocks.portal.mockImplementationOnce(async (_b, _p, progresso) => {
      progresso('solicitando', '');
      const erro = new AvisoPortal('O portal sinalizou erro.') as AvisoPortal & { diagnostico?: object };
      erro.diagnostico = { tela: 'solicitacao', texto: 'CNPJ 98.765.432/0001-98 e 98765432000198' };
      throw erro;
    });
    await post('/api/portal/fila', pedido);
    await parada();
    expect(await estados()).toEqual(['erro', 'pendente']);
    const [s] = await obter('/api/solicitacoes?empresa=' + EMPRESA);
    expect(s.status).toBe('a_confirmar');
    expect(s.diagnostico).toContain('Etapa em que parou: solicitando');
    expect(s.diagnostico).toContain('"tela":"solicitacao"');
    expect(s.diagnostico).not.toContain('98765432');
    expect(s.diagnostico).not.toContain('98.765.432');

    const r = await post('/api/portal/fila/continuar', { confirmado: true, documentoConfirmado: documento });
    expect(r.statusCode).toBe(200);
    await parada();
    expect(await estados()).toEqual(['concluido', 'concluido']);
    expect(mocks.portal.mock.calls[1][1].somenteConsulta).toBe(true);
    expect(mocks.portal.mock.calls[2][1].somenteConsulta).toBe(false);
    expect(await obter('/api/solicitacoes?empresa=' + EMPRESA)).toHaveLength(2);
  });
  it('permite pular o bloco sem eventos e exige nova confirmação para continuar', async () => {
    mocks.portal.mockRejectedValueOnce(new AvisoPortal('O portal indicou ausência de eventos.'));
    await post('/api/portal/fila', pedido);
    await parada();
    expect((await post('/api/portal/fila/continuar', { pular: true })).statusCode).toBe(400);
    await post('/api/portal/fila/continuar', { confirmado: true, documentoConfirmado: documento, pular: true });
    await parada();
    expect(await estados()).toEqual(['pulado', 'concluido']);
  });
  it('não inicia o bloco seguinte quando o usuário para a sequência', async () => {
    let liberar!: () => void;
    mocks.importar.mockImplementationOnce(() => new Promise((ok) => (liberar = () => ok(sucesso))));
    await post('/api/portal/fila', pedido);
    await vi.waitFor(async () => expect((await andamento()).consulta.fase).toBe('importando'));
    expect((await post('/api/portal/fila', pedido)).statusCode).toBe(409);
    await app.inject({ method: 'DELETE', url: '/api/portal/fila', headers });
    liberar();
    await parada();
    expect(await estados()).toEqual(['concluido', 'pendente']);
    expect(mocks.portal).toHaveBeenCalledTimes(1);
    await app.inject({ method: 'DELETE', url: '/api/portal/fila', headers });
    expect((await andamento()).fila).toBeUndefined();
  });
  it('depois de reiniciar, não deixa bloco nem consulta presos em andamento', async () => {
    estado.arm.salvarConfig('portal_fila', {
      id: 'x', empresa: EMPRESA, documento, perfil: 'Titular', somenteConsulta: false, criadoEm: 'x',
      blocos: [{ inicio: '2025-01-01', fim: '2025-07-04', estado: 'executando' }],
    });
    estado.arm.salvarConfig('portal_em_andamento', { solicitacaoId: 9, inicio: '2025-01-01', fim: '2025-07-04' });
    expect((await andamento()).fila.blocos[0].estado).toBe('interrompido');
    expect(estado.arm.obterConfig<Record<string, string>>('portal_diagnosticos', {})['9']).toContain('encerrado durante');
    expect(estado.arm.obterConfig('portal_em_andamento', null)).toBeNull();
  });
});

describe('prazo e janela fechada', () => {
  it('explica o estouro de 40 minutos em vez de falha genérica', async () => {
    const arm = estado.arm;
    const id = Number(
      arm.db
        .prepare(
          `INSERT INTO solicitacoes (emp_chave, documento_confirmado, perfil, tipo_solicitacao, status, confirmado_em, atualizado_em)
           VALUES (?, ?, 'Titular', 'todos', 'solicitado', 'x', 'x')`,
        )
        .run(EMPRESA, documento).lastInsertRowid,
    );
    let derrubar!: (e: Error) => void;
    mocks.portal.mockImplementation(() => new Promise((_ok, falha) => (derrubar = falha)));
    const fechar = vi.fn(async () => derrubar?.(Object.assign(new Error('x'), { name: 'AbortError' })));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { ImportacaoPortal, PRAZO_CONSULTA_MS } = await import('../src/automacao/importacao-portal.js');
      const consulta = new ImportacaoPortal(async () => ({ close: fechar }) as unknown as Browser);
      consulta.iniciar(arm, cfgTeste(), { empresa: EMPRESA, documento, inicio: '2025-01-01', fim: '2025-01-02', somenteConsulta: true }, id, () => {});
      await vi.advanceTimersByTimeAsync(PRAZO_CONSULTA_MS + 1);
      await consulta.aguardar();
      expect(consulta.status?.mensagem).toMatch(/40 minutos/);
    } finally {
      vi.useRealTimers();
    }
  });
});
