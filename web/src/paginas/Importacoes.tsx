import { useState, useSyncExternalStore } from 'react';
import { api, baixarGet } from '../api';
import { Carregando, Dropzone, Erro, Etiqueta, ModalConfirmacao, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { qtd, bytes, competencia as fmtComp, dataHora, documentoEmpresa, SITUACAO_EVENTO, STATUS_XSD } from '../formato';
import { IconeBaixar, IconeCodigo, IconeLixeira } from '../icones';
import './Importacoes.css';

interface Importacao {
  id: number;
  nome_arquivo: string;
  tamanho: number;
  tipo: string;
  origem: string;
  importado_em: string;
  status: string;
  mensagem: string | null;
  qtd_arquivos: number;
  qtd_arquivos_erro: number;
  qtd_eventos: number;
  qtd_eventos_novos: number;
  qtd_eventos_repetidos: number;
  qtd_recibos: number;
  empregadores: string | null;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  arquivo_repetido_de: number | null;
  solicitacao_id: number | null;
}

const ORIGEM: Record<string, string> = { portal_esocial: 'eSocial Web', upload: 'Envio manual', pasta_monitorada: 'Pasta monitorada', demonstracao: 'Demonstração' };
const STATUS: Record<string, { rotulo: string; classe: string }> = {
  concluida: { rotulo: 'Concluída', classe: 'ok' },
  concluida_com_erros: { rotulo: 'Concluída com erros', classe: 'alerta' },
  rejeitada: { rotulo: 'Rejeitada', classe: 'erro' },
  processando: { rotulo: 'Processando', classe: 'info' },
};

const TIPOS_COBERTURA = ['S-1200', 'S-1210', 'S-2299', 'S-5001', 'S-5002', 'S-5003', 'S-5011', 'S-5012', 'S-5013', 'S-1299'];
const TIPOS_CRITICOS = new Set(['S-1200', 'S-1210', 'S-1299']);

function parseEmpregadores(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function Importacoes({ id }: { id?: string }) {
  if (id) return <DetalheImportacao id={Number(id)} />;
  return <ListaImportacoes />;
}

interface RespostaImportacao {
  importacaoId: number;
  status: string;
  mensagem?: string;
  eventos: { novos: number; repetidos: number; conflitos: number };
  arquivos: { comErro: number };
}

interface Envio {
  id: number;
  arquivo: File;
  estado: 'fila' | 'enviando' | 'ok' | 'atencao' | 'erro';
  texto: string;
  importacaoId?: number;
}

const ESTADO_ENVIO: Record<Envio['estado'], { rotulo: string; classe: string }> = {
  fila: { rotulo: 'Na fila', classe: 'neutra' },
  enviando: { rotulo: 'Importando…', classe: 'info' },
  ok: { rotulo: 'Concluído', classe: 'ok' },
  atencao: { rotulo: 'Verifique', classe: 'alerta' },
  erro: { rotulo: 'Não importado', classe: 'erro' },
};

// A fila fica fora do componente para o progresso não se perder ao navegar.
let envios: Envio[] = [];
let proximoId = 1;
let processando = false;
const ouvintes = new Set<() => void>();
const assinar = (f: () => void) => {
  ouvintes.add(f);
  return () => void ouvintes.delete(f);
};
const publicar = (lista: Envio[]) => {
  envios = lista;
  ouvintes.forEach((f) => f());
};
const atualizar = (id: number, dados: Partial<Envio>) => publicar(envios.map((e) => (e.id === id ? { ...e, ...dados } : e)));

const contar = (n: number, um: string, varios: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

function resumirEnvio(r: RespostaImportacao): Pick<Envio, 'estado' | 'texto' | 'importacaoId'> {
  if (r.status === 'rejeitada') return { estado: 'erro', texto: r.mensagem ?? 'O arquivo foi rejeitado.', importacaoId: r.importacaoId };
  const partes = [contar(r.eventos.novos, 'evento novo', 'eventos novos')];
  if (r.eventos.repetidos) partes.push(contar(r.eventos.repetidos, 'repetido', 'repetidos'));
  if (r.eventos.conflitos) partes.push(contar(r.eventos.conflitos, 'conflito', 'conflitos'));
  if (r.arquivos.comErro) partes.push(contar(r.arquivos.comErro, 'XML com erro', 'XMLs com erro'));
  return { estado: r.arquivos.comErro || r.eventos.conflitos ? 'atencao' : 'ok', texto: partes.join(' · '), importacaoId: r.importacaoId };
}

/** Um arquivo por vez: cada um mostra o próprio andamento e uma falha não derruba os outros. */
async function processarFila(aoImportar: () => void, aoTerminar: () => void) {
  if (processando) return;
  processando = true;
  let proximo = envios.find((e) => e.estado === 'fila');
  while (proximo) {
    const { id, arquivo } = proximo;
    atualizar(id, { estado: 'enviando' });
    try {
      if (!/\.(zip|xml)$/i.test(arquivo.name)) throw new Error('Envie apenas arquivos .zip ou .xml.');
      const fd = new FormData();
      fd.append('arquivos', arquivo, arquivo.name);
      const [r] = await api.enviar<RespostaImportacao[]>('/api/importacoes', fd);
      atualizar(id, resumirEnvio(r));
      aoImportar();
    } catch (e) {
      atualizar(id, { estado: 'erro', texto: (e as Error).message });
    }
    proximo = envios.find((e) => e.estado === 'fila');
  }
  processando = false;
  aoTerminar();
}

function ListaImportacoes() {
  const { notificar, dadosAlterados, versaoDados, setEmpresa } = useApp();
  const lista = useCarregar(() => api.get<Importacao[]>('/api/importacoes'), [versaoDados]);
  const fila = useSyncExternalStore(assinar, () => envios);
  const [carregandoDemo, setCarregandoDemo] = useState(false);
  const enviando = fila.some((e) => e.estado === 'fila' || e.estado === 'enviando');
  const concluidos = fila.filter((e) => e.estado !== 'fila' && e.estado !== 'enviando').length;

  const enviar = (arquivos: FileList | File[]) => {
    const novos = Array.from(arquivos).map((arquivo): Envio => ({ id: proximoId++, arquivo, estado: 'fila', texto: '' }));
    if (!novos.length) return;
    publicar([...(processando ? envios : []), ...novos]);
    processarFila(dadosAlterados, () => notificar('Importação terminada. Veja o resultado de cada arquivo.', 'info'));
  };

  const demo = async () => {
    setCarregandoDemo(true);
    try {
      const r = await api.post<{ empresa: string }>('/api/demonstracao');
      setEmpresa(r.empresa);
      notificar('Demonstração importada (dados fictícios).');
      dadosAlterados();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setCarregandoDemo(false);
    }
  };

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Importações</h1>
          <p>Envie o ZIP do eSocial Download ou XMLs avulsos. Evento repetido não é duplicado e o original fica guardado, cifrado.</p>
        </div>
        <button type="button" className="botao" onClick={demo} disabled={carregandoDemo || enviando}>
          {carregandoDemo ? 'Carregando…' : 'Carregar demonstração (dados fictícios)'}
        </button>
      </div>

      <Dropzone
        onFiles={enviar}
        accept=".zip,.xml"
        multiple
        carregando={enviando}
        titulo="Arraste arquivos ZIP ou XML aqui, ou clique para escolher"
        subtitulo="Pode escolher vários de uma vez, inclusive ZIPs com subpastas."
      />

      {!!fila.length && (
        <section className="cartao pilha">
          <div className="cartao-titulo">
            <h2>Arquivos enviados agora</h2>
            {!enviando && <button type="button" className="botao pequeno" onClick={() => publicar([])}>Limpar lista</button>}
          </div>
          <progress className="imp-progresso" max={fila.length} value={concluidos} aria-label={`${concluidos} de ${fila.length} arquivos processados`} />
          <ul className="imp-fila" aria-live="polite">
            {fila.map((e) => (
              <li key={e.id}>
                <Etiqueta classe={ESTADO_ENVIO[e.estado].classe}>{ESTADO_ENVIO[e.estado].rotulo}</Etiqueta>
                <strong>{e.arquivo.name}</strong>
                <span className="suave">{e.texto}</span>
                {e.importacaoId && <a href={`#/importacoes/${e.importacaoId}`}>Ver resultado</a>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="cartao">
        <h2>Histórico de importações</h2>
        {lista.carregando && !lista.dados ? (
          <Carregando />
        ) : lista.erro ? (
          <Erro texto={lista.erro} aoTentar={lista.recarregar} />
        ) : !lista.dados?.length ? (
          <Vazio titulo="Nenhuma importação ainda">
            <p>Envie o primeiro arquivo acima. O resultado de cada um fica registrado aqui.</p>
          </Vazio>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados imp-tabela">
              <thead>
                <tr>
                  <th>Arquivo</th>
                  <th>Resultado</th>
                  <th>Empresas</th>
                  <th>Período</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {lista.dados.map((i) => {
                  const emps = parseEmpregadores(i.empregadores);
                  return (
                    <tr key={i.id} className="clicavel" onClick={() => (window.location.hash = `#/importacoes/${i.id}`)}>
                      <td className="imp-arquivo">
                        <a href={`#/importacoes/${i.id}`} onClick={(e) => e.stopPropagation()}>
                          <strong>{i.nome_arquivo}</strong>
                        </a>
                        <div className="legenda num">
                          nº {i.id} · {dataHora(i.importado_em)} · {ORIGEM[i.origem] ?? i.origem} · {bytes(i.tamanho)}
                          {i.arquivo_repetido_de ? ` · idêntico à nº ${i.arquivo_repetido_de}` : ''}
                        </div>
                      </td>
                      <td className="num">
                        {contar(i.qtd_eventos_novos, 'evento novo', 'eventos novos')}
                        <div className="legenda">
                          {contar(i.qtd_eventos_repetidos, 'repetido', 'repetidos')} · {contar(i.qtd_arquivos, 'XML', 'XMLs')}
                        </div>
                        {!!i.qtd_arquivos_erro && <Etiqueta classe="erro">{contar(i.qtd_arquivos_erro, 'XML com erro', 'XMLs com erro')}</Etiqueta>}
                      </td>
                      <td className="num">{emps.map((e) => documentoEmpresa(e)).join(', ') || '—'}</td>
                      <td className="num">{i.periodo_inicio ? `${fmtComp(i.periodo_inicio)} a ${fmtComp(i.periodo_fim)}` : '—'}</td>
                      <td>
                        <Etiqueta classe={STATUS[i.status]?.classe ?? 'neutra'}>{STATUS[i.status]?.rotulo ?? i.status}</Etiqueta>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

interface Detalhe extends Importacao {
  resumo: {
    arquivos: { total: number; lidos: number; comErro: number; ignorados: number; semEventos: number };
    eventos: { encontrados: number; novos: number; repetidos: number; conflitos: number; semRecibo: number };
    recibos: number;
    trabalhadores: number;
    totalizadores: number;
    producaoRestrita: number;
    avisos: string[];
    erros: Array<{ arquivo: string; mensagem: string }>;
    situacoes?: Record<string, number>;
  } | null;
  arquivos: Array<{ id: number; caminho: string; tamanho: number | null; status: string; mensagem: string | null; qtd_eventos: number }>;
  porTipo: Array<{ tipo: string; situacao: string; n: number }>;
  xsd: Array<{ xsd_status: string; n: number }>;
  competencias: Array<{ emp_chave: string; per_apur: string; tipo: string; trabalhadores: number; n: number }>;
  solicitacao: { id: number; tipo_solicitacao: string; periodo_inicio: string | null; periodo_fim: string | null } | null;
}

function DetalheImportacao({ id }: { id: number }) {
  const { notificar, dadosAlterados } = useApp();
  const d = useCarregar(() => api.get<Detalhe>(`/api/importacoes/${id}`), [id]);
  const [confirmar, setConfirmar] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [filtroArq, setFiltroArq] = useState('');

  if (d.carregando && !d.dados) return <Carregando />;
  if (d.erro) return <Erro texto={d.erro} aoTentar={d.recarregar} />;
  const i = d.dados!;
  const r = i.resumo;
  const comps = [...new Set(i.competencias.map((c) => c.per_apur))].sort();

  const celulaInfo = (per: string, tipo: string) => {
    const linhas = i.competencias.filter((c) => c.per_apur === per && c.tipo === tipo);
    if (!linhas.length) return { presente: false, texto: '—' };
    if (tipo === 'S-1299') return { presente: true, texto: 'OK' };
    if (tipo === 'S-5011' || tipo === 'S-5012' || tipo === 'S-5013') {
      const total = linhas.reduce((a, c) => a + c.n, 0);
      return { presente: total > 0, texto: String(total) };
    }
    const trabs = linhas.reduce((a, c) => a + c.trabalhadores, 0);
    const qtd = linhas.reduce((a, c) => a + c.n, 0);
    return { presente: trabs > 0 || qtd > 0, texto: String(trabs || qtd) };
  };

  const mesesSolicitados = (() => {
    const s = i.solicitacao;
    if (!s?.periodo_inicio || !s.periodo_fim) return [];
    const out: string[] = [];
    let c = s.periodo_inicio.slice(0, 7);
    while (c <= s.periodo_fim.slice(0, 7) && out.length < 60) {
      out.push(c);
      const [a, m] = c.split('-').map(Number);
      c = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
    }
    return out;
  })();
  const semEventos = mesesSolicitados.filter((m) => !comps.includes(m));
  const arquivos = i.arquivos.filter((a) => !filtroArq || a.status === filtroArq);

  const temMensagem = arquivos.some((a) => a.mensagem);

  const excluir = async () => {
    setExcluindo(true);
    try {
      await api.del(`/api/importacoes/${id}`);
      notificar('Importação excluída. Eventos presentes apenas nela foram removidos.');
      dadosAlterados();
      window.location.hash = '#/importacoes';
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setExcluindo(false);
      setConfirmar(false);
    }
  };

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <a href="#/importacoes" className="pequeno">← Importações</a>
          <h1 className="imp-titulo">Importação nº {i.id}</h1>
          <p className="num imp-quebra">
            {i.nome_arquivo} · {bytes(i.tamanho)} · {dataHora(i.importado_em)} · {ORIGEM[i.origem] ?? i.origem}
          </p>
        </div>
        <div className="barra-acoes">
          <button type="button" className="botao" onClick={() => baixarGet(`/api/importacoes/${id}/original`, i.nome_arquivo)}>
            <IconeBaixar size={15} />
            Baixar original
          </button>
          <a
            className="botao"
            href="#/eventos"
            onClick={() => {
              try {
                sessionStorage.setItem('folha.filtroImportacao', String(id));
              } catch {
                /* sem armazenamento */
              }
            }}
          >
            <IconeCodigo size={15} />
            Ver eventos
          </a>
          <button type="button" className="botao perigo" onClick={() => setConfirmar(true)}>
            <IconeLixeira size={15} />
            Excluir importação
          </button>
        </div>
      </div>

      <section className="cartao pilha">
        <h2>O que aconteceu</h2>
        {i.status === 'rejeitada' && (
          <div className="aviso erro">
            <div>
              <strong>O arquivo não foi importado por completo</strong>
              {i.mensagem} Baixe o arquivo novamente no eSocial e envie outra vez.
            </div>
          </div>
        )}
        {i.mensagem && i.status !== 'rejeitada' && <div className="aviso alerta"><div>{i.mensagem}</div></div>}
        {r ? (
          <ul className="imp-resultado">
            <li>
              <Etiqueta classe={r.eventos.novos ? 'ok' : 'neutra'}>Novos</Etiqueta>
              <span>{r.eventos.novos ? `${contar(r.eventos.novos, 'evento entrou', 'eventos entraram')} na base.` : 'Nenhum evento novo.'}</span>
            </li>
            <li>
              <Etiqueta classe="neutra">Repetidos</Etiqueta>
              <span>
                {r.eventos.repetidos
                  ? `${contar(r.eventos.repetidos, 'evento já existia e não foi duplicado', 'eventos já existiam e não foram duplicados')}. Nada a fazer.`
                  : 'Nenhum evento repetido.'}
              </span>
            </li>
            <li>
              <Etiqueta classe={r.eventos.conflitos ? 'erro' : 'ok'}>Conflitos</Etiqueta>
              <span>
                {r.eventos.conflitos
                  ? `${contar(r.eventos.conflitos, 'conflito', 'conflitos')}: chegou conteúdo diferente para um evento já importado (ou outro recibo). O original foi mantido. Confira em Eventos qual versão vale no eSocial.`
                  : 'Nenhum conflito.'}
              </span>
            </li>
            <li>
              <Etiqueta classe={r.arquivos.comErro ? 'erro' : 'ok'}>Erros</Etiqueta>
              <span>
                {r.arquivos.comErro
                  ? `${contar(r.arquivos.comErro, 'XML não pôde ser lido', 'XMLs não puderam ser lidos')}. Veja o motivo de cada um, baixe de novo no eSocial e envie outra vez. `
                  : 'Nenhum XML com erro.'}
                {!!r.arquivos.comErro && (
                  <button
                    type="button"
                    className="botao link"
                    onClick={() => {
                      setFiltroArq('erro');
                      document.getElementById('imp-arquivos')?.scrollIntoView();
                    }}
                  >
                    Ver os arquivos com erro
                  </button>
                )}
              </span>
            </li>
            {!!r.eventos.semRecibo && (
              <li>
                <Etiqueta classe="alerta">Sem recibo</Etiqueta>
                <span>{contar(r.eventos.semRecibo, 'evento veio', 'eventos vieram')} sem recibo. Se precisar do comprovante, baixe o XML com recibo.</span>
              </li>
            )}
            {!!r.producaoRestrita && (
              <li>
                <Etiqueta classe="alerta">Teste</Etiqueta>
                <span>{contar(r.producaoRestrita, 'evento é', 'eventos são')} de produção restrita (ambiente de teste do eSocial).</span>
              </li>
            )}
            {r.avisos.map((a) => (
              <li key={a}><Etiqueta classe="alerta">Aviso</Etiqueta><span>{a}</span></li>
            ))}
          </ul>
        ) : (
          <p className="suave">Esta importação não terminou, por isso não há resumo.</p>
        )}
        {r && (
          <p className="legenda num">
            {contar(r.arquivos.total, 'XML no pacote', 'XMLs no pacote')} ({r.arquivos.lidos} lidos, {r.arquivos.ignorados} ignorados, {r.arquivos.semEventos} sem
            eventos) · {contar(r.recibos, 'recibo', 'recibos')} · {contar(r.trabalhadores, 'CPF', 'CPFs')} · {contar(r.totalizadores, 'totalizador', 'totalizadores')}. Os
            números valem só para o que estava neste envio.
          </p>
        )}
      </section>

      {i.solicitacao && (
        <section className="cartao">
          <h2>Solicitação vinculada nº {i.solicitacao.id}</h2>
          <p>
            {i.solicitacao.tipo_solicitacao}
            {i.solicitacao.periodo_inicio ? ` — de ${i.solicitacao.periodo_inicio} a ${i.solicitacao.periodo_fim}` : ''}
          </p>
          {semEventos.length ? (
            <div className="aviso alerta">
              <div>
                Competências do período solicitado sem nenhum evento periódico nos arquivos:{' '}
                <strong className="num">{semEventos.map(fmtComp).join(', ')}</strong>. Verifique se o download foi completo ou se não houve movimento.
              </div>
            </div>
          ) : mesesSolicitados.length ? (
            <div className="aviso sucesso">
              <div>Todas as competências do período solicitado têm eventos periódicos nos arquivos.</div>
            </div>
          ) : null}
        </section>
      )}

      {/* Matriz completa de cobertura por competência */}
      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>Matriz de cobertura por competência</h2>
            <span className="legenda">
              Verde: presente no envio (número de trabalhadores ou de eventos). Traço: não veio neste envio.
            </span>
          </div>
        </div>
        {!comps.length ? (
          <p className="suave">Sem eventos periódicos nesta importação.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Competência</th>
                  {TIPOS_COBERTURA.map((t) => (
                    <th key={t} className="dir">{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comps.map((c) => (
                  <tr key={c}>
                    <td className="num"><strong>{fmtComp(c) || 'Sem competência'}</strong></td>
                    {TIPOS_COBERTURA.map((t) => {
                      const info = celulaInfo(c, t);
                      const classe = info.presente ? 'ok' : TIPOS_CRITICOS.has(t) ? 'alerta' : 'neutra';
                      return (
                        <td key={t} className="dir num">
                          <Etiqueta classe={classe}>{info.presente ? info.texto : '—'}</Etiqueta>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grade grade-2">
        <section className="cartao">
          <h2>Eventos por tipo e situação</h2>
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Situação</th>
                  <th className="dir">Qtd.</th>
                </tr>
              </thead>
              <tbody>
                {i.porTipo.map((t, k) => (
                  <tr key={k}>
                    <td><strong>{t.tipo}</strong></td>
                    <td>
                      <Etiqueta classe={SITUACAO_EVENTO[t.situacao]?.classe ?? 'neutra'}>
                        {SITUACAO_EVENTO[t.situacao]?.rotulo ?? t.situacao}
                      </Etiqueta>
                    </td>
                    <td className="dir num">{t.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="linha imp-xsd">
            <span className="pequeno suave">Validação XSD:</span>
            {i.xsd.map((x) => (
              <Etiqueta key={x.xsd_status} classe={STATUS_XSD[x.xsd_status]?.classe ?? 'neutra'}>
                {STATUS_XSD[x.xsd_status]?.rotulo ?? x.xsd_status}: {x.n}
              </Etiqueta>
            ))}
            <a className="pequeno" href="#/configuracoes/xsd">Esquemas XSD</a>
          </div>
        </section>

        <section className="cartao" id="imp-arquivos">
          <div className="cartao-titulo">
            <h2>Arquivos XML ({i.arquivos.length})</h2>
            <select aria-label="Filtrar arquivos" value={filtroArq} onChange={(e) => setFiltroArq(e.target.value)}>
              <option value="">Todos</option>
              <option value="ok">Lidos</option>
              <option value="erro">Com erro</option>
              <option value="ignorado">Ignorados</option>
              <option value="sem_eventos">Sem eventos</option>
            </select>
          </div>
          <div className="tabela-rolagem imp-arquivos">
            <table className="dados">
              <thead>
                <tr>
                  <th>Arquivo</th>
                  <th className="dir">Tamanho</th>
                  <th className="dir">Eventos</th>
                  <th>Resultado</th>
                  {temMensagem && <th>Mensagem</th>}
                </tr>
              </thead>
              <tbody>
                {arquivos.map((a) => (
                  <tr key={a.id}>
                    <td className="mono imp-caminho">{a.caminho}</td>
                    <td className="dir num">{bytes(a.tamanho)}</td>
                    <td className="dir num">{a.qtd_eventos}</td>
                    <td>
                      <Etiqueta classe={a.status === 'ok' ? 'ok' : a.status === 'erro' ? 'erro' : 'neutra'}>
                        {a.status === 'ok' ? 'Lido' : a.status === 'erro' ? 'Erro' : a.status === 'ignorado' ? 'Ignorado' : 'Sem eventos'}
                      </Etiqueta>
                    </td>
                    {temMensagem && <td className="pequeno">{a.mensagem ?? ''}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <ModalConfirmacao
        aberto={confirmar}
        titulo="Excluir importação"
        mensagem={`Serão apagados o registro da importação nº ${i.id}, seus ${qtd(i.qtd_arquivos, 'XML', 'XMLs')} e os eventos que só vieram nela (até ${i.qtd_eventos}). Relatórios e conferências passam a ser calculados sem eles. Eventos que também estão em outra importação continuam. O arquivo original é apagado se nenhuma outra importação o usar. Não há como desfazer: para recuperar, será preciso enviar o arquivo de novo.`}
        textoConfirmar="Excluir importação"
        perigo
        carregando={excluindo}
        aoConfirmar={excluir}
        aoFechar={() => setConfirmar(false)}
      />
    </>
  );
}
