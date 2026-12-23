import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import ts from "typescript";
import { readAngularComponent } from "./angular-reader.js";
import { readHtmlComponents } from "./html-reader.js";
import { inventory } from "./inventory.js";
import { localFiles } from "./local-files.js";
import { isComponentReader } from "./reader-registry.js";
import { readSvelteComponent } from "./svelte-reader.js";
import { readLinkedComponents } from "./react-reader.js";
import { checkScope, collectClasses, convertStyles } from "./styles.js";
import { readVueComponent, readVueStyles } from "./vue-reader.js";

const componentReaders = new Map([
  ["tsx", readLinkedComponents], ["jsx", readLinkedComponents],
  ["vue", readVueComponent], ["svelte", readSvelteComponent], ["angular", readAngularComponent]
]);

const media = new Set([".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".ico", ".cur",
  ".woff2", ".woff", ".ttf", ".otf", ".eot"]);
const redistributable = new Set(["MIT", "MIT-0", "ISC", "0BSD", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "Zlib",
  "Unlicense", "CC0-1.0", "CC-BY-3.0", "CC-BY-4.0", "OFL-1.1", "OFL-1.1-RFN", "OFL-1.1-no-RFN"]);
const remote = /^\s*(?:https?:)?[\\/]{2}/i;
const references = new Set(["href", "xlink:href"]);

export function allows(expression) {
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let index = 0;
  function term() {
    const token = tokens[index++];
    if (token !== "(") return redistributable.has(token);
    const value = either();
    return tokens[index++] === ")" && value;
  }
  function both() {
    let value = term();
    while (tokens[index] === "AND") {
      index++;
      value = term() && value;
    }
    return value;
  }
  function either() {
    let value = both();
    while (tokens[index] === "OR") {
      index++;
      value = both() || value;
    }
    return value;
  }
  return either() && index === tokens.length;
}

function readText(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : null;
}

function provenance(root, id) {
  const path = join(root, id);
  let directory = dirname(path);
  while (directory !== root && readText(join(directory, "package.json")) === null) directory = dirname(directory);
  const manifest = JSON.parse(readText(join(directory, "package.json")) ?? "{}");
  const sidecar = readText(path + ".license");
  const field = name => sidecar.match(new RegExp(`${name}:[ \\t]*(\\S.*?)[ \\t]*$`, "m"))?.[1] ?? null;
  const author = typeof manifest.author === "object" ? manifest.author?.name : manifest.author;
  return {
    source: {
      path: id,
      license: sidecar === null ? typeof manifest.license === "string" ? manifest.license : null : field("SPDX-License-Identifier"),
      author: sidecar === null ? author ?? null : field("SPDX-FileCopyrightText"),
      package: manifest.name ?? null
    },
    noticeDirectory: sidecar === null ? directory : null
  };
}

function inspectSvg(bytes, report) {
  const text = bytes.toString("utf8")
    .replace(/&#(?:x([0-9a-f]+)|(\d+));?/gi, (_, hex, decimal) => {
      const code = hex ? parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
  if (bytes.includes(0) || /<!ENTITY|<(?:\w+:)?script\b|[\s"'/]on\w+\s*=|javascript\s*:/i.test(text)) {
    report("embedded-script", "SVG contains active or unreadable content.");
  }
  if (/<(?!a\b)[\w:]+\b[^>]*?\s(?:xlink:)?href\s*=\s*["']\s*(?:https?:)?\/\/|(?:url\(\s*|@import\s*)["']?\s*(?:https?:)?\/\//i.test(text)) {
    report("external-url", "SVG depends on a remote address.");
  }
}

function mapText(value, change) {
  function visit(expression) {
    if (expression.kind === "literal") return { ...expression, value: change(expression.value) };
    if (expression.kind !== "conditional") return expression;
    return { ...expression, whenTrue: visit(expression.whenTrue), whenFalse: visit(expression.whenFalse) };
  }
  if (value.kind === "literal-text") return { ...value, value: change(value.value) };
  return value.kind === "text-expression" ? { ...value, expression: visit(value.expression) } : value;
}

function visitElements(node, action) {
  if (Array.isArray(node)) node.forEach(item => visitElements(item, action));
  else if (node && typeof node === "object") {
    if (node.kind === "element") action(node);
    Object.values(node).forEach(item => visitElements(item, action));
  }
}

function scopeIdentifiers(component, scope) {
  const names = new Map();
  const prefix = `${scope}-${component.span.source.replace(/\.\w+$/, "").replace(/[^\w]+/g, "-")}`;
  visitElements(component.content, node => {
    const id = node.namespace === "svg" && node.attributes.find(item => item.name === "id");
    if (id) mapText(id.value, text => {
      names.set(text, `${prefix}-${component.exportName}-${text}`);
      return text;
    });
  });
  if (!names.size) return names;
  const rename = name => names.get(name) ?? name;
  visitElements(component.content, node => {
    for (const attribute of node.attributes) {
      attribute.value = mapText(attribute.value, text => {
        if (attribute.name === "id") return rename(text);
        if (/^aria-/.test(attribute.name)) return text.split(/(\s+)/).map(rename).join("");
        if (references.has(attribute.name) && text.startsWith("#")) return "#" + rename(text.slice(1));
        if (attribute.name === "begin" || attribute.name === "end") {
          return text.replace(/(^|;\s*)([\w-]+)(?=\.)/g, (_, before, name) => before + rename(name));
        }
        return text.replace(/url\(\s*(["']?)#(.*?)\1\s*\)/g,
          (match, quote, name) => names.has(name) ? `url(${quote}#${rename(name)}${quote})` : match);
      });
    }
  });
  return names;
}

export async function convertResources(folder, { scope, isLinked = false, report = inventory(folder) }) {
  checkScope(scope);
  const root = realpathSync.native(folder);
  const files = localFiles(folder);
  const diagnostics = [];
  const seen = new Set();
  function warn(code, source, message, line = 1, column = 1) {
    const item = { code, source, line, column, message };
    const key = JSON.stringify(item);
    if (!seen.has(key)) diagnostics.push(item);
    seen.add(key);
  }
  for (const { code, source, detail } of report.diagnostics) {
    if (code !== "remote-import" && !(source.endsWith(".css") && code === "missing-import")) warn(code, source, detail);
  }

  const outputs = new Map();
  const byHash = new Map();
  const notices = new Map();
  const sources = [];
  function addNotices(source, noticeDirectory) {
    if (!noticeDirectory) return;
    for (const name of readdirSync(noticeDirectory).filter(item => /^(?:licen[cs]e|notice|copying)(?:\.\w+)?$/i.test(item)).sort()) {
      const path = join(noticeDirectory, name);
      const text = readText(path);
      const id = relative(root, path).replaceAll("\\", "/");
      if (text !== null) notices.set(id, { package: source.package, path: id, text });
    }
  }
  for (const { id, reader } of report.modules) {
    if (isComponentReader(reader) || reader === "html" || reader === "css") {
      const { source, noticeDirectory } = provenance(root, id);
      sources.push(source);
      addNotices(source, noticeDirectory);
    }
    if (reader !== "asset") continue;
    if (!media.has(extname(id).toLowerCase())) {
      warn("unsupported-resource", id, "This file type cannot be converted.");
      continue;
    }
    const bytes = files.read(join(root, id));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const { source, noticeDirectory } = provenance(root, id);
    const extension = extname(id).toLowerCase();
    const key = sha256 + extension;
    if (!byHash.has(key)) {
      const stem = basename(id, extname(id)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "file";
      byHash.set(key, { output: `assets/${stem}-${sha256.slice(0, 16)}${extension}`, sha256, bytes: bytes.length, sources: [] });
      if (extension === ".svg") inspectSvg(bytes, (code, message) => warn(code, id, message));
    }
    const resource = byHash.get(key);
    resource.sources.push(source);
    outputs.set(id, resource.output);
    if (!source.license) warn("missing-license", id, "No license was found for this resource.");
    else if (!allows(source.license)) warn("license-review", id, `License '${source.license}' needs a manual review.`);
    addNotices(source, noticeDirectory);
  }

  function resolve(from, reference) {
    const [, path, suffix] = reference.match(/^([^?#]*)(.*)$/s);
    try {
      const target = files.locate(join(root, from), /^[./]/.test(path) ? path : "./" + path).path;
      const output = target && outputs.get(files.id(target));
      return output ? output + suffix.replace(/^\?[^#]*/, "") : null;
    } catch {
      return null;
    }
  }

  const base = `_content/${scope}/`;
  const components = [];
  const identifiers = new Set();
  const readers = new Map(report.modules.map(item => [item.id, item.reader]));
  const linked = new Map();
  function read(id) {
    if (linked.has(id)) return linked.get(id);
    linked.set(id, null);
    const readComponents = componentReaders.get(readers.get(id));
    if (!readComponents) return null;
    try {
      linked.set(id, readComponents(files.read(join(root, id)).toString("utf8"), id, {
        resolveComponent(local) {
          const [source, name] = (isLinked && report.bindings[id]?.[local]) || [];
          return source && read(source)?.targets.get(name);
        },
        resolveAsset(specifier) {
          const output = specifier.startsWith(".") ? resolve(id, specifier) : null;
          return output && base + output;
        }
      }));
    } catch (error) {
      if (error.code !== "component") warn(error.code ?? "invalid-input", id, error.message, error.line, error.column);
    }
    return linked.get(id);
  }
  function checkComponents(id, document) {
    for (const component of document.components) {
      for (const name of scopeIdentifiers(component, scope).keys()) identifiers.add(name);
      visitElements(component.content, node => {
        for (const { name, value, span } of node.attributes) {
          const isResource = ["src", "srcset", "poster"].includes(name.toLowerCase()) ||
            (references.has(name) && ["image", "use", "feImage"].includes(node.tagName));
          if (!isResource) continue;
          mapText(value, text => {
            const addresses = name.toLowerCase() === "srcset" && !text.startsWith("data:")
              ? text.split(",").map(item => item.trim().split(/\s/)[0]) : [text];
            for (const address of addresses) {
              if (!address || address.startsWith(base) || /^(?:data:|blob:|#)/i.test(address)) continue;
              const code = remote.test(address) ? "external-url" : "unresolved-resource";
              warn(code, id, `Address '${address}' is not a local resource.`, span.startLine, span.startColumn);
            }
            return text;
          });
        }
      });
    }
  }

  function readMarkup() {
    const pages = report.modules.filter(item => item.reader === "html").map(item => item.id);
    if (!pages.length) return [];
    const text = id => files.read(join(root, id)).toString("utf8");
    const modules = new Map(report.modules.map(item => [item.id, item]));
    const isScript = id => ["js", "mjs", "ts"].includes(readers.get(id));
    const connected = new Set(pages);
    for (let size = 0; size !== connected.size;) {
      size = connected.size;
      for (const item of modules.values()) if (isScript(item.id) && item.dependencies.some(id => connected.has(id))) connected.add(item.id);
      for (const id of pages) modules.get(id).dependencies.filter(isScript).forEach(item => connected.add(item));
    }
    const units = [...connected].filter(isScript).flatMap(id => {
      const imports = new Map();
      const analyzed = new Set();
      const source = text(id);
      for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
        let target;
        try {
          target = files.id(files.locate(join(root, id), fileName).path);
        } catch {
          continue;
        }
        if (readers.get(target) === "html") imports.set(fileName, target);
        if (connected.has(target)) analyzed.add(fileName);
      }
      const owners = pages.filter(page => modules.get(page).dependencies.includes(id));
      return (owners.length ? owners : [null]).map(page => ({ id, text: source, page, imports, analyzed }));
    });
    return readHtmlComponents(pages.map(id => ({ id, text: text(id) })), units, {
      resolveAsset(id, reference) {
        const output = remote.test(reference) || /^[a-z][\w+.-]*:/i.test(reference) ? null : resolve(id, reference);
        return output && base + output;
      }
    });
  }

  for (const { id } of report.modules) {
    const document = read(id)?.document;
    if (!document) continue;
    checkComponents(id, document);
    components.push({ source: id, document });
  }

  for (const { source, document } of readMarkup()) {
    for (const { code, message, span } of document.diagnostics) warn(code, source, message, span.startLine, span.startColumn);
    checkComponents(source, document);
    components.push({ source, document });
  }

  const classes = collectClasses(components.flatMap(item => item.document.components)).classes;
  let style = null;
  if (report.styles.length) {
    const sheets = report.styles.flatMap(id => {
      const css = files.read(join(root, id)).toString("utf8");
      if (readers.get(id) !== "vue") return [{ source: id, css }];
      try {
        const result = readVueStyles(css, id);
        for (const { code, message, line, column } of result.diagnostics) warn(code, id, message, line, column);
        return result.sheets;
      } catch {
        return [];
      }
    });
    if (sheets.length) try {
      const result = await convertStyles(sheets,
        { scope, classes, resolveUrl: (reference, source) => resolve(source, reference) });
      for (const { code, source, line, column, message } of result.diagnostics) warn(code, source ?? sheets[0].source, message, line, column);
      for (const name of result.inventory.ids.filter(item => identifiers.has(item))) {
        warn("svg-id-selector", sheets[0].source, `Selector '#${name}' depends on a renamed SVG identifier.`);
      }
      for (const component of components.flatMap(item => item.document.components)) visitElements(component.content, node => {
        for (const attribute of node.attributes) if (attribute.name === "style") attribute.value = mapText(attribute.value, result.scopeInline);
      });
      style = { sources: report.styles, css: result.css, inventory: result.inventory };
    } catch (error) {
      warn(error.code ?? "invalid-input", error.source ?? sheets[0].source, error.message, error.line, error.column);
    }
  }
  return {
    isDistributable: diagnostics.length === 0,
    sources, resources: [...byHash.values()], notices: [...notices.values()], components, style, diagnostics
  };
}
