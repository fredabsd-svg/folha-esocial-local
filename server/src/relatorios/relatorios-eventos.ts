/**
 * Relatórios de férias, rescisão, comparativo entre competências e relatórios por período.
 */
import {
  anosCompletos,
  arred,
  avisoPrevioProporcional,
  avos13,
  avosFerias,
  calcularIrrf,
  comparar,
  competenciaAnterior,
  competenciaSeguinte,
  diasEntre,
  proporcional,
  type Resultado,
  saldoSalario,
  somar,
  somarDias,
  somarMeses,
  ultimoDiaMes,
} from '../calculo/regras.js';
import type { Campo, Documento, Linha, Pendencia, RefCalculo, Val } from '../compartilhado/tipos.js';
import {
  afastamentos,
  cadastro,
  contrato,
  descricaoAfastamento,
  descricaoTipo,
  ehFerias,
  vinculos,
} from '../dominio/cadastros.js';
import { type EvCarregado, num, va, vc, vm, vx, vxOuComp } from '../dominio/dados.js';
import { type Demonstrativo, dtBr, fmt, montarFolha, type TrabalhadorFolha } from '../dominio/folha.js';
import { COD_CATEG, descrever, MTV_DESLIG, MULTA_FGTS_POR_MOTIVO, NAT_FERIAS } from '../esocial/catalogo.js';
import { desc, txt, um } from '../xml/arvore.js';
import { col, competenciaBr, contarPendencias, type Contexto, documentoBase, exigir, linha, mascararCpf } from './base.js';

const STATUS: Record<string, string> = {
  ok: 'Confere',
  arredondamento: 'Arredondamento',
  divergente: 'DIVERGENTE',
  incompleto: 'Incompleto',
  sem_referencia: 'Sem valor no XML',
  nao_aplicavel: 'Não aplicável',
};

function listaCompetencias(ini: string, fim: string, max = 60): string[] {
  const r: string[] = [];
  let c = ini;
  while (c <= fim && r.length < max) {
    r.push(c);
    c = competenciaSeguinte(c);
  }
  return r;
}

function correspondeTrabalhador(termo: string | undefined, cpf: string, nome?: unknown, matricula?: string) {
  if (!termo?.trim()) return true;
  const t = termo.trim().toLowerCase();
  const dig = t.replace(/\D/g, '');
  return (dig.length >= 3 && cpf.includes(dig)) || String(nome ?? '').toLowerCase().includes(t) || (matricula ?? '').toLowerCase() === t;
}

function tabelaItens(dm: Demonstrativo, incluirInformativas?: boolean) {
  const comInfo = !!incluirInformativas || dm.itens.some((i) => !i.rub.tp);
  const linhas: Linha[] = dm.itens
    .filter((i) => incluirInformativas || (i.rub.tp !== '3' && i.rub.tp !== '4'))
    .map((i) =>
      linha({
        cod: i.codRubr,
        dsc: i.rub.dsc,
        nat: i.rub.natRubr,
        ref: i.qtd.v !== null ? i.qtd : i.fator.v !== null ? i.fator : null,
        prov: i.rub.tp === '1' ? i.valor : null,
        desc: i.rub.tp === '2' ? i.valor : null,
        info: i.rub.tp !== '1' && i.rub.tp !== '2' ? i.valor : null,
      }),
    );
  linhas.push(linha({ dsc: 'Totais', prov: dm.proventos, desc: dm.descontos, info: incluirInformativas ? dm.informativas : null }, 'total'));
  return {
    colunas: [
      col('cod', 'Cód.'),
      col('dsc', 'Descrição'),
      col('nat', 'Natureza'),
      col('ref', 'Referência', 'quantidade'),
      col('prov', 'Proventos', 'moeda'),
      col('desc', 'Descontos', 'moeda'),
      ...(comInfo ? [col('info', 'Informativas / sem tipo', 'moeda')] : []),
    ],
    linhas,
  };
}

// ------------------------------------------------------------------ Férias
export function avisoReciboFerias(cx: Contexto): Documento {
  exigir(cx.p, 'competencia');
  const per = cx.p.competencia!;
  const doc = documentoBase(cx, 'ferias', 'Aviso e recibo de férias');
  const iniMes = `${per}-01`;
  const fimMes = ultimoDiaMes(per);
  const cpfs = new Set(cx.d.todos('S-2230').map((e) => e.cpf!).filter(Boolean));
  let n = 0;
  for (const cpf of cpfs) {
    for (const a of afastamentos(cx.d, cpf)) {
      if (!ehFerias(a) || !a.ini) continue;
      const fimGozo = a.fim;
      if (a.ini > fimMes || (fimGozo && fimGozo < iniMes)) continue;
      const evIni = a.evIni!;
      const mat = evIni.matricula;
      const cad = cadastro(cx.d, cpf, a.ini);
      if (!correspondeTrabalhador(cx.p.trabalhador, cpf, cad.nome.v, mat)) continue;
      const ctr = contrato(cx.d, cpf, mat, a.ini);
      const pend: Pendencia[] = [];
      const ref = `${cpf}|${a.ini}`;
      const perAquis: Val = a.perAquisIni
        ? { ...vx(evIni, um(a.ctxIni, 'perAquis/dtInicio'), 'texto'), v: `${dtBr(a.perAquisIni)} a ${dtBr(a.perAquisFim)}` }
        : va('Período aquisitivo (perAquis) não informado no S-2230', 'texto');
      if (!a.perAquisIni) pend.push({ nivel: 'alerta', categoria: 'ausente', mensagem: 'Período aquisitivo não informado no S-2230 de férias.', cpf });
      const dias = fimGozo
        ? vc(diasEntre(a.ini, fimGozo) + 1, { regra: 'DIAS_GOZO', versao: '1', formula: 'Término − início + 1', parametros: { inicio: a.ini, termino: fimGozo } }, 'inteiro')
        : va('Término das férias não informado (fimAfastamento)', 'inteiro');
      const retorno = fimGozo
        ? vc(somarDias(fimGozo, 1), { regra: 'DATA_RETORNO', versao: '1', formula: 'Dia seguinte ao término do afastamento', parametros: { termino: fimGozo } }, 'data')
        : va('Término não informado', 'data');
      const dataAviso = vxOuComp(cx.d, undefined, undefined, { escopo: 'ferias', referencia: ref, campo: 'data_aviso', rotulo: 'Data do aviso de férias' }, 'data', 'A data do aviso de férias não é transmitida ao eSocial');
      const abono = vxOuComp(cx.d, undefined, undefined, { escopo: 'ferias', referencia: ref, campo: 'dias_abono', rotulo: 'Dias de abono pecuniário' }, 'inteiro', 'Dias de abono pecuniário não constam no S-2230');
      const medias = vxOuComp(cx.d, undefined, undefined, { escopo: 'ferias', referencia: ref, campo: 'medias', rotulo: 'Médias de variáveis (R$)' }, 'moeda', 'Médias de verbas variáveis não constam nos XMLs');

      doc.blocos.push({
        titulo: 'Aviso de férias',
        quebraPagina: n++ > 0,
        colunasCampos: 3,
        campos: [
          { rotulo: 'Empregador', val: cx.emp.nome },
          { rotulo: 'Inscrição', val: cx.emp.documento },
          { rotulo: 'Trabalhador', val: cad.nome },
          { rotulo: 'CPF', val: mascararCpf(vx(evIni, um(evIni.raiz, 'ideVinculo/cpfTrab'), 'cpf'), cx.p.mascararCpf) },
          { rotulo: 'Matrícula', val: vx(evIni, um(evIni.raiz, 'ideVinculo/matricula'), 'texto') },
          { rotulo: 'Cargo', val: ctr.cargo },
          { rotulo: 'Admissão', val: ctr.dtAdm },
          { rotulo: 'Período aquisitivo', val: perAquis },
          { rotulo: 'Início do gozo', val: vx(evIni, um(a.ctxIni, 'dtIniAfast'), 'data') },
          { rotulo: 'Término do gozo', val: a.evFim ? vx(a.evFim, um(a.ctxFim, 'dtTermAfast'), 'data') : va('Término não informado', 'data') },
          { rotulo: 'Dias de gozo', val: dias },
          { rotulo: 'Retorno ao trabalho', val: retorno },
          { rotulo: 'Dias de abono pecuniário', val: abono },
          { rotulo: 'Data do aviso', val: dataAviso },
        ],
        assinaturas: ['Ciente do aviso de férias', 'Assinatura do trabalhador', 'Assinatura do empregador'],
      });

      // demonstrativo de férias: competência de início, competência anterior (CLT art. 145) e competência de término
      const compIni = a.ini.slice(0, 7);
      const comps = new Set([compIni, competenciaAnterior(compIni), (fimGozo ?? a.ini).slice(0, 7)]);
      let dmFerias: { t: TrabalhadorFolha; dm: Demonstrativo } | undefined;
      for (const c of comps) {
        for (const t of montarFolha(cx.d, cx.tab, c, '1', { cpfs: [cpf], incluirRescisoes: false })) {
          for (const dm of t.dms) {
            if (!dmFerias && dm.itens.some((i) => (i.rub.nat && NAT_FERIAS.has(i.rub.nat)) || i.rub.ir === '13')) dmFerias = { t, dm };
          }
        }
      }
      if (!dmFerias) {
        pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Demonstrativo com rubricas de férias não encontrado no S-1200 das competências do gozo nem na competência anterior (CLT art. 145).', cpf });
        doc.blocos.push({
          titulo: 'Recibo de férias',
          quebraPagina: true,
          notas: ['Demonstrativo de férias não encontrado nos S-1200 importados (rubricas de natureza 1016/1017 ou incidência de IRRF 13).'],
        });
      } else {
        const { t, dm } = dmFerias;
        const itens = dm.itens;
        const soma = (f: (i: (typeof itens)[number]) => boolean) => somar(itens.filter(f).map((i) => i.vNum));
        const baseInss = soma((i) => i.rub.tp === '1' && i.rub.cp === '11') - soma((i) => i.rub.tp === '2' && i.rub.cp === '11');
        const rendIr = soma((i) => i.rub.tp === '1' && i.rub.ir === '13') - soma((i) => i.rub.tp === '2' && i.rub.ir === '13');
        const retido = soma((i) => i.rub.ir === '33');
        const prevFerias = soma((i) => i.rub.ir === '43');
        const pensFerias = soma((i) => i.rub.ir === '53');
        const privFerias = soma((i) => i.rub.ir === '48');
        const irrfFerias =
          rendIr > 0
            ? calcularIrrf(
                {
                  competencia: dm.ev.perApur ?? per,
                  tipo: 'ferias',
                  rendimentos: arred(rendIr),
                  previdenciaOficial: arred(prevFerias),
                  pensao: arred(pensFerias),
                  previdenciaPrivada: arred(privFerias),
                  dependentes: cad.dependentesIrrf,
                },
                cx.tab,
              )
            : null;
        const confIr =
          t.conferencias.find((c) => c.id === 'irrf_ferias') ??
          t.conferencias.find((c) => c.id === 'irrf_total_s5002') ??
          t.conferencias.find((c) => c.id === 'irrf_mensal');
        doc.blocos.push({
          titulo: `Recibo de férias — demonstrativo ${dm.ideDmDev} (competência ${competenciaBr(dm.ev.perApur)})`,
          quebraPagina: true,
          tabela: tabelaItens(dm, cx.p.incluirInformativas),
        });
        doc.blocos.push({
          colunasCampos: 3,
          campos: [
            { rotulo: 'Total de proventos', val: dm.proventos },
            { rotulo: 'Total de descontos', val: dm.descontos },
            { rotulo: 'Líquido calculado', val: dm.liquido },
            { rotulo: 'Líquido pago (S-1210)', val: dm.pago },
            { rotulo: 'Data do pagamento', val: dm.dtPgto },
            { rotulo: 'Médias consideradas', val: medias },
            {
              rotulo: 'Base do INSS das férias (rubricas)',
              val: vc(arred(baseInss), { regra: 'BASE_INSS_FERIAS', versao: '1', formula: 'Σ proventos − Σ descontos com codIncCP 11 no demonstrativo de férias' }, 'moeda'),
            },
            {
              rotulo: 'Rendimentos tributáveis das férias',
              val: vc(arred(rendIr), { regra: 'RENDIMENTOS_FERIAS', versao: '1', formula: 'Σ proventos − Σ descontos com codIncIRRF 13 no demonstrativo de férias' }, 'moeda'),
            },
            {
              rotulo: 'IRRF sobre férias (recálculo em separado)',
              val: irrfFerias ? vc(irrfFerias.valor, irrfFerias.ref, 'moeda') : 'Sem rendimentos tributáveis de férias',
            },
            {
              rotulo: 'IRRF retido nas férias (codIncIRRF 33)',
              val: itens.some((i) => i.rub.ir === '33') ? vc(retido, { regra: 'SOMA_RUBRICAS', versao: '1', formula: 'Σ rubricas com codIncIRRF 33' }, 'moeda') : 'Sem retenção nas férias',
            },
            { rotulo: 'Conferência do IRRF do mês (com as férias)', val: confIr ? STATUS[confIr.status] : 'Sem IRRF a conferir' },
          ],
          notas: [
            'Como no totalizador S-5002, o eSocial apura o IRRF das férias junto com a remuneração do mês; o recálculo em separado acima segue a regra tipo "férias" para conferência adicional.',
          ],
          assinaturas: ['Recebi a importância líquida discriminada neste recibo de férias.', 'Data: ____/____/________', 'Assinatura do trabalhador'],
        });
        if (!dm.pagamento) pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: `Pagamento (S-1210) do demonstrativo de férias ${dm.ideDmDev} não encontrado.`, cpf });
      }
      if (dataAviso.o === 'ausente') pend.push({ nivel: 'info', categoria: 'ausente', mensagem: 'Data do aviso de férias não consta nos XMLs (pode ser complementada).', cpf });
      for (const p of pend) p.nome = String(cad.nome.v ?? '');
      contarPendencias(doc, pend);
    }
  }
  if (!n) doc.blocos.push({ notas: [`Nenhum afastamento por férias (S-2230, motivo 15) com gozo em ${competenciaBr(per)}.`] });
  doc.estatisticas = { ferias: n };
  return doc;
}

// ------------------------------------------------------------------ Rescisão
interface RegraMotivo {
  aviso: 'proporcional' | 'metade' | 'nao';
  decimo: number; // fração devida
  ferias: number;
  multa?: number;
  obs?: string;
}

/** RESC_VERBAS_POR_MOTIVO v1 — verbas devidas por motivo (conferência de prévia). */
const REGRAS_MOTIVO: Record<string, Omit<RegraMotivo, 'multa'>> = {
  '01': { aviso: 'nao', decimo: 0, ferias: 0, obs: 'Justa causa: sem aviso, 13º e férias proporcionais (CLT art. 146, parágrafo único; Súmula 171 TST).' },
  '02': { aviso: 'proporcional', decimo: 1, ferias: 1 },
  '03': { aviso: 'nao', decimo: 1, ferias: 1, obs: 'Indenização do art. 479 da CLT não é calculada automaticamente.' },
  '04': { aviso: 'nao', decimo: 1, ferias: 1, obs: 'Eventual indenização do art. 480 da CLT não é calculada automaticamente.' },
  '05': { aviso: 'metade', decimo: 0.5, ferias: 0.5, obs: 'Culpa recíproca: 50% do aviso, 13º e férias proporcionais (Súmula 14 TST).' },
  '06': { aviso: 'nao', decimo: 1, ferias: 1 },
  '07': { aviso: 'nao', decimo: 1, ferias: 1, obs: 'Pedido de demissão: aviso trabalhado ou descontado do empregado (não calculado).' },
  '10': { aviso: 'nao', decimo: 1, ferias: 1 },
  '17': { aviso: 'proporcional', decimo: 1, ferias: 1, obs: 'Rescisão indireta (CLT, art. 483): verbas como na dispensa sem justa causa (art. 487, § 4º).' },
  '27': { aviso: 'nao', decimo: 1, ferias: 1, obs: 'Força maior: multa de 20% quando reconhecida pela Justiça do Trabalho; aviso prévio e indenização do art. 502 da CLT não são calculados, confira.' },
  '33': { aviso: 'metade', decimo: 1, ferias: 1, obs: 'Acordo (art. 484-A): aviso indenizado e multa do FGTS pela metade.' },
};

function refRegra(regra: string, formula: string, parametros?: RefCalculo['parametros'], incompleto?: string[]): RefCalculo {
  return { regra, versao: '1', formula, parametros, incompleto };
}

export function relatorioRescisao(cx: Contexto): Documento {
  exigir(cx.p, 'competencia');
  const per = cx.p.competencia!;
  const doc = documentoBase(cx, 'rescisao', 'Relatório de rescisão (prévia para conferência)', [], 'paisagem');
  const evs = [...cx.d.todos('S-2299'), ...cx.d.todos('S-2399')].filter((e) => (e.dataRef ?? '').slice(0, 7) === per);
  let n = 0;
  for (const ev of evs) {
    const ehTsve = ev.tipo === 'S-2399';
    const cpf = ev.cpf!;
    const mat = ev.matricula;
    const dtDeslig = ev.dataRef!;
    const cad = cadastro(cx.d, cpf, dtDeslig);
    if (!correspondeTrabalhador(cx.p.trabalhador, cpf, cad.nome.v, mat)) continue;
    const ctr = contrato(cx.d, cpf, mat, dtDeslig);
    const info = um(ev.raiz, ehTsve ? 'infoTSVTermino' : 'infoDeslig');
    const mtv = txt(info, ehTsve ? 'mtvDesligTSV' : 'mtvDeslig') ?? '';
    const indAPI = ehTsve ? undefined : txt(info, 'indPagtoAPI');
    const dtProj = ehTsve ? undefined : txt(info, 'dtProjFimAPI');
    const pend: Pendencia[] = [];
    const folhaT = montarFolha(cx.d, cx.tab, per, '1', { cpfs: [cpf] })[0];
    const dms = folhaT?.dms.filter((x) => x.origem === ev.tipo && x.ev.pk === ev.pk) ?? [];
    const cpfCtx = um(ev.raiz, ehTsve ? 'ideTrabSemVinculo/cpfTrab' : 'ideVinculo/cpfTrab');
    const matCtx = um(ev.raiz, ehTsve ? 'ideTrabSemVinculo/matricula' : 'ideVinculo/matricula');
    const categTsve = ehTsve ? um(ev.raiz, 'ideTrabSemVinculo/codCateg') : undefined;
    const categVal = categTsve
      ? { ...vx(ev, categTsve, 'texto'), v: descrever(COD_CATEG, txt(categTsve) ?? '') }
      : ctr.codCateg.v
        ? { ...ctr.codCateg, v: descrever(COD_CATEG, String(ctr.codCateg.v)) }
        : ctr.codCateg;

    const camposDeslig: Campo[] = [
      { rotulo: 'Evento', val: ehTsve ? 'S-2399 (Término TSVE)' : 'S-2299 (Desligamento)' },
      { rotulo: 'Trabalhador', val: cad.nome },
      { rotulo: 'CPF', val: mascararCpf(vx(ev, cpfCtx, 'cpf'), cx.p.mascararCpf) },
      { rotulo: 'Matrícula', val: vx(ev, matCtx, 'texto', ehTsve ? 'TSVE sem matrícula' : undefined) },
      { rotulo: 'Categoria', val: categVal },
      { rotulo: 'Cargo', val: ctr.cargo },
      { rotulo: ehTsve ? 'Início' : 'Admissão', val: ctr.dtAdm },
      { rotulo: 'Salário contratual', val: ctr.salario },
      { rotulo: ehTsve ? 'Data do término' : 'Data do desligamento', val: vx(ev, um(info, ehTsve ? 'dtTerm' : 'dtDeslig'), 'data') },
      { rotulo: 'Motivo', val: mtv ? { ...vx(ev, um(info, ehTsve ? 'mtvDesligTSV' : 'mtvDeslig'), 'texto'), v: descrever(MTV_DESLIG, mtv) } : va('Motivo não informado', 'texto') },
    ];
    if (!ehTsve) {
      camposDeslig.push(
        { rotulo: 'Data do aviso prévio', val: vx(ev, um(info, 'dtAvPrv'), 'data', 'Data do aviso não informada') },
        { rotulo: 'Aviso prévio indenizado', val: { ...vx(ev, um(info, 'indPagtoAPI'), 'texto'), v: indAPI === 'S' ? 'Sim' : indAPI === 'N' ? 'Não' : null } },
        { rotulo: 'Projeção do aviso indenizado', val: vx(ev, um(info, 'dtProjFimAPI'), 'data', 'Sem projeção informada') },
        { rotulo: 'Pensão alimentícia', val: vx(ev, um(info, 'pensAlim'), 'texto') },
        { rotulo: '% pensão / valor', val: [txt(info, 'percAliment'), txt(info, 'vrAlim')].filter(Boolean).join(' / ') || '—' },
      );
    }

    doc.blocos.push({
      titulo: `${ehTsve ? 'Término TSVE' : 'Desligamento'} — ${cad.nome.v ?? cpf}`,
      quebraPagina: n++ > 0,
      colunasCampos: 4,
      campos: camposDeslig,
    });
    for (const dm of dms) {
      doc.blocos.push({ titulo: `Verbas rescisórias — demonstrativo ${dm.ideDmDev}`, tabela: tabelaItens(dm, cx.p.incluirInformativas) });
      const prazo =
        dm.pagamento && typeof dm.dtPgto.v === 'string'
          ? vc(
              `${diasEntre(dtDeslig, dm.dtPgto.v)} dia(s) após o desligamento`,
              refRegra('PRAZO_PAGAMENTO_RESCISAO', 'Data do pagamento (S-1210) − data do desligamento; prazo legal de 10 dias (CLT, art. 477, § 6º)', { desligamento: dtDeslig, pagamento: dm.dtPgto.v }),
              'texto',
            )
          : va('Pagamento (S-1210) não encontrado', 'texto');
      if (!ehTsve && dm.pagamento && typeof dm.dtPgto.v === 'string' && diasEntre(dtDeslig, dm.dtPgto.v) > 10) {
        pend.push({ nivel: 'alerta', categoria: 'divergencia', mensagem: `Pagamento da rescisão ${diasEntre(dtDeslig, dm.dtPgto.v)} dias após o desligamento (prazo de 10 dias — CLT, art. 477, § 6º).`, cpf });
      }
      if (!dm.pagamento) {
        pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: `Pagamento (S-1210, tpPgto ${ehTsve ? '3' : '2'}) do demonstrativo ${dm.ideDmDev} não encontrado.`, cpf });
      }
      doc.blocos.push({
        colunasCampos: 3,
        campos: [
          { rotulo: 'Total de proventos', val: dm.proventos },
          { rotulo: 'Total de descontos', val: dm.descontos },
          { rotulo: 'Líquido calculado', val: dm.liquido },
          { rotulo: 'Líquido pago (S-1210)', val: dm.pago },
          { rotulo: 'Data do pagamento', val: dm.dtPgto },
          { rotulo: 'Prazo de pagamento', val: prazo },
        ],
      });
    }
    if (!dms.length) pend.push({ nivel: ehTsve ? 'info' : 'alerta', categoria: 'ausente', mensagem: `${ev.tipo} sem verbas rescisórias (verbasResc) informadas.`, cpf });
    if (folhaT) {
      doc.blocos.push({
        titulo: 'Bases (totalizadores do eSocial × recálculo)',
        colunasCampos: 3,
        campos: [
          { rotulo: 'Base do INSS mensal (S-5001)', val: folhaT.bases.cpXml },
          { rotulo: 'Base do INSS 13º (S-5001)', val: folhaT.bases.cp13Xml ?? va('Sem base de 13º no S-5001', 'moeda') },
          { rotulo: 'INSS descontado (S-5001)', val: folhaT.bases.cpDescSeg },
          { rotulo: 'Base do FGTS rescisório (S-5003)', val: folhaT.bases.fgtsBaseXml },
          { rotulo: 'FGTS (S-5003)', val: folhaT.bases.fgtsDepXml },
          { rotulo: 'FGTS recalculado', val: folhaT.bases.fgtsCalc },
        ],
      });
    }

    // ---- memória de cálculo
    const regra: RegraMotivo | undefined = ehTsve || !REGRAS_MOTIVO[mtv] ? undefined : { ...REGRAS_MOTIVO[mtv], multa: MULTA_FGTS_POR_MOTIVO[mtv] };
    const linhas: Linha[] = [];
    const itens = dms.flatMap((x) => x.itens);
    const somaNat = (nats: string[]) => {
      const sel = itens.filter((i) => i.rub.nat && nats.includes(i.rub.nat) && i.rub.tp === '1');
      if (!sel.length) return null;
      return sel.length === 1
        ? sel[0].valor
        : vc(somar(sel.map((i) => i.vNum)), refRegra('SOMA_RUBRICAS', `Σ rubricas de natureza ${nats.join('/')}`), 'moeda');
    };
    const addLinha = (item: string, r: Resultado | null, xml: Val | null, obs?: string, fmtV: Val['f'] = 'moeda', situacao?: string) => {
      if (r && fmtV === 'moeda' && und !== '5' && !item.startsWith('Multa')) {
        r.ref.incompleto = [...(r.ref.incompleto ?? []), 'Unidade salarial diferente de mensal'];
      }
      const calc = r ? vc(r.valor, r.ref, fmtV) : situacao ? va(obs ?? situacao, fmtV) : null;
      const cmp = r && xml ? comparar(r.valor, num(xml), cx.tab.tolerancia, !!r.ref.incompleto?.length) : null;
      const fmtDif: Val['f'] = fmtV === 'inteiro' ? 'inteiro' : 'moeda';
      linhas.push(
        linha({
          item,
          regra: r ? `${r.ref.regra} v${r.ref.versao}` : '—',
          calc,
          xml,
          dif: cmp?.diferenca != null ? vc(cmp.diferenca, refRegra('DIFERENCA', 'XML − calculado'), fmtDif) : null,
          sit: situacao ?? (cmp ? STATUS[cmp.status] : r ? (r.ref.incompleto?.length ? 'Informativo (com ressalvas)' : 'Informativo') : 'Não aplicável'),
          obs: [obs, ...(r?.ref.incompleto ?? [])].filter(Boolean).join(' • '),
        }),
      );
      if (cmp?.status === 'divergente') {
        const msgDif =
          fmtV === 'inteiro'
            ? `${item}: diferença de ${Math.round(cmp.diferenca ?? 0)} ${/dia/i.test(item) ? 'dia(s)' : /avo/i.test(item) ? 'avo(s)' : /ano/i.test(item) ? 'ano(s)' : 'unidade(s)'} entre o XML e o cálculo de conferência.`
            : `${item}: diferença de R$ ${fmt(cmp.diferenca)} entre o XML e o cálculo de conferência.`;
        pend.push({ nivel: 'alerta', categoria: 'divergencia', mensagem: msgDif, cpf });
      }
    };
    const dtAdm = ctr.dtAdm.v as string | undefined;
    const salario = num(ctr.salario);
    const und = ctr.undSalFixo.v as string | undefined;
    const medias = vxOuComp(cx.d, undefined, undefined, { escopo: 'rescisao', referencia: `${cpf}|${dtDeslig}`, campo: 'medias', rotulo: 'Médias de variáveis (R$/mês)' }, 'moeda', 'Médias não constam nos XMLs');
    const saldoFgts = vxOuComp(cx.d, undefined, undefined, { escopo: 'rescisao', referencia: `${cpf}|${dtDeslig}`, campo: 'saldo_fgts', rotulo: 'Saldo do FGTS para fins rescisórios (R$)' }, 'moeda', 'Saldo do FGTS não consta nos XMLs (extrato do FGTS Digital/CAIXA)');
    const remuneracao = salario != null ? salario + (num(medias) ?? 0) : null;

    if (ehTsve) {
      linhas.push(
        linha({
          item: 'Término de TSVE (S-2399)',
          regra: '—',
          sit: 'Informativo',
          obs: 'Regras de rescisão celetista (aviso prévio, 13º, férias e multa FGTS) não se aplicam automaticamente a TSVE; conferir verbas conforme contrato/estatuto.',
        }),
      );
    } else if (!regra) {
      linhas.push(linha({ item: `Motivo ${mtv}`, sit: 'Regra não cadastrada', obs: 'Sem regra de conferência para este motivo; confira manualmente.' }));
      pend.push({ nivel: 'info', categoria: 'calculo_incompleto', mensagem: `Motivo de desligamento ${mtv} sem regra de conferência cadastrada.`, cpf });
    } else if (!dtAdm || salario == null) {
      linhas.push(linha({ item: 'Memória de cálculo', sit: 'Incompleto', obs: 'Data de admissão e/ou salário contratual ausentes (S-2200/S-2206 não importados).' }));
      pend.push({ nivel: 'alerta', categoria: 'calculo_incompleto', mensagem: 'Rescisão sem S-2200/S-2206: memória de cálculo não gerada.', cpf });
    } else {
      if (und !== '5') pend.push({ nivel: 'alerta', categoria: 'calculo_incompleto', mensagem: 'Salário contratual não é mensal (undSalFixo ≠ 5): cálculos proporcionais não são confiáveis.', cpf });
      if (num(medias) === null) pend.push({ nivel: 'info', categoria: 'ausente', mensagem: 'Médias de verbas variáveis não informadas: 13º, férias e aviso consideram apenas o salário.', cpf });
      const anos = anosCompletos(dtAdm, dtDeslig);
      addLinha('Tempo de serviço (anos completos)', { valor: anos, ref: refRegra('TEMPO_SERVICO', 'Anos completos entre admissão e desligamento', { admissao: dtAdm, desligamento: dtDeslig }) }, null, undefined, 'inteiro');
      // aviso
      let diasAviso = 0;
      let diasProjAuto = 0;
      if (regra.aviso !== 'nao') {
        const r = avisoPrevioProporcional(dtAdm, dtDeslig, cx.tab);
        diasAviso = r.valor!;
        const ehAcordo484 = mtv === '33';
        diasProjAuto = ehAcordo484 ? Math.floor(diasAviso / 2) : diasAviso;
        const rDiasComparar: Resultado = ehAcordo484
          ? {
              valor: diasProjAuto,
              ref: {
                ...r.ref,
                regra: 'AVISO_PROPORCIONAL_ACORDO',
                formula: `Metade dos dias de aviso prévio proporcional (art. 484-A CLT): floor(${diasAviso} ÷ 2)`,
                parametros: { ...(r.ref.parametros ?? {}), diasIntegrais: diasAviso, diasMetade: diasProjAuto },
              },
            }
          : r;
        const xmlDias = dtProj
          ? { v: diasEntre(dtDeslig, dtProj), o: 'calculado' as const, f: 'inteiro' as const, c: refRegra('DIAS_PROJECAO', 'dtProjFimAPI − dtDeslig (S-2299)', { dtDeslig, dtProjFimAPI: dtProj }) }
          : null;
        addLinha(
          'Dias de aviso prévio',
          rDiasComparar,
          xmlDias,
          ehAcordo484
            ? `Acordo art. 484-A: metade dos ${diasAviso} dias de aviso proporcional (${diasProjAuto} dias projetados)`
            : regra.aviso === 'metade'
              ? 'Metade do aviso é indenizada neste motivo'
              : undefined,
          'inteiro',
        );
        if (indAPI === 'S') {
          const fator = regra.aviso === 'metade' ? 0.5 : 1;
          const valor = arred((remuneracao! / 30) * diasAviso * fator);
          addLinha(
            'Aviso prévio indenizado',
            {
              valor,
              ref: refRegra(
                'AVISO_INDENIZADO',
                `Remuneração ÷ 30 × dias de aviso${fator < 1 ? ' × 50%' : ''}`,
                { remuneracao: remuneracao!, dias: diasAviso },
                num(medias) === null ? ['Médias não informadas'] : undefined,
              ),
            },
            somaNat(['6003']),
            'Comparado com rubricas de natureza 6003',
          );
        }
      } else addLinha('Aviso prévio', null, null, regra.obs ?? 'Não devido/indenizado pelo empregador neste motivo');

      // Projeção automática quando indPagtoAPI === 'S' e dtProjFimAPI ausente
      const projecaoAutomatica = indAPI === 'S' && !dtProj && diasProjAuto > 0;
      const fimProj = indAPI === 'S' ? (dtProj || (diasProjAuto > 0 ? somarDias(dtDeslig, diasProjAuto) : dtDeslig)) : dtDeslig;

      // saldo
      addLinha('Saldo de salário', saldoSalario(salario, dtDeslig, dtAdm), somaNat(['6000']), 'Comparado com rubricas de natureza 6000');
      // 13º (tratando virada de ano na projeção do aviso)
      if (regra.decimo > 0) {
        const ano = Number(dtDeslig.slice(0, 4));
        const anoFim = Number(fimProj.slice(0, 4));
        const inicio = dtAdm > `${ano}-01-01` ? dtAdm : `${ano}-01-01`;
        const avBase = avos13(inicio, fimProj, ano);
        let av: Resultado = avBase;
        let obsAvos13 = projecaoAutomatica ? `Projeção automática até ${dtBr(fimProj)} (dtProjFimAPI ausente)` : undefined;
        if (anoFim > ano) {
          const avProx = avos13(`${anoFim}-01-01`, fimProj, anoFim);
          const extra = avProx.valor ?? 0;
          if (extra > 0) {
            av = {
              valor: (avBase.valor ?? 0) + extra,
              ref: {
                ...avBase.ref,
                formula: `${avBase.ref.formula} + ${extra} avo(s) de 13º indenizado na virada de ano (${anoFim})`,
                parametros: { ...(avBase.ref.parametros ?? {}), anoFim, avosAnoSeguinte: extra },
                memoria: [...(avBase.ref.memoria ?? []), ...(avProx.ref.memoria ?? [])],
              },
            };
            obsAvos13 = [obsAvos13, `Inclui ${extra} avo(s) de 13º indenizado em ${anoFim} pela projeção do aviso até ${dtBr(fimProj)}`].filter(Boolean).join(' • ');
          }
        }
        addLinha('Avos de 13º salário', av, null, obsAvos13, 'inteiro');
        const decimo = (avos: number, titulo: string) => {
          const r = proporcional(remuneracao!, avos * regra.decimo, false, 'DECIMO_PROPORCIONAL', titulo);
          if (num(medias) !== null) {
            r.ref.incompleto = r.ref.incompleto?.filter(m => !m.startsWith('Médias de verbas variáveis'));
            r.ref.parametros = { ...r.ref.parametros, medias: num(medias) };
          }
          return r;
        };
        // Tabela 03: 6001 é o 13º do aviso indenizado; 5001/6002, o 13º do período trabalhado.
        const xmlAviso = somaNat(['6001']);
        const avosTrabalhados = xmlAviso ? (avos13(inicio, dtDeslig, ano).valor ?? 0) : av.valor!;
        addLinha('13º salário proporcional', decimo(avosTrabalhados, '13º proporcional'), somaNat(['5001', '6002']), 'Comparado com rubricas de natureza 5001/6002; adiantamentos de 13º não são deduzidos');
        if (xmlAviso) {
          addLinha('13º sobre aviso prévio indenizado', decimo(Math.max(0, av.valor! - avosTrabalhados), '13º sobre aviso indenizado'), xmlAviso, 'Comparado com rubricas de natureza 6001');
        }
      } else addLinha('13º salário proporcional', null, null, regra.obs);

      // férias
      const fer = afastamentos(cx.d, cpf, mat).filter((a) => ehFerias(a) && a.perAquisFim);
      const ultimoPer = fer.map((a) => a.perAquisFim!).sort().pop();
      let inicioPer = ultimoPer ? somarDias(ultimoPer, 1) : dtAdm;
      let completos = 0;
      while (somarDias(somarMeses(inicioPer, 12), -1) <= fimProj) {
        completos++;
        inicioPer = somarMeses(inicioPer, 12);
      }
      if (completos > 0) {
        const semHistorico = !fer.length;
        addLinha(
          'Períodos aquisitivos completos sem gozo registrado',
          {
            valor: completos,
            ref: refRegra('FERIAS_VENCIDAS_POSSIVEIS', 'Períodos completos após o último perAquis de férias (S-2230)', { ultimoPeriodoRegistrado: ultimoPer ?? null }, ['Férias gozadas antes do período importado podem não constar']),
          },
          null,
          semHistorico
            ? 'Nenhum S-2230 de férias importado para o trabalhador: não é possível afirmar que há férias vencidas. Valor não calculado.'
            : 'Possíveis férias vencidas: confirme no sistema de folha. Valor não calculado (pode haver dobra — CLT, art. 137).',
          'inteiro',
          'A confirmar',
        );
        pend.push({
          nivel: 'alerta',
          categoria: 'calculo_incompleto',
          mensagem: semHistorico
            ? 'Sem histórico de férias (S-2230) importado: férias vencidas não podem ser conferidas.'
            : `${completos} período(s) aquisitivo(s) completo(s) sem registro de gozo nos S-2230 importados (possíveis férias vencidas).`,
          cpf,
        });
      }
      if (regra.ferias > 0) {
        const av = avosFerias(inicioPer, fimProj);
        const obsAvFer = [
          `Período aquisitivo em curso desde ${dtBr(inicioPer)}`,
          projecaoAutomatica ? `projeção automática até ${dtBr(fimProj)}` : '',
        ]
          .filter(Boolean)
          .join(' • ');
        addLinha('Avos de férias proporcionais', av, null, obsAvFer, 'inteiro');
        const r = proporcional(remuneracao!, av.valor! * regra.ferias, true, 'FERIAS_PROPORCIONAIS', 'Férias proporcionais + 1/3');
        if (num(medias) !== null) {
          r.ref.incompleto = r.ref.incompleto?.filter(m => !m.startsWith('Médias de verbas variáveis'));
          r.ref.parametros = { ...r.ref.parametros, medias: num(medias) };
        }
        const xml6006 = somaNat(['6006']);
        const xml1017 = somaNat(['1017']);
        let xmlFeriasProp = xml6006;
        let obsFeriasProp = 'Comparado com rubricas de natureza 6006 (ajuste se a empresa usar outra natureza)';
        if (xml6006 && xml1017 && r.valor != null) {
          const v6006 = num(xml6006) ?? 0;
          const vSoma = somar([v6006, num(xml1017)]);
          if (Math.abs(vSoma - r.valor) < Math.abs(v6006 - r.valor)) {
            xmlFeriasProp = vc(vSoma, refRegra('SOMA_RUBRICAS', 'Σ rubricas de naturezas 6006 + 1017 (férias proporcionais + 1/3 em rubrica separada)'), 'moeda');
            obsFeriasProp = 'Comparado com rubricas de naturezas 6006 + 1017 (1/3 constitucional em rubrica separada)';
          } else {
            obsFeriasProp = 'Comparado com rubricas de natureza 6006 (rubrica 1017 presente separadamente, mas 6006 já está mais próxima do total com 1/3)';
          }
        } else if (!xml6006 && xml1017) {
          xmlFeriasProp = xml1017;
          obsFeriasProp = 'Apenas rubrica de natureza 1017 encontrada (sem 6006)';
        }
        addLinha('Férias proporcionais + 1/3', r, xmlFeriasProp, obsFeriasProp);
      } else addLinha('Férias proporcionais + 1/3', null, null, regra.obs);
      const vencidasXml = somaNat(['6007']);
      if (vencidasXml) addLinha('Férias vencidas pagas no XML (natureza 6007)', null, vencidasXml, 'Conferir com os períodos aquisitivos em aberto', 'moeda', 'A conferir');
      // multa FGTS
      if (regra.multa) {
        const saldo = num(saldoFgts);
        if (saldo == null) {
          addLinha(`Multa rescisória do FGTS (${regra.multa * 100}%)`, null, null, 'Informe o saldo do FGTS para fins rescisórios (complemento) para calcular', 'moeda', 'Aguardando complemento');
          pend.push({ nivel: 'info', categoria: 'ausente', mensagem: 'Saldo do FGTS para fins rescisórios não informado: multa não calculada.', cpf });
        } else {
          const t = cx.tab.fgts(per);
          addLinha(
            `Multa rescisória do FGTS (${regra.multa * 100}%)`,
            {
              valor: arred(saldo * regra.multa),
              ref: {
                regra: 'MULTA_FGTS',
                versao: '1',
                formula: `Saldo para fins rescisórios × ${regra.multa * 100}%`,
                parametros: { saldo },
                tabela: t ? { id: t.id, versao: t.versao, fonte: t.fonte } : undefined,
              },
            },
            null,
            'Recolhida via FGTS Digital (não integra o líquido)',
          );
        }
      } else addLinha('Multa rescisória do FGTS', null, null, 'Não devida neste motivo');
    }
    doc.blocos.push({
      titulo: 'Memória de cálculo — prévia para conferência',
      destaque: 'memoria',
      tabela: {
        colunas: [col('item', 'Item'), col('regra', 'Regra'), col('calc', 'Calculado', 'moeda'), col('xml', 'No XML', 'moeda'), col('dif', 'Diferença', 'moeda'), col('sit', 'Situação'), col('obs', 'Observações / pendências')],
        linhas,
      },
      campos: [
        { rotulo: 'Remuneração base usada', val: remuneracao != null ? vc(arred(remuneracao), refRegra('REMUNERACAO_BASE', 'Salário contratual + médias informadas', { salario: salario ?? null, medias: num(medias) }), 'moeda') : va('Salário não encontrado', 'moeda') },
        { rotulo: 'Médias de variáveis', val: medias },
        { rotulo: 'Saldo do FGTS (fins rescisórios)', val: saldoFgts },
      ],
      colunasCampos: 3,
      notas: [
        'Cálculo de conferência determinístico. Não substitui o cálculo do sistema de folha nem a análise profissional (CCT, faltas, afastamentos, médias, adiantamentos e estabilidades não constam integralmente nos XMLs).',
        regra?.obs ?? '',
      ].filter(Boolean),
    });
    for (const p of [...pend, ...(folhaT?.pendencias ?? [])]) p.nome = String(cad.nome.v ?? '');
    contarPendencias(doc, [...pend, ...(folhaT?.pendencias ?? [])]);
  }
  if (!n) doc.blocos.push({ notas: [`Nenhum desligamento (S-2299/S-2399) ativo com data em ${competenciaBr(per)}.`] });
  doc.estatisticas = { rescisoes: n };
  return doc;
}

// ------------------------------------------------------------------ Admissões e desligamentos
export function admissoesDesligamentos(cx: Contexto): Documento {
  exigir(cx.p, 'perIni', 'perFim');
  const doc = documentoBase(cx, 'admissoes_desligamentos', 'Histórico de admissões e desligamentos', [], 'paisagem');
  const ini = `${cx.p.perIni}-01`;
  const fim = ultimoDiaMes(cx.p.perFim!);
  const linhas: Array<{ data: string; l: Linha }> = [];
  let adm = 0;
  let desl = 0;
  for (const v of vinculos(cx.d)) {
    const dt = v.dtInicio;
    if (!dt || dt < ini || dt > fim) continue;
    const cad = cadastro(cx.d, v.cpf, dt);
    const ctr = contrato(cx.d, v.cpf, v.matricula, dt);
    adm++;
    linhas.push({
      data: dt,
      l: linha({
        data: vx(v.ev, desc(v.ev.raiz, v.origem === 'S-2200' ? 'dtAdm' : 'dtInicio')[0], 'data'),
        mov: `Admissão (${v.origem})`,
        nome: cad.nome,
        cpf: mascararCpf({ v: v.cpf, o: 'xml', f: 'cpf', x: { tipoEvento: v.origem, eventoId: v.ev.eventoId, recibo: v.ev.recibo, arquivo: v.ev.arquivo, campo: 'cpfTrab' } }, cx.p.mascararCpf),
        mat: v.matricula ?? '',
        categ: v.codCateg ?? '',
        cargo: ctr.cargo,
        sal: ctr.salario,
        motivo: '',
      }),
    });
  }
  for (const tipo of ['S-2299', 'S-2399']) {
    for (const ev of cx.d.todos(tipo)) {
      const dt = ev.dataRef;
      if (!dt || dt < ini || dt > fim) continue;
      desl++;
      const cad = cadastro(cx.d, ev.cpf!, dt);
      const ctr = contrato(cx.d, ev.cpf!, ev.matricula, dt);
      const mtv = tipo === 'S-2299' ? txt(ev.raiz, 'infoDeslig/mtvDeslig') : txt(ev.raiz, 'infoTSVTermino/mtvDesligTSV');
      linhas.push({
        data: dt,
        l: linha({
          data: vx(ev, desc(ev.raiz, tipo === 'S-2299' ? 'dtDeslig' : 'dtTerm')[0], 'data'),
          mov: `Desligamento (${tipo})`,
          nome: cad.nome,
          cpf: mascararCpf(
            { v: ev.cpf!, o: 'xml', f: 'cpf', x: { tipoEvento: tipo, eventoId: ev.eventoId, recibo: ev.recibo, arquivo: ev.arquivo, campo: tipo === 'S-2299' ? 'ideVinculo/cpfTrab' : 'ideTrabSemVinculo/cpfTrab' } },
            cx.p.mascararCpf,
          ),
          mat: ev.matricula ?? '',
          categ: String(ctr.codCateg.v ?? ''),
          cargo: ctr.cargo,
          sal: ctr.salario,
          motivo: mtv ? descrever(MTV_DESLIG, mtv) : '',
        }),
      });
    }
  }
  linhas.sort((a, b) => a.data.localeCompare(b.data));
  const out = linhas.map((x) => x.l);
  out.push(linha({ mov: `Admissões: ${adm} · Desligamentos: ${desl} · Saldo: ${adm - desl}` }, 'total'));
  doc.blocos.push({
    tabela: {
      colunas: [col('data', 'Data', 'data'), col('mov', 'Movimento'), col('nome', 'Nome'), col('cpf', 'CPF', 'cpf'), col('mat', 'Matrícula'), col('categ', 'Categoria'), col('cargo', 'Cargo'), col('sal', 'Salário', 'moeda'), col('motivo', 'Motivo')],
      linhas: out,
    },
  });
  doc.estatisticas = { admissoes: adm, desligamentos: desl };
  return doc;
}

// ------------------------------------------------------------------ Remunerações e pagamentos
export function remuneracoesPagamentos(cx: Contexto): Documento {
  exigir(cx.p, 'perIni', 'perFim');
  const doc = documentoBase(cx, 'remuneracoes_pagamentos', 'Remunerações (S-1200) × pagamentos (S-1210)', [], 'paisagem');
  const linhas: Linha[] = [];
  for (const c of listaCompetencias(cx.p.perIni!, cx.p.perFim!)) {
    const lista = montarFolha(cx.d, cx.tab, c, '1').filter((t) => correspondeTrabalhador(cx.p.trabalhador, t.cpf, t.nome.v, t.matricula));
    if (!lista.length) continue;
    linhas.push(linha({ comp: `Competência ${competenciaBr(c)}` }, 'grupo'));
    const liq: number[] = [];
    const pago: number[] = [];
    let semPagamento = 0;
    let semLiquido = 0;
    for (const t of lista.sort((a, b) => String(a.nome.v).localeCompare(String(b.nome.v), 'pt-BR'))) {
      for (const dm of t.dms) {
        if (dm.liquidoNum == null) semLiquido++;
        else liq.push(dm.liquidoNum);
        const vPago = num(dm.pago);
        if (vPago == null) semPagamento++;
        else pago.push(vPago);
        linhas.push(
          linha({
            comp: competenciaBr(c),
            nome: t.nome,
            dm: `${dm.ideDmDev} (${dm.origem})`,
            prov: dm.proventos,
            desc: dm.descontos,
            liq: dm.liquido,
            pago: dm.pago,
            dt: dm.dtPgto,
            dif: dm.conferenciaLiquido.diferenca,
            sit: STATUS[dm.conferenciaLiquido.status],
          }),
        );
      }
      contarPendencias(doc, t.pendencias.filter((p) => p.categoria !== 'calculo_incompleto'));
    }
    const ref = refRegra('SOMA_COMPETENCIA', 'Σ dos demonstrativos da competência');
    linhas.push(linha({
      nome: `Total ${competenciaBr(c)}`,
      liq: semLiquido ? va(`Total incompleto: ${semLiquido} demonstrativo(s) sem líquido calculado`, 'moeda') : vc(somar(liq), ref, 'moeda'),
      pago: semPagamento ? va(`Total incompleto: ${semPagamento} demonstrativo(s) sem pagamento (S-1210)`, 'moeda') : vc(somar(pago), ref, 'moeda'),
    }, 'subtotal'));
  }
  doc.blocos.push({
    tabela: {
      colunas: [col('comp', 'Competência'), col('nome', 'Trabalhador'), col('dm', 'Demonstrativo'), col('prov', 'Proventos', 'moeda'), col('desc', 'Descontos', 'moeda'), col('liq', 'Líquido calculado', 'moeda'), col('pago', 'Líquido pago', 'moeda'), col('dt', 'Data pgto', 'data'), col('dif', 'Diferença', 'moeda'), col('sit', 'Situação')],
      linhas,
    },
  });
  return doc;
}

// ------------------------------------------------------------------ Rubricas por competência
export function rubricasPorCompetencia(cx: Contexto): Documento {
  exigir(cx.p, 'perIni', 'perFim');
  const doc = documentoBase(cx, 'rubricas_competencia', 'Rubricas por competência', [], 'paisagem');
  const todasComps = listaCompetencias(cx.p.perIni!, cx.p.perFim!, 25);
  const truncado = todasComps.length > 24;
  const comps = todasComps.slice(0, 24);
  const mapa = new Map<string, { cod: string; dsc: Val; tp?: string; valores: Record<string, number[]> }>();
  const totProv: Record<string, number[]> = {};
  const totDesc: Record<string, number[]> = {};
  const comFolha = new Set<string>();
  for (const c of comps) {
    totProv[c] = [];
    totDesc[c] = [];
    for (const t of montarFolha(cx.d, cx.tab, c, '1')) {
      if (!correspondeTrabalhador(cx.p.trabalhador, t.cpf, t.nome.v, t.matricula)) continue;
      comFolha.add(c);
      for (const i of t.dms.flatMap((d) => d.itens)) {
        const k = `${i.codRubr}|${i.ideTabRubr}`;
        if (!mapa.has(k)) mapa.set(k, { cod: i.codRubr, dsc: i.rub.dsc, tp: i.rub.tp, valores: {} });
        const v = i.vNum ?? 0;
        (mapa.get(k)!.valores[c] ??= []).push(v);
        if (i.rub.tp === '1') totProv[c].push(v);
        else if (i.rub.tp === '2') totDesc[c].push(v);
      }
    }
  }
  const ref = refRegra('SOMA_RUBRICA_COMPETENCIA', 'Σ vrRubr da rubrica na competência');
  const linhas: Linha[] = [...mapa.values()]
    .sort((a, b) => (a.tp ?? '9').localeCompare(b.tp ?? '9') || a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }))
    .map((r) => {
      const c: Record<string, Val | string | null> = { cod: r.cod, dsc: r.dsc, tipo: descricaoTipo(r.tp) };
      const tot: number[] = [];
      for (const comp of comps) {
        const vs = r.valores[comp];
        c[comp] = vs ? vc(somar(vs), ref, 'moeda') : null;
        if (vs) tot.push(...vs);
      }
      c.total = vc(somar(tot), ref, 'moeda');
      return linha(c);
    });

  // Totais por competência (proventos, descontos e líquido)
  const refTot = refRegra('TOTAL_COMPETENCIA', 'Σ proventos / descontos / líquido por competência');
  const linProv: Record<string, Val | string | null> = { dsc: 'Total de proventos por competência' };
  const linDesc: Record<string, Val | string | null> = { dsc: 'Total de descontos por competência' };
  const linLiq: Record<string, Val | string | null> = { dsc: 'Líquido por competência (proventos − descontos)' };
  const geralProv: number[] = [];
  const geralDesc: number[] = [];
  for (const comp of comps) {
    if (!comFolha.has(comp)) {
      linProv[comp] = linDesc[comp] = linLiq[comp] = va(`Sem folha importada em ${competenciaBr(comp)}`, 'moeda');
      continue;
    }
    const p = somar(totProv[comp]);
    const d = somar(totDesc[comp]);
    geralProv.push(p);
    geralDesc.push(d);
    linProv[comp] = vc(p, refTot, 'moeda');
    linDesc[comp] = vc(d, refTot, 'moeda');
    linLiq[comp] = vc(arred(p - d), refTot, 'moeda');
  }
  const gP = somar(geralProv);
  const gD = somar(geralDesc);
  const geral = (v: number): Val => (comFolha.size ? vc(v, refTot, 'moeda') : va('Sem folha importada no período', 'moeda'));
  linProv.total = geral(gP);
  linDesc.total = geral(gD);
  linLiq.total = geral(arred(gP - gD));
  linhas.push(linha(linProv, 'subtotal'), linha(linDesc, 'subtotal'), linha(linLiq, 'total'));

  const notas: string[] = [];
  if (truncado) {
    const avisoTrunc = `Período solicitado (${competenciaBr(cx.p.perIni)} a ${competenciaBr(cx.p.perFim)}) excede o limite de 24 competências: exibindo apenas as 24 primeiras (${competenciaBr(comps[0])} a ${competenciaBr(comps[comps.length - 1])}).`;
    notas.push(avisoTrunc);
    contarPendencias(doc, [{ nivel: 'alerta', categoria: 'calculo_incompleto', mensagem: avisoTrunc }]);
  }

  doc.blocos.push({
    tabela: {
      colunas: [col('cod', 'Cód.'), col('dsc', 'Descrição'), col('tipo', 'Tipo'), ...comps.map((c) => col(c, competenciaBr(c), 'moeda')), col('total', 'Total', 'moeda')],
      linhas,
    },
    notas: notas.length ? notas : undefined,
  });
  doc.estatisticas = { rubricas: mapa.size, competencias: comps.length };
  return doc;
}

// ------------------------------------------------------------------ Eventos ausentes / pendências
export function eventosAusentes(cx: Contexto): Documento {
  exigir(cx.p, 'competencia');
  const per = cx.p.competencia!;
  const doc = documentoBase(cx, 'eventos_ausentes', 'Eventos ausentes e pendências', [], 'paisagem');
  const pend: Pendencia[] = [];
  const anual = per.length === 4;
  const ind = anual ? '2' : '1';
  const iniMes = anual ? per + '-01-01' : per + '-01';
  const fimMes = anual ? per + '-12-31' : ultimoDiaMes(per);
  if (!cx.d.todos('S-1000').length) pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Informações do empregador (S-1000) não importadas.', competencia: per });
  if (!cx.d.todos('S-1010').length) {
    const doRecibo = cx.d.qtdRubricasDoRecibo();
    pend.push(
      doRecibo
        ? { nivel: 'info', categoria: 'evento_ausente', mensagem: `Tabela de rubricas (S-1010) não importada: tipo e incidências de ${doRecibo} rubrica(s) foram lidos dos recibos do eSocial; as descrições podem ser informadas em Complementos.`, competencia: per }
        : { nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Tabela de rubricas (S-1010) não importada: tipos e incidências das rubricas ficarão ausentes.', competencia: per },
    );
  }
  const folhaComp = montarFolha(cx.d, cx.tab, per, ind);
  if (anual && !folhaComp.length) pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Sem demonstrativos anuais do 13º salário nesta competência.', competencia: per });
  const comRemunChave = new Set<string>();
  const comRemunCpf = new Set<string>();
  for (const t of folhaComp) {
    comRemunCpf.add(t.cpf);
    if (t.matricula) comRemunChave.add(`${t.cpf}|${t.matricula}`);
    for (const dm of t.dms) {
      if (dm.ev.matricula) comRemunChave.add(`${t.cpf}|${dm.ev.matricula}`);
      for (const it of dm.itens) {
        if (it.matricula) comRemunChave.add(`${t.cpf}|${it.matricula}`);
      }
    }
  }
  if (!anual) for (const v of vinculos(cx.d)) {
    if (!v.dtInicio || v.dtInicio > fimMes) continue;
    const deslig = cx.d.doTrabalhador(v.origem === 'S-2200' ? 'S-2299' : 'S-2399', v.cpf).find((e) => !v.matricula || e.matricula === v.matricula);
    if (deslig?.dataRef && deslig.dataRef < iniMes) continue;
    const temRemun = v.matricula ? comRemunChave.has(`${v.cpf}|${v.matricula}`) : comRemunCpf.has(v.cpf);
    if (temRemun) continue;
    const cad = cadastro(cx.d, v.cpf, fimMes);
    const afastadoMesTodo = afastamentos(cx.d, v.cpf, v.matricula).some((a) => (a.ini ?? '9') <= iniMes && (!a.fim || a.fim >= fimMes));
    pend.push({
      nivel: afastadoMesTodo ? 'info' : 'alerta',
      categoria: 'evento_ausente',
      mensagem: afastadoMesTodo
        ? `Vínculo${v.matricula ? ` (${v.matricula})` : ''} afastado durante todo o mês e sem S-1200 (pode não haver remuneração).`
        : `Vínculo ativo (${v.origem}${v.matricula ? `, matrícula ${v.matricula}` : ''}) sem remuneração (S-1200) na competência.`,
      cpf: v.cpf,
      nome: String(cad.nome.v ?? ''),
      competencia: per,
    });
  }
  for (const t of folhaComp) pend.push(...t.pendencias.filter((p) => p.categoria !== 'divergencia' && p.categoria !== 'calculo_incompleto'));
  const fech = [...cx.d.doPeriodo('S-1299', per, ind), ...cx.d.doPeriodo('S-1298', per, ind)].sort((a, b) => a.ordem.localeCompare(b.ordem)).pop();
  if (!fech) pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Competência sem fechamento (S-1299) nos arquivos importados.', competencia: per });
  else if (fech.tipo === 'S-1298') pend.push({ nivel: 'alerta', categoria: 'evento_ausente', mensagem: 'Competência reaberta (S-1298) sem novo fechamento posterior nos arquivos importados.', competencia: per });
  if (!anual) for (const cpf of new Set(cx.d.todos('S-2230').map((e) => e.cpf!))) {
    for (const a of afastamentos(cx.d, cpf)) {
      if (ehFerias(a) && a.ini && a.ini <= fimMes && (!a.fim || a.fim >= iniMes) && !a.perAquisIni) {
        pend.push({ nivel: 'alerta', categoria: 'ausente', mensagem: 'Férias (S-2230) sem período aquisitivo informado.', cpf, competencia: per });
      }
      if (a.ini && !a.fim && a.ini <= fimMes && !ehFerias(a)) {
        pend.push({ nivel: 'info', categoria: 'ausente', mensagem: `Afastamento (${descricaoAfastamento(a.codMot)}) iniciado em ${dtBr(a.ini)} sem término informado.`, cpf, competencia: per });
      }
    }
  }
  const outros = cx.db
    .prepare(
      `SELECT evento_id, tipo, cpf, situacao, situacao_motivo FROM eventos
        WHERE emp_chave = ? AND (situacao IN ('substituido_inferido','producao_restrita') OR (situacao = 'ativo' AND situacao_motivo IS NOT NULL))
          AND (per_apur = ? OR substr(coalesce(data_ref,''),1,7) = ?)`,
    )
    .all(cx.p.empresa, per, per) as Array<{ evento_id: string; tipo: string; cpf: string | null; situacao: string; situacao_motivo: string }>;
  for (const o of outros) {
    pend.push({
      nivel: o.situacao === 'substituido_inferido' ? 'alerta' : 'info',
      categoria: o.situacao === 'producao_restrita' ? 'ambiente' : o.situacao === 'substituido_inferido' ? 'duplicidade' : 'evento_ausente',
      mensagem: `${o.tipo} ${o.evento_id}: ${o.situacao_motivo}`,
      cpf: o.cpf ?? undefined,
      competencia: per,
      eventoId: o.evento_id,
    });
  }
  const conflitos = cx.db
    .prepare(`SELECT c.evento_id, c.descricao FROM conflitos c JOIN eventos e ON e.evento_id = c.evento_id WHERE e.emp_chave = ?`)
    .all(cx.p.empresa) as Array<{ evento_id: string; descricao: string }>;
  for (const c of conflitos) pend.push({ nivel: 'erro', categoria: 'duplicidade', mensagem: `${c.evento_id}: ${c.descricao}`, eventoId: c.evento_id });

  const NIVEL: Record<string, string> = { erro: 'Erro', alerta: 'Alerta', info: 'Informação' };
  const CAT: Record<string, string> = { ausente: 'Dado ausente', divergencia: 'Divergência', evento_ausente: 'Evento ausente', calculo_incompleto: 'Cálculo incompleto', validacao: 'Validação', duplicidade: 'Duplicidade', ambiente: 'Ambiente' };
  const ordemNivel = { erro: 0, alerta: 1, info: 2 };
  const vistos = new Set<string>();
  const unicas = pend.filter((p) => {
    const k = `${p.categoria}|${p.cpf}|${p.mensagem}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  unicas.sort((a, b) => ordemNivel[a.nivel] - ordemNivel[b.nivel] || (a.nome ?? '').localeCompare(b.nome ?? ''));
  doc.blocos.push({
    tabela: {
      colunas: [col('nivel', 'Nível'), col('cat', 'Categoria'), col('trab', 'Trabalhador'), col('cpf', 'CPF', 'cpf'), col('msg', 'Descrição')],
      linhas: unicas.map((p) =>
        linha({
          nivel: NIVEL[p.nivel],
          cat: CAT[p.categoria] ?? p.categoria,
          trab: p.nome ?? '',
          cpf: p.cpf ? mascararCpf({ v: p.cpf, o: 'xml', f: 'cpf' }, cx.p.mascararCpf) : '',
          msg: p.mensagem,
        }),
      ),
    },
    notas: [unicas.length ? `${unicas.length} pendência(s).` : 'Nenhuma pendência encontrada para a competência.'],
  });
  contarPendencias(doc, unicas);
  doc.estatisticas = { pendencias: unicas.length };
  return doc;
}

// ------------------------------------------------------------------ Comparativo entre competências
function pctVariacao(base: number, atual: number): number | null {
  if (base === 0) return atual === 0 ? 0 : null;
  return Math.round(((atual - base) / Math.abs(base)) * 10000) / 10000;
}

export function comparativoCompetencias(cx: Contexto): Documento {
  exigir(cx.p, 'competencia');
  const per = cx.p.competencia!;
  const ind = cx.p.indApuracao ?? '1';
  const disponiveis = cx.d.competencias().filter((c) => c.length === per.length && c < per);
  const compBase =
    (cx.p.competenciaBase && cx.p.competenciaBase.trim()) ||
    disponiveis[0] ||
    (per.length === 7 ? competenciaAnterior(per) : String(Number(per) - 1));

  const doc = documentoBase(
    cx,
    'comparativo',
    'Comparativo entre competências',
    [{ rotulo: 'Competência base', val: competenciaBr(compBase) }],
    'paisagem',
  );

  const filtrar = (lista: TrabalhadorFolha[]) =>
    lista.filter((t) => correspondeTrabalhador(cx.p.trabalhador, t.cpf, t.nome.v, t.matricula));
  const folhaBase = filtrar(montarFolha(cx.d, cx.tab, compBase, ind));
  const folhaAtual = filtrar(montarFolha(cx.d, cx.tab, per, ind));

  const refComp = (formula: string) => refRegra('COMPARATIVO_COMPETENCIAS', formula, { base: compBase, atual: per });

  const resumir = (lista: TrabalhadorFolha[]) => ({
    trabalhadores: lista.length,
    proventos: somar(lista.map((t) => num(t.proventos))),
    descontos: somar(lista.map((t) => num(t.descontos))),
    liquidoCalc: somar(lista.map((t) => num(t.liquido))),
    liquidoPago: somar(lista.map((t) => num(t.pago))),
    baseInss: somar(lista.map((t) => num(t.bases.cpXml) ?? num(t.bases.cpRubricas))),
    fgts: somar(lista.map((t) => num(t.bases.fgtsDepXml) ?? num(t.bases.fgtsCalc))),
  });
  const rBase = resumir(folhaBase);
  const rAtual = resumir(folhaAtual);
  // Competência sem folha, ou indicador sem nenhum dado, não vale zero.
  const temDado = (lista: TrabalhadorFolha[], i: string) =>
    lista.length > 0 &&
    (i === 'Líquido pago (S-1210)' ? lista.some((t) => num(t.pago) != null)
      : i.startsWith('Base do INSS') ? lista.some((t) => num(t.bases.cpXml) != null || num(t.bases.cpRubricas) != null)
        : i.startsWith('FGTS') ? lista.some((t) => num(t.bases.fgtsDepXml) != null || num(t.bases.fgtsCalc) != null)
          : true);

  // ---- Bloco 1: Resumo Executivo
  const indicadores: Array<{ nome: string; base: number; atual: number; fmt: 'moeda' | 'inteiro' }> = [
    { nome: 'Trabalhadores na folha', base: rBase.trabalhadores, atual: rAtual.trabalhadores, fmt: 'inteiro' },
    { nome: 'Total de proventos', base: rBase.proventos, atual: rAtual.proventos, fmt: 'moeda' },
    { nome: 'Total de descontos', base: rBase.descontos, atual: rAtual.descontos, fmt: 'moeda' },
    { nome: 'Líquido calculado', base: rBase.liquidoCalc, atual: rAtual.liquidoCalc, fmt: 'moeda' },
    { nome: 'Líquido pago (S-1210)', base: rBase.liquidoPago, atual: rAtual.liquidoPago, fmt: 'moeda' },
    { nome: 'Base do INSS (S-5001 / rubricas)', base: rBase.baseInss, atual: rAtual.baseInss, fmt: 'moeda' },
    { nome: 'FGTS (S-5003 / recalculado)', base: rBase.fgts, atual: rAtual.fgts, fmt: 'moeda' },
  ];
  doc.blocos.push({
    titulo: `Resumo executivo — ${competenciaBr(compBase)} × ${competenciaBr(per)}`,
    destaque: 'resumo',
    tabela: {
      colunas: [
        col('ind', 'Indicador'),
        col('base', `${competenciaBr(compBase)} (Base)`, 'moeda'),
        col('atual', `${competenciaBr(per)} (Atual)`, 'moeda'),
        col('delta', 'Variação (Δ)', 'moeda'),
        col('pct', 'Variação (%)', 'percentual', 'dir'),
      ],
      linhas: indicadores.map((x) => {
        const temBase = temDado(folhaBase, x.nome);
        const temAtual = temDado(folhaAtual, x.nome);
        const delta = x.fmt === 'inteiro' ? x.atual - x.base : arred(x.atual - x.base);
        const pct = temBase && temAtual ? pctVariacao(x.base, x.atual) : null;
        return linha({
          ind: x.nome,
          base: temBase ? vc(x.base, refComp(`Indicador "${x.nome}" na competência base`), x.fmt) : va(`Sem dados em ${competenciaBr(compBase)}`, x.fmt),
          atual: temAtual ? vc(x.atual, refComp(`Indicador "${x.nome}" na competência atual`), x.fmt) : va(`Sem dados em ${competenciaBr(per)}`, x.fmt),
          delta: temBase && temAtual ? vc(delta, refComp('Atual − Base'), x.fmt) : null,
          pct: pct !== null ? vc(pct, refComp('(Atual − Base) ÷ |Base|'), 'percentual') : null,
        });
      }),
    },
    notas: !folhaBase.length
      ? [`Nenhuma folha encontrada na competência base (${competenciaBr(compBase)}): os valores dela aparecem como ausentes e não há variação a calcular.`]
      : undefined,
  });

  // ---- Bloco 2: Variação por Trabalhador
  // a folha já reúne um trabalhador por CPF; a matrícula principal pode mudar com a ordem dos demonstrativos
  const chaveTrab = (t: TrabalhadorFolha) => t.cpf;
  const comparavel = folhaBase.length > 0 && folhaAtual.length > 0;
  const semFolha = (c: string) => va(`Sem folha importada em ${competenciaBr(c)}`, 'moeda');
  const mapBase = new Map(folhaBase.map((t) => [chaveTrab(t), t]));
  const mapAtual = new Map(folhaAtual.map((t) => [chaveTrab(t), t]));
  const todasChaves = [...new Set([...mapBase.keys(), ...mapAtual.keys()])];
  const linhasTrab: Array<{ absVar: number; l: Linha }> = [];
  let admitidos = 0;
  let desligados = 0;
  let variacaoRelevante = 0;
  for (const k of todasChaves) {
    const tb = mapBase.get(k);
    const ta = mapAtual.get(k);
    const refT = ta ?? tb!;
    const vBase = tb ? (num(tb.liquido) ?? 0) : 0;
    const vAtual = ta ? (num(ta.liquido) ?? 0) : 0;
    const delta = arred(vAtual - vBase);
    const pct = comparavel ? pctVariacao(vBase, vAtual) : null;
    let sit = 'Estável';
    if (!comparavel) {
      sit = 'Sem comparação';
    } else if (!tb && ta) {
      sit = 'Admitido / Novo na folha';
      admitidos++;
    } else if (tb && !ta) {
      sit = 'Desligado / Ausente';
      desligados++;
    } else if (pct !== null && Math.abs(pct) >= 0.1) {
      sit = delta > 0 ? 'Variação ≥ 10% (alta)' : 'Variação ≥ 10% (queda)';
      variacaoRelevante++;
    } else if (delta !== 0) {
      sit = 'Variação < 10%';
    }
    linhasTrab.push({
      absVar: Math.abs(delta),
      l: linha({
        mat: refT.matricula ?? '',
        nome: refT.nome,
        cpf: mascararCpf(refT.cpfVal, cx.p.mascararCpf),
        base: tb ? tb.liquido : folhaBase.length ? vc(0, refComp('Sem folha na competência base'), 'moeda') : semFolha(compBase),
        atual: ta ? ta.liquido : folhaAtual.length ? vc(0, refComp('Sem folha na competência atual'), 'moeda') : semFolha(per),
        delta: comparavel ? vc(delta, refComp('Líquido atual − líquido base'), 'moeda') : null,
        pct: pct !== null ? vc(pct, refComp('(Líquido atual − líquido base) ÷ |líquido base|'), 'percentual') : null,
        sit,
      }),
    });
  }
  linhasTrab.sort((a, b) => b.absVar - a.absVar);
  const deltaLiqTotal = arred(rAtual.liquidoCalc - rBase.liquidoCalc);
  const pctLiqTotal = comparavel ? pctVariacao(rBase.liquidoCalc, rAtual.liquidoCalc) : null;
  const outTrab = linhasTrab.map((x) => x.l);
  outTrab.push(
    linha(
      {
        nome: `Total (${todasChaves.length} trabalhador(es) · +${admitidos} novo(s) · −${desligados} ausente(s) · ${variacaoRelevante} com variação ≥ 10%)`,
        base: folhaBase.length ? vc(rBase.liquidoCalc, refComp('Σ líquido calculado base'), 'moeda') : semFolha(compBase),
        atual: folhaAtual.length ? vc(rAtual.liquidoCalc, refComp('Σ líquido calculado atual'), 'moeda') : semFolha(per),
        delta: comparavel ? vc(deltaLiqTotal, refComp('Total atual − total base'), 'moeda') : null,
        pct: pctLiqTotal !== null ? vc(pctLiqTotal, refComp('Variação percentual do líquido total'), 'percentual') : null,
      },
      'total',
    ),
  );
  doc.blocos.push({
    titulo: 'Variação por trabalhador (líquido calculado)',
    tabela: {
      colunas: [
        col('mat', 'Matrícula'),
        col('nome', 'Trabalhador'),
        col('cpf', 'CPF', 'cpf'),
        col('base', `Líquido ${competenciaBr(compBase)}`, 'moeda'),
        col('atual', `Líquido ${competenciaBr(per)}`, 'moeda'),
        col('delta', 'Variação (R$)', 'moeda'),
        col('pct', 'Variação (%)', 'percentual', 'dir'),
        col('sit', 'Situação'),
      ],
      linhas: outTrab,
    },
  });

  // ---- Bloco 3: Variação por Rubrica
  interface RubComp {
    cod: string;
    dsc: Val;
    tp?: string;
    base: number[];
    atual: number[];
  }
  const mapaRub = new Map<string, RubComp>();
  const coletarRub = (lista: TrabalhadorFolha[], destino: 'base' | 'atual') => {
    for (const t of lista) {
      for (const i of t.dms.flatMap((d) => d.itens)) {
        if (!cx.p.incluirInformativas && (i.rub.tp === '3' || i.rub.tp === '4')) continue;
        const k = `${i.codRubr}|${i.ideTabRubr}`;
        let r = mapaRub.get(k);
        if (!r) {
          r = { cod: i.codRubr, dsc: i.rub.dsc, tp: i.rub.tp, base: [], atual: [] };
          mapaRub.set(k, r);
        }
        r[destino].push(i.vNum ?? 0);
      }
    }
  };
  coletarRub(folhaBase, 'base');
  coletarRub(folhaAtual, 'atual');
  const linhasRub: Array<{ absVar: number; l: Linha }> = [];
  for (const r of mapaRub.values()) {
    const vBase = somar(r.base);
    const vAtual = somar(r.atual);
    const delta = arred(vAtual - vBase);
    const pct = comparavel ? pctVariacao(vBase, vAtual) : null;
    let sit = 'Estável';
    if (!comparavel) sit = 'Sem comparação';
    else if (!r.base.length && r.atual.length) sit = 'Rubrica nova';
    else if (r.base.length && !r.atual.length) sit = 'Zerada / removida';
    else if (pct !== null && Math.abs(pct) >= 0.1) sit = delta > 0 ? 'Variação ≥ 10% (alta)' : 'Variação ≥ 10% (queda)';
    else if (delta !== 0) sit = 'Variação < 10%';
    linhasRub.push({
      absVar: Math.abs(delta),
      l: linha({
        cod: r.cod,
        dsc: r.dsc,
        tipo: descricaoTipo(r.tp),
        base: folhaBase.length ? vc(vBase, refComp('Σ rubrica na competência base'), 'moeda') : semFolha(compBase),
        atual: folhaAtual.length ? vc(vAtual, refComp('Σ rubrica na competência atual'), 'moeda') : semFolha(per),
        delta: comparavel ? vc(delta, refComp('Rubrica atual − rubrica base'), 'moeda') : null,
        pct: pct !== null ? vc(pct, refComp('(Rubrica atual − rubrica base) ÷ |rubrica base|'), 'percentual') : null,
        sit,
      }),
    });
  }
  linhasRub.sort((a, b) => b.absVar - a.absVar);
  doc.blocos.push({
    titulo: 'Variação por rubrica (ordenado pela maior variação absoluta)',
    tabela: {
      colunas: [
        col('cod', 'Cód.'),
        col('dsc', 'Descrição'),
        col('tipo', 'Tipo'),
        col('base', competenciaBr(compBase), 'moeda'),
        col('atual', competenciaBr(per), 'moeda'),
        col('delta', 'Variação (R$)', 'moeda'),
        col('pct', 'Variação (%)', 'percentual', 'dir'),
        col('sit', 'Situação'),
      ],
      linhas: linhasRub.map((x) => x.l),
    },
  });

  doc.estatisticas = {
    trabalhadoresBase: folhaBase.length,
    trabalhadoresAtual: folhaAtual.length,
    admitidos,
    desligados,
    variacaoRelevante,
    rubricas: mapaRub.size,
  };
  return doc;
}

export type { Campo, EvCarregado };
export { vm };
