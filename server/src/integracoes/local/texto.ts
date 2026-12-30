/**
 * Normalização de perguntas em português: acentos, erros de digitação em termos
 * do domínio e sinônimos usados no dia a dia do escritório contábil.
 */

export const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export function normalizar(s: string): string {
  return s
    .toLowerCase()
    .replace(/(\d)\s*[º°]/g, '$1o')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[?!;:"'()[\]{}*_“”]+/g, ' ')
    .replace(/[.,](?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Termos para os quais vale corrigir um erro de digitação. */
const DOMINIO = [
  ...MESES,
  'folha', 'resumo', 'guia', 'guias', 'vencimento', 'vencimentos', 'vencem', 'vence', 'demitido', 'demitidos', 'demissao', 'desligado', 'desligamento', 'desligados',
  'admitido', 'admitidos', 'admissao', 'admissoes', 'contratado', 'ferias', 'afastado', 'afastados', 'afastamento', 'rescisao', 'salario', 'liquido', 'proventos',
  'descontos', 'divergencia', 'divergencias', 'pendencia', 'pendencias', 'rubrica', 'rubricas', 'auditoria', 'auditar', 'relatorio', 'relatorios', 'holerite', 'contracheque',
  'demonstrativo', 'fechamento', 'fecha', 'fechar', 'fechou', 'fechada', 'consignado', 'emprestimo', 'anomalia', 'anomalias', 'diagnostico', 'rejeicao', 'encargos',
  'trabalhador', 'trabalhadores', 'funcionario', 'funcionarios', 'empregado', 'empregados', 'colaborador', 'pagamento', 'pagamentos', 'ganhou', 'recebeu', 'quanto',
  'quantos', 'comparar', 'compare', 'comparativo', 'competencia', 'competencias', 'evento', 'eventos', 'cobranca', 'cliente', 'mensagem', 'analitica', 'extrato',
  'movimentacao', 'movimentos', 'importacao', 'importados', 'tabelas', 'totalizador', 'totalizadores', 'imposto', 'previdencia', 'ranking', 'maior', 'menor',
  'problema', 'problemas', 'prazo', 'recolhimento', 'desconto', 'provento', 'horas', 'extras', 'transporte', 'aviso', 'previo', 'mudou', 'diferenca',
];

/** Palavras comuns: nunca são corrigidas nem tratadas como nome de pessoa. */
export const COMUNS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'nos', 'nas', 'num', 'numa', 'e', 'ou', 'que', 'qual', 'quais', 'quem',
  'como', 'quando', 'onde', 'por', 'porque', 'pq', 'para', 'pra', 'pro', 'pela', 'pelo', 'com', 'sem', 'sobre', 'ate', 'entre', 'desde', 'mais', 'menos', 'muito', 'pouco',
  'todo', 'toda', 'todos', 'todas', 'cada', 'mesmo', 'tambem', 'so', 'ja', 'ainda', 'nao', 'sim', 'mas', 'entao', 'agora', 'aqui', 'isso', 'isto', 'este', 'esta', 'estes',
  'esse', 'essa', 'esses', 'desse', 'dessa', 'nesse', 'nessa', 'deste', 'desta', 'neste', 'nesta', 'aquele', 'ele', 'ela', 'eles', 'elas', 'dele', 'dela', 'deles', 'delas',
  'eu', 'me', 'meu', 'minha', 'meus', 'minhas', 'seu', 'sua', 'voce', 'vc', 'nossa', 'nosso', 'ser', 'sao', 'foi', 'foram', 'era', 'estao', 'esta', 'ta', 'tao', 'estou',
  'tem', 'temos', 'tenho', 'teve', 'tiveram', 'ter', 'ha', 'houve', 'existe', 'existem', 'fica', 'ficou', 'ficaram', 'vai', 'vao', 'vou', 'vamos', 'deu', 'dar', 'da',
  'ver', 'veja', 'quero', 'queria', 'preciso', 'precisa', 'pode', 'posso', 'consegue', 'sabe', 'faz', 'faco', 'fazer', 'feito', 'feita', 'gera', 'gerar', 'gere', 'manda', 'mandar',
  'mandado', 'embora', 'abre', 'abrir', 'mostra', 'mostre', 'mostrar', 'lista', 'liste', 'listar', 'diz', 'diga', 'fala', 'explica', 'explique', 'saber', 'conferir', 'confere',
  'certo', 'certa', 'errado', 'errada', 'erro', 'erros', 'valor', 'valores', 'total', 'totais', 'mes', 'meses', 'ano', 'dia', 'dias', 'hoje', 'ontem', 'passado', 'passada',
  'atual', 'anterior', 'ultimo', 'ultima', 'proximo', 'proxima', 'empresa', 'base', 'dados', 'arquivo', 'arquivos', 'xml', 'xmls', 'importar', 'importei', 'falta',
  'faltam', 'faltando', 'codigo', 'nome', 'cpf', 'matricula', 'pago', 'paga', 'pagar', 'pagou', 'pagas', 'pagos', 'receber', 'ganha', 'ganham', 'ganho', 'recebe', 'custo',
  'custou', 'gasto', 'gastei', 'oi', 'ola', 'bom', 'boa', 'tarde', 'noite', 'obrigado', 'obrigada', 'valeu', 'favor', 'tudo', 'bem', 'ajuda', 'coisa', 'algo', 'alguem',
  'algum', 'alguma', 'nenhum', 'nenhuma', 'outro', 'outra', 'novo', 'nova', 'governo', 'esocial', 'portal', 'sistema', 'envio', 'enviar', 'retificar', 'excluir',
  'bate', 'batendo', 'sai', 'saiu', 'entrou', 'sairam', 'entraram', 'aconteceu', 'estranho', 'resolver', 'corrigir', 'arrumar', 'serve', 'significa', 'quer', 'dizer',
  'saude', 'raio', 'nota', 'prova', 'real', 'inss', 'fgts', 'irrf', 'darf', 'dctfweb', 'gfd', 'recibo', 'recibos', 'excel', 'pdf', 'whatsapp', 'email', 'contador',
  'diferente', 'diferentes', 'aumentou', 'diminuiu', 'subiu', 'caiu', 'julgar', 'paguei', 'igual', 'conta', 'contra', 'cheque', 'holerites', 'decimo', 'terceiro', 'metade', 'soma', 'media', 'salarios', 'cargo', 'mundo', 'gente', 'pessoal',
]);

const VOCAB = new Set([...DOMINIO, ...COMUNS, ...MESES_CURTOS]);

export const ehPalavraConhecida = (t: string) => VOCAB.has(t);

/** Distância de Damerau (inclui troca de letras vizinhas), limitada a `max`. */
export function distancia(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let ant2: number[] = [];
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(ant[j] + 1, atual[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, ant2[j - 2] + 1);
      atual.push(v);
    }
    ant2 = ant;
    ant = atual;
  }
  return ant[b.length];
}

/** Corrige palavras desconhecidas para o termo do domínio mais próximo, se houver um só. */
export function corrigir(texto: string, protegidas: ReadonlySet<string> = new Set()): string {
  return texto
    .split(' ')
    .map((p) => {
      if (p.length < 4 || !/^[a-z]+$/.test(p) || VOCAB.has(p) || protegidas.has(p)) return p;
      const max = p.length >= 8 ? 2 : 1;
      let melhor = max + 1;
      let escolha: string[] = [];
      for (const v of DOMINIO) {
        const d = distancia(p, v, max);
        if (d < melhor) [melhor, escolha] = [d, [v]];
        else if (d === melhor && !escolha.includes(v)) escolha.push(v);
      }
      // empate entre singular e plural não muda o sentido
      return melhor <= max && escolha.every((e) => e.startsWith(escolha[0].slice(0, 4))) ? escolha[0] : p;
    })
    .join(' ');
}

const SINONIMOS: Array<[RegExp, string]> = [
  [/\b(mand(ad[oa]s?|ou|aram|amos) embora|demitid[oa]s?|demitiu|demitimos|demissao|demissoes|dispensad[oa]s?|quem saiu|desligad[oa]s?|desligamentos?|desligou|sairam|saiu da empresa)\b/g, 'desligamento'],
  [/\b(admitid[oa]s?|admissao|admissoes|admitiu|contratad[oa]s?|contratou|contratacao|contratacoes|entraram|entrou na empresa|quem entrou|foi registrad[oa]s?|registrei)\b/g, 'admissao'],
  [/\b(afastad[oa]s?|afastamentos?|licenca|atestados?)\b/g, 'afastamento'],
  [/\b(holerites?|contra[ -]?cheques?|demonstrativos?|olerite|recibos? de (pagamento|salario))\b|\brecibos?\b(?! de entrega)/g, 'demonstrativo'],
  [/\b(decimo[ -]terceiro( salario)?|13o( salario)?|13 salario|decimo)\b/g, '13salario'],
  [/\b(consignad[oa]s?|emprestimos?)\b/g, 'consignado'],
  [/\b(imposto de renda|irpf)\b/g, 'irrf'],
  [/\b(previdencia social|previdencia)\b/g, 'inss'],
  [/\bfundo de garantia\b/g, 'fgts'],
  [/\b(encargos|impostos|tributos)\b/g, 'encargos'],
  // jeitos de falar de desconto, pagamento que não entrou, governo e gente que chegou
  [/\b(abateu|abateram|abatido|abatimentos?|retiveram|reteve|descontaram|descontou)\b/g, 'desconto'],
  [/\bnao (caiu|entrou na conta)\b/g, 'nao foi pago'],
  [/\breceita( federal)?\b/g, 'governo'],
  [/\b((funcionari[oa]|trabalhador|empregad[oa])(es|s)? nov[oa]s?|nov[oa]s? (funcionari[oa]|trabalhador|empregad[oa])(es|s)?)\b/g, 'admissao'],
  [/\b(gente|pessoa|pessoas|pessoal|alguem) nov[oa]s?\b/g, 'admissao'],
  [/\b(funcionari[oa]s?|empregad[oa]s?|colaborador(es|a|as)?)\b/g, 'trabalhador'],
  [/\bpq\b/g, 'por que'],
  [/\bqto\b/g, 'quanto'],
  [/\bqdo\b/g, 'quando'],
  [/\b(ta|tah)\b/g, 'esta'],
];

export function canonizar(texto: string): string {
  return SINONIMOS.reduce((t, [re, novo]) => t.replace(re, novo), texto);
}
