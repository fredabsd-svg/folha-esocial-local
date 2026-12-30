/**
 * Revisão das integrações: formato oficial das respostas do eSocial (XSD/WSDL do
 * Pacote de Comunicação v1.6 e Manual do Desenvolvedor v1.16), retomada sem gastar
 * cota, certificado A1, Dataprev, pasta vigiada e extrator de CPFs.
 */
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { createSecureContext } from 'node:tls';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { credenciaisTls, extrairCertificadoPfx } from '../src/integracoes/certificado.js';
import { salvarCertificadoCofre } from '../src/integracoes/cofre.js';
import {
  extrairXmlsDownload,
  fatiarJanelas30Dias,
  obterStatusCotaEsocial,
  sincronizarEmpresaEsocial,
} from '../src/integracoes/esocial-ws.js';
import ExcelJS from 'exceljs';
import { criarApp, criarEstado } from '../src/app.js';
import { extrairCpfsDeArquivo } from '../src/automacao/extrator-cpfs.js';
import { chamarServicoSerpro, salvarConfigSerpro } from '../src/integracoes/serpro-integra.js';
import { salvarConfigWatcher, WatcherRealtime } from '../src/automacao/watcher-realtime.js';
import { extrairParcelasRespostaDataprev, salvarConfigDataprev } from '../src/integracoes/dataprev-consignado.js';
import { abrirArmazenamento, cfgTeste, dirTemporario, EMPRESA } from './apoio.js';

const ID1 = 'ID1987654320000002026082012000000001';
const ID2 = 'ID1987654320000002026082012000000002';

function gerarPfx(extra: string[] = [], cn = 'EMPRESA TESTE:98765432000198'): Buffer {
  const d = dirTemporario();
  const [chave, cert, pfx] = ['k.pem', 'c.pem', 'a.pfx'].map((f) => path.join(d, f));
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', chave, '-out', cert, '-days', '30', '-subj', `/CN=${cn}`],
    { stdio: 'ignore' },
  );
  execFileSync(
    'openssl',
    ['pkcs12', '-export', ...extra, '-inkey', chave, '-in', cert, '-out', pfx, '-passout', 'pass:segredo'],
    { stdio: 'ignore' },
  );
  return readFileSync(pfx);
}

const envelope = (corpo: string) =>
  `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><R><X>${corpo}</X></R></s:Body></s:Envelope>`;

function consulta(cd: string, ids: string[] = [], total = ids.length, dhUltimo?: string) {
  const lista = ids.map((id, i) => `<identificadorEvt><id>${id}</id><nrRec>1.1.000000000000000000${i}</nrRec></identificadorEvt>`);
  return envelope(
    `<eSocial xmlns="http://www.esocial.gov.br/schema/consulta/identificadores-eventos/retorno/v1_0_0"><retornoConsultaIdentificadoresEvts>` +
      `<status><cdResposta>${cd}</cdResposta><descResposta>Texto ${cd}.</descResposta></status>` +
      (ids.length
        ? `<retornoIdentificadoresEvts><qtdeTotEvtsConsulta>${total}</qtdeTotEvtsConsulta>` +
          (dhUltimo ? `<dhUltimoEvtRetornado>${dhUltimo}</dhUltimoEvtRetornado>` : '') +
          `<identificadoresEvts>${lista.join('')}</identificadoresEvts></retornoIdentificadoresEvts>`
        : '') +
      `</retornoConsultaIdentificadoresEvts></eSocial>`,
  );
}

/** Formato do XSD RetornoSolicitacaoDownloadEventos v1_0_0. */
function download(ids: string[]) {
  const arquivos = ids.map(
    (id, i) =>
      `<arquivo><status><cdResposta>201</cdResposta><descResposta>Evento encontrado.</descResposta></status>` +
      `<evt Id="${id}"><eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabRubrica/v_S_01_03_00">` +
      `<evtTabRubrica Id="${id}"><ideEvento><tpAmb>1</tpAmb></ideEvento><ideEmpregador><tpInsc>1</tpInsc><nrInsc>98765432</nrInsc></ideEmpregador>` +
      `<infoRubrica><inclusao><ideRubrica><codRubr>R${i}</codRubr><ideTabRubr>1</ideTabRubr><iniValid>2026-01</iniValid></ideRubrica>` +
      `<dadosRubrica><dscRubr>Teste</dscRubr><natRubr>1000</natRubr><tpRubr>1</tpRubr></dadosRubrica></inclusao></infoRubrica></evtTabRubrica></eSocial></evt>` +
      `<rec nrRec="1.1.000000000000000000${i}"><eSocial xmlns="http://www.esocial.gov.br/schema/evt/retornoEvento/v1_3_0"><retornoEvento Id="${id}">` +
      `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>98765432</nrInsc></ideEmpregador><recibo><nrRecibo>1.1.000000000000000000${i}</nrRecibo></recibo>` +
      `</retornoEvento></eSocial></rec></arquivo>`,
  );
  return envelope(
    `<eSocial xmlns="http://www.esocial.gov.br/schema/download/solicitacao/retorno/v1_0_0"><download>` +
      `<status><cdResposta>201</cdResposta><descResposta>Sucesso.</descResposta></status>` +
      `<retornoSolicDownloadEvts><arquivos>${arquivos.join('')}</arquivos></retornoSolicDownloadEvts></download></eSocial>`,
  );
}

/** Substitui a rede: cada pedido recebe a próxima resposta da fila (ou um erro). */
function simularRede(fila: Array<string | NodeJS.ErrnoException>) {
  const pedidos: Array<{ corpo: string; caminho: string }> = [];
  vi.spyOn(https, 'request').mockImplementation(((opcoes: { path: string }, cb: (res: EventEmitter) => void) => {
    let corpo = '';
    const req = Object.assign(new EventEmitter(), {
      write: (b: Buffer) => (corpo += b.toString('utf8')),
      destroy: (e: Error) => req.emit('error', e),
      end: () => {
        pedidos.push({ corpo, caminho: opcoes.path });
        const r = fila.shift() ?? Object.assign(new Error('sem resposta'), { code: 'ECONNRESET' });
        queueMicrotask(() => {
          if (typeof r !== 'string') return void req.emit('error', r);
          const res = Object.assign(new EventEmitter(), { statusCode: 200 });
          cb(res);
          res.emit('data', Buffer.from(r));
          res.emit('end');
        });
      },
    });
    return req;
  }) as unknown as typeof https.request);
  return pedidos;
}

async function armComCertificado() {
  const arm = await abrirArmazenamento();
  await salvarCertificadoCofre(arm, {
    apelido: 'teste',
    pfxBase64: gerarPfx().toString('base64'),
    passphrase: 'segredo',
    titular: 'EMPRESA TESTE',
    documento: '98765432000198',
    emissor: 'teste',
    validoDe: '2026-01-01T00:00:00Z',
    validoAte: '2099-01-01T00:00:00Z',
    serial: '01',
    atualizadoEm: '2026-01-01T00:00:00Z',
  });
  return arm;
}

const tabela = { empresa: EMPRESA, ambiente: 'restrita', modo: 'tabelas', tipos: ['S-1010'] } as const;
const opTabela = () => ({ ...tabela, tipos: [...tabela.tipos] });

describe('eSocial: formato oficial e cota', () => {
  afterEach(() => void vi.restoreAllMocks());

  it('lê <arquivo><evt/><rec/></arquivo> do XSD oficial de download', () => {
    const r = extrairXmlsDownload(download([ID1, ID2]));
    expect(r.cdResposta).toBe('201');
    expect(r.arquivos.map((a) => a.nome)).toEqual([`${ID1}.xml`, `${ID2}.xml`]);
    expect(r.arquivos[0].xml).toContain('<retornoProcessamentoDownload><evento><eSocial');
    expect(r.arquivos[0].xml).toContain('<nrRecibo>1.1.0000000000000000000</nrRecibo>');
  });

  it('usa o relógio de Brasília no limite de data final', () => {
    // 15:00 UTC são 12:00 em Brasília: o fim não pode passar de 10:55 (65 min de folga).
    const janelas = fatiarJanelas30Dias('2026-08-01', '2026-08-25', new Date('2026-08-25T15:00:00Z'));
    expect(janelas.at(-1)!.dtFim).toBe('2026-08-25T10:55:00');
  });

  it('continua a lista a partir de dhUltimoEvtRetornado e importa o que baixou', async () => {
    const arm = await armComCertificado();
    const pedidos = simularRede([
      consulta('203', [ID1], 2, '2026-08-20T12:00:00'),
      consulta('201', [ID2]),
      download([ID1, ID2]),
    ]);
    const r = await sincronizarEmpresaEsocial(arm, opTabela());
    expect(pedidos).toHaveLength(3);
    expect(pedidos[1].corpo).toContain('<dtIni>2026-08-20T12:00:00</dtIni>');
    expect(r).toMatchObject({ ok: true, consultados: 2, baixados: 2, novosImportados: 2 });
  });

  it('trata 406 como consulta sem resultado, não como erro', async () => {
    const arm = await armComCertificado();
    simularRede([consulta('406')]);
    const r = await sincronizarEmpresaEsocial(arm, opTabela());
    expect(r.erros).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('guarda o que foi listado e baixa na próxima vez sem listar de novo', async () => {
    const arm = await armComCertificado();
    const queda = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    simularRede([consulta('201', [ID1]), queda]);
    const r1 = await sincronizarEmpresaEsocial(arm, opTabela());
    expect(r1.novosImportados).toBe(0);
    expect(r1.etapas.some((e) => e.etapa === 'pendentes' && e.quantidade === 1)).toBe(true);

    vi.restoreAllMocks();
    const pedidos = simularRede([consulta('406'), download([ID1])]);
    const r2 = await sincronizarEmpresaEsocial(arm, opTabela());
    expect(pedidos.filter((p) => p.caminho.includes('SolicitarDownload'))).toHaveLength(1);
    expect(r2.novosImportados).toBe(1);
    expect(r2.etapas.some((e) => e.etapa === 'pendentes')).toBe(false);
  });

  it('não repete pedidos quando não há conexão nem gasta a cota', async () => {
    const arm = await armComCertificado();
    const fora = Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    const pedidos = simularRede([fora, fora, fora, fora]);
    const r = await sincronizarEmpresaEsocial(arm, { empresa: EMPRESA, ambiente: 'restrita', modo: 'tabelas' });
    expect(pedidos).toHaveLength(1);
    expect(r.ok).toBe(false);
    expect(obterStatusCotaEsocial(arm, EMPRESA).usadas).toBe(0);
  });

  it('interrompe e explica quando o eSocial recusa a estrutura (417)', async () => {
    const arm = await armComCertificado();
    const pedidos = simularRede([consulta('417'), consulta('417')]);
    const r = await sincronizarEmpresaEsocial(arm, { empresa: EMPRESA, ambiente: 'restrita', modo: 'tabelas' });
    expect(pedidos).toHaveLength(1);
    expect(r.codigoParada).toBe('417');
    expect(r.erros[0]).toContain('estrutura do pedido');
  });
});

describe('Certificado A1', () => {
  let antigo: Buffer;
  beforeAll(() => {
    antigo = gerarPfx(['-legacy', '-certpbe', 'PBE-SHA1-RC2-40', '-keypbe', 'PBE-SHA1-3DES', '-macalg', 'sha1']);
  });

  it('separa senha errada de arquivo inválido, sem repassar a saída do programa', async () => {
    await expect(extrairCertificadoPfx(gerarPfx(), 'errada')).rejects.toThrow(
      'Senha do certificado digital A1 incorreta.',
    );
    await expect(extrairCertificadoPfx(Buffer.from('isto não é um pfx'), 'x')).rejects.toThrow(
      /não é um certificado A1.*corrompido/,
    );
  });

  it('monta a conexão mTLS também com PFX antigo (RC2)', async () => {
    expect(() => createSecureContext({ pfx: antigo, passphrase: 'segredo' })).toThrow();
    const tls = await credenciaisTls(antigo, 'segredo');
    expect(() => createSecureContext(tls)).not.toThrow();
  });
});

describe('Dataprev: parcela sem valor não vira zero', () => {
  it('deixa fora o registro sem valor e lê o formato brasileiro', () => {
    const r = extrairParcelasRespostaDataprev({
      parcelas: [{ cpf: '52998224725', valorParcela: '1.234,56' }, { cpf: '11144477735' }],
    });
    expect(r.parcelas).toEqual([{ cpf: '52998224725', valorParcela: 1234.56 }]);
    expect(r.ignoradas).toBe(1);
  });

  it('recusa resposta sem lista reconhecida e endereço do próprio computador', async () => {
    expect(() => extrairParcelasRespostaDataprev({ erro: 'x' })).toThrow(/lista de parcelas/);
    const arm = await abrirArmazenamento();
    await expect(salvarConfigDataprev(arm, { baseUrl: 'https://[::1]/api' })).rejects.toThrow(/não permitido/);
  });
});

describe('Extrator de CPFs: números de 11 dígitos que não são CPF', () => {
  const cpfsDe = async (nome: string, dados: Buffer) =>
    (await extrairCpfsDeArquivo(nome, dados)).cpfs.map((c) => c.cpf);

  it('ignora PIS e telefone pelo rótulo ou pelo cabeçalho da coluna', async () => {
    const texto = 'Telefone: 11144477735\nPIS 12345678909\nCPF 52998224725\n';
    expect(await cpfsDe('a.txt', Buffer.from(texto))).toEqual(['52998224725']);
    const csv = 'Nome;PIS;Documento\nAna Silva;12345678909;52998224725\n';
    expect(await cpfsDe('a.csv', Buffer.from(csv))).toEqual(['52998224725']);
  });

  it('na planilha com coluna CPF, não lê número solto de outra coluna', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('a');
    ws.addRow(['Nome', 'CPF', 'Telefone']);
    ws.addRow(['Ana Silva', '52998224725', '11144477735']);
    expect(await cpfsDe('a.xlsx', Buffer.from(await wb.xlsx.writeBuffer()))).toEqual(['52998224725']);
  });
});

describe('Pasta vigiada', () => {
  const xml = (codigo: string) =>
    `<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtTabRubrica/v_S_01_03_00"><evtTabRubrica Id="ID19876543200000020260820120000000${codigo}">` +
    `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>98765432</nrInsc></ideEmpregador><infoRubrica><inclusao><ideRubrica><codRubr>${codigo}</codRubr>` +
    `<ideTabRubr>1</ideTabRubr><iniValid>2026-01</iniValid></ideRubrica></inclusao></infoRubrica></evtTabRubrica></eSocial>`;

  it('reprocessa o arquivo que mudou enquanto era importado', async () => {
    const arm = await abrirArmazenamento();
    const dir = dirTemporario();
    const arquivo = path.join(dir, 'evento.xml');
    writeFileSync(arquivo, xml('01'));
    let importacoes = 0;
    const w: WatcherRealtime = new WatcherRealtime({
      arm,
      cfg: cfgTeste(),
      estabilidadeMs: 20,
      aoImportar: async () => {
        if (++importacoes > 1) return;
        writeFileSync(arquivo, xml('02'));
        await processar();
      },
    });
    const processar = () =>
      (w as unknown as { processarArquivo(d: string, n: string, c: string): Promise<void> }).processarArquivo(
        dir,
        'evento.xml',
        arquivo,
      );
    await processar();
    expect(importacoes).toBe(2);
  });

  it('não duplica observadores quando é iniciada duas vezes ao mesmo tempo', async () => {
    const arm = await abrirArmazenamento();
    const casa = dirTemporario();
    mkdirSync(path.join(casa, 'Downloads'));
    const homeAnterior = process.env.HOME;
    process.env.HOME = casa;
    try {
      salvarConfigWatcher(arm, { ativo: true, monitorarDownloads: true });
      const w = new WatcherRealtime({ arm, cfg: cfgTeste() });
      await Promise.all([w.iniciar(), w.iniciar()]);
      expect(w.status().monitorando).toHaveLength(1);
      w.parar();
    } finally {
      process.env.HOME = homeAnterior;
    }
  });
});

describe('SERPRO: token revogado', () => {
  afterEach(() => void vi.restoreAllMocks());

  it('renova o token e tenta uma única vez depois de 401', async () => {
    const arm = await abrirArmazenamento();
    await salvarConfigSerpro(arm, { ambiente: 'trial', consumerKey: 'chave', consumerSecret: 'segredo' });
    const caminhos: string[] = [];
    let chamadas = 0;
    vi.spyOn(https, 'request').mockImplementation(((o: { path: string }, cb: (res: EventEmitter) => void) => {
      const req = Object.assign(new EventEmitter(), {
        write: () => true,
        end: () => {
          caminhos.push(o.path);
          const auth = o.path === '/authenticate';
          const res = Object.assign(new EventEmitter(), { statusCode: !auth && ++chamadas === 1 ? 401 : 200 });
          queueMicrotask(() => {
            cb(res);
            res.emit('data', Buffer.from(auth ? '{"access_token":"t","expires_in":1800}' : '{"dados":"{}"}'));
            res.emit('end');
          });
        },
      });
      return req;
    }) as unknown as typeof https.request);

    const r = await chamarServicoSerpro(arm, {
      operacao: 'Consultar',
      idSistema: 'DCTFWEB',
      idServico: 'CONSDECCOMPLETA33',
      contribuinte: '98765432000198',
      dados: {},
    });
    expect(r.ok).toBe(true);
    expect(caminhos.filter((c) => c === '/authenticate')).toHaveLength(2);
    expect(chamadas).toBe(2);
    expect(r.consumo.totalRequisicoes).toBe(1);
  });
});

describe('Fluxo de eventos da automação', () => {
  it('não impede o encerramento do servidor com uma aba conectada', async () => {
    const porta = 5414;
    const estado = await criarEstado({ ...cfgTeste(), porta });
    const app = await criarApp(estado);
    await app.listen({ host: '127.0.0.1', port: porta });
    const resposta = await fetch(`http://127.0.0.1:${porta}/api/automacao/stream`);
    const leitor = resposta.body!.getReader();
    await leitor.read();
    const limite = new Promise((_, rejeitar) => setTimeout(() => rejeitar(new Error('não encerrou')), 4000).unref());
    await Promise.race([app.close(), limite]);
    await leitor.cancel().catch(() => undefined);
  });
});
