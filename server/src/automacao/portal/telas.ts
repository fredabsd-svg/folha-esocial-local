// Reconhecimento da tela exibida. Usa mais de um sinal (endereço, títulos, rótulos
// e controles) para que uma mudança isolada no portal não vire um palpite errado.
import type { Frame, Page } from 'playwright-core';
import { portalOficial, SEM_REGISTROS } from './regras.js';

export type Tela =
  | 'login'
  | 'selecao-perfil'
  | 'modulo'
  | 'inicio'
  | 'consulta'
  | 'solicitacao'
  | 'resultado'
  | 'sessao-expirada'
  | 'manutencao'
  | 'erro-portal'
  | 'aviso'
  | 'sem-permissao'
  | 'desconhecida';

export type SinaisTela = {
  url: string;
  titulos: string[];
  alertas: string[];
  erros: string[];
  dialogos: string[];
  opcoes: string[];
  botoes: string[];
  temSenha: boolean;
  temTabelaPedidos: boolean;
  temMenuDownload: boolean;
  texto: string;
};

export const SELETOR_DIALOGO = '[role="dialog"],[role="alertdialog"],.modal,.ui-dialog,.br-modal';
export const SELETOR_ERRO = '.alert-danger,.validation-summary-errors,.mensagem-erro';
export const NOME_DOWNLOAD = /^\s*Downloads?(?: de (?:arquivos|eventos|XML))?\s*$/i;

export function hostDeLogin(url: string) {
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'login.esocial.gov.br' || u.hostname === 'acesso.gov.br' || u.hostname.endsWith('.acesso.gov.br'))
    );
  } catch {
    return false;
  }
}

// Só o passado conta: "sua sessão vai expirar" é um aviso, não a perda da sessão.
const expirada =
  /sess[aã]o (?:do usu[aá]rio )?(?:foi )?(?:expirou|expirada|encerrada|finalizada)|(?:sua )?sess[aã]o n[aã]o (?:é|está) mais v[aá]lida|tempo de sess[aã]o (?:expirado|esgotado)|fa[cç]a (?:o )?login novamente/i;
const manutencao =
  /em manuten[cç][aã]o|(?:servi[cç]o|sistema|portal|eSocial)[^.]{0,30}indispon[ií]vel|temporariamente indispon[ií]vel|service unavailable/i;
const semPermissao =
  /n[aã]o (?:possui|tem) (?:permiss[aã]o|autoriza[cç][aã]o|poderes|perfil de acesso)|acesso (?:n[aã]o autorizado|negado)|usu[aá]rio sem permiss[aã]o/i;

export function classificarTela(s: SinaisTela): Tela {
  if (hostDeLogin(s.url)) return 'login';
  const caminho = (() => {
    try {
      return new URL(s.url).pathname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const destaque = [...s.titulos, ...s.alertas, ...s.erros, ...s.dialogos].join('\n');
  // Sem o menu, o corpo da página é a própria mensagem; com o menu, pode ser só um comunicado.
  const mensagem = s.temMenuDownload ? destaque : destaque + '\n' + s.texto;
  if (expirada.test(mensagem) || /sessao-?expirada|sessionexpired/.test(caminho)) return 'sessao-expirada';
  if (manutencao.test(s.temMenuDownload ? [...s.titulos, ...s.erros].join('\n') : mensagem) || /manutencao/.test(caminho))
    return 'manutencao';
  if (semPermissao.test(mensagem) || /acessonegado|semacesso|unauthorized|forbidden/.test(caminho)) return 'sem-permissao';
  if (s.erros.some((t) => t.trim()) || s.titulos.some((t) => /^\s*erro\b|ocorreu um erro/i.test(t))) return 'erro-portal';
  if (s.dialogos.length) return 'aviso';
  if (s.temSenha && !s.temMenuDownload) return 'login';
  if (/selecione (?:o )?seu perfil/i.test(s.texto)) return 'selecao-perfil';
  if (s.opcoes.some((o) => /todos os eventos entregues/i.test(o)) && s.botoes.some((b) => /^\s*salvar\s*$/i.test(b)))
    return 'solicitacao';
  const filtro = s.opcoes.some((o) => /todas as solicita[çc][õo]es registradas/i.test(o));
  if (s.temTabelaPedidos || (filtro && SEM_REGISTROS.test(s.texto))) return 'resultado';
  if (filtro && s.botoes.some((b) => /^\s*consultar\s*$/i.test(b))) return 'consulta';
  if (s.temMenuDownload) return 'inicio';
  if (s.botoes.some((b) => /^\s*(?:web )?geral\s*$/i.test(b)) || /selecione (?:o )?m[óo]dulo/i.test(s.texto))
    return 'modulo';
  return 'desconhecida';
}

export async function coletarSinais(area: Page | Frame): Promise<SinaisTela> {
  const dados = await area.evaluate(
    ([seletorDialogo, seletorErro]) => {
      const visiveis = (s: string) =>
        [...document.querySelectorAll<HTMLElement>(s)].filter((e) => {
          if (!e.getClientRects().length) return false;
          return getComputedStyle(e).visibility !== 'hidden';
        });
      const textos = (s: string) => visiveis(s).map((e) => (e.innerText || (e as HTMLInputElement).value || '').trim());
      return {
        titulos: [document.title, ...textos('h1,h2,h3,legend,.titulo,.page-title')].slice(0, 20),
        alertas: textos('.alert,[role="alert"],.mensagem').slice(0, 20),
        erros: textos(seletorErro).slice(0, 10),
        dialogos: textos(seletorDialogo).slice(0, 5),
        opcoes: visiveis('select').flatMap((s) => [...(s as HTMLSelectElement).options].map((o) => o.text)),
        botoes: textos('button,input[type=submit],input[type=button],a').slice(0, 200),
        temSenha: visiveis('input[type=password]').length > 0,
        temTabelaPedidos: visiveis('table').some(
          (t) => /tipo da solicita[çc][ãa]o/i.test(t.innerText) && /detalhamento/i.test(t.innerText),
        ),
        texto: (document.body?.innerText ?? '').slice(0, 4000),
      };
    },
    [SELETOR_DIALOGO, SELETOR_ERRO],
  );
  return { url: area.url(), temMenuDownload: dados.botoes.some((b) => NOME_DOWNLOAD.test(b)), ...dados };
}

const prioridade: Tela[] = [
  'sessao-expirada',
  'manutencao',
  'sem-permissao',
  'erro-portal',
  'aviso',
  'solicitacao',
  'resultado',
  'consulta',
  'selecao-perfil',
  'login',
  'inicio',
  'modulo',
  'desconhecida',
];

/** Classifica a janela inteira, incluindo quadros internos oficiais. Nunca lança erro. */
export async function reconhecerTela(pagina: Page): Promise<Tela> {
  if (hostDeLogin(pagina.url())) return 'login';
  if (!portalOficial(pagina.url())) return 'desconhecida';
  const telas: Tela[] = [];
  for (const quadro of pagina.frames()) {
    if (quadro !== pagina.mainFrame() && !portalOficial(quadro.url())) continue;
    const sinais = await coletarSinais(quadro).catch(() => null);
    if (sinais) telas.push(classificarTela(sinais));
  }
  return prioridade.find((t) => telas.includes(t)) ?? 'desconhecida';
}

export const sessaoPerdida = (tela: Tela) => tela === 'login' || tela === 'sessao-expirada';

export const orientacao: Record<Tela, string> = {
  login: 'O eSocial voltou para a tela de entrada. Entre novamente pelo Gov.br.',
  'sessao-expirada': 'A sessão do eSocial expirou. Entre novamente pelo Gov.br.',
  'selecao-perfil': 'O eSocial está na escolha de perfil. Selecione a empresa e o módulo Web Geral.',
  modulo: 'O eSocial está na escolha de módulo. Selecione o Web Geral.',
  inicio: 'Não encontrei a opção esperada no menu Download. Confira se o perfil permite usar o Download.',
  consulta: 'A tela de consulta de pedidos está diferente do esperado. Use a opção manual.',
  solicitacao: 'A tela de solicitação está diferente do esperado. Use a opção manual.',
  resultado: 'O resultado da consulta está diferente do esperado. Confira o painel de downloads do eSocial.',
  manutencao: 'O eSocial informa que está em manutenção ou indisponível. Tente novamente mais tarde.',
  'erro-portal': 'O eSocial exibiu uma mensagem de erro. Leia a mensagem no portal antes de tentar novamente.',
  aviso: 'Há um aviso aberto no eSocial que exige sua decisão. Leia e responda no portal antes de retomar.',
  'sem-permissao':
    'O eSocial informa falta de permissão. Confira se a procuração ou o perfil autoriza o Download para esta empresa.',
  desconhecida:
    'Não reconheci a tela do eSocial. Confira a empresa, o módulo Web Geral e as permissões de Download. Use a opção manual se o portal mudou.',
};
