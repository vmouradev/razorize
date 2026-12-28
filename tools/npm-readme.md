# Razorize

Converta pacotes npm ou código-fonte em bibliotecas de componentes para Blazor Server e Blazor WebAssembly.
Instale o SDK do .NET 11 e o Node.js 26 ou superior.

```sh
npm install --global razorize
razorize version
razorize convert ./minha-biblioteca --out ./saida --name MinhaUI
dotnet run --project saida/samples/Gallery
```

Para converter um pacote npm, instale a biblioteca original na pasta de entrada
e informe o nome do pacote com `--package`. Use `razorize help convert` para consultar as opções.

[Documentação do Razorize](https://github.com/vmouradev/razorize)

## Licença

MIT © 2026 Victor Moura. O texto completo acompanha o pacote no arquivo `LICENSE`.
As bibliotecas convertidas mantêm suas próprias licenças. Consulte os avisos em
`THIRD-PARTY-NOTICES.txt` antes de redistribuir o projeto gerado.
