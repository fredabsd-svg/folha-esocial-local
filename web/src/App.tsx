import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { GavetaOrigem, ModalComplemento, Notificacao, Skeleton, Vazio } from './componentes';
import { useApp, useRota } from './contexto';
import {
  IconeBusca,
  IconeColapsar,
  IconeDensidade,
  IconeEscudo,
  IconeExpandir,
  IconeFechar,
  IconeLua,
  IconeMenu,
  IconeSol,
} from './icones';
import { MENU } from './menu';
import { PaletaComandos } from './paleta';
import { SeletorCompetencia, SeletorEmpresa } from './seletores';
import { Painel } from './paginas/Painel';
import { qtd } from './formato';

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
    document.title = (MENU.find(m => m.id === pagina)?.rotulo ?? 'Página não encontrada') + ' · Folha eSocial';
    window.scrollTo(0, 0);
  }, [pagina, rota[1]]);
  const botaoMenu = useRef<HTMLButtonElement>(null);
  const menuJaAbriu = useRef(false);
  useEffect(() => {
    if (menuAberto) {
      menuJaAbriu.current = true;
      document.querySelector<HTMLButtonElement>('.menu-fechar-mobile')?.focus();
    } else if (menuJaAbriu.current) {
      menuJaAbriu.current = false;
      botaoMenu.current?.focus();
    }
  }, [menuAberto]);

  // A paleta pode pedir um filtro de eventos com a lista já aberta: remontar faz a página relê-lo.
  const [revEventos, setRevEventos] = useState(0);
  useEffect(() => {
    const f = () => setRevEventos((n) => n + 1);
    window.addEventListener('folha:filtrar-eventos', f);
    return () => window.removeEventListener('folha:filtrar-eventos', f);
  }, []);

  // Contagem de alertas do Radar para o selo do menu; só a resposta mais recente vale.
  const pedidoRadar = useRef(0);
  const atualizarRadar = useCallback(() => {
    const pedido = ++pedidoRadar.current;
    api
      .get<{ totalNovos?: number; criticos?: number }>('/api/radar/feed?status=novo')
      .then((d) => {
        if (pedido === pedidoRadar.current) setRadarBadge({ totalNovos: d.totalNovos ?? 0, criticos: d.criticos ?? 0 });
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => atualizarRadar(), [atualizarRadar, versaoDados]);

  // Listener SSE em tempo real (/api/automacao/stream) com cleanup no unmount
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/automacao/stream');

    const parseData = (ev: MessageEvent): Record<string, unknown> => {
      try {
        // O servidor envia { tipo, dados, em }: o conteúdo está em `dados`.
        const envelope = JSON.parse(String(ev.data ?? '{}')) as { dados?: Record<string, unknown> };
        return envelope.dados ?? {};
      } catch {
        return {};
      }
    };

    const onImportacaoAuto = (ev: MessageEvent) => {
      const dados = parseData(ev);
      dadosAlterados();
      const arquivo = typeof dados.arquivo === 'string' ? dados.arquivo : '';
      const novos = typeof dados.novos === 'number' ? dados.novos : typeof dados.eventosNovos === 'number' ? dados.eventosNovos : null;
      const msg = arquivo
        ? `A pasta monitorada importou “${arquivo}”${novos !== null ? ` (${qtd(novos, 'evento novo', 'eventos novos')})` : ''}.`
        : 'A pasta monitorada recebeu novos arquivos.';
      notificar(msg, 'sucesso');
      window.dispatchEvent(new CustomEvent('folha:sse', { detail: { tipo: 'importacao_auto', dados } }));
    };

    const onCpfsDescobertos = (ev: MessageEvent) => {
      const dados = parseData(ev);
      const total = typeof dados.quantidade === 'number' ? dados.quantidade : Array.isArray(dados.cpfs) ? dados.cpfs.length : null;
      notificar(
        total ? `Descobertos ${qtd(total, 'CPF', 'CPFs')} em arquivos monitorados.` : 'Novos CPFs descobertos em segundo plano.',
        'info',
      );
      window.dispatchEvent(new CustomEvent('folha:sse', { detail: { tipo: 'cpfs_descobertos', dados } }));
    };

    const onRadarAtualizado = (ev: MessageEvent) => {
      const dados = parseData(ev);
      if (typeof dados.totalNovos === 'number') {
        pedidoRadar.current++;
        setRadarBadge({
          totalNovos: dados.totalNovos,
          criticos: typeof dados.criticos === 'number' ? dados.criticos : 0,
        });
      } else {
        atualizarRadar();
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
      es.removeEventListener('importacao_auto', onImportacaoAuto as EventListener);
      es.removeEventListener('cpfs_descobertos', onCpfsDescobertos as EventListener);
      es.removeEventListener('radar_atualizado', onRadarAtualizado as EventListener);
      es.removeEventListener('workflow_progresso', onWorkflowProgresso as EventListener);
      es.close();
    };
  }, [dadosAlterados, notificar, atualizarRadar]);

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

  // Ao trocar de empresa numa ficha, volta à lista: o item aberto é da empresa anterior.
  const trocarEmpresa = (chave: string) => {
    if ((pagina === 'trabalhadores' || pagina === 'eventos') && rota[1]) navegar(pagina);
    setEmpresa(chave);
  };

  // `key={empresa}`: filtros e formulários de uma empresa não passam para outra.
  const conteudo = (() => {
    switch (pagina) {
      case 'painel':
        return <Painel key={empresa} navegar={navegar} />;
      case 'automacao':
        return <CentralAutomacao abaInicial={rota[1]} />;
      case 'obter':
        return <ObterXmls abaInicial={rota[1]} />;
      case 'copiloto':
        return <Copiloto abaInicial={rota[1]} />;
      case 'importacoes':
        return <Importacoes id={rota[1]} />;
      case 'eventos':
        return <Eventos key={`${empresa}:${revEventos}`} id={rota[1]} />;
      case 'trabalhadores':
        return <Trabalhadores key={empresa} cpf={rota[1]} />;
      case 'relatorios':
        return <Relatorios key={empresa} tipo={rota[1]} auto={rota[2] === 'previa'} />;
      case 'pendencias':
        return <Pendencias key={empresa} />;
      case 'complementos':
        return <Complementos key={empresa} />;
      case 'empresas':
        return <Empresas />;
      case 'configuracoes':
        return <Configuracoes aba={rota[1]} />;
      default:
        return (
          <Vazio
            titulo="Página não encontrada"
            descricao={`O endereço “#/${pagina}” não existe no sistema.`}
            acao={
              <a className="botao primario" href="#/painel">
                Ir para a Visão geral
              </a>
            }
          />
        );
    }
  })();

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
                  aria-label={badge ? `${m.rotulo}: ${badge.n} ${badge.n === 1 ? 'item pede' : 'itens pedem'} atenção` : m.rotulo}
                  title={colapsado ? m.rotulo : undefined}
                  onClick={() => setMenuAberto(false)}
                >
                  <span className="menu-link-esq">
                    <IconeItem size={18} className="menu-icone" />
                    <span className="menu-rotulo">{m.rotulo}</span>
                  </span>
                  {badge && (
                    <span className={`menu-badge ${badge.classe}`} aria-hidden="true">
                      {badge.n > 99 ? '99+' : badge.n}
                    </span>
                  )}
                </a>
              </div>
            );
          })}
        </div>

        <div className="rodape-menu">
          <button type="button" className="menu-colapsar-btn so-estreito" onClick={alternarTema}>
            {tema === 'claro' ? <IconeLua size={18} /> : <IconeSol size={18} />}
            <span className="menu-rotulo">{tema === 'claro' ? 'Tema escuro' : 'Tema claro'}</span>
          </button>
          <button
            type="button"
            className="menu-colapsar-btn so-estreito"
            onClick={alternarDensidade}
            aria-pressed={densidade === 'compacto'}
          >
            <IconeDensidade size={18} />
            <span className="menu-rotulo">Tabelas compactas</span>
          </button>
          <p className="rodape-local" title="Base criptografada neste computador; o serviço só aceita conexões dele (127.0.0.1).">
            <IconeEscudo size={14} />
            <span className="menu-rotulo">Dados neste computador</span>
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
              ref={botaoMenu}
              className="botao-icone botao-menu"
              type="button"
              aria-expanded={menuAberto}
              aria-label="Abrir menu de navegação"
              onClick={() => setMenuAberto(!menuAberto)}
            >
              <IconeMenu size={18} />
            </button>

            <div className="contexto">
              <SeletorEmpresa empresas={empresas} atual={empresa} aoEscolher={trocarEmpresa} />
              <SeletorCompetencia competencias={competencias} atual={competencia} aoEscolher={setCompetencia} />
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
              className={`botao-icone so-largo ${densidade === 'compacto' ? 'ativo' : ''}`}
              onClick={alternarDensidade}
              title={densidade === 'compacto' ? 'Densidade compacta (clique para padrão)' : 'Densidade padrão (clique para compacta)'}
              aria-label="Alternar densidade das tabelas"
              aria-pressed={densidade === 'compacto'}
            >
              <IconeDensidade size={17} />
            </button>

            <button
              type="button"
              className="botao-icone so-largo"
              onClick={alternarTema}
              title={tema === 'claro' ? 'Mudar para tema escuro' : 'Mudar para tema claro'}
              aria-label={tema === 'claro' ? 'Mudar para tema escuro' : 'Mudar para tema claro'}
            >
              {tema === 'claro' ? <IconeLua size={17} /> : <IconeSol size={17} />}
            </button>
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

