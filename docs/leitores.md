# Leitores de código-fonte

O que cada leitor aceita quando a entrada é uma pasta com o código da biblioteca.

[Voltar ao README](../README.md)

## Composição e identidade

Componentes locais podem receber parâmetros e conteúdo pelo slot padrão. O emissor converte `children` em `RenderFragment` e usa o conteúdo de reserva quando o fragmento está ausente. Um componente bloqueado impede a geração dos pais que dependem dele.

```tsx
export function Row({label}: {label: string}) {
  return <input data-id={label}/>;
}
export function Panel({items, mounted, hidden}: {
  items: string[]; mounted: boolean; hidden: boolean
}) {
  return <section hidden={hidden}>
    {mounted && <div>{items.map(item => <Row key={item} label={item}/>)}</div>}
  </section>;
}
```

O modelo v1 representa a montagem com `conditional` e a repetição com `keyed-list`. O parâmetro `text-list` gera `IReadOnlyList<string>`. Cada item precisa ter valor único e servir como chave explícita do elemento ou componente raiz. O Blazor usa `@key` para preservar a instância quando a posição muda. A renderização sinaliza `duplicate-key` para chaves repetidas.

O atributo `hidden` mantém os filhos montados. Quando `mounted` fica falso, o bloco `@if` remove as instâncias. A lista deve ser consumida no componente que a recebe. Repasse de listas para outro componente local, listas de objetos, chaves por índice e templates com contexto desconhecido continuam fora do subconjunto suportado.

## Estado local e valores controlados

O leitor converte `useState` importado de `react` quando o valor inicial é um literal booleano ou um parâmetro booleano. O estado vira um campo privado da instância, preenchido em `OnInitialized`. Mudar o parâmetro inicial depois da montagem não altera a escolha local.

```tsx
import { useState } from "react";

export function Local({initial}: {initial: boolean}) {
  const [active, setActive] = useState(initial);
  return <button onClick={() => setActive(!active)}>{active ? "Sim" : "Não"}</button>;
}
export function Controlled({value, onValueChange}: {
  value: boolean; onValueChange: (next: boolean) => void
}) {
  return <button onClick={() => onValueChange(!value)}>{value ? "Sim" : "Não"}</button>;
}
```

No componente controlado, o clique solicita a mudança por `EventCallback<bool>` e o pai decide se a aceita. Um callback com o nome `on<Valor>Change` gera `OnValueChange`. Com o nome `on<Valor>Changed`, o parâmetro gerado é `ValueChanged` e aceita `@bind-Value`.

O modelo v1 registra os estados em `states`, os callbacks booleanos como `flag-event` e a inversão no campo `toggle` do evento. O único handler inline aceito é a inversão do próprio valor em `onClick`, sem argumentos ou outras ações. `preventDefault`, `stopPropagation`, atualização funcional e valores fixos geram `opaque-handler` e bloqueiam o componente. Em um consumidor Blazor, use `@onclick:preventDefault` e `@onclick:stopPropagation` no elemento que recebe o evento.

Efeitos como `useEffect` geram `unknown-hook`, porque ainda não há tradução para o descarte. Setters e callbacks usados fora de um handler, inclusive em temporizadores e funções auxiliares, geram `render-action`.

## Números e dados estruturados

Em conteúdo JSX e atributos de texto, o leitor aceita números e caminhos estáticos até campos de texto ou número de um objeto ou lista tipada.

```tsx
export function Summary({ row, amount }: {
  row?: { cells: { label: string }[] };
  amount: number;
}) {
  return <span title={row?.cells[0]?.label}>{amount}</span>;
}
```

O componente Blazor recebe `Amount` como `double` e `Row` como `System.Text.Json.JsonElement?`. O consumidor pode usar `JsonSerializer.SerializeToElement` para preparar o objeto. Os nomes dos campos diferenciam maiúsculas de minúsculas. Um caminho ausente produz texto vazio ou omite o atributo. Números usam ponto decimal mesmo com uma cultura que usa vírgula.

O modelo de componentes v1 inclui os parâmetros `number` e `data` e as expressões de exibição `number-text` e `data-text`. O emissor inclui os métodos C# auxiliares nos componentes que declaram esses parâmetros. Chaves calculadas, acesso a métodos, valores padrão desses tipos e expressões aritméticas gerais continuam fora desse subconjunto.

## Semântica e acessibilidade

Atributos `aria-*` e `data-*`, `draggable`, `spellCheck` e `contentEditable` recebem o texto `true` ou `false`, como no React. Um parâmetro opcional ausente omite o atributo. Atributos de presença, como `disabled` e `hidden`, continuam booleanos. Um booleano em outro atributo, como `title`, gera `unsupported-attribute`.

```tsx
import { useId, useState } from "react";

export function Disclosure({title}: {title: string}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <div>
    <button aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}>{title}</button>
    <div id={`${id}-panel`} hidden={!open}>Conteúdo</div>
  </div>;
}
```

`useId` gera um identificador diferente em cada instância. Um `id` literal é preservado e se repete quando o componente aparece mais de uma vez, como na origem. O valor muda entre a pré-renderização e a renderização interativa, por isso não deve ser usado em testes ou CSS.

O leitor aceita `!`, `&&` e `||` entre booleanos, números literais em atributos como `tabIndex={0}` e template literals com parâmetros de texto obrigatórios. Foco programático com `useRef` ainda gera `opaque-handler`.

## Estilos, temas e variantes

O comando `--styles` recebe um JSON com o CSS da biblioteca e, em `components`, o documento produzido por `--component`. A saída contém o CSS isolado, o inventário e os diagnósticos. O emissor Razor recebe o mesmo escopo.

```powershell
$inspector = "tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll"
$tsx = Get-Content ./Button.tsx -Raw
$document = $tsx | node src/Transpiler.Tsx/cli.js --component
$document | dotnet $inspector --razor --scope minha-ui
@{ css = [IO.File]::ReadAllText("$PWD/theme.css"); components = ($document | ConvertFrom-Json) } |
    ConvertTo-Json -Depth 100 | node src/Transpiler.Tsx/cli.js --styles --scope minha-ui
```

Cada elemento gerado recebe `data-ui="minha-ui"`. O CSS usa esse atributo dentro de `:where()`, que preserva a especificidade e a ordem das regras. O conteúdo que o consumidor projeta em um slot não recebe o atributo. Camadas e animações ganham o escopo no nome para evitar conflitos.

Regras de `:root`, `html` e `body` chegam à raiz dos componentes em uma camada de prioridade mínima, com as propriedades herdáveis e os tokens. As demais, como margem e grade da página, aparecem em `pageStyles` e ficam fora do CSS. Para substituir um token, defina a variável com o escopo em qualquer elemento ancestral. O token `--accent` aceita `--minha-ui-accent`.

O inventário lista tokens, temas, condições de mídia, estados, animações, recursos e classes. Um CSS com `@import "tailwindcss"` é compilado com o Tailwind 4.3.5 a partir das classes encontradas. `unmatchedClasses` mostra as classes sem regra correspondente. Plugins e arquivos de configuração do Tailwind não são executados e geram `unsupported-tailwind`.

O leitor TSX resolve variantes finitas em comparações com `===`, em template literals e em mapas constantes do módulo.

```tsx
const sizes = { sm: "p-1", lg: "p-6" } as const;

export function Button({size = "sm", active}: {size?: "sm" | "lg"; active: boolean}) {
  return <button className={`btn ${sizes[size]} ${active ? "on" : "off"}`}>OK</button>;
}
```

Classes montadas com valores desconhecidos geram `dynamic-class`. Seletores que não podem ser isolados, imagens e fontes não resolvidas e mudanças no tamanho de fonte da raiz também geram diagnósticos. O isolamento protege os elementos do consumidor. Regras globais do consumidor, como `h1 { color: green }`, ainda alcançam os componentes, e propriedades que a biblioteca não declara continuam sendo herdadas da página.

## Transições e animações

Transições e `@keyframes` continuam em CSS, com a mesma curva, duração, atraso e regra de movimento reduzido. O nome de cada animação ganha o escopo da biblioteca, também quando aparece em um atributo `style` do HTML ou do Vue.

Os leitores React, Vue e HTML convertem `elemento.animate(quadros, opcoes)` dentro de um evento. A animação roda no navegador pela Web Animations API, e a mudança de estado e o evento continuam em C#.

```tsx
const dot = useRef<HTMLElement>(null);
function run() {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dot.current?.animate([{ scale: 1 }, { scale: 1.6 }], { duration: 300, easing: "ease-out" });
  }
  setActive(!active);
}
```

Quadros e opções precisam ser valores fixos ou constantes. São aceitos `duration`, `delay`, `endDelay`, `easing`, `iterations`, `iterationStart`, `direction` e `fill`. A biblioteca recebe um arquivo `motion.js` somente quando um componente precisa dele. O arquivo é carregado depois da renderização interativa e liberado na remoção do componente.

| Código | Motivo |
|---|---|
| `unsupported-easing` | A curva é uma função ou não existe em CSS |
| `unsupported-animation` | Os quadros, as opções ou o elemento não podem ser lidos, ou o código controla a animação depois de iniciá-la |
| `script-required` | O componente precisa de JavaScript e a conversão usou `--no-js` |

Com `convert --no-js`, a biblioteca gerada não tem JavaScript próprio. Componentes que usam `animate` ficam bloqueados, e os demais são convertidos. Animações repetidas em uma lista ainda não são convertidas.

## Ponteiro, molas e arraste

Os leitores React e Vue convertem elementos `motion` que usam `useMotionValue`, `useSpring` ou `drag`, importados de `motion/react`, `framer-motion` ou `motion-v`. A biblioteca gerada não depende desses pacotes. O mesmo `motion.js` local calcula o movimento a cada quadro, sem chamadas ao C#.

```tsx
const x = useMotionValue(0);
const springX = useSpring(x, { stiffness: 150, damping: 15, mass: 0.1 });

<motion.button
  style={{ x: springX }}
  onPointerMove={event => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    x.set((event.clientX - left - width / 2) * 0.4);
  }}
  onPointerLeave={() => x.set(0)}
/>
```

| Recurso | O que é convertido |
|---|---|
| Molas | `stiffness`, `damping`, `mass`, `restSpeed` e `restDelta`, com a velocidade mantida quando o destino muda |
| Ponteiro | Cálculos com a posição do ponteiro, a caixa do próprio elemento, constantes e `Math.min`, `Math.max` e `Math.abs` |
| Arraste | `drag`, `dragConstraints`, `dragElastic`, `dragMomentum`, `dragSnapToOrigin` e `dragTransition` |
| Eventos | `onDragStart` e `onDragEnd` sem argumentos chamam o C#; o movimento fica no navegador |

O movimento começa depois da renderização interativa. O arraste continua quando o ponteiro sai do elemento. Cancelamento, redimensionamento e remoção do componente encerram ou ajustam o gesto.

| Código | Motivo |
|---|---|
| `unsupported-spring` | A mola usa duração, `bounce` ou um valor que não pode ser lido, e não há equivalente exato |
| `unsupported-gesture` | O gesto usa outro recurso da Motion, um valor vindo de parâmetro ou um elemento dentro de lista, condição ou outro componente |
| `script-required` | A conversão usou `--no-js` |

Animações `animate` e `while*` da Motion e código de ponteiro escrito à mão ainda não são convertidos.

## Bibliotecas HTML, CSS e JavaScript

O comando `convert` também lê arquivos `.html`. Cada `<template>` com `id` vira um componente. Um arquivo sem templates e sem `<html>` vira um componente com o nome do arquivo. Um `<slot>` sem nome recebe o conteúdo do consumidor.

```js
import markup from "./catalog.html";

const page = new DOMParser().parseFromString(markup, "text/html");
const create = id => page.getElementById(id).content.firstElementChild.cloneNode(true);
const button = create("action");
const panel = create("panel");

button.addEventListener("click", () => {
  panel.hidden = !panel.hidden;
  button.setAttribute("aria-expanded", String(!panel.hidden));
  document.dispatchEvent(new CustomEvent("panel-toggle", { detail: !panel.hidden }));
});
```

O leitor reconhece um conjunto fechado de instruções, sem executar a biblioteca. São aceitos `cloneNode`, `append`, `addEventListener`, `if`, funções locais, `classList`, `textContent`, `hidden`, `disabled` e leitura ou troca de atributos. Ele simula o primeiro e o segundo clique. Se o segundo voltar ao estado inicial, as diferenças viram estado booleano do componente. Um `CustomEvent` vira um `EventCallback`, como `OnPanelToggle`, e informa o novo valor quando `detail` acompanha o estado.

Qualquer outra instrução, como `innerHTML`, laços, temporizadores, `fetch` ou inclusão de elementos durante um clique, bloqueia os componentes alcançados pelo script e indica a linha em `unsupported-script`, `dom-mutation` ou `unsupported-state-change`. Atributos como `onclick` geram `inline-handler`, e blocos `<style>` geram `unsupported-style`.

## Bibliotecas Vue

O comando `convert` lê componentes `.vue` com `<script setup>`, em JavaScript ou TypeScript.

| Vue | Blazor |
|---|---|
| `defineProps` com texto, booleano ou lista de textos | Parâmetros, com os padrões de `withDefaults` |
| `defineEmits(["row-close"])` | `EventCallback OnRowClose` |
| `update:open` com valor booleano | `EventCallback<bool> OpenChanged`, compatível com `@bind-Open` |
| `ref(false)` alternado por um clique | Estado local |
| `v-if`, `v-else-if`, `v-else` | Elementos incluídos e removidos. Cada ramo recomeça com estado novo |
| `v-show` | Elemento mantido, com `display: none` |
| `v-for="item in items" :key="item"` | Lista com chave |
| `<slot />` | `ChildContent` |
| `<style scoped>` | Mesmo escopo, com um atributo por componente |

`computed`, `useId`, classes em objeto ou lista e textos interpolados também são lidos quando usam apenas valores conhecidos.

Outras construções bloqueiam o componente e aparecem no relatório com a linha de origem. É o caso de diretivas personalizadas (`custom-directive`), `watch` e `onMounted` (`unsupported-effect`), `v-model`, `v-html` e modificadores como `.prevent`, slots nomeados, Options API, estados que não são booleanos, Sass e CSS modules. Atributos que o componente filho não declara geram `fallthrough-attribute`. Um estilo com escopo que também alcança a raiz de um componente filho gera `scoped-child-root`.

## Bibliotecas Svelte

O leitor usa o parser do Svelte 5 para inspecionar arquivos `.svelte`. Exporte cada componente pela entrada da biblioteca, por exemplo `export { default as ActionButton } from "./ActionButton.svelte"`.

```svelte
<script lang="ts">
  let { open, onToggle }: { open: boolean; onToggle: () => void } = $props();
</script>
<button type="button" aria-expanded={open} onclick={onToggle}>
  {open ? "Fechar" : "Abrir"}
</button>
```

O subconjunto inclui propriedades de texto e booleanas com tipos inline, valores padrão literais, callbacks, estado booleano com `$state`, condicionais, composição por importação padrão e CSS externo. Estilos locais com escopo, slots, efeitos, HTML bruto e handlers arbitrários geram diagnósticos. O [catálogo Svelte](../tests/catalogs/proofs/svelte) exercita essas primitivas em cinco componentes.

## Bibliotecas Angular

O leitor usa o compilador do Angular 22 para analisar arquivos `.component.ts` que importam `@angular/core`. O código da biblioteca não é executado. Outros arquivos com esse nome continuam sendo lidos como TypeScript.

```ts
@Component({
  standalone: true,
  selector: "ui-action",
  template: `<button type="button" [attr.aria-expanded]="open" (click)="toggle.emit()"><ng-content></ng-content></button>`
})
export class Action {
  @Input({ required: true }) open!: boolean;
  @Output() toggle = new EventEmitter<void>();
}
```

O subconjunto inclui componentes standalone com um seletor de elemento e template inline, `@Input` de texto e booleano, `@Output` com `void` ou `boolean`, estado booleano que alterna, composição por `imports` e um `ng-content`. O elemento do seletor permanece na saída. O estilo vem de arquivos CSS externos. Módulos, serviços, diretivas como `*ngIf`, blocos `@if`, pipes, signals, `styles` e Shadow DOM geram diagnósticos.

## Como acrescentar um leitor

1. Declare nome, versão, evidência de extensão, capacidades, dependências e esquema compatível em [reader-registry.js](../src/Transpiler.Tsx/reader-registry.js). Maior prioridade vence. Duas declarações com a mesma evidência e prioridade são rejeitadas.
2. Ligue a descoberta de imports e exports ao inventário e inclua a extensão na resolução local. Registre o leitor confiável em `componentReaders` de [resources.js](../src/Transpiler.Tsx/resources.js). O pacote inspecionado não pode registrar extensões.
3. Retorne `document` no esquema v1 e `targets` com o identificador e os parâmetros de cada componente. Para uma regra nova, use nós tipados e informe o trecho de origem quando a tradução falhar. O campo `readers` de `source.lock.json` identifica os leitores utilizados. As versões de suas dependências ficam em `tools`.
4. Teste entradas positivas, referências entre arquivos e recusas sem executar o código de entrada. Para uma prova de equivalência, adicione controles próprios em `tests/catalogs/proofs`, empacote a referência e compare os mesmos parâmetros, eventos e cenários com a saída Blazor.
