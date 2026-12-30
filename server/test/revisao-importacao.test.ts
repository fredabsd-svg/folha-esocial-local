/** Revisão de segurança, importação, backup e relatórios: cada caso reproduz um defeito corrigido. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import yazl from 'yazl';
import { criarApp, criarEstado } from '../src/app.js';
import { textoParaPdf } from '../src/exportacao/pdf.js';
import { excluirImportacao, importarArquivo } from '../src/importacao/importador.js';
import { gerarBackup, restaurarBackup } from '../src/servicos/backup.js';
import { gerarDocumento } from '../src/servicos/relatorios.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import type { Documento, Val } from '../src/compartilhado/tipos.js';
import { descrever, INC_IRRF, MTV_DESLIG, NAT_RUBR } from '../src/esocial/catalogo.js';
import { abrirArmazenamento, armComDemo, cfgTeste, dirTemporario, EMPRESA } from './apoio.js';

const EMP = '1:11223344';
let seq = 0;
const id = (dh = '20260801120000') => `ID111223344000000${dh}${String(++seq).padStart(5, '0')}`;
const xml = (tag: string, corpo: string, eid = id()) =>
  `<eSocial xmlns="http://www.esocial.gov.br/schema/evt/${tag}/v_S_01_03_00"><${tag} Id="${eid}">` +
  `<ideEvento><indRetif>1</indRetif><tpAmb>1</tpAmb></ideEvento><ideEmpregador><tpInsc>1</tpInsc><nrInsc>11223344</nrInsc></ideEmpregador>` +
  `${corpo}</${tag}></eSocial>`;
const comIde = (x: string, extra: string) => x.replace('<indRetif>1</indRetif>', extra);
const retorno = (eid: string, nr: string) =>
  `<eSocial xmlns="http://www.esocial.gov.br/schema/lote/eventos/envio/retornoProcessamento/v1_3_0"><evento Id="${eid}">` +
  `<retornoEvento><processamento><cdResposta>201</cdResposta><dhProcessamento>2026-08-02T10:00:00</dhProcessamento></processamento>` +
  `<recibo><nrRecibo>${nr}</nrRecibo></recibo></retornoEvento></evento></eSocial>`;

const rubrica = (cod: string, tp: string) =>
  xml('evtTabRubrica', `<infoRubrica><inclusao><ideRubrica><codRubr>${cod}</codRubr><ideTabRubr>T</ideTabRubr><iniValid>2026-01</iniValid></ideRubrica>` +
    `<dadosRubrica><dscRubr>Rubrica ${cod}</dscRubr><natRubr>1000</natRubr><tpRubr>${tp}</tpRubr><codIncCP>00</codIncCP><codIncIRRF>9</codIncIRRF><codIncFGTS>00</codIncFGTS></dadosRubrica></inclusao></infoRubrica>`);
const admissao = (mat: string, cargo: string) =>
  xml('evtAdmissao', `<trabalhador><cpfTrab>11111111111</cpfTrab><nmTrab>Pessoa Teste</nmTrab></trabalhador><vinculo><matricula>${mat}</matricula>` +
    `<infoRegimeTrab><infoCeletista><dtAdm>2025-01-02</dtAdm></infoCeletista></infoRegimeTrab><infoContrato><nmCargo>${cargo}</nmCargo><codCateg>101</codCateg>` +
    `<remuneracao><vrSalFx>1000.00</vrSalFx><undSalFixo>5</undSalFixo></remuneracao></infoContrato></vinculo>`);
const dm = (ide: string, mat: string) =>
  `<dmDev><ideDmDev>${ide}</ideDmDev><codCateg>101</codCateg><infoPerApur><ideEstabLot><codLotacao>L</codLotacao><remunPerApur><matricula>${mat}</matricula>` +
  `<itensRemun><codRubr>P</codRubr><ideTabRubr>T</ideTabRubr><vrRubr>1000.00</vrRubr></itensRemun></remunPerApur></ideEstabLot></infoPerApur></dmDev>`;
const remun = (per: string, dms: string, eid?: string) =>
  comIde(xml('evtRemun', `<ideTrabalhador><cpfTrab>11111111111</cpfTrab></ideTrabalhador>${dms}`, eid), `<indRetif>1</indRetif><indApuracao>1</indApuracao><perApur>${per}</perApur>`);

async function zipDe(entradas: Array<[string, Buffer | string]>) {
  const z = new yazl.ZipFile();
  for (const [n, c] of entradas) z.addBuffer(Buffer.from(c), n);
  z.end();
  const partes: Buffer[] = [];
  for await (const p of z.outputStream) partes.push(p as Buffer);
  return Buffer.concat(partes);
}

const imp = (arm: Armazenamento, nome: string, dados: Buffer | string) =>
  importarArquivo(arm, cfgTeste(), { nomeArquivo: nome, dados: Buffer.from(dados), origem: 'upload' });
const importarVarios = async (arm: Armazenamento, xmls: string[]) =>
  imp(arm, 'lote.zip', await zipDe(xmls.map((x, i) => [`e${i}.xml`, x])));
const situacoes = (arm: Armazenamento, tipo: string) =>
  (arm.db.prepare('SELECT situacao FROM eventos WHERE tipo = ? ORDER BY id').all(tipo) as Array<{ situacao: string }>).map((r) => r.situacao);
const n = (arm: Armazenamento, sql: string) => (arm.db.prepare(sql).get() as { n: number }).n;
const tabela = (d: Documento, i = 0) => d.blocos.filter((b) => b.tabela)[i]!.tabela!;
const val = (c: unknown) => c as Val;

describe('cabeçalho e origem', () => {
  it('não deixa a proteção de /api ser contornada com endereço codificado', async () => {
    const cfg = cfgTeste();
    cfg.porta = 5999;
    const estado = await criarEstado(cfg);
    const app = await criarApp(estado);
    const headers = { host: '127.0.0.1:5999', origin: 'http://site-malicioso.example', 'sec-fetch-site': 'cross-site' };
    for (const url of ['/%61pi/demonstracao', '/api%2Fdemonstracao', '/%61pi/eventos/reprocessar']) {
      const r = await app.inject({ method: 'POST', url, headers });
      expect([403, 404], url).toContain(r.statusCode);
    }
    const dados = await app.inject({ method: 'GET', url: '/%61pi/empresas', headers: { host: '127.0.0.1:5999' } });
    expect(dados.statusCode).toBe(403);
    expect(n(estado.arm, 'SELECT count(*) n FROM eventos')).toBe(0);
    await app.close();
    estado.arm.fechar();
  });
});

describe('importação e resolução', () => {
  it('ZIP interno corrompido não rejeita os demais arquivos', async () => {
    const arm = await abrirArmazenamento();
    const r = await imp(arm, 'a.zip', await zipDe([['ruim.zip', 'isto não é um zip'], ['ok.xml', rubrica('P', '1')]]));
    expect(r.status).toBe('concluida_com_erros');
    expect(r.eventos.novos).toBe(1);
    arm.fechar();
  });

  it('recibo importado depois do evento recalcula a situação', async () => {
    const arm = await abrirArmazenamento();
    const a = id('20260801100000');
    const b = id('20260801110000');
    const original = remun('2026-07', dm('D1', 'M1'), a);
    const retif = comIde(remun('2026-08', dm('D1', 'M1'), b), '<indRetif>2</indRetif><nrRecibo>1.1.1</nrRecibo>');
    await importarVarios(arm, [original, retif]);
    expect(situacoes(arm, 'S-1200')).toEqual(['ativo', 'ativo']);
    await imp(arm, 'retorno.xml', retorno(a, '1.1.1'));
    expect(situacoes(arm, 'S-1200')).toEqual(['retificado', 'ativo']);
    arm.fechar();
  });

  it('o evento retificado nunca vence a própria retificação', async () => {
    const arm = await abrirArmazenamento();
    const a = id('20260801100000');
    // retificação gerada por computador com relógio atrasado e ainda sem recibo
    const b = id('20260101000000');
    await importarVarios(arm, [remun('2026-07', dm('D1', 'M1'), a), retorno(a, '1.1.1'),
      comIde(remun('2026-07', dm('D1', 'M1'), b), '<indRetif>2</indRetif><nrRecibo>1.1.1</nrRecibo><perApur>2026-07</perApur>')]);
    expect(situacoes(arm, 'S-1200')).toEqual(['retificado', 'ativo']);
    arm.fechar();
  });

  it('S-3000 que chega antes do evento excluído vale quando o evento chega', async () => {
    const arm = await abrirArmazenamento();
    const a = id();
    await importarVarios(arm, [xml('evtExclusao', '<infoExclusao><tpEvento>S-1200</tpEvento><nrRecEvt>1.1.9</nrRecEvt></infoExclusao>')]);
    await importarVarios(arm, [remun('2026-07', dm('D1', 'M1'), a), retorno(a, '1.1.9')]);
    expect(situacoes(arm, 'S-1200')).toEqual(['excluido']);
    arm.fechar();
  });

  it('dois términos de TSVE sem matrícula em datas diferentes continuam ativos', async () => {
    const arm = await abrirArmazenamento();
    const termino = (dt: string) => xml('evtTSVTermino',
      `<ideTrabSemVinculo><cpfTrab>11111111111</cpfTrab><codCateg>901</codCateg></ideTrabSemVinculo><infoTSVTermino><dtTerm>${dt}</dtTerm></infoTSVTermino>`);
    await importarVarios(arm, [termino('2025-03-31'), termino('2026-07-31')]);
    expect(situacoes(arm, 'S-2399')).toEqual(['ativo', 'ativo']);
    arm.fechar();
  });

  it('falha no meio de um arquivo não conta eventos que não foram gravados', async () => {
    const arm = await abrirArmazenamento();
    arm.db.exec("CREATE TRIGGER falha BEFORE INSERT ON recibos BEGIN SELECT RAISE(ABORT, 'disco cheio'); END");
    const a = id();
    const r = await importarVarios(arm, [rubrica('P', '1'), `<lote>${remun('2026-07', dm('D1', 'M1'), a)}${retorno(a, '1.1.5')}</lote>`]);
    expect(r.arquivos.comErro).toBe(1);
    expect(r.eventos.novos).toBe(1);
    expect(r.eventos.encontrados).toBe(1);
    expect(r.porTipo['S-1200']).toBeUndefined();
    expect(r.trabalhadores).toBe(0);
    expect(n(arm, 'SELECT count(*) n FROM eventos')).toBe(1);
    arm.fechar();
  });

  it('não repete o mesmo conflito a cada reimportação e não deixa recibo órfão', async () => {
    const arm = await abrirArmazenamento();
    const a = id();
    const um = await importarVarios(arm, [remun('2026-07', dm('D1', 'M1'), a), retorno(a, '1.1.1')]);
    const divergente = remun('2026-07', dm('D2', 'M1'), a);
    await imp(arm, 'x.xml', divergente);
    await imp(arm, 'x.xml', divergente);
    expect(n(arm, 'SELECT count(*) n FROM conflitos')).toBe(1);

    const outro = await abrirArmazenamento();
    const i1 = await importarVarios(outro, [remun('2026-07', dm('D1', 'M1'), a), retorno(a, '1.1.1')]);
    const i2 = await imp(outro, 'so-evento.xml', remun('2026-07', dm('D1', 'M1'), a));
    await excluirImportacao(outro, i1.importacaoId);
    await excluirImportacao(outro, i2.importacaoId);
    expect(n(outro, 'SELECT count(*) n FROM recibos')).toBe(0);
    expect(um.importacaoId).toBe(1);
    arm.fechar();
    outro.fechar();
  });
});

describe('cópia de segurança e chave', () => {
  const senha = 'senha-muito-segura';

  it('restauração que falha ao gravar arquivos mantém a base atual', async () => {
    const { arm } = await armComDemo();
    const copia = await gerarBackup(arm, senha);
    await importarVarios(arm, [rubrica('NOVA', '1')]);
    const antes = n(arm, 'SELECT count(*) n FROM eventos');
    const spy = vi.spyOn(arm, 'salvarOriginal').mockRejectedValue(new Error('ENOSPC'));
    await expect(restaurarBackup(arm, copia, senha)).rejects.toThrow();
    spy.mockRestore();
    expect(n(arm, 'SELECT count(*) n FROM eventos')).toBe(antes);
    arm.fechar();
  });

  it('leva as conversas do copiloto na cópia', async () => {
    const { arm } = await armComDemo();
    arm.db.prepare('INSERT INTO conversas_dp (id, empresa, competencia, titulo, revisao, historico, atualizada) VALUES (?,?,?,?,?,?,?)')
      .run('c1', EMPRESA, '2026-07', 'Conversa', 1, '[]', '2026-08-01');
    const copia = await gerarBackup(arm, senha);
    await restaurarBackup(arm, copia, senha);
    expect(n(arm, 'SELECT count(*) n FROM conversas_dp')).toBe(1);
    arm.fechar();
  });

  it('não cria chave nova quando o banco existe e a chave sumiu', async () => {
    const dir = dirTemporario();
    (await abrirArmazenamento(dir)).fechar();
    const { rmSync } = await import('node:fs');
    rmSync(path.join(dir, 'chave.local'));
    await expect(abrirArmazenamento(dir)).rejects.toThrow(/chave/i);
    expect(existsSync(path.join(dir, 'chave.local'))).toBe(false);
  });
});

describe('rotas de dados', () => {
  async function servidor() {
    const cfg = cfgTeste();
    cfg.porta = 5998;
    const estado = await criarEstado(cfg);
    const app = await criarApp(estado);
    const headers = { host: '127.0.0.1:5998', 'x-folha-local': '1' };
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });
    return { estado, app, post };
  }

  it('excluir os dados da empresa apaga também alertas e resumos', async () => {
    const { estado, app, post } = await servidor();
    await post('/api/demonstracao', {});
    const emp = estado.arm.db.prepare('SELECT id FROM empresas WHERE chave = ?').get(EMPRESA) as { id: number };
    estado.arm.db.prepare("INSERT INTO radar_alertas (emp_chave, tipo, severidade, titulo, detalhe, cpf, criado_em) VALUES (?, 't', 'info', 't', 'd', '11111111111', 'x')").run(EMPRESA);
    estado.arm.db.prepare("INSERT OR REPLACE INTO briefings_diarios (data_ref, conteudo_json, gerado_em) VALUES ('2026-08-01', '{}', 'x')").run();
    expect((await post(`/api/empresas/${emp.id}/excluir-dados`, { confirmacao: EMPRESA })).statusCode).toBe(200);
    expect(n(estado.arm, 'SELECT count(*) n FROM radar_alertas')).toBe(0);
    expect(n(estado.arm, 'SELECT count(*) n FROM briefings_diarios')).toBe(0);
    await app.close();
    estado.arm.fechar();
  });

  it('salário digitado com ponto decimal não é multiplicado por cem', async () => {
    const { estado, app, post } = await servidor();
    const item = (referencia: string, valor: string) => ({ escopo: 'trabalhador', referencia, campo: 'salario', valor });
    await post('/api/complementos/lote', { empresa: EMPRESA, origem: 'teste', itens: [item('a', '2500.50'), item('b', '2.500,50'), item('c', '2.500')] });
    await post('/api/complementos', { empresa: EMPRESA, origem: 'teste', ...item('d', 'R$ 2.500,50') });
    const v = estado.arm.db.prepare('SELECT valor FROM complementos ORDER BY referencia').all() as Array<{ valor: string }>;
    expect(v.map((x) => x.valor)).toEqual(['2500.5', '2500.5', '2500', '2500.5']);
    await app.close();
    estado.arm.fechar();
  });

  it('depois de excluir tudo, quem guardou o armazenamento continua funcionando', async () => {
    const { estado, app, post } = await servidor();
    const guardado = estado.arm;
    expect((await post('/api/dados/excluir-tudo', { confirmacao: 'EXCLUIR TODOS OS DADOS' })).statusCode).toBe(200);
    expect(() => guardado.db.prepare('SELECT 1').get()).not.toThrow();
    await app.close();
    estado.arm.fechar();
  });
});

describe('relatórios', () => {
  async function base() {
    const arm = await abrirArmazenamento();
    await importarVarios(arm, [rubrica('P', '1'), admissao('M1', 'Cargo Um'), admissao('M2', 'Cargo Dois'), remun('2026-07', dm('D1', 'M1') + dm('D2', 'M2'))]);
    return arm;
  }

  it('aceita nome com apóstrofo no filtro de trabalhador', async () => {
    const arm = await base();
    expect(() => gerarDocumento(arm, 'folha_analitica', { empresa: EMP, competencia: '2026-07', trabalhador: "Joana D'Ávila Müller" })).not.toThrow();
    arm.fechar();
  });

  it('recibo de cada vínculo mostra a própria matrícula e o próprio cargo', async () => {
    const arm = await base();
    const d = gerarDocumento(arm, 'recibo', { empresa: EMP, competencia: '2026-07' });
    const campo = (i: number, r: string) => val(d.blocos.filter((b) => b.destaque === 'recibo')[i].campos!.find((c) => c.rotulo === r)!.val).v;
    expect([campo(0, 'Matrícula'), campo(1, 'Matrícula')]).toEqual(['M1', 'M2']);
    expect([campo(0, 'Cargo'), campo(1, 'Cargo')]).toEqual(['Cargo Um', 'Cargo Dois']);
    arm.fechar();
  });

  it('sem S-1210 o total pago fica ausente, não zero', async () => {
    const arm = await base();
    const t = tabela(gerarDocumento(arm, 'remuneracoes_pagamentos', { empresa: EMP, perIni: '2026-07', perFim: '2026-07' }));
    const sub = t.linhas.find((l) => l.tipo === 'subtotal')!;
    expect(val(sub.c.pago)).toMatchObject({ v: null, o: 'ausente' });
    expect(val(sub.c.liq).v).toBe(2000);
    arm.fechar();
  });

  it('competência sem folha não aparece com total zero nas rubricas', async () => {
    const arm = await base();
    const t = tabela(gerarDocumento(arm, 'rubricas_competencia', { empresa: EMP, perIni: '2026-06', perFim: '2026-07' }));
    const totais = t.linhas.filter((l) => l.tipo === 'subtotal' || l.tipo === 'total');
    expect(totais.map((l) => l.c['2026-06'])).toEqual([null, null, null].map(() => expect.objectContaining({ v: null, o: 'ausente' })));
    expect(val(totais[0].c['2026-07']).v).toBe(2000);
    arm.fechar();
  });

  it('comparativo com base sem dados não mostra zero nem variação', async () => {
    const arm = await base();
    const d = gerarDocumento(arm, 'comparativo', { empresa: EMP, competencia: '2026-07', competenciaBase: '2026-01' });
    for (const l of tabela(d, 0).linhas) {
      expect(val(l.c.base)).toMatchObject({ v: null, o: 'ausente' });
      expect(l.c.delta).toBeNull();
    }
    const trab = tabela(d, 1).linhas[0];
    expect(val(trab.c.base).o).toBe('ausente');
    expect(trab.c.delta).toBeNull();
    arm.fechar();
  });

  it('comparativo não trata como admitido quem só mudou a ordem dos vínculos', async () => {
    const arm = await base();
    await importarVarios(arm, [remun('2026-08', dm('D2', 'M2') + dm('D1', 'M1'))]);
    const d = gerarDocumento(arm, 'comparativo', { empresa: EMP, competencia: '2026-08' });
    expect(d.estatisticas).toMatchObject({ admitidos: 0, desligados: 0 });
    arm.fechar();
  });
});

describe('iniciar.bat', () => {
  it('a conferência de dependências acusa versão diferente da do lockfile', () => {
    const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/verificar-build.mjs');
    const dir = dirTemporario();
    writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '2.0.0' }, 'node_modules/opc': { version: '1.0.0', optional: true } } }));
    mkdirSync(path.join(dir, 'node_modules/a'), { recursive: true });
    const rodar = () => execFileSync(process.execPath, [script, '--dependencias'], { cwd: dir, stdio: 'pipe' });
    writeFileSync(path.join(dir, 'node_modules/a/package.json'), '{"version":"1.0.0"}');
    expect(rodar).toThrow();
    writeFileSync(path.join(dir, 'node_modules/a/package.json'), '{"version":"2.0.0"}');
    expect(rodar).not.toThrow();
  });
});

describe('PDF', () => {
  it('troca os sinais que a fonte padrão não desenha, preservando acentos', () => {
    expect(textoParaPdf('Variação ≥ 10% · proventos − descontos → Σ “ação” — R$ 1,00 ł')).toBe('Variação >= 10% · proventos - descontos -> Soma de “ação” — R$ 1,00 ?');
  });
});

describe('tabelas do leiaute S-1.3', () => {
  it('usa os nomes da Tabela 03 (naturezas de rubrica)', () => {
    expect(NAT_RUBR['1300']).toMatch(/PLR/);
    expect(NAT_RUBR['1601']).toBe('Ajuda de custo - Aeronauta');
    expect(NAT_RUBR['1602']).toBe('Ajuda de custo de transferência');
    expect(NAT_RUBR['6001']).toBe('13º salário relativo ao aviso prévio indenizado');
    expect(NAT_RUBR['6002']).toBe('13° salário proporcional na rescisão');
    expect(NAT_RUBR['6004']).toBe('Férias - Dobro na rescisão');
    expect(NAT_RUBR['9253']).toMatch(/eConsignado/);
  });

  it('traz os motivos de desligamento da Tabela 19', () => {
    for (const c of ['08', '09', '13', '17', '26', '34', '36', '37', '41', '42', '44', '47', '48', '49']) expect(MTV_DESLIG[c], c).toBeTruthy();
  });

  it('lê o rótulo de incidência que vem com um dígito', () => {
    expect(descrever(INC_IRRF, '9')).toMatch(/^9 - /);
    expect(descrever(INC_IRRF, '0')).toBe('0 - Rendimento não tributável');
  });

  const rescisao = async (mtv: string, verbas: Array<[string, string]>) => {
    const arm = await abrirArmazenamento();
    const itens = verbas.map(([nat, v]) => `<detVerbas><codRubr>${nat}</codRubr><ideTabRubr>T</ideTabRubr><vrRubr>${v}</vrRubr></detVerbas>`).join('');
    const rubs = verbas.map(([nat]) => rubrica(nat, '1').replace('<natRubr>1000</natRubr>', `<natRubr>${nat}</natRubr>`));
    await importarVarios(arm, [...rubs, admissao('M1', 'Cargo').replace('<vrSalFx>1000.00', '<vrSalFx>1200.00'),
      comIde(xml('evtDeslig', `<ideVinculo><cpfTrab>11111111111</cpfTrab><matricula>M1</matricula></ideVinculo><infoDeslig><mtvDeslig>${mtv}</mtvDeslig>` +
        `<dtDeslig>2026-06-30</dtDeslig><indPagtoAPI>S</indPagtoAPI><dtProjFimAPI>2026-07-31</dtProjFimAPI><verbasResc><dmDev><ideDmDev>R</ideDmDev>` +
        `<infoPerApur><ideEstabLot><codLotacao>L</codLotacao>${itens}</ideEstabLot></infoPerApur></dmDev></verbasResc></infoDeslig>`), '<indRetif>1</indRetif>')]);
    const d = gerarDocumento(arm, 'rescisao', { empresa: EMP, competencia: '2026-06' });
    arm.fechar();
    const memoria = d.blocos.find((b) => b.destaque === 'memoria')!.tabela!.linhas;
    return { d, linha: (item: string) => memoria.find((l) => String(l.c.item).startsWith(item))?.c };
  };

  it('separa o 13º do aviso indenizado (6001) do 13º proporcional (5001/6002)', async () => {
    const r = await rescisao('02', [['6002', '600.00'], ['6001', '100.00']]);
    expect(val(r.linha('13º salário proporcional')!.calc).v).toBe(600);
    expect(val(r.linha('13º salário proporcional')!.xml).v).toBe(600);
    expect(val(r.linha('13º sobre aviso')!.calc).v).toBe(100);
    expect(val(r.linha('13º sobre aviso')!.xml).v).toBe(100);
    const junto = await rescisao('02', [['6002', '700.00']]);
    expect(val(junto.linha('13º salário proporcional')!.calc).v).toBe(700);
    expect(junto.linha('13º sobre aviso')).toBeUndefined();
  });

  it('confere a rescisão indireta (17) e a por força maior (27)', async () => {
    for (const [mtv, multa] of [['17', '40%'], ['27', '20%']]) {
      const r = await rescisao(mtv, [['6000', '1200.00']]);
      expect(r.linha(`Motivo ${mtv}`)).toBeUndefined();
      expect(r.linha(`Multa rescisória do FGTS (${multa})`)).toBeDefined();
    }
  });
});
