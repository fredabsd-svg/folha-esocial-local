import { describe, expect, it } from 'vitest';
import { calcularInss, calcularIrrf, comparar, saldoSalario, basePorIncidencia } from '../src/calculo/regras.js';
import { TABELAS_PADRAO, Tabelas, validarConjunto } from '../src/calculo/tabelas.js';
import { bases5001, montarFolha, somaFgts5003 } from '../src/dominio/folha.js';
import { Dados, type EvCarregado } from '../src/dominio/dados.js';
import { consolidarFgts5013 } from '../src/dominio/totalizadores.js';
import { ctx, parseXml } from '../src/xml/arvore.js';
import { calcularProvaReal } from '../src/automacao/prova-real.js';
import { armComDemo, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
const evento = (xml: string) => ({ raiz: ctx(parseXml('<evt>' + xml + '</evt>')), eventoId: 'teste' } as EvCarregado);

describe('Auditoria da folha', () => {
  it('ausência de informação impede conferência positiva, mesmo com diferença nula', () => {
    expect(comparar(150, 150, 0.01, true).status).toBe('incompleto');
    expect(comparar(null, null, 0.01).status).toBe('incompleto');
    expect(basePorIncidencia([{valor:null, codInc:'11', tpRubr:'1'}],['11'],'base','teste').ref.incompleto).toBeTruthy();
  });
  it('S-5001 computa base do segurado, não valores exclusivos do empregador', () => {
    const ev = evento([11,12,13,14,15,16,17,18,19].map(n =>
      '<infoBaseCS><tpValor>'+n+'</tpValor><ind13>0</ind13><valor>'+n+'</valor></infoBaseCS>').join(''));
    expect(bases5001([ev], '0').valor).toBe(69);
    expect(bases5001([ev], '1').fontes).toHaveLength(0);
  });
  it('FGTS regular exclui 41 a 50 e considera períodos anteriores sem duplicar valores', () => {
    const xml = '<infoBaseFGTS><basePerApur><tpValor>11</tpValor><dpsFGTS>80</dpsFGTS></basePerApur>' +
      '<basePerApur><tpValor>47</tpValor><dpsFGTS>32</dpsFGTS></basePerApur>' +
      '<basePerAntE><tpValorE>13</tpValorE><dpsFGTSE>8</dpsFGTSE></basePerAntE>' +
      '<basePerAntE><tpValorE>50</tpValorE><dpsFGTSE>3.20</dpsFGTSE></basePerAntE></infoBaseFGTS>';
    expect(somaFgts5003([evento(xml)], 'dpsFGTS').valor).toBe(88);
    expect(consolidarFgts5013([evento(xml.replaceAll('dpsFGTS','vrFGTS'))]).deposito).toBe(88);
  });
  it('IRRF de pequeno valor no 13º não aplica dispensa do ajuste anual', () => {
    const dados = { competencia:'2025-12', rendimentos:3100, previdenciaOficial:0, previdenciaPrivada:0, pensao:0, dependentes:0 };
    expect(calcularIrrf({...dados,tipo:'mensal'},tab).valor).toBe(0);
    expect(calcularIrrf({...dados,tipo:'13'},tab).valor).toBe(4.8);
  });
  it('folha de fevereiro integral não perde dias', () => {
    expect(saldoSalario(3000, '2026-02-28').valor).toBe(3000);
    expect(saldoSalario(3000, '2024-02-29').valor).toBe(3000);
    expect(saldoSalario(3000, '2026-02-10','2026-02-12').valor).toBeNull();
  });
  it('não projeta tabela previdenciária de 2026 indefinidamente', () => {
    expect(calcularInss(3000, '2027-01', tab).valor).toBeNull();
    expect(tab.salarioFamilia('2027-01')).toBeUndefined();
    expect(tab.salarioMinimo('2027-01')?.valor).toBe(1743);
  });
  it.each([
    ['lista inválida', {inss:{}}],
    ['linha nula', {fgts:[null]}],
    ['teto incompatível', {inss:[{...TABELAS_PADRAO.inss[0], teto:1}]}],
    ['IR sem última faixa', {irrf:[{...TABELAS_PADRAO.irrf[0], faixas:TABELAS_PADRAO.irrf[0].faixas.slice(0,-1)}]}],
    ['mês inexistente', {fgts:[{...TABELAS_PADRAO.fgts[0], vigenciaInicio:'2026-13'}]}],
    ['sobreposição de tabelas', {inss:[...TABELAS_PADRAO.inss,{...TABELAS_PADRAO.inss[0],id:'outra'}]}],
  ])('rejeita configuração com %s', (_, alteracao) => {
    expect(validarConjunto({...TABELAS_PADRAO,...alteracao}).ok).toBe(false);
  });
  it('rescisão soma parcelas de INSS e separa pagamentos incompatíveis de mesmo identificador', async () => {
    const {arm} = await armComDemo();
    try {
      const d = new Dados(arm.db, EMPRESA);
      const folha = montarFolha(d,tab,'2026-08');
      const t = folha.find(t => t.dms.some(dm => dm.origem==='S-2299'))!;
      expect(t.bases.inssTotalCalc.v).toBe(t.bases.inssTotalRubricas.v);
      expect(t.bases.inssTotalCalc.v).toBeGreaterThan(t.bases.inssCalc.v as number);
      const tipoErrado = new Dados(arm.db,EMPRESA);
      const eventos = tipoErrado.todos('S-1210');
      const {desc} = await import('../src/xml/arvore.js');
      for (const e of eventos) for (const no of desc(e.raiz,'tpPgto')) no.no.t='5';
      expect(montarFolha(tipoErrado,tab,'2026-08').flatMap(t=>t.dms).every(dm=> !dm.pagamento)).toBe(true);
      expect(calcularProvaReal(arm,EMPRESA,'2026-08',tab).status).not.toBe('reconciliado');
    } finally { arm.fechar(); }
  });
});
