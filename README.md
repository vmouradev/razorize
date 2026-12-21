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

O arquivo deve conter uma única função exportada com parâmetros desestruturados, tipos obrigatórios inline e apenas um retorno JSX. O elemento deve ter uma única expressão de conteúdo e nenhum atributo. O leitor aceita referências diretas, parênteses, literais de texto e booleanos e condicionais aninhadas. Não há conversão da tag, de estilos ou de eventos nesta etapa.

Em caso de falha, o leitor retorna código de saída 1 e escreve um diagnóstico JSON em stderr com código, mensagem, linha e coluna a partir de 1. Nenhum documento parcial é enviado ao próximo processo.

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

## Contribuições

Cada alteração segue em uma branch própria, com commits por etapa e um pull request que descreve o escopo, a validação e as limitações.
