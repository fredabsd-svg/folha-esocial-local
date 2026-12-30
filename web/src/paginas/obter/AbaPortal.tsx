// Busca pelo portal Gov.br: orquestra andamento, formulário, histórico e alternativas.
import { useEffect, useRef, useState } from 'react';
import {
  dividirPeriodo,
  erroPeriodoLongo,
  limiteEntrega,
} from '../../../../server/src/compartilhado/periodo-portal';
import { api, qs } from '../../api';
import { Erro, Modal, ModalConfirmacao, SemEmpresa } from '../../componentes';
import { useApp, useCarregar, type Empresa } from '../../contexto';
import { ImportarZip, PastaMonitorada } from './Alternativas';
import { documentoEsperado } from './ConfirmacaoDocumento';
import { EmAndamento, ListaPendente, Resultado, temPendencia } from './Execucao';
import { FormularioBusca, periodoDoFormulario, type Formulario } from './FormularioBusca';
import { Historico } from './Historico';
import { Lacunas } from './Lacunas';
import { mapearPerfilSalvo, nadaEnviado, podeRetomar, TIPOS, type Andamento, type ConsultaWeb, type Portal, type Solicitacao } from './tipos';
import { qtd } from '../../formato';

/** Competência do topo da tela, se for um mês; senão, o mês anterior. */
function competenciaInicial(global: string) {
  if (/^\d{4}-\d{2}$/.test(global) && global + '-01' <= limiteEntrega()) return global;
  const d = new Date();
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formularioNovo(empresa: Empresa | undefined, competencia: string): Formulario {
  const comp = competenciaInicial(competencia);
  return {
    modo: 'competencia',
    compDe: comp,
    compAte: comp,
    folga: 0,
    inicio: '',
    fim: '',
    perfil: mapearPerfilSalvo(empresa?.perfil_acesso),
    tipo: TIPOS[0],
    cpf: '',
    documento: '',
    confirmado: false,
    somenteConsulta: false,
    retomada: null,
  };
}

export function AbaPortal() {
  const { empresas, empresa: emp, setEmpresa, competencia, notificar, dadosAlterados, versaoDados } = useApp();
  const empresa = empresas.find((e) => e.chave === emp);
  const portal = useCarregar(() => api.get<Portal>('/api/portal'), []);
  const sols = useCarregar(
    () => (emp ? api.get<Solicitacao[]>('/api/solicitacoes' + qs({ empresa: emp })) : Promise.resolve([])),
    [emp],
  );
  const historico = (sols.dados ?? []).filter((s) => s.emp_chave === emp);
  const andamento = useCarregar(() => api.get<Andamento>('/api/portal/automatico'), []);
  const execucao = andamento.dados?.consulta;
  const fila = andamento.dados?.fila;
  const ocupado = !!execucao?.ativo || !!andamento.dados?.filaAtiva;
  const atual = execucao?.empresa === emp ? execucao : null;
  const ultima = historico.find((s) => s.id === atual?.solicitacaoId);

  const [f, setF] = useState<Formulario>(() => formularioNovo(empresa, competencia));
  const [iniciando, setIniciando] = useState(false);
  const [parando, setParando] = useState(false);
  const [erro, setErro] = useState('');
  const [modalPortal, setModalPortal] = useState<number | null>(null);
  const [vinculo, setVinculo] = useState<number | null>(null);
  const [importarPara, setImportarPara] = useState<number | null>(null);
  const [importando, setImportando] = useState(false);
  const [remover, setRemover] = useState<Solicitacao | null>(null);
  const [removendo, setRemovendo] = useState(false);
  const [descartar, setDescartar] = useState(false);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const topo = useRef<HTMLDivElement>(null);
  const acompanhada = useRef<string | null>(null);

  // Mudar qualquer dado do pedido exige confirmar a autorização de novo.
  const mudar = (p: Partial<Formulario>) => {
    setErro('');
    setF((x) => ({ ...x, ...('confirmado' in p ? {} : { confirmado: false }), ...p }));
  };
  const limpar = () => {
    setErro('');
    setF(formularioNovo(empresa, competencia));
  };

  useEffect(() => {
    limpar();
    setVinculo(null);
    setImportarPara(null);
    setRemover(null);
  }, [emp, empresa?.documento_completo, empresa?.perfil_acesso, competencia]);

  useEffect(() => {
    const anterior = acompanhada.current;
    // Uma consulta que vimos ativa terminou (ou já deu lugar ao bloco seguinte).
    if (anterior && (execucao?.id !== anterior || !execucao.ativo)) {
      acompanhada.current = null;
      sols.recarregar();
      dadosAlterados();
      if (execucao && !execucao.ativo && execucao.empresa === emp)
        notificar(execucao.mensagem, execucao.fase === 'erro' ? 'erro' : execucao.fase === 'interrompido' ? 'info' : 'sucesso');
    }
    if (execucao?.ativo) {
      if (acompanhada.current !== execucao.id) sols.recarregar();
      acompanhada.current = execucao.id;
    }
    if (!ocupado) return;
    const t = window.setTimeout(andamento.recarregar, andamento.erro ? 5000 : 2000);
    return () => window.clearTimeout(t);
  }, [andamento.dados, andamento.erro, emp]);

  if (!emp || !empresa) return <SemEmpresa />;

  const irParaTopo = () => window.requestAnimationFrame(() => topo.current?.scrollIntoView({ block: 'start' }));
  const falhou = (e: unknown) => {
    setErro((e as Error).message);
    notificar((e as Error).message, 'erro');
  };

  const periodo = periodoDoFormulario(f);
  const automatico = f.tipo === TIPOS[0];
  const pendente =
    !f.retomada && automatico
      ? historico.find(
          (s) =>
            s.periodo_inicio === periodo.inicio &&
            s.periodo_fim === periodo.fim &&
            s.documento_confirmado === documentoEsperado(empresa) &&
            ['a_confirmar', 'solicitado', 'disponivel'].includes(s.status),
        )
      : undefined;

  const retomar = (s: Solicitacao) => {
    if (!podeRetomar(s) || ocupado) return;
    setErro('');
    setF({
      ...formularioNovo(empresa, competencia),
      modo: 'datas',
      inicio: s.periodo_inicio!,
      fim: s.periodo_fim!,
      perfil: mapearPerfilSalvo(s.perfil) || mapearPerfilSalvo(empresa.perfil_acesso),
      somenteConsulta: !nadaEnviado(s),
      retomada: nadaEnviado(s) ? null : s.id,
    });
    window.requestAnimationFrame(() => {
      const campo = document.getElementById('obt-doc');
      campo?.scrollIntoView({ block: 'center' });
      campo?.focus({ preventScroll: true });
    });
  };

  const iniciar = async (abrirNoRobo: boolean) => {
    setErro('');
    setIniciando(true);
    const comum = {
      empresa: emp,
      documentoConfirmado: f.documento,
      confirmado: f.confirmado,
      perfil: f.perfil,
      periodoInicio: periodo.inicio || undefined,
      periodoFim: periodo.fim || undefined,
    };
    try {
      const blocos =
        abrirNoRobo && !erroPeriodoLongo(periodo.inicio, periodo.fim) ? dividirPeriodo(periodo.inicio, periodo.fim) : [];
      if (blocos.length > 1) {
        const r = await api.post<Andamento>('/api/portal/fila', {
          ...comum,
          blocos: blocos.length,
          somenteConsulta: f.somenteConsulta,
        });
        andamento.setDados({ ...r, filaAtiva: true });
        limpar();
        irParaTopo();
        return;
      }
      const r = await api.post<{ id: number; consulta?: ConsultaWeb }>('/api/solicitacoes', {
        ...comum,
        automatico: abrirNoRobo,
        somenteConsulta: !!f.retomada || f.somenteConsulta,
        retomarId: abrirNoRobo ? (f.retomada ?? undefined) : undefined,
        tipoSolicitacao: f.tipo,
        cpfTrabalhador: f.cpf || undefined,
      });
      sols.recarregar();
      if (r.consulta) {
        andamento.setDados({ consulta: r.consulta, fila });
        limpar();
        irParaTopo();
        return;
      }
      setVinculo(r.id);
      setModalPortal(r.id);
      window.open(portal.dados?.urlLogin, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setErro((e as Error).message);
      sols.recarregar();
      andamento.recarregar();
    } finally {
      setIniciando(false);
    }
  };

  const interromper = async () => {
    if (!atual?.ativo || parando) return;
    setParando(true);
    try {
      await api.del('/api/portal/automatico/' + atual.id);
    } catch (e) {
      falhou(e);
    } finally {
      andamento.recarregar();
      setParando(false);
    }
  };
  const pararSequencia = async () => {
    try {
      await api.del('/api/portal/fila');
      notificar('Este bloco continua. Os seguintes não serão iniciados.', 'info');
    } catch (e) {
      falhou(e);
    }
  };
  const continuarFila = async (documentoConfirmado: string, pular: boolean) => {
    try {
      const r = await api.post<Andamento>('/api/portal/fila/continuar', { documentoConfirmado, confirmado: true, pular });
      andamento.setDados({ ...r, filaAtiva: !!r.consulta?.ativo });
      irParaTopo();
    } catch (e) {
      falhou(e);
      andamento.recarregar();
    }
  };
  const confirmarDescarte = async () => {
    try {
      await api.del('/api/portal/fila');
      setDescartar(false);
      andamento.recarregar();
    } catch (e) {
      falhou(e);
    }
  };

  const mudarStatus = async (id: number, status: string) => {
    try {
      await api.put(`/api/solicitacoes/${id}`, { status });
      if (f.retomada === id) limpar();
      sols.recarregar();
    } catch (e) {
      falhou(e);
    }
  };

  const enviar = async (arquivos: FileList | File[] | null, solicitacaoId: number | null) => {
    const arr = arquivos ? Array.from(arquivos) : [];
    if (!arr.length) return;
    setImportando(true);
    const fd = new FormData();
    if (solicitacaoId) fd.append('solicitacaoId', String(solicitacaoId));
    for (const x of arr) fd.append('arquivos', x, x.name);
    try {
      const r = await api.enviar<Array<{ importacaoId: number; eventos: { novos: number } }>>('/api/importacoes', fd);
      notificar(`${qtd(r.length, 'arquivo importado', 'arquivos importados')}: ${qtd(r.reduce((a, x) => a + x.eventos.novos, 0), 'evento novo', 'eventos novos')}.`);
      setVinculo(null);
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
    if (!remover) return;
    setRemovendo(true);
    try {
      await api.del(`/api/solicitacoes/${remover.id}`);
      notificar(`Solicitação nº ${remover.id} removida.`);
      if (f.retomada === remover.id) limpar();
      if (vinculo === remover.id) setVinculo(null);
      setRemover(null);
      sols.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setRemovendo(false);
    }
  };

  const filaDaEmpresa = fila?.empresa === emp ? fila : undefined;
  return (
    <div className="pilha obter" ref={topo}>
      {andamento.erro && <Erro texto={andamento.erro} aoTentar={andamento.recarregar} />}
      {ocupado && execucao && execucao.empresa !== emp && (
        <div className="aviso info">
          <div className="aviso-corpo">Há uma consulta em andamento em outra empresa. Só dá para iniciar outra quando ela terminar.</div>
          <button type="button" className="botao pequeno" onClick={() => setEmpresa(execucao.empresa)}>
            Acompanhar
          </button>
        </div>
      )}

      {atual?.ativo ? (
        <EmAndamento
          consulta={atual}
          empresa={empresa}
          fila={andamento.dados?.filaAtiva ? filaDaEmpresa : undefined}
          parando={parando}
          aoInterromper={interromper}
          aoPararSequencia={pararSequencia}
        />
      ) : (
        <>
          {atual && ultima && (
            <Resultado
              consulta={atual}
              solicitacao={ultima}
              aoRetomar={temPendencia(filaDaEmpresa) ? undefined : () => retomar(ultima)}
            />
          )}
          {filaDaEmpresa && temPendencia(filaDaEmpresa) && (
            <ListaPendente
              key={filaDaEmpresa.id}
              fila={filaDaEmpresa}
              empresa={empresa}
              ocupado={ocupado}
              aoContinuar={continuarFila}
              aoDescartar={() => setDescartar(true)}
            />
          )}
          <div className="obter-colunas">
            <FormularioBusca
              empresa={empresa}
              f={f}
              mudar={mudar}
              pendente={pendente}
              erro={erro}
              iniciando={iniciando}
              ocupado={ocupado}
              semAndamento={!andamento.dados || !!andamento.erro}
              portalPronto={!!portal.dados}
              aoBuscar={() => void iniciar(true)}
              aoRetomarPendente={retomar}
              aoAbrirPortal={() => void iniciar(false)}
              aoSairDaRetomada={limpar}
            />
            <Lacunas
              empresa={emp}
              versao={versaoDados}
              desabilitado={!!f.retomada || f.tipo !== TIPOS[0]}
              aoUsar={(inicio, fim) => mudar({ modo: 'datas', inicio, fim })}
            />
          </div>
        </>
      )}

      <Historico
        lista={historico}
        carregando={sols.carregando}
        erro={sols.erro}
        emUso={atual?.ativo ? atual.solicitacaoId : null}
        ocupado={ocupado || iniciando}
        aoMudarStatus={mudarStatus}
        aoRetomar={retomar}
        aoImportar={(id) => {
          setImportarPara(id);
          arquivoRef.current?.click();
        }}
        aoRemover={setRemover}
      />
      <input
        ref={arquivoRef}
        type="file"
        accept=".zip,.xml"
        multiple
        hidden
        onChange={(e) => {
          void enviar(e.target.files, importarPara);
          e.target.value = '';
        }}
      />

      <ImportarZip
        portal={portal.dados}
        erroPortal={portal.erro}
        vinculo={vinculo}
        importando={importando}
        aoEnviar={(arquivos) => void enviar(arquivos, vinculo)}
      />
      <PastaMonitorada />

      {modalPortal && (
        <Modal titulo="Portal aberto em nova aba" aoFechar={() => setModalPortal(null)}>
          <p>
            O pedido nº {modalPortal} foi registrado. Faça o login e o pedido no portal oficial. Depois de baixar o
            arquivo, importe-o nesta tela.
          </p>
          <p className="suave">
            Se a nova aba não abriu (bloqueador de pop-up), use o link:{' '}
            <a href={portal.dados?.urlLogin} target="_blank" rel="noopener noreferrer">
              {portal.dados?.urlLogin}
            </a>
          </p>
          <div className="linha fim">
            <button type="button" className="botao primario" onClick={() => setModalPortal(null)}>
              Entendi
            </button>
          </div>
        </Modal>
      )}

      <ModalConfirmacao
        aberto={!!remover}
        titulo="Remover solicitação"
        mensagem={`Deseja remover o registro da solicitação nº ${remover?.id ?? ''} (${remover?.tipo_solicitacao ?? ''})? As importações já concluídas não serão afetadas.`}
        textoConfirmar="Remover"
        perigo
        carregando={removendo}
        aoConfirmar={confirmarRemocao}
        aoFechar={() => setRemover(null)}
      />
      <ModalConfirmacao
        aberto={descartar}
        titulo="Descartar a lista de blocos"
        mensagem="Os blocos que faltam deixam de ser acompanhados. Pedidos já feitos no eSocial continuam no histórico."
        textoConfirmar="Descartar"
        aoConfirmar={confirmarDescarte}
        aoFechar={() => setDescartar(false)}
      />
    </div>
  );
}
