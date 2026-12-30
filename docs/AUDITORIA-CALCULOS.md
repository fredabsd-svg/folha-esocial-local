# Conferência da folha e cálculos

Revisão de 29 de dezembro de 2026, com dados sintéticos. A aplicação compara os arquivos importados e mantém suas origens. A consistência dos totais, isoladamente, não comprova que todos os empregados, vínculos, eventos ou pagamentos foram importados.

## Principais correções

| Área | Critério usado e implicação |
| --- | --- |
| Líquido e pagamentos | O vínculo exige empregador, CPF, período de referência, identificador de demonstrativo e tipo de pagamento compatível. Tipos 1, 2 e 3 correspondem a S-1200, S-2299 e S-2399. Quando há mais de um candidato, o vínculo fica pendente para conferência manual. |
| INSS | A base do segurado no S-5001 soma os tipos 11 a 14 e 19. Exclui 15 a 18, exclusivos do empregador. Separa a base mensal da natalina e consolida as contribuições calculadas na rescisão. A comparação considera a maior diferença entre as referências disponíveis, incluindo o desconto das rubricas. |
| FGTS | Os tipos 41 a 50 do empregado doméstico ficam fora da parcela regular, inclusive na rescisão. O depósito compensatório requer conferência própria. A leitura inclui os campos com sufixo E em bases de períodos anteriores. |
| IRRF | Separa remuneração, férias e 13º. A dispensa de até R$ 10 do art. 67 da Lei 9.430/1996 não alcança o 13º tributado exclusivamente na fonte. Para o S-5012, considera S-5002 do caixa correspondente. Pagamentos em competências de caixa distintas e datas ausentes exigem revisão. |
| Rescisão | O mensalista com todo o mês de fevereiro trabalhado recebe salário mensal integral no cálculo do saldo. O saldo parcial adota divisor 30, limitado a 30 dias. Conferir norma coletiva, afastamentos, faltas e médias antes de usar. |
| Conferências | Valores coincidentes com insumos incompletos ficam marcados como incompletos. Ausência de pares de totalizadores deixa o cruzamento parcial. O espelho compara o INSS individual com o componente de segurados, sem somar patronal e terceiros nessa comparação. |
| Tabelas | O cadastro valida vigências, sobreposição, faixas, teto, última faixa aberta do IRRF, percentuais e parâmetros do aviso. O padrão encerra as tabelas de INSS e salário-família em dezembro de 2026. O salário mínimo de 2027 é R$ 1.743. Não há estimativa das faixas previdenciárias de 2027. |

## Revisão de 30 de dezembro de 2026

| Área | O que mudou | Base |
| --- | --- | --- |
| Vencimento da guia | O dia 20 é antecipado também em feriado nacional ou bancário (antes, só em fim de semana). Em 11/2026 o vencimento é 19/11. | [Lei 14.759/2023](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/l14759.htm); [Manual do FGTS Digital](https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital/manual-e-documentacao-tecnica): calendário de feriados bancários do Banco Central |
| Multa do FGTS | Rescisão indireta (motivo 17, 40%) e força maior (27, 20%, reconhecida pela Justiça do Trabalho) passam a contar. | Lei 8.036/1990, art. 18; [Tabela 19 do leiaute S-1.3](https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-07-2026-rev-20-10-2026/tabelas.html) |
| Transferência e sucessão | Motivos 11, 12, 13, 34, 36, 37, 43 e 44 não geram prazo de pagamento rescisório. | Tabela 19 |
| Valores ausentes | Sem nenhuma rubrica identificada, total, base, INSS e FGTS ficam sem valor, nunca 0,00. Quem não tem recálculo sai dos dois lados da comparação com S-5001 e S-5003. | Regra do produto |
| FGTS | Categorias diferentes no mesmo mês usam cada uma a sua alíquota. | Lei 8.036/1990, art. 15 |
| Novo vínculo | Nome e dependentes vêm da admissão mais recente; término anterior à admissão atual não marca o trabalhador como desligado. | eSocial S-2200/S-2300 |
| Pagamento repetido | Dois pagamentos no S-1210 para o mesmo demonstrativo são avisados como tal, não como ausência. | S-1210 |
| Prova real | Diferença no CR 1082 é atribuída a empregado, mesmo com o FGTS conferido. | S-5011 |

Casos de limite de INSS, IRRF e FGTS (33) foram refeitos por um cálculo independente, sem diferença, incluindo o exemplo 4 da [Receita Federal sobre a Lei 15.270/2025](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/exemplos-de-aplicacao-da-lei-15-270-2025).

Fora do recálculo automático: contribuinte individual e pró-labore (11% até o teto, ou 20% em entidade isenta da cota patronal), PLR, múltiplos vínculos e feriados estaduais ou municipais. A tabela do IRRF de 2026 não tem data final em lei e continua valendo até ser substituída; a do INSS encerra em 12/2026.

## Como conferir antes de usar

1. Confira as tabelas efetivas em Configurações. Conjuntos personalizados anteriores têm precedência e não são substituídos automaticamente. Valide suas datas e fontes, em especial vigências em aberto.
2. Faça um confronto independente com uma competência encerrada. Inclua um aprendiz, férias, rescisão, 13º e data de pagamento no mês seguinte. Confira a origem dos valores e retenções por trabalhador antes de analisar os consolidados.
3. Investigue diferenças, valores ausentes e avisos. O status de arredondamento identifica diferenças acima da tolerância parametrizada e até cinco centavos. O cruzamento agregado da Prova Real usa cinco centavos. Ambos são critérios de triagem do sistema.
4. Em múltiplos vínculos ou categorias, retenções cumulativas, processos judiciais, apuração por estabelecimento, antecipações e afastamentos, confira as regras específicas. O recálculo geral não resolve automaticamente essas hipóteses. Datas de guias são estimativas com ajuste de fim de semana. Confirme feriados e expediente bancário no calendário oficial.

## Testes e referências

A suíte adicional `server/test/auditoria-folha.test.ts` contém 13 casos, incluindo a rejeição de tabelas inconsistentes, a separação de pagamentos incompatíveis e a rescisão com INSS de 13º. Para repetir a bateria no diretório do projeto, execute `npm test`. Não foram usados arquivos de clientes.

- [Leiautes do eSocial S-1.3, NT 07/2026, revisão de 20/10/2026](https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-07-2026-rev-20-10-2026/index.html). Consultar S-1210, S-5001 a S-5003 e S-5011 a S-5013.
- [Tabela do INSS para 2026](https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal/tabela-de-contribuicao-mensal) e [IRPF de 2026](https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026).
- [Lei 9.430/1996, art. 67](https://www.planalto.gov.br/ccivil_03/leis/l9430.htm) e [IN RFB 1.500/2014, gratificação natalina](https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=57670&visao=anotado).
- [Decreto 13.219/2026, art. 1º](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/decreto/d13219.htm), salário mínimo a partir de janeiro de 2027.
