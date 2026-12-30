/**
 * Junta as duas respostas de /api/pendencias (lista de pendências e tabela de
 * conferências) numa única lista de "coisas a fazer", usada pela tela de
 * Pendências e pelo quadro de fechamento da Visão geral. Assim os contadores
 * das duas telas saem da mesma conta.
 */
import type { Celula, Linha, Pendencia, Tabela } from '../../../server/src/compartilhado/tipos';

export interface RespostaPendencias {
  pendencias: Pendencia[];
  divergencias: Tabela | null;
}

export type Gravidade = 'corrigir' | 'resolver' | 'conferir';

export type Assunto =
  | 'divergencia'
  | 'duplicidade'
  | 'fechamento'
  | 'pagamento'
  | 'remuneracao'
  | 'vinculo'
  | 'tabelas'
  | 'totalizador'
  | 'dados'
  | 'conferencia'
  | 'outros';

export interface ItemPendencia {
  id: string;
  gravidade: Gravidade;
  assunto: Assunto;
  texto: string;
  porque?: string;
  cpf?: string;
  nome?: string;
  demonstrativo?: string;
  eventoId?: string;
  calculado?: Celula;
  informado?: Celula;
  diferenca?: Celula;
}

export const GRAVIDADE: Record<Gravidade, { rotulo: string; classe: string }> = {
  corrigir: { rotulo: 'Corrigir', classe: 'erro' },
  resolver: { rotulo: 'Resolver', classe: 'alerta' },
  conferir: { rotulo: 'Conferir', classe: 'info' },
};

/** A ordem deste objeto é a ordem em que os grupos aparecem. */
export const ASSUNTOS: Record<Assunto, { titulo: string; porque: string }> = {
  divergencia: { titulo: 'Valores que não conferem', porque: 'O valor informado no XML é diferente do recálculo. Confira antes de fechar ou recolher.' },
  duplicidade: { titulo: 'Eventos repetidos ou em conflito', porque: 'Há mais de uma versão do mesmo evento; os totais podem sair errados.' },
  fechamento: { titulo: 'Fechamento da competência', porque: 'Sem o S-1299 nos arquivos, não dá para afirmar que a folha foi encerrada no eSocial.' },
  pagamento: { titulo: 'Pagamentos que faltam (S-1210)', porque: 'Sem o S-1210 não há como comparar o valor pago com o calculado.' },
  remuneracao: { titulo: 'Vínculos sem remuneração (S-1200)', porque: 'A pessoa tem vínculo ativo e não aparece na folha do mês.' },
  vinculo: { titulo: 'Admissões e vínculos ausentes (S-2200 e S-2300)', porque: 'Sem o vínculo, cargo, salário e admissão ficam ausentes nos relatórios.' },
  tabelas: { titulo: 'Empregador e tabela de rubricas (S-1000 e S-1010)', porque: 'Sem as tabelas, tipo e incidências das rubricas podem ficar desconhecidos.' },
  totalizador: { titulo: 'Totalizadores do eSocial ausentes', porque: 'Sem o totalizador, a base oficial não pode ser conferida.' },
  dados: { titulo: 'Dados cadastrais ausentes', porque: 'O dado não veio nos XMLs. Pode ser informado pelo escritório e fica marcado como COMP.' },
  conferencia: { titulo: 'Conferências que não terminaram', porque: 'Falta informação para concluir a comparação. Não é, por si só, um erro.' },
  outros: { titulo: 'Outros avisos', porque: 'Avisos sobre os arquivos importados.' },
};

function assuntoDe(p: Pendencia): Assunto {
  const m = p.mensagem;
  if (p.categoria === 'divergencia') return 'divergencia';
  if (p.categoria === 'duplicidade') return 'duplicidade';
  if (p.categoria === 'calculo_incompleto') return 'conferencia';
  if (/S-1299|S-1298/.test(m)) return 'fechamento';
  if (/S-1210/.test(m)) return 'pagamento';
  if (/sem remuneração|sem S-1200|demonstrativos anuais/i.test(m)) return 'remuneracao';
  if (/S-1010|S-1000/.test(m)) return 'tabelas';
  if (/S-500\d/.test(m)) return 'totalizador';
  if (/S-2200|S-2300/.test(m)) return 'vinculo';
  if (p.categoria === 'ausente') return 'dados';
  return 'outros';
}

const texto = (c: Celula | undefined) => (c === null || c === undefined ? '' : typeof c === 'object' ? String(c.v ?? '') : String(c));

export function montarItens(resposta: RespostaPendencias, trabalhadores: Array<{ cpf: string; nome: { v: unknown } }> = []): ItemPendencia[] {
  // Nome só serve para achar o CPF quando pertence a uma única pessoa.
  const cpfPorNome = new Map<string, string | null>();
  const guardar = (nome: string, cpf: string) => {
    if (!nome) return;
    const atual = cpfPorNome.get(nome);
    cpfPorNome.set(nome, atual === undefined || atual === cpf ? cpf : null);
  };
  for (const t of trabalhadores) guardar(String(t.nome.v ?? ''), t.cpf);
  for (const p of resposta.pendencias) if (p.cpf) guardar(p.nome ?? '', p.cpf);
  const nomePorCpf = new Map(trabalhadores.map((t) => [t.cpf, String(t.nome.v ?? '')]));

  const itens: ItemPendencia[] = resposta.pendencias
    // Divergências chegam com os valores pela tabela de conferências.
    .filter((p) => p.categoria !== 'divergencia' && p.categoria !== 'calculo_incompleto')
    .map((p, i) => ({
      id: `p${i}`,
      gravidade: p.nivel === 'erro' ? 'corrigir' : p.nivel === 'alerta' ? 'resolver' : 'conferir',
      assunto: assuntoDe(p),
      texto: p.mensagem,
      cpf: p.cpf,
      nome: p.nome || (p.cpf ? nomePorCpf.get(p.cpf) : undefined) || undefined,
      demonstrativo: /demonstrativo (\S+?)(?=\s|$)/.exec(p.mensagem)?.[1],
      eventoId: p.eventoId,
    }));

  (resposta.divergencias?.linhas ?? []).forEach((l: Linha, i) => {
    const situacao = texto(l.c.sit);
    if (l.tipo === 'grupo' || situacao === 'Duplicidade sem recibo') return;
    const conf = texto(l.c.conf);
    const bruto = texto(l.c.trab);
    const digitos = /^[\d.\-*]+$/.test(bruto) ? bruto.replace(/\D/g, '') : '';
    const cpf = digitos.length === 11 ? digitos : (cpfPorNome.get(bruto) ?? undefined);
    const demonstrativo = /demonstrativo (\S+)/.exec(conf)?.[1];
    const valores = { calculado: l.c.calc, informado: l.c.xml, diferenca: l.c.dif };
    if (situacao.startsWith('Sem valor') && demonstrativo) {
      const par = itens.find((x) => x.assunto === 'pagamento' && x.demonstrativo === demonstrativo && x.cpf === cpf);
      if (par) {
        par.calculado = valores.calculado;
        return;
      }
    }
    const diverge = situacao === 'DIVERGENTE';
    const obs = texto(l.c.obs).replace(/\.;/g, ';');
    itens.push({
      id: `c${i}`,
      gravidade: diverge ? 'corrigir' : 'conferir',
      assunto: diverge ? 'divergencia' : 'conferencia',
      texto: conf,
      porque: diverge
        ? demonstrativo
          ? 'O líquido pago (S-1210) é diferente da soma das rubricas do demonstrativo.'
          : 'O valor do XML é diferente do recálculo pelas rubricas e tabelas vigentes.'
        : obs || `${situacao}.`,
      cpf,
      nome: digitos ? (cpf ? nomePorCpf.get(cpf) || undefined : undefined) : bruto || undefined,
      demonstrativo,
      ...valores,
    });
  });

  const ordem: Record<Gravidade, number> = { corrigir: 0, resolver: 1, conferir: 2 };
  return itens.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade] || (a.nome ?? '').localeCompare(b.nome ?? '', 'pt-BR'));
}
