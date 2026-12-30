// Regra do eSocial Download para datas de entrega. Trabalhar em dias inteiros
// evita depender do fuso da máquina ou da conversão de AAAA-MM-DD para hora local.
const DIA = 86_400_000;
const diaBrasilia = (agora: number) => Math.floor((agora - 3 * 3_600_000) / DIA);
const iso = (dia: number) => new Date(dia * DIA).toISOString().slice(0, 10);

export function limiteEntrega(agora = Date.now()) {
  return iso(diaBrasilia(agora) - 2);
}

// Limites do próprio sistema: o intervalo por pedido segue o portal; a quantidade
// de blocos por lista mantém o uso pontual do serviço de Download.
export const DIAS_POR_PEDIDO = 185;
export const MAX_BLOCOS = 6;

const numeroDoDia = (s: string) => {
  const n = Date.parse(s + 'T00:00:00Z') / DIA;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(n) && iso(n) === s ? n : NaN;
};

export const diasNoPeriodo = (inicio: string, fim: string) => numeroDoDia(fim) - numeroDoDia(inicio) + 1;

export function erroPeriodoPortal(inicio: string, fim: string, agora = Date.now()) {
  const de = numeroDoDia(inicio),
    ate = numeroDoDia(fim);
  if (!Number.isFinite(de) || !Number.isFinite(ate)) return 'Informe as duas datas de entrega válidas.';
  if (de > ate) return 'A data inicial não pode ser posterior à data final.';
  if (ate - de >= DIAS_POR_PEDIDO) return 'Escolha até 185 dias, contando o início e o fim.';
  if (fim > limiteEntrega(agora))
    return 'A última data de entrega permitida é ' + limiteEntrega(agora).split('-').reverse().join('/') + '.';
  return '';
}

export function ultimasEntregas(dias: number, agora = Date.now()) {
  return { inicio: iso(diaBrasilia(agora) - 2 - dias + 1), fim: limiteEntrega(agora) };
}

export type Bloco = { inicio: string; fim: string };

/** Blocos consecutivos, sem sobreposição nem buraco, do mais antigo ao mais novo. */
export function dividirPeriodo(inicio: string, fim: string): Bloco[] {
  const de = numeroDoDia(inicio),
    ate = numeroDoDia(fim);
  const blocos: Bloco[] = [];
  if (!Number.isFinite(de) || !Number.isFinite(ate)) return blocos;
  for (let d = de; d <= ate; d += DIAS_POR_PEDIDO)
    blocos.push({ inicio: iso(d), fim: iso(Math.min(ate, d + DIAS_POR_PEDIDO - 1)) });
  return blocos;
}

/** Como erroPeriodoPortal, mas aceita intervalos longos que cabem em uma lista de blocos. */
export function erroPeriodoLongo(inicio: string, fim: string, agora = Date.now()) {
  const de = numeroDoDia(inicio),
    ate = numeroDoDia(fim);
  if (!Number.isFinite(de) || !Number.isFinite(ate) || de > ate || fim > limiteEntrega(agora)) {
    // Para esses casos o texto é o mesmo de um pedido só (o último bloco carrega o fim).
    const ultimo = dividirPeriodo(inicio, fim).at(-1);
    return erroPeriodoPortal(ultimo?.inicio ?? inicio, fim, agora);
  }
  if (diasNoPeriodo(inicio, fim) > MAX_BLOCOS * DIAS_POR_PEDIDO)
    return `O intervalo pede mais de ${MAX_BLOCOS} blocos de ${DIAS_POR_PEDIDO} dias. Busque em partes menores.`;
  return '';
}

/** 'limite' leva o fim até a data máxima aceita hoje. */
export type Folga = number | 'limite';

/**
 * O portal filtra pela data de ENTREGA, e a folha de um mês costuma ser entregue
 * depois dele. A sugestão começa no dia 1º da competência inicial e vai até o
 * último dia do mês seguinte à final, mais a folga escolhida. Não é prazo legal:
 * é só uma janela de busca, que o usuário confere antes de confirmar.
 */
export function janelaCompetencia(de: string, ate: string, folga: Folga = 0, agora = Date.now()) {
  const vazio = { inicio: '', fim: '', fimDesejado: '', cortado: false, erro: '' };
  const valida = (c: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(c);
  if (!valida(de) || !valida(ate)) return { ...vazio, erro: 'Informe a competência inicial e a final.' };
  if (de > ate) return { ...vazio, erro: 'A competência inicial não pode ser posterior à final.' };
  const inicio = de + '-01';
  const limite = limiteEntrega(agora);
  if (inicio > limite) return { ...vazio, erro: 'Essa competência ainda não tem datas de entrega disponíveis para busca.' };
  const [ano, mes] = ate.split('-').map(Number);
  // Dia zero do mês +2 é o último dia do mês seguinte à competência.
  const fimDoMesSeguinte = Date.UTC(ano, mes + 1, 0) / DIA;
  const fimDesejado = folga === 'limite' ? limite : iso(fimDoMesSeguinte + folga);
  const cortado = fimDesejado > limite;
  return { inicio, fim: cortado ? limite : fimDesejado, fimDesejado, cortado, erro: '' };
}
