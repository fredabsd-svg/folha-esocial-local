// Sugestões do que ainda pode faltar, a partir do que já foi importado.
import { limiteEntrega } from '../../../../server/src/compartilhado/periodo-portal';
import { api, qs } from '../../api';
import { Carregando, Erro } from '../../componentes';
import { useCarregar } from '../../contexto';
import { data } from '../../formato';

interface Regua {
  blocos: Array<{ inicio: string; fim: string; coberto: boolean }>;
}
interface Cobertura {
  s1000: number;
  s1010: number;
  s2200: number;
}

/** Junta os trechos seguidos sem nenhum evento e corta no limite do portal. */
export function trechosSemEntrega(blocos: Regua['blocos'], limite = limiteEntrega()) {
  const trechos: Array<{ inicio: string; fim: string }> = [];
  let aberto = false;
  for (const b of blocos) {
    if (b.coberto) aberto = false;
    else if (aberto) trechos[trechos.length - 1].fim = b.fim;
    else {
      trechos.push({ inicio: b.inicio, fim: b.fim });
      aberto = true;
    }
  }
  return trechos
    .map((t) => ({ inicio: t.inicio, fim: t.fim > limite ? limite : t.fim }))
    .filter((t) => t.inicio <= t.fim)
    .reverse();
}

export function Lacunas({
  empresa,
  versao,
  desabilitado,
  aoUsar,
}: {
  empresa: string;
  versao: number;
  desabilitado: boolean;
  aoUsar: (inicio: string, fim: string) => void;
}) {
  const req = useCarregar(
    () =>
      Promise.all([
        api.get<Regua>('/api/automacao/regua-35d' + qs({ empresa, meses: 12 })),
        api.get<Cobertura>('/api/cobertura' + qs({ empresa })),
      ]),
    [empresa, versao],
  );
  const trechos = req.dados ? trechosSemEntrega(req.dados[0].blocos) : [];
  const c = req.dados?.[1];
  const faltantes = c
    ? [!c.s1000 && 'S-1000 (empregador)', !c.s1010 && 'S-1010 (rubricas)', !c.s2200 && 'S-2200 ou S-2300 (vínculos)'].filter(Boolean)
    : [];
  return (
    <section className="cartao pilha obter-lacunas" aria-labelledby="obter-lac-titulo">
      <h2 id="obter-lac-titulo">O que pode faltar buscar</h2>
      {req.erro ? (
        <Erro texto={req.erro} aoTentar={req.recarregar} />
      ) : !req.dados ? (
        <Carregando />
      ) : (
        <>
          {!!faltantes.length && (
            <p className="suave">
              Ainda não há {faltantes.join(', ')} importado. Esses eventos só vêm se a data de entrega deles estiver no
              período buscado.
            </p>
          )}
          {!trechos.length ? (
            <p className="suave">Há eventos importados em todos os trechos dos últimos 12 meses.</p>
          ) : (
            <>
              <p className="suave">Trechos dos últimos 12 meses sem nenhum evento entregue nos arquivos importados:</p>
              <ul>
                {trechos.slice(0, 4).map((t) => (
                  <li key={t.inicio}>
                    <span className="num">
                      {data(t.inicio)} a {data(t.fim)}
                    </span>
                    <button type="button" className="botao pequeno" disabled={desabilitado} onClick={() => aoUsar(t.inicio, t.fim)}>
                      Usar<span className="sr-only"> o período de {data(t.inicio)} a {data(t.fim)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="legenda">Um trecho vazio pode ser apenas um período sem entregas.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
