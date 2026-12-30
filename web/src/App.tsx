import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import type { DefinicaoRelatorio, Val } from '../../server/src/compartilhado/tipos';
import { api, qs } from './api';
import { GavetaOrigem, ModalComplemento, Notificacao, Skeleton } from './componentes';
import { useApp, useRota } from './contexto';
import { competencia as fmtComp, cpf as fmtCpf, documentoEmpresa, ehVal, textoCelula } from './formato';
import {
  IconeAjustes,
  IconeAlerta,
  IconeBusca,
  IconeCodigo,
  IconeColapsar,
  IconeDensidade,
  IconeEdicao,
  IconeEmpresa,
  IconeEscudo,
  IconeExpandir,
  IconeFechar,
  IconeLua,
  IconeMenu,
  IconeNuvemDownload,
  IconePainel,
  IconeRadar,
  IconeRelatorio,
  IconeSol,
  IconeSparkles,
  IconeUpload,
  IconeUsuarios,
  type IconeProps,
} from './icones';
import { Painel } from './paginas/Painel';

const CentralAutomacao = lazy(() =>
  import('./paginas/CentralAutomacao').then((m) => ({ default: m.CentralAutomacao })),
);
const ObterXmls = lazy(() => import('./paginas/ObterXmls').then((m) => ({ default: m.ObterXmls })));
const Copiloto = lazy(() => import('./paginas/Copiloto').then((m) => ({ default: m.Copiloto })));
const Importacoes = lazy(() => import('./paginas/Importacoes').then((m) => ({ default: m.Importacoes })));
const Eventos = lazy(() => import('./paginas/Eventos').then((m) => ({ default: m.Eventos })));
const Trabalhadores = lazy(() => import('./paginas/Trabalhadores').then((m) => ({ default: m.Trabalhadores })));
const Relatorios = lazy(() => import('./paginas/Relatorios').then((m) => ({ default: m.Relatorios })));
const Pendencias = lazy(() => import('./paginas/Pendencias').then((m) => ({ default: m.Pendencias })));
const Complementos = lazy(() => import('./paginas/Complementos').then((m) => ({ default: m.Complementos })));
const Empresas = lazy(() => import('./paginas/Empresas').then((m) => ({ default: m.Empresas })));
const Configuracoes = lazy(() => import('./paginas/Configuracoes').then((m) => ({ default: m.Configuracoes })));

interface ItemMenu {
  grupo?: string;
  id: string;
  rotulo: string;
  icone: ComponentType<IconeProps>;
}

const MENU: ItemMenu[] = [
  { id: 'painel', rotulo: 'Visão geral', icone: IconePainel },
  { id: 'copiloto', rotulo: 'Copiloto IA', icone: IconeSparkles },
  { grupo: 'Folha de pagamento', id: 'trabalhadores', rotulo: 'Trabalhadores', icone: IconeUsuarios },
  { id: 'relatorios', rotulo: 'Relatórios', icone: IconeRelatorio },
  { id: 'pendencias', rotulo: 'Pendências', icone: IconeAlerta },
  { id: 'complementos', rotulo: 'Complementos', icone: IconeEdicao },
  { grupo: 'eSocial', id: 'obter', rotulo: 'Obter XMLs', icone: IconeNuvemDownload },
  { id: 'importacoes', rotulo: 'Importações', icone: IconeUpload },
  { id: 'eventos', rotulo: 'Eventos', icone: IconeCodigo },
  { id: 'automacao', rotulo: 'Automação', icone: IconeRadar },
  { grupo: 'Escritório', id: 'empresas', rotulo: 'Empresas', icone: IconeEmpresa },
  { id: 'configuracoes', rotulo: 'Configurações', icone: IconeAjustes },
];

function lerColapsado(): boolean {
  try {
    return localStorage.getItem('folha.menuColapsado') === '1';
  } catch {
    return false;
  }
}

export function App() {
  const [rota, navegar] = useRota();
  const [menuAberto, setMenuAberto] = useState(false);
  const [colapsado, setColapsado] = useState(lerColapsado);
  const [radarBadge, setRadarBadge] = useState<{ totalNovos: number; criticos: number }>({
    totalNovos: 0,
    criticos: 0,
  });
  const {
    empresa,
    setEmpresa,
    empresas,
    empresaObj,
    competencia,
    setCompetencia,
    competencias,
    tema,
    alternarTema,
    densidade,
    alternarDensidade,
    badges,
    buscaAberta,
    abrirBusca,
    fecharBusca,
    dadosAlterados,
    recarregarEmpresas,
    notificar,
    versaoDados,
  } = useApp();

  const pagina = rota[0] ?? 'painel';

  const [estreito, setEstreito] = useState(() => window.matchMedia('(max-width: 860px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 860px)');
    const mudou = () => { setEstreito(media.matches); setMenuAberto(false); };
    media.addEventListener('change', mudou);
    return () => media.removeEventListener('change', mudou);
  }, []);
  useEffect(() => {
    document.title = (MENU.find(m => m.id === pagina)?.rotulo ?? 'Visão geral') + ' · Folha eSocial';
    window.scrollTo(0, 0);
  }, [pagina, rota[1]]);
  useEffect(() => {
    if (menuAberto) document.querySelector<HTMLButtonElement>('.menu-fechar-mobile')?.focus();
  }, [menuAberto]);

  // Carrega contagem inicial de alertas do Radar para o badge da Sidebar
  useEffect(() => {
    let vivo = true;
    api
      .get<{ totalNovos?: number; criticos?: number }>('/api/radar/feed?status=novo')
      .then((d) => {
        if (vivo) {
          setRadarBadge({
            totalNovos: d.totalNovos ?? 0,
            criticos: d.criticos ?? 0,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [versaoDados]);

  // Listener SSE em tempo real (/api/automacao/stream) com cleanup no unmount
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let ativo = true;
    const es = new EventSource('/api/automacao/stream');

    const parseData = (ev: MessageEvent): Record<string, unknown> => {
      try {
        return JSON.parse(String(ev.data ?? '{}')) as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    const atualizarRadarRemoto = () => {
      api
        .get<{ totalNovos?: number; criticos?: number }>('/api/radar/feed?status=novo')
        .then((d) => {
          if (ativo) {
            setRadarBadge({
              totalNovos: d.totalNovos ?? 0,
              criticos: d.criticos ?? 0,
            });
          }
        })
        .catch(() => undefined);
    };

    const onImportacaoAuto = (ev: MessageEvent) => {
      const dados = parseData(ev);
      dadosAlterados();
      recarregarEmpresas().catch(() => undefined);
      const arquivo = typeof dados.arquivo === 'string' ? dados.arquivo : '';
      const novos = typeof dados.novos === 'number' ? dados.novos : typeof dados.eventosNovos === 'number' ? dados.eventosNovos : null;
      const msg = arquivo
        ? `A pasta monitorada importou “${arquivo}”${novos !== null ? ` (${novos} evento(s) novo(s))` : ''}.`
        : 'A pasta monitorada recebeu novos arquivos.';
      notificar(msg, 'sucesso');
      window.dispatchEvent(new CustomEvent('folha:sse', { detail: { tipo: 'importacao_auto', dados } }));
    };

    const onCpfsDescobertos = (ev: MessageEvent) => {
      const dados = parseData(ev);
      const qtd = typeof dados.quantidade === 'number' ? dados.quantidade : Array.isArray(dados.cpfs) ? dados.cpfs.length : null;
      notificar(
        qtd ? `Descobertos ${qtd} CPF(s) em arquivos monitorados.` : 'Novos CPFs descobertos em segundo plano.',
        'info',
      );
      window.dispatchEvent(new CustomEvent('folha:sse', { detail: { tipo: 'cpfs_descobertos', dados } }));
    };

    const onRadarAtualizado = (ev: MessageEvent) => {
      const dados = parseData(ev);
      if (typeof dados.totalNovos === 'number') {
        setRadarBadge({
          totalNovos: dados.totalNovos,
          criticos: typeof dados.criticos === 'number' ? dados.criticos : 0,
        });
      } else {
        atualizarRadarRemoto();
      }
      if (typeof dados.titulo === 'string' && dados.titulo) {
        notificar(`Radar: ${dados.titulo}`, dados.severidade === 'critico' ? 'erro' : 'alerta');
      }
      window.dispatchEvent(new CustomEvent('folha:sse', { detail: { tipo: 'radar_atualizado', dados } }));
    };

    const onWorkflowProgresso = (ev: MessageEvent) => {
      const dados = parseData(ev);
      window.dispatchEvent(new CustomEvent('folha:workflow_progresso', { detail: dados }));
    };

    es.addEventListener('importacao_auto', onImportacaoAuto as EventListener);
    es.addEventListener('cpfs_descobertos', onCpfsDescobertos as EventListener);
    es.addEventListener('radar_atualizado', onRadarAtualizado as EventListener);
    es.addEventListener('workflow_progresso', onWorkflowProgresso as EventListener);

    return () => {
      ativo = false;
      es.removeEventListener('importacao_auto', onImportacaoAuto as EventListener);
      es.removeEventListener('cpfs_descobertos', onCpfsDescobertos as EventListener);
      es.removeEventListener('radar_atualizado', onRadarAtualizado as EventListener);
      es.removeEventListener('workflow_progresso', onWorkflowProgresso as EventListener);
      es.close();
    };
  }, [dadosAlterados, recarregarEmpresas, notificar]);

  const alternarColapso = () => {
    setColapsado((c) => {
      const proximo = !c;
      try {
        localStorage.setItem('folha.menuColapsado', proximo ? '1' : '0');
      } catch {
        /* sem armazenamento */
      }
      return proximo;
    });
  };

  // Atalho global Ctrl+K / Cmd+K para Command Palette e Escape para menu mobile
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (buscaAberta) fecharBusca();
        else abrirBusca();
      } else if (e.key === 'Escape' && menuAberto) {
        setMenuAberto(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [buscaAberta, abrirBusca, fecharBusca, menuAberto]);

  const compsMensais = useMemo(() => competencias.filter((c) => /^\d{4}-\d{2}$/.test(c)), [competencias]);
  const compsAnuais = useMemo(() => competencias.filter((c) => /^\d{4}$/.test(c)), [competencias]);

  const badgeDe = (id: string): { n: number; classe: string } | null => {
    if (id === 'automacao' && radarBadge.totalNovos > 0) {
      return { n: radarBadge.totalNovos, classe: radarBadge.criticos > 0 ? 'erro' : 'alerta' };
    }
    if (id === 'pendencias') {
      const total = Math.max(badges.divergencias, badges.pendencias);
      if (total > 0) return { n: total, classe: badges.divergencias > 0 ? 'erro' : 'alerta' };
    }
    if (id === 'complementos' && badges.faltasCadastro > 0) {
      return { n: badges.faltasCadastro, classe: 'alerta' };
    }
    return null;
  };

  const conteudo = (() => {
    switch (pagina) {
      case 'automacao':
        return <CentralAutomacao abaInicial={rota[1]} />;
      case 'obter':
        return <ObterXmls abaInicial={rota[1]} />;
      case 'copiloto':
        return <Copiloto abaInicial={rota[1]} />;
      case 'importacoes':
        return <Importacoes id={rota[1]} />;
      case 'eventos':
        return <Eventos id={rota[1]} />;
      case 'trabalhadores':
        return <Trabalhadores cpf={rota[1]} />;
      case 'relatorios':
        return <Relatorios tipo={rota[1]} auto={rota[2] === 'previa'} />;
      case 'pendencias':
        return <Pendencias />;
      case 'complementos':
        return <Complementos />;
      case 'empresas':
        return <Empresas />;
      case 'configuracoes':
        return <Configuracoes aba={rota[1]} />;
      default:
        return <Painel key={empresa} navegar={navegar} />;
    }
  })();

  const rotuloEmpresaAtual = empresaObj
    ? `${empresaObj.razao_social ?? 'Sem razão social'} — ${documentoEmpresa(empresaObj.chave, empresaObj.documento_completo)}`
    : 'Nenhuma empresa importada';

  return (
    <div className={`app ${colapsado ? 'menu-colapsado' : ''}`}>
      <a href="#conteudo-principal" className="skip-link">
        Ir para o conteúdo principal
      </a>

      {menuAberto && (
        <div
          className="menu-backdrop nao-imprimir"
          aria-hidden="true"
          onClick={() => setMenuAberto(false)}
        />
      )}

      <nav inert={estreito && !menuAberto} className={`menu nao-imprimir ${menuAberto ? 'aberto' : ''}`} aria-label="Navegação principal">
        <div className="marca">
          <img src="/logo.svg" width="32" height="32" alt="" />
          <div className="marca-texto">
            <strong>Folha eSocial</strong>
            <small>Departamento pessoal</small>
          </div>
          <button
            type="button"
            className="menu-fechar-mobile"
            aria-label="Fechar menu"
            onClick={() => setMenuAberto(false)}
          >
            <IconeFechar size={18} />
          </button>
        </div>

        <div className="menu-itens">
          {MENU.map((m) => {
            const IconeItem = m.icone;
            const badge = badgeDe(m.id);
            return (
              <div key={m.id}>
                {m.grupo && <div className="grupo">{m.grupo}</div>}
                <a
                  href={`#/${m.id}`}
                  aria-current={pagina === m.id ? 'page' : undefined}
                  aria-label={m.rotulo}
                  title={colapsado ? m.rotulo : undefined}
                  onClick={() => setMenuAberto(false)}
                >
                  <span className="menu-link-esq">
                    <IconeItem size={18} className="menu-icone" />
                    <span className="menu-rotulo">{m.rotulo}</span>
                  </span>
                  {badge && (
                    <span className={`menu-badge ${badge.classe}`} aria-label={`${badge.n} pendência(s)`}>
                      {badge.n > 99 ? '99+' : badge.n}
                    </span>
                  )}
                </a>
              </div>
            );
          })}
        </div>

        <div className="rodape-menu">
          <p className="rodape-menu-texto">
            Base local criptografada. Integrações externas são opcionais.
          </p>
          <button
            type="button"
            className="menu-colapsar-btn"
            onClick={alternarColapso}
            aria-label={colapsado ? 'Expandir barra lateral' : 'Recolher barra lateral'}
            title={colapsado ? 'Expandir menu' : 'Recolher menu'}
          >
            {colapsado ? <IconeExpandir size={18} /> : <IconeColapsar size={18} />}
            <span className="menu-rotulo">{colapsado ? 'Expandir' : 'Recolher menu'}</span>
          </button>
        </div>
      </nav>

      <div className="principal" inert={estreito && menuAberto}>
        <header className="topo nao-imprimir">
          <div className="topo-esq">
            <button
              className="botao-icone botao-menu"
              type="button"
              aria-expanded={menuAberto}
              aria-label="Abrir menu de navegação"
              onClick={() => setMenuAberto(!menuAberto)}
            >
              <IconeMenu size={18} />
            </button>

            <div className="contexto">
              <div className="seletor-inline seletor-empresa">
                <label htmlFor="sel-empresa">
                  Empresa
                </label>
                <select
                  id="sel-empresa"
                  className="select-empresa"
                  value={empresa}
                  title={rotuloEmpresaAtual}
                  onChange={(e) => setEmpresa(e.target.value)}
                >
                  {!empresas.length && <option value="">Nenhuma empresa importada</option>}
                  {empresas.map((e) => (
                    <option key={e.chave} value={e.chave}>
                      {(e.razao_social ?? 'Sem razão social') + ' — ' + documentoEmpresa(e.chave, e.documento_completo)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="seletor-inline seletor-competencia">
                <label htmlFor="sel-comp">
                  Competência
                </label>
                <select
                  id="sel-comp"
                  className="select-comp"
                  value={competencia}
                  onChange={(e) => setCompetencia(e.target.value)}
                  disabled={!competencias.length}
                  title="Competência ativa"
                >
                  {!competencias.length && <option value="">Sem competência</option>}
                  {compsMensais.length > 0 && (
                    <optgroup label="Mensais">
                      {compsMensais.map((c) => (
                        <option key={c} value={c}>
                          {fmtComp(c)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {compsAnuais.length > 0 && (
                    <optgroup label="13º Salário">
                      {compsAnuais.map((c) => (
                        <option key={c} value={c}>
                          {fmtComp(c)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {competencia && badges.fechada !== null && (
                <span
                  className={`status-comp ${badges.fechada ? 'fechada' : 'aberta'}`}
                  title={
                    badges.fechada
                      ? 'Competência com fechamento S-1299 ativo'
                      : 'Competência sem fechamento S-1299 ou reaberta'
                  }
                >
                  <i className="status-ponto" />
                  {badges.fechada ? 'Fechada' : 'Aberta'}
                </span>
              )}
            </div>
          </div>

          <div className="topo-dir">
            <button
              type="button"
              className="btn-busca"
              onClick={abrirBusca}
              aria-label="Buscar no sistema" title="Busca rápida e comandos (Ctrl+K)"
            >
              <IconeBusca size={15} />
              <span className="btn-busca-texto">Buscar</span>
              <kbd>Ctrl+K</kbd>
            </button>

            <button
              type="button"
              className={`botao-icone ${densidade === 'compacto' ? 'ativo' : ''}`}
              onClick={alternarDensidade}
              title={densidade === 'compacto' ? 'Densidade compacta (clique para padrão)' : 'Densidade padrão (clique para compacta)'}
              aria-label="Alternar densidade das tabelas"
              aria-pressed={densidade === 'compacto'}
            >
              <IconeDensidade size={17} />
            </button>

            <button
              type="button"
              className="botao-icone"
              onClick={alternarTema}
              title={tema === 'claro' ? 'Mudar para tema escuro' : 'Mudar para tema claro'}
              aria-label={tema === 'claro' ? 'Mudar para tema escuro' : 'Mudar para tema claro'}
            >
              {tema === 'claro' ? <IconeLua size={17} /> : <IconeSol size={17} />}
            </button>

            <span
              className="selo-local"
              title="O serviço aceita conexões somente deste computador (127.0.0.1)"
            >
              <IconeEscudo size={14} />
              <span>Local</span>
            </span>
          </div>
        </header>

        <main id="conteudo-principal" data-pagina={pagina} className="conteudo" tabIndex={-1}>
          <Suspense
            fallback={
              <div className="pilha">
                <Skeleton tipo="kpi" />
                <Skeleton tipo="tabela" linhas={6} />
              </div>
            }
          >
            {conteudo}
          </Suspense>
        </main>
      </div>

      {buscaAberta && <PaletaComandos aoAlternarColapso={alternarColapso} colapsado={colapsado} />}
      <GavetaOrigem />
      <ModalComplemento />
      <Notificacao />
    </div>
  );
}

// ------------------------------------------------------------------ Command Palette (Ctrl+K)
interface ComandoItem {
  id: string;
  grupo: string;
  titulo: string;
  subtitulo?: string;
  busca: string;
  executar: () => void;
}

interface TrabResumo {
  cpf: string;
  nome: Val | string;
  matricula?: string | null;
  cargo?: string | null;
}

function PaletaComandos({
  aoAlternarColapso,
  colapsado,
}: {
  aoAlternarColapso: () => void;
  colapsado: boolean;
}) {
  const {
    fecharBusca,
    empresas,
    empresa,
    setEmpresa,
    competencias,
    setCompetencia,
    tema,
    alternarTema,
    densidade,
    alternarDensidade,
    ir,
    versaoDados,
  } = useApp();

  const [consulta, setConsulta] = useState('');
  const [ativo, setAtivo] = useState(0);
  const [catalogo, setCatalogo] = useState<DefinicaoRelatorio[]>([]);
  const [trabalhadores, setTrabalhadores] = useState<TrabResumo[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow || '';
      anterior?.focus?.();
    };
  }, []);

  useEffect(() => {
    let vivo = true;
    api
      .get<DefinicaoRelatorio[]>('/api/relatorios/catalogo')
      .then((d) => vivo && setCatalogo(d))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    if (!empresa) {
      setTrabalhadores([]);
      return;
    }
    let vivo = true;
    api
      .get<TrabResumo[]>(`/api/trabalhadores${qs({ empresa })}`)
      .then((d) => vivo && setTrabalhadores(d))
      .catch(() => vivo && setTrabalhadores([]));
    return () => {
      vivo = false;
    };
  }, [empresa, versaoDados]);

  const itens = useMemo<ComandoItem[]>(() => {
    const lista: ComandoItem[] = [];

    for (const m of MENU) {
      lista.push({
        id: `pag:${m.id}`,
        grupo: 'Páginas',
        titulo: m.rotulo,
        subtitulo: `#/${m.id}`,
        busca: `${m.rotulo} ${m.id} ${m.grupo ?? ''}`,
        executar: () => {
          ir(m.id);
          fecharBusca();
        },
      });
    }

    for (const r of catalogo) {
      lista.push({
        id: `rel:${r.tipo}`,
        grupo: 'Relatórios',
        titulo: r.titulo,
        subtitulo: r.descricao,
        busca: `${r.titulo} ${r.tipo} ${r.descricao} relatorio`,
        executar: () => {
          ir(`relatorios/${r.tipo}`);
          fecharBusca();
        },
      });
    }

    for (const t of trabalhadores) {
      const nomeTexto = ehVal(t.nome) ? textoCelula(t.nome) : String(t.nome ?? '');
      lista.push({
        id: `trab:${t.cpf}`,
        grupo: 'Trabalhadores',
        titulo: nomeTexto || fmtCpf(t.cpf),
        subtitulo: [fmtCpf(t.cpf), t.matricula ? `Mat. ${t.matricula}` : '', t.cargo ?? ''].filter(Boolean).join(' · '),
        busca: `${nomeTexto} ${t.cpf} ${fmtCpf(t.cpf)} ${t.matricula ?? ''} ${t.cargo ?? ''} trabalhador`,
        executar: () => {
          ir(`trabalhadores/${t.cpf}`);
          fecharBusca();
        },
      });
    }

    for (const e of empresas) {
      const doc = documentoEmpresa(e.chave, e.documento_completo);
      lista.push({
        id: `emp:${e.chave}`,
        grupo: 'Empresas',
        titulo: e.razao_social ?? 'Sem razão social',
        subtitulo: doc,
        busca: `${e.razao_social ?? ''} ${e.nome_fantasia ?? ''} ${doc} ${e.chave} empresa`,
        executar: () => {
          setEmpresa(e.chave);
          ir('painel');
          fecharBusca();
        },
      });
    }

    for (const c of competencias) {
      const rot = fmtComp(c);
      lista.push({
        id: `comp:${c}`,
        grupo: 'Competências',
        titulo: `Competência ${rot}`,
        subtitulo: /^\d{4}$/.test(c) ? '13º salário (anual)' : 'Folha mensal',
        busca: `${rot} ${c} competencia 13`,
        executar: () => {
          setCompetencia(c);
          fecharBusca();
        },
      });
    }

    lista.push(
      {
        id: 'acao:empresa-nova',
        grupo: 'Ações rápidas',
        titulo: 'Recebi uma Empresa Nova (Agente)',
        subtitulo: 'Agente 6 etapas: ingestão universal, CPFs, Prova Real Δ, Espelho e Kit ZIP',
        busca: 'recebi empresa nova agente assuncao 6 etapas drop universal regua 35 dias',
        executar: () => {
          ir('automacao/empresa-nova');
          fecharBusca();
        },
      },
      {
        id: 'acao:radar-briefing',
        grupo: 'Ações rápidas',
        titulo: 'Radar Proativo & Briefing',
        subtitulo: 'Briefing diário da carteira, prazos legais e feed de alertas',
        busca: 'radar proativo briefing diario alertas prazos carteira',
        executar: () => {
          ir('automacao/radar');
          fecharBusca();
        },
      },
      {
        id: 'acao:espelho-guias',
        grupo: 'Ações rápidas',
        titulo: 'Espelho de Guias (DCTFWeb / FGTS)',
        subtitulo: 'Prova Real Δ INSS/FGTS/IRRF, códigos tpCR e semáforo de prontidão',
        busca: 'espelho guias dctfweb fgts digital prova real delta s-5011 s-5012 s-5013 darf',
        executar: () => {
          ir('automacao/guias');
          fecharBusca();
        },
      },
      {
        id: 'acao:conectores-serpro',
        grupo: 'Ações rápidas',
        titulo: 'SERPRO Integra Contador & Watcher',
        subtitulo: 'Watcher Downloads Windows, SERPRO BYOK DPAPI e Dataprev eConsignado',
        busca: 'serpro integra contador watcher downloads dataprev econsignado 9253 conectores',
        executar: () => {
          ir('automacao/conectores');
          fecharBusca();
        },
      },
      {
        id: 'acao:copiloto',
        grupo: 'Ações rápidas',
        titulo: 'Abrir Copiloto IA & Raio-X',
        subtitulo: 'Diagnóstico de empresa nova, auditoria S-1010 e chat auditor',
        busca: 'copiloto ia raio-x empresa nova auditor rubricas chat plano acao',
        executar: () => {
          ir('copiloto');
          fecharBusca();
        },
      },
      {
        id: 'acao:sync-a1',
        grupo: 'Ações rápidas',
        titulo: 'Sincronizar eSocial com Certificado A1',
        subtitulo: 'Webservice oficial com cofre DPAPI e procuração e-CAC',
        busca: 'sincronizar esocial certificado a1 pfx p12 download procuracao',
        executar: () => {
          ir('obter/a1');
          fecharBusca();
        },
      },
      {
        id: 'acao:monitor-esocial',
        grupo: 'Ações rápidas',
        titulo: 'Monitor "O que subiu" (eSocial)',
        subtitulo: 'Linha do tempo cronológica de eventos, retificações e fechamentos',
        busca: 'monitor o que subiu esocial linha tempo envios s-1299 s-3000',
        executar: () => {
          ir('obter/monitor');
          fecharBusca();
        },
      },
      {
        id: 'acao:tema',
        grupo: 'Ações rápidas',
        titulo: tema === 'claro' ? 'Mudar para tema escuro' : 'Mudar para tema claro',
        subtitulo: 'Alterna a aparência da interface',
        busca: 'tema escuro claro dark light aparencia',
        executar: () => {
          alternarTema();
          fecharBusca();
        },
      },
      {
        id: 'acao:densidade',
        grupo: 'Ações rápidas',
        titulo: densidade === 'compacto' ? 'Usar densidade padrão nas tabelas' : 'Usar densidade compacta nas tabelas',
        subtitulo: 'Ajusta o espaçamento de linhas das tabelas',
        busca: 'densidade compacto padrao tabela espacamento',
        executar: () => {
          alternarDensidade();
          fecharBusca();
        },
      },
      {
        id: 'acao:menu',
        grupo: 'Ações rápidas',
        titulo: colapsado ? 'Expandir barra lateral' : 'Recolher barra lateral',
        subtitulo: 'Alterna a largura do menu principal',
        busca: 'menu sidebar barra lateral recolher expandir',
        executar: () => {
          aoAlternarColapso();
          fecharBusca();
        },
      },
    );

    return lista;
  }, [
    catalogo,
    trabalhadores,
    empresas,
    competencias,
    tema,
    densidade,
    colapsado,
    ir,
    fecharBusca,
    setEmpresa,
    setCompetencia,
    alternarTema,
    alternarDensidade,
    aoAlternarColapso,
  ]);

  const filtrados = useMemo(() => {
    const q = consulta
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!q) return itens.slice(0, 24);
    const termos = q.split(/\s+/).filter(Boolean);
    return itens
      .filter((item) => {
        const alvo = item.busca
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return termos.every((t) => alvo.includes(t));
      })
      .slice(0, 32);
  }, [itens, consulta]);

  useEffect(() => {
    setAtivo(0);
  }, [consulta]);

  useEffect(() => {
    const el = listaRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${ativo}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [ativo]);

  const grupos = useMemo(() => {
    const mapa = new Map<string, Array<{ item: ComandoItem; idx: number }>>();
    filtrados.forEach((item, idx) => {
      const arr = mapa.get(item.grupo) ?? [];
      arr.push({ item, idx });
      mapa.set(item.grupo, arr);
    });
    return [...mapa.entries()];
  }, [filtrados]);

  return (
    <div className="fundo-modal centro paleta-fundo nao-imprimir" onClick={fecharBusca}>
      <div
        className="paleta-comandos"
        role="dialog"
        aria-modal="true"
        aria-label="Busca rápida e comandos"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            fecharBusca();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAtivo((i) => (filtrados.length ? (i + 1) % filtrados.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAtivo((i) => (filtrados.length ? (i - 1 + filtrados.length) % filtrados.length : 0));
          } else if (e.key === 'Enter' && filtrados[ativo]) {
            e.preventDefault();
            filtrados[ativo].executar();
          }
        }}
      >
        <div className="paleta-input-wrap">
          <IconeBusca size={18} className="paleta-icone" />
          <input
            ref={inputRef}
            type="search"
            className="paleta-input"
            placeholder="Ir para página, relatório, trabalhador, empresa ou comando…"
            value={consulta}
            onChange={(e) => setConsulta(e.target.value)}
            aria-label="Buscar páginas, relatórios, trabalhadores, empresas ou ações"
          />
          <button type="button" className="botao-icone pequeno" onClick={fecharBusca} aria-label="Fechar busca">
            <IconeFechar size={16} />
          </button>
        </div>

        <div className="paleta-lista" ref={listaRef} role="listbox">
          {!filtrados.length ? (
            <div className="paleta-vazio">Nenhum resultado encontrado para “{consulta}”.</div>
          ) : (
            grupos.map(([nomeGrupo, entradas]) => (
              <div key={nomeGrupo} className="paleta-grupo">
                <div className="paleta-grupo-titulo">{nomeGrupo}</div>
                {entradas.map(({ item, idx }) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === ativo}
                    data-cmd-idx={idx}
                    className={`paleta-item ${idx === ativo ? 'ativo' : ''}`}
                    onMouseEnter={() => setAtivo(idx)}
                    onClick={() => item.executar()}
                  >
                    <span className="paleta-item-titulo">{item.titulo}</span>
                    {item.subtitulo && <span className="paleta-item-sub">{item.subtitulo}</span>}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>

        <div className="paleta-rodape">
          <span><kbd>↑</kbd> <kbd>↓</kbd> navegar</span>
          <span><kbd>Enter</kbd> abrir</span>
          <span><kbd>Esc</kbd> fechar</span>
        </div>
      </div>
    </div>
  );
}
