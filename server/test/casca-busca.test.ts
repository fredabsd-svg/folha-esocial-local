import { describe, expect, it } from 'vitest';
import { ordenarPorRelevancia, termosCompetencia } from '../../web/src/busca';

const itens = [
  { grupo: 'Páginas', titulo: 'Relatórios', busca: 'relatorios entregar' },
  { grupo: 'Trabalhadores', titulo: 'João da Silva', busca: '12345678901 123.456.789-01 M001' },
  { grupo: 'Competências', titulo: 'Competência 08/2026', busca: termosCompetencia('2026-08') },
  { grupo: 'Relatórios', titulo: 'Resumo mensal da folha', busca: 'resumo relatorio' },
];
const titulos = (q: string) => ordenarPorRelevancia(itens, q, 10).map((i) => i.titulo);

describe('busca da paleta', () => {
  it('ignora acento e caixa', () => {
    expect(titulos('JOAO')).toEqual(['João da Silva']);
  });
  it('encontra CPF digitado pela metade, com ou sem pontuação', () => {
    expect(titulos('456.789')).toEqual(['João da Silva']);
    expect(titulos('456789')).toEqual(['João da Silva']);
    expect(titulos('345678-9')).toEqual(['João da Silva']);
  });
  it('encontra competência por mês por extenso ou sem zero à esquerda', () => {
    expect(titulos('agosto 2026')).toEqual(['Competência 08/2026']);
    expect(titulos('8/2026')).toEqual(['Competência 08/2026']);
  });
  it('põe primeiro o que começa pelo texto digitado', () => {
    expect(titulos('rel')[0]).toBe('Relatórios');
  });
  it('não devolve nada quando um dos termos não existe', () => {
    expect(titulos('joao xyz')).toEqual([]);
  });
});
