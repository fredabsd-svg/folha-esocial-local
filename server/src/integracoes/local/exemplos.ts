/**
 * Frases de exemplo por intenção, usadas pelo classificador local. Marcadores:
 * xpessoa (trabalhador), xmes (competência), xevento (S-nnnn), xrubrica, xnum.
 * Para ensinar uma forma nova de perguntar, acrescente a frase aqui.
 */
import type { Intencao } from './intencoes.js';

const linhas = (s: string) => s.split('|').map((x) => x.trim()).filter(Boolean);

export const EXEMPLOS_DE_INTENCAO: Partial<Record<Intencao, string[]>> = {
  saudacao: linhas(`oi | ola | bom dia | boa tarde | boa noite | e ai tudo bem | opa | oi tudo certo | ola copiloto | obrigado | obrigada pela ajuda |
    valeu | muito obrigado | ate mais | tchau | beleza obrigado`),
  ajuda: linhas(`ajuda | o que voce faz | o que voce sabe responder | como voce funciona | o que posso perguntar | me ajuda a usar | quais sao os comandos |
    para que voce serve | como te uso | me da exemplos de perguntas | o que da pra fazer aqui | preciso de ajuda com o copiloto | por onde comeco a perguntar |
    que tipo de pergunta voce entende | quais assuntos voce responde`),
  diagnostico: linhas(`diagnostico do sistema | quais competencias foram importadas | que meses tem na base | quantos eventos foram importados | que arquivos ja importei |
    quais tabelas de calculo estao em uso | diagnostico da base | o que ja esta carregado | ate que mes tem dados | que periodos estao disponiveis |
    lista os eventos importados | qual tabela de inss esta sendo usada | resumo das importacoes | a importacao trouxe o que | quais xml estao na base`),
  resumo: linhas(`resumo da folha | resumo da folha de xmes | me mostra a folha de xmes | quanto deu a folha | total da folha em xmes | quanto foi o custo da folha |
    total de proventos | total de descontos da empresa | qual o liquido total | quanto a empresa vai desembolsar com salarios | como ficou a folha de xmes |
    valor total dos salarios em xmes | numeros da folha | quanto gastei com pessoal em xmes | fechamento de valores do mes | folha de xmes a xmes |
    somatorio da folha do ano | quanto custou a equipe em xmes`),
  nao_fecha: linhas(`por que a folha nao fecha | o que falta para fechar a folha | posso fechar a folha de xmes | a folha esta travada o que faco | nao consigo encerrar o mes |
    o que impede o fechamento | ja da pra fechar xmes | a folha de xmes ja foi fechada | xmes esta fechado | como eu fecho a competencia | o fechamento deu problema |
    o que preciso fazer antes de enviar o s-1299 | esta tudo pronto para encerrar a folha | a competencia continua aberta | o que esta segurando a folha |
    quero fechar o mes o que falta`),
  valor_trabalhador: linhas(`quanto xpessoa ganhou | quanto xpessoa ganhou em xmes | salario liquido de xpessoa | quanto xpessoa recebeu em xmes | quanto foi o salario de xpessoa |
    qual o liquido de xpessoa | quanto paguei para xpessoa | xpessoa leva quanto para casa | quanto custa xpessoa | proventos de xpessoa em xmes |
    quanto descontou de inss de xpessoa | fgts de xpessoa | total de descontos de xpessoa | o que caiu na conta de xpessoa | salario de xpessoa em xmes |
    xpessoa recebeu quanto`),
  demonstrativo: linhas(`holerite de xpessoa | contracheque de xpessoa em xmes | demonstrativo de pagamento de xpessoa | recibo de salario de xpessoa |
    quais descontos xpessoa teve | o que foi descontado de xpessoa | detalha o salario de xpessoa | composicao do pagamento de xpessoa |
    quais verbas xpessoa recebeu | abre as rubricas de xpessoa | como foi calculado o liquido de xpessoa | de onde vem o valor de xpessoa |
    do que e feito o pagamento de xpessoa | rescisao de xpessoa detalhada | ferias de xpessoa em valores | por que xpessoa teve esse desconto`),
  ficha_trabalhador: linhas(`ficha de xpessoa | dados de xpessoa | cadastro de xpessoa | qual o cargo de xpessoa | quando xpessoa foi admitido | historico de xpessoa |
    qual a matricula de xpessoa | quantos dependentes xpessoa tem | salario contratual de xpessoa | ha quanto tempo xpessoa trabalha aqui |
    situacao de xpessoa | categoria de xpessoa | xpessoa e o que na empresa | me fala sobre xpessoa | quem e xpessoa`),
  lista_trabalhadores: linhas(`quantos trabalhadores tem | quais sao os funcionarios | lista os empregados | quem trabalha aqui | quantas pessoas estao na folha |
    relacao de colaboradores | mostra todos os trabalhadores | qual o tamanho da equipe | nomes dos funcionarios | quantos empregados ativos |
    me lista o pessoal | quem sao os trabalhadores de xmes | quadro de pessoal | quantos vinculos existem | quais pessoas a empresa tem`),
  ranking: linhas(`quem ganha mais | quem ganha menos | quem teve o maior salario | qual funcionario custa mais | ranking de salarios | top xnum maiores liquidos |
    quem recebeu o maior valor | qual o menor salario da empresa | quem teve mais desconto | ordena os trabalhadores por liquido | quem gerou mais fgts |
    maiores proventos em xmes | quem embolsou mais em xmes | quem ganha mais de xnum | quem recebe abaixo de xnum | qual empregado tem o maior inss |
    quem fez mais hora extra`),
  ranking_rubricas: linhas(`qual rubrica pesa mais | quais verbas somam mais na folha | maior rubrica da folha | qual desconto e mais alto na folha | o que mais pesa na folha |
    ranking de rubricas | qual verba custa mais | de onde vem a maior parte do custo | quais os principais proventos | quais os maiores descontos da folha por rubrica |
    composicao da folha por rubrica | total por rubrica em xmes | qual lancamento representa mais | onde estou gastando mais na folha |
    top rubricas`),
  comparacao: linhas(`compare xmes com xmes | o que mudou de xmes para xmes | diferenca entre xmes e xmes | a folha aumentou quanto | por que a folha ficou mais cara |
    variacao da folha | por que o liquido subiu | a folha caiu em relacao ao mes passado | xmes versus xmes | compara os dois ultimos meses |
    o que teve de diferente neste mes | quanto cresceu o gasto com salario | evolucao da folha | por que xmes ficou maior que xmes |
    comparativo de xpessoa entre xmes e xmes | mudou alguma coisa do mes anterior para ca`),
  movimentacao: linhas(`quem foi demitido | quem foi admitido em xmes | teve desligamento | entrou alguem novo | quem saiu da empresa | quem esta de ferias |
    tem alguem afastado | movimentacao de pessoal de xmes | admissoes e demissoes | quando xpessoa foi desligado | houve alteracao de salario |
    quem teve reajuste | quem tirou ferias em xmes | alguem entrou de licenca | novos contratados | quem deixou a equipe`),
  prazo_rescisao: linhas(`ate quando pago a rescisao | qual o prazo para pagar a rescisao | data limite da rescisao de xpessoa | quando vence o acerto de xpessoa |
    ate que dia tenho para acertar com quem saiu | a rescisao esta atrasada | prazo de pagamento das verbas rescisorias | quando preciso pagar o desligamento |
    o acerto de xpessoa foi pago no prazo | qual o ultimo dia para quitar a rescisao | dia limite do acerto rescisorio | paguei a rescisao em dia |
    prazo do pagamento de quem foi demitido | quando tem que cair o dinheiro da rescisao | vencimento das rescisoes de xmes`),
  pagamentos: linhas(`quem ainda nao recebeu | falta pagar alguem | pagamentos pendentes de xmes | tem salario sem pagamento | eventos sem s-1210 |
    o liquido nao confere com o valor pago | por que o pago difere do calculado | pagamento diferente do holerite | valor pago a mais | quem recebeu valor errado |
    lista de pagamentos de xmes | quando foi pago o salario de xmes | ja foi tudo pago | o s-1210 esta batendo com a folha | divergencia entre pago e devido |
    paguei um valor diferente do liquido | datas de pagamento`),
  guias: linhas(`quais guias vencem este mes | quando vence o darf | guias de xmes | o que tenho que pagar de imposto | tenho alguma guia para recolher |
    quais os prazos deste mes | datas de vencimento das obrigacoes | o que nao posso esquecer de pagar | quanto vai dar a guia | vencimento da dctfweb |
    quando recolho o fgts | tem guia atrasada | o que vence nos proximos dias | calendario de obrigacoes | quais contribuicoes tenho para quitar |
    que impostos preciso recolher | agenda de pagamentos ao governo | medo de perder prazo de guia`),
  tributo: linhas(`quanto de inss em xmes | qual o fgts de xmes | irrf da folha | total de encargos | quanto foi retido de imposto de renda | valor do fgts |
    quanto de inss foi descontado | base do inss | encargos da folha de xmes | quanto deu de fgts no total | inss por trabalhador | irrf por funcionario |
    tributos sobre a folha | quanto de contribuicao previdenciaria | soma do fundo de garantia`),
  prova_real: linhas(`a prova real bate | confere com o governo | os totalizadores batem | o inss esta batendo com o esocial | o fgts confere com o s-5013 |
    concilia os tributos | reconciliacao de inss e fgts | o valor da dctfweb bate com a folha | diferenca entre o s-5001 e o s-5011 | prova real de xmes |
    o que o governo calculou e igual ao meu | cruza a folha com os totalizadores | o imposto apurado esta igual | validar guias contra a folha |
    conferencia de totalizadores`),
  rubrica: linhas(`rubrica xnum | quanto pagamos de xrubrica | quem recebeu xrubrica | a rubrica xrubrica esta correta | incidencia da rubrica xrubrica |
    mostra a rubrica xnum | existe rubrica de xrubrica | como esta cadastrada a verba xrubrica | total de xrubrica em xmes | lista as rubricas |
    a verba de gratificacao esta certa | a rubrica de adicional noturno incide inss | tem rubrica de comissao | consulta a verba xnum |
    natureza da rubrica xrubrica | quanto saiu de xrubrica`),
  auditoria_rubricas: linhas(`audite as rubricas | tem rubrica errada | as rubricas estao certas | revisa o cadastro das verbas | confere as incidencias | auditoria do s-1010 |
    alguma rubrica sem incidencia correta | as verbas estao tributando certo | tem problema nas rubricas | analisa a tabela de rubricas |
    valida as incidencias de inss fgts e irrf | rubricas com risco | o cadastro de rubricas esta ok | verificar parametrizacao das verbas |
    rubricas usadas sem s-1010`),
  consignado: linhas(`tem desconto de consignado | quem tem emprestimo consignado | valor do consignado em xmes | emprestimo descontado em folha |
    credito do trabalhador na folha | parcelas de consignado | xpessoa tem consignado | total de emprestimos descontados | houve desconto de consignado |
    consignado do mes | quanto descontei de emprestimo | consignados em aberto | lista de quem paga emprestimo | desconto de empréstimo aparece |
    rubrica de consignado`),
  decimo_terceiro: linhas(`13salario | quanto de 13salario | valor do 13salario de xpessoa | folha do 13salario | 13salario de xnum | quanto vou pagar de 13salario |
    ja teve parcela do 13salario | 13salario proporcional | apuracao anual do 13salario | primeira parcela do 13salario | segunda parcela do 13salario |
    inss do 13salario | resumo do 13salario | quem recebeu 13salario | gratificacao natalina`),
  anomalias: linhas(`tem alguma anomalia | algo estranho na folha | alguma coisa fora do normal | procura erros escondidos | tem valor suspeito |
    o que esta esquisito em xmes | revisa a folha e me aponta o que chama atencao | tem variacao muito grande | alguma inconsistencia |
    tem coisa errada ai | faz uma varredura na folha | pontos de atencao da folha | o que merece ser revisto | detecta problemas |
    tem lancamento fora do padrao | anomalias da folha | o que esta estranho aqui | valores anormais | achou algo suspeito | procure inconsistencias em xmes | tem algo esquisito nos valores`),
  pendencias: linhas(`quais sao as pendencias | o que esta pendente | quais as divergencias | o que preciso corrigir | o que falta resolver | lista os problemas |
    explica as divergencias de xmes | tem erro na folha | o que esta incompleto | o que tenho para arrumar | pendencias de xmes | quais conferencias falharam |
    o que falta nesta empresa | quantas pendencias tem | o que ainda esta em aberto | divergencias em aberto | o que falta corrigir | pendencias para resolver | quais erros preciso arrumar | mostra as divergencias | ha pendencia de cadastro`),
  confianca: linhas(`posso confiar nesses numeros | esses valores estao certos | da para confiar no que aparece | o que foi conferido | os dados estao completos |
    qual a confiabilidade da folha | tem certeza desses valores | isso aqui esta correto mesmo | o que nao foi possivel conferir | quanto da folha esta validado |
    posso mandar esses numeros para o cliente | esta tudo conferido | os calculos sao seguros | o que esta conferido e o que nao esta |
    de onde vem esses numeros e se sao confiaveis | os numeros sao confiaveis | posso usar esses valores | os valores conferem mesmo | tenho seguranca para entregar essa folha | o que esta certo e o que esta faltando | dados conferidos ou nao`),
  relatorio: linhas(`gerar folha analitica | quais relatorios tem | exporta em pdf | imprime os recibos | gera o resumo em excel | relacao de liquidos |
    emite o extrato de xmes | quero o relatorio de ferias | relatorio de rescisao | gera o comparativo | preciso de um documento para imprimir |
    baixa a planilha da folha | monta o relatorio de admissoes | relatorio de rubricas | emitir holerites de todos | gerar relatorio em excel | emitir a folha em pdf | quero imprimir o resumo | baixar planilha | preciso do relatorio de divergencias | emite os holerites em pdf`),
  conhecimento: linhas(`o que e o evento xevento | para que serve o xevento | qual a diferenca entre retificacao e exclusao | como retificar um evento | como excluir um envio |
    qual o prazo do xevento | o que significa esse codigo de rejeicao | deu erro xnum ao transmitir | o esocial rejeitou o que faco | como funciona o fgts digital |
    o que e dctfweb | qual a diferenca entre os eventos | como reabrir a folha | o que e rubrica | como enviar uma admissao | qual a regra de incidencia de ferias |
    mensagem de erro do governo | como calcula o aviso previo | o que significa o xevento | me explica o que e fechamento | como funciona a retificacao | regra do adicional de insalubridade | quando devo usar o xevento | qual a diferenca entre rubrica informativa e desconto`),
  cobranca: linhas(`mensagem de cobranca para o cliente | escreve um whatsapp pedindo os documentos | email para o contador anterior | cobra o cliente dos arquivos |
    redige um pedido de informacoes | texto para pedir o que falta ao cliente | avisa o cliente das pendencias | preparar solicitacao de xml |
    rascunho de mensagem para a empresa | como peco esses documentos ao cliente | manda um recado pro patrao sobre o que falta | escreve um email cobrando |
    mensagem pedindo o fechamento | pede os xml para o escritorio anterior | monta a cobranca`),
  raio_x: linhas(`raio x da empresa | como esta a empresa | saude da empresa | nota da empresa | panorama da empresa | visao geral | avaliacao geral do cliente |
    empresa nova por onde comeco | checklist de entrada do cliente | diagnostico da empresa assumida | me da um quadro geral | como esta a situacao desse cnpj |
    o que encontrou nessa empresa | qual o estado da base desse cliente | analise geral | quadro geral da empresa | situacao geral desse cliente | como esta a saude da base | panorama desse cliente | checklist da empresa | avaliacao da empresa nova`),
  envios: linhas(`o que subiu para o esocial nos ultimos xnum dias | o que foi enviado esta semana | quais eventos transmiti recentemente | monitor de envios |
    o que enviei ao governo este mes | teve envio hoje | ultimos eventos transmitidos | o que ja subiu pro esocial | quando foi o ultimo envio |
    historico de transmissoes | quais recibos chegaram nos ultimos dias | o que foi mandado para o esocial | envios recentes | o que o escritorio transmitiu |
    eventos processados pelo governo nos ultimos xnum dias`),
  faltam_importar: linhas(`quais eventos faltam importar | o que falta importar | que arquivos estao faltando | eventos ausentes | o que ainda preciso baixar |
    quais xml faltam na base | o que nao foi importado | falta algum evento | a base esta completa ou falta arquivo | que totalizadores nao tenho |
    o que preciso trazer do esocial | arquivos que faltam para conferir | lacunas da importacao | quais retornos ainda nao baixei |
    falta baixar alguma coisa`),
  fora_do_assunto: linhas(`qual a capital da franca | conta uma piada | previsao do tempo para amanha | quem ganhou o jogo ontem | receita de bolo | qual o sentido da vida |
    me indica um filme | quanto e o dolar hoje | escreve um poema | quem e o presidente | como fazer arroz | qual o seu time | traduz para ingles |
    qual a distancia ate a lua | toca uma musica | onde fica o restaurante`),
};
