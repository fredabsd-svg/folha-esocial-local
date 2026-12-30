import { describe, expect, it, vi, afterEach } from 'vitest';
import type { Browser } from 'playwright-core';
import { abrirArmazenamento, cfgTeste, EMPRESA } from './apoio.js';
import { gerarArquivosSinteticos, gerarXmlIsolado, gerarZipSintetico, zipar } from '../src/demo/sinteticos.js';

const mocks = vi.hoisted(() => ({ portal: vi.fn(), importar: vi.fn() }));
vi.mock('../src/automacao/portal-web.js', async (original) => ({
  ...(await original<typeof import('../src/automacao/portal-web.js')>()),
  executarPortal: mocks.portal,
}));
vi.mock('../src/importacao/importador.js', () => ({ importarArquivo: mocks.importar }));
import { ImportacaoPortal, validarPacote } from '../src/automacao/importacao-portal.js';

const pedido = {
  empresa: EMPRESA,
  documento: '98765432000198',
  inicio: '2026-01-01',
  fim: '2026-01-02',
  somenteConsulta: false,
};
const criarSolicitacao = (arm: Awaited<ReturnType<typeof abrirArmazenamento>>) =>
  Number(
    arm.db
      .prepare(
        `INSERT INTO solicitacoes (emp_chave, documento_confirmado, perfil, tipo_solicitacao, status, confirmado_em, atualizado_em)
   VALUES (?, ?, 'Titular', 'todos', 'aguardando_portal', 'x', 'x')`,
      )
      .run(EMPRESA, pedido.documento).lastInsertRowid,
  );
const browser = () => ({ close: vi.fn().mockResolvedValue(undefined) }) as unknown as Browser;
afterEach(() => vi.resetAllMocks());

describe('importação automática do portal', () => {
  it('exige ambiente de produção explícito e respeita cancelamento anterior', async () => {
    const cfg = cfgTeste(),
      original = gerarXmlIsolado();
    const xml = String(original.conteudo);
    for (const modificado of [
      xml.replace('<tpAmb>1</tpAmb>', ''),
      xml.replace('<tpAmb>1</tpAmb>', '<tpAmb>3</tpAmb>'),
      xml.replace('<tpAmb>1</tpAmb>', '<tpAmb>2</tpAmb>'),
    ]) {
      expect(modificado).not.toBe(xml);
      await expect(
        validarPacote(await zipar([{ ...original, conteudo: modificado }]), cfg, EMPRESA, new AbortController().signal),
      ).rejects.toThrow(/ambiente/);
    }
    const controller = new AbortController();
    controller.abort();
    await expect(validarPacote(await gerarZipSintetico(), cfg, EMPRESA, controller.signal)).rejects.toThrow();
    await validarPacote(await gerarZipSintetico(), cfg, EMPRESA, new AbortController().signal);
  });
  it('recusa um recibo de teste mesmo com evento em produção', async () => {
    const arquivo = gerarArquivosSinteticos()[0];
    const conteudo = String(arquivo.conteudo).replace('<recepcao><tpAmb>1', '<recepcao><tpAmb>2');
    expect(conteudo).not.toBe(arquivo.conteudo);
    const zip = await zipar([{ ...arquivo, conteudo }]);
    await expect(validarPacote(zip, cfgTeste(), EMPRESA, new AbortController().signal)).rejects.toThrow(
      /Recibo de outro ambiente/,
    );
  });
  it('marca envio incerto quando a conexão cai no momento de salvar', async () => {
    const arm = await abrirArmazenamento();
    try {
      const id = criarSolicitacao(arm);
      mocks.portal.mockImplementation(async (_b, _p, progresso) => {
        progresso('solicitando', '');
        throw new Error('Falha de comunicação');
      });
      const consulta = new ImportacaoPortal(async () => browser());
      consulta.iniciar(arm, cfgTeste(), pedido, id, () => {});
      await vi.waitFor(() => expect(consulta.status?.ativo).toBe(false));
      expect(arm.db.prepare('SELECT status FROM solicitacoes WHERE id=?').get(id)).toEqual({ status: 'a_confirmar' });
      expect(mocks.importar).not.toHaveBeenCalled();
    } finally {
      arm.fechar();
    }
  });
  it('interrompe abertura pendente sem alterar o estado remoto e bloqueia concorrência', async () => {
    const arm = await abrirArmazenamento();
    try {
      const id = criarSolicitacao(arm);
      let resolver!: (b: Browser) => void;
      const abrindo = new Promise<Browser>((r) => {
        resolver = r;
      });
      const consulta = new ImportacaoPortal(() => abrindo);
      consulta.iniciar(arm, cfgTeste(), pedido, id, () => {});
      expect(() => consulta.iniciar(arm, cfgTeste(), pedido, id, () => {})).toThrow(/andamento/);
      const parando = consulta.parar();
      const b = browser();
      resolver(b);
      await parando;
      expect(consulta.status?.fase).toBe('interrompido');
      expect(b.close).toHaveBeenCalled();
      expect(arm.db.prepare('SELECT status FROM solicitacoes WHERE id=?').get(id)).toEqual({ status: 'aguardando_portal' });
      expect(mocks.portal).not.toHaveBeenCalled();
    } finally {
      arm.fechar();
    }
  });
  it('mantém o último estado confirmado quando validação ou importação falha', async () => {
    const arm = await abrirArmazenamento();
    try {
      const id = criarSolicitacao(arm);
      mocks.portal.mockImplementation(async (_b, _p, progresso) => {
        progresso('aguardando', '');
        progresso('baixando', '');
        return gerarZipSintetico();
      });
      mocks.importar.mockRejectedValue(new Error('falha'));
      const consulta = new ImportacaoPortal(async () => browser());
      consulta.iniciar(arm, cfgTeste(), pedido, id, () => {});
      await vi.waitFor(() => expect(consulta.status?.ativo).toBe(false));
      expect(consulta.status?.fase).toBe('erro');
      expect(arm.db.prepare('SELECT status FROM solicitacoes WHERE id=?').get(id)).toEqual({ status: 'disponivel' });
    } finally {
      arm.fechar();
    }
  });
  it('trata falha assíncrona do callback e conserva identificação da importação', async () => {
    const arm = await abrirArmazenamento();
    try {
      const id = criarSolicitacao(arm);
      mocks.portal.mockResolvedValue(await gerarZipSintetico());
      mocks.importar.mockResolvedValue({
        importacaoId: 42,
        status: 'concluida',
        eventos: { conflitos: 0, novos: 1, repetidos: 0 },
        arquivos: { lidos: 1 },
      });
      const consulta = new ImportacaoPortal(async () => browser());
      consulta.iniciar(arm, cfgTeste(), pedido, id, async () => {
        throw new Error('falha');
      });
      await vi.waitFor(() => expect(consulta.status?.ativo).toBe(false));
      expect(consulta.status).toMatchObject({ fase: 'erro', importacaoId: 42 });
    } finally {
      arm.fechar();
    }
  });
  it('não marca como importada uma solicitação com conflito de conteúdo', async () => {
    const arm = await abrirArmazenamento();
    try {
      const id = criarSolicitacao(arm),
        cfg = cfgTeste();
      const { importarArquivo } = await vi.importActual<typeof import('../src/importacao/importador.js')>(
        '../src/importacao/importador.js',
      );
      const xml = String(gerarXmlIsolado().conteudo);
      await importarArquivo(arm, cfg, { nomeArquivo: 'original.xml', dados: Buffer.from(xml), origem: 'upload' });
      const alterado = xml.replace('SINTETICO-1.0', 'SINTETICO-2.0');
      expect(alterado).not.toBe(xml);
      const resultado = await importarArquivo(arm, cfg, {
        nomeArquivo: 'alterado.xml',
        dados: Buffer.from(alterado),
        origem: 'portal_esocial',
        solicitacaoId: id,
      });
      expect(resultado.eventos.conflitos).toBeGreaterThan(0);
      expect(arm.db.prepare('SELECT status FROM solicitacoes WHERE id=?').get(id)).toEqual({ status: 'aguardando_portal' });
    } finally {
      arm.fechar();
    }
  });
});
