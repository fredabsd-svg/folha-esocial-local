import { useMemo, useState } from 'react';
import { api } from '../api';
import { Campo, Erro, Etiqueta, Modal, Vazio } from '../componentes';
import { type Empresa, useApp } from '../contexto';
import { competencia as fmtComp, documentoEmpresa } from '../formato';
import { IconeCheck, IconeEmpresa, IconeLixeira } from '../icones';

const VAZIO = { tpInsc: '1', documento: '', razaoSocial: '', nomeFantasia: '', perfilAcesso: '', autorizacaoObs: '', observacoes: '' };

export function Empresas() {
  const { empresa: empresaAtiva, empresas, recarregarEmpresas, notificar, setEmpresa, dadosAlterados } = useApp();
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState<typeof VAZIO | null>(null);
  const [editando, setEditando] = useState<Empresa | null>(null);
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState<Empresa | null>(null);
  const [confirmacao, setConfirmacao] = useState('');

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return empresas;
    return empresas.filter((e) =>
      `${e.razao_social ?? ''} ${e.nome_fantasia ?? ''} ${e.documento_completo ?? ''} ${e.chave} ${e.perfil_acesso ?? ''}`
        .toLowerCase()
        .includes(termo),
    );
  }, [empresas, busca]);

  const abrir = (e?: Empresa) => {
    setErro('');
    setEditando(e ?? null);
    setForm(
      e
        ? {
            tpInsc: e.tp_insc,
            documento: e.documento_completo ?? '',
            razaoSocial: e.razao_social ?? '',
            nomeFantasia: e.nome_fantasia ?? '',
            perfilAcesso: e.perfil_acesso ?? '',
            autorizacaoObs: e.autorizacao_obs ?? '',
            observacoes: e.observacoes ?? '',
          }
        : { ...VAZIO },
    );
  };

  const salvar = async () => {
    if (!form) return;
    setErro('');
    try {
      if (editando) await api.put(`/api/empresas/${editando.id}`, form);
      else {
        const r = await api.post<{ chave: string }>('/api/empresas', form);
        setEmpresa(r.chave);
      }
      await recarregarEmpresas();
      notificar('Cadastro salvo.');
      setForm(null);
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  const excluirDados = async () => {
    if (!excluir) return;
    try {
      await api.post(`/api/empresas/${excluir.id}/excluir-dados`, { confirmacao });
      notificar('Dados da empresa excluídos.');
      setExcluir(null);
      dadosAlterados();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };

  const f = form;
  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Empresas e pessoas autorizadas</h1>
          <p>
            Empresas detectadas nos XMLs aparecem automaticamente. Complete o cadastro com a razão social (o S-1000 não a traz) e registre o perfil de acesso e a autorização que você possui.
          </p>
        </div>
        <div className="barra-acoes">
          <label className="sr-only" htmlFor="busca-empresas">Buscar empresa</label>
          <input
            id="busca-empresas"
            type="search"
            placeholder="Buscar empresa ou CNPJ/CPF…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            style={{ minWidth: 220 }}
          />
          <button type="button" className="botao primario" onClick={() => abrir()}>
            <IconeEmpresa size={16} />
            Cadastrar empresa
          </button>
        </div>
      </div>

      <section className="cartao">
        {!empresas.length ? (
          <Vazio titulo="Nenhuma empresa cadastrada ou detectada" />
        ) : !filtradas.length ? (
          <Vazio titulo="Nenhuma empresa corresponde à busca" />
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Razão social</th>
                  <th>Inscrição</th>
                  <th>Perfil / autorização</th>
                  <th className="dir">Eventos</th>
                  <th className="dir">Trabalhadores</th>
                  <th>Última comp.</th>
                  <th>Cobertura & Saúde</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtradas.map((e) => {
                  const ativa = e.chave === empresaAtiva;
                  return (
                    <tr key={e.id} className={ativa ? 'selecionada' : undefined}>
                      <td>
                        <div className="linha" style={{ gap: 'var(--e2)' }}>
                          {e.razao_social ? (
                            <strong>{e.razao_social}</strong>
                          ) : (
                            <span className="valor ausente">
                              <span className="texto">razão social não informada</span>
                            </span>
                          )}
                          {ativa && <Etiqueta classe="info">Ativa</Etiqueta>}
                        </div>
                        <div className="legenda">
                          {e.nome_fantasia ? `${e.nome_fantasia} · ` : ''}
                          {e.origem_cadastro === 'cadastrada' ? 'Cadastrada' : 'Detectada nos XMLs'}
                        </div>
                      </td>
                      <td className="num">{documentoEmpresa(e.chave, e.documento_completo)}</td>
                      <td className="pequeno">
                        {e.perfil_acesso ?? '—'}
                        {e.autorizacao_obs && <div className="legenda">{e.autorizacao_obs}</div>}
                      </td>
                      <td className="dir num">{e.estatisticas.eventos}</td>
                      <td className="dir num">{e.estatisticas.trabalhadores}</td>
                      <td className="num">{fmtComp(e.estatisticas.ultima) || '—'}</td>
                      <td>
                        <div className="linha" style={{ gap: 'var(--e1)' }}>
                          {e.fechada_ultima === true && <Etiqueta classe="ok">S-1299</Etiqueta>}
                          {e.fechada_ultima === false && <Etiqueta classe="alerta">Sem S-1299</Etiqueta>}
                          {e.tem_s1010 !== undefined && (
                            <Etiqueta classe={e.tem_s1010 ? 'ok' : 'alerta'}>S-1010</Etiqueta>
                          )}
                          {e.tem_s2200 !== undefined && (
                            <Etiqueta classe={e.tem_s2200 ? 'ok' : 'alerta'}>S-2200</Etiqueta>
                          )}
                          {e.conflitos ? <Etiqueta classe="erro">{e.conflitos} confl.</Etiqueta> : null}
                          {e.xsd_invalidos ? <Etiqueta classe="erro">{e.xsd_invalidos} XSD</Etiqueta> : null}
                          {e.fechada_ultima === undefined &&
                            e.tem_s1010 === undefined &&
                            e.tem_s2200 === undefined &&
                            !e.conflitos &&
                            !e.xsd_invalidos && (
                              <Etiqueta classe={e.origem_cadastro === 'cadastrada' ? 'ok' : 'alerta'}>
                                {e.origem_cadastro === 'cadastrada' ? 'Cadastrada' : 'XML'}
                              </Etiqueta>
                            )}
                        </div>
                      </td>
                      <td className="linha">
                        <button type="button" className="botao pequeno" onClick={() => abrir(e)}>
                          Editar
                        </button>
                        {ativa ? (
                          <span className="pequeno suave" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <IconeCheck size={14} /> Selecionada
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="botao pequeno primario"
                            onClick={() => {
                              setEmpresa(e.chave);
                              window.location.hash = '#/painel';
                            }}
                          >
                            Selecionar
                          </button>
                        )}
                        <button
                          type="button"
                          className="botao pequeno perigo"
                          onClick={() => {
                            setExcluir(e);
                            setConfirmacao('');
                          }}
                        >
                          <IconeLixeira size={13} />
                          Excluir
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {f && (
        <Modal titulo={editando ? 'Editar empresa' : 'Cadastrar empresa'} aoFechar={() => setForm(null)}>
          <div className="grade grade-2">
            <Campo rotulo="Tipo de inscrição" id="e-tp">
              <select id="e-tp" value={f.tpInsc} disabled={!!editando} onChange={(e) => setForm({ ...f, tpInsc: e.target.value })}>
                <option value="1">CNPJ</option>
                <option value="2">CPF (empregador pessoa física)</option>
              </select>
            </Campo>
            <Campo
              rotulo={f.tpInsc === '1' ? 'CNPJ completo' : 'CPF'}
              id="e-doc"
              ajuda={f.tpInsc === '1' ? 'Aceita CNPJ numérico ou alfanumérico.' : undefined}
            >
              <input id="e-doc" type="text" value={f.documento} onChange={(e) => setForm({ ...f, documento: e.target.value })} />
            </Campo>
          </div>
          <Campo rotulo="Razão social / nome" id="e-razao">
            <input id="e-razao" type="text" value={f.razaoSocial} onChange={(e) => setForm({ ...f, razaoSocial: e.target.value })} />
          </Campo>
          <Campo rotulo="Nome fantasia" id="e-fant">
            <input id="e-fant" type="text" value={f.nomeFantasia} onChange={(e) => setForm({ ...f, nomeFantasia: e.target.value })} />
          </Campo>
          <Campo rotulo="Perfil de acesso ao eSocial" id="e-perfil">
            <select id="e-perfil" value={f.perfilAcesso} onChange={(e) => setForm({ ...f, perfilAcesso: e.target.value })}>
              <option value="">Não informado</option>
              <option>Titular</option>
              <option>Responsável legal</option>
              <option>Procurador</option>
            </select>
          </Campo>
          <Campo
            rotulo="Autorização / procuração (anotação)"
            id="e-aut"
            ajuda="Ex.: procuração eletrônica válida até 31/12/2027. Não informe senhas ou códigos."
          >
            <input id="e-aut" type="text" value={f.autorizacaoObs} onChange={(e) => setForm({ ...f, autorizacaoObs: e.target.value })} />
          </Campo>
          <Campo rotulo="Observações" id="e-obs">
            <input id="e-obs" type="text" value={f.observacoes} onChange={(e) => setForm({ ...f, observacoes: e.target.value })} />
          </Campo>
          {erro && <Erro texto={erro} />}
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setForm(null)}>Cancelar</button>
            <button type="button" className="botao primario" onClick={salvar}>Salvar</button>
          </div>
        </Modal>
      )}

      {excluir && (
        <Modal titulo="Excluir dados da empresa" aoFechar={() => setExcluir(null)}>
          <div className="aviso erro">
            <div>
              Serão excluídos definitivamente deste computador os eventos, complementos, solicitações e relatórios de{' '}
              <strong>{excluir.razao_social ?? excluir.chave}</strong>. O histórico de importações é mantido até que você exclua as importações.
            </div>
          </div>
          <Campo rotulo={`Digite ${excluir.chave} para confirmar`} id="conf-exc">
            <input id="conf-exc" type="text" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
          </Campo>
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setExcluir(null)}>Cancelar</button>
            <button type="button" className="botao perigo cheio" disabled={confirmacao !== excluir.chave} onClick={excluirDados}>
              Excluir definitivamente
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
