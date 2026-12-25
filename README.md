<h1><img src="assets/logo.svg" alt="Razorize" width="420" /></h1>

Transpilador em C# para converter componentes de bibliotecas de interface em componentes Blazor. O objetivo é preservar estrutura, estilos e comportamento e gerar código Razor editável.

O Razorize é um projeto independente, sem vínculo com a Microsoft. Os nomes internos do código continuam como `Transpiler`.

## Usar no terminal

Instale o comando `razorize` uma vez. É preciso ter o Node.js e o SDK do .NET 11.

```powershell
dotnet build tools/Transpiler.Inspect -c Release
cd src/Transpiler.Tsx
npm ci --ignore-scripts
npm link --ignore-scripts
```

Depois, `razorize` abre a tela em qualquer pasta. Digite `help` para ver os comandos, `help convert` para os detalhes de um deles e `sair` para fechar. Os comandos também funcionam direto.

```powershell
razorize help
razorize convert ./minha-biblioteca --out ./saida --name MinhaUI
```

| Comando | Uso |
| --- | --- |
| `convert` | Converte uma biblioteca em componentes Blazor |
| `inspect` | Mostra o que existe em uma biblioteca |
| `verify` | Compara a biblioteca gerada com a original |
| `fetch` | Baixa uma versão fixa de uma biblioteca |
| `resources` | Lista estilos, imagens, fontes e licenças |

No terminal, o resultado é um resumo. Com `--json`, ou quando a saída é enviada a outro programa, ele sai em JSON. `npm unlink --global transpiler-tsx` remove o comando.

## Arquitetura

O núcleo trabalha com uma representação intermediária tipada. Os leitores traduzem os conceitos de cada tecnologia de origem para essa representação. As operações de análise percorrem o modelo antes da geração de Razor.

## Estado do projeto

O núcleo representa expressões tipadas e componentes sem depender de Razor, JSX ou JSON. Os analisadores coletam referências, preservam diagnósticos e comparam a semântica de origens distintas. O emissor Razor consome o mesmo modelo e gera componentes Blazor para os elementos e expressões suportados.

## Modelo intermediário de componentes

`Transpiler.Core.Components` define o modelo tipado independente de framework (`ComponentModule`, `ComponentModel`, `ComponentParameter`, `UiNode`, `UiAttributeBinding`, `AttributeValue`, `UiEvent`, `UiDiagnostic` e `SourceSpan`). `AttributeValue` diferencia explicitamente texto literal (`LiteralText`), valor calculado (`TextExpression`/`FlagExpression`), inexistência (`Absent`), vazio (`Empty`), falso (`Flag(false)`) e recurso opaco (`Opaque`).

`Transpiler.Json.ComponentReader` lê o contrato JSON UTF-8 versionado separadamente do contrato de expressões (`componentSchemaVersion: 1` e `expressionSchemaVersion: 1`, com limite de 96 níveis JSON no documento), reutilizando a validação estrita de expressões v1 (`ExpressionReader` continua aceito sem alterações). Identidades repetidas (`duplicate-id`), referências sem destino (`unknown-reference`), atributos incompatíveis (`incompatible-attribute`), versões não reconhecidas (`unsupported-version`), ciclos em valores padrão e chaves duplicadas (`duplicate`) são rejeitados sem ecoar valores literais, enquanto diagnósticos de recursos opacos são preservados.

`ComponentEquivalence.AreEquivalent` permite comparar dois modelos produzidos por origens distintas (como TSX e Vue), ignorando intervalos de origem e identificadores internos de nós/componentes e resolvendo referências entre componentes pelo nome exportado de destino.

## Leitor React e TSX para componentes

Use `--component` (com `--source <arquivo>` opcional) em `src/Transpiler.Tsx/cli.js` para converter componentes funcionais TSX com props, valores padrão, spread suportado, `children`, HTML/SVG, aliases de exportação e símbolos importados para o documento JSON v1 aceito por `Transpiler.Json.ComponentReader`.

```powershell
$tsx | node src/Transpiler.Tsx/cli.js --component --source src/ActionButton.tsx | dotnet tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll --component
```

O leitor preserva ordem de precedência dos atributos (expandindo spreads com conjunto finito de chaves conhecido e mantendo spreads desconhecidos como opacos na posição original), conserva handlers de eventos (referência de parâmetro como `UiEvent` ou handler inline como `opaque-handler`), traduz `children` para `SlotNode("default")` traduz `useState` booleano para estado local e `useId` para um identificador por instância, diagnostica os demais hooks (`unknown-hook`), funções de renderização (`unknown-render-function`) e componentes importados externos (`external-component`) sem executar o módulo React.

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

## Gerar um componente Razor

Execute na raiz com o SDK .NET 11 e Node.js. O exemplo gera um botão e salva o arquivo em uma nova pasta.

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
npm.cmd --prefix src/Transpiler.Tsx ci --ignore-scripts
dotnet build tools/Transpiler.Inspect -c Release
$tsx = @'
export function ActionButton({label, active}: {label: string; active: boolean}) {
  return <button disabled={active}>{active ? "Aguarde" : label}</button>;
}
'@
$inspector = "tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll"
$json = $tsx | node src/Transpiler.Tsx/cli.js --component | dotnet $inspector --razor
$result = $json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { $result.diagnostics; throw "Falha na conversão" }
$output = New-Item -ItemType Directory -Path ./Generated -ErrorAction Stop
foreach ($file in $result.files) {
    [IO.File]::WriteAllText((Join-Path $output.FullName $file.relativePath), $file.content)
}
```

Em um projeto Blazor, importe `@using Generated.Components` e use `<ActionButton Label="Enviar" Active="false" />`. O namespace pode ser configurado pela API C# com `RazorEmitter.Emit(module, new RazorEmitOptions("MinhaApp.Componentes"))`.

O comando retorna JSON com os arquivos em memória, o mapa de parâmetros e os diagnósticos com a posição de origem. Cada export recebe o estado `complete` ou `blocked`. Um export bloqueado não produz arquivo. Os demais permanecem disponíveis no resultado. O processo retorna 1 quando há diagnósticos.

O emissor trata texto, atributos booleanos, referências tipadas, condicionais e alguns eventos com `EventCallback`. Valores de texto passam pela codificação do Blazor. A geração não sanitiza URLs ou CSS. Scripts e expressões opacas ficam bloqueados. A suíte de integração compila os arquivos em um consumidor independente e verifica o HTML com `HtmlRenderer`.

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

## Estilos, temas e variantes

O comando `--styles` recebe um JSON com o CSS da biblioteca e, em `components`, o documento produzido por `--component`. A saída contém o CSS isolado, o inventário e os diagnósticos. O emissor Razor recebe o mesmo escopo.

```powershell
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

## Imagens, fontes e licenças

O comando `resources` percorre uma biblioteca local, resolve imagens e fontes usadas em CSS e em imports TSX e devolve um JSON. Ele não copia arquivos, não altera a origem e não acessa a rede.

```powershell
node src/Transpiler.Tsx/cli.js resources ./minha-biblioteca --scope minha-ui
```

Cada item de `resources` informa o nome de saída, o SHA-256, o tamanho e as origens com licença, autoria e pacote. O nome inclui parte do hash. Arquivos idênticos geram uma saída, e ícones com o mesmo nome e bytes distintos permanecem separados. Os arquivos CSS são convertidos juntos, na ordem de import, e saem em `style`. Assim, um token, uma fonte ou uma animação pode ser declarado em um arquivo e usado em outro. O CSS aponta para `assets/` e o Razor para `_content/<escopo>/assets/`.

A licença vem de um arquivo `.license` ao lado do recurso, no formato REUSE, ou do `package.json` mais próximo. `missing-license` indica ausência de licença, e `license-review` indica uma expressão SPDX fora da lista de licenças reconhecidas. `notices` reúne os textos de licença dos pacotes. O campo `isDistributable` fica falso quando há qualquer diagnóstico. A verificação lê a licença declarada e não substitui uma revisão jurídica.

Famílias declaradas em `@font-face` e IDs de SVG embutido recebem o escopo no nome. As fontes usadas sem declaração aparecem em `fonts.external`. Endereços remotos geram `external-url`, e SVGs com scripts ou eventos geram `embedded-script`.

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

## Exemplo

```csharp
using Transpiler.Core.Analysis;
using Transpiler.Core.Expressions;

var color = new ConditionalExpression<string>(
    new Reference<bool>("isActive"),
    new Literal<string>("green"),
    new Literal<string>("red"));

var references = color.Accept(new ReferenceCollector());
Console.WriteLine(string.Join(", ", references)); // isActive
```

O coletor preserva a ordem e as ocorrências repetidas. A resolução de escopos do TSX acontece no leitor, antes de qualquer geração de código.

## Obtenção de uma revisão fixa

`fetch` prepara arquivos para o inventário local. A etapa de rede é explícita. Use origens HTTPS confiáveis e uma pasta de cache local e privada. O exemplo recebe a URL, o commit Git completo, o pacote e a versão exata em variáveis do PowerShell.

```powershell
$cli = "src/Transpiler.Tsx/cli.js"
$git = node $cli fetch git $url --commit $commit --cache ./cache | ConvertFrom-Json
if ($LASTEXITCODE) { throw "Falha na obtenção Git" }
$npm = node $cli fetch npm $pacote --version $versao --cache ./cache | ConvertFrom-Json
if ($LASTEXITCODE) { throw "Falha na obtenção npm" }
$origem = node $cli fetch offline $npm.manifestPath --sha256 $npm.sha256 | ConvertFrom-Json
if ($LASTEXITCODE) { throw "O cache não confere com o manifesto" }
node $cli inspect $origem.folder
```

Guarde `manifestPath` e `sha256` fora do cache em local confiável. O modo offline verifica o manifesto e o conteúdo local, inclusive inclusões, remoções e alterações. Use a pasta devolvida com `convert`. Cada obtenção cria uma pasta independente. Evite gravações concorrentes.

- Git requer um commit de 40 dígitos hexadecimais minúsculos acessível pelo servidor. A ferramenta lê os blobs sem checkout e recusa links e submódulos.
- npm consulta o registro público por padrão e aceita `--registry https://registro.exemplo/`. O arquivo precisa estar na mesma origem do registro e corresponder ao SHA-512 publicado. A primeira obtenção depende dos metadados do registro. Não são aceitos redirecionamentos, credenciais na URL, intervalos de versões ou tags.
- A ferramenta não executa scripts de instalação e não baixa dependências ausentes. Dependências presentes na árvore entram no inventário. Uma página de demonstração sem componentes exportáveis ou uma distribuição contendo apenas JavaScript compilado pode resultar em `no-exportable-source`.
- Os limites incluem 8.000 entradas, 16 MiB de pacote npm comprimido e 64 MiB para o tar expandido ou conteúdo Git. O download inicial de objetos Git pode exigir espaço adicional. A triagem estrutural da origem não garante que a conversão ou a comparação será aprovada.

## Inventário de bibliotecas locais

Instale as dependências do leitor uma vez e informe a pasta da biblioteca. O comando escreve JSON na saída padrão. Ele lê arquivos locais sem executar o código da biblioteca, baixar pacotes ou escrever na origem.

```powershell
npm.cmd --prefix src/Transpiler.Tsx ci --ignore-scripts
node src/Transpiler.Tsx/cli.js inspect ./minha-biblioteca
node src/Transpiler.Tsx/cli.js inspect ./minha-biblioteca --select Button --select Card
```

A entrada vem de `exports["."]`, `exports` simples, `module`, `main` ou de um arquivo `index`. O leitor acompanha imports e reexports estáticos de módulos ES, aliases em `tsconfig.json` e pacotes já presentes em `node_modules` dentro da raiz. Links simbólicos e junções internos são recusados por precaução.

Sem seleção, o inventário inclui todos os exports e as dependências da entrada. Cada `--select` escolhe um nome público. A seleção descarta imports usados exclusivamente para reexportar outros nomes e preserva imports de efeito colateral, de namespace ou com uso local explícito. O comando pode ler módulos fora da seleção para descobrir nomes disponíveis. Usos implícitos introduzidos por transformações como a de JSX clássico podem passar despercebidos.

Use a grafia exata dos arquivos, inclusive no Windows. Se o arquivo pedido não existir, um import terminado em `.js` também procura `.ts` e `.tsx`, enquanto `.jsx` procura `.tsx`. Candidatos concorrentes geram `ambiguous-module`. Uma barra final indica uma busca pelo `index` do diretório.

O relatório v1 lista `exports`, `selected`, versões de pacotes e `modules`. Cada módulo informa caminho relativo, leitor escolhido pela extensão, tamanho em bytes, revisão SHA-256 e dependências diretas. A lista inclui as dependências transitivas uma vez. Componentes e CSS idênticos da mesma versão de um pacote, instalados em pastas diferentes, contam como um só. O código de saída 1 indica falha ou diagnóstico, inclusive ciclo, ambiguidade, versão conflitante ou import ausente. Consulte `diagnostics` antes de consumir um inventário parcial.

O suporte a HTML, Vue e CSS cobre referências literais simples em atributos, blocos de script e estilo, `@import` e `url()`. A análise ainda não resolve CommonJS, imports dinâmicos, plugins de bundlers ou todas as condições e padrões de `exports`.

## Inspeção de conteúdo TSX

O leitor em Node usa o parser do TypeScript para extrair uma expressão sem executar o módulo. O utilitário `Transpiler.Inspect` lê o documento JSON pela entrada padrão, valida os tipos em C# e escreve as referências como uma lista JSON.

Exemplo em PowerShell com Node.js 26 e SDK .NET 11, a partir da raiz do repositório.

```powershell
npm.cmd --prefix src/Transpiler.Tsx ci --ignore-scripts
dotnet build Transpiler.sln -c Release
$tsx = @'
export function Botao({ ativo, rotulo }: { ativo: boolean; rotulo: string }) {
  return <button>{ativo ? rotulo : "Desativado"}</button>;
}
'@
$tsx | node src/Transpiler.Tsx/cli.js | dotnet tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll
```

Resultado esperado — `["ativo","rotulo"]`. Para ver a árvore intermediária, execute apenas `$tsx | node src/Transpiler.Tsx/cli.js`. Os dois processos recebem UTF-8. Em Windows PowerShell, defina `$OutputEncoding = [System.Text.UTF8Encoding]::new($false)` antes de enviar texto com acentos.

O modo padrão aceita uma função exportada com propriedades obrigatórias tipadas inline e apenas um retorno JSX. O acesso pode ser direto (`props.rotulo`) ou por desestruturação, inclusive com renomeação (`{ rotulo: label }`). O JSON v1 preserva o nome externo `rotulo`. O elemento deve ter uma única expressão de conteúdo e nenhum atributo. São aceitos parênteses, literais de texto e booleanos e condicionais aninhadas. Não há conversão da tag, de estilos ou de eventos nesta etapa.

Em caso de falha, o leitor retorna código de saída 1 e escreve um diagnóstico JSON em stderr com código, mensagem, linha e coluna a partir de 1. Nenhum documento parcial é enviado ao próximo processo.

## Escopos e origem dos valores

Use `--bindings` para inspecionar declarações e usos em funções e blocos. Esse relatório possui formato próprio e não deve ser enviado ao leitor JSON v1.

```powershell
@'
export function Botao(props: { rotulo: string }) {
  const { rotulo: label } = props;
  const texto = label;
  const mensagem = texto;
  return <button>{mensagem}</button>;
}
'@ | node src/Transpiler.Tsx/cli.js --bindings
```

Em `declarations`, cada declaração tem um `id` igual à posição inicial do identificador em unidades UTF-16, a partir de zero, dentro do arquivo analisado. Em `uses`, a chave `declaration` aponta para esse ID. Linha e coluna começam em 1. Nomes iguais em blocos distintos têm IDs diferentes.

No exemplo, o uso de `mensagem` aponta para a declaração local. O campo `initialFrom` identifica a declaração copiada diretamente, aqui `texto`. O campo `initialProperty` identifica a propriedade de origem, aqui `rotulo`. Esses campos registram a inicialização, sem presumir atualização reativa. A análise interrompe a propagação ao copiar de um `let` e registra atribuições simples como escritas.

O analisador aceita declarações locais inicializadas com `const` ou `let`, blocos e funções internas declaradas com parâmetros simples. Ele separa a captura por uma função da leitura imediata antes da inicialização. Chamadas, acesso por índice e dependências desconhecidas geram diagnósticos. O relatório não executa funções, não simula o fluxo de controle e não elimina variáveis locais.

## Otimização opcional

O leitor mantém o comportamento padrão sem opções. Use `--optimize` para propagar cópias estáveis e literais de texto ou booleanos antes de gerar o JSON v1. Para examinar as mudanças, use `--optimization-report` separadamente.

```powershell
$tsx = @'
export function Botao({ ativo, rotulo }: { ativo: boolean; rotulo: string }) {
  const texto = rotulo;
  const mensagem = texto;
  const alternativa = "Desativado";
  return <button>{ativo ? mensagem : alternativa}</button>;
}
'@
$tsx | node src/Transpiler.Tsx/cli.js --optimization-report
$tsx | node src/Transpiler.Tsx/cli.js --optimize | dotnet tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll
```

O relatório contém o TSX resultante em `source`, as decisões em `changes` e as restrições em `diagnostics`. Neste exemplo, duas cópias e um literal são substituídos. O coletor C# recebe uma expressão com as referências `["ativo","rotulo"]`. Em cada mudança, `declaration`, `origin` e `uses` apontam para o início da declaração, da expressão propagada e dos usos no TSX original, em unidades UTF-16 a partir de zero.

A etapa atua sobre declarações simples em um único bloco com retorno JSX. Mantém leituras de propriedades, variáveis mutáveis e cálculos cujo custo não é conhecido. Em `const valor = obter(); const copia = valor;`, a cópia pode virar uma leitura de `valor`, preservando a chamada original. Chamadas externas simples sem argumentos são registradas como opacas. Estruturas fora do subconjunto, como blocos aninhados ou cálculos aritméticos, impedem a transformação do trecho.

O relatório serve para inspeção local e pode incluir o código de entrada. Se restarem declarações ou operações incompatíveis com o formato v1, `--optimize` falha sem emitir JSON parcial. Os diagnósticos da leitura final referem-se ao TSX resultante.

## Entrada JSON de expressões

O projeto `Transpiler.Json` recebe um documento UTF-8 e constrói a árvore tipada sem executar a expressão. A versão 1 aceita literais, referências e condicionais de texto ou booleanos.

```csharp
using Transpiler.Core.Analysis;
using Transpiler.Json;

var json = """
    {
      "schemaVersion": 1,
      "parameters": { "isActive": "boolean", "label": "string" },
      "resultType": "string",
      "expression": {
        "kind": "conditional",
        "condition": { "kind": "reference", "name": "isActive" },
        "whenTrue": { "kind": "reference", "name": "label" },
        "whenFalse": { "kind": "literal", "value": "Indisponível" }
      }
    }
    """u8.ToArray();

if (ExpressionReader.Read(json) is ExpressionDocument.Text text)
{
    var names = text.Root.Accept(new ReferenceCollector());
    Console.WriteLine(string.Join(", ", names)); // isActive, label
}
```

O resultado é `ExpressionDocument.Text` ou `ExpressionDocument.Flag`, conforme o tipo declarado. Cada documento tem sua própria tabela de parâmetros. Os nomes diferenciam maiúsculas de minúsculas, começam por letra ASCII ou sublinhado e admitem dígitos ASCII nas demais posições.

A condição exige um booleano. Os dois ramos devem coincidir com o tipo de resultado, mesmo quando a condição é constante. O limite é de 32 níveis de expressão, contando a raiz. Campos extras e nomes duplicados são rejeitados.

Em caso de falha, `ExpressionReadException` fornece `Code` e `Path`. Os códigos são `invalid-json`, `duplicate`, `structure`, `unknown-reference`, `type` e `depth`. Uma condição textual, por exemplo, produz `type` em `$.expression.condition`.

## Converter uma biblioteca

O comando `convert` gera uma Razor Class Library a partir de uma biblioteca local em React, Vue, Svelte, Angular ou HTML com CSS e JavaScript. Compile o emissor uma vez antes de usar.

```powershell
dotnet build tools/Transpiler.Inspect -c Release
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI
```

A saída contém o projeto em `src/MinhaUI`, um consumidor de exemplo em `samples/Gallery`, `THIRD-PARTY-NOTICES.txt`, relatórios e `source.lock.json`, com os hashes da entrada, das regras e dos arquivos gerados. O nome define o namespace `MinhaUI.Components` e o escopo `minha-ui`. A biblioteca gerada não depende de Node nem de React.

O comando compila tudo em uma pasta temporária, sem acessar a rede, e só então copia os arquivos para o destino. Se a compilação ou a cópia falhar, a versão anterior permanece. Arquivos que não vieram do conversor são preservados. Se um arquivo gerado foi editado, ou se um arquivo manual ocupa o mesmo caminho, a conversão para e informa `edited-file` ou `manual-file`. Arquivos gerados que deixaram de existir na origem são removidos quando não foram editados.

O código de saída é 0 para conversão completa, 1 para falha de entrada, ferramenta ou conflito e 2 para cobertura incompleta. Com cobertura incompleta, somente os componentes convertidos entram na biblioteca, e `reports/conversion.json` lista os demais exports com o motivo. Pendências de licença não mudam o código de saída, mas deixam `isDistributable` falso.

### Escolher exports e exigir conversão completa

Sem filtro, todos os exports são convertidos. `--select` pode ser repetido e limita a conversão aos exports informados e ao que eles usam. `--strict` só grava a biblioteca se todos os exports escolhidos forem convertidos sem pendências.

```powershell
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI --select Button --select Card --strict
```

Uma coleção pode misturar React, Vue, Svelte, Angular e HTML. A saída do comando e `reports/conversion.json` trazem os campos abaixo.

| Campo | Conteúdo |
|---|---|
| `totals` | Contagem dos exports escolhidos, inclusive os bloqueados |
| `omitted` | Exports deixados de fora por `--select` |
| `included` | Componentes incluídos por dependência e os exports que os exigem em `requiredBy` |
| `input` | Quantidade de arquivos lidos e total em bytes |
| `dependencies` em cada export | Componentes usados direta ou indiretamente |
| `blockedBy` em cada export | Caminho até a dependência que falhou, com código, arquivo e posição |

Uma dependência comum é gerada uma vez, mesmo que a mesma versão do pacote esteja instalada em mais de uma pasta. Se ela falhar, somente os exports que a usam são bloqueados. Um arquivo importado apenas pelo efeito, como `import "./card.css"`, bloqueia os componentes daquele módulo quando não existe. Se o import estiver na entrada da biblioteca, bloqueia todos.

Uma conversão parcial não substitui uma biblioteca que já tem o componente que agora falhou. O comando mantém a versão anterior, retorna 2 e informa `previous-version-kept`. Corrija a origem, escolha os exports com `--select` ou use outra pasta de saída. Um import ausente no mesmo arquivo de um export escolhido também impede a aprovação com `--strict`.

### Atualizar uma biblioteca

Repita o comando com a mesma pasta de saída. `--dry-run` mostra o que mudaria, sem compilar nem gravar.

```powershell
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI --dry-run
```

O campo `changes` compara a origem com o `source.lock.json` da última conversão.

| Campo | Conteúdo |
|---|---|
| `modules` | Arquivos de origem incluídos, alterados e removidos |
| `affected` | Exports que dependem desses arquivos, de forma direta ou indireta. Uma mudança no CSS importado pela entrada, nas regras ou nas ferramentas afeta todos |
| `api` | Componentes e parâmetros incluídos, alterados e removidos. `isBreaking` marca o que exige mudança em quem usa a biblioteca |
| `tokens` | Variáveis de design incluídas, alteradas e removidas, com os valores anterior e novo |
| `files` | Arquivos gerados que mudam. Com `--dry-run`, traz o diff de cada um |

`affected` considera arquivos inteiros. Uma biblioteca gerada antes deste recurso não tem os dados de API e tokens, e esses campos ficam nulos na primeira atualização. Quando nada mudou, os campos ficam vazios e nada é compilado ou gravado.

Se um arquivo gerado foi editado, a conversão para antes de gravar e mostra o `diff`. As linhas com `-` são da versão local e as linhas com `+` são da nova. A versão local é mantida. Para aceitar a nova, apague o arquivo e converta de novo. Para manter a personalização, mova-a para um arquivo próprio.

Durante a gravação, as cópias da versão anterior ficam em `.transpiler-update`. Se o processo for interrompido, a próxima conversão restaura a versão anterior antes de continuar e informa `isRecovered`. Um arquivo editado depois da interrupção não é substituído. Não execute duas conversões na mesma pasta ao mesmo tempo.

Componentes podem usar outros definidos em arquivos diferentes da mesma biblioteca, inclusive por reexports, aliases de `tsconfig.json` e `export default`. Se um deles for bloqueado, os que dependem dele recebem `blocked-component`. Continuam bloqueados por `external-component` os componentes de pacotes ausentes, os usados por namespace, como `<UI.Button>`, e os que fazem parte de um ciclo de imports entre arquivos. Um componente interno, que não é exportado pela entrada, também é gerado quando outro precisa dele.

O projeto gerado referencia `Microsoft.AspNetCore.App` e não funciona em Blazor WebAssembly.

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

Componentes React escritos como classe (`Component` e `PureComponent`) seguem o ciclo de vida do original: estado, `defaultProps`, `contextType`, `ref` para a instância, `shouldComponentUpdate`, `getSnapshotBeforeUpdate` e barreiras de erro. Sem uma barreira na biblioteca, um erro de renderização ou de efeito segue para o `ErrorBoundary` do Blazor. Erros em eventos vão para o console do navegador.

Classes compiladas para ES5 pelo Babel também são lidas. Trechos reservados ao modo de desenvolvimento (`process.env.NODE_ENV`) ficam de fora do resultado.

Datas criadas ou lidas por campos separados, como `new Date(2026, 4, 10)`, usam o fuso do navegador. `Intl` e os métodos `toLocale*` são calculados pelo próprio navegador. Na pré-renderização, vale o fuso do servidor.

Um arquivo CommonJS é carregado inteiro, na primeira vez em que é usado. Templates com tag, rótulos e `Proxy` também são traduzidos.

Ainda não há tradução para decorators nem para classes que estendem uma classe do navegador, como `HTMLElement`. Um recurso do React que o runtime não oferece, como `lazy`, aparece em `issues`. `startTransition` e `useDeferredValue` aplicam a mudança na hora, sem adiar a renderização.

Instruções soltas no topo de um módulo são executadas junto com a variável local que aparece primeiro nelas. As que não citam nenhuma variável do módulo são executadas quando a biblioteca é carregada na página.

Os nomes do navegador aceitos vêm das definições que acompanham o TypeScript. Um nome global criado durante a execução é procurado em `window`.

#### Outros frameworks e JavaScript puro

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

A função devolvida é chamada quando o componente sai da página. O conteúdo aparece depois que a página fica interativa, sem pré-renderização. Bibliotecas que registram elementos próprios (`customElements`) ainda não são traduzidas, e o comando `convert --package` ainda não gera componentes tipados para Svelte, Angular e JavaScript puro. Para Vue, veja [Pacotes Vue](#pacotes-vue).

#### Efeitos e navegador

Depois da renderização, `JsHost` executa em C# os efeitos, os `ref` e os handlers. O acesso a `document`, `window` e aos elementos passa pelo módulo `script-bridge.js`: cada leitura espera a resposta do navegador, e as escritas seguidas são enviadas juntas. A execução só começa com a página interativa. Na pré-renderização, nenhum efeito é executado.

- Efeitos, limpezas e `ref` seguem a ordem do React. A limpeza de um componente removido pode ocorrer antes das limpezas dos componentes que continuam na página.
- `addEventListener`, temporizadores, observadores, `useSyncExternalStore`, `useImperativeHandle`, `Activity` e handlers de captura funcionam. Campos com `value` ou `checked` mantêm o que foi digitado enquanto o evento é processado. Cada tecla recebe o valor e a posição do cursor do momento em que foi pressionada, mesmo com conexão lenta.
- `preventDefault` e `stopPropagation` só têm ação no navegador quando o próprio handler os chama sempre, sem condição. Chamadas condicionais, como as que tratam uma tecla específica, chegam depois que o navegador já executou a ação padrão. Por isso, uma seta usada em um controle também pode rolar a página.
- Uma chamada condicional de `preventDefault` ou `stopPropagation` vale para os handlers dos elementos pais. Listeners nativos em `document` ainda recebem o evento.
- `focus()`, `blur()` e `dispatchEvent` chamados pela biblioteca entregam os eventos aos handlers antes de retornar, como no navegador.
- `createRoot` cria uma raiz extra, desenhada dentro do primeiro componente da biblioteca que estiver na página.
- `createPortal` coloca o conteúdo no elemento de destino. Os eventos sobem pela árvore do React, exceto `mouseenter` e `mouseleave`.
- Se a renderização precisa consultar o navegador, o componente mantém o resultado anterior até a resposta chegar.
- As leituras do navegador são agrupadas: uma consulta traz os outros valores que costumam ser lidos em seguida. Esses valores são descartados a cada alteração na página.
- Cada evento só começa depois que a página termina de responder ao anterior, com limite de 5 segundos.
- Um listener de `mouseup`, `pointerup`, `touchend`, `keyup` ou movimento criado durante um evento também recebe os que ocorreram enquanto o servidor respondia. Assim, soltar o botão logo depois de apertar encerra o arraste. Dos movimentos, só o último é entregue. O mesmo vale para o fim de animações e transições, inclusive quando o listener é criado em um temporizador ou em `requestAnimationFrame`.
- Movimentos do ponteiro, medidas e animações dependem da latência da conexão com o servidor. Teclas pressionadas antes de o foco mudar no navegador vão para o elemento anterior.
- Cada conexão de usuário tem sua própria cópia das variáveis de módulo do pacote original, como cada aba do navegador na versão React. A pré-renderização usa uma cópia separada, descartada ao fim da requisição.

```powershell
node --test src/Transpiler.Tsx/script-translator.test.js
npm.cmd --prefix tests/catalogs ci --ignore-scripts
node --test tests/catalogs/script.test.js
node --test tests/catalogs/effects.test.js
```

O primeiro teste compara os valores calculados pelo Node e pelo C#. O segundo compara o HTML do React e do Blazor, incluindo a atualização de estado após cliques. O terceiro abre os dois no Chromium e compara efeitos, `ref`, portais, foco, digitação e eventos.

### Converter um pacote npm

Com `--package`, o comando `convert` lê o pacote instalado na pasta de entrada e identifica os componentes pelas declarações TypeScript. Para componentes React, instale também `@types/react`.

O conversor também reconhece funções de apresentação que retornam texto sem depender de um framework. A função deve ter nome iniciado por maiúscula, uma assinatura e um único parâmetro do tipo de objeto exportado `NomeDaFuncaoProps`. Uma função `Amount(props: AmountProps): string` gera um componente `Amount`. O Blazor exibe o resultado como texto e escapa marcação HTML.

```ts
export interface AmountProps { label: string; count: number }
export declare function Amount(props: AmountProps): string;
```

O adaptador de tipos reconhece o contrato de cada exportação. O tradutor de scripts usa os módulos fornecidos pelos adaptadores ativos. Um conflito entre contratos gera `ambiguous-component`. Os adaptadores são registrados pelo código do conversor. Pacotes de entrada não executam código de configuração.

#### Exemplo com contexto React

```powershell
node src/Transpiler.Tsx/cli.js convert ./meu-projeto --package @mantine/core --provider MantineProvider --out ./saida --name MantineUI
```

```razor
<MantineProvider>
    <Badge Color="red" Variant="light" Mt="md">Urgente</Badge>
    <Pagination Total="10" DefaultValue="3" OnChange="(double value) => page = value" />
</MantineProvider>
```

- Textos, números e booleanos têm parâmetros próprios. `ReactNode` vira `RenderFragment` e funções `on...` viram `EventCallback`.
- Uma propriedade que aceita texto ou objeto gera dois parâmetros, como `Mt="md"` e `MtObject`. Outros valores usam `object?` e aceitam objetos anônimos, listas e dicionários.
- Atributos HTML e eventos como `@onclick` são repassados ao componente.
- O conteúdo Blazor é convertido em elementos. Assim, componentes que contam ou alteram os filhos continuam funcionando.

Um componente só é convertido quando tudo o que ele alcança tem tradução. Os demais ficam bloqueados em `reports/conversion.json`. O estado `complete` indica que tudo foi traduzido. Ele não comprova que o comportamento foi comparado com o original.

O `MantineProvider` marca o tema quando a página fica interativa. Para evitar uma troca visível na pré-renderização, declare `<html data-mantine-color-scheme="light">`.

O pacote precisa publicar módulos ESM, declarações de tipos e, se tiver estilos, `./styles.css` em `exports`. A opção não aceita `--no-js`.

```powershell
node --test src/Transpiler.Tsx/package-library.test.js
```

#### Pacotes Vue

Instale `vue` junto do pacote. Bibliotecas que exigem `app.use(...)` recebem o plugin em `--plugin`, no formato `módulo#export`.

```powershell
node src/Transpiler.Tsx/cli.js convert ./meu-projeto --package primevue --plugin primevue#Config --out ./saida --name PrimeUI
```

```razor
<Select Options="opcoes" @bind-ModelValue="escolhida">
    <Header><Icone /> Escolha uma cidade</Header>
</Select>
```

- Os slots viram parâmetros `RenderFragment`: o slot padrão é `ChildContent` e os demais recebem o nome do slot. Se uma propriedade já usa o nome, o parâmetro do slot termina em `Content`.
- Um evento `update:x` vira `XChanged`, então `@bind-X` funciona.
- O conteúdo dos slots aceita texto, elementos, componentes do mesmo pacote e qualquer outro componente Blazor.
- Os valores que o componente envia a um slot com escopo não chegam ao conteúdo. Eventos nativos chegam ao Blazor sem os dados do evento.
- O conteúdo aparece depois que a página fica interativa.

O provedor também pode receber um valor exportado pelo pacote: `--provider ChakraProvider:value=defaultSystem`.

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

O subconjunto inclui propriedades de texto e booleanas com tipos inline, valores padrão literais, callbacks, estado booleano com `$state`, condicionais, composição por importação padrão e CSS externo. Estilos locais com escopo, slots, efeitos, HTML bruto e handlers arbitrários geram diagnósticos. O [catálogo Svelte](tests/catalogs/proofs/svelte) exercita essas primitivas em cinco componentes.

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

### Como acrescentar um leitor

1. Declare nome, versão, evidência de extensão, capacidades, dependências e esquema compatível em [reader-registry.js](src/Transpiler.Tsx/reader-registry.js). Maior prioridade vence. Duas declarações com a mesma evidência e prioridade são rejeitadas.
2. Ligue a descoberta de imports e exports ao inventário e inclua a extensão na resolução local. Registre o leitor confiável em `componentReaders` de [resources.js](src/Transpiler.Tsx/resources.js). O pacote inspecionado não pode registrar extensões.
3. Retorne `document` no esquema v1 e `targets` com o identificador e os parâmetros de cada componente. Para uma regra nova, use nós tipados e informe o trecho de origem quando a tradução falhar. O campo `readers` de `source.lock.json` identifica os leitores utilizados. As versões de suas dependências ficam em `tools`.
4. Teste entradas positivas, referências entre arquivos e recusas sem executar o código de entrada. Para uma prova de equivalência, adicione controles próprios em `tests/catalogs/proofs`, empacote a referência e compare os mesmos parâmetros, eventos e cenários com a saída Blazor.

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

## Verificação de equivalência

O comando `convert` gera e compila a biblioteca. O comando `verify` mede se os componentes convertidos se comportam como os originais. Os dois relatórios são separados.

```sh
npm --prefix src/Transpiler.Tsx ci --ignore-scripts
npx --prefix src/Transpiler.Tsx playwright install chromium --only-shell
node src/Transpiler.Tsx/cli.js verify ./MinhaUI --plan ./plano.json --out ./relatorio --strict
```

O plano é um arquivo JSON escrito por quem conhece a biblioteca. Ele lista os itens esperados, os casos de cada um e a pasta com o original em execução.

```json
{
  "schemaVersion": 1,
  "reference": "referencia",
  "stage": "body { margin: 0; padding: 24px; }",
  "viewports": [{ "width": 390, "height": 844, "touch": true }, { "width": 1440, "height": 844 }],
  "themes": {
    "light": {},
    "dark": { "attributes": { "data-theme": "dark" }, "colorScheme": "dark" }
  },
  "motion": ["no-preference", "reduce"],
  "items": [{
    "name": "Botao",
    "export": "Button",
    "cases": [{
      "name": "alternar",
      "instances": [{ "label": "Salvar", "selected": false }],
      "steps": [
        { "name": "foco", "press": "Tab" },
        { "name": "clique", "press": "Enter", "times": 2 },
        { "name": "pai", "set": { "selected": true } }
      ]
    }]
  }]
}
```

Os passos aceitam `press`, `click`, `tap`, `hover`, `drag` e `set`. `drag` e `hover` aceitam `path`, uma lista de pontos `[x, y]` a partir do centro do elemento, um por quadro. O comando mede o caminho, a soltura e o repouso com um relógio controlado, igual nas duas páginas, e aceita até 0,5 px de diferença por quadro. Desvios menores não são detectados. Em um passo com `times`, `at` leva as animações até esse instante, em milissegundos, antes de cada repetição, para medir uma interrupção. `tap` usa toque nas telas com `touch` e mouse nas demais. `set` altera parâmetros pelo pai, e `instance` escolhe a instância. `stage` é um CSS aplicado às duas páginas para igualar o que pertence ao consumidor, como margens e fundo.

A referência é uma pasta com `index.html` e um elemento `<main data-verify></main>`. O comando define `window.verify` antes de a página carregar.

| Campo | Uso na referência |
|---|---|
| `verify.item` e `verify.instances` | Item e parâmetros a renderizar dentro de `[data-verify]` |
| `verify.emit(instancia, nome, valor)` | Registro de cada evento, com o nome original |
| `verify.update = (instancia, valores) => {}` | Alteração de parâmetros pedida por `set` |
| `verify.ready()` | Aviso de que a página está pronta |

O original roda três vezes em cada cenário. Se as três execuções diferirem entre si, o resultado é inconclusivo. Com a referência estável, o componente Blazor é comparado em cinco dimensões.

| Dimensão | Comparação |
|---|---|
| `design` | Imagem, posição, estilos computados e isolamento do CSS da biblioteca |
| `interaction` | Eventos com ordem e valor, foco, remoção do componente e recursos ativos após 50 montagens de componentes com `motion.js` |
| `accessibility` | Nomes, papéis, estados e problemas novos encontrados pelo axe-core |
| `motion` | Trajetória das animações por dois ciclos e das transições de cada passo e dos gestos quadro a quadro, com posição, opacidade e demais propriedades animadas |
| `runtime` | Erros no console, recursos ausentes e requisições remotas |

Os totais incluem todos os itens do plano e todos os exports da biblioteca. Um item sem casos fica como `omitted`, e um parâmetro ou evento que nenhum caso usa deixa o item `inconclusive`. A biblioteca só é aprovada quando todos os itens passam.

| Código com `--strict` | Significado |
|---|---|
| 0 | Todos os itens aprovados |
| 1 | Falha da ferramenta, plano inválido ou arquivo gerado editado |
| 2 | Itens bloqueados, omitidos ou inconclusivos |
| 3 | Regressão em ao menos um item, mesmo que outros estejam incompletos |

Sem `--strict`, só a falha da ferramenta retorna um código diferente de zero. A pasta de saída recebe `verification.json`, as imagens, as diferenças e os estados de cada execução. Ela precisa estar vazia e fora da biblioteca.

## Compilação e testes

Com o SDK .NET 11, execute na raiz do repositório.

```sh
dotnet build Transpiler.sln -c Release
dotnet test Transpiler.sln -c Release --no-build
```

Após instalar as dependências do leitor com `npm ci` na pasta `src/Transpiler.Tsx`, rode na raiz os testes unitários e a integração com o processo .NET.

```sh
npm --prefix src/Transpiler.Tsx test
npm --prefix src/Transpiler.Tsx run test:integration
```

## Catálogos de referência

Os [catálogos de teste](tests/catalogs/README.md) reproduzem um cartão interativo em HTML/CSS/JS, React TSX e Vue SFC. O inventário manual e a suíte de navegador verificam os componentes originais antes da comparação com a saída Blazor.

Em `tests/catalogs`, execute `npm run compare` após instalar as dependências e o navegador conforme o [guia de reprodução](tests/catalogs/README.md). O comparador verifica a estabilidade da referência HTML, compara React e Vue em 12 cenários e registra imagens, eventos, foco e movimento.

## Contribuições

Cada alteração segue em uma branch própria, com commits por etapa e um pull request que descreve o escopo, a validação e as limitações.
