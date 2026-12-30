# Copiloto da folha

Na aba Chat, o modo inicial é Consultas locais. Escolha uma sugestão ou informe o período, como “Resumo da folha 2026-08”. Esse modo oferece consultas por palavras-chave e não chama modelos. Para perguntas abertas, abra Conector Universal, escolha o provedor, informe URL base, modelo e chave quando necessária. Use Testar conexão, salve e selecione o modelo no chat. O teste usa o formulário sem sobrescrever a configuração.

## O que foi corrigido

- O histórico anterior existia apenas na tela. Cada conversa agora pertence a uma empresa e competência no SQLite cifrado. A primeira resposta salva o par completo de mensagens. Nova conversa preserva a anterior. Ao trocar de empresa, os dados da conversa anterior deixam a tela. Revisões impedem que uma aba antiga substitua mensagens novas ou recupere conversas excluídas.
- O formulário testava as credenciais antigas. A chave salva agora só pode ser reutilizada para o mesmo servidor e protocolo. O cliente recusa redirecionamentos e permite HTTP apenas no endereço local. Uma falha temporária elegível admite uma única repetição curta, que pode consumir nova cota do provedor.
- A configuração tinha um hook depois do retorno de carregamento. A lista de protocolos agora independe da ordem dos hooks. O Raio-X usa o campo correto do líquido e conta as rubricas sem cadastro pela extensão da lista.
- O modelo dispõe de 14 ferramentas de leitura e preparação, incluindo consulta de períodos, eventos, tabelas, comparações em centavos e prévias. A ferramenta de melhoria sugere arquivos candidatos e testes. Use Salvar resposta para exportar a proposta. O sistema não executa comandos, edita o repositório, publica alterações ou transmite eventos do eSocial por instrução do modelo.

## Revisão de código opcional

Com o modelo ativo, escolha um dos oito módulos em **Revisão de código opcional** e descreva o problema. A ferramenta adicional `consultar_codigo_selecionado` fica disponível apenas para essa mensagem. O modelo pode consultar até quatro trechos de até 60 linhas do arquivo escolhido. A seleção não autoriza comandos, gravação de arquivos nem leitura livre de pastas.

Verifique se o código local contém dados confidenciais antes de enviar. O filtro de possíveis chaves é limitado. Trechos reproduzidos na resposta podem permanecer no histórico e voltar ao provedor como contexto. Inicie outra conversa para não reutilizar esse contexto.

## Dados e testes

Com IA selecionada, o servidor configurado recebe a pergunta, até 12 turnos anteriores e os resultados das ferramentas. O mascaramento substitui CPFs reconhecidos e nomes completos conhecidos. Não anonimiza todos os campos, abreviações, identificadores, metadados e valores. Revise o conteúdo antes do envio. A exclusão na base atual não apaga cópias de segurança nem registros externos.

O teste integrado usa dados sintéticos, banco temporário e provedor simulado. Cobre isolamento, conflito, exclusão, teste sem salvar, resposta 429, mascaramento, chamada de ferramenta e restrição da chave. A conectividade com o provedor de produção depende da configuração do escritório e não foi testada com credenciais reais.
