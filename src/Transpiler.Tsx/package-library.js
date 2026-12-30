import { planStrategies } from "./strategy.js";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describeChanges } from "./changes.js";
import { build, licenseCodes, lockFile, outputFolder, runConversion, writeReportsAndLock } from "./library.js";
import { gallery, notices, project } from "./library-files.js";
import { readPackageTypes } from "./package-types.js";
import { progress } from "./progress.js";
import { digest, hasPendingUpdate, planPromotion, promote, readManifest, recover } from "./promotion.js";
import { allows } from "./resources.js";
import { createTranslator } from "./script-translator.js";
import { inspectCssResources } from "./styles.js";

const runtime = fileURLToPath(new URL("../Transpiler.Runtime/", import.meta.url));
const types = { text: "string?", style: "string?", "text-value": "string?", flag: "bool?", number: "double?", content: "RenderFragment?", value: "object?", reference: "Action<ElementReference>?", event: "EventCallback<EventArgs>",
  "flag-event": "EventCallback<bool>", "number-event": "EventCallback<double>", "text-event": "EventCallback<string?>", "value-event": "EventCallback<object?>" };
// A bound event has the type of its parameter, as @bind requires.
const eventType = ({ kind, binds }) => binds ? `EventCallback<${types[binds]}>` : types[kind];
const boundReader = kind => kind === "flag" ? "value => Js.Nullish(value) ? null : ReadFlag(value)" : kind === "number" ? "value => Js.Nullish(value) ? null : ReadNumber(value)" : kind.startsWith("text") ? "ReadText" : "ReadValue";
const readers = { "flag-event": "ReadFlag", "number-event": "ReadNumber", "text-event": "ReadText", "value-event": "ReadValue" };

function resolveStylePath(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return null;
  return resolveStylePath(value.style ?? value.import ?? value.default);
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function memberOf(parameters) {
  const declared = parameters.flatMap(item => [`    [Parameter] public ${eventType(item)} ${item.name} { get; set; }`,
    ...(item.objectName ? [`    [Parameter] public object? ${item.objectName} { get; set; }`] : [])]);
  const writes = parameters.flatMap(({ name: parameter, objectName, source, kind, isNumeric, binds }) => {
    const key = JSON.stringify(source);
    return [binds ? `SetEvent(props, ${key}, ${parameter}, ${boundReader(binds)});` : readers[kind] ? `SetEvent(props, ${key}, ${parameter}, ${readers[kind]});` : kind === "event" ? `SetEvent(props, ${key}, ${parameter});`
      : kind === "reference" ? `SetReference(props, ${parameter});` : kind === "style" ? `SetStyle(props, ${parameter});` : kind.startsWith("text") ? `SetText(props, ${key}, ${parameter}, ${Boolean(isNumeric)});` : `Set(props, ${key}, ${parameter});`,
    ...(objectName ? [`Set(props, ${key}, ${objectName});`] : [])];
  });
  return { declared, writes };
}

const signature = ({ name, objectName, source, kind, isNumeric, binds }) => JSON.stringify([name, objectName, source, kind, isNumeric, binds]);

// Libraries with style properties repeat hundreds of them in every component, which can exhaust the memory of the compiler.
function sharedParameters(models) {
  const owners = new Map();
  for (const model of models) for (const key of model.parameters.map(signature)) owners.set(key, (owners.get(key) ?? new Set()).add(model.name));
  const groups = new Map();
  for (const names of owners.values()) if (names.size > 1) groups.set([...names].join(), { names, size: (groups.get([...names].join())?.size ?? 0) + 1 });
  const taken = new Set(models.flatMap(model => [model.name, ...model.parameters.flatMap(item => [item.name, item.objectName])]));
  const bases = new Map();
  for (const { names } of [...groups.values()].filter(item => item.size >= 100).sort((a, b) => b.names.size * b.size - a.names.size * a.size)) {
    if ([...names].some(item => bases.has(item))) continue;
    const keys = new Set([...owners].filter(([, own]) => own.size >= names.size && [...names].every(item => own.has(item))).map(([key]) => key));
    let name = "SharedParameters";
    for (let index = 2; taken.has(name); index++) name = "SharedParameters" + index;
    taken.add(name);
    const base = { name, keys, parameters: models.find(item => names.has(item.name)).parameters.filter(item => keys.has(signature(item))) };
    for (const item of names) bases.set(item, base);
  }
  return bases;
}

function packageLocations(files, library, converted, bases) {
  const indexed = new Map();
  function declarations(name) {
    if (indexed.has(name)) return indexed.get(name);
    const file = library + "Components/" + name + ".cs";
    const positions = new Map();
    for (const [index, line] of files.get(file).toString("utf8").split("\n").entries()) {
      const match = /^(?:public sealed class |    \[Parameter\] public \S+ )(\w+)\s/.exec(line);
      if (match) positions.set(match[1], { file, line: index + 1, column: match[0].length - match[1].length });
    }
    indexed.set(name, positions);
    return positions;
  }

  const locations = [];
  for (const { model } of converted) {
    const component = model.name;
    const base = bases.get(component);
    const own = declarations(component);
    if (model.span && own.has(component)) {
      locations.push({ component, kind: "component", parameter: null, original: model.span, generated: own.get(component) });
    }
    for (const parameter of model.parameters) {
      if (!parameter.span) continue;
      const owner = base?.keys.has(signature(parameter)) ? declarations(base.name) : own;
      const generated = owner.get(parameter.name);
      if (generated) locations.push({ component, kind: "parameter", parameter: parameter.name, original: parameter.span, generated });
    }
  }
  return locations;
}

function component(namespace, { name, parameters }, { script, defaults = [], base }) {
  const { declared, writes } = memberOf(base ? parameters.filter(item => !base.keys.has(signature(item))) : parameters);
  return `#nullable enable
using Microsoft.AspNetCore.Components;
using ${namespace}.Runtime;

namespace ${namespace}.Components;

public ${script ? "sealed" : "abstract"} class ${name} : ${base?.name ?? "JsComponent"}
{
${declared.join("\n")}
${script ? `
    protected override object? ScriptType => ${script};
` : ""}
    protected override void WriteProps(JsObject props)
    {
${[...(base ? ["base.WriteProps(props);"] : []), ...writes, ...defaults.map(({ source, value }) => `if (props.Read(${JSON.stringify(source)}) is JsUndefined) { _ = props.P(${JSON.stringify(source)}, ${value}); }`)].map(item => "        " + item).join("\n")}
    }
}
`;
}

function withObjects(item) {
  const used = new Set(item.parameters.map(({ name }) => name));
  return { ...item, parameters: item.parameters.map(parameter => {
    if (!["text-value", "style"].includes(parameter.kind)) return parameter;
    let objectName = parameter.name + "Object";
    while (used.has(objectName)) objectName += "Value";
    used.add(objectName);
    return { ...parameter, objectName };
  }) };
}

// The public paths of a package that declare types, with the shortest first.
function publicPaths(home, exports, typesOf) {
  return Object.entries(typeof exports === "object" && exports ? exports : {}).filter(([key]) => key.startsWith("./")).flatMap(([key, value]) => {
    const types = typesOf(value);
    if (!types) return [];
    if (!types.includes("*")) return existsSync(join(home, types)) ? [{ file: join(home, types), path: key.slice(2) }] : [];
    const [start, end] = types.split("*");
    const folder = join(home, start.slice(0, start.lastIndexOf("/") + 1));
    return !existsSync(folder) ? [] : readdirSync(folder, { recursive: true }).map(item => "./" + relative(home, join(folder, item)).split(sep).join("/"))
      .filter(item => item.startsWith(start) && item.endsWith(end) && item.length > start.length + end.length && !item.includes("/node_modules/"))
      .map(item => ({ file: join(home, item), path: key.slice(2).replace("*", item.slice(start.length, item.length - end.length)) }));
  }).sort((a, b) => a.path.split("/").length - b.path.split("/").length || (a.path < b.path ? -1 : 1));
}

function showcase(namespace, models, provider) {
  const samples = { text: "Texto", style: "", "text-value": "Texto", flag: "false", number: "1" };
  const cases = models.map(({ name, parameters }) => {
    const attributes = parameters.filter(item => item.isRequired && Object.hasOwn(samples, item.kind)).map(item => ` ${item.name}="${item.isNumeric ? "1" : samples[item.kind]}"`).join("");
    const tag = `${namespace}.${name}`;
    return `                case "${name}":\n                    <${tag}${attributes}${parameters.some(item => item.name === "ChildContent") ? `>Conteúdo</${tag}>` : " />"}\n                    break;\n`;
  });
  const content = `<ErrorBoundary @key="selected">
        <ChildContent>
            @switch (selected)
            {
${cases.join("")}            }
        </ChildContent>
        <ErrorContent Context="error">
            <p role="alert">Este componente não abriu sozinho. Ele pode precisar de outro componente em volta ou de dados.</p>
            <pre>@error.Message</pre>
        </ErrorContent>
    </ErrorBoundary>`;
  return `@using Microsoft.AspNetCore.Components.Web

<style>
    .gallery-menu { display: flex; flex-wrap: wrap; gap: 6px; padding: 16px; max-height: 40vh; overflow: auto; border-bottom: 1px solid #ccc; }
    .gallery-menu [aria-current] { font-weight: 700; }
    .gallery-item { padding: 24px 16px; }
</style>
<nav class="gallery-menu" aria-label="Componentes">
    @foreach (string name in names)
    {
        <button type="button" aria-current="@(name == selected ? "true" : null)" @onclick="() => selected = name">@name</button>
    }
</nav>
<main class="gallery-item">
    <h1>@selected</h1>
    ${provider ? `<${namespace}.${provider}>${content}</${namespace}.${provider}>` : content}
</main>

@code {
    static readonly string[] names = [${models.map(item => JSON.stringify(item.name)).join(", ")}];
    string selected = names[0];
}
`;
}

function readme({ name, scope, hasStyle, provider, conversion }) {
  const { totals, exports, library } = conversion;
  return `# ${name}

Biblioteca Blazor gerada a partir de \`${library.source}\` ${library.version}.

## Uso

Adicione uma referência a \`src/${name}/${name}.csproj\` e o namespace em \`_Imports.razor\`.

\`\`\`razor
@using ${name}.Components
\`\`\`
${hasStyle ? `
Carregue os estilos no \`<head>\` da página.

\`\`\`html
<link rel="stylesheet" href="_content/${scope}/${scope}.css" />
\`\`\`
` : ""}${provider ? `
Coloque os componentes dentro de \`<${provider}>\`.
` : ""}
Eventos e estado precisam de um modo interativo, no Blazor Server ou no Blazor WebAssembly. Parâmetros terminados em \`Object\` recebem objetos, por exemplo valores por largura de tela. Outros atributos HTML são repassados ao componente.

Funções passadas como parâmetro devem ser criadas com \`Js.Fn\`. Um parâmetro de objeto aceita um elemento da página capturado com \`@ref\`. Nos componentes React, \`ElementRef\` entrega o elemento do componente quando a origem repassa \`ref\`: \`ElementRef="value => field = value"\`.

A galeria em \`samples/Gallery\` abre um componente por vez, com valores de exemplo. Alguns só funcionam dentro de outros, e a galeria avisa quando isso acontece.

## Cobertura

${totals.complete} de ${totals.exports} componentes convertidos. Os motivos dos bloqueios estão em \`reports/conversion.json\`. A equivalência com a origem não foi verificada.

| Componente | Conversão |
| --- | --- |
${exports.map(item => `| \`${item.export}\` | ${item.conversion === "complete" ? "Convertido" : "Bloqueado"} |`).join("\n")}
`;
}

export async function convertPackage(folder, { packageName, provider: wrapper = null, plugin = null, output, name, isStrict = false, isPreview = false, selection = [], strategy = "runtime", useCache = false, analyzeOnly = false, compile = build, contracts }) {
  if (!/^(?!(?:System|Microsoft)(?:\.|$))[A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)*$/.test(name ?? "")) fail("invalid-name", "The name must use PascalCase parts separated by dots.");
  if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(packageName)) fail("invalid-package", "The package name is not valid.");
  // "Name:property=export" gives the provider a value that the package exports.
  const [provider = null, settings = ""] = wrapper?.split(":") ?? [];
  const root = realpathSync.native(folder);
  const target = analyzeOnly ? null : outputFolder(root, output);
  if (!analyzeOnly && isPreview && hasPendingUpdate(target)) fail("interrupted-update", "The last update was interrupted. Convert without --dry-run to restore the previous version first.");
  const isRecovered = !analyzeOnly && !isPreview && recover(target);
  const options = { name, selection, strategy, isStrict, packageName, provider: wrapper, plugin };
  return runConversion({ root, target, options, compile, useCache: useCache && !isPreview && !isRecovered && !contracts },
    context => generatePackage({ ...context, root, target, name, isStrict, isPreview, selection, strategy, isRecovered, packageName, plugin, provider, settings, contracts }));
}

async function generatePackage({ compile, rules, tools, root, target, name, isStrict, isPreview, selection, strategy, isRecovered, packageName, plugin, provider, settings, contracts }) {
  const inside = path => {
    const real = realpathSync.native(path);
    const id = relative(root, real).split(sep).join("/");
    if (id.startsWith("../") || /^[a-z]:/i.test(id)) fail("outside-root", "The package must be installed inside the source folder.");
    return id;
  };
  const home = join(root, "node_modules", packageName);
  if (!existsSync(join(home, "package.json"))) fail("missing-package", `Install '${packageName}' in the source folder first.`);
  inside(home);
  const manifestOf = path => JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const manifest = manifestOf(home);
  const main = manifest.exports?.["."] ?? manifest.exports;
  const typesOf = item => [item?.import?.types, item?.types].find(path => typeof path === "string");
  const declarations = typesOf(main) ?? [manifest.types, manifest.typings].find(item => typeof item === "string");
  // TypeScript also reads the declarations next to the script. "./*" opens the whole folder, internal files included.
  const besides = item => { const script = [item?.import?.default, item?.import, item?.default, item].find(path => typeof path === "string" && /\.m?js$/.test(path) && !path.startsWith("./*")); return script?.replace(/\.(m?)js$/, ".d.$1ts"); };
  const paths = publicPaths(home, manifest.exports, item => typesOf(item) ?? besides(item)).map(({ file, path }) => ({ file, spec: `${packageName}/${path}` }));
  if (!declarations && !paths.length) fail("missing-types", "The package does not publish type declarations.");
  progress("read");
  const hasMain = declarations && existsSync(join(home, declarations));
  function locate(declaration) {
    const node = declaration.name ?? declaration;
    const file = node.getSourceFile();
    const source = relative(root, file.fileName).split(sep).join("/");
    if (source.startsWith("../") || isAbsolute(source)) return null;
    const start = file.getLineAndCharacterOfPosition(node.getStart(file));
    const end = file.getLineAndCharacterOfPosition(node.getEnd());
    return { source, startLine: start.line + 1, startColumn: start.character + 1, endLine: end.line + 1, endColumn: end.character + 1 };
  }
  const describeAll = entries => { const found = readPackageTypes(entries, contracts); return { ...found, components: new Map(found.exports.map(item => [item, found.describe(item, locate)]).filter(([, item]) => item)) }; };
  let described = hasMain || !paths.length ? describeAll([{ file: join(home, declarations), spec: packageName }]) : null;
  if (!described?.components.size && paths.length) described = describeAll(paths);
  const { components } = described;
  const translator = createTranslator({ bindings: described.bindings, places: new Map([...components.values()].filter(item => item.mount).map(item => [item.mount, join(home, "package.json")])) });
  const entryOf = spec => translator.resolve(join(root, "index.js"), spec);
  if (![...components.keys()].some(item => entryOf(described.origin(item).spec)) && !entryOf(packageName)) fail("missing-module", "The package does not publish an ES module.");

  if (!components.size) fail("no-components", "No export of the package matches a known component format.");
  const wanted = [...new Set([...(provider ? [provider] : []), ...(selection.length ? selection : components.keys())])].sort();
  const unknown = wanted.filter(item => !components.has(item));
  if (unknown.length) fail("unknown-export", `The package does not export the components ${unknown.map(item => `'${item}'`).join(", ")}.`);

  const kept = new Set();
  const mounts = new Map();
  const [pluginModule, pluginName = "default"] = plugin?.split("#") ?? [];
  const pluginFile = plugin && entryOf(pluginModule);
  const pluginEntry = pluginFile && translator.add(pluginFile, pluginName);
  const pluginIssues = pluginEntry ? translator.reach(pluginEntry).flatMap(item => item.issues.map(({ message, file, line }) => `${message} ${basename(file)}:${line}`)) : [];
  if (plugin && (!pluginEntry || pluginIssues.length)) fail("unknown-plugin", `The plugin '${plugin}' cannot be translated${pluginIssues.length ? ": " + pluginIssues.slice(0, 5).join(", ") : ""}.`);
  const defaults = settings.split(",").filter(Boolean).map(item => {
    const [source, exportName] = item.split("=");
    const entry = exportName && entryOf(packageName);
    const found = entry && translator.add(entry, exportName);
    if (!found || translator.reach(found).some(own => own.issues.length)) fail("unknown-export", `The package does not export '${exportName}' for the provider.`);
    return { source, found };
  });
  const mountOf = file => {
    if (!mounts.has(file)) mounts.set(file, translator.add(file, "adapt"));
    return mounts.get(file);
  };
  const converted = [];
  const results = wanted.map((exportName, index) => {
    progress("translate", index, wanted.length);
    const { spec, path } = described.origin(exportName);
    const entry = entryOf(spec);
    const found = entry ? translator.add(entry, ...path) : null;
    const { mount } = components.get(exportName);
    const reached = found ? [found, ...(mount ? [mountOf(mount), ...(pluginEntry ? [pluginEntry] : [])] : []), ...(exportName === provider ? defaults.map(item => item.found) : [])].flatMap(item => translator.reach(item)) : [];
    const place = ({ file, line }) => ({ origin: mounts.has(file) ? "razorize" : inside(file), line, column: 1 });
    const issues = reached.flatMap(item => item.issues.map(issue => ({ code: "unsupported-script", ...place(issue), reason: issue.message })));
    if (!found) issues.push({ code: "not-a-component", origin: inside(entry ?? join(home, "package.json")), line: 1, column: 1, reason: "The export is not declared in the package." });
    const unavailable = { code: "native-unavailable", origin: inside(entry ?? join(home, "package.json")), line: 1, column: 1,
      reason: "The package backend requires the runtime." };
    const [decision] = planStrategies(strategy, [{
      export: exportName, reader: "package",
      native: { isEmittable: false, isProven: false, reasons: [unavailable] },
      runtime: { isTranslatable: !issues.length, reasons: issues }
    }]);
    if (strategy === "native") issues.push(unavailable);
    const status = decision.strategy ? "complete" : "blocked";
    const model = withObjects(components.get(exportName));
    if (status !== "blocked") {
      reached.forEach(item => kept.add(item));
      converted.push({ model, id: found.id, mount: mount && mountOf(mount).id });
    }
    return { strategy: decision.strategy, strategyReasons: decision.reasons, export: exportName, component: status === "blocked" ? null : exportName, file: status === "blocked" ? null : `src/${name}/Components/${exportName}.cs`, conversion: status, verification: "not-run",
      parameters: Object.fromEntries(model.parameters.map(item => [item.source, item.name])), diagnostics: [...new Map(issues.map(item => [JSON.stringify(item), item])).values()] };
  });

  const modules = [...new Set([...kept].map(item => item.module.file))].filter(file => !mounts.has(file)).map(file => ({ file, id: inside(file) })).sort((a, b) => a.id < b.id ? -1 : 1);
  const packages = new Map();
  for (const { file, id } of modules) {
    let owner = dirname(file);
    while (!existsSync(join(owner, "package.json")) || !manifestOf(owner).name) owner = dirname(owner);
    if (!packages.has(owner)) packages.set(owner, { ...manifestOf(owner), files: [] });
    packages.get(owner).files.push(id);
  }
  const diagnostics = [];
  const declaredStyles = manifest.exports?.["./styles.css"] ?? manifest.style;
  const stylePath = resolveStylePath(declaredStyles);
  let css = null;
  if (declaredStyles !== undefined && declaredStyles !== null) {
    if (!stylePath) {
      diagnostics.push({ code: "unresolved-resource", source: inside(join(home, "package.json")), line: 1, column: 1, message: "Declared style sheet path is not valid." });
    } else {
      const resolvedStyle = resolve(home, stylePath);
      const relToHome = relative(home, resolvedStyle);
      if (relToHome.startsWith("..") || isAbsolute(relToHome)) {
        diagnostics.push({ code: "outside-root", source: inside(join(home, "package.json")), line: 1, column: 1, message: `Declared style sheet '${stylePath}' is outside the package.` });
      } else if (!existsSync(resolvedStyle) || !statSync(resolvedStyle).isFile()) {
        diagnostics.push({ code: "unresolved-resource", source: inside(join(home, "package.json")), line: 1, column: 1, message: `Declared style sheet '${stylePath}' was not found.` });
      } else {
        const styleSource = inside(resolvedStyle);
        css = readFileSync(resolvedStyle, "utf8");
        diagnostics.push(...inspectCssResources(css, { source: styleSource }).diagnostics);
      }
    }
  }
  const sources = [];
  const texts = [];
  for (const [owner, { name: label, version, license, author, files }] of packages) {
    const text = typeof license === "string" ? license : null;
    if (!text || !allows(text)) diagnostics.push({ code: text ? "license-review" : "missing-license", source: inside(join(owner, "package.json")), line: 1, column: 1, message: text ? `License '${text}' needs a manual review.` : "No license was found for this package." });
    sources.push(...files.map(path => ({ path, package: `${label}@${version}`, license: text, author: typeof author === "string" ? author : author?.name })));
    for (const file of readdirSync(owner, { withFileTypes: true }).filter(item => !item.isDirectory()).map(item => item.name).filter(item => /^(?:licen[cs]e|copying|notice)(?:\.|$)/i.test(item))) texts.push({ path: inside(join(owner, file)), text: readFileSync(join(owner, file), "utf8") });
  }

  const scope = name.replace(/([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$2-").replaceAll(".", "-").toLowerCase();
  const complete = results.filter(item => item.conversion === "complete").length;
  const conversion = { schemaVersion: 1, library: { name, namespace: name + ".Components", scope, source: manifest.name, version: manifest.version },
    totals: { exports: results.length, complete, blocked: results.length - complete }, omitted: [...components.keys()].filter(item => !wanted.includes(item)),
    isDistributable: !diagnostics.length, exports: results, diagnostics };
  const summary = { ...(isRecovered ? { isRecovered } : {}), totals: conversion.totals, omitted: conversion.omitted, isDistributable: conversion.isDistributable, exports: results };
  const isPartial = complete < results.length || diagnostics.some(item => !licenseCodes.has(item.code));
  const exitCode = isPartial ? 2 : 0;
  if (!converted.length || isStrict && isPartial) return { exitCode: 2, isPromoted: false, ...summary, diagnostics };

  if (target === null) return { exitCode: isPartial ? 2 : 0, ...summary, diagnostics };
  const files = new Map();
  const write = (path, content) => files.set(path, Buffer.from(content.replaceAll("\r\n", "\n")));
  const library = `src/${name}/`;
  const scriptOf = id => `${name}.Scripts.Library.For(ScriptServices).${id}`;
  const bases = sharedParameters(converted.map(item => item.model));
  for (const base of new Set(bases.values())) write(`${library}Components/${base.name}.cs`, component(name, base, {}));
  for (const { model, id, mount } of converted) write(`${library}Components/${model.name}.cs`, component(name, model, { base: bases.get(model.name), script: mount ? `Js.Call(${scriptOf(mount)}, [${[id, ...(pluginEntry ? [pluginEntry.id] : [])].map(scriptOf).join(", ")}])` : scriptOf(id), defaults: model.name === provider ? defaults.map(({ source, found }) => ({ source, value: scriptOf(found.id) })) : [] }));
  write(`${library}Scripts/Library.cs`, translator.emit(name + ".Scripts", "Library", [...kept]).replace("using Transpiler.Runtime;", `using ${name}.Runtime;`).replace("public sealed class Library", "internal sealed class Library"));
  for (const file of readdirSync(runtime).filter(item => item.endsWith(".cs"))) write(`${library}Runtime/${file}`, readFileSync(join(runtime, file), "utf8").replaceAll("_content/Transpiler.Runtime/", `_content/${scope}/`).replaceAll("Transpiler.Runtime", name + ".Runtime"));
  write(`${library}wwwroot/script-bridge.js`, readFileSync(join(runtime, "wwwroot/script-bridge.js"), "utf8"));
  if (css) write(`${library}wwwroot/${scope}.css`, css);
  write(`${library}${name}.csproj`, project({ name, scope }).replace("  </PropertyGroup>", "    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>\n    <RunAnalyzers>false</RunAnalyzers>\n    <NoWarn>$(NoWarn);CS0108;CS0162;CS0164;CS0168;CS0219;CS1717;CS1998;BL0006</NoWarn>\n  </PropertyGroup>"));
  const context = { name, namespace: name + ".Components", scope, hasStyle: Boolean(css), components: [], provider, conversion, sources, resources: [], notices: texts };
  for (const [path, content] of [...gallery(context), ["Showcase.razor", showcase(context.namespace, converted.map(item => item.model), provider)]]) write(`samples/Gallery/${path}`, content);
  write("README.md", readme(context));
  write("THIRD-PARTY-NOTICES.txt", notices(context, ["Runtime/*.cs", "wwwroot/script-bridge.js"]));
  const lock = writeReportsAndLock(write, files, conversion, {
    schemaVersion: 1,
    source: { name: manifest.name, version: manifest.version, revision: digest(modules.map(({ file, id }) => `${id}\0${digest(readFileSync(file))}\n`).join("")),
      modules: modules.map(({ file, id }) => ({ path: id, sha256: digest(readFileSync(file)) })) },
    tools, rules,
    contract: { components: Object.fromEntries(converted.map(({ model }) => [model.name, model.parameters.map(item => ({ name: item.name, kind: item.kind, isRequired: item.isRequired, default: null }))])), tokens: {} }
  }, packageLocations(files, library, converted, bases));

  const plan = planPromotion(target, files, lockFile);
  const everything = modules.map(({ id }) => id);
  summary.changes = { ...describeChanges(readManifest(target, lockFile), lock, new Map(converted.map(({ model }) => [model.name, everything])), new Set()),
    files: { added: plan.added, changed: plan.changed.map(item => isPreview ? item : item.path), removed: plan.stale } };
  if (plan.conflicts.length) return { exitCode: 1, isPromoted: false, ...summary, diagnostics: plan.conflicts };
  const lost = results.filter(item => item.conversion === "blocked" && plan.stale.includes(`${library}Components/${item.export}.cs`));
  if (lost.length) return { exitCode: 2, isPromoted: false, ...summary, diagnostics: [...diagnostics, ...lost.map(item => ({ code: "previous-version-kept", source: item.export,
    message: "The current library has this component and the new conversion does not. Fix it, or select the exports to keep." }))] };
  if (isPreview) return { exitCode, isPromoted: false, ...summary, diagnostics };
  if (plan.isUnchanged) return { exitCode, isPromoted: true, ...summary, removed: [], diagnostics };
  progress("compile");
  const failures = compile(files);
  progress("save");
  if (failures.length) return { exitCode: 1, isPromoted: false, ...summary, diagnostics: failures };
  const again = planPromotion(target, files, lockFile);
  if (again.conflicts.length) return { exitCode: 1, isPromoted: false, ...summary, diagnostics: again.conflicts };
  promote(target, files, again.stale, lockFile);
  return { exitCode, isPromoted: true, ...summary, removed: again.stale, diagnostics };
}
