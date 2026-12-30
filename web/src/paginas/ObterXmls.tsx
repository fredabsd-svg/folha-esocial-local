import { useEffect, useMemo, useRef, useState } from 'react';
import { api, qs } from '../api';
import { erroPeriodoPortal, limiteEntrega, ultimasEntregas } from '../../../server/src/compartilhado/periodo-portal';
import './Portal.css';
import {
  Aviso,
  Campo,
  Carregando,
  CartaoKpi,
  Dropzone,
  Erro,
  Etiqueta,
  Modal,
  ModalConfirmacao,
  SemEmpresa,
  Skeleton,
  Tabs,
  Vazio,
} from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { bytes, competencia as fmtComp, cpf as fmtCpf, data, dataHora, documentoEmpresa } from '../formato';
import { GraficoBarrasHorizontais } from '../graficos';
import {
  IconeAlerta,
  IconeChave,
  IconeCheck,
  IconeEscudo,
  IconeLixeira,
  IconeNuvemDownload,
  IconeRadar,
  IconeSeta,
  IconeSincronizar,
  IconeSparkles,
} from '../icones';

type AbaObter = 'a1' | 'monitor' | 'portal';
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

interface ConsultaWeb {
  id: string; solicitacaoId: number; empresa: string; inicio: string; fim: string;
  ativo: boolean; fase: string; mensagem: string; importacaoId?: number;
}
interface Portal {
  urlLogin: string;
  urlDocumentacao: string;
  orientacoes: { fonte: string; itens: string[] };
}
interface Solicitacao {
  id: number;
  importacao_id: number | null;
  emp_chave: string;
  documento_confirmado: string;
  perfil: string;
  tipo_solicitacao: string;
  periodo_inicio: string | null;
  periodo_fim: string | null;
  cpf_trabalhador: string | null;
  status: string;
  observacao: string | null;
  confirmado_em: string;
  atualizado_em: string;
}
interface Pasta {
  config: { caminho?: string; ativo: boolean; autoImportar: boolean; ativadoEm?: string };
  arquivos: Array<{ nome: string; tamanho: number; modificadoEm: string; jaImportado: boolean; importacaoId?: number }>;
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

const PERFIS = [
  'Titular (o próprio empregador)',
  'Responsável legal da empresa',
  'Procurador (verificar se a procuração permite o Download)',
];
const TIPOS = [
  'Todos os eventos entregues no período',
  'Eventos de um trabalhador',
  'Eventos enviados pela aplicação web',
  'Tabela de estabelecimentos/obras/unidades',
  'Tabela de rubricas',
  'Tabela de lotações tributárias',
  'Tabela de processos',
];
const STATUS: Record<string, string> = {
  aguardando_portal: 'Aguardando pedido no portal',
  a_confirmar: 'Envio a confirmar',
  solicitado: 'Pedido feito no portal',
  disponivel: 'Disponível para baixar',
  baixado: 'Baixado',
  importado: 'Importado',
  expirado: 'Expirado no portal',
  cancelado: 'Cancelado',
};

function normalizarAba(raw?: string): AbaObter {
  if (raw === 'a1' || raw === 'monitor' || raw === 'portal') return raw;
  return 'portal';
}

function mapearPerfilSalvo(perfilSalvo?: string | null): string {
  if (!perfilSalvo) return '';
  const norm = perfilSalvo.trim().toLowerCase();
  const direto = PERFIS.find((p) => p.toLowerCase() === norm || p.toLowerCase().startsWith(norm));
  if (direto) return direto;
  if (norm.includes('titular')) return PERFIS[0];
  if (norm.includes('respons')) return PERFIS[1];
  if (norm.includes('procurador')) return PERFIS[2];
  return '';
}

function mesAtualOffset(offsetMeses: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + offsetMeses);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatarUltimoFechamento(v?: string | null): string {
  if (!v) return 'Nenhum';
  if (/^\d{4}(-\d{2})?$/.test(v)) return fmtComp(v);
  return dataHora(v);
}

export function ObterXmls({ abaInicial }: { abaInicial?: string }) {
  const [aba, setAba] = useState<AbaObter>(() => normalizarAba(abaInicial));

  useEffect(() => {
    if (abaInicial) setAba(normalizarAba(abaInicial));
  }, [abaInicial]);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Obter XMLs & Sincronização eSocial</h1>
          <p>
            Entre pelo Gov.br para buscar os XMLs do período ou use a conexão com certificado A1.
          </p>
        </div>
      </div>

      <Tabs<AbaObter>
        ativa={aba}
        aoMudar={setAba}
        abas={[
          { id: 'portal', rotulo: 'Gov.br e downloads', icone: <IconeNuvemDownload size={15} /> },
          { id: 'a1', rotulo: 'Conexão Direta A1', icone: <IconeChave size={15} /> },
          { id: 'monitor', rotulo: 'Monitor "O que subiu"', icone: <IconeRadar size={15} /> },
        ]}
      />

      {aba === 'a1' && <AbaConexaoDiretaA1 />}
      {aba === 'monitor' && <AbaMonitorEnvios />}
      {aba === 'portal' && <AbaPortalAssistido />}
    </>
  );
}

// =================================================================== ABA 1: CONEXÃO DIRETA A1
function AbaConexaoDiretaA1() {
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
        notificar(`Sincronização concluída: ${r.novosImportados} evento(s) novo(s) importado(s).`);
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
          <div className="linha" style={{ gap: 10 }}>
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
              <Etiqueta classe="alerta">Vence em {cert.diasRestantes} dia(s)</Etiqueta>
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
            <span>Central de Automação</span>
          </button>
        </div>

        {/* Medidor QuotaGuard A1 + Calendar Guard */}
        {cota && (
          <div className="medidor-box">
            <div className="medidor-topo">
              <div className="linha" style={{ gap: 8 }}>
                <strong>Cota Diária Oficial (QuotaGuard A1 · {cota.dataBrt})</strong>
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
            <div className="medidor-trilha" aria-hidden="true">
              <div
                className={`medidor-barra ${
                  cota.restantes <= 0
                    ? 'erro'
                    : cota.usadas / Math.max(1, cota.limiteDefensivo) >= 0.75
                      ? 'alerta'
                      : 'ok'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((cota.usadas / Math.max(1, cota.limiteDefensivo)) * 100))}%`,
                }}
              />
            </div>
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
          Consultas maiores são fatiadas automaticamente em janelas de até 30 dias para respeitar o limite do Webservice do eSocial. Quando o Certificado A1 pertencer ao escritório contábil, é obrigatório possuir <strong>Procuração Eletrônica vigente no e-CAC</strong> autorizando o eSocial para a empresa selecionada.
        </Aviso>

        <div className="grade grade-2">
          <Campo rotulo="Empresa alvo" id="sync-emp" ajuda="Cadastre novas empresas em Cadastros › Empresas.">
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
                  <div className="linha" style={{ justifyContent: 'space-between', width: '100%' }}>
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
            ajuda={`${recibosLista.length} recibo(s) identificado(s)${recibosLista.length > 50 ? ' — limite máximo de 50 por chamada!' : ' · 1 por linha ou separados por vírgula.'}`}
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
                ? `${cpfsExtrasLista.length} CPF(s) extra(s) válido(s) será(ão) incluído(s) na sincronização.`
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
            <div className="linha" style={{ gap: 8 }}>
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
                    <div className="linha" style={{ gap: 8 }}>
                      <strong>{et.etapa}</strong>
                      <Etiqueta classe={cls}>{et.status}</Etiqueta>
                    </div>
                    <span className="pequeno suave">{et.detalhe}</span>
                    <span className="num" style={{ fontWeight: 600 }}>
                      {et.quantidade.toLocaleString('pt-BR')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {!!resultadoSync.erros?.length && (
            <Aviso tipo="erro" titulo={`${resultadoSync.erros.length} ocorrência(s) durante a sincronização`}>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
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

// =================================================================== ABA 2: MONITOR "O QUE SUBIU"
function AbaMonitorEnvios() {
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
      <div className="cartao linha" style={{ justifyContent: 'space-between' }}>
        <div className="linha" style={{ gap: 10 }}>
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
              detalhe={dados.totais.semRecibo > 0 ? `${dados.totais.semRecibo} evento(s) sem recibo` : 'Todos com recibo'}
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
              detalhe={`${dados.totais.fechamentos} fechamento(s) nos últimos ${dados.dias} dias`}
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
              <div className="linha" style={{ gap: 8 }}>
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
                  style={{ minWidth: 230 }}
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
                          <div className="linha" style={{ gap: 8 }}>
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

const passosPortal = [
  { nome: 'Acesso', fases: ['abrindo', 'login', 'perfil'] },
  { nome: 'Pedido', fases: ['consulta', 'solicitando', 'aguardando'] },
  { nome: 'Download', fases: ['baixando'] },
  { nome: 'Conferência', fases: ['validando'] },
  { nome: 'Importação', fases: ['importando', 'concluido'] },
];

function AndamentoPortal({ fase }: { fase: string }) {
  const etapa = passosPortal.findIndex(p => p.fases.includes(fase));
  return <ol className="andamento-portal" aria-label="Etapas da busca">
    {passosPortal.map((p, i) => <li key={p.nome} className={i < etapa ? 'feito' : ''}
      aria-current={i === etapa ? 'step' : undefined}>
      <span aria-hidden>{i < etapa ? <IconeCheck size={14} /> : i + 1}</span>{p.nome}
    </li>)}
  </ol>;
}

// =================================================================== ABA 3: PORTAL WEB & PASTA MONITORADA
function AbaPortalAssistido() {
  const { empresas, empresa: emp, setEmpresa, notificar, dadosAlterados } = useApp();
  const portal = useCarregar(() => api.get<Portal>('/api/portal'), []);
  const sols = useCarregar(() => emp ? api.get<Solicitacao[]>('/api/solicitacoes'+qs({ empresa: emp })) : Promise.resolve([]), [emp]);
  const historico = (sols.dados ?? []).filter(s => s.emp_chave === emp);
  const [retomada, setRetomada] = useState<number | null>(null);
  const [iniciando, setIniciando] = useState(false);
  const [parando, setParando] = useState(false);
  const [somenteConsulta, setSomenteConsulta] = useState(false);
  const progresso = useCarregar(() => api.get<{ consulta: ConsultaWeb | null }>('/api/portal/automatico'), []);
  const execucao = progresso.dados?.consulta;
  const ocupado = !!execucao?.ativo;
  const atual = execucao?.empresa === emp ? execucao : null;
  const ultima = historico.find(s => s.id === atual?.solicitacaoId);
  const painel = useRef<HTMLElement>(null);
  const anterior = useRef<string | null>(null);
  useEffect(() => {
    if (execucao?.ativo) {
      anterior.current = execucao.id;
      const t = window.setTimeout(progresso.recarregar, progresso.erro ? 5000 : 2000);
      return () => window.clearTimeout(t);
    }
    if (execucao && anterior.current === execucao.id) {
      anterior.current = null;
      sols.recarregar();
      if (execucao.importacaoId) dadosAlterados();
      if (execucao.empresa === emp) notificar(execucao.mensagem,
        execucao.fase === 'erro' ? 'erro' : execucao.fase === 'interrompido' ? 'info' : 'sucesso');
    }
  }, [execucao, progresso.erro, emp]);
  const parar = async () => {
    if (!atual?.ativo || parando) return;
    setParando(true);
    try {
      await api.del('/api/portal/automatico/' + atual.id);
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      progresso.recarregar();
      setParando(false);
    }
  };
  const [perfil, setPerfil] = useState('');
  const [tipo, setTipo] = useState(TIPOS[0]);
  const [ini, setIni] = useState('');
  const [fim, setFim] = useState('');
  const [cpfTrab, setCpfTrab] = useState('');
  const [docDigitado, setDocDigitado] = useState('');
  const [confirmado, setConfirmado] = useState(false);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState<number | null>(null);
  const [importarPara, setImportarPara] = useState<number | null>(null);
  const [importando, setImportando] = useState(false);
  const [removerSol, setRemoverSol] = useState<Solicitacao | null>(null);
  const [removendo, setRemovendo] = useState(false);
  const arquivoRef = useRef<HTMLInputElement>(null);

  const empresa = empresas.find(e => e.chave === emp);
  const novaConsulta = () => {
    setRetomada(null);
    setSomenteConsulta(false);
    setDocDigitado('');
    setConfirmado(false);
    setErro('');
    setPerfil(mapearPerfilSalvo(empresa?.perfil_acesso));
  };

  useEffect(() => {
    novaConsulta();
    setCpfTrab('');
    setAberto(null);
    setImportarPara(null);
    setRemoverSol(null);
  }, [emp, empresa?.documento_completo, empresa?.perfil_acesso]);

  const podeRetomar = (s: Solicitacao) => s.emp_chave === emp && s.tipo_solicitacao === TIPOS[0] &&
    !!s.periodo_inicio && !!s.periodo_fim && !['importado', 'cancelado', 'expirado'].includes(s.status);
  const retomar = (s: Solicitacao) => {
    if (!podeRetomar(s) || ocupado) return;
    novaConsulta();
    setRetomada(s.id);
    setIni(s.periodo_inicio!);
    setFim(s.periodo_fim!);
    setPerfil(mapearPerfilSalvo(s.perfil) || mapearPerfilSalvo(empresa?.perfil_acesso));
    setTipo(TIPOS[0]);
    setSomenteConsulta(true);
    window.requestAnimationFrame(() => document.getElementById('obt-doc')?.focus());
  };
  const periodoInvalido = tipo === TIPOS[0] && ini && fim ? erroPeriodoPortal(ini, fim) : '';
  const intervalo = (dias: number) => {
    const periodo = ultimasEntregas(dias);
    setIni(periodo.inicio);
    setFim(periodo.fim);
    setErro('');
    setConfirmado(false);
  };

  const docEsperado = empresa?.documento_completo ?? empresa?.nr_insc ?? '';
  const docConfere = !!docEsperado && docDigitado.replace(/[^0-9A-Za-z]/g, '').toUpperCase() === docEsperado.toUpperCase();
  const podeIniciar = !!empresa && !!perfil && docConfere && confirmado && (tipo !== TIPOS[1] || cpfTrab.replace(/\D/g, '').length === 11);

  const pendente = !retomada && tipo === TIPOS[0] && historico.find(s =>
    s.periodo_inicio === ini && s.periodo_fim === fim && s.documento_confirmado === docEsperado &&
    ['a_confirmar', 'solicitado', 'disponivel'].includes(s.status));
  const iniciar = async (automatico = false) => {
    setErro('');
    setIniciando(true);
    try {
      const r = await api.post<{ id: number; consulta?: ConsultaWeb }>('/api/solicitacoes', {
        automatico,
        somenteConsulta: !!retomada || somenteConsulta,
        retomarId: automatico ? retomada ?? undefined : undefined,
        empresa: emp,
        documentoConfirmado: docDigitado,
        confirmado,
        perfil,
        tipoSolicitacao: tipo,
        periodoInicio: ini || undefined,
        periodoFim: fim || undefined,
        cpfTrabalhador: cpfTrab || undefined,
      });
      if (r.consulta) {
        anterior.current = r.consulta.id;
        progresso.setDados({ consulta: r.consulta });
        novaConsulta();
        sols.recarregar();
        window.requestAnimationFrame(() => painel.current?.scrollIntoView({ block: 'start' }));
        return;
      }
      setAberto(r.id);
      sols.recarregar();
      window.open(portal.dados?.urlLogin, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setErro((e as Error).message);
      sols.recarregar();
      progresso.recarregar();
    } finally { setIniciando(false); }
  };

  const mudarStatus = async (id: number, status: string) => {
    try {
      await api.put(`/api/solicitacoes/${id}`, { status });
      if (retomada === id) novaConsulta();
      sols.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };

  const enviar = async (arquivos: FileList | File[] | null, solicitacaoId: number | null) => {
    const arr = arquivos ? Array.from(arquivos) : [];
    if (!arr.length) return;
    setImportando(true);
    const fd = new FormData();
    if (solicitacaoId) fd.append('solicitacaoId', String(solicitacaoId));
    for (const f of arr) fd.append('arquivos', f, f.name);
    try {
      const r = await api.enviar<Array<{ importacaoId: number; eventos: { encontrados: number; novos: number } }>>('/api/importacoes', fd);
      notificar(`${r.length} arquivo(s) importado(s): ${r.reduce((a, x) => a + x.eventos.novos, 0)} evento(s) novo(s).`);
      dadosAlterados();
      sols.recarregar();
      if (r.length === 1) window.location.hash = `#/importacoes/${r[0].importacaoId}`;
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setImportando(false);
    }
  };

  const confirmarRemocao = async () => {
    if (!removerSol) return;
    setRemovendo(true);
    try {
      await api.del(`/api/solicitacoes/${removerSol.id}`);
      notificar(`Solicitação nº ${removerSol.id} removida.`);
      if (retomada === removerSol.id) novaConsulta();
      setRemoverSol(null);
      sols.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setRemovendo(false);
    }
  };

  return (
    <div className="pilha">
      <section className="cartao pilha busca-portal" ref={painel} aria-live="polite" aria-label="Busca de XMLs">
        <div className="linha" style={{ flexWrap: 'wrap', gap: 10 }}>
          <IconeNuvemDownload size={22} />
          <h2>{atual?.ativo ? 'Consulta em andamento' : atual && ultima ? 'Última consulta' : 'Baixar e importar pelo Gov.br'}</h2>
        </div>
        {ocupado && !atual && execucao ? (
          <div className="linha" style={{ flexWrap: 'wrap' }}>
            <span>Há uma consulta em andamento em outra empresa.</span>
            <button className="botao pequeno" onClick={() => setEmpresa(execucao.empresa)}>Acompanhar na empresa de origem</button>
          </div>
        ) : atual && (atual.ativo || ultima) ? <>
          <div className="legenda">Pedido local nº {atual.solicitacaoId} · {empresa?.razao_social || documentoEmpresa(atual.empresa)} · {data(atual.inicio)} a {data(atual.fim)}</div>
          {atual.ativo && <AndamentoPortal fase={atual.fase} />}
          <div className={`aviso ${atual.fase === 'erro' ? 'alerta' : atual.fase === 'concluido' ? 'sucesso' : 'info'}`}>
            {atual.mensagem}
          </div>
          <div className="linha" style={{ flexWrap: 'wrap', gap: 8 }}>
            {atual.ativo && <button className="botao" disabled={parando || atual.fase === 'importando'} onClick={parar}>
              {parando ? 'Interrompendo…' : 'Interromper consulta local'}
            </button>}
            {atual.importacaoId && ultima?.importacao_id === atual.importacaoId &&
              <a className="botao primario" href={`#/importacoes/${atual.importacaoId}`}>Ver importação</a>}
            {!atual.ativo && !atual.importacaoId && ultima && podeRetomar(ultima) && !retomada &&
              <button className="botao" onClick={() => retomar(ultima)}>Retomar sem enviar novo pedido</button>}
          </div>
        </> : <p>Selecione a empresa e as datas de entrega. Faça login pelo Gov.br e confira o perfil no Web Geral. O sistema procura o pedido, aguarda o ZIP e importa os XMLs.</p>}
        {progresso.erro && <div className="pilha"><Erro texto={progresso.erro} />
          <button className="botao pequeno" onClick={progresso.recarregar}>Atualizar andamento</button>
        </div>}
        {(!atual || atual.ativo) && <span className="legenda">Use Edge ou Chrome. Informe a senha e resolva o CAPTCHA apenas no portal oficial. Mantenha a janela aberta durante a busca.</span>}
      </section>

      <div className="grade grade-2">
        <section className="cartao">
          <h2>{retomada ? `Retomar pedido nº ${retomada}` : 'Empresa e período de entrega'}</h2>
          {retomada && <div className="aviso info" style={{ marginTop: 12 }}>
            <div className="pilha">
              Consulte o pedido original sem reenviá-lo. Confirme o documento para continuar.
              <button type="button" className="botao pequeno" onClick={novaConsulta}>Sair da retomada</button>
            </div>
          </div>}
          <div className="etapas" style={{ marginTop: 12 }}>
            <div className={`etapa ${empresa ? 'feita' : ''}`}>
              <span className="n">1</span>
              <div className="pilha">
                <Campo rotulo="Empresa ou pessoa a consultar" id="obt-emp" ajuda="Cadastre novas empresas em Cadastros › Empresas.">
                  <select
                    id="obt-emp"
                    value={emp}
                    disabled={!!retomada || iniciando}
                    onChange={e => setEmpresa(e.target.value)}
                  >
                    <option value="">Selecione…</option>
                    {empresas.map((e) => (
                      <option key={e.chave} value={e.chave}>
                        {e.razao_social ?? 'Sem razão social'} — {documentoEmpresa(e.chave, e.documento_completo)}
                      </option>
                    ))}
                  </select>
                </Campo>
                {empresa?.tp_insc === '1' && !empresa.documento_completo && (
                  <span className="legenda">
                    O cadastro contém apenas a raiz do CNPJ ({empresa.nr_insc}). Complete o documento em Empresas para habilitar a seleção automática do perfil.
                  </span>
                )}
              </div>
            </div>

            <div className={`etapa ${perfil ? 'feita' : ''}`}>
              <span className="n">2</span>
              <div className="pilha">
                <Campo
                  rotulo="Perfil com que você acessará o portal"
                  id="obt-perfil"
                  ajuda={empresa?.perfil_acesso ? `Pré-selecionado do cadastro da empresa (${empresa.perfil_acesso}).` : undefined}
                >
                  <select id="obt-perfil" value={perfil} onChange={(e) => setPerfil(e.target.value)}>
                    <option value="">Selecione…</option>
                    {PERFIS.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </Campo>
                {perfil.startsWith('Procurador') && (
                  <div className="aviso alerta">
                    <div>
                      Verifique se a procuração inclui o serviço eSocial Download e use o certificado se o portal exigir.
                    </div>
                  </div>
                )}
                <Campo rotulo="Tipo de pedido" id="obt-tipo">
                  <select id="obt-tipo" disabled={!!retomada} value={tipo} onChange={(e) => setTipo(e.target.value)}>
                    {TIPOS.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </Campo>
                <div className="grade grade-2">
                  <Campo rotulo="Data inicial" id="obt-ini">
                    <input id="obt-ini" type="date" disabled={!!retomada} max={tipo === TIPOS[0] ? limiteEntrega() : undefined} value={ini} onChange={(e) => setIni(e.target.value)} />
                  </Campo>
                  <Campo rotulo="Data final" id="obt-fim">
                    <input id="obt-fim" type="date" disabled={!!retomada} max={tipo === TIPOS[0] ? limiteEntrega() : undefined} value={fim} onChange={(e) => setFim(e.target.value)} />
                  </Campo>
                </div>
                {tipo === TIPOS[0] && !retomada && (
                  <div className="linha" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {[7, 30, 90].map(dias => <button key={dias} className="botao pequeno" type="button"
                      onClick={() => intervalo(dias)}>Últimos {dias} dias</button>)}
                  </div>
                )}
                {periodoInvalido && <Erro texto={periodoInvalido} />}
                {tipo === TIPOS[1] && (
                  <Campo rotulo="CPF do trabalhador" id="obt-cpf">
                    <input id="obt-cpf" type="text" inputMode="numeric" value={cpfTrab} onChange={(e) => setCpfTrab(e.target.value)} />
                  </Campo>
                )}
                <span className="legenda">
                  Use a data de entrega dos eventos, que pode ser diferente da competência. A busca automática aceita até 185 dias e inclui entregas até {data(limiteEntrega())}.
                </span>
              </div>
            </div>

            <div className={`etapa ${docConfere && confirmado ? 'feita' : ''}`}>
              <span className="n">3</span>
              <div className="pilha">
                {empresa ? (
                  <div className="aviso alerta">
                    <div>
                      Você vai consultar os dados de <strong style={{ display: 'inline' }}>{empresa.razao_social ?? 'empresa sem razão social cadastrada'}</strong>
                      {' — '}
                      <strong style={{ display: 'inline' }} className="num">
                        {documentoEmpresa(empresa.chave, empresa.documento_completo)}
                      </strong>
                      . Confira antes de continuar.
                    </div>
                  </div>
                ) : (
                  <p className="suave">Selecione a empresa para confirmar.</p>
                )}
                <Campo
                  rotulo={`Digite o ${empresa?.tp_insc === '2' ? 'CPF' : 'CNPJ'} para confirmar`}
                  id="obt-doc"
                  ajuda={empresa?.documento_completo || empresa?.tp_insc === '2' ? 'Número completo, com ou sem pontuação.' : 'Raiz do CNPJ (8 posições).'}
                >
                  <input
                    id="obt-doc"
                    type="text"
                    value={docDigitado}
                    onChange={(e) => setDocDigitado(e.target.value)}
                    disabled={!empresa}
                    aria-invalid={!!docDigitado && !docConfere}
                  />
                </Campo>
                {!!docDigitado && !docConfere && (
                  <span className="legenda" style={{ color: 'var(--cor-erro)' }}>
                    O número digitado não confere com o cadastro.
                  </span>
                )}
                <label className="checkbox">
                  <input type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} disabled={!empresa} />
                  <span>
                    Confirmo que este é o CPF/CNPJ correto e que tenho autorização (titularidade, representação legal ou procuração vigente) para consultar estes dados no eSocial.
                  </span>
                </label>
                {erro && <Erro texto={erro} />}
                {tipo === TIPOS[0] ? <>
                  <label className="checkbox">
                    <input type="checkbox" disabled={!!retomada} checked={somenteConsulta} onChange={e=>setSomenteConsulta(e.target.checked)} />
                    <span>Consultar apenas pedidos existentes</span>
                  </label>
                  {pendente && <button type="button" className="botao primario" disabled={ocupado} onClick={() => retomar(pendente)}>
                    Retomar pedido nº {pendente.id} deste período
                  </button>}
                  {!pendente && !somenteConsulta && <span className="legenda">Se não houver pedido para o intervalo, o sistema enviará uma solicitação de download ao eSocial.</span>}
                  {!pendente && <button type="button" className="botao primario" disabled={iniciando || ocupado || !podeIniciar || !ini || !fim || !!periodoInvalido || !progresso.dados || !!progresso.erro} onClick={()=>iniciar(true)}>
                    {iniciando ? 'Abrindo…' : somenteConsulta ? 'Entrar e consultar pedido' : 'Entrar com Gov.br e buscar XMLs'}
                  </button>}
                </> : <span className="legenda">Para esse filtro, use a consulta manual. A automação cobre todos os eventos por período.</span>}
                {!retomada && <button type="button" className="botao" disabled={iniciando || ocupado || !podeIniciar || !portal.dados} onClick={()=>iniciar()}>
                  Abrir portal para consulta manual
                </button>}
              </div>
            </div>
          </div>
        </section>

        <section className="cartao pilha">
          <h2>Importação manual ou por pasta</h2>
          <Dropzone
            onFiles={(files) => enviar(files, aberto)}
            accept=".zip,.xml"
            multiple
            carregando={importando}
            titulo={importando ? 'Importando arquivos…' : 'Arraste o ZIP/XML baixado aqui ou clique para escolher'}
            subtitulo={
              aberto
                ? `Será vinculado automaticamente à solicitação nº ${aberto}.`
                : 'Os arquivos originais são preservados cifrados sem alteração.'
            }
          />
          <input
            ref={arquivoRef}
            type="file"
            accept=".zip,.xml"
            multiple
            hidden
            onChange={(e) => {
              enviar(e.target.files, importarPara);
              e.target.value = '';
            }}
          />

          <hr style={{ margin: 'var(--e2) 0' }} />

          <details>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
              Orientações passo a passo no portal oficial do eSocial
            </summary>
            {portal.carregando ? (
              <Carregando />
            ) : portal.erro ? (
              <Erro texto={portal.erro} />
            ) : (
              <div className="pilha" style={{ marginTop: 12 }}>
                <ol className="pilha pequeno" style={{ paddingLeft: 20, margin: 0 }}>
                  <li>Faça login pelo Gov.br e selecione o perfil e o empregador conferidos ao lado.</li>
                  {portal.dados!.orientacoes.itens.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                  <li>Volte aqui e importe o ZIP baixado acima, ou ative a pasta monitorada abaixo.</li>
                </ol>
                <span className="legenda">
                  Fonte das orientações: {portal.dados!.orientacoes.fonte}.{' '}
                  <a href={portal.dados!.urlDocumentacao} target="_blank" rel="noopener noreferrer">
                    Documentação técnica oficial
                  </a>
                </span>
              </div>
            )}
          </details>
        </section>
      </div>

      <PastaMonitorada />

      <section className="cartao historico-portal">
        <div className="cartao-titulo">
          <h2>Solicitações desta empresa</h2>
          <span className="legenda">Acompanhe o que foi pedido no portal e o que já foi importado.</span>
        </div>
        {sols.carregando ? (
          <Carregando />
        ) : sols.erro ? (
          <Erro texto={sols.erro} />
        ) : !historico.length ? (
          <p className="suave">Nenhuma solicitação registrada.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th className="dir">Nº</th>
                  <th>Empresa</th>
                  <th>Tipo</th>
                  <th>Período</th>
                  <th>Perfil</th>
                  <th>Confirmado em</th>
                  <th>Situação</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {historico.map((s) => (
                  <tr key={s.id}>
                    <td data-rotulo="Pedido" className="dir num">{s.id}</td>
                    <td data-rotulo="Empresa">{empresas.find((e) => e.chave === s.emp_chave)?.razao_social ?? s.emp_chave}</td>
                    <td data-rotulo="Tipo">
                      {s.tipo_solicitacao}
                      {s.cpf_trabalhador ? ` (CPF ${s.cpf_trabalhador})` : ''}
                    </td>
                    <td data-rotulo="Entrega" className="num">{s.periodo_inicio ? `${data(s.periodo_inicio)} a ${data(s.periodo_fim)}` : '—'}</td>
                    <td data-rotulo="Perfil">{s.perfil}</td>
                    <td data-rotulo="Confirmação" className="num">{dataHora(s.confirmado_em)}</td>
                    <td data-rotulo="Situação">
                      <label className="sr-only" htmlFor={`st-${s.id}`}>Situação</label>
                      <select disabled={!!atual?.ativo && atual.solicitacaoId === s.id} id={`st-${s.id}`} value={s.status} onChange={(e) => mudarStatus(s.id, e.target.value)}>
                        {Object.entries(STATUS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td data-rotulo="Ações" className="linha">
                      {s.importacao_id && <a className="botao pequeno" href={`#/importacoes/${s.importacao_id}`}>Abrir importação</a>}
                      {podeRetomar(s) && <button type="button" className="botao pequeno" disabled={ocupado || iniciando}
                        onClick={() => retomar(s)}>Retomar</button>}
                      <button
                        type="button"
                        className="botao pequeno"
                        disabled={!!atual?.ativo && atual.solicitacaoId === s.id}
                        onClick={() => {
                          setImportarPara(s.id);
                          arquivoRef.current?.click();
                        }}
                      >
                        Importar arquivo
                      </button>
                      <button type="button" className="botao pequeno perigo" disabled={!!atual?.ativo && atual.solicitacaoId === s.id} onClick={() => setRemoverSol(s)}>
                        Remover
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {aberto && (
        <Modal titulo="Portal aberto em nova aba" aoFechar={() => setAberto(null)}>
          <p>
            A solicitação nº {aberto} foi registrada. Faça o login e o pedido no portal oficial. Quando o arquivo estiver disponível e baixado, importe-o nesta página.
          </p>
          <p className="suave">
            Se a nova aba não abriu (bloqueador de pop-up), use o link:{' '}
            <a href={portal.dados?.urlLogin} target="_blank" rel="noopener noreferrer">
              {portal.dados?.urlLogin}
            </a>
          </p>
          <div className="linha fim">
            <button type="button" className="botao primario" onClick={() => setAberto(null)}>
              Entendi
            </button>
          </div>
        </Modal>
      )}

      <ModalConfirmacao
        aberto={!!removerSol}
        titulo="Remover solicitação"
        mensagem={`Deseja remover o registro da solicitação nº ${removerSol?.id ?? ''} (${removerSol?.tipo_solicitacao ?? ''})? As importações já concluídas não serão afetadas.`}
        textoConfirmar="Remover"
        perigo
        carregando={removendo}
        aoConfirmar={confirmarRemocao}
        aoFechar={() => setRemoverSol(null)}
      />
    </div>
  );
}

function PastaMonitorada() {
  const { notificar, dadosAlterados } = useApp();
  const pasta = useCarregar(() => api.get<Pasta>('/api/pasta'), []);
  const [caminho, setCaminho] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    if (pasta.dados?.config.caminho) setCaminho(pasta.dados.config.caminho);
  }, [pasta.dados?.config.caminho]);
  useEffect(() => {
    if (!pasta.dados?.config.ativo) return;
    const t = window.setInterval(() => pasta.recarregar(), 10000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasta.dados?.config.ativo]);

  const salvar = async (c: Record<string, unknown>) => {
    try {
      await api.put('/api/pasta', c);
      pasta.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };
  const importar = async () => {
    setOcupado(true);
    try {
      const r = await api.post<unknown[]>('/api/pasta/importar', { arquivos: sel });
      notificar(`${r.length} arquivo(s) importado(s) da pasta.`);
      setSel([]);
      dadosAlterados();
      pasta.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const cfg = pasta.dados?.config;
  return (
    <section className="cartao">
      <div className="cartao-titulo">
        <h2>Pasta monitorada (opcional)</h2>
        {cfg?.ativo ? <Etiqueta classe="ok">Ativa</Etiqueta> : <Etiqueta classe="neutra">Inativa</Etiqueta>}
      </div>
      <p className="suave">
        Indique a pasta onde o navegador salva os downloads. O sistema lista os ZIP/XML encontrados para você importar. Os arquivos da pasta nunca são alterados, movidos ou apagados.
      </p>
      <div className="linha" style={{ alignItems: 'flex-end' }}>
        <div className="campo" style={{ flex: '1 1 320px' }}>
          <label htmlFor="pasta-caminho">Caminho da pasta</label>
          <input
            id="pasta-caminho"
            type="text"
            placeholder="Ex.: C:\Users\seu.usuario\Downloads"
            value={caminho}
            onChange={(e) => setCaminho(e.target.value)}
          />
        </div>
        <button type="button" className="botao" onClick={() => salvar({ caminho })} disabled={!caminho.trim()}>
          Salvar pasta
        </button>
        <button type="button" className="botao" onClick={() => salvar({ ativo: !cfg?.ativo })} disabled={!cfg?.caminho}>
          {cfg?.ativo ? 'Desativar' : 'Ativar'}
        </button>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={!!cfg?.autoImportar}
            onChange={(e) => salvar({ autoImportar: e.target.checked })}
            disabled={!cfg?.ativo}
          />
          <span>Importar automaticamente arquivos novos</span>
        </label>
      </div>
      {pasta.erro && <Erro texto={pasta.erro} />}
      {cfg?.caminho && (
        <div className="pilha" style={{ marginTop: 12 }}>
          {!pasta.dados?.arquivos.length ? (
            <p className="suave">Nenhum ZIP/XML na pasta.</p>
          ) : (
            <>
              <div className="tabela-rolagem" style={{ maxHeight: 300 }}>
                <table className="dados">
                  <thead>
                    <tr>
                      <th><span className="sr-only">Selecionar</span></th>
                      <th>Arquivo</th>
                      <th className="dir">Tamanho</th>
                      <th>Modificado</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pasta.dados.arquivos.map((a) => (
                      <tr key={a.nome}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${a.nome}`}
                            checked={sel.includes(a.nome)}
                            onChange={(e) => setSel(e.target.checked ? [...sel, a.nome] : sel.filter((x) => x !== a.nome))}
                          />
                        </td>
                        <td style={{ overflowWrap: 'anywhere' }}>{a.nome}</td>
                        <td className="dir num">{bytes(a.tamanho)}</td>
                        <td className="num">{dataHora(a.modificadoEm)}</td>
                        <td>
                          {a.jaImportado ? (
                            <a href={`#/importacoes/${a.importacaoId}`}>
                              <Etiqueta classe="ok">Já importado</Etiqueta>
                            </a>
                          ) : (
                            <Etiqueta classe="info">Novo</Etiqueta>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="linha fim">
                <button type="button" className="botao primario" disabled={!sel.length || ocupado} onClick={importar}>
                  {ocupado ? 'Importando…' : `Importar ${sel.length} selecionado(s)`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
