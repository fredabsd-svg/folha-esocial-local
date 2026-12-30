import { erroPeriodoPortal } from '../../compartilhado/periodo-portal.js';

export type PedidoWeb = {
  empresa: string;
  documento: string;
  perfil?: string;
  inicio: string;
  fim: string;
  somenteConsulta: boolean;
};
export type FaseWeb = 'login' | 'perfil' | 'consulta' | 'solicitando' | 'aguardando' | 'baixando';
export type Progresso = (fase: FaseWeb, mensagem: string, detalhe?: { proximaConsulta: string }) => void;

export class AvisoPortal extends Error {
  /** Texto sem dado pessoal que o usuário pode enviar ao suporte. */
  diagnostico?: string;
}

export const br = (iso: string) => iso.split('-').reverse().join('/');
export const normal = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const periodo = /^todos os eventos entregues (?:em (?:um )?(?:determinado )?|no )periodo$/;
export const TIPO_PERIODO = /^\s*Todos os eventos entregues (?:em (?:um )?(?:determinado )?|no )per[ií]odo\s*$/i;
export const FILTRO_TODAS = /^\s*Todas as solicitações registradas\s*$/i;
export const SEM_REGISTROS =
  /nenhum(?:a)? (?:registro|solicitação|resultado) (?:foi )?(?:encontrad[oa]|registrad[oa])|não (?:há|existem) solicitações/i;
export const painelIlegivel =
  'A tabela de pedidos do eSocial veio em um formato que não reconheço. Confira o painel de downloads ou use a opção manual.';

export function validarDatas(inicio: string, fim: string, agora = Date.now()) {
  const erro = erroPeriodoPortal(inicio, fim, agora);
  if (erro) throw new AvisoPortal(erro);
}

export function portalOficial(url: string) {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    !u.port &&
    !u.username &&
    !u.password &&
    ['www.esocial.gov.br', 'portal.esocial.gov.br', 'esocial.gov.br', 'webgeral.esocial.gov.br'].includes(u.hostname)
  );
}

// Só compara o empregador exibido no cabeçalho. Desconsidera documentos de
// trabalhadores, do usuário conectado e do solicitante nas linhas de resultado.
export function perfilCorreto(cabecalho: string, documento: string) {
  const texto = cabecalho.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().trim();
  const parte = texto.split(
    /\b(?:EMPREGADOR(?:\s*\/\s*CONTRIBUINTE)?|REPRESENTADO|CONTRIBUINTE)(?:\s*\((?:CPF|CNPJ)\))?(?:\s*[:\-]\s*|[ \t]*\n[ \t]*|\s+(?=\d))/,
  );
  const alvo = (parte.length > 1 ? parte.at(-1)! : texto).split(/\b(?:USUARIO|PROCURADOR|RESPONSAVEL|TITULAR)\s*[:\-]/)[0];
  const cnpjs = alvo.match(/\b[A-Z0-9]{2}\.?[A-Z0-9]{3}\.?[A-Z0-9]{3}\/?[A-Z0-9]{4}-?\d{2}\b/g) ?? [];
  if (parte.length !== 2 || (documento.length === 11 && cnpjs.length)) return false;
  const docs = documento.length === 11 ? (alvo.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g) ?? []) : cnpjs;
  const unicos = new Set(docs.map((x) => x.replace(/[./-]/g, '')));
  return unicos.size === 1 && [...unicos][0].slice(0, documento.length) === documento;
}

export function classificarLinhas(linhas: string[][], pedido: PedidoWeb) {
  const ativas: number[] = [];
  let pendente = false;
  for (const [i, cols] of linhas.entries()) {
    if (cols.length === 1 && /nenhum|sem registros/i.test(cols[0])) continue;
    if (cols.length < 7) throw new AvisoPortal(painelIlegivel);
    const tipo = normal(cols[2]);
    if (!periodo.test(tipo)) {
      if (!tipo || /entregues|periodo/.test(tipo))
        throw new AvisoPortal('Filtro de período não reconhecido. Confira os pedidos no eSocial.');
      continue;
    }
    const situacao = normal(cols[4]);
    if (/expirad|cancelad|excedido|nenhum evento|sem eventos|erro/.test(situacao)) {
      if (
        cols[3].includes(br(pedido.inicio)) &&
        cols[3].includes(br(pedido.fim)) &&
        /excedido|nenhum evento|sem eventos/.test(situacao)
      )
        throw new AvisoPortal('O portal indicou volume excedido ou ausência de eventos. Revise o intervalo.');
      continue;
    }
    if (/^baixad[oa]$/.test(situacao)) continue;
    const datas = cols[3].match(/\d{2}\/\d{2}\/\d{4}/g) ?? [];
    if (datas.length !== 2 || datas[0] !== br(pedido.inicio) || datas[1] !== br(pedido.fim)) {
      // Pedido pronto de outro período não está em processamento e não impede um novo.
      // Sem as duas datas legíveis ele ainda pode ser o nosso: nesse caso, bloqueia.
      if (datas.length !== 2 || !/^disponivel( para baixar| para download)?$/.test(situacao)) pendente = true;
      continue;
    }
    if (!/^(disponivel( para baixar| para download)?|solicitad[oa]|em processamento|processando)$/.test(situacao))
      throw new AvisoPortal('Situação não reconhecida. Confira o pedido no painel de downloads.');
    ativas.push(i);
  }
  if (ativas.length > 1) throw new AvisoPortal('Mais de um pedido corresponde ao período. Confira no portal.');
  if (!ativas.length && pendente)
    throw new AvisoPortal(
      'Já existe uma solicitação de outro período ou com datas não reconhecidas. Confira o painel do eSocial.',
    );
  if (!ativas.length) return null;
  const i = ativas[0];
  return { i, disponivel: normal(linhas[i][4]).startsWith('disponivel') };
}
