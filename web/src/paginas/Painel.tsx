import { useMemo, useState } from 'react';
import { api, baixarPost, qs } from '../api';
import { Campo, CartaoKpi, Erro, Etiqueta, Modal, Skeleton } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, dataHora, documentoEmpresa, moeda } from '../formato';
import { BarraCobertura, GraficoBarrasHorizontais, GraficoEvolucaoFolha } from '../graficos';
import {
  IconeAlerta,
  IconeBusca,
  IconeCarteira,
  IconeGrafico,
  IconeNuvemDownload,
  IconePainel,
  IconeRelatorio,
  IconeUpload,
  IconeUsuarios,
  IconeZip,
} from '../icones';

interface ResumoComp {
  competencia: string;
  trabalhadores: number;
  proventos: number;
  descontos: number;
  liquido: number;
  pago: number | null;
  demonstrativos: number;
  pagamentosIdentificados: number;
  conciliados: number;
  incompletos: number;
  totaisParciais: boolean;
  divergencias: number;
  pendencias: number;
  fechamento: string;
}

interface DadosPainel {
  geral: { empresas: number; importacoes: number; eventos: number; eventosInativos: number; relatorios: number };
  ultimasImportacoes: Array<{
    id: number;
    nome_arquivo: string;
    importado_em: string;
    status: string;
    qtd_eventos: number;
    qtd_eventos_novos: number;
    periodo_inicio: string | null;
    periodo_fim: string | null;
  }>;
  empresa?: {
    porTipo: Array<{ tipo: string; n: number }>;
    competencias: string[];
    resumo: ResumoComp[];
    totalPeriodos: number;
  };
}

interface Cobertura {
  s1000: number;
  s1010: number;
  rubricasDoRecibo: number;
  s2200: number;
  razaoSocial: boolean;
  trabalhadoresSemCadastro: number;
  rubricasSemDescricao: number;
}

const TIPOS_PACOTE_PADRAO: Array<{ id: string; rotulo: string }> = [
  { id: 'folha_analitica', rotulo: 'Folha analítica' },
  { id: 'resumo', rotulo: 'Resumo mensal da folha' },
  { id: 'liquidos', rotulo: 'Relação geral dos líquidos' },
  { id: 'extrato', rotulo: 'Extrato mensal' },
  { id: 'movimentos', rotulo: 'Movimentos' },
  { id: 'recibo', rotulo: 'Recibo de pagamento' },
  { id: 'comparativo', rotulo: 'Comparativo de competências' },
  { id: 'divergencias', rotulo: 'Divergências' },
  { id: 'eventos_ausentes', rotulo: 'Eventos ausentes e pendências' },
];

type VisaoPainel = 'ativa' | 'carteira';
type FiltroCarteira = 'todas' | 'sem_fechamento' | 'faltam_cadastros' | 'xsd_invalido';

export function Painel({ navegar }: { navegar: (r: string) => void }) {
  const { empresa, competencia, setCompetencia, empresas, notificar, dadosAlterados, versaoDados, setEmpresa } = useApp();
  const { dados, erro, carregando, recarregar } = useCarregar(
    () => api.get<DadosPainel>('/api/painel' + qs({ empresa, competencia })),
    [empresa, competencia, versaoDados],
  );
  const cobertura = useCarregar(
    () => (empresa ? api.get<Cobertura>(`/api/cobertura?empresa=${encodeURIComponent(empresa)}`) : Promise.resolve(null)),
    [empresa, versaoDados],
  );

  const [visao, setVisao] = useState<VisaoPainel>('ativa');
  const [demo, setDemo] = useState(false);
  const [verTodasComp, setVerTodasComp] = useState(false);

  // Carteira multi-empresa
  const [buscaCarteira, setBuscaCarteira] = useState('');
  const [filtroCarteira, setFiltroCarteira] = useState<FiltroCarteira>('todas');

  // Modal de Pacote ZIP
  const [modalPacote, setModalPacote] = useState(false);
  const [pacoteComp, setPacoteComp] = useState('');
  const [pacoteIndApur, setPacoteIndApur] = useState('1');
  const [pacoteFormato, setPacoteFormato] = useState<'pdf' | 'xlsx' | 'ambos'>('pdf');
  const [pacoteMascarar, setPacoteMascarar] = useState(true);
  const [pacoteTipos, setPacoteTipos] = useState<string[]>(['resumo', 'liquidos', 'extrato', 'divergencias']);
  const [baixandoPacote, setBaixandoPacote] = useState(false);

  const res = dados?.empresa?.resumo ?? [];
  const compAtiva = competencia || res[0]?.competencia || '';
  const atual = res.find(r => r.competencia === compAtiva) ?? null;
  const pares = res.filter(r => r.competencia.length === compAtiva.length && r.trabalhadores > 0 && !r.totaisParciais);
  const anterior = pares.find(r => r.competencia < compAtiva) ?? null;
  const inicioGrafico = Math.max(0, pares.findIndex(r => r.competencia === compAtiva) - 5);
  const resCrono = pares.slice(inicioGrafico, inicioGrafico + 8).reverse();

  const deltaProventos = useMemo(() => {
    if (!atual || !anterior || !anterior.proventos) return null;
    return ((atual.proventos - anterior.proventos) / anterior.proventos) * 100;
  }, [atual, anterior]);

  const percDescontos = useMemo(() => {
    if (!atual || !atual.proventos) return null;
    return (atual.descontos / atual.proventos) * 100;
  }, [atual]);

  const percentual = atual?.demonstrativos ? Math.floor(100 * atual.conciliados / atual.demonstrativos) : null;
  const pagamentosParciais = atual && atual.pagamentosIdentificados < atual.demonstrativos;
  const comTotais = atual && atual.trabalhadores > 0 && !atual.totaisParciais;

  const empresasFiltradas = useMemo(() => {
    const termo = buscaCarteira.trim().toLowerCase();
    return empresas.filter((e) => {
      if (termo) {
        const alvo = `${e.razao_social ?? ''} ${e.nome_fantasia ?? ''} ${e.documento_completo ?? ''} ${e.chave}`.toLowerCase();
        if (!alvo.includes(termo)) return false;
      }
      if (filtroCarteira === 'sem_fechamento' && e.fechada_ultima !== false) return false;
      if (filtroCarteira === 'faltam_cadastros' && !(e.tem_s1010 === false || e.tem_s2200 === false || !e.razao_social)) return false;
      if (filtroCarteira === 'xsd_invalido' && !(e.xsd_invalidos && e.xsd_invalidos > 0)) return false;
      return true;
    });
  }, [empresas, buscaCarteira, filtroCarteira]);

  const abrirModalPacote = () => {
    const alvo = compAtiva || competencia || '';
    setPacoteComp(alvo);
    setPacoteIndApur(/^\d{4}$/.test(alvo) ? '2' : '1');
    setModalPacote(true);
  };

  const pacoteValido = pacoteIndApur === '2' ? /^\d{4}$/.test(pacoteComp.slice(0,4)) : /^\d{4}-(0[1-9]|1[0-2])$/.test(pacoteComp);
  const baixarPacote = async () => {
    if (!empresa || !pacoteValido || !pacoteTipos.length) return;
    setBaixandoPacote(true);
    try {
      await baixarPost(
        '/api/relatorios/pacote',
        {
          empresa,
          competencia: pacoteIndApur === '2' ? pacoteComp.slice(0, 4) : pacoteComp,
          indApuracao: pacoteIndApur,
          tipos: pacoteTipos,
          formato: pacoteFormato,
          mascararCpf: pacoteMascarar,
        },
        `pacote-folha-${pacoteComp}.zip`,
      );
      notificar('Pacote ZIP gerado e baixado.');
      setModalPacote(false);
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setBaixandoPacote(false);
    }
  };

  const carregarDemo = async () => {
    setDemo(true);
    try {
      const r = await api.post<{ empresa: string }>('/api/demonstracao');
      setEmpresa(r.empresa);
      notificar('Dados fictícios de demonstração importados.');
      dadosAlterados();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setDemo(false);
    }
  };

  if (carregando) {
    return (
      <div className="pilha">
        <Skeleton tipo="kpi" />
        <Skeleton tipo="tabela" linhas={5} />
      </div>
    );
  }
  if (erro) return <Erro texto={erro} aoTentar={recarregar} />;
  if (!dados) return null;

  if (!dados.geral.empresas) {
    return (
      <div className="inicio-folha">
        <section className="inicio-chamada">
          <div>
            <span className="sobretitulo">Folha de pagamento</span>
            <h1>Confira a folha pelos XMLs do eSocial</h1>
            <p>Compare proventos, descontos e pagamentos por trabalhador. Consulte a origem dos valores antes de emitir os relatórios.</p>
            <div className="linha">
              <a className="botao primario" href="#/importacoes"><IconeUpload size={17}/> Importar XML ou ZIP</a>
              <button className="botao" type="button" onClick={carregarDemo} disabled={demo}>
                <IconeGrafico size={17}/> {demo ? 'Carregando…' : 'Explorar demonstração'}
              </button>
            </div>
          </div>
          <svg className="inicio-arte" viewBox="0 0 360 280" fill="none" aria-hidden="true">
            <defs><pattern id="pontos" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="#619892" /></pattern></defs>
            <rect x="6" y="5" width="344" height="258" rx="100" fill="url(#pontos)" opacity=".6"/>
            <g transform="rotate(-12 143 148)"><rect x="55" y="38" width="182" height="211" rx="14" fill="#73bcaa"/><path d="M75 72H213M75 90H173M75 108H213M75 126H213" stroke="#cdf5e9" strokeWidth="6" strokeLinecap="round"/></g>
            <rect x="106" y="21" width="188" height="222" rx="14" fill="#fff" stroke="#a8d3c8" strokeWidth="1.5"/>
            <path d="M128 50H218M128 64H181" stroke="#164f50" strokeWidth="7" strokeLinecap="round"/>
            <path d="M128 87H274M128 108H274M128 129H274" stroke="#d9e9e4" strokeWidth="7" strokeLinecap="round"/>
            <path d="M241 87H273M241 108H273M241 129H273" stroke="#79baaa" strokeWidth="7" strokeLinecap="round"/>
            <path d="M136 214v-29M161 214v-50M186 214v-37M211 214v-65" stroke="#138475" strokeWidth="15" />
            <circle cx="277" cy="206" r="42" fill="#0d4a48" stroke="#b6efd9" strokeWidth="6"/>
            <path d="m259 205 13 12 23-26" stroke="#a2f2d2" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </section>
        <div className="grade grade-3">
          <a href="#/obter"><IconeNuvemDownload size={24}/><strong>Obter os arquivos</strong><span>Veja como baixar os eventos no portal do eSocial.</span></a>
          <a href="#/relatorios"><IconeRelatorio size={24}/><strong>Conhecer os relatórios</strong><span>Consulte as opções de folha, recibos e rescisões.</span></a>
          <a href="#/copiloto/config"><IconeBusca size={24}/><strong>Configurar o copiloto</strong><span>Escolha o provedor e confira as opções de privacidade.</span></a>
        </div>
        <p className="legenda">A demonstração importa uma empresa fictícia nesta base. Você pode remover o lote em Importações.</p>
      </div>
    );
  }

  const empresaObj = empresas.find((e) => e.chave === empresa);
  const resExibidos = verTodasComp ? res : res.slice(0, 6);
  if (!verTodasComp && atual && !resExibidos.includes(atual)) resExibidos.splice(5, 1, atual);
  const barrasTipos = (dados.empresa?.porTipo ?? []).map((t) => ({
    rotulo: t.tipo,
    valor: t.n,
  }));

  return (
    <>
      <div className="cabecalho-pagina">
        <div className="pilha" style={{ gap: 'var(--e2)' }}>
          <div className="linha" style={{ gap: 'var(--e3)' }}>
            <h1>{visao === 'ativa' ? 'Visão geral' : 'Carteira de empresas'}</h1>
            <div
              role="group"
              aria-label="Modo de visualização do painel"
              style={{
                display: 'inline-flex',
                gap: 4,
                padding: 3,
                borderRadius: 'var(--raio)',
                background: 'var(--cor-superficie-2)',
                border: '1px solid var(--cor-borda-suave)',
              }}
            >
              <button
                type="button"
                className={`botao pequeno ${visao === 'ativa' ? 'primario' : ''}`}
                style={visao === 'ativa' ? undefined : { border: '1px solid transparent', background: 'transparent', boxShadow: 'none' }}
                aria-pressed={visao === 'ativa'}
                onClick={() => setVisao('ativa')}
              >
                <IconePainel size={14} />
                <span>Empresa ativa</span>
              </button>
              <button
                type="button"
                className={`botao pequeno ${visao === 'carteira' ? 'primario' : ''}`}
                style={visao === 'carteira' ? undefined : { border: '1px solid transparent', background: 'transparent', boxShadow: 'none' }}
                aria-pressed={visao === 'carteira'}
                onClick={() => setVisao('carteira')}
              >
                <IconeCarteira size={14} />
                <span>Carteira ({empresas.length})</span>
              </button>
            </div>
          </div>
          <p>
            {visao === 'ativa'
              ? `${empresaObj?.razao_social ?? 'Empresa selecionada'}${compAtiva ? ` · Competência ${fmtComp(compAtiva)}` : ''}`
              : 'Visão consolidada de fechamento, cobertura cadastral e integridade XSD de todas as empresas.'}
          </p>
        </div>
        {visao === 'ativa' && (
          <div className="barra-acoes">
            <a className="botao" href="#/importacoes">
              <IconeUpload size={16} />
              Importar XMLs
            </a>
            <button type="button" className="botao" disabled={!empresa || !compAtiva} onClick={abrirModalPacote}>
              <IconeZip size={16} />
              Pacote ZIP
            </button>
            <a className="botao primario" href="#/relatorios">
              <IconeRelatorio size={16} />
              Relatórios
            </a>
          </div>
        )}
      </div>

      {visao === 'carteira' ? (
        <section className="cartao pilha">
          <div className="linha" style={{ justifyContent: 'space-between' }}>
            <div className="linha" style={{ flex: '1 1 280px' }}>
              <label className="sr-only" htmlFor="busca-carteira">Filtrar empresas na carteira</label>
              <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 380 }}>
                <input
                  id="busca-carteira"
                  type="search"
                  placeholder="Buscar por razão social, nome fantasia ou CNPJ/CPF"
                  value={buscaCarteira}
                  onChange={(e) => setBuscaCarteira(e.target.value)}
                  style={{ width: '100%' }}
                />
              </div>
              <div className="linha" role="group" aria-label="Filtros rápidos da carteira">
                {(
                  [
                    ['todas', `Todas (${empresas.length})`],
                    ['sem_fechamento', 'Sem S-1299'],
                    ['faltam_cadastros', 'Faltam cadastros'],
                    ['xsd_invalido', 'XSD inválido'],
                  ] as Array<[FiltroCarteira, string]>
                ).map(([id, rotulo]) => (
                  <button
                    key={id}
                    type="button"
                    className={`botao pequeno ${filtroCarteira === id ? 'primario' : ''}`}
                    aria-pressed={filtroCarteira === id}
                    onClick={() => setFiltroCarteira(id)}
                  >
                    {rotulo}
                  </button>
                ))}
              </div>
            </div>
            <a className="botao pequeno" href="#/empresas">Gerenciar empresas</a>
          </div>

          {!empresasFiltradas.length ? (
            <p className="suave">Nenhuma empresa corresponde aos filtros selecionados.</p>
          ) : (
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Empresa / CNPJ</th>
                    <th className="dir">Trabalhadores</th>
                    <th>Última competência</th>
                    <th>Fechamento</th>
                    <th>Cobertura S-1010 / S-2200</th>
                    <th>Conflitos / XSD</th>
                  </tr>
                </thead>
                <tbody>
                  {empresasFiltradas.map((e) => {
                    const selecionada = e.chave === empresa;
                    return (
                      <tr
                        key={e.id}
                        className={`clicavel ${selecionada ? 'selecionada' : ''}`}
                        tabIndex={0}
                        onClick={() => {
                          setEmpresa(e.chave);
                          setVisao('ativa');
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') {
                            setEmpresa(e.chave);
                            setVisao('ativa');
                          }
                        }}
                      >
                        <td>
                          <div className="linha" style={{ gap: 'var(--e2)' }}>
                            <strong>{e.razao_social ?? 'Razão social não informada'}</strong>
                            {selecionada && <Etiqueta classe="info">Ativa</Etiqueta>}
                          </div>
                          <div className="legenda num">{documentoEmpresa(e.chave, e.documento_completo)}</div>
                        </td>
                        <td className="dir num">{e.estatisticas.trabalhadores}</td>
                        <td className="num">{fmtComp(e.estatisticas.ultima) || '—'}</td>
                        <td>
                          {e.fechada_ultima === true ? (
                            <Etiqueta classe="ok">Fechada (S-1299)</Etiqueta>
                          ) : e.fechada_ultima === false ? (
                            <Etiqueta classe="alerta">Sem S-1299</Etiqueta>
                          ) : (
                            <Etiqueta classe="neutra">—</Etiqueta>
                          )}
                        </td>
                        <td>
                          <div className="linha" style={{ gap: 'var(--e1)' }}>
                            <Etiqueta classe={e.tem_s1010 === true ? 'ok' : e.tem_s1010 === false ? 'alerta' : 'neutra'}>
                              S-1010 {e.tem_s1010 === true ? 'OK' : e.tem_s1010 === false ? 'ausente' : '—'}
                            </Etiqueta>
                            <Etiqueta classe={e.tem_s2200 === true ? 'ok' : e.tem_s2200 === false ? 'alerta' : 'neutra'}>
                              S-2200 {e.tem_s2200 === true ? 'OK' : e.tem_s2200 === false ? 'ausente' : '—'}
                            </Etiqueta>
                          </div>
                        </td>
                        <td>
                          <div className="linha" style={{ gap: 'var(--e1)' }}>
                            {e.conflitos ? <Etiqueta classe="erro">{e.conflitos} conflito(s)</Etiqueta> : null}
                            {e.xsd_invalidos ? <Etiqueta classe="erro">{e.xsd_invalidos} XSD inv.</Etiqueta> : null}
                            {!e.conflitos && !e.xsd_invalidos && <Etiqueta classe="ok">Íntegro</Etiqueta>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <>
          {atual?.totaisParciais && <a className="linha" href="#/pendencias"><IconeAlerta size={16}/> Faltam dados para totalizar a folha. Revisar pendências →</a>}
          <div className="grade grade-4 resumo-folha">
            <CartaoKpi titulo="Proventos" valor={comTotais ? moeda(atual.proventos) : '—'} destaque="primario"
              icone={<IconeGrafico size={17}/>}
              detalhe={comTotais && deltaProventos !== null && anterior ?
                (deltaProventos > 0 ? '+' : '') + deltaProventos.toLocaleString('pt-BR',{maximumFractionDigits:1}) + '% ante ' + fmtComp(anterior.competencia) : 'Total de vencimentos'} />
            <CartaoKpi titulo="Descontos" valor={comTotais ? moeda(atual.descontos) : '—'} destaque="alerta"
              icone={<IconeRelatorio size={17}/>}
              detalhe={!comTotais || percDescontos === null ? 'Total de descontos' : percDescontos.toLocaleString('pt-BR',{maximumFractionDigits:1}) + '% dos proventos'} />
            <CartaoKpi titulo="Líquido calculado" valor={comTotais ? moeda(atual.liquido) : '—'}
              className="liquido-painel" destaque="sucesso" icone={<IconeCarteira size={17}/>}
              detalhe={atual?.pago == null ? 'Sem pagamento vinculado' : (pagamentosParciais ? 'Pago parcial · ' : 'Pago · ') + moeda(atual.pago)} />
            <CartaoKpi titulo="Trabalhadores" valor={atual?.trabalhadores ?? '—'} destaque="info"
              icone={<IconeUsuarios size={17}/>} detalhe="Ver vínculos e eventos →" aoClicar={() => navegar('trabalhadores')} />
          </div>

          <div className="visual-folha">
            <section className="cartao pilha" style={{ flex: '2 1 460px', minWidth: 0 }}>
              <div className="cartao-titulo" style={{ marginBottom: 0 }}>
                <div>
                  <h2>Evolução da folha</h2>
                  <span className="legenda">{compAtiva.length === 4 ? '13º salário' : 'Folha mensal'} · Até 8 períodos com totais completos</span>
                </div>
                <IconeGrafico size={18} />
              </div>
              {resCrono.length ? (
                <GraficoEvolucaoFolha
                  dados={resCrono.map((r) => ({
                    competencia: r.competencia,
                    proventos: r.proventos,
                    descontos: r.descontos,
                    liquido: r.liquido,
                    pago: r.pago,
                    trabalhadores: r.trabalhadores,
                    divergencias: r.divergencias,
                  }))}
                  competenciaAtiva={compAtiva}
                  aoSelecionar={(c) => setCompetencia(c)}
                />
              ) : (
                <p className="suave">Importe eventos periódicos (S-1200) para visualizar a evolução.</p>
              )}
            </section>

            <section className="cartao conciliacao">
              <div className="cartao-titulo"><h2>Conciliação dos líquidos</h2><a href="#/pendencias" className="pequeno">Revisar →</a></div>
              <div className="anel-resumo">
                <div className="anel-pagamentos">
                  <svg viewBox="0 0 100 100" aria-hidden="true">
                    <circle cx="50" cy="50" r="42" fill="none" stroke="var(--cor-superficie-3)" strokeWidth="9"/>
                    <circle cx="50" cy="50" r="42" fill="none" stroke="var(--cor-primaria)" strokeWidth="9"
                      pathLength="100" strokeDasharray={String(percentual ?? 0) + ' 100'} transform="rotate(-90 50 50)"/>
                  </svg>
                  <strong>{percentual === null ? '—' : percentual + '%'}</strong>
                </div>
                <div><strong>{atual?.conciliados ?? 0} de {atual?.demonstrativos ?? 0}</strong>
                  <p className="legenda">demonstrativos conciliados com o S-1210, incluindo arredondamentos</p></div>
              </div>
              <dl>
                <div><dt>Sem pagamento vinculado</dt><dd>{atual ? atual.demonstrativos - atual.pagamentosIdentificados : '—'}</dd></div>
                <div><dt>Diferenças ou dados incompletos</dt><dd>{atual ? atual.pagamentosIdentificados - atual.conciliados : '—'}</dd></div>
              </dl>
              <a href="#/relatorios/folha_analitica/previa" className="botao"><IconeRelatorio size={16}/> Abrir folha analítica</a>
            </section>
          </div>

          {cobertura.dados && !cobertura.carregando && <AvisoCobertura c={cobertura.dados} fechamento={atual?.fechamento} />}
          {/* Tabela de Competências */}
          <section className="cartao">
            <div className="cartao-titulo">
              <div>
                <h2>Competências ({res.length}{dados.empresa && dados.empresa.totalPeriodos > res.length ? " de " + dados.empresa.totalPeriodos : ""})</h2>
                <span className="legenda">A coluna de pagamentos considera apenas os S-1210 vinculados.</span>
              </div>
              {res.length > 6 && (
                <button type="button" className="botao pequeno" onClick={() => setVerTodasComp((v) => !v)}>
                  {verTodasComp ? 'Mostrar últimas 6' : `Ver todas (${res.length})`}
                </button>
              )}
            </div>
            {!res.length ? (
              <p className="suave">Nenhuma remuneração importada para esta empresa.</p>
            ) : (
              <div className="tabela-rolagem">
                <table className="dados">
                  <thead>
                    <tr>
                      <th>Competência</th>
                      <th className="dir">Trabalhadores</th>
                      <th className="dir">Proventos</th>
                      <th className="dir">Descontos</th>
                      <th className="dir">Líquido calculado</th>
                      <th className="dir">Líquido pago</th>
                      <th>Situação</th>
                      <th>Fechamento</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resExibidos.map((r) => {
                      const ativa = r.competencia === compAtiva;
                      return (
                        <tr
                          key={r.competencia}
                          className={`clicavel ${ativa ? 'selecionada' : ''}`}
                          tabIndex={0}
                          onClick={() => setCompetencia(r.competencia)}
                          onKeyDown={(e) => e.key === 'Enter' && setCompetencia(r.competencia)}
                        >
                          <td className="num">
                            <div className="linha" style={{ gap: 'var(--e2)' }}>
                              <strong>{fmtComp(r.competencia)}</strong>
                              {ativa && <Etiqueta classe="info">Ativa</Etiqueta>}
                            </div>
                          </td>
                          <td className="dir num">{r.trabalhadores}</td>
                          <td className="dir num">{r.totaisParciais || !r.trabalhadores ? '—' : moeda(r.proventos)}</td>
                          <td className="dir num">{r.totaisParciais || !r.trabalhadores ? '—' : moeda(r.descontos)}</td>
                          <td className="dir num">{r.totaisParciais || !r.trabalhadores ? '—' : moeda(r.liquido)}</td>
                          <td className="dir num">{moeda(r.pago)}{r.pago !== null && r.pagamentosIdentificados < r.demonstrativos ? ' (parcial)' : ''}</td>
                          <td>
                            {!r.trabalhadores ? <Etiqueta classe="neutra">Sem demonstrativos</Etiqueta> : r.divergencias ? (
                              <Etiqueta classe="erro">{r.divergencias} divergência(s)</Etiqueta>
                            ) : r.pendencias ? (
                              <Etiqueta classe="alerta">{r.pendencias} pendência(s)</Etiqueta>
                            ) : (
                              r.incompletos || r.totaisParciais || r.conciliados !== r.demonstrativos ? <Etiqueta classe="alerta">Incompleta</Etiqueta> : <Etiqueta classe="ok">Sem pendências</Etiqueta>
                            )}
                          </td>
                          <td>
                            {r.fechamento === 'fechada' ? (
                              <Etiqueta classe="ok">Fechada</Etiqueta>
                            ) : (
                              <Etiqueta classe="alerta">{r.fechamento === 'reaberta' ? 'Reaberta' : 'Sem S-1299'}</Etiqueta>
                            )}
                          </td>
                          <td className="linha" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="botao pequeno"
                              onClick={() => {
                                setCompetencia(r.competencia);
                                navegar('relatorios');
                              }}
                            >
                              Relatórios
                            </button>
                            <button
                              type="button"
                              className="botao pequeno"
                              onClick={() => {
                                setCompetencia(r.competencia);
                                navegar('pendencias');
                              }}
                            >
                              Pendências
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Faixa compacta do acervo local */}
          <div className="faixa-resumo-acervo cartao" style={{ padding: 'var(--e3) var(--e5)' }}>
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <div className="linha" style={{ gap: 'var(--e5)' }}>
                <span className="pequeno">
                  <strong className="num">{dados.geral.eventos.toLocaleString('pt-BR')}</strong> eventos ativos{' '}
                  <span className="legenda num">({dados.geral.eventosInativos} inativos)</span>
                </span>
                <span className="pequeno">
                  <strong className="num">{dados.geral.importacoes}</strong> importações
                </span>
                <span className="pequeno">
                  <strong className="num">{dados.geral.empresas}</strong> empresa(s)
                </span>
                <span className="pequeno">
                  <strong className="num">{dados.geral.relatorios}</strong> relatórios gerados
                </span>
              </div>
              <a className="pequeno" href="#/eventos">Explorar eventos →</a>
            </div>
          </div>

          <div className="visual-acervo">
            <section className="cartao pilha" style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div className="cartao-titulo" style={{ marginBottom: 0 }}>
                <div>
                  <h2>Eventos ativos por tipo</h2>
                  <span className="legenda">Clique para filtrar a lista</span>
                </div>
                <a className="pequeno" href="#/eventos">Ver todos</a>
              </div>
              {barrasTipos.length ? (
                <GraficoBarrasHorizontais
                  itens={barrasTipos}
                  aoClicar={(tipo) => {
                    try {
                      sessionStorage.setItem('folha.filtroTipo', tipo);
                    } catch {
                      /* sem armazenamento */
                    }
                    navegar('eventos');
                  }}
                />
              ) : (
                <p className="suave">Nenhum evento ativo para esta empresa.</p>
              )}
            </section>
          {/* Últimas importações */}
          <section className="cartao">
            <div className="cartao-titulo">
              <h2>Últimas importações da carteira</h2>
              <a className="pequeno" href="#/importacoes">Ver todas</a>
            </div>
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Arquivo</th>
                    <th>Data</th>
                    <th className="dir">Eventos</th>
                    <th className="dir">Novos</th>
                    <th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.ultimasImportacoes.map((i) => (
                    <tr key={i.id} className="clicavel" onClick={() => navegar(`importacoes/${i.id}`)}>
                      <td style={{ maxWidth: 280, overflowWrap: 'anywhere' }}>{i.nome_arquivo}</td>
                      <td className="num">{dataHora(i.importado_em)}</td>
                      <td className="dir num">{i.qtd_eventos}</td>
                      <td className="dir num">{i.qtd_eventos_novos}</td>
                      <td>
                        <Etiqueta classe={i.status === 'concluida' ? 'ok' : i.status === 'rejeitada' ? 'erro' : 'alerta'}>
                          {i.status.replace(/_/g, ' ')}
                        </Etiqueta>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          </div>
        </>
      )}

      {modalPacote && (
        <Modal titulo="Baixar pacote de relatórios (ZIP)" aoFechar={() => setModalPacote(false)}>
          <p className="suave">Gera de uma vez um arquivo ZIP contendo os relatórios selecionados para a competência.</p>
          <div className="grade grade-2">
            <Campo rotulo="Competência" id="pk-comp">
              {pacoteIndApur === '2' ? (
                <input
                  id="pk-comp"
                  type="text"
                  inputMode="numeric"
                  value={pacoteComp.slice(0, 4)}
                  onChange={(e) => setPacoteComp(e.target.value)}
                />
              ) : (
                <input id="pk-comp" type="month" value={pacoteComp} onChange={(e) => setPacoteComp(e.target.value)} />
              )}
            </Campo>
            <Campo rotulo="Apuração" id="pk-ind">
              <select id="pk-ind" value={pacoteIndApur} onChange={(e) => setPacoteIndApur(e.target.value)}>
                <option value="1">Mensal</option>
                <option value="2">Anual (13º salário)</option>
              </select>
            </Campo>
            <Campo rotulo="Formato dos arquivos" id="pk-fmt">
              <select id="pk-fmt" value={pacoteFormato} onChange={(e) => setPacoteFormato(e.target.value as 'pdf' | 'xlsx' | 'ambos')}>
                <option value="pdf">PDF (pronto para conferência/envio)</option>
                <option value="xlsx">Excel</option>
                <option value="ambos">PDF e Excel</option>
              </select>
            </Campo>
            <div className="campo" style={{ justifyContent: 'flex-end' }}>
              <label className="checkbox">
                <input type="checkbox" checked={pacoteMascarar} onChange={(e) => setPacoteMascarar(e.target.checked)} />
                <span>Mascarar CPF</span>
              </label>
            </div>
          </div>
          <div className="pilha" style={{ gap: 'var(--e2)' }}>
            <span className="pequeno" style={{ fontWeight: 600 }}>Relatórios incluídos ({pacoteTipos.length})</span>
            <div className="grade grade-2" style={{ gap: 'var(--e2)' }}>
              {TIPOS_PACOTE_PADRAO.map((t) => (
                <label key={t.id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={pacoteTipos.includes(t.id)}
                    onChange={(e) =>
                      setPacoteTipos((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)))
                    }
                  />
                  <span>{t.rotulo}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setModalPacote(false)}>Cancelar</button>
            <button
              type="button"
              className="botao primario"
              disabled={!pacoteValido || !pacoteTipos.length || baixandoPacote}
              onClick={baixarPacote}
            >
              <IconeZip size={16} />
              {baixandoPacote ? 'Gerando ZIP…' : 'Baixar pacote ZIP'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Exibe barra visual de cobertura cadastral e atalho direto para completar pendências. */
function AvisoCobertura({ c, fechamento }: { c: Cobertura; fechamento?: string }) {
  const itensBarra = [
    { rotulo: 'Razão social', ok: c.razaoSocial, detalhe: c.razaoSocial ? 'Informada' : 'Completar em Empresas' },
    {
      rotulo: 'Rubricas (S-1010)',
      ok: c.s1010 > 0 && c.rubricasSemDescricao === 0,
      detalhe:
        c.s1010 > 0
          ? `${c.s1010} rubrica(s)`
          : c.rubricasDoRecibo
            ? `${c.rubricasSemDescricao} sem descrição`
            : 'Ausente',
    },
    {
      rotulo: 'Admissões (S-2200)',
      ok: c.trabalhadoresSemCadastro === 0 && c.s2200 > 0,
      detalhe: c.trabalhadoresSemCadastro ? `${c.trabalhadoresSemCadastro} sem cadastro` : `${c.s2200} vínculo(s)`,
    },
    {
      rotulo: 'Fechamento (S-1299)',
      ok: fechamento === 'fechada',
      detalhe: fechamento === 'fechada' ? 'Fechada' : fechamento === 'reaberta' ? 'Reaberta' : 'Pendente',
    },
  ];

  const alertas: string[] = [];
  if (!c.razaoSocial) alertas.push('Razão social não informada (o S-1000 não traz esse campo).');
  if (c.s1010 && c.rubricasSemDescricao) alertas.push(c.rubricasSemDescricao + ' rubrica(s) sem descrição.');
  if (!c.s1010 && c.rubricasDoRecibo)
    alertas.push(`S-1010 não importado: incidências lidas dos recibos; faltam descrições de ${c.rubricasSemDescricao} rubrica(s).`);
  if (!c.s1010 && !c.rubricasDoRecibo)
    alertas.push('Sem S-1010 e sem dados de rubricas nos recibos: peça “Tabela de rubricas” no eSocial Download.');
  if (c.trabalhadoresSemCadastro)
    alertas.push(`${c.trabalhadoresSemCadastro} trabalhador(es) sem S-2200: nome, cargo e salário ficam ausentes.`);

  const precisaAcao = alertas.length > 0;
  return (
    <section className="cartao pilha" style={{ padding: 'var(--e4) var(--e5)' }}>
      <BarraCobertura itens={itensBarra} />
      {precisaAcao && (
        <div className="linha" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <ul className="pequeno suave" style={{ margin: 0, paddingLeft: 18, flex: '1 1 360px' }}>
            {alertas.map((a, idx) => (
              <li key={idx}>{a}</li>
            ))}
          </ul>
          <div className="linha">
            <a className="botao pequeno primario" href="#/complementos">Completar cadastro</a>
            <a className="botao pequeno" href="#/obter">
              <IconeBusca size={14} />
              Obter XMLs
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
