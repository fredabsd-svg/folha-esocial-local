import { converterNumeroBr, cpf as fmtCpf } from '../formato';

/**
 * Valor digitado em campo numérico. "2.500" é dois mil e quinhentos para quem
 * escreve em português, por isso o ponto agrupando três dígitos é milhar.
 */
export function lerValorBr(texto: string): number | null {
  const t = texto.trim().replace(/^R\$\s*/i, '');
  return converterNumeroBr(/^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
}

export const rotuloTrabalhador = (nome: string | null | undefined, cpf: string) => (nome ? `${nome} · ${fmtCpf(cpf)}` : fmtCpf(cpf));
