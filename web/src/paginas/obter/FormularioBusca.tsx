// "O que você quer buscar": competência ou datas, resumo do pedido e confirmação.
import {
  dividirPeriodo,
  erroPeriodoLongo,
  janelaCompetencia,
  limiteEntrega,
  MAX_BLOCOS,
  diasNoPeriodo,
  ultimasEntregas,
  type Folga,
} from '../../../../server/src/compartilhado/periodo-portal';
import { Campo, Erro } from '../../componentes';
import type { Empresa } from '../../contexto';
import { competencia as fmtComp, data, documentoEmpresa } from '../../formato';
import { ConfirmacaoDocumento, documentoConfere, documentoEsperado } from './ConfirmacaoDocumento';
import { PERFIS, TIPOS, type Solicitacao } from './tipos';

export interface Formulario {
  modo: 'competencia' | 'datas';
  compDe: string;
  compAte: string;
  folga: Folga;
  inicio: string;
  fim: string;
  perfil: string;
  tipo: string;
  cpf: string;
  documento: string;
  confirmado: boolean;
  somenteConsulta: boolean;
  retomada: number | null;
}

/** Datas que serão pedidas, seja qual for o modo escolhido. */
export function periodoDoFormulario(f: Formulario) {
  if (f.modo === 'datas') return { inicio: f.inicio, fim: f.fim, erro: '', cortado: false };
  return janelaCompetencia(f.compDe, f.compAte, f.folga);
}

function Competencia({ f, mudar }: { f: Formulario; mudar: (p: Partial<Formulario>) => void }) {
  const j = janelaCompetencia(f.compDe, f.compAte, f.folga);
  const uma = f.compDe === f.compAte;
  return (
    <>
      <div className="obter-campos">
        <Campo rotulo="Da competência" id="obt-comp-de">
          <input
            id="obt-comp-de"
            type="month"
            value={f.compDe}
            onChange={(e) => mudar({ compDe: e.target.value, ...(uma && { compAte: e.target.value }) })}
          />
        </Campo>
        <Campo rotulo="Até a competência" id="obt-comp-ate">
          <input id="obt-comp-ate" type="month" value={f.compAte} onChange={(e) => mudar({ compAte: e.target.value })} />
        </Campo>
        <Campo rotulo="Aceitar entregas até" id="obt-folga">
          <select
            id="obt-folga"
            value={String(f.folga)}
            onChange={(e) => mudar({ folga: e.target.value === 'limite' ? 'limite' : Number(e.target.value) })}
          >
            <option value="0">o fim do mês seguinte</option>
            <option value="30">30 dias depois disso</option>
            <option value="90">90 dias depois disso</option>
            <option value="limite">a data mais recente permitida</option>
          </select>
        </Campo>
      </div>
      {j.erro ? (
        <Erro texto={j.erro} />
      ) : (
        <div className="obter-conta">
          <p>
            <strong>A conta:</strong> {uma ? `a folha de ${fmtComp(f.compDe)}` : `as folhas de ${fmtComp(f.compDe)} a ${fmtComp(f.compAte)}`}{' '}
            vira uma busca por entregas de <strong className="num">{data(j.inicio)}</strong> a{' '}
            <strong className="num">{data(j.fim)}</strong> ({diasNoPeriodo(j.inicio, j.fim)} dias).
            {j.cortado && ` O fim foi limitado a ${data(limiteEntrega())}, a data mais recente que o portal aceita.`}
          </p>
          <p className="legenda">
            O portal filtra pela data de entrega, não pela competência. O que foi enviado fora dessas datas (tabela ou
            admissão antiga, retificação posterior) não vem.
          </p>
        </div>
      )}
    </>
  );
}

export function FormularioBusca({
  empresa,
  f,
  mudar,
  pendente,
  erro,
  iniciando,
  ocupado,
  semAndamento,
  portalPronto,
  aoBuscar,
  aoRetomarPendente,
  aoAbrirPortal,
  aoSairDaRetomada,
}: {
  empresa: Empresa;
  f: Formulario;
  mudar: (p: Partial<Formulario>) => void;
  pendente: Solicitacao | undefined;
  erro: string;
  iniciando: boolean;
  ocupado: boolean;
  semAndamento: boolean;
  portalPronto: boolean;
  aoBuscar: () => void;
  aoRetomarPendente: (s: Solicitacao) => void;
  aoAbrirPortal: () => void;
  aoSairDaRetomada: () => void;
}) {
  const automatico = f.tipo === TIPOS[0];
  const retomada = f.retomada !== null;
  const p = periodoDoFormulario(f);
  const preenchido = !!p.inicio && !!p.fim;
  const erroDatas = automatico && preenchido ? erroPeriodoLongo(p.inicio, p.fim) : '';
  const blocos = automatico && preenchido && !erroDatas ? dividirPeriodo(p.inicio, p.fim) : [];
  const pronto =
    !!f.perfil &&
    f.confirmado &&
    documentoConfere(empresa, f.documento) &&
    (f.tipo !== TIPOS[1] || f.cpf.replace(/\D/g, '').length === 11);
  const falta = !preenchido
    ? 'informe o período'
    : !f.perfil
      ? 'escolha o perfil de acesso'
      : !documentoConfere(empresa, f.documento)
        ? 'digite o documento da empresa'
        : !f.confirmado
          ? 'marque a confirmação de autorização'
          : '';

  return (
    <section className="cartao obter-form" aria-labelledby="obter-form-titulo">
      <div>
        <h2 id="obter-form-titulo">{retomada ? `Retomar o pedido nº ${f.retomada}` : 'O que você quer buscar?'}</h2>
        <p className="legenda">
          {empresa.razao_social ?? 'Empresa sem razão social'} ·{' '}
          <span className="num">{documentoEmpresa(empresa.chave, empresa.documento_completo)}</span>. Para buscar outra,
          troque no topo da tela.
        </p>
      </div>
      {retomada && (
        <div className="aviso info">
          <div>
            O sistema só vai consultar o pedido original, sem reenviar. Confirme o documento para continuar.{' '}
            <button type="button" className="botao link" onClick={aoSairDaRetomada}>
              Sair da retomada
            </button>
          </div>
        </div>
      )}

      <fieldset className="obter-grupo" disabled={retomada || iniciando}>
        <legend className="sr-only">Período</legend>
        {!retomada && (
          <div className="obter-modos">
            {(
              [
                ['competencia', 'Por competência'],
                ['datas', 'Por data de entrega'],
              ] as const
            ).map(([id, rotulo]) => (
              <label key={id}>
                <input type="radio" name="obt-modo" checked={f.modo === id} onChange={() => mudar({ modo: id })} />
                <span>{rotulo}</span>
              </label>
            ))}
          </div>
        )}
        {f.modo === 'competencia' ? (
          <Competencia f={f} mudar={mudar} />
        ) : (
          <>
            <div className="obter-campos">
              <Campo rotulo="Entregues a partir de" id="obt-ini">
                <input id="obt-ini" type="date" max={limiteEntrega()} value={f.inicio} onChange={(e) => mudar({ inicio: e.target.value })} />
              </Campo>
              <Campo rotulo="Entregues até" id="obt-fim">
                <input id="obt-fim" type="date" max={limiteEntrega()} value={f.fim} onChange={(e) => mudar({ fim: e.target.value })} />
              </Campo>
            </div>
            {!retomada && (
              <div className="linha">
                {[7, 30, 90].map((dias) => (
                  <button key={dias} className="botao pequeno" type="button" onClick={() => mudar(ultimasEntregas(dias))}>
                    Últimos {dias} dias
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </fieldset>
      {erroDatas && <Erro texto={erroDatas} />}

      {blocos.length > 1 && (
        <div className="obter-conta">
          <p>
            <strong>Serão {blocos.length} pedidos, um de cada vez.</strong> O portal aceita até 185 dias por pedido (no
            máximo {MAX_BLOCOS} por lista). O login no Gov.br é pedido uma vez e a mesma janela atende os blocos seguintes, salvo se a sessão expirar.
          </p>
          <ol>
            {blocos.map((b) => (
              <li key={b.inicio} className="num">
                {data(b.inicio)} a {data(b.fim)}
              </li>
            ))}
          </ol>
        </div>
      )}

      <Campo
        rotulo="Perfil com que você acessará o portal"
        id="obt-perfil"
        ajuda={empresa.perfil_acesso ? `Vem do cadastro da empresa (${empresa.perfil_acesso}).` : undefined}
      >
        <select id="obt-perfil" value={f.perfil} onChange={(e) => mudar({ perfil: e.target.value })}>
          <option value="">Selecione…</option>
          {PERFIS.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </Campo>
      {f.perfil.startsWith('Procurador') && (
        <p className="legenda">Confira se a procuração inclui o serviço eSocial Download. Use o certificado se o portal pedir.</p>
      )}
      {empresa.tp_insc === '1' && !empresa.documento_completo && (
        <p className="legenda">
          O cadastro só tem a raiz do CNPJ ({empresa.nr_insc}). Complete em Escritório › Empresas para o sistema escolher o
          perfil sozinho no portal.
        </p>
      )}

      <ConfirmacaoDocumento
        empresa={empresa}
        documento={f.documento}
        confirmado={f.confirmado}
        aoMudarDocumento={(documento) => mudar({ documento })}
        aoConfirmar={(confirmado) => mudar({ confirmado })}
      />

      {erro && <Erro texto={erro} />}

      <div className="obter-acao">
        {!automatico ? (
          <button type="button" className="botao primario" disabled={iniciando || ocupado || !pronto || !portalPronto} onClick={aoAbrirPortal}>
            Abrir portal para consulta manual
          </button>
        ) : pendente && documentoEsperado(empresa) ? (
          <button type="button" className="botao primario" disabled={ocupado} onClick={() => aoRetomarPendente(pendente)}>
            Retomar pedido nº {pendente.id} deste período
          </button>
        ) : (
          <button
            type="button"
            className="botao primario"
            disabled={iniciando || ocupado || semAndamento || !pronto || !preenchido || !!erroDatas}
            onClick={aoBuscar}
          >
            {iniciando
              ? 'Abrindo…'
              : blocos.length > 1
                ? `Confirmar a lista e buscar ${blocos.length} blocos`
                : retomada || f.somenteConsulta
                  ? 'Entrar e consultar o pedido'
                  : 'Entrar com Gov.br e buscar XMLs'}
          </button>
        )}
        <p className="legenda">
          {!automatico
            ? 'Este tipo de pedido é feito por você no portal. A busca automática cobre todos os eventos por período.'
            : falta && !pendente
              ? `Para liberar o botão, ${falta}.`
              : pendente || f.somenteConsulta
                ? 'Nenhum pedido novo será enviado.'
                : 'Se ainda não houver pedido para essas datas, o sistema envia a solicitação ao eSocial.'}
        </p>
      </div>

      <details className="obter-opcoes">
        <summary>Outras opções</summary>
        <div className="pilha">
          <Campo rotulo="Tipo de pedido" id="obt-tipo">
            <select
              id="obt-tipo"
              disabled={retomada}
              value={f.tipo}
              onChange={(e) => mudar({ tipo: e.target.value, ...(e.target.value !== TIPOS[0] && { modo: 'datas' }) })}
            >
              {TIPOS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Campo>
          {f.tipo === TIPOS[1] && (
            <Campo rotulo="CPF do trabalhador" id="obt-cpf">
              <input id="obt-cpf" type="text" inputMode="numeric" value={f.cpf} onChange={(e) => mudar({ cpf: e.target.value })} />
            </Campo>
          )}
          {automatico && (
            <label className="checkbox">
              <input type="checkbox" disabled={retomada} checked={f.somenteConsulta || retomada} onChange={(e) => mudar({ somenteConsulta: e.target.checked })} />
              <span>Consultar apenas pedidos existentes, sem enviar pedido novo</span>
            </label>
          )}
          {automatico && !retomada && (
            <button type="button" className="botao" disabled={iniciando || ocupado || !pronto || !portalPronto || blocos.length > 1} onClick={aoAbrirPortal}>
              Abrir portal para consulta manual
            </button>
          )}
        </div>
      </details>
    </section>
  );
}
