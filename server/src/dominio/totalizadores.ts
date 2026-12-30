import { cent, somar } from '../calculo/regras.js';
import { desc, txt } from '../xml/arvore.js';
import type { EvCarregado } from './dados.js';
import { fgtsCompensatorio } from './folha.js';

export function somarS5002Periodo(evs: EvCarregado[]): number {
  let totalCent = 0;
  for (const ev of evs) {
    for (const tot of desc(ev.raiz, 'totApurMen')) {
      const vMen = txt(tot, 'vlrCRMen');
      if (vMen !== undefined) totalCent += cent(Number(vMen));
      const v13 = txt(tot, 'vlrCR13Men');
      if (v13 !== undefined) totalCent += cent(Number(v13));
    }
    for (const totDia of desc(ev.raiz, 'totApurDia')) {
      const vDia = txt(totDia, 'vlrCRDia');
      if (vDia !== undefined) totalCent += cent(Number(vDia));
    }
  }
  return totalCent / 100;
}

// A mesma competência não pode somar o espelho de depósitos com sua base.
export function consolidarFgts5013(evs: EvCarregado[]) {
  const bases: number[] = [];
  const valores: number[] = [];
  for (const ev of evs) {
    const principal: number[] = [];
    const alternativo: number[] = [];
    for (const grupo of desc(ev.raiz, 'infoBaseFGTS')) {
      for (const item of [...desc(grupo, 'basePerApur'), ...desc(grupo, 'basePerAntE')]) {
        if (fgtsCompensatorio(txt(item, 'tpValorE') ?? txt(item, 'tpValor'))) continue;
        const base = txt(item, 'baseFGTSE') ?? txt(item, 'baseFGTS') ?? txt(item, 'remFGTS');
        const valor = txt(item, 'vrFGTSE') ?? txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
        if (base != null && Number.isFinite(+base)) bases.push(+base);
        if (valor != null && Number.isFinite(+valor)) principal.push(+valor);
      }
    }
    for (const item of desc(ev.raiz, 'dpsPerApur')) {
      if (fgtsCompensatorio(txt(item, 'tpDps') ?? txt(item, 'tpValor'))) continue;
      const valor = txt(item, 'vrFGTS') ?? txt(item, 'dpsFGTS');
      if (valor != null && Number.isFinite(+valor)) alternativo.push(+valor);
    }
    valores.push(...(principal.length ? principal : alternativo));
  }
  return { presente: evs.length > 0, base: somar(bases), deposito: valores.length ? somar(valores) : null };
}
