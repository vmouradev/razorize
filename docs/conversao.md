# Conversão de bibliotecas

Como converter uma pasta de código ou um pacote npm, atualizar o resultado e preparar a origem.

[Voltar ao README](../README.md)

## Converter uma biblioteca

O comando `convert` gera uma Razor Class Library a partir de uma biblioteca local em React, Vue, Svelte, Angular ou HTML com CSS e JavaScript. Compile o emissor uma vez antes de usar.

```powershell
dotnet build tools/Transpiler.Inspect -c Release
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI
```

A saída contém o projeto em `src/MinhaUI`, um consumidor de exemplo em `samples/Gallery`, `THIRD-PARTY-NOTICES.txt`, relatórios e `source.lock.json`, com os hashes da entrada, das regras e dos arquivos gerados. O nome define o namespace `MinhaUI.Components` e o escopo `minha-ui`. A biblioteca gerada não depende de Node nem de React.

O comando compila tudo em uma pasta temporária e só então copia os arquivos para o destino. A compilação aceita apenas pacotes `Microsoft.*` do nuget.org. Depois da primeira conversão, eles vêm do cache do NuGet. Se a compilação ou a cópia falhar, a versão anterior permanece. Arquivos que não vieram do conversor são preservados. Se um arquivo gerado foi editado, ou se um arquivo manual ocupa o mesmo caminho, a conversão para e informa `edited-file` ou `manual-file`. Arquivos gerados que deixaram de existir na origem são removidos quando não foram editados.

O código de saída é 0 para conversão completa, 1 para falha de entrada, ferramenta ou conflito e 2 para cobertura incompleta. Com cobertura incompleta, somente os componentes convertidos entram na biblioteca, e `reports/conversion.json` lista os demais exports com o motivo. Pendências de licença não mudam o código de saída, mas deixam `isDistributable` falso.

### Escolher exports e exigir conversão completa

Sem filtro, todos os exports são convertidos. `--select` pode ser repetido e limita a conversão aos exports informados e ao que eles usam. `--strict` só grava a biblioteca se todos os exports escolhidos forem convertidos sem pendências.

```powershell
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI --select Button --select Card --strict
```

Uma coleção pode misturar React, Vue, Svelte, Angular e HTML. A saída do comando e `reports/conversion.json` trazem os campos abaixo.

| Campo | Conteúdo |
|---|---|
| `totals` | Contagem dos exports escolhidos, inclusive os bloqueados |
| `omitted` | Exports deixados de fora por `--select` |
| `included` | Componentes incluídos por dependência e os exports que os exigem em `requiredBy` |
| `input` | Quantidade de arquivos lidos e total em bytes |
| `dependencies` em cada export | Componentes usados direta ou indiretamente |
| `blockedBy` em cada export | Caminho até a dependência que falhou, com código, arquivo e posição |

Uma dependência comum é gerada uma vez, mesmo que a mesma versão do pacote esteja instalada em mais de uma pasta. Se ela falhar, somente os exports que a usam são bloqueados. Um arquivo importado apenas pelo efeito, como `import "./card.css"`, bloqueia os componentes daquele módulo quando não existe. Se o import estiver na entrada da biblioteca, bloqueia todos.

Uma conversão parcial não substitui uma biblioteca que já tem o componente que agora falhou. O comando mantém a versão anterior, retorna 2 e informa `previous-version-kept`. Corrija a origem, escolha os exports com `--select` ou use outra pasta de saída. Um import ausente no mesmo arquivo de um export escolhido também impede a aprovação com `--strict`.

### Atualizar uma biblioteca

Repita o comando com a mesma pasta de saída. `--dry-run` mostra o que mudaria, sem compilar nem gravar.

```powershell
node src/Transpiler.Tsx/cli.js convert ./minha-biblioteca --out ./saida --name MinhaUI --dry-run
```

O campo `changes` compara a origem com o `source.lock.json` da última conversão.

| Campo | Conteúdo |
|---|---|
| `modules` | Arquivos de origem incluídos, alterados e removidos |
| `affected` | Exports que dependem desses arquivos, de forma direta ou indireta. Uma mudança no CSS importado pela entrada, nas regras ou nas ferramentas afeta todos |
| `api` | Componentes e parâmetros incluídos, alterados e removidos. `isBreaking` marca o que exige mudança em quem usa a biblioteca |
| `tokens` | Variáveis de design incluídas, alteradas e removidas, com os valores anterior e novo |
| `files` | Arquivos gerados que mudam. Com `--dry-run`, traz o diff de cada um |

`affected` considera arquivos inteiros. Uma biblioteca gerada antes deste recurso não tem os dados de API e tokens, e esses campos ficam nulos na primeira atualização. Quando nada mudou, os campos ficam vazios e nada é compilado ou gravado.

Se um arquivo gerado foi editado, a conversão para antes de gravar e mostra o `diff`. As linhas com `-` são da versão local e as linhas com `+` são da nova. A versão local é mantida. Para aceitar a nova, apague o arquivo e converta de novo. Para manter a personalização, mova-a para um arquivo próprio.

Durante a gravação, as cópias da versão anterior ficam em `.transpiler-update`. Se o processo for interrompido, a próxima conversão restaura a versão anterior antes de continuar e informa `isRecovered`. Um arquivo editado depois da interrupção não é substituído. Não execute duas conversões na mesma pasta ao mesmo tempo.

Componentes podem usar outros definidos em arquivos diferentes da mesma biblioteca, inclusive por reexports, aliases de `tsconfig.json` e `export default`. Se um deles for bloqueado, os que dependem dele recebem `blocked-component`. Continuam bloqueados por `external-component` os componentes de pacotes ausentes, os usados por namespace, como `<UI.Button>`, e os que fazem parte de um ciclo de imports entre arquivos. Um componente interno, que não é exportado pela entrada, também é gerado quando outro precisa dele.

A biblioteca gerada usa `net10.0` e o pacote `Microsoft.AspNetCore.Components.Web`. Ela funciona em Blazor Server e Blazor WebAssembly, em aplicativos .NET 10 ou .NET 11. A galeria de exemplo usa Blazor Server em `net11.0`.

## Converter um pacote npm

Com `--package`, o comando `convert` lê o pacote instalado na pasta de entrada e identifica os componentes pelas declarações TypeScript. Para componentes React, instale também `@types/react`.

O conversor também reconhece funções de apresentação que retornam texto sem depender de um framework. A função deve ter nome iniciado por maiúscula, uma assinatura e um único parâmetro do tipo de objeto exportado `NomeDaFuncaoProps`. Uma função `Amount(props: AmountProps): string` gera um componente `Amount`. O Blazor exibe o resultado como texto e escapa marcação HTML.

```ts
export interface AmountProps { label: string; count: number }
export declare function Amount(props: AmountProps): string;
```

O adaptador de tipos reconhece o contrato de cada exportação. O tradutor de scripts usa os módulos fornecidos pelos adaptadores ativos. Um conflito entre contratos gera `ambiguous-component`. Os adaptadores são registrados pelo código do conversor. Pacotes de entrada não executam código de configuração.

### Exemplo com contexto React

```powershell
node src/Transpiler.Tsx/cli.js convert ./meu-projeto --package @mantine/core --provider MantineProvider --out ./saida --name MantineUI
```

```razor
<MantineProvider>
    <Badge Color="red" Variant="light" Mt="md">Urgente</Badge>
    <Pagination Total="10" DefaultValue="3" OnChange="(double value) => page = value" />
</MantineProvider>
```

- Textos, números e booleanos têm parâmetros próprios. `ReactNode` vira `RenderFragment` e funções `on...` viram `EventCallback`.
- Uma propriedade que aceita texto ou objeto gera dois parâmetros, como `Mt="md"` e `MtObject`. Outros valores usam `object?` e aceitam objetos anônimos, listas e dicionários.
- Atributos HTML e eventos como `@onclick` são repassados ao componente.
- O conteúdo Blazor é convertido em elementos. Assim, componentes que contam ou alteram os filhos continuam funcionando.

Um componente só é convertido quando tudo o que ele alcança tem tradução. Os demais ficam bloqueados em `reports/conversion.json`. O estado `complete` indica que tudo foi traduzido. Ele não comprova que o comportamento foi comparado com o original.

O `MantineProvider` marca o tema quando a página fica interativa. Para evitar uma troca visível na pré-renderização, declare `<html data-mantine-color-scheme="light">`.

O pacote precisa publicar módulos ESM, declarações de tipos e, se tiver estilos, `./styles.css` em `exports`. A opção não aceita `--no-js`.

```powershell
node --test src/Transpiler.Tsx/package-library.test.js
```

### Pacotes Vue

Instale `vue` junto do pacote. Bibliotecas que exigem `app.use(...)` recebem o plugin em `--plugin`, no formato `módulo#export`.

```powershell
node src/Transpiler.Tsx/cli.js convert ./meu-projeto --package primevue --plugin primevue#Config --out ./saida --name PrimeUI
```

```razor
<Select Options="opcoes" @bind-ModelValue="escolhida">
    <Header><Icone /> Escolha uma cidade</Header>
</Select>
```

- Os slots viram parâmetros `RenderFragment`: o slot padrão é `ChildContent` e os demais recebem o nome do slot. Se uma propriedade já usa o nome, o parâmetro do slot termina em `Content`.
- Um evento `update:x` vira `XChanged`, então `@bind-X` funciona.
- O conteúdo dos slots aceita texto, elementos, componentes do mesmo pacote e qualquer outro componente Blazor.
- Os valores que o componente envia a um slot com escopo não chegam ao conteúdo. Eventos nativos chegam ao Blazor sem os dados do evento.
- O conteúdo aparece depois que a página fica interativa.

O provedor também pode receber um valor exportado pelo pacote: `--provider ChakraProvider:value=defaultSystem`.

## Obtenção de uma revisão fixa

`fetch` prepara arquivos para o inventário local. A etapa de rede é explícita. Use origens HTTPS confiáveis e uma pasta de cache local e privada. O exemplo recebe a URL, o commit Git completo, o pacote e a versão exata em variáveis do PowerShell.

```powershell
$cli = "src/Transpiler.Tsx/cli.js"
$git = node $cli fetch git $url --commit $commit --cache ./cache | ConvertFrom-Json
if ($LASTEXITCODE) { throw "Falha na obtenção Git" }
$npm = node $cli fetch npm $pacote --version $versao --cache ./cache | ConvertFrom-Json
if ($LASTEXITCODE) { throw "Falha na obtenção npm" }
$origem = node $cli fetch offline $npm.manifestPath --sha256 $npm.sha256 | ConvertFrom-Json
if ($LASTEXITCODE) { throw "O cache não confere com o manifesto" }
node $cli inspect $origem.folder
```

Guarde `manifestPath` e `sha256` fora do cache em local confiável. O modo offline verifica o manifesto e o conteúdo local, inclusive inclusões, remoções e alterações. Use a pasta devolvida com `convert`. Cada obtenção cria uma pasta independente. Evite gravações concorrentes.

- Git requer um commit de 40 dígitos hexadecimais minúsculos acessível pelo servidor. A ferramenta lê os blobs sem checkout e recusa links e submódulos.
- npm consulta o registro público por padrão e aceita `--registry https://registro.exemplo/`. O arquivo precisa estar na mesma origem do registro e corresponder ao SHA-512 publicado. A primeira obtenção depende dos metadados do registro. Não são aceitos redirecionamentos, credenciais na URL, intervalos de versões ou tags.
- A ferramenta não executa scripts de instalação e não baixa dependências ausentes. Dependências presentes na árvore entram no inventário. Uma página de demonstração sem componentes exportáveis ou uma distribuição contendo apenas JavaScript compilado pode resultar em `no-exportable-source`.
- Os limites incluem 8.000 entradas, 16 MiB de pacote npm comprimido e 64 MiB para o tar expandido ou conteúdo Git. O download inicial de objetos Git pode exigir espaço adicional. A triagem estrutural da origem não garante que a conversão ou a comparação será aprovada.

## Inventário de bibliotecas locais

Instale as dependências do leitor uma vez e informe a pasta da biblioteca. O comando escreve JSON na saída padrão. Ele lê arquivos locais sem executar o código da biblioteca, baixar pacotes ou escrever na origem.

```powershell
npm.cmd --prefix src/Transpiler.Tsx ci --ignore-scripts
node src/Transpiler.Tsx/cli.js inspect ./minha-biblioteca
node src/Transpiler.Tsx/cli.js inspect ./minha-biblioteca --select Button --select Card
```

A entrada vem de `exports["."]`, `exports` simples, `module`, `main` ou de um arquivo `index`. O leitor acompanha imports e reexports estáticos de módulos ES, aliases em `tsconfig.json` e pacotes já presentes em `node_modules` dentro da raiz. Links simbólicos e junções internos são recusados por precaução.

Sem seleção, o inventário inclui todos os exports e as dependências da entrada. Cada `--select` escolhe um nome público. A seleção descarta imports usados exclusivamente para reexportar outros nomes e preserva imports de efeito colateral, de namespace ou com uso local explícito. O comando pode ler módulos fora da seleção para descobrir nomes disponíveis. Usos implícitos introduzidos por transformações como a de JSX clássico podem passar despercebidos.

Use a grafia exata dos arquivos, inclusive no Windows. Se o arquivo pedido não existir, um import terminado em `.js` também procura `.ts` e `.tsx`, enquanto `.jsx` procura `.tsx`. Candidatos concorrentes geram `ambiguous-module`. Uma barra final indica uma busca pelo `index` do diretório.

O relatório v1 lista `exports`, `selected`, versões de pacotes e `modules`. Cada módulo informa caminho relativo, leitor escolhido pela extensão, tamanho em bytes, revisão SHA-256 e dependências diretas. A lista inclui as dependências transitivas uma vez. Componentes e CSS idênticos da mesma versão de um pacote, instalados em pastas diferentes, contam como um só. O código de saída 1 indica falha ou diagnóstico, inclusive ciclo, ambiguidade, versão conflitante ou import ausente. Consulte `diagnostics` antes de consumir um inventário parcial.

O suporte a HTML, Vue e CSS cobre referências literais simples em atributos, blocos de script e estilo, `@import` e `url()`. A análise ainda não resolve CommonJS, imports dinâmicos, plugins de bundlers ou todas as condições e padrões de `exports`.

## Imagens, fontes e licenças

O comando `resources` percorre uma biblioteca local, resolve imagens e fontes usadas em CSS e em imports TSX e devolve um JSON. Ele não copia arquivos, não altera a origem e não acessa a rede.

```powershell
node src/Transpiler.Tsx/cli.js resources ./minha-biblioteca --scope minha-ui
```

Cada item de `resources` informa o nome de saída, o SHA-256, o tamanho e as origens com licença, autoria e pacote. O nome inclui parte do hash. Arquivos idênticos geram uma saída, e ícones com o mesmo nome e bytes distintos permanecem separados. Os arquivos CSS são convertidos juntos, na ordem de import, e saem em `style`. Assim, um token, uma fonte ou uma animação pode ser declarado em um arquivo e usado em outro. O CSS aponta para `assets/` e o Razor para `_content/<escopo>/assets/`.

A licença vem de um arquivo `.license` ao lado do recurso, no formato REUSE, ou do `package.json` mais próximo. `missing-license` indica ausência de licença, e `license-review` indica uma expressão SPDX fora da lista de licenças reconhecidas. `notices` reúne os textos de licença dos pacotes. O campo `isDistributable` fica falso quando há qualquer diagnóstico. A verificação lê a licença declarada e não substitui uma revisão jurídica.

Famílias declaradas em `@font-face` e IDs de SVG embutido recebem o escopo no nome. As fontes usadas sem declaração aparecem em `fonts.external`. Endereços remotos geram `external-url`, e SVGs com scripts ou eventos geram `embedded-script`.
