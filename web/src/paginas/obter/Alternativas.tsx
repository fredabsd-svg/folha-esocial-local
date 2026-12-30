// Caminhos alternativos: importar o ZIP baixado à mão ou pela pasta monitorada.
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Carregando, Dropzone, Erro, Etiqueta } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, bytes, dataHora } from '../../formato';
import type { Portal } from './tipos';

interface Pasta {
  config: { caminho?: string; ativo: boolean; autoImportar: boolean; ativadoEm?: string };
  arquivos: Array<{ nome: string; tamanho: number; modificadoEm: string; jaImportado: boolean; importacaoId?: number }>;
}

export function ImportarZip({
  portal,
  erroPortal,
  vinculo,
  importando,
  aoEnviar,
}: {
  portal: Portal | null;
  erroPortal: string | null;
  vinculo: number | null;
  importando: boolean;
  aoEnviar: (arquivos: FileList | File[]) => void;
}) {
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    if (vinculo) setAberto(true);
  }, [vinculo]);
  return (
    <details className="cartao obter-alternativa" open={aberto} onToggle={(e) => setAberto(e.currentTarget.open)}>
      <summary>
        <h2>Importar um ZIP ou XML que você já baixou</h2>
        {vinculo && <Etiqueta classe="info">Pedido nº {vinculo}</Etiqueta>}
      </summary>
      <Dropzone
        onFiles={aoEnviar}
        accept=".zip,.xml"
        multiple
        carregando={importando}
        titulo={importando ? 'Importando arquivos…' : 'Arraste o ZIP/XML baixado aqui ou clique para escolher'}
        subtitulo={
          vinculo ? `Será vinculado ao pedido nº ${vinculo}.` : 'Os arquivos originais são preservados cifrados sem alteração.'
        }
      />
      <h3>Como baixar direto no portal</h3>
      {erroPortal ? (
        <Erro texto={erroPortal} />
      ) : !portal ? (
        <Carregando />
      ) : (
        <>
          <ol className="obter-lista">
            <li>Faça login pelo Gov.br e selecione o perfil e o empregador conferidos.</li>
            {portal.orientacoes.itens.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
            <li>Volte aqui e importe o ZIP baixado, ou use a pasta monitorada.</li>
          </ol>
          <p className="legenda">
            Fonte das orientações: {portal.orientacoes.fonte}.{' '}
            <a href={portal.urlDocumentacao} target="_blank" rel="noopener noreferrer">
              Documentação oficial
            </a>
          </p>
        </>
      )}
    </details>
  );
}

export function PastaMonitorada() {
  const { notificar, dadosAlterados } = useApp();
  const pasta = useCarregar(() => api.get<Pasta>('/api/pasta'), []);
  const [caminho, setCaminho] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    if (pasta.dados?.config.caminho) setCaminho(pasta.dados.config.caminho);
  }, [pasta.dados?.config.caminho]);
  useEffect(() => {
    if (!pasta.dados?.config.ativo) return;
    const t = window.setInterval(() => pasta.recarregar(), 10000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasta.dados?.config.ativo]);

  const salvar = async (c: Record<string, unknown>) => {
    try {
      await api.put('/api/pasta', c);
      pasta.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };
  const importar = async () => {
    setOcupado(true);
    try {
      const r = await api.post<unknown[]>('/api/pasta/importar', { arquivos: sel });
      notificar(`${qtd(r.length, 'arquivo importado', 'arquivos importados')} da pasta.`);
      setSel([]);
      dadosAlterados();
      pasta.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const cfg = pasta.dados?.config;
  return (
    <details className="cartao obter-alternativa">
      <summary>
        <h2>Pasta monitorada</h2>
        {cfg?.ativo ? <Etiqueta classe="ok">Ativa</Etiqueta> : <Etiqueta classe="neutra">Inativa</Etiqueta>}
      </summary>
      <p className="suave">
        Indique a pasta onde o navegador salva os downloads. O sistema lista os ZIP/XML encontrados para você importar. Os arquivos da pasta nunca são alterados, movidos ou apagados.
      </p>
      <div className="linha obter-pasta-form">
        <div className="campo obter-pasta-caminho">
          <label htmlFor="pasta-caminho">Caminho da pasta</label>
          <input
            id="pasta-caminho"
            type="text"
            placeholder="Ex.: C:\Users\seu.usuario\Downloads"
            value={caminho}
            onChange={(e) => setCaminho(e.target.value)}
          />
        </div>
        <button type="button" className="botao" onClick={() => salvar({ caminho })} disabled={!caminho.trim()}>
          Salvar pasta
        </button>
        <button type="button" className="botao" onClick={() => salvar({ ativo: !cfg?.ativo })} disabled={!cfg?.caminho}>
          {cfg?.ativo ? 'Desativar' : 'Ativar'}
        </button>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={!!cfg?.autoImportar}
            onChange={(e) => salvar({ autoImportar: e.target.checked })}
            disabled={!cfg?.ativo}
          />
          <span>Importar automaticamente arquivos novos</span>
        </label>
      </div>
      {pasta.erro && <Erro texto={pasta.erro} />}
      {cfg?.caminho && (
        <div className="pilha">
          {!pasta.dados?.arquivos.length ? (
            <p className="suave">Nenhum ZIP/XML na pasta.</p>
          ) : (
            <>
              <div className="tabela-rolagem obter-pasta-lista">
                <table className="dados">
                  <thead>
                    <tr>
                      <th><span className="sr-only">Selecionar</span></th>
                      <th>Arquivo</th>
                      <th className="dir">Tamanho</th>
                      <th>Modificado</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pasta.dados.arquivos.map((a) => (
                      <tr key={a.nome}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${a.nome}`}
                            checked={sel.includes(a.nome)}
                            onChange={(e) => setSel(e.target.checked ? [...sel, a.nome] : sel.filter((x) => x !== a.nome))}
                          />
                        </td>
                        <td className="obter-arquivo">{a.nome}</td>
                        <td className="dir num">{bytes(a.tamanho)}</td>
                        <td className="num">{dataHora(a.modificadoEm)}</td>
                        <td>
                          {a.jaImportado ? (
                            <a href={`#/importacoes/${a.importacaoId}`}>
                              <Etiqueta classe="ok">Já importado</Etiqueta>
                            </a>
                          ) : (
                            <Etiqueta classe="info">Novo</Etiqueta>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="linha fim">
                <button type="button" className="botao primario" disabled={!sel.length || ocupado} onClick={importar}>
                  {ocupado ? 'Importando…' : `Importar ${qtd(sel.length, 'selecionado', 'selecionados')}`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </details>
  );
}
