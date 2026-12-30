import { useEffect, useState } from 'react';
import { api, qs } from '../../api';
import { Erro, Etiqueta, Skeleton, Vazio } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { competencia as fmtComp, cpf as fmtCpf, data, dataHora } from '../../formato';
import { diasAte, patchJson, textoPrazo, type RadarFeedResp, type RadarItem } from './comum';

interface BriefingResp {
  geradoEm: string;
  resumoExecutivo: string;
  textoIa?: string;
}

const ACAO: Record<string, string> = {
  rescisao_prazo: 'Ver rescisões',
  ferias_prazo: 'Ver férias',
  reabertura_orfa: 'Abrir a folha',
  guia_alterada: 'Ver resumo',
  anomalia: 'Ver pendências',
};

const CATEGORIAS: Record<string, string[]> = {
  prazos: ['rescisao_prazo', 'ferias_prazo'],
  problemas: ['reabertura_orfa', 'anomalia', 'rubrica_alterada'],
  mudancas: ['retificacao_valor', 'guia_alterada', 'exclusao'],
};

const peso = (s: string) => (s === 'critico' ? 0 : s === 'prazo' ? 1 : s === 'alteracao' ? 2 : 3);

function agrupar(itens: RadarItem[]) {
  const ordem = (a: RadarItem, b: RadarItem) =>
    (a.prazo_em ?? '').localeCompare(b.prazo_em ?? '') || peso(a.severidade) - peso(b.severidade) || b.id - a.id;
  const lista = [...itens].sort(ordem);
  const dias = (i: RadarItem) => (i.prazo_em ? diasAte(i.prazo_em) : null);
  return [
    { titulo: 'Vencidos', itens: lista.filter((i) => (dias(i) ?? 0) < 0) },
    { titulo: 'Vencem em até 7 dias', itens: lista.filter((i) => dias(i) !== null && dias(i)! >= 0 && dias(i)! <= 7) },
    { titulo: 'Para conferir (sem data)', itens: lista.filter((i) => !i.prazo_em) },
    { titulo: 'Depois', itens: lista.filter((i) => (dias(i) ?? 0) > 7) },
  ].filter((g) => g.itens.length);
}

export function AvisosPrazos({ aoContar }: { aoContar: (n: number) => void }) {
  const { empresa, versaoDados, notificar, ir, setEmpresa, setCompetencia } = useApp();
  const [resolvidos, setResolvidos] = useState(false);
  const [soAtiva, setSoAtiva] = useState(false);
  const [categoria, setCategoria] = useState('');
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [acao, setAcao] = useState<'' | 'varrer' | 'ia'>('');

  const briefing = useCarregar(() => api.get<BriefingResp>('/api/radar/briefing'), [versaoDados]);
  const feed = useCarregar(
    () =>
      api.get<RadarFeedResp>(
        `/api/radar/feed${qs({ empresa: soAtiva ? empresa : undefined, status: resolvidos ? 'resolvido' : 'todos', limite: 500 })}`,
      ),
    [soAtiva, resolvidos, empresa, versaoDados],
  );
  const recarregar = () => {
    feed.recarregar();
    briefing.recarregar();
  };

  useEffect(() => {
    const ouvir = (ev: Event) => {
      if ((ev as CustomEvent<{ tipo?: string }>).detail?.tipo === 'radar_atualizado') recarregar();
    };
    window.addEventListener('folha:sse', ouvir);
    return () => window.removeEventListener('folha:sse', ouvir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (feed.dados) aoContar(feed.dados.totalNovos);
  }, [feed.dados, aoContar]);

  const itens = (feed.dados?.itens ?? []).filter(
    (i) =>
      (resolvidos || i.status === 'novo' || i.status === 'visto') &&
      (!categoria || CATEGORIAS[categoria].includes(i.tipo)),
  );

  const mudarStatus = async (id: number, status: 'visto' | 'resolvido' | 'novo') => {
    setOcupado(id);
    try {
      await patchJson(`/api/radar/alertas/${id}`, { status });
      notificar(status === 'resolvido' ? 'Aviso resolvido.' : status === 'novo' ? 'Aviso reaberto.' : 'Marcado como visto.');
      recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(null);
    }
  };

  const abrir = (i: RadarItem) => {
    setEmpresa(i.emp_chave);
    if (i.competencia && /^\d{4}(-\d{2})?$/.test(i.competencia)) setCompetencia(i.competencia);
    ir(i.rota_acao!);
  };

  const varrer = async () => {
    setAcao('varrer');
    try {
      const r = await api.post<{ novosAlertas: number }>('/api/radar/executar', { empresa });
      notificar(r.novosAlertas ? `${r.novosAlertas} aviso(s) novo(s).` : 'Nenhum aviso novo.');
      recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setAcao('');
    }
  };

  const resumirIa = async () => {
    setAcao('ia');
    try {
      const novo = await api.post<BriefingResp>('/api/radar/briefing', { forcar: true, usarIa: true });
      briefing.setDados(novo);
      if (!novo.textoIa) notificar('A IA não gerou o texto. Confira a configuração no Copiloto.', 'alerta');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setAcao('');
    }
  };

  return (
    <div className="pilha">
      {briefing.dados && (
        <section className="cartao pilha">
          <div className="auto-titulo">
            <h2>Resumo do dia</h2>
            <button type="button" className="botao pequeno" disabled={!!acao} onClick={resumirIa}>
              {acao === 'ia' ? 'Escrevendo…' : 'Resumir com IA'}
            </button>
          </div>
          <p className="auto-resumo">{briefing.dados.resumoExecutivo}</p>
          {briefing.dados.textoIa && (
            <div className="auto-ia">
              <strong>Texto gerado por IA — confira na lista abaixo</strong>
              <p>{briefing.dados.textoIa}</p>
              <span className="legenda">Gerado em {dataHora(briefing.dados.geradoEm)}</span>
            </div>
          )}
        </section>
      )}

      <section className="cartao pilha">
        <div className="auto-filtros">
          <div className="auto-segmentos" role="group" aria-label="Situação">
            <button type="button" aria-pressed={!resolvidos} onClick={() => setResolvidos(false)}>
              Em aberto
            </button>
            <button type="button" aria-pressed={resolvidos} onClick={() => setResolvidos(true)}>
              Resolvidos
            </button>
          </div>
          <select aria-label="Tipo de aviso" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todos os tipos</option>
            <option value="prazos">Prazos de pagamento</option>
            <option value="problemas">Problemas a corrigir</option>
            <option value="mudancas">Mudanças nos dados</option>
          </select>
          <label className="checkbox">
            <input type="checkbox" checked={soAtiva} disabled={!empresa} onChange={(e) => setSoAtiva(e.target.checked)} />
            <span>Só a empresa do topo</span>
          </label>
          <button type="button" className="botao auto-fim" disabled={!empresa || !!acao} onClick={varrer}>
            {acao === 'varrer' ? 'Procurando…' : 'Procurar novos avisos'}
          </button>
        </div>

        {feed.erro ? (
          <Erro texto={feed.erro} aoTentar={feed.recarregar} />
        ) : !feed.dados ? (
          <Skeleton tipo="tabela" linhas={5} />
        ) : !itens.length ? (
          <Vazio
            titulo={resolvidos ? 'Nenhum aviso resolvido' : 'Nada em aberto neste filtro'}
            descricao={
              empresa
                ? 'Os avisos aparecem depois de importar XMLs ou de usar “Procurar novos avisos”.'
                : 'Importe XMLs do eSocial para começar a receber avisos.'
            }
            acao={empresa ? undefined : <a className="botao primario" href="#/importacoes">Ir para Importações</a>}
          />
        ) : (
          agrupar(itens).map((g) => (
            <div key={g.titulo} className="auto-grupo">
              <h3>
                {g.titulo} <span className="legenda">{g.itens.length}</span>
              </h3>
              <ul className="auto-avisos">
                {g.itens.map((i) => (
                  <li key={i.id} className={`auto-aviso ${i.severidade}`}>
                    <div className="auto-aviso-texto">
                      <div className="auto-aviso-titulo">
                        <strong>{i.titulo}</strong>
                        {i.severidade === 'critico' && <Etiqueta classe="erro">Crítico</Etiqueta>}
                        {i.prazo_em && (
                          <Etiqueta classe={diasAte(i.prazo_em) < 0 ? 'erro' : 'alerta'}>
                            {data(i.prazo_em)} · {textoPrazo(i.prazo_em)}
                          </Etiqueta>
                        )}
                      </div>
                      <p>{i.detalhe.replace(/CPF (\d{11})/g, (_, n: string) => `CPF ${fmtCpf(n)}`)}</p>
                      <span className="legenda">
                        {i.empresa_nome || i.emp_chave}
                        {i.competencia ? ` · ${fmtComp(i.competencia)}` : ''}
                      </span>
                    </div>
                    <div className="auto-aviso-acoes">
                      {i.rota_acao && (
                        <button type="button" className="botao pequeno" onClick={() => abrir(i)}>
                          {ACAO[i.tipo] ?? 'Ver eventos'}
                        </button>
                      )}
                      {i.status === 'resolvido' ? (
                        <button type="button" className="botao pequeno" disabled={ocupado === i.id} onClick={() => mudarStatus(i.id, 'novo')}>
                          Reabrir
                        </button>
                      ) : (
                        <>
                          {i.status === 'novo' && (
                            <button type="button" className="auto-link" disabled={ocupado === i.id} onClick={() => mudarStatus(i.id, 'visto')}>
                              Já vi
                            </button>
                          )}
                          <button type="button" className="botao pequeno primario" disabled={ocupado === i.id} onClick={() => mudarStatus(i.id, 'resolvido')}>
                            Marcar como resolvido
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
