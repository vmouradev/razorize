# Diagnóstico do agendamento

O runtime publica eventos opcionais em
`DiagnosticListener` com o nome `Razorize.Runtime.Scheduling`.
Assine o listener antes da interação que deseja investigar. Na ausência de
assinante, o runtime não cria os objetos de diagnóstico.

Os eventos distinguem chegada, espera, início e término de handlers, seleção
e execução de temporizadores, callbacks de quadros e conclusão da renderização.
`SettleTimedOut` identifica uma espera que atingiu o limite do runtime.
IDs de host, evento, origem e temporizador permitem relacionar essas etapas.
Chamadas reentrantes têm seu próprio ID de evento.

O payload contém IDs, tempos e contagens. Ele não inclui a tecla, o valor do
campo, HTML nem argumentos de handlers. `ObserverFailures` conta exceções
não fatais lançadas por assinantes. Uma falha do observador não deve impedir
a limpeza da fila nem a execução do próximo handler.

Os tempos usam o relógio monotônico do host. Não compare diretamente valores
absolutos de hosts diferentes ou com o relógio do navegador. A entrega de um
registro de diagnóstico não confirma que a alteração já chegou à tela.

Em `tests/catalogs`, execute `node --test keyboard-order.test.js`.
O cenário compara React e runtime com atualização síncrona, temporizador
explicitamente confirmado e uma cadeia timer → quadro → timer.
Também injeta uma exceção no observador e verifica a continuidade dos handlers.
Ele complementa o teste original de teclas rápidas em `effects.test.js`.

O teste `timer-frame-order.test.js` suspende quadros no navegador e mantém
os timers ativos. Ele exige que timers independentes possam executar,
que nenhum callback de quadro execute antes da liberação e que um
cancelamento impeça a execução posterior. A suspensão ultrapassa um segundo
para exercitar também o caminho de timeout da ponte.

O agendador aguarda o timestamp de um quadro real, na origem de tempo de
`performance.now()` do navegador. O timeout de comunicação não é tratado
como confirmação de quadro. Quando o navegador pausa quadros, o pedido
permanece pendente até um quadro real ou cancelamento.

Há uma exceção. Quando outro evento do usuário já ocorreu, o quadro pedido
antes dele executa primeiro, sem esperar a resposta do navegador. O timestamp
é então calculado a partir do último quadro real. Sem isso, um arraste solto
antes de o servidor responder perderia a última posição.

Um timer com menos de 5 ms espera o quadro pendente, como o Chromium faz
depois de uma tarefa longa. Se o navegador não desenhar em um segundo,
o timer executa sem o quadro.

Os timers vencidos executam pelo prazo e, no empate, pela ordem em que foram
pedidos. O .NET não garante essa ordem entre tarefas que vencem juntas.

Antes de um `keydown` ou `pointerdown`, executam também os timers que vencem
em até 5 ms. No navegador, a pausa entre dois gestos já teria dado tempo a eles,
mas pela rede os dois podem chegar juntos ao servidor.

Use `BROWSER_ENGINE=firefox` ou `BROWSER_ENGINE=webkit` para mudar o motor.
O padrão é Chromium. `BROWSER_CHANNEL=msedge` escolhe o Edge instalado apenas
nesse motor. `BLAZOR_HOST=wasm` seleciona o aplicativo WebAssembly.

Uma confirmação adicional de renderização ou a serialização de todas as
tarefas pode mudar o estado observado pela tecla. Antes de alterar o
agendador, compare o primeiro desvio causal com a referência e preserve
os cenários de entrada sem espera.
