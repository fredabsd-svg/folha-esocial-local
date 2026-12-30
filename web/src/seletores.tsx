import { useEffect, useMemo, useRef, useState } from 'react';
import { semAcento } from './busca';
import type { Empresa } from './contexto';
import { competencia as fmtComp, documentoEmpresa } from './formato';
import { IconeSeta } from './icones';

const nomeDe = (e: Empresa) => e.razao_social ?? 'Sem razão social';
const docDe = (e: Empresa) => documentoEmpresa(e.chave, e.documento_completo);

/** Até esta quantidade a lista simples basta; acima dela o escritório precisa procurar. */
const LIMITE_LISTA_SIMPLES = 8;

export function SeletorEmpresa({
  empresas,
  atual,
  aoEscolher,
}: {
  empresas: Empresa[];
  atual: string;
  aoEscolher: (chave: string) => void;
}) {
  const escolhida = empresas.find((e) => e.chave === atual);
  const titulo = escolhida ? `${nomeDe(escolhida)} — ${docDe(escolhida)}` : 'Nenhuma empresa importada';

  if (empresas.length <= LIMITE_LISTA_SIMPLES) {
    return (
      <div className="seletor-inline seletor-empresa">
        <label htmlFor="sel-empresa">Empresa</label>
        <select id="sel-empresa" value={atual} title={titulo} onChange={(e) => aoEscolher(e.target.value)}>
          {!empresas.length && <option value="">Nenhuma empresa importada</option>}
          {empresas.map((e) => (
            <option key={e.chave} value={e.chave}>
              {`${nomeDe(e)} — ${docDe(e)}`}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return <SeletorComBusca empresas={empresas} atual={atual} titulo={titulo} aoEscolher={aoEscolher} />;
}

function SeletorComBusca({
  empresas,
  atual,
  titulo,
  aoEscolher,
}: {
  empresas: Empresa[];
  atual: string;
  titulo: string;
  aoEscolher: (chave: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [consulta, setConsulta] = useState('');
  const [ativo, setAtivo] = useState(0);
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLUListElement>(null);

  const filtradas = useMemo(() => {
    const termos = semAcento(consulta).split(/\s+/).filter(Boolean);
    return empresas.filter((e) => {
      const alvo = semAcento(`${nomeDe(e)} ${e.nome_fantasia ?? ''} ${docDe(e)} ${e.documento_completo ?? ''} ${e.chave}`);
      const digitos = alvo.replace(/[.\-/]/g, '');
      return termos.every((t) => alvo.includes(t) || (/^[\d.\-/]+$/.test(t) && digitos.includes(t.replace(/[.\-/]/g, ''))));
    });
  }, [empresas, consulta]);

  useEffect(() => {
    lista.current?.querySelector('.ativa')?.scrollIntoView({ block: 'nearest' });
  }, [ativo, aberto]);

  const abrir = () => {
    setConsulta('');
    setAtivo(Math.max(0, empresas.findIndex((e) => e.chave === atual)));
    setAberto(true);
  };
  const fechar = () => {
    setAberto(false);
    botao.current?.focus();
  };
  const escolher = (chave: string) => {
    aoEscolher(chave);
    fechar();
  };

  return (
    <div
      className="seletor-inline seletor-empresa"
      ref={raiz}
      onBlur={(e) => {
        if (!raiz.current?.contains(e.relatedTarget as Node | null)) setAberto(false);
      }}
    >
      <span className="seletor-rotulo" id="rot-empresa">
        Empresa
      </span>
      <button
        ref={botao}
        type="button"
        id="sel-empresa"
        className="emp-botao"
        title={titulo}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        aria-labelledby="rot-empresa sel-empresa"
        onClick={() => (aberto ? fechar() : abrir())}
      >
        <span>{titulo}</span>
      </button>
      {aberto && (
        <div className="emp-painel">
          <input
            type="search"
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="emp-lista"
            aria-activedescendant={filtradas[ativo] ? `emp-op-${ativo}` : undefined}
            aria-label="Buscar empresa por nome ou CNPJ"
            placeholder={`Buscar entre ${empresas.length} empresas (nome ou CNPJ)`}
            value={consulta}
            onChange={(e) => {
              setConsulta(e.target.value);
              setAtivo(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAtivo((i) => Math.min(i + 1, filtradas.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAtivo((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && filtradas[ativo]) {
                e.preventDefault();
                escolher(filtradas[ativo].chave);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                fechar();
              }
            }}
          />
          <ul className="emp-lista" id="emp-lista" role="listbox" aria-label="Empresas" ref={lista}>
            {filtradas.map((e, i) => (
              <li
                key={e.chave}
                id={`emp-op-${i}`}
                role="option"
                aria-selected={e.chave === atual}
                className={`emp-opcao ${i === ativo ? 'ativa' : ''}`}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => escolher(e.chave)}
              >
                <span>{nomeDe(e)}</span>
                <span>{docDe(e)}</span>
              </li>
            ))}
          </ul>
          {!filtradas.length && <div className="emp-vazio">Nenhuma empresa corresponde à busca.</div>}
        </div>
      )}
    </div>
  );
}

export function SeletorCompetencia({
  competencias,
  atual,
  aoEscolher,
}: {
  competencias: string[];
  atual: string;
  aoEscolher: (c: string) => void;
}) {
  const mensais = competencias.filter((c) => /^\d{4}-\d{2}$/.test(c));
  const anuais = competencias.filter((c) => /^\d{4}$/.test(c));
  // Os botões andam dentro da mesma série (mensal ou 13º), em ordem cronológica.
  const serie = [...(anuais.includes(atual) ? anuais : mensais)].sort();
  const i = serie.indexOf(atual);
  const anterior = i > 0 ? serie[i - 1] : null;
  const seguinte = i >= 0 ? (serie[i + 1] ?? null) : null;

  return (
    <div className="seletor-inline seletor-competencia">
      <label htmlFor="sel-comp">Competência</label>
      <button
        type="button"
        className="comp-passo anterior"
        disabled={!anterior}
        onClick={() => anterior && aoEscolher(anterior)}
        aria-label={anterior ? `Competência anterior: ${fmtComp(anterior)}` : 'Não há competência anterior'}
        title="Competência anterior"
      >
        <IconeSeta direcao="esq" size={15} />
      </button>
      <select id="sel-comp" value={atual} onChange={(e) => aoEscolher(e.target.value)} disabled={!competencias.length}>
        {!competencias.length && <option value="">Sem competência</option>}
        {mensais.length > 0 && (
          <optgroup label="Mensais">
            {mensais.map((c) => (
              <option key={c} value={c}>
                {fmtComp(c)}
              </option>
            ))}
          </optgroup>
        )}
        {anuais.length > 0 && (
          <optgroup label="13º salário">
            {anuais.map((c) => (
              <option key={c} value={c}>
                {fmtComp(c)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <button
        type="button"
        className="comp-passo seguinte"
        disabled={!seguinte}
        onClick={() => seguinte && aoEscolher(seguinte)}
        aria-label={seguinte ? `Competência seguinte: ${fmtComp(seguinte)}` : 'Não há competência seguinte'}
        title="Competência seguinte"
      >
        <IconeSeta size={15} />
      </button>
    </div>
  );
}
