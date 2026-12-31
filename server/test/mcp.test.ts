import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { TRABALHADORES_SINTETICOS } from '../src/demo/sinteticos.js';
import { CONSULTAS_PERMITIDAS, definicoesMcp, executarMcp, salvarConfigMcp } from '../src/integracoes/mcp.js';
import { tabelasEfetivas } from '../src/servicos/relatorios.js';
import { cfgTeste, dirTemporario } from './apoio.js';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
let porta = 0;
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;
let ponte: ChildProcessWithoutNullStreams;
const recebidas: Array<Record<string, any>> = [];
let seq = 0;

const portaLivre = () =>
  new Promise<number>((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
async function rpc(method: string, params?: unknown): Promise<Record<string, any>> {
  const id = ++seq;
  ponte.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  for (let i = 0; i < 1000; i++) {
    const r = recebidas.find((m) => m.id === id);
    if (r) return r;
    await new Promise((ok) => setTimeout(ok, 10));
  }
  throw new Error('A ponte não respondeu a ' + method);
}
const chamar = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await rpc('tools/call', { name, arguments: args })).result;
  return { erro: r.isError === true, texto: r.content[0].text as string };
};
const ligar = (mascararPii = true, ativo = true) => salvarConfigMcp(estado.arm, { ativo, mascararPii });

beforeAll(async () => {
  porta = await portaLivre();
  estado = await criarEstado({ ...cfgTeste(), porta });
  app = await criarApp(estado);
  await app.listen({ host: '127.0.0.1', port: porta });
  const headers = { host: `127.0.0.1:${porta}`, 'x-folha-local': '1' };
  expect((await app.inject({ url: '/api/demonstracao', method: 'POST', headers })).statusCode).toBe(200);
  ponte = spawn(process.execPath, [path.join(raiz, 'mcp', 'folha-mcp.mjs')], { env: { ...process.env, FOLHA_PORTA: String(porta) } });
  createInterface({ input: ponte.stdout }).on('line', (l) => recebidas.push(JSON.parse(l)));
});
afterAll(async () => {
  ponte?.kill();
  await app?.close();
  estado?.arm.fechar();
});

describe('ponte MCP', () => {
  it('negocia o protocolo e só anuncia consultas de leitura', async () => {
    const i = (await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } })).result;
    expect(i.protocolVersion).toBe('2025-06-18');
    expect(i.instructions).toContain('somente leitura');
    const { tools } = (await rpc('tools/list')).result;
    expect(tools.map((t: any) => t.name).sort()).toEqual(['listar_empresas', 'verificar_conexao_folha', ...CONSULTAS_PERMITIDAS].sort());
    expect(tools.every((t: any) => t.annotations.readOnlyHint === true && t.inputSchema.type === 'object')).toBe(true);
    expect((await rpc('resources/list')).error.code).toBe(-32601);
  });

  it('vem desligada e não entrega dado nenhum até a pessoa ligar', async () => {
    const r = await chamar('listar_empresas');
    expect(r).toEqual({ erro: true, texto: expect.stringContaining('desligada') });
    expect((await chamar('verificar_conexao_folha')).texto).toContain('desligada');
  });

  it('com a proteção ligada, nenhum nome, CPF ou matrícula sai em nenhuma consulta', async () => {
    ligar();
    const args: Record<string, Record<string, unknown>> = {
      consultar_trabalhador: { busca: 'Trabalhador #1' },
      detalhar_demonstrativo: { trabalhador: 'Trabalhador #1', competencia: 'agosto de 2026' },
      comparar_competencias: { base: '2026-07', competencia: '2026-08' },
      consultar_rubrica: { busca: '1000' },
      gerar_previa_relatorio: { tipo: 'recibo' },
      ranking_folha: { criterio: 'liquido' },
      consultar_conhecimento_esocial: { consulta: 'S-1299' },
      explicar_rejeicao_esocial: { mensagem: 'evento fora do prazo' },
    };
    for (const nome of ['listar_empresas', ...CONSULTAS_PERMITIDAS]) {
      const r = await chamar(nome, args[nome] ?? {});
      expect(r.erro, `${nome}: ${r.texto.slice(0, 200)}`).toBe(false);
      for (const t of TRABALHADORES_SINTETICOS) {
        expect(r.texto, nome).not.toContain(t.nome);
        expect(r.texto, nome).not.toContain(t.cpf);
        expect(r.texto, nome).not.toContain(t.mat);
      }
      expect(r.texto, nome).not.toContain('98765432');
    }
  });

  it('o apelido devolvido serve para a consulta seguinte e o valor confere', async () => {
    ligar();
    const folha = JSON.parse((await chamar('consultar_folha_competencia', { empresa: 1, competencia: '08/2026' })).texto).resultado;
    const um = folha.trabalhadores.find((t: any) => t.liquidoCalculado === 2747.42);
    const det = await chamar('detalhar_demonstrativo', { trabalhador: um.nome, competencia: '2026-08' });
    expect(det.texto).toContain('2747.42');
    expect(det.texto).toContain(um.nome);
  });

  it('nenhuma consulta altera o banco', async () => {
    ligar();
    const tab = tabelasEfetivas(estado.arm);
    const tabelas = (estado.arm.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
    const retrato = () =>
      JSON.stringify(tabelas.map((t) => {
        const linhas = estado.arm.db.prepare(`SELECT * FROM "${t}"`).all() as Array<Record<string, unknown>>;
        // Só o contador de uso e a ordem dos apelidos, da própria conexão, podem mudar.
        return [t, linhas.filter((l) => !String(l.chave ?? '').startsWith('mcp'))];
      }));
    await executarMcp(estado.arm, tab, { nome: 'listar_empresas', argumentos: {}, cliente: 'teste 1' });
    const antes = retrato();
    for (const nome of CONSULTAS_PERMITIDAS) {
      const argumentos = { busca: '1000', trabalhador: 'M001', base: '2026-07', tipo: 'resumo', criterio: 'liquido', consulta: 'S-1299', mensagem: 'erro' };
      const aceitos = Object.keys((definicoesMcp().find((d) => d.nome === nome)!.parametros as { properties: object }).properties);
      await executarMcp(estado.arm, tab, {
        nome,
        argumentos: Object.fromEntries(Object.entries(argumentos).filter(([k]) => aceitos.includes(k))),
        cliente: 'teste 1',
      }).catch(() => undefined);
    }
    expect(retrato()).toBe(antes);
  });

  it('recusa o que não está na lista de leitura', async () => {
    ligar();
    for (const nome of ['preparar_cobranca_cliente', 'propor_melhoria_sistema', 'consultar_codigo_selecionado', 'excluir_empresa']) {
      expect(await chamar(nome)).toEqual({ erro: true, texto: expect.stringContaining('somente de leitura') });
    }
  });

  it('sem a proteção, por escolha da pessoa, os nomes aparecem', async () => {
    ligar(false);
    expect((await chamar('consultar_folha_competencia', { competencia: '2026-08' })).texto).toContain(TRABALHADORES_SINTETICOS[0].nome);
    ligar();
  });

  it('o apelido continua sendo a mesma pessoa quando alguém sai da base', async () => {
    ligar();
    const nomeDe = async (liquido: number) =>
      JSON.parse((await chamar('consultar_folha_competencia', { competencia: '2026-08' })).texto).resultado.trabalhadores.find((t: any) => t.liquidoCalculado === liquido).nome;
    const antes = await Promise.all([2747.42, 4912.74].map(nomeDe));
    estado.arm.db.prepare('DELETE FROM eventos WHERE cpf = ?').run(TRABALHADORES_SINTETICOS[3].cpf);
    expect(await Promise.all([2747.42, 4912.74].map(nomeDe))).toEqual(antes);
  });

  it('com o sistema fechado, explica o que fazer', async () => {
    await app.close();
    const r = await chamar('listar_empresas');
    expect(r).toEqual({ erro: true, texto: expect.stringContaining('iniciar.bat') });
  });
});

describe('conectar-claude', () => {
  const executar = (dir: string, ...args: string[]) =>
    new Promise<{ codigo: number | null; saida: string }>((ok) => {
      const p = spawn(process.execPath, [path.join(raiz, 'mcp', 'conectar.mjs'), ...args], {
        env: { ...process.env, APPDATA: path.join(dir, 'Roaming'), LOCALAPPDATA: path.join(dir, 'Local'), FOLHA_PORTA: '' },
      });
      let saida = '';
      p.stdout.on('data', (d) => (saida += d));
      p.on('close', (codigo) => ok({ codigo, saida }));
    });

  it('acrescenta sem apagar outros servidores, inclusive na versão da loja, e sabe retirar', async () => {
    const dir = dirTemporario();
    const comum = path.join(dir, 'Roaming', 'Claude');
    const loja = path.join(dir, 'Local', 'Packages', 'Claude_abc', 'LocalCache', 'Roaming', 'Claude');
    mkdirSync(comum, { recursive: true });
    mkdirSync(path.join(dir, 'Local', 'Packages', 'Claude_abc'), { recursive: true });
    const arquivo = path.join(comum, 'claude_desktop_config.json');
    writeFileSync(arquivo, '\uFEFF' + JSON.stringify({ tema: 'x', mcpServers: { outro: { command: 'a' } } }));
    expect((await executar(dir)).codigo).toBe(0);
    const cfg = JSON.parse(readFileSync(arquivo, 'utf8'));
    expect(existsSync(path.join(loja, 'claude_desktop_config.json'))).toBe(true);
    expect(cfg.tema).toBe('x');
    expect(cfg.mcpServers.outro).toEqual({ command: 'a' });
    expect(cfg.mcpServers['folha-esocial'].args[0]).toMatch(/folha-mcp\.mjs$/);
    expect(existsSync(arquivo + '.antes-do-folha')).toBe(true);
    await executar(dir, '--remover');
    expect(JSON.parse(readFileSync(arquivo, 'utf8')).mcpServers).toEqual({ outro: { command: 'a' } });
  });

  it('não toca em arquivo com erro de formato', async () => {
    const dir = dirTemporario();
    mkdirSync(path.join(dir, 'Roaming', 'Claude'), { recursive: true });
    const arquivo = path.join(dir, 'Roaming', 'Claude', 'claude_desktop_config.json');
    writeFileSync(arquivo, '{quebrado');
    expect((await executar(dir)).codigo).toBe(1);
    expect(readFileSync(arquivo, 'utf8')).toBe('{quebrado');
  });
});
