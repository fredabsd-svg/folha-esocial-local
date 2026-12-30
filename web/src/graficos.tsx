import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { qtd, competencia as fmtComp, moeda } from './formato';

export interface PontoFolha {
  competencia: string;
  /** null quando não há dados do período: aparece como ausente, nunca como zero. */
  proventos: number | null;
  descontos: number | null;
  liquido: number | null;
  pago: number | null;
  trabalhadores: number;
  divergencias: number;
}

function formatarEixoMoeda(v: number): string {
  const curto = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `R$ ${curto(v / 1_000_000)} mi`;
  if (abs >= 1_000) return `R$ ${curto(v / 1_000)} mil`;
  return `R$ ${curto(v)}`;
}

/** Menor passo "redondo" (1, 2, 2,5 ou 5 vezes uma potência de dez) que cobre o intervalo. */
function passoRedondo(bruto: number): number {
  const base = Math.pow(10, Math.floor(Math.log10(bruto)));
  return base * ([1, 2, 2.5, 5, 10].find((m) => m * base >= bruto) ?? 10);
}

export function GraficoEvolucaoFolha({
  dados,
  competenciaAtiva,
  aoSelecionar,
}: {
  dados: PontoFolha[];
  competenciaAtiva?: string;
  aoSelecionar?: (comp: string) => void;
}) {
  const [ativoIdx, setAtivoIdx] = useState<number | null>(null);
  const [largura, setLargura] = useState(630);
  const palco = useRef<HTMLDivElement>(null);
  const grupos = useRef<Array<SVGGElement | null>>([]);

  // Desenha na largura real para o texto não encolher no celular.
  useEffect(() => {
    const el = palco.current;
    if (!el) return;
    const observador = new ResizeObserver(([e]) => setLargura(Math.max(260, Math.round(e.contentRect.width))));
    observador.observe(el);
    return () => observador.disconnect();
  }, []);

  const ordenado = useMemo(() => {
    const lista = [...dados].sort((a, b) => a.competencia.localeCompare(b.competencia));
    const maximo = largura < 420 ? 4 : 8;
    const fim = Math.max(lista.findIndex((d) => d.competencia === competenciaAtiva) + 1 || lista.length, Math.min(maximo, lista.length));
    return lista.slice(Math.max(0, fim - maximo), fim);
  }, [dados, largura, competenciaAtiva]);

  const W = largura;
  const H = 248;
  const padEsq = 66;
  const padDir = 8;
  const padTopo = 22;
  const padBase = 32;
  const areaW = W - padEsq - padDir;
  const areaH = H - padTopo - padBase;

  const valores = ordenado.flatMap((d) => [d.proventos ?? 0, d.descontos ?? 0, d.liquido ?? 0]);
  const passo = passoRedondo(Math.max(1, ...valores, -Math.min(0, ...valores)) / 4);
  const piso = Math.floor(Math.min(0, ...valores) / passo) * passo;
  const topo = Math.max(passo, Math.ceil(Math.max(0, ...valores) / passo) * passo);
  const amplitude = topo - piso;
  const yDe = (v: number) => padTopo + areaH - ((v - piso) / amplitude) * areaH;
  const ticks = Array.from({ length: Math.round(amplitude / passo) + 1 }, (_, i) => piso + i * passo);

  const step = areaW / Math.max(1, ordenado.length);
  const larguraBarra = Math.max(6, Math.min(26, step * 0.3));
  const centro = (i: number) => padEsq + i * step + step / 2;

  // A linha do líquido é interrompida nos períodos sem dados.
  const linhaLiquido = ordenado
    .map((d, i) => {
      if (d.liquido === null) return '';
      const inicio = i === 0 || ordenado[i - 1].liquido === null;
      return `${inicio ? 'M' : 'L'} ${centro(i).toFixed(1)} ${yDe(d.liquido).toFixed(1)}`;
    })
    .join(' ');

  const itemHover = ativoIdx !== null ? ordenado[ativoIdx] : null;
  const rotuloCurto = (c: string) => (step < 70 && c.length === 7 ? `${c.slice(5)}/${c.slice(2, 4)}` : fmtComp(c));
  const descricao = (d: PontoFolha) =>
    d.liquido === null
      ? `Competência ${fmtComp(d.competencia)}: sem dados completos`
      : `Competência ${fmtComp(d.competencia)}: proventos ${moeda(d.proventos)}, descontos ${moeda(d.descontos)}, líquido ${moeda(d.liquido)}`;
  const focavel = Math.max(0, ordenado.findIndex((d) => d.competencia === competenciaAtiva));

  const mover = (i: number) => {
    const alvo = Math.max(0, Math.min(ordenado.length - 1, i));
    grupos.current[alvo]?.focus();
  };

  return (
    <div className="grafico-card" onMouseLeave={() => setAtivoIdx(null)}>
      <div className="grafico-cabecalho">
        <div className="grafico-legenda" aria-label="Legenda do gráfico">
          <span className="leg-item"><i className="leg-cor proventos" /> Proventos</span>
          <span className="leg-item"><i className="leg-cor descontos" /> Descontos</span>
          <span className="leg-item"><i className="leg-cor liquido" /> Líquido calculado</span>
        </div>
        {ordenado.some((d) => d.divergencias > 0) && <span className="legenda"><i className="ponto-divergencia" /> Com divergência</span>}
      </div>

      <div className="grafico-palco" ref={palco}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="grafico-svg"
          role="group"
          aria-label="Evolução da folha por competência. Use as setas para percorrer e Enter para abrir a competência."
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padEsq} x2={W - padDir} y1={yDe(t)} y2={yDe(t)} className={t === 0 ? 'graf-eixo-base' : 'graf-grade'} />
              <text x={padEsq - 8} y={yDe(t) + 4} textAnchor="end" className="graf-tick">{formatarEixoMoeda(t)}</text>
            </g>
          ))}

          {ordenado.map((d, i) => {
            const cx = centro(i);
            const selecionada = d.competencia === competenciaAtiva;
            const barra = (v: number | null, x: number, classe: string) =>
              v === null ? null : <rect x={x} y={yDe(Math.max(0, v))} width={larguraBarra} height={Math.abs(yDe(0) - yDe(v))} rx="3" className={classe} />;
            return (
              <g
                key={d.competencia}
                ref={(el) => {
                  grupos.current[i] = el;
                }}
                className={`graf-grupo ${aoSelecionar ? 'interativo' : ''} ${selecionada ? 'selecionada' : ''} ${ativoIdx === i ? 'foco' : ''}`}
                tabIndex={i === focavel ? 0 : -1}
                role={aoSelecionar ? 'button' : 'group'}
                aria-label={descricao(d)}
                onMouseEnter={() => setAtivoIdx(i)}
                onFocus={() => setAtivoIdx(i)}
                onBlur={() => setAtivoIdx((cur) => (cur === i ? null : cur))}
                onClick={() => aoSelecionar?.(d.competencia)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') mover(i - 1);
                  else if (e.key === 'ArrowRight') mover(i + 1);
                  else if (e.key === 'Home') mover(0);
                  else if (e.key === 'End') mover(ordenado.length - 1);
                  else if (e.key === 'Escape') setAtivoIdx(null);
                  else if ((e.key === 'Enter' || e.key === ' ') && aoSelecionar) aoSelecionar(d.competencia);
                  else return;
                  e.preventDefault();
                }}
              >
                <rect x={padEsq + i * step + 2} y={padTopo - 6} width={Math.max(12, step - 4)} height={areaH + 8} rx="6" className="graf-col-bg" />
                {barra(d.proventos, cx - larguraBarra - 2, 'graf-barra-proventos')}
                {barra(d.descontos, cx + 2, 'graf-barra-descontos')}
                {d.liquido === null && (
                  <text x={cx} y={yDe(0) - 8} textAnchor="middle" className="graf-sem-dados">sem dados</text>
                )}
                <text x={cx} y={H - 10} textAnchor="middle" className={`graf-rotulo-x ${selecionada ? 'ativo' : ''}`}>
                  {rotuloCurto(d.competencia)}
                </text>
                {d.divergencias > 0 && <circle cx={cx} cy={padTopo - 10} r="3.5" className="graf-dot-divergencia" />}
              </g>
            );
          })}

          <path d={linhaLiquido || 'M 0 0'} className="graf-linha-liquido" fill="none" />
          {ordenado.map((d, i) =>
            d.liquido === null ? null : (
              <circle
                key={d.competencia}
                cx={centro(i)}
                cy={yDe(d.liquido)}
                r={ativoIdx === i || d.competencia === competenciaAtiva ? 5 : 4}
                className="graf-ponto-liquido"
                pointerEvents="none"
              />
            ),
          )}
        </svg>

        {itemHover && (
          <div
            className="grafico-tooltip"
            role="status"
            style={{ left: `${Math.min(W - 108, Math.max(108, centro(ativoIdx!)))}px` }}
          >
            <div className="grafico-tooltip-titulo">
              <strong>{fmtComp(itemHover.competencia)}</strong>
              <span>{itemHover.trabalhadores} trab.</span>
            </div>
            {itemHover.liquido === null ? (
              <span>Sem dados completos neste período.</span>
            ) : (
              <>
                <div className="grafico-tooltip-linha">
                  <span><i className="leg-cor proventos" /> Proventos</span>
                  <strong className="num">{moeda(itemHover.proventos)}</strong>
                </div>
                <div className="grafico-tooltip-linha">
                  <span><i className="leg-cor descontos" /> Descontos</span>
                  <strong className="num">{moeda(itemHover.descontos)}</strong>
                </div>
                <div className="grafico-tooltip-linha">
                  <span><i className="leg-cor liquido" /> Líquido</span>
                  <strong className="num">{moeda(itemHover.liquido)}</strong>
                </div>
                <div className="grafico-tooltip-linha">
                  <span>Pago (S-1210)</span>
                  <span className="num">{itemHover.pago === null ? 'ausente' : moeda(itemHover.pago)}</span>
                </div>
              </>
            )}
            {itemHover.divergencias > 0 && (
              <div className="grafico-tooltip-alerta">{qtd(itemHover.divergencias, 'divergência', 'divergências')} na competência</div>
            )}
          </div>
        )}
      </div>

      {/* Tabela não respeita largura de 1px: o recorte fica no contêiner. */}
      <div className="sr-only">
      <table>
        <caption>Evolução da folha por competência</caption>
        <thead>
          <tr><th>Competência</th><th>Proventos</th><th>Descontos</th><th>Líquido calculado</th><th>Pago</th><th>Divergências</th></tr>
        </thead>
        <tbody>
          {ordenado.map((d) => (
            <tr key={d.competencia}>
              <th scope="row">{fmtComp(d.competencia)}</th>
              {[d.proventos, d.descontos, d.liquido, d.pago].map((v, i) => (
                <td key={i}>{v === null ? 'sem dados' : moeda(v)}</td>
              ))}
              <td>{d.trabalhadores ? d.divergencias : 'sem dados'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

export function GraficoBarrasHorizontais({
  itens,
  aoClicar,
}: {
  itens: Array<{ rotulo: string; valor: number; destaque?: string }>;
  aoClicar?: (rotulo: string) => void;
}) {
  if (!itens.length) {
    return <div className="grafico-vazio">Nenhum evento registrado.</div>;
  }

  const max = Math.max(1, ...itens.map((i) => i.valor));

  return (
    <div className="barras-h" role="list">
      {itens.map((item) => {
        const pct = Math.max(2, (item.valor / max) * 100);
        const conteudo = (
          <>
            <div className="barras-h-rotulo">
              <span className="mono">{item.rotulo}</span>
              {item.destaque && <span className="legenda">{item.destaque}</span>}
            </div>
            <div className="barras-h-trilha" aria-hidden="true">
              <svg width="100%" height="10" preserveAspectRatio="none" viewBox="0 0 100 10">
                <rect x="0" y="0" width="100" height="10" rx="5" className="barras-h-fundo" />
                <rect x="0" y="0" width={pct} height="10" rx="5" className="barras-h-preench" />
              </svg>
            </div>
            <span className="barras-h-valor num">{item.valor.toLocaleString('pt-BR')}</span>
          </>
        );

        return aoClicar ? (
          <button
            key={item.rotulo}
            type="button"
            role="listitem"
            className="barras-h-linha clicavel"
            onClick={() => aoClicar(item.rotulo)}
          >
            {conteudo}
          </button>
        ) : (
          <div key={item.rotulo} role="listitem" className="barras-h-linha">
            {conteudo}
          </div>
        );
      })}
    </div>
  );
}

export function Sparkline({ valores, cor }: { valores: number[]; cor?: string }) {
  const gradId = useId();
  const w = 76;
  const h = 24;

  if (!valores.length) {
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="sparkline" aria-hidden="true">
        <line x1="2" y1={h / 2} x2={w - 2} y2={h / 2} stroke="var(--cor-borda)" strokeWidth="1.5" strokeDasharray="3 3" />
      </svg>
    );
  }

  const pts = valores.length === 1 ? [valores[0], valores[0]] : valores;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const pad = 3;

  const coords = pts.map((v, i) => ({
    x: pad + (i / (pts.length - 1)) * (w - pad * 2),
    y: pad + (1 - (v - min) / span) * (h - pad * 2),
  }));

  const linha = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = `${linha} L ${coords[coords.length - 1].x.toFixed(1)} ${h} L ${coords[0].x.toFixed(1)} ${h} Z`;
  const ultimo = coords[coords.length - 1];
  const stroke = cor ?? 'var(--cor-primaria)';

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="sparkline" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={linha} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={ultimo.x} cy={ultimo.y} r="2.5" fill={stroke} />
    </svg>
  );
}
