# Catálogos de referência

Três implementações originais de um cartão de publicação exercitam as mesmas interações em HTML com JavaScript, React com TSX e Vue com componentes SFC. Cada cartão reúne um botão, uma região expansível e um indicador de atividade. As três implementações compartilham os tokens de cor, os temas e os estilos de movimento reduzido de [theme.css](theme.css).

O [inventário manual](inventory.json) identifica cada item pelo arquivo e, quando necessário, pelo identificador do template ou pelo nome do componente exportado. Os resultados esperados são independentes do transpilador. Esta suíte valida os originais. Uma comparação com componentes Blazor exige uma saída gerada e um roteiro de equivalência separado.

## Reprodução

Na pasta `tests/catalogs`, com Node.js 26 e npm, execute os comandos abaixo. No Windows PowerShell, use `npm.cmd` e `npx.cmd` se necessário.

```sh
npm ci --ignore-scripts
npx playwright install chromium --only-shell
npm test
npm run build
```

A instalação inicial obtém os pacotes e o Chromium. Com os artefatos já em cache, use `npm ci --offline --ignore-scripts --no-audit --no-fund` e reutilize a revisão instalada do navegador. As dependências dos catálogos ficam separadas das dependências do leitor TSX.

Os testes fazem duas preparações em diretórios temporários distintos, com a mesma instalação de dependências. Comparam os nove hashes SHA-256 e exercitam as três implementações nos temas claro e escuro. Cada página recebe os arquivos em memória via Playwright, com rede offline e service workers bloqueados. O roteiro confere texto, cor de fundo, expansão, foco, teclado, clique e desativação da animação com movimento reduzido.

O build grava `dist/{html,react,vue}/index.html`, os scripts, o CSS e `dist/sha256.json`. Abra cada página com `?theme=dark` para testar o tema escuro. O conteúdo de `dist` é local e inclui código das dependências durante a execução.

## Integridade e origem

- [sources.lock.json](sources.lock.json) fixa os bytes dos arquivos de entrada e do preparo. O [lock do npm](package-lock.json) registra versões, integridade, origem e licenças declaradas pelos pacotes. A interface usa apenas fontes de sistema e CSS próprio, sem mídia externa.
- Para revisar uma referência, altere deliberadamente a revisão e o inventário manual, confira os arquivos modificados e só então atualize os hashes com o comando abaixo. Revise o diff e repita a suíte.
- O empacotador e o navegador recebem apenas variáveis selecionadas do ambiente. Os diretórios temporários e a filtragem de variáveis não isolam o sistema operacional. Execute somente referências e dependências confiáveis.

```sh
node --input-type=module -e "import {fingerprint} from './prepare.js'; import {writeFile} from 'node:fs/promises'; await writeFile('sources.lock.json', JSON.stringify(await fingerprint(), null, 2) + '\\n')"
```
