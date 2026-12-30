import { useEffect, useMemo, useRef, useState } from 'react';
import type { DefinicaoRelatorio, Documento } from '../../../server/src/compartilhado/tipos';
import { api, baixarGet, baixarPost } from '../api';
import {
  Campo,
  Carregando,
  DocumentoView,
  Erro,
  Etiqueta,
  Modal,
  ModalConfirmacao,
  SemEmpresa,
  Skeleton,
  Tabs,
  Vazio,
} from '../componentes';
import { useApp, useCarregar, useRota } from '../contexto';
import { qtd, bytes, competencia as fmtComp, cpf as fmtCpf, dataHora } from '../formato';
import './Relatorios.css';
import { IconeCarteira, IconeUsuarios, IconeGrafico, IconeEscudo, IconeBaixar, IconeImprimir, IconeLixeira, IconeRelatorio, IconeZip } from '../icones';

type Aba = 'gerar' | 'historico' | 'mapa' | 'modelo';

interface Historico {
  id: number;
  tipo: string;
  titulo: string;
  formato: string;
  emp_chave: string;
  competencia: string | null;
  gerado_em: string;
  tamanho: number;
  qtd_pendencias: number;
  nome_arquivo: string;
}

const GRUPOS_RELATORIO = [
  { id: 'folha', titulo: 'Fechamento da folha', icone: IconeCarteira, tipos: ['resumo', 'folha_analitica', 'liquidos', 'movimentos'] },
  { id: 'pessoas', titulo: 'Documentos individuais', icone: IconeUsuarios, tipos: ['recibo', 'extrato', 'ferias', 'rescisao'] },
  { id: 'periodos', titulo: 'Histórico e variações', icone: IconeGrafico, tipos: ['comparativo', 'admissoes_desligamentos', 'remuneracoes_pagamentos', 'rubricas_competencia'] },
  { id: 'auditoria', titulo: 'Auditoria', icone: IconeEscudo, tipos: ['divergencias', 'eventos_ausentes'] },
];
const normalizar = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const aceitaAnual = (d: DefinicaoRelatorio) => d.parametros.some(p => p.id === 'indApuracao');

function lerSessao(chave: string) {
  try {
    const v = sessionStorage.getItem(chave) ?? '';
    sessionStorage.removeItem(chave);
    return v;
  } catch {
    return '';
  }
}

export function Relatorios({ tipo, auto }: { tipo?: string; auto?: boolean }) {
  const { empresa, setEmpresa, empresas, competencia, setCompetencia, competencias } = useApp();
  const [rota] = useRota();
  const [busca, setBusca] = useState('');
  const catalogo = useCarregar(() => api.get<DefinicaoRelatorio[]>('/api/relatorios/catalogo'), []);
  const periodo = auto ? rota[3] : undefined;
  const origem = auto ? rota[4] : undefined;
  if (!empresa) return <SemEmpresa />;
  if ((origem && empresa !== origem) || (periodo && competencia !== periodo)) {
    const conhecida = !origem || empresas.some((e) => e.chave === origem);
    return (
      <div className="cartao pilha rel-outro">
        <h2>O link é de outra empresa ou competência</h2>
        <p>A prévia pedida {periodo ? `é da competência ${fmtComp(periodo)}` : 'pertence a outra empresa'}.</p>
        <div className="linha">
          {conhecida && (
            <button
              type="button"
              className="botao primario"
              onClick={() => {
                if (origem) setEmpresa(origem);
                if (periodo) setCompetencia(periodo);
              }}
            >
              Abrir a prévia do link
            </button>
          )}
          <a href="#/relatorios">Voltar aos relatórios</a>
        </div>
      </div>
    );
  }
  if (catalogo.erro) return <Erro texto={catalogo.erro} aoTentar={catalogo.recarregar} />;
  if (!catalogo.dados) return <Carregando />;
  return (
    <EditorRelatorio
      key={[empresa, competencia, tipo, auto, competencias.join(',')].join('|')}
      catalogo={catalogo.dados}
      tipo={tipo}
      auto={auto}
      buscaRel={busca}
      setBuscaRel={setBusca}
    />
  );
}

const MENSAL = /^\d{4}-(0[1-9]|1[0-2])$/;

function parametrosPadrao(def: DefinicaoRelatorio | undefined, competencia: string, competencias: string[]) {
  const p: Record<string, string | boolean> = {};
  if (!def) return p;
  for (const x of def.parametros) if (x.padrao !== undefined) p[x.id] = x.padrao;
  const mensais = competencias.filter((c) => MENSAL.test(c)).sort();
  p.competencia = MENSAL.test(competencia) ? competencia : (mensais[mensais.length - 1] ?? '');
  if (competencia.length === 4) {
    p.competencia = aceitaAnual(def) ? competencia : '';
    if (aceitaAnual(def)) p.indApuracao = '2';
  }
  if (def.parametros.some((x) => x.id === 'mascararCpf')) p.mascararCpf = true;
  p.perIni = mensais[0] ?? '';
  p.perFim = mensais[mensais.length - 1] ?? '';
  try {
    const trabalhador = sessionStorage.getItem('folha.trabalhador');
    if (trabalhador) p.trabalhador = trabalhador;
  } catch {
    /* sem armazenamento */
  }
  return p;
}

/** Motivo pelo qual a prévia ainda não pode ser gerada, ou vazio se os parâmetros bastam. */
function faltaParametro(def: DefinicaoRelatorio, p: Record<string, string | boolean>) {
  for (const x of def.parametros) {
    if (x.tipo === 'periodo') {
      if (!p.perIni || !p.perFim) return 'Escolha a competência inicial e a final.';
      if (String(p.perIni) > String(p.perFim)) return 'A competência inicial é posterior à final.';
    } else if (x.obrigatorio && !p[x.id]) return `Escolha o parâmetro “${x.rotulo}”.`;
  }
  return '';
}

function EditorRelatorio({ catalogo, tipo, auto, buscaRel, setBuscaRel }: {
  catalogo: DefinicaoRelatorio[]; tipo?: string; auto?: boolean; buscaRel: string; setBuscaRel: (s: string) => void;
}) {
  const { empresa, competencia, competencias, notificar, versaoDados } = useApp();
  const [aba, setAba] = useState<Aba>('gerar');
  const tipoAtual = tipo ?? 'resumo';
  const def = catalogo.find((d) => d.tipo === tipoAtual);
  const [params, gravarParams] = useState(() => parametrosPadrao(def, competencia, competencias));
  const [revisao, setRevisao] = useState(0);
  const [doc, setDoc] = useState<Documento | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const [mostrarOrigem, setMostrarOrigem] = useState(true);
  const [zoom, setZoom] = useState('100');
  const [catalogoAberto, setCatalogoAberto] = useState(false);
  const [exportando, setExportando] = useState('');
  const sequencia = useRef(0);
  const setParams = (p: Record<string, string | boolean>) => {
    sequencia.current++;
    setDoc(null);
    setErro('');
    gravarParams(p);
    setRevisao((v) => v + 1);
  };
  const falta = def ? faltaParametro(def, params) : '';
  const usaTrabalhador = !!def?.parametros.some((p) => p.tipo === 'trabalhador');
  const trabalhadores = useCarregar(
    () => (usaTrabalhador
      ? api.get<Array<{ cpf: string; nome: { v: string | null } }>>(`/api/trabalhadores?empresa=${encodeURIComponent(empresa)}`)
      : Promise.resolve([])),
    [empresa, usaTrabalhador, versaoDados],
  );

  // O trabalhador escolhido no dossiê vale uma vez só.
  useEffect(() => {
    if (!competencias.length) return;
    try {
      sessionStorage.removeItem('folha.trabalhador');
    } catch {
      /* sem armazenamento */
    }
  }, [competencias.length]);

  // Modal de pacote ZIP
  const [modalPacote, setModalPacote] = useState(false);
  const [pacoteFormato, setPacoteFormato] = useState<'pdf' | 'xlsx' | 'ambos'>('pdf');
  const [pacoteTipos, setPacoteTipos] = useState<string[]>(['resumo', 'folha_analitica', 'liquidos', 'divergencias']);
  const [baixandoPacote, setBaixandoPacote] = useState(false);

  const anual = params.indApuracao === '2';
  const pacoteDisponiveis = catalogo.filter((d) => !anual || aceitaAnual(d));
  const selecionados = pacoteTipos.filter((t) => pacoteDisponiveis.some((d) => d.tipo === t));
  const [mascaraPacote, setMascaraPacote] = useState(true);

  const gruposFiltrados = useMemo(() => {
    const termo = normalizar(buscaRel.trim());
    const filtrados = termo
      ? catalogo.filter((d) => normalizar(`${d.titulo} ${d.descricao} ${d.tipo}`).includes(termo))
      : catalogo;
    const alocados = new Set<string>();
    const saida = GRUPOS_RELATORIO.map((g) => {
      const itens = g.tipos
        .map((t) => filtrados.find((d) => d.tipo === t))
        .filter((d): d is DefinicaoRelatorio => !!d);
      itens.forEach((i) => alocados.add(i.tipo));
      return { id: g.id, titulo: g.titulo, itens };
    }).filter((g) => g.itens.length > 0);
    const restantes = filtrados.filter((d) => !alocados.has(d.tipo));
    if (restantes.length) {
      const aud = saida.find((g) => g.id === 'auditoria');
      if (aud) aud.itens.push(...restantes);
      else saida.push({ id: 'outros', titulo: 'Outros', itens: restantes });
    }
    return saida;
  }, [catalogo, buscaRel]);

  const corpo = () => {
    const ids = new Set<string>();
    for (const p of def?.parametros ?? []) {
      if (p.tipo === 'periodo') {
        ids.add('perIni');
        ids.add('perFim');
      } else ids.add(p.id);
    }
    const enviados = Object.fromEntries(Object.entries(params).filter(([k]) => ids.has(k)));
    return { tipo: tipoAtual, parametros: { ...enviados, empresa } };
  };

  // A prévia acompanha os parâmetros: gera sozinha quando estão completos.
  // Cada pedido tem um número; resposta de pedido antigo é descartada.
  useEffect(() => {
    const id = ++sequencia.current;
    if (!def || falta) {
      setGerando(false);
      return;
    }
    setGerando(true);
    setErro('');
    api
      .post<Documento>('/api/relatorios/visualizar', corpo())
      .then((documento) => {
        if (id !== sequencia.current) return;
        setDoc(documento);
        setGerando(false);
      })
      .catch((e: Error) => {
        if (id !== sequencia.current) return;
        setErro(e.message);
        setDoc(null);
        setGerando(false);
      });
    return () => {
      sequencia.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revisao, versaoDados, def?.tipo]);

  // link compartilhável (#/relatorios/<tipo>/previa): leva a tela até o documento
  useEffect(() => {
    if (auto && doc) document.querySelector('article.documento')?.scrollIntoView({ block: 'start' });
  }, [auto, doc]);

  const exportar = async (formato: string) => {
    setExportando(formato);
    try {
      await baixarPost('/api/relatorios/exportar', { ...corpo(), formato }, `${tipoAtual}.${formato}`);
      notificar(`Relatório exportado em ${formato.toUpperCase()} e registrado no histórico.`);
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setExportando('');
    }
  };

  const baixarPacote = async () => {
    const comp = String(params.competencia ?? competencia ?? '');
    if (!empresa || !comp || !selecionados.length) return;
    setBaixandoPacote(true);
    try {
      await baixarPost(
        '/api/relatorios/pacote',
        {
          empresa,
          competencia: params.indApuracao === '2' ? comp.slice(0, 4) : comp,
          indApuracao: String(params.indApuracao ?? '1'),
          tipos: selecionados,
          formato: pacoteFormato,
          mascararCpf: mascaraPacote,
        },
        `pacote-folha-${comp}.zip`,
      );
      notificar('Pacote ZIP gerado com sucesso.');
      setModalPacote(false);
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setBaixandoPacote(false);
    }
  };

  const mensais = competencias.filter((c) => MENSAL.test(c));
  const anos = [...new Set(competencias.map((c) => c.slice(0, 4)))].sort().reverse();
  const opcoesComp = (valor: string, anualAtual: boolean) => {
    const base = anualAtual ? anos : mensais;
    return (valor && !base.includes(valor) ? [valor, ...base] : base).map((c) => (
      <option key={c} value={c}>{fmtComp(c)}</option>
    ));
  };
  const seletorComp = (id: string, rotulo: string, chave: string, vazio: string, anualAtual = false) => (
    <Campo key={chave} rotulo={rotulo} id={id}>
      <select id={id} value={String(params[chave] ?? '')} onChange={(e) => setParams({ ...params, [chave]: e.target.value })}>
        <option value="">{vazio}</option>
        {opcoesComp(String(params[chave] ?? ''), anualAtual)}
      </select>
    </Campo>
  );
  const pendencias = doc?.pendencias.length ?? 0;
  const situacao = exportando
    ? `Gerando arquivo ${exportando.toUpperCase()}…`
    : gerando
      ? 'Gerando a prévia…'
      : erro
        ? 'A prévia não foi gerada.'
        : falta || '';

  return (
    <>
      <div className="cabecalho-pagina nao-imprimir">
        <div>
          <h1>Relatórios da folha</h1>
          <p>Escolha o relatório: a prévia aparece sozinha, com a origem de cada valor.</p>
        </div>
      </div>
      <div className="nao-imprimir">
        <Tabs
          abas={[
            { id: 'gerar', rotulo: 'Gerar' },
            { id: 'historico', rotulo: 'Histórico' },
            { id: 'mapa', rotulo: 'Mapa de campos' },
            { id: 'modelo', rotulo: 'Configurar modelo' },
          ]}
          ativa={aba}
          aoMudar={setAba}
        />
      </div>

      {aba === 'gerar' && (
        <div className="relatorios-layout">
          <aside className={`relatorios-rail nao-imprimir ${catalogoAberto ? 'aberto' : ''}`} aria-label="Lista de relatórios">
            <button type="button" className="botao rel-trocar" aria-expanded={catalogoAberto} onClick={() => setCatalogoAberto((v) => !v)}>
              <IconeRelatorio size={16} />
              {catalogoAberto ? 'Fechar a lista' : `Trocar relatório (${def?.titulo ?? 'escolher'})`}
            </button>
            <label className="sr-only" htmlFor="busca-relatorio">Buscar relatório</label>
            <input
              id="busca-relatorio"
              type="search"
              placeholder="Buscar relatório…"
              value={buscaRel}
              onChange={(e) => setBuscaRel(e.target.value)}
            />
            <nav className="rel-catalogo">
              {gruposFiltrados.map((g) => {
                const Icone = GRUPOS_RELATORIO.find((v) => v.id === g.id)?.icone ?? IconeRelatorio;
                return (
                  <section key={g.id}>
                    <h3><Icone size={16} />{g.titulo}</h3>
                    {g.itens.map((d) => (
                      <a
                        key={d.tipo}
                        href={`#/relatorios/${d.tipo}`}
                        aria-current={d.tipo === tipoAtual ? 'page' : undefined}
                        title={d.descricao}
                        onClick={() => setCatalogoAberto(false)}
                      >
                        {d.titulo}
                      </a>
                    ))}
                  </section>
                );
              })}
              {!gruposFiltrados.length && <p className="pequeno suave">Nenhum relatório com esse nome.</p>}
            </nav>
          </aside>

          <div className="pilha rel-principal">
            {!def && <Erro texto="Este relatório não pertence ao catálogo." />}
            {def && (
              <section className="cartao rel-painel nao-imprimir">
                <div>
                  <h2>{def.titulo}</h2>
                  <p className="legenda">{def.descricao}</p>
                </div>
                <div className="rel-parametros">
                  {def.parametros.flatMap((p) => {
                    const id = `p-${p.id}`;
                    if (p.tipo === 'competencia') {
                      return p.obrigatorio
                        ? [seletorComp(id, p.rotulo, p.id, anual ? 'Escolha o ano' : 'Escolha', anual)]
                        : [seletorComp(id, 'Comparar com', p.id, 'Anterior disponível', anual)];
                    }
                    if (p.tipo === 'periodo') {
                      return [
                        seletorComp('p-ini', 'De', 'perIni', 'Escolha'),
                        seletorComp('p-fim', 'Até', 'perFim', 'Escolha'),
                      ];
                    }
                    if (p.tipo === 'selecao') {
                      return [
                        <Campo key={p.id} rotulo={p.rotulo} id={id}>
                          <select
                            id={id}
                            value={String(params[p.id] ?? '')}
                            onChange={(e) => {
                              const valor = e.target.value;
                              if (p.id !== 'indApuracao') return setParams({ ...params, [p.id]: valor });
                              const ano = String(params.competencia ?? '').slice(0, 4);
                              setParams({ ...params, indApuracao: valor, competenciaBase: '',
                                competencia: valor === '2' ? ano : mensais.find((c) => c.startsWith(ano)) ?? '' });
                            }}
                          >
                            {p.opcoes!.map((o) => (
                              <option key={o.valor} value={o.valor}>{o.rotulo}</option>
                            ))}
                          </select>
                        </Campo>,
                      ];
                    }
                    if (p.tipo === 'booleano') {
                      return [
                        <label key={p.id} className="checkbox rel-marcar">
                          <input
                            type="checkbox"
                            checked={!!params[p.id]}
                            onChange={(e) => setParams({ ...params, [p.id]: e.target.checked })}
                          />
                          <span>{p.rotulo}</span>
                        </label>,
                      ];
                    }
                    const escolhido = String(params[p.id] ?? '');
                    const lista = trabalhadores.dados ?? [];
                    return [
                      <Campo key={p.id} rotulo="Trabalhador" id={id}>
                        <select id={id} value={escolhido} onChange={(e) => setParams({ ...params, [p.id]: e.target.value })}>
                          <option value="">Todos</option>
                          {escolhido && !lista.some((t) => t.cpf === escolhido) && <option value={escolhido}>{fmtCpf(escolhido)}</option>}
                          {lista.map((t) => (
                            <option key={t.cpf} value={t.cpf}>{t.nome.v ? `${t.nome.v} · ${fmtCpf(t.cpf)}` : fmtCpf(t.cpf)}</option>
                          ))}
                        </select>
                      </Campo>,
                    ];
                  })}
                </div>
                {trabalhadores.erro && <Erro texto={trabalhadores.erro} aoTentar={trabalhadores.recarregar} />}
              </section>
            )}

            {def && (
              <div className="toolbar-previa nao-imprimir" role="toolbar" aria-label="Ações do relatório">
                <div className="rel-situacao" role="status" aria-live="polite">
                  {situacao ? (
                    <span>{situacao}</span>
                  ) : doc ? (
                    <>
                      <strong>Prévia pronta</strong>
                      {doc.estatisticas?.trabalhadores !== undefined && <span>{qtd(doc.estatisticas.trabalhadores, 'trabalhador', 'trabalhadores')}</span>}
                      <a href="#/pendencias">{qtd(pendencias, 'pendência', 'pendências')}</a>
                    </>
                  ) : null}
                </div>
                <div className="barra-acoes">
                  {def.formatos.map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={`botao ${f === 'pdf' ? 'primario' : ''}`}
                      disabled={!!exportando || !!falta}
                      onClick={() => exportar(f)}
                    >
                      <IconeBaixar size={15} />
                      {f.toUpperCase()}
                    </button>
                  ))}
                  <button type="button" className="botao" disabled={!doc} onClick={() => window.print()}>
                    <IconeImprimir size={16} />
                    Imprimir
                  </button>
                  <button type="button" className="botao" disabled={!params.competencia} onClick={() => setModalPacote(true)}>
                    <IconeZip size={16} />
                    Pacote ZIP
                  </button>
                </div>
                <div className="rel-leitura">
                  <label className="checkbox">
                    <input type="checkbox" checked={mostrarOrigem} onChange={(e) => setMostrarOrigem(e.target.checked)} />
                    <span>Selos de origem</span>
                  </label>
                  <label className="rel-zoom">
                    <span>Zoom</span>
                    <select value={zoom} onChange={(e) => setZoom(e.target.value)}>
                      <option value="85">85%</option>
                      <option value="100">100%</option>
                      <option value="125">125%</option>
                      <option value="150">150%</option>
                    </select>
                  </label>
                </div>
              </div>
            )}

            {erro && <Erro texto={erro} aoTentar={() => setRevisao((v) => v + 1)} />}
            {gerando && !doc && <Skeleton tipo="documento" linhas={6} />}
            {doc && (
              <div className={`rel-folha rel-zoom-${zoom}`}>
                <DocumentoView doc={doc} mostrarOrigem={mostrarOrigem} />
              </div>
            )}
            {!doc && !gerando && !erro && def && !!falta && (
              <Vazio titulo={falta}>
                <p>{competencias.length ? 'A prévia aparece assim que os parâmetros estiverem completos.' : 'Esta empresa ainda não tem competências importadas.'}</p>
                {!competencias.length && <a className="botao primario" href="#/importacoes">Importar XMLs</a>}
              </Vazio>
            )}
          </div>
        </div>
      )}

      {aba === 'historico' && <HistoricoRelatorios />}
      {aba === 'mapa' && def && <MapaCampos def={def} />}
      {aba === 'modelo' && def && <ConfigModelo def={def} doc={doc} aoSalvar={() => setRevisao((v) => v + 1)} />}

      {modalPacote && (
        <Modal titulo="Baixar pacote de relatórios (ZIP)" aoFechar={() => setModalPacote(false)}>
          <p className="suave">
            Competência: <strong className="num">{fmtComp(String(params.competencia ?? competencia)) || '—'}</strong>
          </p>
          <label className="checkbox"><input type="checkbox" checked={mascaraPacote} onChange={e => setMascaraPacote(e.target.checked)}/> Mascarar CPF no pacote</label>
          <p className="legenda">O pacote inclui todos os trabalhadores do período indicado. Relatórios de intervalo usam somente o mês escolhido.</p>
          <Campo rotulo="Formato" id="rel-pk-fmt">
            <select id="rel-pk-fmt" value={pacoteFormato} onChange={(e) => setPacoteFormato(e.target.value as 'pdf' | 'xlsx' | 'ambos')}>
              <option value="pdf">PDF</option>
              <option value="xlsx">XLSX</option>
              <option value="ambos">PDF e XLSX</option>
            </select>
          </Campo>
          <div className="grade grade-2 rel-pacote">
            {pacoteDisponiveis.map((d) => (
              <label key={d.tipo} className="checkbox">
                <input
                  type="checkbox"
                  checked={pacoteTipos.includes(d.tipo)}
                  onChange={(e) =>
                    setPacoteTipos((prev) => (e.target.checked ? [...prev, d.tipo] : prev.filter((x) => x !== d.tipo)))
                  }
                />
                <span>{d.titulo}</span>
              </label>
            ))}
          </div>
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setModalPacote(false)}>Cancelar</button>
            <button
              type="button"
              className="botao primario"
              disabled={!selecionados.length || baixandoPacote}
              onClick={baixarPacote}
            >
              <IconeZip size={16} />
              {baixandoPacote ? 'Gerando ZIP…' : `Baixar ZIP (${selecionados.length})`}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function HistoricoRelatorios() {
  const { empresa, notificar } = useApp();
  const h = useCarregar(() => api.get<Historico[]>(`/api/relatorios/historico?empresa=${encodeURIComponent(empresa)}`), [empresa]);
  const [excluirItem, setExcluirItem] = useState<Historico | null>(null);
  const [excluindo, setExcluindo] = useState(false);

  const confirmarExclusao = async () => {
    if (!excluirItem) return;
    setExcluindo(true);
    try {
      await api.del(`/api/relatorios/historico/${excluirItem.id}`);
      notificar('Relatório removido do histórico.');
      setExcluirItem(null);
      h.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setExcluindo(false);
    }
  };

  if (h.carregando && !h.dados) return <Carregando />;
  if (h.erro) return <Erro texto={h.erro} aoTentar={h.recarregar} />;
  if (!h.dados?.length) return <Vazio titulo="Nenhum relatório exportado para esta empresa" />;
  return (
    <section className="cartao">
      <p className="legenda">Os arquivos exportados ficam guardados cifrados neste computador e podem ser baixados novamente.</p>
      <div className="tabela-rolagem">
        <table className="dados">
          <thead>
            <tr>
              <th>Relatório</th>
              <th>Formato</th>
              <th>Competência</th>
              <th>Gerado em</th>
              <th className="dir">Pendências</th>
              <th className="dir">Tamanho</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {h.dados.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.titulo}</strong>
                  <div className="legenda mono">{r.nome_arquivo}</div>
                </td>
                <td><Etiqueta classe="neutra">{r.formato.toUpperCase()}</Etiqueta></td>
                <td className="num">{fmtComp(r.competencia) || '—'}</td>
                <td className="num">{dataHora(r.gerado_em)}</td>
                <td className="dir num">{r.qtd_pendencias}</td>
                <td className="dir num">{bytes(r.tamanho)}</td>
                <td className="rel-acoes">
                  <button
                    type="button"
                    className="botao pequeno"
                    onClick={() =>
                      baixarGet(`/api/relatorios/historico/${r.id}/arquivo`, r.nome_arquivo).catch((e) => notificar(e.message, 'erro'))
                    }
                  >
                    <IconeBaixar size={14} />
                    Baixar
                  </button>
                  <button type="button" className="botao pequeno perigo" onClick={() => setExcluirItem(r)}>
                    <IconeLixeira size={14} />
                    Excluir
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ModalConfirmacao
        aberto={!!excluirItem}
        titulo="Excluir relatório do histórico"
        mensagem={`Deseja remover o arquivo “${excluirItem?.nome_arquivo ?? ''}” do histórico local? Os eventos importados não serão afetados.`}
        textoConfirmar="Excluir arquivo"
        perigo
        carregando={excluindo}
        aoConfirmar={confirmarExclusao}
        aoFechar={() => setExcluirItem(null)}
      />
    </section>
  );
}

function MapaCampos({ def }: { def: DefinicaoRelatorio }) {
  const classe = (c: string) => (c.startsWith('XML') ? 'neutra' : c.startsWith('Calc') ? 'info' : 'alerta');
  return (
    <section className="cartao">
      <h2>Mapa de campos — {def.titulo}</h2>
      <p className="suave">
        De onde vem cada informação do relatório: evento e campo do XML, regra de cálculo (com versão) ou complemento do usuário. Campos que não forem encontrados aparecem como “ausente”, nunca como zero.
      </p>
      <div className="tabela-rolagem">
        <table className="dados">
          <thead>
            <tr>
              <th>Campo do relatório</th>
              <th>Origem</th>
              <th>Eventos</th>
              <th>Caminho no XML</th>
              <th>Regra</th>
              <th>Observação</th>
            </tr>
          </thead>
          <tbody>
            {def.mapaCampos.map((m, i) => (
              <tr key={i}>
                <td><strong>{m.campo}</strong></td>
                <td><Etiqueta classe={classe(m.classe)}>{m.classe}</Etiqueta></td>
                <td>{m.eventos ?? '—'}</td>
                <td className="mono pequeno">{m.caminho ?? '—'}</td>
                <td className="pequeno">{m.regra ?? '—'}</td>
                <td className="pequeno">{m.observacao ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ConfigModelo({ def, doc, aoSalvar }: { def: DefinicaoRelatorio; doc: Documento | null; aoSalvar: () => void }) {
  const { notificar } = useApp();
  const m = useCarregar(
    () => api.get<{ titulo?: string; rodape?: string; colunasOcultas?: string[] }>(`/api/relatorios/modelos/${def.tipo}`),
    [def.tipo],
  );
  const [titulo, setTitulo] = useState('');
  const [rodape, setRodape] = useState('');
  const [ocultas, setOcultas] = useState<string[]>([]);
  useEffect(() => {
    setTitulo(m.dados?.titulo ?? '');
    setRodape(m.dados?.rodape ?? '');
    setOcultas(m.dados?.colunasOcultas ?? []);
  }, [m.dados]);
  const colunas = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const b of doc?.tipo === def.tipo ? doc.blocos : []) for (const c of b.tabela?.colunas ?? []) mapa.set(c.id, c.rotulo);
    for (const id of ocultas) if (!mapa.has(id)) mapa.set(id, id);
    return [...mapa];
  }, [doc, def.tipo, ocultas]);
  const salvar = async () => {
    try {
      await api.put(`/api/relatorios/modelos/${def.tipo}`, { titulo, rodape, colunasOcultas: ocultas });
      notificar('Modelo salvo. Vale para as próximas prévias e exportações.');
      aoSalvar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };
  if (m.carregando) return <Carregando />;
  return (
    <section className="cartao pilha">
      <h2>Configurar modelo — {def.titulo}</h2>
      <div className="grade grade-2">
        <Campo rotulo="Título personalizado" id="m-titulo" ajuda={`Em branco usa “${def.titulo}”.`}>
          <input id="m-titulo" type="text" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        </Campo>
        <Campo rotulo="Texto complementar do cabeçalho" id="m-rodape">
          <input id="m-rodape" type="text" value={rodape} onChange={(e) => setRodape(e.target.value)} />
        </Campo>
      </div>
      <div>
        <h3>Colunas das tabelas</h3>
        {!colunas.length ? (
          <p className="suave">Gere uma prévia deste relatório para escolher as colunas visíveis.</p>
        ) : (
          <div className="linha">
            {colunas.map(([id, rotulo]) => (
              <label key={id} className="checkbox">
                <input
                  type="checkbox"
                  checked={!ocultas.includes(id)}
                  onChange={(e) => setOcultas(e.target.checked ? ocultas.filter((x) => x !== id) : [...ocultas, id])}
                />
                <span>{rotulo}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <p className="legenda">
        Nome, CNPJ e logotipo do seu escritório para o cabeçalho dos relatórios: <a href="#/configuracoes/marca">Configurações › Marca</a>.
      </p>
      <div className="linha fim">
        <button type="button" className="botao primario" onClick={salvar}>Salvar modelo</button>
      </div>
    </section>
  );
}
