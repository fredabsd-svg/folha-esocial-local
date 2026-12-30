/** Resumo, fechamento, comparação, tributos, 13º, pagamentos e pendências da folha. */
import type { TrabalhadorFolha } from '../../dominio/folha.js';
import { afastamentos } from '../../dominio/cadastros.js';
import { num } from '../../dominio/dados.js';
import { dtBr } from '../../dominio/folha.js';
import { moduloAnaliseFolha } from '../analise-folha.js';
import { compBr, indDe, type Contexto } from './contexto.js';
import type { Interpretacao } from './intencoes.js';
import { brl, centavos, chamarFerramenta, comSelo, frasesDe, nomeDe, somaCompleta, somaPresentes, valor, type Resposta } from './resposta.js';

export const rotaRelatorio = (ctx: Contexto, tipo: string, comp: string) => `#/relatorios/${tipo}/previa/${comp}/${ctx.empresa}`;

export function totais(folha: TrabalhadorFolha[]) {
  const de = (k: 'proventos' | 'descontos' | 'liquido') => somaCompleta(folha.map((t) => num(t[k])));
  const semPagamento = folha.filter((t) => t.dms.some((d) => num(d.pago) == null)).length;
  return {
    proventos: de('proventos'),
    descontos: de('descontos'),
    liquido: de('liquido'),
    pago: semPagamento ? null : somaCompleta(folha.map((t) => num(t.pago))),
    pagoParcial: somaPresentes(folha.flatMap((t) => t.dms.map((d) => num(d.pago)))).valor,
    semPagamento,
  };
}

const textoFechamento = { fechada: 'Fechada [XML]', reaberta: 'Reaberta [XML]', 'sem S-1299': 'Sem S-1299 [AUSENTE]' } as const;

const incompletos = (folha: TrabalhadorFolha[]) =>
  folha.reduce((s, t) => s + t.conferencias.filter((c) => c.status === 'incompleto' || c.status === 'sem_referencia').length, 0);
const divergentes = (folha: TrabalhadorFolha[]) => folha.reduce((s, t) => s + t.conferencias.filter((c) => c.status === 'divergente').length, 0);

const ou = (v: number | null) => (v == null ? '[AUSENTE] documentação incompleta' : brl(v));

export function resumo(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const comps = it.entidades.intervalo ? [...it.entidades.competencias].sort() : [comp];
  const base = {
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: [`Por que a folha de ${compBr(comp)} não fecha?`, `Quem ganha mais em ${compBr(comp)}?`, 'Compare com o mês anterior'],
  };
  if (comps.length > 1) {
    const linhas = comps.map((c) => {
      const t = totais(ctx.folha(c));
      return [compBr(c), String(ctx.folha(c).length), ou(t.proventos), ou(t.descontos), ou(t.liquido), textoFechamento[ctx.fechamento(c)]];
    });
    const liquido = somaCompleta(comps.map((c) => totais(ctx.folha(c)).liquido));
    return {
      ...base,
      conclusao: `De ${compBr(comps[0])} a ${compBr(comps.at(-1)!)}, o líquido calculado somado é ${liquido == null ? '[AUSENTE] porque há mês incompleto' : `${brl(liquido)} [CALC]`}.`,
      tabela: { colunas: ['Competência', 'Trabalhadores', 'Proventos [CALC]', 'Descontos [CALC]', 'Líquido [CALC]', 'Fechamento'], linhas },
      acoes: [{ rotulo: 'Ver painel', rota: '#/painel' }],
    };
  }
  const folha = ctx.folha(comp);
  const t = totais(folha);
  const fech = ctx.fechamento(comp);
  const div = divergentes(folha);
  return {
    ...base,
    conclusao: /\bpago\b|\bpaguei\b|\bpagou\b|\bpagamentos?\b/.test(it.texto)
      ? `Em ${compBr(comp)}, o total pago (S-1210) é ${t.pago == null ? `[AUSENTE]: falta o S-1210 de ${t.semPagamento} trabalhador(es); o identificado até agora soma ${ou(t.pagoParcial)} [XML]` : `${brl(t.pago)} [XML]`}.`
      : `A folha de ${compBr(comp)} tem ${folha.length} trabalhadores e líquido calculado de ${comSelo(t.liquido, '[CALC]')}; ${fech === 'fechada' ? 'consta fechada' : fech === 'reaberta' ? 'está reaberta' : 'não tem fechamento S-1299 importado'}.`,
    linhas: [
      `Fechamento: ${textoFechamento[fech]}`,
      `Proventos [CALC] ${ou(t.proventos)}`,
      `Descontos [CALC] ${ou(t.descontos)}`,
      `Líquido [CALC] ${ou(t.liquido)}`,
      t.pago == null
        ? `Pagamentos S-1210 [XML] [AUSENTE] documentação incompleta (${t.semPagamento} sem pagamento; identificados até agora: ${ou(t.pagoParcial)})`
        : `Pagamentos S-1210 [XML] ${brl(t.pago)}`,
      `Conferências divergentes: ${div}`,
      `Conferências incompletas ou sem referência: ${incompletos(folha)}`,
    ],
    fazer: div ? ['Revise as divergências antes de entregar a folha.'] : undefined,
    acoes: [{ rotulo: 'Abrir resumo', rota: rotaRelatorio(ctx, 'resumo', comp) }, ...(div ? [{ rotulo: 'Ver pendências', rota: '#/pendencias' }] : [])],
  };
}

export function naoFecha(ctx: Contexto, comp: string): Resposta {
  const folha = ctx.folha(comp);
  const fech = ctx.fechamento(comp);
  const passos: string[] = [];
  const passo = (s: string) => passos.push(`${passos.length + 1}. ${s}`);
  const acoes = [];
  if (fech === 'reaberta') passo('A competência foi reaberta (S-1298) e não há S-1299 posterior importado. Envie o novo fechamento e importe o retorno. Caminho: Eventos, filtrando por S-1298 e S-1299.');
  else if (fech === 'sem S-1299') passo('Não há S-1299 entre os arquivos importados. Se você já fechou no portal, importe o XML do fechamento (tela Importações).');

  const semPgto = folha.flatMap((t) => t.dms.filter((d) => !d.pagamento).map((d) => `${nomeDe(t.nome.v, t.cpf)} (${d.ideDmDev})`));
  if (semPgto.length) {
    passo(`${semPgto.length} demonstrativo(s) sem S-1210 importado: ${semPgto.slice(0, 4).join(', ')}. Confira se o pagamento foi informado; ele pode pertencer ao mês seguinte. Caminho: Pendências.`);
  }
  const div = folha.flatMap((t) => t.pendencias.filter((p) => p.categoria === 'divergencia').map((p) => `${nomeDe(t.nome.v, t.cpf)}: ${p.mensagem}`));
  if (div.length) passo(`${div.length} divergência(s) de valor. ${div.slice(0, 3).join(' ')} Caminho: Pendências.`);
  const semVinculo = folha.filter((t) => t.pendencias.some((p) => p.categoria === 'evento_ausente' && /S-2200/.test(p.mensagem)));
  if (semVinculo.length) passo(`${semVinculo.length} trabalhador(es) sem S-2200/S-2300 importado. Caminho: Completar cadastro.`);
  const semRubrica = [...new Set(folha.flatMap((t) => t.dms.flatMap((d) => d.itens.filter((i) => !i.rub.encontrada).map((i) => i.codRubr))))];
  if (semRubrica.length) passo(`Rubrica(s) sem S-1010: ${semRubrica.join(', ')}. Importe a tabela de rubricas. Caminho: Importações.`);
  const g = ctx.guias(comp);
  const faltamTot = [
    !ctx.d.doPeriodo('S-5011', comp, indDe(comp)).length && 'S-5011',
    comp.length === 7 && !ctx.d.doPeriodo('S-5012', comp).length && 'S-5012',
    comp.length === 7 && !ctx.d.doPeriodo('S-5013', comp).length && 'S-5013',
  ].filter(Boolean);
  if (faltamTot.length) {
    passo(`Totalizadores ausentes: ${faltamTot.join(', ')} [AUSENTE]. ${fech === 'fechada' ? 'Baixe-os no eSocial e importe para conferir as guias (tela Obter XMLs).' : 'Eles são devolvidos pelo eSocial depois do fechamento.'}`);
  }

  if (fech !== 'fechada') acoes.push({ rotulo: 'Importar arquivos', rota: '#/importacoes' });
  acoes.push({ rotulo: 'Ver pendências', rota: '#/pendencias' }, { rotulo: 'Ver espelho de guias', rota: '#/automacao/guias' });
  const conclusao = fech === 'fechada'
    ? `A folha de ${compBr(comp)} consta fechada (S-1299) nos XMLs importados${passos.length ? `, mas há ${passos.length} ponto(s) a conferir` : ' e não encontrei pontos a conferir'}.`
    : passos.length
      ? `Na folha de ${compBr(comp)} encontrei ${passos.length} ponto(s), em ordem de prioridade.`
      : `Não encontrei bloqueio nos arquivos importados de ${compBr(comp)}.`;
  return {
    conclusao,
    linhas: [...passos, `Situação para guias: ${g.motivoProntidao}`],
    fazer: ['Se o eSocial recusou o envio, cole aqui o código e a mensagem do retorno: a validação oficial é do portal, e esta lista vem só dos arquivos importados.'],
    acoes,
    ferramentas: ['consultar_espelho_guias', 'listar_pendencias_divergencias'],
    sugestoes: ['Quais são as pendências?', `Quem não recebeu em ${compBr(comp)}?`, 'O que é o evento S-1299?'],
  };
}

export function pendencias(ctx: Contexto, comp: string): Resposta {
  const folha = ctx.folha(comp);
  const peso = { erro: 0, alerta: 1, info: 2 } as const;
  const lista = folha.flatMap((t) => t.pendencias).sort((a, b) => peso[a.nivel] - peso[b.nivel]);
  const fech = ctx.fechamento(comp);
  const orientacao = (categoria: string) =>
    categoria === 'divergencia' ? 'Conferir XML e recálculo' : categoria === 'ausente' || categoria === 'evento_ausente' ? 'Importar o evento que falta' : 'Completar os dados';
  const linhas = [
    ...(fech !== 'fechada' ? [['alerta', 'Empresa', fech === 'reaberta' ? 'Competência reaberta (S-1298) sem novo S-1299.' : 'S-1299 não importado.', 'Fechar ou importar o fechamento']] : []),
    ...lista.map((p) => [p.nivel, p.nome ?? (p.cpf ? nomeDe(undefined, p.cpf) : 'Empresa'), p.mensagem, orientacao(p.categoria)]),
  ];
  const erros = lista.filter((p) => p.nivel === 'erro').length;
  return {
    conclusao: linhas.length ? `${compBr(comp)} tem ${linhas.length} pendência(s), sendo ${erros} erro(s).` : `Não encontrei pendências em ${compBr(comp)} nos arquivos importados.`,
    tabela: { colunas: ['Gravidade', 'Trabalhador', 'O que é', 'O que fazer'], linhas },
    fazer: linhas.length ? ['Comece pelos erros; os itens "info" não impedem a conferência dos demais.'] : undefined,
    acoes: [{ rotulo: 'Ver pendências', rota: '#/pendencias' }, { rotulo: 'Relatório de divergências', rota: rotaRelatorio(ctx, 'divergencias', comp) }],
    ferramentas: ['listar_pendencias_divergencias'],
    sugestoes: [`Por que a folha de ${compBr(comp)} não fecha?`, 'Tem alguma anomalia?', 'Gerar mensagem de cobrança para o cliente'],
  };
}

export function pagamentos(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const pessoa = it.entidades.trabalhador;
  const folha = ctx.folha(comp).filter((t) => !pessoa || t.cpf === pessoa.cpf);
  const dms = folha.flatMap((t) => t.dms.map((d) => ({ t, d })));
  const sem = dms.filter((x) => !x.d.pagamento);
  const dif = dms.filter((x) => x.d.conferenciaLiquido.status === 'divergente');
  const ordenados = [...sem, ...dif, ...dms.filter((x) => !sem.includes(x) && !dif.includes(x))];
  return {
    conclusao: !dms.length
      ? `Não há demonstrativos em ${compBr(comp)} [AUSENTE].`
      : sem.length
        ? `Em ${compBr(comp)}, ${sem.length} de ${dms.length} demonstrativo(s) estão sem S-1210 importado${dif.length ? ` e ${dif.length} com valor pago diferente do calculado` : ''}.`
        : `Todos os ${dms.length} demonstrativo(s) de ${compBr(comp)} têm S-1210${dif.length ? `, mas ${dif.length} com valor diferente do calculado` : ''}.`,
    tabela: {
      colunas: ['Trabalhador', 'Demonstrativo', 'Líquido calculado', 'Pago (S-1210)', 'Data'],
      linhas: ordenados.map(({ t, d }) => [nomeDe(t.nome.v, t.cpf), d.ideDmDev, valor(d.liquido), valor(d.pago), d.pagamento ? dtBr(String(d.dtPgto.v)) : '[AUSENTE]']),
    },
    fazer: sem.length || dif.length ? ['Ausência de S-1210 aqui não prova falta de pagamento: confira o comprovante e importe o evento.'] : undefined,
    acoes: [{ rotulo: 'Relação de líquidos', rota: rotaRelatorio(ctx, 'liquidos', comp) }, { rotulo: 'Ver pendências', rota: '#/pendencias' }],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: [`Qual o líquido total de ${compBr(comp)}?`, 'Quais são as divergências?'],
  };
}

const NOME_TRIBUTO = { inss: 'INSS', fgts: 'FGTS', irrf: 'IRRF' } as const;

export function tributoDe(t: TrabalhadorFolha, tributo: 'inss' | 'fgts' | 'irrf') {
  if (tributo === 'inss') return t.bases.inssTotalRubricas;
  if (tributo === 'irrf') return t.bases.irrfTotalRetido;
  return t.bases.fgtsDepXml?.v != null ? t.bases.fgtsDepXml : t.bases.fgtsCalc;
}

export function tributos(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const folha = ctx.folha(comp);
  const pedidos = it.entidades.tributo ? [it.entidades.tributo] : (['inss', 'fgts', 'irrf'] as const);
  const g = ctx.guias(comp);
  const linhas: string[] = [];
  const total = (tr: 'inss' | 'fgts' | 'irrf') => {
    const s = somaPresentes(folha.map((t) => num(tributoDe(t, tr))));
    return { ...s, texto: s.valor == null ? '[AUSENTE]' : `${brl(s.valor)} [CALC]` };
  };
  for (const tr of pedidos) {
    const s = total(tr);
    const rotulo = tr === 'fgts' ? 'FGTS (depósito por trabalhador)' : `${NOME_TRIBUTO[tr]} descontado nas rubricas`;
    linhas.push(`${rotulo}: ${s.texto}${s.faltam && s.valor != null ? ` (${s.faltam} trabalhador(es) sem esse valor nos arquivos)` : ''}`);
    if (tr === 'inss') linhas.push(`S-5011 consolidado, para a DCTFWeb: ${ctx.d.doPeriodo('S-5011', comp, indDe(comp)).length ? `${brl(g.dctfweb.totalInssS5011)} [XML]` : '[AUSENTE]'}`);
    if (tr === 'fgts') linhas.push(`S-5013 consolidado, para o FGTS Digital: ${g.fgtsDigital.disponivel ? `${brl(g.fgtsDigital.totalS5013)} [XML]` : '[AUSENTE]'}`);
    if (tr === 'irrf') linhas.push(`S-5012 consolidado, para a DCTFWeb: ${comp.length === 7 && ctx.d.doPeriodo('S-5012', comp).length ? `${brl(g.dctfweb.totalIrrfS5012)} [XML]` : '[AUSENTE]'}`);
  }
  const principal = total(pedidos[0]);
  return {
    conclusao: pedidos.length === 1
      ? `${NOME_TRIBUTO[pedidos[0]]} de ${compBr(comp)}: ${principal.texto}${principal.valor == null ? ` (nenhum valor de ${NOME_TRIBUTO[pedidos[0]]} nos demonstrativos)` : ' somando os trabalhadores'}.`
      : `Encargos de ${compBr(comp)} por trabalhador: INSS ${total('inss').texto}, FGTS ${total('fgts').texto}, IRRF ${total('irrf').texto}.`,
    linhas,
    tabela: {
      colunas: ['Trabalhador', ...pedidos.map((p) => NOME_TRIBUTO[p])],
      linhas: folha.map((t) => [nomeDe(t.nome.v, t.cpf), ...pedidos.map((p) => valor(tributoDe(t, p)))]),
    },
    fazer: ['Para recolher, use o valor do portal oficial; confira antes pela prova real.'],
    acoes: [{ rotulo: 'Ver espelho de guias', rota: '#/automacao/guias' }],
    ferramentas: ['consultar_espelho_guias'],
    sugestoes: [`Quais guias da folha ${compBr(comp)}?`, 'A prova real bate?', pedidos[0] === 'fgts' ? 'E o INSS?' : 'E o FGTS?'],
  };
}

export async function comparacao(ctx: Contexto, it: Interpretacao): Promise<Resposta> {
  const mensais = ctx.competencias.filter((c) => c.length === 7);
  let pedidas = it.entidades.competencias.filter((c) => c.length === 7);
  if (pedidas.length === 0) pedidas = [ctx.ativa && mensais.includes(ctx.ativa) ? ctx.ativa : mensais[0]].filter(Boolean);
  if (pedidas.length === 1) {
    const i = mensais.indexOf(pedidas[0]);
    const outra = mensais[i + 1] ?? mensais[i - 1];
    if (outra) pedidas = [outra, pedidas[0]];
  }
  if (pedidas.length < 2) {
    return { conclusao: 'Só há uma competência mensal importada; não há com o que comparar.', acoes: [{ rotulo: 'Importar arquivos', rota: '#/importacoes' }], ferramentas: [], sugestoes: ['Resumo da folha'] };
  }
  const [base, atual] = [...pedidas.slice(0, 2)].sort();
  const pessoa = it.entidades.trabalhador;
  const filtrar = (c: string) => ctx.folha(c).filter((t) => !pessoa || t.cpf === pessoa.cpf);
  const [fa, fb] = [filtrar(base), filtrar(atual)];
  const [ta, tb] = [totais(fa), totais(fb)];
  const delta = (a: number | null, b: number | null) => (a == null || b == null ? null : (centavos(b) - centavos(a)) / 100);
  const sinal = (v: number | null) => (v == null ? '[AUSENTE]' : `${v > 0 ? '+' : ''}${brl(v)}`);

  const porRubrica = new Map<string, { nome: string; a: number; b: number }>();
  for (const [folha, lado] of [[fa, 'a'], [fb, 'b']] as const) {
    for (const i of folha.flatMap((t) => t.dms.flatMap((d) => d.itens))) {
      if (i.vNum == null || i.rub.tp === '3' || i.rub.tp === '4') continue;
      const r = porRubrica.get(i.codRubr) ?? { nome: typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : `Rubrica ${i.codRubr}`, a: 0, b: 0 };
      r[lado] += centavos(i.vNum);
      porRubrica.set(i.codRubr, r);
    }
  }
  const causas = [...porRubrica.values()].filter((r) => r.a !== r.b).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a)).slice(0, 5)
    .map((r) => `${r.nome}: ${sinal((r.b - r.a) / 100)} (de ${brl(r.a / 100)} para ${brl(r.b / 100)}) [CALC]`);

  const cpfs = [...new Set([...fa, ...fb].map((t) => t.cpf))];
  const eventos: string[] = [];
  const linhas = cpfs.map((cpf) => {
    const a = fa.find((t) => t.cpf === cpf);
    const b = fb.find((t) => t.cpf === cpf);
    const t = (b ?? a)!;
    const nome = nomeDe(t.nome.v, cpf);
    if (!a) eventos.push(`${nome} aparece só em ${compBr(atual)}.`);
    if (!b) eventos.push(`${nome} aparece só em ${compBr(base)}.`);
    const desl = b?.dms.some((d) => d.origem !== 'S-1200');
    if (desl) eventos.push(`${nome}: rescisão em ${compBr(atual)}.`);
    if (ctx.d.doTrabalhador('S-2206', cpf).some((ev) => (ev.dataRef ?? '').startsWith(atual))) eventos.push(`${nome}: alteração contratual (S-2206) em ${compBr(atual)}.`);
    for (const f of afastamentos(ctx.d, cpf, t.matricula)) {
      if ((f.ini ?? '').startsWith(atual) || (f.ini ?? '').startsWith(base)) eventos.push(`${nome}: ${f.codMot === '15' ? 'férias' : 'afastamento'} a partir de ${dtBr(f.ini)}.`);
    }
    const va = a ? num(a.liquido) : null;
    const vb = b ? num(b.liquido) : null;
    return { d: delta(va, vb), l: [nome, a ? valor(a.liquido) : '[AUSENTE]', b ? valor(b.liquido) : '[AUSENTE]', sinal(delta(va, vb))] };
  }).sort((x, y) => Math.abs(y.d ?? Infinity) - Math.abs(x.d ?? Infinity));

  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'detectar_anomalias_folha', { competencia: atual }, atual);
  const dl = delta(ta.liquido, tb.liquido);
  const quem = pessoa ? ` de ${nomeDe(pessoa.nome, pessoa.cpf)}` : '';
  return {
    conclusao: dl == null
      ? `Não dá para fechar a diferença do líquido${quem} entre ${compBr(base)} e ${compBr(atual)}: há valores ausentes.`
      : `O líquido${quem} ${dl === 0 ? 'não mudou' : dl > 0 ? `subiu ${brl(dl)}` : `caiu ${brl(-dl)}`} de ${compBr(base)} (${brl(ta.liquido)}) para ${compBr(atual)} (${brl(tb.liquido)}) [CALC].`,
    linhas: [
      `Proventos: ${ou(ta.proventos)} para ${ou(tb.proventos)} (${sinal(delta(ta.proventos, tb.proventos))}) [CALC]`,
      `Descontos: ${ou(ta.descontos)} para ${ou(tb.descontos)} (${sinal(delta(ta.descontos, tb.descontos))}) [CALC]`,
      ...(causas.length ? ['O que mudou, por rubrica:', ...causas] : []),
      ...[...new Set(eventos)].slice(0, 6),
    ],
    tabela: pessoa ? undefined : { colunas: ['Trabalhador', `Líquido ${compBr(base)}`, `Líquido ${compBr(atual)}`, 'Diferença'], linhas: linhas.map((x) => x.l) },
    acoes: [{ rotulo: 'Abrir comparativo', rota: '#/relatorios/comparativo' }, ...(tool?.acoes ?? [])],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: [`Quem foi admitido ou desligado em ${compBr(atual)}?`, `Quem ganha mais em ${compBr(atual)}?`, 'Tem alguma anomalia?'],
  };
}

export function decimoTerceiro(ctx: Contexto, it: Interpretacao): Resposta {
  const anual = it.entidades.competencias.find((c) => c.length === 4) ?? ctx.competencias.find((c) => c.length === 4);
  if (anual) return resumo(ctx, { ...it, entidades: { ...it.entidades, intervalo: false } }, anual);
  const meses = it.entidades.competencias.length ? it.entidades.competencias : ctx.competencias;
  const pessoa = it.entidades.trabalhador;
  const linhas = [...meses].sort().flatMap((c) =>
    ctx.folha(c).filter((t) => !pessoa || t.cpf === pessoa.cpf).flatMap((t) =>
      t.dms.flatMap((d) => d.itens.filter((i) => i.rub.cp === '12' || i.rub.ir === '12' || i.rub.cp === '32').map((i) => [
        nomeDe(t.nome.v, t.cpf), compBr(c), typeof i.rub.dsc.v === 'string' ? i.rub.dsc.v : i.codRubr, valor(i.valor),
      ]))),
  );
  return {
    conclusao: linhas.length
      ? 'Não há apuração anual de 13º importada; o que existe de 13º está nas folhas mensais abaixo.'
      : 'Não há apuração anual de 13º nem rubrica de 13º nas folhas importadas [AUSENTE].',
    tabela: { colunas: ['Trabalhador', 'Competência', 'Rubrica', 'Valor'], linhas },
    fazer: ['Para a folha de 13º, importe os S-1200 com apuração anual.'],
    acoes: [{ rotulo: 'Importar arquivos', rota: '#/importacoes' }],
    ferramentas: ['consultar_folha_competencia'],
    sugestoes: ['Resumo da folha', 'Quem foi desligado?'],
  };
}

export async function anomalias(ctx: Contexto, comp: string): Promise<Resposta> {
  const tool = await chamarFerramenta(ctx, moduloAnaliseFolha, 'detectar_anomalias_folha', { competencia: comp }, comp);
  let achados = frasesDe(tool?.dados);
  if (!achados.length) {
    const folha = ctx.folha(comp);
    const mensais = ctx.competencias.filter((c) => c.length === 7);
    const antes = mensais[mensais.indexOf(comp) + 1];
    const anterior = antes ? ctx.folha(antes) : [];
    for (const t of folha) {
      const nome = nomeDe(t.nome.v, t.cpf);
      for (const p of t.pendencias.filter((x) => x.categoria === 'divergencia')) achados.push(`${nome}: ${p.mensagem}`);
      const liq = num(t.liquido);
      if (liq != null && liq <= 0) achados.push(`${nome}: líquido zerado ou negativo (${brl(liq)}) [CALC].`);
      const prev = anterior.find((x) => x.cpf === t.cpf);
      const pl = prev ? num(prev.liquido) : null;
      if (liq != null && pl != null && pl > 0 && Math.abs(liq - pl) / pl >= 0.3) {
        achados.push(`${nome}: líquido variou de ${brl(pl)} em ${compBr(antes)} para ${brl(liq)} [CALC]${t.dms.some((d) => d.origem !== 'S-1200') ? ' (há rescisão no mês)' : ''}.`);
      }
      for (const d of t.dms.filter((x) => !x.pagamento)) achados.push(`${nome}: demonstrativo ${d.ideDmDev} sem S-1210.`);
      const semRub = rubricasSemTabela(t);
      if (semRub.length) achados.push(`${nome}: rubrica sem S-1010 (${semRub.join(', ')}).`);
    }
    for (const t of anterior) {
      if (!folha.some((x) => x.cpf === t.cpf) && !ctx.d.doTrabalhador('S-2299', t.cpf).length && !ctx.d.doTrabalhador('S-2399', t.cpf).length) {
        achados.push(`${nomeDe(t.nome.v, t.cpf)}: estava na folha de ${compBr(antes)}, não está nesta e não há desligamento importado.`);
      }
    }
  }
  return {
    conclusao: achados.length ? `Encontrei ${achados.length} ponto(s) fora do esperado em ${compBr(comp)}.` : `Não encontrei anomalias em ${compBr(comp)} com os arquivos importados.`,
    linhas: achados.slice(0, 10).concat(achados.length > 10 ? [`Ficaram de fora ${achados.length - 10} ponto(s).`] : []),
    fazer: achados.length ? ['Confira cada ponto no XML de origem; variação grande nem sempre é erro.'] : undefined,
    acoes: [{ rotulo: 'Ver pendências', rota: '#/pendencias' }, ...(tool?.acoes ?? [])],
    ferramentas: [tool ? 'detectar_anomalias_folha' : 'consultar_folha_competencia'],
    sugestoes: ['Quais são as pendências?', 'Compare com o mês anterior'],
  };
}

const rubricasSemTabela = (t: TrabalhadorFolha) => [...new Set(t.dms.flatMap((d) => d.itens.filter((i) => !i.rub.encontrada).map((i) => i.codRubr)))];

