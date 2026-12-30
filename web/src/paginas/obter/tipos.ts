// Formatos das respostas e textos comuns da busca pelo portal.
export interface ConsultaWeb {
  id: string;
  solicitacaoId: number;
  empresa: string;
  inicio: string;
  fim: string;
  ativo: boolean;
  fase: string;
  mensagem: string;
  importacaoId?: number;
  iniciadoEm?: string;
  faseDesde?: string;
  terminadoEm?: string;
  faseFalha?: string;
  jaAguardou?: boolean;
  diagnostico?: string;
}
export interface BlocoFila {
  inicio: string;
  fim: string;
  estado: 'pendente' | 'executando' | 'concluido' | 'erro' | 'interrompido' | 'pulado';
  importacaoId?: number;
  mensagem?: string;
}
export interface Fila {
  id: string;
  empresa: string;
  blocos: BlocoFila[];
}
export interface Andamento {
  consulta: ConsultaWeb | null;
  fila?: Fila;
  filaAtiva?: boolean;
}
export interface Portal {
  urlLogin: string;
  urlDocumentacao: string;
  orientacoes: { fonte: string; itens: string[] };
}
export interface Solicitacao {
  id: number;
  importacao_id: number | null;
  emp_chave: string;
  documento_confirmado: string;
  perfil: string;
  tipo_solicitacao: string;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  cpf_trabalhador: string | null;
  status: string;
  confirmado_em: string;
  diagnostico?: string;
}

export const PERFIS = [
  'Titular (o próprio empregador)',
  'Responsável legal da empresa',
  'Procurador (verificar se a procuração permite o Download)',
];
export const TIPOS = [
  'Todos os eventos entregues no período',
  'Eventos de um trabalhador',
  'Eventos enviados pela aplicação web',
  'Tabela de estabelecimentos/obras/unidades',
  'Tabela de rubricas',
  'Tabela de lotações tributárias',
  'Tabela de processos',
];
export const STATUS: Record<string, string> = {
  aguardando_portal: 'Aguardando pedido no portal',
  a_confirmar: 'Envio a confirmar',
  solicitado: 'Pedido feito no portal',
  disponivel: 'Disponível para baixar',
  baixado: 'Baixado',
  importado: 'Importado',
  expirado: 'Expirado no portal',
  cancelado: 'Cancelado',
};

export function mapearPerfilSalvo(perfilSalvo?: string | null): string {
  if (!perfilSalvo) return '';
  const norm = perfilSalvo.trim().toLowerCase();
  const direto = PERFIS.find((p) => p.toLowerCase() === norm || p.toLowerCase().startsWith(norm));
  if (direto) return direto;
  if (norm.includes('titular')) return PERFIS[0];
  if (norm.includes('respons')) return PERFIS[1];
  if (norm.includes('procurador')) return PERFIS[2];
  return '';
}

export const podeRetomar = (s: Solicitacao) =>
  s.tipo_solicitacao === TIPOS[0] &&
  !!s.periodo_inicio &&
  !!s.periodo_fim &&
  !['importado', 'cancelado', 'expirado'].includes(s.status);

/** Sem pedido enviado não há o que retomar: é uma nova tentativa, que pode enviar. */
export const nadaEnviado = (s: Solicitacao) => s.status === 'aguardando_portal';
