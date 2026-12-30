import { describe, expect, it } from 'vitest';
import { TABELAS_PADRAO, Tabelas } from '../src/calculo/tabelas.js';
import type { Armazenamento } from '../src/db/armazenamento.js';
import { TRABALHADORES_SINTETICOS as T } from '../src/demo/sinteticos.js';
import { buscarEventos, detalheTrabalhador, listarEmpresas, listarTrabalhadores, painel, resumoCarteira } from '../src/servicos/consultas.js';
import { armComDemo, EMPRESA } from './apoio.js';

const tab = new Tabelas(TABELAS_PADRAO);

async function comDemo(fn: (arm: Armazenamento) => void) {
  const { arm } = await armComDemo();
  try {
    fn(arm);
  } finally {
    arm.fechar();
  }
}

/** Duplica um evento, trocando colunas, para montar cenários que a demonstração não tem. */
function duplicar(arm: Armazenamento, where: string, mudancas: Record<string, unknown>, ajustarArvore?: (json: string) => string) {
  const orig = arm.db.prepare(`SELECT * FROM eventos WHERE ${where} LIMIT 1`).get() as Record<string, unknown>;
  const novo: Record<string, unknown> = { ...orig, ...mudancas };
  delete novo.id;
  if (ajustarArvore) novo.arvore_json = ajustarArvore(String(novo.arvore_json));
  const cols = Object.keys(novo);
  arm.db.prepare(`INSERT INTO eventos (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => novo[c]));
}

describe('Lista de trabalhadores', () => {
  it('a busca por texto com números não casa com CPF e ignora acentos', async () => {
    await comDemo((arm) => {
      expect(listarTrabalhadores(arm.db, tab, EMPRESA, '2026-08', 'X999')).toHaveLength(0);
      expect(listarTrabalhadores(arm.db, tab, EMPRESA, '2026-08', 'tres').map((t) => t.cpf)).toEqual([T[2].cpf]);
      expect(listarTrabalhadores(arm.db, tab, EMPRESA, '2026-08', 'm00')).toHaveLength(4);
      expect(listarTrabalhadores(arm.db, tab, EMPRESA, '2026-08', '999.000.001-88').map((t) => t.cpf)).toEqual([T[0].cpf]);
    });
  });

  it('desligamento posterior não marca a pessoa como desligada na competência anterior', async () => {
    await comDemo((arm) => {
      const em = (c: string) => listarTrabalhadores(arm.db, tab, EMPRESA, c).find((t) => t.cpf === T[2].cpf)!;
      expect(em('2026-07')).toMatchObject({ desligadoNaCompetencia: false, temVinculo: true });
      expect(em('2026-08')).toMatchObject({ desligadoNaCompetencia: true });
    });
  });

  it('readmissão usa o vínculo mais recente até a competência', async () => {
    await comDemo((arm) => {
      duplicar(arm, `tipo = 'S-2200' AND cpf = '${T[2].cpf}'`, { evento_id: 'READMISSAO', matricula: 'M009', data_ref: '2026-09-01', chave_natural: 'readm' }, (j) =>
        j.replaceAll('"M003"', '"M009"'),
      );
      const t = listarTrabalhadores(arm.db, tab, EMPRESA, '2026-09').find((x) => x.cpf === T[2].cpf)!;
      expect(t).toMatchObject({ matricula: 'M009', desligadoNaCompetencia: false });
    });
  });

  it('usa o nome informado no S-1200 quando não há cadastro', async () => {
    await comDemo((arm) => {
      arm.db.prepare("UPDATE eventos SET situacao = 'excluido' WHERE tipo IN ('S-2200','S-2205') AND cpf = ?").run(T[0].cpf);
      const linhas = arm.db.prepare("SELECT id, arvore_json FROM eventos WHERE tipo = 'S-1200' AND cpf = ?").all(T[0].cpf) as Array<{ id: number; arvore_json: string }>;
      for (const l of linhas) {
        const raiz = JSON.parse(l.arvore_json) as { n: string; c?: unknown[] };
        const achar = (no: { n: string; c?: unknown[] }): { n: string; c?: unknown[] } | undefined =>
          no.n === 'ideTrabalhador' ? no : (no.c as Array<typeof no> | undefined)?.map(achar).find(Boolean);
        const ide = achar(raiz)!;
        ide.c = [...(ide.c ?? []).filter((x) => (x as { n: string }).n !== 'infoComplem'), { n: 'infoComplem', c: [{ n: 'nmTrab', t: 'Nome do Recibo' }] }];
        arm.db.prepare('UPDATE eventos SET arvore_json = ? WHERE id = ?').run(JSON.stringify(raiz), l.id);
      }
      const t = listarTrabalhadores(arm.db, tab, EMPRESA, '2026-08').find((x) => x.cpf === T[0].cpf)!;
      expect(t.nome.v).toBe('Nome do Recibo');
      expect(detalheTrabalhador(arm.db, tab, EMPRESA, T[0].cpf).nome.v).toBe('Nome do Recibo');
    });
  });
});

describe('Painel', () => {
  it('competência sem demonstrativos fica sem total, e não zero, e o resumo acompanha gravações', async () => {
    await comDemo((arm) => {
      const julho = () => painel(arm.db, tab, EMPRESA, '2026-07').empresa!.resumo.find((c) => c.competencia === '2026-07');
      expect(julho()!.proventos).toBeGreaterThan(0);
      arm.db.prepare("UPDATE eventos SET situacao = 'excluido' WHERE tipo = 'S-1200' AND per_apur = '2026-07'").run();
      expect(julho()).toMatchObject({ trabalhadores: 0, proventos: null, descontos: null, liquido: null });
    });
  });

  it('a carteira decide o fechamento pela data do evento, não pela ordem de importação', async () => {
    await comDemo((arm) => {
      const id = (data: string) => `ID1987654320000002026${data}00001`;
      duplicar(arm, "tipo = 'S-1299'", { evento_id: id('1205100000'), per_apur: '2026-12', chave_natural: 'f12' });
      duplicar(arm, "tipo = 'S-1299'", { evento_id: id('1201100000'), tipo: 'S-1298', per_apur: '2026-12', chave_natural: 'r12' });
      expect(resumoCarteira(arm).get(EMPRESA)!.fechada_ultima).toBe(true);
    });
  });
});

describe('Última competência da empresa', () => {
  it('um mês só com pagamento não conta como a última folha', async () => {
    await comDemo((arm) => {
      const meses = arm.db.prepare("SELECT max(per_apur) AS m FROM eventos WHERE tipo = 'S-1210'").get() as { m: string };
      expect(meses.m).toBe('2026-09');
      expect(listarEmpresas(arm.db)[0].estatisticas.ultima).toBe('2026-08');
    });
  });
});

describe('Busca de eventos', () => {
  it('a busca por nome compara só o nome, sem casar com outros campos', async () => {
    await comDemo((arm) => {
      const total = (q: string) => buscarEventos(arm.db, { empresa: EMPRESA, q }).total;
      expect(total('Sintético Um')).toBeGreaterThan(0);
      expect(total('Assistente administrativo')).toBe(0);
      expect(total('%')).toBe(0);
      expect(total('Maria 999')).toBe(0);
      expect(total('X999')).toBe(0);
      expect(total('999.000.001-88')).toBeGreaterThan(0);
    });
  });
});
