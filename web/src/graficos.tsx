import { useId, useMemo, useState } from 'react';
import { competencia as fmtComp, moeda } from './formato';
import { IconeAlerta, IconeCheck } from './icones';

export interface PontoFolha {
  competencia: string;
  proventos: number;
  descontos: number;
  liquido: number;
  pago: number | null;
  trabalhadores: number;
  divergencias: number;
}

function formatarEixoMoeda(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M`;
  if (abs >= 1_000) return `R$ ${(v / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}k`;
  return `R$ ${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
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

  const ordenado = useMemo(
    () => [...dados].sort((a, b) => a.competencia.localeCompare(b.competencia)),
    [dados],
  );

  if (!ordenado.length) {
    return (
      <div className="grafico-vazio">
        Sem competências suficientes para exibir a evolução da folha.
      </div>
    );
  }

  const W = 630;
  const H = 248;
  const padEsq = 81;
  const padDir = 20;
  const padTopo = 22;
  const padBase = 36;
  const areaW = W - padEsq - padDir;
  const areaH = H - padTopo - padBase;

  const maxVal = Math.max(
    1,
    ...ordenado.flatMap((d) => [d.proventos, d.descontos, d.liquido, d.pago ?? 0]),
  );
  // Arredonda o teto para um número agradável
  const exp = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const topo = Math.ceil((maxVal * 1.12) / (exp / 2)) * (exp / 2);

  const piso = Math.min(0, ...ordenado.map(d => d.liquido));
  const amplitude = topo - piso;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((p) => ({
    val: piso + amplitude * p,
    y: padTopo + areaH * (1 - p),
  }));

  const step = areaW / ordenado.length;
  const larguraGrupo = Math.min(step * 0.66, 68);
  const larguraBarra = Math.max(8, Math.min(26, (larguraGrupo - 6) / 2));
  const yDe = (v: number) => padTopo + areaH - ((v - piso) / amplitude) * areaH;

  const pontosLiquido = ordenado.map((d, i) => ({
    x: padEsq + i * step + step / 2,
    y: yDe(d.liquido),
    d,
  }));

  const linhaLiquido = pontosLiquido
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const itemHover = ativoIdx !== null ? ordenado[ativoIdx] : null;
  const posHover = ativoIdx !== null ? pontosLiquido[ativoIdx] : null;

  return (
    <div className="grafico-card" onMouseLeave={() => setAtivoIdx(null)}>
      <div className="grafico-cabecalho">
        <div className="grafico-legenda" aria-label="Legenda do gráfico">
          <span className="leg-item"><i className="leg-cor proventos" /> Proventos</span>
          <span className="leg-item"><i className="leg-cor descontos" /> Descontos</span>
          <span className="leg-item"><i className="leg-cor liquido" /> Líquido calculado</span>
        </div>
        {ordenado.some(d => d.divergencias > 0) && <span className="legenda"><i className="ponto-divergencia" /> Divergência</span>}
      </div>

      <div className="grafico-palco">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="grafico-svg"
          role="group"
          aria-label="Evolução da folha por competência: proventos, descontos e líquido"
        >
          {/* Linhas de grade horizontais */}
          {ticks.map((t, i) => (
            <g key={i}>
              <line
                x1={padEsq}
                x2={W - padDir}
                y1={t.y}
                y2={t.y}
                className={i === 0 ? 'graf-eixo-base' : 'graf-grade'}
              />
              <text x={padEsq - 10} y={t.y + 4} textAnchor="end" className="graf-tick">
                {formatarEixoMoeda(t.val)}
              </text>
            </g>
          ))}

          {/* Colunas agrupadas */}
          {ordenado.map((d, i) => {
            const cx = padEsq + i * step + step / 2;
            const selecionada = d.competencia === competenciaAtiva;
            const emFoco = ativoIdx === i;
            const hProv = Math.max(0, yDe(0) - yDe(d.proventos));
            const hDesc = Math.max(0, yDe(0) - yDe(d.descontos));
            const xProv = cx - larguraBarra - 3;
            const xDesc = cx + 3;

            return (
              <g
                key={d.competencia}
                className={`graf-grupo ${aoSelecionar ? 'interativo' : ''} ${selecionada ? 'selecionada' : ''} ${emFoco ? 'foco' : ''}`}
                tabIndex={0}
                role={aoSelecionar ? 'button' : 'group'}
                aria-label={`Competência ${fmtComp(d.competencia)}: proventos ${moeda(d.proventos)}, descontos ${moeda(d.descontos)}, líquido ${moeda(d.liquido)}`}
                onMouseEnter={() => setAtivoIdx(i)}
                onFocus={() => setAtivoIdx(i)}
                onBlur={() => setAtivoIdx((cur) => (cur === i ? null : cur))}
                onClick={() => aoSelecionar?.(d.competencia)}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && aoSelecionar) {
                    e.preventDefault();
                    aoSelecionar(d.competencia);
                  }
                }}
              >
                {/* Faixa de fundo para hover/ativa */}
                <rect
                  x={padEsq + i * step + 3}
                  y={padTopo - 6}
                  width={Math.max(12, step - 6)}
                  height={areaH + 10}
                  rx="6"
                  className="graf-col-bg"
                />

                {/* Barra Proventos */}
                <rect
                  x={xProv}
                  y={yDe(0) - hProv}
                  width={larguraBarra}
                  height={hProv}
                  rx="3"
                  className="graf-barra-proventos"
                />

                {/* Barra Descontos */}
                <rect
                  x={xDesc}
                  y={yDe(0) - hDesc}
                  width={larguraBarra}
                  height={hDesc}
                  rx="3"
                  className="graf-barra-descontos"
                />

                {/* Rótulo X */}
                <text
                  x={cx}
                  y={H - 12}
                  textAnchor="middle"
                  className={`graf-rotulo-x ${selecionada ? 'ativo' : ''}`}
                >
                  {fmtComp(d.competencia)}
                </text>

                {/* Indicador de divergência */}
                {d.divergencias > 0 && (
                  <circle cx={cx} cy={padTopo - 10} r="3.5" className="graf-dot-divergencia" />
                )}
              </g>
            );
          })}

          {/* Linha e pontos do Líquido */}
          {pontosLiquido.length > 1 && (
            <path d={linhaLiquido} className="graf-linha-liquido" fill="none" />
          )}
          {pontosLiquido.map((p, i) => (
            <circle
              key={p.d.competencia}
              cx={p.x}
              cy={p.y}
              r={ativoIdx === i || p.d.competencia === competenciaAtiva ? 5 : 3.5}
              className="graf-ponto-liquido"
              pointerEvents="none"
            />
          ))}
        </svg>

        {itemHover && posHover && (
          <div
            className="grafico-tooltip"
            role="status"
            style={{
              left: `${Math.min(78, Math.max(18, (posHover.x / W) * 100))}%`,
            }}
          >
            <div className="grafico-tooltip-titulo">
              <strong>{fmtComp(itemHover.competencia)}</strong>
              <span>{itemHover.trabalhadores} trab.</span>
            </div>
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
            {itemHover.pago !== null && (
              <div className="grafico-tooltip-linha">
                <span>Pago (S-1210)</span>
                <span className="num">{moeda(itemHover.pago)}</span>
              </div>
            )}
            {itemHover.divergencias > 0 && (
              <div className="grafico-tooltip-alerta">
                {itemHover.divergencias} divergência(s) na competência
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function BarraCobertura({
  itens,
}: {
  itens: Array<{ rotulo: string; ok: boolean; detalhe?: string }>;
}) {
  const total = itens.length;
  const okCount = itens.filter((i) => i.ok).length;
  const pct = total ? Math.round((okCount / total) * 100) : 0;

  return (
    <div className="barra-cobertura">
      <div className="cobertura-topo">
        <div>
          <strong>Cobertura cadastral e de tabelas</strong>
          <span className="legenda">
            {okCount} de {total} itens atendidos
          </span>
        </div>
        <span className={`cobertura-pct num ${pct === 100 ? 'ok' : pct >= 50 ? 'alerta' : 'erro'}`}>
          {pct}%
        </span>
      </div>

      <div
        className="cobertura-faixa"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Cobertura cadastral: ${pct}%`}
      >
        {itens.map((item, i) => (
          <div
            key={i}
            className={`cobertura-seg ${item.ok ? 'ok' : 'pendente'}`}
            title={`${item.rotulo}: ${item.ok ? 'OK' : item.detalhe ?? 'Pendente'}`}
          />
        ))}
      </div>

      <div className="cobertura-itens">
        {itens.map((item, i) => (
          <div key={i} className={`cobertura-chip ${item.ok ? 'ok' : 'pendente'}`}>
            {item.ok ? <IconeCheck size={14} /> : <IconeAlerta size={14} />}
            <span className="cobertura-rotulo">{item.rotulo}</span>
            {item.detalhe && <span className="cobertura-detalhe">{item.detalhe}</span>}
          </div>
        ))}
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
