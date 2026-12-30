import type { Browser } from 'playwright-core';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { AvisoPortal } from './regras.js';

type Opcoes = { channel?: string; executablePath?: string };
export type AmbienteNavegador = {
  lancar?: (opcoes: Opcoes) => Promise<Browser>;
  existe?: (caminho: string) => boolean;
  plataforma?: NodeJS.Platform;
  ambiente?: NodeJS.ProcessEnv;
};

export function caminhosWindows(env: NodeJS.ProcessEnv) {
  const bases = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter((b): b is string => !!b);
  return [
    'Microsoft\\Edge\\Application\\msedge.exe',
    'Google\\Chrome\\Application\\chrome.exe',
    'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ].flatMap((resto) => bases.map((base) => win32.join(base, resto)));
}

export function causaDeFalha(erros: string[]) {
  const texto = erros.join('\n');
  if (/already (?:in use|running)|ProcessSingleton|SingletonLock|user data directory is already/i.test(texto))
    return 'O navegador já está em uso por outra automação. Feche as janelas abertas pelo sistema (ou reinicie o computador) e tente de novo.';
  if (/disallowed by the system admin|polic(?:y|ies)|blocked|EPERM|EACCES|access is denied|spawn UNKNOWN/i.test(texto))
    return 'O computador bloqueou a abertura do navegador (política da empresa ou antivírus). Peça ao responsável pela informática para liberar o Edge ou Chrome, ou use a opção manual.';
  if (/not found|doesn't exist|ENOENT/i.test(texto))
    return 'Não encontrei o Edge, o Chrome ou o Brave neste computador. Instale um deles ou use a opção manual.';
  return 'Não consegui abrir o Edge ou Chrome. Verifique a instalação do navegador e as permissões do computador.';
}

export async function abrirNavegador(amb: AmbienteNavegador = {}): Promise<Browser> {
  const lancar =
    amb.lancar ??
    (async (opcoes: Opcoes) => {
      const { chromium } = await import('playwright-core');
      return chromium.launch({ ...opcoes, headless: false, chromiumSandbox: true, timeout: 20000 });
    });
  const tentativas: Opcoes[] = [{ channel: 'msedge' }, { channel: 'chrome' }];
  if ((amb.plataforma ?? process.platform) === 'win32')
    tentativas.push(
      ...caminhosWindows(amb.ambiente ?? process.env)
        .filter(amb.existe ?? existsSync)
        .map((executablePath) => ({ executablePath })),
    );
  const erros: string[] = [];
  for (const opcoes of tentativas) {
    try {
      return await lancar(opcoes);
    } catch (e) {
      erros.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new AvisoPortal(causaDeFalha(erros));
}
