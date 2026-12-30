import { useEffect, useRef, useState } from 'react';
import { api, ErroApi, qs } from '../../api';
import { useCarregar } from '../../contexto';
import { conversarAoVivo } from './fluxo';
import { nomeConsulta, textoSimples } from './textos';
import type { Conversa, ResumoConversa, TurnoPendente } from './tipos';

export const focarCampo = () => requestAnimationFrame(() => document.getElementById('copiloto-input')?.focus());

/** Estado da conversa da empresa e competência atuais. Sobrevive à troca de abas. */
export function useConversa(
  empresa: string,
  competencia: string,
  motor: { local: boolean; moduloCodigo: string },
  avisar: (texto: string, tipo?: 'sucesso' | 'erro') => void,
) {
  const escopo = qs({ empresa, competencia });
  const [ativa, setAtiva] = useState<Conversa>();
  const [pendente, setPendente] = useState<TurnoPendente | null>(null);
  const [texto, setTexto] = useState('');
  const [anuncio, setAnuncio] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const [busca, setBusca] = useState('');
  const [buscaEfetiva, setBuscaEfetiva] = useState('');
  const controle = useRef<AbortController | null>(null);
  const abertura = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setBuscaEfetiva(busca.trim()), 250);
    return () => clearTimeout(t);
  }, [busca]);
  const lista = useCarregar(
    () => (empresa
      ? api.get<ResumoConversa[]>('/api/copiloto/conversas' + qs({ empresa, competencia, q: buscaEfetiva }))
      : Promise.resolve([])),
    [empresa, competencia, buscaEfetiva],
  );

  useEffect(() => () => controle.current?.abort(), []);

  const respondendo = pendente?.estado === 'respondendo';

  /** Descarta a resposta em andamento sem preservar o parcial (troca de conversa). */
  const abandonar = () => {
    controle.current?.abort();
    controle.current = null;
    setPendente(null);
  };

  const enviar = async (pergunta: string, modoRaioX = false) => {
    const limpa = pergunta.trim();
    if (!limpa || respondendo || abrindo || !empresa) return;
    const ctrl = new AbortController();
    controle.current = ctrl;
    const turno: TurnoPendente = { pergunta: limpa, parcial: '', passos: [], estado: 'respondendo', modoRaioX };
    setPendente(turno);
    setTexto('');
    setAnuncio('');
    focarCampo();

    // Agrupa os pedaços para não redesenhar a tela a cada palavra recebida.
    let agendado = 0;
    const publicar = () => {
      agendado ||= window.setTimeout(() => {
        agendado = 0;
        if (controle.current === ctrl) setPendente({ ...turno, passos: [...turno.passos] });
      }, 60);
    };

    try {
      const resp = await conversarAoVivo(
        {
          empresa,
          competencia: competencia || undefined,
          salvarHistorico: true,
          conversaId: ativa?.id,
          revisao: ativa?.revisao,
          local: motor.local,
          moduloCodigo: motor.local ? undefined : motor.moduloCodigo || undefined,
          mensagens: [{ role: 'user', content: limpa }],
          modoRaioX,
        },
        ctrl.signal,
        (e) => {
          if (e.tipo === 'texto') turno.parcial += e.delta;
          else if (e.tipo === 'descartar_texto') turno.parcial = '';
          else if (e.tipo === 'etapa') turno.passos.push({ id: 'etapa' + turno.passos.length, texto: e.mensagem, estado: 'feito' });
          else if (e.tipo === 'ferramenta_inicio')
            turno.passos.push({ id: e.id, texto: 'Consultando ' + nomeConsulta(e.nome, competencia), estado: 'andando' });
          else {
            const i = turno.passos.findIndex((p) => p.id === e.id && p.estado === 'andando');
            if (i >= 0) turno.passos[i] = { ...turno.passos[i], estado: e.erro ? 'erro' : 'feito' };
          }
          publicar();
        },
      );
      lista.recarregar();
      if (controle.current !== ctrl) return;
      setAtiva(resp.conversa);
      setPendente(null);
      const resposta = resp.conversa.mensagens.at(-1);
      setAnuncio('Resposta do Copiloto: ' + textoSimples(resposta?.content ?? '') +
        (resposta?.verificacao?.status === 'atencao' ? ' Atenção: há valores a conferir.' : ''));
    } catch (e) {
      // Parar e trocar de conversa já cuidam do estado.
      if (controle.current !== ctrl || ctrl.signal.aborted) return;
      setPendente({ ...turno, estado: 'erro', erro: (e as Error).message, status: e instanceof ErroApi ? e.status : undefined });
      setTexto((atual) => atual || limpa);
      lista.recarregar();
    } finally {
      clearTimeout(agendado);
      if (controle.current === ctrl) {
        controle.current = null;
        focarCampo();
      }
    }
  };

  const abrir = async (id: string) => {
    const seq = ++abertura.current;
    abandonar();
    setAbrindo(true);
    setAnuncio('');
    try {
      const c = await api.get<Conversa>(`/api/copiloto/conversas/${id}${escopo}`);
      if (seq !== abertura.current) return;
      setAtiva(c);
      setTexto('');
      focarCampo();
    } catch (e) {
      avisar((e as Error).message, 'erro');
    } finally {
      if (seq === abertura.current) setAbrindo(false);
    }
  };

  const parar = () => {
    controle.current?.abort();
    controle.current = null;
    setPendente((p) => p && {
      ...p,
      estado: 'parado',
      passos: p.passos.map((s) => (s.estado === 'andando' ? { ...s, estado: 'erro' } : s)),
    });
    setAnuncio('Resposta interrompida.');
    focarCampo();
    // A resposta pode ter sido gravada no instante da parada: confere antes do próximo envio.
    setTimeout(async () => {
      lista.recarregar();
      if (!ativa) return;
      const atual = await api.get<Conversa>(`/api/copiloto/conversas/${ativa.id}${escopo}`).catch(() => null);
      if (atual && atual.revisao !== ativa.revisao) {
        setAtiva(atual);
        setPendente(null);
      }
    }, 400);
  };

  const nova = () => {
    abertura.current++;
    abandonar();
    setAbrindo(false);
    setAtiva(undefined);
    setTexto('');
    setAnuncio('');
    focarCampo();
  };

  const renomear = async (c: ResumoConversa, titulo: string) => {
    try {
      await api.put(`/api/copiloto/conversas/${c.id}${escopo}`, { titulo, revisao: c.revisao });
      setAtiva((a) => (a?.id === c.id ? { ...a, titulo } : a));
      lista.recarregar();
      return true;
    } catch (e) {
      avisar((e as Error).message, 'erro');
      return false;
    }
  };

  const excluir = async (c: ResumoConversa) => {
    try {
      await api.del(`/api/copiloto/conversas/${c.id}${qs({ empresa, competencia, revisao: c.revisao })}`);
      if (ativa?.id === c.id) nova();
      lista.recarregar();
      avisar('Conversa excluída.', 'sucesso');
    } catch (e) {
      avisar((e as Error).message, 'erro');
    }
  };

  return {
    ativa, pendente, respondendo, abrindo, texto, setTexto, anuncio, busca, setBusca, lista,
    enviar, parar, nova, abrir, renomear, excluir,
  };
}

export type EstadoConversa = ReturnType<typeof useConversa>;
