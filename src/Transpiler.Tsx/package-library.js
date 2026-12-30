import { planStrategies } from "./strategy.js";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { generatedLocations, scopeFromName } from "./mapping.js";
import { build, childIds, conversionPlan, emit, rewriteIds, finishConversion, prepareConversion, runConversion, writeReportsAndLock } from "./library.js";
import { gallery, hasSlot, notices, project } from "./library-files.js";
import { readCompiled } from "./package-native.js";
import { readPackageTypes } from "./package-types.js";
import { progress } from "./progress.js";
import { digest } from "./promotion.js";
import { allows } from "./resources.js";
import { component, inspectedReason, inspectorsOf, packageLocations, runtimeProject, sharedParameters, withObjects, writeRuntime } from "./runtime-files.js";
import { createTranslator } from "./script-translator.js";
import { inspectCssResources } from "./styles.js";

function resolveStylePath(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return null;
  return resolveStylePath(value.style ?? value.import ?? value.default);
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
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
  const scope = scopeFromName(name);
  if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(packageName)) fail("invalid-package", "The package name is not valid.");
  // "Name:property=export" gives the provider a value that the package exports.
  const [provider = null, settings = ""] = wrapper?.split(":") ?? [];
  const { root, target, isRecovered } = prepareConversion(folder, output, { analyzeOnly, isPreview });
  const options = { name, selection, strategy, isStrict, packageName, provider: wrapper, plugin };
  return runConversion({ root, target, options, compile, useCache: useCache && !isPreview && !isRecovered && !contracts },
    context => generatePackage({ ...context, root, target, name, scope, isStrict, isPreview, selection, strategy, isRecovered, packageName, plugin, provider, settings, contracts }));
}

// Reads the plain function components of the package again, now as sources of the native emitter.
function emitNative(candidates, { components, namespace, inside }) {
  const byFile = new Map(), read = new Map();
  for (const { exportName, found, mount } of candidates) {
    if (!found || mount || found.name !== exportName) continue;
    if (!byFile.has(found.module.file)) byFile.set(found.module.file, new Map());
    byFile.get(found.module.file).set(exportName, components.get(exportName));
  }
  let count = 0;
  for (const [file, models] of byFile) {
    const { components: found, issues } = readCompiled(file, inside(file), models);
    const prefix = `p${count++}-`;
    for (const [name, model] of models) {
      const own = found.find(item => item.exportName === name);
      read.set(name, own ? { model, own: rewriteIds(own, prefix, id => prefix + id) } : { issues: issues.get(name) });
    }
  }
  const describe = ({ code, message, span }) => ({ code, reason: message, origin: span.source, line: span.startLine, column: span.startColumn });
  const usable = [...read].filter(([, { own }]) => own);
  const ids = new Set(usable.map(([, { own }]) => own.id));
  const inputs = usable.map(([, item]) => item.own).filter(own => childIds(own.content).every(id => ids.has(id)));
  const emitted = inputs.length ? emit(inputs, null, namespace, false) : { components: [], files: [] };
  const byName = new Map(emitted.components.map(item => [inputs.find(own => own.id === item.componentId).exportName, item]));
  const of = name => {
    const { issues, model, own } = read.get(name) ?? { issues: [] };
    const item = byName.get(name);
    const reasons = item ? item.diagnostics.map(describe) : (issues ?? own.diagnostics).map(describe);
    if (!reasons.length && !item) reasons.push({ code: "native-unavailable", reason: "The export is not a plain component of a compiled module." });
    if (!reasons.length) {
      const wanted = new Map(model.parameters.filter(item => item.kind !== "reference").map(item => [item.source, item.name]));
      const actual = new Map([...Object.entries(item.parameterMap), ...(hasSlot(own.content) ? [["children", "ChildContent"]] : [])]);
      const different = [...new Set([...wanted.keys(), ...actual.keys()])].filter(key => wanted.get(key) !== actual.get(key));
      if (different.length || item.razorTypeName !== name) reasons.push({ code: "different-parameters", reason: `The native component would not have the declared parameters: ${different.join(", ")}.` });
    }
    return { isEmittable: item?.status === "complete" && !reasons.length, reasons, parameterMap: item?.parameterMap };
  };
  return { of, files(names) {
    return { files: emitted.files.filter(file => names.includes(file.relativePath.slice(0, -".razor".length))),
      models: names.map(name => { const { model } = read.get(name); return { ...model, parameters: model.parameters.filter(item => item.kind !== "reference") }; }) };
  } };
}

async function generatePackage({ compile, rules, tools, root, target, name, scope, isStrict, isPreview, selection, strategy, isRecovered, packageName, plugin, provider, settings, contracts }) {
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
  const candidates = wanted.map((exportName, index) => {
    progress("translate", index, wanted.length);
    const { spec, path } = described.origin(exportName);
    const entry = entryOf(spec);
    const found = entry ? translator.add(entry, ...path) : null;
    const { mount } = components.get(exportName);
    const reached = found ? [found, ...(mount ? [mountOf(mount), ...(pluginEntry ? [pluginEntry] : [])] : []), ...(exportName === provider ? defaults.map(item => item.found) : [])].flatMap(item => translator.reach(item)) : [];
    const place = ({ file, line }) => ({ origin: !mounts.has(file) ? inside(file) : dirname(file) === join(import.meta.dirname, "adapters") ? "razorize" : basename(file), line, column: 1 });
    const issues = reached.flatMap(item => item.issues.map(issue => ({ code: "unsupported-script", ...place(issue), reason: issue.message })));
    if (!found) issues.push({ code: "not-a-component", origin: inside(entry ?? join(home, "package.json")), line: 1, column: 1, reason: "The export is not declared in the package." });
    return { exportName, found, mount, reached, issues, origin: inside(entry ?? join(home, "package.json")) };
  });
  const natives = ["hybrid", "native"].includes(strategy) ? emitNative(candidates, { components, namespace: name + ".Components", inside }) : null;
  const decide = ({ exportName, issues, origin }) => {
    const own = natives?.of(exportName) ?? { isEmittable: false, reasons: [{ code: "native-unavailable", reason: "Packages have no native proof for the automatic strategy." }] };
    return planStrategies(strategy, [{ export: exportName, reader: "package",
      native: { isEmittable: own.isEmittable, isProven: false, reasons: own.reasons.map(item => ({ origin, line: 1, column: 1, ...item })) },
      runtime: { isTranslatable: !issues.length, reasons: issues } }])[0];
  };
  const decisions = candidates.map(decide);
  const inspectors = strategy === "hybrid" ? inspectorsOf(candidates.filter((_, index) => decisions[index].strategy === "runtime").map(({ exportName, reached }) => ({ name: exportName, reached }))) : [];
  if (inspectors.length) for (const [index, { issues, origin }] of candidates.entries()) {
    if (decisions[index].strategy === "native") decisions[index] = { ...decisions[index], strategy: issues.length ? "native" : "runtime", reasons: [{ origin, line: 1, column: 1, ...inspectedReason(inspectors) }, ...issues] };
  }
  const usedFiles = new Set();
  const results = candidates.map(({ exportName, found, mount, reached, issues }, index) => {
    const decision = decisions[index];
    if (decision.strategy === "native") {
      const item = natives.of(exportName);
      usedFiles.add(found.module.file);
      return { strategy: "native", strategyReasons: decision.reasons, export: exportName, component: exportName, file: `src/${name}/Components/${exportName}.razor`, conversion: "complete", verification: "not-run",
        parameters: item.parameterMap, diagnostics: [] };
    }
    if (!decision.strategy) issues = decision.reasons;
    const status = decision.strategy ? "complete" : "blocked";
    const model = withObjects(components.get(exportName));
    if (status !== "blocked") {
      reached.forEach(item => { kept.add(item); usedFiles.add(item.module.file); });
      converted.push({ model, id: found.id, mount: mount && mountOf(mount).id });
    }
    return { strategy: decision.strategy, strategyReasons: decision.reasons, export: exportName, component: status === "blocked" ? null : exportName, file: status === "blocked" ? null : `src/${name}/Components/${exportName}.cs`, conversion: status, verification: "not-run",
      parameters: Object.fromEntries(model.parameters.map(item => [item.source, item.name])), diagnostics: [...new Map(issues.map(item => [JSON.stringify(item), item])).values()] };
  });

  const modules = [...usedFiles].filter(file => !mounts.has(file)).map(file => ({ file, id: inside(file) })).sort((a, b) => a.id < b.id ? -1 : 1);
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

  const complete = results.filter(item => item.conversion === "complete").length;
  const conversion = { schemaVersion: 1, library: { name, namespace: name + ".Components", scope, source: manifest.name, version: manifest.version },
    totals: { exports: results.length, complete, blocked: results.length - complete }, omitted: [...components.keys()].filter(item => !wanted.includes(item)),
    isDistributable: !diagnostics.length, exports: results, diagnostics };
  const plan = conversionPlan(conversion, { isRecovered, isStrict, target });
  if (plan.result) return plan.result;

  const files = new Map();
  const write = (path, content) => files.set(path, Buffer.from(content.replaceAll("\r\n", "\n")));
  const library = `src/${name}/`;
  const scriptOf = id => `${name}.Scripts.Library.For(ScriptServices).${id}`;
  const bases = sharedParameters(converted.map(item => item.model));
  for (const base of new Set(bases.values())) write(`${library}Components/${base.name}.cs`, component(name, base, {}));
  for (const { model, id, mount } of converted) write(`${library}Components/${model.name}.cs`, component(name, model, { base: bases.get(model.name), script: mount ? `Js.Call(${scriptOf(mount)}, [${[id, ...(pluginEntry ? [pluginEntry.id] : [])].map(scriptOf).join(", ")}])` : scriptOf(id), defaults: model.name === provider ? defaults.map(({ source, found }) => ({ source, value: scriptOf(found.id) })) : [] }));
  const razor = natives?.files(results.filter(item => item.strategy === "native").map(item => item.export)) ?? { files: [], models: [] };
  for (const { relativePath, content } of razor.files) write(`${library}Components/${relativePath}`, content);
  if (converted.length) writeRuntime(write, { name, scope, library, code: translator.emit(name + ".Scripts", "Library", [...kept]) });
  if (css) write(`${library}wwwroot/${scope}.css`, css);
  write(`${library}${name}.csproj`, converted.length ? runtimeProject(project({ name, scope })) : project({ name, scope }));
  const context = { name, namespace: name + ".Components", scope, hasStyle: Boolean(css), components: [], provider, conversion, sources, resources: [], notices: texts };
  for (const [path, content] of [...gallery(context), ["Showcase.razor", showcase(context.namespace, [...converted.map(item => item.model), ...razor.models], provider)]]) write(`samples/Gallery/${path}`, content);
  write("README.md", readme(context));
  write("THIRD-PARTY-NOTICES.txt", notices(context, converted.length ? ["Runtime/*.cs", "wwwroot/script-bridge.js"] : []));
  const lock = writeReportsAndLock(write, files, conversion, {
    schemaVersion: 1,
    source: { name: manifest.name, version: manifest.version, revision: digest(modules.map(({ file, id }) => `${id}\0${digest(readFileSync(file))}\n`).join("")),
      modules: modules.map(({ file, id }) => ({ path: id, sha256: digest(readFileSync(file)) })) },
    tools, rules,
    contract: { components: Object.fromEntries([...converted.map(item => item.model), ...razor.models].map(model => [model.name, model.parameters.map(item => ({ name: item.name, kind: item.kind, isRequired: item.isRequired, default: null }))])), tokens: {} }
  }, [...packageLocations(files, library, converted, bases), ...razor.files.flatMap(file => generatedLocations(file.relativePath.slice(0, -".razor".length), `${library}Components/${file.relativePath}`, file.content, file.locations))]);

  const everything = modules.map(({ id }) => id);
  const exportSources = new Map(results.filter(item => item.conversion === "complete").map(item => [item.export, everything]));
  return finishConversion({ target, files, manifest: lock, exportSources, styles: new Set(), isPreview, compile,
    componentFile: item => [`${library}Components/${item.export}.cs`, `${library}Components/${item.export}.razor`] }, plan);
}
