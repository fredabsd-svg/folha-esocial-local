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
import { bytes, competencia as fmtComp, dataHora, documentoEmpresa } from '../formato';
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
  const { empresa, competencia, competencias } = useApp();
  const [rota] = useRota();
  const [busca, setBusca] = useState('');
  const origem = auto ? rota[4] : undefined;
  const periodo = auto ? rota[3] : undefined;
  if (!empresa) return <SemEmpresa />;
  if ((origem && empresa !== origem) || (periodo && competencia !== periodo)) return (
    <div className="cartao pilha">
      <h2>O link pertence a outra empresa ou competência</h2>
      <p>Selecione a empresa e a competência de origem no topo para abrir a prévia solicitada.</p>
      <a href="#/relatorios">Voltar à central de relatórios</a>
    </div>
  );
  return <EditorRelatorio key={[empresa, competencia, tipo, auto, competencias.join(',')].join('|')}
    tipo={tipo} auto={auto} buscaRel={busca} setBuscaRel={setBusca}/>;
}

function EditorRelatorio({ tipo, auto, buscaRel, setBuscaRel }: {
  tipo?: string; auto?: boolean; buscaRel: string; setBuscaRel: (s: string) => void;
}) {
  const { empresa, competencia, competencias, notificar, versaoDados } = useApp();
  const catalogo = useCarregar(() => api.get<DefinicaoRelatorio[]>('/api/relatorios/catalogo'), []);
  const [aba, setAba] = useState<Aba>('gerar');
  const tipoAtual = tipo ?? 'resumo';
  const def = catalogo.dados?.find((d) => d.tipo === tipoAtual);
  const [params, gravarParams] = useState<Record<string, string | boolean>>({});
  const [doc, setDoc] = useState<Documento | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const [mostrarOrigem, setMostrarOrigem] = useState(true);
  const [exportando, setExportando] = useState('');
  const sequencia = useRef(0);
  const setParams = (p: Record<string, string | boolean>) => {
    sequencia.current++;
    setDoc(null);
    setErro('');
    setGerando(false);
    gravarParams(p);
  };

  // Modal de pacote ZIP
  const [modalPacote, setModalPacote] = useState(false);
  const [pacoteFormato, setPacoteFormato] = useState<'pdf' | 'xlsx' | 'ambos'>('pdf');
  const [pacoteTipos, setPacoteTipos] = useState<string[]>(['resumo', 'folha_analitica', 'liquidos', 'divergencias']);
  const [baixandoPacote, setBaixandoPacote] = useState(false);

  const anual = params.indApuracao === '2';
  const pacoteDisponiveis = (catalogo.dados ?? []).filter(d => !anual || aceitaAnual(d));
  const selecionados = pacoteTipos.filter(tipo => pacoteDisponiveis.some(d => d.tipo === tipo));
  const [mascaraPacote, setMascaraPacote] = useState(true);

  // parâmetros padrão a cada troca de relatório
  useEffect(() => {
    if (!def) return;
    const p: Record<string, string | boolean> = {};
    for (const x of def.parametros) if (x.padrao !== undefined) p[x.id] = x.padrao;
    const mensais = competencias.filter((c) => /^\d{4}-\d{2}$/.test(c)).sort();
    p.competencia = /^\d{4}-\d{2}$/.test(competencia) ? competencia : (mensais[mensais.length - 1] ?? competencia);
    if (competencia.length === 4 && aceitaAnual(def)) {
      p.competencia = competencia;
      p.indApuracao = '2';
    } else if (competencia.length === 4) p.competencia = '';
    if (def.parametros.some(x => x.id === 'mascararCpf')) p.mascararCpf = true;
    p.perIni = mensais[0] ?? '';
    p.perFim = mensais[mensais.length - 1] ?? '';
    const trab = lerSessao('folha.trabalhador');
    if (trab) p.trabalhador = trab;
    setParams(p);
    setDoc(null);
    setErro('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def?.tipo]);


  const gruposFiltrados = useMemo(() => {
    const lista = catalogo.dados ?? [];
    const termo = normalizar(buscaRel.trim());
    const filtrados = termo
      ? lista.filter((d) => normalizar(`${d.titulo} ${d.descricao} ${d.tipo}`).includes(termo))
      : lista;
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
  }, [catalogo.dados, buscaRel]);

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

  const visualizar = async () => {
    const id = ++sequencia.current;
    setGerando(true);
    setErro('');
    try {
      const documento = await api.post<Documento>('/api/relatorios/visualizar', corpo());
      if (id === sequencia.current) setDoc(documento);
    } catch (e) {
      if (id !== sequencia.current) return;
      setErro((e as Error).message);
      setDoc(null);
    } finally {
      if (id === sequencia.current) setGerando(false);
    }
  };

  // #/relatorios/<tipo>/previa abre a prévia diretamente (link compartilhável)
  const [autoFeito, setAutoFeito] = useState(false);
  useEffect(() => {
    if (auto && def && empresa && params.competencia && !autoFeito) {
      setAutoFeito(true);
      visualizar();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, def?.tipo, empresa, params.competencia, autoFeito]);

  useEffect(() => {
    if (auto && doc) document.querySelector('article.documento')?.scrollIntoView({ block: 'start' });
  }, [auto, doc]);

  // atualiza a prévia depois de complementar um dado
  useEffect(() => {
    if (doc) visualizar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versaoDados]);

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

  if (!empresa) return <SemEmpresa />;
  if (catalogo.carregando) return <Carregando />;
  if (catalogo.erro) return <Erro texto={catalogo.erro} />;

  return (
    <>
      <div className="cabecalho-pagina nao-imprimir">
        <div>
          <h1>Relatórios da folha</h1>
          <p>Confira os valores por trabalhador, veja a origem de cada lançamento e exporte os documentos.</p>
        </div>
      </div>
      <div className="nao-imprimir">
        <Tabs
          abas={[
            { id: 'gerar', rotulo: 'Catálogo' },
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
          {/* Rail lateral esquerdo */}
          <aside className="relatorios-rail nao-imprimir" aria-label="Lista de relatórios">
            <label className="sr-only" htmlFor="busca-relatorio">Buscar relatório</label>
            <input
              id="busca-relatorio"
              type="search"
              placeholder="Filtrar relatórios…"
              value={buscaRel}
              onChange={(e) => setBuscaRel(e.target.value)}
            />
            <nav className="rel-catalogo">
              {gruposFiltrados.map(g => {
                const Icone = GRUPOS_RELATORIO.find(v => v.id === g.id)?.icone ?? IconeRelatorio;
                return <section key={g.id}>
                  <h3><Icone size={16}/>{g.titulo}</h3>
                  {g.itens.map(d => (
                    <a key={d.tipo} href={`#/relatorios/${d.tipo}`} aria-current={d.tipo === tipoAtual ? 'page' : undefined} title={d.descricao}>
                      {d.titulo}
                    </a>
                  ))}
                </section>;
              })}
              {!gruposFiltrados.length && <p className="pequeno suave">Nenhum relatório encontrado.</p>}
            </nav>
          </aside>

          {/* Painel direito: parâmetros + toolbar sticky + documento */}
          <div className="pilha" style={{ minWidth: 0 }}>
            {!def && <Erro texto="Este relatório não pertence ao catálogo." />}
            {def && (
              <form
                id="form-relatorio"
                className="cartao pilha nao-imprimir"
                onSubmit={(e) => {
                  e.preventDefault();
                  visualizar();
                }}
              >
                <div className="cartao-titulo" style={{ marginBottom: 0 }}>
                  <div>
                    <h2>{def.titulo}</h2>
                    <span className="legenda">{def.descricao}</span>
                  </div>
                  <span className="legenda num">{documentoEmpresa(empresa)}</span>
                </div>
                <div className="grade rel-parametros">
                  {def.parametros.flatMap((p) => {
                    const id = `p-${p.id}`;
                    if (p.tipo === 'competencia') {
                      return [
                        <Campo
                          key={p.id}
                          rotulo={p.rotulo}
                          id={id}
                          ajuda={params.indApuracao === '2' ? 'Para 13º, use o ano (AAAA).' : undefined}
                        >
                          {params.indApuracao === '2' ? (
                            <input
                              id={id}
                              type="text"
                              inputMode="numeric"
                              value={String(params[p.id] ?? '').slice(0, 4)}
                              pattern="[0-9]{4}" maxLength={4} required={!!p.obrigatorio}
                              onChange={(e) => setParams({ ...params, [p.id]: e.target.value })}
                            />
                          ) : (
                            <input
                              id={id}
                              type="month"
                              value={String(params[p.id] ?? '')}
                              onChange={(e) => setParams({ ...params, [p.id]: e.target.value })}
                              required={!!p.obrigatorio}
                            />
                          )}
                        </Campo>,
                      ];
                    }
                    if (p.tipo === 'periodo') {
                      return [
                        <Campo key={`${p.id}-ini`} rotulo="Competência inicial" id="p-ini">
                          <input
                            id="p-ini"
                            type="month"
                            value={String(params.perIni ?? '')}
                            onChange={(e) => setParams({ ...params, perIni: e.target.value })}
                            required
                          />
                        </Campo>,
                        <Campo key={`${p.id}-fim`} rotulo="Competência final" id="p-fim">
                          <input
                            id="p-fim"
                            type="month"
                            value={String(params.perFim ?? '')}
                            onChange={(e) => setParams({ ...params, perFim: e.target.value })}
                            required
                          />
                        </Campo>,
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
                              const ano = String(params.competencia ?? '').slice(0,4);
                              setParams({ ...params, indApuracao: valor, competenciaBase: '',
                                competencia: valor === '2' ? ano : competencias.find(c => c.length === 7 && c.startsWith(ano)) ?? '' });
                            }}
                          >
                            {p.opcoes!.map((o) => (
                              <option key={o.valor} value={o.valor}>
                                {o.rotulo}
                              </option>
                            ))}
                          </select>
                        </Campo>,
                      ];
                    }
                    if (p.tipo === 'booleano') {
                      return [
                        <div key={p.id} className="campo" style={{ justifyContent: 'flex-end' }}>
                          <label className="checkbox">
                            <input
                              type="checkbox"
                              checked={!!params[p.id]}
                              onChange={(e) => setParams({ ...params, [p.id]: e.target.checked })}
                            />
                            <span>{p.rotulo}</span>
                          </label>
                        </div>,
                      ];
                    }
                    return [
                      <Campo key={p.id} rotulo={p.rotulo} id={id} ajuda="Deixe vazio para todos.">
                        <input
                          id={id}
                          type="search"
                          value={String(params[p.id] ?? '')}
                          onChange={(e) => setParams({ ...params, [p.id]: e.target.value })}
                        />
                      </Campo>,
                    ];
                  })}
                </div>
              </form>
            )}

            {/* Toolbar Sticky de ações da prévia */}
            {def && (
              <div className="toolbar-previa nao-imprimir" role="toolbar" aria-label="Ações do relatório">
                <div className="barra-acoes">
                  <button type="submit" form="form-relatorio" className="botao primario" disabled={gerando}>
                    <IconeRelatorio size={16} />
                    {gerando ? 'Gerando…' : 'Visualizar prévia'}
                  </button>
                  <button type="button" className="botao" disabled={!doc} onClick={() => window.print()}>
                    <IconeImprimir size={16} />
                    Imprimir
                  </button>
                  {def.formatos.map((f) => (
                    <button key={f} type="button" className="botao" disabled={!!exportando} onClick={() => { if (document.querySelector<HTMLFormElement>('#form-relatorio')?.reportValidity()) exportar(f); }}>
                      <IconeBaixar size={15} />
                      {exportando === f ? 'Gerando…' : f.toUpperCase()}
                    </button>
                  ))}
                  <button type="button" className="botao" disabled={!params.competencia} onClick={() => setModalPacote(true)}>
                    <IconeZip size={16} />
                    Pacote ZIP
                  </button>
                </div>
                <label className="checkbox">
                  <input type="checkbox" checked={mostrarOrigem} onChange={(e) => setMostrarOrigem(e.target.checked)} />
                  <span>Selos de origem</span>
                </label>
              </div>
            )}

            {erro && <Erro texto={erro} />}
            {gerando && !doc && <Skeleton tipo="documento" linhas={6} />}
            {doc && <div className="rel-ficha nao-imprimir">
              <strong>{doc.titulo}</strong>
              <span>{doc.competencia ? fmtComp(doc.competencia) : fmtComp(String(doc.parametros.perIni)) + ' – ' + fmtComp(String(doc.parametros.perFim))}</span>
              {doc.estatisticas?.trabalhadores !== undefined && <span>{doc.estatisticas.trabalhadores} trabalhador(es)</span>}
              <a href="#/pendencias">{doc.pendencias.length} pendência(s)</a>
            </div>}
            {doc && <DocumentoView doc={doc} mostrarOrigem={mostrarOrigem} />}
            {!doc && !gerando && !erro && def && (
              <Vazio titulo="Escolha os parâmetros e clique em “Visualizar prévia”">
                <p>A prévia mostra de onde vem cada valor. Valores ausentes podem ser complementados clicando no selo “AUSENTE”.</p>
              </Vazio>
            )}
          </div>
        </div>
      )}

      {aba === 'historico' && <HistoricoRelatorios />}
      {aba === 'mapa' && def && <MapaCampos def={def} />}
      {aba === 'modelo' && def && <ConfigModelo def={def} doc={doc} />}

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
          <div className="grade grade-2" style={{ gap: 'var(--e2)' }}>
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
  if (h.erro) return <Erro texto={h.erro} />;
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
                <td className="linha">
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

function ConfigModelo({ def, doc }: { def: DefinicaoRelatorio; doc: Documento | null }) {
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
          <div className="linha" style={{ marginTop: 8 }}>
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
