import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import { cfgTeste, EMPRESA } from './apoio.js';
import { gerarZipSintetico } from '../src/demo/sinteticos.js';
import type { OpcoesPortal } from '../src/automacao/portal-web.js';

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
const sessao = { contexto: {}, pagina: {} } as NonNullable<OpcoesPortal['sessao']>;
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;
let fechar: ReturnType<typeof vi.fn>;

const parada = () =>
  vi.waitFor(
    async () => {
      const r = await app.inject({ method: 'GET', url: '/api/portal/automatico', headers });
      expect(r.json().filaAtiva).toBe(false);
    },
    { timeout: 4000 },
  );

beforeEach(async () => {
  estado = await criarEstado({ ...cfgTeste(), porta: 5178 });
  app = await criarApp(estado);
  fechar = vi.fn().mockResolvedValue(undefined);
  mocks.abrir.mockResolvedValue({ close: fechar, isConnected: () => true } as unknown as Browser);
  mocks.importar.mockResolvedValue({
    importacaoId: 7,
    status: 'concluida',
    eventos: { conflitos: 0, novos: 1, repetidos: 0 },
    arquivos: { lidos: 1 },
  });
  const zip = await gerarZipSintetico();
  mocks.portal.mockImplementation(async (...args: unknown[]) => {
    (args[5] as OpcoesPortal).guardarSessao?.(sessao);
    return zip;
  });
  await app.inject({ method: 'POST', url: '/api/empresas', headers, payload: { documento } });
});
afterEach(async () => {
  await app.close();
  estado.arm.fechar();
  vi.resetAllMocks();
});

describe('janela autenticada entre blocos', () => {
  it('abre um navegador só, repassa a sessão e fecha ao fim', async () => {
    await app.inject({ method: 'POST', url: '/api/portal/fila', headers, payload: pedido });
    await parada();
    expect(mocks.abrir).toHaveBeenCalledTimes(1);
    expect(mocks.portal.mock.calls[0][5].sessao).toBeUndefined();
    expect(mocks.portal.mock.calls[1][5].sessao).toBe(sessao);
    // O último bloco não guarda a janela.
    expect(mocks.portal.mock.calls[1][5].guardarSessao).toBeUndefined();
    expect(fechar).toHaveBeenCalled();
  });
  it('fecha a janela quando o bloco não é importado', async () => {
    mocks.importar.mockRejectedValueOnce(new Error('falha'));
    await app.inject({ method: 'POST', url: '/api/portal/fila', headers, payload: pedido });
    await parada();
    expect(mocks.portal).toHaveBeenCalledTimes(1);
    expect(fechar).toHaveBeenCalled();
  });
});
