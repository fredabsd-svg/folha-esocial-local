import { cent } from '../../calculo/regras.js';
import type { TrabalhadorFolha } from '../../dominio/folha.js';
import { compBr, lerLimite, somaCent, somaEstrita, total, valor, type Analise, type Valor } from './comum.js';

export const CRITERIOS = ['proventos', 'liquido', 'descontos', 'inss', 'fgts', 'irrf', 'horas_extras'] as const;
type Criterio = (typeof CRITERIOS)[number];

/** Natureza "Horas extraordinárias" da Tabela 03 do eSocial. */
const NAT_HORAS_EXTRAS = '1003';

/** `null` = o trabalhador não tem lançamento desse tipo (não entra nem torna o total parcial). */
function medir(t: TrabalhadorFolha, criterio: Criterio): Valor | null {
  const itens = t.dms.flatMap((d) => d.itens);
  switch (criterio) {
    case 'proventos':
      return total(t.proventos);
    case 'descontos':
      return total(t.descontos);
    case 'liquido':
      return valor(t.liquido);
    case 'fgts': {
      const v = valor(t.bases.fgtsCalc);
      return v.ressalvas ? { valor: null, selo: 'AUSENTE', motivo: v.ressalvas.join('; ') } : v;
    }
    case 'inss':
    case 'irrf': {
      const v = valor(t.bases[criterio === 'inss' ? 'inssTotalRubricas' : 'irrfTotalRetido']);
      const incidenciaConhecida = itens.every((i) => (criterio === 'inss' ? i.rub.cp : i.rub.ir) !== undefined && i.rub.tp);
      if (!incidenciaConhecida) return { valor: null, selo: 'AUSENTE', motivo: 'Há rubrica com incidência desconhecida' };
      return v.valor === null ? null : v;
    }
    case 'horas_extras': {
      const he = itens.filter((i) => i.rub.nat === NAT_HORAS_EXTRAS && i.rub.tp === '1');
      if (itens.some((i) => !i.rub.nat || !i.rub.tp)) return { valor: null, selo: 'AUSENTE', motivo: 'Há rubrica sem natureza conhecida' };
      if (!he.length) return null;
      if (he.some((i) => i.vNum === null)) return { valor: null, selo: 'AUSENTE', motivo: 'Lançamento de hora extra sem valor' };
      return { valor: somaCent(he.map((i) => i.vNum!)), selo: he.length === 1 ? 'XML' : 'CALC' };
    }
  }
}

export function rankingFolha(a: Analise, args: Record<string, unknown>) {
  const criterio = args.criterio as Criterio;
  if (!CRITERIOS.includes(criterio)) throw new Error(`Informe o critério: ${CRITERIOS.join(', ')}.`);
  const per = a.competencia(args.competencia);
  const ordem = /^(menor|menores|asc|crescente)$/i.test(String(args.ordem ?? '')) ? 'menores' : 'maiores';
  const limite = lerLimite(args.limite, 10, 100);
  const folha = a.folha(per);
  const medidos = folha.map((t) => ({ t, v: medir(t, criterio) }));
  const comValor = medidos.filter((m) => m.v && m.v.valor !== null) as Array<{ t: TrabalhadorFolha; v: Valor }>;
  const incompletos = medidos.filter((m) => m.v && m.v.valor === null) as Array<{ t: TrabalhadorFolha; v: Valor }>;
  const soma = somaEstrita(
    [...comValor, ...incompletos].map((m) => m.v),
    !folha.length ? `Não há remuneração importada em ${compBr(per)}` : 'Nenhum trabalhador com lançamento deste tipo',
  );
  comValor.sort((x, y) => (ordem === 'maiores' ? y.v.valor! - x.v.valor! : x.v.valor! - y.v.valor!) || x.t.cpf.localeCompare(y.t.cpf));
  a.previa(`Resumo da folha (${compBr(per)})`, 'resumo', per);
  let posicao = 0;
  return {
    competencia: per,
    criterio,
    ordem,
    origemDoCriterio:
      criterio === 'fgts'
        ? 'Depósito de FGTS recalculado pelo sistema.'
        : criterio === 'inss' || criterio === 'irrf'
          ? 'Valor descontado nas rubricas da folha.'
          : criterio === 'horas_extras'
            ? `Rubricas de provento com natureza ${NAT_HORAS_EXTRAS} (horas extraordinárias); o DSR sobre horas extras não entra.`
            : 'Total das rubricas da folha.',
    trabalhadoresNaFolha: folha.length,
    total: soma,
    qtdComValor: comValor.length,
    qtdSemLancamento: medidos.filter((m) => !m.v).length,
    posicoes: comValor.slice(0, limite).map((m, i) => {
      // empate mantém a mesma posição
      if (i === 0 || m.v.valor !== comValor[i - 1].v.valor) posicao = i + 1;
      return {
        posicao,
        trabalhador: a.ref(m.t.cpf, m.t.matricula),
        ...m.v,
        participacaoPercentual: soma.valor ? Math.round((cent(m.v.valor!) / cent(soma.valor)) * 10000) / 100 : null,
        ...(criterio === 'fgts' ? { fgtsNoESocial: valor(m.t.bases.fgtsDepXml) } : {}),
      };
    }),
    semDados: { total: incompletos.length, itens: incompletos.slice(0, 20).map((m) => ({ trabalhador: a.ref(m.t.cpf, m.t.matricula), motivo: m.v.motivo })) },
  };
}
