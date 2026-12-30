import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../api';
import { Campo, Carregando, Erro, Etiqueta, Tabs, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { qtd, competencia as fmtComp, cpf as fmtCpf, data, dataHora, SITUACAO_EVENTO, STATUS_XSD } from '../formato';
import { IconeCheck, IconeColapsar, IconeCopiar, IconeExpandir } from '../icones';
import './Eventos.css';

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

const MENSAL = /^\d{4}-\d{2}$/;

export function Eventos({ id }: { id?: string }) {
  if (id) return <DetalheEvento id={Number(id)} />;
  return <ListaEventos />;
}

interface Filtros {
  tipo: string;
  situacao: string;
  q: string;
  rubrica: string;
  perIni: string;
  perFim: string;
  importacao: string;
  todas: boolean;
}

const SEM_FILTRO: Filtros = { tipo: '', situacao: '', q: '', rubrica: '', perIni: '', perFim: '', importacao: '', todas: false };
const POR_PAGINA = 100;

// Só em memória (o termo pode ser nome ou CPF): mantém a pesquisa ao voltar do detalhe.
let memoria: { filtros: Filtros; pagina: number; empresa: string } | null = null;

/** "08/2026" ou "2026-08" para "2026-08"; null se não for um mês válido. */
function lerMes(texto: string): string | null {
  const t = texto.trim();
  if (!t) return '';
  const m = /^(\d{1,2})\/(\d{4})$/.exec(t);
  const iso = m ? `${m[2]}-${m[1].padStart(2, '0')}` : t;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(iso) ? iso : null;
}

function filtrosIniciais(): { filtros: Filtros; vindoDeFora: boolean } {
  let tipo = '';
  let importacao = '';
  try {
    tipo = sessionStorage.getItem('folha.filtroTipo') ?? '';
    importacao = sessionStorage.getItem('folha.filtroImportacao') ?? '';
  } catch {
    /* sem armazenamento */
  }
  if (tipo || importacao) return { filtros: { ...SEM_FILTRO, tipo, importacao }, vindoDeFora: true };
  return { filtros: memoria?.filtros ?? SEM_FILTRO, vindoDeFora: false };
}

function ListaEventos() {
  const { empresa, versaoDados } = useApp();
  const catalogo = useCarregar(() => api.get<{ eventos: Record<string, { codigo: string; nome: string }> }>('/api/catalogo'), []);
  const [inicial] = useState(filtrosIniciais);
  const [filtros, setFiltros] = useState<Filtros>(inicial.filtros);
  const [aplicados, setAplicados] = useState<Filtros>(inicial.filtros);
  const [maisFiltros, setMaisFiltros] = useState(() => !!(inicial.filtros.rubrica || inicial.filtros.perIni || inicial.filtros.perFim));
  const [erroMes, setErroMes] = useState('');
  const [paginacao, setPaginacao] = useState(() => ({
    pagina: !inicial.vindoDeFora && memoria?.empresa === empresa ? memoria.pagina : 1,
    empresa,
  }));
  // trocar de empresa volta para a primeira página
  const pagina = paginacao.empresa === empresa ? paginacao.pagina : 1;
  const setPagina = (n: number) => setPaginacao({ pagina: n, empresa });

  useEffect(() => {
    try {
      sessionStorage.removeItem('folha.filtroTipo');
      sessionStorage.removeItem('folha.filtroImportacao');
    } catch {
      /* sem armazenamento */
    }
  }, []);
  useEffect(() => {
    memoria = { filtros: aplicados, pagina, empresa };
  }, [aplicados, pagina, empresa]);

  const r = useCarregar(
    () =>
      api.get<{ total: number; pagina: number; itens: Item[] }>(
        `/api/eventos${qs({ ...aplicados, todas: undefined, empresa: aplicados.todas || aplicados.importacao ? undefined : empresa, pagina })}`,
      ),
    [aplicados, pagina, empresa, versaoDados],
  );

  const set = <K extends keyof Filtros>(k: K, v: Filtros[K]) => setFiltros((f) => ({ ...f, [k]: v }));
  const aplicar = (f: Filtros) => {
    const perIni = lerMes(f.perIni);
    const perFim = lerMes(f.perFim);
    setFiltros(f);
    if (perIni === null || perFim === null) {
      setMaisFiltros(true);
      return setErroMes('Informe o mês como MM/AAAA, por exemplo 08/2026.');
    }
    setErroMes('');
    setAplicados({ ...f, q: f.q.trim(), rubrica: f.rubrica.trim(), perIni, perFim });
    setPagina(1);
  };
  const tipos = Object.values(catalogo.dados?.eventos ?? {}).sort((a, b) => a.codigo.localeCompare(b.codigo));

  const ativos: Array<[keyof Filtros, string]> = [];
  if (aplicados.q) ativos.push(['q', `Busca: ${aplicados.q}`]);
  if (aplicados.tipo) ativos.push(['tipo', `Tipo: ${aplicados.tipo}`]);
  if (aplicados.situacao) ativos.push(['situacao', `Situação: ${SITUACAO_EVENTO[aplicados.situacao]?.rotulo ?? aplicados.situacao}`]);
  if (aplicados.rubrica) ativos.push(['rubrica', `Rubrica: ${aplicados.rubrica}`]);
  if (aplicados.perIni) ativos.push(['perIni', `De ${fmtComp(aplicados.perIni)}`]);
  if (aplicados.perFim) ativos.push(['perFim', `Até ${fmtComp(aplicados.perFim)}`]);
  if (aplicados.importacao) ativos.push(['importacao', `Importação nº ${aplicados.importacao}`]);
  if (aplicados.todas) ativos.push(['todas', 'Todas as empresas']);

  const total = r.dados?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const inicio = total ? (pagina - 1) * POR_PAGINA + 1 : 0;
  const fim = Math.min(pagina * POR_PAGINA, total);
  const n = (v: number) => v.toLocaleString('pt-BR');

  const paginador = paginas > 1 && (
    <nav className="ev-paginas" aria-label="Páginas de eventos">
      <button type="button" className="botao pequeno" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button>
      <span className="legenda num">Página {n(pagina)} de {n(paginas)}</span>
      <button type="button" className="botao pequeno" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Próxima</button>
    </nav>
  );

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Eventos</h1>
          <p>Tudo o que foi lido dos XMLs, inclusive o que foi retificado, excluído ou substituído.</p>
        </div>
      </div>

      <form
        className="cartao pilha ev-filtros"
        onSubmit={(e) => {
          e.preventDefault();
          aplicar(filtros);
        }}
      >
        <div className="ev-barra">
          <div className="campo ev-busca">
            <label htmlFor="f-q">Trabalhador, CPF, matrícula ou Id</label>
            <input id="f-q" type="search" placeholder="Ex.: Maria ou 123.456.789-00" value={filtros.q} onChange={(e) => set('q', e.target.value)} />
          </div>
          <div className="campo">
            <label htmlFor="f-tipo">Tipo de evento</label>
            <select id="f-tipo" value={filtros.tipo} onChange={(e) => aplicar({ ...filtros, tipo: e.target.value })}>
              <option value="">Todos</option>
              {tipos.map((t) => (
                <option key={t.codigo} value={t.codigo}>{t.codigo} · {t.nome}</option>
              ))}
            </select>
          </div>
          <div className="campo">
            <label htmlFor="f-sit">Situação</label>
            <select id="f-sit" value={filtros.situacao} onChange={(e) => aplicar({ ...filtros, situacao: e.target.value })}>
              <option value="">Todas</option>
              {Object.entries(SITUACAO_EVENTO).map(([k, v]) => (
                <option key={k} value={k}>{v.rotulo}</option>
              ))}
            </select>
          </div>
          <button type="button" className="botao" aria-expanded={maisFiltros} onClick={() => setMaisFiltros((v) => !v)}>
            {maisFiltros ? 'Menos filtros' : 'Mais filtros'}
          </button>
          <button type="submit" className="botao primario">Pesquisar</button>
        </div>

        {maisFiltros && (
          <div className="ev-barra ev-avancados">
            <Campo rotulo="Código da rubrica" id="f-rub">
              <input id="f-rub" type="text" value={filtros.rubrica} onChange={(e) => set('rubrica', e.target.value)} />
            </Campo>
            <Campo rotulo="Do mês (MM/AAAA)" id="f-ini">
              <input id="f-ini" type="text" inputMode="numeric" placeholder="06/2026" value={MENSAL.test(filtros.perIni) ? fmtComp(filtros.perIni) : filtros.perIni} onChange={(e) => set('perIni', e.target.value)} />
            </Campo>
            <Campo rotulo="Até o mês (MM/AAAA)" id="f-fim">
              <input id="f-fim" type="text" inputMode="numeric" placeholder="09/2026" value={MENSAL.test(filtros.perFim) ? fmtComp(filtros.perFim) : filtros.perFim} onChange={(e) => set('perFim', e.target.value)} />
            </Campo>
            <label className="checkbox">
              <input type="checkbox" checked={filtros.todas} onChange={(e) => aplicar({ ...filtros, todas: e.target.checked })} />
              <span>Incluir todas as empresas</span>
            </label>
          </div>
        )}
        {erroMes && <Erro texto={erroMes} />}
        {!!ativos.length && (
          <div className="ev-ativos">
            <span className="legenda">Filtrando por</span>
            {ativos.map(([k, rotulo]) => (
              <button key={k} type="button" className="ev-ficha" aria-label={`Remover filtro ${rotulo}`} onClick={() => aplicar({ ...filtros, [k]: SEM_FILTRO[k] })}>
                {rotulo} <span aria-hidden="true">×</span>
              </button>
            ))}
            <button type="button" className="botao link" onClick={() => aplicar(SEM_FILTRO)}>Limpar tudo</button>
          </div>
        )}
      </form>

      <section className="cartao" aria-busy={r.carregando}>
        {r.carregando && !r.dados ? (
          <Carregando />
        ) : r.erro ? (
          <Erro texto={r.erro} aoTentar={r.recarregar} />
        ) : !r.dados?.itens.length ? (
          ativos.length || pagina > 1 ? (
            <Vazio titulo="Nenhum evento com estes filtros">
              <button type="button" className="botao" onClick={() => aplicar(SEM_FILTRO)}>Limpar filtros</button>
            </Vazio>
          ) : (
            <Vazio titulo="Nenhum evento importado">
              <p>Importe o ZIP do eSocial Download ou XMLs avulsos.</p>
              <a className="botao primario" href="#/importacoes">Importar XMLs</a>
            </Vazio>
          )
        ) : (
          <>
            <div className="cartao-titulo">
              <h2 className="num">{qtd(total, 'evento', 'eventos')}</h2>
              <span className="legenda num">{paginas > 1 ? `Mostrando ${n(inicio)} a ${n(fim)} · ${POR_PAGINA} por página` : 'Todos na tela'}</span>
            </div>
            <div className="tabela-rolagem">
              <table className="dados ev-tabela">
                <thead>
                  <tr>
                    <th>Evento</th>
                    <th>Trabalhador</th>
                    <th>Período ou data</th>
                    <th>Situação</th>
                    <th className="ev-recibo">Recibo</th>
                  </tr>
                </thead>
                <tbody>
                  {r.dados.itens.map((i) => (
                    <tr key={i.id} className="clicavel" onClick={() => (window.location.hash = `#/eventos/${i.id}`)}>
                      <td className="ev-tipo">
                        <a href={`#/eventos/${i.id}`} onClick={(e) => e.stopPropagation()}><strong>{i.tipo}</strong></a>
                        <div className="legenda ev-nome" title={i.nome_evento}>{i.nome_evento}</div>
                      </td>
                      <td className="num ev-fixo">
                        {fmtCpf(i.cpf) || '—'}
                        {i.matricula && <div className="legenda">matrícula {i.matricula}</div>}
                      </td>
                      <td className="num ev-fixo">
                        {i.per_apur ? fmtComp(i.per_apur) : data(i.data_ref) || '—'}
                        {i.ind_apuracao === '2' ? ' (13º)' : ''}
                        {i.ind_retif === '2' && <div className="legenda">retificador</div>}
                      </td>
                      <td>
                        <Etiqueta classe={SITUACAO_EVENTO[i.situacao]?.classe ?? 'neutra'}>
                          {SITUACAO_EVENTO[i.situacao]?.rotulo ?? i.situacao}
                        </Etiqueta>
                        {(i.xsd_status === 'invalido' || i.xsd_status === 'erro_validacao') && (
                          <Etiqueta classe={STATUS_XSD[i.xsd_status].classe}>{STATUS_XSD[i.xsd_status].rotulo}</Etiqueta>
                        )}
                      </td>
                      <td className="mono pequeno ev-fixo ev-recibo">{i.nr_recibo ?? (i.origem === 'totalizador_no_recibo' ? 'totalizador' : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {paginador}
          </>
        )}
      </section>
    </>
  );
}

const ROTULO_CAMPO: Record<string, string> = {
  nmTrab: 'Nome', cpfTrab: 'CPF', cpfBenef: 'CPF do beneficiário', matricula: 'Matrícula', codCateg: 'Categoria (código)',
  perApur: 'Período de apuração', indApuracao: 'Apuração', dtAdm: 'Admissão', dtDeslig: 'Data do desligamento', dtTerm: 'Data do término',
  mtvDeslig: 'Motivo do desligamento (código)', nmCargo: 'Cargo', CBOCargo: 'CBO', vrSalFx: 'Salário', dtAlteracao: 'Data da alteração',
  dtEf: 'Data de efeito', dtIniAfast: 'Início do afastamento', codMotAfast: 'Motivo do afastamento (código)', dtTermAfast: 'Fim do afastamento',
  dtPgto: 'Data do pagamento', vrLiq: 'Valor líquido', nrRecArqBase: 'Recibo do evento de origem',
};

/** Primeiros valores de cada campo conhecido, na ordem do XML. Só exibe o que veio no arquivo. */
function lerPrincipais(raiz: XNode) {
  const campos = new Map<string, Set<string>>();
  const verbas: Array<{ cod: string; qtd?: string; valor?: string }> = [];
  const visitar = (no: XNode) => {
    const filho = (nome: string) => no.c?.find((f) => f.n === nome)?.t;
    const cod = filho('codRubr');
    if (cod && filho('vrRubr') !== undefined) verbas.push({ cod, qtd: filho('qtdRubr'), valor: filho('vrRubr') });
    if (no.t && ROTULO_CAMPO[no.n]) {
      const valores = campos.get(no.n) ?? new Set<string>();
      valores.add(no.t);
      campos.set(no.n, valores);
    }
    no.c?.forEach(visitar);
  };
  visitar(raiz);
  return { campos, verbas };
}

function traduzir(campo: string, v: string) {
  if (campo === 'cpfTrab' || campo === 'cpfBenef') return fmtCpf(v);
  if (campo === 'perApur') return fmtComp(v);
  if (campo === 'indApuracao') return v === '1' ? 'Mensal' : v === '2' ? 'Anual (13º)' : v;
  if (/^dt/.test(campo)) return data(v);
  if (campo === 'vrSalFx' || campo === 'vrLiq') return dinheiro(v);
  return v;
}

function dinheiro(v?: string) {
  if (v === undefined) return '—';
  const num = Number(v);
  return Number.isFinite(num) ? num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : v;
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
        <b className="ev-grupo">{no.n}</b>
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

  const principais = useMemo(() => (d.dados ? lerPrincipais(d.dados.arvore) : null), [d.dados]);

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

  const historico = e.relacionados.length
    ? [...e.relacionados, { id: e.id, evento_id: e.evento_id, tipo: e.tipo, situacao: e.situacao, situacao_motivo: e.situacao_motivo }].sort((x, y) => x.id - y.id)
    : [];

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <a href="#/eventos" className="pequeno">← Eventos</a>
          <h1 className="ev-titulo">{e.tipo} · {e.nome_evento}</h1>
          <p className="mono">{e.evento_id}</p>
        </div>
        <div className="barra-acoes">
          <Etiqueta classe={sit?.classe ?? 'neutra'}>{sit?.rotulo ?? e.situacao}</Etiqueta>
          <Etiqueta classe={STATUS_XSD[e.xsd_status]?.classe ?? 'neutra'}>{STATUS_XSD[e.xsd_status]?.rotulo ?? e.xsd_status}</Etiqueta>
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

      {principais && (principais.campos.size > 0 || principais.verbas.length > 0) && (
        <section className="cartao pilha">
          <h2>Dados principais</h2>
          <dl className="ev-principais">
            {[...principais.campos].map(([campo, valores]) => (
              <div key={campo}>
                <dt>{ROTULO_CAMPO[campo]}</dt>
                <dd className="num">{[...valores].map((v) => traduzir(campo, v)).join(' · ')}</dd>
              </div>
            ))}
          </dl>
          {!!principais.verbas.length && (
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr><th>Rubrica</th><th className="dir">Quantidade</th><th className="dir">Valor no XML</th></tr>
                </thead>
                <tbody>
                  {principais.verbas.map((v, i) => (
                    <tr key={i}>
                      <td className="num">{v.cod}</td>
                      <td className="dir num">{v.qtd ? Number(v.qtd).toLocaleString('pt-BR') : '—'}</td>
                      <td className="dir num">{dinheiro(v.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {!!historico.length && (
        <section className="cartao pilha">
          <h2>Histórico de retificação e exclusão</h2>
          <ol className="ev-historico">
            {historico.map((h) => (
              <li key={h.id} aria-current={h.id === e.id ? 'true' : undefined}>
                <Etiqueta classe={SITUACAO_EVENTO[h.situacao]?.classe ?? 'neutra'}>{SITUACAO_EVENTO[h.situacao]?.rotulo ?? h.situacao}</Etiqueta>
                {h.id === e.id ? <strong>{h.tipo} (este evento)</strong> : <a href={`#/eventos/${h.id}`}>{h.tipo} · abrir</a>}
                <span className="mono pequeno">{h.evento_id}</span>
                {h.situacao_motivo && <span className="legenda">{h.situacao_motivo}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="grade grade-2 ev-detalhe">
        <section className="cartao">
          <h2>Identificação</h2>
          <dl className="detalhes">
            <dt>Empregador</dt>
            <dd className="num">{e.emp_tp === '1' ? 'CNPJ' : 'CPF'} {e.emp_nr}</dd>
            <dt>Trabalhador</dt>
            <dd className="num">
              {e.cpf ? <a href={`#/trabalhadores/${e.cpf}`}>{fmtCpf(e.cpf)}</a> : '—'} {e.matricula ? `· matrícula ${e.matricula}` : ''}
            </dd>
            <dt>Período ou data</dt>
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
            <dt>Leiaute</dt>
            <dd>{e.versao_leiaute ?? '—'} <span className="legenda mono">{e.namespace}</span></dd>
            <dt>Validação XSD</dt>
            <dd>{e.xsd_mensagem ?? 'Ainda não validado (importe o pacote XSD em Configurações).'}</dd>
            <dt>Hash do conteúdo</dt>
            <dd className="mono pequeno">{e.hash_conteudo}</dd>
          </dl>
        </section>

        <section className="cartao">
          <h2>Recibo e arquivos de origem</h2>
          {e.recibo ? (
            <dl className="detalhes">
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
            <p className="suave">Nenhum recibo deste evento consta nos arquivos importados.</p>
          )}
          <h3 className="ev-sub">Presente nos arquivos</h3>
          <ul className="pequeno">
            {e.ocorrencias.map((o, i) => (
              <li key={i}>
                <a href={`#/importacoes/${o.importacao_id}`}>Importação nº {o.importacao_id}</a> · <span className="mono">{o.nome_arquivo} › {o.caminho}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="cartao pilha">
        <div className="linha ev-xml-barra">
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
