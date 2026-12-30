import type { ModuloFerramentas } from './ferramentas-base.js';

export interface FonteVerbete {
  titulo: string;
  url: string;
}

export interface VerbeteEsocial {
  id: string;
  categoria: 'evento' | 'rejeicao' | 'prazo' | 'incidencia' | 'rubrica' | 'calculo' | 'processo';
  titulo: string;
  resumo: string;
  detalhes: string[];
  comoAgir?: string[];
  fontes: FonteVerbete[];
  palavras: string[];
}

export function buscarConhecimento(_consulta: string, _limite = 5): Array<VerbeteEsocial & { pontuacao: number }> {
  return [];
}

export const moduloConhecimento: ModuloFerramentas = {
  definicoes: [],
  executar(nome) {
    throw new Error(`Ferramenta desconhecida: ${nome}`);
  },
};
