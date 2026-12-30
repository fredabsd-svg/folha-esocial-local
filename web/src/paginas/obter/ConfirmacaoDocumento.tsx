// Confirmação de segurança repetida antes de qualquer busca: documento digitado e autorização.
import { Campo } from '../../componentes';
import type { Empresa } from '../../contexto';
import { documentoEmpresa } from '../../formato';

export const documentoEsperado = (e?: Empresa | null) => e?.documento_completo ?? e?.nr_insc ?? '';

export const documentoConfere = (e: Empresa | null | undefined, digitado: string) =>
  !!documentoEsperado(e) && digitado.replace(/[^0-9A-Za-z]/g, '').toUpperCase() === documentoEsperado(e).toUpperCase();

export function ConfirmacaoDocumento({
  empresa,
  documento,
  confirmado,
  aoMudarDocumento,
  aoConfirmar,
  id = 'obt-doc',
}: {
  empresa: Empresa;
  documento: string;
  confirmado: boolean;
  aoMudarDocumento: (v: string) => void;
  aoConfirmar: (v: boolean) => void;
  id?: string;
}) {
  const confere = documentoConfere(empresa, documento);
  const cpf = empresa.tp_insc === '2';
  return (
    <div className="pilha">
      <p className="obter-alvo">
        Você vai consultar os dados de <strong>{empresa.razao_social ?? 'empresa sem razão social cadastrada'}</strong>,{' '}
        <strong className="num">{documentoEmpresa(empresa.chave, empresa.documento_completo)}</strong>.
      </p>
      <Campo
        rotulo={`Digite o ${cpf ? 'CPF' : 'CNPJ'} para confirmar`}
        id={id}
        ajuda={empresa.documento_completo || cpf ? 'Número completo, com ou sem pontuação.' : 'Raiz do CNPJ (8 posições).'}
      >
        <input
          id={id}
          type="text"
          autoComplete="off"
          className="num"
          value={documento}
          onChange={(e) => aoMudarDocumento(e.target.value)}
          aria-invalid={!!documento && !confere}
          aria-describedby={documento && !confere ? id + '-erro' : undefined}
        />
      </Campo>
      {!!documento && !confere && (
        <span className="obter-erro-campo" id={id + '-erro'}>
          O número digitado não confere com o cadastro.
        </span>
      )}
      <label className="checkbox">
        <input type="checkbox" checked={confirmado} onChange={(e) => aoConfirmar(e.target.checked)} />
        <span>
          Confirmo que este é o CPF/CNPJ correto e que tenho autorização (titularidade, representação legal ou procuração
          vigente) para consultar estes dados no eSocial.
        </span>
      </label>
    </div>
  );
}
