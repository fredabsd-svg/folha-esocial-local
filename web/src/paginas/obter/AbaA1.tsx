// Aba "Conexão Direta A1": cofre do certificado e sincronização pelo webservice.
import { useEffect, useMemo, useState } from 'react';
import { api, qs } from '../../api';
import { Aviso, Campo, CartaoKpi, Dropzone, Erro, Etiqueta, ModalConfirmacao, Skeleton } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, bytes, data, dataHora, documentoEmpresa } from '../../formato';
import { IconeChave, IconeEscudo, IconeLixeira, IconeRadar, IconeSincronizar, IconeSparkles } from '../../icones';

type ModoSync = 'empresa_nova' | 'tabelas' | 'periodo' | 'trabalhador' | 'recibos';
type AmbienteEsocial = 'producao' | 'restrita';

interface CotaEsocial {
  dataBrt: string;
  usadas: number;
  limiteDefensivo: number;
  limiteOficial: number;
  restantes: number;
  janelaFechamento: boolean;
}

interface CertificadoInfo {
  configurado: boolean;
  apelido?: string | null;
  titular?: string | null;
  documento?: string | null;
  emissor?: string | null;
  validoDe?: string | null;
  validoAte?: string | null;
  serial?: string | null;
  vencido?: boolean;
  diasRestantes?: number | null;
  atualizadoEm?: string | null;
}

interface EtapaSync {
  etapa: string;
  status: string;
  detalhe: string;
  quantidade: number;
}

interface RespSincronizacao {
  ok: boolean;
  ambiente: AmbienteEsocial;
  modo: ModoSync;
  consultados: number;
  jaExistentes: number;
  baixados: number;
  novosImportados: number;
  importacaoId?: number | null;
  etapas: EtapaSync[];
  erros: string[];
}

const MODOS_SYNC: Array<{ id: ModoSync; titulo: string; descricao: string }> = [
  {
    id: 'empresa_nova',
    titulo: 'Empresa Nova (Raio-X completo)',
    descricao: 'Tabelas S-1000..S-1020 + Período selecionado + eventos dos trabalhadores.',
  },
  {
    id: 'tabelas',
    titulo: 'Apenas Tabelas (S-1000..S-1020)',
    descricao: 'Empregador, estabelecimentos, tabela de rubricas (S-1010) e lotações.',
  },
  {
    id: 'periodo',
    titulo: 'Fechamentos & Totalizadores por Competência',
    descricao: 'Remunerações, pagamentos, fechamentos S-1299 e totalizadores do período.',
  },
  {
    id: 'trabalhador',
    titulo: 'Histórico por Trabalhador (CPF)',
    descricao: 'Consulta direcionada de admissão, alterações, afastamentos e desligamento por CPF.',
  },
  {
    id: 'recibos',
    titulo: 'Baixar em lote por Números de Recibo (até 50/chamada)',
    descricao: 'Baixa diretamente os XMLs a partir de uma lista de números de recibo do eSocial.',
  },
];

function mesAtualOffset(offsetMeses: number): string {
  const d = new Date();
  // Dia 1 antes de mudar o mês: 31/03 menos um mês cairia em 03/03.
  d.setDate(1);
  d.setMonth(d.getMonth() + offsetMeses);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// =================================================================== ABA 1: CONEXÃO DIRETA A1
export function AbaConexaoDiretaA1() {
  const { empresas, empresa: empSel, notificar, dadosAlterados, ir } = useApp();
  const certReq = useCarregar(() => api.get<CertificadoInfo>('/api/integracoes/certificado'), []);

  // Estado cofre A1
  const [substituindo, setSubstituindo] = useState(false);
  const [arquivoCert, setArquivoCert] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [apelido, setApelido] = useState('');
  const [salvandoCert, setSalvandoCert] = useState(false);
  const [erroCert, setErroCert] = useState('');
  const [confirmarApagarCert, setConfirmarApagarCert] = useState(false);
  const [apagandoCert, setApagandoCert] = useState(false);

  // Estado sincronização
  const [emp, setEmp] = useState(empSel);
  const [modo, setModo] = useState<ModoSync>('empresa_nova');
  const [ambiente, setAmbiente] = useState<AmbienteEsocial>('producao');
  const [perIni, setPerIni] = useState(() => mesAtualOffset(-2));
  const [perFim, setPerFim] = useState(() => mesAtualOffset(0));
  const [dtIni, setDtIni] = useState('');
  const [dtFim, setDtFim] = useState('');
  const [cpfTrab, setCpfTrab] = useState('');
  const [cpfsExtrasTexto, setCpfsExtrasTexto] = useState('');
  const [recibosTexto, setRecibosTexto] = useState('');
  const [sincronizando, setSincronizando] = useState(false);
  const [erroSync, setErroSync] = useState('');
  const [resultadoSync, setResultadoSync] = useState<RespSincronizacao | null>(null);

  useEffect(() => setEmp((atual) => atual || empSel), [empSel]);

  const cotaReq = useCarregar(
    () =>
      api.get<CotaEsocial>(`/api/integracoes/esocial/cota${qs({ empresa: emp || undefined })}`),
    [emp],
  );
  const cota = cotaReq.dados;

  const cert = certReq.dados;
  const mostrarFormCert = !cert?.configurado || substituindo;

  const salvarCertificado = async () => {
    setErroCert('');
    if (!arquivoCert) {
      setErroCert('Selecione o arquivo do Certificado Digital A1 (.pfx ou .p12).');
      return;
    }
    if (!passphrase) {
      setErroCert('Informe a senha do certificado A1 para validá-lo.');
      return;
    }
    setSalvandoCert(true);
    try {
      const fd = new FormData();
      fd.append('arquivo', arquivoCert, arquivoCert.name);
      fd.append('passphrase', passphrase);
      if (apelido.trim()) fd.append('apelido', apelido.trim());

      const r = await fetch('/api/integracoes/certificado', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Folha-Local': '1' },
        body: fd,
      });
      if (!r.ok) {
        let msg = `Erro ${r.status}`;
        try {
          const j = await r.json();
          msg = j.erro ?? msg;
        } catch {
          /* resposta sem JSON */
        }
        throw new Error(msg);
      }

      notificar('Certificado A1 validado e salvo cifrado no cofre DPAPI.');
      setArquivoCert(null);
      setPassphrase('');
      setApelido('');
      setSubstituindo(false);
      certReq.recarregar();
    } catch (e) {
      setErroCert((e as Error).message);
    } finally {
      setSalvandoCert(false);
    }
  };

  const apagarCertificado = async () => {
    setApagandoCert(true);
    try {
      await api.del('/api/integracoes/certificado');
      setConfirmarApagarCert(false);
      setSubstituindo(false);
      notificar('Certificado A1 removido do cofre DPAPI.');
      certReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagandoCert(false);
    }
  };

  const cpfLimpo = cpfTrab.replace(/\D/g, '');
  const cpfsExtrasLista = useMemo(() => {
    const tokens = cpfsExtrasTexto
      .split(/[\n,;]+/)
      .map((s) => s.replace(/\D/g, ''))
      .filter((s) => s.length === 11);
    return Array.from(new Set(tokens));
  }, [cpfsExtrasTexto]);

  const recibosLista = useMemo(() => {
    const tokens = recibosTexto
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set(tokens));
  }, [recibosTexto]);

  const podeSincronizar =
    !!cert?.configurado &&
    !cert.vencido &&
    !!emp &&
    !sincronizando &&
    (modo !== 'trabalhador' || cpfLimpo.length === 11) &&
    (modo !== 'recibos' || (recibosLista.length > 0 && recibosLista.length <= 50));

  const sincronizar = async () => {
    setErroSync('');
    setResultadoSync(null);
    setSincronizando(true);
    try {
      const payload: Record<string, unknown> = {
        empresa: emp,
        ambiente,
        modo,
      };
      if (modo === 'empresa_nova' || modo === 'periodo') {
        if (perIni) payload.perIni = perIni;
        if (perFim) payload.perFim = perFim;
      }
      if (modo === 'empresa_nova' || modo === 'trabalhador') {
        if (dtIni) payload.dtIni = dtIni;
        if (dtFim) payload.dtFim = dtFim;
      }
      if (modo === 'trabalhador') {
        payload.cpfTrab = cpfLimpo;
      }
      if (modo === 'recibos') {
        payload.recibos = recibosLista;
      }
      if (modo !== 'tabelas' && modo !== 'recibos' && cpfsExtrasLista.length > 0) {
        payload.cpfsExtras = cpfsExtrasLista;
      }

      const r = await api.post<RespSincronizacao>('/api/integracoes/esocial/sincronizar', payload);
      setResultadoSync(r);
      cotaReq.recarregar();
      if (r.novosImportados > 0) {
        dadosAlterados();
      }
      if (r.ok) {
        notificar(`Sincronização concluída: ${qtd(r.novosImportados, 'evento novo importado', 'eventos novos importados')}.`);
      } else {
        notificar('Sincronização finalizada com ressalvas ou erros. Verifique os detalhes abaixo.', 'alerta');
      }
    } catch (e) {
      const msg = (e as Error).message;
      setErroSync(msg);
      notificar(msg, 'erro');
    } finally {
      setSincronizando(false);
    }
  };

  return (
    <div className="pilha">
      {/* 1. Cofre do Certificado A1 */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div className="linha obter-titulo-icone">
            <span className="kpi-icone primario">
              <IconeChave size={18} />
            </span>
            <div>
              <h2>Cofre do Certificado Digital A1 (DPAPI)</h2>
              <span className="legenda">
                Certificado e senha cifrados localmente com DPAPI do Windows para autenticação mTLS no Webservice oficial do eSocial.
              </span>
            </div>
          </div>
          {cert?.configurado && !substituindo && (
            cert.vencido ? (
              <Etiqueta classe="erro">Vencido</Etiqueta>
            ) : (cert.diasRestantes ?? 999) <= 30 ? (
              <Etiqueta classe="alerta">Vence em {qtd(cert.diasRestantes ?? 0, 'dia', 'dias')}</Etiqueta>
            ) : (
              <Etiqueta classe="ok">
                <IconeEscudo size={12} />
                <span>Válido · {cert.diasRestantes ?? '—'} dias</span>
              </Etiqueta>
            )
          )}
        </div>

        {certReq.carregando && !cert ? (
          <Skeleton tipo="linha" linhas={3} />
        ) : certReq.erro && !cert ? (
          <Erro texto={certReq.erro} aoTentar={certReq.recarregar} />
        ) : !mostrarFormCert && cert ? (
          <div className="cert-card">
            <div className="cert-meta">
              <div className="cert-campo">
                <span className="legenda">Titular</span>
                <strong>{cert.titular || '—'}</strong>
              </div>
              <div className="cert-campo">
                <span className="legenda">CNPJ / CPF</span>
                <strong className="num">{cert.documento || '—'}</strong>
              </div>
              <div className="cert-campo">
                <span className="legenda">Emissor (AC)</span>
                <span>{cert.emissor || '—'}</span>
              </div>
              <div className="cert-campo">
                <span className="legenda">Validade</span>
                <span className="num">
                  {cert.validoDe ? data(cert.validoDe) : '—'} até {cert.validoAte ? data(cert.validoAte) : '—'}
                </span>
              </div>
              <div className="cert-campo">
                <span className="legenda">Serial</span>
                <span className="mono">{cert.serial || '—'}</span>
              </div>
              <div className="cert-campo">
                <span className="legenda">Apelido / Atualizado</span>
                <span>
                  {cert.apelido ? `${cert.apelido} · ` : ''}
                  {cert.atualizadoEm ? dataHora(cert.atualizadoEm) : '—'}
                </span>
              </div>
            </div>

            {cert.vencido && (
              <Aviso tipo="erro" titulo="Certificado vencido">
                Substitua por um Certificado Digital A1 vigente antes de sincronizar com o eSocial.
              </Aviso>
            )}

            <div className="linha fim">
              <button type="button" className="botao" onClick={() => setSubstituindo(true)}>
                Substituir certificado
              </button>
              <button
                type="button"
                className="botao perigo"
                onClick={() => setConfirmarApagarCert(true)}
              >
                <IconeLixeira size={15} />
                <span>Apagar do cofre</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="pilha">
            <Dropzone
              onFiles={(files) => {
                const primeiro = Array.from(files)[0];
                if (primeiro) {
                  setArquivoCert(primeiro);
                  setErroCert('');
                }
              }}
              accept=".pfx,.p12"
              multiple={false}
              carregando={salvandoCert}
              titulo={
                arquivoCert
                  ? `Selecionado: ${arquivoCert.name} (${bytes(arquivoCert.size)})`
                  : 'Arraste o certificado A1 (.pfx ou .p12) aqui ou clique para escolher'
              }
              subtitulo="O arquivo e a senha são validados localmente e gravados cifrados no cofre DPAPI do seu usuário Windows."
            />

            <div className="grade grade-2">
              <Campo rotulo="Senha do certificado A1" id="cert-senha">
                <input
                  id="cert-senha"
                  type="password"
                  autoComplete="off"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Digite a senha do arquivo .pfx/.p12"
                />
              </Campo>
              <Campo
                rotulo="Apelido (opcional)"
                id="cert-apelido"
                ajuda="Ajuda a identificar qual e-CNPJ / e-CPF está ativo no cofre."
              >
                <input
                  id="cert-apelido"
                  type="text"
                  value={apelido}
                  onChange={(e) => setApelido(e.target.value)}
                  placeholder="Ex.: e-CNPJ Escritório 2026"
                />
              </Campo>
            </div>

            {erroCert && <Erro texto={erroCert} />}

            <div className="linha fim">
              {substituindo && (
                <button
                  type="button"
                  className="botao"
                  disabled={salvandoCert}
                  onClick={() => {
                    setSubstituindo(false);
                    setArquivoCert(null);
                    setPassphrase('');
                    setErroCert('');
                  }}
                >
                  Cancelar
                </button>
              )}
              <button
                type="button"
                className="botao primario"
                disabled={salvandoCert || !arquivoCert || !passphrase}
                onClick={salvarCertificado}
              >
                <IconeEscudo size={15} />
                <span>{salvandoCert ? 'Validando e cifrando…' : 'Validar e Salvar no Cofre DPAPI'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Painel de Sincronização Oficial */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div>
            <h2>Sincronização Oficial (Webservice Download Cirúrgico)</h2>
            <span className="legenda">
              Consulta e importa eventos oficiais direto do ambiente do eSocial para o banco local, sem duplicar o que você já tem.
            </span>
          </div>
          <button
            type="button"
            className="botao pequeno"
            onClick={() => ir('automacao/empresa-nova')}
          >
            <IconeRadar size={14} />
            <span>Guias e automação</span>
          </button>
        </div>

        {/* Cota diária de consultas do eSocial */}
        {cota && (
          <div className="medidor-box">
            <div className="medidor-topo">
              <div className="linha">
                <strong>Consultas permitidas hoje ({cota.dataBrt})</strong>
                <Etiqueta
                  classe={
                    cota.restantes <= 0
                      ? 'erro'
                      : cota.usadas / Math.max(1, cota.limiteDefensivo) >= 0.75
                        ? 'alerta'
                        : 'ok'
                  }
                >
                  {cota.usadas} / {cota.limiteDefensivo} usadas
                </Etiqueta>
              </div>
              <span className="pequeno num">
                Restantes hoje: <strong>{cota.restantes}</strong> · Teto oficial:{' '}
                <strong>{cota.limiteOficial}/dia</strong>
              </span>
            </div>
            <progress
              className={`obter-cota ${cota.restantes <= 0 ? 'erro' : cota.usadas / Math.max(1, cota.limiteDefensivo) >= 0.75 ? 'alerta' : 'ok'}`}
              max={Math.max(1, cota.limiteDefensivo)}
              value={cota.usadas}
              aria-label="Consultas usadas hoje"
            />
          </div>
        )}

        {cota?.janelaFechamento && (
          <Aviso
            tipo="alerta"
            titulo="Janela de fechamento eSocial (dias 1 a 7 — cdResposta 403)"
            acao={
              <button
                type="button"
                className="botao primario pequeno"
                onClick={() => ir('automacao/empresa-nova')}
              >
                Abrir Central de Automação (Watcher & Empresa Nova)
              </button>
            }
          >
            Nos dias 1 a 7 de cada mês o webservice do eSocial restringe downloads em massa (<code>cdResposta 403</code>). Prefira o download por <strong>Números de Recibo</strong> abaixo ou use o <strong>Watcher em Tempo Real + Régua de 35 Dias</strong> na Central de Automação.
          </Aviso>
        )}

        <Aviso tipo="info" titulo="Fatiamento automático de 30 dias e Procuração Eletrônica e-CAC">
          Consultas maiores são fatiadas automaticamente em janelas de até 30 dias para respeitar o limite do Webservice do eSocial. Quando o Certificado A1 pertencer ao escritório contábil, é obrigatório possuir <b>Procuração Eletrônica vigente no e-CAC</b> autorizando o eSocial para a empresa selecionada.
        </Aviso>

        <div className="grade grade-2">
          <Campo rotulo="Empresa alvo" id="sync-emp" ajuda="Cadastre novas empresas em Escritório › Empresas.">
            <select id="sync-emp" value={emp} onChange={(e) => setEmp(e.target.value)}>
              <option value="">Selecione a empresa…</option>
              {empresas.map((e) => (
                <option key={e.chave} value={e.chave}>
                  {e.razao_social ?? 'Sem razão social'} — {documentoEmpresa(e.chave, e.documento_completo)}
                </option>
              ))}
            </select>
          </Campo>

          <Campo rotulo="Ambiente do eSocial" id="sync-amb">
            <select
              id="sync-amb"
              value={ambiente}
              onChange={(e) => setAmbiente(e.target.value as AmbienteEsocial)}
            >
              <option value="producao">Produção (oficial)</option>
              <option value="restrita">Produção Restrita (testes / homologação)</option>
            </select>
          </Campo>
        </div>

        <div className="campo">
          <span className="rotulo">Modo de sincronização</span>
          <div className="modos-grid" role="radiogroup" aria-label="Modo de sincronização">
            {MODOS_SYNC.map((m) => {
              const ativo = modo === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  className={`modo-card ${ativo ? 'ativo' : ''}`}
                  onClick={() => setModo(m.id)}
                >
                  <div className="linha obter-modo-topo">
                    <strong>{m.titulo}</strong>
                    {ativo && <Etiqueta classe="info">Selecionado</Etiqueta>}
                  </div>
                  <span className="legenda">{m.descricao}</span>
                </button>
              );
            })}
          </div>
        </div>

        {(modo === 'empresa_nova' || modo === 'periodo') && (
          <div className="grade grade-2">
            <Campo rotulo="Competência inicial" id="sync-per-ini">
              <input
                id="sync-per-ini"
                type="month"
                value={perIni}
                onChange={(e) => setPerIni(e.target.value)}
              />
            </Campo>
            <Campo rotulo="Competência final" id="sync-per-fim">
              <input
                id="sync-per-fim"
                type="month"
                value={perFim}
                onChange={(e) => setPerFim(e.target.value)}
              />
            </Campo>
          </div>
        )}

        {(modo === 'empresa_nova' || modo === 'trabalhador') && (
          <div className={modo === 'trabalhador' ? 'grade grade-3' : 'grade grade-2'}>
            {modo === 'trabalhador' && (
              <Campo rotulo="CPF do trabalhador" id="sync-cpf" ajuda="11 dígitos, com ou sem pontuação.">
                <input
                  id="sync-cpf"
                  type="text"
                  inputMode="numeric"
                  placeholder="000.000.000-00"
                  value={cpfTrab}
                  onChange={(e) => setCpfTrab(e.target.value)}
                />
              </Campo>
            )}
            <Campo
              rotulo={`Data inicial${modo === 'empresa_nova' ? ' (opcional)' : ''}`}
              id="sync-dt-ini"
            >
              <input id="sync-dt-ini" type="date" value={dtIni} onChange={(e) => setDtIni(e.target.value)} />
            </Campo>
            <Campo
              rotulo={`Data final${modo === 'empresa_nova' ? ' (opcional)' : ''}`}
              id="sync-dt-fim"
            >
              <input id="sync-dt-fim" type="date" value={dtFim} onChange={(e) => setDtFim(e.target.value)} />
            </Campo>
          </div>
        )}

        {modo === 'recibos' && (
          <Campo
            rotulo="Números de Recibo (até 50 por chamada)"
            id="sync-recibos"
            ajuda={`${qtd(recibosLista.length, 'recibo identificado', 'recibos identificados')}${recibosLista.length > 50 ? ' — limite máximo de 50 por chamada!' : ' · 1 por linha ou separados por vírgula.'}`}
          >
            <textarea
              id="sync-recibos"
              rows={4}
              placeholder="1.2.202604.0000000000000000001&#10;1.2.202604.0000000000000000002"
              value={recibosTexto}
              onChange={(e) => setRecibosTexto(e.target.value)}
            />
          </Campo>
        )}

        {modo !== 'tabelas' && modo !== 'recibos' && (
          <Campo
            rotulo="CPFs extras (opcional — 1 por linha ou separados por vírgula)"
            id="sync-cpfs-extras"
            ajuda={
              cpfsExtrasLista.length > 0
                ? `${qtd(cpfsExtrasLista.length, 'CPF extra válido', 'CPFs extras válidos')} na sincronização.`
                : 'Informe CPFs adicionais de sócios, autônomos ou demitidos para consultar junto com a empresa.'
            }
          >
            <textarea
              id="sync-cpfs-extras"
              rows={2}
              placeholder="000.000.000-00, 111.111.111-11"
              value={cpfsExtrasTexto}
              onChange={(e) => setCpfsExtrasTexto(e.target.value)}
            />
          </Campo>
        )}

        {!cert?.configurado && (
          <Aviso tipo="alerta">
            Cadastre primeiro um Certificado Digital A1 no cofre acima para habilitar a sincronização direta.
          </Aviso>
        )}

        {erroSync && <Erro texto={erroSync} />}

        <div className="linha fim">
          <button
            type="button"
            className="botao primario"
            disabled={!podeSincronizar}
            onClick={sincronizar}
          >
            <IconeSincronizar size={16} />
            <span>{sincronizando ? 'Sincronizando com o eSocial…' : 'Sincronizar direto do eSocial'}</span>
          </button>
        </div>
      </section>

      {/* Resultado da sincronização */}
      {resultadoSync && (
        <section className="cartao pilha">
          <div className="cartao-titulo">
            <div className="linha">
              <h2>Resultado da sincronização</h2>
              <Etiqueta classe={resultadoSync.ok ? 'ok' : 'alerta'}>
                {resultadoSync.ok ? 'Concluída' : 'Com alertas'}
              </Etiqueta>
              <Etiqueta classe="neutra">
                {resultadoSync.ambiente === 'producao' ? 'Produção' : 'Produção Restrita'}
              </Etiqueta>
            </div>
            <div className="barra-acoes">
              {resultadoSync.importacaoId && (
                <button
                  type="button"
                  className="botao pequeno"
                  onClick={() => ir(`importacoes/${resultadoSync.importacaoId}`)}
                >
                  Ver importação nº {resultadoSync.importacaoId}
                </button>
              )}
              <button
                type="button"
                className="botao primario pequeno"
                onClick={() => ir('copiloto')}
              >
                <IconeSparkles size={14} />
                <span>Abrir Raio-X no Copiloto</span>
              </button>
            </div>
          </div>

          <div className="grade grade-4">
            <CartaoKpi
              titulo="Consultados"
              valor={resultadoSync.consultados.toLocaleString('pt-BR')}
              destaque="info"
            />
            <CartaoKpi
              titulo="Já existentes"
              valor={resultadoSync.jaExistentes.toLocaleString('pt-BR')}
              destaque="neutro"
            />
            <CartaoKpi
              titulo="Baixados"
              valor={resultadoSync.baixados.toLocaleString('pt-BR')}
              destaque="primario"
            />
            <CartaoKpi
              titulo="Novos importados"
              valor={resultadoSync.novosImportados.toLocaleString('pt-BR')}
              destaque={resultadoSync.novosImportados > 0 ? 'sucesso' : 'neutro'}
            />
          </div>

          {!!resultadoSync.etapas?.length && (
            <div className="etapas-sync-lista">
              {resultadoSync.etapas.map((et, idx) => {
                const st = et.status.toLowerCase();
                const cls = st.includes('ok') || st.includes('concl') ? 'ok' : st.includes('erro') ? 'erro' : 'alerta';
                return (
                  <div key={idx} className="etapa-sync-item">
                    <div className="linha">
                      <strong>{et.etapa}</strong>
                      <Etiqueta classe={cls}>{et.status}</Etiqueta>
                    </div>
                    <span className="pequeno suave">{et.detalhe}</span>
                    <span className="num obter-forte">
                      {et.quantidade.toLocaleString('pt-BR')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {!!resultadoSync.erros?.length && (
            <Aviso tipo="erro" titulo={`${qtd(resultadoSync.erros.length, 'ocorrência', 'ocorrências')} durante a sincronização`}>
              <ul className="obter-lista">
                {resultadoSync.erros.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </Aviso>
          )}
        </section>
      )}

      <ModalConfirmacao
        aberto={confirmarApagarCert}
        titulo="Apagar Certificado A1 do cofre"
        mensagem="Deseja remover o Certificado Digital A1 e sua senha cifrada do cofre DPAPI? Os eventos já importados permanecem intactos."
        textoConfirmar="Apagar certificado"
        perigo
        carregando={apagandoCert}
        aoConfirmar={apagarCertificado}
        aoFechar={() => setConfirmarApagarCert(false)}
      />
    </div>
  );
}
