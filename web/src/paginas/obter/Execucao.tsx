// Andamento ao vivo, resultado da última busca e lista de blocos.
import { useEffect, useState } from 'react';
import { Etiqueta } from '../../componentes';
import type { Empresa } from '../../contexto';
import { data, documentoEmpresa } from '../../formato';
import { IconeCheck } from '../../icones';
import { ConfirmacaoDocumento, documentoConfere } from './ConfirmacaoDocumento';
import { Diagnostico } from './Diagnostico';
import { nadaEnviado, podeRetomar, type ConsultaWeb, type Fila, type Solicitacao } from './tipos';

const ETAPAS = [
  { nome: 'Abrir janela', fases: ['abrindo'], agora: 'Aguarde. Uma janela do Edge ou Chrome vai abrir.' },
  {
    nome: 'Entrar no Gov.br',
    fases: ['login'],
    agora: 'Na outra janela, entre pelo Gov.br. Senha, código e CAPTCHA são digitados somente lá.',
    agir: true,
  },
  {
    nome: 'Conferir empresa',
    fases: ['perfil'],
    agora: 'Na outra janela, termine o acesso e escolha o perfil, o empregador abaixo e o módulo Web Geral.',
    agir: true,
  },
  {
    nome: 'Localizar pedido',
    fases: ['consulta', 'solicitando'],
    agora: 'Não mexa na outra janela enquanto o sistema procura o pedido.',
  },
  {
    nome: 'Aguardar o eSocial',
    fases: ['aguardando'],
    agora: 'O eSocial está preparando o arquivo. Deixe a janela aberta, ou interrompa e retome mais tarde.',
  },
  { nome: 'Baixar', fases: ['baixando'], agora: 'Não feche a outra janela até o download terminar.' },
  { nome: 'Conferir arquivos', fases: ['validando'], agora: 'Nada. O sistema confere se os XMLs são desta empresa.' },
  { nome: 'Importar', fases: ['importando', 'concluido'], agora: 'Nada. Os eventos estão sendo gravados.' },
];

const indiceDaEtapa = (c: ConsultaWeb) => {
  // Depois que o pedido foi localizado, as novas conferências fazem parte da espera.
  const fase = c.fase === 'consulta' && c.jaAguardou ? 'aguardando' : c.fase;
  return ETAPAS.findIndex((e) => e.fases.includes(fase));
};

function Cronometro({ desde }: { desde: string }) {
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((agora - Date.parse(desde)) / 1000));
  return <span className="num">{s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`}</span>;
}

const periodo = (x: { inicio: string; fim: string }) => `${data(x.inicio)} a ${data(x.fim)}`;

export function EmAndamento({
  consulta,
  empresa,
  fila,
  parando,
  aoInterromper,
  aoPararSequencia,
}: {
  consulta: ConsultaWeb;
  empresa: Empresa | undefined;
  fila: Fila | undefined;
  parando: boolean;
  aoInterromper: () => void;
  aoPararSequencia: () => void;
}) {
  const atual = indiceDaEtapa(consulta);
  const etapa = ETAPAS[atual];
  const bloco = fila ? fila.blocos.findIndex((b) => b.estado === 'executando') : -1;
  return (
    <section className="cartao obter-execucao" aria-labelledby="obter-exec-titulo">
      <div className="obter-execucao-topo">
        <div>
          <h2 id="obter-exec-titulo">Buscando os XMLs</h2>
          <p className="legenda">
            Pedido nº {consulta.solicitacaoId} · entregas de {periodo(consulta)}
            {bloco >= 0 && ` · bloco ${bloco + 1} de ${fila!.blocos.length}`}
          </p>
        </div>
        {consulta.iniciadoEm && (
          <p className="obter-tempo">
            <span className="legenda">Tempo decorrido</span>
            <Cronometro desde={consulta.iniciadoEm} />
          </p>
        )}
      </div>

      <div className="obter-execucao-corpo">
        <ol className="obter-etapas" aria-label="Etapas da busca">
          {ETAPAS.map((e, i) => (
            <li key={e.nome} className={i < atual ? 'feito' : ''} aria-current={i === atual ? 'step' : undefined}>
              <span aria-hidden>{i < atual ? <IconeCheck size={14} /> : i + 1}</span>
              {e.nome}
              {i < atual && <span className="sr-only"> (concluída)</span>}
            </li>
          ))}
        </ol>

        <div className="pilha">
          <div className={`obter-agora ${etapa?.agir ? 'agir' : ''}`}>
            <h3>{etapa?.agir ? 'Faça agora na outra janela' : 'Agora'}</h3>
            <p>{etapa?.agora}</p>
            {consulta.fase === 'perfil' && empresa && (
              <p className="obter-doc num">{documentoEmpresa(empresa.chave, empresa.documento_completo)}</p>
            )}
          </div>
          <p className="suave" role="status">
            {consulta.mensagem}
          </p>
          <div className="linha">
            <button
              type="button"
              className="botao"
              disabled={parando || consulta.fase === 'importando'}
              onClick={aoInterromper}
            >
              {parando ? 'Interrompendo…' : 'Interromper consulta'}
            </button>
            {bloco >= 0 && bloco < fila!.blocos.length - 1 && (
              <button type="button" className="botao" onClick={aoPararSequencia}>
                Parar depois deste bloco
              </button>
            )}
          </div>
          <p className="legenda">Interromper não cancela um pedido que já foi enviado ao eSocial.</p>
        </div>
      </div>
      {fila && <ListaBlocos fila={fila} />}
    </section>
  );
}

export function Resultado({
  consulta,
  solicitacao,
  aoRetomar,
}: {
  consulta: ConsultaWeb;
  solicitacao: Solicitacao;
  /** Ausente quando a continuação é feita pela lista de blocos. */
  aoRetomar?: () => void;
}) {
  const ok = consulta.fase === 'concluido';
  const parada = ETAPAS.find((e) => e.fases.includes(consulta.faseFalha ?? ''))?.nome;
  const titulo = ok ? 'XMLs importados' : consulta.fase === 'interrompido' ? 'Busca interrompida' : 'A busca não terminou';
  return (
    <section className={`cartao obter-resultado ${ok ? 'ok' : 'alerta'}`} aria-labelledby="obter-res-titulo">
      <h2 id="obter-res-titulo">{titulo}</h2>
      <p className="legenda">
        Pedido nº {consulta.solicitacaoId} · entregas de {periodo(consulta)}
        {!ok && parada && ` · parou em "${parada}"`}
      </p>
      <p role="status">{consulta.mensagem}</p>
      <div className="linha">
        {consulta.importacaoId && (
          <a className="botao primario" href={`#/importacoes/${consulta.importacaoId}`}>
            Ver importação
          </a>
        )}
        {!consulta.importacaoId && aoRetomar && podeRetomar(solicitacao) && (
          <button type="button" className="botao" onClick={aoRetomar}>
            {nadaEnviado(solicitacao) ? 'Tentar de novo' : 'Retomar sem enviar novo pedido'}
          </button>
        )}
      </div>
      {consulta.diagnostico && <Diagnostico texto={consulta.diagnostico} />}
    </section>
  );
}

const ESTADOS: Record<string, [string, string]> = {
  pendente: ['neutra', 'Falta'],
  executando: ['info', 'Em andamento'],
  concluido: ['ok', 'Importado'],
  erro: ['erro', 'Falhou'],
  interrompido: ['alerta', 'Interrompido'],
  pulado: ['neutra', 'Pulado'],
};

function ListaBlocos({ fila }: { fila: Fila }) {
  return (
    <ol className="obter-blocos" aria-label="Blocos do período">
      {fila.blocos.map((b, i) => (
        <li key={b.inicio}>
          <span className="num">
            {i + 1}. {periodo(b)}
          </span>
          <Etiqueta classe={ESTADOS[b.estado][0]}>{ESTADOS[b.estado][1]}</Etiqueta>
          {b.importacaoId && <a href={`#/importacoes/${b.importacaoId}`}>Ver importação</a>}
          {b.mensagem && b.estado !== 'concluido' && b.estado !== 'executando' && (
            <span className="legenda obter-bloco-msg">{b.mensagem}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

export const temPendencia = (fila?: Fila) => !!fila?.blocos.some((b) => b.estado !== 'concluido' && b.estado !== 'pulado');

export function ListaPendente({
  fila,
  empresa,
  ocupado,
  aoContinuar,
  aoDescartar,
}: {
  fila: Fila;
  empresa: Empresa;
  ocupado: boolean;
  aoContinuar: (documento: string, pular: boolean) => void;
  aoDescartar: () => void;
}) {
  const [documento, setDocumento] = useState('');
  const [confirmado, setConfirmado] = useState(false);
  const [aberto, setAberto] = useState(false);
  const liberado = !ocupado && confirmado && documentoConfere(empresa, documento);
  const faltam = fila.blocos.filter((b) => b.estado !== 'concluido' && b.estado !== 'pulado').length;
  return (
    <section className="cartao pilha" aria-labelledby="obter-fila-titulo">
      <h2 id="obter-fila-titulo">
        Período longo: {faltam === 1 ? 'falta 1 bloco' : `faltam ${faltam} blocos`}
      </h2>
      <ListaBlocos fila={fila} />
      {aberto ? (
        <>
          <ConfirmacaoDocumento
            id="obt-fila-doc"
            empresa={empresa}
            documento={documento}
            confirmado={confirmado}
            aoMudarDocumento={setDocumento}
            aoConfirmar={setConfirmado}
          />
          <div className="linha">
            <button type="button" className="botao primario" disabled={!liberado} onClick={() => aoContinuar(documento, false)}>
              Continuar o que faltou
            </button>
            <button type="button" className="botao" disabled={!liberado} onClick={() => aoContinuar(documento, true)}>
              Pular o primeiro que falta e continuar
            </button>
            <button type="button" className="botao link" onClick={() => setAberto(false)}>
              Fechar
            </button>
          </div>
        </>
      ) : (
        <div className="linha">
          <button type="button" className="botao" disabled={ocupado} onClick={() => setAberto(true)}>
            Continuar o que faltou
          </button>
          <button type="button" className="botao perigo" onClick={aoDescartar}>
            Descartar lista
          </button>
        </div>
      )}
    </section>
  );
}
