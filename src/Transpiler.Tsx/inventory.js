import { createHash } from "node:crypto";
import { extname } from "node:path";
import ts from "typescript";
import { isAngularSource, scanAngularComponent } from "./angular-reader.js";
import { localFiles } from "./local-files.js";

import { readers, isComponentReader } from "./reader-registry.js";
import { scanSvelteComponent } from "./svelte-reader.js";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const sorted = values => [...new Set(values)].sort();

function scriptEdges(path, text, edges, names, warn, isEmbedded = false) {
  function addBinding(binding) {
    if (ts.isIdentifier(binding)) names.add(binding.text);
    else for (const element of binding.elements) {
      if (ts.isBindingElement(element)) addBinding(element.name);
    }
  }
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const localExports = [];
  if (source.parseDiagnostics.length) warn("invalid-syntax", path);
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) continue;
      const bindings = clause?.namedBindings;
      const spec = node.moduleSpecifier.text;
      if (clause?.name) edges.push({ spec, original: "default", local: clause.name.text });
      if (!clause) edges.push({ spec, isEffect: true });
      else if (bindings && ts.isNamespaceImport(bindings)) edges.push({ spec });
      if (bindings && ts.isNamedImports(bindings)) {
        if (!bindings.elements.length) edges.push({ spec });
        for (const binding of bindings.elements) {
          if (!binding.isTypeOnly) edges.push({
            spec, original: (binding.propertyName ?? binding.name).text, local: binding.name.text
          });
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue;
      const spec = node.moduleSpecifier?.text;
      if (!node.exportClause) edges.push({ spec, star: true });
      else if (ts.isNamespaceExport(node.exportClause)) {
        edges.push({ spec, name: node.exportClause.name.text });
      } else {
        for (const item of node.exportClause.elements) {
          if (item.isTypeOnly) continue;
          if (spec) edges.push({ spec, name: item.name.text, original: (item.propertyName ?? item.name).text });
          else localExports.push(item);
        }
      }
    } else if (ts.isExportAssignment(node)) names.add("default");
    else if (node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (node.modifiers.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) names.add("default");
      else if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          addBinding(decl.name);
        }
      } else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) {
        names.add(node.name.text);
      }
    }
  }
  for (const item of localExports) {
    const local = (item.propertyName ?? item.name).text;
    const binding = edges.find(edge => edge.local === local);
    if (binding) {
      binding.aliases ??= [];
      binding.aliases.push(item.name.text);
    }
    names.add(item.name.text);
  }
  if (isEmbedded || source.parseDiagnostics.length || !localExports.length) return;
  const used = new Set();
  function collectUses(node) {
    if (ts.isIdentifier(node)) used.add(node.text);
    ts.forEachChild(node, collectUses);
  }
  for (const node of source.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) collectUses(node);
  }
  for (const edge of edges) {
    if (edge.aliases && !used.has(edge.local)) edge.isExportOnly = true;
  }
}

function scan(id, bytes, warn) {
  const ext = extname(id).toLowerCase();
  const found = readers.select(id);
  const selected = found?.name === "angular" && !isAngularSource(bytes.toString(), id) ? undefined : found;
  if (selected?.name === "svelte") return scanSvelteComponent(bytes.toString(), id, warn);
  if (selected?.name === "angular") return scanAngularComponent(bytes.toString(), id, warn);
  const edges = [];
  const names = new Set();
  let reader = "asset";
  let hasStyles = false;
  function asset(reference) {
    if (/^data:/i.test(reference)) return;
    if (/^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(reference)) {
      edges.push({ spec: reference });
      return;
    }
    const [spec] = reference.split(/[?#]/, 1);
    if (spec) edges.push({ spec: /^[./\\]/.test(spec) ? spec : "./" + spec });
  }
  function styles(text) {
    const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/(?:@import\s+(?=["'])|url\(\s*)["']?([^"')\s;]+)/gi)) asset(match[1]);
  }
  if ([".tsx", ".jsx", ".ts", ".js", ".mjs", ".cjs"].includes(ext)) {
    reader = selected?.name ?? ext.slice(1);
    scriptEdges(id, bytes.toString(), edges, names, warn);
  } else if (ext === ".css") {
    reader = "css";
    styles(bytes.toString());
  } else if (ext === ".html" || ext === ".vue") {
    reader = selected?.name ?? ext.slice(1);
    if (ext === ".vue") names.add("default");
    const markup = bytes.toString().replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_, tag, attrs, body) => {
        if (tag.toLowerCase() === "style") {
          styles(body);
          hasStyles ||= ext === ".vue" && Boolean(body.trim());
        }
        else scriptEdges(id + ".tsx", body, edges, names, warn, true);
        return "<" + tag + attrs + ">";
      });
    for (const match of markup.matchAll(/<(?:script|style|link|img|source)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)) {
      asset(match[1]);
    }
  }
  return { reader, evidence: ext || "binary", edges, names, hasStyles };
}

export function inventory(folder, selection = [], { hasEffectsOnly = false } = {}) {
  const files = localFiles(folder);
  const graph = new Map();
  const diagnostics = [];
  const seenDiagnostics = new Set();
  function warn(code, source, detail) {
    const key = JSON.stringify([code, source, detail]);
    if (seenDiagnostics.has(key)) return;
    seenDiagnostics.add(key);
    diagnostics.push({ code, source, detail });
  }

  function load(path) {
    const id = files.id(path);
    if (graph.has(id)) return graph.get(id);
    const bytes = files.read(path);
    const info = scan(id, bytes, (code, detail) => warn(code, id, detail));
    const item = { id, bytes: bytes.length, revision: hash(bytes), ...info };
    graph.set(id, item);
    for (const edge of item.edges) {
      let result;
      try {
        result = files.locate(path, edge.spec);
      } catch (error) {
        edge.error = error.code ?? "invalid-import";
        continue;
      }
      if (!result.path) edge.error = "missing-import";
      else {
        edge.target = load(result.path);
        if (result.version) edge.package = result;
      }
    }
    const shared = share(path, item);
    graph.set(id, shared);
    return shared;
  }

  // The same package version can be installed in more than one folder.
  const installed = new Map();
  function share(path, item) {
    const owner = (isComponentReader(item.reader) || item.reader === "css") && item.edges.every(edge => !edge.error) && files.owner(path);
    if (!owner) return item;
    const targets = item.edges.map(({ target }) => target.reader === "asset" ? target.revision : target.id);
    const key = JSON.stringify([owner.name, owner.version, owner.path, item.revision, targets]);
    if (!installed.has(key)) installed.set(key, item);
    return installed.get(key);
  }

  if (!files.entry) throw Object.assign(new Error("Missing entry"), { code: "missing-entry" });
  const entry = load(files.entry);

  // Propagate star exports to a fixed point, including cyclic barrels.
  for (const item of graph.values()) {
    for (const edge of item.edges) if (edge.name) item.names.add(edge.name);
    item.explicit = new Set(item.names);
  }
  let changed;
  do {
    changed = false;
    for (const item of graph.values()) {
      for (const edge of item.edges) {
        if (!edge.star || !edge.target) continue;
        for (const name of edge.target.names) {
          if (name === "default" || item.names.has(name)) continue;
          item.names.add(name);
          changed = true;
        }
      }
    }
  } while (changed);

  function origins(item, name, seen = new Set()) {
    const key = JSON.stringify([item.id, name]);
    if (seen.has(key)) return [];
    seen.add(key);
    if (item.explicit.has(name)) {
      const edge = item.edges.find(e => e.name === name || e.aliases?.includes(name));
      return edge?.target && edge.original ? origins(edge.target, edge.original, seen) : [key];
    }
    return item.edges.flatMap(e => e.star && e.target?.names.has(name)
      ? origins(e.target, name, seen) : []);
  }

  const versions = new Map();
  function visit(item, selected) {
    if (item.visited?.has(null) || item.visited?.has(selected)) return;
    item.visited ??= new Set();
    item.visited.add(selected);
    item.dependencies ??= new Set();
    const checked = new Set();
    for (const edge of item.edges) {
      const target = edge.target;
      if (selected && edge.name && selected !== edge.name) continue;
      if (selected && edge.isExportOnly && !edge.aliases.includes(selected)) continue;
      if (edge.star && selected && item.explicit.has(selected)) continue;
      if (edge.error) {
        warn(edge.error, item.id, edge.spec);
        continue;
      }
      if (edge.star) {
        if (selected && !target.names.has(selected)) continue;
        for (const name of target.names) {
          if (name === "default" || item.explicit.has(name) || (selected && selected !== name)) continue;
          if (!checked.has(name) && origins(item, name).length > 1) warn("ambiguous-export", item.id, name);
          checked.add(name);
        }
      }
      if (edge.original && !["html", "css", "asset"].includes(target.reader) &&
          !target.names.has(edge.original)) warn("missing-export", item.id, edge.original);
      if (edge.package) {
        const { name, version } = edge.package;
        if (!versions.has(name)) versions.set(name, new Set());
        versions.get(name).add(version);
      }
      item.dependencies.add(target.id);
      visit(target, edge.star ? selected : edge.original ?? null);
    }
  }

  const active = new Set();
  const finished = new Set();
  function detectCycles(item) {
    active.add(item.id);
    for (const id of item.dependencies) {
      if (active.has(id)) warn("cycle", item.id, id);
      else if (!finished.has(id)) detectCycles(graph.get(id));
    }
    active.delete(item.id);
    finished.add(item.id);
  }

  const discovery = new Set();
  function explainMissing(item) {
    if (discovery.has(item)) return;
    discovery.add(item);
    for (const edge of item.edges.filter(e => e.star)) {
      if (edge.error) warn(edge.error, item.id, edge.spec);
      else explainMissing(edge.target);
    }
  }

  if (hasEffectsOnly) visit(entry, "#effects");
  else if (!selection.length) visit(entry, null);
  for (const name of sorted(selection)) {
    if (!entry.names.has(name)) {
      warn("unknown-export", entry.id, name);
      explainMissing(entry);
    }
    else visit(entry, name);
  }
  if (entry.visited) detectCycles(entry);
  const styles = [];
  const ordered = new Set();
  function orderStyles(item) {
    if (ordered.has(item)) return;
    ordered.add(item);
    for (const { target } of item.edges) if (target?.visited) orderStyles(target);
    if (item.reader === "css" || item.hasStyles) styles.push(item.id);
  }
  if (entry.visited) orderStyles(entry);
  const packages = sorted(versions.keys()).map(name => {
    const list = sorted(versions.get(name));
    if (list.length > 1) warn("version-conflict", entry.id, name);
    return { name, versions: list };
  });
  const modules = sorted([...graph.values()].map(item => item.id)).map(id => graph.get(id)).filter(item => item.visited)
    .map(({ id, reader, evidence, bytes, revision, dependencies }) =>
      ({ id, reader, evidence, bytes, revision, dependencies: sorted(dependencies) }));
  const report = {
    schemaVersion: 1, name: files.manifest.name ?? null, version: files.manifest.version ?? null,
    entry: entry.id, exports: sorted(entry.names), selected: selection.length ? sorted(selection) : sorted(entry.names),
    packages, modules, styles, bytes: modules.reduce((sum, m) => sum + m.bytes, 0)
  };
  report.origins = Object.fromEntries(report.exports.map(name =>
    [name, [...new Set(origins(entry, name))].map(item => JSON.parse(item))]));
  report.bindings = {};
  for (const { id, reader } of modules) {
    if (!isComponentReader(reader)) continue;
    const links = graph.get(id).edges.filter(edge => edge.local && edge.target && !edge.error)
      .map(edge => [edge.local, [...new Set(origins(edge.target, edge.original))]])
      .filter(([, found]) => found.length === 1).map(([local, [found]]) => [local, JSON.parse(found)]);
    if (links.length) report.bindings[id] = Object.fromEntries(links);
  }
  report.missingEffects = modules.flatMap(({ id }) => graph.get(id).edges.filter(edge => edge.isEffect && edge.error)
    .map(({ error, spec }) => ({ code: error, source: id, detail: spec })));
  report.revision = hash(JSON.stringify(report));
  report.diagnostics = diagnostics.filter(d => discovery.has(graph.get(d.source)) || graph.get(d.source)?.visited);
  return report;
}
