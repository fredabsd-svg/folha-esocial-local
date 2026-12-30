/**
 * Retrato compacto e determinístico da empresa na competência ativa. Vai junto da
 * última pergunta para o modelo não gastar rodadas descobrindo o que existe.
 */
import type { Tabelas } from '../calculo/tabelas.js';
import type { Armazenamento } from '../db/armazenamento.js';
import { versoesTabela } from '../dominio/cadastros.js';
import { Dados, num } from '../dominio/dados.js';
import { montarFolha } from '../dominio/folha.js';

export const LIMITE_CONTEXTO = 2500;

const reais = (centavos: number) =>
  (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

function contar(itens: string[], maximo = 6): string {
  const mapa = new Map<string, number>();
  for (const i of itens) mapa.set(i, (mapa.get(i) ?? 0) + 1);
  const ordenado = [...mapa].sort((a, b) => b[1] - a[1]);
  const resto = ordenado.slice(maximo).reduce((s, [, n]) => s + n, 0);
  return [...ordenado.slice(0, maximo).map(([t, n]) => `${t}: ${n}`), ...(resto ? [`outros: ${resto}`] : [])].join('; ');
}

export function montarContexto(
  arm: Armazenamento,
  tab: Tabelas,
  empresa: string,
  competencia: string | undefined,
  hoje = new Date(),
): string {
  const d = new Dados(arm.db, empresa);
  const comps = [...d.competencias()].sort().reverse();
  const linhas = [
    `Hoje: ${hoje.toLocaleDateString('pt-BR')}.`,
    `Competências importadas (${comps.length}): ${comps.slice(0, 14).join(', ') || 'nenhuma [AUSENTE]'}${comps.length > 14 ? ` e mais ${comps.length - 14}` : ''}.`,
    `Competência ativa: ${competencia ?? 'nenhuma'}.`,
  ];
  const ausentes: string[] = [];
  const temTabela = (tipo: string) => [...versoesTabela(d, tipo).values()].filter((v) => v.length).length;
  const s1010 = temTabela('S-1010');
  linhas.push(`Tabelas do empregador: S-1010 com ${s1010} rubricas.`);
  if (!temTabela('S-1000')) ausentes.push('S-1000');
  if (!s1010) ausentes.push('S-1010');

  if (competencia && /^\d{4}(-\d{2})?$/.test(competencia)) {
    const ind = competencia.length === 4 ? '2' : '1';
    const folha = montarFolha(d, tab, competencia, ind);
    const fech = [...d.doPeriodo('S-1299', competencia, ind), ...d.doPeriodo('S-1298', competencia, ind)]
      .sort((a, b) => a.ordem.localeCompare(b.ordem))
      .pop();
    linhas.push(
      `Fechamento de ${competencia}: ${fech ? (fech.tipo === 'S-1299' ? 'fechada [XML]' : 'reaberta [XML]') : 'sem S-1299 [AUSENTE]'}.`,
      `Trabalhadores na folha: ${folha.length}.`,
    );
    const total = (rotulo: string, k: 'proventos' | 'descontos' | 'liquido' | 'pago', selo: string) => {
      const incompleto =
        !folha.length || folha.some((t) => num(t[k]) == null || (k === 'pago' && t.dms.some((dm) => num(dm.pago) == null)));
      return `${rotulo}: ${incompleto ? '[AUSENTE] (documentação incompleta, não é zero)' : `${reais(folha.reduce((s, t) => s + Math.round(num(t[k])! * 100), 0))} ${selo}`}`;
    };
    linhas.push(
      [
        total('Proventos', 'proventos', '[CALC]'),
        total('Descontos', 'descontos', '[CALC]'),
        total('Líquido', 'liquido', '[CALC]'),
        total('Pago no S-1210', 'pago', '[XML]'),
      ].join('. ') + '.',
    );
    const diverg = folha.flatMap((t) => t.conferencias.filter((c) => c.status === 'divergente').map((c) => c.titulo));
    const pend = folha.flatMap((t) => t.pendencias.filter((p) => p.nivel !== 'info').map((p) => p.categoria.replace(/_/g, ' ')));
    linhas.push(
      diverg.length ? `Conferências divergentes (${diverg.length}): ${contar(diverg)}.` : `Conferências divergentes: ${folha.length ? '0' : '[AUSENTE]'}.`,
      pend.length ? `Pendências (${pend.length}): ${contar(pend)}.` : `Pendências: ${folha.length ? '0' : '[AUSENTE]'}.`,
    );
    for (const tipo of ['S-5011', 'S-5012', 'S-5013'] as const) {
      if (!d.doPeriodo(tipo, competencia, ind).length) ausentes.push(`${tipo} de ${competencia}`);
    }
    const vigentes = [
      ['INSS', tab.inss(competencia)?.id],
      ['IRRF', tab.irrf(competencia)?.id],
      ['FGTS', tab.fgts(competencia)?.id],
    ];
    linhas.push(`Tabelas legais vigentes: ${vigentes.map(([n, id]) => `${n} ${id ?? '[AUSENTE]'}`).join(', ')}.`);
  }
  linhas.push(`Eventos ausentes relevantes: ${ausentes.join(', ') || 'nenhum dos principais'}.`);
  return linhas.join('\n').slice(0, LIMITE_CONTEXTO);
}
