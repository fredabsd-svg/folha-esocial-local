import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Val } from '../../server/src/compartilhado/tipos';
import { api, qs } from './api';

export type Tema = 'claro' | 'escuro';
export type Densidade = 'padrao' | 'compacto';
export type TipoNotificacao = 'sucesso' | 'erro' | 'info' | 'alerta';

export interface Empresa {
  id: number;
  tp_insc: string;
  nr_insc: string;
  chave: string;
  razao_social: string | null;
  nome_fantasia: string | null;
  documento_completo: string | null;
  perfil_acesso: string | null;
  autorizacao_obs: string | null;
  observacoes: string | null;
  origem_cadastro: string;
  estatisticas: { eventos: number; trabalhadores: number; ultima: string | null };
  fechada_ultima?: boolean;
  tem_s1010?: boolean;
  tem_s2200?: boolean;
  xsd_invalidos?: number;
  conflitos?: number;
}

export interface NotificacaoItem {
  id: number;
  texto: string;
  tipo: TipoNotificacao;
}

export interface Badges {
  pendencias: number;
  divergencias: number;
  faltasCadastro: number;
  fechada: boolean | null;
}

export interface ComplementoPedido {
  escopo: string;
  referencia: string;
  campo: string;
  rotulo: string;
  formato?: string;
  aoSalvar?: () => void;
}

interface Ctx {
  empresa: string;
  setEmpresa: (e: string) => void;
  empresaObj: Empresa | null;
  competencia: string;
  setCompetencia: (c: string) => void;
  empresas: Empresa[];
  competencias: string[];
  recarregarEmpresas: () => Promise<void>;
  recarregar: () => void;
  origem: Val | null;
  abrirOrigem: (v: Val | null) => void;
  notificar: (texto: string, tipo?: TipoNotificacao) => void;
  avisar: (texto: string, tipo?: TipoNotificacao) => void;
  notificacao: NotificacaoItem | null;
  notificacoes: NotificacaoItem[];
  fecharNotificacao: (id: number) => void;
  complementar: ComplementoPedido | null;
  pedirComplemento: (p: ComplementoPedido | null) => void;
  versaoDados: number;
  dadosAlterados: () => void;
  tema: Tema;
  alternarTema: () => void;
  densidade: Densidade;
  alternarDensidade: () => void;
  badges: Badges;
  atualizarBadges: () => Promise<void>;
  buscaAberta: boolean;
  abrirBusca: () => void;
  fecharBusca: () => void;
  ir: (r: string) => void;
  rota: string;
  param?: string;
  sub?: string;
}

const Contexto = createContext<Ctx | null>(null);

const BADGES_VAZIO: Badges = {
  pendencias: 0,
  divergencias: 0,
  faltasCadastro: 0,
  fechada: null,
};

function lerLocal(chave: string) {
  try {
    return localStorage.getItem(chave) ?? '';
  } catch {
    return '';
  }
}

function gravarLocal(chave: string, v: string) {
  try {
    localStorage.setItem(chave, v);
  } catch {
    /* sem armazenamento local: segue */
  }
}

function temaInicial(): Tema {
  const salvo = lerLocal('folha.tema');
  if (salvo === 'claro' || salvo === 'escuro') return salvo;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'escuro';
  }
  return 'claro';
}

function densidadeInicial(): Densidade {
  const salvo = lerLocal('folha.densidade');
  return salvo === 'compacto' ? 'compacto' : 'padrao';
}

function lerSegmentosRota(): string[] {
  return window.location.hash
    .replace(/^#\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

export function ProvedorApp({ children }: { children: ReactNode }) {
  const [empresa, setEmpresaE] = useState(() => lerLocal('folha.empresa'));
  const [competencia, setCompetenciaE] = useState(() => lerLocal('folha.competencia'));
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [competencias, setCompetencias] = useState<string[]>([]);
  const [origem, abrirOrigem] = useState<Val | null>(null);
  const [notificacoes, setNotificacoes] = useState<NotificacaoItem[]>([]);
  const [complementar, pedirComplemento] = useState<ComplementoPedido | null>(null);
  const [versaoDados, setVersao] = useState(0);
  const [tema, setTema] = useState<Tema>(temaInicial);
  const [densidade, setDensidade] = useState<Densidade>(densidadeInicial);
  const [badges, setBadges] = useState<Badges>(BADGES_VAZIO);
  const [buscaAberta, setBuscaAberta] = useState(false);
  const [segmentos, setSegmentos] = useState<string[]>(lerSegmentosRota);
  const nextToastId = useRef(1);
  const pedidoLista = useRef(0);
  const pedidoBadges = useRef(0);
  const empresaAtual = useRef(empresa);
  const competenciaAtual = useRef(competencia);

  useEffect(() => {
    const onHash = () => setSegmentos(lerSegmentosRota());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    gravarLocal('folha.tema', tema);
  }, [tema]);

  useEffect(() => {
    document.documentElement.dataset.densidade = densidade;
    gravarLocal('folha.densidade', densidade);
  }, [densidade]);

  const setEmpresa = useCallback((e: string) => {
    if (e !== empresaAtual.current) {
      empresaAtual.current = e;
      pedidoBadges.current++;
      setBadges(BADGES_VAZIO);
      setCompetencias([]);
      abrirOrigem(null);
      pedirComplemento(null);
    }
    setEmpresaE(e);
    gravarLocal('folha.empresa', e);
  }, []);

  const setCompetencia = useCallback((c: string) => {
    if (competenciaAtual.current !== c) {
      competenciaAtual.current = c;
      pedidoBadges.current++;
      setBadges(BADGES_VAZIO);
      abrirOrigem(null);
    }
    setCompetenciaE(c);
    gravarLocal('folha.competencia', c);
  }, []);

  const ir = useCallback((r: string) => {
    window.location.hash = r.startsWith('#') ? r : `#/${r.replace(/^\/+/, '')}`;
  }, []);

  const alternarTema = useCallback(() => {
    setTema((t) => (t === 'claro' ? 'escuro' : 'claro'));
  }, []);

  const alternarDensidade = useCallback(() => {
    setDensidade((d) => (d === 'padrao' ? 'compacto' : 'padrao'));
  }, []);

  const abrirBusca = useCallback(() => setBuscaAberta(true), []);
  const fecharBusca = useCallback(() => setBuscaAberta(false), []);

  const recarregarEmpresas = useCallback(async () => {
    const pedido = ++pedidoLista.current;
    const lista = await api.get<Empresa[]>('/api/empresas');
    if (pedido !== pedidoLista.current) return;
    setEmpresas(lista);
    if (!lista.length) setEmpresa('');
    else if (!lista.some((e) => e.chave === empresaAtual.current)) setEmpresa(lista[0].chave);
  }, [setEmpresa]);

  const dadosAlterados = useCallback(() => setVersao((v) => v + 1), []);

  // A lista de empresas já é recarregada pelo efeito de versaoDados.
  const recarregar = dadosAlterados;

  useEffect(() => {
    recarregarEmpresas().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versaoDados]);

  useEffect(() => {
    let vivo = true;
    if (!empresa) {
      setCompetencias([]);
      setCompetencia('');
      return;
    }
    api.get<string[]>('/api/competencias?empresa=' + encodeURIComponent(empresa))
      .then(c => {
        if (!vivo || empresa !== empresaAtual.current) return;
        const validas = c.filter(x => /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(x));
        setCompetencias(validas);
        if (!validas.includes(competenciaAtual.current))
          setCompetencia(validas.find(x => x.length === 7) ?? validas[0] ?? '');
      })
      .catch(() => {
        if (vivo && empresa === empresaAtual.current) {
          setCompetencias([]);
          setCompetencia('');
        }
      });
    return () => { vivo = false; };
  }, [empresa, versaoDados, setCompetencia]);

  const atualizarBadges = useCallback(async () => {
    const pedido = ++pedidoBadges.current;
    const aplicar = (valor: Badges) => {
      if (pedido === pedidoBadges.current) setBadges(valor);
    };
    if (!empresa) {
      setBadges(BADGES_VAZIO);
      return;
    }
    try {
      const [painelRes, cobRes] = await Promise.all([
        api.get<{
          empresa?: {
            resumo: Array<{
              competencia: string;
              divergencias: number;
              pendencias: number;
              fechamento: string;
            }>;
          };
        }>(`/api/painel${qs({ empresa, competencia })}`),
        api.get<{
          razaoSocial?: boolean;
          trabalhadoresSemCadastro?: number;
          rubricasSemDescricao?: number;
        }>(`/api/cobertura?empresa=${encodeURIComponent(empresa)}`),
      ]);

      const faltasCadastro =
        (cobRes.trabalhadoresSemCadastro ?? 0) +
        (cobRes.rubricasSemDescricao ?? 0) +
        (cobRes.razaoSocial === false ? 1 : 0);

      const resumo = painelRes.empresa?.resumo ?? [];
      const atual = resumo.find((r) => r.competencia === competencia) ?? (!competencia ? resumo[0] : undefined);

      if (atual) {
        aplicar({
          pendencias: atual.pendencias ?? 0,
          divergencias: atual.divergencias ?? 0,
          faltasCadastro,
          fechada: atual.fechamento === 'fechada',
        });
        return;
      }

      if (competencia) {
        try {
          const p = await api.get<{
            pendencias: Array<{ nivel: string }>;
            divergencias: { linhas: unknown[] } | null;
          }>(`/api/pendencias${qs({ empresa, competencia })}`);
          aplicar({
            pendencias: p.pendencias.filter((x) => x.nivel !== 'info').length,
            divergencias: p.divergencias?.linhas?.length ?? 0,
            faltasCadastro,
            fechada: null,
          });
          return;
        } catch {
          /* segue com resumo parcial */
        }
      }

      aplicar({
        pendencias: 0,
        divergencias: 0,
        faltasCadastro,
        fechada: null,
      });
    } catch {
      /* mantém estado atual em erro transitório */
    }
  }, [empresa, competencia]);

  useEffect(() => {
    atualizarBadges().catch(() => undefined);
  }, [atualizarBadges, versaoDados]);

  const fecharNotificacao = useCallback((id: number) => {
    setNotificacoes((lista) => lista.filter((n) => n.id !== id));
  }, []);

  const notificar = useCallback((texto: string, tipo: TipoNotificacao = 'sucesso') => {
    const id = nextToastId.current++;
    setNotificacoes((lista) => [...lista.slice(-3), { id, texto, tipo }]);
    // Erro fica na tela até ser fechado; os demais saem sozinhos, com tempo de leitura.
    if (tipo === 'erro') return;
    const prazo = Math.min(15_000, (tipo === 'alerta' ? 8000 : 5000) + texto.length * 30);
    window.setTimeout(() => {
      setNotificacoes((lista) => lista.filter((n) => n.id !== id));
    }, prazo);
  }, []);

  const empresaObj = useMemo(
    () => empresas.find((e) => e.chave === empresa) ?? null,
    [empresas, empresa],
  );

  const notificacao = notificacoes.length ? notificacoes[notificacoes.length - 1] : null;
  const rota = segmentos[0] ?? 'painel';
  const param = segmentos[1];
  const sub = segmentos[2];

  return (
    <Contexto.Provider
      value={{
        empresa,
        setEmpresa,
        empresaObj,
        competencia,
        setCompetencia,
        empresas,
        competencias,
        recarregarEmpresas,
        recarregar,
        origem,
        abrirOrigem,
        notificar,
        avisar: notificar,
        notificacao,
        notificacoes,
        fecharNotificacao,
        complementar,
        pedirComplemento,
        versaoDados,
        dadosAlterados,
        tema,
        alternarTema,
        densidade,
        alternarDensidade,
        badges,
        atualizarBadges,
        buscaAberta,
        abrirBusca,
        fecharBusca,
        ir,
        rota,
        param,
        sub,
      }}
    >
      {children}
    </Contexto.Provider>
  );
}

export function useApp() {
  const c = useContext(Contexto);
  if (!c) throw new Error('Contexto ausente');
  return c;
}

/** Carrega dados assíncronos com estados de carregamento e erro. */
export function useCarregar<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [n, setN] = useState(0);
  const app = useContext(Contexto);
  const alvo = `${app?.empresa ?? ''}|${app?.competencia ?? ''}`;
  const alvoCarregado = useRef(alvo);
  useEffect(() => {
    let vivo = true;
    // Trocou de empresa ou competência e a busca depende disso: o que está na tela é de outra.
    if (alvoCarregado.current !== alvo) {
      alvoCarregado.current = alvo;
      setDados(null);
    }
    setCarregando(true);
    setErro(null);
    fn()
      .then((d) => vivo && setDados(d))
      .catch((e: Error) => vivo && setErro(e.message))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { dados, erro, carregando, recarregar: () => setN((x) => x + 1), setDados };
}

/** Rota baseada no hash (#/pagina/parametro). */
export function useRota(): [string[], (r: string) => void] {
  const [rota, setRota] = useState(lerSegmentosRota);
  useEffect(() => {
    const f = () => setRota(lerSegmentosRota());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return [rota, (r: string) => (window.location.hash = r.startsWith('#') ? r : `#/${r.replace(/^\/+/, '')}`)];
}
