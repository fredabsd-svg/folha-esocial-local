import { useMemo, useState } from 'react';
import { api, baixarPost } from '../api';
import { Campo, CartaoKpi, Erro, Etiqueta, Modal, Skeleton } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, dataHora, documentoEmpresa, moeda } from '../formato';
import { BarraCobertura, GraficoBarrasHorizontais, GraficoEvolucaoFolha } from '../graficos';
import {
  IconeAlerta,
  IconeBusca,
  IconeCarteira,
  IconeCheck,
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
  pago: number;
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
    () => api.get<DadosPainel>(`/api/painel${empresa ? `?empresa=${encodeURIComponent(empresa)}` : ''}`),
    [empresa, versaoDados],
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
  const [pacoteFormato, setPacoteFormato] = useState<'pdf' | 'xlsx'>('pdf');
  const [pacoteMascarar, setPacoteMascarar] = useState(false);
  const [pacoteTipos, setPacoteTipos] = useState<string[]>(['resumo', 'liquidos', 'extrato', 'divergencias']);
  const [baixandoPacote, setBaixandoPacote] = useState(false);

  const res = dados?.empresa?.resumo ?? [];
  const resCrono = useMemo(() => [...res].sort((a, b) => a.competencia.localeCompare(b.competencia)), [res]);
  const compAtiva = useMemo(() => {
    if (competencia && res.some((r) => r.competencia === competencia)) return competencia;
    return res[0]?.competencia ?? competencia ?? '';
  }, [competencia, res]);

  const idxCrono = resCrono.findIndex((r) => r.competencia === compAtiva);
  const atual = idxCrono >= 0 ? resCrono[idxCrono] : res[0] ?? null;
  const anterior = idxCrono > 0 ? resCrono[idxCrono - 1] : null;

  const deltaProventos = useMemo(() => {
    if (!atual || !anterior || !anterior.proventos) return null;
    return ((atual.proventos - anterior.proventos) / anterior.proventos) * 100;
  }, [atual, anterior]);

  const percDescontos = useMemo(() => {
    if (!atual || !atual.proventos) return null;
    return (atual.descontos / atual.proventos) * 100;
  }, [atual]);

  const diffLiquidoPago = useMemo(() => {
    if (!atual) return null;
    if (atual.pago === null || atual.pago === undefined) return null;
    return atual.liquido - atual.pago;
  }, [atual]);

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

  const baixarPacote = async () => {
    if (!empresa || !pacoteComp || !pacoteTipos.length) return;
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

  if (carregando && !dados) {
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
      <>
        <section className="cartao pilha" style={{ padding: 'var(--e8) var(--e6)' }}>
          <div className="pilha" style={{ gap: 'var(--e2)', maxWidth: 740 }}>
            <Etiqueta classe="info">100% local e offline</Etiqueta>
            <h1 style={{ fontSize: 'var(--t-destaque)' }}>Auditoria e relatórios da folha a partir dos XMLs do eSocial</h1>
            <p className="suave">
              Importe os arquivos do eSocial da sua carteira, confira recálculos determinísticos de INSS, FGTS e IRRF com rastreabilidade completa da origem de cada número e gere pacotes de conferência em PDF, XLSX ou CSV.
            </p>
          </div>
          <div className="grade grade-3" style={{ marginTop: 'var(--e2)' }}>
            <div className="cartao pilha" style={{ background: 'var(--cor-superficie-2)', boxShadow: 'none' }}>
              <div className="linha" style={{ justifyContent: 'space-between' }}>
                <Etiqueta classe="info">Passo 1</Etiqueta>
                <IconeNuvemDownload size={20} />
              </div>
              <strong>Obtenha os XMLs</strong>
              <p className="pequeno suave">Baixe pelo portal oficial eSocial Download com seu login Gov.br ou use arquivos que você já possui.</p>
              <div style={{ marginTop: 'auto' }}>
                <a className="botao pequeno" href="#/obter">Ver como obter</a>
              </div>
            </div>
            <div className="cartao pilha" style={{ background: 'var(--cor-superficie-2)', boxShadow: 'none' }}>
              <div className="linha" style={{ justifyContent: 'space-between' }}>
                <Etiqueta classe="info">Passo 2</Etiqueta>
                <IconeUpload size={20} />
              </div>
              <strong>Importe o ZIP ou os XMLs</strong>
              <p className="pequeno suave">Os originais são preservados cifrados, sem duplicidade e com resolução automática de retificações e S-3000.</p>
              <div style={{ marginTop: 'auto' }}>
                <a className="botao primario pequeno" href="#/importacoes">Importar arquivos</a>
              </div>
            </div>
            <div className="cartao pilha" style={{ background: 'var(--cor-superficie-2)', boxShadow: 'none' }}>
              <div className="linha" style={{ justifyContent: 'space-between' }}>
                <Etiqueta classe="info">Passo 3</Etiqueta>
                <IconeRelatorio size={20} />
              </div>
              <strong>Confira e exporte relatórios</strong>
              <p className="pequeno suave">Extratos, movimentos, recibos, líquidos, resumo mensal, comparativos, férias, rescisões e pacote ZIP.</p>
              <div style={{ marginTop: 'auto' }}>
                <a className="botao pequeno" href="#/relatorios">Conhecer relatórios</a>
              </div>
            </div>
          </div>
          <hr />
          <div className="linha" style={{ justifyContent: 'space-between' }}>
            <div className="pilha" style={{ gap: 2 }}>
              <strong>Quer testar antes de importar dados reais?</strong>
              <span className="legenda">Carregue uma empresa fictícia com múltiplos trabalhadores e competências para explorar todas as telas.</span>
            </div>
            <button className="botao" type="button" onClick={carregarDemo} disabled={demo}>
              <IconeGrafico size={16} />
              {demo ? 'Carregando…' : 'Carregar demonstração sintética'}
            </button>
          </div>
        </section>
      </>
    );
  }

  const empresaObj = empresas.find((e) => e.chave === empresa);
  const resExibidos = verTodasComp ? res : res.slice(0, 6);
  const sparkProventos = resCrono.map((r) => r.proventos);
  const barrasTipos = (dados.empresa?.porTipo ?? []).map((t) => ({
    rotulo: t.tipo,
    valor: t.n,
  }));

  return (
    <>
      <div className="cabecalho-pagina">
        <div className="pilha" style={{ gap: 'var(--e2)' }}>
          <div className="linha" style={{ gap: 'var(--e3)' }}>
            <h1>Painel</h1>
            <div
              role="tablist"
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
                role="tab"
                className={`botao pequeno ${visao === 'ativa' ? 'primario' : ''}`}
                style={visao === 'ativa' ? undefined : { border: '1px solid transparent', background: 'transparent', boxShadow: 'none' }}
                aria-selected={visao === 'ativa'}
                onClick={() => setVisao('ativa')}
              >
                <IconePainel size={14} />
                <span>Empresa ativa</span>
              </button>
              <button
                type="button"
                role="tab"
                className={`botao pequeno ${visao === 'carteira' ? 'primario' : ''}`}
                style={visao === 'carteira' ? undefined : { border: '1px solid transparent', background: 'transparent', boxShadow: 'none' }}
                aria-selected={visao === 'carteira'}
                onClick={() => setVisao('carteira')}
              >
                <IconeCarteira size={14} />
                <span>Carteira ({empresas.length})</span>
              </button>
            </div>
          </div>
          <p>
            {visao === 'ativa'
              ? `${empresaObj?.razao_social ?? 'Empresa selecionada'}${compAtiva ? ` · Competência ativa ${fmtComp(compAtiva)}` : ''}`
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
              Gerar relatórios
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
          {/* 4 KPIs financeiros reais da competência ativa */}
          <div className="grade grade-4">
            <CartaoKpi
              titulo={`Proventos (${fmtComp(compAtiva) || '—'})`}
              valor={atual ? moeda(atual.proventos) : '—'}
              destaque="primario"
              icone={<IconeGrafico size={16} />}
              sparkline={sparkProventos.length >= 2 ? sparkProventos : undefined}
              delta={
                deltaProventos !== null
                  ? {
                      texto: `${deltaProventos >= 0 ? '+' : ''}${deltaProventos.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
                      positivo: deltaProventos >= 0,
                    }
                  : undefined
              }
              detalhe={anterior ? `vs ${fmtComp(anterior.competencia)}` : 'Demonstrativos S-1200/S-2299'}
            />

            <CartaoKpi
              titulo={`Descontos (${fmtComp(compAtiva) || '—'})`}
              valor={atual ? moeda(atual.descontos) : '—'}
              destaque="info"
              icone={<IconeRelatorio size={16} />}
              detalhe={
                percDescontos !== null
                  ? `${percDescontos.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% sobre os proventos`
                  : 'Total de descontos'
              }
            />

            <CartaoKpi
              titulo="Líquido calculado"
              valor={atual ? moeda(atual.liquido) : '—'}
              destaque={diffLiquidoPago !== null && Math.abs(diffLiquidoPago) > 0.01 ? 'alerta' : 'sucesso'}
              icone={diffLiquidoPago !== null && Math.abs(diffLiquidoPago) > 0.01 ? <IconeAlerta size={16} /> : <IconeCheck size={16} />}
              detalhe={
                <span className="linha" style={{ gap: 6 }}>
                  <span className="num">Pago S-1210: {atual ? moeda(atual.pago) : '—'}</span>
                  {diffLiquidoPago !== null && Math.abs(diffLiquidoPago) > 0.01 ? (
                    <Etiqueta classe="alerta">Δ {moeda(diffLiquidoPago)}</Etiqueta>
                  ) : atual && atual.pago > 0 ? (
                    <Etiqueta classe="ok">Confere</Etiqueta>
                  ) : null}
                </span>
              }
            />

            <CartaoKpi
              titulo="Trabalhadores & Saúde"
              valor={
                <span className="linha" style={{ gap: 'var(--e2)' }}>
                  <span>{atual ? atual.trabalhadores : 0}</span>
                  {atual ? (
                    atual.fechamento === 'fechada' ? (
                      <Etiqueta classe="ok">Fechada</Etiqueta>
                    ) : (
                      <Etiqueta classe="alerta">{atual.fechamento === 'reaberta' ? 'Reaberta' : 'Sem S-1299'}</Etiqueta>
                    )
                  ) : null}
                </span>
              }
              destaque={atual && atual.divergencias > 0 ? 'erro' : atual && atual.pendencias > 0 ? 'alerta' : 'sucesso'}
              icone={<IconeUsuarios size={16} />}
              detalhe={
                atual && (atual.divergencias > 0 || atual.pendencias > 0)
                  ? `${atual.divergencias} divergência(s) · ${atual.pendencias} pendência(s) — clique para revisar`
                  : 'Sem divergências nesta competência'
              }
              aoClicar={() => {
                if (compAtiva) setCompetencia(compAtiva);
                navegar('pendencias');
              }}
            />
          </div>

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

          {/* Cobertura com BarraCobertura */}
          {cobertura.dados && <AvisoCobertura c={cobertura.dados} fechamento={atual?.fechamento} />}

          {/* Grid visual 2:1 (empilha automaticamente em telas menores) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--e4)', alignItems: 'stretch' }}>
            <section className="cartao pilha" style={{ flex: '2 1 460px', minWidth: 0 }}>
              <div className="cartao-titulo" style={{ marginBottom: 0 }}>
                <div>
                  <h2>Evolução da folha por competência</h2>
                  <span className="legenda">Clique em uma competência para atualizar o cockpit</span>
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
          </div>

          {/* Tabela de Competências */}
          <section className="cartao">
            <div className="cartao-titulo">
              <div>
                <h2>Competências ({res.length})</h2>
                <span className="legenda">Valores somados dos demonstrativos (S-1200 e S-2299). Líquido pago = S-1210.</span>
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
                          <td className="dir num">{moeda(r.proventos)}</td>
                          <td className="dir num">{moeda(r.descontos)}</td>
                          <td className="dir num">{moeda(r.liquido)}</td>
                          <td className="dir num">{moeda(r.pago)}</td>
                          <td>
                            {r.divergencias ? (
                              <Etiqueta classe="erro">{r.divergencias} divergência(s)</Etiqueta>
                            ) : r.pendencias ? (
                              <Etiqueta classe="alerta">{r.pendencias} pendência(s)</Etiqueta>
                            ) : (
                              <Etiqueta classe="ok">Sem pendências</Etiqueta>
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

          {/* Últimas importações */}
          <section className="cartao">
            <div className="cartao-titulo">
              <h2>Últimas importações</h2>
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
              <select id="pk-fmt" value={pacoteFormato} onChange={(e) => setPacoteFormato(e.target.value as 'pdf' | 'xlsx')}>
                <option value="pdf">PDF (pronto para conferência/envio)</option>
                <option value="xlsx">XLSX (planilhas editáveis)</option>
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
              disabled={!pacoteComp || !pacoteTipos.length || baixandoPacote}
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
      ok: c.s1010 > 0,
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
