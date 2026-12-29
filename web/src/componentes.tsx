import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Celula, Coluna, Documento, Formato, Linha, Val } from '../../server/src/compartilhado/tipos';
import { api } from './api';
import { useApp } from './contexto';
import {
  competencia as fmtComp,
  converterNumeroBr,
  dataHora,
  ehVal,
  NOME_ORIGEM,
  ROTULO_ORIGEM,
  textoCelula,
} from './formato';
import { Sparkline } from './graficos';
import { IconeAlerta, IconeFechar, IconeUpload } from './icones';

// ------------------------------------------------------------------ focus trap + scroll lock
let modaisAbertos = 0;

const SELETOR_FOCAVEL =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useFocusTrap(ref: RefObject<HTMLElement | null>, aoFechar: () => void) {
  const fecharRef = useRef(aoFechar);
  fecharRef.current = aoFechar;

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    modaisAbertos += 1;
    const prevOverflow = document.body.style.overflow;
    if (modaisAbertos === 1) document.body.style.overflow = 'hidden';

    const el = ref.current;
    if (el && !el.contains(document.activeElement)) {
      const focaveis = el.querySelectorAll<HTMLElement>(SELETOR_FOCAVEL);
      const alvo = focaveis[0] ?? el;
      alvo.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        fecharRef.current();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const focaveis = Array.from(ref.current.querySelectorAll<HTMLElement>(SELETOR_FOCAVEL)).filter(
        (n) => n.offsetParent !== null || n === document.activeElement,
      );
      if (!focaveis.length) {
        e.preventDefault();
        ref.current.focus();
        return;
      }
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === primeiro || !ref.current.contains(document.activeElement)) {
          e.preventDefault();
          ultimo.focus();
        }
      } else if (document.activeElement === ultimo || !ref.current.contains(document.activeElement)) {
        e.preventDefault();
        primeiro.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      modaisAbertos = Math.max(0, modaisAbertos - 1);
      if (modaisAbertos === 0) document.body.style.overflow = prevOverflow || '';
      if (anterior && typeof anterior.focus === 'function') {
        anterior.focus();
      }
    };
  }, [ref]);
}

// ------------------------------------------------------------------ valor com origem
export function Valor({ c, f }: { c: Celula | undefined; f?: Formato }) {
  const { abrirOrigem } = useApp();
  if (!ehVal(c)) return <span className="num">{textoCelula(c ?? null, f)}</span>;
  const texto = textoCelula(c, f);
  return (
    <span className={`valor ${c.o}`}>
      <span className="texto num">{texto}</span>
      <button
        type="button"
        className="origem"
        title={`${NOME_ORIGEM[c.o]} — clique para ver a origem`}
        aria-label={`Origem: ${NOME_ORIGEM[c.o]}. Ver detalhes.`}
        onClick={(e) => {
          e.stopPropagation();
          abrirOrigem(c);
        }}
      >
        {ROTULO_ORIGEM[c.o]}
      </button>
    </span>
  );
}

export function LegendaOrigem() {
  return (
    <div className="legenda-origem" aria-label="Legenda de origem dos valores">
      <span className="valor xml">
        <span className="origem">XML</span> veio do XML importado
      </span>
      <span className="valor calculado">
        <span className="origem">CALC</span> calculado pelo sistema
      </span>
      <span className="valor complementado">
        <span className="origem">COMP</span> informado pelo usuário
      </span>
      <span className="valor ausente">
        <span className="origem">AUSENTE</span> não encontrado
      </span>
      <span>“—” não se aplica</span>
    </div>
  );
}

export function GavetaOrigem() {
  const { origem: v, abrirOrigem, pedirComplemento } = useApp();
  if (!v) return null;
  return (
    <Gaveta titulo="Origem do valor" aoFechar={() => abrirOrigem(null)}>
      <div className={`valor ${v.o} gaveta-origem-destaque`}>
        <span className="texto num">{textoCelula(v)}</span>
        <span className="origem">{ROTULO_ORIGEM[v.o]}</span>
      </div>
      <p className="suave">{NOME_ORIGEM[v.o]}</p>
      {v.x && (
        <dl className="detalhes">
          <dt>Evento</dt>
          <dd>{v.x.tipoEvento}</dd>
          <dt>Id do evento</dt>
          <dd className="mono">{v.x.eventoId}</dd>
          <dt>Recibo</dt>
          <dd className="mono">{v.x.recibo ?? 'sem recibo nos arquivos importados'}</dd>
          <dt>Campo no XML</dt>
          <dd className="mono">{v.x.campo}</dd>
          <dt>Arquivo</dt>
          <dd className="mono">{v.x.arquivo ?? '—'}</dd>
          {v.x.importacaoId && (
            <>
              <dt>Importação</dt>
              <dd>
                <a href={`#/importacoes/${v.x.importacaoId}`} onClick={() => abrirOrigem(null)}>
                  nº {v.x.importacaoId}
                </a>
              </dd>
            </>
          )}
        </dl>
      )}
      {v.c && (
        <div className="pilha">
          <dl className="detalhes">
            <dt>Regra</dt>
            <dd>
              {v.c.regra} (versão {v.c.versao})
            </dd>
            <dt>Fórmula</dt>
            <dd>{v.c.formula}</dd>
            {v.c.tabela && (
              <>
                <dt>Tabela</dt>
                <dd>
                  {v.c.tabela.id} v{v.c.tabela.versao} — {v.c.tabela.fonte}
                </dd>
              </>
            )}
            {v.c.parametros &&
              Object.entries(v.c.parametros).map(([k, p]) => <FragmentoParam key={k} k={k} v={p} />)}
          </dl>
          {!!v.c.memoria?.length && (
            <div className="tabela-rolagem">
              <table className="dados">
                <thead>
                  <tr>
                    <th>Memória de cálculo</th>
                    <th className="dir">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {v.c.memoria.map((m, i) => (
                    <tr key={i}>
                      <td>{m.descricao}</td>
                      <td className="dir num">
                        {typeof m.valor === 'number'
                          ? m.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                          : m.valor}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!!v.c.fontes?.length && (
            <div className="pequeno">
              <strong>Valores do XML usados:</strong>
              <ul>
                {v.c.fontes.map((f, i) => (
                  <li key={i} className="mono">
                    {f.tipoEvento} {f.eventoId} — {f.campo}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!v.c.incompleto?.length && (
            <Aviso tipo="alerta" titulo="Cálculo incompleto ou com ressalvas">
              <ul>
                {v.c.incompleto.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Aviso>
          )}
        </div>
      )}
      {v.m && (
        <dl className="detalhes">
          <dt>Fonte informada</dt>
          <dd>{v.m.origem}</dd>
          <dt>Registrado em</dt>
          <dd>{v.m.informadoEm ? dataHora(v.m.informadoEm) : 'cadastro da empresa'}</dd>
        </dl>
      )}
      {v.obs && <Aviso tipo="info">{v.obs}</Aviso>}
      {v.comp && (
        <button
          className="botao primario"
          type="button"
          onClick={() => {
            pedirComplemento({ ...v.comp!, formato: v.f });
            abrirOrigem(null);
          }}
        >
          {v.o === 'ausente' ? 'Informar' : 'Informar ou corrigir'} “{v.comp.rotulo}”
        </button>
      )}
    </Gaveta>
  );
}

function FragmentoParam({ k, v }: { k: string; v: unknown }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className="num">
        {v === null ? '—' : typeof v === 'number' ? v.toLocaleString('pt-BR', { maximumFractionDigits: 6 }) : String(v)}
      </dd>
    </>
  );
}

// ------------------------------------------------------------------ gaveta e modais com focus trap
function GavetaConteudo({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, aoFechar);
  return (
    <div className="fundo-modal" onClick={aoFechar}>
      <div
        className="gaveta"
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        tabIndex={-1}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cabecalho-gaveta">
          <h2>{titulo}</h2>
          <button className="botao pequeno" type="button" onClick={aoFechar} aria-label="Fechar painel">
            <IconeFechar size={15} />
            <span>Fechar</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Gaveta({
  aberto = true,
  titulo,
  aoFechar,
  children,
}: {
  aberto?: boolean;
  titulo: string;
  aoFechar: () => void;
  children: ReactNode;
}) {
  if (!aberto) return null;
  return (
    <GavetaConteudo titulo={titulo} aoFechar={aoFechar}>
      {children}
    </GavetaConteudo>
  );
}

function ModalConteudo({
  titulo,
  aoFechar,
  children,
  largura,
}: {
  titulo: string;
  aoFechar: () => void;
  children: ReactNode;
  largura?: 'padrao' | 'largo';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, aoFechar);
  return (
    <div className="fundo-modal centro" onClick={aoFechar}>
      <div
        className={`modal ${largura === 'largo' ? 'largo' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        tabIndex={-1}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cabecalho-gaveta">
          <h2>{titulo}</h2>
          <button className="botao pequeno" type="button" onClick={aoFechar} aria-label="Fechar janela">
            <IconeFechar size={15} />
            <span>Fechar</span>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Modal({
  aberto = true,
  titulo,
  aoFechar,
  children,
  largura,
}: {
  aberto?: boolean;
  titulo: string;
  aoFechar: () => void;
  children: ReactNode;
  largura?: 'padrao' | 'largo';
}) {
  if (!aberto) return null;
  return (
    <ModalConteudo titulo={titulo} aoFechar={aoFechar} largura={largura}>
      {children}
    </ModalConteudo>
  );
}

export function ModalConfirmacao({
  aberto,
  titulo,
  mensagem,
  textoConfirmar = 'Confirmar',
  textoCancelar = 'Cancelar',
  perigo = false,
  carregando = false,
  aoConfirmar,
  aoFechar,
}: {
  aberto: boolean;
  titulo: string;
  mensagem: ReactNode;
  textoConfirmar?: string;
  textoCancelar?: string;
  perigo?: boolean;
  carregando?: boolean;
  aoConfirmar: () => void | Promise<void>;
  aoFechar: () => void;
}) {
  if (!aberto) return null;
  return (
    <Modal titulo={titulo} aoFechar={carregando ? () => undefined : aoFechar}>
      <div className={perigo ? 'aviso erro' : 'aviso alerta'}>
        <IconeAlerta size={18} />
        <div>{mensagem}</div>
      </div>
      <div className="linha fim">
        <button type="button" className="botao" disabled={carregando} onClick={aoFechar}>
          {textoCancelar}
        </button>
        <button
          type="button"
          className={perigo ? 'botao perigo cheio' : 'botao primario'}
          disabled={carregando}
          onClick={aoConfirmar}
        >
          {carregando ? 'Processando…' : textoConfirmar}
        </button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ KPI, avisos, estados e skeletons
export function CartaoKpi({
  titulo,
  valor,
  detalhe,
  subtitulo,
  delta,
  sparkline,
  destaque,
  icone,
  aoClicar,
  className = '',
}: {
  titulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  subtitulo?: ReactNode;
  delta?: string | number | { texto: string; positivo?: boolean };
  sparkline?: number[];
  destaque?: 'primario' | 'sucesso' | 'alerta' | 'erro' | 'info' | 'neutro';
  icone?: ReactNode;
  aoClicar?: () => void;
  className?: string;
}) {
  const rodape = detalhe ?? subtitulo;
  const deltaObj =
    delta === undefined || delta === null
      ? null
      : typeof delta === 'object'
        ? delta
        : { texto: String(delta), positivo: typeof delta === 'number' ? delta >= 0 : !String(delta).startsWith('-') };

  const corpo = (
    <>
      <div className="kpi-topo">
        <span className="rotulo">{titulo}</span>
        {icone && <span className={`kpi-icone ${destaque ?? 'neutro'}`}>{icone}</span>}
      </div>
      <div className="kpi-meio">
        <span className="valor num">{valor}</span>
        {sparkline && sparkline.length > 0 && (
          <Sparkline
            valores={sparkline}
            cor={
              destaque === 'sucesso'
                ? 'var(--cor-sucesso)'
                : destaque === 'alerta'
                  ? 'var(--cor-alerta)'
                  : destaque === 'erro'
                    ? 'var(--cor-erro)'
                    : 'var(--cor-primaria)'
            }
          />
        )}
      </div>
      {(rodape || deltaObj) && (
        <div className="kpi-base">
          {deltaObj && (
            <span className={`kpi-delta ${deltaObj.positivo ? 'pos' : 'neg'}`}>{deltaObj.texto}</span>
          )}
          {rodape && <span className="legenda">{rodape}</span>}
        </div>
      )}
    </>
  );

  const classes = `cartao indicador cartao-kpi ${destaque ? `destaque-${destaque}` : ''} ${aoClicar ? 'clicavel' : ''} ${className}`.trim();

  if (aoClicar) {
    return (
      <button type="button" className={classes} onClick={aoClicar}>
        {corpo}
      </button>
    );
  }
  return <div className={classes}>{corpo}</div>;
}

export function Aviso({
  tipo = 'info',
  titulo,
  acao,
  children,
  className = '',
}: {
  tipo?: 'info' | 'alerta' | 'erro' | 'sucesso' | 'previa';
  titulo?: string;
  acao?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`aviso ${tipo} ${className}`.trim()} role={tipo === 'erro' ? 'alert' : 'status'}>
      <div className="aviso-corpo">
        {titulo && <strong>{titulo}</strong>}
        <div>{children}</div>
      </div>
      {acao && <div className="aviso-acao">{acao}</div>}
    </div>
  );
}

export function Skeleton({
  tipo = 'linha',
  linhas = 5,
}: {
  tipo?: 'linha' | 'kpi' | 'tabela' | 'documento';
  linhas?: number;
}) {
  if (tipo === 'kpi') {
    return (
      <div className="grade grade-4" aria-busy="true" aria-label="Carregando indicadores">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="cartao skeleton-kpi">
            <div className="skeleton skeleton-linha" style={{ width: '55%', height: 12 }} />
            <div className="skeleton skeleton-linha" style={{ width: '72%', height: 28 }} />
            <div className="skeleton skeleton-linha" style={{ width: '80%', height: 11 }} />
          </div>
        ))}
      </div>
    );
  }
  if (tipo === 'tabela') {
    return (
      <div className="cartao skeleton-tabela" aria-busy="true" aria-label="Carregando tabela">
        <div className="skeleton skeleton-linha" style={{ width: '32%', height: 18, marginBottom: 14 }} />
        <div className="skeleton skeleton-linha" style={{ width: '100%', height: 32, marginBottom: 8 }} />
        {Array.from({ length: linhas }).map((_, i) => (
          <div
            key={i}
            className="skeleton skeleton-linha"
            style={{ width: `${94 - (i % 3) * 6}%`, height: 26, marginBottom: 6 }}
          />
        ))}
      </div>
    );
  }
  if (tipo === 'documento') {
    return (
      <div className="documento skeleton-doc" aria-busy="true" aria-label="Carregando documento">
        <div className="skeleton skeleton-linha" style={{ width: '48%', height: 24 }} />
        <div className="grade grade-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton skeleton-linha" style={{ width: '100%', height: 38 }} />
          ))}
        </div>
        <div className="skeleton skeleton-linha" style={{ width: '100%', height: 42 }} />
        {Array.from({ length: linhas }).map((_, i) => (
          <div key={i} className="skeleton skeleton-linha" style={{ width: '100%', height: 28 }} />
        ))}
      </div>
    );
  }
  return (
    <div className="pilha" aria-busy="true" aria-label="Carregando conteúdo">
      {Array.from({ length: linhas }).map((_, i) => (
        <div key={i} className="skeleton skeleton-linha" style={{ width: `${92 - (i % 3) * 14}%`, height: 16 }} />
      ))}
    </div>
  );
}

export function Dropzone({
  onFiles,
  accept = '.zip,.xml',
  multiple = true,
  carregando = false,
  titulo = 'Arraste arquivos ZIP ou XML aqui, ou clique para escolher',
  subtitulo = 'Aceita múltiplos arquivos e ZIPs com subpastas. Originais são cifrados sem alteração.',
  desabilitado = false,
}: {
  onFiles: (files: FileList | File[]) => void;
  accept?: string;
  multiple?: boolean;
  carregando?: boolean;
  titulo?: string;
  subtitulo?: string;
  desabilitado?: boolean;
}) {
  const [ativo, setAtivo] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const bloqueado = carregando || desabilitado;

  const acionar = () => {
    if (!bloqueado) inputRef.current?.click();
  };

  return (
    <>
      <div
        className={`dropzone ${ativo ? 'ativo' : ''} ${carregando ? 'carregando-dz' : ''} ${bloqueado ? 'desabilitado' : ''}`}
        role="button"
        tabIndex={bloqueado ? -1 : 0}
        aria-disabled={bloqueado}
        aria-label={titulo}
        onClick={acionar}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            acionar();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!bloqueado) setAtivo(true);
        }}
        onDragLeave={() => setAtivo(false)}
        onDrop={(e) => {
          e.preventDefault();
          setAtivo(false);
          if (!bloqueado && e.dataTransfer.files?.length) {
            onFiles(e.dataTransfer.files);
          }
        }}
      >
        <div className="dropzone-icone">
          <IconeUpload size={26} />
        </div>
        <strong className="dropzone-titulo">{carregando ? 'Importando arquivos… aguarde' : titulo}</strong>
        {subtitulo && <p className="dropzone-subtitulo">{subtitulo}</p>}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        disabled={bloqueado}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );
}

export function Carregando({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div className="carregando" role="status">
      {texto}
    </div>
  );
}

export function Erro({ texto, aoTentar }: { texto: string; aoTentar?: () => void }) {
  return (
    <div className="aviso erro" role="alert">
      <div>
        <strong>Não foi possível concluir</strong>
        {texto}
        {aoTentar && (
          <div style={{ marginTop: 8 }}>
            <button type="button" className="botao pequeno" onClick={aoTentar}>
              Tentar novamente
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function Vazio({
  titulo,
  descricao,
  acao,
  icone,
  children,
}: {
  titulo: string;
  descricao?: ReactNode;
  acao?: ReactNode;
  icone?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="vazio">
      {icone && <div className="vazio-icone">{icone}</div>}
      <strong>{titulo}</strong>
      {descricao && <p>{descricao}</p>}
      {children}
      {acao && <div style={{ marginTop: 8 }}>{acao}</div>}
    </div>
  );
}

export function Etiqueta({ classe, children }: { classe: string; children: ReactNode }) {
  return <span className={`etiqueta ${classe}`}>{children}</span>;
}

export function Campo({
  rotulo,
  id,
  ajuda,
  children,
}: {
  rotulo: string;
  id?: string;
  ajuda?: string;
  children: ReactNode;
}) {
  return (
    <div className="campo">
      <label htmlFor={id}>{rotulo}</label>
      {children}
      {ajuda && <span className="ajuda">{ajuda}</span>}
    </div>
  );
}

export function SemEmpresa() {
  return (
    <Vazio titulo="Nenhuma empresa selecionada">
      <p>Importe XMLs do eSocial (ou carregue a demonstração) para que as empresas apareçam aqui.</p>
      <a className="botao primario" href="#/importacoes">
        Ir para Importações
      </a>
    </Vazio>
  );
}

// ------------------------------------------------------------------ tabela de documento
export function TabelaDoc({
  colunas,
  linhas,
  colFixa = false,
}: {
  colunas: Coluna[];
  linhas: Linha[];
  colFixa?: boolean;
}) {
  return (
    <div className="tabela-rolagem">
      <table className={`dados ${colFixa ? 'col-fixa' : ''}`}>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.id} className={c.alinhar === 'dir' ? 'dir' : ''}>
                {c.rotulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => {
            if (l.tipo === 'grupo') {
              const t = colunas.map((c) => l.c[c.id]).filter((x) => x !== undefined && x !== null);
              return (
                <tr key={i} className="grupo">
                  <td colSpan={colunas.length}>
                    {t.map((x, j) => (
                      <span key={j} style={{ marginRight: 12 }}>
                        <Valor c={x} />
                      </span>
                    ))}
                  </td>
                </tr>
              );
            }
            const destaque = l.tipo === 'subtotal' || l.tipo === 'total';
            return (
              <tr key={i} className={l.tipo ?? ''}>
                {colunas.map((c) => {
                  const cel = l.c[c.id];
                  return (
                    <td key={c.id} className={c.alinhar === 'dir' ? 'dir' : ''}>
                      {cel === undefined || (cel === null && destaque) ? '' : <Valor c={cel} f={c.tipo} />}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Alias compatível para renderização de tabelas estruturadas. */
export const Tabela = TabelaDoc;

// ------------------------------------------------------------------ documento
export function DocumentoView({ doc, mostrarOrigem = true }: { doc: Documento; mostrarOrigem?: boolean }) {
  return (
    <article className={`documento ${mostrarOrigem ? '' : 'sem-origem'}`} aria-label={doc.titulo}>
      <div className="doc-topo">
        <div className="pilha" style={{ gap: 4 }}>
          <h1>{doc.titulo}</h1>
          {doc.subtitulo && <span className="suave">{doc.subtitulo}</span>}
          <span className="legenda">Gerado em {dataHora(doc.geradoEm)}</span>
        </div>
        {(doc.marca?.nome || doc.marca?.logoDataUrl) && (
          <div className="linha">
            {doc.marca?.logoDataUrl && (
              <img src={doc.marca.logoDataUrl} alt={`Logotipo de ${doc.marca.nome ?? 'escritório'}`} />
            )}
            <div className="pequeno">
              <strong>{doc.marca?.nome}</strong>
              <div className="suave">{[doc.marca?.documento, doc.marca?.contato].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
        )}
      </div>
      <div className="campos c4">
        {doc.cabecalho.map((c, i) => (
          <div className="item" key={i}>
            <span className="rotulo">{c.rotulo}</span>
            <Valor c={c.val} />
          </div>
        ))}
      </div>
      <div className="aviso previa">{doc.aviso}</div>
      {doc.blocos.map((b, i) => (
        <section key={i} className={`bloco ${b.destaque ?? ''} ${b.quebraPagina ? 'quebra' : ''}`}>
          {b.titulo && <h2>{b.titulo}</h2>}
          {b.subtitulo && <p className="suave">{b.subtitulo}</p>}
          {!!b.campos?.length && (
            <div className={`campos c${b.colunasCampos ?? 3}`}>
              {b.campos.map((c, j) => (
                <div className="item" key={j}>
                  <span className="rotulo">{c.rotulo}</span>
                  <Valor c={c.val} />
                </div>
              ))}
            </div>
          )}
          {b.tabela && <TabelaDoc colunas={b.tabela.colunas} linhas={b.tabela.linhas} />}
          {!!b.notas?.length && (
            <div className="notas">
              {b.notas.map((n, j) => (
                <p key={j}>{n}</p>
              ))}
            </div>
          )}
          {!!b.assinaturas?.length && (
            <div>
              <p className="pequeno">{b.assinaturas[0]}</p>
              <div className="assinaturas">
                {b.assinaturas.slice(1).map((a, j) => (
                  <span key={j}>{a}</span>
                ))}
              </div>
            </div>
          )}
        </section>
      ))}
      {!!doc.pendencias.length && <ListaPendencias pendencias={doc.pendencias} />}
      {mostrarOrigem && <LegendaOrigem />}
    </article>
  );
}

const NIVEL: Record<string, { rotulo: string; classe: string }> = {
  erro: { rotulo: 'Erro', classe: 'erro' },
  alerta: { rotulo: 'Alerta', classe: 'alerta' },
  info: { rotulo: 'Informação', classe: 'info' },
};
const CATEGORIA: Record<string, string> = {
  ausente: 'Dado ausente',
  divergencia: 'Divergência',
  evento_ausente: 'Evento ausente',
  calculo_incompleto: 'Cálculo incompleto',
  validacao: 'Validação',
  duplicidade: 'Duplicidade',
  ambiente: 'Ambiente',
};

export function ListaPendencias({ pendencias }: { pendencias: Documento['pendencias'] }) {
  const [filtro, setFiltro] = useState('');
  const lista = useMemo(() => pendencias.filter((p) => !filtro || p.nivel === filtro), [pendencias, filtro]);
  return (
    <section className="bloco">
      <div className="cartao-titulo">
        <h2>Pendências ({pendencias.length})</h2>
        <div className="linha">
          <label className="sr-only" htmlFor="filtro-pend">
            Filtrar por nível
          </label>
          <select id="filtro-pend" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="">Todos os níveis</option>
            <option value="erro">Erros</option>
            <option value="alerta">Alertas</option>
            <option value="info">Informações</option>
          </select>
        </div>
      </div>
      <div className="tabela-rolagem">
        <table className="dados">
          <thead>
            <tr>
              <th>Nível</th>
              <th>Categoria</th>
              <th>Trabalhador</th>
              <th>Competência</th>
              <th>Descrição</th>
            </tr>
          </thead>
          <tbody>
            {lista.map((p, i) => (
              <tr key={i}>
                <td>
                  <Etiqueta classe={NIVEL[p.nivel]?.classe ?? 'neutra'}>{NIVEL[p.nivel]?.rotulo ?? p.nivel}</Etiqueta>
                </td>
                <td>{CATEGORIA[p.categoria] ?? p.categoria}</td>
                <td>{p.nome || p.cpf || '—'}</td>
                <td>{fmtComp(p.competencia) || '—'}</td>
                <td>{p.mensagem}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ complementar dado ausente
export function ModalComplemento() {
  const { complementar: p, pedirComplemento, empresa, notificar, dadosAlterados } = useApp();
  const [valor, setValor] = useState('');
  const [origem, setOrigem] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setValor('');
    setOrigem('');
    setErro('');
  }, [p]);

  if (!p) return null;
  const tipo = p.formato === 'data' ? 'date' : 'text';
  const ehNumerico = p.formato === 'moeda' || p.formato === 'inteiro' || p.formato === 'numero' || p.formato === 'quantidade';

  const salvar = async () => {
    setErro('');
    let v = valor.trim();
    if (ehNumerico) {
      const n = converterNumeroBr(v);
      if (n === null) return setErro('Informe um número válido (ex.: 1.234,56 ou 1234.56).');
      v = p.formato === 'inteiro' ? String(Math.trunc(n)) : String(n);
    }
    setSalvando(true);
    try {
      await api.post('/api/complementos', {
        empresa,
        escopo: p.escopo,
        referencia: p.referencia,
        campo: p.campo,
        valor: v,
        origem,
      });
      notificar('Complemento registrado. O valor aparecerá como “COMP” nos relatórios.');
      p.aoSalvar?.();
      dadosAlterados();
      pedirComplemento(null);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal titulo={`Complementar: ${p.rotulo}`} aoFechar={() => pedirComplemento(null)}>
      <Aviso tipo="info">
        O valor será identificado nos relatórios como <strong>complementado pelo usuário</strong>, com a origem e a data
        informadas. Ele não altera nenhum XML.
      </Aviso>
      <Campo rotulo={p.rotulo} id="comp-valor" ajuda={ehNumerico ? 'Aceita formato brasileiro (1.234,56) ou ponto decimal (1234.56).' : undefined}>
        <input id="comp-valor" type={tipo} value={valor} onChange={(e) => setValor(e.target.value)} autoFocus />
      </Campo>
      <Campo
        rotulo="Origem da informação"
        id="comp-origem"
        ajuda="Ex.: “Aviso de férias assinado, arquivo do cliente”, “Extrato FGTS Digital de 20/08/2026”."
      >
        <input id="comp-origem" type="text" value={origem} onChange={(e) => setOrigem(e.target.value)} />
      </Campo>
      {erro && <Erro texto={erro} />}
      <div className="linha fim">
        <button type="button" className="botao" onClick={() => pedirComplemento(null)}>
          Cancelar
        </button>
        <button
          type="button"
          className="botao primario"
          disabled={!valor.trim() || !origem.trim() || salvando}
          onClick={salvar}
        >
          {salvando ? 'Salvando…' : 'Salvar complemento'}
        </button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ pilha de notificações (ToastStack)
export function ToastStack() {
  const { notificacoes, fecharNotificacao } = useApp();
  if (!notificacoes.length) return null;
  return (
    <div className="toast-stack nao-imprimir" aria-live="polite" aria-label="Notificações">
      {notificacoes.map((n) => (
        <div key={n.id} className={`toast aviso ${n.tipo}`} role={n.tipo === 'erro' ? 'alert' : 'status'}>
          <div className="toast-texto">{n.texto}</div>
          <button
            type="button"
            className="toast-fechar"
            aria-label="Fechar notificação"
            onClick={() => fecharNotificacao(n.id)}
          >
            <IconeFechar size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}

export const Notificacao = ToastStack;

// ------------------------------------------------------------------ abas WAI-ARIA com teclado
export function Tabs<T extends string>({
  abas,
  ativa,
  aoMudar,
}: {
  abas: Array<{ id: T; rotulo: string; contagem?: number; icone?: ReactNode }>;
  ativa: T;
  aoMudar: (a: T) => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const mover = (novoIdx: number) => {
    const alvo = abas[novoIdx];
    if (!alvo) return;
    aoMudar(alvo.id);
    refs.current[novoIdx]?.focus();
  };

  return (
    <div className="abas" role="tablist">
      {abas.map((a, idx) => {
        const selecionada = a.id === ativa;
        return (
          <button
            key={a.id}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            role="tab"
            type="button"
            aria-selected={selecionada}
            tabIndex={selecionada ? 0 : -1}
            onClick={() => aoMudar(a.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                mover((idx + 1) % abas.length);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                mover((idx - 1 + abas.length) % abas.length);
              } else if (e.key === 'Home') {
                e.preventDefault();
                mover(0);
              } else if (e.key === 'End') {
                e.preventDefault();
                mover(abas.length - 1);
              }
            }}
          >
            {a.icone}
            <span>{a.rotulo}</span>
            {a.contagem !== undefined && a.contagem > 0 && (
              <span className="aba-contagem num">{a.contagem}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export type { Val };
