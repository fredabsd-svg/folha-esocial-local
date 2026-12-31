import './Copiloto.css';
import { useEffect, useRef, useState } from 'react';
import type { RaioXEmpresa } from '../../../server/src/integracoes/copiloto-dp';
import { api, qs } from '../api';
import { SemEmpresa, Tabs } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { documentoEmpresa } from '../formato';
import { IconeAjustes, IconeCodigo, IconeRadar, IconeSparkles } from '../icones';
import { Chat } from './copiloto/Chat';
import { ConfigIa } from './copiloto/ConfigIa';
import { OutraIa } from './copiloto/OutraIa';
import { RaioX } from './copiloto/RaioX';
import type { RespConfigCopiloto } from './copiloto/tipos';
import { focarCampo, useConversa } from './copiloto/useConversa';

type Aba = 'chat' | 'raio-x' | 'config' | 'outra-ia';

const normalizarAba = (raw?: string): Aba => (raw === 'config' || raw === 'raio-x' || raw === 'outra-ia' ? raw : 'chat');
const CHAVE_PERGUNTA = 'folha.copiloto.pergunta';
const PLANO_DE_ACAO = 'Recebi esta empresa agora: faça o Raio-X completo e monte um plano de ação';

export function Copiloto({ abaInicial }: { abaInicial?: string }) {
  const { empresa, competencia } = useApp();
  return <SessaoCopiloto key={empresa + '|' + competencia} abaInicial={abaInicial} />;
}

function SessaoCopiloto({ abaInicial }: { abaInicial?: string }) {
  const { empresa, empresaObj, competencia, versaoDados, ir, notificar } = useApp();
  const aba = normalizarAba(abaInicial);
  const setAba = (a: Aba) => ir('copiloto/' + a);

  const configReq = useCarregar(() => api.get<RespConfigCopiloto>('/api/copiloto/config'), []);
  const raioXReq = useCarregar(
    () => (empresa && aba === 'raio-x'
      ? api.get<RaioXEmpresa>(`/api/copiloto/raio-x${qs({ empresa })}`)
      : Promise.resolve(null)),
    [empresa, versaoDados, aba === 'raio-x'],
  );
  const cfg = configReq.dados?.config ?? null;

  // O envio a um modelo só acontece depois de o usuário escolher; a escolha é lembrada.
  const [querModelo, setQuerModelo] = useState(() => localStorage.getItem('folha.copiloto.modo') === 'ia');
  const [moduloCodigo, setModuloCodigo] = useState('');
  const local = !querModelo || !cfg?.configurado;
  const mudarModo = (paraLocal: boolean) => {
    localStorage.setItem('folha.copiloto.modo', paraLocal ? 'local' : 'ia');
    setQuerModelo(!paraLocal);
    setModuloCodigo('');
  };

  const conversa = useConversa(empresa, competencia, { local, moduloCodigo }, notificar);
  const [planoPronto, setPlanoPronto] = useState(false);
  const prepararPlano = () => {
    if (cfg?.configurado) mudarModo(false);
    conversa.setTexto(cfg?.configurado ? PLANO_DE_ACAO : 'Mostre o diagnóstico desta base');
    setPlanoPronto(!!cfg?.configurado);
    setAba('chat');
    focarCampo();
  };
  useEffect(() => { if (!conversa.texto) setPlanoPronto(false); }, [conversa.texto]);

  // Pergunta feita em outra tela (paleta de busca, atalhos): envia, ou deixa no campo se já houver resposta a caminho.
  const receberPergunta = useRef(() => {});
  receberPergunta.current = () => {
    // Antes de saber o modo configurado, o envio poderia ir pelo caminho errado.
    if (!empresa || configReq.carregando || conversa.abrindo) return;
    const pergunta = sessionStorage.getItem(CHAVE_PERGUNTA);
    if (!pergunta) return;
    sessionStorage.removeItem(CHAVE_PERGUNTA);
    if (conversa.respondendo) conversa.setTexto(pergunta);
    else void conversa.enviar(pergunta);
  };
  useEffect(() => receberPergunta.current(), [empresa, configReq.carregando, conversa.abrindo]);
  useEffect(() => {
    const ouvir = () => receberPergunta.current();
    window.addEventListener('folha:copiloto-pergunta', ouvir);
    return () => window.removeEventListener('folha:copiloto-pergunta', ouvir);
  }, []);

  return (
    <div className={`cop-pagina ${aba === 'chat' && empresa ? 'cop-pagina-chat' : ''}`}>
      <div className="cop-cabecalho">
        <h1>Copiloto</h1>
        <Tabs<Aba>
          ativa={aba}
          aoMudar={setAba}
          abas={[
            { id: 'chat', rotulo: 'Conversa', icone: <IconeSparkles size={15} /> },
            { id: 'raio-x', rotulo: 'Raio-X', icone: <IconeRadar size={15} /> },
            { id: 'config', rotulo: 'Configurar IA', icone: <IconeAjustes size={15} /> },
            { id: 'outra-ia', rotulo: 'Outra IA', icone: <IconeCodigo size={15} /> },
          ]}
        />
      </div>

      {aba !== 'config' && aba !== 'outra-ia' && !empresa && <SemEmpresa />}
      {aba === 'chat' && empresa && (
        <Chat
          conversa={conversa}
          competencia={competencia}
          modoRaioX={planoPronto}
          aoEnviado={() => setModuloCodigo('')}
          motor={{ cfg, local, mudar: mudarModo, moduloCodigo, mudarModulo: setModuloCodigo, configurar: () => setAba('config') }}
        />
      )}
      {aba === 'raio-x' && empresa && (
        <RaioX
          nome={empresaObj?.razao_social ?? null}
          documento={empresaObj ? documentoEmpresa(empresaObj.chave, empresaObj.documento_completo) : ''}
          dados={raioXReq.dados}
          carregando={raioXReq.carregando}
          erro={raioXReq.erro}
          aoRecarregar={raioXReq.recarregar}
          aoAnalisar={prepararPlano}
          iaConfigurada={!!cfg?.configurado}
        />
      )}
      {aba === 'outra-ia' && <OutraIa />}
      {aba === 'config' && (
        <ConfigIa
          presets={configReq.dados?.presets ?? []}
          config={cfg}
          carregando={configReq.carregando}
          erro={configReq.erro}
          aoAtualizar={configReq.recarregar}
        />
      )}
    </div>
  );
}
