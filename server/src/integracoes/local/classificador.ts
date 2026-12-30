/**
 * Classificador por exemplos, 100% local: compara a pergunta com o centro das
 * frases de cada intenção em `exemplos.ts`, usando radicais, grupos de sinônimos
 * e trigramas de caracteres, com peso maior para o que é raro. O centro
 * generaliza melhor que o exemplo isolado mais parecido (validação cruzada).
 */
import { EXEMPLOS_DE_INTENCAO } from './exemplos.js';
import type { Intencao } from './intencoes.js';
import { canonizar, normalizar } from './texto.js';

const VAZIAS = new Set(['a', 'o', 'as', 'os', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'e', 'que', 'eu', 'me', 'se', 'ai', 'la', 'ta', 'to', 'esse', 'essa', 'este', 'esta', 'desse', 'dessa', 'neste', 'nesta', 'aqui']);

/** Redução simples de plural, conjugação e gênero; basta que variações caiam no mesmo radical. */
export function radical(p: string): string {
  if (p.length <= 3 || p.startsWith('x')) return p;
  let r = p.replace(/(oes|aos|aes)$/, 'ao').replace(/ais$/, 'al').replace(/eis$/, 'el').replace(/([rz])es$/, '$1').replace(/ns$/, 'm').replace(/s$/, '');
  const sem = r.replace(/(amento|imento|mente|acao|icao|ancia|encia|ando|endo|indo|aram|eram|iram|arei|aria|ado|ido|ada|ida|ava|ou|eu|iu|ar|er|ir)$/, '');
  if (sem.length >= 3) r = sem;
  return r.length > 3 ? r.replace(/[aoe]$/, '') : r;
}

const GRUPOS: Record<string, string> = {
  pagar: 'pagar pago paguei pagamento recolher recolhimento quitar depositar acertar acerto desembolsar',
  imposto: 'imposto impostos tributo tributos encargo encargos contribuicao contribuicoes obrigacoes obrigacao guia guias darf dctfweb gfd',
  prazo: 'prazo prazos vence vencem vencimento vencimentos data datas quando limite calendario agenda atrasada atraso',
  erro: 'erro erros problema problemas divergencia divergencias inconsistencia inconsistencias pendencia pendencias pendente falha',
  pessoa: 'trabalhador trabalhadores funcionario funcionarios empregado empregados colaborador colaboradores pessoa pessoas pessoal equipe quadro alguem gente',
  mostrar: 'mostra mostre mostrar lista liste listar exibe exibir ver quero traz',
  salario: 'salario salarios remuneracao ganha ganhou ganham recebe recebeu receber liquido embolsou',
  saida: 'demitido demitidos demissao desligado desligamento rescisao rescisorias saiu sairam deixou',
  entrada: 'admitido admitidos admissao admissoes contratado contratados entrou entraram novo novos',
  conferir: 'conferir confere conferido conferencia certo certa correto correta errado confiar confiavel validar valida verificar revisa revisar bate batem batendo',
  rubrica: 'rubrica rubricas verba verbas lancamento lancamentos xrubrica',
  diferenca: 'diferenca diferente difere mudou variacao comparar compare comparativo versus aumentou caiu subiu cresceu',
  maior: 'mais maior maiores top pesa principal principais alto',
  estranho: 'estranho estranha esquisito esquisita suspeito suspeita anormal anomalia anomalias atencao padrao',
  corrigir: 'corrigir arrumar resolver ajustar incompleto aberto falta faltando',
  gerar: 'gerar gera gere emitir emite exportar exporta imprimir imprime baixar baixa montar monta pdf excel planilha relatorio relatorios',
  geral: 'panorama geral situacao estado saude quadro checklist',
  explicar: 'serve significa regra funciona calcula explica',
  documento: 'mensagem email whatsapp recado cobranca cobrar pedir pedido solicitacao rascunho',
};
const CONCEITO = new Map(Object.entries(GRUPOS).flatMap(([g, l]) => l.split(' ').map((p) => [p, g])));

function tracos(frase: string): Map<string, number> {
  const palavras = canonizar(normalizar(frase)).split(/[^a-z0-9-]+/).filter(Boolean);
  const t = new Map<string, number>();
  const somar = (k: string, v: number) => t.set(k, (t.get(k) ?? 0) + v);
  const radicais: string[] = [];
  for (const p of palavras) {
    const grupo = CONCEITO.get(p);
    if (grupo) somar(`g:${grupo}`, 1);
    if (VAZIAS.has(p)) continue;
    const r = radical(p);
    radicais.push(r);
    somar(`r:${r}`, 1);
    if (!p.startsWith('x')) {
      const borda = ` ${p} `;
      for (let i = 0; i + 3 <= borda.length; i++) somar(`t:${borda.slice(i, i + 3)}`, 0.25);
    }
  }
  for (let i = 1; i < radicais.length; i++) somar(`b:${radicais[i - 1]}_${radicais[i]}`, 0.6);
  return t;
}

export interface Exemplo {
  intencao: Intencao;
  frase: string;
}

export function todosOsExemplos(): Exemplo[] {
  return Object.entries(EXEMPLOS_DE_INTENCAO).flatMap(([i, fs]) => fs!.map((frase) => ({ intencao: i as Intencao, frase })));
}

export interface Nota {
  intencao: Intencao;
  nota: number;
}

export function treinar(exemplos: Exemplo[]): (frase: string) => Nota[] {
  const brutos = exemplos.map((e) => ({ ...e, t: tracos(e.frase) }));
  const df = new Map<string, number>();
  for (const e of brutos) for (const k of e.t.keys()) df.set(k, (df.get(k) ?? 0) + 1);
  const idf = (k: string) => Math.log((brutos.length + 1) / ((df.get(k) ?? 0) + 1)) + 0.2;
  const vetor = (t: Map<string, number>) => {
    const v = new Map([...t].map(([k, n]) => [k, n * idf(k)]));
    const norma = Math.hypot(...v.values()) || 1;
    for (const [k, x] of v) v.set(k, x / norma);
    return v;
  };
  const vetores = brutos.map((e) => ({ intencao: e.intencao, v: vetor(e.t) }));
  // o centro de cada intenção generaliza melhor que o exemplo isolado mais parecido
  const centros = new Map<Intencao, Map<string, number>>();
  for (const e of vetores) {
    let c = centros.get(e.intencao);
    if (!c) centros.set(e.intencao, (c = new Map()));
    for (const [k, x] of e.v) c.set(k, (c.get(k) ?? 0) + x);
  }
  for (const c of centros.values()) {
    const norma = Math.hypot(...c.values()) || 1;
    for (const [k, x] of c) c.set(k, x / norma);
  }
  return (frase) => {
    const q = vetor(tracos(frase));
    return [...centros]
      .map(([intencao, c]) => {
        let nota = 0;
        for (const [k, x] of q) nota += x * (c.get(k) ?? 0);
        return { intencao, nota };
      })
      .sort((x, y) => y.nota - x.nota);
  };
}

let treinado: ((frase: string) => Nota[]) | undefined;
export const classificar = (frase: string): Nota[] => (treinado ??= treinar(todosOsExemplos()))(frase);
