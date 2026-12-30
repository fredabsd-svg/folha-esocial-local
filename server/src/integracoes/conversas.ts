import { randomUUID } from 'node:crypto';
import type { DB } from '../db/armazenamento.js';
import type { VerificacaoResposta } from './ferramentas-base.js';

export type EscopoChat = { empresa: string; competencia: string };
type Mensagem = {
  id: string; role: 'user' | 'assistant'; content: string; criadoEm: string;
  modelo?: string; provedor?: string; mascaradoPii?: boolean;
  ferramentasUsadas?: {nome: string; resumo: string}[];
  acoesSugeridas?: {rotulo: string; rota: string}[];
  verificacao?: VerificacaoResposta;
  sugestoes?: string[];
};
export type Conversa = { id: string; titulo: string; revisao: number; mensagens: Mensagem[] };

const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

type Linha = { id: string; titulo: string; revisao: number; atualizada: string; historico: string };
export type ResumoConversa = Omit<Linha, 'historico'> & { trecho?: string };

/** Sem busca devolve tudo; com busca, procura no título e no texto das mensagens (sem diferenciar acentos). */
export function listarConversas(db: DB, e: EscopoChat, busca = ''): ResumoConversa[] {
  const alvo = semAcento(busca.trim());
  const linhas = db.prepare(`SELECT id,titulo,revisao,atualizada${alvo ? ',historico' : ''} FROM conversas_dp
    WHERE empresa=? AND competencia=? ORDER BY atualizada DESC,rowid DESC`).all(e.empresa,e.competencia) as Linha[];
  if (!alvo) return linhas;
  return linhas.flatMap(({ historico, ...resumo }): ResumoConversa[] => {
    for (const m of JSON.parse(historico) as Mensagem[]) {
      const texto = m.content.replace(/\s+/g, ' ');
      // NFC + remoção de acentos preserva o tamanho do português, então a posição vale no texto original.
      const i = semAcento(texto.normalize('NFC')).indexOf(alvo);
      if (i < 0) continue;
      const ini = Math.max(0, i - 30);
      return [{ ...resumo, trecho: (ini ? '…' : '') + texto.normalize('NFC').slice(ini, i + alvo.length + 50).trim() }];
    }
    return semAcento(resumo.titulo).includes(alvo) ? [resumo] : [];
  });
}

/** Não muda a revisão: renomear durante uma resposta em andamento não pode fazê-la ser descartada. */
export function renomearConversa(db: DB, e: EscopoChat, id: string, revisao: number, titulo: string) {
  return db.prepare('UPDATE conversas_dp SET titulo=? WHERE empresa=? AND competencia=? AND id=? AND revisao=?')
    .run(titulo,e.empresa,e.competencia,id,revisao).changes === 1;
}

const SUGESTOES_POR_FERRAMENTA: Record<string, string[]> = {
  consultar_folha_competencia: ['Por que a folha não fecha?', 'O que mudou em relação ao mês anterior?', 'Quais guias vencem?'],
  listar_pendencias_divergencias: ['Quais trabalhadores têm divergência?', 'Quais eventos faltam importar?'],
  comparar_competencias: ['Quem foi admitido ou desligado?', 'Há algo fora do padrão nesta folha?'],
  consultar_trabalhador: ['Mostre o resumo da folha', 'Há divergências nesta competência?'],
  consultar_espelho_guias: ['Os valores das guias conferem com o eSocial?', 'Mostre o resumo da folha'],
  auditar_rubricas_s1010: ['Quais rubricas estão sem cadastro?', 'Há divergências de INSS ou FGTS?'],
  diagnostico_local: ['Mostre o resumo da folha', 'Há divergências nesta competência?'],
  gerar_previa_relatorio: ['Há divergências nesta competência?', 'O que mudou em relação ao mês anterior?'],
};

/** Próximas perguntas quando o motor não propõe nenhuma; nunca repete a que acabou de ser feita. */
export function sugerirPerguntas(ferramentas: { nome: string }[], pergunta: string): string[] {
  const atual = semAcento(pergunta);
  const candidatas = [
    ...ferramentas.flatMap((f) => SUGESTOES_POR_FERRAMENTA[f.nome] ?? []),
    'Mostre o resumo da folha', 'Há divergências nesta competência?',
  ];
  return [...new Set(candidatas)].filter((s) => semAcento(s) !== atual).slice(0, 3);
}

export function abrirConversa(db: DB, e: EscopoChat, id: string): Conversa | undefined {
  const row = db.prepare('SELECT id,titulo,revisao,historico FROM conversas_dp WHERE empresa=? AND competencia=? AND id=?')
    .get(e.empresa,e.competencia,id) as {id:string; titulo:string; revisao:number; historico:string} | undefined;
  if (row) return {id:row.id, titulo:row.titulo, revisao:row.revisao, mensagens:JSON.parse(row.historico)};
}
export function excluirConversa(db: DB, e: EscopoChat, id:string, revisao:number) {
  return db.prepare('DELETE FROM conversas_dp WHERE empresa=? AND competencia=? AND id=? AND revisao=?')
    .run(e.empresa,e.competencia,id,revisao).changes === 1;
}

// Um turno só é gravado com resposta completa. Uma aba antiga não pode substituir ou ressuscitar a conversa.
export function gravarTurno(db: DB, e: EscopoChat, anterior: Conversa | undefined, pergunta:string,
  resposta: Omit<Mensagem,'id'|'role'|'criadoEm'>): Conversa | undefined {
  const instante = new Date().toISOString();
  const id = anterior?.id ?? randomUUID();
  let titulo = anterior?.titulo ?? pergunta.replace(/\s+/g,' ').slice(0,80);
  const revisao = (anterior?.revisao ?? 0) + 1;
  const mensagens: Mensagem[] = [
    ...(anterior?.mensagens ?? []),
    { id:randomUUID(), role:'user', content:pergunta, criadoEm:instante },
    { ...resposta, id:randomUUID(), role:'assistant', criadoEm:instante },
  ];
  const json = JSON.stringify(mensagens);
  if (anterior) {
    const res = db.prepare(`UPDATE conversas_dp SET revisao=?,historico=?,atualizada=?
       WHERE empresa=? AND competencia=? AND id=? AND revisao=?`)
      .run(revisao,json,instante,e.empresa,e.competencia,id,anterior.revisao);
    if (!res.changes) return;
    // O título pode ter sido renomeado enquanto a resposta era gerada.
    titulo = (db.prepare('SELECT titulo FROM conversas_dp WHERE id=?').get(id) as {titulo:string}).titulo;
  } else {
    db.prepare('INSERT INTO conversas_dp(id,empresa,competencia,titulo,revisao,historico,atualizada) VALUES(?,?,?,?,?,?,?)')
      .run(id,e.empresa,e.competencia,titulo,revisao,json,instante);
  }
  return { id,titulo,revisao,mensagens };
}
