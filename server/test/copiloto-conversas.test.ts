import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import { criarApp, criarEstado } from '../src/app.js';
import { TRABALHADORES_SINTETICOS } from '../src/demo/sinteticos.js';
import { cfgTeste, EMPRESA } from './apoio.js';

const headers = {host:'127.0.0.1:5178','x-folha-local':'1'};
const rota = '/api/copiloto/';
const escopo = {empresa:EMPRESA, competencia:'2026-08'};
let estado: Awaited<ReturnType<typeof criarEstado>>;
let app: Awaited<ReturnType<typeof criarApp>>;
const chat = (content:string, opcoes = {}) => app.inject({
  url:rota+'chat',method:'POST',headers,
  payload:{...escopo,local:true,salvarHistorico:true,mensagens:[{role:'user',content}],...opcoes}
});
const conector = {baseUrl:'https://exemplo.test/v1',presetId:'custom',modelo:'auditor',chaveApi:'teste-ficticio',provedor:'openai_compat',mascararPii:true};
beforeAll(async()=>{
  estado = await criarEstado({...cfgTeste(),porta:5178});
  app = await criarApp(estado);
  expect((await app.inject({url:'/api/demonstracao',method:'POST',headers})).statusCode).toBe(200);
});
afterEach(()=>vi.unstubAllGlobals());
afterAll(async()=>{await app?.close();estado?.arm.fechar()});

describe('Copiloto local e provedor simulado',()=>{
  it('mantém históricos separados, impede alteração obsoleta e exclui só a conversa selecionada',async()=>{
    const a = (await chat('Resumo da folha')).json().conversa;
    const b = (await chat('Diagnóstico local')).json().conversa;
    expect(a.id).not.toBe(b.id);
    expect(a.mensagens[1].content).toContain('S-1210');
    const op = {conversaId:a.id,revisao:a.revisao};
    const c = (await chat('Divergências',op)).json().conversa;
    expect(c.mensagens).toHaveLength(4);
    expect((await chat('Resumo da folha',op)).statusCode).toBe(409);
    const url=rota+'conversas/'+a.id;
    for(const query of [{...escopo,empresa:'1:12345678'},{...escopo,competencia:'2026-07'}]){
      expect((await app.inject({url,headers,query})).statusCode).toBe(404);
    }
    expect((await app.inject({url,headers,method:'DELETE',query:{...escopo,revisao:String(c.revisao)}})).statusCode).toBe(200);
    expect((await app.inject({url,headers,query:escopo})).statusCode).toBe(404);
    const lista=(await app.inject({url:rota+'conversas',headers,query:escopo})).json();
    expect(lista.map((x:{id:string})=>x.id)).toEqual([b.id]);
  });
  it('testa o formulário sem salvar e recupera erro 429 temporário',async()=>{
    const mock=vi.fn().mockResolvedValueOnce(new Response('',{status:429,headers:{'retry-after':'0'}}))
      .mockResolvedValueOnce(Response.json({choices:[{message:{content:'OK'}}]}));
    vi.stubGlobal('fetch',mock);
    const resp=await app.inject({url:rota+'testar',method:'POST',headers,payload:conector});
    expect(resp.json().ok).toBe(true);
    expect(mock).toHaveBeenCalledTimes(2);
    expect((await app.inject({url:rota+'config',headers})).json().config.configurado).toBe(false);
  });
  it('mascara a pergunta, executa ferramenta e recusa levar a chave para outro servidor',async()=>{
    expect((await app.inject({url:rota+'config',method:'PUT',headers,payload:conector})).statusCode).toBe(200);
    const mock=vi.fn().mockResolvedValueOnce(Response.json({choices:[{message:{tool_calls:[{id:'abc',type:'function',function:{name:'comparar_competencias',arguments:'{"base":"2026-07"}'}}]}}]}))
      .mockResolvedValueOnce(Response.json({choices:[{message:{content:'Comparativo pronto'}}]}));
    vi.stubGlobal('fetch',mock);
    const t=TRABALHADORES_SINTETICOS[0];
    const resp=await chat('Compare '+t.nome+' CPF '+t.cpf,{local:false});
    expect(resp.json().resposta).toBe('Comparativo pronto');
    const payload=mock.mock.calls[1][1].body;
    expect(payload).not.toContain(t.cpf);
    expect(payload).not.toContain(t.nome);
    expect(payload).toContain('diferenca');
    expect((await app.inject({url:rota+'testar',method:'POST',headers,payload:{...conector,baseUrl:'https://outro.test',chaveApi:'',manterChave:true}})).statusCode).toBe(400);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
