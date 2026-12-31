<h1 align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/branding/hero-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/branding/hero-dark.png">
  <img alt="Razorize — Web components in. Blazor components out." src="assets/branding/hero-dark.png" width="100%">
</picture>
</h1>

<p align="center">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-8054ff"></a>
  <a href="https://www.npmjs.com/package/razorize"><img alt="npm" src="https://img.shields.io/npm/v/razorize?color=8054ff"></a>
  <a href="https://nodejs.org/"><img alt="Node.js 26+" src="https://img.shields.io/badge/Node.js-26%2B-137e89"></a>
  <a href="https://dotnet.microsoft.com/download/dotnet/11.0"><img alt=".NET SDK 11" src="https://img.shields.io/badge/.NET_SDK-11-6536d3"></a>
</p>

[**Português (Brasil)**](README.pt-BR.md) · [Quick start](#quick-start) · [Architecture](#compiler-architecture) · [Compatibility](#library-compatibility) · [CLI](#cli-reference) · [Contributing](#contributing)

## What is Razorize?

**Razorize** is a command-line transpiler that turns web UI components into a **Razor Class Library** for Blazor Server and Blazor WebAssembly. Give it a source directory or an installed npm package. Reference the generated .NET project, pass parameters in Razor and handle events in C#. Complex components are converted too, such as Mantine's `Modal`, `Select` and `MultiSelect`.

Source readers share a typed intermediate representation (IR). Published packages take a separate JavaScript-to-C# path. Both produce a buildable library and a report that identifies unsupported exports.

## Why Razorize?

A design system may already have a React or Vue implementation. With Razorize, a .NET team can select the components it needs, inspect the generated API and test how those components behave inside Blazor. Node.js runs the compiler. The deployed app uses .NET and, where needed, browser interop.

### Key features

- **Select exports.** Repeat `--select` to narrow a conversion. Inspect dependencies and blocked exports in `reports/conversion.json`.
- **Review updates.** Preview file changes with `--dry-run`. The CLI detects edits to generated files before replacing them.
- **Check behavior.** Use `verify` with an interaction plan to compare the original and generated components in Chromium.

## Installation

Install [Node.js 26+](https://nodejs.org/) with npm and the [.NET 11 SDK](https://dotnet.microsoft.com/download/dotnet/11.0). The npm package includes the emitter. The SDK builds the generated projects and downloads the `Microsoft.*` packages they need from nuget.org. The library targets .NET 10 and also works in .NET 11 apps.

```sh
npm install -g razorize
razorize version
```

For a pinned install, use `npm install -g razorize@0.3.2`. To install a local archive, run `npm install -g ./razorize-0.3.2.tgz`. Remove either install with `npm uninstall -g razorize`.

## Quick start

Create a directory called `ui` with the two files below. Run all commands from its **parent directory**. This source-only example needs no React installation.

**`ui/package.json`**

```json
{ "name": "ui", "version": "1.0.0", "main": "index.tsx" }
```

### Before & after

**Before · `ui/index.tsx`**

```tsx
export function Toggle({ active, onActiveChanged }: {
  active: boolean;
  onActiveChanged: (next: boolean) => void;
}) {
  return (
    <button type="button" onClick={() => onActiveChanged(!active)}>
      {active ? "On" : "Off"}
    </button>
  );
}
```

```sh
razorize convert ./ui --out ./generated --name MyUI --strict
```

Expect one complete export and zero blocked exports. This fixture omits license metadata, so the report also records `missing-license` and `isDistributable: false`. Conversion and license review have separate outcomes.

**After · `generated/src/MyUI/Components/Toggle.razor`** — actual output from Razorize 0.1.0.

```razor
@namespace MyUI.Components
@using Microsoft.AspNetCore.Components.Web
<button data-ui="my-ui" type="@("button")" @onclick="@(() => ActiveChanged.InvokeAsync(!Active))">@((Active ? "On" : "Off"))</button>
@code {
    [global::Microsoft.AspNetCore.Components.Parameter]
    [global::Microsoft.AspNetCore.Components.EditorRequired]
    public bool Active { get; set; }
    [global::Microsoft.AspNetCore.Components.Parameter]
    [global::Microsoft.AspNetCore.Components.EditorRequired]
    public global::Microsoft.AspNetCore.Components.EventCallback<bool> ActiveChanged { get; set; }
}
```

The compiler maps `active` to a Boolean parameter and `onActiveChanged` to an `EventCallback<bool>`. Blazor recognizes the pair as a two-way binding. The parent owns the value.

### Use the generated library

```sh
dotnet new blazor --interactivity Server --empty --output Host
dotnet add Host reference generated/src/MyUI/MyUI.csproj
```

Replace `Host/Components/Pages/Home.razor` with the consumer below.

```razor
@page "/"
@rendermode InteractiveServer
@using MyUI.Components

<Toggle @bind-Active="enabled" />

@code {
    private bool enabled;
}
```

Run `dotnet run --project Host` and open the printed URL. Two clicks should change **Off → On → Off**. The generated gallery supplies a placeholder callback for this component. Use the bound page above to check state changes.

<details>
<summary>How the first click reaches C#</summary>

```mermaid
sequenceDiagram
    participant H as Home.razor
    participant T as Toggle.razor
    participant B as Browser
    H->>T: Active = false
    T->>B: Render Off
    B->>T: Click via Blazor Server
    T->>H: ActiveChanged.InvokeAsync(true)
    H->>H: Set enabled = true
    H->>T: Active = true
    T->>B: Render On
```

</details>

## How it works

[![Razorize compiler pipeline](assets/branding/compiler-pipeline.svg)](assets/branding/compiler-pipeline.svg)

**Source mode** follows local exports, resolves component references and converts supported UI constructs into editable Razor files. Use it when you own the source and want to work directly with the generated markup.

**Package mode** reads an installed package’s type declarations, matches component contracts and translates reachable JavaScript definitions to C#. It ships runtime source and a browser bridge with the library. A project can therefore include JavaScript for DOM operations even when its component logic runs in C#.

## Compiler architecture

```mermaid
flowchart TD
  S["Source input · local exports"] --> P["Parse with framework readers"]
  P --> L["Link references and collect diagnostics"]
  L --> J["JSON · component and expression schemas v1"]
  J --> IR["Typed IR · ComponentModule"]
  IR --> T["Map names and resolve component dependencies"]
  T --> R["Emit Razor components"]
  N["Package input · installed npm module"] --> D["Read type declarations and match contracts"]
  D --> G["Parse JS and trace reachable declarations"]
  G --> C["Emit C# components, modules and runtime"]
  R --> A["Assemble library, assets, gallery and reports"]
  C --> A
  A --> V["Check changes and conflicts"]
  V -->|Changed output| B["Build gallery and referenced RCL in staging"]
  B -->|Success| F["Recheck conflicts and write Razor Class Library"]
  B -->|Failure| E["Report errors and keep previous output"]
  V -->|Dry run| H["Report planned changes"]
```

- **Parsing and linking.** [Transpiler.Tsx](src/Transpiler.Tsx) selects readers by file suffix. In source mode, the CLI links components and sends a versioned JSON document to [Transpiler.Inspect](tools/Transpiler.Inspect/Program.cs) over standard input.
- **Typed IR.** [Transpiler.Json](src/Transpiler.Json) checks the schema versions and constructs [Transpiler.Core](src/Transpiler.Core) records. Elements, slots, conditionals and keyed lists have distinct node types. The model checks references and scope. Source spans connect diagnostics to the original input.
- **Razor emission.** [Transpiler.Razor](src/Transpiler.Razor) maps component and parameter names, compiles dependencies and emits files for supported components. A failed dependency can block its consumers.
- **Package translation.** The [JavaScript translator](src/Transpiler.Tsx/script-translator.js) follows ESM and CommonJS definitions. [Transpiler.Runtime](src/Transpiler.Runtime) implements JavaScript value semantics, rendering and event handling in C#. [script-bridge.js](src/Transpiler.Runtime/wwwroot/script-bridge.js) connects that code to browser APIs.
- **Build validation.** Both routes [build the generated gallery](src/Transpiler.Tsx/library.js) against the library in a temporary directory. Unchanged output skips compilation. Before writing changes, the CLI [checks for conflicts again](src/Transpiler.Tsx/promotion.js).

## Supported frameworks

| Input | Source reader | Installed package (`--package`) |
| --- | --- | --- |
| React | TSX / JSX · TypeScript | React component contracts |
| Vue | `.vue` · `@vue/compiler-sfc` | Vue component contracts |
| Svelte | `.svelte` · Svelte compiler | — |
| Angular | `.component.ts` · `@angular/compiler` | — |
| HTML + CSS + JS | `.html` · parse5 | — |
| Typed text functions | — | Single props object and string return type |

Support depends on the constructs used by each export. See the [reader registry](src/Transpiler.Tsx/reader-registry.js), [source constraints](docs/leitores.md) and [package contracts](src/Transpiler.Tsx/package-contracts.js).

## Library compatibility

The [December 2026 comparison](https://github.com/vmouradev/razorize/blob/0b5d947/README.md#bibliotecas-testadas) covered **3,832 initial renders across 15 libraries** in Chromium on Windows. In 2,187 cases with visible content, the observed structure, CSS classes, accessibility roles and text matched. No case failed exclusively in Blazor.

<details>
<summary>Initial render results by library</summary>

| Library | Source | Cases | Matched | Both empty | Both failed in isolation | Only original failed |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Chakra UI | React | 815 | 114 | 94 | 601 | 6 |
| PrimeReact | React | 649 | 432 | 187 | 11 | 19 |
| HeroUI | React | 419 | 270 | 56 | 93 | 0 |
| Mantine | React | 310 | 129 | 31 | 149 | 1 |
| Fluent UI | React | 256 | 242 | 0 | 14 | 0 |
| Radix | React | 195 | 43 | 18 | 134 | 0 |
| MUI | React | 142 | 108 | 18 | 16 | 0 |
| React Bootstrap | React | 110 | 88 | 9 | 13 | 0 |
| Ant Design | React | 70 | 59 | 6 | 5 | 0 |
| Headless UI | React | 63 | 16 | 5 | 42 | 0 |
| Vuetify | Vue | 223 | 205 | 18 | 0 | 0 |
| PrimeVue | Vue | 185 | 153 | 32 | 0 | 0 |
| Naive UI | Vue | 156 | 137 | 19 | 0 | 0 |
| Quasar | Vue | 123 | 98 | 25 | 0 | 0 |
| Element Plus | Vue | 116 | 93 | 23 | 0 | 0 |
| **Total** | | **3,832** | **2,187** | **541** | **1,078** | **26** |

Some components require a parent. Retesting 594 Chakra UI components inside their root yielded 331 matches, 24 empty cases, 232 failures in both environments and 7 failures in the original alone. This subset overlaps the table.

</details>

## Validation and test results

On Windows with Node.js 26.15.1 and .NET SDK 11.0.101, a clean checkout of [`0b5d947`](https://github.com/vmouradev/razorize/commit/0b5d9470afd7e552d2a21c2952a44a1a06bf96d3) passed **103 .NET tests, 214 Node.js tests and 55 integration tests**. The [commands below](#contributing) reproduce those suites. The quick start was also exercised separately in Chromium.

**Build success**, **initial rendering** and **behavioral equivalence** answer different questions. The table covers initial rendering only. Empty results and failures on both sides provide little evidence. The comparison did not measure clicks, keyboard navigation, screen reader behavior or pixel-level fidelity.

Use [verification plans](docs/verificacao.md) to test interactions. The [browser catalogs](tests/catalogs/README.md) include focus, state, computed styles and accessibility checks. The [performance harness](tests/catalogs/proofs/performance.js) samples startup and frame intervals. The compatibility counts above measure neither speed nor memory usage.


## CLI reference

Run `razorize` without arguments for the interactive terminal. Help text is in Portuguese. Use `--json` for scripts.

| Command | Purpose |
| --- | --- |
| `razorize inspect <folder>` | Inventory source modules and exports. |
| `razorize analyze <folder>` | Report which components can be converted and why others were blocked. |
| `razorize convert <folder> --out <dir> --name <Name>` | Build a library with a PascalCase project name. Keep input and output directories separate. |
| `razorize verify <library> --plan <file> --out <dir>` | Compare the library against a reference. Add `--strict` to propagate verification failures to the exit code. |
| `razorize fetch` | Retrieve a pinned Git commit, npm version or offline archive. See `razorize help fetch`. |
| `razorize resources <folder> --scope <name>` | Inspect styles, images, fonts and licenses. |
| `razorize help [command]` · `razorize version` | Show usage or the installed version. |

### Compatibility analysis

Use `razorize analyze ./app --package @mantine/core --select Badge --json` to check one export or `razorize analyze ./ui` for source code. Analysis skips library generation and compilation. The `coverage` field is the fraction of analyzed exports accepted by the transpiler, or `null` when no exports were assessed. Visual equivalence remains unverified. Exit codes are 0 for complete analysis without conversion blockers, 2 for incomplete conversion and 1 for errors.

### Package conversion

Start with an empty `app` directory. The following versions were used to convert `Badge` and `MantineProvider`. See the [conversion guide](docs/conversao.md) for provider configuration and Vue plugins.

```sh
npm install --prefix ./app --ignore-scripts @mantine/core@9.9.2 @mantine/hooks@9.9.2 react@19.3.1 react-dom@19.3.1 @types/react@19.3.4
razorize convert ./app --package @mantine/core --provider MantineProvider --select Badge --out ./mantine --name MantineUI
```

| `convert` | Effect |
| --- | --- |
| `--package <name>` | Resolve the installed package from the input folder. |
| `--contract <file.mjs>` | Add a local component contract to the built-in `--package` contracts. |
| `--provider` · `--plugin` | Supply a React wrapper or Vue plugin, such as `ChakraProvider:value=defaultSystem` or `primevue#Config`. |
| `--select` | Repeat once per export. Omit to consider all candidates. |
| `--strict` | Prevent a partial conversion from being written. |
| `--dry-run` | Preview changes without building or writing the destination. |
| `--strategy` | Folders default to `native` and packages to `runtime`. Forcing an incompatible backend blocks the export. |
| `--watch` | Convert immediately and again after changes. Stop with Ctrl+C. With `--json`, each attempt emits one line including `exitCode`. |
| `--no-cache` | Disable local cache reads and writes. Previews with `--dry-run` already bypass the cache. |
| `--no-js` | Disable JavaScript emission in source mode. |

With `--strategy auto`, folders only accept React constructs covered by native equivalence tests. Anything without that coverage goes to the runtime. `hybrid` uses native Razor for everything it can emit and the runtime for the rest, in the same library. Each exported component belongs entirely to one of them. In folders, the runtime reads React only, requires `@types/react`, and blocks Tailwind, CSS Modules, code from installed packages, and elements that cannot receive the style scope. In packages, `hybrid` and `native` read simple compiled `jsx()` components whose parameters match the declaration, and `auto` still uses the runtime. When a runtime component reads the elements it receives, the others also move to the runtime when possible. See `strategy` and `strategyReasons` in `reports/conversion.json`. Run `verify` to evaluate your component.

**Conversion exit codes** — `0` complete, `1` error, `2` incomplete. A partial conversion can write supported components. Check `isPromoted` to see whether the destination holds the requested result.

#### Local package contracts

Use only trusted files. `--contract` executes the module in Node with your user permissions, even during `--dry-run`. Paths are relative to the working directory. Conversion caching is disabled and changes to the module require restarting `--watch`. The separate `--plugin` option still configures Vue plugins.

To recognize a function `Score(props)` that returns a number, save the example as `numeric.mjs`. Return `null` to skip an export. If two contracts recognize the same export, conversion fails with `ambiguous-component`.

```js
export const apiVersion = 1;
export default ({ checker }) => ({
  match(name, type) {
    const [signature] = type.getCallSignatures();
    if (name !== "Score" || !signature || checker.typeToString(signature.getReturnType()) !== "number") return null;
    const [props] = signature.getParameters();
    return props ? { props: checker.getTypeOfSymbol(props) } : null;
  }
});
```

```sh
razorize convert ./app --package scores --contract ./numeric.mjs --out ./scores --name ScoreUI
```

A contract can also teach a new component format. Return `mount` with the path of a local module that exports `adapt(original)` and returns a React component, and `bindings: [bindings.react]` using the `bindings` the factory receives. The adapter is translated together with the package. See [`hybrid.test.js`](tests/catalogs/hybrid.test.js) for a complete example with a widget that uses no framework. The original JavaScript does not run in the browser, so the translator limits still apply.

**Verification has its own exit codes.** With `verify --strict`, an approved plan returns `0`, an unapproved plan without failed items returns `2`, and a failed item returns `3`. Check `verification.json` in the directory passed to `verify --out` for the measured results.

## Generated project structure

```text
generated/
├── src/MyUI/
│   ├── MyUI.csproj
│   └── Components/Toggle.razor
├── samples/Gallery/
├── reports/
│   ├── conversion.json
│   ├── diagnostics.sarif
│   ├── mapping.json
│   └── verification.json
├── source.lock.json
├── THIRD-PARTY-NOTICES.txt
└── README.md
```

`reports/mapping.json` maps original exports and properties to generated components, files and parameters. `reports/diagnostics.sarif` lists conversion diagnostics in SARIF 2.1.0 format.

In `reports/mapping.json`, each `locations` entry links an `original` span to a `generated` position. Lines and columns start at 1. Columns count UTF-16 code units. Razor mappings cover markup elements, attributes, events and expressions, nested ones included, plus parameters, boolean states and instance identifiers. Package mappings cover classes and properties with identifiable TypeScript declarations, including properties inherited from a shared generated class. The parts of an expression and runtime instructions do not have individual mappings.

The quick start produces this layout. Package mode generates `.cs` components, `Scripts/Library.cs`, `Runtime/` and `wwwroot/script-bridge.js`. For styles and static assets, follow the generated README. The lock file records source, tooling and output information for subsequent conversions.

## Current limitations

- On Blazor WebAssembly, the browser suite covers React packages in Chromium with a published .NET 10 app. WebAssembly threads have not been checked. On Blazor Server, the suite was also run in the Firefox and WebKit builds from Playwright. In both, a zero-delay timer and an animation frame requested almost together can run in a different order than in React. WebAssembly has not been checked in them. `razorize verify` and the generated gallery run on Blazor Server.
- Source readers implement subsets of each framework. The package translator has gaps such as decorators and classes extending browser types like `HTMLElement`. The tagline uses “web components” broadly. Custom Elements are not a supported package contract.
- On Blazor Server, round trips affect pointer input and layout reads. A conditional `preventDefault` may arrive after the browser performs its default action. On Blazor WebAssembly it arrives in time unless the runtime is still busy with an earlier event. On both hosts, the browser itself keeps the page still when an arrow key is pressed in a `combobox` or `listbox` field.
- On Blazor Server, a key still on its way when a timer expires on the server can act after that timer, in a different order than in the browser. This is more likely with high latency or a busy server.
- On Blazor Server, pressing Space as soon as a read-only `combobox` appears, while the page is still starting, can occasionally scroll the page.
- React Aria collections, such as `ComboBox` and `ListBox`, render into a DOM written in JavaScript and are not supported.
- On Blazor Server, once eight renders are paused in a [host](src/Transpiler.Runtime/JsHost.cs), further work queues before the render body starts. This can delay display under load.

## Roadmap

**Proposed work for discussion.** Extend interaction plans to more composite components, publish reproducible performance baselines and measure render queue latency across concurrent circuits. These are proposals without release dates.

## Documentation

The detailed guides are in Brazilian Portuguese.

| Guide | Scope |
| --- | --- |
| [Conversion](docs/conversao.md) | Package selection, updates, pinned inputs and notices |
| [Readers](docs/leitores.md) | Component syntax, state, styles and motion |
| [Architecture](docs/arquitetura.md) | Expressions, IR, visitors and emission |
| [Runtime](docs/runtime.md) | JavaScript translation, effects and browser interop |
| [Verification](docs/verificacao.md) | Reference pages, steps and comparison criteria |
| [Test catalogs](tests/catalogs/README.md) | Browser setup and test commands |

## Contributing

Run the following from a fresh checkout. The internal projects use the `Transpiler` prefix.

```sh
git clone https://github.com/vmouradev/razorize.git
cd razorize
npm --prefix src/Transpiler.Tsx ci --ignore-scripts
dotnet build Transpiler.sln -c Release
dotnet test Transpiler.sln -c Release --no-build
npm --prefix src/Transpiler.Tsx test
npm --prefix src/Transpiler.Tsx run test:integration
```

Use `node src/Transpiler.Tsx/cli.js help` to run the checkout. To link the local CLI globally, run `npm link --ignore-scripts` inside `src/Transpiler.Tsx`. Remove that link with `npm unlink --global transpiler-tsx`. On Windows, use `npm.cmd` and `razorize.cmd` if PowerShell blocks scripts.

To build the npm archive locally, run `npm --prefix src/Transpiler.Tsx run pack:cli -- ../packages` from the repository root. The [packager](tools/pack-cli.mjs) assembles the CLI, .NET emitter and runtime sources.

For conversion issues, include a minimal input, the command, expected output and diagnostics. Keep commits focused and describe scope, validation and known limits in the [pull request template](.github/pull_request_template.md).

## License

Razorize is licensed under the [MIT License](LICENSE). Copyright © 2026 Victor Moura.

Source libraries retain their own license terms. When a conversion includes Razorize runtime files, the browser bridge or the motion module, the CLI adds the MIT notice to `THIRD-PARTY-NOTICES.txt`. Keep the applicable notices with redistributed copies and review the conversion report.

Razorize is independent of Microsoft and the libraries listed here.
