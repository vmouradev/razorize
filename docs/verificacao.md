# Verificação de equivalência

Como medir se os componentes gerados se comportam como os originais.

[Voltar ao README](../README.md)

O comando `convert` gera e compila a biblioteca. O comando `verify` mede se os componentes convertidos se comportam como os originais. Os dois relatórios são separados.

```sh
npm --prefix src/Transpiler.Tsx ci --ignore-scripts
npx --prefix src/Transpiler.Tsx playwright install chromium --only-shell
node src/Transpiler.Tsx/cli.js verify ./MinhaUI --plan ./plano.json --out ./relatorio --strict
```

O plano é um arquivo JSON escrito por quem conhece a biblioteca. Ele lista os itens esperados, os casos de cada um e a pasta com o original em execução.

```json
{
  "schemaVersion": 1,
  "reference": "referencia",
  "stage": "body { margin: 0; padding: 24px; }",
  "viewports": [{ "width": 390, "height": 844, "touch": true }, { "width": 1440, "height": 844 }],
  "themes": {
    "light": {},
    "dark": { "attributes": { "data-theme": "dark" }, "colorScheme": "dark" }
  },
  "motion": ["no-preference", "reduce"],
  "items": [{
    "name": "Botao",
    "export": "Button",
    "cases": [{
      "name": "alternar",
      "instances": [{ "label": "Salvar", "selected": false }],
      "steps": [
        { "name": "foco", "press": "Tab" },
        { "name": "clique", "press": "Enter", "times": 2 },
        { "name": "pai", "set": { "selected": true } }
      ]
    }]
  }]
}
```

Os passos aceitam `press`, `click`, `tap`, `hover`, `drag` e `set`. `drag` e `hover` aceitam `path`, uma lista de pontos `[x, y]` a partir do centro do elemento, um por quadro. O comando mede o caminho, a soltura e o repouso com um relógio controlado, igual nas duas páginas, e aceita até 0,5 px de diferença por quadro. Desvios menores não são detectados. Em um passo com `times`, `at` leva as animações até esse instante, em milissegundos, antes de cada repetição, para medir uma interrupção. `tap` usa toque nas telas com `touch` e mouse nas demais. `set` altera parâmetros pelo pai, e `instance` escolhe a instância. `stage` é um CSS aplicado às duas páginas para igualar o que pertence ao consumidor, como margens e fundo.

A referência é uma pasta com `index.html` e um elemento `<main data-verify></main>`. O comando define `window.verify` antes de a página carregar.

| Campo | Uso na referência |
|---|---|
| `verify.item` e `verify.instances` | Item e parâmetros a renderizar dentro de `[data-verify]` |
| `verify.emit(instancia, nome, valor)` | Registro de cada evento, com o nome original |
| `verify.update = (instancia, valores) => {}` | Alteração de parâmetros pedida por `set` |
| `verify.ready()` | Aviso de que a página está pronta |

O original roda três vezes em cada cenário. Se as três execuções diferirem entre si, o resultado é inconclusivo. Com a referência estável, o componente Blazor é comparado em cinco dimensões.

| Dimensão | Comparação |
|---|---|
| `design` | Imagem, posição, estilos computados e isolamento do CSS da biblioteca |
| `interaction` | Eventos com ordem e valor, foco, remoção do componente e recursos ativos após 50 montagens de componentes com `motion.js` |
| `accessibility` | Nomes, papéis, estados e problemas novos encontrados pelo axe-core |
| `motion` | Trajetória das animações por dois ciclos e das transições de cada passo e dos gestos quadro a quadro, com posição, opacidade e demais propriedades animadas |
| `runtime` | Erros no console, recursos ausentes e requisições remotas |

Os totais incluem todos os itens do plano e todos os exports da biblioteca. Um item sem casos fica como `omitted`, e um parâmetro ou evento que nenhum caso usa deixa o item `inconclusive`. A biblioteca só é aprovada quando todos os itens passam.

| Código com `--strict` | Significado |
|---|---|
| 0 | Todos os itens aprovados |
| 1 | Falha da ferramenta, plano inválido ou arquivo gerado editado |
| 2 | Itens bloqueados, omitidos ou inconclusivos |
| 3 | Regressão em ao menos um item, mesmo que outros estejam incompletos |

Sem `--strict`, só a falha da ferramenta retorna um código diferente de zero. A pasta de saída recebe `verification.json`, as imagens, as diferenças e os estados de cada execução. Ela precisa estar vazia e fora da biblioteca.

## Teclado durante a montagem

Em `tests/catalogs`, execute `node --test space-key.test.js` para Blazor Server.
Repita com a variável de ambiente `BLAZOR_HOST=wasm` para WebAssembly.
O teste usa um combobox de referência em React. Ele pressiona Espaço assim que o
campo aparece, verifica se a lista abre e fecha e confere a posição da página.
O segundo cenário aguarda o efeito de montagem e compara a sequência de teclas
nos campos com e sem busca. Esses testes verificam o estado final. Para medir
latência, registre o tempo entre a tecla e a mudança de estado separadamente.

## Instalação da CLI

Na raiz do repositório, execute `npm --prefix src/Transpiler.Tsx run test:pack`.
O teste empacota a CLI localmente e instala o arquivo em uma pasta temporária.
Ele verifica a ausência de símbolos de depuração, analisa uma entrada TSX e
compila duas bibliotecas, uma em Razor nativo e outra a partir de um pacote
React com o runtime. A instalação pode baixar dependências do npm.

## Testes automáticos nos PRs

O arquivo `.github/workflows/tests.yml` executa quatro grupos em paralelo a cada
PR e a cada atualização da `main`: .NET e regras do projeto, tradutor, integração
e pacote npm. Eles usam Windows, .NET 11 e Node.js 26.

Os testes de navegador e as provas visuais não fazem parte dessa execução.
Execute-os localmente antes de publicar uma versão.

## Diagnóstico de falhas nas provas

O runner `node proofs/run.js --quick`, executado em `tests/catalogs`, converte
uma tecnologia por vez. Use `--concurrency=2` ou `--concurrency=4` para
aumentar o paralelismo. A execução serial reduz o throughput e facilita
comparações em máquinas com pouca CPU disponível. `--svelte-only` limita a
execução às cinco provas Svelte.

Cada processo preserva `stdout.log`, `stderr.log` e `process.json` na pasta
de artefatos da fase. O diagnóstico registra duração, código, sinal, limite
de buffer e motivo da falha. JSON inválido, timeout e saída inesperada
reprovam a execução. A conversão parcial com código 2 continua parcial.
A verificação estrita exige aprovação e código zero.

Os testes de protocolo estão em `proofs/command.test.js` e fazem parte do
`npm test` de `src/Transpiler.Tsx`. Eles exercitam falhas de subprocesso
independentemente do compilador Svelte. A causa da queda Svelte isolada
anterior não foi estabelecida.

O compilador está fixado em Svelte 5.64.0. As regressões em
`src/Transpiler.Tsx/svelte-compiler.test.js` verificam que um `bind:group`
inválido produz diagnóstico com posição e que um escape CSS fora de faixa
não encerra a compilação com `RangeError`. Ambos falhavam em 5.63.0.
Em 5.63.1, apenas o primeiro caso passou. Isso comprova essas duas
correções específicas, sem atribuir ao upgrade a solução da queda anterior.

Para testar o descarte de edições canceladas nos três motores, execute
`npm run test:bridge` em `tests/catalogs`. Consulte o
[contrato de descarte](input-cancellation.md), incluindo os caminhos que
limpam o texto na próxima tarefa.

## Validação de motion e equivalência visual nos catálogos

A validação quadro a quadro (`tests/catalogs/motion.test.js`) e a equivalência visual (`tests/catalogs/comparison/run.js` e `tests/catalogs/proofs/run.js --quick`) foram executadas no Chromium Headless Shell `159.0.8154.6` (Node `26.15.1`, .NET `11.0.101`).

| Suíte | Escopo validado | Máximo observado | Limite aceito |
| --- | --- | --- | --- |
| `motion.test.js` | 20 cenários quadro a quadro contra Motion 15 (molas subamortecida, criticamente amortecida e superamortecida; retorno magnético; reentrada; arraste livre, eixos X/Y, elástico, rígido, container, snap, interrupção, cancelamento, redimensionamento, deslocamento inicial, toque e movimento abaixo do limiar), 150 ciclos de montagem/descarte e `prefers-reduced-motion` | `0 px` de erro por quadro; `0` listeners, observers ou frames retidos | `<= 0,5 px` por quadro; `0` recursos vazados |
| `comparison/run.js` | Matriz completa de 12 cenários (`390`, `768`, `1440` × `light`/`dark` × `no-preference`/`reduce`) comparando HTML (3 referências), React e Vue, mais 5 sondas de calibração (`control`, `color`, `duplicate`, `missing`, `unstable`) | `0` fração de pixels, `0 px` bordas, `0 px` P95 posição, `0` P95 opacidade, `0` matriz | `<= 0,5%` pixels (>16 RGB), `<= 1 px` bordas, `<= 2 px` P95 posição, `<= 0,03` P95 opacidade, `<= 0,001` matriz |
| `proofs/run.js --quick` | Conversão e `verify --strict` de HTML (8/8), React (8/8 com `Pulse`, `Magnet`, `Slider`), Vue (8/8 com `Pulse`, `Magnet`, `Slider`) e Svelte (5/5) em `390 px` (`light` e `dark`, `no-preference`) | `0,020%` pixels (React/Vue), `0%` (HTML/Svelte), `0 px` trajetória/bordas/P95, `0` matriz; 29/29 itens aprovados | Mesmos limites de `metrics.js` nas 5 dimensões |

### Limites registrados

- **Relógio determinístico vs. tempo real**: `motion.test.js`, `comparison/run.js` e `verify` usam passos fixos de `16 ms` e pausa na linha do tempo de animações Web/CSS. Medem equivalência de trajetória e geometria, não taxa de quadros real (FPS), jank sob carga ou latência de rede do Blazor Server.
- **Tolerâncias numéricas**: desvios abaixo de `0,5 px` por quadro em trajetórias, `1 px` por borda em geometria estática, `16` por canal RGB ou `0,5%` dos pixels da região/tela não reprovam a comparação.
- **Subconjunto de `motion.js` e gestos**: o runtime de gestos cobre apenas `x`, `y`, `scale`, `rotate` e `opacity` com `useMotionValue`, `useSpring` (parâmetros estáticos positivos), eventos de ponteiro simples e `drag` (`x`/`y`/livre, restrições numéricas ou por container, elasticidade, inércia e retorno à origem). Não cobre animações de layout (`layout`), transições de saída (`AnimatePresence`), curvas JS arbitrárias, compartilhamento de `MotionValue` entre múltiplos elementos nem elementos móveis dentro de listas, condicionais ou outros componentes.
- **Escopo dos catálogos por tecnologia**: `Magnet` (mola) e `Slider` (arraste/inércia) são exercitados nas provas de React e Vue; HTML e Svelte não incluem esses gestos de mola/arraste. O modo `--quick` cobre `390 px` (`light`/`dark`, `no-preference`), enquanto a matriz completa de 12 cenários (`390`/`768`/`1440` × `light`/`dark` × `no-preference`/`reduce`) foi validada em `comparison/run.js`.
