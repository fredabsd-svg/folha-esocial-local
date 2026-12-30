import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { Aviso, Campo, Erro, Etiqueta, ModalConfirmacao, Skeleton } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, competencia as fmtComp, moeda } from '../../formato';
import { Resultado } from './Resultado';

interface WatcherResp {
  config: {
    ativo: boolean;
    monitorarDownloads: boolean;
    pastaExtra?: string | null;
    notificarWindows: boolean;
  };
  pastaDownloadsDetectada: string;
  status: {
    ativo: boolean;
    pastasObservadas: string[];
    arquivosProcessados: number;
  } | null;
}

interface SerproConfigResp {
  config: {
    configurado: boolean;
    ambiente: 'trial' | 'producao';
    contratanteCnpj?: string | null;
    temCredenciais: boolean;
    consumerKeyMascarada?: string | null;
    tetoMensalRequisicoes: number;
    custoMedioConsulta: number;
    custoMedioGuia: number;
  };
  consumo: {
    mesRef: string;
    totalRequisicoes: number;
    tetoMensal: number;
    restantes: number;
    custoEstimado: number;
    porServico: Record<string, number> | Array<{ servico: string; quantidade: number }>;
  };
}

interface DataprevConfigResp {
  config: {
    configurado: boolean;
    baseUrl?: string | null;
    cnpjProcurador?: string | null;
    temCredenciais: boolean;
  };
  janela: {
    naJanelaOficial: boolean;
    diaAtual: number;
    aviso: string;
  };
}

function baixarBase64Pdf(base64: string, nomeArquivo: string) {
  const limpo = base64.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  const bin = atob(limpo);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const blob = new Blob([arr], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function extrairPdfBase64(obj: unknown): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  for (const chave of ['pdfBase64', 'darfPdfBase64', 'arquivoBase64', 'pdf', 'documentoBase64']) {
    const v = rec[chave];
    if (typeof v === 'string' && v.length > 80) return v;
  }
  if (rec.dados && typeof rec.dados === 'object') return extrairPdfBase64(rec.dados);
  if (rec.resultado && typeof rec.resultado === 'object') return extrairPdfBase64(rec.resultado);
  return null;
}

export function Conexoes() {
  return (
    <div className="pilha">
      <SecaoWatcher />
      <SecaoSerpro />
      <SecaoDataprev />
    </div>
  );
}

// --- Seção 1: Watcher em Tempo Real
function SecaoWatcher() {
  const { notificar } = useApp();
  const watcherReq = useCarregar(() => api.get<WatcherResp>('/api/automacao/watcher'), []);

  const [ativo, setAtivo] = useState(false);
  const [monitorarDownloads, setMonitorarDownloads] = useState(true);
  const [pastaExtra, setPastaExtra] = useState('');
  const [notificarWindows, setNotificarWindows] = useState(true);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const cfg = watcherReq.dados?.config;
    if (!cfg) return;
    setAtivo(!!cfg.ativo);
    setMonitorarDownloads(!!cfg.monitorarDownloads);
    setPastaExtra(cfg.pastaExtra ?? '');
    setNotificarWindows(!!cfg.notificarWindows);
  }, [watcherReq.dados]);

  const salvar = async () => {
    setSalvando(true);
    try {
      await api.put('/api/automacao/watcher', {
        ativo,
        monitorarDownloads,
        pastaExtra: pastaExtra.trim() || undefined,
        notificarWindows,
      });
      notificar(ativo ? 'Importação automática ligada.' : 'Configuração salva.');
      watcherReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setSalvando(false);
    }
  };

  const st = watcherReq.dados?.status;

  return (
    <section className="cartao pilha">
      <div className="auto-titulo">
        <div>
          <h2>Importar sozinho o que eu baixar</h2>
          <span className="legenda">Os ZIPs e XMLs do eSocial que chegam na pasta Downloads são importados sem alterar os originais.</span>
        </div>
        <div className="linha">
          <Etiqueta classe={st?.ativo ? 'ok' : 'neutra'}>
            {st?.ativo ? 'Ligada' : 'Desligada'}
          </Etiqueta>
          {st && (
            <Etiqueta classe="info">
              {qtd(st.arquivosProcessados, 'arquivo importado', 'arquivos importados')}
            </Etiqueta>
          )}
        </div>
      </div>

      {watcherReq.carregando && !watcherReq.dados ? (
        <Skeleton tipo="linha" linhas={3} />
      ) : watcherReq.erro ? (
        <Erro texto={watcherReq.erro} aoTentar={watcherReq.recarregar} />
      ) : (
        <div className="pilha">
          <div className="switch-grupo">
            <label className="switch-linha">
              <input
                type="checkbox"
                className="switch-input"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
              />
              <span>
                <strong>Ligar a importação automática</strong>
                <span className="legenda auto-bloco">
                  Fica desligada até você ligar.
                </span>
              </span>
            </label>

            <label className="switch-linha">
              <input
                type="checkbox"
                className="switch-input"
                checked={monitorarDownloads}
                onChange={(e) => setMonitorarDownloads(e.target.checked)}
              />
              <span>
                <strong>Olhar a pasta Downloads</strong>
                <span className="legenda mono auto-bloco">
                  Pasta: {watcherReq.dados?.pastaDownloadsDetectada || 'Não detectada'}
                </span>
              </span>
            </label>

            <label className="switch-linha">
              <input
                type="checkbox"
                className="switch-input"
                checked={notificarWindows}
                onChange={(e) => setNotificarWindows(e.target.checked)}
              />
              <span>
                <strong>Avisar pelo Windows</strong>
                <span className="legenda auto-bloco">
                  Mostra um aviso do Windows quando um arquivo for importado.
                </span>
              </span>
            </label>
          </div>

          <Campo
            rotulo="Pasta extra do escritório (opcional)"
            id="watcher-extra"
            ajuda="Ex.: pasta sincronizada de rede ou diretório dedicado para clientes."
          >
            <input
              id="watcher-extra"
              type="text"
              placeholder="Ex.: D:\Escritorio\eSocial-Recebidos"
              value={pastaExtra}
              onChange={(e) => setPastaExtra(e.target.value)}
            />
          </Campo>

          {!!st?.pastasObservadas?.length && (
            <div className="pequeno suave">
              <strong>Pastas observadas agora:</strong>{' '}
              <span className="mono">{st.pastasObservadas.join(' · ')}</span>
            </div>
          )}

          <div className="linha fim">
            <button type="button" className="botao primario" disabled={salvando} onClick={salvar}>
              <span>{salvando ? 'Salvando…' : 'Salvar'}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// --- Seção 2: SERPRO Integra Contador (BYOK DPAPI)
function SecaoSerpro() {
  const { empresa, competencia, notificar } = useApp();
  const serproReq = useCarregar(() => api.get<SerproConfigResp>('/api/integracoes/serpro/config'), []);

  const [ambiente, setAmbiente] = useState<'trial' | 'producao'>('trial');
  const [contratanteCnpj, setContratanteCnpj] = useState('');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [tetoMensal, setTetoMensal] = useState<string>('100');
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [apagando, setApagando] = useState(false);

  const [acaoAtiva, setAcaoAtiva] = useState<string>('');
  const [resultadoAcao, setResultadoAcao] = useState<{ titulo: string; dados: unknown } | null>(null);
  const [erroAcao, setErroAcao] = useState('');

  useEffect(() => {
    const cfg = serproReq.dados?.config;
    if (!cfg) return;
    setAmbiente(cfg.ambiente ?? 'trial');
    setContratanteCnpj(cfg.contratanteCnpj ?? '');
    setTetoMensal(String(cfg.tetoMensalRequisicoes ?? 100));
  }, [serproReq.dados]);

  const salvar = async () => {
    setSalvando(true);
    try {
      const payload: Record<string, unknown> = {
        ambiente,
        contratanteCnpj: contratanteCnpj.trim(),
        tetoMensalRequisicoes: Math.max(1, Number(tetoMensal) || 100),
      };
      if (consumerKey.trim()) payload.consumerKey = consumerKey.trim();
      if (consumerSecret.trim()) payload.consumerSecret = consumerSecret.trim();
      await api.put('/api/integracoes/serpro/config', payload);
      setConsumerKey('');
      setConsumerSecret('');
      notificar('Credenciais do Serpro salvas no cofre do Windows.');
      serproReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setSalvando(false);
    }
  };

  const testar = async () => {
    setTestando(true);
    setErroAcao('');
    try {
      const r = await api.post<unknown>('/api/integracoes/serpro/testar', {});
      setResultadoAcao({ titulo: 'Teste de conexão', dados: r });
      notificar('Conexão com o Serpro funcionando.');
      serproReq.recarregar();
    } catch (e) {
      const msg = (e as Error).message;
      setErroAcao(msg);
      notificar(msg, 'erro');
    } finally {
      setTestando(false);
    }
  };

  const apagar = async () => {
    setApagando(true);
    try {
      await api.del('/api/integracoes/serpro/config');
      setConfirmarApagar(false);
      setResultadoAcao(null);
      notificar('Credenciais do Serpro apagadas.');
      serproReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagando(false);
    }
  };

  const executarSerpro = async (endpoint: string, titulo: string) => {
    if (!empresa) {
      notificar('Escolha a empresa no topo antes de consultar.', 'alerta');
      return;
    }
    setAcaoAtiva(endpoint);
    setErroAcao('');
    try {
      const r = await api.post<unknown>(`/api/integracoes/serpro/${endpoint}`, {
        empresa,
        competencia: competencia || undefined,
      });
      setResultadoAcao({ titulo, dados: r });
      notificar(`${titulo} concluído.`);
      serproReq.recarregar();
    } catch (e) {
      const msg = (e as Error).message;
      setErroAcao(msg);
      notificar(msg, 'erro');
    } finally {
      setAcaoAtiva('');
    }
  };

  const cfg = serproReq.dados?.config;
  const cons = serproReq.dados?.consumo;
  const pctConsumo =
    cons && cons.tetoMensal > 0 ? Math.min(100, Math.round((cons.totalRequisicoes / cons.tetoMensal) * 100)) : 0;
  const classeConsumo = pctConsumo >= 95 ? 'erro' : pctConsumo >= 75 ? 'alerta' : 'ok';
  const pdfRetornado = useMemo(() => extrairPdfBase64(resultadoAcao?.dados), [resultadoAcao]);

  const servicosLista = useMemo(() => {
    const ps = cons?.porServico;
    if (!ps) return [];
    if (Array.isArray(ps)) return ps;
    return Object.entries(ps).map(([servico, quantidade]) => ({ servico, quantidade }));
  }, [cons?.porServico]);

  return (
    <section className="cartao pilha">
      <div className="auto-titulo">
        <div>
          <h2>Serpro Integra Contador (opcional)</h2>
          <span className="legenda">Contrato do próprio escritório com o Serpro: procurações, DCTFWeb, DARF, situação fiscal e caixa postal, com limite mensal de consultas.</span>
        </div>
        {cfg && (
          <Etiqueta classe={cfg.configurado ? 'ok' : 'neutra'}>
            {cfg.configurado
              ? `Configurado (${cfg.ambiente === 'producao' ? 'produção' : 'teste'})`
              : 'Não configurado'}
          </Etiqueta>
        )}
      </div>

      {serproReq.carregando && !serproReq.dados ? (
        <Skeleton tipo="linha" linhas={4} />
      ) : serproReq.erro ? (
        <Erro texto={serproReq.erro} aoTentar={serproReq.recarregar} />
      ) : (
        <div className="pilha">
          {/* Medidor de Consumo Mensal */}
          {cons && (
            <div className="medidor-box">
              <div className="medidor-topo">
                <div className="linha">
                  <strong>Consultas em {cons.mesRef}</strong>
                  <Etiqueta classe={classeConsumo}>
                    {cons.totalRequisicoes} de {cons.tetoMensal}
                  </Etiqueta>
                </div>
                <span className="pequeno num">
                  Restantes: <strong>{cons.restantes}</strong> · Custo estimado:{' '}
                  <strong>{moeda(cons.custoEstimado)}</strong>
                </span>
              </div>
              <progress className="auto-progresso" max={100} value={pctConsumo} aria-label="Uso do limite mensal" />
              {servicosLista.length > 0 && (
                <div className="linha">
                  {servicosLista.map((s) => (
                    <span key={s.servico} className="legenda num">
                      {s.servico}: <strong>{s.quantidade}</strong>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Formulário BYOK */}
          <div className="auto-form">
            <Campo rotulo="Ambiente" id="serpro-amb">
              <select
                id="serpro-amb"
                value={ambiente}
                onChange={(e) => setAmbiente(e.target.value as 'trial' | 'producao')}
              >
                <option value="trial">Teste (homologação)</option>
                <option value="producao">Produção</option>
              </select>
            </Campo>

            <Campo rotulo="CNPJ do escritório contratante" id="serpro-cnpj">
              <input
                id="serpro-cnpj"
                type="text"
                inputMode="numeric"
                placeholder="00.000.000/0001-00"
                value={contratanteCnpj}
                onChange={(e) => setContratanteCnpj(e.target.value)}
              />
            </Campo>

            <Campo
              rotulo="Limite de consultas por mês"
              id="serpro-teto"
              ajuda="Ao atingir o limite, o sistema para de consultar."
            >
              <input
                id="serpro-teto"
                type="number"
                min={1}
                max={100000}
                value={tetoMensal}
                onChange={(e) => setTetoMensal(e.target.value)}
              />
            </Campo>
          </div>

          <div className="auto-form">
            <Campo
              rotulo="Consumer Key"
              id="serpro-key"
              ajuda={cfg?.consumerKeyMascarada ? `Atual no cofre: ${cfg.consumerKeyMascarada}` : undefined}
            >
              <input
                id="serpro-key"
                type="text"
                autoComplete="off"
                placeholder={cfg?.temCredenciais ? 'Deixe em branco para manter a chave atual' : 'Cole a Consumer Key'}
                value={consumerKey}
                onChange={(e) => setConsumerKey(e.target.value)}
              />
            </Campo>

            <Campo rotulo="Consumer Secret" id="serpro-secret">
              <input
                id="serpro-secret"
                type="password"
                autoComplete="off"
                placeholder={cfg?.temCredenciais ? 'Deixe em branco para manter o segredo atual' : 'Cole o Consumer Secret'}
                value={consumerSecret}
                onChange={(e) => setConsumerSecret(e.target.value)}
              />
            </Campo>
          </div>

          <div className="linha fim">
            {cfg?.configurado && (
              <>
                <button
                  type="button"
                  className="botao"
                  disabled={testando}
                  onClick={testar}
                >
                  <span>{testando ? 'Testando…' : 'Testar conexão'}</span>
                </button>
              </>
            )}
            <button type="button" className="botao primario" disabled={salvando} onClick={salvar}>
              <span>{salvando ? 'Salvando…' : 'Salvar credenciais'}</span>
            </button>
          </div>

          {/* Barra de ações 1-clique quando configurado */}
          {cfg?.configurado && (
            <div className="pilha">
              <div className="auto-titulo">
                <strong>Consultar a empresa do topo</strong>
                <span className="legenda">
                  {empresa ? `Empresa: ${empresa}${competencia ? ` · Comp.: ${fmtComp(competencia)}` : ''}` : 'Selecione uma empresa no topo'}
                </span>
              </div>

              <div className="conector-acoes-grid">
                {[
                  { id: 'procuracoes', rotulo: 'Procurações' },
                  { id: 'dctfweb', rotulo: 'DCTFWeb' },
                  { id: 'darf', rotulo: 'Emitir DARF e conferir' },
                  { id: 'sitfis', rotulo: 'Situação Fiscal' },
                  { id: 'caixa-postal', rotulo: 'Caixa Postal e-CAC' },
                  { id: 'pagamentos', rotulo: 'Pagamentos' },
                ].map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className="botao pequeno"
                    disabled={!empresa || !!acaoAtiva}
                    onClick={() => executarSerpro(a.id, a.rotulo)}
                  >
                    {acaoAtiva === a.id ? 'Consultando…' : a.rotulo}
                  </button>
                ))}
              </div>
            </div>
          )}

          {erroAcao && <Erro texto={erroAcao} />}

          {cfg?.configurado && (
            <div className="auto-perigo">
              <button type="button" className="botao pequeno perigo" onClick={() => setConfirmarApagar(true)}>
                Apagar credenciais
              </button>
            </div>
          )}

          {resultadoAcao && (
            <div className="conector-resultado">
              <div className="auto-titulo">
                <strong>Retorno: {resultadoAcao.titulo}</strong>
                <div className="linha">
                  {pdfRetornado && (
                    <button
                      type="button"
                      className="botao primario pequeno"
                      onClick={() =>
                        baixarBase64Pdf(pdfRetornado, `darf-${empresa || 'empresa'}-${competencia || 'atual'}.pdf`)
                      }
                    >
                      <span>Baixar PDF do DARF</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="botao pequeno"
                    onClick={() => setResultadoAcao(null)}
                  >
                    Fechar
                  </button>
                </div>
              </div>
              <Resultado dados={resultadoAcao.dados} />
            </div>
          )}
        </div>
      )}

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar credenciais do Serpro"
        mensagem="As credenciais do Serpro serão apagadas deste computador. A contagem de consultas do mês é mantida."
        textoConfirmar="Apagar credenciais"
        perigo
        carregando={apagando}
        aoConfirmar={apagar}
        aoFechar={() => setConfirmarApagar(false)}
      />
    </section>
  );
}

// --- Seção 3: Dataprev Crédito do Trabalhador (eConsignado 9253)
function SecaoDataprev() {
  const { empresa, competencia, notificar } = useApp();
  const dpReq = useCarregar(() => api.get<DataprevConfigResp>('/api/integracoes/dataprev/config'), []);

  const [baseUrl, setBaseUrl] = useState('');
  const [cnpjProcurador, setCnpjProcurador] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [apagando, setApagando] = useState(false);
  const [resultado, setResultado] = useState<unknown | null>(null);
  const [erroConf, setErroConf] = useState('');

  useEffect(() => {
    const cfg = dpReq.dados?.config;
    if (!cfg) return;
    setBaseUrl(cfg.baseUrl ?? '');
    setCnpjProcurador(cfg.cnpjProcurador ?? '');
  }, [dpReq.dados]);

  const salvar = async () => {
    setSalvando(true);
    try {
      const payload: Record<string, unknown> = {
        baseUrl: baseUrl.trim() || undefined,
        cnpjProcurador: cnpjProcurador.trim() || undefined,
      };
      if (clientId.trim()) payload.clientId = clientId.trim();
      if (clientSecret.trim()) payload.clientSecret = clientSecret.trim();
      await api.put('/api/integracoes/dataprev/config', payload);
      setClientId('');
      setClientSecret('');
      notificar('Configuração da Dataprev salva no cofre do Windows.');
      dpReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setSalvando(false);
    }
  };

  const apagar = async () => {
    setApagando(true);
    try {
      await api.del('/api/integracoes/dataprev/config');
      setConfirmarApagar(false);
      setResultado(null);
      notificar('Credenciais da Dataprev apagadas.');
      dpReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagando(false);
    }
  };

  const conferir = async () => {
    if (!empresa) {
      notificar('Escolha a empresa no topo para conferir.', 'alerta');
      return;
    }
    setConferindo(true);
    setErroConf('');
    try {
      const r = await api.post<unknown>('/api/integracoes/dataprev/conferir', {
        empresa,
        competencia: competencia || undefined,
      });
      setResultado(r);
      notificar('Conferência dos consignados concluída.');
    } catch (e) {
      const msg = (e as Error).message;
      setErroConf(msg);
      notificar(msg, 'erro');
    } finally {
      setConferindo(false);
    }
  };

  const cfg = dpReq.dados?.config;
  const jan = dpReq.dados?.janela;

  return (
    <section className="cartao pilha">
      <div className="auto-titulo">
        <div>
          <h2>Crédito do Trabalhador (Dataprev)</h2>
          <span className="legenda">Compara as parcelas do consignado com os descontos da rubrica 9253 na folha.</span>
        </div>
        {jan && (
          <Etiqueta classe={jan.naJanelaOficial ? 'ok' : 'alerta'}>
            {jan.naJanelaOficial ? 'Período de consulta aberto' : 'Fora do período de 21 a 25'}
          </Etiqueta>
        )}
      </div>

      {jan?.aviso && (
        <Aviso tipo={jan.naJanelaOficial ? 'sucesso' : 'info'} titulo="Consulta na Dataprev: dias 21 a 25">
          {jan.aviso}
        </Aviso>
      )}

      {dpReq.carregando && !dpReq.dados ? (
        <Skeleton tipo="linha" linhas={3} />
      ) : dpReq.erro ? (
        <Erro texto={dpReq.erro} aoTentar={dpReq.recarregar} />
      ) : (
        <div className="pilha">
          <div className="auto-form">
            <Campo rotulo="Endereço da API da Dataprev" id="dp-url">
              <input
                id="dp-url"
                type="text"
                inputMode="url"
                placeholder="https://apigateway.conectagov.estaleiro.serpro.gov.br/..."
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </Campo>

            <Campo rotulo="CNPJ do procurador ou empregador" id="dp-cnpj">
              <input
                id="dp-cnpj"
                type="text"
                inputMode="numeric"
                placeholder="00.000.000/0001-00"
                value={cnpjProcurador}
                onChange={(e) => setCnpjProcurador(e.target.value)}
              />
            </Campo>
          </div>

          <div className="auto-form">
            <Campo rotulo="Client ID" id="dp-id">
              <input
                id="dp-id"
                type="text"
                autoComplete="off"
                placeholder={cfg?.temCredenciais ? 'Deixe em branco para manter salvo' : 'Informe o Client ID'}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
            </Campo>

            <Campo rotulo="Client Secret" id="dp-secret">
              <input
                id="dp-secret"
                type="password"
                autoComplete="off"
                placeholder={cfg?.temCredenciais ? 'Deixe em branco para manter salvo' : 'Informe o Client Secret'}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
              />
            </Campo>
          </div>

          <div className="linha fim">
            <button type="button" className="botao" disabled={salvando} onClick={salvar}>
              <span>{salvando ? 'Salvando…' : 'Salvar credenciais'}</span>
            </button>
            <button
              type="button"
              className="botao primario"
              disabled={!empresa || conferindo}
              onClick={conferir}
            >
              <span>{conferindo ? 'Conferindo…' : 'Conferir com a folha'}</span>
            </button>
          </div>

          {erroConf && <Erro texto={erroConf} />}

          {cfg?.configurado && (
            <div className="auto-perigo">
              <button type="button" className="botao pequeno perigo" onClick={() => setConfirmarApagar(true)}>
                Apagar credenciais
              </button>
            </div>
          )}

          {resultado !== null && (
            <div className="conector-resultado">
              <div className="auto-titulo">
                <strong>Resultado da conferência</strong>
                <button type="button" className="botao pequeno" onClick={() => setResultado(null)}>
                  Fechar
                </button>
              </div>
              <Resultado dados={resultado} />
            </div>
          )}
        </div>
      )}

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar credenciais da Dataprev"
        mensagem="As credenciais da Dataprev serão apagadas deste computador."
        textoConfirmar="Apagar credenciais"
        perigo
        carregando={apagando}
        aoConfirmar={apagar}
        aoFechar={() => setConfirmarApagar(false)}
      />
    </section>
  );
}
