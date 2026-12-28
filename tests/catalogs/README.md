# Catálogos de referência

Três implementações originais de um cartão de publicação exercitam as mesmas interações em HTML com JavaScript, React com TSX e Vue com componentes SFC. Cada cartão reúne um botão, uma região expansível e um indicador de atividade. As três implementações compartilham os tokens de cor, os temas e os estilos de movimento reduzido de [theme.css](theme.css).

O [inventário manual](inventory.json) identifica cada item pelo arquivo e, quando necessário, pelo identificador do template ou pelo nome do componente exportado. Os resultados esperados são independentes do transpilador. Esta suíte valida os originais. Uma comparação com componentes Blazor exige uma saída gerada e um roteiro de equivalência separado.

## Reprodução

Na pasta `tests/catalogs`, com Node.js 26, npm e SDK .NET 11, execute os comandos abaixo. No Windows PowerShell, use `npm.cmd` e `npx.cmd` se necessário.

```sh
npm ci --ignore-scripts
npm --prefix ../../src/Transpiler.Tsx ci --ignore-scripts
npx playwright install chromium --only-shell
npx playwright install ffmpeg
npm test
npm run build
npm run compare
```

O comando `npm test` inclui `npm run test:script`. Essa etapa executa em série os testes de scripts, efeitos, classes, datas e eventos do navegador para evitar compilações simultâneas do mesmo projeto .NET. Em seguida, `npm run test:wasm` repete os testes de efeitos, classes, datas e eventos em um aplicativo Blazor WebAssembly `net10.0` publicado.

A instalação inicial obtém os pacotes e o Chromium. Com os artefatos já em cache, use `npm ci --offline --ignore-scripts --no-audit --no-fund` e reutilize a revisão instalada do navegador. As dependências dos catálogos ficam separadas das dependências do leitor TSX.

O comando `npm test` também executa `npm run test:composition`. Esse teste transpila componentes TSX, compila os arquivos Razor em um projeto temporário e inicia um servidor Blazor interativo em uma porta local dinâmica. O Chromium compara React e Blazor após editar três campos, reordená-los, ocultar o painel, exibi-lo, desmontá-lo e remontá-lo. O teste mede foco, valores e descartes e verifica a troca de parâmetros entre ramos de um ternário. O mesmo teste compara estado local em duas instâncias, mudança do valor inicial, pai que aceita ou rejeita a alteração, clique duplo, botão desabilitado e remoção do componente com um callback assíncrono pendente. Um segundo teste compara todos os estilos computados do original e do CSS isolado, com CSS próprio e com Tailwind, em três larguras, dois temas e nos estados de repouso, hover, foco e desabilitado. Ele também confere que os controles externos não mudam. Um terceiro teste carrega dois ícones de mesmo nome e uma fonte compartilhada e confere que cada arquivo é solicitado uma vez, sem requisições inesperadas.

O primeiro teste também percorre painéis expansíveis por Tab, Shift+Tab, Enter e Espaço, com duas instâncias ativas e uma desabilitada. A cada passo, compara foco, estados, relações entre IDs e árvore de acessibilidade. O axe-core analisa o painel fechado e aberto. Problemas que já existem na referência aparecem em `referenceIssues`, e os que surgem só na conversão aparecem em `regressions` e reprovam a comparação. O resultado não equivale a uma certificação de acessibilidade.

Para o roteiro manual, abra um painel convertido e repita os passos com um leitor de tela. Confira se o nome, o estado expandido e a ordem de Tab são anunciados como na origem e se o foco continua visível.

`npm run test:motion` executa a Motion e o `motion.js` com o mesmo relógio e os mesmos gestos e compara a posição a cada quadro, com tolerância de 0,5 px. Ele cobre interrupção, cancelamento, redimensionamento, toque e 50 montagens.

Outro teste executa `convert`, remove a pasta de origem, inicia a galeria gerada e confere no navegador o tema, os recursos e a troca de estado.

Os testes fazem duas preparações em diretórios temporários distintos, com a mesma instalação de dependências. Comparam os nove hashes SHA-256 e exercitam as três implementações nos temas claro e escuro. Cada página recebe os arquivos em memória via Playwright, com rede offline e service workers bloqueados. O roteiro confere texto, cor de fundo, expansão, foco, teclado, clique e desativação da animação com movimento reduzido.

O build grava `dist/{html,react,vue}/index.html`, os scripts, o CSS e `dist/sha256.json`. Abra cada página com `?theme=dark` para testar o tema escuro. O conteúdo de `dist` é local e inclui código das dependências durante a execução.

## Comparação no Chromium

`npm test` inclui um cenário de comparação e testes das métricas. `npm run compare` executa a matriz completa de 12 cenários. São três larguras (390, 768 e 1440 px), altura de 844 px, escala 1, temas claro e escuro e preferência de movimento normal e reduzido. O navegador usa a fonte Inter local, localidade pt-BR, UTC e relógio controlado.

Cada cenário executa o HTML três vezes em contextos independentes. O comparador verifica os três pares. Qualquer divergência acima dos limites torna a referência inconclusiva e impede aprovação. Com a referência estável, React e Vue são comparados à primeira captura HTML. O roteiro registra o estado inicial, o foco por Tab, a abertura por Enter, o fechamento por Espaço e uma nova abertura por toque ou mouse.

No cenário claro de 390 px com movimento normal, o comando também valida o próprio comparador. Uma cópia inalterada precisa passar. Trocar a cor deve afetar pixels, duplicar a inscrição do callback deve alterar a sequência de eventos e remover o indicador animado via CSS deve afetar a série de movimento. Uma amostra de cor alterada entre as três referências deve produzir `inconclusive`. As falhas deliberadas são esperadas. O comando retorna um código diferente de zero se a verificação global falhar.

### Limites de comparação

| Dimensão | Medida |
| --- | --- |
| Imagem | Tela completa e cartão com margem de até 48 px. A região falha acima de 0,5% dos pixels com diferença maior que 16 em qualquer canal RGB ou se as dimensões mudarem. |
| Geometria | Desvio máximo de 1 px por borda dos elementos observados. |
| Movimento | 97 amostras nos mesmos instantes de 0 a 1600 ms, cobrindo dois ciclos do indicador. Período igual, erro máximo de 0,001 nos coeficientes de rotação, percentil 95 até 2 px nas bordas e 0,03 na opacidade. |
| Comportamento | Mesma ordem e argumentos dos eventos de painel, foco e árvore de acessibilidade observada em cada estado. |

Os limites em [metrics.js](../../src/Transpiler.Tsx/metrics.js) se aplicam a estes controles. As animações CSS são pausadas e posicionadas pela linha do tempo do navegador. As amostras medem a trajetória em tempos definidos. Elas não medem FPS ou fluidez em tempo real.

### Evidências

Abra `artifacts/<execução>/report.json` para ver ambiente, hashes, limites, calibração e resultado por cenário. Cada subpasta contém o vídeo WebM, as imagens PNG da tela e do cartão e o arquivo `trace.json` com os estados e a série temporal. As imagens `*-diff.png` destacam em vermelho os pixels que excederam a tolerância por canal. Evidências ficam fora do Git.

## Provas de conversão

`npm run prove` converte os catálogos HTML, React, Vue e Svelte e executa o comando `verify` em 12 cenários por caso. São três larguras, dois temas e duas preferências de movimento. Use `node proofs/run.js --quick` para uma largura e movimento normal.

`node proofs/run.js --svelte-only` testa os cinco controles Svelte em `artifacts/svelte-proof`. A referência usa a versão do compilador instalada na ferramenta. O teste cobre composição, estado, teclado, eventos, foco, estilos e variantes. Os controles de mola, ponteiro e arraste das outras tecnologias ficam fora dessa prova.

`npm run test:angular` converte seis componentes Angular e compara as duas páginas no Chromium. O teste cobre conteúdo projetado, estado, eventos, foco, teclado, árvore de acessibilidade e estilos em duas larguras e dois temas. Antes da primeira execução, instale as dependências da referência com `npm ci --prefix angular --ignore-scripts`.

## Custos da galeria

Depois de instalar as dependências e compilar o emissor, execute na pasta `tests/catalogs`

```sh
node --test proofs/performance.test.js
node proofs/performance.js
```

O segundo comando prepara os quatro catálogos em uma pasta temporária, executa `convert` e `inspect`, compila cada consumidor em Release e mede três páginas novas por servidor em Chromium. O JSON registra a revisão do inventário e os imports ausentes. As amostras de React e Vue usam imports de framework e movimento reconhecidos pelo conversor, sem instalar essas dependências na origem temporária. Nesse caso o inventário retorna 1 e os módulos ausentes continuam visíveis.

| Campo | Interpretação |
| --- | --- |
| `dllBytes` | Bytes da DLL da biblioteca gerada, sem o host e o runtime |
| `assetBytes` | Soma dos arquivos estáticos da biblioteca sem compressão |
| `startupMs` | Da navegação até a confirmação de abertura do painel após o primeiro clique, incluindo a conexão local ao Blazor Server |
| `estimatedMissed` | Intervalos de quadro estimados como perdidos em 120 intervalos de `requestAnimationFrame` durante quatro alternâncias, usando a mediana da própria execução como período |

A primeira página inclui o aquecimento do servidor. As demais reutilizam o processo. A estimativa de quadros perde sensibilidade quando a frequência cai uniformemente. Os resultados dependem da carga da máquina e servem para investigar diferenças entre execuções no mesmo ambiente.

| Prova | O que é exercitado |
| --- | --- |
| Catálogo | Todos os exports, parâmetros e eventos de cada biblioteca, em um consumidor Blazor gerado do zero |
| Design | Temas, larguras, variantes, foco, hover e estado desabilitado, com verificação dos controles externos |
| Interação | Abertura, interrupção, fechamento, teclado, toque ou mouse, alteração pelo pai e instâncias simultâneas |

Os planos ficam em [plans.js](proofs/plans.js). A pasta `proofs` acrescenta o item `Option`, com variante, estado desabilitado e valor controlado pelo pai, e o item `Pulse`, com transição, `@keyframes` e `animate` interrompidos no meio. Em React e Vue há também `Magnet`, um botão magnético com mola, e `Slider`, com arraste limitado, inércia e retorno à origem. Os templates HTML não têm parâmetros, por isso a versão HTML usa um template para cada variante. Os relatórios ficam em `artifacts/proofs`.

`npm run test:verify` provoca falhas de cor, animação, transição, evento duplicado, mola, soltura, recurso não liberado, vazamento de CSS, referência instável e arquivo editado, e confere o código de saída de cada uma.

## Integridade e origem

- [sources.lock.json](sources.lock.json) fixa os bytes dos arquivos de entrada e do preparo. O [lock do npm](package-lock.json) registra versões, integridade, origem e licenças declaradas pelos pacotes. Os catálogos usam CSS próprio e fontes de sistema. O comparador injeta a mesma fonte Inter nos três controles a partir do pacote local `@fontsource-variable/inter`.
- Para revisar uma referência, altere deliberadamente a revisão e o inventário manual, confira os arquivos modificados e só então atualize os hashes com o comando abaixo. Revise o diff e repita a suíte.
- O empacotador e o navegador recebem apenas variáveis selecionadas do ambiente. Os diretórios temporários e a filtragem de variáveis não isolam o sistema operacional. Execute somente referências e dependências confiáveis.

```sh
node --input-type=module -e "import {fingerprint} from './prepare.js'; import {writeFile} from 'node:fs/promises'; await writeFile('sources.lock.json', JSON.stringify(await fingerprint(), null, 2) + '\\n')"
```
