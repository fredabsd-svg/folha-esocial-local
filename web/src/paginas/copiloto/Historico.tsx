import { useState } from 'react';
import { Erro, ModalConfirmacao } from '../../componentes';
import { dataHora } from '../../formato';
import { IconeEdicao, IconeLixeira } from '../../icones';
import type { ResumoConversa } from './tipos';
import type { EstadoConversa } from './useConversa';

export function Historico({ conversa: c, aoEscolher }: { conversa: EstadoConversa; aoEscolher?: () => void }) {
  const [renomeando, setRenomeando] = useState<ResumoConversa>();
  const [titulo, setTitulo] = useState('');
  const [excluindo, setExcluindo] = useState<ResumoConversa>();
  const itens = c.lista.dados ?? [];

  return (
    <div className="cop-historico">
      <button type="button" className="botao primario" onClick={() => { c.nova(); aoEscolher?.(); }}>Nova conversa</button>
      <input
        type="search"
        aria-label="Buscar nas conversas"
        placeholder="Buscar nas conversas"
        maxLength={100}
        value={c.busca}
        onChange={(e) => c.setBusca(e.target.value)}
      />
      {c.lista.erro && <Erro texto={c.lista.erro} aoTentar={c.lista.recarregar} />}
      <ul>
        {itens.map((item) => (
          <li key={item.id} className={c.ativa?.id === item.id ? 'ativa' : undefined}>
            {renomeando?.id === item.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (titulo.trim() && (await c.renomear(item, titulo.trim()))) setRenomeando(undefined);
                }}
              >
                <input
                  aria-label="Nome da conversa"
                  autoFocus
                  maxLength={80}
                  value={titulo}
                  onChange={(e) => setTitulo(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setRenomeando(undefined); } }}
                />
                <button type="submit" className="botao pequeno primario" disabled={!titulo.trim()}>Salvar</button>
                <button type="button" className="botao pequeno" onClick={() => setRenomeando(undefined)}>Cancelar</button>
              </form>
            ) : (
              <>
                <button
                  type="button"
                  className="cop-item"
                  aria-current={c.ativa?.id === item.id}
                  onClick={() => { c.abrir(item.id); aoEscolher?.(); }}
                >
                  <span>{item.titulo}</span>
                  {item.trecho && <small className="cop-trecho">{item.trecho}</small>}
                  <small>{dataHora(item.atualizada)}</small>
                </button>
                <span className="cop-item-acoes">
                  <button type="button" className="botao-icone" title="Renomear" aria-label={`Renomear: ${item.titulo}`}
                    onClick={() => { setRenomeando(item); setTitulo(item.titulo); }}>
                    <IconeEdicao size={14} />
                  </button>
                  <button type="button" className="botao-icone" title="Excluir" aria-label={`Excluir: ${item.titulo}`}
                    onClick={() => setExcluindo(item)}>
                    <IconeLixeira size={14} />
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {!c.lista.carregando && !c.lista.erro && !itens.length && (
        <p className="legenda">
          {c.busca ? 'Nenhuma conversa com esse texto.' : 'As conversas desta empresa e competência aparecem aqui.'}
        </p>
      )}
      <ModalConfirmacao
        aberto={!!excluindo}
        titulo="Excluir esta conversa?"
        mensagem={`As mensagens de "${excluindo?.titulo}" serão removidas desta base.`}
        textoConfirmar="Excluir conversa"
        perigo
        aoConfirmar={async () => { if (excluindo) await c.excluir(excluindo); setExcluindo(undefined); }}
        aoFechar={() => setExcluindo(undefined)}
      />
    </div>
  );
}
