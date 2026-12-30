import type { ModuloFerramentas } from './ferramentas-base.js';

export const moduloAnaliseFolha: ModuloFerramentas = {
  definicoes: [],
  executar(nome) {
    throw new Error(`Ferramenta desconhecida: ${nome}`);
  },
};
