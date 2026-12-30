/**
 * Extração de Certificado Digital A1 (PFX/P12) e Assinatura XMLDSig (eSocial).
 *
 * - Windows: extração 100% em memória via PowerShell (.NET Framework 4.8+ / .NET)
 *   passando JSON por stdin (zero arquivo temporário, zero command injection).
 *   Usa RSAParameters -> JWK -> node:crypto PKCS#8 PEM para compatibilidade total
 *   com Windows PowerShell 5.1 (.NET 4.8) e .NET moderno.
 * - Linux/macOS: fallback via `openssl pkcs12` com stdin + variável de ambiente.
 * - Assinatura XMLDSig Enveloped Signature com C14N 1.0 inclusiva e RSA-SHA256
 *   conforme padrão oficial do eSocial.
 */
import { execFile } from 'node:child_process';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  timingSafeEqual,
  X509Certificate,
} from 'node:crypto';
import path from 'node:path';
import { createSecureContext } from 'node:tls';
import { SaxesParser, type SaxesTagNS } from 'saxes';

export interface InfoCertificadoExtraido {
  titular: string;
  documento?: string;
  emissor: string;
  validoDe: string;
  validoAte: string;
  serial: string;
  certDerBase64: string;
  chavePrivadaPem: string;
}

const XMLDSIG_NS = 'http://www.w3.org/2000/09/xmldsig#';
const C14N_ALG = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const RSA_SHA256_ALG = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';
const ENVELOPED_ALG = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const SHA256_ALG = 'http://www.w3.org/2001/04/xmlenc#sha256';

const POWERSHELL_WIN = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

const PS_EXTRAIR_PFX = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$raw = [Console]::In.ReadToEnd()
$inp = ConvertFrom-Json $raw
$bytes = [Convert]::FromBase64String([string]$inp.pfxBase64)
$pass = [string]$inp.passphrase
$flagsEphemeral = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable -bor [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
$flagsUser = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable -bor [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet

function ExportarChave($cert) {
  $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
  if ($null -eq $rsa) { throw 'Certificado não possui chave privada RSA.' }
  try {
    if ($rsa -is [System.Security.Cryptography.RSACng]) {
      try {
        $prop = [System.Security.Cryptography.CngProperty]::new(
          'Export Policy',
          [BitConverter]::GetBytes([int][System.Security.Cryptography.CngExportPolicies]::AllowPlaintextExport),
          [System.Security.Cryptography.CngPropertyOptions]::None
        )
        $rsa.Key.SetProperty($prop)
      } catch { }
    }
    try {
      $p = $rsa.ExportParameters($true)
      return @{
        tipo = 'jwk'
        n = [Convert]::ToBase64String($p.Modulus)
        e = [Convert]::ToBase64String($p.Exponent)
        d = [Convert]::ToBase64String($p.D)
        p = [Convert]::ToBase64String($p.P)
        q = [Convert]::ToBase64String($p.Q)
        dp = [Convert]::ToBase64String($p.DP)
        dq = [Convert]::ToBase64String($p.DQ)
        qi = [Convert]::ToBase64String($p.InverseQ)
      }
    } catch {
      if ($null -ne $rsa.PSObject.Methods['ExportPkcs8PrivateKey']) {
        $pk8 = $rsa.ExportPkcs8PrivateKey()
        return @{ tipo = 'pkcs8'; pkcs8Base64 = [Convert]::ToBase64String($pk8) }
      }
      throw
    }
  } finally {
    $rsa.Dispose()
  }
}

$cert = $null
$chave = $null
try {
  try {
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes, $pass, $flagsEphemeral)
    if (-not $cert.HasPrivateKey) { throw 'Certificado PFX não contém chave privada.' }
    $chave = ExportarChave $cert
  } catch {
    if ($null -ne $cert) { $cert.Dispose(); $cert = $null }
    $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes, $pass, $flagsUser)
    if (-not $cert.HasPrivateKey) { throw 'Certificado PFX não contém chave privada.' }
    $chave = ExportarChave $cert
  }

  $sanExt = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | Select-Object -First 1
  $sanBase64 = if ($null -ne $sanExt) { [Convert]::ToBase64String($sanExt.RawData) } else { $null }

  $out = [ordered]@{
    subject = $cert.Subject
    issuer = $cert.Issuer
    validoDe = $cert.NotBefore.ToUniversalTime().ToString('o')
    validoAte = $cert.NotAfter.ToUniversalTime().ToString('o')
    serial = $cert.SerialNumber
    certDerBase64 = [Convert]::ToBase64String($cert.RawData)
    sanBase64 = $sanBase64
    chave = $chave
  }
  [Console]::Out.Write(($out | ConvertTo-Json -Compress -Depth 5))
} finally {
  if ($null -ne $cert) { $cert.Dispose() }
}
`.trim();

interface SaidaPsPfx {
  subject: string;
  issuer: string;
  validoDe: string;
  validoAte: string;
  serial: string;
  certDerBase64: string;
  sanBase64?: string | null;
  chave:
    | {
        tipo: 'jwk';
        n: string;
        e: string;
        d: string;
        p: string;
        q: string;
        dp: string;
        dq: string;
        qi: string;
      }
    | {
        tipo: 'pkcs8';
        pkcs8Base64: string;
      };
}

function executarProcesso(
  comando: string,
  args: string[],
  opts: { stdin?: Buffer | string; env?: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      comando,
      args,
      {
        windowsHide: true,
        timeout: opts.timeout ?? 20_000,
        maxBuffer: opts.maxBuffer ?? 4 * 1024 * 1024,
        env: opts.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detalhe = (stderr || err.message || '').trim();
          reject(new Error(detalhe || 'Falha ao executar processo de extração do certificado.'));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
    if (opts.stdin !== undefined) {
      child.stdin?.end(opts.stdin);
    }
  });
}

function base64ParaBase64Url(b64: string): string {
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function extrairCampoDn(dn: string, campo: string): string | undefined {
  // Suporta formatos comma-separated ("CN=Foo, O=Bar") e newline-separated (Node X509Certificate)
  const re = new RegExp(`(?:^|[,\\n])\\s*${campo}\\s*=\\s*("([^"]+)"|[^,\\n]+)`, 'i');
  const m = re.exec(dn);
  if (!m) return undefined;
  return (m[2] ?? m[1]).trim();
}

function extrairDocumentoDeSanBytes(buf: Buffer): string | undefined {
  // OID ICP-Brasil 2.16.76.1.3.3 = CNPJ (14 dígitos) -> DER: 06 05 60 4c 01 03 03
  // OID ICP-Brasil 2.16.76.1.3.1 = PF (ddmmyyyy + 11 dígitos CPF) -> DER: 06 05 60 4c 01 03 01
  // OID ICP-Brasil 2.16.76.1.3.4 = Responsável PJ (ddmmyyyy + 11 dígitos CPF) -> DER: 06 05 60 4c 01 03 04
  const lerValorAposOid = (oidBytes: Buffer): string | undefined => {
    const idx = buf.indexOf(oidBytes);
    if (idx < 0) return undefined;
    let pos = idx + oidBytes.length;
    // Percorre possíveis wrappers [0] (0xa0) até encontrar string ASN.1 (0x04, 0x0c, 0x13, 0x16)
    for (let passo = 0; passo < 3 && pos + 2 <= buf.length; passo++) {
      const tag = buf[pos++];
      let len = buf[pos++];
      if (len & 0x80) {
        const nBytes = len & 0x7f;
        if (nBytes === 0 || nBytes > 4 || pos + nBytes > buf.length) return undefined;
        len = 0;
        for (let i = 0; i < nBytes; i++) len = (len << 8) | buf[pos++];
      }
      if (tag === 0xa0) continue; // explicit context tag [0]
      if (tag === 0x04 || tag === 0x0c || tag === 0x13 || tag === 0x16) {
        if (pos + len > buf.length) return undefined;
        return buf.subarray(pos, pos + len).toString('utf8').trim();
      }
      return undefined;
    }
    return undefined;
  };

  const cnpjRaw = lerValorAposOid(Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x03]));
  if (cnpjRaw) {
    const digitos = cnpjRaw.replace(/\D/g, '');
    if (digitos.length === 14) return digitos;
  }

  for (const oid of [
    Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01]),
    Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x04]),
  ]) {
    const pfRaw = lerValorAposOid(oid);
    if (pfRaw && pfRaw.length >= 19) {
      const cpf = pfRaw.slice(8, 19).replace(/\D/g, '');
      if (cpf.length === 11) return cpf;
    }
  }
  return undefined;
}

function extrairDocumentoCertificado(subject: string, certDer: Buffer, sanBase64?: string | null): string | undefined {
  const cn = extrairCampoDn(subject, 'CN');
  if (cn) {
    const mCnpj = /:(\d{14})(?:\D|$)/.exec(cn);
    if (mCnpj) return mCnpj[1];
    const mCpf = /:(\d{11})(?:\D|$)/.exec(cn);
    if (mCpf) return mCpf[1];
  }

  if (sanBase64) {
    const docSan = extrairDocumentoDeSanBytes(Buffer.from(sanBase64, 'base64'));
    if (docSan) return docSan;
  }

  // Também pesquisa nos bytes brutos do DER do certificado (cobre Linux/macOS sem sanBase64)
  const docDer = extrairDocumentoDeSanBytes(certDer);
  if (docDer) return docDer;

  const serialNum = extrairCampoDn(subject, 'SERIALNUMBER');
  if (serialNum) {
    const dig = serialNum.replace(/\D/g, '');
    if (dig.length === 14 || dig.length === 11) return dig;
  }
  return undefined;
}

function limparTitular(subject: string): string {
  const cn = extrairCampoDn(subject, 'CN');
  if (!cn) return subject.trim();
  // Remove sufixo ":12345678000199" do CN para exibição limpa
  return cn.replace(/:(\d{11}|\d{14})$/, '').trim() || cn;
}

function limparEmissor(issuer: string): string {
  return extrairCampoDn(issuer, 'CN') ?? extrairCampoDn(issuer, 'O') ?? issuer.trim();
}

/** Traduz o erro do PowerShell/OpenSSL sem repassar a saída bruta para a tela. */
function erroAberturaPfx(saida: string): Error {
  if (/mac verify|invalid password|password is not correct|senha[^\n]{0,40}(n[aã]o est[aá] correta|incorreta)|senha de rede/i.test(saida)) {
    return new Error('Senha do certificado digital A1 incorreta.');
  }
  if (/asn1|wrong tag|not enough data|too long|header|cannot find the requested object|objeto solicitado|bad data|dados incorretos/i.test(saida)) {
    return new Error('O arquivo não é um certificado A1 (.pfx/.p12) válido ou está corrompido.');
  }
  if (/sem chave privada|n[aã]o cont[eé]m chave|n[aã]o possui chave/i.test(saida)) {
    return new Error('O arquivo não contém a chave privada. Exporte o certificado A1 com a chave.');
  }
  return new Error('Não foi possível abrir o certificado A1. Confira o arquivo .pfx/.p12 e a senha.');
}

async function extrairPfxWindows(pfxBuffer: Buffer, passphrase: string): Promise<InfoCertificadoExtraido> {
  const payload = JSON.stringify({
    pfxBase64: pfxBuffer.toString('base64'),
    passphrase,
  });

  let stdout: string;
  try {
    const res = await executarProcesso(
      POWERSHELL_WIN,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_EXTRAIR_PFX],
      { stdin: payload, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );
    stdout = res.stdout.trim();
  } catch (e) {
    throw erroAberturaPfx((e as Error).message || '');
  }

  let dados: SaidaPsPfx;
  try {
    dados = JSON.parse(stdout) as SaidaPsPfx;
  } catch {
    throw new Error('Falha ao interpretar os dados extraídos do certificado PFX.');
  }

  let chavePrivadaPem: string;
  if (dados.chave.tipo === 'jwk') {
    const jwk = {
      kty: 'RSA',
      n: base64ParaBase64Url(dados.chave.n),
      e: base64ParaBase64Url(dados.chave.e),
      d: base64ParaBase64Url(dados.chave.d),
      p: base64ParaBase64Url(dados.chave.p),
      q: base64ParaBase64Url(dados.chave.q),
      dp: base64ParaBase64Url(dados.chave.dp),
      dq: base64ParaBase64Url(dados.chave.dq),
      qi: base64ParaBase64Url(dados.chave.qi),
    };
    const keyObj = createPrivateKey({ key: jwk, format: 'jwk' });
    chavePrivadaPem = keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();
  } else {
    const keyObj = createPrivateKey({
      key: Buffer.from(dados.chave.pkcs8Base64, 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
    chavePrivadaPem = keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();
  }

  const certDer = Buffer.from(dados.certDerBase64, 'base64');
  const documento = extrairDocumentoCertificado(dados.subject, certDer, dados.sanBase64);

  return {
    titular: limparTitular(dados.subject),
    ...(documento ? { documento } : {}),
    emissor: limparEmissor(dados.issuer),
    validoDe: new Date(dados.validoDe).toISOString(),
    validoAte: new Date(dados.validoAte).toISOString(),
    serial: dados.serial.toUpperCase(),
    certDerBase64: dados.certDerBase64,
    chavePrivadaPem,
  };
}

async function executarOpensslPkcs12(
  pfxBuffer: Buffer,
  passphrase: string,
  extraArgs: string[],
): Promise<string> {
  const env = { ...process.env, FOLHA_PFX_PASS: passphrase };
  const baseArgs = ['pkcs12', ...extraArgs, '-passin', 'env:FOLHA_PFX_PASS'];
  try {
    const { stdout } = await executarProcesso('openssl', baseArgs, { stdin: pfxBuffer, env, timeout: 20_000 });
    return stdout;
  } catch (primeiroErro) {
    // OpenSSL 3 exige `-legacy` para PFXs antigos cifrados com RC2/3DES (muito comuns na ICP-Brasil)
    try {
      const { stdout } = await executarProcesso('openssl', [...baseArgs, '-legacy'], {
        stdin: pfxBuffer,
        env,
        timeout: 20_000,
      });
      return stdout;
    } catch {
      throw erroAberturaPfx((primeiroErro as Error).message || '');
    }
  }
}

async function extrairPfxOpenssl(pfxBuffer: Buffer, passphrase: string): Promise<InfoCertificadoExtraido> {
  const certPemRaw = await executarOpensslPkcs12(pfxBuffer, passphrase, ['-nokeys', '-clcerts']);
  const keyPemRaw = await executarOpensslPkcs12(pfxBuffer, passphrase, ['-nocerts', '-nodes']);

  const mCert = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(certPemRaw);
  const mKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/.exec(keyPemRaw);
  if (!mCert) throw new Error('Certificado do titular não encontrado no arquivo PFX.');
  if (!mKey) throw new Error('Chave privada não encontrada no arquivo PFX.');

  const x509 = new X509Certificate(mCert[0]);
  const keyObj = createPrivateKey(mKey[0]);
  const chavePrivadaPem = keyObj.export({ type: 'pkcs8', format: 'pem' }).toString();

  const certDer = x509.raw;
  const certDerBase64 = certDer.toString('base64');
  const documento = extrairDocumentoCertificado(x509.subject, certDer);

  return {
    titular: limparTitular(x509.subject),
    ...(documento ? { documento } : {}),
    emissor: limparEmissor(x509.issuer),
    validoDe: new Date(x509.validFrom).toISOString(),
    validoAte: new Date(x509.validTo).toISOString(),
    serial: x509.serialNumber.toUpperCase(),
    certDerBase64,
    chavePrivadaPem,
  };
}

/**
 * Extrai metadados, certificado DER (Base64) e chave privada PKCS#8 PEM de um
 * arquivo PFX/P12 em memória, sem gravar arquivos temporários em disco.
 */
export async function extrairCertificadoPfx(
  pfxBuffer: Buffer,
  passphrase: string,
): Promise<InfoCertificadoExtraido> {
  if (!Buffer.isBuffer(pfxBuffer) || pfxBuffer.length === 0) {
    throw new Error('Arquivo PFX vazio ou inválido.');
  }
  if (process.platform === 'win32') {
    return extrairPfxWindows(pfxBuffer, passphrase);
  }
  return extrairPfxOpenssl(pfxBuffer, passphrase);
}

/**
 * Credenciais para a conexão mTLS. O Node (OpenSSL 3) não abre PFX antigo cifrado
 * com RC2, ainda comum na ICP-Brasil; nesse caso usa o certificado e a chave extraídos.
 */
export async function credenciaisTls(
  pfxBuffer: Buffer,
  passphrase: string,
): Promise<{ pfx: Buffer; passphrase: string } | { key: string; cert: string }> {
  const direto = { pfx: pfxBuffer, passphrase };
  try {
    createSecureContext(direto);
    return direto;
  } catch {
    const info = await extrairCertificadoPfx(pfxBuffer, passphrase);
    const linhas = info.certDerBase64.replace(/(.{64})/g, '$1\n').trimEnd();
    return { key: info.chavePrivadaPem, cert: `-----BEGIN CERTIFICATE-----\n${linhas}\n-----END CERTIFICATE-----\n` };
  }
}

// ---------------------------------------------------------------------------
// Canonicalização XML 1.0 (C14N inclusiva) e XMLDSig Enveloped Signature
// ---------------------------------------------------------------------------

function escaparTextoC14n(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r/g, '&#xD;');
}

function escaparAtributoC14n(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

interface FrameC14n {
  tag: string;
  namespaces: Map<string, string>;
}

/**
 * Canonicalização determinística compatível com W3C Canonical XML 1.0
 * (http://www.w3.org/TR/2001/REC-xml-c14n-20010315):
 * - Remove declaração `<?xml ...?>` e comentários
 * - Normaliza CRLF/CR → LF
 * - Expande elementos vazios (`<a/>` → `<a></a>`)
 * - Ordena declarações de namespace antes dos atributos, ambos lexicograficamente
 * - Opcionalmente ignora elementos `<Signature>` (transform enveloped-signature)
 */
function canonicalizarXml(
  xml: string,
  opcoes: { removerSignature?: boolean; nsPadraoHerdado?: string } = {},
): string {
  const normalizado = xml
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/^\s*<\?xml[\s\S]*?\?>\s*/i, '')
    .trim();

  if (!normalizado) {
    throw new Error('XML vazio para canonicalização.');
  }

  const parser = new SaxesParser({ xmlns: true });
  const partes: string[] = [];
  const pilha: FrameC14n[] = [];
  let profundidadeIgnorada = 0;
  let erro: Error | null = null;

  parser.on('opentag', (tag: SaxesTagNS) => {
    if (erro) return;
    if (profundidadeIgnorada > 0) {
      profundidadeIgnorada++;
      return;
    }
    if (opcoes.removerSignature && tag.local === 'Signature' && (!tag.uri || tag.uri === XMLDSIG_NS)) {
      profundidadeIgnorada = 1;
      return;
    }

    const nsPai = pilha.length > 0 ? pilha[pilha.length - 1].namespaces : new Map<string, string>();
    const nsAtual = new Map<string, string>(nsPai);

    const declsNs: Array<[string, string]> = [];
    const atributos: Array<{ ns: string; local: string; name: string; value: string }> = [];

    for (const chave of Object.keys(tag.attributes)) {
      const at = tag.attributes[chave];
      if (at.name === 'xmlns') {
        if ((nsPai.get('') ?? '') !== at.value) {
          declsNs.push(['', at.value]);
          nsAtual.set('', at.value);
        }
      } else if (at.prefix === 'xmlns') {
        if (nsPai.get(at.local) !== at.value) {
          declsNs.push([at.local, at.value]);
          nsAtual.set(at.local, at.value);
        }
      } else {
        atributos.push({
          ns: at.uri || '',
          local: at.local,
          name: at.name,
          value: at.value,
        });
      }
    }

    // Se for o elemento raiz e houver namespace herdado explícito (ex.: <SignedInfo>) ainda não declarado
    if (pilha.length === 0 && opcoes.nsPadraoHerdado && !nsAtual.has('')) {
      declsNs.push(['', opcoes.nsPadraoHerdado]);
      nsAtual.set('', opcoes.nsPadraoHerdado);
    }

    declsNs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    atributos.sort((a, b) => {
      if (a.ns !== b.ns) return a.ns < b.ns ? -1 : 1;
      return a.local < b.local ? -1 : a.local > b.local ? 1 : 0;
    });

    let abertura = `<${tag.name}`;
    for (const [pref, uri] of declsNs) {
      const nomeAttr = pref ? `xmlns:${pref}` : 'xmlns';
      abertura += ` ${nomeAttr}="${escaparAtributoC14n(uri)}"`;
    }
    for (const at of atributos) {
      abertura += ` ${at.name}="${escaparAtributoC14n(at.value)}"`;
    }
    abertura += '>';
    partes.push(abertura);
    pilha.push({ tag: tag.name, namespaces: nsAtual });
  });

  const anexarTexto = (t: string) => {
    if (erro || profundidadeIgnorada > 0 || pilha.length === 0) return;
    partes.push(escaparTextoC14n(t));
  };

  parser.on('text', anexarTexto);
  parser.on('cdata', anexarTexto);

  parser.on('closetag', () => {
    if (erro) return;
    if (profundidadeIgnorada > 0) {
      profundidadeIgnorada--;
      return;
    }
    const topo = pilha.pop();
    if (topo) partes.push(`</${topo.tag}>`);
  });

  parser.on('error', (e: Error) => {
    if (!erro) erro = new Error(`XML inválido para assinatura: ${e.message}`);
  });

  try {
    parser.write(normalizado).close();
  } catch (e) {
    if (!erro) erro = new Error(`XML inválido para assinatura: ${(e as Error).message}`);
  }

  if (erro) throw erro;
  return partes.join('');
}

function normalizarCertDerBase64(certDerBase64: string): string {
  return certDerBase64
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s+/g, '');
}

/**
 * Assina um XML do eSocial no padrão XMLDSig Enveloped Signature (RSA-SHA256 + C14N 1.0).
 * Insere `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">...</Signature>`
 * imediatamente antes da tag de fechamento `</eSocial>`.
 */
export function assinarXmlEsocial(
  xmlSemAssinatura: string,
  chavePrivadaPem: string,
  certDerBase64: string,
): string {
  const xmlCanonico = canonicalizarXml(xmlSemAssinatura, { removerSignature: true });
  const digestValue = createHash('sha256').update(xmlCanonico, 'utf8').digest('base64');

  const signedInfoCanonico =
    `<SignedInfo xmlns="${XMLDSIG_NS}">` +
    `<CanonicalizationMethod Algorithm="${C14N_ALG}"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="${RSA_SHA256_ALG}"></SignatureMethod>` +
    `<Reference URI="">` +
    `<Transforms>` +
    `<Transform Algorithm="${ENVELOPED_ALG}"></Transform>` +
    `<Transform Algorithm="${C14N_ALG}"></Transform>` +
    `</Transforms>` +
    `<DigestMethod Algorithm="${SHA256_ALG}"></DigestMethod>` +
    `<DigestValue>${digestValue}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>`;

  const signer = createSign('RSA-SHA256');
  signer.update(signedInfoCanonico, 'utf8');
  const signatureValue = signer.sign(chavePrivadaPem, 'base64');
  const certLimpo = normalizarCertDerBase64(certDerBase64);

  const blocoSignature =
    `<Signature xmlns="${XMLDSIG_NS}">` +
    signedInfoCanonico +
    `<SignatureValue>${signatureValue}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${certLimpo}</X509Certificate></X509Data></KeyInfo>` +
    `</Signature>`;

  const posFechamentoEsocial = xmlCanonico.lastIndexOf('</eSocial>');
  if (posFechamentoEsocial >= 0) {
    return (
      xmlCanonico.slice(0, posFechamentoEsocial) +
      blocoSignature +
      xmlCanonico.slice(posFechamentoEsocial)
    );
  }

  // Fallback para outros elementos raiz (ex.: testes genéricos)
  const posUltimoFechamento = xmlCanonico.lastIndexOf('</');
  if (posUltimoFechamento < 0) {
    throw new Error('XML sem tag de fechamento raiz para inserir assinatura.');
  }
  return (
    xmlCanonico.slice(0, posUltimoFechamento) +
    blocoSignature +
    xmlCanonico.slice(posUltimoFechamento)
  );
}

function normalizarChavePublica(chavePublicaOuCertPem: string) {
  const limpa = chavePublicaOuCertPem.trim();
  if (limpa.includes('-----BEGIN CERTIFICATE-----')) {
    return new X509Certificate(limpa).publicKey;
  }
  if (limpa.includes('-----BEGIN ')) {
    return createPublicKey(limpa);
  }
  // Aceita DER Base64 bruto do certificado por conveniência
  const pem = `-----BEGIN CERTIFICATE-----\n${limpa.replace(/\s+/g, '').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----`;
  return new X509Certificate(pem).publicKey;
}

/**
 * Verifica a assinatura XMLDSig (DigestValue SHA-256 + RSA-SHA256 sobre SignedInfo)
 * de um XML assinado do eSocial.
 */
export function verificarAssinaturaXml(xmlAssinado: string, chavePublicaOuCertPem: string): boolean {
  try {
    const mSig = /<Signature\b[^>]*>[\s\S]*?<\/Signature>/.exec(xmlAssinado);
    if (!mSig) return false;

    const blocoSig = mSig[0];
    const mSignedInfo = /<SignedInfo\b[^>]*>[\s\S]*?<\/SignedInfo>/.exec(blocoSig);
    const mDigest = /<DigestValue\b[^>]*>([\s\S]*?)<\/DigestValue>/.exec(blocoSig);
    const mSigVal = /<SignatureValue\b[^>]*>([\s\S]*?)<\/SignatureValue>/.exec(blocoSig);
    if (!mSignedInfo || !mDigest || !mSigVal) return false;

    const digestDeclarado = mDigest[1].replace(/\s+/g, '');
    const sigValue = mSigVal[1].replace(/\s+/g, '');

    // 1. Verifica o digest SHA-256 do documento sem <Signature>
    const xmlSemAssinaturaCanonico = canonicalizarXml(xmlAssinado, { removerSignature: true });
    const digestCalculado = createHash('sha256').update(xmlSemAssinaturaCanonico, 'utf8').digest('base64');

    const bufDecl = Buffer.from(digestDeclarado, 'base64');
    const bufCalc = Buffer.from(digestCalculado, 'base64');
    if (bufDecl.length === 0 || bufDecl.length !== bufCalc.length || !timingSafeEqual(bufDecl, bufCalc)) {
      return false;
    }

    // 2. Verifica a assinatura RSA-SHA256 sobre o <SignedInfo> canonicalizado
    const signedInfoCanonico = canonicalizarXml(mSignedInfo[0], { nsPadraoHerdado: XMLDSIG_NS });
    const chavePublica = normalizarChavePublica(chavePublicaOuCertPem);
    const verifier = createVerify('RSA-SHA256');
    verifier.update(signedInfoCanonico, 'utf8');
    return verifier.verify(chavePublica, sigValue, 'base64');
  } catch {
    return false;
  }
}
