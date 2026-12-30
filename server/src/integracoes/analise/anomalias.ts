/**
 * Detecção de anomalias: comparação com a competência anterior e regras simples.
 * Os limites abaixo são critérios de triagem deste sistema, não regra legal.
 */
import { calcularIrrf, competenciaSeguinte, type TipoIrrf } from '../../calculo/regras.js';
import { afastamentos, contrato, vinculos, ehFerias } from '../../dominio/cadastros.js';
import { num } from '../../dominio/dados.js';
import type { Demonstrativo, TrabalhadorFolha } from '../../dominio/folha.js';
import { ehEmpregado } from '../../esocial/catalogo.js';
import {
  anteriorDe,
  compBr,
  diferenca,
  intervaloDe,
  indApuracaoDe,
  lerCompetencia,
  lerLimite,
  reais,
  somaCent,
  total,
  valor,
  type Analise,
  type RefTrabalhador,
  type Valor,
} from './comum.js';
import { explicar } from './demonstrativo.js';

export const LIMITES = {
  variacaoPercentual: 30,
  variacaoMinima: 100,
  descontoSobreProventos: 70,
  toleranciaSalario: 1,
  divergenciaAlta: 100,
};

type Gravidade = 'alta' | 'media' | 'baixa';

export interface Achado {
  tipo: string;
  gravidade: Gravidade;
  titulo: string;
  trabalhador?: RefTrabalhador;
  valores: Record<string, Valor>;
  impactoReais: number | null;
  porQueImporta: string;
  oQueFazer: string;
  rota: string;
  criterio?: string;
  detalhe?: unknown;
}

const capitalizar = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const calc = (v: number): Valor => ({ valor: v, selo: 'CALC' });
const ORDEM: Record<Gravidade, number> = { alta: 0, media: 1, baixa: 2 };

/** Situações que explicam uma variação sem indicar erro. */
function contextoDoMes(a: Analise, t: TrabalhadorFolha, per: string): string[] {
  const { ini, fim } = intervaloDe(per);
  const r: string[] = [];
  const adm = String(t.contrato.dtAdm.v ?? '');
  if (adm >= ini && adm <= fim) r.push(`admissão em ${compBr(per)}`);
  if (t.dms.some((d) => d.origem !== 'S-1200')) r.push(`rescisão em ${compBr(per)}`);
  if (per.length === 4) return r;
  const afs = afastamentos(a.d, t.cpf, t.matricula).filter((x) => (x.ini ?? '') <= fim && (!x.fim || x.fim >= ini));
  if (afs.some(ehFerias)) r.push(`férias em ${compBr(per)}`);
  if (afs.some((x) => !ehFerias(x))) r.push(`afastamento em ${compBr(per)}`);
  return r;
}

function porRubrica(t: TrabalhadorFolha) {
  const m = new Map<string, { codigo: string; descricao: unknown; tipo?: string; valores: number[] }>();
  for (const i of t.dms.flatMap((d) => d.itens)) {
    const k = `${i.codRubr}|${i.ideTabRubr}`;
    let x = m.get(k);
    if (!x) m.set(k, (x = { codigo: i.codRubr, descricao: i.rub.dsc.v, tipo: i.rub.tp, valores: [] }));
    if (i.vNum !== null) x.valores.push(i.vNum);
  }
  return m;
}

function rubricasQueMudaram(antes: TrabalhadorFolha, depois: TrabalhadorFolha) {
  const a = porRubrica(antes);
  const b = porRubrica(depois);
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((k) => {
      const x = (b.get(k) ?? a.get(k))!;
      const anterior = a.has(k) ? somaCent(a.get(k)!.valores) : null;
      const atual = b.has(k) ? somaCent(b.get(k)!.valores) : null;
      return { codigo: x.codigo, descricao: x.descricao, informativa: x.tipo === '3' || x.tipo === '4', anterior, atual, diferenca: diferenca(atual ?? 0, anterior ?? 0) };
    })
    .filter((x) => x.diferenca !== 0 && !x.informativa)
    .sort((x, y) => Math.abs(y.diferenca) - Math.abs(x.diferenca))
    .slice(0, 5)
    .map(({ informativa: _, ...x }) => x);
}

function variacoes(a: Analise, atual: TrabalhadorFolha, antes: TrabalhadorFolha, per: string, base: string, rota: string): Achado | undefined {
  const valores: Record<string, Valor> = {};
  const trechos: string[] = [];
  let impacto = 0;
  for (const [campo, rotulo, subiu, caiu] of [['liquido', 'líquido', 'subiu', 'caiu'], ['proventos', 'proventos', 'subiram', 'caíram']] as const) {
    const x = total(antes[campo]).valor;
    const y = total(atual[campo]).valor;
    if (x === null || y === null) continue;
    const dif = diferenca(y, x);
    const pct = x !== 0 ? (dif / Math.abs(x)) * 100 : null;
    if (Math.abs(dif) < LIMITES.variacaoMinima || (pct !== null && Math.abs(pct) < LIMITES.variacaoPercentual)) continue;
    valores[`${campo}Anterior`] = total(antes[campo]);
    valores[`${campo}Atual`] = total(atual[campo]);
    valores[`diferenca_${campo}`] = calc(dif);
    impacto = Math.max(impacto, Math.abs(dif));
    trechos.push(`${rotulo} ${dif > 0 ? subiu : caiu}${pct === null ? '' : ` ${Math.abs(pct).toFixed(1).replace('.', ',')}%`}`);
  }
  if (!trechos.length) return undefined;
  const contexto = [...contextoDoMes(a, antes, base), ...contextoDoMes(a, atual, per)];
  return {
    tipo: 'variacao',
    gravidade: contexto.length ? 'baixa' : 'media',
    titulo: `${capitalizar(trechos.join(' e '))} em relação a ${compBr(base)}`,
    trabalhador: a.ref(atual.cpf, atual.matricula),
    valores,
    impactoReais: impacto,
    porQueImporta: 'Variação grande costuma vir de lançamento digitado errado, rubrica repetida ou evento esquecido.',
    oQueFazer: contexto.length
      ? `Há ${contexto.join(', ')}, o que pode explicar a diferença. Confira as rubricas que mudaram.`
      : 'Confira as rubricas que mudaram e os lançamentos que deram origem a elas.',
    rota,
    criterio: `Heurística de triagem: variação de ${LIMITES.variacaoPercentual}% ou mais e de pelo menos ${reais(LIMITES.variacaoMinima)}.`,
    detalhe: { rubricasQueMudaram: rubricasQueMudaram(antes, atual), contexto },
  };
}

function duplicados(a: Analise, t: TrabalhadorFolha, rota: string): Achado[] {
  const r: Achado[] = [];
  const ids = new Map<string, Demonstrativo>();
  const conteudos = new Map<string, Demonstrativo>();
  for (const dm of t.dms) {
    const mesmoId = ids.get(dm.ideDmDev);
    const assinatura = `${dm.origem}|${dm.itens.map((i) => `${i.codRubr}:${i.ideTabRubr}:${i.vNum}:${i.perRef ?? ''}:${i.estab ?? ''}:${i.lotacao ?? ''}`).sort().join(';')}`;
    const igual = dm.itens.length ? conteudos.get(assinatura) : undefined;
    ids.set(dm.ideDmDev, dm);
    conteudos.set(assinatura, dm);
    if (!mesmoId && !igual) continue;
    const liq = valor(dm.liquido);
    r.push({
      tipo: 'demonstrativo_duplicado',
      gravidade: mesmoId ? 'alta' : 'media',
      titulo: mesmoId
        ? `Demonstrativo ${dm.ideDmDev} aparece mais de uma vez`
        : `Demonstrativos ${igual!.ideDmDev} e ${dm.ideDmDev} têm as mesmas rubricas e valores`,
      trabalhador: a.ref(t.cpf, t.matricula),
      valores: { liquidoDoDemonstrativo: liq },
      impactoReais: liq.valor === null ? null : Math.abs(liq.valor),
      porQueImporta: 'A folha soma os dois, o que pode dobrar a remuneração e as bases.',
      oQueFazer: 'Verifique se um dos eventos deveria ser retificação ou exclusão do outro.',
      rota,
    });
  }
  return r;
}

/** Retenção que só bate quando os dependentes cadastrados são desconsiderados. */
function dependenteSemUso(a: Analise, t: TrabalhadorFolha, rota: string): Achado[] {
  const deps = num(t.dependentes);
  if (!deps) return [];
  const r: Achado[] = [];
  for (const tipo of ['mensal', 'ferias', '13'] as TipoIrrf[]) {
    const conf = t.conferencias.find((c) => c.id === `irrf_${tipo}`);
    const ref = t.bases[`irrf_${tipo}_calc`]?.c;
    const retido = num(t.bases[`irrf_${tipo}_retido`]);
    if (conf?.status !== 'divergente' || !ref?.memoria || !ref.parametros || retido === null) continue;
    const linha = (inicio: string) => Number(ref.memoria!.find((m) => m.descricao.startsWith(inicio))?.valor ?? 0);
    const semDeps = calcularIrrf(
      {
        competencia: String(t.dms.find((d) => d.pagamento)?.pagamento?.dtPgto.v ?? t.dms[0].ev.perApur ?? '').slice(0, 7),
        tipo,
        rendimentos: Number(ref.parametros.rendimentos),
        previdenciaOficial: linha('Previdência oficial'),
        pensao: linha('Pensão'),
        previdenciaPrivada: linha('Previdência privada'),
        dependentes: 0,
      },
      a.tab,
    ).valor;
    if (semDeps === null || Math.abs(diferenca(semDeps, retido)) > a.tab.tolerancia) continue;
    r.push({
      tipo: 'dependente_sem_uso',
      gravidade: 'media',
      titulo: 'IRRF retido confere apenas sem considerar os dependentes',
      trabalhador: a.ref(t.cpf, t.matricula),
      valores: { retido: valor(t.bases[`irrf_${tipo}_retido`]), recalculadoComDependentes: valor(t.bases[`irrf_${tipo}_calc`]) },
      impactoReais: Math.abs(diferenca(retido, num(t.bases[`irrf_${tipo}_calc`])!)),
      porQueImporta: 'O cadastro indica dependente para IRRF e o desconto parece não ter considerado a dedução.',
      oQueFazer: 'Confira o número de dependentes no sistema de folha e no cadastro do trabalhador (S-2200/S-2205).',
      rota,
      criterio: 'Indício: o valor retido é igual ao recálculo com zero dependente.',
    });
  }
  return r;
}

function doTrabalhador(a: Analise, t: TrabalhadorFolha, per: string, temS1210Seguinte: boolean, comS5001: Set<string> | null): Achado[] {
  const r: Achado[] = [];
  const rota = `#/trabalhadores/${t.cpf}`;
  const trabalhador = () => a.ref(t.cpf, t.matricula);
  const liq = valor(t.liquido);
  const prov = total(t.proventos);
  const desc = total(t.descontos);
  if (liq.valor !== null && liq.valor <= 0) {
    const negativo = liq.valor < 0;
    r.push({
      tipo: negativo ? 'liquido_negativo' : 'liquido_zero',
      gravidade: negativo ? 'alta' : 'media',
      titulo: negativo ? 'Líquido negativo' : 'Líquido zerado',
      trabalhador: trabalhador(),
      valores: { liquido: liq, proventos: prov, descontos: desc },
      impactoReais: Math.abs(liq.valor) || desc.valor,
      porQueImporta: 'Os descontos consomem toda a remuneração do mês.',
      oQueFazer: 'Revise os descontos, o adiantamento e as faltas lançadas.',
      rota,
    });
  } else if (prov.valor && desc.valor !== null && (desc.valor / prov.valor) * 100 > LIMITES.descontoSobreProventos) {
    r.push({
      tipo: 'desconto_elevado',
      gravidade: 'media',
      titulo: `Descontos equivalem a ${((desc.valor / prov.valor) * 100).toFixed(1).replace('.', ',')}% dos proventos`,
      trabalhador: trabalhador(),
      valores: { proventos: prov, descontos: desc, liquido: liq },
      impactoReais: desc.valor,
      porQueImporta: 'Desconto muito alto pode indicar lançamento repetido ou valor digitado errado.',
      oQueFazer: 'Confira cada desconto e a autorização correspondente.',
      rota,
      criterio: `Heurística de triagem: descontos acima de ${LIMITES.descontoSobreProventos}% dos proventos.`,
    });
  }

  for (const c of t.conferencias) {
    if (c.status !== 'divergente') continue;
    const dif = num(c.diferenca ?? undefined)!;
    const ehPagamento = c.id.startsWith('liquido:');
    r.push({
      tipo: ehPagamento ? 'pagamento_diferente_liquido' : 'conferencia_divergente',
      gravidade: ehPagamento || Math.abs(dif) >= LIMITES.divergenciaAlta ? 'alta' : 'media',
      titulo: ehPagamento ? 'Valor pago difere do líquido calculado' : c.titulo,
      trabalhador: trabalhador(),
      valores: { calculado: valor(c.calculado), informado: valor(c.referencias[0].val), diferenca: valor(c.diferenca!) },
      impactoReais: Math.abs(dif),
      porQueImporta: ehPagamento
        ? 'O S-1210 informa um valor diferente do que o demonstrativo mostra.'
        : 'O valor do eSocial não bate com o recálculo feito a partir das rubricas.',
      oQueFazer: ehPagamento
        ? 'Compare o recibo pago com o demonstrativo e retifique o S-1200 ou o S-1210 que estiver errado.'
        : 'Confira a incidência das rubricas (S-1010) e os valores enviados no S-1200.',
      rota,
      detalhe: { explicacao: explicar(c) },
    });
  }

  for (const dm of t.dms) {
    if (dm.pagamento) continue;
    const liqDm = valor(dm.liquido);
    r.push({
      tipo: 'pagamento_ausente',
      gravidade: temS1210Seguinte ? 'media' : 'baixa',
      titulo: `Demonstrativo ${dm.ideDmDev} sem pagamento (S-1210) identificado`,
      trabalhador: trabalhador(),
      valores: { liquidoCalculado: liqDm },
      impactoReais: liqDm.valor === null ? null : Math.abs(liqDm.valor),
      porQueImporta: 'Sem o S-1210 não há como confirmar o pagamento nem a data que define o IRRF.',
      oQueFazer: temS1210Seguinte ? 'Confirme se o S-1210 foi enviado e importe o arquivo.' : 'Importe os S-1210 do mês do pagamento.',
      rota: '#/obter',
    });
  }

  if (comS5001 && t.eventosS1200.length && !comS5001.has(t.cpf)) {
    r.push({
      tipo: 's1200_sem_s5001',
      gravidade: 'media',
      titulo: 'S-1200 sem o totalizador S-5001',
      trabalhador: trabalhador(),
      valores: { proventos: prov },
      impactoReais: null,
      porQueImporta: 'Sem o S-5001 não dá para conferir a base e o INSS calculados pelo eSocial.',
      oQueFazer: 'Baixe e importe o retorno (totalizador) deste trabalhador.',
      rota: '#/obter',
    });
  }

  // salário contratual × rubrica de salário (natureza 1000), só em mês cheio
  if (per.length === 7 && ehEmpregado(t.categoria) && t.categoria !== '111' && t.contrato.undSalFixo.v !== null && String(t.contrato.undSalFixo.v) === '5') {
    const salario = valor(t.contrato.salario);
    const itens = t.dms.filter((d) => d.origem === 'S-1200').flatMap((d) => d.itens).filter((i) => i.rub.nat === '1000' && i.rub.tp === '1' && !i.perRef);
    const { ini } = intervaloDe(per);
    const mudouNoMes = a.d.doTrabalhador('S-2206', t.cpf).some((e) => (e.dataRef ?? '') > ini && (e.dataRef ?? '').startsWith(per));
    if (salario.valor !== null && itens.length && itens.every((i) => i.vNum !== null) && !mudouNoMes && !contextoDoMes(a, t, per).length) {
      const pago = somaCent(itens.map((i) => i.vNum!));
      const dif = diferenca(pago, salario.valor);
      if (Math.abs(dif) > LIMITES.toleranciaSalario) {
        r.push({
          tipo: 'salario_diferente_contrato',
          gravidade: 'media',
          titulo: `Salário na folha ${dif > 0 ? 'maior' : 'menor'} que o salário do contrato`,
          trabalhador: trabalhador(),
          valores: { salarioContratual: salario, salarioNaFolha: calc(pago), diferenca: calc(dif) },
          impactoReais: Math.abs(dif),
          porQueImporta: 'Pode faltar o envio de um reajuste (S-2206) ou haver erro no lançamento do salário.',
          oQueFazer: 'Confira o salário vigente, as faltas e proporcionalidades; envie o S-2206 se o salário mudou.',
          rota,
          criterio: 'Heurística: rubricas de natureza 1000 comparadas ao salário mensal, sem admissão, rescisão, férias, afastamento ou alteração no mês.',
        });
      }
    }
  }
  return [...r, ...duplicados(a, t, rota), ...dependenteSemUso(a, t, rota)];
}

function ausencias(a: Analise, per: string, base: string, atual: TrabalhadorFolha[], antes: TrabalhadorFolha[]): Achado[] {
  const r: Achado[] = [];
  const { ini, fim } = intervaloDe(per);
  const presentes = new Set(atual.map((t) => t.cpf));
  const afastado = (cpf: string, mat?: string) => afastamentos(a.d, cpf, mat).some((x) => (x.ini ?? '') <= fim && (!x.fim || x.fim >= ini));
  const desligado = (cpf: string) => !!a.desligadoAntes(cpf, `${fim}~`);
  const vistos = new Set<string>();
  for (const t of antes) {
    if (presentes.has(t.cpf) || desligado(t.cpf) || afastado(t.cpf, t.matricula)) continue;
    vistos.add(t.cpf);
    const ultimo = total(t.liquido);
    r.push({
      tipo: 'trabalhador_sumiu',
      gravidade: ehEmpregado(t.categoria) ? 'alta' : 'baixa',
      titulo: `Tinha folha em ${compBr(base)} e não tem em ${compBr(per)}`,
      trabalhador: a.ref(t.cpf, t.matricula),
      valores: { liquidoAnterior: ultimo },
      impactoReais: ultimo.valor,
      porQueImporta: 'Não há desligamento nem afastamento que explique a falta da remuneração.',
      oQueFazer: 'Confirme se falta enviar o S-1200, o S-2299 ou o S-2230, ou importar esses arquivos.',
      rota: `#/trabalhadores/${t.cpf}`,
    });
  }
  if (per.length === 4) return r;
  for (const v of vinculos(a.d)) {
    if (v.origem !== 'S-2200' || presentes.has(v.cpf) || vistos.has(v.cpf)) continue;
    const c = contrato(a.d, v.cpf, v.matricula, fim);
    const adm = String(c.dtAdm.v ?? '');
    if (!adm || adm > fim || desligado(v.cpf) || afastado(v.cpf, v.matricula)) continue;
    vistos.add(v.cpf);
    const salario = valor(c.salario);
    r.push({
      tipo: 'admitido_sem_remuneracao',
      gravidade: 'alta',
      titulo: `Vínculo ativo sem remuneração em ${compBr(per)}`,
      trabalhador: a.ref(v.cpf, v.matricula),
      valores: { salarioContratual: salario },
      impactoReais: salario.valor,
      porQueImporta: 'Empregado admitido e não desligado deveria aparecer na folha ou ter um afastamento registrado.',
      oQueFazer: 'Verifique se o S-1200 foi enviado e importado.',
      rota: `#/trabalhadores/${v.cpf}`,
    });
  }
  return r;
}

function rubricasNovasESumidas(a: Analise, per: string, base: string, atual: TrabalhadorFolha[], antes: TrabalhadorFolha[]): Achado[] {
  const agrupar = (f: TrabalhadorFolha[]) => {
    const m = new Map<string, { codigo: string; descricao: unknown; valores: number[]; semValor: number; cpfs: Set<string> }>();
    for (const t of f) {
      for (const i of t.dms.flatMap((d) => d.itens)) {
        if (i.rub.tp === '3' || i.rub.tp === '4') continue;
        const k = `${i.codRubr}|${i.ideTabRubr}`;
        let x = m.get(k);
        if (!x) m.set(k, (x = { codigo: i.codRubr, descricao: i.rub.dsc.v, valores: [], semValor: 0, cpfs: new Set() }));
        if (i.vNum === null) x.semValor++;
        else x.valores.push(i.vNum);
        x.cpfs.add(t.cpf);
      }
    }
    return m;
  };
  const a1 = agrupar(antes);
  const a2 = agrupar(atual);
  const r: Achado[] = [];
  const lados = [
    { tipo: 'rubrica_nova', de: a2, contra: a1, comp: per, frase: `Rubrica usada em ${compBr(per)} e não em ${compBr(base)}` },
    { tipo: 'rubrica_sumiu', de: a1, contra: a2, comp: base, frase: `Rubrica usada em ${compBr(base)} e não em ${compBr(per)}` },
  ];
  for (const l of lados) {
    for (const [k, x] of l.de) {
      if (l.contra.has(k)) continue;
      const soma = somaCent(x.valores);
      r.push({
        tipo: l.tipo,
        gravidade: 'baixa',
        titulo: `${l.frase}: ${x.codigo}`,
        valores: { total: x.semValor ? { valor: null, selo: 'AUSENTE', parcial: soma, motivo: 'Há lançamento sem valor' } : calc(soma) },
        impactoReais: x.semValor ? null : soma,
        porQueImporta: 'Rubrica que entra ou sai da folha merece conferência de cadastro e incidências.',
        oQueFazer: 'Confirme se a mudança era esperada.',
        rota: '#/relatorios/rubricas_competencia',
        detalhe: { descricaoRubrica: x.descricao, competencia: l.comp, qtdTrabalhadores: x.cpfs.size },
      });
    }
  }
  return r;
}

export function detectarAnomalias(a: Analise, args: Record<string, unknown>) {
  const per = a.competencia(args.competencia);
  const base = lerCompetencia(args.base, a.disponiveis) ?? anteriorDe(per);
  if (base.length !== per.length) throw new Error('Compare competências da mesma periodicidade (mensal com mensal, 13º com 13º).');
  if (base === per) throw new Error('A competência de comparação deve ser diferente da analisada.');
  const atual = a.folha(per);
  if (!atual.length) {
    return { competencia: per, analisado: false, motivo: `Não há remuneração importada em ${compBr(per)}.`, competenciasDisponiveis: a.disponiveis.slice(0, 24) };
  }
  const antes = a.folha(base);
  const temS1210Seguinte = per.length === 7 && a.d.doPeriodo('S-1210', competenciaSeguinte(per)).length > 0;
  const s5001 = a.d.doPeriodo('S-5001', per, indApuracaoDe(per));
  const comS5001 = s5001.length ? new Set(s5001.map((e) => e.cpf!)) : null;
  const porCpf = new Map(antes.map((t) => [t.cpf, t]));
  const achados: Achado[] = [];
  let naoComparados = 0;

  for (const t of atual) {
    achados.push(...doTrabalhador(a, t, per, temS1210Seguinte, comS5001));
    const { ini } = intervaloDe(per);
    const saiu = a.desligadoAntes(t.cpf, ini);
    if (saiu && t.dms.some((d) => d.origem === 'S-1200')) {
      const prov = total(t.proventos);
      achados.push({
        tipo: 'desligado_com_remuneracao',
        gravidade: 'alta',
        titulo: `Remuneração em ${compBr(per)} depois do desligamento`,
        trabalhador: a.ref(t.cpf, t.matricula),
        valores: { proventos: prov, liquido: valor(t.liquido) },
        impactoReais: prov.valor,
        porQueImporta: 'Pode ser pagamento indevido, ou diferença posterior à rescisão que precisa estar identificada.',
        oQueFazer: 'Confirme a origem do pagamento e a data do desligamento.',
        rota: `#/trabalhadores/${t.cpf}`,
        detalhe: { dataDesligamento: saiu },
      });
    }
    const anterior = porCpf.get(t.cpf);
    if (!anterior) continue;
    if (total(t.liquido).valor === null || total(anterior.liquido).valor === null) naoComparados++;
    const v = variacoes(a, t, anterior, per, base, `#/trabalhadores/${t.cpf}`);
    if (v) achados.push(v);
  }

  if (antes.length) achados.push(...ausencias(a, per, base, atual, antes), ...rubricasNovasESumidas(a, per, base, atual, antes));
  else achados.push(...ausencias(a, per, base, atual, []));

  if (!comS5001 && atual.some((t) => t.eventosS1200.length)) {
    achados.push({
      tipo: 's1200_sem_s5001',
      gravidade: 'media',
      titulo: `Nenhum totalizador S-5001 importado em ${compBr(per)}`,
      valores: {},
      impactoReais: null,
      porQueImporta: 'Sem o S-5001 não dá para conferir as bases e o INSS calculados pelo eSocial.',
      oQueFazer: 'Baixe e importe os retornos (totalizadores) da competência.',
      rota: '#/obter',
    });
  }
  const semTabela = [...new Set(atual.flatMap((t) => t.dms.flatMap((d) => d.itens)).filter((i) => !i.rub.tp || !i.rub.cp).map((i) => i.codRubr))];
  if (semTabela.length) {
    achados.push({
      tipo: 'rubrica_sem_cadastro',
      gravidade: 'media',
      titulo: `${semTabela.length} rubrica(s) sem tipo ou incidência conhecidos`,
      valores: {},
      impactoReais: null,
      porQueImporta: 'Os totais e líquidos que usam essas rubricas ficam incompletos.',
      oQueFazer: 'Importe o S-1010 ou complemente o cadastro das rubricas.',
      rota: '#/complementos',
      detalhe: { codigos: semTabela.slice(0, 40) },
    });
  }

  achados.sort((x, y) => ORDEM[x.gravidade] - ORDEM[y.gravidade] || (y.impactoReais ?? -1) - (x.impactoReais ?? -1));
  const limite = lerLimite(args.limite, 40, 100);
  a.previa(`Divergências (${compBr(per)})`, 'divergencias', per);
  a.previa(`Resumo da folha (${compBr(per)})`, 'resumo', per);
  a.acao('Revisar pendências', '#/pendencias');
  a.acao('Comparar competências', '#/relatorios/comparativo');
  return {
    competencia: per,
    analisado: true,
    competenciaDeComparacao: base,
    comparacaoDisponivel: antes.length > 0,
    motivoSemComparacao: antes.length ? undefined : `Não há remuneração importada em ${compBr(base)}: variações não foram avaliadas.`,
    trabalhadoresAnalisados: atual.length,
    semComparacaoPorDadoIncompleto: naoComparados,
    totalAchados: achados.length,
    porGravidade: {
      alta: achados.filter((x) => x.gravidade === 'alta').length,
      media: achados.filter((x) => x.gravidade === 'media').length,
      baixa: achados.filter((x) => x.gravidade === 'baixa').length,
    },
    criterios: 'Os limites de variação e de desconto são heurísticas de triagem deste sistema, não regra legal. Um achado indica o que conferir, não um erro comprovado.',
    achados: achados.slice(0, limite),
  };
}
