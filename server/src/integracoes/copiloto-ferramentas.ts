/**
 * Registro único das ferramentas do Copiloto: nome -> definição e executor determinístico.
 * As definições dizem quando usar e quando não usar, porque é por elas que o modelo escolhe.
 */
import { calcularProvaReal } from '../automacao/prova-real.js';
import { listarFeedRadar } from '../automacao/radar-diff.js';
import { Dados, num, str } from '../dominio/dados.js';
import { montarFolha } from '../dominio/folha.js';
import { calcularEspelhoGuias } from '../dominio/guias.js';
import { coberturaEmpresa, detalheTrabalhador, listarTrabalhadores, pendenciasCadastro } from '../servicos/consultas.js';
import { gerarDocumento } from '../servicos/relatorios.js';
import { moduloAnaliseFolha } from './analise-folha.js';
import { moduloConhecimento } from './conhecimento-esocial.js';
import { diagnosticoLocal } from './consulta-local.js';
import { normalizarCompetencia } from './copiloto-competencia.js';
import { auditarRubricasS1010, construirRaioXEmpresa, montarRascunhoCobrancaCliente } from './copiloto-raiox.js';
import { monitorEnviosEsocial } from './esocial-ws.js';
import type { ContextoFerramenta, FerramentaIa, ModuloFerramentas, ResultadoFerramenta } from './ferramentas-base.js';

export interface ContextoCopiloto extends ContextoFerramenta {
  mascararPii: boolean;
}

type Args = Record<string, unknown>;
export interface FerramentaRegistrada {
  definicao: FerramentaIa;
  executar(args: Args, ctx: ContextoCopiloto): ResultadoFerramenta | Promise<ResultadoFerramenta>;
}

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const centavos = (v: number) => Math.round(v * 100);

function paginar<T>(itens: T[], args: Args, porPagina: number, campo = 'pagina') {
  const totalPaginas = Math.max(1, Math.ceil(itens.length / porPagina));
  const pedida = Math.round(Number(args[campo] ?? 1));
  const pagina = Number.isFinite(pedida) ? Math.min(totalPaginas, Math.max(1, pedida)) : 1;
  const lista = itens.slice((pagina - 1) * porPagina, pagina * porPagina);
  return {
    itens: lista,
    info: {
      total: itens.length,
      exibidos: lista.length,
      pagina,
      totalPaginas,
      ...(totalPaginas > 1 ? { aviso: `Lista parcial. Peça pagina=${pagina < totalPaginas ? pagina + 1 : 1} ou use o filtro.` } : {}),
    },
  };
}

const filtrar = <T>(itens: T[], filtro: unknown): T[] => {
  const f = semAcento(texto(filtro));
  return f ? itens.filter((i) => semAcento(JSON.stringify(i)).includes(f)) : itens;
};

function competencia(args: Args, ctx: ContextoCopiloto, campo = 'competencia'): string {
  const c = texto(args[campo]) || ctx.competencia;
  if (!c) throw new Error('Nenhuma competência disponível para esta empresa. Importe os XMLs.');
  if (!/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(c)) throw new Error(`Competência "${c}" não reconhecida. Use AAAA-MM, ou AAAA para 13º.`);
  return c;
}

const acao = (rotulo: string, rota: string) => ({ rotulo, rota });
const indDe = (c: string) => (c.length === 4 ? '2' : '1');
const PROP_COMPETENCIA = { type: 'string', description: 'AAAA-MM, ou AAAA para 13º. Omita para usar a competência ativa.' };
const PROP_PAGINA = { type: 'integer', description: 'Página da lista (começa em 1).' };
const PROP_FILTRO = { type: 'string', description: 'Texto para filtrar a lista (nome, matrícula, código de rubrica ou evento).' };

function ferramenta(
  nome: string,
  descricao: string,
  propriedades: Record<string, unknown>,
  obrigatorios: string[],
  executar: FerramentaRegistrada['executar'],
): FerramentaRegistrada {
  return { definicao: { nome, descricao, parametros: { type: 'object', properties: propriedades, required: obrigatorios } }, executar };
}

const PROPRIAS: FerramentaRegistrada[] = [
  ferramenta(
    'obter_raio_x_empresa',
    'Visão geral da empresa: nota de saúde, cadastro, força de trabalho, até 12 competências, alertas de rubricas e checklist. Use para "como está a empresa" ou ao assumir uma empresa nova. Não use para pergunta sobre um mês ou trabalhador específico.',
    {},
    [],
    (_args, ctx) => {
      const raioX = construirRaioXEmpresa(ctx.arm, ctx.empresa, ctx.tab);
      const alertas = raioX.rubricas.alertas;
      return {
        dados: {
          ...raioX,
          rubricas: { ...raioX.rubricas, alertas: alertas.slice(0, 20), totalAlertas: alertas.length, alertasExibidos: Math.min(20, alertas.length) },
          monitorEnvios: { dias: raioX.monitorEnvios.dias, totais: raioX.monitorEnvios.totais, porCategoria: raioX.monitorEnvios.porCategoria },
          competenciasAnalisadas: raioX.competencias.length,
        },
        acoes: raioX.checklistOnboarding.filter((i) => i.status !== 'ok').map((i) => acao(i.titulo, i.rota)),
      };
    },
  ),
  ferramenta(
    'consultar_folha_competencia',
    'Totais e lista de trabalhadores da folha de um mês: proventos, descontos, líquido calculado, líquido pago, bases de INSS, FGTS e IRRF e divergências por pessoa. Use para valores de uma competência. Para comparar dois meses use comparar_competencias; para o detalhe de uma pessoa use consultar_trabalhador.',
    {
      competencia: PROP_COMPETENCIA,
      indApuracao: { type: 'string', enum: ['1', '2'], description: '"1" mensal, "2" anual (13º).' },
      filtro: PROP_FILTRO,
      somenteComDivergencia: { type: 'boolean', description: 'Listar apenas quem tem divergência.' },
      pagina: PROP_PAGINA,
    },
    [],
    (args, ctx) => {
      const d = new Dados(ctx.arm.db, ctx.empresa);
      const comp = competencia(args, ctx);
      const ind = indDe(comp);
      const folha = montarFolha(d, ctx.tab, comp, ind);
      const soma = (k: 'proventos' | 'descontos' | 'liquido' | 'pago') =>
        !folha.length || folha.some((t) => num(t[k]) == null || (k === 'pago' && t.dms.some((dm) => num(dm.pago) == null)))
          ? null
          : folha.reduce((acc, t) => acc + centavos(num(t[k])!), 0) / 100;
      const fech = [...d.doPeriodo('S-1299', comp, ind), ...d.doPeriodo('S-1298', comp, ind)]
        .sort((a, b) => a.ordem.localeCompare(b.ordem))
        .pop();
      let linhas = folha.map((t) => ({
        cpf: t.cpf,
        nome: t.nome.v ?? null,
        origemNome: t.nome.o,
        matricula: t.matricula ?? null,
        categoria: t.categoria,
        situacao: t.situacao.v,
        proventos: num(t.proventos),
        descontos: num(t.descontos),
        liquidoCalculado: num(t.liquido),
        liquidoPago: num(t.pago),
        origemPago: t.pago.o,
        inssRetido: num(t.bases.inssTotalRubricas),
        irrfRetido: num(t.bases.irrfTotalRetido),
        inssCalculado: num(t.bases.inssCalc),
        inssESocial: num(t.bases.cpCalcESocial),
        fgtsCalculado: num(t.bases.fgtsCalc),
        fgtsESocial: num(t.bases.fgtsDepXml),
        divergencias: t.conferencias
          .filter((c) => c.status === 'divergente')
          .map((c) => ({ titulo: c.titulo, diferenca: num(c.diferenca ?? undefined) })),
        qtdPendencias: t.pendencias.filter((p) => p.nivel !== 'info').length,
      }));
      if (args.somenteComDivergencia === true) linhas = linhas.filter((l) => l.divergencias.length);
      const pag = paginar(filtrar(linhas, args.filtro), args, 40);
      return {
        dados: {
          competencia: comp,
          indApuracao: ind,
          ...(folha.length ? {} : { aviso: `Sem demonstrativos em ${comp} [AUSENTE]. Competências com dados: ${d.competencias().join(', ') || 'nenhuma'}.` }),
          fechamento: fech ? (fech.tipo === 'S-1299' ? 'fechada [XML]' : 'reaberta [XML]') : 'sem S-1299 [AUSENTE]',
          totais: {
            trabalhadores: folha.length,
            proventos: soma('proventos'),
            descontos: soma('descontos'),
            liquidoCalculado: soma('liquido'),
            liquidoPago: soma('pago'),
          },
          lista: pag.info,
          trabalhadores: pag.itens,
        },
        acoes: [acao(`Resumo da folha (${comp})`, `#/relatorios/resumo/previa/${comp}/${ctx.empresa}`)],
      };
    },
  ),
  ferramenta(
    'listar_pendencias_divergencias',
    'Pendências (eventos ausentes, cadastro incompleto) e divergências de líquido, INSS, FGTS e IRRF de um mês. Use para "o que está errado ou faltando". Não traz os totais da folha.',
    { competencia: PROP_COMPETENCIA, filtro: PROP_FILTRO, pagina: PROP_PAGINA },
    [],
    (args, ctx) => {
      const comp = competencia(args, ctx);
      const base = { empresa: ctx.empresa, competencia: comp, indApuracao: indDe(comp) };
      const ausentes = gerarDocumento(ctx.arm, 'eventos_ausentes', base);
      const diverg = gerarDocumento(ctx.arm, 'divergencias', { ...base, incluirConferidos: false });
      const pendCad = pendenciasCadastro(ctx.arm.db, ctx.empresa);
      const pend = paginar(filtrar(ausentes.pendencias, args.filtro), args, 40);
      const linhas = paginar(filtrar((diverg.blocos[0]?.tabela?.linhas ?? []).map((l) => l.c), args.filtro), args, 40);
      return {
        dados: {
          competencia: comp,
          cobertura: coberturaEmpresa(ctx.arm.db, ctx.empresa),
          qtdPendenciasEventos: ausentes.pendencias.length,
          listaPendencias: pend.info,
          pendencias: pend.itens,
          qtdDivergencias: diverg.blocos[0]?.tabela?.linhas.length ?? 0,
          listaDivergencias: linhas.info,
          divergencias: linhas.itens,
          cadastroPendente: {
            trabalhadoresSemCadastro: pendCad.trabalhadores.length,
            rubricasSemDescricao: pendCad.rubricas.length,
          },
        },
        acoes: [acao('Revisar Pendências e Divergências', '#/pendencias')],
      };
    },
  ),
  ferramenta(
    'consultar_trabalhador',
    'Ficha de uma pessoa: vínculos, contrato, afastamentos, desligamento, remunerações por mês e pagamentos. Busque por matrícula, CPF, nome ou pelo identificador recebido (Trabalhador #1). Não use para listar a folha toda.',
    { busca: { type: 'string', description: 'Matrícula, CPF, nome ou identificador como "Trabalhador #1".' }, pagina: PROP_PAGINA },
    ['busca'],
    (args, ctx) => {
      const busca = texto(args.busca);
      if (!busca) throw new Error('Informe CPF, matrícula ou nome do trabalhador em "busca".');
      const achados = listarTrabalhadores(ctx.arm.db, ctx.tab, ctx.empresa, ctx.competencia, busca);
      if (!achados.length) return { dados: { encontrado: false, mensagem: `Nenhum trabalhador localizado para "${busca}".` } };
      if (achados.length > 1) {
        const pag = paginar(achados, args, 20);
        return {
          dados: {
            encontrado: true,
            multiplos: achados.length,
            lista: pag.info,
            trabalhadores: pag.itens.map((t) => ({
              cpf: t.cpf,
              nome: t.nome.v ?? null,
              matricula: t.matricula,
              cargo: t.cargo,
              situacao: t.situacao,
              ultimaRemuneracao: t.ultimaRemuneracao,
              liquido: t.liquido,
            })),
          },
          acoes: [acao('Abrir lista de Trabalhadores', '#/trabalhadores')],
        };
      }
      const det = detalheTrabalhador(ctx.arm.db, ctx.tab, ctx.empresa, achados[0]!.cpf);
      const eventos = det.eventos as unknown[];
      return {
        dados: {
          encontrado: true,
          trabalhador: {
            ...det,
            totalRemuneracoes: det.remuneracoes.length,
            remuneracoes: det.remuneracoes.slice(0, 12),
            totalPagamentos: det.pagamentos.length,
            pagamentos: det.pagamentos.slice(-20),
            totalEventos: eventos.length,
            eventos: eventos.slice(0, 30),
          },
        },
        acoes: [
          ctx.mascararPii
            ? acao('Ver ficha de Trabalhadores', '#/trabalhadores')
            : acao(`Ficha de ${str(det.nome) ?? det.cpf}`, `#/trabalhadores/${det.cpf}`),
        ],
      };
    },
  ),
  ferramenta(
    'gerar_previa_relatorio',
    'Monta a prévia de um relatório do sistema e devolve o link para abrir e exportar. Use só quando a pessoa pedir um relatório; para responder pergunta com números prefira as consultas diretas.',
    {
      tipo: {
        type: 'string',
        enum: ['folha_analitica', 'extrato', 'movimentos', 'recibo', 'liquidos', 'resumo', 'ferias', 'rescisao', 'admissoes_desligamentos', 'remuneracoes_pagamentos', 'rubricas_competencia', 'eventos_ausentes', 'divergencias', 'comparativo'],
      },
      competencia: PROP_COMPETENCIA,
      perIni: { type: 'string', description: 'Competência inicial AAAA-MM (relatórios de período).' },
      perFim: { type: 'string', description: 'Competência final AAAA-MM (relatórios de período).' },
      trabalhador: { type: 'string', description: 'Filtro opcional: nome, CPF, matrícula ou identificador.' },
    },
    ['tipo'],
    (args, ctx) => {
      const tipo = texto(args.tipo);
      if (!tipo) throw new Error('Informe o tipo do relatório.');
      const ehPeriodo = ['admissoes_desligamentos', 'remuneracoes_pagamentos', 'rubricas_competencia'].includes(tipo);
      const params: Record<string, unknown> = { empresa: ctx.empresa, mascararCpf: ctx.mascararPii };
      if (ehPeriodo) {
        const fim = texto(args.perFim) || ctx.competencia;
        const ini = texto(args.perIni) || fim;
        if (!ini || !fim) throw new Error('Informe perIni e perFim (AAAA-MM) para este relatório.');
        params.perIni = ini.length === 4 ? `${ini}-01` : ini;
        params.perFim = fim.length === 4 ? `${fim}-12` : fim;
      } else {
        const comp = competencia(args, ctx);
        params.competencia = comp;
        if (comp.length === 4) params.indApuracao = '2';
      }
      if (texto(args.trabalhador)) params.trabalhador = texto(args.trabalhador);
      const doc = gerarDocumento(ctx.arm, tipo, params);
      const link = ehPeriodo || params.trabalhador ? `#/relatorios/${tipo}` : `#/relatorios/${tipo}/previa/${params.competencia}/${ctx.empresa}`;
      return {
        dados: {
          tipo: doc.tipo,
          titulo: doc.titulo,
          competencia: doc.competencia ?? null,
          linkPrevia: ctx.mascararPii ? `#/relatorios/${tipo}` : link,
          qtdBlocos: doc.blocos.length,
          qtdPendencias: doc.pendencias.length,
          estatisticas: doc.estatisticas ?? null,
          principaisPendencias: doc.pendencias.slice(0, 15),
          observacao: 'Resumo com amostra: até 6 blocos, 8 linhas por tabela e 15 pendências. Não some a amostra.',
          resumoBlocos: doc.blocos.slice(0, 6).map((b) => ({
            titulo: b.titulo ?? null,
            campos: b.campos?.slice(0, 10),
            linhasTabela: b.tabela?.linhas.length,
            amostraLinhas: b.tabela?.linhas.slice(0, 8).map((l) => l.c),
            notas: b.notas?.slice(0, 5),
          })),
        },
        acoes: [acao(`Abrir prévia: ${doc.titulo}`, link)],
      };
    },
  ),
  ferramenta(
    'monitor_o_que_subiu',
    'Eventos enviados ou processados no eSocial nos últimos N dias (recibos, retificações, exclusões, fechamentos). Use para "o que foi enviado". Não traz valores de folha.',
    { dias: { type: 'integer', description: 'Janela em dias (padrão 30, máximo 365).' }, filtro: PROP_FILTRO, pagina: PROP_PAGINA },
    [],
    (args, ctx) => {
      const bruto = Number(args.dias ?? 30);
      const dias = Math.min(365, Math.max(1, Number.isFinite(bruto) ? Math.round(bruto) : 30));
      const { linhaDoTempo, ...resumo } = monitorEnviosEsocial(ctx.arm, ctx.empresa, dias);
      const pag = paginar(filtrar(linhaDoTempo, args.filtro), args, 30);
      return {
        dados: { ...resumo, lista: pag.info, linhaDoTempo: pag.itens },
        acoes: [acao('Explorar Eventos Importados', '#/eventos')],
      };
    },
  ),
  ferramenta(
    'auditar_rubricas_s1010',
    'Confere as incidências de INSS, FGTS e IRRF das rubricas do S-1010 e aponta rubricas usadas sem S-1010. Use para dúvida sobre parametrização das rubricas da empresa; para a regra em tese consulte a base de conhecimento.',
    { filtro: PROP_FILTRO, pagina: PROP_PAGINA },
    [],
    (args, ctx) => {
      const aud = auditarRubricasS1010(ctx.arm, ctx.empresa);
      const pag = paginar(filtrar(aud.alertas, args.filtro), args, 30);
      return {
        dados: {
          totalS1010: aud.totalS1010,
          semS1010: aud.semS1010,
          qtdErros: aud.alertas.filter((a) => a.severidade === 'erro').length,
          qtdAlertas: aud.alertas.filter((a) => a.severidade === 'alerta').length,
          lista: pag.info,
          alertas: pag.itens,
        },
        acoes: [
          aud.semS1010.length > 0
            ? acao('Completar Rubricas Faltantes', '#/complementos')
            : acao('Consultar Eventos S-1010', '#/eventos'),
        ],
      };
    },
  ),
  ferramenta(
    'consultar_espelho_guias',
    'Valores das guias da competência: DCTFWeb (S-5011 e S-5012), FGTS Digital (S-5013), situação do fechamento e vencimentos. Use para "quanto recolher" e "quando vence". Para saber se os totalizadores batem com os individuais use consultar_prova_real.',
    { competencia: PROP_COMPETENCIA },
    [],
    (args, ctx) => {
      const comp = competencia(args, ctx);
      return {
        dados: calcularEspelhoGuias(ctx.arm, ctx.empresa, comp, ctx.tab),
        acoes: [acao(`Resumo da folha (${comp})`, `#/relatorios/resumo/previa/${comp}/${ctx.empresa}`)],
      };
    },
  ),
  ferramenta(
    'consultar_prova_real',
    'Confronta a soma dos totalizadores individuais (S-5001, S-5002, S-5003) com os consolidados (S-5011, S-5012, S-5013) e mostra se falta trabalhador. Use quando a guia não bate com a folha.',
    { competencia: PROP_COMPETENCIA },
    [],
    (args, ctx) => {
      const prova = calcularProvaReal(ctx.arm, ctx.empresa, competencia(args, ctx), ctx.tab);
      return {
        dados: prova,
        acoes: [
          ...(prova.status !== 'reconciliado' ? [acao('Obter XMLs Faltantes (eSocial)', '#/obter')] : []),
          acao('Revisar Pendências e Divergências', '#/pendencias'),
        ],
      };
    },
  ),
  ferramenta(
    'consultar_radar_carteira',
    'Alertas recentes desta empresa: retificações que mudaram valor, reaberturas sem novo fechamento, prazos de rescisão e férias, mudanças de rubrica. Use para "o que mudou" ou "o que vence".',
    {
      dias: { type: 'integer', description: 'Janela em dias.' },
      severidade: { type: 'string', enum: ['critico', 'prazo', 'alteracao', 'info'] },
      pagina: PROP_PAGINA,
    },
    [],
    (args, ctx) => {
      const dias = Number(args.dias);
      const severidade = texto(args.severidade);
      const feed = listarFeedRadar(ctx.arm, {
        empresa: ctx.empresa,
        ...(Number.isFinite(dias) && dias > 0 ? { dias: Math.min(3650, Math.round(dias)) } : {}),
        ...(severidade ? { severidade } : {}),
      });
      const pag = paginar(feed.itens, args, 30);
      return {
        dados: { totalNovos: feed.totalNovos, criticos: feed.criticos, prazos: feed.prazos, lista: pag.info, itens: pag.itens },
        acoes: [acao('Abrir Painel e Radar da Carteira', '#/painel')],
      };
    },
  ),
  ferramenta(
    'diagnosticar_sistema',
    'Competências importadas, quantidade de eventos por tipo, tabelas legais vigentes e relatórios disponíveis. O contexto inicial já traz o essencial: use só para detalhar o que foi importado.',
    { competencia: PROP_COMPETENCIA },
    [],
    (args, ctx) => ({
      dados: diagnosticoLocal(ctx.arm, ctx.empresa, ctx.tab, texto(args.competencia) ? competencia(args, ctx) : ctx.competencia),
      acoes: [acao('Ver eventos', '#/eventos')],
    }),
  ),
  ferramenta(
    'comparar_competencias',
    'Diferença de proventos, descontos e líquido entre duas folhas do mesmo tipo, já calculada. Use sempre que a pergunta comparar meses; não subtraia por conta própria.',
    { competencia: PROP_COMPETENCIA, base: { type: 'string', description: 'Competência anterior, a base da comparação (AAAA-MM).' } },
    ['base'],
    (args, ctx) => {
      if (!texto(args.base)) throw new Error('Informe a competência-base.');
      const c = competencia(args, ctx);
      const base = competencia(args, ctx, 'base');
      if (c.length !== base.length) throw new Error('Não misture 13º e folha mensal.');
      const d = new Dados(ctx.arm.db, ctx.empresa);
      const folhas = [base, c].map((p) => montarFolha(d, ctx.tab, p, indDe(p)));
      const valores = (campo: 'proventos' | 'descontos' | 'liquido') => {
        const [a, b] = folhas.map((f) =>
          f.length && f.every((t) => num(t[campo]) !== null) ? f.reduce((s, t) => s + centavos(num(t[campo])!), 0) : null,
        );
        return {
          anterior: a == null ? null : a / 100,
          atual: b == null ? null : b / 100,
          diferenca: a == null || b == null ? null : (b - a) / 100,
        };
      };
      return {
        dados: {
          base,
          competencia: c,
          trabalhadoresBase: folhas[0]!.length,
          trabalhadoresAtual: folhas[1]!.length,
          proventos: valores('proventos'),
          descontos: valores('descontos'),
          liquido: valores('liquido'),
        },
        acoes: [acao('Configurar comparativo', '#/relatorios/comparativo')],
      };
    },
  ),
  ferramenta(
    'preparar_cobranca_cliente',
    'Rascunho de WhatsApp ou e-mail pedindo ao cliente ou ao contador anterior o que falta. Use só quando pedirem a mensagem. Nada é enviado.',
    {
      competencia: PROP_COMPETENCIA,
      canal: { type: 'string', enum: ['whatsapp', 'email'] },
      destinatario: { type: 'string', enum: ['cliente', 'contador_anterior'] },
    },
    [],
    (args, ctx) => ({
      dados: montarRascunhoCobrancaCliente(ctx.arm, ctx.empresa, ctx.tab, {
        competencia: texto(args.competencia) || ctx.competencia,
        canal: args.canal === 'email' ? 'email' : 'whatsapp',
        destinatario: args.destinatario === 'contador_anterior' ? 'contador_anterior' : 'cliente',
      }),
      acoes: [acao('Obter XMLs (eSocial)', '#/obter'), acao('Revisar Pendências', '#/pendencias')],
    }),
  ),
];

/** Só entra quando a pessoa abre a revisão de código; fora disso atrapalharia a escolha. */
export const propostaDeMelhoria: FerramentaRegistrada = ferramenta(
  'propor_melhoria_sistema',
  'Prepara uma proposta técnica para revisão, sem alterar arquivos. Use só quando pedirem melhoria no próprio sistema.',
  { modulo: { type: 'string', enum: ['folha', 'ia', 'relatorios', 'painel', 'importacao'] }, problema: { type: 'string' } },
  ['modulo', 'problema'],
  (args) => {
    const caminhos: Record<string, string[]> = {
      folha: ['server/src/dominio/folha.ts', 'server/src/calculo/regras.ts'],
      ia: ['server/src/integracoes/copiloto-dp.ts', 'web/src/paginas/Copiloto.tsx'],
      relatorios: ['server/src/relatorios/registro.ts', 'server/src/exportacao/pdf.ts', 'web/src/paginas/Relatorios.tsx'],
      painel: ['web/src/paginas/Painel.tsx', 'server/src/servicos/consultas.ts'],
      importacao: ['server/src/importacao/importador.ts', 'web/src/paginas/Importacoes.tsx'],
    };
    const modulo = String(args.modulo);
    if (!Object.hasOwn(caminhos, modulo)) throw new Error('Módulo desconhecido');
    return {
      dados: {
        estado: 'proposta para revisão, sem acesso de escrita',
        modulo,
        problema: String(args.problema).slice(0, 500),
        arquivosCandidatos: caminhos[modulo],
        testes: ['Reproduzir com dados sintéticos', 'npm run typecheck', 'npm test', 'npm run build'],
      },
    };
  },
);

/** Junta as ferramentas próprias às dos módulos; em nome repetido vale a primeira. */
export function montarRegistro(
  modulos: ModuloFerramentas[] = [moduloConhecimento, moduloAnaliseFolha],
): Map<string, FerramentaRegistrada> {
  const registro = new Map(PROPRIAS.map((f) => [f.definicao.nome, f]));
  for (const modulo of modulos) {
    for (const definicao of modulo.definicoes) {
      if (registro.has(definicao.nome)) continue;
      registro.set(definicao.nome, { definicao, executar: (args, ctx) => modulo.executar(definicao.nome, args, ctx) });
    }
  }
  return registro;
}

const CAMPOS_COMPETENCIA = ['competencia', 'base', 'competenciaBase', 'competenciaAnterior', 'perIni', 'perFim'];

export function normalizarArgumentos(args: Record<string, unknown>, disponiveis: string[]): Record<string, unknown> {
  const saida = { ...args };
  for (const campo of CAMPOS_COMPETENCIA) {
    const v = saida[campo];
    if (typeof v === 'string' && v.trim()) saida[campo] = normalizarCompetencia(v, disponiveis);
  }
  return saida;
}

const INTERNOS = new Set(['eventoPk', 'eventoId', 'evento_id', 'eventoAnteriorId', 'importacaoId', 'importacao_id', 'arquivo']);

/**
 * Tira a procedência interna (arquivo, ID do evento, que traz a raiz do CNPJ): não ajuda
 * o modelo, ocupa boa parte do resultado e é dado que não precisa sair da máquina.
 */
export function enxugar(dados: unknown): unknown {
  // Detalhe guardado como texto JSON (radar): abre para que os campos internos também saiam.
  if (typeof dados === 'string' && /^\s*[{[]/.test(dados)) {
    try {
      return enxugar(JSON.parse(dados));
    } catch {
      return dados;
    }
  }
  if (Array.isArray(dados)) return dados.map(enxugar);
  if (!dados || typeof dados !== 'object') return dados;
  return Object.fromEntries(
    Object.entries(dados)
      .filter(([k, v]) => !INTERNOS.has(k) && !(k === 'x' && v && typeof v === 'object'))
      .map(([k, v]) => [k, enxugar(v)]),
  );
}

/** O provedor corta resultados longos no meio do JSON; aqui o corte é visível e íntegro. */
export function limitarResultado(dados: unknown, maximo = 26_000): unknown {
  if (JSON.stringify(dados)?.length <= maximo || !dados || typeof dados !== 'object') return dados;
  const copia = JSON.parse(JSON.stringify(dados)) as object;
  const cortes = new Map<string, number>();
  const listas: Array<{ caminho: string; lista: unknown[] }> = [];
  const achar = (v: unknown, caminho: string) => {
    if (Array.isArray(v)) listas.push({ caminho, lista: v });
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) achar(x, caminho ? `${caminho}.${k}` : k);
  };
  achar(copia, '');
  while (JSON.stringify(copia).length > maximo) {
    const maior = listas.filter((l) => l.lista.length > 1).sort((a, b) => JSON.stringify(b.lista).length - JSON.stringify(a.lista).length)[0];
    if (!maior) break;
    if (!cortes.has(maior.caminho)) cortes.set(maior.caminho, maior.lista.length);
    maior.lista.length = Math.ceil(maior.lista.length / 2);
  }
  return {
    ...(Array.isArray(copia) ? { itens: copia } : copia),
    cortePorTamanho: [...cortes].map(([lista, total]) => `${lista || 'lista'}: ${total} itens no total, resultado parcial. Use filtro.`),
  };
}
