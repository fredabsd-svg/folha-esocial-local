import { IconeEnviar } from '../../icones';
import { ehUrlLocal } from './textos';
import type { ConfigCopiloto } from './tipos';

const ARQUIVOS = [
  ['painel', 'Painel.tsx'], ['chat', 'Copiloto.tsx'], ['relatorios', 'Relatorios.tsx'], ['folha', 'folha.ts'],
  ['calculos', 'regras.ts'], ['pdf', 'pdf.ts'], ['excel', 'xlsx.ts'], ['importacao', 'importador.ts'],
];

export interface Motor {
  cfg: ConfigCopiloto | null;
  local: boolean;
  mudar: (local: boolean) => void;
  moduloCodigo: string;
  mudarModulo: (m: string) => void;
  configurar: () => void;
}

export function Compositor({
  texto,
  mudarTexto,
  enviar,
  parar,
  respondendo,
  bloqueado,
  motor,
}: {
  texto: string;
  mudarTexto: (t: string) => void;
  enviar: () => void;
  parar: () => void;
  respondendo: boolean;
  bloqueado: boolean;
  motor: Motor;
}) {
  const { cfg, local } = motor;
  return (
    <form className="cop-compositor" onSubmit={(e) => { e.preventDefault(); if (!respondendo) enviar(); }}>
      <label htmlFor="copiloto-input" className="sr-only">Sua pergunta ao Copiloto</label>
      <textarea
        id="copiloto-input"
        rows={2}
        maxLength={16000}
        placeholder="Pergunte sobre a folha, os trabalhadores, as guias ou o eSocial"
        aria-describedby="copiloto-privacidade"
        value={texto}
        onChange={(e) => mudarTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!respondendo) enviar();
        }}
      />
      <div className="cop-barra">
        <select
          aria-label="Modo de resposta"
          value={local ? 'local' : 'ia'}
          disabled={respondendo}
          onChange={(e) => motor.mudar(e.target.value === 'local')}
        >
          <option value="local">Consulta local</option>
          {cfg?.configurado && <option value="ia">Modelo: {cfg.modelo}</option>}
        </select>
        {!cfg?.configurado && (
          <button type="button" className="cop-ligacao" onClick={motor.configurar}>Configurar IA</button>
        )}
        <span className="cop-espaco" />
        <span className="cop-dica">Enter envia, Shift+Enter quebra a linha</span>
        {respondendo ? (
          <button key="parar" type="button" className="botao cop-enviar" onClick={parar}>
            <span className="cop-quadrado" aria-hidden="true" /> Parar
          </button>
        ) : (
          <button key="enviar" type="submit" className="botao primario cop-enviar" disabled={!texto.trim() || bloqueado}>
            <IconeEnviar size={15} /> Enviar
          </button>
        )}
      </div>
      <p className="cop-privacidade" id="copiloto-privacidade">
        {local
          ? 'Nada sai deste computador: a resposta vem de regras locais sobre os XMLs.'
          : ehUrlLocal(cfg?.baseUrl)
            ? 'O modelo roda neste computador: a pergunta e as consultas não saem dele.'
            : `Ao enviar, o provedor recebe a pergunta, até 12 turnos anteriores e o resultado das consultas${cfg?.mascararPii ? ', com nomes e CPFs ocultados' : ''}.`}
      </p>
      {!local && (
        <details className="cop-codigo">
          <summary>{motor.moduloCodigo ? 'Código autorizado para a próxima mensagem' : 'Revisão de código (opcional)'}</summary>
          <label>
            Arquivo que o modelo pode consultar
            <select value={motor.moduloCodigo} disabled={respondendo} onChange={(e) => motor.mudarModulo(e.target.value)}>
              <option value="">Sem acesso ao código</option>
              {ARQUIVOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
          </label>
          <p>O provedor poderá ler até quatro trechos do arquivo escolhido. Confira se ele tem dados privados. Nenhuma alteração é aplicada.</p>
        </details>
      )}
    </form>
  );
}
