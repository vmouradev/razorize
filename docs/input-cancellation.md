# Descarte do texto anterior a uma edição

O listener de captura de `beforeinput` guarda o valor anterior somente para
campos de texto gerenciados pela ponte. Senhas e campos externos continuam
excluídos. O evento `input` consome esse valor quando a edição acontece.

Para uma chamada normal a `event.preventDefault()`, o valor anterior é
descartado assim que o método nativo confirma o cancelamento. Isso funciona
mesmo se o listener interromper a propagação ou remover o campo. A ponte
intercepta somente o método daquela instância do evento e o restaura após o
cancelamento ou na tarefa de limpeza. O protótipo global permanece intacto.
A presença temporária do método como propriedade própria é observável.
Se um listener tornar essa propriedade não configurável ou congelar o evento,
o método não poderá ser restaurado. O cancelamento e o descarte ainda concluem
sem lançar uma exceção adicional.

Chamadas diretas a `Event.prototype.preventDefault.call(event)`, atribuições
a `event.returnValue = false` e eventos não extensíveis seguem o descarte
na próxima tarefa de limpeza. Nesse intervalo o texto anterior pode continuar
na memória local da página. Nenhum desses caminhos depende de receber `input`.
Não há promessa de descarte síncrono nesses casos.

Cada tentativa tem sua própria identidade. A limpeza de uma tentativa anterior
não apaga o valor anterior de uma edição mais nova no mesmo campo. O histórico
de edições já aceitas mantém seu contrato de expiração separado.

Na pasta `tests/catalogs`, execute `node --test input-cancellation.test.js`.
O teste importa a ponte real em uma página mínima, sem compilar .NET. Ele usa
Chromium, Firefox e WebKit, com motores instalados pelo Playwright. A variável
`BROWSER_CHANNEL=msedge` permite usar o Edge instalado para o caso Chromium.
