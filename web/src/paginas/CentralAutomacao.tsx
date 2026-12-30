import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, qs } from '../api';
import {
  Aviso,
  Campo,
  CartaoKpi,
  Dropzone,
  Erro,
  Etiqueta,
  ModalConfirmacao,
  SemEmpresa,
  Skeleton,
  Tabs,
  Vazio,
} from '../componentes';
import { useApp, useCarregar } from '../contexto';
import {
  bytes,
  competencia as fmtComp,
  cpf as fmtCpf,
  data,
  dataHora,
  documentoEmpresa,
  moeda,
} from '../formato';
import {
  IconeAjustes,
  IconeAlerta,
  IconeBaixar,
  IconeChave,
  IconeCheck,
  IconeCopiar,
  IconeEscudo,
  IconeFechar,
  IconeLixeira,
  IconeRadar,
  IconeRelatorio,
  IconeRobo,
  IconeSeta,
  IconeSincronizar,
  IconeSparkles,
} from '../icones';

type AbaAutomacao = 'empresa-nova' | 'radar' | 'guias' | 'conectores';

// ------------------------------------------------------------------ Tipos REST + SSE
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

interface ExtrairCpfsResp {
  cpfs: string[];
  nrRecibos: string[];
  cnpjsEncontrados: string[];
  resultados: Array<{
    arquivo?: string;
    formato?: string;
    cpfs?: number;
    recibos?: number;
    detalhe?: string;
  }>;
  avisos: string[];
}

interface ReguaBloco {
  inicio: string;
  fim: string;
  inicioBr: string;
  fimBr: string;
  competenciaRef: string;
  eventosNoBloco: number;
  coberto: boolean;
}

interface Regua35dResp {
  empresa: string;
  totalBlocos: number;
  cobertos: number;
  blocos: ReguaBloco[];
}

interface ProvaRealResp {
  empresa: string;
  competencia: string;
  status: string;
  temS5011: boolean;
  temS5012: boolean;
  temS5013: boolean;
  trabalhadoresConhecidos: number;
  inss: { consolidadoS5011: number | null; somaS5001: number | null; delta: number | null };
  fgts: { consolidadoS5013: number | null; somaS5003: number | null; delta: number | null };
  irrf: { consolidadoS5012: number | null; somaS5002: number | null; delta: number | null };
  diagnostico: string;
  acaoRecomendada: string;
}

interface ItemCodigoReceita {
  tpCR?: string;
  codigo?: string;
  descricao?: string;
  nome?: string;
  valor?: number;
  vrCR?: number;
  valorS5011?: number;
  valorS5012?: number;
}

interface DesligamentoMulta {
  cpf?: string;
  nome?: string;
  dataDesligamento?: string;
  dtDeslig?: string;
  motivo?: string;
  valorBase?: number;
  multaEstimada?: number;
}

interface PrazoLegalItem {
  obrigacao?: string;
  titulo?: string;
  tipo?: string;
  vencimento?: string;
  data?: string;
  prazo?: string;
  diasRestantes?: number | null;
  status?: string;
  detalhe?: string;
  descricao?: string;
}

interface EspelhoGuiasResp {
  empresa: string;
  competencia: string;
  prontidao: 'pronta' | 'atencao' | 'bloqueada';
  motivoProntidao: string;
  fechadaS1299: boolean;
  reabertaS1298: boolean;
  dctfweb: {
    disponivel: boolean;
    totalInssS5011: number | null;
    totalSeguradosS5011: number | null;
    totalPatronalS5011: number | null;
    totalTerceirosS5011: number | null;
    totalIrrfS5012: number | null;
    totalEsperadoDarf: number | null;
    somaS5001: number | null;
    somaInssCalc: number | null;
    somaS5002: number | null;
    somaIrrfRetido: number | null;
    itensInss: ItemCodigoReceita[];
    itensIrrf: ItemCodigoReceita[];
    vencimento: string | null;
  };
  fgtsDigital: {
    disponivel: boolean;
    totalS5013: number | null;
    baseS5013: number | null;
    somaS5003: number | null;
    somaFgtsCalc: number | null;
    desligamentosComMulta: DesligamentoMulta[] | number;
    vencimento: string | null;
  };
  prazos: PrazoLegalItem[];
  avisos: string[];
  avisoLegal: string;
}

interface RadarItem {
  id: number;
  emp_chave: string;
  empresa_nome?: string | null;
  tipo: string;
  severidade: string;
  titulo: string;
  detalhe: string;
  competencia?: string | null;
  cpf?: string | null;
  evento_id?: string | null;
  prazo_em?: string | null;
  rota_acao?: string | null;
  status: string;
  criado_em: string;
}

interface RadarFeedResp {
  totalNovos: number;
  criticos: number;
  prazos: number;
  itens: RadarItem[];
}

interface BriefingResp {
  dataRef: string;
  usouIa: boolean;
  geradoEm: string;
  resumoExecutivo: string;
  estatisticas: {
    empresas: number;
    alertasNovos: number;
    criticos: number;
    prazosProximos: number;
    folhasAbertas: number;
  };
  destaques: Array<string | { titulo?: string; detalhe?: string; severidade?: string; empresa?: string }>;
}

interface EtapaWorkflow {
  id: string;
  titulo: string;
  status: string;
  detalhe?: string;
}

interface ExecucaoWorkflow {
  id: string | number;
  status: string;
  progresso: number;
  criadoEm?: string;
  criado_em?: string;
  empresa?: string;
  etapas: EtapaWorkflow[];
  resultado?: {
    notaSaude?: number | null;
    nivelSaude?: string | null;
    ultimaCompetencia?: string | null;
    cpfsDescobertos?: number;
    recibosDescobertos?: number;
    provaReal?: ProvaRealResp | null;
    espelhoGuias?: EspelhoGuiasResp | null;
    kitRelatorioId?: number | null;
    kitNome?: string | null;
    mensagemCobranca?: string | null;
    resumoIa?: string | null;
  };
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

// ------------------------------------------------------------------ Utilitários locais
function normalizarAba(raw?: string): AbaAutomacao {
  const s = (raw ?? '').toLowerCase();
  if (s === 'radar' || s === 'briefing') return 'radar';
  if (s === 'guias' || s === 'espelho' || s === 'prova-real') return 'guias';
  if (s === 'conectores' || s === 'serpro' || s === 'watcher' || s === 'dataprev') return 'conectores';
  return 'empresa-nova';
}

async function patchJson<T>(url: string, corpo: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'X-Folha-Local': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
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
  return (await r.json()) as T;
}

async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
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

function classeEtapa(status: string): 'ok' | 'alerta' | 'erro' | 'info' | 'neutra' {
  const s = status.toLowerCase();
  if (s === 'concluida' || s === 'concluido' || s === 'ok') return 'ok';
  if (s === 'aviso' || s === 'alerta' || s === 'parcial') return 'alerta';
  if (s === 'erro' || s === 'falha') return 'erro';
  if (s === 'executando' || s === 'em_andamento') return 'info';
  return 'neutra';
}

function rotuloEtapa(status: string): string {
  const s = status.toLowerCase();
  if (s === 'concluida' || s === 'concluido') return 'Concluída';
  if (s === 'aviso') return 'Aviso';
  if (s === 'erro') return 'Erro';
  if (s === 'executando' || s === 'em_andamento') return 'Executando';
  if (s === 'pulada' || s === 'ignorada') return 'Ignorada';
  return 'Pendente';
}

function classeSeveridade(sev: string): 'erro' | 'alerta' | 'info' | 'neutra' {
  const s = sev.toLowerCase();
  if (s === 'critico' || s === 'crítico' || s === 'erro') return 'erro';
  if (s === 'prazo' || s === 'alerta') return 'alerta';
  if (s === 'alteracao' || s === 'alteração' || s === 'info') return 'info';
  return 'neutra';
}

function rotuloSeveridade(sev: string): string {
  const s = sev.toLowerCase();
  if (s === 'critico' || s === 'crítico') return 'Crítico';
  if (s === 'prazo') return 'Prazo';
  if (s === 'alteracao' || s === 'alteração') return 'Alteração';
  return 'Info';
}

function classeDelta(v: number | null): 'ok' | 'alerta' | 'erro' {
  if (v === null || Number.isNaN(v)) return 'alerta';
  if (Math.abs(v) <= 0.01) return 'ok';
  return 'erro';
}

function valorOuTraco(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? moeda(v) : '—';
}

// =================================================================== COMPONENTE PRINCIPAL
export function CentralAutomacao({ abaInicial }: { abaInicial?: string }) {
  const [aba, setAba] = useState<AbaAutomacao>(() => normalizarAba(abaInicial));
  const [contagemRadar, setContagemRadar] = useState<number>(0);
  const { versaoDados } = useApp();

  useEffect(() => {
    if (abaInicial) setAba(normalizarAba(abaInicial));
  }, [abaInicial]);

  const atualizarContagemRadar = useCallback(() => {
    api
      .get<RadarFeedResp>('/api/radar/feed?status=novo')
      .then((d) => setContagemRadar(d.totalNovos ?? 0))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    atualizarContagemRadar();
  }, [atualizarContagemRadar, versaoDados]);

  useEffect(() => {
    const onSse = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tipo?: string; dados?: { totalNovos?: number } }>).detail;
      if (detail?.tipo === 'radar_atualizado') {
        if (typeof detail.dados?.totalNovos === 'number') setContagemRadar(detail.dados.totalNovos);
        else atualizarContagemRadar();
      }
    };
    window.addEventListener('folha:sse', onSse);
    return () => window.removeEventListener('folha:sse', onSse);
  }, [atualizarContagemRadar]);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Central de Automação & Guias</h1>
          <p>
            Agente de assunção de empresa nova em 6 etapas, Radar proativo de prazos, Espelho de Guias DCTFWeb/FGTS com Prova Real Δ e conectores oficiais locais.
          </p>
        </div>
      </div>

      <Tabs<AbaAutomacao>
        ativa={aba}
        aoMudar={setAba}
        abas={[
          { id: 'empresa-nova', rotulo: 'Empresa Nova (6 Etapas)', icone: <IconeRobo size={15} /> },
          {
            id: 'radar',
            rotulo: 'Radar Proativo & Briefing',
            contagem: contagemRadar,
            icone: <IconeRadar size={15} />,
          },
          { id: 'guias', rotulo: 'Espelho de Guias & Prova Real Δ', icone: <IconeRelatorio size={15} /> },
          { id: 'conectores', rotulo: 'Conectores Oficiais', icone: <IconeAjustes size={15} /> },
        ]}
      />

      {aba === 'empresa-nova' && <AbaEmpresaNova aoIrGuias={() => setAba('guias')} />}
      {aba === 'radar' && <AbaRadarBriefing aoAtualizarContagem={setContagemRadar} />}
      {aba === 'guias' && <AbaEspelhoGuias />}
      {aba === 'conectores' && <AbaConectores />}
    </>
  );
}

// =================================================================== ABA 1: EMPRESA NOVA + RÉGUA 35D
function AbaEmpresaNova({ aoIrGuias }: { aoIrGuias: () => void }) {
  const { empresas, empresa, notificar, dadosAlterados, recarregarEmpresas, versaoDados } = useApp();

  const [arquivos, setArquivos] = useState<File[]>([]);
  const [empAlvo, setEmpAlvo] = useState(empresa);
  const [razaoSocial, setRazaoSocial] = useState('');
  const [documento, setDocumento] = useState('');
  const [cpfsManuais, setCpfsManuais] = useState('');
  const [sincronizarA1, setSincronizarA1] = useState(false);
  const [ambiente, setAmbiente] = useState<'producao' | 'restrita'>('producao');
  const [gerarResumoIa, setGerarResumoIa] = useState(false);

  const [extraindo, setExtraindo] = useState(false);
  const [extracao, setExtracao] = useState<ExtrairCpfsResp | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erroExec, setErroExec] = useState('');
  const [execucaoAtual, setExecucaoAtual] = useState<ExecucaoWorkflow | null>(null);
  const [copiadoMsg, setCopiadoMsg] = useState(false);
  const [baixandoKit, setBaixandoKit] = useState(false);

  // Régua 35 dias
  const [mesesRegua, setMesesRegua] = useState<number>(12);
  const [blocoCopiado, setBlocoCopiado] = useState<string>('');

  useEffect(() => {
    setEmpAlvo((atual) => atual || empresa);
  }, [empresa]);

  // Escuta progresso SSE do workflow em tempo real
  useEffect(() => {
    const onProgresso = (ev: Event) => {
      const detail = (ev as CustomEvent<ExecucaoWorkflow>).detail;
      if (detail && detail.etapas) {
        setExecucaoAtual((anterior) => {
          if (!anterior || String(anterior.id) === String(detail.id)) return detail;
          return detail;
        });
      }
    };
    window.addEventListener('folha:workflow_progresso', onProgresso);
    return () => window.removeEventListener('folha:workflow_progresso', onProgresso);
  }, []);

  const execucoesReq = useCarregar(
    () => api.get<ExecucaoWorkflow[]>(`/api/automacao/execucoes${qs({ empresa: empAlvo || empresa })}`),
    [empAlvo, empresa, versaoDados],
  );

  const reguaReq = useCarregar(
    () =>
      empAlvo || empresa
        ? api.get<Regua35dResp>(`/api/automacao/regua-35d${qs({ empresa: empAlvo || empresa, meses: mesesRegua })}`)
        : Promise.resolve(null),
    [empAlvo, empresa, mesesRegua, versaoDados],
  );

  const adicionarArquivos = (files: FileList | File[]) => {
    const novos = Array.from(files);
    if (!novos.length) return;
    setArquivos((prev) => {
      const chaves = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const filtrados = novos.filter((f) => !chaves.has(`${f.name}:${f.size}`));
      return [...prev, ...filtrados];
    });
    setErroExec('');
  };

  const removerArquivo = (idx: number) => {
    setArquivos((prev) => prev.filter((_, i) => i !== idx));
  };

  const preExtrairCpfs = async () => {
    if (!arquivos.length) return;
    setExtraindo(true);
    setErroExec('');
    try {
      const fd = new FormData();
      for (const f of arquivos) fd.append('arquivos', f, f.name);
      const r = await api.enviar<ExtrairCpfsResp>('/api/automacao/extrair-cpfs', fd);
      setExtracao(r);
      notificar(
        `Pré-extração concluída: ${r.cpfs.length} CPF(s), ${r.nrRecibos.length} recibo(s) e ${r.cnpjsEncontrados.length} CNPJ(s).`,
      );
    } catch (e) {
      setErroExec((e as Error).message);
    } finally {
      setExtraindo(false);
    }
  };

  const executarAgente = async () => {
    setErroExec('');
    if (!arquivos.length && !empAlvo && !cpfsManuais.trim() && !sincronizarA1) {
      setErroExec('Envie ao menos um arquivo, informe CPFs extras ou selecione uma empresa para rodar o agente.');
      return;
    }
    setExecutando(true);
    try {
      const fd = new FormData();
      for (const f of arquivos) fd.append('arquivos', f, f.name);
      if (empAlvo) fd.append('empresa', empAlvo);
      if (razaoSocial.trim()) fd.append('razaoSocial', razaoSocial.trim());
      if (documento.trim()) fd.append('documento', documento.trim());
      if (cpfsManuais.trim()) fd.append('cpfsManuais', cpfsManuais.trim());
      fd.append('sincronizarA1', String(sincronizarA1));
      fd.append('ambiente', ambiente);
      fd.append('gerarResumoIa', String(gerarResumoIa));

      const r = await fetch('/api/automacao/assuncao', {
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
          /* sem JSON */
        }
        throw new Error(msg);
      }
      const wf = (await r.json()) as ExecucaoWorkflow;
      setExecucaoAtual(wf);
      dadosAlterados();
      await recarregarEmpresas().catch(() => undefined);
      execucoesReq.recarregar();
      reguaReq.recarregar();
      notificar('Agente de Assunção (6 Etapas) concluído com sucesso.');
    } catch (e) {
      const msg = (e as Error).message;
      setErroExec(msg);
      notificar(msg, 'erro');
    } finally {
      setExecutando(false);
    }
  };

  const baixarKit = async () => {
    const res = execucaoAtual?.resultado;
    if (!res?.kitRelatorioId) return;
    setBaixandoKit(true);
    try {
      await api.baixarGet(
        `/api/relatorios/historico/${res.kitRelatorioId}/arquivo`,
        res.kitNome || `kit-competencia-${res.ultimaCompetencia ?? 'atual'}.zip`,
      );
      notificar('Download do Kit ZIP iniciado.');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setBaixandoKit(false);
    }
  };

  const copiarMensagem = async () => {
    const msg = execucaoAtual?.resultado?.mensagemCobranca;
    if (!msg) return;
    if (await copiarTexto(msg)) {
      setCopiadoMsg(true);
      notificar('Mensagem de cobrança copiada para a área de transferência.');
      window.setTimeout(() => setCopiadoMsg(false), 2500);
    }
  };

  const copiarBloco = async (b: ReguaBloco) => {
    const texto = `${b.inicioBr} a ${b.fimBr}`;
    if (await copiarTexto(texto)) {
      setBlocoCopiado(b.inicio);
      notificar(`Datas copiadas: ${texto}`);
      window.setTimeout(() => setBlocoCopiado(''), 2200);
    }
  };

  const res = execucaoAtual?.resultado;

  return (
    <div className="pilha">
      {/* Card principal: Recebi uma Empresa Nova */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div className="linha" style={{ gap: 10 }}>
            <span className="kpi-icone primario">
              <IconeRobo size={18} />
            </span>
            <div>
              <h2>Recebi uma Empresa Nova — Agente de Assunção (6 Etapas)</h2>
              <span className="legenda">
                Ingestão universal, descoberta automática de CPFs/recibos, sincronização opcional A1, Prova Real Δ, Espelho de Guias e Kit ZIP em um fluxo único.
              </span>
            </div>
          </div>
          {arquivos.length > 0 && (
            <Etiqueta classe="info">{arquivos.length} arquivo(s) na fila</Etiqueta>
          )}
        </div>

        <Dropzone
          onFiles={adicionarArquivos}
          accept=".zip,.xml,.csv,.txt,.dec,.rem,.ret,.xls,.xlsx,.pdf"
          multiple
          carregando={executando}
          titulo="Solte aqui qualquer arquivo: ZIP eSocial, CSV FGTS Digital, DIRF.dec, CNAB 240, AFD ponto, Excel, PDF folha ou XML SST S-2220"
          subtitulo="Múltiplos arquivos e formatos misturados são aceitos. Tudo é processado 100% localmente."
        />

        {arquivos.length > 0 && (
          <div className="pilha" style={{ gap: 8 }}>
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <strong className="pequeno">
                Arquivos selecionados ({arquivos.length} · {bytes(arquivos.reduce((s, f) => s + f.size, 0))})
              </strong>
              <div className="linha" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="botao pequeno"
                  disabled={extraindo || executando}
                  onClick={preExtrairCpfs}
                >
                  {extraindo ? 'Extraindo CPFs…' : 'Pré-extrair CPFs & Recibos'}
                </button>
                <button
                  type="button"
                  className="botao pequeno"
                  disabled={executando}
                  onClick={() => {
                    setArquivos([]);
                    setExtracao(null);
                  }}
                >
                  Limpar lista
                </button>
              </div>
            </div>
            <div className="arquivos-pill-lista">
              {arquivos.map((f, idx) => (
                <span key={`${f.name}-${f.size}-${idx}`} className="arquivo-pill">
                  <span className="arquivo-pill-nome">{f.name}</span>
                  <span className="legenda num">{bytes(f.size)}</span>
                  <button
                    type="button"
                    className="arquivo-pill-rm"
                    aria-label={`Remover ${f.name}`}
                    disabled={executando}
                    onClick={() => removerArquivo(idx)}
                  >
                    <IconeFechar size={12} />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {extracao && (
          <Aviso tipo="info" titulo="Pré-extração universal concluída">
            <div className="linha" style={{ gap: 14, flexWrap: 'wrap', marginTop: 4 }}>
              <span className="num">
                <strong>{extracao.cpfs.length}</strong> CPF(s) encontrado(s)
              </span>
              <span className="num">
                <strong>{extracao.nrRecibos.length}</strong> recibo(s) eSocial
              </span>
              <span className="num">
                <strong>{extracao.cnpjsEncontrados.length}</strong> CNPJ(s)
              </span>
            </div>
            {extracao.avisos?.length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {extracao.avisos.map((av, i) => (
                  <li key={i}>{av}</li>
                ))}
              </ul>
            )}
          </Aviso>
        )}

        <div className="grade grade-3">
          <Campo
            rotulo="Empresa existente (opcional)"
            id="assuncao-emp"
            ajuda="Deixe em branco para detectar/criar automaticamente pelos arquivos."
          >
            <select id="assuncao-emp" value={empAlvo} onChange={(e) => setEmpAlvo(e.target.value)}>
              <option value="">Detectar automaticamente dos arquivos</option>
              {empresas.map((e) => (
                <option key={e.chave} value={e.chave}>
                  {e.razao_social ?? 'Sem razão social'} — {documentoEmpresa(e.chave, e.documento_completo)}
                </option>
              ))}
            </select>
          </Campo>

          <Campo rotulo="Razão social (se empresa nova)" id="assuncao-razao">
            <input
              id="assuncao-razao"
              type="text"
              placeholder="Ex.: Indústria Exemplo Ltda"
              value={razaoSocial}
              onChange={(e) => setRazaoSocial(e.target.value)}
            />
          </Campo>

          <Campo rotulo="CNPJ / CPF (opcional)" id="assuncao-doc">
            <input
              id="assuncao-doc"
              type="text"
              inputMode="numeric"
              placeholder="00.000.000/0001-00"
              value={documento}
              onChange={(e) => setDocumento(e.target.value)}
            />
          </Campo>
        </div>

        <Campo
          rotulo="CPFs extras (opcional — 1 por linha ou separados por vírgula)"
          id="assuncao-cpfs"
          ajuda="Útil para injetar sócios, autônomos ou demitidos que não constam nos relatórios recebidos."
        >
          <textarea
            id="assuncao-cpfs"
            rows={2}
            placeholder="000.000.000-00, 111.111.111-11"
            value={cpfsManuais}
            onChange={(e) => setCpfsManuais(e.target.value)}
          />
        </Campo>

        <div className="automacao-opcoes">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={sincronizarA1}
              onChange={(e) => setSincronizarA1(e.target.checked)}
            />
            <span>Sincronizar via A1 (dentro da cota diária QuotaGuard)</span>
          </label>

          {sincronizarA1 && (
            <select
              aria-label="Ambiente eSocial"
              value={ambiente}
              onChange={(e) => setAmbiente(e.target.value as 'producao' | 'restrita')}
            >
              <option value="producao">Produção (oficial)</option>
              <option value="restrita">Produção Restrita</option>
            </select>
          )}

          <label className="checkbox">
            <input
              type="checkbox"
              checked={gerarResumoIa}
              onChange={(e) => setGerarResumoIa(e.target.checked)}
            />
            <span>Gerar síntese executiva com IA</span>
          </label>
        </div>

        {erroExec && <Erro texto={erroExec} />}

        <div className="linha fim">
          <button
            type="button"
            className="botao primario"
            disabled={executando}
            onClick={executarAgente}
          >
            <IconeRobo size={16} />
            <span>
              {executando ? 'Executando Agente de Assunção (6 Etapas)…' : 'Executar Agente de Assunção (6 Etapas)'}
            </span>
          </button>
        </div>
      </section>

      {/* Painel de Resultado do Agente */}
      {execucaoAtual && (
        <section className="cartao pilha">
          <div className="cartao-titulo">
            <div className="linha" style={{ gap: 10 }}>
              <h2>Resultado do Agente de Assunção</h2>
              <Etiqueta classe={classeEtapa(execucaoAtual.status)}>
                {rotuloEtapa(execucaoAtual.status)} · {Math.round(execucaoAtual.progresso ?? 0)}%
              </Etiqueta>
            </div>
            <div className="barra-acoes">
              {res?.kitRelatorioId && (
                <button
                  type="button"
                  className="botao primario pequeno"
                  disabled={baixandoKit}
                  onClick={baixarKit}
                >
                  <IconeBaixar size={14} />
                  <span>{baixandoKit ? 'Baixando Kit…' : 'Baixar Kit ZIP da Última Competência'}</span>
                </button>
              )}
              <button type="button" className="botao pequeno" onClick={aoIrGuias}>
                <span>Abrir Espelho de Guias & Prova Real Δ</span>
                <IconeSeta size={13} />
              </button>
            </div>
          </div>

          {/* Barra de progresso */}
          <div
            className="progresso-barra"
            role="progressbar"
            aria-valuenow={Math.round(execucaoAtual.progresso ?? 0)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progresso do Agente de Assunção"
          >
            <div
              className={`progresso-fill ${classeEtapa(execucaoAtual.status)}`}
              style={{ width: `${Math.min(100, Math.max(0, execucaoAtual.progresso ?? 0))}%` }}
            />
          </div>

          {/* Stepper visual das 6 etapas */}
          <ol className="stepper-6">
            {execucaoAtual.etapas.map((et, i) => {
              const cls = classeEtapa(et.status);
              return (
                <li key={et.id || i} className={`stepper-etapa ${cls}`}>
                  <div className="stepper-topo">
                    <span className={`stepper-num ${cls}`} aria-hidden="true">
                      {cls === 'ok' ? <IconeCheck size={13} /> : i + 1}
                    </span>
                    <strong className="stepper-titulo">{et.titulo}</strong>
                    <Etiqueta classe={cls}>{rotuloEtapa(et.status)}</Etiqueta>
                  </div>
                  {et.detalhe && <p className="stepper-detalhe">{et.detalhe}</p>}
                </li>
              );
            })}
          </ol>

          {/* KPIs */}
          {res && (
            <div className="grade grade-4">
              <CartaoKpi
                titulo="Nota de Saúde"
                valor={res.notaSaude !== undefined && res.notaSaude !== null ? `${res.notaSaude}/100` : '—'}
                detalhe={res.nivelSaude ? `Nível: ${res.nivelSaude}` : 'Diagnóstico estrutural'}
                destaque={
                  (res.notaSaude ?? 0) >= 80
                    ? 'sucesso'
                    : (res.notaSaude ?? 0) >= 50
                      ? 'alerta'
                      : 'erro'
                }
                icone={<IconeEscudo size={17} />}
              />
              <CartaoKpi
                titulo="Última Competência"
                valor={res.ultimaCompetencia ? fmtComp(res.ultimaCompetencia) : '—'}
                detalhe="Base do Espelho de Guias e Kit"
                destaque="primario"
                icone={<IconeRelatorio size={17} />}
              />
              <CartaoKpi
                titulo="CPFs Descobertos"
                valor={(res.cpfsDescobertos ?? 0).toLocaleString('pt-BR')}
                detalhe="Extraídos dos arquivos e XMLs"
                destaque="info"
              />
              <CartaoKpi
                titulo="Recibos Descobertos"
                valor={(res.recibosDescobertos ?? 0).toLocaleString('pt-BR')}
                detalhe="Prontos para download em lote"
                destaque="neutro"
              />
            </div>
          )}

          {/* Mensagem Pronta de Cobrança */}
          {res?.mensagemCobranca && (
            <div className="mensagem-cobranca-box">
              <div className="linha" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <strong>Mensagem pronta de cobrança ao cliente / ex-contador</strong>
                <button type="button" className="botao pequeno" onClick={copiarMensagem}>
                  {copiadoMsg ? <IconeCheck size={14} /> : <IconeCopiar size={14} />}
                  <span>{copiadoMsg ? 'Copiado!' : 'Copiar Mensagem'}</span>
                </button>
              </div>
              <pre className="mensagem-cobranca-texto">{res.mensagemCobranca}</pre>
            </div>
          )}

          {/* Síntese executiva IA */}
          {res?.resumoIa && (
            <div className="sintese-ia-box">
              <div className="linha" style={{ gap: 8, marginBottom: 8 }}>
                <IconeSparkles size={16} />
                <strong>Síntese Executiva (IA)</strong>
              </div>
              <div className="sintese-ia-texto">
                {res.resumoIa.split(/\n{2,}/).map((par, idx) => (
                  <p key={idx}>{par}</p>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Histórico de Execuções */}
      {!!execucoesReq.dados?.length && (
        <details className="cartao" style={{ padding: 'var(--e3) var(--e5)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            Histórico recente de execuções do Agente ({execucoesReq.dados.length})
          </summary>
          <div className="tabela-rolagem" style={{ marginTop: 12 }}>
            <table className="dados">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Situação</th>
                  <th className="dir">Progresso</th>
                  <th>Nota Saúde</th>
                  <th>Data</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {execucoesReq.dados.slice(0, 10).map((ex) => (
                  <tr key={String(ex.id)}>
                    <td className="mono">{String(ex.id)}</td>
                    <td>
                      <Etiqueta classe={classeEtapa(ex.status)}>{rotuloEtapa(ex.status)}</Etiqueta>
                    </td>
                    <td className="dir num">{Math.round(ex.progresso ?? 0)}%</td>
                    <td className="num">
                      {ex.resultado?.notaSaude != null ? `${ex.resultado.notaSaude}/100` : '—'}
                    </td>
                    <td className="num">{dataHora(ex.criadoEm ?? ex.criado_em)}</td>
                    <td>
                      <button
                        type="button"
                        className="botao pequeno"
                        onClick={() => setExecucaoAtual(ex)}
                      >
                        Visualizar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* Régua de Cobertura de 35 Dias */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div>
            <h2>Régua de Cobertura de 35 Dias (Portal Web / Dias 1–7)</h2>
            <span className="legenda">
              Blocos de 35 dias prontos para colar no Portal eSocial durante a janela de fechamento (dias 1–7) ou em carga histórica.
            </span>
          </div>
          <div className="linha" style={{ gap: 8 }}>
            {[6, 12, 24].map((m) => (
              <button
                key={m}
                type="button"
                className={`botao pequeno ${mesesRegua === m ? 'primario' : ''}`}
                onClick={() => setMesesRegua(m)}
              >
                {m} meses
              </button>
            ))}
          </div>
        </div>

        {!empAlvo && !empresa ? (
          <Vazio
            titulo="Selecione uma empresa para ver a régua de 35 dias"
            descricao="A régua compara os eventos já importados no banco local contra os blocos de 35 dias dos últimos meses."
          />
        ) : reguaReq.carregando && !reguaReq.dados ? (
          <Skeleton tipo="linha" linhas={3} />
        ) : reguaReq.erro ? (
          <Erro texto={reguaReq.erro} aoTentar={reguaReq.recarregar} />
        ) : reguaReq.dados ? (
          <>
            <div className="linha" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <span className="pequeno num">
                <strong>{reguaReq.dados.cobertos}</strong> de <strong>{reguaReq.dados.totalBlocos}</strong> bloco(s) coberto(s)
              </span>
              <div className="linha" style={{ gap: 12 }}>
                <Etiqueta classe="ok">Coberto</Etiqueta>
                <Etiqueta classe="alerta">Pendente</Etiqueta>
              </div>
            </div>

            <div className="regua-grid">
              {reguaReq.dados.blocos.map((b) => {
                const copiado = blocoCopiado === b.inicio;
                return (
                  <div key={`${b.inicio}-${b.fim}`} className={`regua-bloco ${b.coberto ? 'coberto' : 'pendente'}`}>
                    <div className="linha" style={{ justifyContent: 'space-between', gap: 6 }}>
                      <strong className="num">{fmtComp(b.competenciaRef) || b.competenciaRef}</strong>
                      <Etiqueta classe={b.coberto ? 'ok' : 'alerta'}>
                        {b.coberto ? 'Coberto' : 'Pendente'}
                      </Etiqueta>
                    </div>
                    <span className="regua-datas num">
                      {b.inicioBr} a {b.fimBr}
                    </span>
                    <div className="linha" style={{ justifyContent: 'space-between', marginTop: 4 }}>
                      <span className="legenda num">{b.eventosNoBloco.toLocaleString('pt-BR')} evento(s)</span>
                      <button
                        type="button"
                        className="botao pequeno"
                        onClick={() => copiarBloco(b)}
                      >
                        {copiado ? <IconeCheck size={12} /> : <IconeCopiar size={12} />}
                        <span>{copiado ? 'Copiado' : 'Copiar datas'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}

// =================================================================== ABA 2: RADAR PROATIVO & BRIEFING DIÁRIO
function AbaRadarBriefing({ aoAtualizarContagem }: { aoAtualizarContagem: (n: number) => void }) {
  const { empresa, versaoDados, notificar, ir } = useApp();

  const [escopo, setEscopo] = useState<'todas' | 'ativa'>('todas');
  const [severidade, setSeveridade] = useState<string>('');
  const [statusFiltro, setStatusFiltro] = useState<string>('novo');
  const [varrendo, setVarrendo] = useState(false);
  const [atualizandoBrief, setAtualizandoBrief] = useState(false);
  const [enriquecendoIa, setEnriquecendoIa] = useState(false);
  const [atualizandoId, setAtualizandoId] = useState<number | null>(null);

  const briefingReq = useCarregar(() => api.get<BriefingResp>('/api/radar/briefing'), [versaoDados]);

  const feedReq = useCarregar(
    () =>
      api.get<RadarFeedResp>(
        `/api/radar/feed${qs({
          empresa: escopo === 'ativa' ? empresa : undefined,
          severidade: severidade || undefined,
          status: statusFiltro || undefined,
        })}`,
      ),
    [escopo, empresa, severidade, statusFiltro, versaoDados],
  );

  useEffect(() => {
    if (feedReq.dados) {
      aoAtualizarContagem(feedReq.dados.totalNovos ?? 0);
    }
  }, [feedReq.dados, aoAtualizarContagem]);

  // Recarrega feed se SSE avisar radar_atualizado
  useEffect(() => {
    const onSse = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tipo?: string }>).detail;
      if (detail?.tipo === 'radar_atualizado') {
        feedReq.recarregar();
        briefingReq.recarregar();
      }
    };
    window.addEventListener('folha:sse', onSse);
    return () => window.removeEventListener('folha:sse', onSse);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gerarBriefing = async (usarIa: boolean) => {
    if (usarIa) setEnriquecendoIa(true);
    else setAtualizandoBrief(true);
    try {
      const novo = await api.post<BriefingResp>('/api/radar/briefing', { forcar: true, usarIa });
      briefingReq.setDados(novo);
      notificar(usarIa ? 'Briefing enriquecido com IA.' : 'Briefing diário atualizado.');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setAtualizandoBrief(false);
      setEnriquecendoIa(false);
    }
  };

  const varrerEmpresa = async () => {
    if (!empresa) {
      notificar('Selecione uma empresa no topo para executar a varredura.', 'alerta');
      return;
    }
    setVarrendo(true);
    try {
      await api.post('/api/radar/executar', { empresa });
      notificar('Varredura do Radar concluída para a empresa ativa.');
      feedReq.recarregar();
      briefingReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setVarrendo(false);
    }
  };

  const alterarStatusAlerta = async (id: number, status: 'visto' | 'resolvido' | 'novo') => {
    setAtualizandoId(id);
    try {
      await patchJson(`/api/radar/alertas/${id}`, { status });
      notificar(
        status === 'resolvido'
          ? 'Alerta marcado como resolvido.'
          : status === 'visto'
            ? 'Alerta marcado como visto.'
            : 'Alerta reaberto.',
      );
      feedReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setAtualizandoId(null);
    }
  };

  const brief = briefingReq.dados;
  const feed = feedReq.dados;

  return (
    <div className="pilha">
      {/* Briefing Diário da Carteira */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div className="linha" style={{ gap: 10 }}>
            <span className="kpi-icone primario">
              <IconeRadar size={18} />
            </span>
            <div>
              <h2>Briefing Diário da Carteira</h2>
              <span className="legenda">
                {brief
                  ? `Ref.: ${data(brief.dataRef)} · Gerado em ${dataHora(brief.geradoEm)} · ${brief.estatisticas.empresas} empresa(s) na carteira`
                  : 'Visão consolidada de prazos legais, folhas abertas e alertas críticos da carteira.'}
              </span>
            </div>
          </div>

          <div className="barra-acoes">
            {brief && (
              <Etiqueta classe={brief.usouIa ? 'info' : 'neutra'}>
                {brief.usouIa ? 'Enriquecido com IA' : 'Análise local'}
              </Etiqueta>
            )}
            <button
              type="button"
              className="botao pequeno"
              disabled={atualizandoBrief || enriquecendoIa}
              onClick={() => gerarBriefing(false)}
            >
              <IconeSincronizar size={14} />
              <span>{atualizandoBrief ? 'Atualizando…' : 'Atualizar Briefing'}</span>
            </button>
            <button
              type="button"
              className="botao primario pequeno"
              disabled={atualizandoBrief || enriquecendoIa}
              onClick={() => gerarBriefing(true)}
            >
              <IconeSparkles size={14} />
              <span>{enriquecendoIa ? 'Enriquecendo…' : 'Enriquecer com IA'}</span>
            </button>
          </div>
        </div>

        {briefingReq.carregando && !brief ? (
          <Skeleton tipo="kpi" />
        ) : briefingReq.erro && !brief ? (
          <Erro texto={briefingReq.erro} aoTentar={briefingReq.recarregar} />
        ) : brief ? (
          <>
            <div className="grade grade-4">
              <CartaoKpi
                titulo="Alertas Novos"
                valor={brief.estatisticas.alertasNovos.toLocaleString('pt-BR')}
                destaque={brief.estatisticas.alertasNovos > 0 ? 'alerta' : 'sucesso'}
                icone={<IconeRadar size={17} />}
              />
              <CartaoKpi
                titulo="Críticos"
                valor={brief.estatisticas.criticos.toLocaleString('pt-BR')}
                destaque={brief.estatisticas.criticos > 0 ? 'erro' : 'sucesso'}
                icone={<IconeAlerta size={17} />}
              />
              <CartaoKpi
                titulo="Prazos Próximos"
                valor={brief.estatisticas.prazosProximos.toLocaleString('pt-BR')}
                destaque={brief.estatisticas.prazosProximos > 0 ? 'alerta' : 'neutro'}
              />
              <CartaoKpi
                titulo="Folhas Abertas"
                valor={brief.estatisticas.folhasAbertas.toLocaleString('pt-BR')}
                destaque={brief.estatisticas.folhasAbertas > 0 ? 'info' : 'sucesso'}
              />
            </div>

            {brief.resumoExecutivo && (
              <div className="briefing-resumo">
                {brief.resumoExecutivo.split(/\n{2,}/).map((p, idx) => (
                  <p key={idx}>{p}</p>
                ))}
              </div>
            )}

            {!!brief.destaques?.length && (
              <ul className="briefing-destaques">
                {brief.destaques.map((d, idx) =>
                  typeof d === 'string' ? (
                    <li key={idx}>{d}</li>
                  ) : (
                    <li key={idx}>
                      {d.empresa && <strong>[{d.empresa}] </strong>}
                      {d.titulo && <strong>{d.titulo}: </strong>}
                      <span>{d.detalhe ?? ''}</span>
                    </li>
                  ),
                )}
              </ul>
            )}
          </>
        ) : null}
      </section>

      {/* Feed de Alertas + Filtros */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div>
            <h2>Feed de Alertas do Radar</h2>
            <span className="legenda">
              {feed
                ? `${feed.totalNovos} novo(s) · ${feed.criticos} crítico(s) · ${feed.prazos} prazo(s)`
                : 'Acompanhe alterações, vencimentos e inconsistências detectadas automaticamente.'}
            </span>
          </div>
          <button
            type="button"
            className="botao primario pequeno"
            disabled={varrendo || !empresa}
            onClick={varrerEmpresa}
          >
            <IconeRadar size={14} />
            <span>{varrendo ? 'Varrendo empresa…' : 'Varrer empresa ativa agora'}</span>
          </button>
        </div>

        <div className="radar-filtros">
          <div className="linha" style={{ gap: 6 }}>
            <button
              type="button"
              className={`botao pequeno ${escopo === 'todas' ? 'primario' : ''}`}
              onClick={() => setEscopo('todas')}
            >
              Todas empresas
            </button>
            <button
              type="button"
              className={`botao pequeno ${escopo === 'ativa' ? 'primario' : ''}`}
              disabled={!empresa}
              onClick={() => setEscopo('ativa')}
            >
              Empresa ativa
            </button>
          </div>

          <div className="linha" style={{ gap: 8 }}>
            <label htmlFor="radar-sev" className="sr-only">
              Severidade
            </label>
            <select
              id="radar-sev"
              value={severidade}
              onChange={(e) => setSeveridade(e.target.value)}
            >
              <option value="">Severidade: Todas</option>
              <option value="critico">Crítico</option>
              <option value="prazo">Prazo</option>
              <option value="alteracao">Alteração</option>
              <option value="info">Info</option>
            </select>

            <label htmlFor="radar-st" className="sr-only">
              Status
            </label>
            <select
              id="radar-st"
              value={statusFiltro}
              onChange={(e) => setStatusFiltro(e.target.value)}
            >
              <option value="novo">Status: Novos</option>
              <option value="">Status: Todos</option>
              <option value="visto">Status: Vistos</option>
              <option value="resolvido">Status: Resolvidos</option>
            </select>
          </div>
        </div>

        {feedReq.carregando && !feed ? (
          <Skeleton tipo="tabela" linhas={5} />
        ) : feedReq.erro ? (
          <Erro texto={feedReq.erro} aoTentar={feedReq.recarregar} />
        ) : !feed?.itens?.length ? (
          <Vazio
            icone={<IconeCheck size={22} />}
            titulo="Nenhum alerta neste filtro"
            descricao="Altere os filtros acima ou clique em “Varrer empresa ativa agora” para reavaliar prazos e inconsistências."
          />
        ) : (
          <div className="radar-lista" role="list">
            {feed.itens.map((it) => {
              const sevCls = classeSeveridade(it.severidade);
              const ocupado = atualizandoId === it.id;
              return (
                <article
                  key={it.id}
                  role="listitem"
                  className={`radar-item ${it.severidade.toLowerCase()} ${it.status === 'resolvido' ? 'resolvido' : ''}`}
                >
                  <div className="radar-item-topo">
                    <div className="linha" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <Etiqueta classe={sevCls}>{rotuloSeveridade(it.severidade)}</Etiqueta>
                      <strong>{it.titulo}</strong>
                      {it.status !== 'novo' && (
                        <Etiqueta classe={it.status === 'resolvido' ? 'ok' : 'neutra'}>
                          {it.status === 'resolvido' ? 'Resolvido' : 'Visto'}
                        </Etiqueta>
                      )}
                    </div>
                    <div className="linha" style={{ gap: 8 }}>
                      {it.prazo_em && (
                        <Etiqueta classe="alerta">Prazo: {data(it.prazo_em)}</Etiqueta>
                      )}
                      <span className="legenda num">{dataHora(it.criado_em)}</span>
                    </div>
                  </div>

                  <p className="radar-item-detalhe">{it.detalhe}</p>

                  <div className="radar-item-rodape">
                    <div className="linha" style={{ gap: 12, flexWrap: 'wrap' }}>
                      <span className="legenda">
                        Empresa: <strong>{it.empresa_nome || it.emp_chave}</strong>
                      </span>
                      {it.competencia && (
                        <span className="legenda num">
                          Comp.: <strong>{fmtComp(it.competencia)}</strong>
                        </span>
                      )}
                      {it.cpf && <span className="legenda num">CPF: {fmtCpf(it.cpf)}</span>}
                      <span className="legenda mono">{it.tipo}</span>
                    </div>

                    <div className="linha" style={{ gap: 6 }}>
                      {it.rota_acao && (
                        <button
                          type="button"
                          className="botao pequeno"
                          onClick={() => ir(it.rota_acao!)}
                        >
                          <span>Abrir tela</span>
                          <IconeSeta size={12} />
                        </button>
                      )}
                      {it.status === 'novo' && (
                        <button
                          type="button"
                          className="botao pequeno"
                          disabled={ocupado}
                          onClick={() => alterarStatusAlerta(it.id, 'visto')}
                        >
                          Visto
                        </button>
                      )}
                      {it.status !== 'resolvido' ? (
                        <button
                          type="button"
                          className="botao pequeno primario"
                          disabled={ocupado}
                          onClick={() => alterarStatusAlerta(it.id, 'resolvido')}
                        >
                          <IconeCheck size={13} />
                          <span>Resolvido</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="botao pequeno"
                          disabled={ocupado}
                          onClick={() => alterarStatusAlerta(it.id, 'novo')}
                        >
                          Reabrir
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

// =================================================================== ABA 3: ESPELHO DE GUIAS & PROVA REAL Δ
function AbaEspelhoGuias() {
  const { empresa, competencia, versaoDados } = useApp();

  const dadosReq = useCarregar(
    async () => {
      if (!empresa || !competencia) return null;
      const [prova, espelho] = await Promise.all([
        api.get<ProvaRealResp>(`/api/automacao/prova-real${qs({ empresa, competencia })}`),
        api.get<EspelhoGuiasResp>(`/api/guias/espelho${qs({ empresa, competencia })}`),
      ]);
      return { prova, espelho };
    },
    [empresa, competencia, versaoDados],
  );

  if (!empresa) return <SemEmpresa />;
  if (!competencia) {
    return (
      <Vazio
        titulo="Selecione uma competência no topo"
        descricao="Escolha uma competência mensal ou de 13º salário para calcular a Prova Real Δ e o Espelho de Guias."
      />
    );
  }

  if (dadosReq.carregando && !dadosReq.dados) {
    return (
      <div className="pilha">
        <Skeleton tipo="kpi" />
        <Skeleton tipo="tabela" linhas={6} />
      </div>
    );
  }
  if (dadosReq.erro) {
    return <Erro texto={dadosReq.erro} aoTentar={dadosReq.recarregar} />;
  }
  if (!dadosReq.dados) return null;

  const { prova, espelho } = dadosReq.dados;

  const prontidaoMap: Record<
    EspelhoGuiasResp['prontidao'],
    { titulo: string; classe: string; badge: string }
  > = {
    pronta: { titulo: 'Pronta para conferência e transmissão', classe: 'semaforo-pronta', badge: 'ok' },
    atencao: { titulo: 'Atenção — pontos a conferir antes da transmissão', classe: 'semaforo-atencao', badge: 'alerta' },
    bloqueada: { titulo: 'Bloqueada — pendência crítica na competência', classe: 'semaforo-bloqueada', badge: 'erro' },
  };
  const sem = prontidaoMap[espelho.prontidao] ?? prontidaoMap.atencao;

  const reconciliado =
    prova.status?.toLowerCase().includes('reconcil') ||
    prova.status?.toLowerCase() === 'ok' ||
    (prova.temS5011 &&
      prova.temS5013 &&
      Math.abs(prova.inss.delta ?? 999) <= 0.01 &&
      Math.abs(prova.fgts.delta ?? 999) <= 0.01 &&
      (!prova.temS5012 || Math.abs(prova.irrf.delta ?? 0) <= 0.01));

  const desligamentosLista: DesligamentoMulta[] = Array.isArray(espelho.fgtsDigital.desligamentosComMulta)
    ? espelho.fgtsDigital.desligamentosComMulta
    : [];
  const qtdDesligMulta = Array.isArray(espelho.fgtsDigital.desligamentosComMulta)
    ? espelho.fgtsDigital.desligamentosComMulta.length
    : Number(espelho.fgtsDigital.desligamentosComMulta ?? 0);

  const codigosReceita = [
    ...(espelho.dctfweb.itensInss ?? []).map((it) => ({ ...it, grupo: 'INSS (S-5011)' })),
    ...(espelho.dctfweb.itensIrrf ?? []).map((it) => ({ ...it, grupo: 'IRRF (S-5012)' })),
  ];

  return (
    <div className="pilha">
      {/* Banner Semáforo de Prontidão */}
      <section className={`semaforo-banner ${sem.classe}`} role="status">
        <div className="semaforo-topo">
          <div className="linha" style={{ gap: 12 }}>
            <span className="semaforo-sinal" aria-hidden="true" />
            <div>
              <h2>
                Espelho de Guias — {fmtComp(espelho.competencia)} · {sem.titulo}
              </h2>
              <p style={{ margin: '4px 0 0' }}>{espelho.motivoProntidao}</p>
            </div>
          </div>
          <div className="linha" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Etiqueta classe={espelho.fechadaS1299 ? 'ok' : 'alerta'}>
              {espelho.fechadaS1299 ? 'S-1299 Fechada' : 'S-1299 Aberta'}
            </Etiqueta>
            {espelho.reabertaS1298 && <Etiqueta classe="alerta">S-1298 Reaberta</Etiqueta>}
            <button
              type="button"
              className="botao pequeno"
              onClick={dadosReq.recarregar}
              disabled={dadosReq.carregando}
            >
              <IconeSincronizar size={14} />
              <span>Recalcular</span>
            </button>
          </div>
        </div>
        <p className="semaforo-legal">
          <IconeEscudo size={14} />{' '}
          {espelho.avisoLegal ||
            'Espelho de conferência gerado localmente a partir dos XMLs importados. Não substitui a apuração, confissão de débitos e emissão oficial de guias na DCTFWeb (e-CAC) e no FGTS Digital.'}
        </p>
      </section>

      {/* Card Prova Real Matemática Δ */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <div>
            <h2>Prova Real Matemática (Δ INSS / Δ FGTS / Δ IRRF)</h2>
            <span className="legenda">
              Confronta os totalizadores consolidados da empresa (S-5011, S-5012, S-5013) contra a soma dos eventos individuais dos {prova.trabalhadoresConhecidos} trabalhador(es) conhecido(s).
            </span>
          </div>
          <div className="linha" style={{ gap: 8 }}>
            <Etiqueta classe={reconciliado ? 'ok' : 'erro'}>
              {reconciliado ? 'Totais conciliados' : 'Revisar documentos'}
            </Etiqueta>
            <Etiqueta classe={prova.temS5011 ? 'ok' : 'neutra'}>S-5011</Etiqueta>
            <Etiqueta classe={prova.temS5013 ? 'ok' : 'neutra'}>S-5013</Etiqueta>
            <Etiqueta classe={prova.temS5012 ? 'ok' : 'neutra'}>S-5012</Etiqueta>
          </div>
        </div>

        <div className="prova-grid">
          <div className="prova-card">
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <strong>Δ INSS</strong>
              <span className={`prova-delta num ${classeDelta(prova.inss.delta)}`}>
                {prova.inss.delta !== null ? moeda(prova.inss.delta) : 'Dados parciais'}
              </span>
            </div>
            <dl className="prova-dl">
              <dt>Consolidado S-5011</dt>
              <dd className="num">{valorOuTraco(prova.inss.consolidadoS5011)}</dd>
              <dt>Σ Individuais S-5001</dt>
              <dd className="num">{valorOuTraco(prova.inss.somaS5001)}</dd>
            </dl>
          </div>

          <div className="prova-card">
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <strong>Δ FGTS</strong>
              <span className={`prova-delta num ${classeDelta(prova.fgts.delta)}`}>
                {prova.fgts.delta !== null ? moeda(prova.fgts.delta) : 'Dados parciais'}
              </span>
            </div>
            <dl className="prova-dl">
              <dt>Consolidado S-5013</dt>
              <dd className="num">{valorOuTraco(prova.fgts.consolidadoS5013)}</dd>
              <dt>Σ Individuais S-5003</dt>
              <dd className="num">{valorOuTraco(prova.fgts.somaS5003)}</dd>
            </dl>
          </div>

          <div className="prova-card">
            <div className="linha" style={{ justifyContent: 'space-between' }}>
              <strong>Δ IRRF</strong>
              <span className={`prova-delta num ${classeDelta(prova.irrf.delta)}`}>
                {prova.irrf.delta !== null ? moeda(prova.irrf.delta) : 'Dados parciais'}
              </span>
            </div>
            <dl className="prova-dl">
              <dt>Consolidado S-5012</dt>
              <dd className="num">{valorOuTraco(prova.irrf.consolidadoS5012)}</dd>
              <dt>Σ Individuais S-5002</dt>
              <dd className="num">{valorOuTraco(prova.irrf.somaS5002)}</dd>
            </dl>
          </div>
        </div>

        {(prova.diagnostico || prova.acaoRecomendada) && (
          <Aviso
            tipo={reconciliado ? 'sucesso' : 'alerta'}
            titulo={reconciliado ? 'Diagnóstico da Prova Real' : 'Verifique a cobertura e as diferenças'}
          >
            {prova.diagnostico && <p style={{ marginBottom: 4 }}>{prova.diagnostico}</p>}
            {prova.acaoRecomendada && (
              <p style={{ marginBottom: 0 }}>
                <strong>Ação recomendada:</strong> {prova.acaoRecomendada}
              </p>
            )}
          </Aviso>
        )}
      </section>

      {/* Grade 2 colunas: DCTFWeb × FGTS Digital */}
      <div className="grade grade-2">
        {/* DCTFWeb */}
        <section className="cartao pilha">
          <div className="cartao-titulo">
            <div>
              <h2>DCTFWeb (S-5011 + S-5012)</h2>
              <span className="legenda">
                DARF estimado · <strong className="num">{espelho.dctfweb.vencimento ? data(espelho.dctfweb.vencimento) : 'Dia 20'}</strong>
              </span>
            </div>
            <Etiqueta classe={espelho.dctfweb.disponivel ? 'ok' : 'alerta'}>
              {espelho.dctfweb.disponivel ? 'Totalizadores presentes' : 'Totalizadores pendentes'}
            </Etiqueta>
          </div>

          <div className="guia-destaque-total">
            <span className="legenda">Total esperado DARF Previdenciário + IRRF</span>
            <strong className="num">{valorOuTraco(espelho.dctfweb.totalEsperadoDarf)}</strong>
          </div>

          <div className="grade grade-3">
            <div className="guia-sub">
              <span className="legenda">Segurados</span>
              <strong className="num">{valorOuTraco(espelho.dctfweb.totalSeguradosS5011)}</strong>
            </div>
            <div className="guia-sub">
              <span className="legenda">Patronal</span>
              <strong className="num">{valorOuTraco(espelho.dctfweb.totalPatronalS5011)}</strong>
            </div>
            <div className="guia-sub">
              <span className="legenda">Terceiros</span>
              <strong className="num">{valorOuTraco(espelho.dctfweb.totalTerceirosS5011)}</strong>
            </div>
          </div>

          <div>
            <h3 style={{ marginBottom: 8 }}>Conferência dos tributos</h3>
            <p className="legenda">INSS recalculado por competência. O IRRF dos totalizadores segue o mês do pagamento e pode diferir das retenções da folha.</p>
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Tributo</th>
                    <th className="dir">Consolidado</th>
                    <th className="dir">Σ S-500x</th>
                    <th className="dir">Folha</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>INSS dos segurados (S-5011 / S-5001)</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.totalSeguradosS5011)}</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.somaS5001)}</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.somaInssCalc)}</td>
                  </tr>
                  <tr>
                    <td>IRRF (S-5012 / S-5002)</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.totalIrrfS5012)}</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.somaS5002)}</td>
                    <td className="dir num">{valorOuTraco(espelho.dctfweb.somaIrrfRetido)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {codigosReceita.length > 0 && (
            <div>
              <h3 style={{ marginBottom: 8 }}>Códigos de Receita (tpCR decodificados)</h3>
              <div className="tabela-rolagem" style={{ maxHeight: 260 }}>
                <table className="dados">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descrição</th>
                      <th className="dir">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {codigosReceita.map((c, idx) => (
                      <tr key={idx}>
                        <td className="mono">{c.tpCR ?? c.codigo ?? '—'}</td>
                        <td>{c.descricao ?? c.nome ?? c.grupo}</td>
                        <td className="dir num">
                          {valorOuTraco(c.valor ?? c.vrCR ?? c.valorS5011 ?? c.valorS5012 ?? null)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* FGTS Digital */}
        <section className="cartao pilha">
          <div className="cartao-titulo">
            <div>
              <h2>FGTS Digital (S-5013)</h2>
              <span className="legenda">
                Vencimento: <strong className="num">{espelho.fgtsDigital.vencimento ? data(espelho.fgtsDigital.vencimento) : 'Dia 20'}</strong>
              </span>
            </div>
            <Etiqueta classe={espelho.fgtsDigital.disponivel ? 'ok' : 'alerta'}>
              {espelho.fgtsDigital.disponivel ? 'S-5013 presente' : 'S-5013 pendente'}
            </Etiqueta>
          </div>

          <div className="guia-destaque-total">
            <span className="legenda">Total FGTS Mensal (S-5013)</span>
            <strong className="num">{valorOuTraco(espelho.fgtsDigital.totalS5013)}</strong>
          </div>

          <div className="grade grade-2">
            <div className="guia-sub">
              <span className="legenda">Base de cálculo S-5013</span>
              <strong className="num">{valorOuTraco(espelho.fgtsDigital.baseS5013)}</strong>
            </div>
            <div className="guia-sub">
              <span className="legenda">Desligamentos c/ multa</span>
              <strong className="num">{qtdDesligMulta}</strong>
            </div>
          </div>

          <div>
            <h3 style={{ marginBottom: 8 }}>Tripla Conferência FGTS</h3>
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Fonte</th>
                    <th className="dir">Valor FGTS</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Consolidado Empresa (S-5013)</td>
                    <td className="dir num">{valorOuTraco(espelho.fgtsDigital.totalS5013)}</td>
                  </tr>
                  <tr>
                    <td>Soma Individual Trabalhadores (Σ S-5003)</td>
                    <td className="dir num">{valorOuTraco(espelho.fgtsDigital.somaS5003)}</td>
                  </tr>
                  <tr>
                    <td>Recálculo Local sobre Bases [CALC]</td>
                    <td className="dir num">{valorOuTraco(espelho.fgtsDigital.somaFgtsCalc)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {qtdDesligMulta > 0 && (
            <Aviso tipo="alerta" titulo={`${qtdDesligMulta} desligamento(s) com incidência de multa FGTS`}>
              <p style={{ marginBottom: desligamentosLista.length ? 8 : 0 }}>
                Verifique a geração da guia rescisória (GFD Rescisória / indenização 40% ou 20%) no portal FGTS Digital — a multa rescisória não compõe o S-5013 mensal.
              </p>
              {desligamentosLista.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {desligamentosLista.map((d, i) => (
                    <li key={i} className="pequeno">
                      <strong>{d.nome || (d.cpf ? fmtCpf(d.cpf) : `Desligamento ${i + 1}`)}</strong>
                      {(d.dataDesligamento || d.dtDeslig) && ` · ${data(d.dataDesligamento || d.dtDeslig)}`}
                      {d.motivo && ` · ${d.motivo}`}
                      {typeof d.multaEstimada === 'number' && ` · Multa est.: ${moeda(d.multaEstimada)}`}
                    </li>
                  ))}
                </ul>
              )}
            </Aviso>
          )}
        </section>
      </div>

      {/* Prazos Legais & Avisos */}
      <section className="cartao pilha">
        <div className="cartao-titulo">
          <h2>Prazos Legais da Competência</h2>
          <span className="legenda">Dia 20 (DCTFWeb/FGTS Digital), rescisões (10 dias) e férias (2 dias antes do gozo).</span>
        </div>

        {!espelho.prazos?.length ? (
          <p className="suave">Nenhum prazo pendente mapeado nesta competência.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Obrigação</th>
                  <th>Vencimento</th>
                  <th>Detalhe</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {espelho.prazos.map((p, idx) => {
                  const st = (p.status ?? '').toLowerCase();
                  const cls =
                    st.includes('vencid') || st.includes('atras') || st.includes('crit')
                      ? 'erro'
                      : st.includes('prox') || st.includes('aten') || st.includes('alert')
                        ? 'alerta'
                        : st.includes('ok') || st.includes('cump')
                          ? 'ok'
                          : 'info';
                  return (
                    <tr key={idx}>
                      <td><strong>{p.obrigacao ?? p.titulo ?? p.tipo ?? 'Obrigação'}</strong></td>
                      <td className="num">{data(p.vencimento ?? p.data ?? p.prazo ?? '') || '—'}</td>
                      <td>{p.detalhe ?? p.descricao ?? '—'}</td>
                      <td>
                        <Etiqueta classe={cls}>{p.status ?? 'Monitorado'}</Etiqueta>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!!espelho.avisos?.length && (
          <Aviso tipo="info" titulo="Observações da conferência">
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {espelho.avisos.map((av, idx) => (
                <li key={idx}>{av}</li>
              ))}
            </ul>
          </Aviso>
        )}
      </section>
    </div>
  );
}

// =================================================================== ABA 4: CONECTORES OFICIAIS
function AbaConectores() {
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
      notificar(ativo ? 'Watcher em tempo real ativado e salvo.' : 'Configuração do Watcher salva.');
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
      <div className="cartao-titulo">
        <div className="linha" style={{ gap: 10 }}>
          <span className="kpi-icone primario">
            <IconeRadar size={18} />
          </span>
          <div>
            <h2>1. Watcher em Tempo Real (Downloads Windows + Pasta Extra)</h2>
            <span className="legenda">
              Importa automaticamente ZIPs/XMLs do eSocial assim que você os baixa no navegador, sem alterar os originais.
            </span>
          </div>
        </div>
        <div className="linha" style={{ gap: 8 }}>
          <Etiqueta classe={st?.ativo ? 'ok' : 'neutra'}>
            {st?.ativo ? 'Monitorando ao vivo' : 'Inativo'}
          </Etiqueta>
          {st && (
            <Etiqueta classe="info">
              {st.arquivosProcessados} processado(s) · {st.pastasObservadas.length} pasta(s)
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
                <strong>Ativar Watcher em tempo real (opt-in)</strong>
                <span className="legenda" style={{ display: 'block' }}>
                  Escuta novos arquivos e notifica a interface automaticamente via SSE.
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
                <strong>Monitorar pasta Downloads do Windows</strong>
                <span className="legenda mono" style={{ display: 'block' }}>
                  Detectada no Registro: {watcherReq.dados?.pastaDownloadsDetectada || 'Não detectada'}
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
                <strong>Notificação nativa do Windows</strong>
                <span className="legenda" style={{ display: 'block' }}>
                  Exibe aviso do sistema operacional quando um ZIP/XML for importado em segundo plano.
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
              <IconeCheck size={15} />
              <span>{salvando ? 'Salvando…' : 'Salvar Watcher'}</span>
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
      notificar('Credenciais SERPRO Integra Contador salvas no cofre DPAPI.');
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
      setResultadoAcao({ titulo: 'Teste de Conexão SERPRO', dados: r });
      notificar('Conexão SERPRO testada com sucesso.');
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
      notificar('Credenciais SERPRO removidas do cofre DPAPI.');
      serproReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagando(false);
    }
  };

  const executarSerpro = async (endpoint: string, titulo: string) => {
    if (!empresa) {
      notificar('Selecione uma empresa no topo antes de consultar o SERPRO.', 'alerta');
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
      <div className="cartao-titulo">
        <div className="linha" style={{ gap: 10 }}>
          <span className="kpi-icone info">
            <IconeChave size={18} />
          </span>
          <div>
            <h2>2. SERPRO Integra Contador (Opcional BYOK · Cofre DPAPI)</h2>
            <span className="legenda">
              Use suas próprias credenciais SERPRO com hard-cap mensal de requisições para consultar procurações, DCTFWeb, DARF, SITFIS e Caixa Postal e-CAC.
            </span>
          </div>
        </div>
        {cfg && (
          <Etiqueta classe={cfg.configurado ? 'ok' : 'neutra'}>
            {cfg.configurado
              ? `Configurado (${cfg.ambiente === 'producao' ? 'Produção' : 'Trial'})`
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
                <div className="linha" style={{ gap: 8 }}>
                  <strong>Consumo SERPRO ({cons.mesRef})</strong>
                  <Etiqueta classe={classeConsumo}>
                    {cons.totalRequisicoes} / {cons.tetoMensal} req.
                  </Etiqueta>
                </div>
                <span className="pequeno num">
                  Restantes: <strong>{cons.restantes}</strong> · Custo estimado:{' '}
                  <strong>{moeda(cons.custoEstimado)}</strong>
                </span>
              </div>
              <div className="medidor-trilha" aria-hidden="true">
                <div className={`medidor-barra ${classeConsumo}`} style={{ width: `${pctConsumo}%` }} />
              </div>
              {servicosLista.length > 0 && (
                <div className="linha" style={{ gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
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
          <div className="grade grade-3">
            <Campo rotulo="Ambiente SERPRO" id="serpro-amb">
              <select
                id="serpro-amb"
                value={ambiente}
                onChange={(e) => setAmbiente(e.target.value as 'trial' | 'producao')}
              >
                <option value="trial">Trial / Homologação</option>
                <option value="producao">Produção</option>
              </select>
            </Campo>

            <Campo rotulo="CNPJ Contratante (Escritório)" id="serpro-cnpj">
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
              rotulo="Teto Mensal de Requisições (hard-cap)"
              id="serpro-teto"
              ajuda="Bloqueia chamadas locais ao atingir este limite no mês."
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

          <div className="grade grade-2">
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
                  className="botao perigo"
                  onClick={() => setConfirmarApagar(true)}
                >
                  <IconeLixeira size={14} />
                  <span>Apagar</span>
                </button>
                <button
                  type="button"
                  className="botao"
                  disabled={testando}
                  onClick={testar}
                >
                  <IconeSincronizar size={14} />
                  <span>{testando ? 'Testando…' : 'Testar Conexão'}</span>
                </button>
              </>
            )}
            <button type="button" className="botao primario" disabled={salvando} onClick={salvar}>
              <IconeEscudo size={15} />
              <span>{salvando ? 'Salvando…' : 'Salvar no Cofre DPAPI'}</span>
            </button>
          </div>

          {/* Barra de ações 1-clique quando configurado */}
          {cfg?.configurado && (
            <div className="pilha" style={{ borderTop: '1px solid var(--cor-borda-suave)', paddingTop: 'var(--e3)' }}>
              <div className="linha" style={{ justifyContent: 'space-between' }}>
                <strong>Ações 1-clique para a empresa ativa</strong>
                <span className="legenda">
                  {empresa ? `Empresa: ${empresa}${competencia ? ` · Comp.: ${fmtComp(competencia)}` : ''}` : 'Selecione uma empresa no topo'}
                </span>
              </div>

              <div className="conector-acoes-grid">
                {[
                  { id: 'procuracoes', rotulo: 'Consultar Procurações' },
                  { id: 'dctfweb', rotulo: 'DCTFWeb' },
                  { id: 'darf', rotulo: 'Emitir DARF PDF + Batimento' },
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

          {resultadoAcao && (
            <div className="conector-resultado">
              <div className="linha" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <strong>Retorno: {resultadoAcao.titulo}</strong>
                <div className="linha" style={{ gap: 8 }}>
                  {pdfRetornado && (
                    <button
                      type="button"
                      className="botao primario pequeno"
                      onClick={() =>
                        baixarBase64Pdf(pdfRetornado, `darf-${empresa || 'empresa'}-${competencia || 'atual'}.pdf`)
                      }
                    >
                      <IconeBaixar size={14} />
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
              <pre className="json-preview">{JSON.stringify(resultadoAcao.dados, null, 2)}</pre>
            </div>
          )}
        </div>
      )}

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar credenciais SERPRO"
        mensagem="Deseja remover as credenciais do SERPRO Integra Contador do cofre DPAPI? O histórico local de consumo mensal será preservado."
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
      notificar('Configuração Dataprev salva no cofre DPAPI.');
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
      notificar('Credenciais Dataprev removidas do cofre DPAPI.');
      dpReq.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setApagando(false);
    }
  };

  const conferir = async () => {
    if (!empresa) {
      notificar('Selecione uma empresa no topo para conferir consignados.', 'alerta');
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
      notificar('Conferência de consignados (rubrica 9253) concluída.');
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
      <div className="cartao-titulo">
        <div className="linha" style={{ gap: 10 }}>
          <span className="kpi-icone neutro">
            <IconeEscudo size={18} />
          </span>
          <div>
            <h2>3. Dataprev Crédito do Trabalhador (eConsignado · Rubrica 9253)</h2>
            <span className="legenda">
              Confronta parcelas do Empréstimo Consignado CLT contra os descontos na rubrica 9253 da folha S-1200.
            </span>
          </div>
        </div>
        {jan && (
          <Etiqueta classe={jan.naJanelaOficial ? 'ok' : 'alerta'}>
            {jan.naJanelaOficial ? `Janela Oficial Aberta (dia ${jan.diaAtual})` : `Fora da janela 21–25 (dia ${jan.diaAtual})`}
          </Etiqueta>
        )}
      </div>

      {jan?.aviso && (
        <Aviso tipo={jan.naJanelaOficial ? 'sucesso' : 'info'} titulo="Janela oficial de consulta (dias 21 a 25)">
          {jan.aviso}
        </Aviso>
      )}

      {dpReq.carregando && !dpReq.dados ? (
        <Skeleton tipo="linha" linhas={3} />
      ) : dpReq.erro ? (
        <Erro texto={dpReq.erro} aoTentar={dpReq.recarregar} />
      ) : (
        <div className="pilha">
          <div className="grade grade-2">
            <Campo rotulo="URL Base da API Dataprev" id="dp-url">
              <input
                id="dp-url"
                type="url"
                placeholder="https://apigateway.conectagov.estaleiro.serpro.gov.br/..."
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </Campo>

            <Campo rotulo="CNPJ Procurador / Empregador" id="dp-cnpj">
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

          <div className="grade grade-2">
            <Campo rotulo="Client ID (BYOK)" id="dp-id">
              <input
                id="dp-id"
                type="text"
                autoComplete="off"
                placeholder={cfg?.temCredenciais ? 'Deixe em branco para manter salvo' : 'Informe o Client ID'}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
            </Campo>

            <Campo rotulo="Client Secret (BYOK)" id="dp-secret">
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
            {cfg?.configurado && (
              <button type="button" className="botao perigo" onClick={() => setConfirmarApagar(true)}>
                <IconeLixeira size={14} />
                <span>Apagar</span>
              </button>
            )}
            <button type="button" className="botao" disabled={salvando} onClick={salvar}>
              <IconeEscudo size={15} />
              <span>{salvando ? 'Salvando…' : 'Salvar no Cofre DPAPI'}</span>
            </button>
            <button
              type="button"
              className="botao primario"
              disabled={!empresa || conferindo}
              onClick={conferir}
            >
              <IconeCheck size={15} />
              <span>{conferindo ? 'Conferindo…' : 'Conferir Consignados na Folha'}</span>
            </button>
          </div>

          {erroConf && <Erro texto={erroConf} />}

          {resultado !== null && (
            <div className="conector-resultado">
              <div className="linha" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <strong>Resultado da Conferência eConsignado (9253)</strong>
                <button type="button" className="botao pequeno" onClick={() => setResultado(null)}>
                  Fechar
                </button>
              </div>
              <pre className="json-preview">{JSON.stringify(resultado, null, 2)}</pre>
            </div>
          )}
        </div>
      )}

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar credenciais Dataprev"
        mensagem="Deseja remover as credenciais Dataprev (Crédito do Trabalhador) do cofre DPAPI?"
        textoConfirmar="Apagar credenciais"
        perigo
        carregando={apagando}
        aoConfirmar={apagar}
        aoFechar={() => setConfirmarApagar(false)}
      />
    </section>
  );
}
