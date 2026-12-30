import { api } from '../../api';

export type AbaAutomacao = 'guias' | 'radar' | 'empresa-nova' | 'conectores';

/** Aceita os nomes antigos das rotas para não quebrar atalhos já salvos. */
export function normalizarAba(raw?: string): AbaAutomacao {
  const s = (raw ?? '').toLowerCase();
  if (s === 'radar' || s === 'briefing') return 'radar';
  if (s === 'empresa-nova') return 'empresa-nova';
  if (s === 'conectores' || s === 'serpro' || s === 'watcher' || s === 'dataprev') return 'conectores';
  return 'guias';
}

export interface RadarItem {
  id: number;
  emp_chave: string;
  empresa_nome?: string | null;
  tipo: string;
  severidade: string;
  titulo: string;
  detalhe: string;
  competencia?: string | null;
  cpf?: string | null;
  prazo_em?: string | null;
  rota_acao?: string | null;
  status: string;
  criado_em: string;
}

export interface RadarFeedResp {
  totalNovos: number;
  criticos: number;
  prazos: number;
  itens: RadarItem[];
}

/** Data de hoje em Brasília (AAAA-MM-DD), a mesma referência do servidor. */
export const hojeIso = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);

export const diasAte = (iso: string) =>
  Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${hojeIso()}T00:00:00Z`)) / 86_400_000);

export function textoPrazo(iso: string): string {
  const d = diasAte(iso);
  if (d === 0) return 'vence hoje';
  if (d === 1) return 'vence amanhã';
  if (d > 1) return `vence em ${d} dias`;
  return d === -1 ? 'venceu ontem' : `venceu há ${-d} dias`;
}

export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.className = 'sr-only';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export async function patchJson(url: string, corpo: unknown): Promise<void> {
  const r = await fetch(url, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'X-Folha-Local': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { erro?: string } | null;
    throw new Error(j?.erro ?? `Erro ${r.status}`);
  }
}

export const contarAvisos = () => api.get<RadarFeedResp>('/api/radar/feed?status=novo').then((d) => d.totalNovos ?? 0);
