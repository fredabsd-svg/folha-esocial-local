// Diagnóstico para o suporte. Só entram a tela reconhecida, o endereço sem
// parâmetros, rótulos de uma lista fixa e contagens: nada digitado ou exibido sobre pessoas.
import type { BrowserContext, Page } from 'playwright-core';
import type { FaseWeb } from './regras.js';
import { portalOficial } from './regras.js';
import { reconhecerTela } from './telas.js';

const ROTULOS = [
  'Download',
  'Downloads',
  'Consulta',
  'Solicitação',
  'Nova Solicitação',
  'Consultar',
  'Consultar Solicitações',
  'Painel de Download',
  'Salvar',
  'Geral',
  'Web Geral',
  'Continuar',
  'Empregador',
  'Trabalhador',
  'Folha de Pagamentos',
  'Menu',
  'Sair',
];

export function enderecoSemDados(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return '(endereço não seguro)';
    const caminho = u.pathname
      .split('/')
      .map((p) => (/\d{3}|@|%|^.{33,}$/.test(p) ? '…' : p))
      .join('/');
    return u.origin + caminho;
  } catch {
    return '(endereço ilegível)';
  }
}

export async function gerarDiagnostico(ctx: BrowserContext, pagina: Page | undefined, etapa: FaseWeb) {
  const linhas = ['Diagnóstico da busca no eSocial (sem dados pessoais)', 'Etapa: ' + etapa];
  try {
    const abertas = ctx.pages();
    linhas.push('Abas abertas: ' + abertas.length);
    const p = pagina && !pagina.isClosed() ? pagina : abertas.at(-1);
    if (!p) return [...linhas, 'Janela fechada.'].join('\n');
    linhas.push('Tela reconhecida: ' + (await reconhecerTela(p)), 'Endereço: ' + enderecoSemDados(p.url()));
    if (portalOficial(p.url())) {
      const c = await p.evaluate((rotulos) => {
        const textos = [...document.querySelectorAll<HTMLElement>('a,button,[role="menuitem"],input[type=submit]')].map(
          (e) => (e.textContent || (e as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim().toLowerCase(),
        );
        const n = (s: string) => document.querySelectorAll(s).length;
        return {
          rotulos: rotulos.filter((r) => textos.includes(r.toLowerCase())),
          contagens: `tabelas ${n('table')}, linhas ${n('tbody tr')}, formulários ${n('form')}, listas ${n('select')}, quadros ${n('iframe')}, paginação ${n('.pagination a')}`,
        };
      }, ROTULOS);
      linhas.push('Opções reconhecidas: ' + (c.rotulos.join(', ') || 'nenhuma'), 'Contagens: ' + c.contagens);
    }
  } catch {
    linhas.push('Não foi possível ler a janela.');
  }
  return linhas.join('\n');
}
