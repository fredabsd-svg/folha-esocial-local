import { useState } from 'react';
import { Carregando, Erro } from '../../componentes';
import { data, dataHora } from '../../formato';
import { useApp } from '../../contexto';
import { nadaEnviado, podeRetomar, STATUS, type Solicitacao } from './tipos';

const RECENTES = 8;

export function Historico({
  lista,
  carregando,
  erro,
  emUso,
  ocupado,
  aoMudarStatus,
  aoRetomar,
  aoImportar,
  aoRemover,
}: {
  lista: Solicitacao[];
  carregando: boolean;
  erro: string | null;
  emUso: number | null;
  ocupado: boolean;
  aoMudarStatus: (id: number, status: string) => void;
  aoRetomar: (s: Solicitacao) => void;
  aoImportar: (id: number) => void;
  aoRemover: (s: Solicitacao) => void;
}) {
  const { notificar } = useApp();
  const [todas, setTodas] = useState(false);
  const copiar = (texto: string) =>
    navigator.clipboard.writeText(texto).then(
      () => notificar('Diagnóstico copiado.'),
      () => notificar('Não consegui copiar o diagnóstico.', 'erro'),
    );
  const visiveis = todas ? lista : lista.slice(0, RECENTES);
  return (
    <section className="cartao obter-historico" aria-labelledby="obter-hist-titulo">
      <div className="cartao-titulo">
        <h2 id="obter-hist-titulo">Pedidos desta empresa</h2>
        {lista.length > RECENTES && (
          <button type="button" className="botao pequeno" onClick={() => setTodas(!todas)}>
            {todas ? 'Mostrar só os recentes' : `Mostrar todos (${lista.length})`}
          </button>
        )}
      </div>
      {carregando && !lista.length ? (
        <Carregando />
      ) : erro ? (
        <Erro texto={erro} />
      ) : !lista.length ? (
        <p className="suave">Nenhum pedido registrado. O primeiro aparece aqui quando você buscar.</p>
      ) : (
        <div className="tabela-rolagem">
          <table className="dados">
            <thead>
              <tr>
                <th className="dir">Nº</th>
                <th>Entregas pedidas</th>
                <th>Situação</th>
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((s) => {
                const preso = emUso === s.id;
                return (
                  <tr key={s.id}>
                    <td data-rotulo="Pedido" className="dir num">
                      {s.id}
                    </td>
                    <td data-rotulo="Entregas">
                      <div>
                        <span className="num obter-forte">
                          {s.periodo_inicio ? `${data(s.periodo_inicio)} a ${data(s.periodo_fim)}` : 'Sem período'}
                        </span>
                        <span className="legenda">
                          {s.tipo_solicitacao}
                          {s.cpf_trabalhador ? ` (CPF ${s.cpf_trabalhador})` : ''} · {s.perfil.split(' (')[0]} ·{' '}
                          {dataHora(s.confirmado_em)}
                        </span>
                      </div>
                    </td>
                    <td data-rotulo="Situação">
                      <select
                        aria-label={`Situação do pedido ${s.id}`}
                        disabled={preso}
                        value={s.status}
                        onChange={(e) => aoMudarStatus(s.id, e.target.value)}
                      >
                        {Object.entries(STATUS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-rotulo="Ações">
                      <div className="linha">
                        {s.importacao_id && (
                          <a className="botao pequeno" href={`#/importacoes/${s.importacao_id}`}>
                            Abrir importação
                          </a>
                        )}
                        {podeRetomar(s) && (
                          <button type="button" className="botao pequeno" disabled={ocupado} onClick={() => aoRetomar(s)}>
                            {nadaEnviado(s) ? 'Tentar de novo' : 'Retomar'}
                          </button>
                        )}
                        {s.diagnostico && (
                          <button type="button" className="botao pequeno" onClick={() => void copiar(s.diagnostico!)}>
                            Copiar diagnóstico
                          </button>
                        )}
                        <button type="button" className="botao pequeno" disabled={preso} onClick={() => aoImportar(s.id)}>
                          Importar arquivo
                        </button>
                        <button type="button" className="botao pequeno perigo" disabled={preso} onClick={() => aoRemover(s)}>
                          Remover
                        </button>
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
  );
}
