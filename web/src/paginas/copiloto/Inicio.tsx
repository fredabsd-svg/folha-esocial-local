import { competencia as fmtComp } from '../../formato';
import { IconeAlerta, IconeCarteira, IconeNuvemDownload, IconeUsuarios } from '../../icones';

const GRUPOS = [
  {
    nome: 'Fechamento',
    Icone: IconeAlerta,
    perguntas: ['Por que a folha não fecha?', 'O que mudou em relação ao mês anterior?', 'Há algo fora do padrão nesta folha?'],
  },
  {
    nome: 'Trabalhadores',
    Icone: IconeUsuarios,
    perguntas: ['Quem foi admitido ou desligado?', 'Quais trabalhadores têm divergência?', 'Quais são os maiores líquidos desta folha?'],
  },
  {
    nome: 'Guias e prazos',
    Icone: IconeCarteira,
    perguntas: ['Quais guias vencem?', 'Quanto deu de FGTS nesta competência?', 'Os valores das guias conferem com o eSocial?'],
  },
  {
    nome: 'eSocial',
    Icone: IconeNuvemDownload,
    perguntas: ['O que significa o evento S-1298?', 'Quais eventos faltam importar?', 'O que subiu para o eSocial nos últimos 30 dias?'],
  },
];

export function Inicio({ competencia, aoPerguntar }: { competencia: string; aoPerguntar: (p: string) => void }) {
  return (
    <div className="cop-inicio">
      <h2>O que você quer conferir{competencia ? ` em ${fmtComp(competencia)}` : ''}?</h2>
      <p>As respostas usam somente os XMLs importados desta empresa. Escolha uma pergunta ou escreva a sua abaixo.</p>
      <div className="cop-grupos">
        {GRUPOS.map(({ nome, Icone, perguntas }) => (
          <section key={nome} aria-label={nome}>
            <h3><Icone size={15} /> {nome}</h3>
            {perguntas.map((p) => (
              <button key={p} type="button" className="cop-pergunta" onClick={() => aoPerguntar(p)}>{p}</button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
