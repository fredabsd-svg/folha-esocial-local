/**
 * Testes integrados das Fases 1, 2 e 3 (Arquitetura Unânime do Conselho):
 * - Fase 1: Drop Universal (FGTS Digital CSV + nrRecibo, DIRF.dec, CNAB 240, AFD 671, SEFIP.RE), Prova Real Δ, Watcher opt-in/UNC, Régua 35d
 * - Fase 2: QuotaGuard (Calendar Guard dias 1-7, cota 8/10), Espelho de Guias + dia útil anterior, Radar Diff + Briefing, Agente Assunção 6 etapas
 * - Fase 3: SERPRO Integra Contador (cofre DPAPI sem vazar segredos + Hard-Cap), Dataprev eConsignado (janela 21-25 + conferência 9253)
 */
import { describe, expect, it } from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { executarAssuncaoEmpresa, listarExecucoesWorkflow } from '../src/automacao/agente-assuncao.js';
import { extrairCpfsDeArquivo, validarCpfMod11 } from '../src/automacao/extrator-cpfs.js';
import { calcularProvaReal } from '../src/automacao/prova-real.js';
import { atualizarStatusAlerta, executarRadarDiff, gerarBriefingDiario, listarFeedRadar } from '../src/automacao/radar-diff.js';
import { calcularRegua35Dias, obterConfigWatcher, salvarConfigWatcher } from '../src/automacao/watcher-realtime.js';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import { TRABALHADORES_SINTETICOS } from '../src/demo/sinteticos.js';
import { calcularDataUtilAnterior, calcularEspelhoGuias } from '../src/dominio/guias.js';
import { conferirConsignadosComFolha, obterConfigDataprevPublica, salvarConfigDataprev, verificarJanelaConsignado } from '../src/integracoes/dataprev-consignado.js';
import { obterStatusCotaEsocial, verificarJanelaFechamentoEsocial } from '../src/integracoes/esocial-ws.js';
import { obterConfigSerproPublica, obterConsumoSerpro, removerConfigSerpro, salvarConfigSerpro } from '../src/integracoes/serpro-integra.js';
import { armComDemo, cfgTeste, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const H = { 'x-folha-local': '1', host: '127.0.0.1:5178' };

describe('Fase 1 — Drop Universal, Prova Real Δ e Watcher Tempo Real', () => {
  it('valida CPFs Módulo 11 e extrai CPFs + nrRecibos de CSV FGTS Digital, DIRF.dec, CNAB 240, AFD 671 e detecta SEFIP.RE', async () => {
    const cpf1 = TRABALHADORES_SINTETICOS[0].cpf;
    const cpf2 = TRABALHADORES_SINTETICOS[1].cpf;
    expect(validarCpfMod11(cpf1)).toBe(true);
    expect(validarCpfMod11('11111111111')).toBe(false);
    expect(validarCpfMod11('12345678900')).toBe(false);

    // 1. CSV FGTS Digital com nrRecibo
    const csvFgts = [
      'CPF;Nome Trabalhador;Matrícula;Categoria;Data Admissão;Base Remuneração Total;Valor FGTS na Guia;Origem',
      `${cpf1};Maria da Silva;MAT001;101;01/02/2023;3500,00;280,00;1.2.0000000000000001234`,
    ].join('\n');
    const rFgts = await extrairCpfsDeArquivo('relacao-fgts-digital.csv', Buffer.from(csvFgts, 'utf8'));
    expect(rFgts.formatoDetectado).toBe('fgts_digital_csv');
    expect(rFgts.cpfs.map((c) => c.cpf)).toContain(cpf1);
    expect(rFgts.nrRecibos).toContain('1.2.0000000000000001234');

    // 2. DIRF.dec
    const dirf = `DIRF|2026|2025|\nBPFDEC|${cpf2}|Joao Socio|\n`;
    const rDirf = await extrairCpfsDeArquivo('DIRF2026.dec', Buffer.from(dirf, 'utf8'));
    expect(rDirf.formatoDetectado).toBe('dirf_dec');
    expect(rDirf.cpfs[0].cpf).toBe(cpf2);

    // 3. CNAB 240 Header (tipo 0) + Segmento B (240 chars cada)
    const headerCnab = ('00100000' + ' '.repeat(9) + '2' + '98765432000198').padEnd(240, ' ');
    const segB =
      '0010001300001B   1' +
      cpf1.padStart(14, '0') +
      'MARIA DA SILVA'.padEnd(30, ' ') +
      ' '.repeat(240 - 62);
    const rCnab = await extrairCpfsDeArquivo('folha.rem', Buffer.from(`${headerCnab}\n${segB}\n`, 'utf8'));
    expect(rCnab.formatoDetectado).toBe('cnab240');
    expect(rCnab.cpfs.map((c) => c.cpf)).toContain(cpf1);

    // 4. AFD Portaria 671 Tipo 5
    const afd = `00000000152026-08-01T08:00:00-0300I0${cpf1}MARIA DA SILVA\n`;
    const rAfd = await extrairCpfsDeArquivo('AFD001.txt', Buffer.from(afd, 'utf8'));
    expect(rAfd.formatoDetectado).toBe('afd_671');
    expect(rAfd.cpfs.map((c) => c.cpf)).toContain(cpf1);

    // 5. SEFIP.RE (avisa que usa PIS, não CPF)
    const reg00 = '00' + ' '.repeat(358);
    const reg30 = '30' + ' '.repeat(30) + '12345678901' + ' '.repeat(10) + 'TRABALHADOR SEFIP'.padEnd(70, ' ') + ' '.repeat(237);
    const rSefip = await extrairCpfsDeArquivo('SEFIP.RE', Buffer.from(`${reg00}\n${reg30}\n`, 'utf8'));
    expect(rSefip.formatoDetectado).toBe('sefip_re');
    expect(rSefip.pisSefip?.length).toBeGreaterThanOrEqual(1);
    expect(rSefip.avisos.join(' ')).toMatch(/PIS/i);
  });

  it('calcula Prova Real Matemática Δ, Régua 35 dias e valida segurança do Watcher (opt-in e anti-UNC)', async () => {
    const { arm } = await armComDemo();
    try {
      const pr = calcularProvaReal(arm, EMPRESA, '2026-08', tab);
      expect(pr.trabalhadoresConhecidos).toBe(4);
      expect(pr.inss.somaS5001).toBeGreaterThan(0);
      expect(pr.fgts.somaS5003).toBeGreaterThan(0);

      const regua = calcularRegua35Dias(arm, EMPRESA, 6);
      expect(regua.blocos.length).toBeGreaterThan(0);

      // Watcher inicia desligado (opt-in LGPD) e rejeita UNC e arm.dir
      expect(obterConfigWatcher(arm).ativo).toBe(false);
      expect(() => salvarConfigWatcher(arm, { pastaExtra: '\\\\servidor\\compartilhado' })).toThrow(/UNC|rede/i);
      expect(() => salvarConfigWatcher(arm, { pastaExtra: arm.dir })).toThrow(/dados|interna/i);
    } finally {
      arm.fechar();
    }
  });
});

describe('Fase 2 — QuotaGuard, Espelho de Guias, Radar Diff e Agente Assunção', () => {
  it('aplica Calendar Guard dias 1-7 (403) e gerencia cota diária 8/10 no SQLite v4', async () => {
    const dia3 = verificarJanelaFechamentoEsocial(new Date('2026-08-03T15:00:00Z'));
    expect(dia3.bloqueado).toBe(true);
    expect(dia3.motivo).toContain('403');

    const dia12 = verificarJanelaFechamentoEsocial(new Date('2026-08-12T15:00:00Z'));
    expect(dia12.bloqueado).toBe(false);

    const { arm } = await armComDemo();
    try {
      const cota = obterStatusCotaEsocial(arm, EMPRESA, new Date('2026-08-12T15:00:00Z'));
      expect(cota.limiteDefensivo).toBe(8);
      expect(cota.limiteOficial).toBe(10);
      expect(cota.usadas).toBe(0);
      expect(cota.restantes).toBe(8);
    } finally {
      arm.fechar();
    }
  });

  it('calcula Espelho de Guias (DCTFWeb/FGTS Digital), antecipa vencimento em fim de semana, gera Radar Diff, Briefing e executa Agente 6 etapas', async () => {
    // 20/09/2026 é domingo → antecipa para sexta 18/09/2026
    expect(calcularDataUtilAnterior(2026, 9, 20)).toBe('2026-09-18');

    const { arm } = await armComDemo();
    try {
      const espelho = calcularEspelhoGuias(arm, EMPRESA, '2026-08', tab);
      expect(espelho.dctfweb.somaS5001).toBeGreaterThan(0);
      expect(espelho.fgtsDigital.somaS5003).toBeGreaterThan(0);
      expect(espelho.fgtsDigital.desligamentosComMulta).toBeGreaterThanOrEqual(1);
      expect(espelho.avisoLegal).toMatch(/não transmite|conferência/i);

      const diff = executarRadarDiff(arm, EMPRESA, null, tab);
      expect(diff.novosAlertas).toBeGreaterThan(0);
      const feed = listarFeedRadar(arm, { empresa: EMPRESA });
      expect(feed.itens.length).toBeGreaterThan(0);
      expect(atualizarStatusAlerta(arm, feed.itens[0].id, 'visto')).toBe(true);

      const briefing = await gerarBriefingDiario(arm, tab, { forcar: true, usarIa: false });
      expect(briefing.usouIa).toBe(false);
      expect(briefing.estatisticas.empresas).toBeGreaterThanOrEqual(1);

      const wf = await executarAssuncaoEmpresa(arm, tab, {
        empresa: EMPRESA,
        sincronizarA1: false,
        gerarResumoIa: false,
      });
      expect(wf.status).toBe('concluido');
      expect(wf.etapas.length).toBe(6);
      expect(wf.resultado?.kitRelatorioId).toBeGreaterThan(0);
      expect(wf.resultado?.mensagemCobranca.length).toBeGreaterThan(20);
      expect(listarExecucoesWorkflow(arm, EMPRESA).length).toBe(1);
    } finally {
      arm.fechar();
    }
  });
});

describe('Fase 3 — SERPRO Integra Contador, Dataprev eConsignado e Rotas HTTP', () => {
  it('protege credenciais SERPRO/Dataprev no cofre DPAPI sem vazar segredos e confere consignado 9253 offline', async () => {
    const cfg = { ...cfgTeste(), porta: 5178 };
    const estado = await criarEstado(cfg);
    const app = await criarApp(estado);
    try {
      // SERPRO DPAPI Vault
      const pubSerpro = await salvarConfigSerpro(estado.arm, {
        ambiente: 'trial',
        contratanteCnpj: '98765432000198',
        consumerKey: 'ck_super_secreta_123456',
        consumerSecret: 'cs_super_secreta_999999',
        tetoMensalRequisicoes: 150,
      });
      expect(pubSerpro.configurado).toBe(true);
      expect(JSON.stringify(pubSerpro)).not.toContain('cs_super_secreta_999999');
      expect(JSON.stringify(pubSerpro)).not.toContain('ck_super_secreta_123456');

      const consumo = obterConsumoSerpro(estado.arm);
      expect(consumo.tetoMensal).toBe(150);
      expect(consumo.restantes).toBe(150);

      await removerConfigSerpro(estado.arm);
      expect((await obterConfigSerproPublica(estado.arm)).configurado).toBe(false);

      // Dataprev eConsignado
      const j22 = verificarJanelaConsignado(new Date('2026-08-22T15:00:00Z'));
      expect(j22.naJanelaOficial).toBe(true);
      const j10 = verificarJanelaConsignado(new Date('2026-08-10T15:00:00Z'));
      expect(j10.naJanelaOficial).toBe(false);

      const pubDtp = await salvarConfigDataprev(estado.arm, {
        baseUrl: 'https://apigateway.conectagov.estaleiro.serpro.gov.br',
        clientId: 'cli_123456',
        clientSecret: 'sec_999999',
        cnpjProcurador: '98765432000198',
      });
      expect(pubDtp.configurado).toBe(true);
      expect(JSON.stringify(pubDtp)).not.toContain('sec_999999');
      expect((await obterConfigDataprevPublica(estado.arm)).temCredenciais).toBe(true);

      // Rotas HTTP das Fases 1-3
      await app.inject({ method: 'POST', url: '/api/demonstracao', headers: H });
      const conf = conferirConsignadosComFolha(estado.arm, EMPRESA, '2026-08', [
        { cpf: TRABALHADORES_SINTETICOS[0].cpf, contrato: 'CTR-1', valorParcela: 150 },
      ]);
      expect(conf.itens.length).toBe(1);
      expect(conf.itens[0].status).toBe('faltando_desconto');

      for (const url of [
        '/api/automacao/watcher',
        `/api/automacao/regua-35d?empresa=${EMPRESA}`,
        `/api/automacao/prova-real?empresa=${EMPRESA}&competencia=2026-08`,
        `/api/guias/espelho?empresa=${EMPRESA}&competencia=2026-08`,
        `/api/radar/feed?empresa=${EMPRESA}`,
        '/api/radar/briefing',
        `/api/integracoes/esocial/cota?empresa=${EMPRESA}`,
        '/api/integracoes/serpro/config',
        '/api/integracoes/dataprev/config',
      ]) {
        const res = await app.inject({ method: 'GET', url, headers: H });
        expect(res.statusCode, `GET ${url}`).toBe(200);
      }
    } finally {
      await app.close();
      estado.arm.fechar();
    }
  });
});
