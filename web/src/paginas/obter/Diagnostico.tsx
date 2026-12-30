import { useApp } from '../../contexto';

/** Texto técnico sem dados pessoais, para enviar a quem dá suporte. */
export function Diagnostico({ texto }: { texto: string }) {
  const { notificar } = useApp();
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      notificar('Diagnóstico copiado.');
    } catch {
      notificar('Não consegui copiar. Abra o diagnóstico e copie o texto.', 'erro');
    }
  };
  return (
    <div className="obter-diagnostico">
      <button type="button" className="botao" onClick={copiar}>
        Copiar diagnóstico
      </button>
      <details>
        <summary>Ver diagnóstico</summary>
        <pre tabIndex={0}>{texto}</pre>
      </details>
    </div>
  );
}
