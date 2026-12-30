import { useState } from 'react';
import { api } from '../api';
import { Campo, Carregando, Erro, Etiqueta, ModalConfirmacao, SemEmpresa, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { competencia as fmtComp, data, dataHora } from '../formato';
import { CompletarCadastro } from './CompletarCadastro';
import { lerValorBr, rotuloTrabalhador } from './complementos-util';
import './Complementos.css';

interface Complemento {
  id: number;
  escopo: string;
  referencia: string;
  campo: string;
  valor: string;
  origem: string;
  informado_em: string;
  ativo: number;
  substituido_por: number | null;
}

interface Trabalhador {
  cpf: string;
  nome: { v: string | null };
  desligamento: string | null;
}

interface DetalheTrabalhador {
  cpf: string;
  afastamentos: Array<{ inicio: string | null; motivo: string | null }>;
  eventos: Array<{ tipo: string; data_ref: string | null; situacao: string }>;
}

const CAMPOS_MOEDA = new Set(['salario', 'medias', 'saldo_fgts']);
const CAMPOS_INTEIROS = new Set(['dependentes_irrf', 'dias_abono']);
const CAMPOS_DATA = new Set(['data_admissao', 'data_aviso']);

const ESCOPOS: Record<string, { rotulo: string; campos: Array<[string, string]> }> = {
  rescisao: {
    rotulo: 'Rescisão',
    campos: [
      ['medias', 'Médias de variáveis (R$/mês)'],
      ['saldo_fgts', 'Saldo do FGTS para fins rescisórios (R$)'],
    ],
  },
  ferias: {
    rotulo: 'Férias',
    campos: [
      ['data_aviso', 'Data do aviso de férias'],
      ['dias_abono', 'Dias de abono pecuniário'],
      ['medias', 'Médias de variáveis (R$)'],
    ],
  },
  trabalhador: {
    rotulo: 'Trabalhador',
    campos: [
      ['nome', 'Nome do trabalhador'],
      ['cargo', 'Cargo'],
      ['cbo', 'CBO'],
      ['salario', 'Salário mensal (R$)'],
      ['data_admissao', 'Data de admissão'],
      ['dependentes_irrf', 'Dependentes para IRRF'],
    ],
  },
  rubrica: { rotulo: 'Rubrica', campos: [['descricao', 'Descrição da rubrica']] },
  empresa: { rotulo: 'Empresa', campos: [['razao_social', 'Razão social']] },
};

const nomeCampo = (c: Pick<Complemento, 'escopo' | 'campo'>) => ESCOPOS[c.escopo]?.campos.find(([k]) => k === c.campo)?.[1] ?? c.campo;

function valorLegivel(c: Complemento) {
  if (CAMPOS_DATA.has(c.campo)) return data(c.valor);
  const n = Number(c.valor);
  if (CAMPOS_MOEDA.has(c.campo) && c.valor.trim() && Number.isFinite(n)) return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  return c.valor;
}

export function Complementos() {
  const { empresa } = useApp();
  if (!empresa) return <SemEmpresa />;
  // a chave descarta o que estava preenchido para a empresa anterior
  return <TelaComplementos key={empresa} />;
}

function TelaComplementos() {
  const { empresa, empresaObj, notificar, dadosAlterados, versaoDados } = useApp();
  const q = encodeURIComponent(empresa);
  const lista = useCarregar(() => api.get<Complemento[]>(`/api/complementos?empresa=${q}`), [versaoDados]);
  const trabalhadores = useCarregar(() => api.get<Trabalhador[]>(`/api/trabalhadores?empresa=${q}`), [versaoDados]);
  const [desativarItem, setDesativarItem] = useState<Complemento | null>(null);
  const [desativando, setDesativando] = useState(false);
  const [soEmUso, setSoEmUso] = useState(false);

  const confirmarDesativacao = async () => {
    if (!desativarItem) return;
    setDesativando(true);
    try {
      await api.del(`/api/complementos/${desativarItem.id}`);
      notificar('Complemento desativado.');
      setDesativarItem(null);
      dadosAlterados();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setDesativando(false);
    }
  };

  const nomes = new Map((trabalhadores.dados ?? []).map((t) => [t.cpf, t.nome.v]));
  const referencia = (c: Complemento) => {
    if (c.escopo === 'empresa') return 'Cadastro da empresa';
    const [a, b] = c.referencia.split('|');
    if (c.escopo === 'rubrica') return `Rubrica ${a}${b ? ` · tabela ${b}` : ''}`;
    const quem = rotuloTrabalhador(nomes.get(a), a);
    if (!b) return quem;
    return `${quem} · ${c.escopo === 'ferias' ? 'férias a partir de' : 'desligamento em'} ${data(b)}`;
  };
  const registros = (lista.dados ?? []).filter((c) => !soEmUso || c.ativo);

  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Complementos</h1>
          <p>O que não vem nos XMLs e o escritório informa. Aparece nos relatórios com o selo COMP, com origem e data.</p>
        </div>
      </div>

      {empresaObj && !empresaObj.razao_social && (
        <div className="aviso alerta">
          <div>
            A razão social desta empresa não foi informada. <a href="#/empresas">Completar em Empresas</a>.
          </div>
        </div>
      )}

      <CompletarCadastro key={empresa} />

      <ComplementoAvulso
        trabalhadores={trabalhadores.dados ?? []}
        erroTrabalhadores={trabalhadores.erro}
        aoTentar={trabalhadores.recarregar}
      />

      <section className="cartao">
        <div className="cartao-titulo">
          <h2>Histórico de complementos</h2>
          {!!lista.dados?.length && (
            <label className="checkbox">
              <input type="checkbox" checked={soEmUso} onChange={(e) => setSoEmUso(e.target.checked)} />
              <span>Somente em uso</span>
            </label>
          )}
        </div>
        {lista.carregando && !lista.dados ? (
          <Carregando />
        ) : lista.erro ? (
          <Erro texto={lista.erro} aoTentar={lista.recarregar} />
        ) : !registros.length ? (
          <Vazio titulo={soEmUso ? 'Nenhum complemento em uso' : 'Nenhum complemento registrado'} />
        ) : (
          <div className="tabela-rolagem">
            <table className="dados comp-tabela">
              <thead>
                <tr>
                  <th>Referência</th>
                  <th>Informação</th>
                  <th>Origem</th>
                  <th>Situação</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {registros.map((c) => (
                  <tr key={c.id}>
                    <td className="comp-ref">
                      {referencia(c)}
                      <div className="legenda">{ESCOPOS[c.escopo]?.rotulo ?? c.escopo}</div>
                    </td>
                    <td className="comp-ref">
                      <strong className="num">{valorLegivel(c)}</strong>
                      <div className="legenda">{nomeCampo(c)}</div>
                    </td>
                    <td className="pequeno comp-ref">
                      {c.origem}
                      <div className="legenda num">{dataHora(c.informado_em)}</div>
                    </td>
                    <td>
                      {c.ativo ? (
                        <Etiqueta classe="ok">Em uso</Etiqueta>
                      ) : (
                        <Etiqueta classe="neutra">{c.substituido_por ? 'Substituído' : 'Desativado'}</Etiqueta>
                      )}
                    </td>
                    <td className="dir">
                      {!!c.ativo && (
                        <button type="button" className="botao pequeno perigo" onClick={() => setDesativarItem(c)}>
                          Desativar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ModalConfirmacao
        aberto={!!desativarItem}
        titulo="Desativar complemento"
        mensagem={desativarItem
          ? `Desativar “${nomeCampo(desativarItem)}” de ${referencia(desativarItem)}? O registro fica no histórico e o valor deixa de aparecer nos relatórios.`
          : ''}
        textoConfirmar="Desativar"
        perigo
        carregando={desativando}
        aoConfirmar={confirmarDesativacao}
        aoFechar={() => setDesativarItem(null)}
      />
    </>
  );
}

function ComplementoAvulso({ trabalhadores, erroTrabalhadores, aoTentar }: {
  trabalhadores: Trabalhador[];
  erroTrabalhadores: string | null;
  aoTentar: () => void;
}) {
  const { empresa, competencias, notificar, dadosAlterados, versaoDados } = useApp();
  const [escopo, setEscopo] = useState('rescisao');
  const [campo, setCampo] = useState('medias');
  const [cpf, setCpf] = useState('');
  const [dataRef, setDataRef] = useState('');
  const [comp, setComp] = useState('');
  const [codRubr, setCodRubr] = useState('');
  const [tabRubr, setTabRubr] = useState('');
  const [valor, setValor] = useState('');
  const [origem, setOrigem] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const comData = escopo === 'ferias' || escopo === 'rescisao';
  const comTrabalhador = comData || escopo === 'trabalhador';
  const detalhe = useCarregar(
    () => (comData && cpf
      ? api.get<DetalheTrabalhador>(`/api/trabalhadores/${cpf}?empresa=${encodeURIComponent(empresa)}`)
      : Promise.resolve(null)),
    [comData, cpf, versaoDados],
  );
  const doTrabalhador = detalhe.dados?.cpf === cpf ? detalhe.dados : null;
  const datas = [...new Set(
    escopo === 'rescisao'
      ? (doTrabalhador?.eventos ?? []).filter((e) => (e.tipo === 'S-2299' || e.tipo === 'S-2399') && e.situacao === 'ativo').map((e) => e.data_ref ?? '')
      : (doTrabalhador?.afastamentos ?? []).filter((a) => a.motivo?.startsWith('15 ')).map((a) => a.inicio ?? ''),
  )]
    .filter((d) => d && (!comp || d.startsWith(comp)))
    .sort()
    .reverse();
  // uma única data possível já vem escolhida
  const dataEscolhida = dataRef || (datas.length === 1 ? datas[0] : '');

  const desligados = trabalhadores.filter((t) => t.desligamento && (!comp || t.desligamento.startsWith(comp)));
  const opcoes = escopo === 'rescisao' && desligados.length ? desligados : trabalhadores;

  const montarReferencia = () => {
    if (escopo === 'empresa') return empresa;
    if (escopo === 'rubrica') return codRubr.trim() && tabRubr.trim() ? `${codRubr.trim()}|${tabRubr.trim()}` : '';
    if (!cpf) return '';
    if (!comData) return cpf;
    return dataEscolhida ? `${cpf}|${dataEscolhida}` : '';
  };

  const salvar = async () => {
    setErro('');
    const referencia = montarReferencia();
    if (!referencia) return setErro(escopo === 'rubrica' ? 'Informe o código e a tabela da rubrica.' : comData ? 'Escolha o trabalhador e a data.' : 'Escolha o trabalhador.');
    let valorFinal = valor.trim();
    if (!valorFinal) return setErro('Informe o valor.');
    if (CAMPOS_MOEDA.has(campo) || CAMPOS_INTEIROS.has(campo)) {
      const n = lerValorBr(valorFinal);
      if (n === null) return setErro('Informe um número válido, por exemplo 1.234,56.');
      if (CAMPOS_INTEIROS.has(campo) && (!Number.isInteger(n) || n < 0)) return setErro('Informe um número inteiro não negativo.');
      valorFinal = String(n);
    }
    if (!origem.trim()) return setErro('Informe de onde veio a informação.');
    setSalvando(true);
    try {
      await api.post('/api/complementos', { empresa, escopo, referencia, campo, valor: valorFinal, origem: origem.trim() });
      notificar('Complemento registrado.');
      setValor('');
      dadosAlterados();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const campos = ESCOPOS[escopo].campos;

  return (
    <section className="cartao pilha">
      <div>
        <h2>Informar um dado avulso</h2>
        <p className="legenda">Também dá para informar clicando no selo AUSENTE na prévia de um relatório.</p>
      </div>
      <form
        className="comp-form"
        onSubmit={(e) => {
          e.preventDefault();
          salvar();
        }}
      >
        <Campo rotulo="Sobre o quê" id="c-esc">
          <select
            id="c-esc"
            value={escopo}
            onChange={(e) => {
              setEscopo(e.target.value);
              setCampo(ESCOPOS[e.target.value].campos[0][0]);
              setDataRef('');
              setValor('');
              setErro('');
            }}
          >
            {Object.entries(ESCOPOS).map(([k, v]) => (
              <option key={k} value={k}>{v.rotulo}</option>
            ))}
          </select>
        </Campo>
        {comData && (
          <Campo rotulo="Competência (filtra as datas)" id="c-comp">
            <select id="c-comp" value={comp} onChange={(e) => { setComp(e.target.value); setDataRef(''); }}>
              <option value="">Qualquer</option>
              {competencias.filter((c) => c.length === 7).map((c) => (
                <option key={c} value={c}>{fmtComp(c)}</option>
              ))}
            </select>
          </Campo>
        )}
        {comTrabalhador && (
          <Campo rotulo="Trabalhador" id="c-trab">
            <select id="c-trab" value={cpf} onChange={(e) => { setCpf(e.target.value); setDataRef(''); setErro(''); }}>
              <option value="">Escolha</option>
              {opcoes.map((t) => (
                <option key={t.cpf} value={t.cpf}>{rotuloTrabalhador(t.nome.v, t.cpf)}</option>
              ))}
            </select>
          </Campo>
        )}
        {comData && (
          <Campo rotulo={escopo === 'rescisao' ? 'Data do desligamento' : 'Início das férias'} id="c-data">
            {datas.length ? (
              <select id="c-data" value={dataEscolhida} onChange={(e) => setDataRef(e.target.value)}>
                <option value="">Escolha</option>
                {datas.map((d) => (
                  <option key={d} value={d}>{data(d)}</option>
                ))}
              </select>
            ) : (
              <input id="c-data" type="date" value={dataRef} onChange={(e) => setDataRef(e.target.value)} />
            )}
          </Campo>
        )}
        {escopo === 'rubrica' && (
          <>
            <Campo rotulo="Código da rubrica" id="c-rub">
              <input id="c-rub" type="text" value={codRubr} onChange={(e) => setCodRubr(e.target.value)} />
            </Campo>
            <Campo rotulo="Tabela da rubrica" id="c-tab" ajuda="Identificador da tabela (ideTabRubr).">
              <input id="c-tab" type="text" value={tabRubr} onChange={(e) => setTabRubr(e.target.value)} />
            </Campo>
          </>
        )}
        {campos.length > 1 && (
          <Campo rotulo="Informação" id="c-campo">
            <select id="c-campo" value={campo} onChange={(e) => { setCampo(e.target.value); setValor(''); setErro(''); }}>
              {campos.map(([k, r]) => (
                <option key={k} value={k}>{r}</option>
              ))}
            </select>
          </Campo>
        )}
        <Campo
          rotulo={campos.length > 1 ? 'Valor' : campos[0][1]}
          id="c-valor"
          ajuda={CAMPOS_MOEDA.has(campo) ? 'Exemplo: 1.234,56' : undefined}
        >
          <input
            id="c-valor"
            type={CAMPOS_DATA.has(campo) ? 'date' : 'text'}
            inputMode={CAMPOS_MOEDA.has(campo) ? 'decimal' : CAMPOS_INTEIROS.has(campo) ? 'numeric' : undefined}
            value={valor}
            onChange={(e) => setValor(e.target.value)}
          />
        </Campo>
        <Campo rotulo="De onde veio" id="c-origem">
          <input id="c-origem" type="text" placeholder="Ex.: ficha de registro, extrato do FGTS" value={origem} onChange={(e) => setOrigem(e.target.value)} />
        </Campo>
        <button type="submit" className="botao primario" disabled={salvando}>
          {salvando ? 'Registrando…' : 'Registrar'}
        </button>
      </form>
      {erroTrabalhadores && comTrabalhador && <Erro texto={erroTrabalhadores} aoTentar={aoTentar} />}
      {comData && detalhe.erro && <Erro texto={detalhe.erro} aoTentar={detalhe.recarregar} />}
      {comData && doTrabalhador && !datas.length && (
        <p className="legenda">
          {escopo === 'rescisao' ? 'Nenhum desligamento' : 'Nenhum período de férias'} deste trabalhador nos XMLs
          {comp ? ' nesta competência' : ''}. Se a data for conhecida, digite-a.
        </p>
      )}
      {erro && <Erro texto={erro} />}
    </section>
  );
}
