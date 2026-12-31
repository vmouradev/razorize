# Tradução de JavaScript para C#

Como o código publicado em um pacote npm vira C# e conversa com o navegador.

[Voltar ao README](../README.md)

## Tradução de JavaScript publicado para C#

`src/Transpiler.Tsx/script-translator.js` lê os módulos ESM e CommonJS de um pacote npm instalado e gera uma classe C# com as declarações alcançadas por um export. O código do pacote não é executado. `src/Transpiler.Runtime` reproduz em C# as regras de valores do JavaScript e os recursos do React usados pelos componentes. `JsNode` renderiza esses componentes no Blazor.

```js
const translator = createTranslator();
const entry = translator.add("node_modules/pacote/index.mjs", "Button");
const issues = translator.reach(entry).flatMap(item => item.issues);
const code = translator.emit("MinhaUi", "Library");
```

O componente fica em `Library.For(services).<entry.id>`, com o `IServiceProvider` injetado na página, e é usado com `<JsNode Type="..." Props="..." />`. `issues` traz arquivo, linha e motivo de cada construção sem tradução. O trecho correspondente lança uma exceção quando é executado.

Funções assíncronas, `Promise`, `this`, acessores, `BigInt`, datas e `Intl.NumberFormat` em inglês são traduzidos. Classes também, com herança, campos privados, membros estáticos e `super`, assim como geradores, inclusive assíncronos, `for await`, iteradores próprios e expressões regulares.

Componentes React escritos como classe (`Component` e `PureComponent`) seguem o ciclo de vida do original: estado, `defaultProps`, `contextType`, `ref` para a instância, `shouldComponentUpdate`, `getSnapshotBeforeUpdate` e barreiras de erro. Sem uma barreira na biblioteca, um erro de renderização ou de efeito segue para o `ErrorBoundary` do Blazor. Erros em eventos vão para o console do navegador. Um componente criado com `memo` só é renderizado de novo quando suas propriedades mudam, ou quando a função de comparação informada indica mudança.

Classes compiladas para ES5 pelo Babel também são lidas. Trechos reservados ao modo de desenvolvimento (`process.env.NODE_ENV`) ficam de fora do resultado.

Datas criadas ou lidas por campos separados, como `new Date(2026, 4, 10)`, usam o fuso do navegador. `Intl` e os métodos `toLocale*` são calculados pelo próprio navegador. Na pré-renderização, vale o fuso do servidor.

Um arquivo CommonJS é carregado inteiro, na primeira vez em que é usado. Templates com tag, rótulos e `Proxy` também são traduzidos.

Ainda não há tradução para decorators nem para classes que estendem uma classe do navegador, como `HTMLElement`. Um recurso do React que o runtime não oferece, como `lazy`, aparece em `issues`. `startTransition` e `useDeferredValue` aplicam a mudança na hora, sem adiar a renderização.

Os operadores, os textos, os números, as listas, o `JSON` e as expressões regulares seguem o JavaScript nos casos comparados com o Node em `script-translator.test.js`. Diferenças conhecidas:

- Uma posição vazia de lista, como em `[, 1]` ou depois de `delete lista[0]`, vale `undefined` e é percorrida por `map`, `filter` e `Object.keys`.
- `Object.freeze`, `Object.seal` e `Object.preventExtensions` devolvem o objeto sem bloquear mudanças, e `Object.isFrozen` responde `false`.
- `Map.groupBy` e as operações entre conjuntos, como `union` e `intersection`, não existem e lançam `TypeError`.
- `Math.cbrt`, `Math.expm1` e `Math.log1p` podem divergir nas últimas casas. Perto de zero, a diferença de `expm1` e `log1p` começa na nona casa significativa.
- Em expressões regulares, um grupo repetido mantém a última captura feita, mesmo quando a repetição seguinte não passa por ele.

Instruções soltas no topo de um módulo são executadas junto com a variável local que aparece primeiro nelas. As que não citam nenhuma variável do módulo são executadas quando a biblioteca é carregada na página.

Os nomes do navegador aceitos vêm das definições que acompanham o TypeScript. Um nome global criado durante a execução é procurado em `window`.

## Efeitos e navegador

Depois da renderização, `JsHost` executa em C# os efeitos, os `ref` e os handlers. O acesso a `document`, `window` e aos elementos passa pelo módulo `script-bridge.js`: cada leitura espera a resposta do navegador, e as escritas seguidas são enviadas juntas. A execução só começa com a página interativa. Na pré-renderização, nenhum efeito é executado.

### Blazor Server e Blazor WebAssembly

No Blazor Server, a resposta do navegador chega pela conexão. O script roda em uma thread própria, que fica pausada até a resposta. No Blazor WebAssembly há uma única thread, então `JsHost` chama o navegador diretamente e recebe a resposta na mesma chamada, sem criar threads.

Durante essa chamada, o navegador pode disparar eventos e o Blazor pode desenhar outros componentes. O estado do script em espera fica guardado até a chamada terminar. Uma renderização só começa quando a ponte com o navegador está pronta e nenhum outro script está em execução. Assim, ela não é interrompida no meio.

As observações abaixo sobre conexão, latência e limite de renderizações pausadas valem para o Blazor Server.

### Comportamento

- Efeitos, limpezas e `ref` seguem a ordem do React. A limpeza de um componente removido pode ocorrer antes das limpezas dos componentes que continuam na página.
- `addEventListener`, temporizadores, observadores, `useSyncExternalStore`, `useImperativeHandle`, `Activity` e handlers de captura funcionam. Campos com `value` ou `checked` mantêm o que foi digitado enquanto o evento é processado. Cada tecla recebe o valor e a posição do cursor do momento em que foi pressionada, mesmo com conexão lenta.
- Um `scrollIntoView` pedido por um evento antigo não desfaz uma rolagem mais nova do usuário, feita com a roda, o toque ou as teclas Page Up, Page Down, Home, End e Espaço. As outras áreas de rolagem do elemento, como a própria lista, continuam se movendo. Arrastar a barra de rolagem não conta como rolagem do usuário.
- No Blazor Server, a preservação das letras digitadas não cobre campos de senha, campos numéricos nem respostas que chegam mais de 5 segundos depois da última edição.
- No Blazor Server, uma animação curta pode terminar antes de a resposta do servidor chegar. Um `requestAnimationFrame` lê as animações como estavam quando foi pedido: `getAnimations` e `playState` ainda mostram a que terminou no intervalo, e um listener criado nele recebe o fim. Os estilos calculados, `currentTime` e `finished` já refletem o fim real. Animações de até 20 ms ficam de fora.
- No Blazor Server, `preventDefault` e `stopPropagation` só têm ação no navegador quando o próprio handler os chama sempre, sem condição. Chamadas condicionais, como as que tratam uma tecla específica, chegam depois que o navegador já executou a ação padrão. Por isso, uma seta usada em um controle também pode rolar a página.
- No Blazor WebAssembly, o handler roda dentro do próprio evento quando nenhum outro script está em execução, e o `preventDefault` condicional chega a tempo. Os listeners que recebem o mesmo evento rodam em sequência, sem esperar as renderizações do anterior. Se o host ainda estiver ocupado com outro evento, o navegador repete a última decisão daquela tecla naquele elemento. Isso vale só para as teclas que rolam a página: setas, Page Up, Page Down, Home e End. Fora de um campo que controla uma lista, a primeira tecla recebida com o host ocupado ainda pode rolar a página. `stopPropagation` condicional continua sem ação no navegador.
- Componentes React de pacotes têm o parâmetro `ElementRef`, um `Action<ElementReference>` que recebe o elemento quando o original repassa `ref`. Na remoção, ele recebe uma referência vazia. A chamada não redesenha a página, como no `@ref` do Blazor. Parâmetros de objeto aceitam um `ElementReference` e o entregam ao script como elemento.
- Uma chamada condicional de `preventDefault` ou `stopPropagation` vale para os handlers dos elementos pais. Listeners nativos em `document` ainda recebem o evento.
- `focus()`, `blur()` e `dispatchEvent` chamados pela biblioteca entregam os eventos aos handlers antes de retornar, como no navegador.
- `createRoot` cria uma raiz extra, desenhada dentro do primeiro componente da biblioteca que estiver na página.
- `createPortal` coloca o conteúdo no elemento de destino. Os eventos sobem pela árvore do React, exceto `mouseenter` e `mouseleave`.
- Se a renderização precisa consultar o navegador, o componente mantém o resultado anterior, espera a resposta e continua do mesmo ponto. Cada página mantém até 8 renderizações pausadas. Acima disso, ou quando um módulo ainda está carregando enquanto outro trabalho roda, a renderização recomeça.
- Nos dois modos, o navegador segura a rolagem das setas para cima e para baixo em `input` e `button` com `role="combobox"` ou `aria-haspopup="listbox"`. Em `input` somente leitura com esses atributos, segura também a rolagem da tecla Espaço. Uma página sem nenhum efeito só carrega esse suporte na primeira interação, e a primeira tecla ainda pode rolar.
- No MultiSelect do Mantine 9.9.3 em WebAssembly, o campo pode aparecer enquanto a montagem ainda está em andamento. Nesse intervalo, a primeira tecla Espaço pode levar alguns segundos para abrir a lista. Em testes com várias listas, acompanhe a opção selecionada na lista associada ao campo em foco. Confira também a posição final da página após a rolagem.
- Uma mudança de estado só chega à página depois que o handler ou o efeito que a fez termina, como no React. Até lá, o script lê a página anterior. No Blazor Server, `flushSync` pede a renderização na hora.
- Eventos que chegam com o host ocupado esperam em uma fila. Antes do próximo, rodam os temporizadores que venceriam antes da chegada dele e os cliques feitos pelo próprio script. `nativeEvent` devolve o evento que está sendo tratado, e não o mais recente.
- No Blazor Server, as leituras do navegador são agrupadas: uma consulta traz os outros valores que costumam ser lidos em seguida. Esses valores são descartados a cada alteração na página. No Blazor WebAssembly a chamada é local, e cada consulta traz só o que foi pedido.
- Cada evento só começa depois que a página termina de responder ao anterior, com limite de 5 segundos.
- O [diagnóstico de agendamento](runtime-diagnostics.md) registra IDs e tempos de handlers, temporizadores e quadros quando há um assinante explícito. O [descarte de edições canceladas](input-cancellation.md) descreve a limpeza do texto anterior ao cancelar uma alteração no navegador.
- `requestAnimationFrame` aguarda um quadro real e entrega o timestamp do navegador ao callback. Um timeout da ponte não dispara o callback. Se outro evento do usuário já ocorreu, o quadro pedido antes dele executa primeiro, com um timestamp calculado. Um timer com menos de 5 ms espera o quadro pendente por até um segundo. Os outros timers continuam executando enquanto os quadros estão suspensos. Abas nas quais o navegador pausa quadros mantêm esses callbacks pendentes até a retomada ou o cancelamento.
- Um listener de `mouseup`, `pointerup`, `touchend`, `keyup` ou movimento criado durante um evento também recebe os que ocorreram enquanto o servidor respondia. Assim, soltar o botão logo depois de apertar encerra o arraste. Dos movimentos, só o último é entregue. O mesmo vale para o fim de animações e transições, inclusive quando o listener é criado em um temporizador ou em `requestAnimationFrame`.
- Movimentos do ponteiro, medidas e animações dependem da latência da conexão com o servidor. Teclas pressionadas antes de o foco mudar no navegador vão para o elemento anterior.
- Cada conexão de usuário tem sua própria cópia das variáveis de módulo do pacote original, como cada aba do navegador na versão React. A pré-renderização usa uma cópia separada, descartada ao fim da requisição.

```powershell
node --test src/Transpiler.Tsx/script-translator.test.js
npm.cmd --prefix tests/catalogs ci --ignore-scripts
node --test tests/catalogs/script.test.js
node --test tests/catalogs/effects.test.js
npm.cmd --prefix tests/catalogs run test:wasm
```

O primeiro teste compara os valores calculados pelo Node e pelo C#. O segundo compara o HTML do React e do Blazor, incluindo a atualização de estado após cliques. O terceiro abre os dois no Chromium e compara efeitos, `ref`, portais, foco, digitação e eventos. O último repete os testes de navegador em um aplicativo Blazor WebAssembly publicado.

## Outros frameworks e JavaScript puro

O React é atendido por componentes do runtime. Para os demais, o próprio framework publicado no npm é traduzido junto com a biblioteca e cria os elementos pela ponte do navegador. Basta uma função que receba o elemento de destino:

```js
import { createApp } from "vue";
import App from "./app.mjs";
export function mount(element) { const app = createApp(App); app.mount(element); return () => app.unmount(); }
```

```js
const translator = createTranslator({ bindings: [] });
const entry = translator.add("mount.mjs", "mount");
```

```razor
<JsMount Script="services => Library.For(services).<entry.id>" />
```

A função devolvida é chamada quando o componente sai da página. O conteúdo aparece depois que a página fica interativa, sem pré-renderização. Bibliotecas que registram elementos próprios (`customElements`) ainda não são traduzidas, e o comando `convert --package` ainda não gera componentes tipados para Svelte, Angular e JavaScript puro. Para Vue, veja [Pacotes Vue](conversao.md#pacotes-vue).
