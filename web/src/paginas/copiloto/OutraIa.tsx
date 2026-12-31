import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Aviso, Erro, Etiqueta, Skeleton } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { dataHora, qtd } from '../../formato';
import { IconeCopiar } from '../../icones';

interface SituacaoMcp {
  ativo: boolean;
  mascararPii: boolean;
  uso: { em: string; cliente: string; consultas: number } | null;
  node: string;
  ponte: string;
  porta: number;
}

/** Permite que outro programa de IA deste computador consulte a folha, somente leitura. */
export function OutraIa() {
  const { notificar } = useApp();
  const req = useCarregar(() => api.get<SituacaoMcp>('/api/mcp/config'), []);
  const [s, setS] = useState<SituacaoMcp | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { if (req.dados) setS(req.dados); }, [req.dados]);

  if (req.erro) return <Erro texto={req.erro} aoTentar={req.recarregar} />;
  if (!s) return <Skeleton tipo="tabela" linhas={4} />;

  const mudar = async (parte: Partial<Pick<SituacaoMcp, 'ativo' | 'mascararPii'>>) => {
    setErro('');
    setSalvando(true);
    try {
      setS(await api.put<SituacaoMcp>('/api/mcp/config', { ativo: s.ativo, mascararPii: s.mascararPii, ...parte }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };
  const configuracao = JSON.stringify(
    { mcpServers: { 'folha-esocial': { command: s.node, args: [s.ponte], ...(s.porta === 5178 ? {} : { env: { FOLHA_PORTA: String(s.porta) } }) } } },
    null,
    2,
  );
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(configuracao);
      notificar('Configuração copiada.');
    } catch {
      setErro('Não consegui copiar. Selecione o texto e copie com Ctrl+C.');
    }
  };

  return (
    <div className="cop-config">
      <section className="cartao cop-form">
        <h2>1. Permitir a consulta <Etiqueta classe={s.ativo ? 'ok' : 'neutra'}>{s.ativo ? 'Ligada' : 'Desligada'}</Etiqueta></h2>
        <p className="legenda">
          Outro programa de IA deste computador, como o Claude, passa a consultar suas folhas. É somente leitura: ele não altera, não importa,
          não apaga e não envia nada ao eSocial.
        </p>
        <label className="checkbox">
          <input type="checkbox" checked={s.ativo} disabled={salvando} onChange={(e) => mudar({ ativo: e.target.checked })} />
          <span>Permitir que outra IA consulte as folhas deste sistema</span>
        </label>
        <div className="cop-privacidade-caixa">
          <strong>O que sai deste computador</strong>
          <p>
            Tudo o que a outra IA consultar vai para o fornecedor dela: valores, cargos, datas, eventos e o nome das empresas. Depois disso, este
            sistema não controla o que é feito com a resposta.
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={s.mascararPii} disabled={salvando} onChange={(e) => mudar({ mascararPii: e.target.checked })} />
            <span>Ocultar nomes, CPFs e matrículas dos trabalhadores (recomendado). A outra IA verá “Trabalhador #1”.</span>
          </label>
        </div>
        {!s.mascararPii && (
          <Aviso tipo="alerta" titulo="Nomes e CPFs serão enviados">
            Confira se o fornecedor da IA e o contrato com seus clientes permitem isso.
          </Aviso>
        )}
        {erro && <Erro texto={erro} />}
        {s.uso && <p className="legenda">Último acesso: {s.uso.cliente}, em {dataHora(s.uso.em)} · {qtd(s.uso.consultas, 'consulta', 'consultas')} no total.</p>}
      </section>

      <section className="cartao cop-form">
        <h2>2. Conectar o programa de IA</h2>
        <h3>Claude para computador</h3>
        <ol className="cop-etapas">
          <li>Feche o Claude por completo (ícone perto do relógio, opção Sair).</li>
          <li>Na pasta deste sistema, dê dois cliques em <strong>conectar-claude.bat</strong>.</li>
          <li>Abra o Claude e pergunte: “Quais empresas há no Folha eSocial?”.</li>
        </ol>
        <h3>Outros programas</h3>
        <p className="legenda">
          Serve para programas que aceitam servidor MCP local. Cole este trecho na configuração de MCP do programa.
          O site do ChatGPT não aceita conexão local.
        </p>
        <pre className="cop-json" tabIndex={0} aria-label="Configuração para outros programas">{configuracao}</pre>
        <div className="cop-linha cop-botoes">
          <button type="button" className="botao" onClick={copiar}><IconeCopiar size={15} /> Copiar configuração</button>
        </div>
        <p className="legenda">O Folha eSocial precisa ficar aberto durante a consulta. Se você mudar a pasta do sistema de lugar, conecte de novo.</p>
      </section>
    </div>
  );
}
