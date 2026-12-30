import { useMemo, useState } from 'react';
import type { Val } from '../../../server/src/compartilhado/tipos';
import { api, qs } from '../api';
import { Carregando, Erro, Etiqueta, SemEmpresa, Skeleton, Tabs, Valor, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, cpf as fmtCpf, data, moeda, SITUACAO_EVENTO } from '../formato';
import { Sparkline } from '../graficos';
import { IconeCheck, IconeCopiar, IconeRelatorio } from '../icones';
import './Trabalhadores.css';

interface Linha {
  cpf: string;
  nome: Val;
  matricula: string | null;
  categoria: string | null;
  cargo: string | null;
  admissao: string | null;
  desligamento: string | null;
  desligadoNaCompetencia: boolean;
  temVinculo: boolean;
  situacao: string | null;
  liquido: number | null;
  pendencias: number | null;
}

type FiltroTrab = 'todos' | 'ativos' | 'desligados' | 'sem_vinculo' | 'pendencias';
type Coluna = 'nome' | 'cargo' | 'admissao' | 'situacao' | 'liquido' | 'pendencias';
type AbaDossie = 'remuneracoes' | 'contrato' | 'pagamentos' | 'eventos';

const LOTE = 100;

export function Trabalhadores({ cpf }: { cpf?: string }) {
  const { empresa } = useApp();
  if (!empresa) return <SemEmpresa />;
  if (cpf) return <Detalhe key={cpf} cpf={cpf} />;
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

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const PASSA: Record<FiltroTrab, (t: Linha) => boolean> = {
  todos: () => true,
  ativos: (t) => !t.desligadoNaCompetencia,
  desligados: (t) => t.desligadoNaCompetencia,
  sem_vinculo: (t) => !t.temVinculo,
  pendencias: (t) => !!t.pendencias,
};

const FILTROS: Array<[FiltroTrab, string]> = [
  ['todos', 'Todos'],
  ['ativos', 'Ativos'],
  ['desligados', 'Desligados'],
  ['sem_vinculo', 'Sem S-2200/S-2300'],
  ['pendencias', 'Com pendências'],
];

const CHAVE: Record<Coluna, (t: Linha) => string | number | null> = {
  nome: (t) => String(t.nome.v ?? t.cpf),
  cargo: (t) => t.cargo,
  admissao: (t) => t.admissao,
  situacao: (t) => t.situacao,
  liquido: (t) => t.liquido,
  pendencias: (t) => t.pendencias,
};

/** Valores ausentes ficam sempre no fim, em qualquer sentido. */
function ordenar(lista: Linha[], col: Coluna, sentido: 1 | -1) {
  return [...lista].sort((a, b) => {
    const x = CHAVE[col](a);
    const y = CHAVE[col](b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sentido * (typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string, 'pt-BR'));
  });
}

function Lista() {
  const { empresa, competencia, versaoDados } = useApp();
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<FiltroTrab>('todos');
  const [ordem, setOrdem] = useState<{ col: Coluna; sentido: 1 | -1 }>({ col: 'nome', sentido: 1 });
  const [limite, setLimite] = useState(LOTE);

  // Uma carga só por competência; a busca filtra na tela enquanto se digita.
  const r = useCarregar(
    () => api.get<Linha[]>(`/api/trabalhadores${qs({ empresa, competencia })}`),
    [empresa, competencia, versaoDados],
  );

  const achados = useMemo(() => {
    const lista = r.dados ?? [];
    const termo = semAcento(busca.trim());
    if (!termo) return lista;
    const digitos = /^[\d.\-\s]+$/.test(termo) ? termo.replace(/\D/g, '') : '';
    return lista.filter(
      (t) =>
        semAcento(String(t.nome.v ?? '')).includes(termo) ||
        semAcento(t.matricula ?? '').includes(termo) ||
        (!!digitos && t.cpf.includes(digitos)),
    );
  }, [r.dados, busca]);

  const linhas = useMemo(() => ordenar(achados.filter(PASSA[filtro]), ordem.col, ordem.sentido), [achados, filtro, ordem]);

  const cabecalho = (col: Coluna, rotulo: string, classe = '') => (
    <th className={classe} aria-sort={ordem.col === col ? (ordem.sentido === 1 ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => setOrdem((o) => ({ col, sentido: o.col === col ? (o.sentido === 1 ? -1 : 1) : 1 }))}>
        {rotulo}
        <span aria-hidden="true">{ordem.col === col ? (ordem.sentido === 1 ? ' ↑' : ' ↓') : ''}</span>
      </button>
    </th>
  );

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Trabalhadores</h1>
          <p>
            Situação, líquido e pendências da competência <span className="num">{fmtComp(competencia) || '—'}</span>.
          </p>
        </div>
      </div>

      <section className="cartao pilha">
        <div className="trab-barra">
          <label className="sr-only" htmlFor="busca-trab">Buscar trabalhador por nome, CPF ou matrícula</label>
          <input
            id="busca-trab"
            type="search"
            placeholder="Buscar por nome, CPF ou matrícula"
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setLimite(LOTE);
            }}
          />
          <div className="trab-filtros" role="group" aria-label="Filtrar trabalhadores">
            {FILTROS.map(([id, rotulo]) => (
              <button
                key={id}
                type="button"
                className={`botao pequeno ${filtro === id ? 'primario' : ''}`}
                aria-pressed={filtro === id}
                onClick={() => {
                  setFiltro(id);
                  setLimite(LOTE);
                }}
              >
                {rotulo} <span className="num">({achados.filter(PASSA[id]).length})</span>
              </button>
            ))}
          </div>
          <label className="trab-ordem-celular">
            Ordenar por
            <select
              value={ordem.col}
              onChange={(e) => setOrdem({ col: e.target.value as Coluna, sentido: e.target.value === 'liquido' || e.target.value === 'pendencias' ? -1 : 1 })}
            >
              <option value="nome">Nome</option>
              <option value="liquido">Maior líquido</option>
              <option value="pendencias">Mais pendências</option>
              <option value="admissao">Admissão</option>
            </select>
          </label>
        </div>

        {r.carregando && !r.dados ? (
          <Skeleton tipo="tabela" linhas={6} />
        ) : r.erro ? (
          <Erro texto={r.erro} aoTentar={r.recarregar} />
        ) : !r.dados?.length ? (
          <Vazio titulo="Nenhum trabalhador importado" descricao="Eles aparecem depois da importação de admissões (S-2200) ou remunerações (S-1200)." acao={<a className="botao primario" href="#/importacoes">Importar XMLs</a>} />
        ) : !linhas.length ? (
          <Vazio titulo="Nenhum trabalhador com essa busca e filtro" acao={<button type="button" className="botao" onClick={() => { setBusca(''); setFiltro('todos'); }}>Limpar busca e filtro</button>} />
        ) : (
          <>
            <div className="tabela-rolagem trab-rolagem">
              <table className="dados trab-tabela">
                <thead>
                  <tr>
                    {cabecalho('nome', 'Trabalhador')}
                    {cabecalho('cargo', 'Cargo')}
                    {cabecalho('admissao', 'Admissão', 'trab-adm')}
                    {cabecalho('situacao', 'Situação')}
                    {cabecalho('liquido', 'Líquido calculado', 'dir')}
                    {cabecalho('pendencias', 'Pendências')}
                  </tr>
                </thead>
                <tbody>
                  {linhas.slice(0, limite).map((t) => (
                    <tr key={t.cpf} className="clicavel" onClick={() => (window.location.hash = `#/trabalhadores/${t.cpf}`)}>
                      <td className="trab-pessoa">
                        <a href={`#/trabalhadores/${t.cpf}`} onClick={(e) => e.stopPropagation()}>
                          {t.nome.v ? String(t.nome.v) : 'Nome ausente'}
                        </a>
                        {t.nome.o !== 'xml' && <span onClick={(e) => e.stopPropagation()}> <Valor c={{ ...t.nome, v: t.nome.v ? '' : null }} /></span>}
                        <span className="legenda num">
                          {fmtCpf(t.cpf)} · {t.matricula ? `matr. ${t.matricula}` : 'sem matrícula'}
                        </span>
                      </td>
                      <td data-rotulo="Cargo">
                        {t.cargo ?? <span className="suave">ausente</span>}
                        {t.categoria && <span className="legenda">Categoria {t.categoria}</span>}
                      </td>
                      <td data-rotulo="Admissão" className="trab-adm num">{data(t.admissao) || '—'}</td>
                      <td data-rotulo="Situação" className="trab-situacao">
                        {t.desligadoNaCompetencia ? (
                          <Etiqueta classe="neutra">Desligado em {data(t.desligamento)}</Etiqueta>
                        ) : (
                          <Etiqueta classe={/afast/i.test(t.situacao ?? '') ? 'alerta' : /^(Ativo|Admitido em|Com vínculo)/.test(t.situacao ?? '') ? 'ok' : 'neutra'}>
                            {t.situacao ?? '—'}
                          </Etiqueta>
                        )}
                      </td>
                      <td data-rotulo="Líquido calculado" className="dir num">{t.liquido === null ? <span className="suave">—</span> : moeda(t.liquido)}</td>
                      <td data-rotulo="Pendências">
                        {t.pendencias === null ? (
                          <span className="suave">fora da folha</span>
                        ) : t.pendencias ? (
                          <Etiqueta classe="alerta">{t.pendencias === 1 ? '1 pendência' : `${t.pendencias} pendências`}</Etiqueta>
                        ) : (
                          <span className="suave">nenhuma</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="linha">
              <span className="legenda" aria-live="polite">Mostrando {Math.min(limite, linhas.length)} de {linhas.length}</span>
              {linhas.length > limite && (
                <button type="button" className="botao pequeno" onClick={() => setLimite((l) => l + LOTE)}>Mostrar mais</button>
              )}
            </div>
          </>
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
    incompletas: number;
    semPagamento: number;
  }>;
  pagamentos: Array<{ dtPgto: Val; tpPgto: string; perRef: string; ideDmDev: string; vrLiq: Val; eventoPk: number }>;
  eventos: Array<{ id: number; evento_id: string; tipo: string; per_apur: string | null; data_ref: string | null; situacao: string }>;
}

function Detalhe({ cpf }: { cpf: string }) {
  const { empresa, competencia, setCompetencia, notificar } = useApp();
  const r = useCarregar(() => api.get<DetalheT>(`/api/trabalhadores/${cpf}${qs({ empresa })}`), [cpf, empresa]);
  const [aba, setAba] = useState<AbaDossie>('remuneracoes');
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
  // Competência sem líquido fica fora da linha: ausente não é zero.
  const serieLiquido = remMensais.map((m) => numeroVal(m.liquido)).filter((v): v is number => v !== null);
  const vinculoPrincipal = [...t.vinculos].sort((a, b) => (a.inicio ?? '').localeCompare(b.inicio ?? '')).pop();
  // Readmitido depois do desligamento continua ativo.
  const desligado = !!t.desligamento && !((vinculoPrincipal?.inicio ?? '') > (t.desligamento.data ?? ''));
  const afastado = t.afastamentos.some((a) => (a.inicio ?? '9') <= new Date().toISOString().slice(0, 10) && !a.fim);
  const marcos = [
    ...t.historicoContratual.map((h) => ({ quando: h.data ?? '', titulo: h.tipo, eventoPk: h.eventoPk as number | undefined, contrato: h, afastamento: null, fim: false })),
    ...t.afastamentos.map((a) => ({ quando: a.inicio ?? a.fim ?? '', titulo: 'Afastamento', eventoPk: a.eventoPk, contrato: null, afastamento: a, fim: false })),
    ...(t.desligamento ? [{ quando: t.desligamento.data ?? '', titulo: t.desligamento.tipo, eventoPk: t.desligamento.eventoPk, contrato: null, afastamento: null, fim: true }] : []),
  ].sort((a, b) => b.quando.localeCompare(a.quando));

  return (
    <>
      <div>
        <a href="#/trabalhadores" className="pequeno">← Voltar para Trabalhadores</a>
      </div>

      <section className="cartao trab-ficha">
        <div className="trab-identidade">
          <div className="avatar-iniciais" aria-hidden="true">{iniciaisNome(t.nome)}</div>
          <div>
            <h1><Valor c={t.nome} /></h1>
            <div className="trab-linha">
              <span className="num suave">CPF {fmtCpf(t.cpf)}</span>
              <button type="button" className="botao pequeno" onClick={copiarCpf}>
                {copiado ? <IconeCheck size={14} /> : <IconeCopiar size={14} />}
                {copiado ? 'Copiado' : 'Copiar CPF'}
              </button>
              {desligado ? (
                <Etiqueta classe="neutra">Desligado em {data(t.desligamento!.data)}</Etiqueta>
              ) : afastado ? (
                <Etiqueta classe="alerta">Afastado</Etiqueta>
              ) : t.vinculos.length ? (
                <Etiqueta classe="ok">Ativo</Etiqueta>
              ) : (
                <Etiqueta classe="neutra">Sem vínculo importado</Etiqueta>
              )}
            </div>
          </div>
          <button type="button" className="botao primario trab-extrato" onClick={() => abrirExtrato(ultimaRem?.competencia || competencia)}>
            <IconeRelatorio size={16} />
            Gerar extrato
          </button>
        </div>
        <dl className="trab-resumo">
          <div><dt>Matrícula</dt><dd className="num">{vinculoPrincipal?.matricula ?? '—'}</dd></div>
          <div><dt>Categoria</dt><dd className="num">{vinculoPrincipal?.categoria ?? '—'}</dd></div>
          <div><dt>Cargo</dt><dd>{ultimoContrato ? <Valor c={ultimoContrato.cargo} /> : '—'}</dd></div>
          <div><dt>Início do vínculo</dt><dd className="num">{data(vinculoPrincipal?.inicio) || '—'}</dd></div>
          <div><dt>Salário contratual</dt><dd className="num">{ultimoContrato ? <Valor c={ultimoContrato.salario} /> : '—'}</dd></div>
          <div>
            <dt>Líquido de {fmtComp(ultimaRem?.competencia) || '—'}</dt>
            <dd className="trab-liquido">
              <span className="num">{ultimoLiquido !== null ? moeda(ultimoLiquido) : '—'}</span>
              {serieLiquido.length >= 2 && <Sparkline valores={serieLiquido} cor="var(--cor-primaria)" />}
            </dd>
          </div>
        </dl>
      </section>

      <Tabs
        abas={[
          { id: 'remuneracoes', rotulo: `Demonstrativos (${t.remuneracoes.length})` },
          { id: 'contrato', rotulo: 'Histórico e cadastro' },
          { id: 'pagamentos', rotulo: `Pagamentos (${t.pagamentos.length})` },
          { id: 'eventos', rotulo: `Eventos (${t.eventos.length})` },
        ]}
        ativa={aba}
        aoMudar={setAba}
      />

      {aba === 'contrato' && (
        <div className="trab-historico">
          <section className="cartao">
            <h2>Histórico contratual</h2>
            {!marcos.length ? (
              <p className="suave">Sem admissão, alteração ou afastamento importado.</p>
            ) : (
              <ol className="trab-tempo">
                {marcos.map((m, i) => (
                  <li key={i}>
                    <span className="trab-quando num">{data(m.quando) || 'sem data'}</span>
                    <strong>{m.eventoPk ? <a href={`#/eventos/${m.eventoPk}`}>{m.titulo}</a> : m.titulo}</strong>
                    {m.contrato && (
                      <div className="trab-linha">
                        <span>Cargo: <Valor c={m.contrato.cargo} /></span>
                        <span>Salário: <Valor c={m.contrato.salario} /></span>
                        <span>Categoria: <Valor c={m.contrato.categoria} /></span>
                      </div>
                    )}
                    {m.afastamento && (
                      <div className="suave">
                        {m.afastamento.motivo ?? 'Motivo não informado'}. Término: <span className="num">{data(m.afastamento.fim) || 'não informado'}</span>
                        {m.afastamento.periodoAquisitivo ? `. Período aquisitivo ${m.afastamento.periodoAquisitivo}` : ''}
                      </div>
                    )}
                    {m.fim && <div className="suave">Desligamento</div>}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="cartao">
            <h2>Cadastro</h2>
            <dl className="detalhes">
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
                      <span className="num">{data(v.inicio) || '—'}</span>
                    </div>
                  ))
                ) : (
                  <span className="suave">Nenhum S-2200/S-2300 importado</span>
                )}
              </dd>
            </dl>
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
              <table className="dados trab-cartoes">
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
                      <td data-rotulo="Demonstrativos" className="pequeno">{m.demonstrativos.join(', ')}</td>
                      <td data-rotulo="Proventos" className="dir num"><Valor c={m.proventos} /></td>
                      <td data-rotulo="Descontos" className="dir num"><Valor c={m.descontos} /></td>
                      <td data-rotulo="Líquido calculado" className="dir num"><Valor c={m.liquido} /></td>
                      <td data-rotulo="Líquido pago" className="dir num"><Valor c={m.pago} /></td>
                      <td data-rotulo="Situação">
                        {!m.demonstrativos.length ? (
                          <Etiqueta classe="neutra">Sem demonstrativo</Etiqueta>
                        ) : m.divergencias ? (
                          <Etiqueta classe="erro">{m.divergencias === 1 ? '1 divergência' : `${m.divergencias} divergências`}</Etiqueta>
                        ) : m.semPagamento ? (
                          <Etiqueta classe="alerta">Sem pagamento</Etiqueta>
                        ) : m.incompletas ? (
                          <Etiqueta classe="alerta">Conferência incompleta</Etiqueta>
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
              <table className="dados trab-cartoes">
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
                      <td data-rotulo="Data" className="num"><Valor c={p.dtPgto} /></td>
                      <td data-rotulo="Tipo">{p.tpPgto}</td>
                      <td data-rotulo="Referência" className="num">{fmtComp(p.perRef)}</td>
                      <td data-rotulo="Demonstrativo" className="pequeno">{p.ideDmDev}</td>
                      <td data-rotulo="Líquido" className="dir num"><Valor c={p.vrLiq} /></td>
                      <td data-rotulo="Evento"><a href={`#/eventos/${p.eventoPk}`}>Ver XML</a></td>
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
              <table className="dados trab-cartoes">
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
                      <td data-rotulo="Id do evento" className="pequeno">{e.evento_id}</td>
                      <td data-rotulo="Período" className="num">{e.per_apur ? fmtComp(e.per_apur) : data(e.data_ref) || '—'}</td>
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
