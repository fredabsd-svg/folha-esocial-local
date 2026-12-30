import { describe, expect, it } from 'vitest';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import { detalheTrabalhador, listarTrabalhadores, painel } from '../src/servicos/consultas.js';
import { TRABALHADORES_SINTETICOS } from '../src/demo/sinteticos.js';
import { prepararRevisao } from '../src/integracoes/revisao-codigo.js';
import { armComDemo, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);
describe('Painel e navegação por competência', () => {
  it('separa pagamento ausente, diferença e demonstrativos conciliados', async () => {
    const {arm} = await armComDemo();
    try {
      const agosto = () => painel(arm.db, tab, EMPRESA, '2026-08').empresa?.resumo.find(c => c.competencia === '2026-08');
      expect(agosto()).toMatchObject({
        trabalhadores:4, demonstrativos:4, pagamentosIdentificados:3, conciliados:2,
        proventos:18222.23, descontos:1626.52, liquido:16595.71, pago:15588.21, totaisParciais:false,
      });
      arm.db.prepare("UPDATE eventos SET situacao='excluido' WHERE tipo='S-1210'").run();
      expect(agosto()).toMatchObject({pagamentosIdentificados:0, conciliados:0, pago:null});
    } finally { arm.fechar(); }
  });
  it('o histórico inclui a rescisão sem remuneração mensal e a apuração anual não usa dezembro', async () => {
    const {arm} = await armComDemo();
    try {
      const hist = detalheTrabalhador(arm.db, tab, EMPRESA, TRABALHADORES_SINTETICOS[2].cpf);
      expect(hist.remuneracoes.find(m => m.competencia === '2026-08')?.demonstrativos).toContain('RESC202608');
      const anual = listarTrabalhadores(arm.db,tab,EMPRESA,'2026');
      expect(anual.length).toBeGreaterThan(0);
      expect(anual.every(a => a.liquido === null)).toBe(true);
    } finally { arm.fechar(); }
  });
});
describe('Acesso do modelo ao código', () => {
  it('a escolha fica restrita a um arquivo e até quatro trechos por solicitação', async () => {
    expect(prepararRevisao(undefined)).toBeUndefined();
    expect(prepararRevisao('server/src/integracoes/cofre.ts')).toBeUndefined();
    const revisao = prepararRevisao('calculos')!;
    const trecho = await revisao.ler({busca:'function calcularInss', arquivo:'outro'});
    expect(trecho.arquivo).toBe('server/src/calculo/regras.ts');
    expect(trecho.trecho).toContain('function calcularInss');
    for (let i=0;i<3;i++) await revisao.ler({inicio:1});
    await expect(revisao.ler({inicio:1})).rejects.toThrow(/Limite/);
  });
});
