/** Mostra o retorno de um serviço externo como lista e tabela; o JSON completo fica recolhido. */
const rotulo = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

const simples = (v: unknown) => v === null || typeof v !== 'object';

function texto(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (typeof v === 'number') return v.toLocaleString('pt-BR');
  return typeof v === 'string' ? v : JSON.stringify(v);
}

export function Resultado({ dados }: { dados: unknown }) {
  const obj = dados && typeof dados === 'object' && !Array.isArray(dados) ? (dados as Record<string, unknown>) : { resultado: dados };
  // Conteúdo de PDF em base64 não é leitura: o botão de baixar cuida dele.
  const campos = Object.entries(obj).filter(([k]) => !/base64|^pdf$/i.test(k));
  return (
    <div className="pilha">
      <dl className="detalhes">
        {campos
          .filter(([, v]) => simples(v))
          .map(([k, v]) => (
            <div key={k} className="auto-par">
              <dt>{rotulo(k)}</dt>
              <dd>{texto(v)}</dd>
            </div>
          ))}
      </dl>
      {campos.map(([k, v]) => {
        if (!Array.isArray(v) || !v.length) return null;
        if (v.every(simples)) {
          return (
            <p key={k} className="pequeno">
              <strong>{rotulo(k)}:</strong> {v.map(texto).join('; ')}
            </p>
          );
        }
        const linhas = v.slice(0, 50) as Array<Record<string, unknown>>;
        const colunas = Object.keys(linhas[0] ?? {}).filter((c) => simples(linhas[0][c]));
        return (
          <div key={k} className="tabela-rolagem">
            <table className="dados">
              <caption>{rotulo(k)}</caption>
              <thead>
                <tr>
                  {colunas.map((c) => (
                    <th key={c}>{rotulo(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhas.map((l, i) => (
                  <tr key={i}>
                    {colunas.map((c) => (
                      <td key={c}>{texto(l[c])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      <details className="auto-detalhe">
        <summary>Resposta completa (técnica)</summary>
        <pre className="json-preview">{JSON.stringify(dados, (k, v) => (/base64|^pdf$/i.test(k) ? '(arquivo)' : v), 2)}</pre>
      </details>
    </div>
  );
}
