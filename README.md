<h1 align="center"><img src="assets/logo.svg" alt="Razorize" width="380" /></h1>

<p align="center"><strong>Converta componentes da web em bibliotecas para Blazor Server.</strong></p>

<p align="center">
  <a href="#instalação">Instalação</a> ·
  <a href="#primeiro-uso">Primeiro uso</a> ·
  <a href="#comandos">CLI</a> ·
  <a href="#bibliotecas-testadas">Bibliotecas testadas</a> ·
  <a href="#limites">Limites</a> ·
  <a href="#documentação">Documentação</a>
</p>

O **Razorize** é um transpilador que lê pacotes npm ou código-fonte e gera uma **Razor Class Library**. Você referencia o projeto .NET no aplicativo, usa os componentes em arquivos Razor e trata os eventos em C#. A aplicação publicada dispensa Node.js e React.

<p align="center">
  <img src="assets/exemplo.png" alt="Etiqueta, paginação e botão da Mantine em um aplicativo Blazor" width="420" />
  <br />
  <em>Três componentes da Mantine convertidos com o <a href="#primeiro-uso">exemplo abaixo</a>.</em>
</p>

## O que ele converte

| Entrada | Tecnologias | Como funciona |
| --- | --- | --- |
| [Pacote npm](docs/conversao.md#converter-um-pacote-npm) | React, Vue e funções JavaScript que retornam texto | `convert --package` traduz o JavaScript publicado para C# |
| [Código-fonte](docs/leitores.md) | React, Vue, Svelte, Angular e HTML com CSS e JavaScript | `convert` lê os arquivos da pasta e gera componentes Razor editáveis |

O suporte varia conforme os recursos usados pela biblioteca. Consulte `reports/conversion.json` para identificar componentes omitidos, dependências e motivos de falha.

## Instalação

Instale o [SDK do .NET 11](https://dotnet.microsoft.com/download) e o [Node.js](https://nodejs.org) 26 com npm. O SDK compila as bibliotecas geradas.

### Instalar pelo npm

O [pacote no npm](https://www.npmjs.com/package/razorize) inclui o emissor .NET e os arquivos de runtime necessários à conversão.

```powershell
npm install --global razorize
razorize version
```

Se você gerou o pacote localmente, use `npm install --global ./razorize-0.1.0.tgz` na pasta do arquivo. Para desinstalar, execute `npm uninstall --global razorize`.

### Instalar a partir do código-fonte

```powershell
git clone https://github.com/vmouradev/razorize.git
cd razorize
dotnet build tools/Transpiler.Inspect -c Release
cd src/Transpiler.Tsx
npm ci --ignore-scripts
npm link --ignore-scripts
razorize version
```

O `npm link` disponibiliza o comando `razorize` em qualquer pasta. Para remover o vínculo, use `npm unlink --global transpiler-tsx`. No PowerShell, se a execução de scripts estiver bloqueada, use `npm.cmd` e `razorize.cmd`.

## Primeiro uso

Em uma pasta vazia, instale a Mantine e converta `Badge`, `Button` e `Pagination`. A conversão também gera uma galeria para você conferir os componentes antes de integrá-los ao aplicativo.

### 1. Instale a Mantine

```powershell
mkdir meu-projeto
cd meu-projeto
npm init -y
npm install --ignore-scripts @mantine/core @mantine/hooks react react-dom @types/react
cd ..
```

### 2. Gere a biblioteca e abra a galeria

```powershell
razorize convert ./meu-projeto --package @mantine/core --provider MantineProvider --select Badge --select Button --select Pagination --out ./saida --name MantineUI
```

Use `--select` uma vez por componente. Sem esse filtro, o Razorize tenta converter todos os componentes exportados. O parâmetro `--provider` define o componente que fornece contexto aos demais.

```powershell
dotnet run --project saida/samples/Gallery
```

Abra o endereço exibido no terminal. Pressione **Ctrl+C** para encerrar a galeria e continuar na mesma pasta.

### 3. Referencie a biblioteca em um aplicativo Blazor

```powershell
dotnet new blazor --interactivity Server --empty --output MeuApp
dotnet add MeuApp reference saida/src/MantineUI/MantineUI.csproj
```

Adicione a diretiva abaixo a `MeuApp/Components/_Imports.razor`.

```razor
@using MantineUI.Components
```

Inclua a folha de estilos no `<head>` de `MeuApp/Components/App.razor`.

```html
<link rel="stylesheet" href="_content/mantine-ui/mantine-ui.css" />
```

### 4. Conecte os eventos ao código C#

Substitua o conteúdo de `MeuApp/Components/Pages/Home.razor` pelo exemplo abaixo.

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

```powershell
dotnet run --project MeuApp
```

Na página inicial, selecione outra página na barra de paginação e confira o número abaixo dos componentes. Cada clique no botão incrementa o contador.

Para bibliotecas Vue que exigem um plugin, consulte [Pacotes Vue](docs/conversao.md#pacotes-vue).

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

<details>
<summary>Opções de <code>convert</code> e códigos de saída</summary>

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

</details>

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

Em dezembro de 2026, a comparação no Chromium avaliou **3.832 casos em 15 bibliotecas**. Em **2.187 casos com conteúdo visível**, a estrutura, as classes CSS, os papéis de acessibilidade e os textos coincidiram na renderização inicial.

Nos demais casos, 541 ficaram vazios nos dois ambientes, 1.078 falharam ao abrir isoladamente em ambos e 26 falharam apenas na biblioteca original. Nenhum caso falhou exclusivamente no Blazor.

<details>
<summary>Resultados por biblioteca</summary>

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
| **Total** | | **3.832** | **2.187** | **541** | **1.078** | **26** |

Alguns componentes precisam de um elemento pai, como um item de menu. Uma segunda rodada avaliou 594 componentes do Chakra UI dentro do componente raiz. Destes, 331 coincidiram, 24 ficaram vazios, 232 falharam nos dois ambientes e 7 falharam apenas na versão original. Essa rodada revisita casos da tabela e fica fora do total.

</details>

A comparação cobre a renderização inicial. Cliques, teclado e uso com leitor de tela ficaram fora dessa rodada. Para comparar interações na sua biblioteca, consulte o [guia de verificação](docs/verificacao.md).

## Limites

- **Hospedagem** — A biblioteca gerada exige o modo interativo do Blazor Server. Blazor WebAssembly ainda está fora do escopo.
- **Interações** — Eventos, medições de layout e movimentos do ponteiro dependem da latência da conexão. Uma chamada condicional a `preventDefault` pode chegar depois da ação padrão do navegador.
- **Renderização simultânea** — Quando oito renderizações estão pausadas à espera do navegador no mesmo circuito, as próximas entram na fila antes de começar. Isso pode aumentar o tempo de exibição.
- **Pacotes npm** — O modo `--package` ainda não aceita Svelte, Angular ou Web Components. Para Svelte e Angular, consulte os [recursos aceitos pelos leitores de código-fonte](docs/leitores.md).
- **JavaScript** — O tradutor ainda não cobre decorators nem classes que estendem tipos do navegador como `HTMLElement`.
- **Ambiente de teste** — As comparações foram executadas no Windows com Chromium.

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

Para gerar o pacote npm em um checkout com as dependências instaladas, execute o comando abaixo na raiz do repositório. O último argumento define a pasta de destino.

```powershell
npm --prefix src/Transpiler.Tsx run pack:cli -- ../pacotes
```

O código interno usa o nome `Transpiler`.

| Pasta | Conteúdo |
| --- | --- |
| `src/Transpiler.Tsx` | Comando, leitores e tradutor de JavaScript |
| `src/Transpiler.Core`, `src/Transpiler.Json` | Modelo intermediário e sua leitura |
| `src/Transpiler.Razor` | Geração dos arquivos Razor |
| `src/Transpiler.Runtime` | Regras do JavaScript e do React em C# |
| `tests` | Testes de .NET e comparações no navegador |

Após a [instalação](#instalação), execute os testes na raiz do repositório.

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
