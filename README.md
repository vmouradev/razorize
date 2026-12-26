<h1><img src="assets/logo.svg" alt="Razorize" width="420" /></h1>

O Razorize converte bibliotecas de componentes feitas para React, Vue e outras tecnologias da web em componentes Blazor. Ele lê o código da biblioteca, traduz para C# e gera um projeto .NET pronto para referenciar, sem Node.js nem React em produção.

<img src="assets/exemplo.png" alt="Etiqueta, paginação e botão da Mantine em um aplicativo Blazor" width="420" />

*Componentes da Mantine convertidos e usados em um aplicativo Blazor. O código está em [Primeiro uso](#primeiro-uso).*

## Conteúdo

- [O que ele converte](#o-que-ele-converte)
- [Instalação](#instalação)
- [Primeiro uso](#primeiro-uso)
- [Comandos](#comandos)
- [O que é gerado](#o-que-é-gerado)
- [Bibliotecas testadas](#bibliotecas-testadas)
- [Limites](#limites)
- [Documentação](#documentação)
- [Desenvolvimento](#desenvolvimento)
- [Licença](#licença)

## O que ele converte

Há dois caminhos, conforme o que você tem em mãos.

| Entrada | Como usar | Tecnologias |
| --- | --- | --- |
| Pacote publicado no npm | `convert` com `--package` | React, Vue e funções que retornam texto |
| Pasta com o código-fonte | `convert` | React, Vue, Svelte, Angular e HTML com CSS e JavaScript |

O primeiro traduz o JavaScript publicado e atende bibliotecas inteiras. O segundo gera arquivos Razor editáveis e aceita um conjunto menor de construções, descrito em [Leitores de código-fonte](docs/leitores.md). Nos dois, o que não pode ser traduzido fica de fora e aparece no relatório com o motivo e a linha de origem.

## Instalação

Você precisa do [SDK do .NET 11](https://dotnet.microsoft.com/download) e do [Node.js](https://nodejs.org) 26, a versão usada nos testes.

```powershell
git clone https://github.com/vmouradev/razorize.git
cd razorize
dotnet build tools/Transpiler.Inspect -c Release
cd src/Transpiler.Tsx
npm ci --ignore-scripts
npm link --ignore-scripts
```

O último passo deixa o comando `razorize` disponível em qualquer pasta. Para remover, use `npm unlink --global transpiler-tsx`. No PowerShell, se a execução de scripts estiver bloqueada, troque `npm` por `npm.cmd`.

## Primeiro uso

Este exemplo converte três componentes da Mantine e usa o resultado em um aplicativo novo. Comece em uma pasta vazia.

**1. Instale a biblioteca original**

```powershell
mkdir meu-projeto
cd meu-projeto
npm init -y
npm install --ignore-scripts @mantine/core @mantine/hooks react react-dom @types/react
cd ..
```

**2. Converta**

```powershell
razorize convert ./meu-projeto --package @mantine/core --provider MantineProvider --select Badge --select Button --select Pagination --out ./saida --name MantineUI
```

Sem `--select`, todos os componentes do pacote são convertidos. `--provider` indica o componente que precisa envolver os demais.

**3. Referencie no aplicativo**

```powershell
dotnet new blazor --interactivity Server --empty --output MeuApp
dotnet add MeuApp reference saida/src/MantineUI/MantineUI.csproj
```

Em `MeuApp/Components/_Imports.razor`, acrescente:

```razor
@using MantineUI.Components
```

Em `MeuApp/Components/App.razor`, dentro de `<head>`:

```html
<link rel="stylesheet" href="_content/mantine-ui/mantine-ui.css" />
```

**4. Use os componentes**

Troque o conteúdo de `MeuApp/Components/Pages/Home.razor` e execute `dotnet run --project MeuApp`.

```razor
@page "/"
@rendermode InteractiveServer

<MantineProvider>
    <Badge Color="red" Variant="light">Urgente</Badge>
    <Pagination Total="10" DefaultValue="3" OnChange="(double value) => pagina = value" />
    <Button @onclick="() => cliques++">Cliques: @cliques</Button>
</MantineProvider>

<p>Página @pagina</p>

@code {
    double pagina = 3;
    int cliques;
}
```

Para ver os componentes convertidos sem criar um aplicativo, execute `dotnet run --project saida/samples/Gallery`.

Bibliotecas Vue seguem os mesmos passos. Algumas pedem um plugin, indicado em `--plugin`. Veja [Pacotes Vue](docs/conversao.md#pacotes-vue).

## Comandos

Digite `razorize` para abrir a tela interativa ou passe o comando direto.

| Comando | O que faz |
| --- | --- |
| `razorize convert` | Converte uma biblioteca em componentes Blazor |
| `razorize inspect` | Mostra o que existe em uma biblioteca |
| `razorize verify` | Compara a biblioteca gerada com a original |
| `razorize fetch` | Baixa uma versão fixa de uma biblioteca |
| `razorize resources` | Lista estilos, imagens, fontes e licenças |
| `razorize help [comando]` | Mostra a lista ou explica um comando |
| `razorize version` | Mostra a versão instalada |

Opções mais usadas de `convert`:

| Opção | Uso |
| --- | --- |
| `--out <pasta>` | Onde salvar a biblioteca gerada |
| `--name <Nome>` | Nome do projeto Blazor, como `MinhaUI` |
| `--package <pacote>` | Converte um pacote npm instalado na pasta |
| `--provider <Nome>` | Componente que envolve os demais. Aceita um valor do pacote, como `ChakraProvider:value=defaultSystem` |
| `--plugin <módulo#nome>` | Plugin que um pacote Vue pede, como `primevue#Config` |
| `--select <Nome>` | Converte só este componente. Pode ser repetido |
| `--strict` | Só salva se tudo for convertido |
| `--dry-run` | Mostra o que mudaria, sem salvar |

Com `--json`, ou quando a saída vai para outro programa, o resultado sai em JSON. `convert` retorna 0 quando converte tudo, 1 em caso de erro e 2 quando parte dos componentes ficou de fora.

## O que é gerado

```text
saida/
├── src/MantineUI/            Biblioteca Blazor
├── samples/Gallery/          Aplicativo que mostra cada componente
├── reports/                  O que foi convertido e o que ficou de fora
├── source.lock.json          Versões e hashes da conversão
├── README.md                 Instruções de uso da biblioteca
└── THIRD-PARTY-NOTICES.txt   Licenças do código de origem
```

O projeto é compilado antes de ser salvo. Se a compilação falhar, a versão anterior continua na pasta. Para atualizar, repita o comando com a mesma saída. Arquivos que você editou não são substituídos sem aviso.

A biblioteca gerada continua sujeita à licença da original. Confira `THIRD-PARTY-NOTICES.txt` antes de distribuir.

## Bibliotecas testadas

Quinze bibliotecas publicadas no npm foram convertidas por inteiro, compiladas e abertas no Chromium ao lado da original, em dezembro de 2026. A comparação cobre a estrutura, as classes, os papéis de acessibilidade e os textos de cada componente ao abrir. **Nenhum dos 3.832 componentes comparados apareceu diferente, e nenhum falhou apenas no Blazor.**

| Biblioteca | Origem | Componentes | Iguais | Sem conteúdo visível | Não abrem sozinhos | Só a original falha |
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

"Não abrem sozinhos" são partes que dependem de outro componente em volta, como um item de menu, e são recusadas também pela original. Nesses casos e nos sem conteúdo visível, a comparação prova pouco. No Chakra UI, 594 dessas partes foram repetidas dentro do componente raiz: 331 iguais, 24 sem conteúdo visível, 232 ainda recusadas pelos dois lados, 7 que falham só na original e nenhuma diferente.

Cliques, teclado e leitor de tela não fizeram parte dessa comparação. As interações têm testes próprios no projeto, com componentes menores. Para comparar uma biblioteca sua com passos de clique e teclado, use [`verify`](docs/verificacao.md).

## Limites

- **Só Blazor Server:** a biblioteca gerada usa o modo interativo no servidor e não funciona em Blazor WebAssembly.
- **Latência:** eventos, medidas e movimentos do ponteiro dependem da conexão com o servidor.
- **`preventDefault` com condição:** quando a biblioteca só cancela a ação em alguns casos, o navegador já a executou. Uma seta usada em um controle também pode rolar a página.
- **Pacotes de Svelte, Angular e Web Components:** ainda não são aceitos com `--package`. Svelte e Angular podem ser convertidos a partir do código-fonte, com um subconjunto de recursos.
- **Sem tradução:** decorators e classes que estendem uma classe do navegador, como `HTMLElement`.
- **Muitos componentes consultando o navegador ao mesmo tempo:** até 8 por página esperam a resposta e continuam de onde pararam. Os demais recomeçam o desenho, e um componente que guarda estado durante o desenho pode falhar.
- **Ambiente dos testes:** só Windows e Chromium.

## Documentação

| Documento | Assunto |
| --- | --- |
| [Conversão de bibliotecas](docs/conversao.md) | Pacotes npm, seleção, atualização, origem fixa e licenças |
| [Leitores de código-fonte](docs/leitores.md) | O que é aceito em React, Vue, Svelte, Angular e HTML |
| [Verificação de equivalência](docs/verificacao.md) | Plano de comparação, passos e critérios |
| [Tradução de JavaScript para C#](docs/runtime.md) | Efeitos, eventos e comunicação com o navegador |
| [Arquitetura](docs/arquitetura.md) | Modelo intermediário, emissor Razor e ferramentas internas |
| [Catálogos de teste](tests/catalogs/README.md) | Como reproduzir as comparações do projeto |

## Desenvolvimento

O código interno usa o nome `Transpiler`.

| Pasta | Conteúdo |
| --- | --- |
| `src/Transpiler.Tsx` | Comando, leitores e tradutor de JavaScript |
| `src/Transpiler.Core`, `src/Transpiler.Json` | Modelo intermediário e sua leitura |
| `src/Transpiler.Razor` | Geração dos arquivos Razor |
| `src/Transpiler.Runtime` | Regras do JavaScript e do React em C# |
| `tests` | Testes de .NET e comparações no navegador |

Depois da [instalação](#instalação), execute na raiz do repositório:

```powershell
dotnet build Transpiler.sln -c Release
dotnet test Transpiler.sln -c Release --no-build
npm --prefix src/Transpiler.Tsx test
npm --prefix src/Transpiler.Tsx run test:integration
```

Os testes de navegador têm preparação própria, descrita em [Catálogos de teste](tests/catalogs/README.md).

Para contribuir, abra uma branch com commits por etapa e um pull request que descreva o escopo, a validação e os limites.

## Licença

Este repositório ainda não tem uma licença de uso definida.

O Razorize é um projeto independente, sem vínculo com a Microsoft nem com as bibliotecas citadas.
