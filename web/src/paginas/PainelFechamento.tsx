/**
 * Quadro "a folha desta competência está pronta?": próximos passos em ordem,
 * cada um com o link que resolve, e os prazos estimados ao lado.
 */
import { api, qs } from '../api';
import { useCarregar } from '../contexto';
import { competencia as fmtComp, data } from '../formato';
import { IconeAlerta, IconeCheck } from '../icones';
import { montarItens, type Assunto, type ItemPendencia, type RespostaPendencias } from './pendencias-modelo';

export interface Cobertura {
  s1000: number;
  s1010: number;
  rubricasDoRecibo: number;
  s2200: number;
  razaoSocial: boolean;
  trabalhadoresSemCadastro: number;
  rubricasSemDescricao: number;
}

interface Guias {
  dctfweb: { disponivel: boolean };
  fgtsDigital: { disponivel: boolean };
  prazos: Array<{ tipo: string; titulo: string; dataLimite: string; diasRestantes: number; vencido: boolean }>;
}

interface Passo {
  id: string;
  /** bloqueio impede dizer que a folha está pronta; aviso só recomenda conferir. */
  peso: 'bloqueio' | 'recomendado';
  titulo: string;
  detalhe: string;
  acao: { rotulo: string; href: string };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function montarPassos(a: {
  competencia: string;
  demonstrativos: number;
  pagos: number;
  fechamento: string;
  cobertura: Cobertura | null;
  itens: ItemPendencia[];
  guias: Guias | null;
}): Passo[] {
  const { cobertura: c, itens, guias } = a;
  const passos: Passo[] = [];
  const de = (assunto: Assunto, soAcao = true) => itens.filter((i) => i.assunto === assunto && (!soAcao || i.gravidade !== 'conferir'));
  const passo = (id: string, peso: Passo['peso'], titulo: string, detalhe: string, rotulo: string, href: string) =>
    passos.push({ id, peso, titulo, detalhe, acao: { rotulo, href } });

  if (!a.demonstrativos) passo('s1200', 'bloqueio', 'Importar as remunerações (S-1200)', 'Não há demonstrativos nesta competência.', 'Importar', '#/importacoes');
  if (c && !c.s1010 && !c.rubricasDoRecibo)
    passo('s1010', 'bloqueio', 'Importar a tabela de rubricas (S-1010)', 'Sem ela e sem dados nos recibos, as incidências ficam desconhecidas.', 'Como obter', '#/obter');
  if (c?.rubricasSemDescricao)
    passo('rubricas', 'recomendado', `Descrever ${plural(c.rubricasSemDescricao, 'rubrica', 'rubricas')}`, 'Sem descrição, os relatórios mostram só a natureza.', 'Complementar', '#/complementos');
  if (c && !c.razaoSocial) passo('razao', 'recomendado', 'Informar a razão social', 'O S-1000 não traz esse campo.', 'Abrir empresas', '#/empresas');
  if (c?.trabalhadoresSemCadastro)
    passo('cadastro', 'recomendado', `Completar o cadastro de ${plural(c.trabalhadoresSemCadastro, 'trabalhador', 'trabalhadores')}`, 'Falta o S-2200 ou S-2300: nome, cargo e salário ficam ausentes.', 'Complementar', '#/complementos');
  const semPagamento = a.demonstrativos - a.pagos;
  if (semPagamento > 0)
    passo('s1210', 'bloqueio', `Importar o pagamento de ${plural(semPagamento, 'demonstrativo', 'demonstrativos')} (S-1210)`, 'Costuma ser informado no mês seguinte ao da folha.', 'Ver quais', '#/pendencias');
  const divergencias = de('divergencia').length;
  if (divergencias)
    passo('diverg', 'bloqueio', `Resolver ${plural(divergencias, 'valor que não confere', 'valores que não conferem')}`, 'XML e recálculo mostram números diferentes.', 'Resolver', '#/pendencias');
  const duplicados = de('duplicidade').length;
  if (duplicados) passo('dupl', 'bloqueio', `Conferir ${plural(duplicados, 'evento repetido', 'eventos repetidos')}`, 'Há mais de uma versão do mesmo evento.', 'Conferir', '#/pendencias');
  const semRemun = de('remuneracao').length;
  if (semRemun) passo('remun', 'recomendado', `Conferir ${plural(semRemun, 'vínculo sem remuneração', 'vínculos sem remuneração')}`, 'Pessoa ativa fora da folha do mês.', 'Conferir', '#/pendencias');
  if (a.fechamento === 'reaberta')
    passo('s1299', 'bloqueio', 'Fechar novamente a competência (S-1299)', 'Ela foi reaberta (S-1298) e não há novo fechamento importado.', 'Obter XML', '#/obter');
  else if (a.fechamento !== 'fechada')
    passo('s1299', 'bloqueio', 'Falta o fechamento (S-1299)', 'Se a folha já foi fechada no eSocial, importe o evento.', 'Obter XML', '#/obter');
  if (guias && (!guias.dctfweb.disponivel || !guias.fgtsDigital.disponivel)) {
    const faltam = [!guias.dctfweb.disponivel && 'S-5011/S-5012 (INSS e IRRF)', !guias.fgtsDigital.disponivel && 'S-5013 (FGTS)'].filter(Boolean).join(' e ');
    passo('totais', 'recomendado', 'Importar os totalizadores para conferir as guias', `Faltam ${faltam}.`, 'Obter XML', '#/obter');
  }
  const paraConferir = de('conferencia', false).length;
  if (paraConferir)
    passo('conf', 'recomendado', `Conferir ${plural(paraConferir, 'comparação que não terminou', 'comparações que não terminaram')}`, 'Falta informação para concluir; não é, por si só, um erro.', 'Conferir', '#/pendencias');
  return passos;
}

function quando(p: Guias['prazos'][number]) {
  if (p.vencido) return 'data estimada já passou';
  if (p.diasRestantes === 0) return 'vence hoje';
  return `em ${plural(p.diasRestantes, 'dia', 'dias')}`;
}

const NOME_PRAZO: Record<string, string> = { dctfweb: 'DARF (DCTFWeb)', fgts_digital: 'FGTS Digital' };

export function Fechamento(props: {
  empresa: string;
  competencia: string;
  versao: number;
  demonstrativos: number;
  pagos: number;
  fechamento: string;
  cobertura: Cobertura | null;
}) {
  const { empresa, competencia, versao } = props;
  // Cada consulta falha sozinha: um erro nas guias não esconde os passos.
  const r = useCarregar(async () => {
    const [pendencias, guias, radar] = await Promise.all([
      api.get<RespostaPendencias>(`/api/pendencias${qs({ empresa, competencia })}`),
      api.get<Guias>(`/api/guias/espelho${qs({ empresa, competencia })}`).catch(() => null),
      api.get<{ totalNovos?: number }>(`/api/radar/feed${qs({ empresa, status: 'novo' })}`).catch(() => null),
    ]);
    return { chave: `${empresa}|${competencia}`, itens: montarItens(pendencias), guias, avisos: radar?.totalNovos ?? 0 };
  }, [empresa, competencia, versao]);

  if (r.erro)
    return (
      <section className="cartao">
        <p>Não foi possível montar a situação do fechamento: {r.erro}</p>
        <button type="button" className="botao" onClick={r.recarregar}>Tentar de novo</button>
      </section>
    );
  const d = r.dados?.chave === `${empresa}|${competencia}` ? r.dados : null;
  if (!d) return <section className="cartao painel-situacao-carregando" aria-busy="true">Conferindo a competência…</section>;

  const passos = montarPassos({ ...props, itens: d.itens, guias: d.guias });
  const bloqueios = passos.filter((p) => p.peso === 'bloqueio').length;
  const prazos = d.guias?.prazos ?? [];

  return (
    <section className="cartao painel-situacao" aria-labelledby="painel-situacao-titulo">
      <div className="painel-passos">
        <h2 id="painel-situacao-titulo" className={bloqueios ? 'painel-falta' : 'painel-pronta'}>
          {bloqueios ? <IconeAlerta size={20} /> : <IconeCheck size={20} />}
          {bloqueios
            ? `A folha de ${fmtComp(competencia)} ainda não está pronta`
            : `A folha de ${fmtComp(competencia)} não tem impedimentos nos arquivos importados`}
        </h2>
        {passos.length ? (
          <ol>
            {passos.map((p, i) => (
              <li key={p.id} className={`painel-passo ${p.peso}`}>
                <span className="painel-ordem num" aria-hidden="true">{i + 1}</span>
                <div>
                  <strong>{p.titulo}</strong>
                  <span className="legenda">{p.peso === 'recomendado' ? 'Recomendado. ' : ''}{p.detalhe}</span>
                </div>
                <a className={`botao pequeno ${i === 0 ? 'primario' : ''}`} href={p.acao.href}>{p.acao.rotulo}</a>
              </li>
            ))}
          </ol>
        ) : (
          <p className="suave">Próximo passo: conferir e gerar os relatórios da competência.</p>
        )}
      </div>
      <div className="painel-prazos">
        <h3>Prazos estimados</h3>
        {prazos.length ? (
          <ul>
            {prazos.slice(0, 5).map((p, i) => (
              <li key={i}>
                <span>{NOME_PRAZO[p.tipo] ?? p.titulo}</span>
                <strong className="num">{data(p.dataLimite)}</strong>
                <span className={`legenda ${p.vencido ? 'painel-vencido' : ''}`}>{quando(p)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="legenda">Sem prazos calculados.</p>
        )}
        <p className="legenda">Confirme feriados e a data na guia oficial. O sistema não sabe se ela já foi paga.</p>
        {d.avisos > 0 && <a href="#/automacao">{plural(d.avisos, 'aviso novo', 'avisos novos')} na Automação</a>}
      </div>
    </section>
  );
}
