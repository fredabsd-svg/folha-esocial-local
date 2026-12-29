/**
 * Relatórios baseados na folha da competência: extrato mensal, movimentos,
 * recibo de pagamento, relação de líquidos, resumo mensal e divergências.
 */
import { arred, somar, ultimoDiaMes } from '../calculo/regras.js';
import type { Campo, Documento, Linha, Val } from '../compartilhado/tipos.js';
import { cadastro, descricaoTipo } from '../dominio/cadastros.js';
import { num, va, vc } from '../dominio/dados.js';
import { type Conferencia, descricaoCategoria, type ItemRem, montarFolha, type TrabalhadorFolha } from '../dominio/folha.js';
import { descrever, descreverCr, NAT_RUBR, UND_SAL_FIXO } from '../esocial/catalogo.js';
import { desc, txt } from '../xml/arvore.js';
import {
  col,
  contarPendencias,
  type Contexto,
  documentoBase,
  exigir,
  filtrarTrabalhador,
  grupoDe,
  linha,
  mascararCpf,
  ordenar,
} from './base.js';

const CR_DCTFWEB_FALLBACK: Record<string, string> = {
  '108201': 'CP Segurados — Empregados / Avulsos',
  '108221': 'CP Segurados — Empregados / Avulsos (13º salário)',
  '109901': 'CP Segurados — Contribuintes Individuais (11%)',
  '109902': 'CP Segurados — Contribuintes Individuais (20%)',
  '113801': 'CP Patronal — Empregados / Avulsos',
  '113821': 'CP Patronal — Empregados / Avulsos (13º salário)',
  '114101': 'CP Patronal — Contribuintes Individuais',
  '117001': 'Salário-Educação (Terceiros)',
  '117601': 'INCRA (Terceiros)',
  '118101': 'SENAI (Terceiros)',
  '118401': 'SESI (Terceiros)',
  '119101': 'SENAC (Terceiros)',
  '119601': 'SESC (Terceiros)',
  '120001': 'SEBRAE (Terceiros)',
  '121801': 'SEST (Terceiros)',
  '122101': 'SENAT (Terceiros)',
  '164601': 'CP Patronal — GILRAT / SAT',
  '164621': 'CP Patronal — GILRAT / SAT (13º salário)',
  '056107': 'IRRF — Rendimento do Trabalho Assalariado (Mensal)',
  '056108': 'IRRF — Rendimento do Trabalho Assalariado (13º Salário)',
  '056109': 'IRRF — Trabalho Assalariado (Rescisão)',
  '056110': 'IRRF — Trabalho Assalariado (Férias)',
  '056111': 'IRRF — Trabalho Assalariado (Empregado Doméstico)',
  '056112': 'IRRF — Trabalho Assalariado (13º Doméstico)',
  '056113': 'IRRF — Trabalho Assalariado (Férias Doméstico)',
  '058806': 'IRRF — Rendimento do Trabalho Sem Vínculo Empregatício',
  '188901': 'IRRF — Rendimentos Recebidos Acumuladamente (RRA)',
  '356201': 'IRRF — Participação nos Lucros ou Resultados (PLR)',
};

function descreverCrSeguro(codigo?: string | null): string {
  if (!codigo) return '';
  const descCat = descreverCr(codigo);
  if (descCat && descCat !== codigo) return descCat;
  return CR_DCTFWEB_FALLBACK[codigo] ? `${codigo} - ${CR_DCTFWEB_FALLBACK[codigo]}` : codigo;
}

const STATUS: Record<string, string> = {
  ok: 'Confere',
  arredondamento: 'Diferença de arredondamento',
  divergente: 'DIVERGENTE',
  incompleto: 'Conferência incompleta',
  sem_referencia: 'Sem valor no XML para comparar',
  nao_aplicavel: 'Não aplicável',
};

function folha(cx: Contexto): TrabalhadorFolha[] {
  exigir(cx.p, 'competencia');
  const lista = montarFolha(cx.d, cx.tab, cx.p.competencia!, cx.p.indApuracao ?? '1');
  return ordenar(filtrarTrabalhador(lista, cx.p.trabalhador), cx.p.ordenar);
}

/** Referência = quantidade (qtdRubr) ou, na falta, fator (fatorRubr); sem nenhum dos dois, "não se aplica". */
const referencia = (i: ItemRem): Val | null => (i.qtd.v !== null ? i.qtd : i.fator.v !== null ? i.fator : null);

function camposTrabalhador(t: TrabalhadorFolha, mascarar?: boolean): Campo[] {
  const und = t.contrato.undSalFixo.v as string | undefined;
  return [
    { rotulo: 'Trabalhador', val: t.nome },
    { rotulo: 'CPF', val: mascararCpf(t.cpfVal, mascarar) },
    { rotulo: 'Matrícula', val: t.matriculaVal },
    { rotulo: 'Categoria', val: t.categoria ? ({ ...t.dms[0]?.codCateg, v: descricaoCategoria(t.categoria) } as Val) : t.contrato.codCateg },
    { rotulo: 'Admissão', val: t.contrato.dtAdm },
    { rotulo: 'Situação na competência', val: t.situacao },
    { rotulo: 'Cargo', val: t.contrato.cargo },
    { rotulo: 'CBO', val: t.contrato.cbo },
    { rotulo: 'Salário contratual', val: t.contrato.salario },
    { rotulo: 'Unidade do salário', val: und ? { ...t.contrato.undSalFixo, v: descrever(UND_SAL_FIXO, und) } : t.contrato.undSalFixo },
    { rotulo: 'Estabelecimento / lotação', val: [t.estab, t.lotacao].filter(Boolean).join(' / ') || '—' },
    { rotulo: 'Dependentes para IRRF', val: t.dependentes },
  ];
}

function tabelaConferencias(conf: Conferencia[]) {
  return {
    colunas: [col('conf', 'Conferência'), col('calc', 'Calculado', 'moeda'), col('xml', 'Informado no XML', 'moeda'), col('dif', 'Diferença', 'moeda'), col('sit', 'Situação')],
    linhas: conf.map((c) =>
      linha({
        conf: c.titulo + (c.obs ? ` — ${c.obs}` : ''),
        calc: c.calculado,
        xml: c.referencias.find((r) => r.val.v !== null)?.val ?? c.referencias[0]?.val ?? null,
        dif: c.diferenca,
        sit: STATUS[c.status] ?? c.status,
      }),
    ),
  };
}

// ------------------------------------------------------------------ Extrato mensal
export function extratoMensal(cx: Contexto): Documento {
  const eh13 = cx.p.indApuracao === '2';
  const doc = documentoBase(cx, 'extrato', eh13 ? 'Extrato do 13º salário' : 'Extrato mensal da folha');
  const lista = folha(cx);
  lista.forEach((t, idx) => {
    doc.blocos.push({
      titulo: `${t.nome.v ?? 'Trabalhador sem nome'} — matrícula ${t.matricula ?? '—'}`,
      campos: camposTrabalhador(t, cx.p.mascararCpf),
      colunasCampos: 4,
      quebraPagina: idx > 0,
    });
    const linhas: Linha[] = [];
    for (const dm of t.dms) {
      linhas.push(linha({ cod: `Demonstrativo ${dm.ideDmDev} (${dm.origem})` }, 'grupo'));
      for (const i of dm.itens) {
        if (!cx.p.incluirInformativas && (i.rub.tp === '3' || i.rub.tp === '4')) continue;
        linhas.push(
          linha({
            cod: i.codRubr,
            dsc: i.rub.dsc,
            nat: i.rub.natRubr,
            tipo: descricaoTipo(i.rub.tp),
            ref: referencia(i),
            valor: i.valor,
            inc: [i.rub.cp, i.rub.ir, i.rub.fgts].map((x) => x ?? '?').join(' / '),
            per: i.perRef ?? '',
          }),
        );
      }
      linhas.push(linha({ dsc: 'Proventos', valor: dm.proventos }, 'subtotal'));
      linhas.push(linha({ dsc: 'Descontos', valor: dm.descontos }, 'subtotal'));
      linhas.push(linha({ dsc: 'Líquido calculado', valor: dm.liquido }, 'subtotal'));
      linhas.push(linha({ dsc: 'Líquido pago (S-1210)', valor: dm.pago, ref: dm.dtPgto }, 'subtotal'));
    }
    doc.blocos.push({
      titulo: 'Rubricas',
      tabela: {
        colunas: [
          col('cod', 'Cód.'),
          col('dsc', 'Descrição'),
          col('nat', 'Natureza'),
          col('tipo', 'Tipo'),
          col('ref', 'Referência', 'quantidade'),
          col('valor', 'Valor', 'moeda'),
          col('inc', 'Incid. CP/IRRF/FGTS'),
          col('per', 'Per. ref.'),
        ],
        linhas,
      },
    });
    const b = t.bases;
    const camposBases: Campo[] = [
      { rotulo: 'Total de proventos', val: t.proventos },
      { rotulo: 'Total de descontos', val: t.descontos },
      { rotulo: 'Líquido calculado', val: t.liquido },
      { rotulo: 'Líquido pago (S-1210)', val: t.pago },
      { rotulo: eh13 ? 'Base do INSS 13º (S-5001)' : 'Base do INSS (S-5001)', val: eh13 ? (b.cp13Xml ?? b.cpXml) : b.cpXml },
      { rotulo: 'Base do INSS (rubricas)', val: b.cpRubricas },
      { rotulo: 'INSS calculado pelo eSocial (S-5001)', val: b.cpCalcESocial },
      { rotulo: 'INSS descontado (S-5001)', val: b.cpDescSeg },
      { rotulo: 'INSS recalculado', val: b.inssCalc ?? va('Não recalculado', 'moeda') },
      { rotulo: 'Base do FGTS (S-5003)', val: b.fgtsBaseXml },
      { rotulo: 'FGTS (S-5003)', val: b.fgtsDepXml },
      { rotulo: 'FGTS recalculado', val: b.fgtsCalc },
    ];
    if (eh13) {
      camposBases.push(
        { rotulo: 'Base do IRRF do 13º (recálculo)', val: b.irrf_13_base ?? 'Sem rendimentos tributáveis de 13º' },
        { rotulo: 'IRRF do 13º recalculado', val: b.irrf_13_calc ?? 'Sem rendimentos tributáveis de 13º' },
        { rotulo: 'IRRF 13º retido (rubricas)', val: b.irrf_13_retido && b.irrf_13_retido.o !== 'ausente' ? b.irrf_13_retido : 'Sem retenção' },
        { rotulo: 'IRRF 13º apurado pelo eSocial (S-5002)', val: b.irrf13S5002 ?? b.irrfS5002 ?? va('S-5002 deste pagamento não importado', 'moeda') },
      );
    } else {
      camposBases.push(
        { rotulo: 'Base do IRRF do mês (recálculo)', val: b.irrf_mensal_base ?? 'Sem rendimentos tributáveis' },
        { rotulo: 'IRRF do mês recalculado', val: b.irrf_mensal_calc ?? 'Sem rendimentos tributáveis' },
        { rotulo: 'IRRF retido (rubricas)', val: b.irrf_mensal_retido && b.irrf_mensal_retido.o !== 'ausente' ? b.irrf_mensal_retido : 'Sem retenção' },
        { rotulo: 'IRRF apurado pelo eSocial (S-5002)', val: b.irrfS5002 ?? va('S-5002 deste pagamento não importado', 'moeda') },
      );
      if (b.irrf_13_base || b.irrf_13_calc || (b.irrf_13_retido && b.irrf_13_retido.o !== 'ausente')) {
        camposBases.push(
          { rotulo: 'Base do IRRF do 13º (recálculo)', val: b.irrf_13_base ?? 'Sem rendimentos tributáveis de 13º' },
          { rotulo: 'IRRF do 13º recalculado', val: b.irrf_13_calc ?? 'Sem rendimentos tributáveis de 13º' },
          { rotulo: 'IRRF 13º retido (rubricas)', val: b.irrf_13_retido && b.irrf_13_retido.o !== 'ausente' ? b.irrf_13_retido : 'Sem retenção' },
        );
      }
    }
    doc.blocos.push({
      titulo: 'Totais e bases',
      colunasCampos: 3,
      campos: camposBases,
    });
    doc.blocos.push({ titulo: 'Conferências', tabela: tabelaConferencias(t.conferencias) });
    contarPendencias(doc, t.pendencias);
  });
  if (!lista.length) doc.blocos.push({ notas: ['Nenhuma remuneração (S-1200/S-2299) ativa encontrada para os filtros informados.'] });
  doc.estatisticas = { trabalhadores: lista.length };
  return doc;
}

// ------------------------------------------------------------------ Movimentos
function valorCalculadoItem(t: TrabalhadorFolha, i: ItemRem): Val | null {
  const itens = t.dms.flatMap((d) => d.itens);
  if ((i.rub.cp === '31' || i.rub.cp === '32') && itens.filter((x) => x.rub.cp === i.rub.cp).length === 1) return t.bases.inssCalc ?? null;
  if (i.rub.ir === '31' && itens.filter((x) => x.rub.ir === '31').length === 1) return t.bases.irrf_mensal_calc ?? null;
  if (i.rub.ir === '33' && itens.filter((x) => x.rub.ir === '33').length === 1) return t.bases.irrf_ferias_calc ?? t.bases.irrf_mensal_calc ?? null;
  if (i.rub.ir === '32' && itens.filter((x) => x.rub.ir === '32').length === 1) return t.bases.irrf_13_calc ?? null;
  return null;
}

export function movimentos(cx: Contexto): Documento {
  const doc = documentoBase(cx, 'movimentos', 'Movimentos da folha', [], 'paisagem');
  const lista = folha(cx);
  const linhas: Linha[] = [];
  const tot = { p: [] as number[], d: [] as number[] };
  for (const t of lista) {
    linhas.push(linha({ mat: t.matricula ?? '', trab: t.nome }, 'grupo'));
    for (const dm of t.dms) {
      for (const i of dm.itens) {
        if (!cx.p.incluirInformativas && (i.rub.tp === '3' || i.rub.tp === '4')) continue;
        linhas.push(
          linha({
            mat: t.matricula ?? '',
            trab: dm.ideDmDev,
            cod: i.codRubr,
            dsc: i.rub.dsc,
            ref: referencia(i),
            informado: i.valor,
            calculado: valorCalculadoItem(t, i),
            tipo: descricaoTipo(i.rub.tp),
            local: [i.estab, i.lotacao].filter(Boolean).join(' / '),
          }),
        );
      }
    }
    linhas.push(linha({ dsc: 'Subtotal proventos', informado: t.proventos }, 'subtotal'));
    linhas.push(linha({ dsc: 'Subtotal descontos', informado: t.descontos }, 'subtotal'));
    linhas.push(linha({ dsc: 'Líquido', informado: t.liquido }, 'subtotal'));
    tot.p.push(num(t.proventos) ?? 0);
    tot.d.push(num(t.descontos) ?? 0);
  }
  const ref = { regra: 'TOTAL_EMPRESA', versao: '1', formula: 'Soma dos subtotais dos trabalhadores listados' };
  linhas.push(linha({ dsc: `Total de proventos (${lista.length} trabalhadores)`, informado: vc(somar(tot.p), ref, 'moeda') }, 'total'));
  linhas.push(linha({ dsc: 'Total de descontos', informado: vc(somar(tot.d), ref, 'moeda') }, 'total'));
  linhas.push(linha({ dsc: 'Total líquido', informado: vc(somar([somar(tot.p), -somar(tot.d)]), ref, 'moeda') }, 'total'));
  doc.blocos.push({
    tabela: {
      colunas: [
        col('mat', 'Matrícula'),
        col('trab', 'Trabalhador / demonstrativo'),
        col('cod', 'Cód.'),
        col('dsc', 'Descrição'),
        col('ref', 'Referência', 'quantidade'),
        col('informado', 'Valor informado', 'moeda'),
        col('calculado', 'Valor calculado', 'moeda'),
        col('tipo', 'Tipo'),
        col('local', 'Estab. / lotação'),
      ],
      linhas,
    },
    notas: [
      '"Valor informado" vem do XML (vrRubr). "Valor calculado" existe apenas para rubricas com regra de recálculo (INSS e IRRF); nas demais aparece "—".',
    ],
  });
  for (const t of lista) contarPendencias(doc, t.pendencias);
  doc.estatisticas = { trabalhadores: lista.length };
  return doc;
}

// ------------------------------------------------------------------ Recibo de pagamento
export function reciboPagamento(cx: Contexto): Documento {
  const eh13 = cx.p.indApuracao === '2';
  const doc = documentoBase(cx, 'recibo', eh13 ? 'Recibo de pagamento do 13º salário' : 'Recibo de pagamento de salário');
  const lista = folha(cx);
  let n = 0;
  for (const t of lista) {
    for (const dm of t.dms) {
      if (dm.origem !== 'S-1200' && !cx.p.incluirRescisao) continue;
      const linhas: Linha[] = dm.itens
        .filter((i) => cx.p.incluirInformativas || (i.rub.tp !== '3' && i.rub.tp !== '4'))
        .map((i) =>
          linha({
            cod: i.codRubr,
            dsc: i.rub.dsc,
            ref: referencia(i),
            venc: i.rub.tp === '1' ? i.valor : null,
            desc: i.rub.tp === '2' ? i.valor : null,
            info: i.rub.tp === '3' || i.rub.tp === '4' || !i.rub.tp ? i.valor : null,
          }),
        );
      linhas.push(linha({ dsc: 'Totais', venc: dm.proventos, desc: dm.descontos }, 'total'));
      const colunas = [col('cod', 'Cód.'), col('dsc', 'Descrição'), col('ref', 'Referência', 'quantidade'), col('venc', 'Vencimentos', 'moeda'), col('desc', 'Descontos', 'moeda')];
      if (cx.p.incluirInformativas || dm.itens.some((i) => !i.rub.tp)) colunas.push(col('info', 'Informativas / sem tipo', 'moeda'));
      const usar13 = eh13 || (!t.bases.irrf_mensal_base && !!t.bases.irrf_13_base);
      const irrfBase = usar13 ? t.bases.irrf_13_base : t.bases.irrf_mensal_base;
      const irrfCalc = usar13 ? t.bases.irrf_13_calc : t.bases.irrf_mensal_calc;
      const faixa = irrfCalc?.c?.parametros?.aliquota;
      const idxRecibo = n++;
      doc.blocos.push({
        id: `recibo:${dm.ideDmDev}:cab`,
        titulo: `Demonstrativo ${dm.ideDmDev}`,
        destaque: 'recibo',
        quebraPagina: idxRecibo > 0,
        colunasCampos: 4,
        campos: [
          { rotulo: 'Empregador', val: cx.emp.nome },
          { rotulo: 'Inscrição', val: cx.emp.documento },
          { rotulo: 'Trabalhador', val: t.nome },
          { rotulo: 'CPF', val: mascararCpf(t.cpfVal, cx.p.mascararCpf) },
          { rotulo: 'Matrícula', val: t.matriculaVal },
          { rotulo: 'Cargo', val: t.contrato.cargo },
          { rotulo: 'CBO', val: t.contrato.cbo },
          { rotulo: 'Admissão', val: t.contrato.dtAdm },
        ],
        tabela: { colunas, linhas },
      });
      doc.blocos.push({
        id: `recibo:${dm.ideDmDev}:rodape`,
        colunasCampos: 3,
        campos: [
          { rotulo: 'Total de vencimentos', val: dm.proventos },
          { rotulo: 'Total de descontos', val: dm.descontos },
          { rotulo: 'Líquido a receber (calculado)', val: dm.liquido },
          { rotulo: 'Líquido pago (S-1210)', val: dm.pago },
          { rotulo: 'Data do pagamento', val: dm.dtPgto },
          { rotulo: 'Salário base', val: t.contrato.salario },
          { rotulo: usar13 ? 'Sal. contribuição INSS 13º (S-5001)*' : 'Sal. contribuição INSS (S-5001)*', val: usar13 ? (t.bases.cp13Xml ?? t.bases.cpXml) : t.bases.cpXml },
          { rotulo: 'Base de cálculo FGTS (S-5003)*', val: t.bases.fgtsBaseXml },
          { rotulo: 'FGTS do mês (S-5003)*', val: t.bases.fgtsDepXml },
          {
            rotulo: usar13 ? 'Base de cálculo IRRF 13º (recálculo)*' : 'Base de cálculo IRRF mensal (recálculo)*',
            val: irrfBase ?? va(usar13 ? 'Sem rendimentos tributáveis de 13º' : 'Sem rendimentos tributáveis mensais', 'moeda'),
          },
          {
            rotulo: usar13 ? 'Faixa IRRF 13º (recálculo)*' : 'Faixa IRRF (recálculo)*',
            val:
              typeof faixa === 'number' && irrfCalc?.c
                ? vc(`${(faixa * 100).toFixed(1).replace('.', ',')}%`, irrfCalc.c, 'texto')
                : va(usar13 ? 'Sem cálculo de IRRF 13º' : 'Sem cálculo de IRRF mensal', 'texto'),
          },
        ],
        notas: ['* Bases referem-se ao total do trabalhador na competência.'],
        assinaturas: ['Declaro ter recebido a importância líquida discriminada neste recibo.', 'Data: ____/____/________', 'Assinatura do trabalhador'],
      });
      contarPendencias(doc, t.pendencias);
    }
  }
  if (!n) doc.blocos.push({ notas: ['Nenhum demonstrativo encontrado para os filtros informados.'] });
  doc.estatisticas = { recibos: n };
  return doc;
}

// ------------------------------------------------------------------ Relação geral dos líquidos
export function relacaoLiquidos(cx: Contexto): Documento {
  const doc = documentoBase(cx, 'liquidos', 'Relação geral dos líquidos');
  const lista = folha(cx);
  const usarPago = (cx.p.fonteLiquido ?? 'pago') === 'pago';
  const grupos = new Map<string, TrabalhadorFolha[]>();
  for (const t of lista) {
    const g = grupoDe(t, cx.p.agrupar);
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g)!.push(t);
  }
  const linhas: Linha[] = [];
  const totalGeral: number[] = [];
  const ref = (n: number) => ({ regra: 'SOMA_LIQUIDOS', versao: '1', formula: 'Σ líquidos listados', parametros: { pessoas: n } });
  for (const [g, membros] of grupos) {
    if (g) linhas.push(linha({ nome: g }, 'grupo'));
    const soma: number[] = [];
    for (const t of membros) {
      const totalDms = t.dms.length;
      const pagosDms = t.dms.filter((dm) => dm.pagamento).length;
      let val: Val;
      let origem: string;
      if (!usarPago) {
        val = t.liquido;
        origem = 'Calculado';
      } else if (totalDms > 0 && pagosDms === totalDms && t.pago.v !== null) {
        val = t.pago;
        origem = 'Pago (S-1210)';
      } else if (pagosDms > 0 && pagosDms < totalDms) {
        const somaParcial = somar(t.dms.map((dm) => (dm.pagamento && num(dm.pago) !== null ? num(dm.pago) : dm.liquidoNum)));
        val = vc(
          somaParcial,
          {
            regra: 'LIQUIDO_PARCIAL',
            versao: '1',
            formula: 'Σ vrLiq (S-1210) dos demonstrativos pagos + Σ líquido calculado dos demonstrativos sem S-1210',
            parametros: { pagos: pagosDms, totalDemonstrativos: totalDms },
          },
          'moeda',
        );
        origem = `Parcial (${pagosDms} de ${totalDms} pagos)`;
      } else {
        val = t.liquido;
        origem = 'Calculado — S-1210 ausente';
      }
      soma.push(num(val) ?? 0);
      linhas.push(
        linha({
          mat: t.matricula ?? '',
          nome: t.nome,
          cpf: mascararCpf(t.cpfVal, cx.p.mascararCpf),
          liq: val,
          origem,
          dt: t.dms.find((x) => x.pagamento)?.dtPgto ?? va('Sem S-1210', 'data'),
        }),
      );
    }
    totalGeral.push(...soma);
    if (g) linhas.push(linha({ nome: `Subtotal ${g} — ${membros.length} pessoa(s)`, liq: vc(somar(soma), ref(membros.length), 'moeda') }, 'subtotal'));
  }
  linhas.push(linha({ nome: `Total da empresa — ${lista.length} pessoa(s)`, liq: vc(somar(totalGeral), ref(lista.length), 'moeda') }, 'total'));
  doc.blocos.push({
    tabela: {
      colunas: [col('mat', 'Matrícula'), col('nome', 'Nome'), col('cpf', 'CPF'), col('liq', 'Líquido', 'moeda'), col('origem', 'Origem do valor'), col('dt', 'Data do pagamento', 'data')],
      linhas,
    },
    notas: [
      usarPago
        ? 'Líquido = vrLiq do S-1210 quando todos os demonstrativos do trabalhador foram pagos. Em pagamentos parciais, soma-se o pago ao calculado dos demonstrativos sem S-1210 ("Parcial (X de Y pagos)"). Sem S-1210, usa-se o líquido calculado.'
        : 'Líquido calculado = proventos − descontos das rubricas do S-1200/S-2299.',
    ],
  });
  for (const t of lista) contarPendencias(doc, t.pendencias.filter((p) => p.categoria !== 'calculo_incompleto'));
  doc.estatisticas = { trabalhadores: lista.length, grupos: grupos.size };
  return doc;
}

// ------------------------------------------------------------------ Resumo mensal
export function resumoMensal(cx: Contexto): Documento {
  const eh13 = cx.p.indApuracao === '2';
  const doc = documentoBase(cx, 'resumo', 'Resumo mensal da folha', [], 'paisagem');
  const lista = folha(cx);
  interface Agreg {
    cod: string;
    dsc: Val;
    nat?: string;
    tp?: string;
    cpfs: Set<string>;
    qtd: number[];
    valor: number[];
    calc: number[];
    temCalc: boolean;
  }
  const mapa = new Map<string, Agreg>();
  for (const t of lista) {
    for (const dm of t.dms) {
      for (const i of dm.itens) {
        const k = `${i.codRubr}|${i.ideTabRubr}`;
        let a = mapa.get(k);
        if (!a) {
          a = { cod: i.codRubr, dsc: i.rub.dsc, nat: i.rub.nat, tp: i.rub.tp, cpfs: new Set(), qtd: [], valor: [], calc: [], temCalc: false };
          mapa.set(k, a);
        }
        a.cpfs.add(t.cpf);
        if (typeof i.qtd.v === 'number') a.qtd.push(i.qtd.v);
        a.valor.push(i.vNum ?? 0);
        const vcalc = valorCalculadoItem(t, i);
        if (vcalc && typeof vcalc.v === 'number') {
          a.calc.push(vcalc.v);
          a.temCalc = true;
        }
      }
    }
  }
  const grupos: Array<{ rotulo: string; filtro: (a: Agreg) => boolean }> = [
    { rotulo: 'Proventos', filtro: (a) => a.tp === '1' },
    { rotulo: 'Descontos', filtro: (a) => a.tp === '2' },
    { rotulo: 'Informativas', filtro: (a) => a.tp === '3' || a.tp === '4' },
    { rotulo: 'Sem tabela de rubricas (S-1010 ausente)', filtro: (a) => !a.tp },
  ];
  const linhas: Linha[] = [];
  const refSoma = (n: number) => ({ regra: 'SOMA_RUBRICA', versao: '1', formula: 'Σ vrRubr da rubrica nos demonstrativos listados', parametros: { lancamentos: n } });
  const totais: Record<string, number> = {};
  for (const g of grupos) {
    const itens = [...mapa.values()].filter(g.filtro).sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }));
    if (!itens.length) continue;
    linhas.push(linha({ cod: g.rotulo }, 'grupo'));
    for (const a of itens) {
      linhas.push(
        linha({
          cod: a.cod,
          dsc: a.dsc,
          nat: a.nat ? descrever(NAT_RUBR, a.nat) : '',
          trab: a.cpfs.size,
          ref: a.qtd.length ? somar(a.qtd) : null,
          informado: vc(somar(a.valor), refSoma(a.valor.length), 'moeda'),
          calculado: a.temCalc ? vc(somar(a.calc), { regra: 'SOMA_RECALCULO', versao: '1', formula: 'Σ valores recalculados (INSS/IRRF)' }, 'moeda') : null,
        }),
      );
    }
    totais[g.rotulo] = somar(itens.flatMap((a) => a.valor));
    linhas.push(linha({ dsc: `Total — ${g.rotulo}`, informado: vc(totais[g.rotulo], refSoma(itens.length), 'moeda') }, 'subtotal'));
  }
  doc.blocos.push({
    titulo: 'Rubricas agrupadas',
    tabela: {
      colunas: [
        col('cod', 'Cód.'),
        col('dsc', 'Descrição'),
        col('nat', 'Natureza'),
        col('trab', 'Qtd. trab.', 'inteiro'),
        col('ref', 'Referência (Σ)', 'quantidade'),
        col('informado', 'Valor informado', 'moeda'),
        col('calculado', 'Valor calculado', 'moeda'),
      ],
      linhas,
    },
  });

  // bases e totalizadores
  const soma = (k: string, obsAusente = 'Totalizadores não importados') => {
    const vals = lista.map((t) => t.bases[k]).filter((v) => v && typeof v.v === 'number') as Val[];
    return vals.length
      ? vc(somar(vals.map((v) => v.v as number)), { regra: 'SOMA_BASES', versao: '1', formula: `Σ ${k} dos trabalhadores listados`, parametros: { trabalhadores: vals.length } }, 'moeda')
      : va(obsAusente, 'moeda');
  };
  const somaChaves = (chaves: string[], descFormula: string, obsAusente: string) => {
    const valores: number[] = [];
    let comValor = 0;
    for (const t of lista) {
      let achou = false;
      for (const k of chaves) {
        const v = t.bases[k];
        if (v && typeof v.v === 'number') {
          valores.push(v.v);
          achou = true;
        }
      }
      if (achou) comValor++;
    }
    return comValor > 0
      ? vc(somar(valores), { regra: 'SOMA_BASES', versao: '1', formula: descFormula, parametros: { trabalhadores: comValor } }, 'moeda')
      : va(obsAusente, 'moeda');
  };

  const pagosValidos = lista.map((t) => t.pago).filter((v) => typeof v.v === 'number');
  const totalLiquidoPago = pagosValidos.length
    ? vc(
        somar(pagosValidos.map((v) => v.v as number)),
        { regra: 'SOMA_LIQUIDOS_PAGOS', versao: '1', formula: 'Σ vrLiq (S-1210) dos trabalhadores listados', parametros: { trabalhadoresComPagamento: pagosValidos.length } },
        'moeda',
      )
    : va('Pagamentos (S-1210) não importados', 'moeda');

  const irrfRetidoFolha = somaChaves(
    eh13 ? ['irrf_13_retido'] : ['irrf_mensal_retido', 'irrf_ferias_retido', 'irrf_13_retido'],
    'Σ IRRF retido nas rubricas (codIncIRRF 31/32/33)',
    'Sem IRRF retido em folha',
  );
  const irrfS5002 = somaChaves(
    eh13 ? ['irrf13S5002', 'irrfS5002'] : ['irrfS5002', 'irrf13S5002'],
    'Σ IRRF apurado no S-5002 (vlrCRMen / vlrCR13Men)',
    'S-5002 não importado',
  );
  const irrfRecalculado = somaChaves(
    eh13 ? ['irrf_13_calc'] : ['irrf_mensal_calc', 'irrf_ferias_calc', 'irrf_13_calc'],
    'Σ IRRF recalculado dos trabalhadores listados',
    'Sem IRRF recalculado',
  );

  const inssS5001Calc = soma('cpCalcESocial');
  const inssS5001Desc = soma('cpDescSeg');
  const fgtsBaseS5003 = soma('fgtsBaseXml');
  const fgtsDepS5003 = soma('fgtsDepXml');

  const refLiq = { regra: 'LIQUIDO_EMPRESA', versao: '1', formula: 'Total de proventos − total de descontos' };
  const categorias = new Map<string, number>();
  for (const t of lista) categorias.set(t.categoria || '?', (categorias.get(t.categoria || '?') ?? 0) + 1);
  const fech = cx.d.doPeriodo('S-1299', cx.p.competencia!, cx.p.indApuracao ?? '1');
  const reab = cx.d.doPeriodo('S-1298', cx.p.competencia!, cx.p.indApuracao ?? '1');
  const ultimo = [...fech, ...reab].sort((a, b) => a.ordem.localeCompare(b.ordem)).pop();
  const s5011 = cx.d.doPeriodo('S-5011', cx.p.competencia!, cx.p.indApuracao ?? '1');
  const s5012 = cx.d.doPeriodo('S-5012', cx.p.competencia!);
  const s5013 = cx.d.doPeriodo('S-5013', cx.p.competencia!);

  const campos: Campo[] = [
    { rotulo: 'Trabalhadores na folha', val: lista.length },
    { rotulo: 'Por categoria', val: [...categorias].map(([c, n]) => `${c}: ${n}`).join(' · ') },
    { rotulo: 'Total de proventos', val: vc(totais['Proventos'] ?? 0, refLiq, 'moeda') },
    { rotulo: 'Total de descontos', val: vc(totais['Descontos'] ?? 0, refLiq, 'moeda') },
    { rotulo: 'Líquido calculado', val: vc(somar([totais['Proventos'] ?? 0, -(totais['Descontos'] ?? 0)]), refLiq, 'moeda') },
    { rotulo: 'Total líquido pago (S-1210)', val: totalLiquidoPago },
    { rotulo: 'Base do INSS (Σ S-5001)', val: soma('cpXml') },
    { rotulo: 'INSS dos segurados — eSocial (Σ vrCpSeg)', val: inssS5001Calc },
    { rotulo: 'INSS descontado (Σ vrDescSeg)', val: inssS5001Desc },
    { rotulo: 'IRRF retido em folha (rubricas)', val: irrfRetidoFolha },
    { rotulo: 'IRRF apurado pelo eSocial (Σ S-5002)', val: irrfS5002 },
    { rotulo: 'IRRF recalculado', val: irrfRecalculado },
    { rotulo: 'Base do FGTS (Σ S-5003)', val: fgtsBaseS5003 },
    { rotulo: 'FGTS (Σ S-5003)', val: fgtsDepS5003 },
    { rotulo: 'FGTS recalculado', val: soma('fgtsCalc') },
    {
      rotulo: 'Fechamento da competência',
      val: ultimo
        ? {
            v: ultimo.tipo === 'S-1299' ? 'Fechada (S-1299)' : 'Reaberta (S-1298)',
            o: 'xml',
            x: { tipoEvento: ultimo.tipo, eventoId: ultimo.eventoId, recibo: ultimo.recibo, arquivo: ultimo.arquivo, campo: 'ideEvento/perApur' },
          }
        : va('S-1299 não encontrado nos arquivos importados'),
    },
  ];
  doc.blocos.push({ titulo: 'Totais, bases e totalizadores', campos, colunasCampos: 3 });

  // ---- Bloco S-5011 (INSS Consolidado — base DCTFWeb)
  if (s5011.length) {
    const linhas5011: Linha[] = [];
    const valores5011: number[] = [];
    const valoresSeg5011: number[] = [];
    for (const ev of s5011) {
      for (const cr of desc(ev.raiz, 'infoCRContrib')) {
        const tpCR = txt(cr, 'tpCR') ?? '';
        const vrCR = Number(txt(cr, 'vrCR') ?? 0);
        const vrSusp = txt(cr, 'vrCRSusp');
        valores5011.push(vrCR);
        if (/^(1082|1099)/.test(tpCR)) valoresSeg5011.push(vrCR);
        linhas5011.push(
          linha({
            cr: { v: tpCR, o: 'xml', f: 'texto', x: { tipoEvento: 'S-5011', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/tpCR` } },
            dsc: descreverCrSeguro(tpCR),
            valor: { v: vrCR, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5011', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/vrCR` } },
            susp: vrSusp != null ? { v: Number(vrSusp), o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5011', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/vrCRSusp` } } : null,
          }),
        );
      }
    }
    const tot5011 = somar(valores5011);
    const ref5011 = { regra: 'SOMA_S5011', versao: '1', formula: 'Σ infoCRContrib/vrCR do S-5011 da competência' };
    linhas5011.push(linha({ dsc: 'Total S-5011 (INSS Consolidado — DCTFWeb)', valor: vc(tot5011, ref5011, 'moeda') }, 'total'));

    const num5001 = num(inssS5001Calc);
    const campos5011: Campo[] = [
      { rotulo: 'Total S-5011 (todos os CRs)', val: vc(tot5011, ref5011, 'moeda') },
      { rotulo: 'INSS Segurados (Σ S-5001 vrCpSeg)', val: inssS5001Calc },
      {
        rotulo: 'Diferença (Total S-5011 − Σ S-5001)',
        val:
          num5001 != null
            ? vc(arred(tot5011 - num5001), { regra: 'COMP_S5011_S5001', versao: '1', formula: 'Total S-5011 (segurados + patronal + terceiros) − Σ S-5001 (vrCpSeg)' }, 'moeda')
            : va('S-5001 não importado para comparação', 'moeda'),
      },
    ];
    if (valoresSeg5011.length) {
      const seg5011 = somar(valoresSeg5011);
      campos5011.push({
        rotulo: 'S-5011 — Parcela Segurados (CRs 1082/1099)',
        val: vc(seg5011, { regra: 'SOMA_S5011_SEG', versao: '1', formula: 'Σ vrCR dos códigos 1082xx/1099xx no S-5011' }, 'moeda'),
      });
      if (num5001 != null) {
        campos5011.push({
          rotulo: 'Diferença Segurados (S-5011 − Σ S-5001)',
          val: vc(arred(seg5011 - num5001), { regra: 'DIF_S5011_S5001_SEG', versao: '1', formula: 'Parcela segurados no S-5011 − Σ S-5001 (vrCpSeg)' }, 'moeda'),
        });
      }
    }
    doc.blocos.push({
      titulo: 'S-5011 — INSS Consolidado (base DCTFWeb)',
      tabela: {
        colunas: [col('cr', 'Código (tpCR)'), col('dsc', 'Descrição do Código de Receita'), col('valor', 'Valor (vrCR)', 'moeda'), col('susp', 'Suspenso', 'moeda')],
        linhas: linhas5011,
      },
      campos: campos5011,
      colunasCampos: 3,
      notas: ['A diferença entre o Total do S-5011 e Σ S-5001 reflete normalmente a parcela patronal, GILRAT/SAT e terceiros (CRs 1138/1646/1170+).'],
    });
  }

  // ---- Bloco S-5012 (IRRF Consolidado — base DCTFWeb)
  if (s5012.length) {
    const linhas5012: Linha[] = [];
    const valores5012: number[] = [];
    let indExistInfo = '';
    for (const ev of s5012) {
      const ind = txt(ev.raiz, 'infoIRRF/indExistInfo');
      if (ind) indExistInfo = ind;
      // Leiaute S-1.0/S-1.1: infoCRContrib (tpCR, vrCR)
      for (const cr of desc(ev.raiz, 'infoCRContrib')) {
        const tpCR = txt(cr, 'tpCR') ?? '';
        const vrCR = Number(txt(cr, 'vrCR') ?? 0);
        valores5012.push(vrCR);
        linhas5012.push(
          linha({
            cr: { v: tpCR, o: 'xml', f: 'texto', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/tpCR` } },
            dsc: descreverCrSeguro(tpCR),
            valor: { v: vrCR, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/vrCR` } },
          }),
        );
      }
      // Leiaute S-1.2/S-1.3: infoCRMen (CRMen, vrCRMen) e infoCRDia (CRDia, vrCRDia)
      for (const cr of desc(ev.raiz, 'infoCRMen')) {
        const tpCR = txt(cr, 'CRMen') ?? '';
        const vrCR = Number(txt(cr, 'vrCRMen') ?? 0);
        valores5012.push(vrCR);
        linhas5012.push(
          linha({
            cr: { v: tpCR, o: 'xml', f: 'texto', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/CRMen` } },
            dsc: descreverCrSeguro(tpCR),
            valor: { v: vrCR, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/vrCRMen` } },
          }),
        );
      }
      for (const cr of desc(ev.raiz, 'infoCRDia')) {
        const tpCR = txt(cr, 'CRDia') ?? '';
        const vrCR = Number(txt(cr, 'vrCRDia') ?? 0);
        valores5012.push(vrCR);
        linhas5012.push(
          linha({
            cr: { v: tpCR, o: 'xml', f: 'texto', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/CRDia` } },
            dsc: `${descreverCrSeguro(tpCR)} (diário)`,
            valor: { v: vrCR, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5012', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${cr.caminho}/vrCRDia` } },
          }),
        );
      }
    }
    const tot5012 = somar(valores5012);
    const ref5012 = { regra: 'SOMA_S5012', versao: '1', formula: 'Σ vrCR / vrCRMen / vrCRDia do S-5012 da competência' };
    linhas5012.push(linha({ dsc: 'Total S-5012 (IRRF Consolidado — DCTFWeb)', valor: vc(tot5012, ref5012, 'moeda') }, 'total'));
    const num5002 = num(irrfS5002);
    const campos5012: Campo[] = [
      { rotulo: 'Total S-5012 (IRRF Consolidado)', val: vc(tot5012, ref5012, 'moeda') },
      { rotulo: 'IRRF apurado (Σ S-5002)', val: irrfS5002 },
      {
        rotulo: 'Diferença (S-5012 − Σ S-5002)',
        val:
          num5002 != null
            ? vc(arred(tot5012 - num5002), { regra: 'COMP_S5012_S5002', versao: '1', formula: 'Total S-5012 − Σ S-5002 (vlrCRMen)' }, 'moeda')
            : va('S-5002 não importado para comparação', 'moeda'),
      },
      { rotulo: 'IRRF retido em folha (rubricas)', val: irrfRetidoFolha },
    ];
    if (indExistInfo) {
      const descInd: Record<string, string> = { '1': '1 - Há informações com movimento', '2': '2 - Há informações sem movimento', '3': '3 - Não há informações' };
      campos5012.push({ rotulo: 'Indicador de existência (indExistInfo)', val: descInd[indExistInfo] ?? indExistInfo });
    }
    doc.blocos.push({
      titulo: 'S-5012 — IRRF Consolidado (base DCTFWeb)',
      tabela: {
        colunas: [col('cr', 'Código (tpCR/CRMen)'), col('dsc', 'Descrição do Código de Receita'), col('valor', 'Valor (R$)', 'moeda')],
        linhas: linhas5012,
      },
      campos: campos5012,
      colunasCampos: 3,
      notas: ['O S-5012 consolida o IRRF por regime de caixa (mês do pagamento — S-1210); pode diferir do IRRF retido na competência da folha.'],
    });
  }

  // ---- Bloco S-5013 (FGTS Consolidado — base FGTS Digital)
  if (s5013.length) {
    const linhas5013: Linha[] = [];
    const bases5013: number[] = [];
    const dps5013: number[] = [];
    const vrBaseFgts5013: number[] = [];
    for (const ev of s5013) {
      for (const grupoBase of desc(ev.raiz, 'infoBaseFGTS')) {
        for (const item of desc(grupoBase, 'basePerApur')) {
          const tpValor = txt(item, 'tpValor') ?? '';
          const indIncid = txt(item, 'indIncid');
          const baseStr = txt(item, 'baseFGTS') ?? txt(item, 'remFGTS');
          const vrStr = txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
          const baseN = baseStr != null ? Number(baseStr) : null;
          const vrN = vrStr != null ? Number(vrStr) : null;
          if (baseN != null) bases5013.push(baseN);
          if (vrN != null) vrBaseFgts5013.push(vrN);
          const campoBase = txt(item, 'baseFGTS') != null ? 'baseFGTS' : 'remFGTS';
          const campoVr = txt(item, 'vrFGTS') != null ? 'vrFGTS' : 'dpsFGTS';
          linhas5013.push(
            linha({
              grupo: 'Base (infoBaseFGTS/basePerApur)',
              tp: tpValor + (indIncid ? ` (incid. ${indIncid})` : ''),
              base: baseN != null ? { v: baseN, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5013', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${item.caminho}/${campoBase}` } } : null,
              valor: vrN != null ? { v: vrN, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5013', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${item.caminho}/${campoVr}` } } : null,
            }),
          );
        }
      }
      for (const grupoDps of desc(ev.raiz, 'infoDpsFGTS')) {
        for (const item of desc(grupoDps, 'dpsPerApur')) {
          const tpDps = txt(item, 'tpDps') ?? '';
          const vrStr = txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
          const vrN = vrStr != null ? Number(vrStr) : null;
          if (vrN != null) dps5013.push(vrN);
          const campoVr = txt(item, 'vrFGTS') != null ? 'vrFGTS' : 'dpsFGTS';
          linhas5013.push(
            linha({
              grupo: 'Depósito (infoDpsFGTS/dpsPerApur)',
              tp: tpDps,
              base: null,
              valor: vrN != null ? { v: vrN, o: 'xml', f: 'moeda', x: { tipoEvento: 'S-5013', eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: `${item.caminho}/${campoVr}` } } : null,
            }),
          );
        }
      }
    }
    const totBase5013 = bases5013.length ? somar(bases5013) : null;
    const totDep5013 = dps5013.length ? somar(dps5013) : vrBaseFgts5013.length ? somar(vrBaseFgts5013) : null;
    const ref5013 = { regra: 'SOMA_S5013', versao: '1', formula: 'Σ infoBaseFGTS/basePerApur e infoDpsFGTS/dpsPerApur do S-5013' };
    linhas5013.push(
      linha(
        {
          grupo: 'Total S-5013 (FGTS Consolidado)',
          base: totBase5013 != null ? vc(totBase5013, ref5013, 'moeda') : null,
          valor: totDep5013 != null ? vc(totDep5013, ref5013, 'moeda') : null,
        },
        'total',
      ),
    );
    const numBase5003 = num(fgtsBaseS5003);
    const numDep5003 = num(fgtsDepS5003);
    const campos5013: Campo[] = [
      { rotulo: 'Base FGTS (S-5013)', val: totBase5013 != null ? vc(totBase5013, ref5013, 'moeda') : va('baseFGTS/remFGTS não encontrada no S-5013', 'moeda') },
      { rotulo: 'Base FGTS (Σ S-5003)', val: fgtsBaseS5003 },
      {
        rotulo: 'Diferença Base (S-5013 − Σ S-5003)',
        val:
          totBase5013 != null && numBase5003 != null
            ? vc(arred(totBase5013 - numBase5003), { regra: 'COMP_S5013_S5003_BASE', versao: '1', formula: 'Base S-5013 − Σ remFGTS (S-5003)' }, 'moeda')
            : va('Dados insuficientes para comparação', 'moeda'),
      },
      { rotulo: 'FGTS a recolher (S-5013)', val: totDep5013 != null ? vc(totDep5013, ref5013, 'moeda') : va('vrFGTS não encontrado no S-5013', 'moeda') },
      { rotulo: 'FGTS (Σ S-5003)', val: fgtsDepS5003 },
      {
        rotulo: 'Diferença Depósito (S-5013 − Σ S-5003)',
        val:
          totDep5013 != null && numDep5003 != null
            ? vc(arred(totDep5013 - numDep5003), { regra: 'COMP_S5013_S5003_DPS', versao: '1', formula: 'Depósito S-5013 − Σ dpsFGTS (S-5003)' }, 'moeda')
            : va('Dados insuficientes para comparação', 'moeda'),
      },
    ];
    doc.blocos.push({
      titulo: 'S-5013 — FGTS Consolidado (base FGTS Digital)',
      tabela: {
        colunas: [col('grupo', 'Grupo'), col('tp', 'Tipo (tpValor / tpDps)'), col('base', 'Base FGTS (R$)', 'moeda'), col('valor', 'Valor FGTS (R$)', 'moeda')],
        linhas: linhas5013,
      },
      campos: campos5013,
      colunasCampos: 3,
    });
  }

  for (const t of lista) contarPendencias(doc, t.pendencias.filter((p) => p.nivel !== 'info'));
  if (!ultimo) {
    contarPendencias(doc, [
      { nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Competência sem S-1299 (fechamento) nos arquivos importados.', competencia: cx.p.competencia },
    ]);
  }
  doc.estatisticas = { trabalhadores: lista.length, rubricas: mapa.size };
  return doc;
}

// ------------------------------------------------------------------ Divergências
export function divergencias(cx: Contexto): Documento {
  const doc = documentoBase(cx, 'divergencias', 'Divergências entre XML e recálculo', [], 'paisagem');
  const lista = folha(cx);
  const incluirOk = !!cx.p.incluirConferidos;
  const termo = cx.p.trabalhador?.trim().toLowerCase();
  const dig = termo ? termo.replace(/\D/g, '') : '';
  const linhas: Linha[] = [];
  for (const t of lista) {
    for (const c of t.conferencias) {
      if (!incluirOk && (c.status === 'ok' || c.status === 'nao_aplicavel' || c.status === 'sem_referencia')) continue;
      linhas.push(
        linha({
          trab: t.nome.o !== 'ausente' ? t.nome : mascararCpf(t.cpfVal, cx.p.mascararCpf),
          conf: c.titulo,
          calc: c.calculado,
          xml: c.referencias.find((r) => r.val.v !== null)?.val ?? null,
          dif: c.diferenca,
          sit: STATUS[c.status],
          obs: c.obs ?? (c.calculado.c?.incompleto ?? []).join('; '),
        }),
      );
    }
  }
  const dupl = cx.db
    .prepare(
      `SELECT evento_id, tipo, cpf, matricula, per_apur, situacao_motivo FROM eventos WHERE emp_chave = ? AND situacao = 'substituido_inferido'
         AND (per_apur = ? OR ? IS NULL)`,
    )
    .all(cx.p.empresa, cx.p.competencia ?? null, cx.p.competencia ?? null) as Array<{
    evento_id: string;
    tipo: string;
    cpf: string | null;
    matricula: string | null;
    per_apur: string;
    situacao_motivo: string;
  }>;
  const dataRef = cx.p.competencia && cx.p.competencia.length === 7 ? ultimoDiaMes(cx.p.competencia) : '9999-12-31';
  for (const x of dupl) {
    const cad = x.cpf ? cadastro(cx.d, x.cpf, dataRef) : undefined;
    const nomeStr = typeof cad?.nome.v === 'string' ? cad.nome.v : '';
    if (termo) {
      const bate =
        (dig.length >= 3 && (x.cpf ?? '').includes(dig)) ||
        nomeStr.toLowerCase().includes(termo) ||
        (x.matricula ?? '').toLowerCase() === termo;
      if (!bate) continue;
    }
    const trabCel =
      cad && cad.nome.o !== 'ausente'
        ? cad.nome
        : x.cpf
          ? mascararCpf({ v: x.cpf, o: 'xml', f: 'cpf', x: { tipoEvento: x.tipo, eventoId: x.evento_id, campo: 'cpfTrab' } }, cx.p.mascararCpf)
          : '';
    linhas.push(linha({ trab: trabCel, conf: `${x.tipo} possivelmente substituído (${x.evento_id})`, sit: 'Duplicidade sem recibo', obs: x.situacao_motivo }));
  }
  doc.blocos.push({
    tabela: {
      colunas: [col('trab', 'Trabalhador'), col('conf', 'Conferência'), col('calc', 'Calculado', 'moeda'), col('xml', 'Informado (XML)', 'moeda'), col('dif', 'Diferença', 'moeda'), col('sit', 'Situação'), col('obs', 'Observações')],
      linhas,
    },
    notas: [
      'Os valores do XML nunca são alterados. "Calculado" é o recálculo determinístico do sistema (regra, versão e tabela na origem de cada valor).',
      linhas.length ? '' : 'Nenhuma divergência ou conferência incompleta para os filtros informados.',
    ].filter(Boolean),
  });
  for (const t of lista) contarPendencias(doc, t.pendencias.filter((p) => p.categoria === 'divergencia'));
  doc.estatisticas = { linhas: linhas.length };
  return doc;
}
