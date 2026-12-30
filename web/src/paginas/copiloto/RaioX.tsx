import { useState } from 'react';
import type { RaioXEmpresa } from '../../../../server/src/integracoes/copiloto-dp';
import { Aviso, CartaoKpi, Erro, Etiqueta, Skeleton } from '../../componentes';
import { useApp } from '../../contexto';
import { qtd, competencia as fmtComp, dataHora, moeda } from '../../formato';
import { IconeAlerta, IconeCheck, IconeEscudo, IconeRadar, IconeSeta, IconeSincronizar, IconeSparkles, IconeUsuarios } from '../../icones';
import { Selo } from './Markdown';

const NIVEL: Record<string, string> = { otima: 'Situação boa', atencao: 'Pede atenção', critica: 'Situação crítica' };

const GRAVIDADE: Record<string, [string, string]> = {
  erro: ['erro', 'Crítico'], alto: ['erro', 'Crítico'], alta: ['erro', 'Crítico'], critico: ['erro', 'Crítico'],
  alerta: ['alerta', 'Alerta'], medio: ['alerta', 'Alerta'], media: ['alerta', 'Alerta'],
  info: ['info', 'Informativo'], baixo: ['info', 'Informativo'], baixa: ['info', 'Informativo'],
};

function Medidor({ nota }: { nota: number }) {
  const valor = Math.max(0, Math.min(100, Math.round(nota)));
  const circ = 2 * Math.PI * 44;
  const classe = valor >= 80 ? 'ok' : valor >= 50 ? 'alerta' : 'erro';
  return (
    <div className={`raiox-medidor ${classe}`} role="img" aria-label={`Nota da base: ${valor} de 100`}>
      <svg viewBox="0 0 108 108" width="108" height="108" aria-hidden="true">
        <circle cx="54" cy="54" r="44" className="raiox-trilha" strokeWidth="9" fill="none" />
        <circle cx="54" cy="54" r="44" className="raiox-progresso" strokeWidth="9" fill="none" strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ * (1 - valor / 100)} transform="rotate(-90 54 54)" />
      </svg>
      <div className="raiox-medidor-centro" aria-hidden="true">
        <strong className="num">{valor}</strong>
        <span>de 100</span>
      </div>
    </div>
  );
}

const valorOuAusente = (v: number | null | undefined) => (typeof v === 'number' ? moeda(v) : <Selo nome="AUSENTE" />);

export function RaioX({
  nome,
  documento,
  dados,
  carregando,
  erro,
  aoRecarregar,
  aoAnalisar,
  iaConfigurada,
}: {
  nome: string | null;
  documento: string;
  dados: RaioXEmpresa | null;
  carregando: boolean;
  erro: string | null;
  aoRecarregar: () => void;
  aoAnalisar: () => void;
  iaConfigurada: boolean;
}) {
  const { ir } = useApp();
  const [soPendentes, setSoPendentes] = useState(false);
  const [busca, setBusca] = useState('');

  if (erro && !dados) return <Erro texto={erro} aoTentar={aoRecarregar} />;
  if (!dados) {
    return carregando ? (
      <div className="pilha"><Skeleton tipo="kpi" /><Skeleton tipo="tabela" linhas={5} /></div>
    ) : null;
  }

  const { saude, forcaTrabalho: ft, rubricas: rub, checklistOnboarding: checklist, competencias } = dados;
  const monitor = dados.monitorEnvios.totais;
  const semS1010 = rub.semS1010.length;
  const divergencias = competencias.reduce((a, c) => a + c.divergencias, 0);
  const pendencias = competencias.reduce((a, c) => a + c.pendencias, 0);
  const abertos = checklist.filter((c) => c.status !== 'ok').length;
  const itens = checklist
    .filter((c) => !soPendentes || c.status !== 'ok')
    .sort((a, b) => Number(a.status === 'ok') - Number(b.status === 'ok'));
  const alertas = rub.alertas.filter((a) =>
    [a.codRubr, a.descricao, a.natRubr, a.motivo].join(' ').toLowerCase().includes(busca.trim().toLowerCase()));
  const fechamento = monitor.ultimoFechamento;

  return (
    <div className="pilha">
      <section className="cartao cop-raiox-topo">
        <Medidor nota={saude.nota} />
        <div>
          <Etiqueta classe={saude.nota >= 80 ? 'ok' : saude.nota >= 50 ? 'alerta' : 'erro'}>{NIVEL[saude.nivel] ?? saude.nivel}</Etiqueta>
          <h2>{nome || 'Empresa selecionada'}</h2>
          {documento && <p className="legenda num">{documento}</p>}
          <p>{saude.resumo}</p>
        </div>
        <div className="cop-raiox-botoes">
          <button type="button" className="botao primario" onClick={aoAnalisar}>
            <IconeSparkles size={16} /> {iaConfigurada ? 'Montar plano de ação com o modelo' : 'Perguntar sobre esta base'}
          </button>
          <button type="button" className="botao" onClick={aoRecarregar} disabled={carregando}>
            <IconeSincronizar size={15} /> {carregando ? 'Atualizando…' : 'Atualizar'}
          </button>
        </div>
      </section>

      <div className="grade grade-4">
        <CartaoKpi titulo="Trabalhadores" valor={ft.total.toLocaleString('pt-BR')}
          detalhe={`${ft.ativos} ativos · ${ft.desligados} desligados · ${ft.afastados} afastados${ft.semS2200 ? ` · ${ft.semS2200} sem S-2200` : ''}`}
          destaque={ft.semS2200 > 0 ? 'alerta' : 'primario'} icone={<IconeUsuarios size={17} />} aoClicar={() => ir('trabalhadores')} />
        <CartaoKpi titulo="Rubricas (S-1010)" valor={rub.totalS1010.toLocaleString('pt-BR')}
          detalhe={`${qtd(rub.alertas.length, 'alerta', 'alertas')} de incidência · ${semS1010} em uso sem cadastro`}
          destaque={rub.alertas.length || semS1010 ? 'alerta' : 'sucesso'} icone={<IconeEscudo size={17} />} />
        <CartaoKpi titulo="Último fechamento (S-1299)"
          valor={!fechamento ? 'Sem S-1299' : /^\d{4}(-\d{2})?$/.test(fechamento) ? fmtComp(fechamento) : dataHora(fechamento)}
          detalhe={monitor.ultimoEnvio ? `Último envio: ${dataHora(monitor.ultimoEnvio)}` : 'Sem envios registrados'}
          destaque={fechamento ? 'sucesso' : 'alerta'} icone={<IconeRadar size={17} />} aoClicar={() => ir('obter/monitor')} />
        <CartaoKpi titulo="Divergências" valor={divergencias.toLocaleString('pt-BR')}
          detalhe={`${qtd(pendencias, 'pendência', 'pendências')} de documentos`}
          destaque={divergencias ? 'erro' : pendencias ? 'alerta' : 'sucesso'} icone={<IconeAlerta size={17} />} aoClicar={() => ir('pendencias')} />
      </div>

      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>O que conferir ao assumir a empresa</h2>
            <span className="legenda">{checklist.length - abertos} de {checklist.length} itens em ordem</span>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} />
            <span>Mostrar só o que falta ({abertos})</span>
          </label>
        </div>
        <ul className="cop-checklist">
          {itens.map((item) => (
            <li key={item.id}>
              <span className={`checklist-icone ${item.status}`} aria-hidden="true">
                {item.status === 'ok' ? <IconeCheck size={15} /> : <IconeAlerta size={15} />}
              </span>
              <div>
                <strong>{item.titulo}</strong>
                <span className="sr-only">{item.status === 'ok' ? ' (em ordem)' : item.status === 'alerta' ? ' (atenção)' : ' (pendente)'}</span>
                <p>{item.detalhe}</p>
              </div>
              {item.rota && (
                <button type="button" className="botao pequeno" onClick={() => ir(item.rota)} aria-label={`${item.status === 'ok' ? 'Ver' : 'Resolver'}: ${item.titulo}`}>
                  {item.status === 'ok' ? 'Ver' : 'Resolver'} <IconeSeta size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
        {!itens.length && <p className="suave">Nada pendente neste momento.</p>}
      </section>

      <section className="cartao">
        <div className="cartao-titulo">
          <div>
            <h2>Rubricas que merecem revisão</h2>
            <span className="legenda">Incidências de INSS (CP), IRRF e FGTS e rubricas usadas sem cadastro.</span>
          </div>
          {rub.alertas.length > 0 && (
            <input type="search" className="cop-filtro" placeholder="Filtrar rubrica ou motivo" aria-label="Filtrar rubricas" value={busca} onChange={(e) => setBusca(e.target.value)} />
          )}
        </div>
        {semS1010 > 0 && (
          <Aviso tipo="alerta" titulo={`${qtd(semS1010, 'rubrica usada', 'rubricas usadas')} sem o evento S-1010 na base`}>
            Sem a tabela de rubricas não dá para conferir as incidências. Importe os XMLs S-1010.
          </Aviso>
        )}
        {!rub.alertas.length ? (
          <p className="suave">
            {rub.totalS1010 ? `Nenhum alerta nas ${rub.totalS1010} rubricas S-1010 analisadas.` : 'Nenhum S-1010 importado: não há rubricas para analisar.'}
          </p>
        ) : !alertas.length ? (
          <p className="suave">Nenhuma rubrica com esse texto.</p>
        ) : (
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr><th>Rubrica</th><th>Natureza</th><th>Incidências</th><th>Gravidade</th><th>O que verificar</th></tr>
              </thead>
              <tbody>
                {alertas.map((r, i) => {
                  const [classe, rotulo] = GRAVIDADE[r.severidade] ?? ['alerta', r.severidade];
                  return (
                    <tr key={`${r.codRubr}-${i}`}>
                      <td className="cop-rubrica"><strong>{r.codRubr}</strong> {r.descricao}</td>
                      <td className="mono">{r.natRubr || <Selo nome="AUSENTE" />}</td>
                      <td className="mono">CP {r.codIncCP || '—'} · IR {r.codIncIRRF || '—'} · FGTS {r.codIncFGTS || '—'}</td>
                      <td><Etiqueta classe={classe}>{rotulo}</Etiqueta></td>
                      <td className="cop-motivo">{r.motivo}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {competencias.length > 0 && (
        <section className="cartao">
          <h2>Competências importadas</h2>
          <div className="tabela-rolagem">
            <table className="dados">
              <thead>
                <tr>
                  <th>Competência</th><th className="dir">Trabalhadores</th><th className="dir">Proventos</th>
                  <th className="dir">Descontos</th><th className="dir">Líquido</th><th>Fechamento</th><th className="dir">Divergências</th>
                </tr>
              </thead>
              <tbody>
                {competencias.map((c) => (
                  <tr key={c.competencia}>
                    <td className="num"><strong>{fmtComp(c.competencia)}</strong></td>
                    <td className="dir num">{c.trabalhadores}</td>
                    <td className="dir num">{valorOuAusente(c.proventos)}</td>
                    <td className="dir num">{valorOuAusente(c.descontos)}</td>
                    <td className="dir num">{valorOuAusente(c.liquidoCalculado)}</td>
                    <td><Etiqueta classe={c.fechada ? 'ok' : 'alerta'}>{c.fechada ? 'Fechada' : 'Aberta'}</Etiqueta></td>
                    <td className="dir num">{c.divergencias}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
