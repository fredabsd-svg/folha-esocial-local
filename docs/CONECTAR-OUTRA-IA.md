# Consultar a folha por outra IA (MCP)

O MCP é um padrão que permite a um programa de IA consultar outro sistema. Com ele, o Claude para computador ou outro programa compatível lê os dados do Folha eSocial deste computador. **É somente leitura.**

## Como conectar o Claude

1. Abra o Folha eSocial (`iniciar.bat`) e vá em **Copiloto → Outra IA**. Marque **Permitir que outra IA consulte**.
2. Feche o Claude por completo (ícone perto do relógio, opção Sair).
3. Na pasta do sistema, dê dois cliques em **`conectar-claude.bat`**.
4. Abra o Claude e pergunte: "Quais empresas há no Folha eSocial?".

Para desconectar, execute `conectar-claude.bat --remover`, ou apenas desligue a opção na tela.

## Outros programas

Programas que aceitam servidor MCP local (transporte `stdio`) usam a configuração mostrada em **Copiloto → Outra IA → Copiar configuração**. No Gemini CLI, ela vai no arquivo `%USERPROFILE%\.gemini\settings.json`. O site do ChatGPT só aceita servidores publicados na internet, e este sistema não deve ser publicado.

## O que a outra IA pode e não pode fazer

| Pode consultar | Não pode |
|---|---|
| Empresas, folha do mês, demonstrativo, trabalhador, rubricas | Alterar, incluir ou apagar dados |
| Pendências, divergências, anomalias, movimentação | Importar XML ou exportar arquivos |
| Guias, prova real, radar, envios já importados | Entrar no eSocial ou transmitir eventos |
| Base de conhecimento do eSocial e rejeições | Mudar configurações, chaves ou certificado |

A lista é fechada (`CONSULTAS_PERMITIDAS`, em `server/src/integracoes/mcp.ts`). Um teste automatizado confere que nenhuma consulta altera os dados. O sistema só registra o último acesso, o número de consultas e a ordem dos apelidos.

## Privacidade

- Vem **desligado**. Desligar interrompe o acesso na hora.
- Com a proteção ligada (padrão), nomes, CPFs, matrículas e CNPJ viram apelidos, como "Trabalhador #1". O apelido continua sendo da mesma pessoa nas consultas seguintes. Para saber quem é, consulte o próprio Folha eSocial.
- Mesmo assim, valores, cargos, datas, eventos e o **nome das empresas** vão para o fornecedor da outra IA. Confira o contrato com seus clientes.
- A ponte (`mcp/folha-mcp.mjs`) só fala com `127.0.0.1`, não abre porta e não acessa a internet.
- A conferência automática de valores existe só no Copiloto do sistema. Na outra IA, confira os números antes de usar.

## Se não funcionar

| Mensagem ou sintoma | O que fazer |
|---|---|
| "O Folha eSocial não está aberto" | Abra o `iniciar.bat` e deixe a janela aberta |
| "A consulta por outra IA está desligada" | Ligue em Copiloto → Outra IA |
| O Claude não mostra o Folha eSocial | Feche o Claude por completo e execute `conectar-claude.bat` de novo |
| Mudou a pasta do sistema de lugar | Execute `conectar-claude.bat` de novo |
| Usa outra porta | Defina `FOLHA_PORTA` antes de executar `conectar-claude.bat` |
