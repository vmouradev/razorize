![Razorize — Transpilador de componentes para Blazor](https://raw.githubusercontent.com/vmouradev/razorize/1e921938eaf388b18f56dcab078cd662171ac124/assets/razorize.png)

[GitHub](https://github.com/vmouradev/razorize) · [Documentação](https://github.com/vmouradev/razorize#documentação) · [Bibliotecas testadas](https://github.com/vmouradev/razorize#bibliotecas-testadas) · [Reportar problema](https://github.com/vmouradev/razorize/issues)

O **Razorize** converte componentes da web em uma **Razor Class Library** para Blazor Server. A ferramenta lê o código-fonte ou um pacote npm instalado, gera o projeto .NET e verifica se ele compila.

Na aplicação Blazor, você usa os componentes em arquivos `.razor`, passa parâmetros e trata eventos em C#. O Node.js participa da conversão e fica fora da aplicação publicada.

## Instalação

Instale o [Node.js 26](https://nodejs.org) com npm e o [SDK do .NET 11](https://dotnet.microsoft.com/download). O SDK é necessário para compilar a biblioteca gerada.

```sh
npm install -g razorize
razorize version
```

Execute `razorize` para abrir o modo interativo ou `razorize help convert` para consultar as opções de conversão.

## Como funciona

| Origem | Tecnologias | Conversão |
| --- | --- | --- |
| [Pacote npm](https://github.com/vmouradev/razorize/blob/main/docs/conversao.md#converter-um-pacote-npm) | React, Vue e funções JavaScript que retornam texto | Traduz o JavaScript publicado para C# e inclui o runtime na biblioteca |
| [Código-fonte](https://github.com/vmouradev/razorize/blob/main/docs/leitores.md) | React, Vue, Svelte, Angular e HTML com CSS e JavaScript | Analisa os componentes e gera arquivos Razor editáveis |

O suporte depende dos recursos usados por cada componente. O relatório `reports/conversion.json` identifica o que foi convertido, quais dependências entraram no projeto e o motivo de cada bloqueio.

## Conversão

```text
razorize convert <pasta> --out <destino> --name <Nome> [opções]
```

Para converter um pacote instalado na pasta de origem, informe `--package <pacote>`. Use `--select <Componente>` para limitar os componentes exportados e `--strict` para exigir a conversão completa da seleção.

## Usar a biblioteca no Blazor

Referencie o arquivo `src/<Nome>/<Nome>.csproj` gerado na pasta de destino e siga o README da biblioteca para importar os componentes e os estilos. O projeto requer o modo interativo do Blazor Server.

## Verificação

O comando `razorize verify` compara a biblioteca gerada com a original. Consulte o [guia de verificação](https://github.com/vmouradev/razorize/blob/main/docs/verificacao.md) para definir as interações e os critérios de comparação.

Antes de redistribuir a biblioteca, consulte as licenças registradas em `THIRD-PARTY-NOTICES.txt`.
