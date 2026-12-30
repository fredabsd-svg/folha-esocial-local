import { useEffect, useMemo, useRef, useState } from 'react';
import type { DefinicaoRelatorio, Val } from '../../server/src/compartilhado/tipos';
import { api, qs } from './api';
import { ordenarPorRelevancia, termosCompetencia } from './busca';
import { useCliqueNoFundo, useFocoPreso } from './componentes';
import { useApp } from './contexto';
import { competencia as fmtComp, cpf as fmtCpf, documentoEmpresa, ehVal, textoCelula } from './formato';
import { IconeBusca, IconeFechar } from './icones';
import { MENU } from './menu';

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

export function PaletaComandos({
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
  const [eventos, setEventos] = useState<Array<{ codigo: string; nome: string }>>([]);
  const caixaRef = useRef<HTMLDivElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);

  useFocoPreso(caixaRef, fecharBusca);
  const fundo = useCliqueNoFundo(fecharBusca);

  useEffect(() => {
    let vivo = true;
    api
      .get<{ eventos: Record<string, { codigo: string; nome: string }> }>('/api/catalogo')
      .then((d) => vivo && setEventos(Object.values(d.eventos ?? {})))
      .catch(() => undefined);
    return () => {
      vivo = false;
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
        busca: `${m.id} ${m.grupo ?? ''} ${m.id === 'automacao' ? 'automacao guias radar' : ''}`,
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
        busca: `${termosCompetencia(c)} competencia folha`,
        executar: () => {
          setCompetencia(c);
          fecharBusca();
        },
      });
    }

    for (const ev of [...eventos].sort((a, b) => a.codigo.localeCompare(b.codigo))) {
      lista.push({
        id: `ev:${ev.codigo}`,
        grupo: 'Eventos do eSocial',
        titulo: `Eventos ${ev.codigo}`,
        subtitulo: ev.nome,
        busca: `${ev.nome} ${ev.codigo.replace('-', '')} evento`,
        executar: () => {
          try {
            sessionStorage.setItem('folha.filtroTipo', ev.codigo);
          } catch {
            /* sem armazenamento: abre a lista sem filtro */
          }
          ir('eventos');
          window.dispatchEvent(new Event('folha:filtrar-eventos'));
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
    eventos,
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
    const q = consulta.trim();
    // Sem texto, mostra o caminho curto: páginas e ações.
    if (!q) return itens.filter((i) => i.grupo === 'Páginas' || i.grupo === 'Ações rápidas');
    const achados = ordenarPorRelevancia(itens, q, 32);
    const perguntar: ComandoItem = {
      id: 'copiloto:pergunta',
      grupo: 'Copiloto',
      titulo: `Perguntar ao Copiloto: ${q}`,
      busca: '',
      executar: () => {
        try {
          sessionStorage.setItem('folha.copiloto.pergunta', q);
        } catch {
          /* sem armazenamento: abre o chat vazio */
        }
        ir('copiloto/chat');
        window.dispatchEvent(new Event('folha:copiloto-pergunta'));
        fecharBusca();
      },
    };
    return q.endsWith('?') ? [perguntar, ...achados] : [...achados, perguntar];
  }, [itens, consulta, ir, fecharBusca]);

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
    <div className="fundo-modal centro paleta-fundo nao-imprimir" {...fundo}>
      <div
        className="paleta-comandos"
        role="dialog"
        aria-modal="true"
        aria-label="Busca rápida e comandos"
        tabIndex={-1}
        ref={caixaRef}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAtivo((i) => (filtrados.length ? (i + 1) % filtrados.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAtivo((i) => (filtrados.length ? (i - 1 + filtrados.length) % filtrados.length : 0));
          } else if (e.key === 'Enter' && filtrados[ativo] && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            filtrados[ativo].executar();
          }
        }}
      >
        <div className="paleta-input-wrap">
          <IconeBusca size={18} className="paleta-icone" />
          <input
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls="paleta-lista"
            aria-activedescendant={filtrados[ativo] ? `cmd-${ativo}` : undefined}
            className="paleta-input"
            placeholder="Página, pessoa, CPF, competência, evento ou pergunta…"
            value={consulta}
            onChange={(e) => setConsulta(e.target.value)}
            aria-label="Buscar páginas, relatórios, trabalhadores, empresas ou ações"
          />
          <button type="button" className="botao-icone pequeno" onClick={fecharBusca} aria-label="Fechar busca">
            <IconeFechar size={16} />
          </button>
        </div>

        <div className="paleta-lista" id="paleta-lista" ref={listaRef} role="listbox">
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
                    id={`cmd-${idx}`}
                    tabIndex={-1}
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
