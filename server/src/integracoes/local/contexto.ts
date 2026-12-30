/** Dados de uma consulta, carregados sob demanda e reaproveitados entre as respostas. */
import { calcularEspelhoGuias, type EspelhoGuias } from '../../dominio/guias.js';
import { montarFolha, type TrabalhadorFolha } from '../../dominio/folha.js';
import { Dados } from '../../dominio/dados.js';
import { rubrica, versoesTabela } from '../../dominio/cadastros.js';
import type { Tabelas } from '../../calculo/tabelas.js';
import type { Armazenamento } from '../../db/armazenamento.js';
import { listarTrabalhadores } from '../../servicos/consultas.js';
import { desc, txt, um } from '../../xml/arvore.js';

export interface Pessoa {
  cpf: string;
  nome: string | null;
  matricula: string | null;
}

export interface Rubrica {
  codigo: string;
  descricao: string | null;
}

export const indDe = (comp: string) => (comp.length === 4 ? '2' : '1');
export const compBr = (c: string) => (c.length === 4 ? `13º de ${c}` : `${c.slice(5)}/${c.slice(0, 4)}`);

export class Contexto {
  readonly d: Dados;
  /** Competências com dados, da mais recente para a mais antiga. */
  readonly competencias: string[];
  private folhas = new Map<string, TrabalhadorFolha[]>();
  private espelhos = new Map<string, EspelhoGuias>();
  private listaPessoas?: Pessoa[];
  private listaRubricas?: Rubrica[];

  constructor(
    readonly arm: Armazenamento,
    readonly empresa: string,
    readonly tab: Tabelas,
    /** Competência selecionada na tela. */
    readonly ativa: string | undefined,
    /** AAAA-MM-DD no horário de Brasília. */
    readonly hoje: string,
  ) {
    this.d = new Dados(arm.db, empresa);
    this.competencias = this.d
      .competencias()
      .filter((c) => /^\d{4}(-\d{2})?$/.test(c))
      .sort((a, b) => b.localeCompare(a));
  }

  folha(comp: string): TrabalhadorFolha[] {
    let f = this.folhas.get(comp);
    if (!f) this.folhas.set(comp, (f = montarFolha(this.d, this.tab, comp, indDe(comp))));
    return f;
  }

  guias(comp: string): EspelhoGuias {
    let e = this.espelhos.get(comp);
    if (!e) this.espelhos.set(comp, (e = calcularEspelhoGuias(this.arm, this.empresa, comp, this.tab)));
    return e;
  }

  /** S-1299 ou S-1298 mais recente da competência. */
  fechamento(comp: string): 'fechada' | 'reaberta' | 'sem S-1299' {
    const ind = indDe(comp);
    const ult = [...this.d.doPeriodo('S-1299', comp, ind), ...this.d.doPeriodo('S-1298', comp, ind)]
      .sort((a, b) => a.ordem.localeCompare(b.ordem))
      .pop();
    return !ult ? 'sem S-1299' : ult.tipo === 'S-1299' ? 'fechada' : 'reaberta';
  }

  pessoas(): Pessoa[] {
    return (this.listaPessoas ??= listarTrabalhadores(this.arm.db, this.tab, this.empresa).map((t) => ({
      cpf: t.cpf,
      nome: typeof t.nome.v === 'string' ? t.nome.v : null,
      matricula: t.matricula,
    })));
  }

  rubricas(): Rubrica[] {
    if (this.listaRubricas) return this.listaRubricas;
    const mapa = new Map<string, string | null>();
    for (const [chave, versoes] of versoesTabela(this.d, 'S-1010')) {
      if (!versoes.length) continue;
      const recente = [...versoes].sort((a, b) => b.ini.localeCompare(a.ini))[0];
      mapa.set(chave.split('|')[0], txt(um(recente.dados, 'dadosRubrica'), 'dscRubr') ?? null);
    }
    for (const tipo of ['S-1200', 'S-2299', 'S-2399']) {
      for (const ev of this.d.todos(tipo)) {
        for (const it of [...desc(ev.raiz, 'itensRemun'), ...desc(ev.raiz, 'detVerbas')]) {
          const cod = txt(it, 'codRubr');
          if (!cod || mapa.has(cod)) continue;
          const r = rubrica(this.d, cod, txt(it, 'ideTabRubr') ?? '', ev.perApur ?? (ev.dataRef ?? '').slice(0, 7));
          mapa.set(cod, typeof r.dsc.v === 'string' ? r.dsc.v : null);
        }
      }
    }
    return (this.listaRubricas = [...mapa].map(([codigo, descricao]) => ({ codigo, descricao })));
  }
}
