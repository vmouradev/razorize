import { planStrategies } from "./strategy.js";
import { openCache } from "./cache.js";
import { collectDiagnostics, toSarif } from "./diagnostics.js";
import { buildMapping, generatedLocations, scopeFromName } from "./mapping.js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { contractOf, describeChanges } from "./changes.js";
import { isComponentReader, readers as registry } from "./reader-registry.js";
import { inventory } from "./inventory.js";
import { gallery, hasSlot, notices, project, readme } from "./library-files.js";
import { progress } from "./progress.js";
import { component as runtimeComponent, inspectedReason, inspectorsOf, packageLocations, runtimeProject, writeRuntime } from "./runtime-files.js";
import { createSourceRuntime } from "./source-runtime.js";
import { digest, hasPendingUpdate, planPromotion, promote, readManifest, recover } from "./promotion.js";
import { allows, convertResources } from "./resources.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const inspector = join(repository, "tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll");
export const lockFile = "source.lock.json";
export const licenseCodes = new Set(["missing-license", "license-review"]);
export function writeReportsAndLock(write, files, conversion, lock, locations) {
  write("reports/conversion.json", json(conversion));
  write("reports/verification.json", json({ schemaVersion: 1, build: "passed", equivalence: "not-run" }));
  write("reports/mapping.json", json(buildMapping(conversion, { lock, locations })));
  write("reports/diagnostics.sarif", json(toSarif(collectDiagnostics(conversion))));
  const entries = [...files].map(([path, bytes]) => ({ path, sha256: digest(bytes) })).sort((a, b) => a.path < b.path ? -1 : 1);
  const manifest = { ...lock, files: entries };
  write(lockFile, json(manifest));
  return manifest;
}

export const json = value => JSON.stringify(value, null, 2) + "\n";

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function environment() {
  const keys = ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "PATH", "LANG", "HOME", "USERPROFILE", "APPDATA",
    "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "DOTNET_ROOT"];
  return { ...Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key, process.env[key]])),
    DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1", DOTNET_CLI_UI_LANGUAGE: "en" };
}

export function dotnet(args, options = {}) {
  const result = spawnSync("dotnet", args,
    { encoding: "utf8", env: environment(), maxBuffer: 1 << 28, timeout: 300000, windowsHide: true, ...options });
  if (result.error) fail("dotnet-unavailable", `Unable to run dotnet: ${result.error.code}.`);
  return result;
}

function contains(parent, child) {
  const path = relative(parent, child);
  return !path || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}

export function outputFolder(root, output) {
  if (/^[\\/]{2}/.test(output)) fail("invalid-output", "The output folder must be local.");
  let existing = resolve(output);
  const missing = [];
  while (!existsSync(existing)) {
    if (dirname(existing) === existing) fail("invalid-output", "The output drive does not exist.");
    missing.unshift(basename(existing));
    existing = dirname(existing);
  }
  const target = join(realpathSync.native(existing), ...missing);
  if (dirname(target) === target || contains(root, target) || contains(target, root)) {
    fail("invalid-output", "The output folder must be separate from the source folder.");
  }
  return target;
}

export function rulesHash() {
  const packagedHash = join(repository, "rules.sha256");
  if (existsSync(packagedHash)) return readFileSync(packagedHash, "utf8").trim();
  const hash = createHash("sha256");
  for (const folder of ["src", "tools"]) {
    const files = readdirSync(join(repository, folder), { recursive: true }).map(path => path.replaceAll("\\", "/"))
      .filter(path => /\.(?:cs|js)$/.test(path) && !/\.test\.js$|(?:^|\/)(?:bin|obj|node_modules)\//.test(path)).sort();
    for (const path of files) {
      hash.update(`${folder}/${path}\0${digest(readFileSync(join(repository, folder, path)))}\n`);
    }
  }
  return hash.digest("hex");
}

const motionFile = "motion.js";

export function rewriteIds(value, prefix, target) {
  if (Array.isArray(value)) return value.map(item => rewriteIds(item, prefix, target));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    typeof item !== "string" ? rewriteIds(item, prefix, target)
      : ["id", "targetElementId", "containerElementId"].includes(key) ? prefix + item : key === "targetComponentId" ? target(item) : item]));
}

export function childIds(value) {
  if (!value || typeof value !== "object") return [];
  const own = typeof value.targetComponentId === "string" ? [value.targetComponentId] : [];
  return own.concat(Object.values(value).flatMap(childIds));
}

function internalName(source, exportName) {
  const stem = basename(source, extname(source));
  const file = stem === "index" ? basename(dirname(source)) : stem;
  const name = exportName.replace(/^__local_/, "");
  const normalize = text => text.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (name === "default") return file;
  return normalize(name).startsWith(normalize(file)) ? name : file + "_" + name;
}

const identity = (source, { span }) => JSON.stringify([source, span.startLine, span.startColumn]);
const isFramework = specifier => /^(?:react(?:-dom)?|vue|motion|framer-motion|motion-v)(?:\/|$)/.test(specifier);

function mergeComponents(report, converted) {
  const documents = new Map(converted.components.map(({ source, document }, index) => [source, { document, prefix: `m${index}-` }]));
  const names = new Set(report.exports);
  const ids = new Map();
  const entries = [];
  const locate = (source, id) => {
    const separator = id.lastIndexOf("#");
    const owner = separator < 0 ? source : id.slice(0, separator);
    const component = documents.get(owner).document.components.find(item => item.id === id.slice(separator + 1));
    return { source: owner, component };
  };

  function add(source, component, exportName) {
    const key = identity(source, component);
    const { prefix } = documents.get(source);
    const ownPrefix = ids.has(key) ? `${prefix}${exportName}-` : prefix;
    const id = ownPrefix + component.id;
    if (!ids.has(key)) ids.set(key, id);
    entries.push({ source, component, exportName, prefix: ownPrefix });
    return id;
  }

  function find(name) {
    const origins = report.origins[name];
    const [source, original] = origins[0] ?? [report.entry];
    const component = origins.length === 1 &&
      documents.get(source)?.document.components.find(item => item.exportName === original);
    return { source, component };
  }
  const exported = report.selected.map(name => {
    const { source, component } = find(name);
    return component ? { name, source, component, id: add(source, component, name) } : { name, source };
  });

  const publicNames = new Map();
  for (const name of report.exports) {
    const { source, component } = find(name);
    if (component && !publicNames.has(identity(source, component))) publicNames.set(identity(source, component), name);
  }

  for (const entry of entries) {
    for (const id of childIds(entry.component.content)) {
      const { source, component } = locate(entry.source, id);
      if (ids.has(identity(source, component))) continue;
      const stem = internalName(source, component.exportName);
      let name = publicNames.get(identity(source, component)) ?? stem;
      for (let suffix = 2; names.has(name) && !publicNames.has(identity(source, component)); suffix++) name = stem + "_" + suffix;
      names.add(name);
      add(source, component, name);
    }
  }
  const components = entries.map(({ source, component, exportName, prefix }) => ({
    ...rewriteIds(component, prefix, id => {
      const target = locate(source, id);
      return ids.get(identity(target.source, target.component));
    }), exportName
  }));
  return { exported, components, isIncluded: (source, component) => ids.has(identity(source, component)) };
}

function withoutUnused(diagnostics, converted, isIncluded) {
  const components = new Map(converted.components.map(({ source, document }) => [source, document.components]));
  return diagnostics.filter(({ source, line, column }) => {
    const isInside = ({ span }) => (span.startLine < line || (span.startLine === line && span.startColumn <= column)) &&
      (span.endLine > line || (span.endLine === line && span.endColumn >= column));
    const owners = (components.get(source) ?? []).filter(isInside);
    return !owners.length || owners.some(component => isIncluded(source, component));
  });
}

function blockMissingEffects(components, report) {
  const modules = new Map(report.modules.map(item => [item.id, item]));
  const owners = new Set(components.map(({ span }) => span.source));
  for (const { code, source, detail } of report.missingEffects.filter(item => !isFramework(item.detail))) {
    const affected = new Set([source]);
    if (!owners.has(source)) for (const id of affected) modules.get(id)?.dependencies.forEach(item => affected.add(item));
    for (const component of components.filter(({ span }) => affected.has(span.source))) {
      component.diagnostics.push({ code, message: `'${source}' needs '${detail}', which is not available.`,
        span: { source, startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 } });
    }
  }
}

function dependencyPaths(root, components, issuesOf) {
  const paths = new Map([[root, [root]]]);
  const blockedBy = [];
  for (const [id, path] of paths) {
    const issues = issuesOf(id);
    const names = path.map(item => components.get(item).exportName);
    for (const { missing, ...issue } of issues) {
      if (issue.code !== "blocked-component" && (missing || path.length > 1)) blockedBy.push({ path: missing ? [...names, missing] : names, ...issue });
    }
    for (const child of childIds(components.get(id).content)) if (!paths.has(child)) paths.set(child, [...path, child]);
  }
  return { dependencies: [...paths.keys()].slice(1), blockedBy };
}

function hasAttributeAt(value, source, line, column) {
  if (!value || typeof value !== "object") return false;
  return (value.attributes ?? []).some(({ span }) => span.source === source && span.startLine === line && span.startColumn === column) ||
    Object.values(value).some(item => hasAttributeAt(item, source, line, column));
}

function blockBrokenResources(components, diagnostics) {
  for (const component of components) {
    for (const { code, source, line, column, message } of diagnostics) {
      if (!["external-url", "unresolved-resource"].includes(code) || !hasAttributeAt(component.content, source, line, column)) continue;
      component.diagnostics.push({ code, message,
        span: { source, startLine: line, startColumn: column, endLine: line, endColumn: column } });
    }
  }
}

// Without a scope, the elements do not receive the mark of the styles.
export function emit(components, scope, namespace, isScriptAllowed) {
  if (!existsSync(inspector)) {
    fail("tool-unavailable", "Build the emitter first: dotnet build tools/Transpiler.Inspect -c Release");
  }
  const input = { componentSchemaVersion: 1, expressionSchemaVersion: 1, imports: [], components, diagnostics: [] };
  const result = dotnet([inspector, "--razor", "--scope", scope ?? "", "--namespace", namespace,
    ...(isScriptAllowed ? ["--motion", `./_content/${scope}/${motionFile}`] : [])], { input: JSON.stringify(input) });
  if (!result.stdout) fail("emitter-failed", `The Razor emitter rejected the library: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout);
}

export function build(files) {
  const stage = realpathSync.native(mkdtempSync(join(tmpdir(), "transpiler-convert-")));
  try {
    for (const [path, bytes] of files) {
      mkdirSync(dirname(join(stage, path)), { recursive: true });
      writeFileSync(join(stage, path), bytes);
    }
    writeFileSync(join(stage, "NuGet.Config"),
      '<configuration><packageSources><clear /><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></packageSources><packageSourceMapping><clear /><packageSource key="nuget.org"><package pattern="Microsoft.*" /></packageSource></packageSourceMapping></configuration>');
    const result = dotnet(["build", "samples/Gallery/Gallery.csproj", "-c", "Release", "-warnaserror", "-nodeReuse:false",
      "-p:UseSharedCompilation=false", "-p:NuGetAudit=false", "-v", "quiet"], { cwd: stage, timeout: 1200000 });
    if (result.status === 0) return [];
    const lines = (result.stdout + result.stderr).replaceAll(stage + sep, "").replaceAll("\\", "/").split(/\r?\n/)
      .map(line => line.replace(/ \[[^\]]*\]$/, "").trim()).filter(line => /\berror\b/i.test(line));
    return [...new Set(lines.length ? lines : ["The build stopped without an error message."])].slice(0, 20)
      .map(message => ({ code: "build-failed", message }));
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can still hold a file here, and that must not discard the result.
    }
  }
}

const isComponentModule = ({ reader }) => isComponentReader(reader);

function sourcesOf(report, sources) {
  const modules = new Map(report.modules.map(item => [item.id, item]));
  const found = new Set(sources);
  const follow = accepts => {
    for (const id of found) modules.get(id)?.dependencies.forEach(item => modules.has(item) && accepts(modules.get(item)) && found.add(item));
  };
  if (sources.some(id => modules.get(id)?.reader === "html")) {
    for (let size = 0; size !== found.size;) {
      size = found.size;
      for (const { id, dependencies } of report.modules) if (dependencies.some(item => found.has(item))) found.add(id);
    }
    follow(item => !isComponentModule(item));
  } else follow(() => true);
  return found;
}

function globalStyles(report) {
  const styles = new Set(report.styles.filter(id => !/\.vue$/i.test(id)));
  const shared = report.modules.filter(item => item.id === report.entry || !(isComponentModule(item) || item.reader === "css"));
  const found = new Set(shared.flatMap(item => item.dependencies).filter(id => styles.has(id)));
  for (const id of found) report.modules.find(item => item.id === id).dependencies.forEach(item => found.add(item));
  return found;
}

async function select(folder, options, selection) {
  const inspected = inventory(folder);
  const all = await convertResources(folder, { ...options, report: inspected });
  const report = withMarkup(inspected, all);
  if (!selection.length) return { report: { ...report, selected: report.exports }, converted: all };
  const selected = [...new Set(selection)].sort();
  const unknown = selected.filter(name => !report.exports.includes(name));
  if (unknown.length) fail("unknown-export", `The library does not export ${unknown.map(name => `'${name}'`).join(", ")}.`);
  const names = selected.filter(name => inspected.exports.includes(name));
  const partial = inventory(folder, names, { hasEffectsOnly: !names.length });
  const isReached = name => report.origins[name].every(([source]) => partial.modules.some(({ id }) => id === source));
  if (!selected.every(isReached)) return { report: { ...report, selected }, converted: all };
  return { report: { ...report, ...partial, exports: report.exports, origins: report.origins, selected },
    converted: await convertResources(folder, { ...options, report: partial }) };
}

function withMarkup(report, converted) {
  const names = new Set(report.exports);
  const origins = { ...report.origins };
  for (const { source, document } of converted.components) {
    if (!/\.html$/i.test(source)) continue;
    for (const { exportName } of document.components) {
      let name = exportName;
      for (let suffix = 2; names.has(name); suffix++) name = exportName + suffix;
      names.add(name);
      origins[name] = [[source, exportName]];
    }
  }
  return { ...report, exports: [...names].sort(), origins };
}

export function prepareConversion(folder, output, { analyzeOnly, isPreview }) {
  const root = realpathSync.native(folder);
  const target = analyzeOnly ? null : outputFolder(root, output);
  if (!analyzeOnly && isPreview && hasPendingUpdate(target)) fail("interrupted-update", "The last update was interrupted. Convert without --dry-run to restore the previous version first.");
  const isRecovered = !analyzeOnly && !isPreview && recover(target);
  return { root, target, isRecovered };
}

export async function runConversion({ root, target, options, compile, useCache }, run) {
  if (target === null) return run({});
  const { dependencies } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8"));
  const tools = { dotnet: dotnet(["--version"], { cwd: tmpdir() }).stdout.trim(), node: process.versions.node, ...dependencies };
  const rules = rulesHash();
  if (!useCache || compile !== build) return run({ compile, rules, tools });
  const cache = openCache({ root, target, lockFile, options, rules, tools });
  return cache.convert(() => run({ compile: cache.compile(compile), rules, tools }));
}

export function conversionPlan(conversion, { isRecovered, isStrict, target }) {
  const { totals, omitted, included, input, isDistributable, exports, diagnostics } = conversion;
  const isPartial = !totals.complete || totals.blocked > 0 || diagnostics.some(item => !licenseCodes.has(item.code));
  const summary = { ...(isRecovered ? { isRecovered } : {}), totals, omitted,
    ...(included ? { included } : {}), ...(input ? { input } : {}), isDistributable, exports };
  const exitCode = isPartial ? 2 : 0;
  const stop = !totals.complete || (isStrict && isPartial) || target === null;
  const result = stop ? { exitCode, isPromoted: false, ...summary, diagnostics } : null;
  return { exitCode, summary, diagnostics, result };
}

export function finishConversion({ target, files, manifest, exportSources, styles, isPreview, compile, componentFile }, conversion) {
  const { summary, exitCode, diagnostics } = conversion;
  const plan = planPromotion(target, files, lockFile);
  summary.changes = {
    ...describeChanges(readManifest(target, lockFile), manifest, exportSources, styles),
    files: { added: plan.added, changed: plan.changed.map(item => isPreview ? item : item.path), removed: plan.stale }
  };
  if (plan.conflicts.length) return { exitCode: 1, isPromoted: false, ...summary, diagnostics: plan.conflicts };
  const lost = summary.exports.filter(item => item.conversion !== "complete" && [componentFile(item)].flat().some(path => plan.stale.includes(path)));
  if (lost.length) {
    return { exitCode: 2, isPromoted: false, ...summary, diagnostics: [...diagnostics, ...lost.map(item => ({
      code: "previous-version-kept", source: item.export,
      message: "The current library has this component and the new conversion does not. Fix it, or select the exports to keep."
    }))] };
  }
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

export async function convertLibrary(folder, { output, name, isScriptAllowed = true, isStrict = false, isPreview = false, selection = [], strategy = "native", useCache = false, analyzeOnly = false, compile = build }) {
  const scope = scopeFromName(name);
  const namespace = name + ".Components";
  const { root, target, isRecovered } = prepareConversion(folder, output, { analyzeOnly, isPreview });
  const options = { name, selection, strategy, isStrict, isScriptAllowed };
  return runConversion({ root, target, options, compile, useCache: useCache && !isPreview && !isRecovered },
    context => generateLibrary({ ...context, folder, root, target, name, isStrict, isPreview, selection, strategy, isRecovered, scope, namespace, isScriptAllowed }));
}

async function generateLibrary({ compile, rules, tools, folder, root, target, name, isStrict, isPreview, selection, strategy, isRecovered, scope, namespace, isScriptAllowed }) {
  progress("read");
  const { report, converted } = await select(folder, { scope, isLinked: true }, selection);
  const { exported, components, isIncluded } = mergeComponents(report, converted);
  const found = converted.diagnostics.filter(item => !(item.code === "missing-import" && isFramework(item.message)));
  const diagnostics = selection.length ? withoutUnused(found, converted, isIncluded) : found;
  if (report.styles.length && !converted.style && diagnostics.some(item => item.code === "invalid-css")) {
    return { exitCode: 1, isPromoted: false, diagnostics };
  }

  blockMissingEffects(components, report);
  blockBrokenResources(components, diagnostics);
  progress("translate");
  const readers = new Map(report.modules.map(item => [item.id, item.reader]));
  const inspected = emit(components, scope, namespace, isScriptAllowed);
  const byId = new Map(inspected.components.map(item => [item.componentId, item]));
  const moduleDiagnostics = new Map(converted.components.map(item => [item.source, item.document.diagnostics]));
  const describe = ({ code, message, span }) =>
    ({ code, origin: span.source, line: span.startLine, column: span.startColumn, reason: message });
  const componentsById = new Map(components.map(item => [item.id, item]));
  const issuesOf = id => (byId.get(id)?.diagnostics ?? []).map(describe).map(issue => {
    const cause = issue.code === "external-component" &&
      diagnostics.find(({ source, message }) => source === issue.origin && issue.reason.includes(`from '${message}'`));
    return cause ? { ...issue, code: cause.code, missing: cause.message } : issue;
  });
  const proofs = new Map(inspected.eligibility.map(item => [item.componentId, item]));
  const runtime = strategy === "native" ? null : createSourceRuntime({ folder, root, report, converted, scope, isScriptAllowed });
  const choices = !runtime ? [] : exported.map(({ name: exportName, source, id }) => {
    const proof = proofs.get(id), reader = readers.get(source);
    const native = { isEmittable: byId.get(id)?.status === "complete", isProven: Boolean(proof?.isEligible), reasons: (proof?.reasons ?? []).map(describe) };
    const plan = script => planStrategies(strategy, [{ export: exportName, reader, native, runtime: { isTranslatable: Boolean(script && !script.issues.length), reasons: script?.issues ?? [] } }])[0];
    const first = plan(null);
    if (first.strategy) return { ...first, script: null };
    const script = runtime.read(exportName);
    return { ...plan(script), script };
  });
  const inspectors = inspectorsOf(exported.map(({ name }, index) => ({ name, choice: choices[index] })).filter(({ choice }) => choice?.strategy === "runtime").map(({ name, choice }) => ({ name, reached: choice.script.reached })));
  if (inspectors.length) for (const [index, choice] of choices.entries()) {
    const script = choice.strategy === "native" ? runtime.read(exported[index].name) : null;
    if (script) choices[index] = { ...choice, strategy: script.issues.length ? "native" : "runtime", reasons: [inspectedReason(inspectors), ...script.issues], script };
  }
  const translated = [];
  const results = exported.map(({ name: exportName, source, id }, index) => {
    const item = byId.get(id);
    let issues = item?.diagnostics.map(describe);
    if (!item) {
      issues = (moduleDiagnostics.get(source) ?? []).filter(({ message }) => message.includes(`'${exportName}'`)).map(describe);
      const isAmbiguous = report.origins[exportName].length !== 1;
      const isSupported = registry.has(readers.get(source));
      if (!issues.length) issues.push({
        code: isAmbiguous ? "unresolved-export" : isSupported ? "not-a-component" : "unsupported-reader",
        origin: source, line: 1, column: 1,
        reason: isAmbiguous ? "The export does not have a single local origin."
          : isSupported ? "The export is not a component that can be converted." : "This file type has no component reader."
      });
    }
    const { dependencies, blockedBy } = item ? dependencyPaths(id, componentsById, issuesOf) : { dependencies: [], blockedBy: [] };
    const decision = choices[index] ?? { strategy: item?.status === "complete" ? "native" : null, reasons: issues };
    const { script } = decision;
    const locate = reason => reason.origin ? reason : { ...reason, origin: source, line: 1, column: 1 };
    // The issues say what stops the emitter, and the other reasons say what lacks a proof or leaves the runtime out.
    const reasons = [...(item?.status === "complete" ? [] : issues), ...decision.reasons].map(locate);
    if (decision.strategy === "runtime") {
      script.reached.forEach(entry => runtime.kept.add(entry));
      translated.push({ model: script.model, id: script.entry.id, source });
      return { strategy: "runtime", strategyReasons: reasons, export: exportName, component: exportName, file: `src/${name}/Components/${exportName}.cs`,
        conversion: "complete", verification: "not-run", parameters: Object.fromEntries(script.model.parameters.map(own => [own.source, own.name])), dependencies: [], blockedBy: [], diagnostics: [] };
    }
    if (!decision.strategy && runtime) {
      return { strategy: null, strategyReasons: reasons, export: exportName, component: item?.razorTypeName ?? null, file: null, conversion: "blocked", verification: "not-run",
        parameters: item?.parameterMap ?? {}, dependencies: [], blockedBy, diagnostics: [...new Map(reasons.map(issue => [JSON.stringify(issue), issue])).values()] };
    }
    return {
      strategy: decision.strategy, strategyReasons: runtime ? reasons : issues,
      export: exportName, component: item?.razorTypeName ?? null,
      file: item?.filePath ? `src/${name}/Components/${item.filePath}` : null,
      conversion: item?.status ?? "blocked", verification: "not-run",
      parameters: item?.parameterMap ?? {}, dependencies: dependencies.map(key => componentsById.get(key).exportName).sort(), blockedBy,
      diagnostics: [...new Map(issues.map(issue => [JSON.stringify(issue), issue])).values()]
    };
  });

  const licenses = converted.sources.filter(item => !item.license || !allows(item.license)).map(item => ({
    code: item.license ? "license-review" : "missing-license", source: item.path, line: 1, column: 1,
    message: item.license ? `License '${item.license}' needs a manual review.` : "No license was found for this source."
  }));
  const allDiagnostics = [...diagnostics, ...licenses];
  const roots = new Set(exported.map(({ id }) => id));
  // A component that only the runtime uses does not need a Razor file.
  const natives = new Set(exported.filter((_, index) => !runtime || results[index].strategy === "native").map(({ id }) => id).filter(Boolean));
  for (const id of natives) for (const child of childIds(componentsById.get(id).content)) natives.add(child);
  const emitted = natives.size === components.length ? inspected : emit(components.filter(({ id }) => natives.has(id)), scope, namespace, isScriptAllowed);
  const included = components.filter(({ id }) => !roots.has(id) && natives.has(id));
  const complete = results.filter(item => item.conversion === "complete").length;
  const conversion = {
    schemaVersion: 1, library: { name, namespace, scope, source: report.name, version: report.version },
    totals: { exports: results.length, complete, blocked: results.length - complete },
    omitted: report.exports.filter(item => !report.selected.includes(item)),
    included: included.map(({ id, exportName, span }) => ({ component: byId.get(id)?.razorTypeName ?? exportName, origin: span.source,
      conversion: byId.get(id)?.status ?? "blocked", requiredBy: results.filter(item => item.dependencies.includes(exportName)).map(item => item.export) })),
    input: { files: report.modules.length, bytes: report.bytes },
    isDistributable: allDiagnostics.length === 0, exports: results, diagnostics: allDiagnostics
  };
  const plan = conversionPlan(conversion, { isRecovered, isStrict, target });
  if (plan.result) return plan.result;

  const files = new Map();
  const write = (path, content) => files.set(path, Buffer.isBuffer(content) ? content : Buffer.from(content.replaceAll("\r\n", "\n")));
  const library = `src/${name}/`;
  for (const { relativePath, content } of emitted.files) write(`${library}Components/${relativePath}`, content);
  if (converted.style) write(`${library}wwwroot/${scope}.css`, converted.style.css);
  for (const { model, id } of translated) write(`${library}Components/${model.name}.cs`, runtimeComponent(name, model, { script: `${name}.Scripts.Library.For(ScriptServices).${id}` }));
  if (translated.length) writeRuntime(write, { name, scope, library, code: runtime.translator.emit(name + ".Scripts", "Library", [...runtime.kept]) });
  const hasMotion = emitted.files.some(({ content }) => content.includes(`/${motionFile}"`));
  if (hasMotion) {
    write(`${library}wwwroot/${motionFile}`, readFileSync(new URL(motionFile, import.meta.url), "utf8"));
  }
  for (const item of converted.resources) {
    const bytes = readFileSync(join(root, item.sources[0].path));
    if (createHash("sha256").update(bytes).digest("hex") !== item.sha256) {
      fail("source-changed", "A source file changed during the conversion.");
    }
    write(`${library}wwwroot/${item.output}`, bytes);
  }
  const context = {
    name, namespace, scope, hasStyle: Boolean(converted.style), conversion,
    tokens: converted.style?.inventory.tokens ?? [], sources: converted.sources, resources: converted.resources,
    notices: converted.notices,
    components: [...exported.flatMap(({ id }) => {
      const item = byId.get(id);
      return item?.filePath && natives.has(id) ? [{ item, model: components.find(value => value.id === id) }] : [];
    }), ...translated.map(({ model }) => ({
      item: { razorTypeName: model.name, parameterMap: Object.fromEntries(model.parameters.map(item => [item.name, item.name])) },
      model: { parameters: model.parameters.filter(item => ["text", "flag", "number"].includes(item.kind)), content: model.parameters.some(item => item.name === "ChildContent") ? { kind: "slot" } : null }
    }))]
  };
  write(`${library}${name}.csproj`, translated.length ? runtimeProject(project(context)) : project(context));
  for (const [path, content] of gallery(context)) write(`samples/Gallery/${path}`, content);
  write("README.md", readme(context));
  write("THIRD-PARTY-NOTICES.txt", notices(context, [...(hasMotion ? [`wwwroot/${motionFile}`] : []), ...(translated.length ? ["Runtime/*.cs", "wwwroot/script-bridge.js"] : [])]));

  const locations = emitted.files.flatMap(file => generatedLocations(
    file.relativePath.slice(0, -".razor".length), library + "Components/" + file.relativePath, file.content, file.locations));
  locations.push(...packageLocations(files, library, translated, new Map()));
  const contract = contractOf(emitted.components.filter(item => item.status === "complete").map(item => {
    const model = componentsById.get(item.componentId);
    return { name: item.razorTypeName, model, parameterMap: item.parameterMap, hasContent: hasSlot(model.content) };
  }), context.tokens);
  for (const { model } of translated) contract.components[model.name] = model.parameters.map(item => ({ name: item.name, kind: item.kind, isRequired: item.isRequired, default: null }));
  const manifest = writeReportsAndLock(write, files, conversion, {
    schemaVersion: 1,
    source: { name: report.name, version: report.version, revision: report.revision,
      modules: report.modules.map(({ id, revision }) => ({ path: id, sha256: revision })) },
    tools,
    readers: registry.manifest(report.modules),
    rules,
    contract
  }, locations);

  const exportSources = new Map(exported.map(({ name: exportName, source, id }, index) => [exportName, sourcesOf(report,
    [source, ...(id ? results[index].dependencies.map(item => components.find(({ exportName: other }) => other === item).span.source) : [])])]));
  return finishConversion({ target, files, manifest, exportSources, styles: globalStyles(report), isPreview, compile,
    componentFile: item => [`${library}Components/${item.component ?? item.export}.razor`, `${library}Components/${item.export}.cs`] }, plan);
}
