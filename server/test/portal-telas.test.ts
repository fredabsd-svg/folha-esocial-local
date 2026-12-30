import { describe, expect, it } from 'vitest';
import type { Browser } from 'playwright-core';
import { classificarTela, sessaoPerdida, type SinaisTela, type Tela } from '../src/automacao/portal/telas.js';
import { enderecoSemDados } from '../src/automacao/portal/diagnostico.js';
import { abrirNavegador, caminhosWindows, causaDeFalha } from '../src/automacao/portal/navegador.js';
import { zipCompleto } from '../src/automacao/portal/download.js';
import { gerarZipSintetico } from '../src/demo/sinteticos.js';

const sinais = (parte: Partial<SinaisTela>): SinaisTela => ({
  url: 'https://www.esocial.gov.br/pagina',
  titulos: [],
  alertas: [],
  erros: [],
  dialogos: [],
  opcoes: [],
  botoes: [],
  temSenha: false,
  temTabelaPedidos: false,
  temMenuDownload: false,
  texto: '',
  ...parte,
});

describe('reconhecimento de tela do portal', () => {
  const casos: [Tela, Partial<SinaisTela>][] = [
    ['login', { url: 'https://login.esocial.gov.br/login.aspx' }],
    ['login', { url: 'https://sso.acesso.gov.br/login' }],
    ['selecao-perfil', { texto: 'Selecione o seu perfil' }],
    ['modulo', { botoes: ['Web Geral', 'Simplificado'] }],
    ['inicio', { temMenuDownload: true }],
    ['solicitacao', { opcoes: ['Todos os eventos entregues no período'], botoes: ['Salvar'], temMenuDownload: true }],
    ['consulta', { opcoes: ['Todas as solicitações registradas'], botoes: ['Consultar'], temMenuDownload: true }],
    ['resultado', { temTabelaPedidos: true, temMenuDownload: true }],
    ['sessao-expirada', { titulos: ['Sua sessão expirou'] }],
    ['manutencao', { texto: 'O eSocial está em manutenção.' }],
    ['erro-portal', { erros: ['Falha ao processar'], temMenuDownload: true }],
    ['aviso', { dialogos: ['Comunicado'], temMenuDownload: true }],
    ['sem-permissao', { alertas: ['Você não possui permissão para esta operação'], temMenuDownload: true }],
    ['desconhecida', { texto: 'Outra coisa' }],
  ];
  it.each(casos)('classifica %s', (tela, parte) => {
    expect(classificarTela(sinais(parte))).toBe(tela);
  });
  it('não confunde comunicado ou aviso de tempo com a perda da tela', () => {
    const inicio = { temMenuDownload: true, texto: 'Sistema em manutenção no domingo.' };
    expect(classificarTela(sinais(inicio))).toBe('inicio');
    const tempo = { temMenuDownload: true, dialogos: ['Sua sessão vai expirar em 5 minutos'] };
    expect(classificarTela(sinais(tempo))).toBe('aviso');
    expect(sessaoPerdida('aviso')).toBe(false);
  });
});

describe('diagnóstico e download', () => {
  it('remove parâmetros e identificadores do endereço', () => {
    expect(enderecoSemDados('https://www.esocial.gov.br/portal/Download/98765432000198?cpf=12345678900#x')).toBe(
      'https://www.esocial.gov.br/portal/Download/…',
    );
  });
  it('reconhece ZIP cortado', async () => {
    const zip = await gerarZipSintetico();
    expect(zipCompleto(zip)).toBe(true);
    expect(zipCompleto(zip.subarray(0, zip.length - 30))).toBe(false);
    expect(zipCompleto(Buffer.from('<html>erro</html>'.repeat(4)))).toBe(false);
  });
});

describe('abertura do navegador', () => {
  it('explica a causa provável', () => {
    expect(causaDeFalha(["Chromium distribution 'msedge' is not found"])).toMatch(/Não encontrei/);
    expect(causaDeFalha(['not found', 'spawn UNKNOWN'])).toMatch(/bloqueou/);
    expect(causaDeFalha(['Failed to create a ProcessSingleton'])).toMatch(/em uso/);
    expect(causaDeFalha(['outra falha'])).toMatch(/Não consegui abrir/);
  });
  it('tenta os caminhos padrão do Windows depois dos canais', async () => {
    const ambiente = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' };
    const brave = caminhosWindows(ambiente).find((c) => c.endsWith('brave.exe'))!;
    const tentadas: string[] = [];
    const navegador = {} as Browser;
    const aberto = await abrirNavegador({
      plataforma: 'win32',
      ambiente,
      existe: (c) => c === brave,
      lancar: async (o) => {
        tentadas.push(o.channel ?? o.executablePath!);
        if (o.executablePath !== brave) throw new Error('not found');
        return navegador;
      },
    });
    expect(aberto).toBe(navegador);
    expect(tentadas).toEqual(['msedge', 'chrome', brave]);
  });
  it('falha com mensagem própria quando nada abre', async () => {
    await expect(
      abrirNavegador({
        plataforma: 'linux',
        lancar: async () => {
          throw new Error('not found');
        },
      }),
    ).rejects.toThrow(/Não encontrei/);
  });
});
