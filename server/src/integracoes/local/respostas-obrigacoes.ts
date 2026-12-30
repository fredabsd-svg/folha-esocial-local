/** Guias, prova real, rubricas S-1010, relatórios, cobrança e raio-x. */
import { calcularProvaReal } from '../../automacao/prova-real.js';
import { dtBr } from '../../dominio/folha.js';
import { definicoes } from '../../relatorios/registro.js';
import { gerarDocumento } from '../../servicos/relatorios.js';
import { auditarRubricasS1010, construirRaioXEmpresa, montarRascunhoCobrancaCliente } from '../copiloto-dp.js';
import { monitorEnviosEsocial } from '../esocial-ws.js';
import { compBr, indDe, type Contexto } from './contexto.js';
import type { Interpretacao } from './intencoes.js';
import { brl, comSelo, nomeDe, pl, type Resposta } from './resposta.js';
import { rotaRelatorio, totais } from './respostas-folha.js';

const ACAO_GUIAS = { rotulo: 'Ver espelho de guias', rota: '#/automacao/guias' };

function valoresGuia(ctx: Contexto, comp: string) {
  const g = ctx.guias(comp);
  const tem = (tipo: string) => ctx.d.doPeriodo(tipo, comp).length > 0;
  return {
    g,
    darf: g.dctfweb.disponivel ? `${brl(g.dctfweb.totalEsperadoDarf)} [CALC]` : '[AUSENTE] sem S-5011/S-5012',
    fgts: g.fgtsDigital.disponivel ? `${brl(g.fgtsDigital.totalS5013)} [XML]` : '[AUSENTE] sem S-5013',
    somaInss: tem('S-5001') ? `${brl(g.dctfweb.somaS5001)} [XML]` : '[AUSENTE]',
    somaFgts: tem('S-5003') ? `${brl(g.fgtsDigital.somaS5003)} [XML]` : '[AUSENTE]',
  };
}

export function guias(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const venc = it.entidades.vencimentoEm;
  const tributo = it.entidades.tributo;
  const comuns = {
    acoes: [ACAO_GUIAS],
    ferramentas: ['consultar_espelho_guias'],
    fazer: ['Os prazos são estimativas: confirme feriado e o vencimento impresso na guia oficial. O sistema não sabe se a guia já foi paga.'],
    sugestoes: ['A prova real bate?', `Quanto de INSS e FGTS em ${compBr(comp)}?`, `Por que a folha de ${compBr(comp)} não fecha?`],
  };
  const situacao = (p: { diasRestantes: number }) =>
    p.diasRestantes < 0 ? `data passou há ${pl(-p.diasRestantes, 'dia', 'dias')}` : p.diasRestantes === 0 ? 'vence hoje' : `em ${pl(p.diasRestantes, 'dia', 'dias')}`;
  const titulo = (tipo: string, t: string) => (tipo === 'dctfweb' ? 'DARF (DCTFWeb)' : tipo === 'fgts_digital' ? 'FGTS Digital' : t.replace(' — ', ': '));
  const filtrar = (tipo: string) =>
    !tributo || (tributo === 'fgts' ? tipo === 'fgts_digital' || tipo === 'rescisao' : tipo === 'dctfweb');

  if (venc) {
    const vistos = new Set<string>();
    const achados = ctx.competencias.slice(0, 13).flatMap((c) =>
      ctx.guias(c).prazos.filter((p) => p.dataLimite.startsWith(venc) && filtrar(p.tipo)).map((p) => ({ p, c })),
    ).filter(({ p }) => !vistos.has(p.titulo + p.dataLimite) && vistos.add(p.titulo + p.dataLimite))
      .sort((a, b) => a.p.dataLimite.localeCompare(b.p.dataLimite));
    const linhas = achados.map(({ p, c }) => {
      const v = valoresGuia(ctx, c);
      return [titulo(p.tipo, p.titulo), compBr(c), dtBr(p.dataLimite), situacao(p), p.tipo === 'dctfweb' ? v.darf : p.tipo === 'fgts_digital' ? v.fgts : 'ver rescisão ou recibo'];
    });
    const recente = ctx.competencias[0];
    if (!achados.length) {
      const v = valoresGuia(ctx, recente);
      for (const p of v.g.prazos.filter((x) => filtrar(x.tipo))) {
        linhas.push([titulo(p.tipo, p.titulo), compBr(recente), dtBr(p.dataLimite), situacao(p), p.tipo === 'dctfweb' ? v.darf : p.tipo === 'fgts_digital' ? v.fgts : 'ver rescisão ou recibo']);
      }
    }
    return {
      ...comuns,
      conclusao: achados.length
        ? `${pl(achados.length, 'vencimento', 'vencimentos')} em ${compBr(venc)} nas competências importadas.`
        : `Não há vencimento em ${compBr(venc)} nas competências importadas; a mais recente é ${compBr(recente)}, com vencimento estimado em ${dtBr(ctx.guias(recente).dctfweb.vencimento)}.`,
      linhas: achados.length ? undefined : ['Abaixo, os últimos vencimentos conhecidos. Para ver os desse mês, importe a folha do mês anterior a ele.'],
      tabela: { colunas: ['Guia', 'Competência', 'Data limite', 'Situação', 'Valor'], linhas },
    };
  }

  const v = valoresGuia(ctx, comp);
  const prazos = v.g.prazos.filter((p) => filtrar(p.tipo));
  return {
    ...comuns,
    conclusao: `Guias da folha de ${compBr(comp)}: DARF vence em ${dtBr(v.g.dctfweb.vencimento)} e FGTS Digital em ${dtBr(v.g.fgtsDigital.vencimento)} (estimativas).`,
    linhas: [
      ...(tributo !== 'fgts' ? [`DARF esperado: ${v.darf}. Soma dos S-5001 (só a parte do segurado): ${v.somaInss}`] : []),
      ...(!tributo || tributo === 'fgts' ? [`FGTS a recolher: ${v.fgts}. Soma dos S-5003: ${v.somaFgts}`] : []),
      `Prontidão: ${v.g.motivoProntidao}`,
    ],
    tabela: { colunas: ['Guia', 'Data limite', 'Situação'], linhas: prazos.map((p) => [titulo(p.tipo, p.titulo), dtBr(p.dataLimite), situacao(p)]) },
  };
}

export function provaReal(ctx: Contexto, comp: string): Resposta {
  const p = calcularProvaReal(ctx.arm, ctx.empresa, comp, ctx.tab);
  const tem = (t: string) => ctx.d.doPeriodo(t, comp).length > 0;
  const linha = (nome: string, cons: number | null, soma: number, temSoma: boolean, delta: number | null) =>
    [nome, comSelo(cons, '[XML]'), temSoma ? `${brl(soma)} [XML]` : '[AUSENTE]', delta == null ? '[AUSENTE]' : `${brl(delta)} [CALC]`];
  return {
    conclusao: p.status === 'reconciliado'
      ? `A prova real de ${compBr(comp)} confere nos totalizadores importados.`
      : p.status === 'sem_totalizadores'
        ? `Não dá para fazer a prova real de ${compBr(comp)}: faltam os totalizadores consolidados [AUSENTE].`
        : `A prova real de ${compBr(comp)} não confere.`,
    linhas: [p.diagnostico],
    tabela: {
      colunas: ['Tributo', 'Consolidado', 'Soma por trabalhador', 'Diferença'],
      linhas: [
        linha('INSS', p.inss.consolidadoS5011, p.inss.somaS5001, tem('S-5001'), p.inss.delta),
        linha('FGTS', p.fgts.consolidadoS5013, p.fgts.somaS5003, tem('S-5003'), p.fgts.delta),
        linha('IRRF', p.irrf.consolidadoS5012, p.irrf.somaS5002, tem('S-5002'), p.irrf.delta),
      ],
    },
    fazer: [p.acaoRecomendada],
    acoes: [ACAO_GUIAS, { rotulo: 'Obter XMLs', rota: '#/obter' }],
    ferramentas: ['consultar_prova_real'],
    sugestoes: [`Quais guias da folha ${compBr(comp)}?`, 'Quais são as divergências?'],
  };
}

export function auditoriaRubricas(ctx: Contexto): Resposta {
  const a = auditarRubricasS1010(ctx.arm, ctx.empresa);
  const erros = a.alertas.filter((x) => x.severidade === 'erro').length;
  return {
    conclusao: a.alertas.length
      ? `A auditoria de ${a.totalS1010} rubricas S-1010 achou ${pl(erros, 'erro', 'erros')} e ${pl(a.alertas.length - erros, 'alerta', 'alertas')}.`
      : a.totalS1010
        ? `As ${a.totalS1010} rubricas S-1010 passaram nas regras de incidência conferidas pelo sistema.`
        : 'Não há S-1010 importado para auditar [AUSENTE].',
    linhas: a.semS1010.length ? [`Rubricas usadas sem S-1010: ${a.semS1010.join(', ')}`] : undefined,
    tabela: { colunas: ['Rubrica', 'Gravidade', 'Motivo'], linhas: a.alertas.map((x) => [`${x.codRubr} ${x.descricao}`, x.severidade, x.motivo]) },
    fazer: a.alertas.length ? ['Revise com o cliente antes de retificar o S-1010 e os eventos que usaram a rubrica.'] : ['A auditoria cobre um conjunto de regras; incidências específicas ainda pedem conferência.'],
    acoes: [{ rotulo: 'Ver raio-x', rota: '#/copiloto/raio-x' }],
    ferramentas: ['auditar_rubricas_s1010'],
    sugestoes: ['Liste as rubricas', 'Tem alguma anomalia?'],
  };
}

const RELATORIOS: Array<[RegExp, string]> = [
  [/analitic/, 'folha_analitica'], [/extrato/, 'extrato'], [/moviment/, 'movimentos'], [/liquidos/, 'liquidos'],
  [/compar/, 'comparativo'], [/diverg|pendenc/, 'divergencias'], [/admiss|desligamento/, 'admissoes_desligamentos'],
  [/pagamentos|remuneracoes/, 'remuneracoes_pagamentos'], [/rubrica/, 'rubricas_competencia'], [/ausente/, 'eventos_ausentes'],
  [/rescis/, 'rescisao'], [/ferias/, 'ferias'], [/demonstrativo|recibo/, 'recibo'], [/resumo|folha/, 'resumo'],
];

export function relatorio(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const tipo = RELATORIOS.find(([re]) => re.test(it.texto))?.[1];
  const todos = definicoes();
  if (!tipo) {
    return {
      conclusao: `Posso preparar ${todos.length} relatórios. Qual deles?`,
      tabela: { colunas: ['Relatório', 'Como pedir'], linhas: todos.map((d) => [d.titulo, `gerar ${d.titulo.toLowerCase()}`]) },
      acoes: [{ rotulo: 'Ver relatórios', rota: '#/relatorios' }],
      ferramentas: [],
      sugestoes: ['Gerar folha analítica', 'Gerar relação de líquidos', 'Gerar resumo da folha'],
    };
  }
  const def = todos.find((d) => d.tipo === tipo)!;
  const porPeriodo = def.parametros.some((p) => p.tipo === 'periodo');
  const pessoa = it.entidades.trabalhador;
  const mensais = ctx.competencias.filter((c) => c.length === 7);
  const periodo = it.entidades.competencias.length ? [...it.entidades.competencias].sort() : porPeriodo ? [...mensais].sort() : [comp];
  const rota = porPeriodo || tipo === 'comparativo' ? `#/relatorios/${tipo}` : rotaRelatorio(ctx, tipo, comp);
  const base = tipo === 'comparativo' ? mensais[mensais.indexOf(comp) + 1] : undefined;
  const quando = porPeriodo ? `${compBr(periodo[0])} a ${compBr(periodo.at(-1)!)}` : compBr(comp);
  const comuns = { ferramentas: ['gerar_previa_relatorio'], acoes: [{ rotulo: 'Abrir prévia', rota }], sugestoes: ['Gerar relatório de divergências', 'Resumo da folha'] };
  try {
    const doc = gerarDocumento(ctx.arm, tipo, {
      empresa: ctx.empresa,
      ...(porPeriodo ? { perIni: periodo[0], perFim: periodo.at(-1)! } : { competencia: comp, indApuracao: indDe(comp) }),
      ...(base ? { competenciaBase: base } : {}),
      ...(pessoa ? { trabalhador: pessoa.matricula ?? pessoa.cpf } : {}),
      mascararCpf: true,
    });
    const linhas = doc.blocos.reduce((n, b) => n + (b.tabela?.linhas.length ?? 0), 0);
    return {
      ...comuns,
      conclusao: `A prévia de "${doc.titulo}" (${quando}${pessoa ? `, ${nomeDe(pessoa.nome, pessoa.cpf)}` : ''}) tem ${pl(linhas, 'linha', 'linhas')} e ${pl(doc.pendencias.length, 'pendência', 'pendências')}.`,
      linhas: doc.pendencias.slice(0, 6).map((p) => p.mensagem).concat(doc.pendencias.length > 6 ? [`Há mais ${pl(doc.pendencias.length - 6, 'pendência', 'pendências')} na prévia.`] : []),
      fazer: ['Abra a prévia, confira e exporte em PDF, Excel ou CSV.'],
    };
  } catch (e) {
    return { ...comuns, conclusao: `Não consegui montar "${def.titulo}" para ${quando}: ${(e as Error).message}` };
  }
}

export function cobranca(ctx: Contexto, it: Interpretacao, comp: string): Resposta {
  const canal = /\be-?mail\b/.test(it.texto) ? 'email' : 'whatsapp';
  const destinatario = /contador/.test(it.texto) ? 'contador_anterior' : 'cliente';
  const r = montarRascunhoCobrancaCliente(ctx.arm, ctx.empresa, ctx.tab, { competencia: comp, canal, destinatario });
  return {
    conclusao: `Rascunho de ${canal === 'email' ? 'e-mail' : 'mensagem de WhatsApp'} para o ${destinatario === 'cliente' ? 'cliente' : 'contador anterior'}, com ${pl(r.totalPendencias, 'item', 'itens')}. Revise antes de enviar; nada é enviado pelo sistema.`,
    corpo: r.mensagem,
    acoes: [{ rotulo: 'Abrir raio-x', rota: '#/copiloto/raio-x' }],
    ferramentas: ['obter_raio_x_empresa'],
    sugestoes: [canal === 'email' ? 'Fazer versão para WhatsApp' : 'Fazer versão por e-mail', 'Quais são as pendências?'],
  };
}

export function raioX(ctx: Contexto): Resposta {
  const r = construirRaioXEmpresa(ctx.arm, ctx.empresa, ctx.tab);
  const abertos = r.checklistOnboarding.filter((c) => c.status !== 'ok');
  return {
    conclusao: r.saude.resumo,
    linhas: [`Trabalhadores: ${r.forcaTrabalho.total} (ativos: ${r.forcaTrabalho.ativos}, afastados: ${r.forcaTrabalho.afastados}, desligados: ${r.forcaTrabalho.desligados})`,
      ...(r.competencias[0] ? [`Última folha ${compBr(r.competencias[0].competencia)}: líquido ${comSelo(totais(ctx.folha(r.competencias[0].competencia)).liquido, '[CALC]')}`] : [])],
    tabela: { colunas: ['Item', 'Situação', 'Detalhe'], linhas: abertos.map((c) => [c.titulo, c.status, c.detalhe]) },
    fazer: abertos.slice(0, 3).map((c) => `${c.titulo}: ${c.detalhe}`),
    acoes: [{ rotulo: 'Abrir raio-x', rota: '#/copiloto/raio-x' }, ...abertos.slice(0, 2).map((c) => ({ rotulo: c.titulo, rota: c.rota }))],
    ferramentas: ['obter_raio_x_empresa'],
    sugestoes: ['Quais são as pendências?', 'Audite as rubricas', 'Gerar mensagem de cobrança para o cliente'],
  };
}

export function envios(ctx: Contexto, it: Interpretacao): Resposta {
  const dias = Number(it.texto.match(/\b(\d{1,4}) dias\b/)?.[1] ?? (/\bsemana\b/.test(it.texto) ? 7 : /\bhoje\b/.test(it.texto) ? 1 : 30));
  const m = monitorEnviosEsocial(ctx.arm, ctx.empresa, dias);
  // sem recibo a data é a da importação, e totalizador é retorno do governo: nenhum dos dois é envio
  const enviados = m.linhaDoTempo.filter((e) => e.recibo && !/^S-5[05]/.test(e.tipo));
  const periodo = pl(m.dias, 'dia', 'dias');
  const porTipo = new Map<string, number>();
  for (const e of enviados) porTipo.set(`${e.tipo} ${e.nomeTipo}`, (porTipo.get(`${e.tipo} ${e.nomeTipo}`) ?? 0) + 1);
  return {
    conclusao: enviados.length
      ? `Nos últimos ${periodo} há ${pl(enviados.length, 'evento com recibo do eSocial', 'eventos com recibo do eSocial')}; o mais recente é de ${dtBr(enviados[0].dataHora!.slice(0, 10))}.`
      : `Não há evento com recibo do eSocial nos últimos ${periodo} nos arquivos deste sistema.`,
    linhas: enviados.length ? [...porTipo].map(([t, n]) => `${t}: ${n}`) : ['Só aparece aqui o que foi importado ou enviado por este sistema. Para ver envios feitos por outro programa, baixe os arquivos no eSocial.'],
    tabela: {
      colunas: ['Data', 'Evento', 'Competência'],
      linhas: enviados.map((e) => [dtBr(e.dataHora!.slice(0, 10)), `${e.tipo} ${e.nomeTipo}`, e.perApur ? compBr(e.perApur) : 'não se aplica']),
    },
    acoes: [{ rotulo: 'Ver eventos', rota: '#/eventos' }, { rotulo: 'Obter XMLs', rota: '#/obter' }],
    ferramentas: ['monitor_o_que_subiu'],
    sugestoes: ['Quais eventos faltam importar?', 'Por que a folha não fecha?'],
  };
}
