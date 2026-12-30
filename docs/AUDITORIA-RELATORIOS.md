# Conferência de relatórios de folha

Revisão de 29 de dezembro de 2026 sobre a versão do GitHub b7c3ad2. Os testes usaram exclusivamente eventos sintéticos. Não houve transmissão ao eSocial.

## O que conferir no fechamento

1. Selecione empresa, competência e apuração. A central organiza os 14 documentos por fechamento, documentos individuais, histórico e auditoria.
2. Abra a folha analítica. Compare o líquido calculado com o S-1210 de cada demonstrativo. A coluna Vinculados indica a cobertura dos pagamentos. Um pagamento parcial não comprova a quitação do líquido. Quando falta um componente, o total da coluna fica sinalizado como ausente.
3. Abra o extrato individual e confira rubricas, incidências e origens. Na relação de líquidos, a opção de usar o pagamento com cálculo quando ausente mistura pagamentos registrados e valores estimados. A coluna Origem distingue os casos. Para conferir valores pagos, prefira a folha analítica.
4. No resumo, compare o INSS de segurados com os códigos correspondentes do S-5011. O IRRF da folha pode diferir do valor no período de caixa do S-5002. O FGTS usa o mesmo tratamento dos totalizadores da prova real.
5. Verifique pendências antes de encaminhar qualquer arquivo. Mascarar CPF não torna os relatórios anônimos. Nomes, salários, recibos e outras referências continuam no documento. O pacote ZIP reúne todos os trabalhadores do período, sem o filtro individual.

## Falhas corrigidas

| Achado | Correção |
| --- | --- |
| A competência-base podia sobrescrever a competência atual | Campos independentes e validação de mês, ano e tipo de apuração |
| Prévias podiam permanecer na tela após trocar de contexto | A troca invalida o documento e descarta respostas atrasadas |
| Valor ausente podia aparecer como conferido | Conferência dos valores rescisórios distingue ausência de médias e média expressa igual a zero |
| O relatório anual de pendências usava uma data mensal | Consulta anual específica sem testar obrigações mensais dos vínculos como se fossem anuais |
| O modelo podia produzir tabela sem colunas | A tabela oculta é substituída por uma nota |
| Autofiltro limitado ao cabeçalho | O filtro abrange os dados da primeira tabela e das abas auxiliares |
| Impressão extensa podia perder contexto | Cabeçalho por página e matriz mensal dividida em grupos de até seis meses no PDF quando larga |

## Evidência e limites

O cenário de agosto de 2026 tem quatro pessoas. O líquido calculado é R$ 16.595,71. Há um pagamento ausente e uma diferença de R$ 10,00. O teste verifica também a rejeição de mês 13, a apuração anual e a geração de PDF com todas as colunas ocultas.

Foram aprovados 22 testes em relatorios.test.ts e melhorias-ciclo1.test.ts. Foram abertos os 14 PDFs e os 14 arquivos Excel com três abas cada. A extração de texto dos PDFs não encontrou palavras fora dos limites da página. Um ensaio de paginação com 210 identificadores sintéticos preservou os 210 em sete páginas. Esse ensaio verifica a paginação e não simula o cálculo de 210 vínculos distintos.

Ainda é necessária a conferência profissional de médias por verba, convenções coletivas, faltas, afastamentos e particularidades de cada contrato. Os arquivos são prévias e os testes não validam a folha de nenhum cliente.
