import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../api';
import { Campo, Carregando, Erro, Etiqueta, Tabs, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, cpf as fmtCpf, data, dataHora, SITUACAO_EVENTO, STATUS_XSD } from '../formato';
import { IconeCheck, IconeColapsar, IconeCopiar, IconeExpandir } from '../icones';

interface XNode {
  n: string;
  a?: Record<string, string>;
  c?: XNode[];
  t?: string;
}

interface Item {
  id: number;
  evento_id: string;
  tipo: string;
  nome_evento: string;
  emp_chave: string;
  cpf: string | null;
  matricula: string | null;
  per_apur: string | null;
  ind_apuracao: string | null;
  data_ref: string | null;
  ind_retif: string | null;
  situacao: string;
  situacao_motivo: string | null;
  versao_leiaute: string | null;
  xsd_status: string;
  origem: string;
  nr_recibo: string | null;
}

function lerSessao(chave: string) {
  try {
    const v = sessionStorage.getItem(chave) ?? '';
    sessionStorage.removeItem(chave);
    return v;
  } catch {
    return '';
  }
}

export function Eventos({ id }: { id?: string }) {
  if (id) return <DetalheEvento id={Number(id)} />;
  return <ListaEventos />;
}

function ListaEventos() {
  const { empresa, versaoDados } = useApp();
  const catalogo = useCarregar(() => api.get<{ eventos: Record<string, { codigo: string; nome: string }> }>('/api/catalogo'), []);
  const impInicial = lerSessao('folha.filtroImportacao');
  const [filtros, setFiltros] = useState(() => ({
    tipo: lerSessao('folha.filtroTipo'),
    situacao: '',
    q: '',
    rubrica: '',
    perIni: '',
    perFim: '',
    importacao: impInicial,
    todas: false,
  }));
  const [aplicados, setAplicados] = useState(filtros);
  const [maisFiltros, setMaisFiltros] = useState(!!impInicial);
  const [pagina, setPagina] = useState(1);

  const r = useCarregar(
    () =>
      api.get<{ total: number; pagina: number; itens: Item[] }>(
        `/api/eventos${qs({ ...aplicados, todas: undefined, empresa: aplicados.todas || aplicados.importacao ? undefined : empresa, pagina })}`,
      ),
    [aplicados, pagina, empresa, versaoDados],
  );

  const set = (k: string, v: string | boolean) => setFiltros((f) => ({ ...f, [k]: v }));
  const tipos = Object.values(catalogo.dados?.eventos ?? {}).sort((a, b) => a.codigo.localeCompare(b.codigo));
  const qtdExtras = [filtros.rubrica, filtros.perIni, filtros.perFim, filtros.importacao, filtros.todas ? '1' : ''].filter(Boolean).length;

  const limpar = () => {
    const v = { tipo: '', situacao: '', q: '', rubrica: '', perIni: '', perFim: '', importacao: '', todas: false };
    setFiltros(v);
    setAplicados(v);
    setPagina(1);
  };

  const total = r.dados?.total ?? 0;
  const inicioFaixa = total ? (pagina - 1) * 100 + 1 : 0;
  const fimFaixa = Math.min(pagina * 100, total);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Eventos</h1>
          <p>
            Pesquise por tipo, trabalhador (nome, CPF ou matrícula), rubrica, período e situação. Eventos retificados, excluídos e substituídos continuam disponíveis no histórico.
          </p>
        </div>
      </div>

      <form
        className="cartao pilha"
        onSubmit={(e) => {
          e.preventDefault();
          setPagina(1);
          setAplicados(filtros);
        }}
      >
        {/* Barra de filtros enxuta em 1 linha */}
        <div className="linha" style={{ alignItems: 'flex-end' }}>
          <div className="campo" style={{ flex: '2 1 240px' }}>
            <label htmlFor="f-q">Trabalhador, CPF, matrícula ou Id</label>
            <input id="f-q" type="search" placeholder="Ex.: Maria, 12345678900 ou ID1…" value={filtros.q} onChange={(e) => set('q', e.target.value)} />
          </div>
          <div className="campo" style={{ flex: '1 1 200px' }}>
            <label htmlFor="f-tipo">Tipo de evento</label>
            <select id="f-tipo" value={filtros.tipo} onChange={(e) => set('tipo', e.target.value)}>
              <option value="">Todos</option>
              {tipos.map((t) => (
                <option key={t.codigo} value={t.codigo}>
                  {t.codigo} — {t.nome}
                </option>
              ))}
            </select>
          </div>
          <div className="campo" style={{ flex: '1 1 160px' }}>
            <label htmlFor="f-sit">Situação</label>
            <select id="f-sit" value={filtros.situacao} onChange={(e) => set('situacao', e.target.value)}>
              <option value="">Todas</option>
              {Object.entries(SITUACAO_EVENTO).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.rotulo}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="botao" aria-expanded={maisFiltros} onClick={() => setMaisFiltros((v) => !v)}>
            {maisFiltros ? 'Menos filtros' : `Mais filtros${qtdExtras ? ` (${qtdExtras})` : ''}`}
          </button>
          <button type="submit" className="botao primario">Pesquisar</button>
        </div>

        {/* Filtros avançados expansíveis */}
        {maisFiltros && (
          <>
            <hr style={{ margin: 0 }} />
            <div className="grade grade-4">
              <Campo rotulo="Código da rubrica" id="f-rub">
                <input id="f-rub" type="text" value={filtros.rubrica} onChange={(e) => set('rubrica', e.target.value)} />
              </Campo>
              <Campo rotulo="Competência inicial" id="f-ini">
                <input id="f-ini" type="month" value={filtros.perIni} onChange={(e) => set('perIni', e.target.value)} />
              </Campo>
              <Campo rotulo="Competência final" id="f-fim">
                <input id="f-fim" type="month" value={filtros.perFim} onChange={(e) => set('perFim', e.target.value)} />
              </Campo>
              <Campo rotulo="Importação nº" id="f-imp">
                <input id="f-imp" type="number" min={1} value={filtros.importacao} onChange={(e) => set('importacao', e.target.value)} />
              </Campo>
            </div>
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <label className="checkbox">
                <input type="checkbox" checked={filtros.todas} onChange={(e) => set('todas', e.target.checked)} />
                <span>Incluir todas as empresas</span>
              </label>
              <button type="button" className="botao pequeno" onClick={limpar}>Limpar filtros</button>
            </div>
          </>
        )}
      </form>

      <section className="cartao">
        {r.carregando && !r.dados ? (
          <Carregando />
        ) : r.erro ? (
          <Erro texto={r.erro} aoTentar={r.recarregar} />
        ) : !r.dados?.itens.length ? (
          <Vazio titulo="Nenhum evento encontrado">
            <p>Ajuste os filtros ou importe XMLs.</p>
          </Vazio>
        ) : (
          <>
            <div className="cartao-titulo">
              <h2 className="num">{total.toLocaleString('pt-BR')} evento(s)</h2>
              <span className="legenda num">
                Exibindo {inicioFaixa.toLocaleString('pt-BR')}–{fimFaixa.toLocaleString('pt-BR')} de {total.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>CPF</th>
                    <th>Matrícula</th>
                    <th>Período / data</th>
                    <th>Retificação</th>
                    <th>Situação</th>
                    <th>XSD</th>
                    <th>Recibo</th>
                  </tr>
                </thead>
                <tbody>
                  {r.dados.itens.map((i) => (
                    <tr
                      key={i.id}
                      className="clicavel"
                      tabIndex={0}
                      onClick={() => (window.location.hash = `#/eventos/${i.id}`)}
                      onKeyDown={(e) => e.key === 'Enter' && (window.location.hash = `#/eventos/${i.id}`)}
                    >
                      <td>
                        <strong>{i.tipo}</strong>
                        <div className="legenda">{i.nome_evento}</div>
                      </td>
                      <td className="num">{fmtCpf(i.cpf) || '—'}</td>
                      <td className="num">{i.matricula ?? '—'}</td>
                      <td className="num">
                        {i.per_apur ? fmtComp(i.per_apur) : data(i.data_ref) || '—'}
                        {i.ind_apuracao === '2' ? ' (13º)' : ''}
                      </td>
                      <td>{i.ind_retif === '2' ? 'Retificador' : i.ind_retif === '1' ? 'Original' : '—'}</td>
                      <td>
                        <Etiqueta classe={SITUACAO_EVENTO[i.situacao]?.classe ?? 'neutra'}>
                          {SITUACAO_EVENTO[i.situacao]?.rotulo ?? i.situacao}
                        </Etiqueta>
                      </td>
                      <td>
                        <Etiqueta classe={STATUS_XSD[i.xsd_status]?.classe ?? 'neutra'}>
                          {STATUS_XSD[i.xsd_status]?.rotulo ?? i.xsd_status}
                        </Etiqueta>
                      </td>
                      <td className="mono pequeno">{i.nr_recibo ?? (i.origem === 'totalizador_no_recibo' ? 'totalizador' : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="linha" style={{ justifyContent: 'space-between', marginTop: 12 }}>
              <span className="legenda num">
                Exibindo {inicioFaixa.toLocaleString('pt-BR')}–{fimFaixa.toLocaleString('pt-BR')} de {total.toLocaleString('pt-BR')}
              </span>
              <div className="linha">
                <button type="button" className="botao pequeno" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
                  Anterior
                </button>
                <button type="button" className="botao pequeno" disabled={pagina * 100 >= total} onClick={() => setPagina(pagina + 1)}>
                  Próxima
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}

interface Detalhe extends Item {
  tag: string;
  namespace: string | null;
  emp_tp: string | null;
  emp_nr: string | null;
  xml: string;
  xsd_mensagem: string | null;
  nr_recibo_retificado: string | null;
  nr_rec_arq_base: string | null;
  chave_natural: string | null;
  hash_conteudo: string;
  criado_em: string;
  arvore: XNode;
  recibo: {
    nr_recibo: string;
    cd_resposta: string | null;
    desc_resposta: string | null;
    dh_processamento: string | null;
    dh_recepcao: string | null;
    protocolo: string | null;
  } | null;
  ocorrencias: Array<{ importacao_id: number; nome_arquivo: string; importado_em: string; caminho: string }>;
  relacionados: Array<{ id: number; evento_id: string; tipo: string; situacao: string; situacao_motivo: string | null }>;
  conflitos: Array<{ id: number; descricao: string; detectado_em: string }>;
}

function filtrarNo(no: XNode, termo: string): XNode | null {
  if (!termo) return no;
  const attrsStr = no.a ? Object.entries(no.a).map(([k, v]) => `${k}=${v}`).join(' ') : '';
  const proprioCasa = `${no.n} ${attrsStr} ${no.t ?? ''}`.toLowerCase().includes(termo);
  if (proprioCasa) return no;
  if (!no.c?.length) return null;
  const filhos = no.c.map((f) => filtrarNo(f, termo)).filter((x): x is XNode => !!x);
  if (!filhos.length) return null;
  return { ...no, c: filhos };
}

function No({ no, nivel = 0, modoAberto }: { no: XNode; nivel?: number; modoAberto: 'padrao' | 'tudo' | 'recolhido' }) {
  const attrs = no.a ? Object.entries(no.a).map(([k, v]) => ` ${k}="${v}"`).join('') : '';
  if (!no.c?.length) {
    return (
      <div className="folha">
        <b>{no.n}</b>
        {attrs}: {no.t ?? ''}
      </div>
    );
  }
  const aberto = modoAberto === 'tudo' ? true : modoAberto === 'recolhido' ? nivel === 0 : nivel < 3;
  return (
    <details open={aberto}>
      <summary>
        <b style={{ color: 'var(--cor-primaria)' }}>{no.n}</b>
        {attrs}
      </summary>
      {no.c.map((f, i) => (
        <No key={i} no={f} nivel={nivel + 1} modoAberto={modoAberto} />
      ))}
    </details>
  );
}

function DetalheEvento({ id }: { id: number }) {
  const { notificar } = useApp();
  const d = useCarregar(() => api.get<Detalhe>(`/api/eventos/${id}`), [id]);
  const [aba, setAba] = useState<'campos' | 'xml'>('campos');
  const [copiadoXml, setCopiadoXml] = useState(false);
  const [modoArvore, setModoArvore] = useState<'padrao' | 'tudo' | 'recolhido'>('padrao');
  const [versaoArvore, setVersaoArvore] = useState(0);
  const [filtroArvore, setFiltroArvore] = useState('');

  useEffect(() => {
    setAba('campos');
    setFiltroArvore('');
    setModoArvore('padrao');
  }, [id]);

  const arvoreFiltrada = useMemo(() => {
    if (!d.dados) return null;
    return filtrarNo(d.dados.arvore, filtroArvore.trim().toLowerCase());
  }, [d.dados, filtroArvore]);

  if (d.carregando && !d.dados) return <Carregando />;
  if (d.erro) return <Erro texto={d.erro} aoTentar={d.recarregar} />;
  const e = d.dados!;
  const sit = SITUACAO_EVENTO[e.situacao];

  const copiarXml = async () => {
    try {
      await navigator.clipboard.writeText(e.xml.replace(/></g, '>\n<'));
      setCopiadoXml(true);
      notificar('XML copiado para a área de transferência.');
      window.setTimeout(() => setCopiadoXml(false), 2000);
    } catch {
      notificar('Não foi possível copiar o XML.', 'erro');
    }
  };

  const alternarArvore = () => {
    setModoArvore((m) => (m === 'tudo' ? 'recolhido' : 'tudo'));
    setVersaoArvore((v) => v + 1);
  };

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <a href="#/eventos" className="pequeno">← Eventos</a>
          <h1 style={{ marginTop: 8 }}>{e.tipo} — {e.nome_evento}</h1>
          <p className="mono">{e.evento_id}</p>
        </div>
        <div className="barra-acoes">
          <Etiqueta classe={sit?.classe ?? 'neutra'}>{sit?.rotulo ?? e.situacao}</Etiqueta>
          <Etiqueta classe={STATUS_XSD[e.xsd_status]?.classe ?? 'neutra'}>{STATUS_XSD[e.xsd_status]?.rotulo ?? e.xsd_status}</Etiqueta>
          <button type="button" className="botao pequeno" onClick={copiarXml}>
            {copiadoXml ? <IconeCheck size={14} /> : <IconeCopiar size={14} />}
            {copiadoXml ? 'XML copiado' : 'Copiar XML'}
          </button>
        </div>
      </div>

      {e.situacao_motivo && <div className={`aviso ${e.situacao === 'ativo' ? 'info' : 'alerta'}`}><div>{e.situacao_motivo}</div></div>}
      {!!e.conflitos.length && (
        <div className="aviso erro">
          <div>
            <strong>Conflito</strong>
            {e.conflitos.map((c) => c.descricao).join(' ')}
          </div>
        </div>
      )}

      <div className="grade grade-2">
        <section className="cartao">
          <h2>Identificação</h2>
          <dl className="detalhes" style={{ marginTop: 12 }}>
            <dt>Leiaute</dt>
            <dd>{e.versao_leiaute ?? '—'} <span className="legenda mono">{e.namespace}</span></dd>
            <dt>Empregador</dt>
            <dd className="num">{e.emp_tp === '1' ? 'CNPJ' : 'CPF'} {e.emp_nr}</dd>
            <dt>Trabalhador</dt>
            <dd className="num">
              {e.cpf ? <a href={`#/trabalhadores/${e.cpf}`}>{fmtCpf(e.cpf)}</a> : '—'} {e.matricula ? `· matrícula ${e.matricula}` : ''}
            </dd>
            <dt>Período / data</dt>
            <dd className="num">{e.per_apur ? fmtComp(e.per_apur) : '—'} {e.data_ref ? `· ${data(e.data_ref)}` : ''}</dd>
            <dt>Retificação</dt>
            <dd>
              {e.ind_retif === '2'
                ? `Retifica o recibo ${e.nr_recibo_retificado}`
                : e.tipo === 'S-3000'
                  ? `Exclui o recibo ${e.nr_recibo_retificado}`
                  : e.ind_retif === '1'
                    ? 'Original'
                    : '—'}
            </dd>
            {e.nr_rec_arq_base && (
              <>
                <dt>Evento de origem</dt>
                <dd className="mono">recibo {e.nr_rec_arq_base}</dd>
              </>
            )}
            <dt>Validação XSD</dt>
            <dd>{e.xsd_mensagem ?? 'Ainda não validado (importe o pacote XSD em Configurações).'}</dd>
            <dt>Hash do conteúdo</dt>
            <dd className="mono pequeno">{e.hash_conteudo}</dd>
          </dl>
        </section>

        <section className="cartao">
          <h2>Recibo e arquivos de origem</h2>
          {e.recibo ? (
            <dl className="detalhes" style={{ marginTop: 12 }}>
              <dt>Nº do recibo</dt>
              <dd className="mono">{e.recibo.nr_recibo}</dd>
              <dt>Resposta</dt>
              <dd>{e.recibo.cd_resposta} {e.recibo.desc_resposta}</dd>
              <dt>Recepção</dt>
              <dd className="num">{dataHora(e.recibo.dh_recepcao)}</dd>
              <dt>Processamento</dt>
              <dd className="num">{dataHora(e.recibo.dh_processamento)}</dd>
              <dt>Protocolo</dt>
              <dd className="mono">{e.recibo.protocolo ?? '—'}</dd>
            </dl>
          ) : (
            <p className="suave" style={{ marginTop: 12 }}>Nenhum recibo deste evento consta nos arquivos importados.</p>
          )}
          <h3 style={{ marginTop: 16 }}>Presente nos arquivos</h3>
          <ul className="pequeno">
            {e.ocorrencias.map((o, i) => (
              <li key={i}>
                <a href={`#/importacoes/${o.importacao_id}`}>Importação nº {o.importacao_id}</a> — <span className="mono">{o.nome_arquivo} › {o.caminho}</span>
              </li>
            ))}
          </ul>
          {!!e.relacionados.length && (
            <>
              <h3 style={{ marginTop: 16 }}>Eventos relacionados (retificação, exclusão, mesma chave)</h3>
              <ul className="pequeno">
                {e.relacionados.map((r) => (
                  <li key={r.id}>
                    <a href={`#/eventos/${r.id}`}>{r.tipo} {r.evento_id}</a> — {SITUACAO_EVENTO[r.situacao]?.rotulo ?? r.situacao}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <section className="cartao pilha">
        <div className="linha" style={{ justifyContent: 'space-between' }}>
          <Tabs abas={[{ id: 'campos', rotulo: 'Campos do evento' }, { id: 'xml', rotulo: 'XML do evento' }]} ativa={aba} aoMudar={setAba} />
          <div className="linha">
            {aba === 'campos' && (
              <>
                <label className="sr-only" htmlFor="filtro-arvore-xml">Filtrar campos na árvore</label>
                <input
                  id="filtro-arvore-xml"
                  type="search"
                  placeholder="Filtrar tag ou valor…"
                  value={filtroArvore}
                  onChange={(ev) => setFiltroArvore(ev.target.value)}
                />
                <button type="button" className="botao pequeno" onClick={alternarArvore}>
                  {modoArvore === 'tudo' ? <IconeColapsar size={14} /> : <IconeExpandir size={14} />}
                  {modoArvore === 'tudo' ? 'Recolher árvore' : 'Expandir árvore'}
                </button>
              </>
            )}
            <button type="button" className="botao pequeno" onClick={copiarXml}>
              {copiadoXml ? <IconeCheck size={14} /> : <IconeCopiar size={14} />}
              {copiadoXml ? 'Copiado' : 'Copiar XML'}
            </button>
          </div>
        </div>

        {aba === 'campos' ? (
          arvoreFiltrada ? (
            <div className="arvore" key={`${versaoArvore}-${filtroArvore ? 'f' : 'n'}`}>
              <No no={arvoreFiltrada} modoAberto={filtroArvore.trim() ? 'tudo' : modoArvore} />
            </div>
          ) : (
            <p className="suave">Nenhum campo corresponde a “{filtroArvore}”.</p>
          )
        ) : (
          <>
            <p className="legenda">
              Conteúdo do evento conforme lido do arquivo (namespaces normalizados). O arquivo original completo pode ser baixado na importação.
            </p>
            <pre className="xml">{e.xml.replace(/></g, '>\n<')}</pre>
          </>
        )}
      </section>
    </>
  );
}
