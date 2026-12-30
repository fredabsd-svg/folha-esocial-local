/** Trabalhadores, rankings, movimentação e rubricas. */
import { afastamentos, descricaoAfastamento, rubrica, vinculos } from '../../dominio/cadastros.js';
import { num, str } from '../../dominio/dados.js';
import { dtBr, type TrabalhadorFolha } from '../../dominio/folha.js';
import { COD_CATEG, descrever, INC_CP, INC_FGTS, INC_IRRF, MTV_DESLIG, TP_RUBR } from '../../esocial/catalogo.js';
import { detalheTrabalhador, listarTrabalhadores } from '../../servicos/consultas.js';
import { txt } from '../../xml/arvore.js';
import { moduloAnaliseFolha } from '../analise-folha.js';
import { compBr, type Contexto, type Pessoa } from './contexto.js';
import type { Interpretacao } from './intencoes.js';
import { brl, chamarFerramenta, comSelo, nomeDe, somaCompleta, somaPresentes, valor, type Resposta } from './resposta.js';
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
  const itens = dms.flatMap((d) => d.itens);
  const linhas = [...itens]
    .sort((a, b) => (a.rub.tp ?? '9').localeCompare(b.rub.tp ?? '9'))
    .map((i) => [`${i.codRubr} ${typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : '[AUSENTE]'}`, i.rub.tp ? descrever(TP_RUBR, i.rub.tp).replace(/^\d+ - /, '') : '[AUSENTE]', valor(i.valor)]);
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'detalhar_demonstrativo', { competencia: comp, cpf: p.cpf, matricula: p.matricula ?? undefined, trabalhador: p.matricula ?? p.cpf, busca: p.matricula ?? p.cpf }, comp);
  return {
    conclusao: `${rescisao ? 'Rescisão' : 'Demonstrativo'} de ${chamar(p)} em ${compBr(comp)}: líquido ${valor(rescisao && dms.length === 1 ? dms[0].liquido : t.liquido)}.${nota ? ` ${nota}` : ''}`,
    linhas: dms.map((d) => `${d.ideDmDev} (${d.origem}): proventos ${valor(d.proventos)}, descontos ${valor(d.descontos)}, pago ${valor(d.pago)}${d.pagamento ? ` em ${dtBr(String(d.dtPgto.v))}` : ''}`),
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

export function listaTrabalhadores(ctx: Contexto, comp: string): Resposta {
  const todos = listarTrabalhadores(ctx.arm.db, ctx.tab, ctx.empresa, comp);
  const naFolha = ctx.folha(comp).length;
  return {
    conclusao: `Há ${todos.length} trabalhadores na base, ${naFolha} com remuneração em ${compBr(comp)}.`,
    tabela: {
      colunas: ['Trabalhador', 'Matrícula', 'Situação', 'Líquido [CALC]'],
      linhas: todos.map((t) => [nomeDe(t.nome.v, t.cpf), t.matricula ?? '[AUSENTE]', String(t.situacao), t.liquido == null ? '[AUSENTE]' : brl(Number(t.liquido))]),
    },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: ['Quem ganha mais?', 'Quem foi admitido?', 'Quem está de férias?'],
  };
}

export async function ranking(ctx: Contexto, it: Interpretacao, comp: string): Promise<Resposta> {
  const menor = it.entidades.ordem === 'menor';
  const porPendencia = /pendenc|diverg/.test(it.texto);
  const medida = it.entidades.medida ?? 'proventos';
  const rotulo = porPendencia ? 'pendências' : { liquido: 'líquido', proventos: 'proventos', descontos: 'descontos', inss: 'INSS', fgts: 'FGTS', irrf: 'IRRF' }[medida];
  const de = (t: TrabalhadorFolha): number | null =>
    porPendencia ? t.pendencias.filter((x) => x.nivel !== 'info').length : num(medida === 'inss' || medida === 'fgts' || medida === 'irrf' ? tributoDe(t, medida) : t[medida]);
  const todos = ctx.folha(comp).map((t) => ({ t, v: de(t) }));
  const com = todos.filter((x): x is { t: TrabalhadorFolha; v: number } => x.v != null).sort((a, b) => (menor ? a.v - b.v : b.v - a.v));
  const fora = todos.length - com.length;
  const mostrar = com.slice(0, it.entidades.limite ?? 12);
  const fmtV = (v: number) => (porPendencia ? String(v) : brl(v));
  const empatados = com.filter((x) => x.v === com[0]?.v);
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'ranking_folha', { competencia: comp, criterio: medida, limite: it.entidades.limite }, comp);
  return {
    conclusao: !com.length
      ? `Não há valores de ${rotulo} em ${compBr(comp)} [AUSENTE].`
      : `${empatados.length > 1 ? empatados.map((x) => nomeDe(x.t.nome.v, x.t.cpf)).join(' e ') : nomeDe(com[0].t.nome.v, com[0].t.cpf)} ${empatados.length > 1 ? 'têm' : 'tem'} ${menor ? 'o menor valor' : 'o maior valor'} de ${rotulo} em ${compBr(comp)}: ${fmtV(com[0].v)}${porPendencia ? '' : ' [CALC]'}.`,
    linhas: fora ? [`${fora} trabalhador(es) sem valor de ${rotulo} nos arquivos ficaram fora da ordem.`] : undefined,
    tabela: { colunas: ['Posição', 'Trabalhador', rotulo], linhas: mostrar.map((x, i) => [`${i + 1}º`, nomeDe(x.t.nome.v, x.t.cpf), fmtV(x.v)]) },
    acoes: [{ rotulo: 'Ver trabalhadores', rota: '#/trabalhadores' }, ...(tool?.acoes ?? [])],
    ferramentas: [tool ? 'ranking_folha' : 'consultar_folha_competencia'],
    sugestoes: [menor ? 'E quem ganha mais?' : 'E quem ganha menos?', `Total da folha de ${compBr(comp)}`],
  };
}

export async function movimentacao(ctx: Contexto, it: Interpretacao): Promise<Resposta> {
  const tipo = it.entidades.movimento;
  const periodos = it.entidades.competencias;
  const noPeriodo = (ini: string, fim = ini) => !periodos.length || periodos.some((c) => ini.slice(0, c.length) <= c && (fim || '9999').slice(0, c.length) >= c);
  const nome = new Map(ctx.pessoas().map((p) => [p.cpf, nomeDe(p.nome, p.cpf)]));
  const soUm = it.entidades.trabalhador?.cpf;
  const linhas: Array<{ data: string; l: string[] }> = [];
  const juntar = (cpf: string, mov: string, data: string, detalhe: string) =>
    linhas.push({ data, l: [nome.get(cpf) ?? nomeDe(undefined, cpf), mov, data ? dtBr(data) : '[AUSENTE]', detalhe] });

  if (!tipo || tipo === 'admitidos') {
    for (const v of vinculos(ctx.d)) {
      // sem competência pedida, a lista de admitidos é a de todo o histórico
      if (v.dtInicio && noPeriodo(v.dtInicio)) juntar(v.cpf, 'Admissão', v.dtInicio, `${v.origem}, matrícula ${v.matricula ?? '[AUSENTE]'}`);
    }
  }
  if (!tipo || tipo === 'desligados') {
    for (const ev of [...ctx.d.todos('S-2299'), ...ctx.d.todos('S-2399')]) {
      const motivo = txt(ev.raiz, 'infoDeslig/mtvDeslig') ?? '';
      if (ev.cpf && ev.dataRef && noPeriodo(ev.dataRef)) juntar(ev.cpf, 'Desligamento', ev.dataRef, MTV_DESLIG[motivo] ?? (motivo ? `motivo ${motivo}` : ev.tipo));
    }
  }
  if (!tipo || tipo === 'ferias' || tipo === 'afastados') {
    for (const p of ctx.pessoas()) {
      for (const a of afastamentos(ctx.d, p.cpf)) {
        const ferias = a.codMot === '15';
        if (tipo === 'ferias' && !ferias) continue;
        if (a.ini && noPeriodo(a.ini, a.fim ?? '')) juntar(p.cpf, ferias ? 'Férias' : 'Afastamento', a.ini, `${descricaoAfastamento(a.codMot)}, ${a.fim ? `até ${dtBr(a.fim)}` : 'sem término informado'}`);
      }
    }
  }
  const filtradas = linhas.filter((x) => !soUm || x.l[0] === nome.get(soUm)).sort((a, b) => b.data.localeCompare(a.data));
  const rotulo = tipo ? { admitidos: 'admissão', desligados: 'desligamento', ferias: 'férias', afastados: 'afastamento' }[tipo] : 'movimentação';
  const quando = periodos.length ? `em ${periodos.map(compBr).join(', ')}` : 'em todo o período importado';
  const comp = periodos[0];
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'listar_movimentacao', { competencia: comp, tipo }, comp);
  return {
    conclusao: filtradas.length
      ? `${filtradas.length} registro(s) de ${rotulo} ${quando}: ${filtradas.slice(0, 3).map((x) => `${x.l[0]} (${x.l[2]})`).join(', ')}${filtradas.length > 3 ? ' e outros' : ''}.`
      : `Não há ${rotulo} ${quando} nos arquivos importados.`,
    tabela: { colunas: ['Trabalhador', 'Movimento', 'Data', 'Detalhe'], linhas: filtradas.map((x) => x.l) },
    fazer: tipo === 'desligados' && filtradas.length ? ['Confira o prazo de pagamento da rescisão no espelho de guias.'] : undefined,
    acoes: [{ rotulo: 'Admissões e desligamentos', rota: '#/relatorios/admissoes_desligamentos' }, ...(tool?.acoes ?? [])],
    ferramentas: [tool ? 'listar_movimentacao' : 'consultar_trabalhador'],
    sugestoes: tipo === 'desligados' ? ['Mostre a rescisão', 'Quem foi admitido?', 'Quais guias vencem este mês?'] : ['Quem foi desligado?', 'Quem está de férias?'],
  };
}

export async function consultaRubrica(ctx: Contexto, it: Interpretacao, comp: string): Promise<Resposta> {
  const r = it.entidades.rubrica;
  if (!r) {
    const todas = ctx.rubricas().sort((a, b) => a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }));
    return {
      conclusao: `Há ${todas.length} rubricas na base. Diga o código ou o nome para ver incidências e valores.`,
      tabela: { colunas: ['Código', 'Descrição'], linhas: todas.map((x) => [x.codigo, x.descricao ?? '[AUSENTE]']) },
      acoes: [{ rotulo: 'Rubricas na competência', rota: '#/relatorios/rubricas_competencia' }],
      ferramentas: ['auditar_rubricas_s1010'],
      sugestoes: ['Audite as rubricas', `Rubrica ${todas[0]?.codigo ?? '1000'}`],
    };
  }
  const comps = it.entidades.competencias.length ? it.entidades.competencias : [comp];
  const linhas: string[][] = [];
  const valores: Array<number | null> = [];
  let inc: ReturnType<typeof rubrica> | undefined;
  for (const c of [...comps].sort()) {
    for (const t of ctx.folha(c)) {
      for (const i of t.dms.flatMap((d) => d.itens)) {
        if (i.codRubr !== r.codigo) continue;
        inc = i.rub;
        valores.push(i.vNum);
        linhas.push([nomeDe(t.nome.v, t.cpf), compBr(c), valor(i.valor)]);
      }
    }
  }
  inc ??= rubrica(ctx.d, r.codigo, 'TAB01', comp);
  const s = somaPresentes(valores);
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'consultar_rubrica', { competencia: comps[0], codigo: r.codigo, codRubr: r.codigo, rubrica: r.codigo, busca: r.codigo }, comps[0]);
  const existe = !!r.descricao || linhas.length > 0 || inc.encontrada;
  return {
    conclusao: !existe
      ? `Não encontrei a rubrica ${r.codigo} na base [AUSENTE].`
      : `Rubrica ${r.codigo} (${r.descricao ?? str(inc.dsc) ?? 'sem descrição'}): ${linhas.length ? `${brl(s.valor)} [CALC] em ${linhas.length} lançamento(s) em ${comps.map(compBr).join(', ')}` : `sem lançamento em ${comps.map(compBr).join(', ')}`}.`,
    linhas: existe && inc.encontrada ? [
      `Tipo: ${inc.tp ? descrever(TP_RUBR, inc.tp) : '[AUSENTE]'}`,
      `Incidência INSS: ${inc.cp ? descrever(INC_CP, inc.cp) : '[AUSENTE]'}`,
      `Incidência IRRF: ${inc.ir ? descrever(INC_IRRF, inc.ir) : '[AUSENTE]'}`,
      `Incidência FGTS: ${inc.fgts ? descrever(INC_FGTS, inc.fgts) : '[AUSENTE]'}`,
    ] : undefined,
    tabela: { colunas: ['Trabalhador', 'Competência', 'Valor'], linhas },
    acoes: [{ rotulo: 'Rubricas na competência', rota: '#/relatorios/rubricas_competencia' }, ...(tool?.acoes ?? [])],
    ferramentas: [tool ? 'consultar_rubrica' : 'consultar_folha_competencia'],
    sugestoes: ['Audite as rubricas', 'Resumo da folha'],
  };
}

export function consignado(ctx: Contexto, it: Interpretacao, comp: string): Resposta | Promise<Resposta> {
  const rubricas = ctx.rubricas().filter((r) => /consign|empr[eé]st/i.test(r.descricao ?? ''));
  if (rubricas.length === 1) return consultaRubrica(ctx, { ...it, entidades: { ...it.entidades, rubrica: rubricas[0] } }, comp);
  return {
    conclusao: rubricas.length
      ? `Há ${rubricas.length} rubricas com nome de consignado ou empréstimo.`
      : 'Não há rubrica com nome de consignado ou empréstimo nos arquivos importados [AUSENTE].',
    linhas: rubricas.map((r) => `${r.codigo}: ${r.descricao}`),
    fazer: ['Se há desconto de consignado, importe o S-1010 e os S-1200 que o contêm.'],
    acoes: [{ rotulo: 'Obter XMLs', rota: '#/obter' }],
    ferramentas: ['auditar_rubricas_s1010'],
    sugestoes: ['Liste as rubricas', 'Quais os descontos da folha?'],
  };
}
