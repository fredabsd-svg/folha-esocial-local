// Regra do eSocial Download para datas de entrega. Trabalhar em dias inteiros
// evita depender do fuso da máquina ou da conversão de AAAA-MM-DD para hora local.
const DIA = 86_400_000;
const diaBrasilia = (agora: number) => Math.floor((agora - 3 * 3_600_000) / DIA);
const iso = (dia: number) => new Date(dia * DIA).toISOString().slice(0, 10);

export function limiteEntrega(agora = Date.now()) {
  return iso(diaBrasilia(agora) - 2);
}

export function erroPeriodoPortal(inicio: string, fim: string, agora = Date.now()) {
  const data = (s: string) => {
    const n = Date.parse(s + 'T00:00:00Z') / DIA;
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(n) && iso(n) === s ? n : NaN;
  };
  const de = data(inicio),
    ate = data(fim);
  if (!Number.isFinite(de) || !Number.isFinite(ate)) return 'Informe as duas datas de entrega válidas.';
  if (de > ate) return 'A data inicial não pode ser posterior à data final.';
  if (ate - de >= 185) return 'Escolha até 185 dias, contando o início e o fim.';
  if (fim > limiteEntrega(agora))
    return 'A última data de entrega permitida é ' + limiteEntrega(agora).split('-').reverse().join('/') + '.';
  return '';
}

export function ultimasEntregas(dias: number, agora = Date.now()) {
  return { inicio: iso(diaBrasilia(agora) - 2 - dias + 1), fim: limiteEntrega(agora) };
}
