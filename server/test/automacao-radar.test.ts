import { describe, expect, it, vi } from 'vitest';
import { executarAssuncaoEmpresa, listarExecucoesWorkflow } from '../src/automacao/agente-assuncao.js';
import {
  atualizarStatusAlerta,
  executarRadarDiff,
  gerarBriefingDiario,
  listarFeedRadar,
  textoIaFielAosDados,
} from '../src/automacao/radar-diff.js';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import { importarArquivo } from '../src/importacao/importador.js';
import { LIMITES_XML_PADRAO } from '../src/xml/arvore.js';
import { LIMITES_ZIP_PADRAO } from '../src/xml/zip.js';
import { armComDemo, EMPRESA } from './apoio.js';

// Sem rede: o serviço do eSocial é substituído para conferir o que o agente faz com a resposta.
const ws = vi.hoisted(() => ({ consultas: 0, ok: false, restantes: 8 }));
vi.mock('../src/integracoes/cofre.js', async (original) => ({
  ...(await original<typeof import('../src/integracoes/cofre.js')>()),
  lerCertificadoCofre: async () => ({ apelido: 'teste', titular: 'Teste', validoAte: '2999-01-01' }),
}));
vi.mock('../src/integracoes/esocial-ws.js', async (original) => ({
  ...(await original<typeof import('../src/integracoes/esocial-ws.js')>()),
  verificarJanelaFechamentoEsocial: () => ({ bloqueado: false, diaBrt: 15 }),
  obterStatusCotaEsocial: () => ({ usadas: 8 - ws.restantes, limiteDefensivo: 8, restantes: ws.restantes }),
  sincronizarEmpresaEsocial: async () => {
    ws.consultas++;
    // Depois da consulta da empresa, a cota do dia acaba.
    if (ws.ok) ws.restantes = 0;
    return {
      ok: ws.ok,
      ambiente: 'producao',
      modo: 'empresa_nova',
      consultados: 3,
      jaExistentes: 0,
      baixados: 0,
      novosImportados: 0,
      etapas: [],
      erros: ws.ok ? [] : ['consulta recusada'],
    };
  },
}));

const tab = new Tabelas(TABELAS_PADRAO);

function situacao(arm: Armazenamento, tipo: string, valor: string) {
  arm.db.prepare('UPDATE eventos SET situacao = ? WHERE emp_chave = ? AND tipo = ?').run(valor, EMPRESA, tipo);
}

const alertas = (arm: Armazenamento, tipo: string) =>
  listarFeedRadar(arm, { empresa: EMPRESA, limite: 500 }).itens.filter((a) => a.tipo === tipo);

describe('Avisos e prazos', () => {
  it('transferência não gera prazo de rescisão e o aviso antigo é encerrado', async () => {
    const { arm } = await armComDemo();
    try {
      executarRadarDiff(arm, EMPRESA);
      expect(alertas(arm, 'rescisao_prazo').map((a) => a.status)).toContain('novo');

      const linhas = arm.db
        .prepare("SELECT id, arvore_json FROM eventos WHERE emp_chave = ? AND tipo = 'S-2299'")
        .all(EMPRESA) as Array<{ id: number; arvore_json: string }>;
      for (const l of linhas) {
        const trocado = l.arvore_json.replace(/("n":"mtvDeslig"[^}]*?"t":")\d+/, '$111');
        expect(trocado).not.toBe(l.arvore_json);
        arm.db.prepare('UPDATE eventos SET arvore_json = ? WHERE id = ?').run(trocado, l.id);
      }
      executarRadarDiff(arm, EMPRESA);
      expect(alertas(arm, 'rescisao_prazo').map((a) => a.status)).toEqual(['resolvido']);
    } finally {
      arm.fechar();
    }
  });

  it('o título do prazo é calculado no dia da leitura', async () => {
    const { arm } = await armComDemo();
    try {
      executarRadarDiff(arm, EMPRESA);
      arm.db.prepare("UPDATE radar_alertas SET titulo = 'vence em 5 dia(s)', prazo_em = '2020-01-10' WHERE tipo = 'rescisao_prazo'").run();
      expect(alertas(arm, 'rescisao_prazo')[0].titulo).toMatch(/Pagamento de rescisão: venceu há \d+ dia/);
    } finally {
      arm.fechar();
    }
  });

  it('totalizador que chega depois não é tratado como alteração de zero para o valor', async () => {
    const { arm } = await armComDemo();
    try {
      const importar = (evt: string, id: string, corpo: string) =>
        importarArquivo(
          arm,
          { limitesXml: LIMITES_XML_PADRAO, limitesZip: LIMITES_ZIP_PADRAO },
          {
            nomeArquivo: `${evt}.xml`,
            origem: 'upload',
            dados: Buffer.from(
              `<eSocial xmlns="http://www.esocial.gov.br/schema/evt/${evt}/v_S_01_03_00"><${evt} Id="${id}">` +
                '<ideEvento><perApur>2026-08</perApur></ideEvento>' +
                `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>98765432</nrInsc></ideEmpregador>${corpo}</${evt}></eSocial>`,
            ),
          },
        );
      // O primeiro retrato tem só o consolidado do INSS.
      await importar('evtCS', 'ID1987654320000002026090100000000001', '<infoCS><infoCRContrib><tpCR>108201</tpCR><vrCR>100.00</vrCR></infoCRContrib></infoCS>');
      executarRadarDiff(arm, EMPRESA);
      const r = await importar(
        'evtFGTS',
        'ID1987654320000002026090100000000002',
        '<infoFGTS><indExistInfo>1</indExistInfo><infoBaseFGTS><basePerApur><tpValor>11</tpValor>' +
          '<baseFGTS>1000.00</baseFGTS><vrFGTS>80.00</vrFGTS></basePerApur></infoBaseFGTS></infoFGTS>',
      );
      expect(r.porTipo['S-5013']).toBe(1);
      executarRadarDiff(arm, EMPRESA);
      expect(alertas(arm, 'guia_alterada')).toEqual([]);
    } finally {
      arm.fechar();
    }
  });

  it('o resumo do dia reflete avisos resolvidos depois de gerado', async () => {
    const { arm } = await armComDemo();
    try {
      executarRadarDiff(arm, EMPRESA);
      const antes = await gerarBriefingDiario(arm, tab);
      expect(antes.estatisticas.alertasNovos).toBeGreaterThan(0);
      for (const a of listarFeedRadar(arm, { status: 'novo', limite: 500 }).itens) atualizarStatusAlerta(arm, a.id, 'resolvido');
      const depois = await gerarBriefingDiario(arm, tab);
      expect(depois.estatisticas.alertasNovos).toBe(0);
    } finally {
      arm.fechar();
    }
  });

  it('recusa texto de IA com valor ou data que não estava nos dados', () => {
    const dados = JSON.stringify({ fgts: 'R$ 1.234,56', prazo: '20/01/2027' });
    expect(textoIaFielAosDados('FGTS de R$ 1.234,56 até 20/01/2027.', dados)).toBe(true);
    expect(textoIaFielAosDados('FGTS de R$ 9.999,00.', dados)).toBe(false);
    expect(textoIaFielAosDados('Vence em 07/01/2027.', dados)).toBe(false);
  });
});

describe('Receber empresa nova', () => {
  it('arquivo com erro e busca recusada não aparecem como etapas concluídas, sem contar cota por fora', async () => {
    const { arm } = await armComDemo();
    try {
      const wf = await executarAssuncaoEmpresa(arm, tab, {
        empresa: EMPRESA,
        arquivos: [{ nome: 'quebrado.xml', dados: Buffer.from('<eSocial><aberto>') }],
        sincronizarA1: true,
      });
      const etapa = (id: string) => wf.etapas.find((e) => e.id === id)!;
      expect(etapa('ingestao_cpfs').status).toBe('aviso');
      expect(etapa('sincronizacao_a1').status).toBe('aviso');
      expect(etapa('sincronizacao_a1').detalhe).toContain('consulta recusada');
      // Após a recusa não insiste trabalhador por trabalhador.
      expect(ws.consultas).toBe(1);
      // A cota é contada pelo serviço do eSocial; o agente não soma de novo.
      const cota = arm.db.prepare('SELECT COUNT(*) AS n FROM ws_cota_diaria').get() as { n: number };
      expect(cota.n).toBe(0);
      expect(wf.resultado?.mensagemCobranca).not.toContain('nota');
    } finally {
      arm.fechar();
    }
  });

  it('sem cota, para de consultar e diz quantos trabalhadores ficaram de fora', async () => {
    const { arm } = await armComDemo();
    Object.assign(ws, { consultas: 0, ok: true, restantes: 8 });
    try {
      const wf = await executarAssuncaoEmpresa(arm, tab, {
        empresa: EMPRESA,
        cpfsManuais: ['52998224725', '11144477735'],
        sincronizarA1: true,
      });
      const etapa = wf.etapas.find((e) => e.id === 'sincronizacao_a1')!;
      expect(ws.consultas).toBe(1);
      expect(etapa.status).toBe('aviso');
      expect(etapa.detalhe).toContain('2 trabalhador(es) ficaram para outro dia');
    } finally {
      Object.assign(ws, { ok: false, restantes: 8 });
      arm.fechar();
    }
  });

  it('execução interrompida pelo fechamento do programa não fica "em andamento" para sempre', async () => {
    const { arm } = await armComDemo();
    try {
      arm.db
        .prepare(
          `INSERT INTO workflow_execucoes (tipo, emp_chave, status, etapa_atual, progresso, etapas_json, iniciado_em)
           VALUES ('assuncao_empresa', ?, 'em_andamento', 'kit_zip', 64, ?, '2026-01-01T00:00:00Z')`,
        )
        .run(EMPRESA, JSON.stringify([{ id: 'kit_zip', titulo: 'x', status: 'em_andamento', detalhe: '' }]));
      const [ex] = listarExecucoesWorkflow(arm, EMPRESA);
      expect(ex.status).toBe('erro');
      expect(ex.etapas[0].status).toBe('erro');
    } finally {
      arm.fechar();
    }
  });
});
