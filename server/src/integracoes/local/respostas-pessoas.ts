/** Trabalhadores, rankings, movimentação e rubricas. */
import { rubrica } from '../../dominio/cadastros.js';
import { num, str } from '../../dominio/dados.js';
import { dtBr, type TrabalhadorFolha } from '../../dominio/folha.js';
import { COD_CATEG, descrever, TP_RUBR } from '../../esocial/catalogo.js';
import { detalheTrabalhador, listarTrabalhadores } from '../../servicos/consultas.js';
import { auditarRubricasS1010 } from '../copiloto-dp.js';
import { moduloAnaliseFolha } from '../analise-folha.js';
import { compBr, type Contexto, type Pessoa } from './contexto.js';
import { normalizar } from './texto.js';
import type { Interpretacao } from './intencoes.js';
import { brl, centavos, chamarFerramenta, comSelo, nomeDe, pl, somaCompleta, valor, type Resposta } from './resposta.js';
import { rotaRelatorio, tributoDe } from './respostas-folha.js';

const rotaPessoa = (p: Pessoa) => ({ rotulo: 'Abrir trabalhador', rota: `#/trabalhadores/${p.cpf}` });
const chamar = (p: Pessoa) => nomeDe(p.nome, p.cpf);

/** Competências em que o trabalhador tem remuneração, da mais recente para a mais antiga. */
const comRemuneracao = (ctx: Contexto, p: Pessoa) => ctx.competencias.filter((c) => ctx.folha(c).some((t) => t.cpf === p.cpf));

function compDaPessoa(ctx: Contexto, it: Interpretacao, p: Pessoa, comp: string): { comp: string; nota?: string } {
  if (it.entidades.competencias.length || ctx.folha(comp).some((t) => t.cpf === p.cpf)) return { comp };
  const ultima = comRemuneracao(ctx, p)[0];
  return ultima ? { comp: ultima, nota: `Não há remuneração em ${compBr(comp)}; esta é a mais recente.` } : { comp };
}

function semRemuneracao(ctx: Contexto, p: Pessoa, comp: string): Resposta {
  const tem = comRemuneracao(ctx, p);
  return {
    conclusao: `${chamar(p)} não tem remuneração em ${compBr(comp)} nos arquivos importados [AUSENTE].`,
    linhas: [tem.length ? `Há remuneração em: ${tem.map(compBr).join(', ')}.` : 'Não há remuneração importada para esta pessoa.'],
    acoes: [rotaPessoa(p)],
    ferramentas: ['consultar_trabalhador'],
    sugestoes: tem.length ? [`Quanto ganhou em ${compBr(tem[0])}?`, 'Mostre a ficha'] : ['Mostre a ficha'],
  };
}

export function valorTrabalhador(ctx: Contexto, it: Interpretacao, compPedida: string): Resposta {
  const p = it.entidades.trabalhador!;
  const { comp, nota } = compDaPessoa(ctx, it, p, compPedida);
  const medida = it.entidades.medida ?? 'liquido';
  const primeiro = chamar(p);
  const sugestoes = [`Holerite de ${primeiro} em ${compBr(comp)}`, 'E no mês anterior?', `Qual o FGTS de ${primeiro}?`];

  if (it.entidades.competencias.length > 1) {
    const comps = [...it.entidades.competencias].sort();
    const linhas = comps.map((c) => {
      const t = ctx.folha(c).find((x) => x.cpf === p.cpf);
      return [compBr(c), valor(t?.proventos), valor(t?.descontos), valor(t?.liquido), valor(t?.pago)];
    });
    const soma = somaCompleta(comps.map((c) => num(ctx.folha(c).find((x) => x.cpf === p.cpf)?.liquido)));
    return {
      conclusao: `${primeiro}: líquido somado de ${compBr(comps[0])} a ${compBr(comps.at(-1)!)} é ${comSelo(soma, '[CALC]')}${soma == null ? ' (há mês sem remuneração importada)' : ''}.`,
      tabela: { colunas: ['Competência', 'Proventos', 'Descontos', 'Líquido', 'Pago'], linhas },
      acoes: [rotaPessoa(p)], ferramentas: ['consultar_trabalhador'], sugestoes,
    };
  }

  const t = ctx.folha(comp).find((x) => x.cpf === p.cpf);
  if (!t) return semRemuneracao(ctx, p, comp);
  const alvo = medida === 'inss' || medida === 'fgts' || medida === 'irrf' ? tributoDe(t, medida) : t[medida];
  const rotulo = { liquido: 'líquido', proventos: 'total de proventos', descontos: 'total de descontos', inss: 'INSS descontado', fgts: 'FGTS', irrf: 'IRRF retido' }[medida];
  return {
    conclusao: `${primeiro} teve ${rotulo} de ${valor(alvo)} em ${compBr(comp)}.${nota ? ` ${nota}` : ''}`,
    linhas: [
      `Proventos: ${valor(t.proventos)}`,
      `Descontos: ${valor(t.descontos)}`,
      `Líquido calculado: ${valor(t.liquido)}`,
      `Pago (S-1210): ${valor(t.pago)}`,
      `INSS: ${valor(tributoDe(t, 'inss'))} · FGTS: ${valor(tributoDe(t, 'fgts'))} · IRRF: ${valor(tributoDe(t, 'irrf'))}`,
      `Situação: ${String(t.situacao.v ?? '[AUSENTE]')}`,
      ...t.pendencias.filter((x) => x.categoria === 'divergencia').map((x) => `Atenção: ${x.mensagem}`),
    ],
    acoes: [rotaPessoa(p), { rotulo: 'Abrir recibo', rota: rotaRelatorio(ctx, 'recibo', comp) }],
    ferramentas: ['consultar_trabalhador'],
    sugestoes,
  };
}

export async function demonstrativo(ctx: Contexto, it: Interpretacao, compPedida: string): Promise<Resposta> {
  const p = it.entidades.trabalhador!;
  const rescisao = /\brescis|\bdesligamento\b/.test(it.texto);
  let { comp, nota } = compDaPessoa(ctx, it, p, compPedida);
  if (rescisao && !it.entidades.competencias.length) {
    const c = ctx.competencias.find((x) => ctx.folha(x).some((t) => t.cpf === p.cpf && t.dms.some((d) => d.origem !== 'S-1200')));
    if (c) [comp, nota] = [c, undefined];
  }
  const t = ctx.folha(comp).find((x) => x.cpf === p.cpf);
  if (!t) return semRemuneracao(ctx, p, comp);
  const dms = rescisao && t.dms.some((d) => d.origem !== 'S-1200') ? t.dms.filter((d) => d.origem !== 'S-1200') : t.dms;
  const soDescontos = !!it.entidades.soDescontos;
  const itens = dms.flatMap((d) => d.itens).filter((i) => !soDescontos || i.rub.tp === '2');
  const linhas = [...itens]
    .sort((a, b) => (a.rub.tp ?? '9').localeCompare(b.rub.tp ?? '9'))
    .map((i) => [`${i.codRubr} ${typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : '[AUSENTE]'}`, i.rub.tp ? descrever(TP_RUBR, i.rub.tp).replace(/^\d+ - /, '') : '[AUSENTE]', valor(i.valor)]);
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'detalhar_demonstrativo', { competencia: comp, trabalhador: p.cpf }, comp);
  const confs = (tool?.dados as { conferencias?: Array<{ status: string; titulo: string; explicacao: string }> } | undefined)?.conferencias ?? [];
  if (soDescontos) {
    return {
      conclusao: linhas.length
        ? `${chamar(p)} teve ${pl(linhas.length, 'desconto', 'descontos')} em ${compBr(comp)}, num total de ${valor(t.descontos)}: ${itens.map((i) => `${typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : i.codRubr} (${brl(i.vNum)})`).join(', ')}.${nota ? ` ${nota}` : ''}`
        : `${chamar(p)} não tem desconto lançado em ${compBr(comp)}.`,
      tabela: { titulo: linhas.length ? 'Descontos' : undefined, colunas: ['Rubrica', 'Tipo', 'Valor'], linhas },
      acoes: [{ rotulo: 'Abrir recibo', rota: rotaRelatorio(ctx, 'recibo', comp) }, rotaPessoa(p)],
      ferramentas: ['detalhar_demonstrativo'],
      sugestoes: [`Holerite de ${chamar(p)}`, 'E no mês anterior?'],
    };
  }
  return {
    conclusao: `${rescisao ? 'Rescisão' : 'Demonstrativo'} de ${chamar(p)} em ${compBr(comp)}: líquido ${valor(rescisao && dms.length === 1 ? dms[0].liquido : t.liquido)}.${nota ? ` ${nota}` : ''}`,
    linhas: dms.map((d) => `${d.ideDmDev} (${d.origem}): proventos ${valor(d.proventos)}, descontos ${valor(d.descontos)}, pago ${valor(d.pago)}${d.pagamento ? ` em ${dtBr(String(d.dtPgto.v))}` : ''}`),
    fazer: confs.filter((c) => c.status === 'divergente').map((c) => `${c.titulo}: ${c.explicacao}`),
    tabela: { colunas: ['Rubrica', 'Tipo', 'Valor'], linhas },
    acoes: [{ rotulo: 'Abrir recibo', rota: rotaRelatorio(ctx, rescisao ? 'rescisao' : 'recibo', comp) }, rotaPessoa(p), ...(tool?.acoes ?? [])],
    ferramentas: [tool ? 'detalhar_demonstrativo' : 'consultar_trabalhador'],
    sugestoes: ['E no mês anterior?', `Quanto de FGTS de ${chamar(p)}?`],
  };
}

export function ficha(ctx: Contexto, it: Interpretacao): Resposta {
  const p = it.entidades.trabalhador!;
  const d = detalheTrabalhador(ctx.arm.db, ctx.tab, ctx.empresa, p.cpf);
  const contrato = d.historicoContratual.at(-1);
  const vinculo = d.vinculos[0];
  const admissao = vinculo?.inicio ?? null;
  return {
    conclusao: `${chamar(p)}: ${contrato?.cargo.v ?? 'cargo [AUSENTE]'}, ${admissao ? `admissão em ${dtBr(admissao)}` : 'sem S-2200/S-2300 importado'}${d.desligamento?.data ? `, desligamento em ${dtBr(d.desligamento.data)}` : ''}.`,
    linhas: [
      `Matrícula: ${p.matricula ?? '[AUSENTE]'}`,
      `Salário contratual: ${valor(contrato?.salario)}`,
      `Categoria: ${vinculo?.categoria ? descrever(COD_CATEG, vinculo.categoria) : '[AUSENTE]'}`,
      `Dependentes para IRRF: ${valor(d.dependentesIrrf)}`,
      ...d.afastamentos.map((a) => `Afastamento: ${a.motivo ?? 'motivo não informado'}, de ${a.inicio ? dtBr(a.inicio) : '[AUSENTE]'} a ${a.fim ? dtBr(a.fim) : 'sem término informado'}`),
      `Remuneração importada em: ${d.remuneracoes.map((r) => compBr(r.competencia)).join(', ') || '[AUSENTE]'}`,
    ],
    acoes: [rotaPessoa(p)],
    ferramentas: ['consultar_trabalhador'],
    sugestoes: [`Quanto ${chamar(p)} ganhou?`, `Holerite de ${chamar(p)}`],
  };
}

export function dependentes(ctx: Contexto, comp: string): Resposta {
  const linhas = listarTrabalhadores(ctx.arm.db, ctx.tab, ctx.empresa, comp).map((t) => ({
    nome: nomeDe(t.nome.v, t.cpf),
    qtd: num(detalheTrabalhador(ctx.arm.db, ctx.tab, ctx.empresa, t.cpf).dependentesIrrf),
  }));
  const com = linhas.filter((x) => (x.qtd ?? 0) > 0);
  const semDado = linhas.filter((x) => x.qtd == null).length;
  return {
    conclusao: com.length
      ? `${pl(com.length, 'trabalhador tem', 'trabalhadores têm')} dependente para o imposto de renda: ${com.slice(0, 5).map((x) => `${x.nome} (${x.qtd})`).join(', ')}.`
      : 'Nenhum trabalhador tem dependente para o imposto de renda nos arquivos importados.',
    linhas: semDado ? [`Sem a informação [AUSENTE]: ${pl(semDado, 'trabalhador', 'trabalhadores')}.`] : undefined,
    tabela: { colunas: ['Trabalhador', 'Dependentes [XML]'], linhas: com.length > 1 ? com.map((x) => [x.nome, String(x.qtd)]) : [] },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }],
    ferramentas: ['consultar_trabalhador'],
    sugestoes: ['Quanto de IRRF nesta folha?', 'Quem ganha mais?'],
  };
}

export function listaTrabalhadores(ctx: Contexto, comp: string, texto = ''): Resposta {
  const base = listarTrabalhadores(ctx.arm.db, ctx.tab, ctx.empresa, comp);
  // "quem são os aprendizes?": o que se pede é uma função que existe no cadastro
  const raiz = (w: string) => w.replace(/(es|s)$/, '');
  const termos = texto.split(' ').filter((w) => w.length >= 6 && !/^(trabalha|quant|quais|pessoa|empresa|folha)/.test(w)).map(raiz);
  const daFuncao = termos.length ? base.filter((t) => normalizar(String(t.cargo ?? '')).split(' ').some((c) => termos.includes(raiz(c)))) : [];
  const todos = daFuncao.length ? daFuncao : base;
  const naFolha = ctx.folha(comp).length;
  return {
    conclusao: daFuncao.length
      ? `${pl(daFuncao.length, 'trabalhador', 'trabalhadores')} de ${base.length} nessa função: ${daFuncao.slice(0, 5).map((t) => nomeDe(t.nome.v, t.cpf)).join(', ')}.`
      : `Há ${pl(todos.length, 'trabalhador', 'trabalhadores')} na base, ${naFolha} com remuneração em ${compBr(comp)}.`,
    tabela: {
      colunas: ['Trabalhador', 'Matrícula', 'Situação', 'Líquido [CALC]'],
      linhas: todos.map((t) => [nomeDe(t.nome.v, t.cpf), t.matricula ?? '[AUSENTE]', String(t.situacao), t.liquido == null ? '[AUSENTE]' : brl(Number(t.liquido))]),
    },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: ['Quem ganha mais?', 'Quem foi admitido?', 'Quem está de férias?'],
  };
}

interface Posicao {
  posicao: number;
  trabalhador: { nome: string | null; cpf: string };
  valor: number;
}

export async function ranking(ctx: Contexto, it: Interpretacao, comp: string): Promise<Resposta> {
  const menor = it.entidades.ordem === 'menor' || it.entidades.filtro?.op === '<';
  const porPendencia = /pendenc|diverg/.test(it.texto);
  const horas = /hora ?extra|horas extras/.test(it.texto);
  const medida = horas ? 'horas_extras' : (it.entidades.medida ?? (it.entidades.filtro ? 'liquido' : 'proventos'));
  const rotulo = porPendencia ? 'pendências' : { liquido: 'líquido', proventos: 'proventos', descontos: 'descontos', inss: 'INSS', fgts: 'FGTS', irrf: 'IRRF', horas_extras: 'horas extras' }[medida];
  const filtro = it.entidades.filtro;
  let posicoes: Posicao[];
  let fora = 0;
  let acoes: Resposta['acoes'] = [];
  if (porPendencia) {
    posicoes = ctx.folha(comp)
      .map((t) => ({ posicao: 0, trabalhador: { nome: typeof t.nome.v === 'string' ? t.nome.v : null, cpf: t.cpf }, valor: t.pendencias.filter((x) => x.nivel !== 'info').length }))
      .sort((a, b) => (menor ? a.valor - b.valor : b.valor - a.valor))
      .map((x, i) => ({ ...x, posicao: i + 1 }));
  } else {
    const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'ranking_folha', { competencia: comp, criterio: medida, ordem: menor ? 'menores' : 'maiores', limite: 100 }, comp);
    const dados = tool?.dados as { posicoes: Posicao[]; semDados: { total: number } } | undefined;
    posicoes = dados?.posicoes ?? [];
    fora = dados?.semDados.total ?? 0;
    acoes = tool?.acoes ?? [];
  }
  if (filtro) posicoes = posicoes.filter((x) => (filtro.op === '>' ? x.valor > filtro.valor : x.valor < filtro.valor));
  const fmtV = (v: number) => (porPendencia ? String(v) : brl(v));
  const nome = (x: Posicao) => nomeDe(x.trabalhador.nome, x.trabalhador.cpf);
  const primeiros = posicoes.filter((x) => x.valor === posicoes[0]?.valor);
  const corte = filtro ? `${filtro.op === '>' ? 'mais' : 'menos'} de ${brl(filtro.valor)}` : '';
  const conclusao = filtro
    ? posicoes.length
      ? `${pl(posicoes.length, 'trabalhador tem', 'trabalhadores têm')} ${corte} de ${rotulo} em ${compBr(comp)}: ${posicoes.slice(0, 5).map((x) => `${nome(x)} (${brl(x.valor)})`).join(', ')}${posicoes.length > 5 ? ' e outros' : ''}.`
      : `Ninguém tem ${corte} de ${rotulo} em ${compBr(comp)}.`
    : !posicoes.length
      ? `Não há valores de ${rotulo} em ${compBr(comp)} [AUSENTE].`
      : `${primeiros.map(nome).join(' e ')} ${primeiros.length > 1 ? 'têm' : 'tem'} ${menor ? 'o menor valor' : 'o maior valor'} de ${rotulo} em ${compBr(comp)}: ${fmtV(posicoes[0].valor)}${porPendencia ? '' : ' [CALC]'}.`;
  return {
    conclusao,
    linhas: fora ? [`${pl(fora, 'trabalhador ficou fora', 'trabalhadores ficaram fora')} da ordem por falta de dado de ${rotulo}.`] : undefined,
    tabela: { colunas: ['Posição', 'Trabalhador', rotulo.charAt(0).toUpperCase() + rotulo.slice(1)], linhas: posicoes.slice(0, it.entidades.limite ?? 12).map((x) => [`${x.posicao}º`, nome(x), fmtV(x.valor)]) },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }, ...acoes],
    ferramentas: [porPendencia ? 'listar_pendencias_divergencias' : 'ranking_folha'],
    sugestoes: [menor ? 'E quem ganha mais?' : 'E quem ganha menos?', `Total da folha de ${compBr(comp)}`],
  };
}

export function rankingRubricas(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const soDescontos = /\bdescont/.test(it.texto);
  const mapa = new Map<string, { codigo: string; nome: string; tipo?: string; total: number; pessoas: Set<string> }>();
  let semValor = 0;
  for (const t of ctx.folha(comp)) {
    for (const i of t.dms.flatMap((d) => d.itens)) {
      if (i.rub.tp === '3' || i.rub.tp === '4' || (soDescontos && i.rub.tp !== '2')) continue;
      if (i.vNum == null) { semValor++; continue; }
      const r = mapa.get(i.codRubr) ?? { codigo: i.codRubr, nome: typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : `Rubrica ${i.codRubr}`, tipo: i.rub.tp, total: 0, pessoas: new Set<string>() };
      r.total += centavos(i.vNum);
      r.pessoas.add(t.cpf);
      mapa.set(i.codRubr, r);
    }
  }
  const lista = [...mapa.values()].sort((a, b) => b.total - a.total);
  const tipo = (tp?: string) => (tp === '1' ? 'Provento' : tp === '2' ? 'Desconto' : '[AUSENTE]');
  const maior = lista[0];
  return {
    conclusao: maior
      ? `${maior.nome} é ${soDescontos ? 'o maior desconto' : 'a rubrica de maior valor'} em ${compBr(comp)}: ${brl(maior.total / 100)} [CALC], em ${pl(maior.pessoas.size, 'trabalhador', 'trabalhadores')}.`
      : `Não há ${soDescontos ? 'descontos' : 'rubricas com valor'} em ${compBr(comp)} [AUSENTE].`,
    linhas: semValor ? [`${pl(semValor, 'lançamento sem valor ficou', 'lançamentos sem valor ficaram')} fora da soma.`] : undefined,
    tabela: { titulo: lista.length ? (soDescontos ? 'Descontos por valor' : 'Rubricas por valor') : undefined, colunas: ['Rubrica', 'Tipo', 'Total [CALC]', 'Trabalhadores'], linhas: lista.map((r) => [`${r.codigo} ${r.nome}`, tipo(r.tipo), brl(r.total / 100), String(r.pessoas.size)]) },
    acoes: [{ rotulo: 'Rubricas na competência', rota: '#/relatorios/rubricas_competencia' }],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: ['Audite as rubricas', 'Quem ganha mais?'],
  };
}

interface Movimento {
  trabalhador: { nome: string | null; cpf: string };
  data?: string;
  inicio?: string | null;
  fim?: string | null;
  motivo?: string | { codigo: string | null; descricao: string | null };
  evento?: string;
  cargo?: { valor: string | null };
  prazoPagamento?: { data: string | null; motivo?: string } | string;
  pagamento?: { dataPagamento: { valor: string | null } | null; valorPago?: { valor: number | null } };
  salarioAnterior?: { valor: number | null };
  salarioNovo?: { valor: number | null };
}

type Lista = { total: number; itens: Movimento[] };
type Movimentacao = Record<'admissoes' | 'desligamentos' | 'ferias' | 'afastamentos' | 'alteracoesSalariais', Lista>;

async function movimentos(ctx: Contexto, periodos: string[]) {
  const mensais = ctx.competencias.filter((c) => c.length === 7).sort();
  const ordenados = [...periodos].sort();
  // sem competência pedida, vale todo o histórico (admissões anteriores à primeira folha também)
  const perIni = ordenados[0] ?? '1990-01';
  const perFim = ordenados.at(-1) ?? mensais.at(-1);
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'listar_movimentacao', { perIni, perFim }, perFim);
  return { dados: tool?.dados as Movimentacao | undefined, acoes: tool?.acoes ?? [] };
}

const quemE = (m: Movimento) => nomeDe(m.trabalhador.nome, m.trabalhador.cpf);
const motivoDe = (m: Movimento) => (typeof m.motivo === 'string' ? m.motivo : (m.motivo?.descricao ?? (m.motivo?.codigo ? `motivo ${m.motivo.codigo}` : 'motivo não informado')));

export async function movimentacao(ctx: Contexto, it: Interpretacao): Promise<Resposta> {
  const tipo = it.entidades.movimento;
  const periodos = it.entidades.competencias;
  const { dados, acoes } = await movimentos(ctx, periodos);
  const soUm = it.entidades.trabalhador?.cpf;
  const linhas: Array<{ data: string; cpf: string; l: string[] }> = [];
  const juntar = (itens: Movimento[] | undefined, mov: string, detalhe: (m: Movimento) => string) => {
    for (const m of itens ?? []) {
      const data = m.data ?? m.inicio ?? '';
      linhas.push({ data, cpf: m.trabalhador.cpf, l: [quemE(m), mov, data ? dtBr(data) : '[AUSENTE]', detalhe(m)] });
    }
  };
  if (!tipo || tipo === 'admitidos') juntar(dados?.admissoes.itens, 'Admissão', (m) => `${m.evento}${m.cargo?.valor ? `, ${m.cargo.valor}` : ''}`);
  if (!tipo || tipo === 'desligados') juntar(dados?.desligamentos.itens, 'Desligamento', motivoDe);
  const periodo = (m: Movimento) => `${motivoDe(m)}, ${m.fim ? `até ${dtBr(m.fim)}` : 'sem término informado'}`;
  if (!tipo || tipo === 'ferias') juntar(dados?.ferias.itens, 'Férias', periodo);
  if (!tipo || tipo === 'afastados' || tipo === 'ferias') juntar(tipo === 'ferias' ? [] : dados?.afastamentos.itens, 'Afastamento', periodo);
  const soSalario = !!soUm && !tipo && /\b(salario|cargo)\b/.test(it.texto);
  if (soSalario) linhas.length = 0;
  if (!tipo) juntar(dados?.alteracoesSalariais.itens, 'Alteração salarial', (m) => `de ${brl(m.salarioAnterior?.valor)} para ${brl(m.salarioNovo?.valor)}`);

  const filtradas = linhas.filter((x) => !soUm || x.cpf === soUm).sort((a, b) => b.data.localeCompare(a.data));
  const rotulo = soSalario ? 'alteração salarial' : tipo ? { admitidos: 'admissão', desligados: 'desligamento', ferias: 'férias', afastados: 'afastamento' }[tipo] : 'movimentação';
  const quando = periodos.length ? `em ${periodos.map(compBr).join(', ')}` : 'em todo o período importado';
  return {
    conclusao: !dados
      ? 'Não consegui listar a movimentação. Confira a tela de relatórios.'
      : filtradas.length
        ? `${pl(filtradas.length, 'registro', 'registros')} de ${rotulo} ${quando}: ${filtradas.slice(0, 3).map((x) => `${x.l[0]} (${x.l[2]})`).join(', ')}${filtradas.length > 3 ? ' e outros' : ''}.`
        : `Não há ${rotulo}${it.entidades.trabalhador ? ` de ${chamar(it.entidades.trabalhador)}` : ''} ${periodos.length ? `${quando} nos arquivos importados` : 'nos arquivos importados'}.`,
    tabela: { colunas: ['Trabalhador', 'Movimento', 'Data', 'Detalhe'], linhas: filtradas.map((x) => x.l) },
    acoes: [{ rotulo: 'Admissões e desligamentos', rota: '#/relatorios/admissoes_desligamentos' }, ...acoes],
    ferramentas: ['listar_movimentacao'],
    sugestoes: tipo === 'desligados' ? ['Até quando pago a rescisão?', 'Quem foi admitido?'] : ['Quem foi desligado?', 'Quem está de férias?'],
  };
}

export async function prazoRescisao(ctx: Contexto, it: Interpretacao): Promise<Resposta> {
  const { dados } = await movimentos(ctx, it.entidades.competencias);
  const soUm = it.entidades.trabalhador?.cpf;
  const itens = (dados?.desligamentos.itens ?? []).filter((m) => !soUm || m.trabalhador.cpf === soUm).sort((a, b) => b.data!.localeCompare(a.data!));
  const prazo = (m: Movimento) => (typeof m.prazoPagamento === 'object' ? m.prazoPagamento.data : (m.prazoPagamento ?? null));
  const pago = (m: Movimento) => m.pagamento?.dataPagamento?.valor ?? null;
  const situacao = (m: Movimento) => {
    const p = prazo(m);
    const d = pago(m);
    if (d) return p && d > p ? `paga em ${dtBr(d)}, depois do prazo` : `paga em ${dtBr(d)}`;
    return p && p < ctx.hoje ? 'prazo passou e não há pagamento importado' : 'sem pagamento importado';
  };
  const frase = (m: Movimento) =>
    prazo(m) ? `a rescisão de ${quemE(m)} deve ser paga até ${dtBr(prazo(m))} (${situacao(m)})` : `${quemE(m)}: sem prazo definido por não ter vínculo de emprego`;
  const lista = itens.slice(0, 3).map(frase).join('; ');
  return {
    conclusao: itens.length
      ? `${lista.charAt(0).toUpperCase()}${lista.slice(1)}.`
      : `Não há desligamento ${it.entidades.competencias.length ? `em ${it.entidades.competencias.map(compBr).join(', ')}` : 'nos arquivos importados'}; sem isso não há data-limite a informar.`,
    tabela: {
      colunas: ['Trabalhador', 'Desligamento', 'Pagar até', 'Situação'],
      linhas: itens.length > 1 ? itens.map((m) => [quemE(m), dtBr(m.data), prazo(m) ? dtBr(prazo(m)) : '[AUSENTE]', situacao(m)]) : [],
    },
    linhas: itens.length ? ['Regra: até dez dias do término do contrato (CLT, art. 477, parágrafo 6º).'] : undefined,
    fazer: itens.length ? ['A data não considera fim de semana nem feriado: confirme o dia útil antes de programar o pagamento.'] : undefined,
    acoes: [{ rotulo: 'Ver espelho de guias', rota: '#/automacao/guias' }, ...(itens[0] ? [{ rotulo: 'Abrir trabalhador', rota: `#/trabalhadores/${itens[0].trabalhador.cpf}` }] : [])],
    ferramentas: ['listar_movimentacao'],
    sugestoes: ['Mostre a rescisão', 'Quais guias vencem este mês?'],
  };
}

interface RubricaAchada {
  encontrado: boolean;
  motivo?: string;
  rubrica?: {
    codigo: string;
    descricao: { valor: string | null };
    tipo: string | null;
    natureza: { codigo: string; descricao: string | null } | null;
    incidencias: Record<'inss' | 'irrf' | 'fgts', { codigo: string; descricao: string | null } | null>;
    cadastro: { evento: string | null; motivo?: string };
  };
  rubricas?: Array<{ codigo: string; descricao: string | null }>;
  competencia: string;
  total?: { valor: number | null };
  trabalhadores?: Array<{ nome: string | null; cpf: string; valor: number | null; selo: string }>;
}

export async function consultaRubrica(ctx: Contexto, it: Interpretacao, comp: string): Promise<Resposta> {
  const citada = it.entidades.rubrica?.codigo ?? it.entidades.termoRubrica;
  const listagem = () => ctx.rubricas().sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
  if (!citada) {
    const todas = listagem();
    return {
      conclusao: `Há ${pl(todas.length, 'rubrica', 'rubricas')} na base. Diga o código ou o nome para ver incidências e valores.`,
      tabela: { colunas: ['Código', 'Descrição'], linhas: todas.map((x) => [x.codigo, x.descricao ?? '[AUSENTE]']) },
      acoes: [{ rotulo: 'Rubricas na competência', rota: '#/relatorios/rubricas_competencia' }],
      ferramentas: ['consultar_rubrica'],
      sugestoes: ['Audite as rubricas', 'Qual rubrica pesa mais?'],
    };
  }
  const alvo = it.entidades.competencias[0] ?? comp;
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'consultar_rubrica', { competencia: alvo, busca: citada }, alvo);
  const d = tool?.dados as RubricaAchada | undefined;
  const comuns = {
    acoes: [{ rotulo: 'Rubricas na competência', rota: '#/relatorios/rubricas_competencia' }, ...(tool?.acoes ?? [])],
    ferramentas: ['consultar_rubrica'],
    sugestoes: ['Audite as rubricas', 'Qual rubrica pesa mais?'],
  };
  if (!d?.encontrado) {
    return {
      ...comuns,
      conclusao: `Não existe rubrica "${citada}" nesta empresa: nem no cadastro (S-1010), nem na folha importada.`,
      tabela: { titulo: 'Rubricas que existem', colunas: ['Código', 'Descrição'], linhas: listagem().map((x) => [x.codigo, x.descricao ?? '[AUSENTE]']) },
    };
  }
  if (!d.rubrica) {
    return {
      ...comuns,
      conclusao: `Há ${d.rubricas?.length ?? 0} rubricas que combinam com "${citada}". Qual código?`,
      tabela: { titulo: 'Rubricas encontradas', colunas: ['Código', 'Descrição'], linhas: (d.rubricas ?? []).map((x) => [x.codigo, x.descricao ?? '[AUSENTE]']) },
    };
  }
  const r = d.rubrica;
  const inc = (x: { codigo: string; descricao: string | null } | null) => (x ? `${x.codigo}${x.descricao ? ` - ${x.descricao}` : ''}` : '[AUSENTE]');
  const alertas = auditarRubricasS1010(ctx.arm, ctx.empresa).alertas.filter((a) => a.codRubr === r.codigo);
  const pergunta = /\bcert|\bcorret|\berrad/.test(it.texto);
  const nome = r.descricao.valor ?? 'sem descrição';
  const lancamentos = d.trabalhadores?.length
    ? `${brl(d.total?.valor)} [CALC] para ${pl(d.trabalhadores.length, 'trabalhador', 'trabalhadores')} em ${compBr(d.competencia)}`
    : `sem lançamento em ${compBr(d.competencia)}`;
  return {
    ...comuns,
    conclusao: pergunta
      ? alertas.length
        ? `A rubrica ${r.codigo} (${nome}) tem ${pl(alertas.length, 'apontamento', 'apontamentos')} na auditoria.`
        : r.cadastro.evento
          ? `A rubrica ${r.codigo} (${nome}) não tem apontamento nas regras que o sistema confere; veja as incidências abaixo.`
          : `Não dá para conferir a rubrica ${r.codigo} (${nome}): ${r.cadastro.motivo}.`
      : `Rubrica ${r.codigo} (${nome}): ${lancamentos}.`,
    linhas: [
      ...alertas.map((a) => a.motivo),
      ...(pergunta ? [`Valores: ${lancamentos}`] : []),
      `Tipo: ${r.tipo ?? '[AUSENTE]'}`,
      `Natureza: ${r.natureza ? inc(r.natureza) : '[AUSENTE]'}`,
      `Incidência INSS: ${inc(r.incidencias.inss)}`,
      `Incidência IRRF: ${inc(r.incidencias.irrf)}`,
      `Incidência FGTS: ${inc(r.incidencias.fgts)}`,
    ],
    tabela: { colunas: ['Trabalhador', 'Valor'], linhas: (d.trabalhadores ?? []).map((x) => [nomeDe(x.nome, x.cpf), x.valor == null ? '[AUSENTE]' : `${brl(x.valor)} [${x.selo}]`]) },
  };
}

export function consignado(ctx: Contexto, it: Interpretacao, comp: string): Resposta | Promise<Resposta> {
  const rubricas = ctx.rubricas().filter((r) => /consign|empr[eé]st/i.test(r.descricao ?? ''));
  if (rubricas.length === 1) return consultaRubrica(ctx, { ...it, entidades: { ...it.entidades, rubrica: rubricas[0] } }, comp);
  return {
    conclusao: rubricas.length
      ? `Há ${pl(rubricas.length, 'rubrica', 'rubricas')} com nome de consignado ou empréstimo.`
      : 'Não há rubrica com nome de consignado ou empréstimo nos arquivos importados [AUSENTE].',
    linhas: rubricas.map((r) => `${r.codigo}: ${r.descricao}`),
    fazer: ['Se há desconto de consignado, importe o S-1010 e os S-1200 que o contêm.'],
    acoes: [{ rotulo: 'Obter XMLs', rota: '#/obter' }],
    ferramentas: ['auditar_rubricas_s1010'],
    sugestoes: ['Liste as rubricas', 'Quais os descontos da folha?'],
  };
}
