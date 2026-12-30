import { afterEach, describe, expect, it, vi } from 'vitest';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import { gerarArquivosSinteticos, TRABALHADORES_SINTETICOS } from '../src/demo/sinteticos.js';
import { importarArquivo } from '../src/importacao/importador.js';
import { salvarIaCofre, type ConfigIaCofre } from '../src/integracoes/cofre.js';
import { normalizarCompetencia } from '../src/integracoes/copiloto-competencia.js';
import { montarContexto } from '../src/integracoes/copiloto-contexto.js';
import { auditarRubricasS1010, conversarComCopiloto, ferramentasPadrao, mascararPii } from '../src/integracoes/copiloto-dp.js';
import { limitarResultado, montarRegistro } from '../src/integracoes/copiloto-ferramentas.js';
import { compactarHistorico } from '../src/integracoes/copiloto-historico.js';
import { criarDesmascaradorStream, criarPrivacidade } from '../src/integracoes/copiloto-privacidade.js';
import { verificarResposta } from '../src/integracoes/copiloto-verificacao.js';
import { abrirArmazenamento, armComDemo, cfgTeste, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const conector: ConfigIaCofre = {
  baseUrl: 'https://exemplo.test/v1',
  presetId: 'custom',
  modelo: 'auditor',
  chaveApi: 'teste-ficticio',
  provedor: 'openai_compat',
  mascararPii: true,
  temperatura: 0.2,
  maxTokens: 512,
  atualizadoEm: '2026-12-30T00:00:00Z',
};
const resposta = (content: string) => Response.json({ choices: [{ message: { content } }] });
const chamadaDe = (name: string, args: object) =>
  Response.json({ choices: [{ message: { tool_calls: [{ id: 'a1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });

afterEach(() => vi.unstubAllGlobals());

describe('Competência escrita de várias formas', () => {
  it('entende os formatos comuns e não inventa quando não entende', () => {
    for (const t of ['2026-08', '08/2026', '8/2026', 'agosto de 2026', 'Agosto/2026', 'ago/26', '202608', '2026/08']) {
      expect(normalizarCompetencia(t)).toBe('2026-08');
    }
    expect(normalizarCompetencia('março de 2026')).toBe('2026-03');
    expect(normalizarCompetencia('agosto', ['2025-08', '2026-08', '2026-09'])).toBe('2026-08');
    expect(normalizarCompetencia('13º 2026')).toBe('2026');
    expect(normalizarCompetencia('mês passado')).toBe('mês passado');
  });
});

describe('Conferência dos números da resposta', () => {
  const dados = [{ totais: { proventos: 18222.23, descontos: 1626.52, trabalhadores: 4 }, nota: 'Δ INSS R$ 12,00' }];
  it('aceita o que veio das consultas e acusa soma ou diferença feita pelo modelo', () => {
    expect(verificarResposta('Proventos R$ 18.222,23 [CALC] e descontos 1626.52 de 4 trabalhadores; INSS R$ 12.', dados, '')).toEqual({
      status: 'verificado',
      valoresConferidos: 4,
      valoresNaoEncontrados: [],
    });
    const calculado = verificarResposta('A diferença é R$ 16.595,71.', dados, '');
    expect(calculado.status).toBe('atencao');
    expect(calculado.valoresNaoEncontrados).toEqual(['R$ 16.595,71']);
    expect(verificarResposta('Há 7 divergências.', dados, '').status).toBe('atencao');
  });
  it('não confunde datas, códigos, leis, percentuais e itens de lista com valores', () => {
    const r = verificarResposta(
      '1. Em 08/2026 (20/09/2026) envie o S-1210.\n2. Rubrica 1017, natureza 9201, leiaute S-1.3, Lei 8.212/1991, alíquota de 7,50% e item 15.2.1.',
      [],
      '',
    );
    expect(r).toEqual({ status: 'sem_valores', valoresConferidos: 0, valoresNaoEncontrados: [] });
  });
});

describe('Privacidade', () => {
  it('respeita a fronteira de palavra e mascara CPF com espaços e razão social', () => {
    const saida = mascararPii({
      empresa: { nome: 'Padaria Exemplo Ltda' },
      trabalhadores: [{ cpf: '12345678901', nome: 'Ana' }],
      obs: 'SEMANA de banana: Ana, CPF 123 456 789 01, da Padaria Exemplo Ltda',
    }) as { obs: string; empresa: { nome: string } };
    expect(saida.obs).toBe('SEMANA de banana: Trabalhador #1, CPF ***.456.789-**, da Razão Social #1');
    expect(saida.empresa.nome).toBe('Razão Social #1');
  });

  it('reconhece primeiro nome, falta de acento e matrícula, e desfaz só na tela', async () => {
    const { arm } = await armComDemo();
    try {
      const p = criarPrivacidade(arm, tab, EMPRESA, true);
      const t = TRABALHADORES_SINTETICOS[2]!;
      const semAcento = p.mascararTexto(`e o trabalhador sintetico tres, matrícula ${t.mat}?`);
      expect(semAcento).not.toContain(t.mat);
      expect(semAcento).toMatch(/Trabalhador #\d/);
      const nomeReal = p.desmascarar(/Trabalhador #\d/.exec(semAcento)![0]);
      expect(nomeReal).toBe(t.nome);
      expect(p.mascararTexto(`Qual o salário do ${t.nome}?`)).not.toContain('Três');
    } finally {
      arm.fechar();
    }
  });

  it('remonta o apelido partido entre dois pedaços do streaming', () => {
    const fluxo = criarDesmascaradorStream((s) => s.replace(/Trabalhador #12/g, 'Maria').replace(/Trabalhador #1(?!\d)/g, 'João'));
    const saida = ['Olá Traba', 'lhador #', '1', '2 e Trabalhador #1', ' ok **'].map((d) => fluxo.empurrar(d)).join('') + fluxo.finalizar();
    expect(saida).toBe('Olá Maria e João ok **');
  });
});

describe('Conversa com provedor simulado', () => {
  it('não devolve o nome real ao provedor, nem pelo histórico, e mostra o nome na tela', async () => {
    const { arm } = await armComDemo();
    try {
      await salvarIaCofre(arm, conector);
      const t = TRABALHADORES_SINTETICOS[0]!;
      const mock = vi
        .fn()
        .mockResolvedValueOnce(chamadaDe('consultar_trabalhador', { busca: 'Trabalhador #2' }))
        .mockImplementation(async () => resposta('Veja Trabalhador #2.'));
      vi.stubGlobal('fetch', mock);
      const r = await conversarComCopiloto(arm, tab, {
        empresa: EMPRESA,
        competencia: '08/2026',
        mensagens: [
          { role: 'user', content: `Fale de ${t.nome}` },
          { role: 'assistant', content: `${t.nome} (CPF ${t.cpf}) está ativo.` },
          { role: 'user', content: 'E o líquido dele?' },
        ],
      });
      const enviado = mock.mock.calls.map((c) => String(c[1].body)).join('\n');
      for (const real of TRABALHADORES_SINTETICOS) {
        expect(enviado).not.toContain(real.nome);
        expect(enviado).not.toContain(real.cpf);
      }
      expect(enviado).toContain('contexto_do_sistema');
      expect(r.resposta).toMatch(/Sintétic/);
      expect(r.resposta).not.toContain('Trabalhador #');
    } finally {
      arm.fechar();
    }
  });

  it('pede uma correção quando há valor sem fonte e marca atenção se persistir', async () => {
    const { arm } = await armComDemo();
    try {
      await salvarIaCofre(arm, conector);
      const mock = vi.fn().mockImplementation(async () => resposta('O total é R$ 999.999,99.'));
      vi.stubGlobal('fetch', mock);
      const r = await conversarComCopiloto(arm, tab, { empresa: EMPRESA, mensagens: [{ role: 'user', content: 'Total?' }] });
      expect(mock).toHaveBeenCalledTimes(2);
      expect(String(mock.mock.calls[1]![1].body)).toContain('Conferência automática');
      expect(r.verificacao).toEqual({ status: 'atencao', valoresConferidos: 0, valoresNaoEncontrados: ['R$ 999.999,99'] });
    } finally {
      arm.fechar();
    }
  });
});

describe('Ferramentas e contexto', () => {
  it('não oferece proposta de código e traz o retrato curto com selos', async () => {
    expect(ferramentasPadrao().map((f) => f.nome)).not.toContain('propor_melhoria_sistema');
    const { arm } = await armComDemo();
    try {
      const c = montarContexto(arm, tab, EMPRESA, '2026-08', new Date('2026-12-30T12:00:00Z'));
      expect(c.length).toBeLessThanOrEqual(2500);
      expect(c).toContain('R$ 18.222,23 [CALC]');
      expect(c).toContain('Trabalhadores na folha: 4.');
      const ctx = { arm, tab, empresa: EMPRESA, competencia: '2026-08', mascararPii: true };
      const registro = montarRegistro();
      const r = (await registro.get('consultar_folha_competencia')!.executar({ pagina: 9, filtro: 'm00' }, ctx)).dados as {
        lista: { total: number; totalPaginas: number };
      };
      expect(r.lista).toMatchObject({ total: 4, totalPaginas: 1 });
    } finally {
      arm.fechar();
    }
  });
  it('avisa o total quando precisa cortar um resultado grande', () => {
    const r = limitarResultado({ itens: Array.from({ length: 400 }, (_, i) => ({ i, texto: 'x'.repeat(200) })) }) as {
      itens: unknown[];
      cortePorTamanho: string[];
    };
    expect(r.itens.length).toBeLessThan(400);
    expect(r.cortePorTamanho[0]).toContain('400 itens no total');
  });
  it('encurta respostas antigas sem tocar na última troca', () => {
    const longa = 'Conclusão.\n' + 'detalhe\n'.repeat(500) + 'Próximo passo: conferir.';
    const h = compactarHistorico(
      Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: i % 2 ? longa : `p${i}` })).slice(0, 29),
    );
    expect(h[0]!.role).toBe('user');
    expect(h.at(-1)!.content).toBe('p28');
    expect(h.at(-2)!.content).toBe(longa);
    expect(h[1]!.content.length).toBeLessThan(800);
    expect(h[1]!.content).toContain('Próximo passo');
  });
});

describe('Auditoria S-1010 sem alerta falso', () => {
  it('não acusa direito de arena, complemento de salário-família, devolução de INSS nem IRRF sobre PLR, e lê "9" como "09"', async () => {
    const modelo = gerarArquivosSinteticos().find((a) => a.nome.includes('evtTabRubrica'))!;
    const arm = await abrirArmazenamento();
    const cfg = cfgTeste();
    try {
      const casos = [
        ['ARENA', '1005', '1', '00', '11', '00'],
        ['SFCOMP', '1009', '1', '00', '11', '00'],
        ['DEVINSS', '9201', '1', '31', '41', '00'],
        ['IRPLR', '9203', '2', '00', '34', '00'],
        ['ISENTA', '1000', '1', '11', '9', '11'],
        ['SEMCP', '1205', '1', '00', '11', '00'],
      ];
      for (const [i, [cod, nat, tp, cp, ir, fgts]] of casos.entries()) {
        let xml = String(modelo.conteudo);
        for (const [tag, v] of Object.entries({ codRubr: cod, natRubr: nat, tpRubr: tp, codIncCP: cp, codIncIRRF: ir, codIncFGTS: fgts })) {
          xml = xml.replace(new RegExp(`<${tag}>[^<]*</${tag}>`), `<${tag}>${v}</${tag}>`);
        }
        xml = xml.replace(/Id="(ID\d+)\d{2}"/g, `Id="$1${80 + i}"`).replace(/(<nrRecibo>[\d.]+)\d{2}</g, `$1${80 + i}<`);
        await importarArquivo(arm, cfg, { nomeArquivo: `${cod}.xml`, dados: Buffer.from(xml), origem: 'upload' });
      }
      const aud = auditarRubricasS1010(arm, EMPRESA);
      expect(aud.totalS1010).toBe(6);
      expect([...new Set(aud.alertas.map((a) => a.codRubr))].sort()).toEqual(['ISENTA', 'SEMCP']);
    } finally {
      arm.fechar();
    }
  });
});
