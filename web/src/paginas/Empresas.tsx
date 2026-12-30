import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { Campo, Erro, Etiqueta, Modal, Vazio } from '../componentes';
import { type Empresa, useApp } from '../contexto';
import { qtd, competencia as fmtComp, documentoEmpresa } from '../formato';
import { IconeEmpresa, IconeLixeira } from '../icones';
import './Empresas.css';

const VAZIO = { tpInsc: '1', documento: '', razaoSocial: '', nomeFantasia: '', perfilAcesso: '', autorizacaoObs: '', observacoes: '' };

type Coluna = 'nome' | 'ultima' | 'eventos' | 'trabalhadores' | 'alertas';
type Situacao = '' | 'aberta' | 'fechada' | 'sem';

// mantém busca e ordem ao sair e voltar da tela
let memoria: { busca: string; situacao: Situacao; coluna: Coluna; crescente: boolean } = { busca: '', situacao: '', coluna: 'nome', crescente: true };

const nomeDe = (e: Empresa) => e.razao_social ?? e.nome_fantasia ?? e.chave;
const situacaoDe = (e: Empresa): Exclude<Situacao, ''> => (!e.estatisticas.ultima ? 'sem' : e.fechada_ultima ? 'fechada' : 'aberta');
const SITUACAO = {
  aberta: { rotulo: 'Folha sem fechamento', classe: 'alerta' },
  fechada: { rotulo: 'Folha fechada', classe: 'ok' },
  sem: { rotulo: 'Sem folha importada', classe: 'neutra' },
};

function alertasDe(e: Empresa) {
  const a: Array<{ texto: string; classe: string }> = [];
  if (e.conflitos) a.push({ texto: `${qtd(e.conflitos, 'conflito', 'conflitos')}`, classe: 'erro' });
  if (e.xsd_invalidos) a.push({ texto: `${qtd(e.xsd_invalidos, 'XSD inválido', 'XSDs inválidos')}`, classe: 'erro' });
  if (e.estatisticas.ultima && e.tem_s1010 === false) a.push({ texto: 'Falta S-1010 (rubricas)', classe: 'alerta' });
  if (e.estatisticas.ultima && e.tem_s2200 === false) a.push({ texto: 'Falta S-2200 (admissões)', classe: 'alerta' });
  return a;
}

const so = (t: string) => t.toUpperCase().replace(/[^0-9A-Z]/g, '');

export function Empresas() {
  const { empresa: empresaAtiva, empresas, recarregarEmpresas, notificar, setEmpresa, dadosAlterados } = useApp();
  const [busca, setBusca] = useState(memoria.busca);
  const [situacao, setSituacao] = useState<Situacao>(memoria.situacao);
  const [ordem, setOrdem] = useState({ coluna: memoria.coluna, crescente: memoria.crescente });
  const [form, setForm] = useState<typeof VAZIO | null>(null);
  const [editando, setEditando] = useState<Empresa | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [excluir, setExcluir] = useState<Empresa | null>(null);
  const [confirmacao, setConfirmacao] = useState('');

  useEffect(() => {
    memoria = { busca, situacao, ...ordem };
  }, [busca, situacao, ordem]);

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    const digitos = /^[\d./\-\s]+$/.test(termo) ? so(termo) : '';
    const valor = (e: Empresa): string | number =>
      ordem.coluna === 'nome' ? nomeDe(e)
        : ordem.coluna === 'ultima' ? e.estatisticas.ultima ?? ''
          : ordem.coluna === 'alertas' ? alertasDe(e).length
            : e.estatisticas[ordem.coluna];
    return empresas
      .filter((e) => !situacao || situacaoDe(e) === situacao)
      .filter((e) =>
        !termo ||
        `${e.razao_social ?? ''} ${e.nome_fantasia ?? ''} ${e.perfil_acesso ?? ''}`.toLowerCase().includes(termo) ||
        (digitos && so(`${e.documento_completo ?? ''} ${e.nr_insc}`).includes(digitos)) ||
        so(e.documento_completo ?? e.nr_insc).includes(so(termo) || '§'))
      .sort((x, y) => {
        const a = valor(x);
        const b = valor(y);
        const c = typeof a === 'number' ? a - (b as number) : a.localeCompare(b as string, 'pt-BR');
        return (ordem.crescente ? c : -c) || nomeDe(x).localeCompare(nomeDe(y), 'pt-BR');
      });
  }, [empresas, busca, situacao, ordem]);

  const cabecalho = (coluna: Coluna, rotulo: string, classe = '') => (
    <th className={classe} aria-sort={ordem.coluna === coluna ? (ordem.crescente ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => setOrdem({ coluna, crescente: ordem.coluna === coluna ? !ordem.crescente : coluna === 'nome' })}>
        {rotulo}
        {ordem.coluna === coluna ? (ordem.crescente ? ' ↑' : ' ↓') : ''}
      </button>
    </th>
  );

  const selecionar = (e: Empresa) => {
    setEmpresa(e.chave);
    window.location.hash = '#/painel';
  };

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
    setOcupado(true);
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
    } finally {
      setOcupado(false);
    }
  };

  const excluirDados = async () => {
    if (!excluir) return;
    setOcupado(true);
    setErro('');
    try {
      await api.post(`/api/empresas/${excluir.id}/excluir-dados`, { confirmacao: excluir.chave });
      notificar('Dados da empresa excluídos.');
      setExcluir(null);
      dadosAlterados();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  const f = form;
  const digitado = so(confirmacao);
  const confere = !!excluir && !!digitado && [excluir.nr_insc, excluir.documento_completo ?? '', excluir.chave].some((v) => so(v) === digitado);
  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Empresas e pessoas autorizadas</h1>
          <p>As empresas aparecem sozinhas quando você importa os XMLs. Clique em uma para trabalhar nela.</p>
        </div>
        <button type="button" className="botao primario" onClick={() => abrir()}>
          <IconeEmpresa size={16} />
          Cadastrar empresa
        </button>
      </div>

      <section className="cartao pilha">
        {!empresas.length ? (
          <Vazio titulo="Nenhuma empresa ainda">
            <p>Importe os XMLs do eSocial ou cadastre a primeira empresa.</p>
            <a className="botao" href="#/importacoes">Importar XMLs</a>
          </Vazio>
        ) : (
          <>
            <div className="emp-barra">
              <div className="campo emp-busca">
                <label htmlFor="busca-empresas">Buscar por nome ou CNPJ/CPF</label>
                <input id="busca-empresas" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
              </div>
              <div className="campo">
                <label htmlFor="emp-situacao">Última folha</label>
                <select id="emp-situacao" value={situacao} onChange={(e) => setSituacao(e.target.value as Situacao)}>
                  <option value="">Todas</option>
                  {(Object.keys(SITUACAO) as Array<keyof typeof SITUACAO>).map((k) => (
                    <option key={k} value={k}>{SITUACAO[k].rotulo} ({empresas.filter((e) => situacaoDe(e) === k).length})</option>
                  ))}
                </select>
              </div>
              <span className="legenda num emp-conta">{filtradas.length} de {empresas.length}</span>
            </div>
            {!filtradas.length ? (
              <Vazio titulo="Nenhuma empresa com este filtro">
                <button type="button" className="botao" onClick={() => { setBusca(''); setSituacao(''); }}>Limpar filtros</button>
              </Vazio>
            ) : (
              <div className="tabela-rolagem">
                <table className="dados emp-tabela">
                  <thead>
                    <tr>
                      {cabecalho('nome', 'Empresa')}
                      {cabecalho('ultima', 'Última folha')}
                      {cabecalho('eventos', 'Eventos', 'dir')}
                      {cabecalho('trabalhadores', 'Trabalhadores', 'dir')}
                      {cabecalho('alertas', 'Atenção')}
                      <th><span className="sr-only">Ações</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtradas.map((e) => {
                      const ativa = e.chave === empresaAtiva;
                      const sit = SITUACAO[situacaoDe(e)];
                      return (
                        <tr key={e.id} className={`clicavel ${ativa ? 'selecionada' : ''}`} onClick={() => selecionar(e)}>
                          <td className="emp-nome">
                            <button type="button" className="botao link" onClick={(ev) => { ev.stopPropagation(); selecionar(e); }}>
                              {e.razao_social ?? 'Razão social não informada'}
                            </button>
                            {ativa && <Etiqueta classe="info">Em uso</Etiqueta>}
                            <div className="legenda num">
                              {documentoEmpresa(e.chave, e.documento_completo)}
                              {e.nome_fantasia ? ` · ${e.nome_fantasia}` : ''}
                              {e.perfil_acesso ? ` · ${e.perfil_acesso}` : ''}
                            </div>
                            {e.autorizacao_obs && <div className="legenda">{e.autorizacao_obs}</div>}
                          </td>
                          <td>
                            <Etiqueta classe={sit.classe}>{sit.rotulo}</Etiqueta>
                            {e.estatisticas.ultima && <div className="legenda num">dados até {fmtComp(e.estatisticas.ultima)}</div>}
                          </td>
                          <td className="dir num" data-rotulo="Eventos">{e.estatisticas.eventos.toLocaleString('pt-BR')}</td>
                          <td className="dir num" data-rotulo="Trabalhadores">{e.estatisticas.trabalhadores.toLocaleString('pt-BR')}</td>
                          <td>
                            <div className="emp-alertas">
                              {alertasDe(e).map((a) => <Etiqueta key={a.texto} classe={a.classe}>{a.texto}</Etiqueta>)}
                              {!alertasDe(e).length && <span className="suave">—</span>}
                            </div>
                          </td>
                          <td className="dir">
                            <button
                              type="button"
                              className="botao pequeno"
                              aria-label={`Editar ${nomeDe(e)}`}
                              onClick={(ev) => { ev.stopPropagation(); abrir(e); }}
                            >
                              Editar
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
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
            <button type="button" className="botao primario" disabled={ocupado} onClick={salvar}>{ocupado ? 'Salvando…' : 'Salvar'}</button>
          </div>
          {editando && (
            <div className="emp-excluir">
              <span className="legenda">Apaga deste computador tudo o que é desta empresa.</span>
              <button
                type="button"
                className="botao pequeno perigo"
                onClick={() => {
                  setExcluir(editando);
                  setConfirmacao('');
                  setErro('');
                  setForm(null);
                }}
              >
                <IconeLixeira size={13} />
                Excluir dados da empresa…
              </button>
            </div>
          )}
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
          <Campo rotulo={`Digite ${excluir.nr_insc} para confirmar`} id="conf-exc">
            <input id="conf-exc" type="text" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
          </Campo>
          {erro && <Erro texto={erro} />}
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setExcluir(null)}>Cancelar</button>
            <button type="button" className="botao perigo cheio" disabled={!confere || ocupado} onClick={excluirDados}>
              {ocupado ? 'Excluindo…' : 'Excluir definitivamente'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
