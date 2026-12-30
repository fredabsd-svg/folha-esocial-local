import { AvisoPortal, portalOficial, type PedidoWeb } from './regras.js';
import { botao, selecionar, type Sessao } from './sessao.js';

// Apenas a tela de seleção já autenticada, uma vez por janela. Se faltar
// algum rótulo ou o documento completo, o usuário pode escolher manualmente.
export async function escolherPerfil(s: Sessao) {
  const p = s.pagina;
  const pedido: PedidoWeb = s.pedido;
  if (!portalOficial(p.url()) || !pedido.perfil || pedido.documento.length === 8) return;
  const pj = pedido.empresa.startsWith('1:');
  const opcao = pedido.perfil.startsWith('Procurador')
    ? pj
      ? /^Procurador de Pessoa Jurídica\s*[-–]\s*CNPJ$/i
      : /^Procurador de Pessoa Física\s*[-–]\s*CPF$/i
    : pedido.perfil.startsWith('Responsável') && pj
      ? /^Responsável Legal do CNPJ perante a RFB$/i
      : pedido.perfil.startsWith('Titular')
        ? /^Acessar o meu eSocial \(Titular\)$/i
        : null;
  if (
    !opcao ||
    !(await p
      .getByText(/Selecione (?:o )?seu perfil/i)
      .first()
      .isVisible())
  )
    return;
  if ((await p.locator('select:visible option').filter({ hasText: opcao }).count()) !== 1) return;
  const { campo, valor } = await selecionar(s, opcao);
  if (!pedido.perfil.startsWith('Titular')) {
    const doc = p.locator(
      pj
        ? 'input[id*="cnpj" i]:visible, input[name*="cnpj" i]:visible'
        : 'input[id*="cpf" i]:visible, input[name*="cpf" i]:visible',
    );
    await doc.waitFor({ state: 'visible', timeout: 2500 });
    if (!portalOficial(p.url()) || !['text', 'tel', 'number'].includes((await doc.getAttribute('type')) || 'text')) return;
    await doc.fill('');
    await doc.pressSequentially(pedido.documento);
    if ((await doc.inputValue()).replace(/[.\/-]/g, '') !== pedido.documento) return;
  }
  const geral = botao(p, /^(?:Web )?Geral$/i);
  const continuar = botao(p, /^Continuar$/i);
  const acao = (await geral.isVisible()) ? geral : continuar;
  if (
    portalOficial(p.url()) &&
    (await campo.inputValue()) === valor &&
    (await acao.count()) === 1 &&
    (await acao.isEnabled())
  )
    await acao.click();
  else if ((await acao.count()) > 1) throw new AvisoPortal('Mais de um botão para continuar. Escolha manualmente.');
}
