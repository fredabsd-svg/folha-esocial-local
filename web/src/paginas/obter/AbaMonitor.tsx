// Aba "Monitor": o que foi enviado ao eSocial, pelos XMLs já importados.
import { useMemo, useState } from 'react';
import { api, qs } from '../../api';
import { CartaoKpi, Erro, Etiqueta, SemEmpresa, Skeleton, Vazio } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, competencia as fmtComp, cpf as fmtCpf, dataHora } from '../../formato';
import { GraficoBarrasHorizontais } from '../../graficos';
import { IconeAlerta, IconeCheck, IconeRadar, IconeSeta, IconeSincronizar } from '../../icones';

interface MonitorItem {
  id: number;
  eventoId: string;
  tipo: string;
  nomeTipo: string;
  categoria: string;
  perApur?: string | null;
  cpf?: string | null;
  situacao: string;
  retificacao?: boolean;
  recibo?: string | null;
  dataHora: string;
}

interface RespMonitor {
  empresa: string;
  dias: number;
  totais: {
    ativos: number;
    retificacoes: number;
    exclusoes: number;
    fechamentos: number;
    semRecibo: number;
    ultimoEnvio?: string | null;
    ultimoFechamento?: string | null;
  };
  porCategoria: Array<{ categoria: string; rotulo: string; quantidade: number }>;
  linhaDoTempo: MonitorItem[];
}

function formatarUltimoFechamento(v?: string | null): string {
  if (!v) return 'Nenhum';
  if (/^\d{4}(-\d{2})?$/.test(v)) return fmtComp(v);
  return dataHora(v);
}

// =================================================================== ABA 2: MONITOR "O QUE SUBIU"
export function AbaMonitorEnvios() {
  const { empresa, versaoDados, ir } = useApp();
  const [dias, setDias] = useState<number>(90);
  const [catFiltro, setCatFiltro] = useState<string>('');
  const [busca, setBusca] = useState('');

  const monitorReq = useCarregar(
    () =>
      empresa
        ? api.get<RespMonitor>(`/api/integracoes/esocial/monitor${qs({ empresa, dias })}`)
        : Promise.resolve(null),
    [empresa, dias, versaoDados],
  );

  const itensFiltrados = useMemo(() => {
    const lista = monitorReq.dados?.linhaDoTempo ?? [];
    const q = busca.trim().toLowerCase();
    return lista.filter((ev) => {
      if (catFiltro && ev.categoria !== catFiltro) return false;
      if (!q) return true;
      const alvo = [ev.tipo, ev.nomeTipo, ev.categoria, ev.perApur, ev.cpf, ev.recibo, ev.situacao]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return alvo.includes(q);
    });
  }, [monitorReq.dados?.linhaDoTempo, catFiltro, busca]);

  if (!empresa) return <SemEmpresa />;

  const dados = monitorReq.dados;

  return (
    <div className="pilha">
      <div className="cartao linha obter-entre">
        <div className="linha">
          <strong className="pequeno">Janela de análise:</strong>
          {[7, 30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              className={`botao pequeno ${dias === d ? 'primario' : ''}`}
              onClick={() => setDias(d)}
            >
              Últimos {d} dias
            </button>
          ))}
        </div>
        <button
          type="button"
          className="botao pequeno"
          onClick={monitorReq.recarregar}
          disabled={monitorReq.carregando}
        >
          <IconeSincronizar size={14} />
          <span>{monitorReq.carregando ? 'Atualizando…' : 'Atualizar'}</span>
        </button>
      </div>

      {monitorReq.carregando && !dados ? (
        <div className="pilha">
          <Skeleton tipo="kpi" />
          <Skeleton tipo="tabela" linhas={6} />
        </div>
      ) : monitorReq.erro && !dados ? (
        <Erro texto={monitorReq.erro} aoTentar={monitorReq.recarregar} />
      ) : !dados ? null : (
        <>
          <div className="grade grade-4">
            <CartaoKpi
              titulo="Eventos Ativos"
              valor={dados.totais.ativos.toLocaleString('pt-BR')}
              detalhe={dados.totais.ultimoEnvio ? `Último envio: ${dataHora(dados.totais.ultimoEnvio)}` : 'Sem envios na janela'}
              destaque="primario"
              icone={<IconeCheck size={17} />}
            />
            <CartaoKpi
              titulo="Retificações"
              valor={dados.totais.retificacoes.toLocaleString('pt-BR')}
              detalhe={dados.totais.semRecibo > 0 ? `${qtd(dados.totais.semRecibo, 'evento', 'eventos')} sem recibo` : 'Todos com recibo'}
              destaque={dados.totais.retificacoes > 0 ? 'info' : 'neutro'}
              icone={<IconeSincronizar size={17} />}
            />
            <CartaoKpi
              titulo="Exclusões (S-3000)"
              valor={dados.totais.exclusoes.toLocaleString('pt-BR')}
              detalhe="Eventos excluídos no período"
              destaque={dados.totais.exclusoes > 0 ? 'alerta' : 'neutro'}
              icone={<IconeAlerta size={17} />}
            />
            <CartaoKpi
              titulo="Último Fechamento (S-1299)"
              valor={formatarUltimoFechamento(dados.totais.ultimoFechamento)}
              detalhe={`${qtd(dados.totais.fechamentos, 'fechamento', 'fechamentos')} nos últimos ${dados.dias} dias`}
              destaque={dados.totais.ultimoFechamento ? 'sucesso' : 'alerta'}
              icone={<IconeRadar size={17} />}
            />
          </div>

          <section className="cartao">
            <div className="cartao-titulo">
              <div>
                <h2>Distribuição por categoria</h2>
                <span className="legenda">Clique em uma categoria para filtrar a linha do tempo abaixo.</span>
              </div>
              {catFiltro && (
                <button type="button" className="botao pequeno" onClick={() => setCatFiltro('')}>
                  Limpar filtro ({catFiltro})
                </button>
              )}
            </div>
            <GraficoBarrasHorizontais
              itens={dados.porCategoria.map((c) => ({
                rotulo: c.rotulo,
                valor: c.quantidade,
                destaque: c.categoria,
              }))}
              aoClicar={(rotulo) => {
                const encontrada = dados.porCategoria.find((c) => c.rotulo === rotulo);
                if (encontrada) {
                  setCatFiltro((cur) => (cur === encontrada.categoria ? '' : encontrada.categoria));
                }
              }}
            />
          </section>

          <section className="cartao pilha">
            <div className="cartao-titulo">
              <div>
                <h2>Linha do Tempo Cronológica</h2>
                <span className="legenda">
                  {itensFiltrados.length.toLocaleString('pt-BR')} evento(s) exibido(s). Clique em qualquer item para abrir o XML e os detalhes.
                </span>
              </div>
              <div className="linha">
                <label htmlFor="mon-cat" className="sr-only">
                  Filtrar por categoria
                </label>
                <select
                  id="mon-cat"
                  value={catFiltro}
                  onChange={(e) => setCatFiltro(e.target.value)}
                >
                  <option value="">Todas as categorias</option>
                  {dados.porCategoria.map((c) => (
                    <option key={c.categoria} value={c.categoria}>
                      {c.rotulo} ({c.quantidade})
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  placeholder="Buscar tipo, CPF, competência ou recibo…"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  className="obter-busca"
                  aria-label="Buscar na linha do tempo"
                />
              </div>
            </div>

            {!itensFiltrados.length ? (
              <Vazio
                icone={<IconeRadar size={22} />}
                titulo="Nenhum evento encontrado nessa janela"
                descricao="Amplie o período (90 ou 365 dias), limpe os filtros ou sincronize novos eventos pelo Certificado A1."
              />
            ) : (
              <div className="timeline-lista" role="list">
                {itensFiltrados.map((ev) => {
                  const ehExclusao = ev.situacao === 'excluido' || ev.tipo === 'S-3000';
                  const semRecibo = !ev.recibo;
                  const classePonto = ehExclusao ? 'erro' : ev.retificacao ? 'alerta' : 'ok';
                  return (
                    <button
                      key={`${ev.id}-${ev.eventoId}`}
                      type="button"
                      role="listitem"
                      className="timeline-item"
                      onClick={() => ir(`eventos/${ev.id}`)}
                    >
                      <span className={`timeline-ponto ${classePonto}`} aria-hidden="true" />
                      <div className="timeline-corpo">
                        <div className="timeline-topo">
                          <div className="linha">
                            <strong className="mono">{ev.tipo}</strong>
                            <span>{ev.nomeTipo}</span>
                            {ev.retificacao && <Etiqueta classe="alerta">Retificação</Etiqueta>}
                            {ehExclusao && <Etiqueta classe="erro">Exclusão</Etiqueta>}
                            {semRecibo && <Etiqueta classe="alerta">Sem recibo</Etiqueta>}
                          </div>
                          <span className="legenda num">{dataHora(ev.dataHora)}</span>
                        </div>
                        <div className="timeline-meta">
                          {ev.perApur && <span className="num">Comp.: <strong>{fmtComp(ev.perApur)}</strong></span>}
                          {ev.cpf && <span className="num">CPF: {fmtCpf(ev.cpf)}</span>}
                          {ev.recibo && <span className="mono legenda">Recibo: {ev.recibo}</span>}
                          <span className="timeline-abrir">
                            Abrir evento <IconeSeta size={12} />
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
