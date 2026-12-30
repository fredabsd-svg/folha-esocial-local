import { randomUUID } from 'node:crypto';
import type { DB } from '../db/armazenamento.js';

export type EscopoChat = { empresa: string; competencia: string };
type Mensagem = {
  id: string; role: 'user' | 'assistant'; content: string; criadoEm: string;
  modelo?: string; provedor?: string; mascaradoPii?: boolean;
  ferramentasUsadas?: {nome: string; resumo: string}[];
  acoesSugeridas?: {rotulo: string; rota: string}[];
};
export type Conversa = { id: string; titulo: string; revisao: number; mensagens: Mensagem[] };

export function listarConversas(db: DB, e: EscopoChat) {
  return db.prepare(`SELECT id,titulo,revisao,atualizada FROM conversas_dp
    WHERE empresa=? AND competencia=? ORDER BY atualizada DESC,rowid DESC`).all(e.empresa,e.competencia);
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
  const titulo = anterior?.titulo ?? pergunta.replace(/\s+/g,' ').slice(0,80);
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
  } else {
    db.prepare('INSERT INTO conversas_dp(id,empresa,competencia,titulo,revisao,historico,atualizada) VALUES(?,?,?,?,?,?,?)')
      .run(id,e.empresa,e.competencia,titulo,revisao,json,instante);
  }
  return { id,titulo,revisao,mensagens };
}
