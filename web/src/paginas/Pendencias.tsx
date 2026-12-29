import { useMemo, useState } from 'react';
import type { Documento, Pendencia, Tabela } from '../../../server/src/compartilhado/tipos';
import { api, qs } from '../api';
import { CartaoKpi, Erro, Etiqueta, SemEmpresa, Skeleton, TabelaDoc, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, cpf as fmtCpf } from '../formato';
import { IconeAlerta, IconeCheck, IconeEdicao, IconeRelatorio, IconeUsuarios } from '../icones';

type FiltroKpi = 'todos' | 'erros' | 'alertas' | 'ausentes';

const NIVEL: Record<string, { rotulo: string; classe: string }> = {
  erro: { rotulo: 'Erro', classe: 'erro' },
  alerta: { rotulo: 'Alerta', classe: 'alerta' },
  info: { rotulo: 'Informação', classe: 'info' },
};

const CATEGORIA: Record<string, string> = {
  ausente: 'Dado ausente',
  divergencia: 'Divergência',
  evento_ausente: 'Evento ausente',
  calculo_incompleto: 'Cálculo incompleto',
  validacao: 'Validação',
  duplicidade: 'Duplicidade',
  ambiente: 'Ambiente',
};

function rotaRelatorioPara(p: Pendencia) {
  if (p.categoria === 'divergencia' || p.categoria === 'calculo_incompleto') return '#/relatorios/divergencias';
  if (p.categoria === 'evento_ausente' || p.categoria === 'duplicidade') return '#/relatorios/eventos_ausentes';
  return '#/relatorios/extrato';
}

export function Pendencias() {
  const { empresa, competencia, versaoDados } = useApp();
  const r = useCarregar(
    () =>
      empresa && competencia
        ? api.get<{ pendencias: Documento['pendencias']; divergencias: Tabela | null }>(`/api/pendencias${qs({ empresa, competencia })}`)
        : Promise.resolve(null),
    [empresa, competencia, versaoDados],
  );

  const [filtroKpi, setFiltroKpi] = useState<FiltroKpi>('todos');
  const [busca, setBusca] = useState('');
  const [categoria, setCategoria] = useState('');

  const pendencias = r.dados?.pendencias ?? [];
  const qtdDivergTabela = useMemo(
    () => (r.dados?.divergencias?.linhas ?? []).filter((l) => !l.tipo || l.tipo === 'dados').length,
    [r.dados?.divergencias],
  );

  const contagens = useMemo(() => {
    const erros = pendencias.filter((p) => p.nivel === 'erro').length;
    const alertas = pendencias.filter((p) => p.nivel === 'alerta' || p.categoria === 'divergencia').length;
    const ausentes = pendencias.filter((p) => p.categoria === 'ausente' || p.categoria === 'evento_ausente').length;
    return { total: pendencias.length, erros, alertas, ausentes };
  }, [pendencias]);

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return pendencias.filter((p) => {
      if (filtroKpi === 'erros' && p.nivel !== 'erro') return false;
      if (filtroKpi === 'alertas' && p.nivel !== 'alerta' && p.categoria !== 'divergencia') return false;
      if (filtroKpi === 'ausentes' && p.categoria !== 'ausente' && p.categoria !== 'evento_ausente') return false;
      if (categoria && p.categoria !== categoria) return false;
      if (termo) {
        const alvo = `${p.nome ?? ''} ${p.cpf ?? ''} ${p.mensagem} ${CATEGORIA[p.categoria] ?? p.categoria}`.toLowerCase();
        if (!alvo.includes(termo)) return false;
      }
      return true;
    });
  }, [pendencias, filtroKpi, categoria, busca]);

  if (!empresa) return <SemEmpresa />;

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Pendências e divergências — {fmtComp(competencia)}</h1>
          <p>
            Central de triagem: eventos ausentes, dados não encontrados, cálculos incompletos e diferenças entre o XML e o recálculo determinístico. Os XMLs nunca são alterados.
          </p>
        </div>
        <div className="barra-acoes">
          <a className="botao" href="#/relatorios/eventos_ausentes">
            <IconeRelatorio size={15} />
            Relatório de ausentes
          </a>
          <a className="botao" href="#/relatorios/divergencias">
            <IconeAlerta size={15} />
            Relatório de divergências
          </a>
        </div>
      </div>

      {r.carregando && !r.dados ? (
        <div className="pilha">
          <Skeleton tipo="kpi" />
          <Skeleton tipo="tabela" linhas={5} />
        </div>
      ) : r.erro ? (
        <Erro texto={r.erro} aoTentar={r.recarregar} />
      ) : !r.dados ? (
        <Vazio titulo="Selecione uma competência" />
      ) : (
        <>
          {/* 4 KPI cards clicáveis de filtro rápido */}
          <div className="triagem-kpis">
            <CartaoKpi
              titulo="Total de pendências"
              valor={contagens.total}
              destaque={filtroKpi === 'todos' ? 'primario' : 'neutro'}
              icone={<IconeRelatorio size={16} />}
              detalhe={filtroKpi === 'todos' ? 'Filtro ativo · todas as ocorrências' : 'Clique para exibir todas'}
              aoClicar={() => setFiltroKpi('todos')}
            />
            <CartaoKpi
              titulo="Erros"
              valor={contagens.erros}
              destaque={contagens.erros ? 'erro' : 'sucesso'}
              icone={contagens.erros ? <IconeAlerta size={16} /> : <IconeCheck size={16} />}
              detalhe={filtroKpi === 'erros' ? 'Filtro ativo · itens críticos' : 'Itens críticos que exigem ação'}
              aoClicar={() => setFiltroKpi('erros')}
            />
            <CartaoKpi
              titulo="Alertas / Divergências"
              valor={contagens.alertas + qtdDivergTabela}
              destaque={contagens.alertas + qtdDivergTabela ? 'alerta' : 'sucesso'}
              icone={<IconeAlerta size={16} />}
              detalhe={
                filtroKpi === 'alertas'
                  ? `Filtro ativo · ${qtdDivergTabela} divergência(s) no recálculo`
                  : `${qtdDivergTabela} conferência(s) divergente(s)`
              }
              aoClicar={() => setFiltroKpi('alertas')}
            />
            <CartaoKpi
              titulo="Dados ausentes"
              valor={contagens.ausentes}
              destaque={contagens.ausentes ? 'info' : 'sucesso'}
              icone={<IconeEdicao size={16} />}
              detalhe={filtroKpi === 'ausentes' ? 'Filtro ativo · faltas cadastrais' : 'Podem ser complementados ou baixados'}
              aoClicar={() => setFiltroKpi('ausentes')}
            />
          </div>

          {/* Divergências e conferências incompletas */}
          <section className="cartao">
            <div className="cartao-titulo">
              <div>
                <h2>Divergências e conferências incompletas</h2>
                <span className="legenda">Comparação entre valores do XML (S-1200, S-1210, S-5001, S-5003) e o recálculo.</span>
              </div>
              <a className="botao pequeno" href="#/relatorios/divergencias">Abrir relatório completo</a>
            </div>
            {r.dados.divergencias?.linhas.length ? (
              <TabelaDoc colunas={r.dados.divergencias.colunas} linhas={r.dados.divergencias.linhas} />
            ) : (
              <p className="suave">Nenhuma divergência entre XML e recálculo nesta competência.</p>
            )}
          </section>

          {/* Triagem acionável de pendências */}
          <section className="cartao pilha">
            <div className="cartao-titulo" style={{ marginBottom: 0 }}>
              <h2>Triagem de pendências ({filtradas.length} de {pendencias.length})</h2>
              <div className="linha">
                <label className="sr-only" htmlFor="busca-pendencias">Buscar pendência</label>
                <input
                  id="busca-pendencias"
                  type="search"
                  placeholder="Trabalhador, CPF ou mensagem…"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                />
                <label className="sr-only" htmlFor="cat-pendencias">Filtrar categoria</label>
                <select id="cat-pendencias" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                  <option value="">Todas as categorias</option>
                  {Object.entries(CATEGORIA).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                {(filtroKpi !== 'todos' || busca || categoria) && (
                  <button
                    type="button"
                    className="botao pequeno"
                    onClick={() => {
                      setFiltroKpi('todos');
                      setBusca('');
                      setCategoria('');
                    }}
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            </div>

            {!filtradas.length ? (
              <Vazio titulo={pendencias.length ? 'Nenhuma pendência com esses filtros' : 'Nenhuma pendência encontrada'} />
            ) : (
              <div className="tabela-rolagem">
                <table className="dados">
                  <thead>
                    <tr>
                      <th>Nível</th>
                      <th>Categoria</th>
                      <th>Trabalhador / CPF</th>
                      <th>Competência</th>
                      <th>Descrição</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtradas.map((p, i) => (
                      <tr key={i}>
                        <td>
                          <Etiqueta classe={NIVEL[p.nivel]?.classe ?? 'neutra'}>{NIVEL[p.nivel]?.rotulo ?? p.nivel}</Etiqueta>
                        </td>
                        <td>
                          <Etiqueta classe="neutra">{CATEGORIA[p.categoria] ?? p.categoria}</Etiqueta>
                        </td>
                        <td>
                          <div>{p.nome || '—'}</div>
                          {p.cpf && <div className="legenda num">{fmtCpf(p.cpf)}</div>}
                        </td>
                        <td className="num">{fmtComp(p.competencia) || '—'}</td>
                        <td>{p.mensagem}</td>
                        <td>
                          <div className="linha" style={{ gap: 'var(--e1)' }}>
                            {p.cpf && (
                              <a className="botao pequeno" href={`#/trabalhadores/${p.cpf}`}>
                                <IconeUsuarios size={13} />
                                Ver trabalhador
                              </a>
                            )}
                            <a className="botao pequeno" href={rotaRelatorioPara(p)}>
                              <IconeRelatorio size={13} />
                              Abrir relatório
                            </a>
                            {(p.categoria === 'ausente' || p.categoria === 'evento_ausente') && (
                              <a className="botao pequeno primario" href="#/complementos">
                                <IconeEdicao size={13} />
                                Complementar
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
