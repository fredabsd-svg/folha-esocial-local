/**
 * Renderizador de markdown para respostas do Copiloto. Gera somente elementos React
 * (nunca HTML cru) porque o texto pode vir de um modelo externo.
 */
import { memo, type ReactNode } from 'react';

const INLINE =
  /(`[^`\n]+`)|(\*\*[^\n]+?\*\*)|\[(XML|CALC|COMP|AUSENTE)\]|\[([^\]\n]{1,200})\]\(([^()\s]{1,500})\)|(\*[^*\s][^*\n]*\*)|((?:https:\/\/|#\/)[^\s<>()[\]`*|]+)/g;

const SELOS: Record<string, [string, string]> = {
  XML: ['xml', 'Veio do XML importado'],
  CALC: ['calc', 'Calculado pelo sistema'],
  COMP: ['comp', 'Complementado pelo escritório'],
  AUSENTE: ['ausente', 'Ausente nos dados disponíveis'],
};

export function Selo({ nome }: { nome: string }) {
  const [classe, titulo] = SELOS[nome];
  return <span className={`cop-selo ${classe}`} title={titulo}>{nome}</span>;
}

/** Só rotas internas e endereços https viram link. */
function ligacao(url: string, rotulo: ReactNode, chave: number): ReactNode {
  if (url.startsWith('#/')) return <a key={chave} href={url}>{rotulo}</a>;
  if (/^https:\/\//i.test(url))
    return <a key={chave} href={url} title={url} target="_blank" rel="noopener noreferrer">{rotulo}</a>;
  return <span key={chave}>{rotulo}</span>;
}

function inline(texto: string): ReactNode[] {
  const saida: ReactNode[] = [];
  let ultimo = 0;
  for (const m of texto.matchAll(INLINE)) {
    const [tudo, codigo, negrito, selo, rotulo, url, italico, solto] = m;
    const k = m.index;
    if (k > ultimo) saida.push(texto.slice(ultimo, k));
    ultimo = k + tudo.length;
    if (codigo) saida.push(<code key={k}>{codigo.slice(1, -1)}</code>);
    else if (negrito) saida.push(<strong key={k}>{inline(negrito.slice(2, -2))}</strong>);
    else if (selo) saida.push(<Selo key={k} nome={selo} />);
    else if (url) saida.push(ligacao(url, inline(rotulo), k));
    else if (italico) saida.push(<em key={k}>{inline(italico.slice(1, -1))}</em>);
    else {
      const limpo = solto.replace(/[.,;:!?]+$/, '');
      saida.push(ligacao(limpo, limpo, k));
      ultimo = k + limpo.length;
    }
  }
  if (ultimo < texto.length) saida.push(texto.slice(ultimo));
  return saida;
}

const ITEM = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
const SEPARADOR = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;
const NUMERO = /^\(?[-+]?\s*(R\$\s*)?[-+]?\d[\d.]*(,\d+)?\s*%?\)?(\s*\[(XML|CALC|COMP|AUSENTE)\])?$/;
const SEM_VALOR = /^(|—|-|\[AUSENTE\])$/;

const celulas = (linha: string) =>
  linha.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const semEnfase = (t: string) => t.replace(/\*\*/g, '');

function Tabela({ linhas }: { linhas: string[] }) {
  const cab = celulas(linhas[0]);
  const corpo = linhas.slice(2).map(celulas);
  const numerica = cab.map((_, i) => {
    const col = corpo.map((l) => semEnfase(l[i] ?? ''));
    return col.some((c) => NUMERO.test(c)) && col.every((c) => NUMERO.test(c) || SEM_VALOR.test(c));
  });
  return (
    <div className="cop-tabela" role="region" aria-label="Tabela da resposta" tabIndex={0}>
      <table className="dados">
        <thead>
          <tr>{cab.map((c, i) => <th key={i} className={numerica[i] ? 'dir' : undefined}>{inline(c)}</th>)}</tr>
        </thead>
        <tbody>
          {corpo.map((l, j) => (
            <tr key={j}>
              {cab.map((_, i) => <td key={i} className={numerica[i] ? 'dir num' : undefined}>{inline(l[i] ?? '')}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Lista({ itens }: { itens: { nivel: number; ordenada: boolean; texto: string; numero: number }[] }) {
  const base = itens[0].nivel;
  const blocos: { texto: string; filhos: typeof itens }[] = [];
  for (const it of itens) {
    if (it.nivel > base && blocos.length) blocos[blocos.length - 1].filhos.push(it);
    else blocos.push({ texto: it.texto, filhos: [] });
  }
  const conteudo = blocos.map((b, i) => (
    <li key={i}>
      {inline(b.texto)}
      {b.filhos.length > 0 && <Lista itens={b.filhos} />}
    </li>
  ));
  return itens[0].ordenada ? <ol start={itens[0].numero}>{conteudo}</ol> : <ul>{conteudo}</ul>;
}

export const Markdown = memo(function Markdown({ texto }: { texto: string }) {
  const linhas = texto.replace(/\r\n?/g, '\n').split('\n');
  const blocos: ReactNode[] = [];
  const inicioDeBloco = (i: number) => {
    const l = linhas[i].trim();
    return !l || /^(#{1,4}\s|```|>)/.test(l) || ITEM.test(linhas[i]) ||
      (l.includes('|') && SEPARADOR.test(linhas[i + 1]?.trim() ?? ''));
  };
  let i = 0;
  while (i < linhas.length) {
    const linha = linhas[i].trim();
    const k = i;
    const titulo = /^(#{1,4})\s+(.+)$/.exec(linha);
    if (!linha) i++;
    else if (linha.startsWith('```')) {
      const codigo: string[] = [];
      for (i++; i < linhas.length && !linhas[i].trim().startsWith('```'); i++) codigo.push(linhas[i]);
      i++;
      blocos.push(<pre key={k} tabIndex={0}><code>{codigo.join('\n')}</code></pre>);
    } else if (titulo) {
      i++;
      const T = titulo[1].length <= 2 ? 'h3' : 'h4';
      blocos.push(<T key={k}>{inline(titulo[2])}</T>);
    } else if (/^(-{3,}|\*{3,})$/.test(linha)) {
      i++;
      blocos.push(<hr key={k} />);
    } else if (linha.includes('|') && SEPARADOR.test(linhas[i + 1]?.trim() ?? '')) {
      const tabela = [linha, linhas[i + 1]];
      for (i += 2; i < linhas.length && linhas[i].includes('|'); i++) tabela.push(linhas[i]);
      blocos.push(<Tabela key={k} linhas={tabela} />);
    } else if (ITEM.test(linhas[i])) {
      const itens: Parameters<typeof Lista>[0]['itens'] = [];
      let m: RegExpExecArray | null;
      while (i < linhas.length && (m = ITEM.exec(linhas[i]))) {
        itens.push({ nivel: m[1].length >= 2 ? 1 : 0, ordenada: /\d/.test(m[2]), texto: m[3], numero: parseInt(m[2], 10) || 1 });
        i++;
      }
      blocos.push(<Lista key={k} itens={itens} />);
    } else if (linha.startsWith('>')) {
      const cita: string[] = [];
      for (; i < linhas.length && linhas[i].trim().startsWith('>'); i++) cita.push(linhas[i].trim().replace(/^>\s?/, ''));
      blocos.push(<blockquote key={k}>{inline(cita.join(' '))}</blockquote>);
    } else {
      const parag = [linha];
      for (i++; i < linhas.length && !inicioDeBloco(i); i++) parag.push(linhas[i].trim());
      blocos.push(<p key={k}>{parag.map((p, j) => <span key={j}>{j > 0 && <br />}{inline(p)}</span>)}</p>);
    }
  }
  return <div className="cop-texto">{blocos}</div>;
});
