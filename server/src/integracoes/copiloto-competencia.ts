/**
 * O modelo (e a pessoa) escreve a competência de várias formas: "08/2026",
 * "agosto de 2026", "ago/26", "202608". O banco só entende AAAA-MM ou AAAA.
 */
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const NOMES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const anoCheio = (a: string) => (a.length === 2 ? `20${a}` : a);
const montar = (ano: string, mes: number) => `${anoCheio(ano)}-${String(mes).padStart(2, '0')}`;
const mesDe = (palavra: string) => {
  const i = MESES.indexOf(palavra.slice(0, 3));
  return i >= 0 && NOMES[i]!.startsWith(palavra) ? i + 1 : 0;
};

/**
 * Devolve AAAA-MM, AAAA (13º) ou o texto original quando não der para entender,
 * para que a validação seguinte explique o erro. Só o nome do mês, sem ano, vale
 * para a competência mais recente daquele mês entre as disponíveis.
 */
export function normalizarCompetencia(texto: string, disponiveis: string[] = []): string {
  const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\.$/, '');
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})[-/.](\d{1,2})(?:[-/]\d{1,2})?$/.exec(t)) && +m[2]! >= 1 && +m[2]! <= 12) return montar(m[1]!, +m[2]!);
  if ((m = /^(\d{4})(0[1-9]|1[0-2])$/.exec(t))) return montar(m[1]!, +m[2]!);
  if ((m = /^(\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t)) && +m[1]! >= 1 && +m[1]! <= 12) return montar(m[2]!, +m[1]!);
  if ((m = /^(?:13o?|13º|decimo terceiro)(?: salario)?(?: de| do ano de|[-/ ])? ?(\d{4})$/.exec(t))) return m[1]!;
  if ((m = /^([a-z]+)\.?(?: de | |[-/])?(\d{4}|\d{2})?$/.exec(t))) {
    const mes = mesDe(m[1]!);
    if (mes && m[2]) return montar(m[2], mes);
    if (mes) {
      const achada = [...disponiveis].sort().reverse().find((c) => c.endsWith(`-${String(mes).padStart(2, '0')}`));
      if (achada) return achada;
    }
  }
  return texto.trim();
}
