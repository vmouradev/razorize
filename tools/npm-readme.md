# Razorize

Converta pacotes npm ou código-fonte em bibliotecas de componentes para Blazor Server.
Instale o SDK do .NET 11 e o Node.js 26 ou superior.

```sh
npm install --global razorize
razorize version
razorize convert ./minha-biblioteca --out ./saida --name MinhaUI
dotnet run --project saida/samples/Gallery
```

Para converter um pacote npm, instale a biblioteca original na pasta de entrada
e informe o nome do pacote com `--package`. Use `razorize help convert` para consultar as opções.

[Exemplo com Mantine e guia de integração com Blazor](https://github.com/vmouradev/razorize#primeiro-uso)
