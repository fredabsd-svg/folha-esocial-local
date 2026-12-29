import { useEffect, useMemo, useState } from 'react';
import type { Val } from '../../../server/src/compartilhado/tipos';
import { api, qs } from '../api';
import { Carregando, Erro, Etiqueta, SemEmpresa, Skeleton, Tabs, Valor, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, cpf as fmtCpf, data, moeda, SITUACAO_EVENTO } from '../formato';
import { Sparkline } from '../graficos';
import { IconeCheck, IconeCopiar, IconeRelatorio } from '../icones';

interface Linha {
  cpf: string;
  nome: Val;
  matricula: string | null;
  categoria: string | null;
  cargo: string | null;
  admissao: string | null;
  desligamento: string | null;
  ultimaRemuneracao: string | null;
  situacao: string | null;
  liquido: number | null;
  pendencias: number | null;
}

type FiltroTrab = 'todos' | 'ativos' | 'desligados' | 'sem_s2200' | 'pendencias';
type AbaDossie = 'contrato' | 'remuneracoes' | 'pagamentos' | 'eventos';

export function Trabalhadores({ cpf }: { cpf?: string }) {
  const { empresa } = useApp();
  if (!empresa) return <SemEmpresa />;
  if (cpf) return <Detalhe cpf={cpf} />;
  return <Lista />;
}

function iniciaisNome(v: Val): string {
  const texto = typeof v?.v === 'string' ? v.v.trim() : '';
  if (!texto) return 'TR';
  const partes = texto.split(/\s+/).filter(Boolean);
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase();
}

function numeroVal(v?: Val): number | null {
  if (!v || v.o === 'ausente' || v.v === null || v.v === undefined) return null;
  const n = Number(v.v);
  return Number.isFinite(n) ? n : null;
}

function Lista() {
  const { empresa, competencia, versaoDados } = useApp();
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<FiltroTrab>('todos');

  // Debounce da busca (300ms)
  useEffect(() => {
    const t = window.setTimeout(() => setQ(busca.trim()), 300);
    return () => window.clearTimeout(t);
  }, [busca]);

  const r = useCarregar(
    () => api.get<Linha[]>(`/api/trabalhadores${qs({ empresa, competencia, q })}`),
    [empresa, competencia, q, versaoDados],
  );

  const lista = r.dados ?? [];
  const contagens = useMemo(() => {
    let ativos = 0;
    let desligados = 0;
    let semS2200 = 0;
    let pendencias = 0;
    for (const t of lista) {
      const ehDesligado = !!t.desligamento || !!t.situacao?.toLowerCase().includes('deslig');
      if (ehDesligado) desligados++;
      else ativos++;
      if (!t.admissao) semS2200++;
      if (t.pendencias && t.pendencias > 0) pendencias++;
    }
    return { todos: lista.length, ativos, desligados, semS2200, pendencias };
  }, [lista]);

  const filtrados = useMemo(() => {
    return lista.filter((t) => {
      const ehDesligado = !!t.desligamento || !!t.situacao?.toLowerCase().includes('deslig');
      if (filtro === 'ativos' && ehDesligado) return false;
      if (filtro === 'desligados' && !ehDesligado) return false;
      if (filtro === 'sem_s2200' && !!t.admissao) return false;
      if (filtro === 'pendencias' && !(t.pendencias && t.pendencias > 0)) return false;
      return true;
    });
  }, [lista, filtro]);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Trabalhadores</h1>
          <p>
            Vínculos (S-2200/S-2300) e pessoas com remuneração (S-1200) da empresa. Situação, líquido e pendências referem-se à competência{' '}
            <span className="num">{fmtComp(competencia) || '—'}</span>.
          </p>
        </div>
        <form
          className="linha"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(busca.trim());
          }}
        >
          <label className="sr-only" htmlFor="busca-trab">Buscar trabalhador</label>
          <input
            id="busca-trab"
            type="search"
            placeholder="Nome, CPF ou matrícula…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            style={{ minWidth: 240 }}
          />
          <button className="botao" type="submit">Buscar</button>
        </form>
      </div>

      <section className="cartao pilha">
        <div className="linha" role="group" aria-label="Filtros rápidos de trabalhadores" style={{ justifyContent: 'space-between' }}>
          <div className="linha" style={{ gap: 'var(--e2)' }}>
            {(
              [
                ['todos', `Todos (${contagens.todos})`],
                ['ativos', `Ativos (${contagens.ativos})`],
                ['desligados', `Desligados (${contagens.desligados})`],
                ['sem_s2200', `Sem S-2200 (${contagens.semS2200})`],
                ['pendencias', `Com pendências (${contagens.pendencias})`],
              ] as Array<[FiltroTrab, string]>
            ).map(([id, rotulo]) => (
              <button
                key={id}
                type="button"
                className={`botao pequeno ${filtro === id ? 'primario' : ''}`}
                aria-pressed={filtro === id}
                onClick={() => setFiltro(id)}
              >
                {rotulo}
              </button>
            ))}
          </div>
          {filtro !== 'todos' && (
            <button type="button" className="botao link pequeno" onClick={() => setFiltro('todos')}>
              Limpar filtro
            </button>
          )}
        </div>

        {r.carregando && !r.dados ? (
          <Skeleton tipo="tabela" linhas={6} />
        ) : r.erro ? (
          <Erro texto={r.erro} aoTentar={r.recarregar} />
        ) : !filtrados.length ? (
          <Vazio titulo="Nenhum trabalhador encontrado">
            <p>Ajuste a busca ou os filtros rápidos acima.</p>
          </Vazio>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>CPF</th>
                  <th>Matrícula</th>
                  <th>Categoria</th>
                  <th>Cargo</th>
                  <th>Admissão</th>
                  <th>Situação na competência</th>
                  <th className="dir">Líquido calculado</th>
                  <th>Pendências</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((t) => (
                  <tr
                    key={t.cpf}
                    className="clicavel"
                    tabIndex={0}
                    onClick={() => (window.location.hash = `#/trabalhadores/${t.cpf}`)}
                    onKeyDown={(e) => e.key === 'Enter' && (window.location.hash = `#/trabalhadores/${t.cpf}`)}
                  >
                    <td><Valor c={t.nome} /></td>
                    <td className="num">{fmtCpf(t.cpf)}</td>
                    <td className="num">{t.matricula ?? '—'}</td>
                    <td className="num">{t.categoria ?? '—'}</td>
                    <td>{t.cargo ?? '—'}</td>
                    <td className="num">{data(t.admissao) || '—'}</td>
                    <td>
                      {t.desligamento ? (
                        <Etiqueta classe="neutra">Desligado em {data(t.desligamento)}</Etiqueta>
                      ) : t.situacao ? (
                        <Etiqueta classe={t.situacao.toLowerCase().includes('afast') ? 'alerta' : 'ok'}>{t.situacao}</Etiqueta>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="dir num">{moeda(t.liquido)}</td>
                    <td>
                      {t.pendencias === null ? (
                        '—'
                      ) : t.pendencias ? (
                        <Etiqueta classe="alerta">{t.pendencias}</Etiqueta>
                      ) : (
                        <Etiqueta classe="ok">0</Etiqueta>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

interface DetalheT {
  cpf: string;
  nome: Val;
  nascimento: Val;
  dependentesIrrf: Val;
  vinculos: Array<{ matricula?: string; origem: string; inicio?: string; categoria?: string; eventoPk: number }>;
  historicoContratual: Array<{ eventoPk: number; tipo: string; data?: string; cargo: Val; salario: Val; categoria: Val }>;
  afastamentos: Array<{ inicio: string | null; fim: string | null; motivo: string | null; periodoAquisitivo: string | null; eventoPk?: number }>;
  desligamento: { data?: string; tipo: string; eventoPk: number } | null;
  remuneracoes: Array<{
    competencia: string;
    indApuracao: string;
    proventos?: Val;
    descontos?: Val;
    liquido?: Val;
    pago?: Val;
    demonstrativos: string[];
    divergencias: number;
  }>;
  pagamentos: Array<{ dtPgto: Val; tpPgto: string; perRef: string; ideDmDev: string; vrLiq: Val; eventoPk: number }>;
  eventos: Array<{ id: number; evento_id: string; tipo: string; per_apur: string | null; data_ref: string | null; situacao: string }>;
}

function Detalhe({ cpf }: { cpf: string }) {
  const { empresa, competencia, setCompetencia, notificar } = useApp();
  const r = useCarregar(() => api.get<DetalheT>(`/api/trabalhadores/${cpf}${qs({ empresa })}`), [cpf, empresa]);
  const [aba, setAba] = useState<AbaDossie>('contrato');
  const [copiado, setCopiado] = useState(false);

  if (r.carregando && !r.dados) return <Carregando />;
  if (r.erro) return <Erro texto={r.erro} aoTentar={r.recarregar} />;
  const t = r.dados!;

  const abrirExtrato = (c: string) => {
    if (c) setCompetencia(c);
    try {
      sessionStorage.setItem('folha.trabalhador', cpf);
    } catch {
      /* sem armazenamento */
    }
    window.location.hash = '#/relatorios/extrato';
  };

  const copiarCpf = async () => {
    try {
      await navigator.clipboard.writeText(fmtCpf(t.cpf));
      setCopiado(true);
      notificar('CPF copiado para a área de transferência.');
      window.setTimeout(() => setCopiado(false), 2000);
    } catch {
      notificar('Não foi possível copiar o CPF.', 'erro');
    }
  };

  const remMensais = [...t.remuneracoes]
    .filter((m) => m.indApuracao === '1')
    .sort((a, b) => a.competencia.localeCompare(b.competencia));
  const ultimaRem = remMensais[remMensais.length - 1] ?? t.remuneracoes[0] ?? null;
  const ultimoContrato = t.historicoContratual[t.historicoContratual.length - 1] ?? null;
  const ultimoSalario = numeroVal(ultimoContrato?.salario);
  const ultimoLiquido = numeroVal(ultimaRem?.liquido);
  const serieLiquido = remMensais.map((m) => numeroVal(m.liquido) ?? 0);
  const vinculoPrincipal = t.vinculos[0];

  return (
    <>
      <div>
        <a href="#/trabalhadores" className="pequeno">← Voltar para Trabalhadores</a>
      </div>

      {/* Header Executivo do Dossiê */}
      <section className="dossie-header">
        <div className="linha" style={{ gap: 'var(--e4)', alignItems: 'center' }}>
          <div className="avatar-iniciais" aria-hidden="true">
            {iniciaisNome(t.nome)}
          </div>
          <div className="pilha" style={{ gap: 4 }}>
            <h1 style={{ fontSize: 'var(--t-titulo)' }}><Valor c={t.nome} /></h1>
            <div className="linha" style={{ gap: 'var(--e2)' }}>
              <span className="num suave">CPF {fmtCpf(t.cpf)}</span>
              <button type="button" className="botao pequeno" onClick={copiarCpf} title="Copiar CPF">
                {copiado ? <IconeCheck size={14} /> : <IconeCopiar size={14} />}
                {copiado ? 'Copiado' : 'Copiar CPF'}
              </button>
              {t.desligamento ? (
                <Etiqueta classe="neutra">Desligado em {data(t.desligamento.data)}</Etiqueta>
              ) : (
                <Etiqueta classe="ok">Ativo</Etiqueta>
              )}
              {vinculoPrincipal?.categoria && <Etiqueta classe="info">Categ. {vinculoPrincipal.categoria}</Etiqueta>}
              {vinculoPrincipal?.matricula && <Etiqueta classe="neutra">Matr. {vinculoPrincipal.matricula}</Etiqueta>}
            </div>
          </div>
        </div>

        <div className="linha" style={{ gap: 'var(--e4)', alignItems: 'center' }}>
          <div className="pilha" style={{ gap: 2, textAlign: 'right' }}>
            <span className="legenda">Último salário contratual</span>
            <strong className="num">{ultimoSalario !== null ? moeda(ultimoSalario) : '—'}</strong>
          </div>
          <div className="pilha" style={{ gap: 2, textAlign: 'right' }}>
            <span className="legenda">Último líquido ({fmtComp(ultimaRem?.competencia) || '—'})</span>
            <div className="linha" style={{ gap: 'var(--e2)', justifyContent: 'flex-end' }}>
              <strong className="num">{ultimoLiquido !== null ? moeda(ultimoLiquido) : '—'}</strong>
              {serieLiquido.length >= 2 && <Sparkline valores={serieLiquido} cor="var(--cor-primaria)" />}
            </div>
          </div>
          <button
            type="button"
            className="botao primario"
            onClick={() => abrirExtrato(ultimaRem?.competencia || competencia)}
          >
            <IconeRelatorio size={16} />
            Gerar Extrato
          </button>
        </div>
      </section>

      <Tabs
        abas={[
          { id: 'contrato', rotulo: 'Contrato & Cadastro' },
          { id: 'remuneracoes', rotulo: `Remunerações (${t.remuneracoes.length})` },
          { id: 'pagamentos', rotulo: `Pagamentos S-1210 (${t.pagamentos.length})` },
          { id: 'eventos', rotulo: `Eventos (${t.eventos.length})` },
        ]}
        ativa={aba}
        aoMudar={setAba}
      />

      {aba === 'contrato' && (
        <div className="grade grade-2">
          <section className="cartao">
            <h2>Cadastro e vínculos</h2>
            <dl className="detalhes" style={{ marginTop: 12 }}>
              <dt>Nascimento</dt>
              <dd className="num"><Valor c={t.nascimento} /></dd>
              <dt>Dependentes para IRRF</dt>
              <dd className="num"><Valor c={t.dependentesIrrf} /></dd>
              <dt>Vínculos</dt>
              <dd>
                {t.vinculos.length ? (
                  t.vinculos.map((v, i) => (
                    <div key={i}>
                      <a href={`#/eventos/${v.eventoPk}`}>{v.origem}</a> · matrícula <span className="num">{v.matricula ?? '—'}</span> · início{' '}
                      <span className="num">{data(v.inicio) || '—'}</span> · categoria <span className="num">{v.categoria ?? '—'}</span>
                    </div>
                  ))
                ) : (
                  <span className="suave">Nenhum S-2200/S-2300 importado</span>
                )}
              </dd>
              <dt>Desligamento</dt>
              <dd>
                {t.desligamento ? (
                  <a href={`#/eventos/${t.desligamento.eventoPk}`}>
                    {t.desligamento.tipo} em <span className="num">{data(t.desligamento.data)}</span>
                  </a>
                ) : (
                  '—'
                )}
              </dd>
            </dl>
          </section>

          <section className="cartao pilha">
            <div>
              <h2>Histórico contratual</h2>
              {!t.historicoContratual.length ? (
                <p className="suave" style={{ marginTop: 8 }}>Sem eventos de admissão/alteração contratual.</p>
              ) : (
                <div className="tabela-rolagem" style={{ marginTop: 12 }}>
                  <table className="dados">
                    <thead>
                      <tr>
                        <th>Evento</th>
                        <th>Data</th>
                        <th>Cargo</th>
                        <th className="dir">Salário</th>
                        <th>Categoria</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.historicoContratual.map((h, i) => (
                        <tr key={i}>
                          <td><a href={`#/eventos/${h.eventoPk}`}>{h.tipo}</a></td>
                          <td className="num">{data(h.data) || '—'}</td>
                          <td><Valor c={h.cargo} /></td>
                          <td className="dir num"><Valor c={h.salario} /></td>
                          <td className="num"><Valor c={h.categoria} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h2>Afastamentos (S-2230)</h2>
              {!t.afastamentos.length ? (
                <p className="suave" style={{ marginTop: 8 }}>Nenhum S-2230 ativo.</p>
              ) : (
                <div className="tabela-rolagem" style={{ marginTop: 12 }}>
                  <table className="dados">
                    <thead>
                      <tr>
                        <th>Início</th>
                        <th>Término</th>
                        <th>Motivo</th>
                        <th>Período aquisitivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.afastamentos.map((a, i) => (
                        <tr key={i}>
                          <td className="num">
                            {a.eventoPk ? <a href={`#/eventos/${a.eventoPk}`}>{data(a.inicio) || '—'}</a> : data(a.inicio) || '—'}
                          </td>
                          <td className="num">{data(a.fim) || 'não informado'}</td>
                          <td>{a.motivo ?? '—'}</td>
                          <td className="num">{a.periodoAquisitivo ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {aba === 'remuneracoes' && (
        <section className="cartao">
          <h2>Remunerações por competência</h2>
          {!t.remuneracoes.length ? (
            <Vazio titulo="Nenhum S-1200 ativo para este trabalhador" />
          ) : (
            <div className="tabela-rolagem" style={{ marginTop: 12 }}>
              <table className="dados">
                <thead>
                  <tr>
                    <th>Competência</th>
                    <th>Demonstrativos</th>
                    <th className="dir">Proventos</th>
                    <th className="dir">Descontos</th>
                    <th className="dir">Líquido calculado</th>
                    <th className="dir">Líquido pago</th>
                    <th>Situação</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {t.remuneracoes.map((m) => (
                    <tr key={m.competencia + m.indApuracao}>
                      <td className="num">
                        <strong>{fmtComp(m.competencia)}</strong>
                        {m.indApuracao === '2' ? ' (13º)' : ''}
                      </td>
                      <td className="mono pequeno">{m.demonstrativos.join(', ')}</td>
                      <td className="dir num"><Valor c={m.proventos} /></td>
                      <td className="dir num"><Valor c={m.descontos} /></td>
                      <td className="dir num"><Valor c={m.liquido} /></td>
                      <td className="dir num"><Valor c={m.pago} /></td>
                      <td>
                        {m.divergencias ? (
                          <Etiqueta classe="erro">{m.divergencias} divergência(s)</Etiqueta>
                        ) : (
                          <Etiqueta classe="ok">Sem divergência</Etiqueta>
                        )}
                      </td>
                      <td>
                        {m.indApuracao === '1' && (
                          <button type="button" className="botao pequeno" onClick={() => abrirExtrato(m.competencia)}>
                            Extrato
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {aba === 'pagamentos' && (
        <section className="cartao">
          <h2>Pagamentos (S-1210)</h2>
          {!t.pagamentos.length ? (
            <Vazio titulo="Nenhum S-1210 ativo para este trabalhador" />
          ) : (
            <div className="tabela-rolagem" style={{ marginTop: 12 }}>
              <table className="dados">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Tipo</th>
                    <th>Período de referência</th>
                    <th>Demonstrativo</th>
                    <th className="dir">Líquido</th>
                    <th>Evento</th>
                  </tr>
                </thead>
                <tbody>
                  {t.pagamentos.map((p, i) => (
                    <tr key={i}>
                      <td className="num"><Valor c={p.dtPgto} /></td>
                      <td>{p.tpPgto}</td>
                      <td className="num">{fmtComp(p.perRef)}</td>
                      <td className="mono pequeno">{p.ideDmDev}</td>
                      <td className="dir num"><Valor c={p.vrLiq} /></td>
                      <td><a href={`#/eventos/${p.eventoPk}`}>Ver XML</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {aba === 'eventos' && (
        <section className="cartao">
          <h2>Eventos do trabalhador ({t.eventos.length})</h2>
          {!t.eventos.length ? (
            <Vazio titulo="Nenhum evento vinculado" />
          ) : (
            <div className="tabela-rolagem" style={{ marginTop: 12 }}>
              <table className="dados">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Id do evento</th>
                    <th>Período / data</th>
                    <th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {t.eventos.map((e) => (
                    <tr key={e.id} className="clicavel" tabIndex={0} onClick={() => (window.location.hash = `#/eventos/${e.id}`)} onKeyDown={(ev) => ev.key === 'Enter' && (window.location.hash = `#/eventos/${e.id}`)}>
                      <td><strong>{e.tipo}</strong></td>
                      <td className="mono pequeno">{e.evento_id}</td>
                      <td className="num">{e.per_apur ? fmtComp(e.per_apur) : data(e.data_ref) || '—'}</td>
                      <td>
                        <Etiqueta classe={SITUACAO_EVENTO[e.situacao]?.classe ?? 'neutra'}>
                          {SITUACAO_EVENTO[e.situacao]?.rotulo ?? e.situacao}
                        </Etiqueta>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
