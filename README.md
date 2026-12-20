# Transpiler Blazor

Transpilador em C# para converter componentes de bibliotecas de interface em componentes Blazor. O objetivo é preservar estrutura, estilos e comportamento e gerar código Razor editável.

## Arquitetura

O núcleo trabalha com uma representação intermediária tipada. Os leitores traduzem os conceitos de cada tecnologia de origem para essa representação. As operações de análise percorrem o modelo antes da geração de Razor.

## Estado do projeto

O núcleo representa literais, referências e expressões condicionais. O analisador identifica os nomes usados pela condição e pelos dois ramos sem executar o código de origem. A leitura de bibliotecas e a geração de Razor ainda não estão integradas.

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

O coletor preserva a ordem e as ocorrências repetidas. A resolução de escopos ainda não faz parte da análise.

## Compilação e testes

Com o SDK .NET 11, execute na raiz do repositório.

```sh
dotnet build Transpiler.sln -c Release
dotnet test Transpiler.sln -c Release --no-build
```

## Contribuições

Cada alteração segue em uma branch própria, com commits por etapa e um pull request que descreve o escopo, a validação e as limitações.
