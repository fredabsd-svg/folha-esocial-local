import type { ReactNode } from 'react';
import { api, qs } from '../../api';
import { Erro, Etiqueta, SemEmpresa, Skeleton, Vazio } from '../../componentes';
import { useApp, useCarregar } from '../../contexto';
import { qtd, competencia as fmtComp, data, moeda } from '../../formato';
import { diasAte, textoPrazo } from './comum';

interface Totais {
  delta: number | null;
}

interface ProvaRealResp {
  temS5011: boolean;
  temS5012: boolean;
  temS5013: boolean;
  trabalhadoresConhecidos: number;
  inss: Totais & { consolidadoS5011: number | null; somaS5001: number };
  fgts: Totais & { consolidadoS5013: number | null; somaS5003: number };
  irrf: Totais & { consolidadoS5012: number | null; somaS5002: number };
  diagnostico: string;
  acaoRecomendada: string;
}

interface EspelhoResp {
  competencia: string;
  prontidao: 'pronta' | 'atencao' | 'bloqueada';
  motivoProntidao: string;
  fechadaS1299: boolean;
  reabertaS1298: boolean;
  dctfweb: {
    totalEsperadoDarf: number;
    somaInssCalc: number;
    somaIrrfRetido: number;
    itensInss: ItemReceita[];
    itensIrrf: ItemReceita[];
    vencimento: string;
  };
  fgtsDigital: { somaFgtsCalc: number; desligamentosComMulta: number; vencimento: string };
  prazos: Array<{ tipo: string; titulo: string; dataLimite: string; detalhe: string }>;
  avisos: string[];
  avisoLegal: string;
}

interface ItemReceita {
  codigo: string;
  descricao: string;
  valor: number;
}

interface PendenciasResp {
  pendencias: Array<{ categoria: string; mensagem: string; cpf?: string }>;
}

const TOLERANCIA = 0.05;

function Ausente() {
  return (
    <span className="valor ausente">
      <span className="origem">AUSENTE</span>
    </span>
  );
}

function Quantia({ v }: { v: number | null }) {
  return v === null ? <Ausente /> : <span className="num">{moeda(v)}</span>;
}

const trabalhadores = (n: number) => `${n} trabalhador${n === 1 ? '' : 'es'}`;

/** Uma frase por tributo: o contador precisa saber o que falta, não o nome do cálculo. */
function frase(total: number | null, soma: number, delta: number | null, evTotal: string, evInd: string, faltando: number) {
  if (total === null) {
    return { ok: false, texto: soma ? `Falta o total da empresa (${evTotal}).` : `Sem totalizadores importados (${evInd} e ${evTotal}).` };
  }
  const quem = faltando > 0 ? `Falta o totalizador de ${trabalhadores(faltando)} (${evInd}).` : '';
  if (delta === null) return { ok: false, texto: quem || `Faltam os totalizadores dos trabalhadores (${evInd}).` };
  if (Math.abs(delta) <= TOLERANCIA) {
    return quem ? { ok: false, texto: `Os valores batem, mas há lacuna: ${quem}` } : { ok: true, texto: 'A soma dos trabalhadores bate com o total da empresa.' };
  }
  const diferenca = `A soma dos trabalhadores está ${moeda(Math.abs(delta))} ${delta > 0 ? 'abaixo' : 'acima'} do total da empresa.`;
  return { ok: false, texto: quem ? `${quem} ${diferenca}` : diferenca };
}

interface GuiaProps {
  nome: string;
  valor: number | null;
  parcial?: string;
  origem: 'xml' | 'calculado';
  vencimento: string;
  bloqueios: string[];
  impede: boolean;
  nota?: ReactNode;
}

function Guia({ nome, valor, parcial, origem, vencimento, bloqueios, impede, nota }: GuiaProps) {
  const situacao = impede
    ? { classe: 'erro', texto: 'Ainda não pode' }
    : bloqueios.length
      ? { classe: 'alerta', texto: 'Conferir antes' }
      : { classe: 'ok', texto: 'Pronta para conferir no portal' };
  return (
    <section className="cartao auto-guia">
      <div className="auto-guia-topo">
        <h2>{nome}</h2>
        <Etiqueta classe={situacao.classe}>{situacao.texto}</Etiqueta>
      </div>
      <p className="auto-guia-valor">
        {valor === null ? (
          <Ausente />
        ) : (
          <span className={`valor ${origem}`}>
            <span className="texto num">{moeda(valor)}</span>
            <span className="origem">{origem === 'xml' ? 'XML' : 'CALC'}</span>
          </span>
        )}
      </p>
      {parcial && valor !== null && <p className="auto-guia-parcial">{parcial}</p>}
      <p className="auto-guia-vence">
        Vencimento estimado <strong className="num">{data(vencimento)}</strong> · {diasAte(vencimento) < 0 ? 'data já passada' : textoPrazo(vencimento)}
      </p>
      {bloqueios.length > 0 && (
        <ul className="auto-guia-lista">
          {bloqueios.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      {nota && <p className="auto-guia-nota">{nota}</p>}
    </section>
  );
}

export function GuiasDoMes() {
  const { empresa, competencia, versaoDados } = useApp();
  const req = useCarregar(async () => {
    if (!empresa || !competencia) return null;
    const q = qs({ empresa, competencia });
    const [prova, espelho, pend] = await Promise.all([
      api.get<ProvaRealResp>(`/api/automacao/prova-real${q}`),
      api.get<EspelhoResp>(`/api/guias/espelho${q}`),
      // Só serve para dizer quantos trabalhadores faltam; sem ele a tela segue.
      api.get<PendenciasResp>(`/api/pendencias${q}`).catch(() => null),
    ]);
    return { prova, espelho, pend, chave: `${empresa}|${competencia}` };
  }, [empresa, competencia, versaoDados]);

  if (!empresa) return <SemEmpresa />;
  if (!competencia) {
    return <Vazio titulo="Escolha a competência no topo" descricao="As guias são montadas mês a mês (ou pelo 13º)." />;
  }
  if (req.erro) return <Erro texto={req.erro} aoTentar={req.recarregar} />;
  // Não mostra números da empresa anterior enquanto carrega a nova.
  if (!req.dados || req.dados.chave !== `${empresa}|${competencia}`) return <Skeleton tipo="tabela" linhas={6} />;

  const { prova, espelho, pend } = req.dados;
  const eh13 = competencia.length === 4;
  const semInss = new Set(
    (pend?.pendencias ?? []).filter((p) => p.categoria === 'evento_ausente' && p.mensagem.includes('S-5001')).map((p) => p.cpf),
  ).size;
  const conf = [
    {
      tributo: 'INSS',
      total: prova.inss.consolidadoS5011,
      soma: prova.inss.somaS5001,
      delta: prova.inss.delta,
      folha: prova.trabalhadoresConhecidos ? espelho.dctfweb.somaInssCalc : null,
      rotuloTotal: 'S-5011',
      ...frase(prova.inss.consolidadoS5011, prova.inss.somaS5001, prova.inss.delta, 'S-5011', 'S-5001', semInss),
    },
    {
      tributo: 'IRRF',
      total: prova.irrf.consolidadoS5012,
      soma: prova.irrf.somaS5002,
      delta: prova.irrf.delta,
      folha: prova.trabalhadoresConhecidos ? espelho.dctfweb.somaIrrfRetido : null,
      rotuloTotal: 'S-5012',
      ...frase(prova.irrf.consolidadoS5012, prova.irrf.somaS5002, prova.irrf.delta, 'S-5012', 'S-5002', 0),
    },
    {
      tributo: 'FGTS',
      total: prova.fgts.consolidadoS5013,
      soma: prova.fgts.somaS5003,
      delta: prova.fgts.delta,
      folha: prova.trabalhadoresConhecidos ? espelho.fgtsDigital.somaFgtsCalc : null,
      rotuloTotal: 'S-5013',
      ...frase(prova.fgts.consolidadoS5013, prova.fgts.somaS5003, prova.fgts.delta, 'S-5013', 'S-5003', 0),
    },
  ].filter((c) => !(eh13 && c.tributo !== 'INSS' && c.total === null));

  const fechamento = espelho.reabertaS1298
    ? ['A folha foi reaberta (S-1298) e precisa de novo fechamento (S-1299).']
    : espelho.fechadaS1299
      ? []
      : ['Falta o fechamento da folha (S-1299).'];
  const bloqueios = (tributos: string[]) => [
    ...fechamento,
    ...conf.filter((c) => tributos.includes(c.tributo) && !c.ok).map((c) => `${c.tributo}: ${c.texto}`),
  ];

  const temDarf = prova.temS5011 || prova.temS5012;
  const parcialDarf = !prova.temS5011
    ? 'Parcial: só IRRF. O INSS da empresa não foi importado.'
    : !prova.temS5012 && !eh13
      ? 'Parcial: só INSS. O IRRF da empresa não foi importado.'
      : undefined;
  const codigos = [...espelho.dctfweb.itensInss, ...espelho.dctfweb.itensIrrf];
  const outrosPrazos = espelho.prazos.filter((p) => p.tipo === 'rescisao' || p.tipo === 'ferias');
  const multas = espelho.fgtsDigital.desligamentosComMulta;

  return (
    <div className="pilha">
      <div className="auto-guias">
        <Guia
          nome="DCTFWeb (DARF)"
          valor={temDarf ? espelho.dctfweb.totalEsperadoDarf : null}
          parcial={parcialDarf}
          origem="calculado"
          vencimento={espelho.dctfweb.vencimento}
          bloqueios={bloqueios(['INSS', 'IRRF'])}
          impede={fechamento.length > 0 || !temDarf}
        />
        <Guia
          nome="FGTS Digital"
          valor={prova.fgts.consolidadoS5013}
          origem="xml"
          vencimento={espelho.fgtsDigital.vencimento}
          bloqueios={bloqueios(['FGTS'])}
          impede={fechamento.length > 0 || prova.fgts.consolidadoS5013 === null}
          nota={
            multas > 0
              ? `${qtd(multas, 'desligamento', 'desligamentos')} com multa do FGTS: a guia rescisória é separada, emitida no FGTS Digital.`
              : undefined
          }
        />
      </div>

      <section className="cartao pilha">
        <div className="auto-titulo">
          <h2>Conferência dos totais de {fmtComp(espelho.competencia)}</h2>
          <button type="button" className="botao pequeno" onClick={req.recarregar} disabled={req.carregando}>
            Conferir de novo
          </button>
        </div>
        <ul className="auto-conferencia">
          {conf.map((c) => (
            <li key={c.tributo}>
              <strong>{c.tributo}</strong>
              <span>{c.texto}</span>
              <Etiqueta classe={c.ok ? 'ok' : 'alerta'}>{c.ok ? 'Confere' : 'Conferir'}</Etiqueta>
            </li>
          ))}
        </ul>
        <details className="auto-detalhe">
          <summary>Ver valores e códigos de receita</summary>
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Tributo</th>
                  <th className="dir">Total da empresa</th>
                  <th className="dir">Soma dos trabalhadores</th>
                  <th className="dir">Recalculado pela folha</th>
                  <th className="dir">Diferença</th>
                </tr>
              </thead>
              <tbody>
                {conf.map((c) => (
                  <tr key={c.tributo}>
                    <td>
                      {c.tributo} <span className="legenda">{c.rotuloTotal}</span>
                    </td>
                    <td className="dir"><Quantia v={c.total} /></td>
                    <td className="dir"><Quantia v={c.total === null && !c.soma ? null : c.delta === null && !c.soma ? null : c.soma} /></td>
                    <td className="dir"><Quantia v={c.folha} /></td>
                    <td className="dir num">{c.delta === null ? '—' : moeda(c.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="legenda">O IRRF segue o mês do pagamento e pode diferir das retenções da folha da competência.</p>
          {codigos.length > 0 && (
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Código e descrição</th>
                    <th className="dir">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {codigos.map((c) => (
                    <tr key={`${c.codigo}-${c.descricao}`}>
                      <td>{c.descricao}</td>
                      <td className="dir num">{moeda(c.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="pequeno">
            {prova.diagnostico} {prova.acaoRecomendada}
          </p>
        </details>
        {espelho.avisos.length > 0 && (
          <details className="auto-detalhe">
            <summary>Observações da conferência ({espelho.avisos.length})</summary>
            <ul className="auto-guia-lista">
              {espelho.avisos.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {outrosPrazos.length > 0 && (
        <section className="cartao pilha">
          <h2>Rescisões e férias desta competência</h2>
          <ul className="auto-prazos">
            {outrosPrazos.map((p) => (
              <li key={`${p.titulo}-${p.dataLimite}`}>
                <span className="auto-prazos-data num">
                  {data(p.dataLimite)}
                  <span className="legenda">{textoPrazo(p.dataLimite)}</span>
                </span>
                <span>
                  <strong>{p.titulo}</strong>
                  <span className="legenda">{p.detalhe}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="legenda">{espelho.avisoLegal}</p>
    </div>
  );
}
