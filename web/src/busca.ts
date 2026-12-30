/** Busca da paleta: sem acento, sem diferença de caixa, com número comparado só pelos dígitos. */
export interface Buscavel {
  grupo: string;
  titulo: string;
  busca: string;
}

export const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Formas como o escritório escreve uma competência: 2026-08, 08/2026, 8/2026, agosto. */
export function termosCompetencia(c: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(c);
  if (!m) return `${c} 13 decimo terceiro`;
  const mes = Number(m[2]);
  return `${c} ${m[2]}/${m[1]} ${mes}/${m[1]} ${MESES[mes - 1] ?? ''} ${m[1]}`;
}

function pontos(item: Buscavel, termos: string[]): number | null {
  const titulo = semAcento(item.titulo);
  const alvo = `${titulo} ${semAcento(item.busca)}`;
  const digitos = alvo.replace(/[.\-/]/g, '');
  let total = 0;
  for (const t of termos) {
    if (titulo.startsWith(t)) continue;
    if (titulo.includes(` ${t}`)) total += 1;
    else if (titulo.includes(t)) total += 2;
    else if (alvo.includes(t)) total += 3;
    else if (/^[\d.\-/]{4,}$/.test(t) && digitos.includes(t.replace(/[.\-/]/g, ''))) total += 4;
    else return null;
  }
  return total;
}

/** Filtra e ordena pela relevância, mantendo juntos os itens do mesmo grupo. */
export function ordenarPorRelevancia<T extends Buscavel>(itens: T[], consulta: string, limite: number): T[] {
  const termos = semAcento(consulta).split(/\s+/).filter(Boolean);
  if (!termos.length) return itens.slice(0, limite);
  const achados = itens
    .flatMap((item, ordem) => {
      const p = pontos(item, termos);
      return p === null ? [] : [{ item, p, ordem }];
    })
    .sort((a, b) => a.p - b.p || a.ordem - b.ordem)
    .slice(0, limite);
  const grupos = [...new Set(achados.map((a) => a.item.grupo))];
  return grupos.flatMap((g) => achados.filter((a) => a.item.grupo === g).map((a) => a.item));
}
