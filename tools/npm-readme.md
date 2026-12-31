# Razorize

Converta pacotes npm ou código-fonte em bibliotecas de componentes para Blazor Server e Blazor WebAssembly.
Instale o SDK do .NET 11 e o Node.js 26 ou superior.

```sh
npm install --global razorize
razorize version
razorize analyze ./minha-biblioteca --json
razorize convert ./minha-biblioteca --out ./saida --name MinhaUI
dotnet run --project saida/samples/Gallery
```

Use `analyze` para identificar componentes bloqueados antes de gerar arquivos.
Para atualizar a biblioteca a cada edição, acrescente `--watch` ao comando
`convert`. Use `--no-cache` para repetir a conversão sem reutilizar resultados.

Para converter um pacote npm, instale a biblioteca original na pasta de entrada
e informe o nome do pacote com `--package`. Use `razorize help convert` para consultar as opções.

[Documentação do Razorize](https://github.com/vmouradev/razorize)

As limitações conhecidas estão nas [issues abertas](https://github.com/vmouradev/razorize/issues).

## Licença

MIT © 2026 Victor Moura. O texto completo acompanha o pacote no arquivo `LICENSE`.
As bibliotecas convertidas mantêm suas próprias licenças. Consulte os avisos em
`THIRD-PARTY-NOTICES.txt` antes de redistribuir o projeto gerado.
