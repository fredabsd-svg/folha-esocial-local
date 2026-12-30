import { useState } from 'react';
import type { VerificacaoResposta } from '../../../../server/src/integracoes/ferramentas-base';
import { useApp } from '../../contexto';
import { dataHora } from '../../formato';
import { IconeAlerta, IconeBaixar, IconeCheck, IconeCopiar, IconeSeta, IconeSincronizar } from '../../icones';
import { Markdown } from './Markdown';
import { nomeConsulta } from './textos';
import type { MensagemConversa, TurnoPendente } from './tipos';

export function Pergunta({ texto }: { texto: string }) {
  return (
    <div className="cop-msg cop-usuario">
      <span className="sr-only">Você perguntou: </span>
      <p>{texto}</p>
    </div>
  );
}

function Verificacao({ v }: { v: VerificacaoResposta }) {
  if (v.status === 'verificado')
    return <p className="cop-verificacao ok"><IconeCheck size={14} /> Valores conferidos com a base.</p>;
  if (v.status === 'atencao' && v.valoresNaoEncontrados.length)
    return (
      <p className="cop-verificacao atencao">
        <IconeAlerta size={14} />
        <span>Confira: estes valores não foram encontrados nos dados: <strong>{v.valoresNaoEncontrados.join(', ')}</strong></span>
      </p>
    );
  return null;
}

function salvarTexto(m: MensagemConversa) {
  const url = URL.createObjectURL(new Blob([m.content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `copiloto-${m.id}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Resposta({
  m,
  competencia,
  aoRepetir,
  aoPerguntar,
}: {
  m: MensagemConversa;
  competencia: string;
  /** Presente só na última resposta, junto com as sugestões. */
  aoRepetir?: () => void;
  aoPerguntar?: (p: string) => void;
}) {
  const { ir, notificar } = useApp();
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      notificar('Não foi possível copiar. Selecione o texto e use Ctrl+C.', 'erro');
    }
  };
  return (
    <article className="cop-msg cop-resposta" aria-label={`Resposta do Copiloto em ${dataHora(m.criadoEm)}`}>
      <Markdown texto={m.content} />
      {m.verificacao && <Verificacao v={m.verificacao} />}
      {!!m.acoesSugeridas?.length && (
        <div className="cop-acoes">
          {m.acoesSugeridas.map((a) => (
            <button key={a.rota} type="button" className="botao pequeno" onClick={() => ir(a.rota)}>
              <span>{a.rotulo}</span> <IconeSeta size={13} />
            </button>
          ))}
        </div>
      )}
      {!!m.ferramentasUsadas?.length && (
        <details className="cop-fontes">
          <summary>Fontes consultadas ({m.ferramentasUsadas.length})</summary>
          <ul>
            {m.ferramentasUsadas.map((f, i) => (
              <li key={i}><strong>{nomeConsulta(f.nome)}</strong>: {f.resumo}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="cop-rodape">
        <span>
          {[m.modelo, dataHora(m.criadoEm)].filter(Boolean).join(' · ')}
          {m.mascaradoPii ? ' · nomes e CPFs ocultados do modelo' : ''}
        </span>
        <span className="cop-rodape-botoes">
          <button type="button" className="botao-icone" title="Copiar resposta" aria-label="Copiar resposta" onClick={copiar}>
            {copiado ? <IconeCheck size={15} /> : <IconeCopiar size={15} />}
          </button>
          <button type="button" className="botao-icone" title="Salvar como texto" aria-label="Salvar resposta como texto" onClick={() => salvarTexto(m)}>
            <IconeBaixar size={15} />
          </button>
          {aoRepetir && (
            <button type="button" className="botao-icone" title="Perguntar de novo" aria-label="Perguntar de novo" onClick={aoRepetir}>
              <IconeSincronizar size={15} />
            </button>
          )}
        </span>
      </div>
      {aoPerguntar && !!m.sugestoes?.length && (
        <div className="cop-sugestoes" aria-label="Próximas perguntas">
          {m.sugestoes.map((s) => (
            <button key={s} type="button" className="cop-pergunta" onClick={() => aoPerguntar(s)}>{s}</button>
          ))}
        </div>
      )}
    </article>
  );
}

export function RespostaPendente({
  turno,
  local,
  aoRepetir,
  aoConfigurar,
  aoUsarLocal,
  aoRecarregar,
}: {
  turno: TurnoPendente;
  local: boolean;
  aoRepetir: () => void;
  aoConfigurar: () => void;
  aoUsarLocal: () => void;
  aoRecarregar?: () => void;
}) {
  const andando = turno.estado === 'respondendo';
  const conflito = turno.status === 409 && aoRecarregar;
  return (
    <div className="cop-msg cop-resposta" aria-busy={andando}>
      {turno.passos.length > 0 && (
        <ul className="cop-passos">
          {turno.passos.map((p) => (
            <li key={p.id} className={p.estado}>{p.texto}</li>
          ))}
        </ul>
      )}
      {turno.parcial && <Markdown texto={turno.parcial} />}
      {andando && (
        <p className="cop-andamento" role="status">
          <span className="cop-pulso" aria-hidden="true" />
          {turno.parcial ? 'Escrevendo' : turno.passos.at(-1)?.estado === 'andando' ? turno.passos.at(-1)!.texto : 'Preparando a resposta'}…
        </p>
      )}
      {turno.estado === 'parado' && (
        <div className="cop-aviso">
          <span>Resposta interrompida. Ela não foi guardada no histórico.</span>
          <button type="button" className="botao pequeno" onClick={aoRepetir}>Perguntar de novo</button>
        </div>
      )}
      {turno.estado === 'erro' && (
        <div className="cop-aviso erro" role="alert">
          <span>
            <strong>Não foi possível responder.</strong> {turno.erro}
            {!local && !conflito && ' Sua pergunta continua no campo abaixo.'}
          </span>
          <span className="cop-acoes">
            {conflito ? (
              <button type="button" className="botao pequeno primario" onClick={aoRecarregar}>Recarregar a conversa</button>
            ) : (
              <button type="button" className="botao pequeno primario" onClick={aoRepetir}>Tentar de novo</button>
            )}
            {!local && !conflito && (
              <>
                <button type="button" className="botao pequeno" onClick={aoUsarLocal}>Usar consulta local</button>
                <button type="button" className="botao pequeno" onClick={aoConfigurar}>Revisar a configuração</button>
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
