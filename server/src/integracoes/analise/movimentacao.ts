import { diasEntre, somarDias } from '../../calculo/regras.js';
import { afastamentos, contrato, descricaoAfastamento, ehFerias, vinculos } from '../../dominio/cadastros.js';
import { descricaoCategoria, pagamentos } from '../../dominio/folha.js';
import { MTV_DESLIG } from '../../esocial/catalogo.js';
import { txt } from '../../xml/arvore.js';
import { compBr, diferenca, intervaloDe, lerCompetencia, texto, valor, type Analise } from './comum.js';

const MAX = 60;
const lista = <T>(itens: T[]) => ({ total: itens.length, itens: itens.slice(0, MAX) });

export function listarMovimentacao(a: Analise, args: Record<string, unknown>) {
  const unico = lerCompetencia(args.competencia, a.disponiveis);
  const pIni = lerCompetencia(args.perIni, a.disponiveis) ?? unico;
  const pFim = lerCompetencia(args.perFim, a.disponiveis) ?? unico;
  const perIni = pIni ?? pFim ?? a.competencia(undefined);
  const perFim = pFim ?? pIni ?? perIni;
  const ini = intervaloDe(perIni).ini;
  const fim = intervaloDe(perFim).fim;
  if (ini > fim) throw new Error('A competência inicial deve ser anterior ou igual à final.');
  const dentro = (d?: string) => !!d && d >= ini && d <= fim;

  const admissoes = vinculos(a.d)
    .map((v) => ({ v, c: contrato(a.d, v.cpf, v.matricula, fim) }))
    .filter(({ v, c }) => dentro(String(c.dtAdm.v ?? v.dtInicio ?? '')))
    .map(({ v, c }) => {
      // salário e cargo da admissão, não o vigente hoje
      const naAdmissao = contrato(a.d, v.cpf, v.matricula, String(c.dtAdm.v ?? v.dtInicio));
      return {
        trabalhador: a.ref(v.cpf, v.matricula),
        data: String(c.dtAdm.v ?? v.dtInicio),
        evento: v.origem,
        categoria: v.codCateg ? descricaoCategoria(v.codCateg) : null,
        cargo: texto(naAdmissao.cargo),
        salario: valor(naAdmissao.salario),
      };
    })
    .sort((x, y) => x.data.localeCompare(y.data));

  const desligamentos = ['S-2299', 'S-2399']
    .flatMap((tipo) => a.d.todos(tipo))
    .filter((e) => e.cpf && dentro(e.dataRef))
    .sort((x, y) => x.dataRef!.localeCompare(y.dataRef!))
    .map((e) => {
      const data = e.dataRef!;
      const empregado = e.tipo === 'S-2299';
      const mtv = txt(e.raiz, empregado ? 'infoDeslig/mtvDeslig' : 'infoTSVTermino/mtvDesligTSV');
      // mesma regra do Espelho de Guias (CLT art. 477 §6º: dez dias do término do contrato)
      const prazo = empregado ? somarDias(data, 10) : null;
      const pago = pagamentos(a.d, e.cpf!).find((p) => p.tpPgto === (empregado ? '2' : '3') && p.perRef === data.slice(0, 7));
      const dtPgto = pago ? String(pago.dtPgto.v ?? '') : '';
      return {
        trabalhador: a.ref(e.cpf!, e.matricula),
        data,
        evento: e.tipo,
        // a Tabela 19 vale para o S-2299; o término sem vínculo usa outra codificação
        motivo: mtv ? { codigo: mtv, descricao: empregado ? (MTV_DESLIG[mtv] ?? null) : null } : { codigo: null, descricao: 'Motivo não informado' },
        avisoPrevioIndenizado: txt(e.raiz, 'infoDeslig/indPagtoAPI') === 'S',
        prazoPagamento: prazo
          ? { data: prazo, baseLegal: 'CLT art. 477 §6º: até dez dias do término do contrato' }
          : { data: null, motivo: 'Prazo da CLT não se aplica a trabalhador sem vínculo de emprego' },
        pagamento: pago
          ? { dataPagamento: texto(pago.dtPgto), valorPago: valor(pago.vrLiq), diasAposPrazo: prazo && dtPgto ? Math.max(0, diasEntre(prazo, dtPgto)) : null }
          : { dataPagamento: null, motivo: 'S-1210 da rescisão não encontrado' },
      };
    });

  const comAfastamento = [...new Set(a.d.todos('S-2230').map((e) => e.cpf!).filter(Boolean))];
  const afs = comAfastamento
    .flatMap((cpf) => afastamentos(a.d, cpf).map((x) => ({ cpf, x })))
    .filter(({ x }) => (x.ini ?? x.fim ?? '') <= fim && (!x.fim || x.fim >= ini))
    .map(({ cpf, x }) => ({
      ferias: ehFerias(x),
      registro: {
        trabalhador: a.ref(cpf, x.evIni?.matricula ?? x.evFim?.matricula),
        inicio: x.ini ?? null,
        fim: x.fim ?? null,
        motivo: descricaoAfastamento(x.codMot),
        dias: x.ini && x.fim ? diasEntre(x.ini, x.fim) + 1 : null,
        // CLT art. 145: férias pagas até dois dias antes do início
        ...(ehFerias(x) && x.ini ? { prazoPagamento: somarDias(x.ini, -2) } : {}),
      },
    }))
    .sort((x, y) => (x.registro.inicio ?? '').localeCompare(y.registro.inicio ?? ''));

  const salariais = [];
  let outrasAlteracoes = 0;
  for (const e of a.d.todos('S-2206')) {
    if (!e.cpf || !dentro(e.dataRef)) continue;
    const data = e.dataRef!;
    const antes = valor(contrato(a.d, e.cpf, e.matricula, somarDias(data, -1)).salario);
    const depois = valor(contrato(a.d, e.cpf, e.matricula, data).salario);
    if (antes.valor !== null && depois.valor !== null && antes.valor === depois.valor) {
      outrasAlteracoes++;
      continue;
    }
    const dif = antes.valor !== null && depois.valor !== null ? diferenca(depois.valor, antes.valor) : null;
    salariais.push({
      trabalhador: a.ref(e.cpf, e.matricula),
      data,
      salarioAnterior: antes,
      salarioNovo: depois,
      diferenca: dif === null ? null : { valor: dif, selo: 'CALC' as const },
      percentual: dif === null || !antes.valor ? null : Math.round((dif / antes.valor) * 10000) / 100,
    });
  }
  salariais.sort((x, y) => x.data.localeCompare(y.data));

  a.acao('Relatório de admissões e desligamentos', '#/relatorios/admissoes_desligamentos');
  if (perIni === perFim) a.previa(`Resumo da folha (${compBr(perIni)})`, 'resumo', perIni);
  a.acao('Abrir trabalhadores', '#/trabalhadores');
  return {
    periodo: { perIni, perFim },
    admissoes: lista(admissoes),
    desligamentos: lista(desligamentos),
    ferias: lista(afs.filter((x) => x.ferias).map((x) => x.registro)),
    afastamentos: lista(afs.filter((x) => !x.ferias).map((x) => x.registro)),
    alteracoesSalariais: lista(salariais),
    outrasAlteracoesContratuais: outrasAlteracoes,
    observacao: 'Considera apenas os eventos importados. Prazos de pagamento não ajustam feriados nem fins de semana.',
  };
}
