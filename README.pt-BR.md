<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/branding/hero-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/branding/hero-dark.png">
  <img alt="Razorize — Web components in. Blazor components out." src="assets/branding/hero-dark.png" width="100%">
</picture>
</h1>

<p align="center">
  <a href="LICENSE"><img alt="Licença MIT" src="https://img.shields.io/badge/license-MIT-8054ff"></a>
  <a href="https://www.npmjs.com/package/razorize"><img alt="npm" src="https://img.shields.io/npm/v/razorize?color=8054ff"></a>
  <a href="https://nodejs.org/"><img alt="Node.js 26+" src="https://img.shields.io/badge/Node.js-26%2B-137e89"></a>
  <a href="https://dotnet.microsoft.com/download/dotnet/11.0"><img alt=".NET SDK 11" src="https://img.shields.io/badge/.NET_SDK-11-6536d3"></a>
</p>

[**English**](README.md) · [Início rápido](#início-rápido) · [Arquitetura](#arquitetura-do-compilador) · [Compatibilidade](#compatibilidade-com-bibliotecas) · [CLI](#referência-da-cli) · [Contribuições](#contribuições)

## O que é o Razorize?

O **Razorize** é um transpilador de linha de comando que transforma componentes de interface da web em uma **Razor Class Library** para Blazor Server e Blazor WebAssembly. Informe uma pasta de código-fonte ou um pacote npm instalado. Referencie o projeto .NET gerado, passe parâmetros em Razor e trate eventos em C#. Componentes complexos também são convertidos, como `Modal`, `Select` e `MultiSelect` do Mantine.

Os leitores de código-fonte compartilham uma representação intermediária (IR) tipada. Pacotes publicados seguem um caminho próprio de tradução de JavaScript para C#. Ambos geram uma biblioteca e um relatório que identifica os componentes incompatíveis.

## Por que usar o Razorize?

Um sistema de design pode já ter uma implementação em React ou Vue. Com o Razorize, a equipe .NET pode selecionar os componentes necessários, inspecionar a API gerada e testar seu comportamento no Blazor. O Node.js executa o compilador. A aplicação publicada usa .NET e, quando necessário, interoperabilidade com o navegador.

### Recursos principais

- **Seleção de componentes.** Repita `--select` para limitar a conversão. Consulte dependências e bloqueios em `reports/conversion.json`.
- **Atualizações.** Antecipe as mudanças com `--dry-run`. A CLI detecta edições nos arquivos gerados antes de substituí-los.
- **Verificação de comportamento.** Use `verify` com um roteiro de interação para comparar os componentes originais e gerados no Chromium.

## Instalação

Instale o [Node.js 26 ou superior](https://nodejs.org/) com npm e o [SDK do .NET 11](https://dotnet.microsoft.com/download/dotnet/11.0). O pacote npm inclui o emissor. O SDK compila os projetos gerados e baixa do nuget.org os pacotes `Microsoft.*` necessários. A biblioteca usa .NET 10 e também funciona em aplicativos .NET 11.

```sh
npm install -g razorize
razorize version
```

Para fixar a versão, use `npm install -g razorize@0.3.2`. Para instalar um arquivo local, execute `npm install -g ./razorize-0.3.2.tgz`. Para remover, use `npm uninstall -g razorize`.

## Início rápido

Crie uma pasta chamada `ui` com os dois arquivos abaixo. Execute os comandos na **pasta que contém** `ui`. A leitura deste exemplo dispensa a instalação do React.

**`ui/package.json`**

```json
{ "name": "ui", "version": "1.0.0", "main": "index.tsx" }
```

### Antes e depois

**Antes · `ui/index.tsx`**

```tsx
export function Toggle({ active, onActiveChanged }: {
  active: boolean;
  onActiveChanged: (next: boolean) => void;
}) {
  return (
    <button type="button" onClick={() => onActiveChanged(!active)}>
      {active ? "On" : "Off"}
    </button>
  );
}
```

```sh
razorize convert ./ui --out ./generated --name MyUI --strict
```

O resultado esperado é um componente convertido e nenhum bloqueado. Como o exemplo omite a licença, o relatório também registra `missing-license` e `isDistributable: false`. A avaliação de licença é independente da conversão.

**Depois · `generated/src/MyUI/Components/Toggle.razor`** — saída real do Razorize 0.1.0.

```razor
@namespace MyUI.Components
@using Microsoft.AspNetCore.Components.Web
<button data-ui="my-ui" type="@("button")" @onclick="@(() => ActiveChanged.InvokeAsync(!Active))">@((Active ? "On" : "Off"))</button>
@code {
    [global::Microsoft.AspNetCore.Components.Parameter]
    [global::Microsoft.AspNetCore.Components.EditorRequired]
    public bool Active { get; set; }
    [global::Microsoft.AspNetCore.Components.Parameter]
    [global::Microsoft.AspNetCore.Components.EditorRequired]
    public global::Microsoft.AspNetCore.Components.EventCallback<bool> ActiveChanged { get; set; }
}
```

O compilador transforma `active` em um parâmetro booleano e `onActiveChanged` em um `EventCallback<bool>`. O Blazor reconhece o par como uma ligação bidirecional. O componente pai controla o valor.

### Usar a biblioteca gerada

```sh
dotnet new blazor --interactivity Server --empty --output Host
dotnet add Host reference generated/src/MyUI/MyUI.csproj
```

Substitua o conteúdo de `Host/Components/Pages/Home.razor` pelo consumidor abaixo.

```razor
@page "/"
@rendermode InteractiveServer
@using MyUI.Components

<Toggle @bind-Active="enabled" />

@code {
    private bool enabled;
}
```

Execute `dotnet run --project Host` e abra o endereço exibido. Dois cliques devem alternar **Off → On → Off**. A galeria gerada usa um callback vazio para esse componente. Use a página acima para verificar as mudanças de estado.

<details>
<summary>Como o primeiro clique chega ao C#</summary>

```mermaid
sequenceDiagram
    participant H as Home.razor
    participant T as Toggle.razor
    participant B as Navegador
    H->>T: Active = false
    T->>B: Exibe Off
    B->>T: Clique via Blazor Server
    T->>H: ActiveChanged.InvokeAsync(true)
    H->>H: Define enabled = true
    H->>T: Active = true
    T->>B: Exibe On
```

</details>

## Como funciona

[![Razorize compiler pipeline](assets/branding/compiler-pipeline.svg)](assets/branding/compiler-pipeline.svg)

**Modo de código-fonte.** O compilador percorre as exportações locais, resolve referências entre componentes e converte as estruturas de interface aceitas em arquivos Razor editáveis. Esse caminho permite trabalhar diretamente na marcação gerada.

**Modo de pacote.** O compilador lê as declarações de tipos de um pacote instalado, identifica contratos de componentes e traduz para C# as definições JavaScript alcançáveis. A biblioteca inclui o código do runtime e uma ponte com o navegador. Assim, operações no DOM podem usar JavaScript mesmo quando a lógica do componente roda em C#.

## Arquitetura do compilador

```mermaid
flowchart TD
  S["Entrada · código-fonte local"] --> P["Analisar com leitores por framework"]
  P --> L["Resolver referências e coletar diagnósticos"]
  L --> J["JSON · esquemas de componente e expressão v1"]
  J --> IR["IR tipada · ComponentModule"]
  IR --> T["Mapear nomes e resolver dependências"]
  T --> R["Emitir componentes Razor"]
  N["Entrada · pacote npm instalado"] --> D["Ler tipos e identificar contratos"]
  D --> G["Analisar JS e rastrear declarações alcançáveis"]
  G --> C["Gerar componentes C#, módulos e runtime"]
  R --> A["Montar biblioteca, recursos, galeria e relatórios"]
  C --> A
  A --> V["Conferir mudanças e conflitos"]
  V -->|Mudanças| B["Compilar galeria e biblioteca em pasta temporária"]
  B -->|Sucesso| F["Revalidar conflitos e gravar Razor Class Library"]
  B -->|Falha| E["Relatar erros e manter a saída anterior"]
  V -->|Simulação| H["Informar mudanças previstas"]
```

- **Análise e ligação.** [Transpiler.Tsx](src/Transpiler.Tsx) seleciona leitores pelo sufixo do arquivo. No modo de código-fonte, a CLI liga os componentes e envia um documento JSON versionado pela entrada padrão ao [Transpiler.Inspect](tools/Transpiler.Inspect/Program.cs).
- **IR tipada.** [Transpiler.Json](src/Transpiler.Json) confere as versões dos esquemas e cria os registros de [Transpiler.Core](src/Transpiler.Core). Elementos, slots, condicionais e listas com chave têm tipos de nós distintos. O modelo valida referências e escopo. Os intervalos de origem ligam os diagnósticos ao código original.
- **Emissão Razor.** [Transpiler.Razor](src/Transpiler.Razor) mapeia nomes de componentes e parâmetros, compila dependências e emite arquivos para os componentes aceitos. Uma dependência incompatível pode bloquear os componentes que a utilizam.
- **Tradução de pacotes.** O [tradutor JavaScript](src/Transpiler.Tsx/script-translator.js) percorre definições ESM e CommonJS. [Transpiler.Runtime](src/Transpiler.Runtime) implementa em C# a semântica dos valores JavaScript, a renderização e os eventos. [script-bridge.js](src/Transpiler.Runtime/wwwroot/script-bridge.js) conecta esse código às APIs do navegador.
- **Validação do build.** Os dois caminhos [compilam a galeria gerada](src/Transpiler.Tsx/library.js) com a biblioteca em uma pasta temporária. Se a saída já estiver atualizada, a compilação é dispensada. Antes de gravar mudanças, a CLI [confere novamente os conflitos](src/Transpiler.Tsx/promotion.js).

## Frameworks suportados

| Entrada | Leitor de código-fonte | Pacote instalado (`--package`) |
| --- | --- | --- |
| React | TSX / JSX · TypeScript | Contratos de componentes React |
| Vue | `.vue` · `@vue/compiler-sfc` | Contratos de componentes Vue |
| Svelte | `.svelte` · Svelte compiler | — |
| Angular | `.component.ts` · `@angular/compiler` | — |
| HTML + CSS + JS | `.html` · parse5 | — |
| Funções de texto tipadas | — | Um objeto de propriedades e retorno do tipo string |

O suporte depende das construções usadas por cada componente. Consulte o [registro de leitores](src/Transpiler.Tsx/reader-registry.js), os [limites do código-fonte](docs/leitores.md) e os [contratos dos pacotes](src/Transpiler.Tsx/package-contracts.js).

## Compatibilidade com bibliotecas

A [comparação de dezembro de 2026](https://github.com/vmouradev/razorize/blob/0b5d947/README.md#bibliotecas-testadas) avaliou **3.832 renderizações iniciais em 15 bibliotecas** no Chromium para Windows. Nos 2.187 casos com conteúdo visível, a estrutura, as classes CSS, os papéis de acessibilidade e os textos coincidiram. Nenhum caso falhou exclusivamente no Blazor.

<details>
<summary>Resultados da renderização inicial por biblioteca</summary>

| Biblioteca | Origem | Casos | Iguais | Ambos vazios | Ambos falharam isoladamente | Só a original falhou |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Chakra UI | React | 815 | 114 | 94 | 601 | 6 |
| PrimeReact | React | 649 | 432 | 187 | 11 | 19 |
| HeroUI | React | 419 | 270 | 56 | 93 | 0 |
| Mantine | React | 310 | 129 | 31 | 149 | 1 |
| Fluent UI | React | 256 | 242 | 0 | 14 | 0 |
| Radix | React | 195 | 43 | 18 | 134 | 0 |
| MUI | React | 142 | 108 | 18 | 16 | 0 |
| React Bootstrap | React | 110 | 88 | 9 | 13 | 0 |
| Ant Design | React | 70 | 59 | 6 | 5 | 0 |
| Headless UI | React | 63 | 16 | 5 | 42 | 0 |
| Vuetify | Vue | 223 | 205 | 18 | 0 | 0 |
| PrimeVue | Vue | 185 | 153 | 32 | 0 | 0 |
| Naive UI | Vue | 156 | 137 | 19 | 0 | 0 |
| Quasar | Vue | 123 | 98 | 25 | 0 | 0 |
| Element Plus | Vue | 116 | 93 | 23 | 0 | 0 |
| **Total** | | **3.832** | **2.187** | **541** | **1.078** | **26** |

Alguns componentes exigem um pai. Uma nova rodada com 594 componentes Chakra UI dentro da raiz registrou 331 iguais, 24 vazios, 232 falhas em ambos os ambientes e 7 apenas no original. Esse subconjunto já está incluído na tabela.

</details>

## Validação e resultados dos testes

Em um clone limpo de [`0b5d947`](https://github.com/vmouradev/razorize/commit/0b5d9470afd7e552d2a21c2952a44a1a06bf96d3) no Windows, com Node.js 26.15.1 e SDK do .NET 11.0.101, passaram **103 testes .NET, 214 testes Node.js e 55 testes de integração**. Os [comandos abaixo](#contribuições) reproduzem essas suítes. O início rápido também foi testado separadamente no Chromium.

**Compilação**, **renderização inicial** e **equivalência comportamental** respondem a perguntas diferentes. A tabela cobre apenas a renderização inicial. Resultados vazios e falhas dos dois lados fornecem pouca evidência. A comparação não mediu cliques, navegação por teclado, leitores de tela ou fidelidade pixel a pixel.

Use [roteiros de verificação](docs/verificacao.md) para testar interações. Os [catálogos de navegador](tests/catalogs/README.md) incluem verificações de foco, estado, estilos computados e acessibilidade. O [instrumento de desempenho](tests/catalogs/proofs/performance.js) mede a inicialização e os intervalos entre quadros. As contagens de compatibilidade não medem velocidade nem uso de memória.


## Referência da CLI

Execute `razorize` sem argumentos para abrir o terminal interativo. Use `--json` em scripts.

| Comando | Função |
| --- | --- |
| `razorize inspect <pasta>` | Inventaria módulos e exportações. |
| `razorize analyze <pasta>` | Mostra quais componentes podem ser convertidos e por que os demais foram bloqueados. |
| `razorize convert <pasta> --out <destino> --name <Nome>` | Gera uma biblioteca com nome em PascalCase. Separe as pastas de origem e destino. |
| `razorize verify <biblioteca> --plan <arquivo> --out <destino>` | Compara a biblioteca com a referência. Adicione `--strict` para sinalizar reprovações no código de saída. |
| `razorize fetch` | Obtém um commit Git, uma versão npm ou um arquivo offline. Consulte `razorize help fetch`. |
| `razorize resources <pasta> --scope <nome>` | Inspeciona estilos, imagens, fontes e licenças. |
| `razorize help [comando]` · `razorize version` | Exibe a ajuda ou a versão instalada. |

### Análise de compatibilidade

Use `razorize analyze ./app --package @mantine/core --select Badge --json` para verificar uma exportação ou `razorize analyze ./ui` para analisar código-fonte. A análise não gera nem compila a biblioteca. O campo `coverage` mede a fração das exportações analisadas que o transpilador aceita e vale `null` quando não há exportações avaliadas. A equivalência visual continua pendente. O código de saída é 0 para análise completa sem bloqueios de conversão, 2 para conversão parcial e 1 para erro.

### Conversão de pacotes

Comece com uma pasta `app` vazia. As versões abaixo foram usadas para converter `Badge` e `MantineProvider`. O [guia de conversão](docs/conversao.md) detalha a configuração de provedores e plugins Vue.

```sh
npm install --prefix ./app --ignore-scripts @mantine/core@9.9.2 @mantine/hooks@9.9.2 react@19.3.1 react-dom@19.3.1 @types/react@19.3.4
razorize convert ./app --package @mantine/core --provider MantineProvider --select Badge --out ./mantine --name MantineUI
```

| `convert` | Efeito |
| --- | --- |
| `--package <nome>` | Localiza o pacote instalado na pasta de entrada. |
| `--contract <arquivo.mjs>` | Acrescenta um contrato local de componentes aos contratos padrão de `--package`. |
| `--provider` · `--plugin` | Informa um provedor React ou plugin Vue, como `ChakraProvider:value=defaultSystem` ou `primevue#Config`. |
| `--select` | Repita uma vez por componente. Omita para considerar todos os candidatos. |
| `--strict` | Impede a gravação de uma conversão parcial. |
| `--dry-run` | Antecipa as mudanças sem compilar nem gravar no destino. |
| `--strategy` | Por padrão, pastas usam `native` e pacotes usam `runtime`. Uma estratégia forçada incompatível bloqueia a exportação. |
| `--watch` | Converte imediatamente e repete após alterações. Use Ctrl+C para parar. Com `--json`, cada tentativa emite uma linha com `exitCode`. |
| `--no-cache` | Desativa a leitura e a gravação do cache local. Simulações com `--dry-run` já ignoram o cache. |
| `--no-js` | Desativa a emissão de JavaScript no modo de código-fonte. |

Com `--strategy auto`, pastas só aceitam construções React cobertas pelos testes de equivalência nativa. O que não tem essa cobertura vai para o runtime. `hybrid` usa o Razor nativo em tudo que ele consegue emitir e o runtime no restante, na mesma biblioteca. Cada componente exportado fica inteiro em um dos dois. Em pastas, o runtime lê apenas React, exige `@types/react` instalado e bloqueia Tailwind, CSS Modules, código de pacotes instalados e elementos que não recebem o escopo de estilos. Em pacotes, `hybrid` e `native` leem componentes `jsx()` compilados simples, com os mesmos parâmetros da declaração, e `auto` continua no runtime. Quando um componente do runtime lê os elementos que recebe, os demais também vão para o runtime, se possível. Consulte `strategy` e `strategyReasons` em `reports/conversion.json`. Execute `verify` para avaliar o seu componente.

**Códigos de saída da conversão** — `0` completa, `1` erro, `2` incompleta. Uma conversão parcial pode gravar os componentes aceitos. Confira `isPromoted` para saber se o destino contém o resultado solicitado.

#### Contratos locais de pacotes

Use apenas arquivos de confiança. `--contract` executa o módulo no processo Node com as permissões do usuário, inclusive em `--dry-run`. O caminho é relativo ao diretório de trabalho. O cache de conversão fica desativado e alterações no módulo exigem reiniciar `--watch`. A opção `--plugin` continua destinada aos plugins Vue.

Para reconhecer uma função `Score(props)` que retorna um número, salve o exemplo em `numeric.mjs`. Retorne `null` para ignorar uma exportação. Se dois contratos reconhecerem a mesma exportação, a conversão falha com `ambiguous-component`.

```js
export const apiVersion = 1;
export default ({ checker }) => ({
  match(name, type) {
    const [signature] = type.getCallSignatures();
    if (name !== "Score" || !signature || checker.typeToString(signature.getReturnType()) !== "number") return null;
    const [props] = signature.getParameters();
    return props ? { props: checker.getTypeOfSymbol(props) } : null;
  }
});
```

```sh
razorize convert ./app --package scores --contract ./numeric.mjs --out ./scores --name ScoreUI
```

O contrato também pode ensinar um formato novo de componente. Devolva `mount` com o caminho de um módulo local que exporte `adapt(original)` e retorne um componente React, e `bindings: [bindings.react]` com o `bindings` recebido pela função. O adaptador é traduzido junto com o pacote. Há um exemplo completo, com um widget sem framework, em [`hybrid.test.js`](tests/catalogs/hybrid.test.js). O recurso não executa JavaScript original no navegador e está sujeito aos limites do tradutor.

**A verificação tem códigos próprios.** Com `verify --strict`, um roteiro aprovado retorna `0`, um roteiro sem aprovação e sem itens com falha retorna `2` e um item com falha leva ao retorno `3`. Consulte as medições em `verification.json` na pasta indicada em `verify --out`.

## Estrutura do projeto gerado

```text
generated/
├── src/MyUI/
│   ├── MyUI.csproj
│   └── Components/Toggle.razor
├── samples/Gallery/
├── reports/
│   ├── conversion.json
│   ├── diagnostics.sarif
│   ├── mapping.json
│   └── verification.json
├── source.lock.json
├── THIRD-PARTY-NOTICES.txt
└── README.md
```

O arquivo `reports/mapping.json` relaciona as exportações e propriedades originais aos componentes, arquivos e parâmetros gerados. O arquivo `reports/diagnostics.sarif` reúne os diagnósticos da conversão em SARIF 2.1.0.

Em `reports/mapping.json`, cada entrada de `locations` relaciona o intervalo `original` ao ponto `generated`. Linhas e colunas começam em 1 e as colunas contam unidades UTF-16. Para Razor, o mapa cobre elementos, atributos, eventos e expressões do markup, inclusive aninhados, parâmetros, estados booleanos e identificadores de instância. Para pacotes, cobre classes e propriedades com declaração TypeScript identificável, inclusive propriedades herdadas de uma classe gerada compartilhada. O mapa não atribui uma origem individual às partes de uma expressão nem às instruções do runtime.

O início rápido produz essa estrutura. No modo de pacote, a biblioteca recebe componentes `.cs`, `Scripts/Library.cs`, `Runtime/` e `wwwroot/script-bridge.js`. Para estilos e recursos estáticos, consulte o README gerado. O arquivo de controle registra informações sobre origem, ferramentas e saída para conversões posteriores.

## Limitações atuais

- No Blazor WebAssembly, a suíte de navegador cobre pacotes React no Chromium com um aplicativo .NET 10 publicado. Threads do WebAssembly não foram verificadas. No Blazor Server, a suíte também foi executada no Firefox e no WebKit do Playwright. Nos dois, um temporizador sem espera e um quadro de animação pedidos quase juntos podem ocorrer em ordem diferente da do React. O WebAssembly não foi verificado neles. O `razorize verify` e a galeria gerada usam o Blazor Server.
- Cada leitor cobre um subconjunto do framework. O tradutor de pacotes tem lacunas como decorators e classes derivadas de tipos do navegador, como `HTMLElement`. A expressão “web components” da capa tem sentido amplo. Custom Elements não têm contrato de pacote implementado.
- No Blazor Server, a comunicação com o servidor afeta eventos de ponteiro e leituras de layout. Um `preventDefault` condicional pode chegar após a ação padrão do navegador. No Blazor WebAssembly ele chega a tempo, exceto quando o runtime ainda está ocupado com um evento anterior. Nos dois modos, o próprio navegador mantém a página parada quando uma seta é pressionada em um campo `combobox` ou `listbox`.
- No Blazor Server, uma tecla ainda a caminho quando um temporizador vence no servidor pode agir depois dele, em ordem diferente da do navegador. Isso é mais provável com latência alta ou servidor ocupado.
- No Blazor Server, pressionar Espaço assim que um `combobox` somente leitura aparece, enquanto a página ainda inicia, pode ocasionalmente rolar a página.
- As coleções do React Aria, como `ComboBox` e `ListBox`, são desenhadas em um DOM escrito em JavaScript e não têm suporte.
- No Blazor Server, quando oito renderizações estão pausadas em um [host](src/Transpiler.Runtime/JsHost.cs), as próximas entram na fila antes de iniciar o corpo do componente. Isso pode atrasar a exibição sob carga.

## Próximos passos

**Propostas para discussão.** Ampliar os roteiros de interação para mais componentes compostos, publicar medições de desempenho reproduzíveis e medir a latência da fila de renderização em circuitos concorrentes. As propostas ainda não têm versão definida.

## Documentação

Os guias técnicos estão disponíveis em português.

| Guia | Conteúdo |
| --- | --- |
| [Conversão](docs/conversao.md) | Seleção, atualização, versões fixas e licenças |
| [Leitores](docs/leitores.md) | Sintaxe, estado, estilos e animações |
| [Arquitetura](docs/arquitetura.md) | Expressões, IR, visitantes e emissão |
| [Runtime](docs/runtime.md) | Tradução de JavaScript, efeitos e interoperabilidade |
| [Verificação](docs/verificacao.md) | Referências, passos e critérios de comparação |
| [Catálogos de teste](tests/catalogs/README.md) | Configuração do navegador e comandos de teste |

## Contribuições

Execute os comandos a partir de um clone limpo. Os projetos internos usam o prefixo `Transpiler`.

```sh
git clone https://github.com/vmouradev/razorize.git
cd razorize
npm --prefix src/Transpiler.Tsx ci --ignore-scripts
dotnet build Transpiler.sln -c Release
dotnet test Transpiler.sln -c Release --no-build
npm --prefix src/Transpiler.Tsx test
npm --prefix src/Transpiler.Tsx run test:integration
```

Use `node src/Transpiler.Tsx/cli.js help` para executar a versão local. Para vinculá-la globalmente, execute `npm link --ignore-scripts` em `src/Transpiler.Tsx`. Remova o vínculo com `npm unlink --global transpiler-tsx`. No Windows, use `npm.cmd` e `razorize.cmd` se o PowerShell bloquear scripts.

Para gerar o arquivo npm localmente, execute `npm --prefix src/Transpiler.Tsx run pack:cli -- ../packages` na raiz do repositório. O [empacotador](tools/pack-cli.mjs) reúne a CLI, o emissor .NET e os fontes do runtime.

Ao relatar problemas de conversão, inclua uma entrada mínima, o comando, o resultado esperado e os diagnósticos. Separe os commits por etapa e descreva escopo, validação e limites no [modelo de pull request](.github/pull_request_template.md).

## Licença

O Razorize é distribuído sob a [licença MIT](LICENSE). Copyright © 2026 Victor Moura.

As bibliotecas de origem mantêm suas próprias licenças. Quando a conversão inclui arquivos do runtime do Razorize, a ponte com o navegador ou o módulo de animação, a CLI acrescenta a licença MIT a `THIRD-PARTY-NOTICES.txt`. Mantenha os avisos aplicáveis junto das cópias redistribuídas e consulte o relatório de conversão.

O Razorize é independente da Microsoft e das bibliotecas citadas.
