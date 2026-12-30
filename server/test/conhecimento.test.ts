import { describe, expect, it } from 'vitest';
import { EVENTOS } from '../src/esocial/catalogo.js';
import type { ContextoFerramenta } from '../src/integracoes/ferramentas-base.js';
import { buscarConhecimento, moduloConhecimento, type VerbeteEsocial } from '../src/integracoes/conhecimento-esocial.js';
import { CALCULOS_VERBETES } from '../src/integracoes/conhecimento/calculos.js';
import { EVENTOS_VERBETES } from '../src/integracoes/conhecimento/eventos.js';
import { PROCESSOS_VERBETES } from '../src/integracoes/conhecimento/processos.js';
import { CODIGOS_RESPOSTA, REJEICOES_VERBETES } from '../src/integracoes/conhecimento/rejeicoes.js';
import { TABELAS_VERBETES } from '../src/integracoes/conhecimento/tabelas.js';

const TODOS: VerbeteEsocial[] = [
  ...EVENTOS_VERBETES, ...PROCESSOS_VERBETES, ...CALCULOS_VERBETES,
  ...TABELAS_VERBETES, ...REJEICOES_VERBETES, CODIGOS_RESPOSTA,
];

const PERGUNTAS: Array<[string, string]> = [
  ['mandei o funcionário embora, qual o prazo para pagar?', 'prazo-rescisao'],
  ['até quando pago a rescisão', 'prazo-rescisao'],
  ['o que pagar na demissão sem justa causa', 'calculo-rescisao'],
  ['minha folha não fecha', 'processo-fechamento-reabertura'],
  ['como reabrir a folha de outubro', 'evento-s1298'],
  ['para que serve o S 1200', 'evento-s1200'],
  ['s1200', 'evento-s1200'],
  ['evento 2299', 'evento-s2299'],
  ['S-2230 prazo', 'evento-s2230'],
  ['funcionário trouxe atestado de 20 dias', 'evento-s2230'],
  ['como registrar um novo empregado', 'evento-s2200'],
  ['quando tenho que informar a admissão', 'prazo-admissao'],
  ['dei aumento de salário, o que envio', 'evento-s2206'],
  ['o funcionário mudou de endereço', 'evento-s2205'],
  ['houve um acidente de trabalho', 'evento-s2210'],
  ['exame toxicológico do motorista', 'evento-s2221'],
  ['pró-labore do sócio como cadastrar', 'evento-s2300'],
  ['enviei o evento errado, retifico ou excluo?', 'processo-retificar-excluir'],
  ['como apagar um evento enviado', 'evento-s3000'],
  ['prazo do décimo terceiro', 'prazo-13-salario'],
  ['como calcular o 13º salário', 'calculo-decimo-terceiro'],
  ['quando vence o FGTS', 'prazo-fgts-digital'],
  ['prazo da DCTFWeb', 'prazo-dctfweb-darf'],
  ['o prazo caiu no sábado, antecipa?', 'prazo-antecipacao-prorrogacao'],
  ['quantos dias antes pago as férias', 'prazo-ferias'],
  ['quantos dias de aviso prévio para quem tem 5 anos de casa', 'calculo-aviso-previo'],
  ['como calcular o INSS', 'calculo-inss'],
  ['desconto simplificado do imposto de renda', 'calculo-irrf'],
  ['isenção para quem ganha até 5000', 'calculo-redutor-15270'],
  ['calcular férias com um terço', 'calculo-ferias'],
  ['holerite do empregado vai em qual evento', 'evento-s1200'],
  ['códigos codIncFGTS', 'incidencia-fgts'],
  ['qual codIncCP usar para salário maternidade', 'incidencia-cp'],
  ['qual a natureza da rubrica de horas extras', 'rubrica-naturezas-comuns'],
  ['cadastrei a rubrica com incidência errada', 'processo-incidencia-errada'],
  ['o INSS do S-5001 não bate com a folha', 'processo-divergencia-s1200-s1210-s5001'],
  ['como lançar o consignado do trabalhador', 'processo-consignado'],
  ['empréstimo do funcionário na folha', 'processo-consignado'],
  ['como baixar os xml do portal', 'processo-esocial-download'],
  ['reajuste retroativo por dissídio', 'processo-periodo-anterior'],
  ['a folha do período já foi fechada', 'rejeicao-620'],
  ['MS0175 nome diferente na Receita', 'rejeicao-175'],
  ['erro 1988 consignado', 'rejeicao-1988'],
  ['rubrica não existe no cadastro do empregador', 'rejeicao-269'],
  ['já existe um evento com mesmo identificador', 'rejeicao-103'],
  ['pagamento S-1210 com valor líquido inválido', 'rejeicao-723'],
  ['o que é o cdResposta', 'rejeicao-cdresposta'],
  ['como calcular horas extras e DSR', 'calculo-horas-extras-dsr'],
  ['percentual de periculosidade', 'calculo-adicionais'],
  ['desconto do vale transporte', 'calculo-vale-transporte'],
  ['posso demitir uma funcionária grávida?', 'calculo-gestante'],
  ['o esocial rejeitou a admissão por data de nascimento', 'rejeicao-175'],
  ['procuração eletrônica do cliente', 'rejeicao-154'],
  ['o que muda com o fim da escala 6x1', 'evento-s2206'],
];

const SEM_RELACAO = [
  'receita de bolo de chocolate', 'como trocar o pneu do carro', 'quem ganhou o jogo ontem', 'capital da Austrália',
  'qual a previsão do tempo amanhã', 'me conta uma piada', 'xyzzy plugh', '', 'de para com',
  'melhor celular para comprar', 'como plantar tomate na varanda', 'qual o prazo de entrega da pizza',
];

const OFICIAL = /^https:\/\/([a-z0-9-]+\.)*(gov|jus|leg)\.br\//;
const executar = (nome: string, args: Record<string, unknown>) =>
  moduloConhecimento.executar(nome, args, {} as ContextoFerramenta) as { dados: { encontrados: VerbeteEsocial[]; aviso?: string; conferidoEm: string } };

describe('base de conhecimento', () => {
  it.each(PERGUNTAS)('"%s" traz %s entre os 3 primeiros', (pergunta, id) => {
    expect(buscarConhecimento(pergunta, 3).map((v) => v.id)).toContain(id);
  });

  it.each(SEM_RELACAO)('"%s" não traz nada', (pergunta) => {
    expect(buscarConhecimento(pergunta).map((v) => v.id)).toEqual([]);
  });

  it('respeita o limite e ordena por pontuação', () => {
    const r = buscarConhecimento('prazo', 2);
    expect(r.length).toBe(2);
    expect(r[0].pontuacao).toBeGreaterThanOrEqual(r[1].pontuacao);
  });

  it('tem ids únicos, mensagens sem repetição e só fontes oficiais', () => {
    const ids = TODOS.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    const codigos = REJEICOES_VERBETES.flatMap((v) => v.codigos ?? []);
    expect(new Set(codigos).size).toBe(codigos.length);
    for (const v of TODOS) {
      expect(v.fontes.length, v.id).toBeGreaterThan(0);
      for (const f of v.fontes) expect(f.url, v.id).toMatch(OFICIAL);
    }
  });

  it('cobre todos os eventos do catálogo, também pelo código', () => {
    for (const { codigo } of Object.values(EVENTOS)) {
      const id = `evento-s${codigo.slice(2)}`;
      expect(TODOS.some((v) => v.id === id), codigo).toBe(true);
      expect(buscarConhecimento(codigo, 3).map((v) => v.id), codigo).toContain(id);
    }
  });
});

describe('ferramentas de conhecimento', () => {
  it('consulta com categoria e informa a data de conferência', () => {
    const r = executar('consultar_conhecimento_esocial', { consulta: 'fgts', categoria: 'prazo' });
    expect(r.dados.conferidoEm).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.dados.encontrados.every((v) => v.categoria === 'prazo')).toBe(true);
  });

  it('diz claramente quando não encontra', () => {
    for (const r of [
      executar('consultar_conhecimento_esocial', { consulta: 'bolo de chocolate' }),
      executar('explicar_rejeicao_esocial', { codigo: '9999' }),
    ]) {
      expect(r.dados.encontrados).toEqual([]);
      expect(r.dados.aviso).toBeTruthy();
    }
  });

  it.each([{ codigo: 'MS0620' }, { codigo: '620' }, { codigo: 620 }, { mensagem: 'MS0620 - A folha de pagamento já foi fechada' }])(
    'explica a rejeição por %o', (args) => {
      expect(executar('explicar_rejeicao_esocial', args).dados.encontrados[0].titulo).toContain('MS0620');
    });

  it('explica pelo texto e pelo cdResposta', () => {
    expect(executar('explicar_rejeicao_esocial', { mensagem: 'O CPF informado não foi localizado no Cadastro da RFB' }).dados.encontrados[0].titulo).toContain('MS0223');
    expect(executar('explicar_rejeicao_esocial', { codigo: '401' }).dados.encontrados[0].titulo).toContain('cdResposta');
  });

  it('recusa argumentos ausentes ou inválidos', () => {
    expect(() => executar('consultar_conhecimento_esocial', {})).toThrow(/consultar/);
    expect(() => executar('consultar_conhecimento_esocial', { consulta: 'fgts', categoria: 'x' })).toThrow(/Categoria/);
    expect(() => executar('explicar_rejeicao_esocial', {})).toThrow(/código/);
    expect(() => executar('outra', {})).toThrow(/desconhecida/);
  });
});
