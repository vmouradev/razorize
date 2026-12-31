# Publicação da versão 0.4.0

A versão distribuída vem de `src/Transpiler.Tsx/package.json`. O projeto de
desenvolvimento é privado. O empacotador cria o pacote público `razorize`
com a CLI, o emissor .NET e os fontes do runtime.

## Revisão

Revise e integre os PRs nesta ordem:

`#61 → #72 → #73 → #74 → #75 → #76 → #77 → #78 → #79 → #80 → #81 → #71`.

O PR #62 foi substituído por essa divisão. Antes de integrar cada PR, confira
se sua base já é `main`. Se ainda apontar para a branch anterior, altere a
base após a integração dela e confira o diff. Use **merge commit** para
preservar a ancestralidade entre as etapas. Não use squash ou rebase merge
nessa sequência. O PR #71 contém a versão e deve ser integrado por último.

No checkout do commit aprovado, instale as dependências e valide:

```powershell
npm --prefix src/Transpiler.Tsx ci
./scripts/verify.ps1 -Mode full
npm --prefix src/Transpiler.Tsx run test:pack
```

O teste do pacote instala um arquivo npm em um consumidor temporário e
compila bibliotecas nativa e com runtime fora do repositório.

## Pacote para publicação

Execute na raiz do checkout aprovado:

```powershell
npm --prefix src/Transpiler.Tsx run pack:cli -- ./.interno/releases/0.4.0
npm publish ./.interno/releases/0.4.0/razorize-0.4.0.tgz --access public --tag latest --dry-run
Get-FileHash ./.interno/releases/0.4.0/razorize-0.4.0.tgz -Algorithm SHA256
```

Confira nome, versão, conteúdo e hash do arquivo. Publique esse mesmo arquivo
após aprovar a revisão e autenticar a conta com permissão no pacote:

```powershell
npm whoami
npm publish ./.interno/releases/0.4.0/razorize-0.4.0.tgz --access public --tag latest
npm view razorize@0.4.0 version dist.integrity
npm view razorize dist-tags --json
npx --yes --package=razorize@0.4.0 razorize version
```

O npm pode solicitar autenticação adicional. Não salve tokens ou códigos no
repositório. O envio de um PR e o dry run não publicam o pacote. Não execute
`npm publish` diretamente em `src/Transpiler.Tsx`, que é privado.
