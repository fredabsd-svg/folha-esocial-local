import { useEffect, useState } from 'react';
import { api } from '../api';
import { Carregando, Erro, Etiqueta, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { qtd, cpf as cpfFormatado } from '../formato';
import { lerValorBr } from './complementos-util';
import './CompletarCadastro.css';

/**
 * Completar em lote o que os XMLs importados não trazem: cadastro de trabalhadores
 * sem S-2200 e descrições de rubricas sem S-1010. Cada valor é gravado como
 * complemento (selo COMP), com a origem informada.
 */
interface ValSimples {
  v: string | number | null;
  o: 'xml' | 'calculado' | 'complementado' | 'ausente';
}
interface Pendentes {
  trabalhadores: Array<{ cpf: string; matricula: string | null; temVinculo: boolean; campos: Record<string, ValSimples> }>;
  rubricas: Array<{ codRubr: string; ideTabRubr: string; natureza: string | null; tipo: string | null; descricao: ValSimples; origemDados: string }>;
}

const CAMPOS_TRAB: Array<{ id: string; rotulo: string; tipo: string }> = [
  { id: 'nome', rotulo: 'Nome', tipo: 'text' },
  { id: 'cargo', rotulo: 'Cargo', tipo: 'text' },
  { id: 'cbo', rotulo: 'CBO', tipo: 'text' },
  { id: 'salario', rotulo: 'Salário mensal', tipo: 'text' },
  { id: 'data_admissao', rotulo: 'Admissão', tipo: 'date' },
  { id: 'dependentes_irrf', rotulo: 'Dep. IRRF', tipo: 'number' },
];
const TIPO: Record<string, string> = { '1': 'Provento', '2': 'Desconto', '3': 'Informativa', '4': 'Informativa dedutora' };

const valorInicial = (v?: ValSimples) => (v && v.o === 'complementado' && v.v !== null ? String(v.v) : '');

// O que foi digitado e ainda não gravado sobrevive a uma ida a outra tela.
const rascunhos = new Map<string, { edicao: Record<string, string>; origem: string }>();

export function CompletarCadastro() {
  const { empresa, notificar, dadosAlterados, versaoDados } = useApp();
  const p = useCarregar(() => api.get<Pendentes>(`/api/complementos/pendentes?empresa=${encodeURIComponent(empresa)}`), [empresa, versaoDados]);
  const [edicao, setEdicao] = useState<Record<string, string>>(() => rascunhos.get(empresa)?.edicao ?? {});
  const [origem, setOrigem] = useState(() => rascunhos.get(empresa)?.origem ?? '');
  useEffect(() => {
    rascunhos.set(empresa, { edicao, origem });
  }, [empresa, edicao, origem]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  if (p.carregando && !p.dados) return <Carregando />;
  if (p.erro) return <Erro texto={p.erro} aoTentar={p.recarregar} />;
  if (!p.dados || (!p.dados.trabalhadores.length && !p.dados.rubricas.length))
    return (
      <section className="cartao" id="completar-cadastro">
        <Vazio titulo="Nada de cadastro pendente">
          <p>Os XMLs importados trazem a admissão dos trabalhadores e a descrição das rubricas usadas.</p>
        </Vazio>
      </section>
    );
  const { trabalhadores, rubricas } = p.dados;

  const chave = (escopo: string, ref: string, campo: string) => `${escopo}§${ref}§${campo}`;
  const valorAtual = (escopo: string, ref: string, campo: string, v?: ValSimples) => edicao[chave(escopo, ref, campo)] ?? valorInicial(v);
  const alterar = (k: string, v: string) => setEdicao((e) => ({ ...e, [k]: v }));
  const alterados = Object.values(edicao).filter((v) => v.trim()).length;
  const faltaTrab = trabalhadores.filter((t) => CAMPOS_TRAB.some((c) => t.campos[c.id]?.o === 'ausente')).length;
  const faltaRubr = rubricas.filter((r) => r.descricao.o !== 'complementado').length;

  const salvar = async () => {
    setErro('');
    const itens: Array<{ escopo: string; referencia: string; campo: string; valor: string }> = [];
    for (const [k, rawVal] of Object.entries(edicao)) {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      const [escopo, referencia, campo] = k.split('§');
      let valor = trimmed;
      if (campo === 'salario') {
        const num = lerValorBr(trimmed);
        if (num === null) return setErro(`Salário inválido para o CPF ${cpfFormatado(referencia)}. Use, por exemplo, 2.500,00.`);
        // o servidor lê o ponto como separador de milhar: enviar com vírgula decimal
        valor = String(num).replace('.', ',');
      }
      itens.push({ escopo, referencia, campo, valor });
    }
    if (!itens.length) return setErro('Nenhuma informação alterada.');
    setSalvando(true);
    try {
      const r = await api.post<{ gravados: number }>('/api/complementos/lote', { empresa, origem: origem.trim(), itens });
      notificar(`${qtd(r.gravados, 'informação gravada', 'informações gravadas')} como complemento.`);
      setEdicao({});
      dadosAlterados();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="cartao pilha" id="completar-cadastro">
      <div className="cartao-titulo">
        <h2>O que falta completar</h2>
        {alterados > 0 && <Etiqueta classe="info">{qtd(alterados, 'alteração pendente', 'alterações pendentes')}</Etiqueta>}
      </div>
      <p className="legenda">
        Faltam nos XMLs a admissão (S-2200) de alguns trabalhadores ou a tabela de rubricas (S-1010). Informe aqui (ficha de registro ou sistema de
        folha) ou baixe no eSocial Download os pedidos “Tabela de rubricas” e “Eventos de um trabalhador” e <a href="#/importacoes">importe</a>.
      </p>

      {!!trabalhadores.length && (
        <>
          <h3>
            Trabalhadores sem admissão no XML ({trabalhadores.length}) ·{' '}
            {faltaTrab ? `${faltaTrab} com campos em aberto` : 'todos completados'}
          </h3>
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th className="col-fixa">CPF / matrícula</th>
                  {CAMPOS_TRAB.map((c) => (
                    <th key={c.id}>{c.rotulo}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {trabalhadores.map((t) => (
                  <tr key={t.cpf}>
                    <td className="num col-fixa cc-nowrap">
                      <strong>{cpfFormatado(t.cpf)}</strong>
                      <div className="legenda">
                        {t.matricula ? `matrícula ${t.matricula}` : ''}
                        {t.temVinculo ? ' · com S-2200' : ''}
                      </div>
                    </td>
                    {CAMPOS_TRAB.map((c) => {
                      const v = t.campos[c.id];
                      const doXml = v?.o === 'xml' || v?.o === 'calculado';
                      return (
                        <td key={c.id}>
                          {doXml ? (
                            <span className="valor xml" title="Veio do XML: não precisa complementar">
                              <span className="texto">{String(v.v ?? '')}</span>
                            </span>
                          ) : (
                            <input
                              aria-label={`${c.rotulo} do CPF ${cpfFormatado(t.cpf)}`}
                              type={c.tipo}
                              min={c.tipo === 'number' ? 0 : undefined}
                              placeholder={c.id === 'salario' ? '2.500,00' : undefined}
                              className={`cc-${c.id}`}
                              value={valorAtual('trabalhador', t.cpf, c.id, v)}
                              onChange={(e) => alterar(chave('trabalhador', t.cpf, c.id), e.target.value)}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!!rubricas.length && (
        <>
          <h3>
            Rubricas sem S-1010 ({rubricas.length}) · {faltaRubr ? `${faltaRubr} sem descrição` : 'todas descritas'}
          </h3>
          <div className="tabela-rolagem cc-rubricas">
            <table className="dados">
              <thead>
                <tr>
                  <th className="col-fixa">Código</th>
                  <th>Natureza</th>
                  <th>Tipo</th>
                  <th>Descrição usada na empresa</th>
                </tr>
              </thead>
              <tbody>
                {rubricas.map((r) => {
                  const ref = `${r.codRubr}|${r.ideTabRubr}`;
                  return (
                    <tr key={ref}>
                      <td className="num col-fixa">
                        <strong>{r.codRubr}</strong>
                        <div className="legenda">tabela {r.ideTabRubr}</div>
                      </td>
                      <td className="num">{r.natureza ?? '—'}</td>
                      <td>{r.tipo ? (TIPO[r.tipo] ?? r.tipo) : <Etiqueta classe="alerta">desconhecido</Etiqueta>}</td>
                      <td>
                        <input
                          aria-label={`Descrição da rubrica ${r.codRubr}`}
                          type="text"
                          className="cc-descricao"
                          placeholder={r.descricao.o === 'calculado' ? String(r.descricao.v ?? '') : ''}
                          value={valorAtual('rubrica', ref, 'descricao', r.descricao)}
                          onChange={(e) => alterar(chave('rubrica', ref, 'descricao'), e.target.value)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {erro && <Erro texto={erro} />}

      <div className={`${alterados > 0 ? 'barra-salvar-sticky' : 'linha'} cc-gravar`}>
        <div className="campo cc-origem">
          <label htmlFor="lote-origem">
            Origem destas informações {alterados > 0 ? `(${qtd(alterados, 'alteração pendente', 'alterações pendentes')})` : ''}
          </label>
          <input
            id="lote-origem"
            type="text"
            placeholder="Ex.: Fichas de registro e tabela de rubricas do sistema de folha (set/2026)"
            value={origem}
            onChange={(e) => setOrigem(e.target.value)}
          />
        </div>
        <div className="linha">
          {alterados > 0 && (
            <button type="button" className="botao" onClick={() => setEdicao({})} disabled={salvando}>
              Descartar
            </button>
          )}
          <button type="button" className="botao primario" disabled={!alterados || !origem.trim() || salvando} onClick={salvar}>
            {salvando ? 'Gravando…' : alterados ? `Gravar ${qtd(alterados, 'complemento', 'complementos')}` : 'Gravar complementos'}
          </button>
        </div>
      </div>
    </section>
  );
}
