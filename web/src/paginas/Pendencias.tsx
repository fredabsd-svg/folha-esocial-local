import { useMemo, useState } from 'react';
import { api, qs } from '../api';
import { Erro, Etiqueta, SemEmpresa, Skeleton, Valor, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { qtd, competencia as fmtComp, cpf as fmtCpf } from '../formato';
import { IconeAlerta, IconeRelatorio } from '../icones';
import {
  ASSUNTOS,
  GRAVIDADE,
  montarItens,
  type Assunto,
  type Gravidade,
  type ItemPendencia,
  type RespostaPendencias,
} from './pendencias-modelo';
import './Pendencias.css';

const LOTE = 30;

interface Grupo {
  id: string;
  titulo: string;
  porque?: string;
  cpf?: string;
  itens: ItemPendencia[];
}

function agrupar(itens: ItemPendencia[], por: 'assunto' | 'pessoa'): Grupo[] {
  const mapa = new Map<string, Grupo>();
  for (const it of itens) {
    const id = por === 'assunto' ? it.assunto : (it.cpf ?? it.nome ?? '');
    let g = mapa.get(id);
    if (!g) {
      g =
        por === 'assunto'
          ? { id, ...ASSUNTOS[it.assunto], itens: [] }
          : { id: id || 'empresa', titulo: it.nome ?? (it.cpf ? fmtCpf(it.cpf) : 'Empresa e competência'), cpf: it.cpf, itens: [] };
      mapa.set(id, g);
    }
    g.itens.push(it);
  }
  const grupos = [...mapa.values()];
  if (por === 'assunto') {
    const ordem = Object.keys(ASSUNTOS);
    grupos.sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id));
  }
  return grupos;
}

function abrirDemonstrativo(cpf: string) {
  try {
    sessionStorage.setItem('folha.trabalhador', cpf);
  } catch {
    /* sem armazenamento */
  }
  window.location.hash = '#/relatorios/extrato/previa';
}

function perguntar(it: ItemPendencia, comp: string) {
  // Sem CPF na pergunta: o texto pode seguir para um provedor externo.
  const quem = it.nome ? ` de ${it.nome}` : '';
  const sobre = it.demonstrativo && !it.texto.includes(it.demonstrativo) ? ` (demonstrativo ${it.demonstrativo})` : '';
  try {
    sessionStorage.setItem('folha.copiloto.pergunta', `Na competência ${fmtComp(comp)}, explique esta pendência${quem}: ${it.texto}${sobre}. O que devo conferir?`);
  } catch {
    /* sem armazenamento */
  }
  window.location.hash = '#/copiloto/chat';
}

const SEM_XML: Assunto[] = ['divergencia', 'conferencia', 'dados', 'outros', 'duplicidade'];
const COMPLEMENTA: Assunto[] = ['dados', 'vinculo', 'tabelas'];

function Item({ it, comp, mostrarNome, mostrarPorque }: { it: ItemPendencia; comp: string; mostrarNome: boolean; mostrarPorque: boolean }) {
  const temValores = it.calculado !== undefined && it.calculado !== null;
  return (
    <li className={`pend-item pend-${it.gravidade}`}>
      <div className="pend-texto">
        <div className="pend-quem">
          <Etiqueta classe={GRAVIDADE[it.gravidade].classe}>{GRAVIDADE[it.gravidade].rotulo}</Etiqueta>
          {mostrarNome &&
            (it.cpf ? (
              <a href={`#/trabalhadores/${it.cpf}`}>{it.nome ?? fmtCpf(it.cpf)}</a>
            ) : (
              <strong>{it.nome ?? 'Empresa'}</strong>
            ))}
        </div>
        <p>{it.texto}</p>
        {mostrarPorque && it.porque && <p className="legenda">{it.porque}</p>}
      </div>

      {temValores && (
        <dl className="pend-valores">
          <div>
            <dt>Calculado</dt>
            <dd><Valor c={it.calculado} f="moeda" /></dd>
          </div>
          <div>
            <dt>Informado no XML</dt>
            <dd>{it.informado === undefined || it.informado === null ? <span className="suave">não informado</span> : <Valor c={it.informado} f="moeda" />}</dd>
          </div>
          {it.diferenca !== undefined && it.diferenca !== null && (
            <div>
              <dt title="Valor informado no XML menos o valor calculado pelo sistema">Diferença (XML − calculado)</dt>
              <dd><Valor c={it.diferenca} f="moeda" /></dd>
            </div>
          )}
        </dl>
      )}

      <div className="pend-acoes">
        {it.cpf && (it.demonstrativo || it.assunto === 'divergencia' || it.assunto === 'conferencia') && (
          <button type="button" className="botao pequeno primario" onClick={() => abrirDemonstrativo(it.cpf!)}>
            Abrir demonstrativo
          </button>
        )}
        {COMPLEMENTA.includes(it.assunto) && <a className="botao pequeno" href="#/complementos">Complementar</a>}
        {!SEM_XML.includes(it.assunto) && <a className="botao pequeno" href="#/obter">Obter XML</a>}
        {it.assunto === 'duplicidade' && <a className="botao pequeno" href="#/eventos">Ver eventos</a>}
        <button type="button" className="botao pequeno" onClick={() => perguntar(it, comp)}>
          Perguntar ao Copiloto
        </button>
      </div>
    </li>
  );
}

function GrupoPendencias({ g, comp, por }: { g: Grupo; comp: string; por: 'assunto' | 'pessoa' }) {
  const [limite, setLimite] = useState(LOTE);
  return (
    <section className="cartao pend-grupo">
      <div className="pend-grupo-topo">
        <h2>
          {g.cpf ? <a href={`#/trabalhadores/${g.cpf}`}>{g.titulo}</a> : g.titulo}
          <span className="pend-conta num">{g.itens.length}</span>
        </h2>
        {g.porque && <p className="legenda">{g.porque}</p>}
      </div>
      <ul className="pend-lista">
        {g.itens.slice(0, limite).map((it) => (
          <Item key={it.id} it={it} comp={comp} mostrarNome={por === 'assunto'} mostrarPorque />
        ))}
      </ul>
      {g.itens.length > limite && (
        <button type="button" className="botao pequeno" onClick={() => setLimite((l) => l + 100)}>
          Mostrar mais ({g.itens.length - limite} restantes)
        </button>
      )}
    </section>
  );
}

export function Pendencias() {
  const { empresa, competencia, versaoDados } = useApp();
  const r = useCarregar(
    async () => {
      if (!empresa || !competencia) return null;
      const [resposta, pessoas] = await Promise.all([
        api.get<RespostaPendencias>(`/api/pendencias${qs({ empresa, competencia })}`),
        api.get<Array<{ cpf: string; nome: { v: unknown } }>>(`/api/trabalhadores${qs({ empresa, competencia })}`),
      ]);
      return { chave: `${empresa}|${competencia}`, itens: montarItens(resposta, pessoas) };
    },
    [empresa, competencia, versaoDados],
  );

  const [gravidade, setGravidade] = useState<Gravidade | ''>('');
  const [busca, setBusca] = useState('');
  const [por, setPor] = useState<'assunto' | 'pessoa'>('assunto');

  // Ignora o resultado da competência anterior enquanto a nova carrega.
  const itens = r.dados?.chave === `${empresa}|${competencia}` ? r.dados.itens : null;

  const contagem = useMemo(() => {
    const c = { corrigir: 0, resolver: 0, conferir: 0, pessoas: 0, empresaAcao: 0 };
    const pessoas = new Set<string>();
    for (const it of itens ?? []) {
      c[it.gravidade]++;
      if (it.gravidade === 'conferir') continue;
      if (it.cpf || it.nome) pessoas.add(it.cpf ?? it.nome!);
      else c.empresaAcao++;
    }
    c.pessoas = pessoas.size;
    return c;
  }, [itens]);

  const grupos = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const filtrados = (itens ?? []).filter(
      (it) =>
        (!gravidade || it.gravidade === gravidade) &&
        (!termo || `${it.nome ?? ''} ${it.cpf ?? ''} ${it.texto} ${ASSUNTOS[it.assunto].titulo}`.toLowerCase().includes(termo)),
    );
    return agrupar(filtrados, por);
  }, [itens, gravidade, busca, por]);

  if (!empresa) return <SemEmpresa />;

  const aResolver = contagem.corrigir + contagem.resolver;
  const origem = [
    contagem.pessoas ? `${qtd(contagem.pessoas, 'trabalhador', 'trabalhadores')}` : '',
    contagem.empresaAcao ? `${contagem.empresaAcao} da empresa ou competência` : '',
  ].filter(Boolean).join(' e ');

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Pendências{competencia ? ` de ${fmtComp(competencia)}` : ''}</h1>
          {itens && (
            <p>
              {aResolver
                ? `${aResolver} ${aResolver === 1 ? 'item pede' : 'itens pedem'} ação (${origem}).`
                : 'Nada pede ação nos arquivos importados.'}
              {contagem.conferir ? ` ${contagem.conferir} ${contagem.conferir === 1 ? 'ponto' : 'pontos'} para conferir.` : ''}
            </p>
          )}
        </div>
        <div className="barra-acoes">
          <a className="botao" href="#/relatorios/eventos_ausentes"><IconeRelatorio size={15} />Relatório de ausentes</a>
          <a className="botao" href="#/relatorios/divergencias"><IconeAlerta size={15} />Relatório de divergências</a>
        </div>
      </div>

      {r.erro ? (
        <Erro texto={r.erro} aoTentar={r.recarregar} />
      ) : !competencia ? (
        <Vazio titulo="Nenhuma competência para conferir" descricao="Importe os eventos periódicos (S-1200) desta empresa." acao={<a className="botao primario" href="#/importacoes">Importar XMLs</a>} />
      ) : !itens ? (
        <Skeleton tipo="tabela" linhas={6} />
      ) : (
        <>
          <div className="pend-barra">
            <div className="pend-filtros" role="group" aria-label="Filtrar por gravidade">
              {(['', 'corrigir', 'resolver', 'conferir'] as const).map((g) => (
                <button
                  key={g || 'todas'}
                  type="button"
                  className={`botao pequeno ${gravidade === g ? 'primario' : ''}`}
                  aria-pressed={gravidade === g}
                  onClick={() => setGravidade(g)}
                >
                  {g ? GRAVIDADE[g].rotulo : 'Todas'} <span className="num">({g ? contagem[g] : itens.length})</span>
                </button>
              ))}
            </div>
            <div className="pend-controles">
              <label className="sr-only" htmlFor="pend-busca">Buscar pendência</label>
              <input id="pend-busca" type="search" placeholder="Trabalhador, CPF ou assunto…" value={busca} onChange={(e) => setBusca(e.target.value)} />
              <label className="sr-only" htmlFor="pend-por">Agrupar por</label>
              <select id="pend-por" value={por} onChange={(e) => setPor(e.target.value === 'pessoa' ? 'pessoa' : 'assunto')}>
                <option value="assunto">Agrupar por o que resolver</option>
                <option value="pessoa">Agrupar por trabalhador</option>
              </select>
            </div>
          </div>

          {grupos.length ? (
            grupos.map((g) => <GrupoPendencias key={`${por}-${g.id}`} g={g} comp={competencia} por={por} />)
          ) : itens.length ? (
            <Vazio titulo="Nenhuma pendência com esses filtros" acao={<button type="button" className="botao" onClick={() => { setGravidade(''); setBusca(''); }}>Limpar filtros</button>} />
          ) : (
            <Vazio titulo="Nenhuma pendência encontrada" descricao="Os arquivos importados desta competência não geraram avisos." />
          )}
        </>
      )}
    </>
  );
}
