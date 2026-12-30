import { useEffect, useState } from 'react';
import { api, qs } from '../../api';
import { Campo, Dropzone, Erro, Etiqueta, Skeleton } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, bytes, competencia as fmtComp, dataHora, documentoEmpresa } from '../../formato';
import { copiarTexto } from './comum';

interface Etapa {
  id: string;
  titulo: string;
  status: string;
  detalhe?: string;
}

interface Execucao {
  id: number;
  emp_chave?: string;
  status: string;
  progresso: number;
  iniciado_em?: string;
  etapas: Etapa[];
  resultado?: {
    notaSaude?: number;
    ultimaCompetencia?: string | null;
    cpfsDescobertos?: number;
    recibosDescobertos?: number;
    kitRelatorioId?: number;
    kitNome?: string;
    mensagemCobranca?: string;
    resumoIa?: string;
  };
}

interface Extracao {
  cpfs: string[];
  nrRecibos: string[];
  cnpjsEncontrados: string[];
  avisos: string[];
}

interface Regua {
  totalBlocos: number;
  blocosCobertos: number;
  blocos: Array<{ inicio: string; fim: string; inicioBr: string; fimBr: string; competenciaRef: string; eventosNoBloco: number; coberto: boolean }>;
}

const ETAPAS: Array<{ id: string; titulo: string; oQueFazer: string }> = [
  { id: 'ingestao_cpfs', titulo: 'Ler os arquivos', oQueFazer: 'Confira o arquivo citado (ZIP corrompido, outra empresa ou formato não lido) e envie de novo.' },
  { id: 'sincronizacao_a1', titulo: 'Buscar no eSocial com certificado', oQueFazer: 'Confira o certificado em Obter XMLs ou tente outro dia. Os arquivos enviados já foram considerados.' },
  { id: 'auditoria_deterministica', titulo: 'Conferir cadastro, rubricas e guias', oQueFazer: 'Envie os XMLs de folha (S-1200) e das tabelas (S-1000, S-1010) e repita.' },
  { id: 'kit_zip', titulo: 'Montar os relatórios', oQueFazer: 'Gere os relatórios pela tela Relatórios.' },
  { id: 'dossie_cobranca', titulo: 'Preparar a mensagem de pendências', oQueFazer: 'A mensagem está pronta; só o resumo por IA ficou de fora.' },
  { id: 'baseline_radar', titulo: 'Ligar os avisos e prazos', oQueFazer: 'Abra “Avisos e prazos” e use “Procurar novos avisos”.' },
];

const SITUACAO: Record<string, { classe: string; rotulo: string }> = {
  concluida: { classe: 'ok', rotulo: 'Concluída' },
  concluido: { classe: 'ok', rotulo: 'Concluída' },
  aviso: { classe: 'alerta', rotulo: 'Com ressalva' },
  erro: { classe: 'erro', rotulo: 'Falhou' },
  em_andamento: { classe: 'info', rotulo: 'Em andamento' },
  aguardando_cpfs: { classe: 'alerta', rotulo: 'Faltam dados' },
  pulada: { classe: 'neutra', rotulo: 'Não se aplica' },
  pendente: { classe: 'neutra', rotulo: 'Na fila' },
};
const situacao = (s: string) => SITUACAO[s] ?? SITUACAO.pendente;

function Passos({ etapas }: { etapas: Etapa[] }) {
  return (
    <ol className="auto-passos">
      {ETAPAS.map((base, i) => {
        const e = etapas.find((x) => x.id === base.id);
        const status = e?.status ?? 'pendente';
        const s = situacao(status);
        return (
          <li key={base.id} className={`auto-passo ${status}`}>
            <span className="auto-passo-n num" aria-hidden="true">{i + 1}</span>
            <div>
              <div className="auto-passo-topo">
                <strong>{base.titulo}</strong>
                <Etiqueta classe={s.classe}>{s.rotulo}</Etiqueta>
              </div>
              {e?.detalhe && status !== 'pendente' && <p>{e.detalhe}</p>}
              {(status === 'erro' || status === 'aviso') && <p className="auto-fazer">O que fazer: {base.oQueFazer}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function EmpresaNova({ aoIrGuias }: { aoIrGuias: () => void }) {
  const { empresas, empresa, setEmpresa, setCompetencia, notificar, dadosAlterados, recarregarEmpresas, versaoDados } = useApp();

  const [arquivos, setArquivos] = useState<File[]>([]);
  // Vazio = empresa nova. Não herda a empresa do topo, para não misturar cadastros.
  const [alvo, setAlvo] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [documento, setDocumento] = useState('');
  const [cpfs, setCpfs] = useState('');
  const [sincronizar, setSincronizar] = useState(false);
  const [ambiente, setAmbiente] = useState<'producao' | 'restrita'>('producao');
  const [resumoIa, setResumoIa] = useState(false);
  const [extraindo, setExtraindo] = useState(false);
  const [extracao, setExtracao] = useState<Extracao | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erro, setErro] = useState('');
  const [atual, setAtual] = useState<Execucao | null>(null);
  const [meses, setMeses] = useState(12);

  useEffect(() => {
    if (!executando) return;
    const ouvir = (ev: Event) => {
      const bruto = (ev as CustomEvent<{ dados?: Execucao } & Partial<Execucao>>).detail;
      const d = bruto?.dados ?? (bruto as Execucao);
      // O último evento pode chegar depois da resposta e não traz o resultado: não pode apagá-lo.
      if (d?.etapas) setAtual((prev) => (prev?.resultado ? prev : d));
    };
    window.addEventListener('folha:workflow_progresso', ouvir);
    return () => window.removeEventListener('folha:workflow_progresso', ouvir);
  }, [executando]);

  const historico = useCarregar(() => api.get<Execucao[]>(`/api/automacao/execucoes${qs({ empresa: empresa || undefined })}`), [empresa, versaoDados]);
  const regua = useCarregar(
    () => (empresa ? api.get<Regua>(`/api/automacao/regua-35d${qs({ empresa, meses })}`) : Promise.resolve(null)),
    [empresa, meses, versaoDados],
  );

  const adicionar = (files: FileList | File[]) => {
    const novos = Array.from(files);
    setArquivos((prev) => {
      const chaves = new Set(prev.map((f) => `${f.name}:${f.size}`));
      return [...prev, ...novos.filter((f) => !chaves.has(`${f.name}:${f.size}`))];
    });
    setExtracao(null);
    setErro('');
  };

  const formData = () => {
    const fd = new FormData();
    for (const f of arquivos) fd.append('arquivos', f, f.name);
    return fd;
  };

  const extrair = async () => {
    setExtraindo(true);
    setErro('');
    try {
      setExtracao(await api.enviar<Extracao>('/api/automacao/extrair-cpfs', formData()));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setExtraindo(false);
    }
  };

  const executar = async () => {
    setErro('');
    const digitos = documento.replace(/\D/g, '');
    if (!alvo && digitos.length !== 14 && digitos.length !== 11) {
      setErro('Informe o CNPJ (14 dígitos) ou o CPF (11 dígitos) da empresa nova.');
      document.getElementById('auto-doc')?.focus();
      return;
    }
    setExecutando(true);
    setAtual({ id: 0, status: 'em_andamento', progresso: 0, etapas: [] });
    try {
      const fd = formData();
      if (alvo) fd.append('empresa', alvo);
      else {
        fd.append('documento', documento.trim());
        if (razaoSocial.trim()) fd.append('razaoSocial', razaoSocial.trim());
      }
      if (cpfs.trim()) fd.append('cpfsManuais', cpfs.trim());
      fd.append('sincronizarA1', String(sincronizar));
      fd.append('ambiente', ambiente);
      fd.append('gerarResumoIa', String(resumoIa));
      const wf = await api.enviar<Execucao>('/api/automacao/assuncao', fd);
      setAtual(wf);
      await recarregarEmpresas().catch(() => undefined);
      dadosAlterados();
      if (wf.status === 'erro') notificar('A conferência parou. Veja a etapa que falhou.', 'erro');
      else if (wf.etapas.some((e) => e.status === 'aviso' || e.status === 'erro')) notificar('Conferência terminou com ressalvas.', 'alerta');
      else notificar('Empresa conferida.');
    } catch (e) {
      setAtual(null);
      setErro((e as Error).message);
    } finally {
      setExecutando(false);
    }
  };

  const res = atual?.resultado;

  const abrirGuias = () => {
    if (atual?.emp_chave) setEmpresa(atual.emp_chave);
    if (res?.ultimaCompetencia) setCompetencia(res.ultimaCompetencia);
    aoIrGuias();
  };

  const copiar = async (texto: string, aviso: string) => {
    if (await copiarTexto(texto)) notificar(aviso);
    else notificar('Não foi possível copiar. Selecione o texto e copie manualmente.', 'erro');
  };

  const baixarKit = async () => {
    try {
      await api.baixarGet(`/api/relatorios/historico/${res!.kitRelatorioId}/arquivo`, res!.kitNome ?? 'relatorios.zip');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };

  return (
    <div className="pilha">
      <section className="cartao pilha">
        <div>
          <h2>Receber empresa nova</h2>
          <p className="suave">Envie o que veio do cliente ou do contador anterior. O sistema lê, confere e lista o que falta.</p>
        </div>

        <Dropzone
          onFiles={adicionar}
          accept=".zip,.xml,.csv,.txt,.dec,.rem,.ret,.xls,.xlsx,.pdf"
          carregando={executando}
          titulo="Arraste os arquivos aqui ou clique para escolher"
          subtitulo="XML ou ZIP do eSocial, planilhas, folha em PDF, DIRF, CNAB ou ponto. São lidos neste computador."
        />

        {arquivos.length > 0 && (
          <div className="pilha">
            <ul className="auto-arquivos">
              {arquivos.map((f) => (
                <li key={`${f.name}:${f.size}`}>
                  <span>{f.name}</span>
                  <span className="legenda num">{bytes(f.size)}</span>
                  <button type="button" className="auto-link" disabled={executando} onClick={() => setArquivos((p) => p.filter((x) => x !== f))}>
                    Remover<span className="sr-only"> {f.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="linha">
              <button type="button" className="botao pequeno" disabled={extraindo || executando} onClick={extrair}>
                {extraindo ? 'Lendo…' : 'Ver o que há nos arquivos'}
              </button>
              {extracao && (
                <span className="pequeno" role="status">
                  {qtd(extracao.cpfs.length, 'CPF', 'CPFs')}, {qtd(extracao.nrRecibos.length, 'recibo', 'recibos')}, {qtd(extracao.cnpjsEncontrados.length, 'CNPJ', 'CNPJs')}.
                  {extracao.avisos.length ? ` ${extracao.avisos.join(' ')}` : ''}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="auto-form">
          <Campo rotulo="Empresa" id="auto-emp">
            <select id="auto-emp" value={alvo} onChange={(e) => setAlvo(e.target.value)}>
              <option value="">Empresa nova</option>
              {empresas.map((e) => (
                <option key={e.chave} value={e.chave}>
                  {e.razao_social ?? 'Sem razão social'} — {documentoEmpresa(e.chave, e.documento_completo)}
                </option>
              ))}
            </select>
          </Campo>
          {!alvo && (
            <>
              <Campo rotulo="CNPJ ou CPF" id="auto-doc">
                <input id="auto-doc" type="text" inputMode="numeric" placeholder="00.000.000/0001-00" value={documento} onChange={(e) => setDocumento(e.target.value)} />
              </Campo>
              <Campo rotulo="Razão social (opcional)" id="auto-razao">
                <input id="auto-razao" type="text" value={razaoSocial} onChange={(e) => setRazaoSocial(e.target.value)} />
              </Campo>
            </>
          )}
        </div>

        <details className="auto-detalhe">
          <summary>Mais opções</summary>
          <Campo rotulo="CPFs que não estão nos arquivos" id="auto-cpfs" ajuda="Sócios, autônomos ou desligados. Um por linha ou separados por vírgula.">
            <textarea id="auto-cpfs" rows={2} value={cpfs} onChange={(e) => setCpfs(e.target.value)} />
          </Campo>
          <label className="checkbox">
            <input type="checkbox" checked={sincronizar} onChange={(e) => setSincronizar(e.target.checked)} />
            <span>Buscar também no eSocial com o certificado A1 (há limite diário de consultas)</span>
          </label>
          {sincronizar && (
            <Campo rotulo="Ambiente do eSocial" id="auto-amb">
              <select id="auto-amb" value={ambiente} onChange={(e) => setAmbiente(e.target.value as 'producao' | 'restrita')}>
                <option value="producao">Produção (oficial)</option>
                <option value="restrita">Produção restrita (testes)</option>
              </select>
            </Campo>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={resumoIa} onChange={(e) => setResumoIa(e.target.checked)} />
            <span>Pedir um resumo à IA configurada (dados pessoais mascarados)</span>
          </label>
        </details>

        {erro && <Erro texto={erro} />}
        <div className="linha fim">
          <button type="button" className="botao primario" disabled={executando} onClick={executar}>
            {executando ? 'Conferindo…' : 'Conferir empresa'}
          </button>
        </div>
      </section>

      {atual && (
        <section className="cartao pilha" aria-live="polite">
          <div className="auto-titulo">
            <h2>{executando ? 'Conferindo a empresa' : 'Resultado'}</h2>
            {!executando && <Etiqueta classe={situacao(atual.status).classe}>{situacao(atual.status).rotulo}</Etiqueta>}
          </div>
          <progress className="auto-progresso" max={100} value={atual.progresso} aria-label="Progresso da conferência" />
          {res && (
            <>
              <dl className="auto-numeros">
                <div>
                  <dt>Última competência</dt>
                  <dd className="num">{res.ultimaCompetencia ? fmtComp(res.ultimaCompetencia) : 'não encontrada'}</dd>
                </div>
                <div>
                  <dt>CPFs encontrados</dt>
                  <dd className="num">{res.cpfsDescobertos ?? '—'}</dd>
                </div>
                <div>
                  <dt>Recibos encontrados</dt>
                  <dd className="num">{res.recibosDescobertos ?? '—'}</dd>
                </div>
                <div>
                  <dt>Nota do cadastro</dt>
                  <dd className="num">{res.ultimaCompetencia && res.notaSaude !== undefined ? `${res.notaSaude} de 100` : '—'}</dd>
                </div>
              </dl>
              <div className="linha">
                {res.kitRelatorioId && (
                  <button type="button" className="botao primario" onClick={baixarKit}>Baixar relatórios (ZIP)</button>
                )}
                {res.ultimaCompetencia && (
                  <button type="button" className="botao" onClick={abrirGuias}>Ver as guias do mês</button>
                )}
              </div>
            </>
          )}
          <Passos etapas={atual.etapas} />
          {res?.mensagemCobranca && (
            <div className="auto-mensagem">
              <div className="auto-titulo">
                <h3>Mensagem para pedir o que falta</h3>
                <button type="button" className="botao pequeno" onClick={() => copiar(res.mensagemCobranca!, 'Mensagem copiada.')}>Copiar mensagem</button>
              </div>
              <pre>{res.mensagemCobranca}</pre>
            </div>
          )}
          {res?.resumoIa && (
            <div className="auto-ia">
              <strong>Texto gerado por IA — confira antes de usar</strong>
              <p className="auto-pre">{res.resumoIa}</p>
            </div>
          )}
        </section>
      )}

      {!!historico.dados?.length && (
        <details className="cartao auto-detalhe">
          <summary>Conferências anteriores ({historico.dados.length})</summary>
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Situação</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {historico.dados.slice(0, 10).map((x) => (
                  <tr key={x.id}>
                    <td className="num">{dataHora(x.iniciado_em)}</td>
                    <td><Etiqueta classe={situacao(x.status).classe}>{situacao(x.status).rotulo}</Etiqueta></td>
                    <td>
                      <button type="button" className="botao pequeno" disabled={executando} onClick={() => setAtual(x)}>Ver resultado</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {empresa && (
        <details className="cartao auto-detalhe">
          <summary>
            Períodos para baixar no portal do eSocial
            {regua.dados ? ` (${regua.dados.blocosCobertos} de ${regua.dados.totalBlocos} já importados)` : ''}
          </summary>
          <p className="legenda">Intervalos de 35 dias prontos para copiar no pedido de download do portal, para a empresa do topo.</p>
          <label className="auto-meses">
            Mostrar
            <select value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
              {[6, 12, 24].map((m) => (
                <option key={m} value={m}>{m} meses</option>
              ))}
            </select>
          </label>
          {regua.erro ? (
            <Erro texto={regua.erro} aoTentar={regua.recarregar} />
          ) : !regua.dados ? (
            <Skeleton tipo="linha" linhas={3} />
          ) : (
            <ul className="auto-periodos">
              {regua.dados.blocos.map((b) => (
                <li key={b.inicio}>
                  <span className="num">{b.inicioBr} a {b.fimBr}</span>
                  <Etiqueta classe={b.coberto ? 'ok' : 'alerta'}>{b.coberto ? `${qtd(b.eventosNoBloco, 'evento', 'eventos')}` : 'Falta importar'}</Etiqueta>
                  <button type="button" className="auto-link" onClick={() => copiar(`${b.inicioBr} a ${b.fimBr}`, 'Datas copiadas.')}>
                    Copiar<span className="sr-only"> período {b.inicioBr} a {b.fimBr}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
