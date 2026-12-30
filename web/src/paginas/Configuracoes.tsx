import { Fragment, useEffect, useRef, useState } from 'react';
import type { ConjuntoTabelas } from '../../../server/src/calculo/tabelas';
import type { Marca } from '../../../server/src/compartilhado/tipos';
import { api, baixarPost } from '../api';
import { Campo, Carregando, Erro, Etiqueta, Modal, ModalConfirmacao, Tabs, Vazio } from '../componentes';
import { useApp, useCarregar } from '../contexto';
import { qtd, bytes, competencia as fmtComp, converterNumeroBr, dataHora, moeda, STATUS_XSD } from '../formato';
import './Configuracoes.css';

type Aba = 'marca' | 'tabelas' | 'xsd' | 'dados' | 'portal' | 'auditoria';

export function Configuracoes({ aba: abaRota }: { aba?: string }) {
  const [aba, setAba] = useState<Aba>((abaRota as Aba) || 'marca');
  useEffect(() => {
    if (abaRota) setAba(abaRota as Aba);
  }, [abaRota]);
  return (
    <>
      <div className="cabecalho-pagina">
        <div>
          <h1>Configurações</h1>
          <p>Como os relatórios saem, quais tabelas o cálculo usa e como os dados ficam guardados.</p>
        </div>
      </div>
      <Tabs
        abas={[
          { id: 'marca', rotulo: 'Marca dos relatórios' },
          { id: 'tabelas', rotulo: 'Tabelas legais' },
          { id: 'xsd', rotulo: 'Validação dos XMLs' },
          { id: 'dados', rotulo: 'Backup e dados' },
          { id: 'portal', rotulo: 'Portal e privacidade' },
          { id: 'auditoria', rotulo: 'Atividades' },
        ]}
        ativa={aba}
        aoMudar={(a) => {
          setAba(a);
          window.history.replaceState(null, '', `#/configuracoes/${a}`);
        }}
      />
      {aba === 'marca' && <MarcaCfg />}
      {aba === 'tabelas' && <TabelasCfg />}
      {aba === 'xsd' && <XsdCfg />}
      {aba === 'dados' && <DadosCfg />}
      {aba === 'portal' && <PortalCfg />}
      {aba === 'auditoria' && <Auditoria />}
    </>
  );
}

function MarcaCfg() {
  const { notificar } = useApp();
  const m = useCarregar(() => api.get<Marca>('/api/config/marca'), []);
  const [f, setF] = useState<Marca>({});
  const [salvando, setSalvando] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null);
  useEffect(() => setF(m.dados ?? {}), [m.dados]);
  const carregarLogo = (arq?: File) => {
    if (!arq) return;
    if (!/^image\/(png|jpeg)$/.test(arq.type)) return notificar('Use PNG ou JPEG.', 'erro');
    if (arq.size > 500 * 1024) return notificar('Logotipo acima de 500 KB.', 'erro');
    const r = new FileReader();
    r.onload = () => setF((x) => ({ ...x, logoDataUrl: String(r.result) }));
    r.readAsDataURL(arq);
  };
  const salvar = async () => {
    setSalvando(true);
    try {
      await api.put('/api/config/marca', f);
      m.setDados(f);
      notificar('Marca salva. Aparecerá no cabeçalho dos relatórios.');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setSalvando(false);
    }
  };
  if (m.carregando && !m.dados) return <Carregando />;
  if (m.erro) return <Erro texto={m.erro} aoTentar={m.recarregar} />;
  const alterada = JSON.stringify(f) !== JSON.stringify(m.dados ?? {});
  return (
    <div className="pilha">
      <section className="cartao pilha">
        <h2>Identidade do seu escritório</h2>
        <p className="suave">
          Os relatórios usam modelos próprios deste sistema. Aqui você define os dados e o logotipo do seu escritório, exibidos no cabeçalho.
        </p>
        <div className="grade grade-2">
          <Campo rotulo="Nome do escritório" id="mc-nome">
            <input id="mc-nome" type="text" placeholder="Ex.: Contabilidade Exemplo Ltda" value={f.nome ?? ''} onChange={(e) => setF({ ...f, nome: e.target.value })} />
          </Campo>
          <Campo rotulo="CNPJ / CRC" id="mc-doc">
            <input id="mc-doc" type="text" placeholder="Ex.: 12.345.678/0001-90 · CRC-SP 123456" value={f.documento ?? ''} onChange={(e) => setF({ ...f, documento: e.target.value })} />
          </Campo>
          <Campo rotulo="Endereço" id="mc-end">
            <input id="mc-end" type="text" placeholder="Rua, nº, cidade/UF" value={f.endereco ?? ''} onChange={(e) => setF({ ...f, endereco: e.target.value })} />
          </Campo>
          <Campo rotulo="Contato" id="mc-cont">
            <input id="mc-cont" type="text" placeholder="Telefone ou e-mail institucional" value={f.contato ?? ''} onChange={(e) => setF({ ...f, contato: e.target.value })} />
          </Campo>
        </div>
        <div className="campo">
          <span className="cfg-rotulo">Logotipo (PNG ou JPEG, até 500 KB)</span>
          <div className="linha">
            {f.logoDataUrl && <img className="cfg-logo" src={f.logoDataUrl} alt="Logotipo atual" />}
            <button type="button" className="botao pequeno" onClick={() => logoRef.current?.click()}>
              {f.logoDataUrl ? 'Trocar imagem' : 'Escolher imagem'}
            </button>
            {f.logoDataUrl && (
              <button type="button" className="botao pequeno" onClick={() => setF({ ...f, logoDataUrl: undefined })}>
                Remover logotipo
              </button>
            )}
            <input
              ref={logoRef}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(e) => {
                carregarLogo(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
        <div className="linha fim">
          {alterada && <span className="legenda" role="status">Há alterações não salvas.</span>}
          <button type="button" className="botao primario" disabled={salvando || !alterada} onClick={salvar}>
            {salvando ? 'Salvando…' : 'Salvar marca'}
          </button>
        </div>
      </section>

      {/* Prévia ao vivo do cabeçalho do relatório */}
      <section className="cartao pilha">
        <div>
          <h2>Como sai no relatório</h2>
          <span className="legenda">Exemplo do cabeçalho, com a marca que está no formulário.</span>
        </div>
        <div className="documento cfg-previa">
          <div className="doc-topo">
            <div className="cfg-empilhado">
              <h1>Resumo mensal da folha</h1>
              <span className="suave">Competência 09/2026 · Apuração mensal</span>
              <span className="legenda">Gerado localmente para conferência profissional</span>
            </div>
            {(f.nome || f.documento || f.contato || f.endereco || f.logoDataUrl) ? (
              <div className="linha">
                {f.logoDataUrl && <img src={f.logoDataUrl} alt="Prévia do logotipo" />}
                <div className="pequeno cfg-direita">
                  <strong>{f.nome || 'Seu escritório'}</strong>
                  {(f.documento || f.contato) && (
                    <div className="suave">{[f.documento, f.contato].filter(Boolean).join(' · ')}</div>
                  )}
                  {f.endereco && <div className="legenda">{f.endereco}</div>}
                </div>
              </div>
            ) : (
              <span className="legenda">Preencha os campos acima para visualizar sua marca aqui.</span>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

const numero = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (x: number) => `${(x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const vigencia = (t: { vigenciaInicio: string; vigenciaFim?: string | null }) =>
  `${fmtComp(t.vigenciaInicio)} ${t.vigenciaFim ? `a ${fmtComp(t.vigenciaFim)}` : 'em diante'}`;

type Grupo = 'inss' | 'irrf' | 'salarioMinimo' | 'salarioFamilia';

interface CampoTabela {
  chave: string;
  rotulo: string;
  valor: string;
  percentual?: boolean;
}

interface Edicao {
  grupo: Grupo;
  id: string;
  titulo: string;
  fonte: string;
  campos: CampoTabela[];
}

/** Monta os campos editáveis de uma tabela; `chave` é o caminho dentro dela. */
function camposDe(grupo: Grupo, t: ConjuntoTabelas[Grupo] extends Array<infer T> | undefined ? T : never): CampoTabela[] {
  const c = (chave: string, rotulo: string, v: number, percentual = false): CampoTabela => ({
    chave,
    rotulo,
    percentual,
    valor: percentual ? String(Number((v * 100).toFixed(4))).replace('.', ',') : numero(v),
  });
  if ('faixas' in t && grupo === 'inss') {
    return t.faixas.flatMap((f, i) => [
      c(`faixas.${i}.ate`, `Faixa ${i + 1}: até (R$)`, f.ate as number),
      c(`faixas.${i}.aliquota`, `Faixa ${i + 1}: alíquota (%)`, f.aliquota, true),
    ]);
  }
  if ('deducaoDependente' in t) {
    return [
      ...t.faixas.flatMap((f, i) => [
        ...(f.ate === null ? [] : [c(`faixas.${i}.ate`, `Faixa ${i + 1}: base até (R$)`, f.ate)]),
        c(`faixas.${i}.aliquota`, `Faixa ${i + 1}: alíquota (%)`, f.aliquota, true),
        c(`faixas.${i}.deducao`, `Faixa ${i + 1}: parcela a deduzir (R$)`, f.deducao),
      ]),
      c('deducaoDependente', 'Dedução por dependente (R$)', t.deducaoDependente),
      c('descontoSimplificado', 'Desconto simplificado (R$)', t.descontoSimplificado),
    ];
  }
  if ('limiteRemuneracao' in t) {
    return [c('limiteRemuneracao', 'Remuneração limite (R$)', t.limiteRemuneracao), c('valorCota', 'Valor da cota (R$)', t.valorCota)];
  }
  return 'valor' in t ? [c('valor', 'Valor (R$)', t.valor)] : [];
}

function TabelasCfg() {
  const { notificar, dadosAlterados } = useApp();
  const t = useCarregar(() => api.get<{ vigente: ConjuntoTabelas; padrao: ConjuntoTabelas }>('/api/tabelas'), []);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [json, setJson] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [confirmarPadrao, setConfirmarPadrao] = useState(false);
  const [restaurandoPadrao, setRestaurandoPadrao] = useState(false);

  if (t.carregando && !t.dados) return <Carregando />;
  if (t.erro) return <Erro texto={t.erro} aoTentar={t.recarregar} />;
  const v = t.dados!.vigente;

  const enviar = async (conjunto: unknown) => {
    setSalvando(true);
    try {
      await api.put('/api/tabelas', conjunto);
      notificar('Tabelas salvas. Os cálculos já usam os novos valores.');
      setEdicao(null);
      setJson(null);
      t.recarregar();
      dadosAlterados();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const salvarEdicao = () => {
    if (!edicao) return;
    setErro('');
    if (!edicao.fonte.trim()) return setErro('Informe a norma que fundamenta os valores.');
    const copia = structuredClone(v);
    const alvo = copia[edicao.grupo]!.find((x) => x.id === edicao.id)!;
    for (const c of edicao.campos) {
      const n = converterNumeroBr(c.valor);
      if (n === null || n < 0 || (c.percentual && n > 100)) return setErro(`Valor inválido em “${c.rotulo}”.`);
      const partes = c.chave.split('.');
      let destino = alvo as unknown as Record<string, unknown>;
      for (const p of partes.slice(0, -1)) destino = destino[p] as Record<string, unknown>;
      destino[partes[partes.length - 1]] = c.percentual ? Number((n / 100).toFixed(6)) : n;
    }
    // O teto do INSS é o limite da última faixa.
    if (edicao.grupo === 'inss') {
      const inss = alvo as ConjuntoTabelas['inss'][number];
      inss.teto = inss.faixas[inss.faixas.length - 1].ate;
    }
    alvo.fonte = edicao.fonte.trim();
    alvo.versao = `${alvo.versao.split('+')[0]}+editada`;
    const hoje = new Date().toISOString().slice(0, 10);
    void enviar({ ...copia, versao: `personalizada ${hoje}`, atualizadoEm: hoje });
  };

  const importarJson = () => {
    setErro('');
    try {
      void enviar(JSON.parse(json ?? ''));
    } catch {
      setErro('O texto não é um JSON válido. Confira vírgulas e aspas.');
    }
  };

  const voltarAoPadrao = async () => {
    setRestaurandoPadrao(true);
    try {
      await api.del('/api/tabelas');
      notificar('Tabelas do sistema restauradas.');
      setConfirmarPadrao(false);
      t.recarregar();
      dadosAlterados();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setRestaurandoPadrao(false);
    }
  };

  const editar = (grupo: Grupo, x: NonNullable<ConjuntoTabelas[Grupo]>[number], titulo: string) => {
    setErro('');
    setEdicao({ grupo, id: x.id, titulo, fonte: x.fonte, campos: camposDe(grupo, x) });
  };
  const botaoEditar = (grupo: Grupo, x: NonNullable<ConjuntoTabelas[Grupo]>[number], titulo: string) => (
    <button type="button" className="botao pequeno" onClick={() => editar(grupo, x, titulo)}>
      Alterar valores<span className="sr-only"> de {titulo}</span>
    </button>
  );
  const recentes = <T extends { vigenciaInicio: string }>(l: T[]) => [...l].sort((a, b) => b.vigenciaInicio.localeCompare(a.vigenciaInicio));

  return (
    <div className="pilha">
      <p className="suave">
        {v.origem === 'padrao' ? 'Em uso: tabelas que vêm com o sistema' : 'Em uso: tabelas alteradas pelo escritório'} ({v.versao}, conferidas em{' '}
        {v.atualizadoEm.split('-').reverse().join('/')}). Competência sem tabela fica com cálculo incompleto; o sistema não usa a de outro período.
        {v.observacao ? ` ${v.observacao}` : ''}
      </p>
      <div className="cfg-tabelas">
        {recentes(v.inss).map((x) => {
          const titulo = `INSS ${vigencia(x)}`;
          return (
            <section className="cartao cfg-tabela" key={x.id}>
              <div className="cfg-titulo">
                <h3>{titulo}</h3>
                {botaoEditar('inss', x, titulo)}
              </div>
              <div className="tabela-rolagem">
                <table className="dados">
                  <thead>
                    <tr>
                      <th>Salário até</th>
                      <th className="dir">Alíquota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.faixas.map((f, i) => (
                      <tr key={i}>
                        <td className="num">{moeda(f.ate)}</td>
                        <td className="dir num">{pct(f.aliquota)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="legenda">Teto {moeda(x.teto)}. {x.fonte}</p>
            </section>
          );
        })}
        {recentes(v.irrf).map((x) => {
          const titulo = `IRRF ${vigencia(x)}`;
          return (
            <section className="cartao cfg-tabela" key={x.id}>
              <div className="cfg-titulo">
                <h3>{titulo}</h3>
                {botaoEditar('irrf', x, titulo)}
              </div>
              <div className="tabela-rolagem">
                <table className="dados">
                  <thead>
                    <tr>
                      <th>Base até</th>
                      <th className="dir">Alíquota</th>
                      <th className="dir">Deduzir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.faixas.map((f, i) => (
                      <tr key={i}>
                        <td className="num">{f.ate === null ? 'acima' : moeda(f.ate)}</td>
                        <td className="dir num">{pct(f.aliquota)}</td>
                        <td className="dir num">{moeda(f.deducao)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="legenda">
                Por dependente {moeda(x.deducaoDependente)}; desconto simplificado {moeda(x.descontoSimplificado)}.
                {x.reducao &&
                  ` Redução: zera o imposto até ${moeda(x.reducao.limiteIsencao)}; até ${moeda(x.reducao.limiteReducao)}, reduz ${numero(x.reducao.constante)} − ${x.reducao.coeficiente.toLocaleString('pt-BR', { maximumFractionDigits: 6 })} × rendimentos.`}{' '}
                {x.fonte}
              </p>
            </section>
          );
        })}
        <section className="cartao cfg-tabela">
          <h3>Salário mínimo</h3>
          <ul className="cfg-lista">
            {recentes(v.salarioMinimo).map((x) => (
              <li key={x.id}>
                <span>{vigencia(x)}</span>
                <strong className="num">{moeda(x.valor)}</strong>
                {botaoEditar('salarioMinimo', x, `Salário mínimo ${vigencia(x)}`)}
                <span className="legenda">{x.fonte}</span>
              </li>
            ))}
          </ul>
        </section>
        {!!v.salarioFamilia?.length && (
          <section className="cartao cfg-tabela">
            <h3>Salário-família</h3>
            <ul className="cfg-lista">
              {recentes(v.salarioFamilia).map((x) => (
                <li key={x.id}>
                  <span>{vigencia(x)}</span>
                  <strong className="num">{moeda(x.valorCota)} por filho, até {moeda(x.limiteRemuneracao)}</strong>
                  {botaoEditar('salarioFamilia', x, `Salário-família ${vigencia(x)}`)}
                  <span className="legenda">{x.fonte}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="cartao cfg-tabela">
          <h3>FGTS e aviso prévio</h3>
          <dl className="detalhes">
            {v.fgts.map((x) => (
              <Fragment key={x.id}>
                <dt>FGTS {vigencia(x)}</dt>
                <dd>
                  {pct(x.aliquota)} (aprendiz {pct(x.aliquotaAprendiz)}); multa {pct(x.multaSemJustaCausa)}, acordo {pct(x.multaAcordo)}. {x.fonte}
                </dd>
              </Fragment>
            ))}
            <dt>Aviso prévio</dt>
            <dd>
              {v.avisoPrevio.diasBase} dias + {v.avisoPrevio.diasPorAno} por ano, até {v.avisoPrevio.maximo}. {v.avisoPrevio.fonte}
            </dd>
          </dl>
        </section>
      </div>

      <details className="cartao cfg-avancado">
        <summary>Avançado: importar arquivo ou voltar às tabelas do sistema</summary>
        <p className="legenda">Para incluir uma vigência nova, edite o conjunto completo. O sistema valida antes de salvar.</p>
        <div className="linha">
          <button type="button" className="botao pequeno" onClick={() => { setErro(''); setJson(JSON.stringify(v, null, 2)); }}>
            Editar o conjunto completo (JSON)
          </button>
          {v.origem !== 'padrao' && (
            <button type="button" className="botao pequeno perigo" onClick={() => setConfirmarPadrao(true)}>
              Voltar às tabelas do sistema
            </button>
          )}
        </div>
      </details>

      {edicao && (
        <Modal titulo={`Alterar ${edicao.titulo}`} aoFechar={() => setEdicao(null)}>
          <div className="cfg-campos">
            {edicao.campos.map((c, i) => (
              <Campo key={c.chave} rotulo={c.rotulo} id={`tb-${i}`}>
                <input
                  id={`tb-${i}`}
                  type="text"
                  inputMode="decimal"
                  value={c.valor}
                  onChange={(e) => setEdicao({ ...edicao, campos: edicao.campos.map((x, j) => (j === i ? { ...x, valor: e.target.value } : x)) })}
                />
              </Campo>
            ))}
          </div>
          <Campo rotulo="Norma que fundamenta os valores" id="tb-fonte">
            <input id="tb-fonte" type="text" value={edicao.fonte} onChange={(e) => setEdicao({ ...edicao, fonte: e.target.value })} />
          </Campo>
          {erro && <Erro texto={erro} />}
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setEdicao(null)}>Cancelar</button>
            <button type="button" className="botao primario" disabled={salvando} onClick={salvarEdicao}>
              {salvando ? 'Salvando…' : 'Validar e salvar'}
            </button>
          </div>
        </Modal>
      )}
      {json !== null && (
        <Modal titulo="Conjunto de tabelas (JSON)" largura="largo" aoFechar={() => setJson(null)}>
          <p className="legenda">Mantenha a estrutura. Cada tabela exige identificação, versão, vigência (AAAA-MM), valores e norma.</p>
          <textarea className="cfg-json" aria-label="Conteúdo JSON das tabelas" rows={18} value={json} onChange={(e) => setJson(e.target.value)} />
          {erro && <Erro texto={erro} />}
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setJson(null)}>Cancelar</button>
            <button type="button" className="botao primario" disabled={salvando} onClick={importarJson}>Validar e salvar</button>
          </div>
        </Modal>
      )}
      <ModalConfirmacao
        aberto={confirmarPadrao}
        titulo="Voltar às tabelas do sistema"
        mensagem="As alterações do escritório serão descartadas e os cálculos refeitos com as tabelas que vêm no programa."
        textoConfirmar="Descartar alterações"
        perigo
        carregando={restaurandoPadrao}
        aoConfirmar={voltarAoPadrao}
        aoFechar={() => setConfirmarPadrao(false)}
      />
    </div>
  );
}

function XsdCfg() {
  const { notificar } = useApp();
  const x = useCarregar(
    () =>
      api.get<{
        pacotes: Array<{ id: string; nome: string; importadoEm: string; arquivos: string[]; namespaces: Record<string, string> }>;
        status: Array<{ xsd_status: string; n: number }>;
      }>('/api/xsd'),
    [],
  );
  const ref = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);
  const [removerPacote, setRemoverPacote] = useState<{ id: string; nome: string } | null>(null);
  const [removendo, setRemovendo] = useState(false);

  const enviar = async (f?: File) => {
    if (!f) return;
    setOcupado(true);
    const fd = new FormData();
    fd.append('arquivo', f, f.name);
    try {
      await api.enviar('/api/xsd', fd);
      notificar('Pacote de esquemas importado. A validação dos eventos foi iniciada.');
      x.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const validar = async () => {
    setOcupado(true);
    try {
      const r = await api.post<{ validados: number; invalidos: number; semXsd: number }>('/api/xsd/validar');
      notificar(`Validação concluída: ${r.validados} válidos, ${r.invalidos} inválidos, ${r.semXsd} sem esquema.`);
      x.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const confirmarRemocaoXsd = async () => {
    if (!removerPacote) return;
    setRemovendo(true);
    try {
      await api.del(`/api/xsd/${removerPacote.id}`);
      notificar(`Pacote XSD “${removerPacote.nome}” removido.`);
      setRemoverPacote(null);
      x.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setRemovendo(false);
    }
  };

  if (x.carregando && !x.dados) return <Carregando />;
  if (x.erro) return <Erro texto={x.erro} aoTentar={x.recarregar} />;
  return (
    <section className="cartao pilha">
      <h2>Validação dos XMLs pelo leiaute oficial</h2>
      <p className="suave">
        Baixe o pacote de esquemas XSD vigente na{' '}
        <a href="https://www.gov.br/esocial/pt-br/documentacao-tecnica" target="_blank" rel="noopener noreferrer">
          Documentação Técnica do eSocial
        </a>{' '}
        e importe o ZIP aqui. Cada evento é validado contra o esquema do seu namespace (versão do leiaute), localmente, sem acesso à internet.
      </p>
      <div className="linha">
        <button type="button" className="botao primario" disabled={ocupado} onClick={() => ref.current?.click()}>
          {ocupado ? 'Processando…' : 'Importar pacote XSD (.zip)'}
        </button>
        <button type="button" className="botao" disabled={ocupado || !x.dados?.pacotes.length} onClick={validar}>
          Validar todos os eventos novamente
        </button>
        <input
          ref={ref}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            enviar(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <div className="linha">
        {x.dados?.status.map((s) => (
          <Etiqueta key={s.xsd_status} classe={STATUS_XSD[s.xsd_status]?.classe ?? 'neutra'}>
            {STATUS_XSD[s.xsd_status]?.rotulo ?? s.xsd_status}: {s.n}
          </Etiqueta>
        ))}
      </div>
      {!x.dados?.pacotes.length ? (
        <div className="aviso alerta">
          <div>
            Nenhum pacote importado: os eventos ficam como “Sem XSD”. A leitura e os relatórios funcionam normalmente; a validação estrutural fica pendente.
          </div>
        </div>
      ) : (
        <div className="tabela-rolagem">
          <table className="dados">
            <thead>
              <tr>
                <th>Pacote</th>
                <th>Importado em</th>
                <th className="dir">Arquivos</th>
                <th>Eventos cobertos</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {x.dados.pacotes.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.nome}</strong></td>
                  <td className="num">{dataHora(p.importadoEm)}</td>
                  <td className="dir num">{p.arquivos.length}</td>
                  <td className="pequeno num">{Object.values(p.namespaces).length} esquemas de evento</td>
                  <td>
                    <button type="button" className="botao pequeno perigo" onClick={() => setRemoverPacote({ id: p.id, nome: p.nome })}>
                      Remover
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ModalConfirmacao
        aberto={!!removerPacote}
        titulo="Remover pacote XSD"
        mensagem={`Deseja remover o pacote “${removerPacote?.nome ?? ''}”? Os eventos voltarão ao status de validação XSD pendente até que um novo pacote seja importado.`}
        textoConfirmar="Remover pacote"
        perigo
        carregando={removendo}
        aoConfirmar={confirmarRemocaoXsd}
        aoFechar={() => setRemoverPacote(null)}
      />
    </section>
  );
}

function DadosCfg() {
  const { notificar, dadosAlterados } = useApp();
  const d = useCarregar(
    () =>
      api.get<{ diretorio: string; protecao: string; tamanho: { bytes: number; arquivos: number }; contagens: Record<string, number>; envioExterno: string }>(
        '/api/dados',
      ),
    [],
  );
  const [senha, setSenha] = useState('');
  const [senha2, setSenha2] = useState('');
  const [rest, setRest] = useState<{ arquivo?: File; senha: string; conf: string } | null>(null);
  const [excluir, setExcluir] = useState(false);
  const [conf, setConf] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const bakRef = useRef<HTMLInputElement>(null);
  if (d.carregando && !d.dados) return <Carregando />;
  if (d.erro) return <Erro texto={d.erro} />;
  const info = d.dados!;

  const backup = async () => {
    setOcupado(true);
    try {
      await baixarPost('/api/dados/backup', { senha }, 'backup.folhabak');
      notificar('Backup gerado. Guarde a senha: sem ela não é possível restaurar.');
      setSenha('');
      setSenha2('');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const restaurar = async () => {
    if (!rest?.arquivo) return;
    setOcupado(true);
    const fd = new FormData();
    fd.append('senha', rest.senha);
    fd.append('confirmacao', rest.conf);
    fd.append('arquivo', rest.arquivo, rest.arquivo.name);
    try {
      await api.enviar('/api/dados/restaurar', fd);
      notificar('Backup restaurado.');
      setRest(null);
      dadosAlterados();
      d.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    } finally {
      setOcupado(false);
    }
  };
  const excluirTudo = async () => {
    try {
      await api.post('/api/dados/excluir-tudo', { confirmacao: conf });
      notificar('Todos os dados locais foram excluídos.');
      setExcluir(false);
      dadosAlterados();
      d.recarregar();
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };

  return (
    <div className="pilha">
      <section className="cartao pilha">
        <h2>Onde ficam os dados</h2>
        <dl className="detalhes">
          <dt>Diretório</dt>
          <dd className="mono">{info.diretorio}</dd>
          <dt>Proteção</dt>
          <dd>{info.protecao}</dd>
          <dt>Ocupação</dt>
          <dd className="num">{bytes(info.tamanho.bytes)} em {qtd(info.tamanho.arquivos, 'arquivo', 'arquivos')}</dd>
          <dt>Conteúdo</dt>
          <dd className="num">
            {Object.entries(info.contagens)
              .map(([k, v]) => `${v.toLocaleString('pt-BR')} ${CONTEUDO[k] ?? k}`)
              .join(', ')}
          </dd>
          <dt>Envio externo</dt>
          <dd>{info.envioExterno}</dd>
        </dl>
        <p className="legenda">
          Arquivos temporários: não são criados. Os ZIPs são lidos em memória e os originais são gravados já cifrados. Os logs do servidor não registram CPFs, nomes, salários ou conteúdo de XML.
        </p>
      </section>

      <section className="cartao pilha">
        <h2>Fazer backup</h2>
        <p className="suave">
          Gera um arquivo .folhabak cifrado (AES-256-GCM, chave derivada da senha por scrypt) com banco, originais e relatórios. A senha não é guardada em lugar nenhum.
        </p>
        <div className="grade grade-2">
          <Campo rotulo="Senha do backup (mínimo 10 caracteres)" id="bk-s1">
            <input id="bk-s1" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
          </Campo>
          <Campo rotulo="Repita a senha" id="bk-s2">
            <input id="bk-s2" type="password" autoComplete="new-password" value={senha2} onChange={(e) => setSenha2(e.target.value)} />
          </Campo>
        </div>
        {senha2 && senha !== senha2 && <span className="cfg-erro" role="alert">As senhas não conferem.</span>}
        <div className="linha fim">
          <button type="button" className="botao primario" disabled={senha.length < 10 || senha !== senha2 || ocupado} onClick={backup}>
            Gerar backup
          </button>
        </div>
      </section>

      <section className="cartao cfg-titulo">
        <div>
          <h2>Restaurar um backup</h2>
          <p className="suave">Substitui todos os dados atuais pelos do arquivo escolhido.</p>
        </div>
        <button type="button" className="botao" onClick={() => setRest({ senha: '', conf: '' })}>
          Restaurar backup…
        </button>
      </section>

      {/* Zona de perigo isolada */}
      <section className="cartao zona-perigo cfg-titulo cfg-perigo">
        <div>
          <h2>Excluir todos os dados</h2>
          <p className="suave">
            Apaga deste computador o banco, os arquivos originais, os relatórios, os esquemas, as configurações e a chave. Não há como desfazer: faça um
            backup antes.
          </p>
        </div>
        <button
          type="button"
          className="botao perigo"
          onClick={() => {
            setConf('');
            setExcluir(true);
          }}
        >
          Excluir todos os dados…
        </button>
      </section>

      {rest && (
        <Modal titulo="Restaurar backup" aoFechar={() => setRest(null)}>
          <div className="aviso alerta">
            <div>Os dados atuais serão substituídos pelos dados do backup.</div>
          </div>
          <div className="campo">
            <span className="cfg-rotulo">Arquivo de backup (.folhabak)</span>
            <div className="linha">
              <button type="button" className="botao pequeno" onClick={() => bakRef.current?.click()}>Escolher arquivo</button>
              <span className="pequeno">{rest.arquivo?.name ?? 'Nenhum arquivo escolhido'}</span>
              <input ref={bakRef} type="file" accept=".folhabak" hidden onChange={(e) => setRest({ ...rest, arquivo: e.target.files?.[0] })} />
            </div>
          </div>
          <Campo rotulo="Senha do backup" id="rs-senha">
            <input id="rs-senha" type="password" autoComplete="off" value={rest.senha} onChange={(e) => setRest({ ...rest, senha: e.target.value })} />
          </Campo>
          <Campo rotulo="Digite SUBSTITUIR para confirmar" id="rs-conf">
            <input id="rs-conf" type="text" value={rest.conf} onChange={(e) => setRest({ ...rest, conf: e.target.value })} />
          </Campo>
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setRest(null)}>Cancelar</button>
            <button
              type="button"
              className="botao perigo cheio"
              disabled={!rest.arquivo || rest.conf !== 'SUBSTITUIR' || rest.senha.length < 10 || ocupado}
              onClick={restaurar}
            >
              Substituir e restaurar
            </button>
          </div>
        </Modal>
      )}

      {excluir && (
        <Modal titulo="Excluir todos os dados" aoFechar={() => setExcluir(false)}>
          <div className="aviso erro">
            <div>Esta ação é definitiva e apaga todos os arquivos locais do sistema.</div>
          </div>
          <Campo rotulo="Digite EXCLUIR TODOS OS DADOS para confirmar" id="ex-conf">
            <input id="ex-conf" type="text" value={conf} onChange={(e) => setConf(e.target.value)} />
          </Campo>
          <div className="linha fim">
            <button type="button" className="botao" onClick={() => setExcluir(false)}>Cancelar</button>
            <button type="button" className="botao perigo cheio" disabled={conf !== 'EXCLUIR TODOS OS DADOS'} onClick={excluirTudo}>
              Excluir definitivamente
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function PortalCfg() {
  const { notificar } = useApp();
  const p = useCarregar(() => api.get<{ urlLogin: string }>('/api/portal'), []);
  const [url, setUrl] = useState('');
  useEffect(() => setUrl(p.dados?.urlLogin ?? ''), [p.dados]);
  const salvar = async () => {
    try {
      await api.put('/api/portal', { urlLogin: url });
      notificar('Endereço do portal salvo.');
    } catch (e) {
      notificar((e as Error).message, 'erro');
    }
  };
  return (
    <>
      <section className="cartao pilha">
        <h2>Endereço do portal oficial</h2>
        <p className="suave">Endereço da consulta manual em HTTPS no domínio .gov.br. A busca automática sempre parte de login.esocial.gov.br.</p>
        <div className="cfg-portal">
          <div className="campo">
            <label htmlFor="url-portal">Endereço</label>
            <input id="url-portal" type="text" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <button type="button" className="botao primario" onClick={salvar}>Salvar</button>
        </div>
      </section>
      <section className="cartao pilha">
        <h2>Privacidade e segurança</h2>
        <ul className="cfg-privacidade">
          <li>O serviço escuta somente em 127.0.0.1 e recusa acessos de outros computadores ou de outros sites (verificação de Host, Origem e cabeçalho próprio).</li>
          <li>O processamento da folha é local. Integrações e serviços de IA externos podem receber dados. Confira o provedor e o mascaramento antes de usar. A interface não carrega fontes, scripts ou imagens de terceiros.</li>
          <li>Faça o login Gov.br apenas no portal oficial. A busca automática usa uma janela temporária. O aplicativo não salva a senha ou os cookies do Gov.br no banco.</li>
          <li>Banco e arquivos cifrados; chave protegida pelo usuário do Windows (DPAPI).</li>
          <li>Relatórios são prévias para conferência profissional e não são documentos oficiais do eSocial. Nenhum evento é transmitido, alterado ou excluído no eSocial por este sistema.</li>
          <li>Os cálculos são determinísticos (regras versionadas e tabelas com fonte). Nenhum modelo de linguagem decide valores.</li>
        </ul>
      </section>
    </>
  );
}

const ACOES: Record<string, string> = {
  backup_gerado: 'Backup gerado',
  backup_restaurado: 'Backup restaurado',
  cofre_certificado_salvo: 'Certificado salvo',
  cofre_certificado_removido: 'Certificado removido',
  cofre_ia_salvo: 'Chave de IA salva',
  cofre_ia_removido: 'Chave de IA removida',
  cofre_serpro_salvo: 'Credenciais do Serpro salvas',
  cofre_serpro_removido: 'Credenciais do Serpro removidas',
  cofre_dataprev_salvo: 'Credenciais da Dataprev salvas',
  cofre_dataprev_removido: 'Credenciais da Dataprev removidas',
  copiloto_ia_configurado: 'IA configurada',
  copiloto_ia_removido: 'IA removida',
  dataprev_config_atualizada: 'Dataprev configurada',
  dataprev_config_removida: 'Configuração da Dataprev removida',
  serpro_config_atualizada: 'Serpro configurado',
  serpro_config_removida: 'Configuração do Serpro removida',
  serpro_chamada: 'Consulta ao Serpro',
  empresa_cadastro_removido: 'Cadastro de empresa removido',
  empresa_dados_excluidos: 'Dados de empresa excluídos',
  exclusao_importacao: 'Importação excluída',
  importacao: 'Importação',
  portal_esocial: 'Portal do eSocial',
  relatorio_exportado: 'Relatório exportado',
  relatorio_pacote_exportado: 'Pacote de relatórios exportado',
  solicitacao_registrada: 'Solicitação registrada',
  solicitacao_retomada: 'Solicitação retomada',
  tabelas_atualizadas: 'Tabelas alteradas',
  xsd_importado: 'Esquemas importados',
  assuncao_empresa: 'Empresa nova conferida',
  watcher_realtime_configurado: 'Importação automática configurada',
};
const nomeAcao = (a: string) => ACOES[a] ?? a.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

function Auditoria() {
  const a = useCarregar(() => api.get<Array<{ id: number; em: string; acao: string; detalhe: string | null }>>('/api/auditoria'), []);
  const [busca, setBusca] = useState('');
  if (a.carregando && !a.dados) return <Carregando />;
  if (a.erro) return <Erro texto={a.erro} aoTentar={a.recarregar} />;
  const termo = busca.trim().toLowerCase();
  const linhas = (a.dados ?? []).filter((x) => !termo || `${nomeAcao(x.acao)} ${x.detalhe ?? ''}`.toLowerCase().includes(termo));
  return (
    <section className="cartao pilha">
      <div className="cfg-titulo">
        <p className="suave">O que foi feito neste computador, sem dados pessoais.</p>
        <input className="cfg-busca" type="search" aria-label="Filtrar atividades" placeholder="Filtrar" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      {!linhas.length ? (
        <Vazio titulo={termo ? 'Nada com esse filtro' : 'Nenhuma atividade registrada'} />
      ) : (
        <div className="tabela-rolagem">
          <table className="dados">
            <thead>
              <tr>
                <th>Data</th>
                <th>Ação</th>
                <th>Detalhe técnico</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((x) => (
                <tr key={x.id}>
                  <td className="num">{dataHora(x.em)}</td>
                  <td>{nomeAcao(x.acao)}</td>
                  <td className="pequeno cfg-detalhe">{x.detalhe ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const CONTEUDO: Record<string, string> = {
  importacoes: 'importações',
  eventos: 'eventos',
  relatorios: 'relatórios',
  complementos: 'complementos',
};
