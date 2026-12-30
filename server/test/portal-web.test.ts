import { describe, it, expect } from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { classificarLinhas, perfilCorreto, portalOficial, validarDatas } from '../src/automacao/portal-web.js';
import { validarPacote } from '../src/automacao/importacao-portal.js';
import { gerarXmlIsolado, gerarZipSintetico, zipar } from '../src/demo/sinteticos.js';
import { EMPRESA, cfgTeste } from './apoio.js';

const pedido = {
  empresa: EMPRESA,
  documento: '98765432000198',
  inicio: '2026-06-01',
  fim: '2026-06-30',
  somenteConsulta: false,
};
const tipo = 'Todos os eventos entregues em um determinado período';
const linha = [
  '100',
  'Fulano',
  tipo,
  'Data Inicial: 01/06/2026 Data Final: 30/06/2026',
  'Disponível para Baixar',
  '01/07/2026',
  '',
];
describe('eSocial Download após autenticação manual', () => {
  it('restringe a automação ao portal de produção', () => {
    expect(portalOficial('https://www.esocial.gov.br/portal')).toBe(true);
    for (const url of [
      'https://login.esocial.gov.br',
      'https://sso.acesso.gov.br',
      'https://www.esocial.gov.br.exemplo.com',
      'http://www.esocial.gov.br',
      'https://www.esocial.gov.br:8080',
    ])
      expect(portalOficial(url)).toBe(false);
  });
  it('separa o empregador do CPF do procurador e rejeita contextos ambíguos', () => {
    const cab = 'Usuário: 123.456.789-00 Empregador: 98.765.432/0001-98 TESTE';
    expect(perfilCorreto(cab, pedido.documento)).toBe(true);
    expect(perfilCorreto(cab, '98765432')).toBe(true);
    expect(perfilCorreto(cab, '12345678900')).toBe(false);
    expect(perfilCorreto('Empregador: 123.456.789-00', '12345678900')).toBe(true);
    expect(perfilCorreto('Usuário: 123.456.789-00', '12345678900')).toBe(false);
    expect(perfilCorreto('Procurador: 98.765.432/0001-98', pedido.documento)).toBe(false);
    expect(perfilCorreto('Empregador\nTeste 98.765.432/0001-98', pedido.documento)).toBe(true);
    expect(perfilCorreto(cab + ' 11.111.111/0001-11', pedido.documento)).toBe(false);
  });
  it('considera dias inclusivos, data válida e a virada de dia de Brasília', () => {
    const hoje = Date.parse('2026-07-07T02:00:00Z');
    validarDatas('2026-01-01', '2026-07-04', hoje);
    for (const [a, b] of [
      ['2026-01-01', '2026-07-05'],
      ['2026-07-01', '2026-07-05'],
      ['2026-02-30', '2026-03-01'],
      ['2026-01-02', '2026-01-01'],
      ['2025-01-01', '2026-02-01'],
    ])
      expect(() => validarDatas(a, b, hoje)).toThrow();
  });
  it('distingue filtro, datas da entrega, processamento e duplicidade', () => {
    const outro = [...linha];
    outro[2] = 'Todos os eventos de um determinado trabalhador';
    expect(classificarLinhas([outro], pedido)).toBeNull();
    expect(classificarLinhas([outro, linha], pedido)).toEqual({ i: 1, disponivel: true });
    const espera = [...linha];
    espera[4] = 'Solicitado';
    expect(classificarLinhas([espera], pedido)?.disponivel).toBe(false);
    expect(() => classificarLinhas([linha, linha], pedido)).toThrow();
    // Outro período: pronto para baixar não impede novo pedido; em andamento ou ilegível impede.
    const mes = [...linha];
    mes[3] = '01/01/2026 30/01/2026';
    expect(classificarLinhas([mes], pedido)).toBeNull();
    expect(classificarLinhas([mes, linha], pedido)).toEqual({ i: 1, disponivel: true });
    for (const situacao of ['Solicitado', 'Em processamento', 'Processando', 'Situação nova']) {
      const andamento = [...mes];
      andamento[4] = situacao;
      expect(() => classificarLinhas([andamento], pedido)).toThrow(/outro período/);
    }
    const semDatas = [...linha];
    semDatas[3] = 'Janeiro de 2026';
    expect(() => classificarLinhas([semDatas], pedido)).toThrow(/outro período/);
  });
  it('verifica todo o ZIP antes de importar qualquer evento', async () => {
    const sinal = new AbortController().signal;
    const cfg = cfgTeste();
    await validarPacote(await gerarZipSintetico(), cfg, EMPRESA, sinal);
    const ev = gerarXmlIsolado();
    const misto = await zipar([ev, { nome: 'outra.xml', conteudo: String(ev.conteudo).replaceAll('98765432', '11111111') }]);
    await expect(validarPacote(misto, cfg, EMPRESA, sinal)).rejects.toThrow(/outra empresa/);
    await expect(validarPacote(Buffer.from('<html>login</html>'), cfg, EMPRESA, sinal)).rejects.toThrow(/ZIP/);
  });
  it('barra solicitações inválidas antes de iniciar o navegador', async () => {
    const estado = await criarEstado({ ...cfgTeste(), porta: 5178 });
    const app = await criarApp(estado);
    const headers = { host: '127.0.0.1:5178', 'x-folha-local': '1' };
    try {
      await app.inject({ method: 'POST', url: '/api/empresas', headers, payload: { documento: pedido.documento } });
      const base = {
        automatico: true,
        empresa: EMPRESA,
        documentoConfirmado: pedido.documento,
        perfil: 'Titular',
        confirmado: true,
        tipoSolicitacao: 'Todos os eventos entregues no período',
        periodoInicio: pedido.inicio,
        periodoFim: pedido.fim,
      };
      for (const campos of [
        { confirmado: false },
        { tipoSolicitacao: 'Tabela de rubricas' },
        { documentoConfirmado: '98765432000298' },
        { periodoInicio: '' },
        { periodoFim: '2099-01-01' },
      ]) {
        const r = await app.inject({ method: 'POST', url: '/api/solicitacoes', headers, payload: { ...base, ...campos } });
        expect(r.statusCode).toBe(400);
      }
      const r = await app.inject({ method: 'GET', url: '/api/portal/automatico', headers });
      expect(r.json()).toEqual({ consulta: null });
      expect(estado.arm.db.prepare('SELECT * FROM solicitacoes').all()).toHaveLength(0);
    } finally {
      await app.close();
      estado.arm.fechar();
    }
  });
});
