import { useEffect, useRef, useState } from 'react';
import { Gaveta, Skeleton } from '../../componentes';
import { IconeColapsar, IconeExpandir } from '../../icones';
import { Compositor, type Motor } from './Compositor';
import { Historico } from './Historico';
import { Inicio } from './Inicio';
import { Pergunta, Resposta, RespostaPendente } from './Mensagem';
import type { EstadoConversa } from './useConversa';

function useEstreito() {
  const consulta = '(max-width: 860px)';
  const [estreito, setEstreito] = useState(() => window.matchMedia(consulta).matches);
  useEffect(() => {
    const m = window.matchMedia(consulta);
    const mudar = () => setEstreito(m.matches);
    m.addEventListener('change', mudar);
    return () => m.removeEventListener('change', mudar);
  }, []);
  return estreito;
}

export function Chat({
  conversa: c,
  competencia,
  motor,
  modoRaioX,
  aoEnviado,
}: {
  conversa: EstadoConversa;
  competencia: string;
  motor: Motor;
  modoRaioX: boolean;
  aoEnviado: () => void;
}) {
  const estreito = useEstreito();
  const [gaveta, setGaveta] = useState(false);
  const [recolhido, setRecolhido] = useState(() => localStorage.getItem('folha.copiloto.historico') === 'fechado');
  const rolagem = useRef<HTMLDivElement>(null);
  const colado = useRef(true);
  const alvo = useRef(0);
  const mensagens = c.ativa?.mensagens ?? [];
  const vazio = !mensagens.length && !c.pendente;

  // Acompanha a resposta até a última pergunta chegar ao topo: a conclusão vem no começo e
  // precisa ficar à vista. Quem subiu para reler não é puxado de volta.
  useEffect(() => {
    const el = rolagem.current;
    if (!el || !colado.current) return;
    const pergunta = [...el.querySelectorAll<HTMLElement>('.cop-usuario')].at(-1);
    const topo = pergunta ? pergunta.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12 : 0;
    el.scrollTop = vazio ? 0 : Math.min(el.scrollHeight - el.clientHeight, topo);
    alvo.current = el.scrollTop;
  }, [mensagens, c.pendente, vazio]);

  const perguntar = (p: string, raioX = false) => {
    colado.current = true;
    c.enviar(p, raioX);
    aoEnviado();
  };

  const alternarHistorico = () => {
    if (estreito) return setGaveta(true);
    localStorage.setItem('folha.copiloto.historico', recolhido ? 'aberto' : 'fechado');
    setRecolhido(!recolhido);
  };
  const comColuna = !estreito && !recolhido;

  return (
    <div className={`cop-chat ${comColuna ? '' : 'sem-coluna'}`}>
      {comColuna && (
        <aside aria-label="Conversas desta empresa e competência">
          <Historico conversa={c} />
        </aside>
      )}
      {estreito && (
        <Gaveta aberto={gaveta} titulo="Conversas" aoFechar={() => setGaveta(false)}>
          <Historico conversa={c} aoEscolher={() => setGaveta(false)} />
        </Gaveta>
      )}
      <section className="cop-conversa" aria-label="Conversa">
        <header className="cop-topo">
          <button type="button" className="botao pequeno" onClick={alternarHistorico} aria-expanded={estreito ? gaveta : !recolhido}>
            {comColuna ? <IconeColapsar size={15} /> : <IconeExpandir size={15} />}
            {comColuna ? 'Ocultar histórico' : 'Histórico'}
          </button>
          <h2 title={c.ativa?.titulo}>{c.ativa?.titulo ?? 'Nova conversa'}</h2>
          {!comColuna && (c.ativa || c.pendente) && (
            <button type="button" className="botao pequeno" onClick={c.nova}>Nova conversa</button>
          )}
        </header>
        <div
          className="cop-mensagens"
          ref={rolagem}
          onScroll={(e) => {
            const el = e.currentTarget;
            colado.current = Math.abs(el.scrollTop - alvo.current) < 40 || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          role="region"
          aria-label="Mensagens"
          tabIndex={0}
        >
          <div className="cop-coluna">
            {c.abrindo ? (
              <Skeleton tipo="tabela" linhas={4} />
            ) : (
              <>
                {vazio && <Inicio competencia={competencia} aoPerguntar={perguntar} />}
                {mensagens.map((m, i) => {
                  if (m.role === 'user') return <Pergunta key={m.id} texto={m.content} />;
                  const ultima = i === mensagens.length - 1 && !c.pendente;
                  const anterior = mensagens[i - 1]?.content;
                  return (
                    <Resposta
                      key={m.id}
                      m={m}
                      competencia={competencia}
                      aoRepetir={ultima && anterior ? () => perguntar(anterior) : undefined}
                      aoPerguntar={ultima ? perguntar : undefined}
                    />
                  );
                })}
                {c.pendente && (
                  <>
                    <Pergunta texto={c.pendente.pergunta} />
                    <RespostaPendente
                      turno={c.pendente}
                      local={motor.local}
                      aoRepetir={() => perguntar(c.pendente!.pergunta, c.pendente!.modoRaioX)}
                      aoConfigurar={motor.configurar}
                      aoUsarLocal={() => motor.mudar(true)}
                      aoRecarregar={c.ativa ? () => c.abrir(c.ativa!.id) : undefined}
                    />
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <p className="sr-only" aria-live="polite">{c.anuncio}</p>
        <Compositor
          texto={c.texto}
          mudarTexto={c.setTexto}
          enviar={() => perguntar(c.texto, modoRaioX)}
          parar={c.parar}
          respondendo={c.respondendo}
          bloqueado={c.abrindo}
          motor={motor}
        />
      </section>
    </div>
  );
}
