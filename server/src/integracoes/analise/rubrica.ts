import { descricaoTipo, rubrica, versoesTabela, vigenteEm } from '../../dominio/cadastros.js';
import { num, vx, type EvCarregado } from '../../dominio/dados.js';
import { INC_CP, INC_FGTS, INC_IRRF, NAT_RUBR } from '../../esocial/catalogo.js';
import { desc, txt, um } from '../../xml/arvore.js';
import { compBr, normalizar, somaEstrita, texto, valor, type Analise, type Valor } from './comum.js';

interface Lancamento extends Valor {
  chave: string;
  cpf: string;
  per: string;
  quantidade: number | null;
}

const MAX_PESSOAS = 50;
const MAX_HISTORICO = 12;

/** Rubricas lançadas em S-1200 e nas verbas de S-2299/S-2399, com a mesma competência usada na folha. */
function lancamentos(a: Analise): Lancamento[] {
  return a.d.memo('analise:lancamentos', () => {
    const r: Lancamento[] = [];
    const ler = (ev: EvCarregado, per: string | undefined) => {
      if (!per || !ev.cpf) return;
      for (const it of [...desc(ev.raiz, 'itensRemun'), ...desc(ev.raiz, 'detVerbas')]) {
        r.push({
          chave: `${txt(it, 'codRubr') ?? ''}|${txt(it, 'ideTabRubr') ?? ''}`,
          cpf: ev.cpf,
          per,
          quantidade: num(vx(ev, um(it, 'qtdRubr'), 'quantidade')),
          ...valor(vx(ev, um(it, 'vrRubr'), 'moeda')),
        });
      }
    };
    for (const ev of a.d.todos('S-1200')) ler(ev, ev.perApur);
    for (const tipo of ['S-2299', 'S-2399']) for (const ev of a.d.todos(tipo)) ler(ev, ev.dataRef?.slice(0, 7));
    return r;
  });
}

export function consultarRubrica(a: Analise, args: Record<string, unknown>) {
  const busca = typeof args.busca === 'string' || typeof args.busca === 'number' ? String(args.busca).trim() : '';
  if (!busca) throw new Error('Informe o código ou parte da descrição da rubrica em "busca".');
  const per = a.competencia(args.competencia);
  const todos = lancamentos(a);
  const porChave = new Map<string, Lancamento[]>();
  for (const chave of versoesTabela(a.d, 'S-1010').keys()) porChave.set(chave, []);
  for (const l of todos) {
    let lista = porChave.get(l.chave);
    if (!lista) porChave.set(l.chave, (lista = []));
    lista.push(l);
  }
  const info = (chave: string) => {
    const [cod, tabela] = chave.split('|');
    const usadas = porChave.get(chave)!.map((l) => l.per);
    const ultima = usadas.reduce<string | undefined>((m, p) => (!m || p > m ? p : m), undefined);
    return { cod, tabela, ultima, rub: rubrica(a.d, cod, tabela, usadas.includes(per) ? per : (ultima ?? per)) };
  };
  const alvo = normalizar(busca);
  const chaves = [...porChave.keys()];
  let achadas = chaves.filter((c) => normalizar(c.split('|')[0]) === alvo);
  if (!achadas.length) {
    const partes = alvo.split(' ');
    achadas = chaves.filter((c) => {
      const { rub } = info(c);
      const alvoTexto = normalizar(`${rub.dsc.v ?? ''} ${rub.nat ? (NAT_RUBR[rub.nat] ?? '') : ''}`);
      return partes.every((p) => alvoTexto.includes(p));
    });
  }
  if (!achadas.length) return { encontrado: false, motivo: 'Nenhuma rubrica do cadastro (S-1010) ou da folha corresponde à busca.' };
  achadas.sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true }));
  a.acao('Relatório de rubricas por competência', '#/relatorios/rubricas_competencia');

  const totalDe = (ls: Lancamento[]) => somaEstrita(ls, 'Rubrica sem lançamento na competência');
  if (achadas.length > 1) {
    return {
      encontrado: true,
      motivo: 'Mais de uma rubrica corresponde à busca. Informe o código.',
      competencia: per,
      totalCandidatos: achadas.length,
      rubricas: achadas.slice(0, 30).map((c) => {
        const i = info(c);
        return {
          codigo: i.cod,
          tabela: i.tabela,
          descricao: texto(i.rub.dsc).valor,
          totalNaCompetencia: totalDe(porChave.get(c)!.filter((l) => l.per === per)),
          ultimaCompetenciaComLancamento: i.ultima ?? null,
        };
      }),
    };
  }

  const [chave] = achadas;
  const i = info(chave);
  const ls = porChave.get(chave)!;
  const versao = vigenteEm(versoesTabela(a.d, 'S-1010').get(chave), per);
  const naComp = ls.filter((l) => l.per === per);
  const porPessoa = new Map<string, Lancamento[]>();
  for (const l of naComp) porPessoa.set(l.cpf, [...(porPessoa.get(l.cpf) ?? []), l]);
  const quem = [...porPessoa].map(([cpf, itens]) => ({
    ...a.ref(cpf),
    ...(itens.length === 1 ? { valor: itens[0].valor, selo: itens[0].selo, motivo: itens[0].motivo } : totalDe(itens)),
    quantidade: itens.length === 1 ? itens[0].quantidade : null,
    lancamentos: itens.length,
  }));
  quem.sort((x, y) => (y.valor ?? -Infinity) - (x.valor ?? -Infinity));
  a.previa(`Resumo da folha (${compBr(per)})`, 'resumo', per);
  const comps = [...new Set(ls.map((l) => l.per))].sort().reverse();
  const inc = (t: Record<string, string>, c?: string) => (c === undefined ? null : { codigo: c, descricao: t[c.padStart(2, '0')] ?? null });
  return {
    encontrado: true,
    rubrica: {
      codigo: i.cod,
      tabela: i.tabela,
      descricao: texto(i.rub.dsc),
      tipo: i.rub.tp ? descricaoTipo(i.rub.tp) : null,
      natureza: i.rub.nat ? { codigo: i.rub.nat, descricao: NAT_RUBR[i.rub.nat] ?? null } : null,
      incidencias: { inss: inc(INC_CP, i.rub.cp), irrf: inc(INC_IRRF, i.rub.ir), fgts: inc(INC_FGTS, i.rub.fgts) },
      cadastro: versao
        ? { evento: 'S-1010', inicioValidade: versao.ini, fimValidade: versao.fim ?? null }
        : { evento: null, motivo: `S-1010 vigente em ${compBr(per)} não importado${i.rub.encontrada ? '; dados vindos do recibo do eSocial' : ''}` },
    },
    competencia: per,
    total: totalDe(naComp),
    totalTrabalhadores: quem.length,
    trabalhadores: quem.slice(0, MAX_PESSOAS),
    historico: comps.slice(0, MAX_HISTORICO).map((c) => {
      const itens = ls.filter((l) => l.per === c);
      return { competencia: c, total: totalDe(itens), qtdTrabalhadores: new Set(itens.map((l) => l.cpf)).size };
    }),
    totalCompetencias: comps.length,
  };
}
