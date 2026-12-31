import { fileURLToPath } from 'node:url';
import { ImportacaoPortal, lerDiagnosticos, recuperarConsultaEncerrada } from './automacao/importacao-portal.js';
import { FilaPortal, TIPO_TODOS } from './automacao/fila-portal.js';
import { dividirPeriodo, erroPeriodoLongo, MAX_BLOCOS } from './compartilhado/periodo-portal.js';
import { validarDatas } from './automacao/portal-web.js';
import { listarConversas, abrirConversa, excluirConversa, gravarTurno, renomearConversa, sugerirPerguntas } from './integracoes/conversas.js';
import type { EventoChat, OpcoesChat } from './integracoes/ferramentas-base.js';
import { definicoesMcp, executarMcp, INSTRUCOES_MCP, lerConfigMcp, lerUsoMcp, salvarConfigMcp } from './integracoes/mcp.js';
import { consultaLocal } from './integracoes/consulta-local.js';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { TABELAS_PADRAO, type ConjuntoTabelas, validarConjunto } from './calculo/tabelas.js';
import type { Marca } from './compartilhado/tipos.js';
import type { Estado } from './app.js';
import {
  executarAssuncaoEmpresa,
  listarExecucoesWorkflow,
  obterExecucaoWorkflow,
} from './automacao/agente-assuncao.js';
import { extrairCpfsEmLote } from './automacao/extrator-cpfs.js';
import { calcularProvaReal } from './automacao/prova-real.js';
import {
  atualizarStatusAlerta,
  executarRadarDiff,
  gerarBriefingDiario,
  listarFeedRadar,
} from './automacao/radar-diff.js';
import {
  assinarSse,
  calcularRegua35Dias,
  descobrirPastaDownloads,
  obterConfigWatcher,
  salvarConfigWatcher,
} from './automacao/watcher-realtime.js';
import { EMPRESA_SINTETICA, gerarEventosSinteticos, gerarZipSintetico } from './demo/sinteticos.js';
import { calcularEspelhoGuias } from './dominio/guias.js';
import { CATALOGO_PUBLICO } from './esocial/catalogo.js';
import { chaveEmpregador } from './esocial/extrair.js';
import { resolverSituacoes } from './esocial/resolver.js';
import { excluirImportacao, importarArquivo, registrarEmpresasDetectadas } from './importacao/importador.js';
import { extrairCertificadoPfx } from './integracoes/certificado.js';
import {
  lerIaCofre,
  MAX_TOKENS_PADRAO,
  obterCertificadoPublico,
  obterIaPublica,
  removerCertificadoCofre,
  removerIaCofre,
  salvarCertificadoCofre,
  salvarIaCofre,
  type ConfigIaCofre,
  type TipoProvedorIa,
} from './integracoes/cofre.js';
import { auditarRubricasS1010, construirRaioXEmpresa, conversarComCopiloto } from './integracoes/copiloto-dp.js';
import {
  conferirConsignadosComFolha,
  consultarConsignadosDataprev,
  obterConfigDataprevPublica,
  removerConfigDataprev,
  salvarConfigDataprev,
  verificarJanelaConsignado,
  type ParcelaConsignadoEntrada,
} from './integracoes/dataprev-consignado.js';
import {
  monitorEnviosEsocial,
  obterStatusCotaEsocial,
  sincronizarEmpresaEsocial,
} from './integracoes/esocial-ws.js';
import { PRESETS_IA, listarModelosIa, testarConexaoIa, validarUrlProvedor } from './integracoes/ia-provedores.js';
import {
  consultarCaixaPostalSerpro,
  consultarDctfWebSerpro,
  consultarPagamentosSerpro,
  consultarProcuracoesSerpro,
  consultarSituacaoFiscalSerpro,
  emitirDarfDctfWebSerpro,
  obterConfigSerproPublica,
  obterConsumoSerpro,
  removerConfigSerpro,
  salvarConfigSerpro,
  testarConexaoSerpro,
  type AmbienteSerpro,
} from './integracoes/serpro-integra.js';
import { ErroParametro } from './relatorios/base.js';
import { definicoes } from './relatorios/registro.js';
import { ErroBackup, excluirTudo, gerarBackup, restaurarBackup, tamanhoDados, validarSenhaBackup } from './servicos/backup.js';
import {
  buscarEventos,
  coberturaEmpresa,
  competencias,
  pendenciasCadastro,
  detalheEvento,
  detalheImportacao,
  detalheTrabalhador,
  listarEmpresas,
  listarTrabalhadores,
  painel,
  resumoCarteira,
} from './servicos/consultas.js';
import { comLockArquivoPasta, lerArquivoDaPasta, lerConfigPasta, listarPasta, salvarConfigPasta } from './servicos/pasta.js';
import { exportarDocumento, exportarPacoteCompetencia, gerarDocumento, MIME, tabelasEfetivas } from './servicos/relatorios.js';
import { log } from './util/log.js';
import { importarPacoteXsd, listarPacotes, removerPacote, validarPendentes } from './xsd/validador.js';

const agora = () => new Date().toISOString();
type Q = Record<string, string | undefined>;

class ErroHttp extends Error {
  constructor(
    readonly statusCode: number,
    msg: string,
  ) {
    super(msg);
  }
}

const texto = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
const idValido = (v: unknown): number => {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
  if (!/^\d+$/.test(s)) throw new ErroHttp(400, 'Identificador inválido.');
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) throw new ErroHttp(400, 'Identificador inválido.');
  return n;
};
const empresaValida = (e?: string) => {
  if (!e || !/^[12]:[0-9A-Z]{8,14}$/.test(e)) throw new ErroHttp(400, 'Empresa inválida.');
  return e;
};
const compValida = (c?: string) => {
  if (c && !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(c)) throw new ErroHttp(400, 'Competência inválida (use AAAA-MM).');
  return c || undefined;
};

/** Aceita "2.500,50", "2500,50", "2500.50" e "2.500"; devolve null se não for número. */
function salarioNormalizado(v: string): string | null {
  const s = v.replace(/^R\$/i, '').replace(/\s/g, '');
  const n = Number(s.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
  return s && Number.isFinite(n) && n >= 0 ? String(n) : null;
}

export const URL_PORTAL_PADRAO = 'https://login.esocial.gov.br/login.aspx';

function enviarArquivo(reply: FastifyReply, buf: Buffer, nome: string, mime: string) {
  return reply
    .header('Content-Type', mime)
    .header('Content-Disposition', `attachment; filename="${nome.replace(/[^\w.-]/g, '_')}"`)
    .send(buf);
}

async function lerArquivos(req: FastifyRequest) {
  const arquivos: Array<{ nome: string; dados: Buffer }> = [];
  const campos: Record<string, string> = {};
  for await (const parte of req.parts()) {
    if (parte.type === 'file') {
      const f = parte as MultipartFile;
      const dados = await f.toBuffer();
      if (f.file.truncated) throw new ErroHttp(413, `Arquivo ${f.filename} excede o tamanho máximo.`);
      arquivos.push({ nome: f.filename, dados });
    } else {
      campos[parte.fieldname] = String((parte as { value: unknown }).value ?? '');
    }
  }
  return { arquivos, campos };
}

export async function registrarRotas(app: FastifyInstance, estado: Estado) {
  const arm = () => estado.arm;
  const db = () => estado.arm.db;
  const cfg = estado.cfg;
  const portalWeb = new ImportacaoPortal();
  const filaPortal = new FilaPortal(portalWeb, arm);
  // A sequência para antes da consulta atual, para o encerramento não abrir a janela do bloco seguinte.
  app.addHook('onClose', async () => { filaPortal.pararSequencia(); await portalWeb.parar(); });
  const exigirPortalLivre = (id?: number) => {
    const atual = portalWeb.status;
    if (atual?.ativo && (id === undefined || id === atual.solicitacaoId))
      throw new ErroHttp(409, 'Aguarde ou interrompa a consulta ao eSocial em Obter XMLs.');
  };

  const aposImportar = (empresasAfetadas?: Array<{ empChave: string; importacaoId?: number | null }>) => {
    setImmediate(() => {
      try {
        if (!arm().db.open) return;
      } catch {
        return;
      }
      validarPendentes(arm()).catch((e) => log.aviso('Validação XSD não concluída', { erro: (e as Error).message.slice(0, 80) }));
      try {
        const alvos: Array<{ empChave: string; importacaoId: number | null }> = [];
        const vistos = new Set<string>();
        if (empresasAfetadas && empresasAfetadas.length > 0) {
          for (const item of empresasAfetadas) {
            if (!item.empChave || vistos.has(item.empChave)) continue;
            vistos.add(item.empChave);
            alvos.push({ empChave: item.empChave, importacaoId: item.importacaoId ?? null });
          }
        } else {
          const rows = db().prepare('SELECT chave FROM empresas').all() as Array<{ chave: string }>;
          for (const r of rows) {
            if (r.chave && !vistos.has(r.chave)) {
              vistos.add(r.chave);
              alvos.push({ empChave: r.chave, importacaoId: null });
            }
          }
        }
        const tab = tabelasEfetivas(arm());
        for (const alvo of alvos) {
          try {
            executarRadarDiff(arm(), alvo.empChave, alvo.importacaoId, tab);
          } catch (e) {
            log.aviso('Radar Diff não concluído', { erro: (e as Error).message.slice(0, 80) });
          }
        }
      } catch (e) {
        log.aviso('Hook pós-importação do Radar não concluído', { erro: (e as Error).message.slice(0, 80) });
      }
    });
  };

  // ---------------------------------------------------------------- saúde e painel
  app.get('/api/saude', async () => ({
    ok: true,
    versao: '1.0.0',
    dadosDir: arm().dir,
    modoChave: arm().modoChave,
    local: true,
  }));

  app.get('/api/painel', async (req) => {
    const q = req.query as Q;
    return painel(db(), tabelasEfetivas(arm()), q.empresa ? empresaValida(q.empresa) : undefined, compValida(q.competencia));
  });

  app.get('/api/catalogo', async () => CATALOGO_PUBLICO);

  // ---------------------------------------------------------------- empresas
  app.get('/api/empresas', async () => {
    const carteira = resumoCarteira(arm());
    return listarEmpresas(db()).map((e) => {
      const r = carteira.get(String(e.chave));
      return {
        ...e,
        fechada_ultima: r?.fechada_ultima ?? false,
        tem_s1010: r?.tem_s1010 ?? false,
        tem_s2200: r?.tem_s2200 ?? false,
        xsd_invalidos: r?.xsd_invalidos ?? 0,
        conflitos: r?.conflitos ?? 0,
        pendencias_estimadas: r?.pendencias_estimadas ?? 0,
      };
    });
  });

  app.post('/api/empresas', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const tp = b.tpInsc === '2' ? '2' : '1';
    const doc = String(b.documento ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (tp === '1' && !/^[0-9A-Z]{12}\d{2}$/.test(doc)) throw new ErroHttp(400, 'CNPJ deve ter 14 posições (numérico ou alfanumérico).');
    if (tp === '2' && !/^\d{11}$/.test(doc)) throw new ErroHttp(400, 'CPF deve ter 11 dígitos.');
    const chave = chaveEmpregador(tp, doc)!;
    if (portalWeb.status?.ativo && portalWeb.status.empresa === chave) exigirPortalLivre();
    const existe = db().prepare('SELECT id FROM empresas WHERE chave = ?').get(chave) as { id: number } | undefined;
    const vals = [texto(b.razaoSocial, 200) ?? null, texto(b.nomeFantasia, 200) ?? null, doc, texto(b.perfilAcesso, 60) ?? null, texto(b.autorizacaoObs) ?? null, texto(b.observacoes) ?? null];
    if (existe) {
      db().prepare(
        `UPDATE empresas SET razao_social = ?, nome_fantasia = ?, documento_completo = ?, perfil_acesso = ?, autorizacao_obs = ?, observacoes = ?,
           origem_cadastro = 'cadastrada', atualizado_em = ? WHERE id = ?`,
      ).run(...vals, agora(), existe.id);
      return { id: existe.id, chave };
    }
    const id = db()
      .prepare(
        `INSERT INTO empresas (tp_insc, nr_insc, chave, razao_social, nome_fantasia, documento_completo, perfil_acesso, autorizacao_obs, observacoes, origem_cadastro, cadastrado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'cadastrada', ?, ?)`,
      )
      .run(tp, chave.split(':')[1], chave, ...vals, agora(), agora()).lastInsertRowid;
    return { id: Number(id), chave };
  });

  app.put('/api/empresas/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const atual = db().prepare('SELECT * FROM empresas WHERE id = ?').get(id) as Record<string, string> | undefined;
    if (!atual) throw new ErroHttp(404, 'Empresa não encontrada.');
    let doc = atual.documento_completo;
    if (b.documento !== undefined) {
      if (portalWeb.status?.ativo && portalWeb.status.empresa === atual.chave) exigirPortalLivre();
      doc = String(b.documento).toUpperCase().replace(/[^0-9A-Z]/g, '');
      if (doc && chaveEmpregador(atual.tp_insc, doc) !== atual.chave) throw new ErroHttp(400, 'O documento informado não corresponde à inscrição desta empresa.');
    }
    // Campo omitido mantém o valor; campo enviado em branco foi apagado pela pessoa.
    const campo = (v: unknown, anterior: string | null, max?: number) => (v === undefined ? anterior : texto(v, max) || null);
    db().prepare(
      `UPDATE empresas SET razao_social = ?, nome_fantasia = ?, documento_completo = ?, perfil_acesso = ?, autorizacao_obs = ?, observacoes = ?,
         origem_cadastro = 'cadastrada', atualizado_em = ? WHERE id = ?`,
    ).run(
      campo(b.razaoSocial, atual.razao_social, 200),
      campo(b.nomeFantasia, atual.nome_fantasia, 200),
      doc || null,
      campo(b.perfilAcesso, atual.perfil_acesso, 60),
      campo(b.autorizacaoObs, atual.autorizacao_obs),
      campo(b.observacoes, atual.observacoes),
      agora(),
      id,
    );
    return { ok: true };
  });

  app.delete('/api/empresas/:id', async (req) => {
    exigirPortalLivre();
    portalWeb.limpar();
    const id = idValido((req.params as Q).id);
    const res = db().prepare('DELETE FROM empresas WHERE id = ?').run(id);
    if (res.changes === 0) throw new ErroHttp(404, 'Empresa não encontrada.');
    arm().auditar('empresa_cadastro_removido', `id=${id}`);
    return { ok: true };
  });

  app.post('/api/empresas/:id/excluir-dados', async (req) => {
    exigirPortalLivre();
    portalWeb.limpar();
    const id = idValido((req.params as Q).id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const emp = db().prepare('SELECT chave FROM empresas WHERE id = ?').get(id) as { chave: string } | undefined;
    if (!emp) throw new ErroHttp(404, 'Empresa não encontrada.');
    if (b.confirmacao !== emp.chave) throw new ErroHttp(400, 'Confirmação não confere com a inscrição da empresa.');
    const d = db();
    d.transaction(() => {
      d.prepare('DELETE FROM conflitos WHERE evento_id IN (SELECT evento_id FROM eventos WHERE emp_chave = ?)').run(emp.chave);
      d.prepare('DELETE FROM recibos WHERE evento_id IN (SELECT evento_id FROM eventos WHERE emp_chave = ?)').run(emp.chave);
      d.prepare('DELETE FROM rubricas_recibo WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM eventos WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM complementos WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM solicitacoes WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM radar_alertas WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM radar_snapshots WHERE emp_chave = ?').run(emp.chave);
      d.prepare('DELETE FROM workflow_execucoes WHERE emp_chave = ?').run(emp.chave);
      // o resumo diário mistura empresas; é refeito no próximo uso
      d.prepare('DELETE FROM briefings_diarios').run();
      d.prepare('DELETE FROM empresas WHERE id = ?').run(id);
    })();
    const rel = d.prepare('SELECT id FROM relatorios_gerados WHERE emp_chave = ?').all(emp.chave) as Array<{ id: number }>;
    for (const r of rel) await arm().removerRelatorio(r.id);
    d.prepare('DELETE FROM relatorios_gerados WHERE emp_chave = ?').run(emp.chave);
    d.pragma('wal_checkpoint(TRUNCATE)');
    arm().auditar('empresa_dados_excluidos', `empresa=${id}`);
    return { ok: true, observacao: 'Eventos, complementos, solicitações e relatórios da empresa foram excluídos. O histórico e os arquivos originais das importações são mantidos até que as importações sejam excluídas.' };
  });

  app.get('/api/competencias', async (req) => competencias(db(), empresaValida((req.query as Q).empresa)));

  // ---------------------------------------------------------------- importações
  app.post('/api/importacoes', async (req) => {
    const { arquivos, campos } = await lerArquivos(req);
    if (!arquivos.length) throw new ErroHttp(400, 'Nenhum arquivo enviado.');
    const solicitacaoId = campos.solicitacaoId ? idValido(campos.solicitacaoId) : null;
    if (solicitacaoId) exigirPortalLivre(solicitacaoId);
    const resultados = [];
    for (const a of arquivos) {
      resultados.push(await importarArquivo(arm(), cfg, { nomeArquivo: a.nome, dados: a.dados, origem: 'upload', solicitacaoId }));
    }
    aposImportar(resultados.flatMap((r) => r.empregadores.map((empChave) => ({ empChave, importacaoId: r.importacaoId }))));
    return resultados;
  });

  app.get('/api/importacoes', async () =>
    db()
      .prepare(
        `SELECT id, nome_arquivo, tamanho, tipo, origem, importado_em, status, mensagem, qtd_arquivos, qtd_arquivos_erro, qtd_eventos,
                qtd_eventos_novos, qtd_eventos_repetidos, qtd_recibos, empregadores, periodo_inicio, periodo_fim, arquivo_repetido_de, solicitacao_id
           FROM importacoes ORDER BY id DESC LIMIT 500`,
      )
      .all(),
  );

  app.get('/api/importacoes/:id', async (req) => {
    const r = detalheImportacao(db(), idValido((req.params as Q).id));
    if (!r) throw new ErroHttp(404, 'Importação não encontrada.');
    return r;
  });

  app.get('/api/importacoes/:id/original', async (req, reply) => {
    const imp = db().prepare('SELECT sha256, nome_arquivo, tipo FROM importacoes WHERE id = ?').get(idValido((req.params as Q).id)) as
      | { sha256: string; nome_arquivo: string; tipo: string }
      | undefined;
    if (!imp) throw new ErroHttp(404, 'Importação não encontrada.');
    return enviarArquivo(reply, await arm().lerOriginal(imp.sha256), imp.nome_arquivo, imp.tipo === 'zip' ? 'application/zip' : 'application/xml');
  });

  app.delete('/api/importacoes/:id', async (req) => {
    const ok = await excluirImportacao(arm(), idValido((req.params as Q).id));
    if (!ok) throw new ErroHttp(404, 'Importação não encontrada.');
    return { ok: true };
  });

  app.post('/api/demonstracao', async () => {
    const zip = await gerarZipSintetico();
    const r = await importarArquivo(arm(), cfg, { nomeArquivo: 'demonstracao-sintetica.zip', dados: zip, origem: 'demonstracao' });
    const chave = `1:${EMPRESA_SINTETICA.raiz}`;
    registrarEmpresasDetectadas(arm(), [chave]);
    db().prepare(
      `UPDATE empresas SET razao_social = coalesce(razao_social, ?), documento_completo = coalesce(documento_completo, ?),
         observacoes = coalesce(observacoes, 'Dados fictícios para demonstração'), atualizado_em = ? WHERE chave = ?`,
    ).run(EMPRESA_SINTETICA.razaoSocial, EMPRESA_SINTETICA.cnpj, agora(), chave);
    aposImportar([{ empChave: chave, importacaoId: r.importacaoId }]);
    return { resumo: r, empresa: chave, cenario: gerarEventosSinteticos().descricao };
  });

  // ---------------------------------------------------------------- eventos e trabalhadores
  app.get('/api/eventos', async (req) => {
    const q = req.query as Q;
    return buscarEventos(db(), { ...q, empresa: q.empresa ? empresaValida(q.empresa) : undefined, perIni: compValida(q.perIni), perFim: compValida(q.perFim) });
  });

  app.get('/api/eventos/:id', async (req) => {
    const r = detalheEvento(db(), idValido((req.params as Q).id));
    if (!r) throw new ErroHttp(404, 'Evento não encontrado.');
    return r;
  });

  app.post('/api/eventos/reprocessar', async () => ({ situacoes: resolverSituacoes(db()) }));

  app.get('/api/trabalhadores', async (req) => {
    const q = req.query as Q;
    return listarTrabalhadores(db(), tabelasEfetivas(arm()), empresaValida(q.empresa), compValida(q.competencia), texto(q.q, 80));
  });

  app.get('/api/trabalhadores/:cpf', async (req) => {
    const cpf = String((req.params as Q).cpf).replace(/\D/g, '');
    return detalheTrabalhador(db(), tabelasEfetivas(arm()), empresaValida((req.query as Q).empresa), cpf);
  });

  // ---------------------------------------------------------------- relatórios
  app.get('/api/relatorios/catalogo', async () => definicoes());

  app.post('/api/relatorios/visualizar', async (req) => {
    const b = (req.body ?? {}) as { tipo?: string; parametros?: Record<string, unknown> };
    try {
      return gerarDocumento(arm(), String(b.tipo), b.parametros ?? {});
    } catch (e) {
      if (e instanceof ErroParametro) throw new ErroHttp(400, e.message);
      throw e;
    }
  });

  app.post('/api/relatorios/exportar', async (req, reply) => {
    const b = (req.body ?? {}) as { tipo?: string; parametros?: Record<string, unknown>; formato?: string };
    try {
      const r = await exportarDocumento(arm(), String(b.tipo), b.parametros ?? {}, String(b.formato));
      arm().auditar('relatorio_exportado', `tipo=${b.tipo} formato=${b.formato} id=${r.id}`);
      return enviarArquivo(reply.header('X-Relatorio-Id', String(r.id)), r.buf, r.nome, r.mime);
    } catch (e) {
      if (e instanceof ErroParametro) throw new ErroHttp(400, e.message);
      throw e;
    }
  });

  app.post('/api/relatorios/pacote', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empChave = empresaValida(texto(b.empresa, 20));
    const emp = db().prepare('SELECT chave FROM empresas WHERE chave = ?').get(empChave) as { chave: string } | undefined;
    const chave = emp?.chave ?? empChave;
    const competencia = compValida(texto(b.competencia, 10));
    if (!competencia) throw new ErroHttp(400, 'Informe a competência.');
    const indApuracao = b.indApuracao === undefined ? undefined : b.indApuracao === '1' || b.indApuracao === '2' ? b.indApuracao : null;
    if (indApuracao === null) throw new ErroHttp(400, 'Indicador de apuração inválido (use 1 ou 2).');
    const tipos = Array.isArray(b.tipos) ? b.tipos.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 30) : [];
    if (!tipos.length) throw new ErroHttp(400, 'Selecione ao menos um relatório para o pacote.');
    const formato = b.formato === 'pdf' || b.formato === 'xlsx' || b.formato === 'ambos' ? b.formato : null;
    if (!formato) throw new ErroHttp(400, 'Formato inválido (use pdf, xlsx ou ambos).');
    const mascararCpf = b.mascararCpf !== undefined ? Boolean(b.mascararCpf) : undefined;
    try {
      const r = await exportarPacoteCompetencia(arm(), chave, { competencia, indApuracao, tipos, formato, mascararCpf });
      arm().auditar('relatorio_pacote_exportado', `comp=${competencia} formato=${formato} tipos=${tipos.length}`);
      return enviarArquivo(reply, r.buffer, r.nome, r.mime || 'application/zip');
    } catch (e) {
      if (e instanceof ErroParametro) throw new ErroHttp(400, e.message);
      throw e;
    }
  });

  app.get('/api/relatorios/historico', async (req) => {
    const q = req.query as Q;
    const where = q.empresa ? 'WHERE emp_chave = ?' : '';
    return db()
      .prepare(`SELECT id, tipo, titulo, formato, emp_chave, competencia, parametros_json, gerado_em, tamanho, qtd_pendencias, nome_arquivo FROM relatorios_gerados ${where} ORDER BY id DESC LIMIT 300`)
      .all(...(q.empresa ? [empresaValida(q.empresa)] : []));
  });

  app.get('/api/relatorios/historico/:id/arquivo', async (req, reply) => {
    const id = idValido((req.params as Q).id);
    const r = db().prepare('SELECT formato, nome_arquivo FROM relatorios_gerados WHERE id = ?').get(id) as { formato: string; nome_arquivo: string } | undefined;
    if (!r) throw new ErroHttp(404, 'Relatório não encontrado.');
    return enviarArquivo(reply, await arm().lerRelatorio(id), r.nome_arquivo, MIME[r.formato]);
  });

  app.delete('/api/relatorios/historico/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    const res = db().prepare('DELETE FROM relatorios_gerados WHERE id = ?').run(id);
    if (res.changes === 0) throw new ErroHttp(404, 'Relatório não encontrado.');
    await arm().removerRelatorio(id);
    return { ok: true };
  });

  app.get('/api/relatorios/modelos/:tipo', async (req) => arm().obterConfig(`modelo:${(req.params as Q).tipo}`, {}));

  app.put('/api/relatorios/modelos/:tipo', async (req) => {
    const tipo = String((req.params as Q).tipo);
    if (!definicoes().some((d) => d.tipo === tipo)) throw new ErroHttp(404, 'Relatório desconhecido.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const modelo = {
      titulo: texto(b.titulo, 120) ?? '',
      rodape: texto(b.rodape, 300) ?? '',
      colunasOcultas: Array.isArray(b.colunasOcultas) ? b.colunasOcultas.filter((c) => typeof c === 'string').slice(0, 50) : [],
      opcoes: typeof b.opcoes === 'object' && b.opcoes ? b.opcoes : {},
    };
    arm().salvarConfig(`modelo:${tipo}`, modelo);
    return modelo;
  });

  // ---------------------------------------------------------------- pendências
  app.get('/api/pendencias', async (req) => {
    const q = req.query as Q;
    const empresa = empresaValida(q.empresa);
    const competencia = compValida(q.competencia);
    if (!competencia) throw new ErroHttp(400, 'Informe a competência.');
    try {
      const ausentes = gerarDocumento(arm(), 'eventos_ausentes', { empresa, competencia });
      const diverg = gerarDocumento(arm(), 'divergencias', { empresa, competencia, incluirConferidos: false });
      return { pendencias: ausentes.pendencias, divergencias: diverg.blocos[0]?.tabela ?? null };
    } catch (e) {
      if (e instanceof ErroParametro) throw new ErroHttp(400, e.message);
      throw e;
    }
  });

  // ---------------------------------------------------------------- complementos
  app.get('/api/complementos', async (req) => {
    const q = req.query as Q;
    return db()
      .prepare('SELECT * FROM complementos WHERE emp_chave = ? ORDER BY ativo DESC, id DESC')
      .all(empresaValida(q.empresa));
  });

  app.post('/api/complementos', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    const escopo = texto(b.escopo, 30);
    const referencia = texto(b.referencia, 120);
    const campo = texto(b.campo, 60);
    let valor = texto(b.valor, 500);
    const origem = texto(b.origem, 300);
    if (!escopo || !referencia || !campo || !valor) throw new ErroHttp(400, 'Informe escopo, referência, campo e valor.');
    if (!origem) throw new ErroHttp(400, 'Informe a origem da informação (documento, pessoa ou fonte).');
    if (/^(senha|password|token|cookie)/i.test(campo)) throw new ErroHttp(400, 'Campo não permitido.');
    if (campo === 'salario') {
      const n = salarioNormalizado(valor);
      if (n === null) throw new ErroHttp(400, 'Salário deve ser numérico (ex.: 2500,00).');
      valor = n;
    }
    const d = db();
    const id = d.transaction(() => {
      const novo = Number(
        d.prepare('INSERT INTO complementos (emp_chave, escopo, referencia, campo, valor, origem, informado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(empresa, escopo, referencia, campo, valor, origem, agora()).lastInsertRowid,
      );
      d.prepare('UPDATE complementos SET ativo = 0, substituido_por = ? WHERE emp_chave = ? AND escopo = ? AND referencia = ? AND campo = ? AND id <> ? AND ativo = 1')
        .run(novo, empresa, escopo, referencia, campo, novo);
      return novo;
    })();
    if (escopo === 'empresa' && campo === 'razao_social') {
      d.prepare('UPDATE empresas SET razao_social = ?, atualizado_em = ? WHERE chave = ?').run(valor, agora(), empresa);
    }
    return { id };
  });

  app.get('/api/complementos/pendentes', async (req) => pendenciasCadastro(db(), empresaValida((req.query as Q).empresa)));

  app.get('/api/cobertura', async (req) => coberturaEmpresa(db(), empresaValida((req.query as Q).empresa)));

  /** Grava vários complementos de uma vez (mesma origem), substituindo os anteriores do mesmo campo. */
  app.post('/api/complementos/lote', async (req) => {
    const b = (req.body ?? {}) as { empresa?: string; origem?: string; itens?: unknown };
    const empresa = empresaValida(texto(b.empresa, 20));
    const origem = texto(b.origem, 300);
    if (!origem) throw new ErroHttp(400, 'Informe a origem das informações (documento, sistema de folha ou pessoa).');
    if (!Array.isArray(b.itens) || !b.itens.length) throw new ErroHttp(400, 'Nenhuma informação para gravar.');
    const permitidos: Record<string, string[]> = {
      trabalhador: ['nome', 'cargo', 'cbo', 'salario', 'data_admissao', 'dependentes_irrf'],
      rubrica: ['descricao'],
      empresa: ['razao_social'],
    };
    const itens = (b.itens as Array<Record<string, unknown>>).slice(0, 2000).map((i) => ({
      escopo: texto(i.escopo, 30) ?? '',
      referencia: texto(i.referencia, 120) ?? '',
      campo: texto(i.campo, 60) ?? '',
      valor: texto(i.valor, 500) ?? '',
    }));
    for (const i of itens) {
      if (!permitidos[i.escopo]?.includes(i.campo) || !i.referencia || !i.valor) throw new ErroHttp(400, `Item inválido: ${i.escopo}/${i.campo}.`);
      if (i.campo === 'salario') {
        const n = salarioNormalizado(i.valor);
        if (n === null) throw new ErroHttp(400, 'Salário deve ser numérico (ex.: 2500,00).');
        i.valor = n;
      }
      if (i.campo === 'data_admissao' && !/^\d{4}-\d{2}-\d{2}$/.test(i.valor)) throw new ErroHttp(400, 'Data de admissão no formato AAAA-MM-DD.');
      if (i.campo === 'dependentes_irrf' && !/^\d{1,2}$/.test(i.valor)) throw new ErroHttp(400, 'Dependentes: número inteiro.');
    }
    const d = db();
    const agoraIso = agora();
    const ins = d.prepare('INSERT INTO complementos (emp_chave, escopo, referencia, campo, valor, origem, informado_em) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const substituir = d.prepare(
      'UPDATE complementos SET ativo = 0, substituido_por = ? WHERE emp_chave = ? AND escopo = ? AND referencia = ? AND campo = ? AND id <> ? AND ativo = 1',
    );
    d.transaction(() => {
      for (const i of itens) {
        const id = Number(ins.run(empresa, i.escopo, i.referencia, i.campo, i.valor, origem, agoraIso).lastInsertRowid);
        substituir.run(id, empresa, i.escopo, i.referencia, i.campo, id);
        if (i.escopo === 'empresa' && i.campo === 'razao_social') d.prepare('UPDATE empresas SET razao_social = ?, atualizado_em = ? WHERE chave = ?').run(i.valor, agoraIso, empresa);
      }
    })();
    arm().auditar('complementos_lote', `itens=${itens.length}`);
    return { gravados: itens.length };
  });

  app.delete('/api/complementos/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    const res = db().prepare('UPDATE complementos SET ativo = 0 WHERE id = ? AND ativo = 1').run(id);
    if (res.changes === 0) throw new ErroHttp(404, 'Complemento não encontrado.');
    return { ok: true };
  });

  // ---------------------------------------------------------------- obtenção pelo portal oficial
  app.get('/api/portal/automatico', async () => {
    if (!portalWeb.status?.ativo) recuperarConsultaEncerrada(arm());
    const fila = filaPortal.ler();
    return { consulta: portalWeb.status, ...(fila && { fila, filaAtiva: filaPortal.ativa }) };
  });
  /** Mesma conferência para qualquer busca automática: documento atual do cadastro e autorização. */
  const confirmarDocumento = (b: Record<string, unknown>, empresa: string) => {
    const doc = String(b.documentoConfirmado ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (b.confirmado !== true) throw new ErroHttp(400, 'Confirme o CPF/CNPJ e a autorização antes de iniciar a consulta.');
    const cadastro = db().prepare('SELECT documento_completo FROM empresas WHERE chave=?').get(empresa) as
      { documento_completo: string | null } | undefined;
    if (!cadastro || doc !== (cadastro.documento_completo || empresa.split(':')[1]))
      throw new ErroHttp(400, 'O documento não corresponde ao cadastro atual.');
    return doc;
  };
  const depoisDoBloco = (empChave: string, importacaoId: number) => aposImportar([{ empChave, importacaoId }]);

  app.post('/api/portal/fila', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    exigirPortalLivre();
    const empresa = empresaValida(texto(b.empresa, 20));
    const documento = confirmarDocumento(b, empresa);
    const perfil = texto(b.perfil, 60);
    if (!perfil) throw new ErroHttp(400, 'Informe o perfil de acesso.');
    const inicio = texto(b.periodoInicio, 10) ?? '';
    const fim = texto(b.periodoFim, 10) ?? '';
    const erro = erroPeriodoLongo(inicio, fim);
    if (erro) throw new ErroHttp(400, erro);
    const blocos = dividirPeriodo(inicio, fim);
    // O usuário confirma a lista que viu; se a conta mudar, ele confere de novo.
    if (blocos.length < 2 || blocos.length > MAX_BLOCOS || b.blocos !== blocos.length)
      throw new ErroHttp(409, 'A lista de blocos mudou. Confira o período e confirme novamente.');
    const fila = filaPortal.criar(cfg, { empresa, documento, perfil, somenteConsulta: b.somenteConsulta === true }, blocos, depoisDoBloco);
    return { fila, consulta: portalWeb.status };
  });

  app.post('/api/portal/fila/continuar', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    exigirPortalLivre();
    const fila = filaPortal.ler();
    if (!fila) throw new ErroHttp(404, 'Não há lista de blocos para continuar.');
    if (confirmarDocumento(b, fila.empresa) !== fila.documento)
      throw new ErroHttp(409, 'O cadastro da empresa mudou. Descarte a lista e monte outra.');
    try {
      return { fila: filaPortal.continuar(cfg, depoisDoBloco, b.pular === true), consulta: portalWeb.status };
    } catch (e) {
      throw new ErroHttp(409, (e as Error).message);
    }
  });

  app.delete('/api/portal/fila', async () => {
    filaPortal.descartar();
    return { fila: filaPortal.ler() };
  });

  app.delete('/api/portal/automatico/:id', async (req) => {
    if (!portalWeb.status?.ativo || portalWeb.status.id !== (req.params as Q).id) throw new ErroHttp(404, 'Consulta ativa não encontrada.');
    if (portalWeb.status?.fase === 'importando') throw new ErroHttp(409, 'A gravação dos eventos já começou.');
    await portalWeb.parar();
    return { consulta: portalWeb.status };
  });

  app.get('/api/portal', async () => ({
    urlLogin: arm().obterConfig('url_portal', URL_PORTAL_PADRAO),
    urlDocumentacao: 'https://www.gov.br/esocial/pt-br/empresas/manual-web-geral/manual-web-geral',
    orientacoes: {
      fonte: 'Manual oficial do eSocial Web Geral, seção eSocial Download',
      itens: [
        'No Web Geral, use Download › Solicitação e indique as datas de entrega dos eventos.',
        'Para consultar o andamento e baixar o ZIP, use Download › Consulta.',
        'O procurador precisa de poderes para eSocial Download. Confirme se o perfil selecionado tem acesso.',
        'O portal informa limites de quantidade de pedidos, intervalo de datas, volume de registros e prazo de disponibilidade dos arquivos. Esses limites podem mudar: siga sempre o que o portal exibir.',
      ],
    },
  }));

  app.put('/api/portal', async (req) => {
    const url = texto((req.body as Record<string, unknown>)?.urlLogin, 300) ?? '';
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new ErroHttp(400, 'URL inválida.');
    }
    if (u.username || u.password) {
      throw new ErroHttp(400, 'Credenciais na URL não são permitidas.');
    }
    if (u.protocol !== 'https:' || !(u.hostname === 'gov.br' || u.hostname.endsWith('.gov.br'))) {
      throw new ErroHttp(400, 'Somente endereços oficiais https em domínio .gov.br são aceitos.');
    }
    arm().salvarConfig('url_portal', u.toString());
    return { ok: true };
  });

  app.get('/api/solicitacoes', async (req) => {
    const q = req.query as Q;
    const where = q.empresa ? 'WHERE emp_chave = ?' : '';
    if (!portalWeb.status?.ativo) recuperarConsultaEncerrada(arm());
    const diagnosticos = lerDiagnosticos(arm());
    const linhas = db().prepare(`SELECT s.*, i.importacao_id FROM solicitacoes s
      LEFT JOIN (SELECT solicitacao_id, max(id) AS importacao_id FROM importacoes
                 WHERE solicitacao_id IS NOT NULL AND status <> 'processando' GROUP BY solicitacao_id) i
        ON i.solicitacao_id = s.id
      ${where} ORDER BY s.id DESC`).all(...(q.empresa ? [empresaValida(q.empresa)] : [])) as Array<{ id: number }>;
    return linhas.map((s) => ({ ...s, diagnostico: diagnosticos[s.id] }));
  });

  app.post('/api/solicitacoes', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    const doc = String(b.documentoConfirmado ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (chaveEmpregador(empresa.split(':')[0], doc) !== empresa && doc !== empresa.split(':')[1]) {
      throw new ErroHttp(400, 'O CPF/CNPJ confirmado não corresponde à empresa selecionada.');
    }
    if (b.confirmado !== true) throw new ErroHttp(400, 'Confirme o CPF/CNPJ e a autorização antes de iniciar a consulta.');
    const perfil = texto(b.perfil, 60);
    const tipo = texto(b.tipoSolicitacao, 80);
    if (!perfil || !tipo) throw new ErroHttp(400, 'Informe o perfil de acesso e o tipo de solicitação.');
    const per = (v: unknown) => {
      if (v == null || v === '') return null;
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v))
        throw new ErroHttp(400, 'Datas no formato AAAA-MM-DD.');
      return v;
    };
    const inicio = per(b.periodoInicio);
    const fim = per(b.periodoFim);
    const automatico = b.automatico === true;
    const retomarId = b.retomarId === undefined ? undefined : idValido(b.retomarId);
    if (retomarId && (!automatico || b.somenteConsulta !== true))
      throw new ErroHttp(400, 'A retomada permite apenas consultar o pedido existente.');
    if (automatico) {
      exigirPortalLivre();
      const cadastro = db().prepare('SELECT documento_completo FROM empresas WHERE chave=?').get(empresa) as
        { documento_completo: string | null } | undefined;
      if (!cadastro || doc !== (cadastro.documento_completo || empresa.split(':')[1]))
        throw new ErroHttp(400, 'O documento não corresponde ao cadastro atual.');
      if (tipo !== TIPO_TODOS) throw new ErroHttp(400, 'Selecione todos os eventos entregues no período.');
      if (b.somenteConsulta !== undefined && typeof b.somenteConsulta !== 'boolean')
        throw new ErroHttp(400, 'Modo de consulta inválido.');
      try {
        validarDatas(inicio ?? '', fim ?? '');
      } catch (e) {
        throw new ErroHttp(400, (e as Error).message);
      }
      if (retomarId) {
        const anterior = db().prepare(`SELECT status FROM solicitacoes
          WHERE id=? AND emp_chave=? AND documento_confirmado=? AND tipo_solicitacao=? AND periodo_inicio=? AND periodo_fim=?`)
          .get(retomarId, empresa, doc, tipo, inicio, fim) as { status: string } | undefined;
        if (!anterior) throw new ErroHttp(409, 'Empresa, documento ou período diferente da solicitação original. Atualize o histórico.');
        if (['importado', 'cancelado', 'expirado'].includes(anterior.status))
          throw new ErroHttp(409, 'Esta solicitação foi encerrada. Atualize o histórico.');
      } else {
        const pendente = db().prepare(`SELECT id FROM solicitacoes WHERE emp_chave=? AND documento_confirmado=?
          AND tipo_solicitacao=? AND periodo_inicio=? AND periodo_fim=? AND status IN ('a_confirmar','solicitado','disponivel')
          ORDER BY id DESC LIMIT 1`).get(empresa, doc, tipo, inicio, fim) as { id: number } | undefined;
        if (pendente) throw new ErroHttp(409, `O pedido nº ${pendente.id} já foi iniciado. Use Retomar no histórico ou atualize a situação se ele tiver expirado.`);
      }
    }

    // Uma retomada nunca cria outro registro nem libera o envio de um pedido.
    let id: number;
    if (retomarId) {
      id = retomarId;
      db().prepare('UPDATE solicitacoes SET atualizado_em=? WHERE id=?').run(agora(), id);
      arm().auditar('solicitacao_retomada', `id=${id}`);
    } else {
      const cpf = tipo === 'Eventos de um trabalhador' ? texto(b.cpfTrabalhador, 14)?.replace(/\D/g, '') || null : null;
      id = Number(db().prepare(
        `INSERT INTO solicitacoes (emp_chave, documento_confirmado, perfil, tipo_solicitacao, periodo_inicio, periodo_fim, cpf_trabalhador, status, observacao, confirmado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'aguardando_portal', ?, ?, ?)`,
      ).run(empresa, doc, perfil, tipo, inicio, fim, cpf, texto(b.observacao) ?? null, agora(), agora()).lastInsertRowid);
      arm().auditar('solicitacao_registrada', `id=${id}`);
    }
    if (automatico) {
      const consulta = portalWeb.iniciar(
        arm(), cfg, { empresa, perfil, documento: doc, inicio: inicio!, fim: fim!, somenteConsulta: !!retomarId || b.somenteConsulta === true },
        id, importacaoId => aposImportar([{ empChave: empresa, importacaoId }]),
      );
      return { id, consulta };
    }
    return { id };
  });

  app.put('/api/solicitacoes/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    exigirPortalLivre(id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const status = texto(b.status, 30);
    const validos = ['aguardando_portal', 'a_confirmar', 'solicitado', 'disponivel', 'baixado', 'importado', 'expirado', 'cancelado'];
    if (status && !validos.includes(status)) throw new ErroHttp(400, 'Status inválido.');
    const res = db()
      .prepare('UPDATE solicitacoes SET status = coalesce(?, status), observacao = coalesce(?, observacao), atualizado_em = ? WHERE id = ?')
      .run(status ?? null, texto(b.observacao) ?? null, agora(), id);
    if (res.changes === 0) throw new ErroHttp(404, 'Solicitação não encontrada.');
    return { ok: true };
  });

  app.delete('/api/solicitacoes/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    exigirPortalLivre(id);
    const res = db().prepare('DELETE FROM solicitacoes WHERE id = ?').run(id);
    if (res.changes === 0) throw new ErroHttp(404, 'Solicitação não encontrada.');
    return { ok: true };
  });

  // ---------------------------------------------------------------- pasta monitorada
  app.get('/api/pasta', async () => ({ config: lerConfigPasta(arm()), arquivos: await listarPasta(arm(), cfg.maxUploadBytes) }));

  app.put('/api/pasta', async (req) => {
    try {
      return salvarConfigPasta(arm(), (req.body ?? {}) as Record<string, never>);
    } catch (e) {
      throw new ErroHttp(400, (e as Error).message);
    }
  });

  app.post('/api/pasta/importar', async (req) => {
    const b = (req.body ?? {}) as { arquivos?: unknown; solicitacaoId?: unknown };
    const nomes = Array.isArray(b.arquivos) ? b.arquivos.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
    if (!nomes.length) throw new ErroHttp(400, 'Selecione ao menos um arquivo.');
    const solicitacaoId = b.solicitacaoId !== undefined && b.solicitacaoId !== null && b.solicitacaoId !== '' ? idValido(b.solicitacaoId) : null;
    if (solicitacaoId) exigirPortalLivre(solicitacaoId);
    const resultados: Array<Awaited<ReturnType<typeof importarArquivo>>> = [];
    const conferir = () =>
      resultados.length &&
      aposImportar(resultados.flatMap((r) => r.empregadores.map((empChave) => ({ empChave, importacaoId: r.importacaoId }))));
    try {
      for (const nome of nomes) {
        const exec = await comLockArquivoPasta(arm(), nome, async () => {
          const dados = await lerArquivoDaPasta(arm(), nome, cfg.maxUploadBytes).catch((e) => {
            throw new ErroHttp(400, (e as Error).message);
          });
          return importarArquivo(arm(), cfg, { nomeArquivo: nome, dados, origem: 'pasta_monitorada', solicitacaoId });
        });
        if (!exec.executado) throw new ErroHttp(409, `Arquivo "${nome}" já está em importação.`);
        resultados.push(exec.resultado);
      }
    } finally {
      // Os arquivos já gravados precisam das conferências mesmo se um seguinte falhar.
      conferir();
    }
    return resultados;
  });

  // ---------------------------------------------------------------- XSD
  app.get('/api/xsd', async () => {
    const status = db().prepare('SELECT xsd_status, count(*) n FROM eventos GROUP BY xsd_status').all();
    return { pacotes: await listarPacotes(arm()), status };
  });

  app.post('/api/xsd', async (req) => {
    const { arquivos } = await lerArquivos(req);
    if (arquivos.length !== 1) throw new ErroHttp(400, 'Envie um único arquivo ZIP com os esquemas XSD.');
    try {
      const p = await importarPacoteXsd(arm(), arquivos[0].nome, arquivos[0].dados);
      setImmediate(() => validarPendentes(arm(), true).catch(() => undefined));
      return p;
    } catch (e) {
      throw new ErroHttp(400, (e as Error).message);
    }
  });

  app.delete('/api/xsd/:id', async (req) => {
    const id = String((req.params as Q).id ?? '');
    if (!/^pacote-\d+(?:-[a-f0-9]{6})?$/.test(id)) throw new ErroHttp(400, 'Pacote inválido.');
    await removerPacote(arm(), id);
    db().prepare("UPDATE eventos SET xsd_status = 'nao_validado', xsd_mensagem = NULL").run();
    return { ok: true };
  });

  app.post('/api/xsd/validar', async () => validarPendentes(arm(), true));

  // ---------------------------------------------------------------- tabelas de cálculo
  app.get('/api/tabelas', async () => ({
    vigente: arm().obterConfig<ConjuntoTabelas>('tabelas_personalizadas', TABELAS_PADRAO),
    padrao: TABELAS_PADRAO,
  }));

  app.put('/api/tabelas', async (req) => {
    const r = validarConjunto(req.body);
    if (!r.ok) throw new ErroHttp(400, `Tabelas inválidas: ${r.erros.join(' ')}`);
    arm().salvarConfig('tabelas_personalizadas', r.conjunto);
    arm().auditar('tabelas_atualizadas', r.conjunto.versao);
    return r.conjunto;
  });

  app.delete('/api/tabelas', async () => {
    arm().removerConfig('tabelas_personalizadas');
    return { ok: true };
  });

  // ---------------------------------------------------------------- marca
  app.get('/api/config/marca', async () => arm().obterConfig<Marca>('marca', {}));

  app.put('/api/config/marca', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const logo = texto(b.logoDataUrl, 700_000);
    if (logo) {
      const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(logo);
      if (!m) throw new ErroHttp(400, 'Logotipo deve ser PNG ou JPEG (até ~500 KB).');
      const buf = Buffer.from(m[2], 'base64');
      const ehPng =
        m[1] === 'png' &&
        buf.length >= 8 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
      const ehJpeg =
        m[1] === 'jpeg' &&
        buf.length >= 3 &&
        buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      if (!ehPng && !ehJpeg) {
        throw new ErroHttp(400, 'Logotipo inválido: conteúdo não corresponde a um arquivo PNG ou JPEG.');
      }
    }
    const marca: Marca = {
      nome: texto(b.nome, 150),
      documento: texto(b.documento, 30),
      endereco: texto(b.endereco, 200),
      contato: texto(b.contato, 150),
      logoDataUrl: logo || undefined,
    };
    arm().salvarConfig('marca', marca);
    return marca;
  });

  // ---------------------------------------------------------------- dados, backup e exclusão
  app.get('/api/dados', async () => ({
    diretorio: arm().dir,
    protecao:
      arm().modoChave === 'dpapi'
        ? 'Banco SQLite cifrado (ChaCha20-Poly1305) e arquivos cifrados (AES-256-GCM); chave protegida pela DPAPI do Windows (somente este usuário deste computador).'
        : 'Banco SQLite cifrado (ChaCha20-Poly1305) e arquivos cifrados (AES-256-GCM); chave em arquivo com permissão restrita no diretório de dados.',
    tamanho: await tamanhoDados(arm().dir),
    contagens: {
      importacoes: (db().prepare('SELECT count(*) n FROM importacoes').get() as { n: number }).n,
      eventos: (db().prepare('SELECT count(*) n FROM eventos').get() as { n: number }).n,
      relatorios: (db().prepare('SELECT count(*) n FROM relatorios_gerados').get() as { n: number }).n,
      complementos: (db().prepare('SELECT count(*) n FROM complementos').get() as { n: number }).n,
    },
    envioExterno: 'A folha é processada localmente. Integrações e provedores de IA externos podem receber dados quando utilizados.',
  }));

  app.post('/api/dados/backup', async (req, reply) => {
    const senha = (() => {
      try {
        return validarSenhaBackup((req.body as Record<string, unknown>)?.senha);
      } catch (e) {
        throw new ErroHttp(400, (e as Error).message);
      }
    })();
    const buf = await gerarBackup(arm(), senha).catch((e) => {
      if (e instanceof ErroBackup) throw new ErroHttp(400, e.message);
      throw e;
    });
    const nome = `backup-folha-esocial-${new Date().toISOString().slice(0, 10)}.folhabak`;
    return enviarArquivo(reply, buf, nome, 'application/octet-stream');
  });

  app.post('/api/dados/restaurar', async (req) => {
    exigirPortalLivre();
    portalWeb.limpar();
    const { arquivos, campos } = await lerArquivos(req);
    if (arquivos.length !== 1) throw new ErroHttp(400, 'Envie o arquivo de backup.');
    if (campos.confirmacao !== 'SUBSTITUIR') throw new ErroHttp(400, 'Digite SUBSTITUIR para confirmar a substituição dos dados atuais.');
    exigirPortalLivre();
    const senha = (() => {
      try {
        return validarSenhaBackup(campos.senha);
      } catch (e) {
        throw new ErroHttp(400, (e as Error).message);
      }
    })();
    try {
      return await restaurarBackup(arm(), arquivos[0].dados, senha);
    } catch (e) {
      if (e instanceof ErroBackup) throw new ErroHttp(400, e.message);
      // erros do disco ou do banco podem trazer caminhos internos
      log.erro('Restauração não concluída', { tipo: (e as Error).name });
      throw new ErroHttp(500, 'Não foi possível restaurar. Verifique o espaço em disco e tente de novo.');
    }
  });

  app.post('/api/dados/excluir-tudo', async (req) => {
    exigirPortalLivre();
    portalWeb.limpar();
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b.confirmacao !== 'EXCLUIR TODOS OS DADOS') throw new ErroHttp(400, 'Digite EXCLUIR TODOS OS DADOS para confirmar.');
    try {
      await excluirTudo(arm());
    } finally {
      // mesmo se algum arquivo estiver preso, o sistema volta a abrir
      await estado.reabrir();
    }
    log.info('Todos os dados locais foram excluídos');
    return { ok: true };
  });

  app.get('/api/auditoria', async () => db().prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 200').all());

  // ---------------------------------------------------------------- integrações: Certificado A1 (Cofre DPAPI)
  const MAX_CERT_BYTES = 1024 * 1024;

  app.get('/api/integracoes/certificado', async () => obterCertificadoPublico(arm()));

  app.post('/api/integracoes/certificado', async (req) => {
    const { arquivos, campos } = await lerArquivos(req);
    if (arquivos.length !== 1) {
      throw new ErroHttp(400, 'Envie um único arquivo de certificado A1 (.pfx ou .p12).');
    }
    const arq = arquivos[0];
    if (!/\.(pfx|p12)$/i.test(arq.nome)) {
      throw new ErroHttp(400, 'Formato inválido. Envie um certificado A1 com extensão .pfx ou .p12.');
    }
    if (arq.dados.length === 0 || arq.dados.length > MAX_CERT_BYTES) {
      throw new ErroHttp(400, 'O arquivo do certificado A1 deve ter até 1 MB.');
    }
    const passphrase = typeof campos.passphrase === 'string' ? campos.passphrase : '';
    if (!passphrase) {
      throw new ErroHttp(400, 'Informe a senha (passphrase) do certificado A1.');
    }
    if (passphrase.length > 300) {
      throw new ErroHttp(400, 'Senha do certificado muito longa.');
    }
    const apelido = texto(campos.apelido, 120);

    const meta = await (async () => {
      try {
        return await extrairCertificadoPfx(arq.dados, passphrase);
      } catch (e) {
        throw new ErroHttp(
          400,
          (e as Error).message || 'Não foi possível abrir o certificado A1. Verifique o arquivo .pfx/.p12 e a senha informada.',
        );
      }
    })();

    const pub = await salvarCertificadoCofre(arm(), {
      apelido: apelido || meta.titular || arq.nome,
      pfxBase64: arq.dados.toString('base64'),
      passphrase,
      titular: meta.titular,
      ...(meta.documento ? { documento: meta.documento } : {}),
      emissor: meta.emissor,
      validoDe: meta.validoDe,
      validoAte: meta.validoAte,
      serial: meta.serial,
      atualizadoEm: agora(),
    });

    arm().auditar('certificado_a1_salvo');
    return pub;
  });

  app.delete('/api/integracoes/certificado', async () => {
    await removerCertificadoCofre(arm());
    arm().auditar('certificado_a1_removido');
    return { ok: true };
  });

  // ---------------------------------------------------------------- integrações: eSocial Webservice & Monitor
  const dataIsoOpcional = (v: unknown, rotulo: string) => {
    const s = texto(v, 30);
    if (!s) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/.test(s)) {
      throw new ErroHttp(400, `${rotulo} inválida (use o formato AAAA-MM-DD).`);
    }
    return s;
  };

  app.post('/api/integracoes/esocial/sincronizar', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    const ambRaw = texto(b.ambiente, 30);
    const ambiente: 'producao' | 'restrita' | null =
      !ambRaw || ambRaw === 'producao' || ambRaw === '1'
        ? 'producao'
        : ambRaw === 'restrita' || ambRaw === 'producao_restrita' || ambRaw === '2'
          ? 'restrita'
          : null;
    if (!ambiente) {
      throw new ErroHttp(400, 'Ambiente inválido (use producao ou restrita).');
    }
    const modoRaw = texto(b.modo, 40);
    if (
      modoRaw !== 'empresa_nova' &&
      modoRaw !== 'tabelas' &&
      modoRaw !== 'periodo' &&
      modoRaw !== 'trabalhador' &&
      modoRaw !== 'recibos'
    ) {
      throw new ErroHttp(400, 'Modo inválido (use empresa_nova, tabelas, periodo, trabalhador ou recibos).');
    }
    const modo = modoRaw;
    const perIni = compValida(texto(b.perIni, 10));
    const perFim = compValida(texto(b.perFim, 10));
    const dtIni = dataIsoOpcional(b.dtIni, 'Data inicial');
    const dtFim = dataIsoOpcional(b.dtFim, 'Data final');
    const cpfRaw = texto(b.cpfTrab, 20);
    const cpfTrab = cpfRaw ? cpfRaw.replace(/\D/g, '') : undefined;
    if (cpfTrab && !/^\d{11}$/.test(cpfTrab)) {
      throw new ErroHttp(400, 'CPF do trabalhador inválido (informe 11 dígitos).');
    }
    let cpfsExtras: string[] | undefined;
    if (b.cpfsExtras !== undefined) {
      if (!Array.isArray(b.cpfsExtras)) {
        throw new ErroHttp(400, 'O campo cpfsExtras deve ser uma lista de CPFs.');
      }
      cpfsExtras = b.cpfsExtras
        .filter((c): c is string => typeof c === 'string')
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => /^\d{11}$/.test(c))
        .slice(0, 500);
    }
    let recibos: string[] | undefined;
    if (b.recibos !== undefined) {
      if (!Array.isArray(b.recibos)) {
        throw new ErroHttp(400, 'O campo recibos deve ser uma lista de números de recibo.');
      }
      recibos = b.recibos
        .filter((r): r is string => typeof r === 'string')
        .map((r) => r.trim().slice(0, 80))
        .filter((r) => r.length > 0)
        .slice(0, 500);
    }
    if (modo === 'recibos' && (!recibos || recibos.length === 0)) {
      throw new ErroHttp(400, 'Informe ao menos um número de recibo em "recibos" para o modo recibos.');
    }
    const ignorarJanelaFechamento =
      b.ignorarJanelaFechamento === undefined ? undefined : Boolean(b.ignorarJanelaFechamento);
    let tipos: string[] | undefined;
    if (b.tipos !== undefined) {
      if (!Array.isArray(b.tipos)) throw new ErroHttp(400, 'O campo tipos deve ser uma lista de códigos de eventos (ex.: S-1200).');
      tipos = b.tipos
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim().toUpperCase())
        .filter((t) => /^S-\d{4}$/.test(t))
        .slice(0, 60);
    }

    try {
      const resultado = await sincronizarEmpresaEsocial(arm(), {
        empresa,
        ambiente,
        modo,
        perIni,
        perFim,
        dtIni,
        dtFim,
        cpfTrab,
        cpfsExtras,
        recibos,
        tipos,
        ignorarJanelaFechamento,
      });
      if (resultado.novosImportados > 0) {
        aposImportar([{ empChave: empresa, importacaoId: resultado.importacaoId ?? null }]);
      }
      return resultado;
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Não foi possível sincronizar com o webservice do eSocial.');
    }
  });

  app.get('/api/integracoes/esocial/cota', async (req) => {
    const q = req.query as Q;
    return obterStatusCotaEsocial(arm(), empresaValida(q.empresa));
  });

  app.get('/api/integracoes/esocial/monitor', async (req) => {
    const q = req.query as Q;
    const empresa = empresaValida(q.empresa);
    let dias = 90;
    if (q.dias !== undefined && q.dias !== '') {
      const s = q.dias.trim();
      if (!/^\d+$/.test(s)) throw new ErroHttp(400, 'Parâmetro dias inválido.');
      dias = Number(s);
      if (!Number.isSafeInteger(dias) || dias < 1 || dias > 3650) {
        throw new ErroHttp(400, 'Parâmetro dias deve estar entre 1 e 3650.');
      }
    }
    return monitorEnviosEsocial(arm(), empresa, dias);
  });

  // ---------------------------------------------------------------- conector universal de IA & Copiloto DP
  const validarUrlIa = (urlRaw: string): string => {
    try {
      return validarUrlProvedor(urlRaw);
    } catch (e) {
      throw new ErroHttp(400, (e as Error).message || 'URL do provedor de IA inválida.');
    }
  };

  const extrairConfigIaBody = async (
    b: Record<string, unknown>,
    permitirSentinelaManter: boolean,
  ): Promise<ConfigIaCofre> => {
    const presetId = texto(b.presetId, 60) ?? 'custom';
    const provedorRaw = texto(b.provedor, 40);
    if (provedorRaw !== 'openai_compat' && provedorRaw !== 'gemini' && provedorRaw !== 'anthropic') {
      throw new ErroHttp(400, 'Provedor de IA inválido (use openai_compat, gemini ou anthropic).');
    }
    const provedor: TipoProvedorIa = provedorRaw;
    const baseUrlRaw = texto(b.baseUrl, 400);
    if (!baseUrlRaw) throw new ErroHttp(400, 'Informe a URL base do provedor de IA.');
    const baseUrl = validarUrlIa(baseUrlRaw);
    const modelo = texto(b.modelo, 120);
    if (!modelo) throw new ErroHttp(400, 'Informe o modelo de IA.');

    const chaveInformada = typeof b.chaveApi === 'string' ? b.chaveApi.trim() : '';
    const manterChave = b.manterChave === true;
    let chaveApi = chaveInformada;
    if ((!chaveApi && manterChave) || chaveApi === '__MANTER__') {
      const atual = await lerIaCofre(arm());
      if (atual?.chaveApi) {
        if (atual.baseUrl !== baseUrl || atual.provedor !== provedor)
          throw new ErroHttp(400, 'A chave salva pertence a outro servidor ou protocolo. Informe a chave deste provedor.');
        chaveApi = permitirSentinelaManter ? '__MANTER__' : atual.chaveApi;
      } else {
        chaveApi = '';
      }
    }

    const mascararPii = b.mascararPii === undefined ? true : Boolean(b.mascararPii);

    let temperatura = 0.2;
    if (b.temperatura !== undefined && b.temperatura !== null && b.temperatura !== '') {
      const n = Number(b.temperatura);
      if (!Number.isFinite(n) || n < 0 || n > 2) {
        throw new ErroHttp(400, 'Temperatura deve estar entre 0 e 2.');
      }
      temperatura = n;
    }

    let maxTokens = MAX_TOKENS_PADRAO;
    if (b.maxTokens !== undefined && b.maxTokens !== null && b.maxTokens !== '') {
      const n = Number(b.maxTokens);
      if (!Number.isSafeInteger(n) || n < 64 || n > 128000) {
        throw new ErroHttp(400, 'maxTokens deve ser um inteiro entre 64 e 128000.');
      }
      maxTokens = n;
    }

    return {
      presetId,
      provedor,
      baseUrl,
      modelo,
      chaveApi,
      mascararPii,
      temperatura,
      maxTokens,
      atualizadoEm: agora(),
    };
  };

  app.get('/api/copiloto/config', async () => ({
    config: await obterIaPublica(arm()),
    presets: PRESETS_IA,
  }));

  app.put('/api/copiloto/config', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cfgIa = await extrairConfigIaBody(b, true);
    await salvarIaCofre(arm(), cfgIa);
    arm().auditar('copiloto_ia_configurado', `provedor=${cfgIa.provedor} preset=${cfgIa.presetId} modelo=${cfgIa.modelo}`);
    return await obterIaPublica(arm());
  });

  app.delete('/api/copiloto/config', async () => {
    await removerIaCofre(arm());
    arm().auditar('copiloto_ia_removido');
    return { ok: true };
  });

  app.post('/api/copiloto/testar', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const temConfigTemporaria = Boolean(b.provedor || b.baseUrl || b.modelo);
    let cfgIa: ConfigIaCofre | null;
    if (temConfigTemporaria) {
      cfgIa = await extrairConfigIaBody(b, false);
    } else {
      cfgIa = await lerIaCofre(arm());
      if (!cfgIa) {
        throw new ErroHttp(400, 'Nenhuma configuração de IA salva no cofre. Configure um provedor antes de testar.');
      }
    }
    try {
      return await testarConexaoIa(cfgIa);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao testar conexão com o provedor de IA.');
    }
  });

  app.post('/api/copiloto/modelos', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    let cfgIa: ConfigIaCofre | null;
    if (b.provedor || b.baseUrl) {
      // O modelo ainda pode estar em branco: a lista serve justamente para escolhê-lo.
      cfgIa = await extrairConfigIaBody({ ...b, modelo: texto(b.modelo, 120) || 'a-escolher' }, false);
    } else {
      cfgIa = await lerIaCofre(arm());
      if (!cfgIa) throw new ErroHttp(400, 'Configure um provedor antes de listar os modelos.');
    }
    try {
      const modelos = await listarModelosIa(cfgIa);
      return { modelos: [...new Set(modelos)].sort().slice(0, 500) };
    } catch (e) {
      throw new ErroHttp(400, (e as Error).message || 'Não foi possível listar os modelos.');
    }
  });

  // ---------------------------------------------------------------- consulta por outra IA (MCP), somente leitura
  const situacaoMcp = () => ({
    ...lerConfigMcp(arm()),
    uso: lerUsoMcp(arm()),
    node: process.execPath,
    ponte: fileURLToPath(new URL('../../mcp/folha-mcp.mjs', import.meta.url)),
    porta: cfg.porta,
  });
  app.get('/api/mcp/config', async () => situacaoMcp());
  app.put('/api/mcp/config', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.ativo !== 'boolean' || typeof b.mascararPii !== 'boolean') throw new ErroHttp(400, 'Informe se a consulta fica ligada e se os nomes ficam ocultos.');
    const nova = salvarConfigMcp(arm(), { ativo: b.ativo, mascararPii: b.mascararPii });
    arm().auditar('mcp_configurado', `ativo=${nova.ativo} mascarado=${nova.mascararPii}`);
    return situacaoMcp();
  });
  app.get('/api/mcp/ferramentas', async () => ({ ativo: lerConfigMcp(arm()).ativo, instrucoes: INSTRUCOES_MCP, ferramentas: definicoesMcp() }));
  app.post('/api/mcp/consultar', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const nome = texto(b.nome, 80);
    if (!nome) throw new ErroHttp(400, 'Informe a consulta.');
    const argumentos = b.argumentos && typeof b.argumentos === 'object' && !Array.isArray(b.argumentos) ? (b.argumentos as Record<string, unknown>) : {};
    try {
      return { dados: await executarMcp(arm(), tabelasEfetivas(arm()), { nome, argumentos, cliente: texto(b.cliente, 80) }) };
    } catch (e) {
      throw new ErroHttp(400, (e as Error).message || 'Não foi possível consultar.');
    }
  });

  app.get('/api/copiloto/raio-x', async (req) => {
    const q = req.query as Q;
    return construirRaioXEmpresa(arm(), empresaValida(q.empresa), tabelasEfetivas(arm()));
  });

  app.get('/api/copiloto/rubricas-auditoria', async (req) => {
    const q = req.query as Q;
    return auditarRubricasS1010(arm(), empresaValida(q.empresa));
  });

  const escopoConversa = (q: Q) => ({empresa:empresaValida(q.empresa),competencia:compValida(q.competencia) || ''});
  app.get('/api/copiloto/conversas', async (req) => {
    const q = req.query as Q;
    return listarConversas(db(), escopoConversa(q), texto(q.q, 100));
  });
  app.get('/api/copiloto/conversas/:id', async (req) => {
    const c = abrirConversa(db(), escopoConversa(req.query as Q), String((req.params as Q).id));
    if (!c) throw new ErroHttp(404, 'Conversa não encontrada neste período.');
    return c;
  });
  app.put('/api/copiloto/conversas/:id', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const titulo = texto(b.titulo, 80)?.replace(/\s+/g, ' ');
    if (!titulo) throw new ErroHttp(400, 'Informe o nome da conversa.');
    if (!renomearConversa(db(), escopoConversa(req.query as Q), String((req.params as Q).id), Number(b.revisao), titulo))
      throw new ErroHttp(409, 'A conversa mudou. Reabra a conversa e tente de novo.');
    return { ok: true, titulo };
  });
  app.delete('/api/copiloto/conversas/:id', async (req) => {
    const q = req.query as Q;
    if (!excluirConversa(db(), escopoConversa(q), String((req.params as Q).id), Number(q.revisao)))
      throw new ErroHttp(409, 'A conversa mudou. Reabra a conversa e tente de novo.');
    return {ok:true};
  });

  /** Valida o pedido (erros viram resposta HTTP normal) e devolve a execução, comum às duas rotas de chat. */
  const prepararChat = (corpo: unknown) => {
    const b = (corpo ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    const competencia = compValida(texto(b.competencia, 10));
    const modoRaioX = b.modoRaioX === undefined ? undefined : Boolean(b.modoRaioX);
    const msgsBrutas = Array.isArray(b.mensagens) ? (b.mensagens as Array<Record<string, unknown>>) : [];
    if (!msgsBrutas.length && !modoRaioX) {
      throw new ErroHttp(400, 'Envie ao menos uma mensagem para o Copiloto.');
    }
    const mensagens = msgsBrutas.slice(-50).map((m) => {
      const role = m?.role;
      if (role !== 'user' && role !== 'assistant') {
        throw new ErroHttp(400, 'Papel de mensagem inválido (use user ou assistant).');
      }
      const content = typeof m?.content === 'string' ? m.content.trim().slice(0, 16_000) : '';
      if (!content) throw new ErroHttp(400, 'Mensagem vazia não é permitida.');
      return { role, content } as { role: 'user' | 'assistant'; content: string };
    });

    const escopo = { empresa, competencia:competencia || '' };
    const persistir = b.salvarHistorico === true;
    const anterior = persistir && b.conversaId ? abrirConversa(db(), escopo, String(b.conversaId)) : undefined;
    if (persistir && b.conversaId && (!anterior || anterior.revisao !== b.revisao))
      throw new ErroHttp(409, 'Conversa alterada ou indisponível. Reabra o histórico.');
    const pergunta = mensagens.at(-1);
    if (persistir && pergunta?.role !== 'user') throw new ErroHttp(400, 'Informe a pergunta.');
    const historico = persistir && pergunta
      ? [...(anterior?.mensagens ?? []).slice(-24).map(({ role, content })=>({role,content})), pergunta] : mensagens;

    return async (opcoes: OpcoesChat = {}) => {
      const origem = arm();
      try {
        const r = b.local === true
          ? await consultaLocal(origem, empresa, tabelasEfetivas(origem), pergunta?.content || '', competencia, historico)
          : await conversarComCopiloto(origem, tabelasEfetivas(origem), {empresa,competencia,mensagens:historico,modoRaioX,moduloCodigo:b.moduloCodigo}, opcoes);
        // Resposta cancelada no navegador não entra no histórico.
        if (opcoes.sinal?.aborted) throw new ErroHttp(409, 'Resposta interrompida.');
        if (origem !== arm()) throw new ErroHttp(409,'A base mudou durante a conversa.');
        const extras = r as { verificacao?: unknown; uso?: unknown; sugestoes?: string[] };
        const verificacao = extras.verificacao as Parameters<typeof gravarTurno>[4]['verificacao'];
        const sugestoes = extras.sugestoes?.length
          ? extras.sugestoes.slice(0, 4)
          : sugerirPerguntas(r.ferramentasUsadas, pergunta?.content ?? '');
        const conversa = persistir && pergunta ? gravarTurno(db(),escopo,anterior,pergunta.content,{
          content:r.resposta, ferramentasUsadas:r.ferramentasUsadas.map(({nome,resumo})=>({nome,resumo})),
          acoesSugeridas:r.acoesSugeridas, mascaradoPii:r.mascarouPii, modelo:r.modelo, provedor:r.provedor,
          verificacao, sugestoes,
        }) : undefined;
        if (persistir && !conversa) throw new ErroHttp(409,'Uma outra aba alterou a conversa. Reabra o histórico.');
        return {
          conversa,
          resposta: r.resposta,
          ferramentasUsadas: r.ferramentasUsadas,
          acoesSugeridas: r.acoesSugeridas,
          mascaradoPii: r.mascarouPii,
          mascarouPii: r.mascarouPii,
          provedor: r.provedor,
          modelo: r.modelo,
          verificacao,
          uso: extras.uso,
          sugestoes,
        };
      } catch (e) {
        if (e instanceof ErroHttp) throw e;
        throw new ErroHttp(400, (e as Error).message || 'Não foi possível concluir a conversa com o Copiloto.');
      }
    };
  };

  app.post('/api/copiloto/chat', async (req) => prepararChat(req.body)());

  // As conferências de Host, Origem e X-Folha-Local rodam no onRequest, antes deste hijack.
  app.post('/api/copiloto/chat/stream', async (req, reply) => {
    const executar = prepararChat(req.body);
    reply.hijack();
    const saida = reply.raw;
    saida.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    saida.flushHeaders();

    const cancelar = new AbortController();
    saida.on('close', () => { if (!saida.writableFinished) cancelar.abort(); });
    saida.on('error', () => cancelar.abort());
    const escrever = (trecho: string) => {
      if (!saida.writableEnded && !saida.destroyed) saida.write(trecho);
    };
    const enviar = (evento: 'evento' | 'fim' | 'erro', dados: unknown) =>
      escrever(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`);
    escrever(': conectado\n\n');
    const pulso = setInterval(() => escrever(': ping\n\n'), 15_000);
    pulso.unref();

    try {
      const resposta = await executar({
        sinal: cancelar.signal,
        aoEvento: (evento: EventoChat) => { if (!cancelar.signal.aborted) enviar('evento', evento); },
      });
      enviar('fim', resposta);
    } catch (e) {
      enviar('erro', { mensagem: (e as Error).message });
    } finally {
      clearInterval(pulso);
      if (!saida.destroyed) saida.end();
    }
  });

  // ---------------------------------------------------------------- automação: SSE & Fase 1
  const inteiroOpcional = (v: string | undefined, min: number, max: number, padrao: number, rotulo: string): number => {
    if (v === undefined || v === '') return padrao;
    const s = v.trim();
    if (!/^\d+$/.test(s)) throw new ErroHttp(400, `Parâmetro ${rotulo} inválido.`);
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < min || n > max) {
      throw new ErroHttp(400, `Parâmetro ${rotulo} deve estar entre ${min} e ${max}.`);
    }
    return n;
  };

  // Fluxo SSE aberto impede o encerramento do servidor: fecha todos antes.
  const streamsAbertos = new Set<() => void>();
  app.addHook('preClose', async () => {
    for (const encerrar of [...streamsAbertos]) encerrar();
  });

  app.get('/api/automacao/stream', async (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    reply.raw.flushHeaders?.();
    reply.raw.write(': conectado\n\n');

    const cancelar = assinarSse((ev) => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      try {
        const tipoSeguro = String(ev.tipo || 'mensagem').replace(/[\r\n]+/g, '');
        reply.raw.write(`event: ${tipoSeguro}\ndata: ${JSON.stringify(ev)}\n\n`);
      } catch {
        /* cliente SSE desconectado */
      }
    });

    const heartbeat = setInterval(() => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return;
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        /* cliente SSE desconectado */
      }
    }, 25_000);
    heartbeat.unref?.();

    const encerrar = () => reply.raw.end();
    streamsAbertos.add(encerrar);
    const limpar = () => {
      clearInterval(heartbeat);
      cancelar();
      streamsAbertos.delete(encerrar);
    };
    // O fim do pedido GET não indica que a aba fechou; quem indica é a resposta.
    reply.raw.on('close', limpar);
    reply.raw.on('error', limpar);
  });

  app.get('/api/automacao/watcher', async () => ({
    config: obterConfigWatcher(arm()),
    pastaDownloadsDetectada: await descobrirPastaDownloads(),
    status: estado.watcher?.status() ?? null,
  }));

  app.put('/api/automacao/watcher', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    try {
      const config = salvarConfigWatcher(arm(), {
        ...(b.ativo !== undefined ? { ativo: Boolean(b.ativo) } : {}),
        ...(b.monitorarDownloads !== undefined ? { monitorarDownloads: Boolean(b.monitorarDownloads) } : {}),
        ...(b.notificarWindows !== undefined ? { notificarWindows: Boolean(b.notificarWindows) } : {}),
        ...(b.pastaExtra !== undefined ? { pastaExtra: typeof b.pastaExtra === 'string' ? b.pastaExtra : '' } : {}),
      });
      if (estado.watcher) {
        await estado.watcher.reconfigurar();
      }
      arm().auditar(
        'watcher_realtime_configurado',
        `ativo=${config.ativo} downloads=${config.monitorarDownloads} toast=${config.notificarWindows}`,
      );
      return {
        config,
        pastaDownloadsDetectada: await descobrirPastaDownloads(),
        status: estado.watcher?.status() ?? null,
      };
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Configuração do watcher inválida.');
    }
  });

  app.post('/api/automacao/extrair-cpfs', async (req) => {
    const { arquivos } = await lerArquivos(req);
    if (!arquivos.length) throw new ErroHttp(400, 'Nenhum arquivo enviado.');
    return extrairCpfsEmLote(arquivos);
  });

  app.get('/api/automacao/regua-35d', async (req) => {
    const q = req.query as Q;
    const empresa = empresaValida(q.empresa);
    const meses = inteiroOpcional(q.meses, 1, 60, 12, 'meses');
    return calcularRegua35Dias(arm(), empresa, meses);
  });

  app.get('/api/automacao/prova-real', async (req) => {
    const q = req.query as Q;
    const empresa = empresaValida(q.empresa);
    const competencia = compValida(q.competencia);
    if (!competencia) throw new ErroHttp(400, 'Informe a competência (AAAA-MM ou AAAA).');
    return calcularProvaReal(arm(), empresa, competencia, tabelasEfetivas(arm()));
  });

  // ---------------------------------------------------------------- automação: Fase 2 (Guias, Radar, Briefing, Agente Assunção)
  app.get('/api/guias/espelho', async (req) => {
    const q = req.query as Q;
    const empresa = empresaValida(q.empresa);
    const competencia = compValida(q.competencia);
    if (!competencia) throw new ErroHttp(400, 'Informe a competência (AAAA-MM ou AAAA).');
    return calcularEspelhoGuias(arm(), empresa, competencia, tabelasEfetivas(arm()));
  });

  app.get('/api/radar/feed', async (req) => {
    const q = req.query as Q;
    const empresa = q.empresa ? empresaValida(q.empresa) : undefined;
    const status = texto(q.status, 30);
    if (status && !['novo', 'visto', 'resolvido', 'silenciado', 'todos'].includes(status)) {
      throw new ErroHttp(400, 'Status de alerta inválido.');
    }
    const severidade = texto(q.severidade, 30);
    if (severidade && !['critico', 'prazo', 'alteracao', 'info', 'todas'].includes(severidade)) {
      throw new ErroHttp(400, 'Severidade de alerta inválida.');
    }
    const dias = q.dias ? inteiroOpcional(q.dias, 1, 3650, 90, 'dias') : undefined;
    const limite = q.limite ? inteiroOpcional(q.limite, 1, 500, 100, 'limite') : undefined;
    return listarFeedRadar(arm(), { empresa, status, severidade, dias, limite });
  });

  app.post('/api/radar/executar', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    return executarRadarDiff(arm(), empresa, null, tabelasEfetivas(arm()));
  });

  app.patch('/api/radar/alertas/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const status = texto(b.status, 30);
    if (status !== 'novo' && status !== 'visto' && status !== 'resolvido' && status !== 'silenciado') {
      throw new ErroHttp(400, 'Status inválido (use novo, visto, resolvido ou silenciado).');
    }
    const ok = atualizarStatusAlerta(arm(), id, status);
    if (!ok) throw new ErroHttp(404, 'Alerta não encontrado.');
    return { ok: true, id, status };
  });

  app.get('/api/radar/briefing', async (req) => {
    const q = req.query as Q;
    const usarIa = q.usarIa === '1' || q.usarIa === 'true';
    return gerarBriefingDiario(arm(), tabelasEfetivas(arm()), { forcar: false, usarIa });
  });

  app.post('/api/radar/briefing', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    return gerarBriefingDiario(arm(), tabelasEfetivas(arm()), {
      forcar: Boolean(b.forcar),
      usarIa: Boolean(b.usarIa),
    });
  });

  const parseCpfsManuais = (raw: unknown): string[] => {
    if (Array.isArray(raw)) {
      return raw.map((c) => String(c ?? '').replace(/\D/g, '')).filter((c) => c.length === 11).slice(0, 1000);
    }
    if (typeof raw === 'string' && raw.trim()) {
      const s = raw.trim();
      if (s.startsWith('[')) {
        try {
          const parsed = JSON.parse(s) as unknown;
          if (Array.isArray(parsed)) return parseCpfsManuais(parsed);
        } catch {
          /* segue para split de texto */
        }
      }
      return s
        .split(/[\s,;|]+/)
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length === 11)
        .slice(0, 1000);
    }
    return [];
  };

  app.post('/api/automacao/assuncao', async (req) => {
    let empresa = '';
    let razaoSocial: string | undefined;
    let documento: string | undefined;
    let arquivos: Array<{ nome: string; dados: Buffer }> | undefined;
    let cpfsManuais: string[] = [];
    let sincronizarA1 = false;
    let ambiente: 'producao' | 'restrita' = 'producao';
    let gerarResumoIa = false;

    const normalizarAmb = (ambRaw?: string): 'producao' | 'restrita' => {
      if (!ambRaw || ambRaw === 'producao' || ambRaw === '1') return 'producao';
      if (ambRaw === 'restrita' || ambRaw === 'producao_restrita' || ambRaw === '2') return 'restrita';
      throw new ErroHttp(400, 'Ambiente inválido (use producao ou restrita).');
    };

    if (req.isMultipart()) {
      const lido = await lerArquivos(req);
      arquivos = lido.arquivos;
      const c = lido.campos;
      empresa = texto(c.empresa, 30) ?? '';
      razaoSocial = texto(c.razaoSocial, 200);
      documento = texto(c.documento, 30);
      cpfsManuais = parseCpfsManuais(c.cpfsManuais);
      sincronizarA1 = c.sincronizarA1 === 'true' || c.sincronizarA1 === '1';
      ambiente = normalizarAmb(texto(c.ambiente, 30));
      gerarResumoIa = c.gerarResumoIa === 'true' || c.gerarResumoIa === '1';
    } else {
      const b = (req.body ?? {}) as Record<string, unknown>;
      empresa = texto(b.empresa, 30) ?? '';
      razaoSocial = texto(b.razaoSocial, 200);
      documento = texto(b.documento, 30);
      cpfsManuais = parseCpfsManuais(b.cpfsManuais);
      sincronizarA1 = Boolean(b.sincronizarA1);
      ambiente = normalizarAmb(texto(b.ambiente, 30));
      gerarResumoIa = Boolean(b.gerarResumoIa);
    }

    if (!empresa && !documento) {
      throw new ErroHttp(400, 'Informe a empresa ou o CNPJ/CPF para iniciar a assunção.');
    }

    try {
      const exec = await executarAssuncaoEmpresa(arm(), tabelasEfetivas(arm()), {
        empresa: empresa || documento || '',
        razaoSocial,
        documento,
        arquivos,
        cpfsManuais,
        sincronizarA1,
        ambiente,
        gerarResumoIa,
      });
      aposImportar([{ empChave: exec.emp_chave, importacaoId: null }]);
      return exec;
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Não foi possível executar a assunção da empresa.');
    }
  });

  app.get('/api/automacao/execucoes', async (req) => {
    const q = req.query as Q;
    const empresa = q.empresa ? empresaValida(q.empresa) : undefined;
    const limite = inteiroOpcional(q.limite, 1, 200, 20, 'limite');
    return listarExecucoesWorkflow(arm(), empresa, limite);
  });

  app.get('/api/automacao/execucoes/:id', async (req) => {
    const id = idValido((req.params as Q).id);
    const exec = obterExecucaoWorkflow(arm(), id);
    if (!exec) throw new ErroHttp(404, 'Execução de workflow não encontrada.');
    return exec;
  });

  // ---------------------------------------------------------------- integrações: Fase 3 (SERPRO Integra Contador & Dataprev eConsignado)
  const docSerproValido = (v: unknown): string => {
    const dig = (texto(v, 30) ?? '').replace(/\D/g, '');
    if (dig.length !== 14 && dig.length !== 11) {
      throw new ErroHttp(400, 'Informe um CNPJ (14 dígitos) ou CPF (11 dígitos) válido.');
    }
    return dig;
  };

  const anoValido = (v: unknown): string => {
    const s = String(v ?? '').replace(/\D/g, '');
    if (!/^\d{4}$/.test(s)) throw new ErroHttp(400, 'Ano inválido (use AAAA).');
    return s;
  };

  const mesValido = (v: unknown): string => {
    const s = String(v ?? '').replace(/\D/g, '');
    const n = Number(s);
    if (!s || !Number.isInteger(n) || n < 1 || n > 12) {
      throw new ErroHttp(400, 'Mês inválido (use 01 a 12).');
    }
    return String(n).padStart(2, '0');
  };

  const numOpcional = (v: unknown, rotulo: string): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new ErroHttp(400, `${rotulo} inválido.`);
    return n;
  };

  app.get('/api/integracoes/serpro/config', async () => ({
    config: await obterConfigSerproPublica(arm()),
    consumo: obterConsumoSerpro(arm()),
  }));

  app.put('/api/integracoes/serpro/config', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    let ambiente: AmbienteSerpro | undefined;
    if (b.ambiente !== undefined) {
      const a = texto(b.ambiente, 20);
      if (a !== 'producao' && a !== 'trial') {
        throw new ErroHttp(400, 'Ambiente SERPRO inválido (use producao ou trial).');
      }
      ambiente = a;
    }
    try {
      const pub = await salvarConfigSerpro(arm(), {
        ...(ambiente !== undefined ? { ambiente } : {}),
        ...(typeof b.consumerKey === 'string' ? { consumerKey: b.consumerKey } : {}),
        ...(typeof b.consumerSecret === 'string' ? { consumerSecret: b.consumerSecret } : {}),
        ...(typeof b.contratanteCnpj === 'string' ? { contratanteCnpj: b.contratanteCnpj } : {}),
        ...(b.tetoMensalRequisicoes !== undefined
          ? { tetoMensalRequisicoes: numOpcional(b.tetoMensalRequisicoes, 'Teto mensal de requisições') }
          : {}),
        ...(b.custoMedioConsulta !== undefined
          ? { custoMedioConsulta: numOpcional(b.custoMedioConsulta, 'Custo médio de consulta') }
          : {}),
        ...(b.custoMedioGuia !== undefined
          ? { custoMedioGuia: numOpcional(b.custoMedioGuia, 'Custo médio de guia') }
          : {}),
        ...(b.manterSegredos !== undefined ? { manterSegredos: Boolean(b.manterSegredos) } : {}),
      });
      arm().auditar('serpro_config_atualizada', `ambiente=${pub.ambiente} teto=${pub.tetoMensalRequisicoes}`);
      return pub;
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Configuração SERPRO inválida.');
    }
  });

  app.delete('/api/integracoes/serpro/config', async () => {
    await removerConfigSerpro(arm());
    arm().auditar('serpro_config_removida');
    return { ok: true };
  });

  app.post('/api/integracoes/serpro/testar', async () => testarConexaoSerpro(arm()));

  app.post('/api/integracoes/serpro/procuracoes', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    try {
      return await consultarProcuracoesSerpro(arm(), cnpj);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar procurações no SERPRO.');
    }
  });

  app.post('/api/integracoes/serpro/dctfweb', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    const ano = anoValido(b.ano);
    const mes = mesValido(b.mes);
    try {
      return await consultarDctfWebSerpro(arm(), cnpj, ano, mes);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar DCTFWeb no SERPRO.');
    }
  });

  app.post('/api/integracoes/serpro/darf', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    const ano = anoValido(b.ano);
    const mes = mesValido(b.mes);
    try {
      return await emitirDarfDctfWebSerpro(arm(), cnpj, ano, mes, tabelasEfetivas(arm()));
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao emitir DARF DCTFWeb no SERPRO.');
    }
  });

  app.post('/api/integracoes/serpro/sitfis', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    try {
      return await consultarSituacaoFiscalSerpro(arm(), cnpj);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar Situação Fiscal no SERPRO.');
    }
  });

  app.post('/api/integracoes/serpro/caixa-postal', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    try {
      return await consultarCaixaPostalSerpro(arm(), cnpj);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar Caixa Postal no SERPRO.');
    }
  });

  app.post('/api/integracoes/serpro/pagamentos', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cnpj = docSerproValido(b.cnpj);
    const dataInicial = dataIsoOpcional(b.dataInicial, 'Data inicial');
    const dataFinal = dataIsoOpcional(b.dataFinal, 'Data final');
    if (!dataInicial || !dataFinal) {
      throw new ErroHttp(400, 'Informe dataInicial e dataFinal no formato AAAA-MM-DD.');
    }
    try {
      return await consultarPagamentosSerpro(arm(), cnpj, dataInicial, dataFinal);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar pagamentos no SERPRO.');
    }
  });

  app.get('/api/integracoes/dataprev/config', async () => ({
    config: await obterConfigDataprevPublica(arm()),
    janela: verificarJanelaConsignado(),
  }));

  app.put('/api/integracoes/dataprev/config', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    try {
      const pub = await salvarConfigDataprev(arm(), {
        ...(typeof b.baseUrl === 'string' ? { baseUrl: b.baseUrl } : {}),
        ...(typeof b.clientId === 'string' ? { clientId: b.clientId } : {}),
        ...(typeof b.clientSecret === 'string' ? { clientSecret: b.clientSecret } : {}),
        ...(typeof b.cnpjProcurador === 'string' ? { cnpjProcurador: b.cnpjProcurador } : {}),
        ...(b.manterSegredos !== undefined ? { manterSegredos: Boolean(b.manterSegredos) } : {}),
      });
      arm().auditar('dataprev_config_atualizada');
      return pub;
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Configuração Dataprev inválida.');
    }
  });

  app.delete('/api/integracoes/dataprev/config', async () => {
    await removerConfigDataprev(arm());
    arm().auditar('dataprev_config_removida');
    return { ok: true };
  });

  app.post('/api/integracoes/dataprev/conferir', async (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const empresa = empresaValida(texto(b.empresa, 20));
    const competencia = compValida(texto(b.competencia, 10));
    if (!competencia) throw new ErroHttp(400, 'Informe a competência (AAAA-MM).');

    if (b.parcelas !== undefined) {
      if (!Array.isArray(b.parcelas)) {
        throw new ErroHttp(400, 'O campo parcelas deve ser uma lista de parcelas do eConsignado.');
      }
      const parcelas: ParcelaConsignadoEntrada[] = [];
      for (const item of b.parcelas.slice(0, 5000)) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const cpf = String(o.cpf ?? '').replace(/\D/g, '');
        // Sem valor informado não há o que conferir: vazio não pode virar zero.
        const valorTexto = String(o.valorParcela ?? '').trim();
        const valorNum =
          typeof o.valorParcela === 'number'
            ? o.valorParcela
            : valorTexto
              ? Number(valorTexto.replace(',', '.'))
              : NaN;
        if (cpf.length !== 11 || !Number.isFinite(valorNum) || valorNum < 0) {
          throw new ErroHttp(400, 'Cada parcela deve informar cpf (11 dígitos) e valorParcela numérico não negativo.');
        }
        parcelas.push({
          cpf,
          ...(texto(o.contrato, 80) ? { contrato: texto(o.contrato, 80) } : {}),
          ...(texto(o.instituicao, 120) ? { instituicao: texto(o.instituicao, 120) } : {}),
          valorParcela: valorNum,
        });
      }
      const conferencia = conferirConsignadosComFolha(arm(), empresa, competencia, parcelas);
      const janela = verificarJanelaConsignado();
      return {
        ok: true,
        modo: 'offline',
        empresa,
        competencia,
        janela,
        parcelas,
        conferencia,
        detalhe: `${parcelas.length} parcela(s) conferida(s) offline contra a rubrica 9253 (${conferencia.totais.ok} ok, ${conferencia.totais.faltandoDesconto} faltando desconto, ${conferencia.totais.divergentes} divergente(s)).`,
      };
    }

    try {
      return await consultarConsignadosDataprev(arm(), empresa, competencia);
    } catch (e) {
      if (e instanceof ErroHttp) throw e;
      throw new ErroHttp(400, (e as Error).message || 'Falha ao consultar consignados na Dataprev.');
    }
  });
}
