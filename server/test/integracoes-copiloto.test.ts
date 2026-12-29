/**
 * Testes automatizados para as integrações oficiais:
 * - Assinatura XMLDSig RSA-SHA256 (enveloped + C14N) e detecção de adulteração
 * - Builders e parsers SOAP do eSocial (Download Cirúrgico) + fatiamento em janelas de 30 dias
 * - Conector Universal de IA (presets multi-provedor + proteção SSRF/metadados)
 * - Máscara LGPD (mascararPii) preservando valores financeiros/rubricas
 */
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { assinarXmlEsocial, verificarAssinaturaXml } from '../src/integracoes/certificado.js';
import { mascararPii } from '../src/integracoes/copiloto-dp.js';
import {
  ENDPOINTS_ESOCIAL,
  extrairRespostaConsulta,
  extrairXmlsDownload,
  fatiarJanelas30Dias,
  montarEnvelopeSoap,
  montarXmlConsultaEmpregador,
  montarXmlConsultaTabela,
  montarXmlConsultaTrabalhador,
  montarXmlDownloadPorId,
} from '../src/integracoes/esocial-ws.js';
import { PRESETS_IA, testarConexaoIa, validarUrlProvedor } from '../src/integracoes/ia-provedores.js';

describe('Assinatura Digital XMLDSig (eSocial)', () => {
  it('assina e verifica XML de consulta com RSA-SHA256 e rejeita qualquer adulteração', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const xmlOriginal = montarXmlConsultaEmpregador({
      tpInsc: '1',
      nrInsc: '98765432',
      tpEvt: 'S-1299',
      perApur: '2026-08',
    });
    const certFakeB64 = Buffer.from('CERT-TESTE').toString('base64');
    const assinado = assinarXmlEsocial(xmlOriginal, privateKey, certFakeB64);

    expect(assinado).toContain('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">');
    expect(assinado).toContain('http://www.w3.org/2001/04/xmldsig-more#rsa-sha256');
    expect(assinado).toContain('<X509Certificate>');
    expect(verificarAssinaturaXml(assinado, publicKey)).toBe(true);

    // Qualquer adulteração no conteúdo assinado deve invalidar a assinatura
    const adulterado = assinado.replace('2026-08', '2026-09');
    expect(verificarAssinaturaXml(adulterado, publicKey)).toBe(false);
  });
});

describe('Webservices SOAP eSocial (Download Cirúrgico)', () => {
  it('expõe endpoints oficiais de produção e produção restrita', () => {
    expect(ENDPOINTS_ESOCIAL.producao.consultarIdentificadores).toContain('webservices.download.esocial.gov.br/servicos/empregador/dwlcirurgico/');
    expect(ENDPOINTS_ESOCIAL.producao.solicitarDownload).toContain('WsSolicitarDownloadEventos.svc');
    expect(ENDPOINTS_ESOCIAL.restrita.consultarIdentificadores).toContain('producaorestrita.esocial.gov.br');
  });

  it('fatia períodos longos em janelas de até 30 dias e limita dtFim a agora - 65 min', () => {
    const agora = new Date('2026-08-25T15:00:00Z');
    const janelas = fatiarJanelas30Dias('2026-06-01', '2026-08-25', agora);
    expect(janelas.length).toBeGreaterThanOrEqual(3);
    for (const j of janelas) {
      const diffDias = (new Date(`${j.dtFim}Z`).getTime() - new Date(`${j.dtIni}Z`).getTime()) / (24 * 60 * 60 * 1000);
      expect(diffDias).toBeLessThanOrEqual(30.01);
      expect(diffDias).toBeGreaterThan(0);
    }
    const ultimaFim = new Date(`${janelas[janelas.length - 1].dtFim}Z`).getTime();
    expect(ultimaFim).toBeLessThanOrEqual(agora.getTime() - 60 * 60 * 1000);
  });

  it('monta XMLs oficiais de tabela, trabalhador, download e envelope SOAP 1.1', () => {
    const xmlTab = montarXmlConsultaTabela({ tpInsc: '1', nrInsc: '98765432', tpEvt: 'S-1010', dtIni: '2026-08-01T00:00:00', dtFim: '2026-08-20T23:59:59' });
    expect(xmlTab).toContain('<consultaEvtsTabela>');
    expect(xmlTab).toContain('<tpEvt>S-1010</tpEvt>');

    const xmlTrab = montarXmlConsultaTrabalhador({ tpInsc: '1', nrInsc: '98765432', cpfTrab: '12345678901', dtIni: '2026-08-01T00:00:00', dtFim: '2026-08-20T23:59:59' });
    expect(xmlTrab).toContain('<consultaEvtsTrabalhador>');
    expect(xmlTrab).toContain('<cpfTrab>12345678901</cpfTrab>');

    const xmlDl = montarXmlDownloadPorId({ tpInsc: '1', nrInsc: '98765432', ids: ['ID1987654320000002026082012000000001'] });
    expect(xmlDl).toContain('<solicDownloadEvtsPorId>');

    const soap = montarEnvelopeSoap('SolicitarDownloadEventosPorId', 'http://www.esocial.gov.br/servicos/empregador/download/solicitacao/v1_0_0', 'solicitacao', xmlDl);
    expect(soap).toContain('schemas.xmlsoap.org/soap/envelope/');
    expect(soap).toContain('<v1:SolicitarDownloadEventosPorId>');
  });

  it('extrai identificadores da resposta SOAP de consulta e XMLs da resposta de download', () => {
    const respConsulta = `
      <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
        <s:Body>
          <ConsultarIdentificadoresEventosEmpregadorResponse>
            <ConsultarIdentificadoresEventosEmpregadorResult>
              <eSocial xmlns="http://www.esocial.gov.br/schema/consulta/identificadores-eventos/retorno/v1_0_0">
                <retornoConsultaIdentificadoresEvts>
                  <status><cdResposta>201</cdResposta><descResposta>Sucesso.</descResposta></status>
                  <retornoIdentificadoresEvts>
                    <qtdeTotEvtsConsulta>2</qtdeTotEvtsConsulta>
                    <identificadoresEvts>
                      <identificadorEvt><id>ID1987654320000002026082012000000001</id><nrRec>1.1.0000000000000000001</nrRec></identificadorEvt>
                      <identificadorEvt><id>ID1987654320000002026082012000000002</id><nrRec>1.1.0000000000000000002</nrRec></identificadorEvt>
                    </identificadoresEvts>
                  </retornoIdentificadoresEvts>
                </retornoConsultaIdentificadoresEvts>
              </eSocial>
            </ConsultarIdentificadoresEventosEmpregadorResult>
          </ConsultarIdentificadoresEventosEmpregadorResponse>
        </s:Body>
      </s:Envelope>`;
    const parsed = extrairRespostaConsulta(respConsulta);
    expect(parsed.cdResposta).toBe('201');
    expect(parsed.qtdeTotal).toBe(2);
    expect(parsed.itens.length).toBe(2);
    expect(parsed.itens[0].id).toBe('ID1987654320000002026082012000000001');

    const respDl = `
      <s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
        <s:Body>
          <SolicitarDownloadEventosPorIdResponse>
            <SolicitarDownloadEventosPorIdResult>
              <eSocial xmlns="http://www.esocial.gov.br/schema/download/solicitacao/retorno/v1_0_0">
                <retornoSolicDownloadEvts>
                  <status><cdResposta>201</cdResposta><descResposta>Sucesso.</descResposta></status>
                  <retornoEventos>
                    <evento Id="ID1987654320000002026082012000000001">
                      <eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtInfoEmpregador/v_S_01_03_00"><evtInfoEmpregador Id="ID1987654320000002026082012000000001"/></eSocial>
                      <recibo><eSocial><retornoEvento><recibo><nrRecibo>1.1.0000000000000000001</nrRecibo></recibo></retornoEvento></eSocial></recibo>
                    </evento>
                  </retornoEventos>
                </retornoSolicDownloadEvts>
              </eSocial>
            </SolicitarDownloadEventosPorIdResult>
          </SolicitarDownloadEventosPorIdResponse>
        </s:Body>
      </s:Envelope>`;
    const dl = extrairXmlsDownload(respDl);
    expect(dl.cdResposta).toBe('201');
    expect(dl.arquivos.length).toBe(1);
    expect(dl.arquivos[0].xml).toContain('evtInfoEmpregador');
  });
});

describe('Conector Universal de IA & Máscara LGPD', () => {
  it('inclui presets para Gemini, OpenAI, Claude, DeepSeek, Groq, OpenRouter, LM Studio, Ollama e Custom', () => {
    const ids = PRESETS_IA.map((p) => p.id);
    for (const esperado of ['gemini', 'openai', 'anthropic', 'deepseek', 'groq', 'openrouter', 'lmstudio', 'ollama', 'custom']) {
      expect(ids).toContain(esperado);
    }
    expect(PRESETS_IA.find((p) => p.id === 'lmstudio')?.local).toBe(true);
    expect(PRESETS_IA.find((p) => p.id === 'ollama')?.local).toBe(true);
  });

  it('bloqueia URLs perigosas (metadados cloud, credenciais embutidas e protocolos inválidos)', () => {
    expect(() => validarUrlProvedor('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validarUrlProvedor('http://metadata.google.internal/computeMetadata')).toThrow();
    expect(() => validarUrlProvedor('https://user:pass@api.openai.com/v1')).toThrow();
    expect(() => validarUrlProvedor('file:///etc/passwd')).toThrow();
    expect(validarUrlProvedor('http://127.0.0.1:1234/v1')).toBe('http://127.0.0.1:1234/v1');
    expect(validarUrlProvedor('https://generativelanguage.googleapis.com/v1beta')).toBe('https://generativelanguage.googleapis.com/v1beta');
  });

  it('mascara CPFs e nomes de trabalhadores mantendo valores monetários e códigos intactos', () => {
    const entrada = {
      trabalhadores: [
        { cpf: '12345678901', nome: 'Ana Maria Silva', salario: 4500.5, codRubr: '1000' },
        { cpf: '987.654.321-00', nome: 'Carlos Eduardo Souza', salario: 3200, codRubr: '1000' },
      ],
      observacao: 'Divergência para Ana Maria Silva (CPF 123.456.789-01) no valor de R$ 10,00',
    };
    const mascarado = mascararPii(entrada) as typeof entrada;
    const texto = JSON.stringify(mascarado);
    expect(texto).not.toContain('12345678901');
    expect(texto).not.toContain('123.456.789-01');
    expect(texto).not.toContain('987.654.321-00');
    expect(texto).not.toContain('Ana Maria Silva');
    expect(texto).not.toContain('Carlos Eduardo Souza');
    expect(texto).toContain('Trabalhador #1');
    expect(texto).toContain('4500.5');
    expect(texto).toContain('10,00');
  });

  it('reenvia automaticamente sem temperature quando o modelo retorna 400 deprecated (ex.: Anthropic/OpenAI reasoning)', async () => {
    const fetchOrig = globalThis.fetch;
    const payloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      payloads.push(body);
      if ('temperature' in body) {
        return new Response(
          JSON.stringify({ error: { message: '`temperature` is deprecated for this model.' } }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const res = await testarConexaoIa({
        presetId: 'anthropic',
        provedor: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        modelo: 'claude-opus-4-7',
        chaveApi: 'sk-ant-teste-123456',
        mascararPii: true,
        temperatura: 0.2,
        maxTokens: 256,
        atualizadoEm: '2026-12-29T00:00:00Z',
      });
      expect(res.ok).toBe(true);
      expect(res.resposta).toBe('OK');
      expect(payloads.length).toBe(2);
      expect('temperature' in payloads[0]).toBe(true);
      expect('temperature' in payloads[1]).toBe(false);
    } finally {
      globalThis.fetch = fetchOrig;
    }
  });
});
