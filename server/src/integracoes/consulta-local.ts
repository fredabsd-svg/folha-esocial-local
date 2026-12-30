import type { Armazenamento } from '../db/armazenamento.js';
import type { Tabelas } from '../calculo/tabelas.js';
import { Dados, num } from '../dominio/dados.js';
import { montarFolha } from '../dominio/folha.js';
import { gerarDocumento } from '../servicos/relatorios.js';
import { definicoes } from '../relatorios/registro.js';

export function diagnosticoLocal(arm: Armazenamento, empresa: string, tab: Tabelas, comp?: string) {
  const periodos = new Dados(arm.db,empresa).competencias();
  const c = comp || periodos[0];
  return {
    competencias: periodos, selecionada: c ?? null, eventosAtivos: arm.db.prepare(
      "SELECT tipo,count(*) AS quantidade FROM eventos WHERE emp_chave=? AND situacao='ativo' GROUP BY tipo ORDER BY tipo"
    ).all(empresa),
    tabelas: c ? { inss: tab.inss(c)?.id ?? null, irrf: tab.irrf(c)?.id ?? null, fgts: tab.fgts(c)?.id ?? null } : null,
    relatorios: definicoes().map(r=>r.tipo),
  };
}

export function consultaLocal(arm: Armazenamento, empresa: string, tab: Tabelas, entrada: string, competencia?: string) {
  const q = entrada.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const d = new Dados(arm.db, empresa);
  const comp = q.match(/\b\d{4}-(?:0[1-9]|1[0-2])\b/)?.[0] || competencia || d.competencias()[0];
  const indApuracao = comp?.length === 4 ? '2' : '1';
  const r = (resposta: string,nome: string,rotulo:string,rota:string) => ({
    resposta, modelo:'Consulta local', provedor:'local', mascarouPii:false,
    ferramentasUsadas:[{nome,resumo:'Processado localmente',argumentos:{}}],
    acoesSugeridas:[{rotulo,rota}],
  });
  if (/diagnostico|sistema|tabelas|importac|eventos/.test(q)) {
    const info = diagnosticoLocal(arm,empresa,tab,comp);
    return r(['## Diagnóstico local', 'Competências disponíveis: ' + (info.competencias.join(', ') || 'nenhuma'),
      'Tabelas de ' + (comp || 'período ainda não escolhido') + ': ' +
        Object.entries(info.tabelas ?? {}).map(([k,v]) => k.toUpperCase()+' '+(v || '[AUSENTE]')).join(', '),
      'Eventos ativos da empresa em todos os períodos [XML]',
      ...(info.eventosAtivos as {tipo:string;quantidade:number}[]).map(x=>'- '+x.tipo+' · '+x.quantidade),
      info.relatorios.length + ' relatórios disponíveis.',
    ].join('\n'),'diagnostico_local','Ver eventos','#/eventos');
  }
  if (!comp) return r('Importe os XMLs para começar.','competencias','Importar arquivos','#/importacoes');
  const tipo = /pendenc|diverg|incomplet/.test(q) ? 'divergencias'
    : /analitic/.test(q) ? 'folha_analitica' : /rescis/.test(q) ? 'rescisao'
    : /ferias/.test(q) ? 'ferias' : /recibo/.test(q) ? 'recibo' : /liquidos/.test(q) ? 'liquidos' : '';
  if (tipo) {
    const doc = gerarDocumento(arm,tipo,{empresa,competencia:comp,indApuracao,mascararCpf:true});
    const linhas = doc.blocos.reduce((n,b)=>n+(b.tabela?.linhas.length ?? 0),0);
    return r(['## '+doc.titulo+' · '+comp,linhas+' linhas nas tabelas da prévia e '+doc.pendencias.length+' pendências registradas.',
      ...doc.pendencias.slice(0,6).map(p=>'- '+p.mensagem),'Confira os detalhes e exporte o documento na prévia.'].join('\n'),
      'gerar_previa_relatorio','Abrir prévia','#/relatorios/'+tipo+'/previa/'+comp+'/'+empresa);
  }
  if (!/folha|resumo|proventos|descontos|liquido|pagamento|fechamento/.test(q)) {
    return r('Posso consultar o resumo da folha, divergências, folha analítica, férias, rescisões, recibos e diagnóstico local. Para perguntas abertas, selecione um modelo no conector.','ajuda','Configurar modelo','#/copiloto/config');
  }
  const folha = montarFolha(d,tab,comp,indApuracao);
  const montar = (k:'proventos'|'descontos'|'liquido'|'pago') => {
    const valores = folha.map(t=>num(t[k]));
    if (!valores.length || valores.some(v=>v==null) || (k==='pago' && folha.some(t=>t.dms.some(dm=>num(dm.pago)==null)))) return '[AUSENTE] documentação incompleta';
    return (valores.reduce<number>((s,v)=>s+Math.round(v!*100),0)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  };
  const fech = [...d.doPeriodo('S-1299',comp,indApuracao), ...d.doPeriodo('S-1298',comp,indApuracao)].sort((a,b)=>a.ordem.localeCompare(b.ordem)).pop();
  return r(['## Folha · '+comp,folha.length+' trabalhadores · '+(fech?.tipo==='S-1299'?'Fechada [XML]':fech?'Reaberta [XML]':'Sem S-1299 [AUSENTE]'),
    '- Proventos [CALC] '+montar('proventos'),'- Descontos [CALC] '+montar('descontos'),
    '- Líquido [CALC] '+montar('liquido'),'- Pagamentos S-1210 [XML] '+montar('pago'),
    '- Conferências divergentes: '+folha.reduce((s,t)=>s+t.conferencias.filter(c=>c.status==='divergente').length,0),
    '- Conferências incompletas ou sem referência: '+folha.reduce((s,t)=>s+t.conferencias.filter(c=>['incompleto','sem_referencia'].includes(c.status)).length,0),
  ].join('\n'),'consultar_folha_competencia','Abrir resumo','#/relatorios/resumo/previa/'+comp+'/'+empresa);
}
