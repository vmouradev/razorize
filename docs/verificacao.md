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
