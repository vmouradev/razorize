![Razorize — Transpilador de componentes para Blazor](assets/razorize.png)

<p align="center">
  <a href="https://www.npmjs.com/package/razorize">npm</a> ·
  <a href="#instalação">Instalação</a> ·
  <a href="#como-funciona">Como funciona</a> ·
  <a href="#comandos">CLI</a> ·
  <a href="#bibliotecas-testadas">Compatibilidade</a> ·
  <a href="#documentação">Documentação</a>
</p>

O **Razorize** converte componentes da web em uma **Razor Class Library** para Blazor Server. A ferramenta lê o código-fonte ou um pacote npm instalado, gera o projeto .NET e verifica se ele compila.

Na aplicação Blazor, você usa os componentes em arquivos `.razor`, passa parâmetros e trata eventos em C#. O Node.js participa da conversão e fica fora da aplicação publicada.

## Instalação

Instale o [Node.js 26](https://nodejs.org) com npm e o [SDK do .NET 11](https://dotnet.microsoft.com/download). O SDK é necessário para compilar a biblioteca gerada.

```sh
npm install -g razorize
razorize version
```

Execute `razorize` para abrir o modo interativo ou `razorize help convert` para consultar as opções de conversão.

<details>
<summary>Instalação local e a partir do código-fonte</summary>

Para instalar um arquivo gerado localmente, execute `npm install --global ./razorize-0.1.0.tgz` na pasta do arquivo. Para remover o pacote, use `npm uninstall --global razorize`.

Para trabalhar no código do transpilador, clone o repositório e vincule a CLI localmente.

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

</details>

## Como funciona

| Origem | Tecnologias | Conversão |
| --- | --- | --- |
| [Pacote npm](docs/conversao.md#converter-um-pacote-npm) | React, Vue e funções JavaScript que retornam texto | Traduz o JavaScript publicado para C# e inclui o runtime na biblioteca |
| [Código-fonte](docs/leitores.md) | React, Vue, Svelte, Angular e HTML com CSS e JavaScript | Analisa os componentes e gera arquivos Razor editáveis |

O suporte depende dos recursos usados por cada componente. O relatório `reports/conversion.json` identifica o que foi convertido, quais dependências entraram no projeto e o motivo de cada bloqueio.

## Conversão

```text
razorize convert <pasta> --out <destino> --name <Nome> [opções]
```

Para converter um pacote instalado na pasta de origem, informe `--package <pacote>`. Use `--select <Componente>` para limitar os componentes exportados e `--strict` para exigir a conversão completa da seleção.

## Comandos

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
├── src/<Nome>/               Biblioteca Blazor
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

Após instalar a partir do código-fonte, execute os testes na raiz do repositório.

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
