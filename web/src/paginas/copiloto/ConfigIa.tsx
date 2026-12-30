import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Aviso, Campo, Erro, Etiqueta, ModalConfirmacao, Skeleton } from '../../componentes';
import { useApp } from '../../contexto';
import { dataHora } from '../../formato';
import { IconeLixeira, IconeSincronizar } from '../../icones';
import { ehUrlLocal } from './textos';
import type { ConfigCopiloto, PresetIa } from './tipos';

interface RespTesteIa {
  ok: boolean;
  modelo?: string;
  latenciaMs?: number;
  resposta?: string;
  erro?: string;
}

const PROTOCOLOS = [
  ['openai_compat', 'Compatível com OpenAI'],
  ['gemini', 'Google Gemini'],
  ['anthropic', 'Anthropic Claude'],
];

export function ConfigIa(props: {
  presets: PresetIa[];
  config: ConfigCopiloto | null;
  carregando: boolean;
  erro: string | null;
  aoAtualizar: () => void;
}) {
  if (props.config) return <Formulario {...props} config={props.config} />;
  if (props.erro) return <Erro texto={props.erro} aoTentar={props.aoAtualizar} />;
  return <Skeleton tipo="tabela" linhas={4} />;
}

function Formulario({
  presets,
  config,
  aoAtualizar,
}: {
  presets: PresetIa[];
  config: ConfigCopiloto;
  aoAtualizar: () => void;
}) {
  const { notificar } = useApp();
  const inicial = () => {
    const p = presets[0];
    return {
      presetId: config.configurado ? config.presetId || 'custom' : p?.id ?? 'custom',
      provedor: (config.configurado ? config.provedor : p?.provedor) || 'openai_compat',
      baseUrl: (config.configurado ? config.baseUrl : p?.baseUrl) ?? '',
      modelo: (config.configurado ? config.modelo : p?.modeloPadrao) ?? '',
      chaveApi: '',
      mascararPii: config.mascararPii ?? true,
      temperatura: String(config.temperatura ?? 0.2),
      maxTokens: String(config.maxTokens),
    };
  };
  const [f, setF] = useState(inicial);
  const [modelos, setModelos] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState<'' | 'salvar' | 'testar' | 'listar' | 'apagar'>('');
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const [teste, setTeste] = useState<RespTesteIa | null>(null);
  const [erroForm, setErroForm] = useState('');

  useEffect(() => setF(inicial()), [config]);
  useEffect(() => setTeste(null), [f.baseUrl, f.modelo, f.provedor, f.chaveApi]);

  const preset = presets.find((p) => p.id === f.presetId);
  const mudar = (parte: Partial<typeof f>) => { setF((a) => ({ ...a, ...parte })); setErroForm(''); };
  const escolher = (p: PresetIa) => {
    mudar({ presetId: p.id, provedor: p.provedor, baseUrl: p.baseUrl, modelo: p.modeloPadrao, chaveApi: '', mascararPii: true });
    setModelos([]);
  };

  const podeManter = !!config.temChave && config.baseUrl === f.baseUrl.trim().replace(/\/+$/, '') && config.provedor === f.provedor;
  const corpo = () => ({
    presetId: f.presetId,
    provedor: f.provedor,
    baseUrl: f.baseUrl.trim(),
    modelo: f.modelo.trim(),
    chaveApi: f.chaveApi.trim(),
    manterChave: !f.chaveApi.trim() && podeManter,
    mascararPii: f.mascararPii,
    temperatura: f.temperatura,
    maxTokens: f.maxTokens,
  });

  const faltaAlgo = () => {
    if (!f.baseUrl.trim()) return 'Informe o endereço do servidor.';
    if (!f.modelo.trim()) return 'Informe ou escolha o modelo.';
    if (!podeManter && !f.chaveApi.trim() && (preset?.requerChave || f.provedor !== 'openai_compat'))
      return 'Informe a chave de acesso deste provedor.';
    return '';
  };

  const executar = async (acao: typeof ocupado, fazer: () => Promise<void>) => {
    setErroForm('');
    setOcupado(acao);
    try {
      await fazer();
    } catch (e) {
      setErroForm((e as Error).message);
    } finally {
      setOcupado('');
    }
  };

  const listar = () => executar('listar', async () => {
    const r = await api.post<{ modelos: string[] }>('/api/copiloto/modelos', corpo());
    setModelos(r.modelos);
    if (!r.modelos.length) setErroForm('O servidor respondeu, mas não informou nenhum modelo.');
  });
  const testar = () => {
    const falta = faltaAlgo();
    if (falta) return setErroForm(falta);
    setTeste(null);
    return executar('testar', async () => setTeste(await api.post<RespTesteIa>('/api/copiloto/testar', corpo())));
  };
  const salvar = () => {
    const falta = faltaAlgo();
    if (falta) return setErroForm(falta);
    return executar('salvar', async () => {
      await api.put('/api/copiloto/config', corpo());
      mudar({ chaveApi: '' });
      notificar('Configuração salva. A chave fica cifrada neste computador.');
      aoAtualizar();
    });
  };
  const apagar = () => executar('apagar', async () => {
    await api.del('/api/copiloto/config');
    setConfirmarApagar(false);
    setTeste(null);
    notificar('Configuração e chave removidas.');
    aoAtualizar();
  });

  const noComputador = ehUrlLocal(f.baseUrl);
  const enderecoVisivel = !preset || preset.local || preset.id === 'custom';
  const endereco = (
    <Campo rotulo="Endereço do servidor" id="ia-url"
      ajuda={noComputador ? 'Servidor neste computador.' : 'Servidor externo: o endereço precisa começar com https.'}>
      <input id="ia-url" type="text" value={f.baseUrl} onChange={(e) => mudar({ baseUrl: e.target.value, chaveApi: '' })} />
    </Campo>
  );

  return (
    <div className="cop-config">
      <section className="cartao">
        <h2>1. Onde o modelo vai rodar</h2>
        <p className="legenda">A consulta local funciona sem nada disto. O modelo serve para perguntas abertas.</p>
        <div className="cop-provedores">
          {presets.map((p) => (
            <button key={p.id} type="button" className="cop-provedor" aria-pressed={f.presetId === p.id} onClick={() => escolher(p)}>
              <strong>{p.nome}</strong>
              <Etiqueta classe={p.local ? 'ok' : 'neutra'}>{p.local ? 'Neste computador' : p.requerChave ? 'Na nuvem' : 'Personalizado'}</Etiqueta>
            </button>
          ))}
        </div>
        {preset && <p className="legenda">{preset.descricao}</p>}
      </section>

      <section className="cartao cop-form">
        <h2>2. Ligar e testar</h2>
        <div className="cop-privacidade-caixa">
          <strong>{noComputador ? 'Nada sai deste computador' : 'O que é enviado a este provedor'}</strong>
          <p>
            {noComputador
              ? 'O modelo roda aqui. Perguntas e dados consultados não vão para a internet.'
              : 'Sua pergunta, até 12 turnos anteriores e o resultado das consultas (valores e eventos da empresa). O provedor trata esses dados conforme os termos dele. A consulta local continua sem enviar nada.'}
          </p>
          {!noComputador && (
            <label className="checkbox">
              <input type="checkbox" checked={f.mascararPii} onChange={(e) => mudar({ mascararPii: e.target.checked })} />
              <span>Ocultar nomes e CPFs antes de enviar (recomendado; os valores são enviados)</span>
            </label>
          )}
        </div>
        {enderecoVisivel && endereco}
        {(!preset?.local) && (
          <Campo rotulo={`Chave de acesso${preset && !preset.requerChave ? ' (se o servidor exigir)' : ''}`} id="ia-chave"
            ajuda={podeManter
              ? `Há uma chave salva (${config.chaveMascarada || '••••'}). Deixe em branco para mantê-la.`
              : 'Fica cifrada neste computador e não é exibida de novo.'}>
            <input id="ia-chave" type="password" autoComplete="off" value={f.chaveApi} onChange={(e) => mudar({ chaveApi: e.target.value })} />
          </Campo>
        )}
        <Campo rotulo="Modelo" id="ia-modelo">
          <div className="cop-linha">
            <input id="ia-modelo" type="text" list="ia-modelos" value={f.modelo} onChange={(e) => mudar({ modelo: e.target.value })} />
            <button type="button" className="botao" onClick={listar} disabled={!!ocupado || !f.baseUrl.trim()}>
              {ocupado === 'listar' ? 'Buscando…' : 'Ver modelos do servidor'}
            </button>
          </div>
          <datalist id="ia-modelos">
            {(preset?.modelosSugeridos ?? []).map((m) => <option key={m} value={m} />)}
          </datalist>
        </Campo>
        {modelos.length > 0 && (
          <Campo rotulo={`Modelos disponíveis no servidor (${modelos.length})`} id="ia-lista">
            <select id="ia-lista" size={Math.min(6, Math.max(2, modelos.length))} value={f.modelo} onChange={(e) => mudar({ modelo: e.target.value })}>
              {modelos.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Campo>
        )}
        <details className="cop-avancado">
          <summary>Opções avançadas</summary>
          <div className="cop-form">
            {!enderecoVisivel && endereco}
            <Campo rotulo="Formato da comunicação" id="ia-provedor">
              <select id="ia-provedor" value={f.provedor} onChange={(e) => mudar({ provedor: e.target.value })}>
                {PROTOCOLOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </Campo>
            <div className="grade grade-2">
              <Campo rotulo="Variação das respostas (0 a 2)" id="ia-temp" ajuda="Baixo é melhor para conferência.">
                <input id="ia-temp" type="number" step="0.1" min="0" max="2" value={f.temperatura} onChange={(e) => mudar({ temperatura: e.target.value })} />
              </Campo>
              <Campo rotulo="Tamanho máximo da resposta" id="ia-tokens" ajuda="Em unidades do modelo. O padrão é 8192.">
                <input id="ia-tokens" type="number" step="128" min="256" max="32768" value={f.maxTokens} onChange={(e) => mudar({ maxTokens: e.target.value })} />
              </Campo>
            </div>
          </div>
        </details>

        {erroForm && <Erro texto={erroForm} />}
        {teste && (
          <Aviso tipo={teste.ok ? 'sucesso' : 'erro'} titulo={teste.ok ? `Funcionou (${teste.latenciaMs ?? 0} ms)` : 'O teste falhou'}>
            {teste.ok
              ? `O modelo respondeu. Agora é só salvar.`
              : teste.erro || 'Confira o endereço, o modelo, a chave ou se o servidor está ligado.'}
          </Aviso>
        )}

        <div className="cop-linha cop-botoes">
          <button type="button" className="botao" onClick={testar} disabled={!!ocupado}>
            <IconeSincronizar size={15} /> {ocupado === 'testar' ? 'Testando…' : 'Testar conexão'}
          </button>
          <button type="button" className="botao primario" onClick={salvar} disabled={!!ocupado}>
            {ocupado === 'salvar' ? 'Salvando…' : 'Salvar'}
          </button>
          <span className="cop-espaco" />
          {config.configurado && (
            <button type="button" className="botao perigo" onClick={() => setConfirmarApagar(true)} disabled={!!ocupado}>
              <IconeLixeira size={15} /> Apagar configuração
            </button>
          )}
        </div>
        {config.configurado && (
          <p className="legenda">
            Em uso: {config.modelo}{config.atualizadoEm ? ` · salvo em ${dataHora(config.atualizadoEm)}` : ''}
          </p>
        )}
      </section>

      <ModalConfirmacao
        aberto={confirmarApagar}
        titulo="Apagar a configuração de IA?"
        mensagem="O provedor e a chave salva serão removidos. A consulta local e o Raio-X continuam funcionando."
        textoConfirmar="Apagar"
        perigo
        carregando={ocupado === 'apagar'}
        aoConfirmar={apagar}
        aoFechar={() => setConfirmarApagar(false)}
      />
    </div>
  );
}
