# Copiloto da folha

O Copiloto tem dois modos, que usam as mesmas consultas ao banco local. Nenhum deles calcula valores: o cálculo é sempre do motor da folha.

| Modo | Como responde | O que sai do computador |
|---|---|---|
| **Consulta local** (padrão) | Interpreta a pergunta com regras e exemplos, consulta a folha e a base de conhecimento do eSocial | Nada |
| **Modelo configurado** | O modelo de IA escolhe as consultas e redige a resposta | Pergunta, até 12 turnos anteriores resumidos e o resultado das consultas |

## Consulta local

Entende perguntas do dia a dia, com ou sem acento, competência por extenso ("agosto"), nome parcial do trabalhador e perguntas de continuação ("e em julho?"). Quando não entende, diz o que entendeu e oferece as consultas mais próximas. Arquivos: `server/src/integracoes/consulta-local.ts` e `server/src/integracoes/local/`.

A base de conhecimento (`server/src/integracoes/conhecimento/`) traz eventos, prazos, incidências, rejeições e roteiros, cada um com fonte oficial. É uma foto de 30/12/2026: revise quando mudarem o leiaute ou as tabelas do ano.

## Modelo configurado

Em **Configurar IA**, escolha o provedor, informe a chave, use **Testar conexão** e salve. **Ver modelos do servidor** lista o que a sua chave oferece. Os modelos sugeridos mudam com o tempo.

- **Conferência dos valores**: cada valor em reais e cada contagem citados são comparados com os dados consultados. Valor que não existe na base gera um pedido de correção ao modelo. Se persistir, a resposta aparece com o aviso "Confira". A conferência confirma que o número existe nos dados, e não que a interpretação está certa.
- **Privacidade**: com a opção ligada (padrão), nomes, CPFs, matrículas e dados da empresa viram apelidos antes do envio e voltam ao normal só na sua tela. Valores, cargos, datas e eventos são enviados. Nome de pessoa que não está na base não é reconhecido.
- **Limites**: resposta cortada é continuada até duas vezes e, se ainda faltar, sai com aviso. Falha temporária do provedor é repetida até três vezes, o que pode consumir cota. A mesma consulta repetida três vezes encerra a investigação.
- **Interromper** cancela o pedido ao provedor. A conversa só é salva com resposta completa.
- O modelo não envia eventos, não altera dados, não executa comandos e não transmite nada ao governo.

A chave salva só é usada no mesmo servidor e protocolo. HTTP sem criptografia só é aceito para endereços deste computador.

## Conversas

Cada conversa pertence a uma empresa e competência e fica no banco cifrado. É possível renomear, buscar pelo conteúdo e excluir. A exclusão não apaga cópias de segurança nem registros do provedor.

## Testes

Os testes usam dados sintéticos e provedores simulados nos três protocolos: ferramentas, resposta em partes, corte por tamanho, cancelamento, falha temporária, valor inventado e dados pessoais. **Não houve teste com chave real de nenhum provedor**, nem avaliação da qualidade de cada modelo.
