# Arquitetura

Modelo intermediário, emissor Razor e ferramentas internas de análise.

[Voltar ao README](../README.md)

O núcleo trabalha com uma representação intermediária tipada. Os leitores traduzem os conceitos de cada tecnologia de origem para essa representação. As operações de análise percorrem o modelo antes da geração de Razor.

## Modelo intermediário de componentes

`Transpiler.Core.Components` define o modelo tipado independente de framework (`ComponentModule`, `ComponentModel`, `ComponentParameter`, `UiNode`, `UiAttributeBinding`, `AttributeValue`, `UiEvent`, `UiDiagnostic` e `SourceSpan`). `AttributeValue` diferencia explicitamente texto literal (`LiteralText`), valor calculado (`TextExpression`/`FlagExpression`), inexistência (`Absent`), vazio (`Empty`), falso (`Flag(false)`) e recurso opaco (`Opaque`).

`Transpiler.Json.ComponentReader` lê o contrato JSON UTF-8 versionado separadamente do contrato de expressões (`componentSchemaVersion: 1` e `expressionSchemaVersion: 1`, com limite de 96 níveis JSON no documento), reutilizando a validação estrita de expressões v1 (`ExpressionReader` continua aceito sem alterações). Identidades repetidas (`duplicate-id`), referências sem destino (`unknown-reference`), atributos incompatíveis (`incompatible-attribute`), versões não reconhecidas (`unsupported-version`), ciclos em valores padrão e chaves duplicadas (`duplicate`) são rejeitados sem ecoar valores literais, enquanto diagnósticos de recursos opacos são preservados.

`ComponentEquivalence.AreEquivalent` permite comparar dois modelos produzidos por origens distintas (como TSX e Vue), ignorando intervalos de origem e identificadores internos de nós/componentes e resolvendo referências entre componentes pelo nome exportado de destino.

## Leitor React e TSX para componentes

Use `--component` (com `--source <arquivo>` opcional) em `src/Transpiler.Tsx/cli.js` para converter componentes funcionais TSX com props, valores padrão, spread suportado, `children`, HTML/SVG, aliases de exportação e símbolos importados para o documento JSON v1 aceito por `Transpiler.Json.ComponentReader`.

```powershell
$tsx | node src/Transpiler.Tsx/cli.js --component --source src/ActionButton.tsx | dotnet tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll --component
```

O leitor preserva ordem de precedência dos atributos (expandindo spreads com conjunto finito de chaves conhecido e mantendo spreads desconhecidos como opacos na posição original), conserva handlers de eventos (referência de parâmetro como `UiEvent` ou handler inline como `opaque-handler`), traduz `children` para `SlotNode("default")` traduz `useState` booleano para estado local e `useId` para um identificador por instância, diagnostica os demais hooks (`unknown-hook`), funções de renderização (`unknown-render-function`) e componentes importados externos (`external-component`) sem executar o módulo React.

## Gerar um componente Razor

Execute na raiz com o SDK .NET 11 e Node.js. O exemplo gera um botão e salva o arquivo em uma nova pasta.

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
npm.cmd --prefix src/Transpiler.Tsx ci --ignore-scripts
dotnet build tools/Transpiler.Inspect -c Release
$tsx = @'
export function ActionButton({label, active}: {label: string; active: boolean}) {
  return <button disabled={active}>{active ? "Aguarde" : label}</button>;
}
'@
$inspector = "tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll"
$json = $tsx | node src/Transpiler.Tsx/cli.js --component | dotnet $inspector --razor
$result = $json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { $result.diagnostics; throw "Falha na conversão" }
$output = New-Item -ItemType Directory -Path ./Generated -ErrorAction Stop
foreach ($file in $result.files) {
    [IO.File]::WriteAllText((Join-Path $output.FullName $file.relativePath), $file.content)
}
```

Em um projeto Blazor, importe `@using Generated.Components` e use `<ActionButton Label="Enviar" Active="false" />`. O namespace pode ser configurado pela API C# com `RazorEmitter.Emit(module, new RazorEmitOptions("MinhaApp.Componentes"))`.

O comando retorna JSON com os arquivos em memória, o mapa de parâmetros e os diagnósticos com a posição de origem. Cada export recebe o estado `complete` ou `blocked`. Um export bloqueado não produz arquivo. Os demais permanecem disponíveis no resultado. O processo retorna 1 quando há diagnósticos.

O emissor trata texto, atributos booleanos, referências tipadas, condicionais e alguns eventos com `EventCallback`. Valores de texto passam pela codificação do Blazor. A geração não sanitiza URLs ou CSS. Scripts e expressões opacas ficam bloqueados. A suíte de integração compila os arquivos em um consumidor independente e verifica o HTML com `HtmlRenderer`.

O markup aninhado é montado como texto antes de ter uma posição no arquivo. Por isso o emissor insere marcas de controle no início de cada elemento, atributo, evento e expressão e as retira na escrita final, quando registra a origem em `Locations`. Os valores passam por JSON, que escapa esses caracteres, então uma marca nunca vem da fonte.

## Escolher entre Razor nativo e runtime

`strategy.js` decide por exportação. `library.js` e `package-library.js` fornecem o resultado do emissor nativo e o do tradutor, e o mesmo `runtime-files.js` grava os componentes que ficam no runtime.

- Em pastas, `source-runtime.js` transpila cada módulo com as linhas de origem, aplica o escopo de estilos aos elementos e recusa o que não consegue marcar.
- Em pacotes, `package-native.js` reescreve as chamadas `jsx()` como JSX tipado pela declaração e usa o leitor React. O componente só fica nativo se os parâmetros forem os mesmos da versão do runtime.
- Um componente do runtime vê um componente Razor como conteúdo fechado. Se algum deles usa `Children`, `cloneElement`, `isValidElement` ou as propriedades dos filhos, os nativos da biblioteca também vão para o runtime quando a tradução permite.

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

O modo padrão aceita uma função exportada com propriedades obrigatórias tipadas inline e apenas um retorno JSX. O acesso pode ser direto (`props.rotulo`) ou por desestruturação, inclusive com renomeação (`{ rotulo: label }`). O JSON v1 preserva o nome externo `rotulo`. O elemento deve ter uma única expressão de conteúdo e nenhum atributo. São aceitos parênteses, literais de texto e booleanos e condicionais aninhadas. Não há conversão da tag, de estilos ou de eventos nesta etapa.

Em caso de falha, o leitor retorna código de saída 1 e escreve um diagnóstico JSON em stderr com código, mensagem, linha e coluna a partir de 1. Nenhum documento parcial é enviado ao próximo processo.

## Escopos e origem dos valores

Use `--bindings` para inspecionar declarações e usos em funções e blocos. Esse relatório possui formato próprio e não deve ser enviado ao leitor JSON v1.

```powershell
@'
export function Botao(props: { rotulo: string }) {
  const { rotulo: label } = props;
  const texto = label;
  const mensagem = texto;
  return <button>{mensagem}</button>;
}
'@ | node src/Transpiler.Tsx/cli.js --bindings
```

Em `declarations`, cada declaração tem um `id` igual à posição inicial do identificador em unidades UTF-16, a partir de zero, dentro do arquivo analisado. Em `uses`, a chave `declaration` aponta para esse ID. Linha e coluna começam em 1. Nomes iguais em blocos distintos têm IDs diferentes.

No exemplo, o uso de `mensagem` aponta para a declaração local. O campo `initialFrom` identifica a declaração copiada diretamente, aqui `texto`. O campo `initialProperty` identifica a propriedade de origem, aqui `rotulo`. Esses campos registram a inicialização, sem presumir atualização reativa. A análise interrompe a propagação ao copiar de um `let` e registra atribuições simples como escritas.

O analisador aceita declarações locais inicializadas com `const` ou `let`, blocos e funções internas declaradas com parâmetros simples. Ele separa a captura por uma função da leitura imediata antes da inicialização. Chamadas, acesso por índice e dependências desconhecidas geram diagnósticos. O relatório não executa funções, não simula o fluxo de controle e não elimina variáveis locais.

## Otimização opcional

O leitor mantém o comportamento padrão sem opções. Use `--optimize` para propagar cópias estáveis e literais de texto ou booleanos antes de gerar o JSON v1. Para examinar as mudanças, use `--optimization-report` separadamente.

```powershell
$tsx = @'
export function Botao({ ativo, rotulo }: { ativo: boolean; rotulo: string }) {
  const texto = rotulo;
  const mensagem = texto;
  const alternativa = "Desativado";
  return <button>{ativo ? mensagem : alternativa}</button>;
}
'@
$tsx | node src/Transpiler.Tsx/cli.js --optimization-report
$tsx | node src/Transpiler.Tsx/cli.js --optimize | dotnet tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll
```

O relatório contém o TSX resultante em `source`, as decisões em `changes` e as restrições em `diagnostics`. Neste exemplo, duas cópias e um literal são substituídos. O coletor C# recebe uma expressão com as referências `["ativo","rotulo"]`. Em cada mudança, `declaration`, `origin` e `uses` apontam para o início da declaração, da expressão propagada e dos usos no TSX original, em unidades UTF-16 a partir de zero.

A etapa atua sobre declarações simples em um único bloco com retorno JSX. Mantém leituras de propriedades, variáveis mutáveis e cálculos cujo custo não é conhecido. Em `const valor = obter(); const copia = valor;`, a cópia pode virar uma leitura de `valor`, preservando a chamada original. Chamadas externas simples sem argumentos são registradas como opacas. Estruturas fora do subconjunto, como blocos aninhados ou cálculos aritméticos, impedem a transformação do trecho.

O relatório serve para inspeção local e pode incluir o código de entrada. Se restarem declarações ou operações incompatíveis com o formato v1, `--optimize` falha sem emitir JSON parcial. Os diagnósticos da leitura final referem-se ao TSX resultante.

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

## Percorrer uma expressão em C#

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

O coletor preserva a ordem e as ocorrências repetidas. A resolução de escopos do TSX acontece no leitor, antes de qualquer geração de código.
