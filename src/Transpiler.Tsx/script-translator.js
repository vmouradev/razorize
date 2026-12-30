import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { defaultBindings, indexBindings } from "./script-bindings.js";

const boundNames = element => ts.isOmittedExpression(element) ? [] : ts.isIdentifier(element.name) ? [element.name.text] : element.name.elements.flatMap(boundNames);

// The browser names come from the type declarations that ship with TypeScript, so no library decides which ones are known.
const browser = (() => {
  const code = readFileSync(fileURLToPath(new URL("lib.dom.d.ts", import.meta.resolve("typescript"))), "utf8");
  const read = pattern => new Set([...code.matchAll(pattern)].map(item => item[1]));
  return { names: read(/^declare (?:var|function|namespace) (\w+)/gm), types: read(/^declare var (\w+): \{\r?\n(?: {4}.*\r?\n)*? {4}new\s*(?:<[^>\n]*>)?\(/gm) };
})();

const boundParts = (pattern, before = []) => pattern.elements.flatMap((element, index) => {
  if (ts.isOmittedExpression(element)) return [];
  const steps = [...before, { element, index: ts.isArrayBindingPattern(pattern) ? index : null }];
  return ts.isIdentifier(element.name) ? [{ name: element.name.text, steps }] : boundParts(element.name, steps);
});

const isConstant = list => (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;

function isChanged(source, name) {
  const holds = node => ts.isIdentifier(node) ? node.text === name : (ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node) || ts.isSpreadElement(node) || ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isSpreadAssignment(node) || ts.isParenthesizedExpression(node)
    || ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) && ts.forEachChild(node, holds) === true;
  const visit = node => ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind) && holds(node.left)
    || (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) && holds(node.operand)
    || (ts.isForOfStatement(node) || ts.isForInStatement(node)) && holds(node.initializer) || ts.forEachChild(node, visit) === true;
  return visit(source);
}

const memoize = body => { const known = new Map(); return key => { if (!known.has(key)) known.set(key, body(key)); return known.get(key); }; };

// .NET knows the general categories only, so scripts and binary properties become the characters they hold.
// shortcut: characters above U+FFFF are left out, add them when a package needs one.
const charactersOf = memoize(property => {
  const search = new RegExp(`\\p{${property}}`, "u");
  const ranges = [];
  for (let code = 0; code <= 0xffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff || !search.test(String.fromCharCode(code))) continue;
    if (ranges.at(-1)?.[1] === code - 1) ranges.at(-1)[1] = code; else ranges.push([code, code]);
  }
  const hex = code => "\\u" + code.toString(16).padStart(4, "0");
  return ranges.map(([start, end]) => start === end ? hex(start) : `${hex(start)}-${hex(end)}`).join("");
});
const isCategory = memoize(property => { try { return Boolean(new RegExp(`\\p{gc=${property}}`, "u")); } catch { return false; } });

function withRanges(pattern) {
  let isInside = false;
  return pattern.replace(/\\([pP])\{([^}]+)\}|\\[^]|[[\]]/g, (whole, kind, property) => {
    if (whole === "[" || whole === "]") isInside = whole === "[";
    if (!property || isCategory(property) || kind === "P" && isInside) return whole;
    return isInside ? charactersOf(property) : `[${kind === "P" ? "^" : ""}${charactersOf(property)}]`;
  });
}

// "prepare" turns a source file into JavaScript, and "locate" finds the files that Node does not resolve.
export function createTranslator({ bindings = defaultBindings, places = new Map(), prepare = (_, code) => code, locate = () => null } = {}) {
  const K = ts.SyntaxKind;
  const bindingsByModule = indexBindings(bindings);
  const globals = new Set([...browser.names, "Object", "Reflect", "Array", "Math", "Number", "String", "Boolean", "JSON", "Symbol", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "globalThis", "NaN", "Infinity", "process", "Date", "Intl", "BigInt",
    "encodeURI", "encodeURIComponent", "decodeURI", "decodeURIComponent"]);
  const constructible = new Set([...browser.types, "Array", "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Promise", "Date", "ArrayBuffer", "Uint8Array", "DataView", "Proxy", "Function", "WeakRef", "FinalizationRegistry", "Int8Array", "Int16Array", "Int32Array", "Uint8ClampedArray", "Uint16Array", "Uint32Array", "Float32Array", "Float64Array"]);
  const isGlobal = name => globals.has(name) || constructible.has(name);
  const native = new Set(["Array", "Object", "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Promise", "Date"]);
  const modules = new Map();
  const entries = new Map();
  // Each entry waits its turn, so the depth of a package never reaches the limit of the stack.
  const waiting = [];
  const isFile = path => existsSync(path) && statSync(path).isFile();
  const text = value => JSON.stringify(value).replace(/[\u2028\u2029\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

  const isMode = node => ts.isPropertyAccessExpression(node) && node.getText() === "process.env.NODE_ENV";
  const equality = new Map([[K.EqualsEqualsEqualsToken, true], [K.EqualsEqualsToken, true], [K.ExclamationEqualsEqualsToken, false], [K.ExclamationEqualsToken, false]]);
  const fixed = node => ts.isParenthesizedExpression(node) ? fixed(node.expression)
    : ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind) && isMode(node.left) && ts.isStringLiteral(node.right) ? (node.right.text === "production") === equality.get(node.operatorToken.kind) : undefined;

  const candidates = base => [base, base + ".mjs", base + ".js", base + ".cjs", base + ".json", join(base, "index.mjs"), join(base, "index.js")].find(isFile);
  const condition = target => {
    while (target && typeof target === "object") target = Array.isArray(target) ? target[0] : target.module ?? target.import ?? target.browser ?? target.default ?? target.require;
    return target;
  };

  function exported(exports, subpath) {
    if (exports[subpath] !== undefined) return condition(exports[subpath]);
    const known = Object.keys(exports).filter(item => item.includes("*")).map(item => [item, ...item.split("*")])
      .filter(([, start, end]) => subpath.length >= start.length + end.length && subpath.startsWith(start) && subpath.endsWith(end)).sort((a, b) => b[1].length - a[1].length)[0];
    return known && condition(exports[known[0]])?.replaceAll("*", subpath.slice(known[1].length, subpath.length - known[2].length));
  }

  function dynamicImports(source) {
    const found = [];
    const visit = node => {
      if (ts.isCallExpression(node) && node.expression.kind === K.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) found.push(node);
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  }

  // CommonJS files become one lazy value: the body runs once, and every require is an import of the enclosing module.
  function parse(file) {
    const written = prepare(file, readFileSync(file, "utf8"));
    // import("x") becomes a promise of the module, or a rejected one when it is not installed. The import goes at the end to keep the line numbers.
    const loads = file.endsWith(".json") || !/\bimport\s*\(/.test(written) ? [] : dynamicImports(ts.createSourceFile(file, written, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS));
    const isInstalled = node => { const { file: found, binding } = resolve(file, node.arguments[0].text); return Boolean(found || binding); };
    let code = written;
    for (const [index, node] of [...loads.entries()].reverse()) code = `${code.slice(0, node.getStart())}${isInstalled(node) ? `Promise.resolve().then(() => $import${index})` : `Promise.reject(new TypeError(${JSON.stringify(`Cannot find module '${node.arguments[0].text}'`)}))`}${code.slice(node.end)}`;
    const late = loads.flatMap((node, index) => isInstalled(node) ? [`import * as $import${index} from ${JSON.stringify(node.arguments[0].text)};`] : []).join(" ");
    const read = value => ts.createSourceFile(file, value, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    if (file.endsWith(".json")) return { source: read(`const $common = (${code}\n);`), isCommon: true };
    const source = read(code);
    if (source.externalModuleIndicator || !/\b(exports|require)\b/.test(code)) return { source: late ? read(`${code}\n${late}`) : source };
    const calls = [];
    const visit = node => {
      const verdict = ts.isIfStatement(node) || ts.isConditionalExpression(node) ? fixed(node.expression ?? node.condition) : undefined;
      if (verdict !== undefined) { const kept = ts.isIfStatement(node) ? verdict ? node.thenStatement : node.elseStatement : verdict ? node.whenTrue : node.whenFalse; if (kept) visit(kept); return; }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) calls.push(node);
      ts.forEachChild(node, visit);
    };
    visit(source);
    let body = code;
    for (const [index, node] of [...calls.entries()].reverse()) body = `${body.slice(0, node.getStart(source))}$require${index}${body.slice(node.end)}`;
    const imports = calls.map((node, index) => `import * as $require${index} from ${JSON.stringify(node.arguments[0].text)};`).join(" ");
    return { source: read(`${imports} ${late} const $common = (() => { const module = { exports: {} }; let exports = module.exports; ${body.replace(/^#!.*/, "")}\nreturn module.exports; })();`), isCommon: true };
  }

  function resolve(from, spec) {
    if (bindingsByModule.has(spec)) return { binding: bindingsByModule.get(spec) };
    const own = locate(from, spec);
    if (own) return { file: own };
    if (spec.startsWith(".")) {
      const base = join(dirname(from), spec);
      return { file: candidates(base) };
    }
    if (spec.startsWith("#")) {
      let home = dirname(from);
      while (!isFile(join(home, "package.json")) && dirname(home) !== home) home = dirname(home);
      const target = isFile(join(home, "package.json")) && exported(JSON.parse(readFileSync(join(home, "package.json"), "utf8")).imports ?? {}, spec);
      return !target ? {} : target.startsWith(".") ? { file: candidates(join(home, target)) } : resolve(join(home, "package.json"), target);
    }
    const parts = spec.split("/");
    const name = parts.splice(0, spec.startsWith("@") ? 2 : 1).join("/");
    for (let folder = dirname(places.get(from) ?? from); ; folder = dirname(folder)) {
      const home = join(folder, "node_modules", name);
      if (isFile(join(home, "package.json"))) {
        const manifest = JSON.parse(readFileSync(join(home, "package.json"), "utf8"));
        const subpath = parts.length ? "./" + parts.join("/") : ".";
        const { exports } = manifest;
        const target = !exports ? (parts.length ? subpath : manifest.module ?? manifest.main ?? "index.js")
          : typeof exports === "string" || Array.isArray(exports) || !Object.keys(exports).some(item => item.startsWith(".")) ? (parts.length ? undefined : condition(exports)) : exported(exports, subpath);
        const inner = target && !exports && join(home, target, "package.json");
        if (inner && isFile(inner)) { const own = JSON.parse(readFileSync(inner, "utf8")); return { file: candidates(join(home, target, own.module ?? own.main ?? "index.js")) }; }
        return { file: target && candidates(join(home, target)) };
      }
      if (dirname(folder) === folder) return {};
    }
  }

  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const module = { file, index: modules.size, declarations: new Map(), imports: new Map(), exports: new Map(), stars: [], effects: [] };
    modules.set(file, module);
    const { source, isCommon } = parse(file);
    Object.assign(module, { source, isCommon });
    const declare = (name, value) => module.declarations.set(name, { name, attached: [], ...value });
    let copied = null;
    for (const node of source.statements) {
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        const spec = node.moduleSpecifier.text;
        if (clause?.name) module.imports.set(clause.name.text, [spec, "default"]);
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) module.imports.set(bindings.name.text, [spec, "*"]);
        else for (const item of bindings?.elements ?? []) module.imports.set(item.name.text, [spec, (item.propertyName ?? item.name).text]);
      } else if (ts.isExportDeclaration(node)) {
        const spec = node.moduleSpecifier?.text;
        if (!node.exportClause) module.stars.push(spec);
        else if (ts.isNamespaceExport(node.exportClause)) module.exports.set(node.exportClause.name.text, [spec, "*"]);
        else for (const item of node.exportClause.elements) module.exports.set(item.name.text, [spec, (item.propertyName ?? item.name).text]);
      } else if (ts.isExportAssignment(node)) {
        if (ts.isIdentifier(node.expression)) { module.exports.set("default", [undefined, node.expression.text]); copied = node; }
        else { declare("default", { node: node.expression }); module.exports.set("default", [undefined, "default"]); }
      } else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
        const isExported = node.modifiers?.some(item => item.kind === K.ExportKeyword);
        const isDefault = node.modifiers?.some(item => item.kind === K.DefaultKeyword);
        const name = node.name?.text ?? "default";
        declare(name, { node });
        if (isExported) module.exports.set(isDefault ? "default" : name, [undefined, name]);
      } else if (ts.isVariableStatement(node)) {
        const isExported = node.modifiers?.some(item => item.kind === K.ExportKeyword);
        const isConst = isConstant(node.declarationList);
        for (const item of node.declarationList.declarations) {
          if (ts.isIdentifier(item.name)) {
            declare(item.name.text, { node: item.initializer, isConst });
            if (isExported) module.exports.set(item.name.text, [undefined, item.name.text]);
          } else {
            const whole = "$" + item.pos;
            declare(whole, { node: item.initializer, pattern: item.name });
            for (const { name, steps } of boundParts(item.name)) {
              declare(name, { part: { whole, steps }, isConst });
              if (isExported) module.exports.set(name, [undefined, name]);
            }
          }
        }
      } else if (!ts.isEmptyStatement(node) && !(ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression))) module.effects.push(node);
    }
    const loose = [];
    const rootOf = node => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ? rootOf(node.expression) : ts.isIdentifier(node) ? node.text : null;
    const originOf = (name, seen = new Set()) => {
      const value = !seen.has(name) && module.declarations.get(name)?.node;
      return module.imports.has(name) ? name : value && ts.isIdentifier(value) ? originOf(value.text, seen.add(name)) : null;
    };
    for (const node of module.effects) {
      const own = new Set();
      const visit = item => {
        if (ts.isFunctionLike(item)) return undefined;
        if (ts.isPropertyAccessExpression(item)) return visit(item.expression);
        if (ts.isVariableDeclaration(item)) { boundNames(item).forEach(name => own.add(name)); return item.initializer && visit(item.initializer); }
        return ts.isIdentifier(item) && !isGlobal(item.text) && !own.has(item.text) ? item.text : ts.forEachChild(item, visit);
      };
      const call = ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) ? node.expression : null;
      const isDirect = call && ts.isIdentifier(call.expression) && !isGlobal(call.expression.text);
      const name = isDirect ? call.arguments.map(visit).find(Boolean) : visit(node);
      const target = !originOf(name) && module.declarations.get(name);
      if (target) target.attached.push(node); else loose.push(node);
      // A declaration that another statement replaces or receives as an argument runs that statement before its first use.
      const replace = item => {
        if (ts.isFunctionLike(item)) return;
        const isAssignment = ts.isBinaryExpression(item) && item.operatorToken.kind >= K.FirstAssignment && item.operatorToken.kind <= K.LastAssignment;
        for (const part of isAssignment ? [item.left] : ts.isCallExpression(item) ? item.arguments : []) {
          const changed = ts.isIdentifier(part) && !own.has(part.text) ? module.declarations.get(part.text) : null;
          if (!target || !changed || changed === target || !isAssignment && (!changed.node || ts.isFunctionLike(changed.node) || ts.isClassLike(changed.node))) continue;
          if (!changed.attached.some(known => known.read === target.name)) changed.attached.push({ read: target.name });
        }
        ts.forEachChild(item, replace);
      };
      replace(node);
    }
    // The default export of a variable that changes keeps the value it has when the export runs.
    const kept = copied && module.declarations.get(copied.expression.text);
    if (kept && !kept.isConst && isChanged(source, kept.name)) {
      const later = kept.attached.findIndex(item => item.pos > copied.pos);
      kept.attached.splice(later < 0 ? kept.attached.length : later, 0, { keep: "default" });
      declare("default", { copy: kept.name });
      module.exports.set("default", [undefined, "default"]);
    }
    // A module that changes an imported object first reads the values it keeps from it.
    const origins = new Set(loose.map(node => ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression) ? originOf(ts.forEachChild(node.expression, function first(item) { return ts.isIdentifier(item) ? item.text : ts.forEachChild(item, first); })) : null).filter(Boolean));
    if (origins.size) loose.unshift(...[...module.declarations.values()].filter(({ node }) => node && ts.isPropertyAccessExpression(node) && origins.has(originOf(rootOf(node)))).map(({ name }) => ({ read: name })));
    if (loose.length) declare("$effects", { attached: loose });
    return module;
  }

  // Node and the bundlers hand the whole CommonJS value to a default import made by a strict ES module.
  const isStrict = memoize(file => {
    if (file.endsWith(".mjs")) return true;
    for (let folder = dirname(file); dirname(folder) !== folder; folder = dirname(folder)) if (isFile(join(folder, "package.json"))) return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).type === "module";
    return false;
  });
  const pick = (module, file, name, seen) => name === "default" && load(file).isCommon && isStrict(module.file) ? { module: load(file), name: "$common" } : find(file, name, seen);

  function namesOf(file, seen = new Set()) {
    if (!file || seen.has(file)) return [];
    seen.add(file);
    const { exports, stars } = load(file);
    return [...new Set([...exports.keys(), ...stars.flatMap(spec => namesOf(resolve(file, spec).file, seen)).filter(name => name !== "default")])];
  }

  function find(file, name, seen = new Set()) {
    if (seen.has(file + "#" + name)) return null;
    seen.add(file + "#" + name);
    const module = load(file);
    const follow = ([spec, original]) => {
      if (!spec) return local(module, original, seen);
      const target = resolve(file, spec);
      if (target.binding) return { binding: target.binding, name: original };
      return target.file ? (original === "*" ? { namespace: target.file } : pick(module, target.file, original, seen)) : { missing: spec };
    };
    if (module.exports.has(name)) return follow(module.exports.get(name));
    const isLast = spec => Boolean(load(resolve(file, spec).file ?? file).isCommon);
    // The same name from two different modules belongs to neither of them.
    const founds = module.stars.filter(spec => !isLast(spec)).map(spec => follow([spec, name])).filter(Boolean);
    const known = founds.filter(item => item.module || item.namespace || item.binding && bound(item));
    if (new Set(known.map(item => item.namespace ?? (item.module?.file ?? item.binding.name) + "#" + item.name)).size > 1) return null;
    if (founds.length) return known[0] ?? founds[0];
    for (const spec of module.stars.filter(isLast)) {
      const found = follow([spec, name]);
      if (found) return found;
    }
    if (!module.isCommon) return null;
    if (!module.declarations.has("$" + name)) module.declarations.set("$" + name, { name: "$" + name, attached: [], member: name });
    return { module, name: "$" + name };
  }

  function local(module, name, seen = new Set()) {
    if (module.declarations.has(name)) return { module, name };
    if (!module.imports.has(name)) return null;
    const [spec, original] = module.imports.get(name);
    const target = resolve(module.file, spec);
    if (target.binding) return { binding: target.binding, name: original };
    if (!target.file) return { missing: spec };
    if (original === "*") return { namespace: target.file };
    return pick(module, target.file, original, seen) ?? { missing: `${spec}#${original}` };
  }

  function request(module, name) {
    const key = module.file + "#" + name;
    if (!entries.has(key)) {
      const entry = { key, name, module, id: `V${entries.size}_${name.replace(/\W/g, "_")}`, uses: new Set(), issues: [] };
      entries.set(key, entry);
      waiting.push(() => { entry.code = compile(entry); });
    }
    return entries.get(key);
  }

  // One object for each module, read through getters: an exported variable that changes later is seen by who holds the namespace.
  function space(file) {
    const key = file + "#*";
    if (!entries.has(key)) {
      const module = load(file);
      const entry = { key, name: "*", module, id: `V${entries.size}_space`, uses: new Set(), issues: [] };
      entries.set(key, entry);
      waiting.push(() => { entry.code = members(entry); });
    }
    return entries.get(key);
  }

  function members(entry) {
    const { module } = entry, { file } = module;
    const link = target => { entry.uses.add(target.key); return target.id; };
    const read = (target, name) => !target || target.missing ? `Js.Fail(${text(target ? `Package '${target.missing}' is not available.` : `Name '${name}' is not available.`)})`
      : target.module ? link(request(target.module, target.name)) : target.namespace ? link(space(target.namespace)) : bound(target) ?? `Js.Fail(${text(unbound(target))})`;
    const value = module.isCommon ? `Js.Namespace(${link(request(module, "$common"))})`
      : `new JsModule(new() { ${namesOf(file).toSorted().filter(name => module.exports.has(name) || find(file, name)).map(name => `[${text(name)}] = () => ${read(find(file, name), name)}`).join(", ")} })`;
    return `    object? v${entry.id};\n    public object? ${entry.id} => v${entry.id} ??= ${value};`;
  }

  const bound = ({ binding, name }) => name === "*" || name === "default" ? binding.runtime : binding.members.has(name) ? `Js.Get(${binding.runtime}, ${text(name)})` : null;
  const unbound = ({ binding, name }) => `${binding.name} '${name}' is not available.`;

  function compile(entry) {
    const { module } = entry;
    const declaration = module.declarations.get(entry.name);
    let counter = 0;
    let temps = [];
    let task = null;
    let exit = null;
    let maker = null;
    let again = null;
    const labels = [];
    const isStrictCode = !module.isCommon || /^\s*["']use strict["']/m.test(module.source.text);
    const issue = (node, message) => {
      const { line } = module.source.getLineAndCharacterOfPosition(node.getStart(module.source));
      entry.issues.push({ file: module.file, line: line + 1, message });
      return `Js.Fail(${text(message)})`;
    };
    const temp = () => { const name = `t${++counter}`; temps.push(name); return name; };
    const link = target => { entry.uses.add(target.key); return target.id; };

    class Scope {
      constructor(parent) { this.parent = parent; this.names = new Map(); this.marks = new Map(); }
      add(name) { const id = `${name.replace(/\W/g, "_")}_${++counter}`; this.names.set(name, id); return id; }
      get(name) { return this.names.get(name) ?? this.parent?.get(name); }
      mark(name) { return this.names.has(name) ? this.marks.get(name) : this.parent?.mark(name); }
    }

    // A block variable read before its declaration runs must throw. Only the reads that can happen that early are checked.
    function isEarly(node, mark) {
      if (!mark?.block) return false;
      if (mark.isAlways) return true;
      let outer = null;
      for (let item = node.parent; item && item !== mark.block; item = item.parent) if (ts.isFunctionLike(item)) outer = item;
      return outer && ts.isFunctionDeclaration(outer) || (outer ?? node).pos < mark.end;
    }

    function checked(node, scope, id) {
      const mark = scope.mark(node.text);
      if (!isEarly(node, mark)) return id;
      mark.isEarly = true;
      return `Js.Ready(${id}, ${text(node.text)})`;
    }

    function reference(node, scope) {
      const name = node.text;
      const own = scope.get(name);
      if (own) return checked(node, scope, own);
      if (name === "undefined") return "Js.Undefined";
      const target = local(module, name);
      if (target?.module) return link(request(target.module, target.name));
      if (target?.binding) return bound(target) ?? issue(node, unbound(target));
      if (target?.missing) return issue(node, `Package '${target.missing}' is not available.`);
      if (target?.namespace && load(target.namespace).isCommon) {
        const whole = link(request(load(target.namespace), "$common"));
        return name.startsWith("$require") ? whole : isStrict(module.file) ? link(space(target.namespace)) : `Js.Interop(${whole}, ${link(space(target.namespace))})`;
      }
      if (target?.namespace) return link(space(target.namespace));
      if (isGlobal(name)) return `Js.Global(${text(name)})`;
      if (name === "require" || name === "global" || new RegExp(`\\btypeof ${name.replace(/\$/g, "\\$")}\\b|["']${name.replace(/\$/g, "\\$")}["'] in\\b`).test(module.source.text)) return `Js.Missing(${text(name)})`;
      return issue(node, `Name '${name}' is not available.`);
    }

    function region(build) {
      const outer = [temps, task, maker, exit];
      [temps, task, maker, exit] = [[], null, null, null];
      const lines = build();
      if (temps.length) lines.unshift(`object? ${temps.map(item => `${item} = null`).join(", ")};`);
      [temps, task, maker, exit] = outer;
      return lines.join("\n");
    }

    const listed = (value, pattern) => ts.isArrayBindingPattern(pattern) || ts.isArrayLiteralExpression(pattern)
      ? `Js.List(${value}, ${pattern.elements.some(item => item.dotDotDotToken || ts.isSpreadElement(item)) ? -1 : pattern.elements.length})` : value;
    const literal = value => `(object?)${text(value)}`;
    const key = (node, scope) => ts.isComputedPropertyName(node) ? expression(node.expression, scope)
      : literal(ts.isNumericLiteral(node) ? String(Number(node.text)) : node.text);
    const hasSpread = list => list.some(ts.isSpreadElement);
    const list = (nodes, scope) => !nodes.length ? "Js.None" : hasSpread(nodes)
      ? `Js.Args(new object?[] { ${nodes.map(item => ts.isSpreadElement(item) ? `Js.Spread(${expression(item.expression, scope)})` : expression(item, scope)).join(", ")} })`
      : `new object?[] { ${nodes.map(item => expression(item, scope)).join(", ")} }`;

    const binary = new Map([[K.PlusToken, "Add"], [K.MinusToken, "Sub"], [K.AsteriskToken, "Mul"], [K.SlashToken, "Div"], [K.PercentToken, "Mod"], [K.AsteriskAsteriskToken, "Pow"],
      [K.LessThanToken, "Lt"], [K.GreaterThanToken, "Gt"], [K.LessThanEqualsToken, "Le"], [K.GreaterThanEqualsToken, "Ge"], [K.EqualsEqualsEqualsToken, "Same"], [K.ExclamationEqualsEqualsToken, "NotSame"],
      [K.EqualsEqualsToken, "Equal"], [K.ExclamationEqualsToken, "NotEqual"], [K.AmpersandToken, "BitAnd"], [K.BarToken, "BitOr"], [K.CaretToken, "BitXor"], [K.LessThanLessThanToken, "Shl"],
      [K.GreaterThanGreaterThanToken, "Shr"], [K.GreaterThanGreaterThanGreaterThanToken, "UShr"], [K.InKeyword, "In"], [K.InstanceOfKeyword, "InstanceOf"]]);
    const compound = new Map([[K.AsteriskAsteriskEqualsToken, "Pow"], [K.PlusEqualsToken, "Add"], [K.MinusEqualsToken, "Sub"], [K.AsteriskEqualsToken, "Mul"], [K.SlashEqualsToken, "Div"], [K.PercentEqualsToken, "Mod"], [K.BarEqualsToken, "BitOr"], [K.AmpersandEqualsToken, "BitAnd"],
      [K.CaretEqualsToken, "BitXor"], [K.LessThanLessThanEqualsToken, "Shl"], [K.GreaterThanGreaterThanEqualsToken, "Shr"], [K.GreaterThanGreaterThanGreaterThanEqualsToken, "UShr"]]);

    function assign(target, change, scope, when = (read, write) => write) {
      const node = ts.skipParentheses(target);
      if (ts.isIdentifier(node)) {
        const own = scope.get(node.text), id = reference(node, scope), mark = own && scope.mark(node.text);
        const isFixed = own ? mark?.isConst : module.imports.has(node.text) || module.declarations.get(node.text)?.isConst;
        if (mark?.isIgnored) return when(id, change(id));
        if (isFixed) return when(id, id === own || !own ? `Js.Constant(${change(id)})` : `Js.Seq(${change(id)}, ${id}, Js.Constant(null))`);
        if (!own || id === own) return when(id, `(${id} = ${change(id)})`);
        const saved = temp();
        return when(id, `Js.Seq(${saved} = ${change(id)}, ${id}, ${own} = ${saved})`);
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const [owner, name] = [temp(), temp()];
        if (node.expression.kind === K.SuperKeyword && scope.get("super")) {
          const from = `${scope.get("super")}, ${name}, ${scope.get("this")}`;
          const before = `Js.SuperGet(${from})`;
          return `Js.Seq(${name} = ${member(node, scope)}, ${when(before, `Js.SuperSet(${from}, ${change(before)})`)})`;
        }
        const before = `Js.Get(${owner}, ${name})`;
        return `Js.Seq(${owner} = ${owned(node, expression(node.expression, scope))}, ${name} = ${member(node, scope)}, ${when(before, `Js.Set(${owner}, ${name}, ${change(before)})`)})`;
      }
      const saved = temp();
      return `Js.Seq(${saved} = ${change()}, ${[...unpack(node, saved, scope), saved].join(", ")})`;
    }

    function unpack(pattern, source, scope) {
      const put = (target, value) => {
        const isDefaulted = ts.isBinaryExpression(target) && target.operatorToken.kind === K.EqualsToken;
        if (!isDefaulted) return assign(target, () => value, scope);
        const saved = temp();
        return assign(target.left, () => `(Js.Undefined == (${saved} = ${value}) ? ${expression(target.right, scope)} : ${saved})`, scope);
      };
      if (ts.isArrayLiteralExpression(pattern)) {
        const items = temp();
        return [`${items} = ${listed(source, pattern)}`, ...pattern.elements.flatMap((item, index) => ts.isOmittedExpression(item) ? []
          : [ts.isSpreadElement(item) ? put(item.expression, `Js.Rest(${items}, ${index})`) : put(item, `Js.Get(${items}, (object?)${index}d)`)])];
      }
      if (!ts.isObjectLiteralExpression(pattern)) return [issue(pattern, `${K[pattern.kind]} cannot be assigned.`)];
      const used = [];
      return pattern.properties.map(item => {
        if (ts.isSpreadAssignment(item)) return put(item.expression, `Js.Omit(${source}, new object?[] { ${used.join(", ")} })`);
        const field = key(item.name, scope);
        used.push(field);
        if (ts.isPropertyAssignment(item)) return put(item.initializer, `Js.Get(${source}, ${field})`);
        const saved = temp();
        return assign(item.name, () => item.objectAssignmentInitializer ? `(Js.Undefined == (${saved} = Js.Get(${source}, ${field})) ? ${expression(item.objectAssignmentInitializer, scope)} : ${saved})` : `Js.Get(${source}, ${field})`, scope);
      });
    }

    const member = (node, scope) => ts.isElementAccessExpression(node) ? expression(node.argumentExpression, scope)
      : literal(ts.isPrivateIdentifier(node.name) ? scope.get(node.name.text) : node.name.text);
    const owned = (node, value) => ts.isPropertyAccessExpression(node) && ts.isPrivateIdentifier(node.name) ? `Js.Own(${value})` : value;

    function parent(base, [first, second], scope) {
      const [home, start, self] = [scope.get("super"), scope.get("super()"), scope.get("this")];
      if (ts.isCallExpression(first)) return start ? [start(list(first.arguments, scope)), 1] : [issue(base, "This 'super' call cannot be translated."), 1];
      if (!home || second?.questionDotToken) return [issue(base, "This use of 'super' cannot be translated."), 1];
      return second && ts.isCallExpression(second) ? [`Js.SuperCall(${home}, ${member(first, scope)}, ${self}, ${list(second.arguments, scope)})`, 2]
        : [`Js.SuperGet(${home}, ${member(first, scope)}, ${self})`, 1];
    }

    function chain(node, scope) {
      const steps = [];
      let base = node;
      while (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base) || ts.isCallExpression(base) || ts.isNonNullExpression(base)) {
        if (!ts.isNonNullExpression(base)) steps.unshift(base);
        base = base.expression;
      }
      const [start, from] = base.kind === K.SuperKeyword ? parent(base, steps, scope) : [expression(base, scope), 0];
      const run = (index, current) => {
        if (index === steps.length) return current;
        const step = steps[index];
        if (step.questionDotToken) {
          const saved = temp();
          return `(Js.Nullish(${saved} = ${current}) ? Js.Undefined : ${apply(index, saved)})`;
        }
        return apply(index, current);
      };
      const apply = (index, current) => {
        const step = steps[index];
        const next = steps[index + 1];
        if (ts.isCallExpression(step)) return run(index + 1, `Js.Call(${current}, ${list(step.arguments, scope)})`);
        const field = member(step, scope);
        current = owned(step, current);
        if (next && ts.isCallExpression(next)) {
          if (!next.questionDotToken) return run(index + 2, `Js.Invoke(${current}, ${field}, ${list(next.arguments, scope)})`);
          const [owner, name] = [temp(), temp()];
          return `(Js.Nullish(Js.Seq(${owner} = ${current}, ${name} = ${field}, Js.Get(${owner}, ${name}))) ? Js.Undefined : ${run(index + 2, `Js.Invoke(${owner}, ${name}, ${list(next.arguments, scope)})`)})`;
        }
        return run(index + 1, `Js.Get(${current}, ${field})`);
      };
      return run(from, start);
    }

    function expression(input, scope) {
      const node = ts.skipPartiallyEmittedExpressions(input);
      const visit = child => expression(child, scope);
      if (ts.isParenthesizedExpression(node)) return visit(node.expression);
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return literal(node.text);
      if (ts.isNumericLiteral(node)) return Number.isFinite(Number(node.text)) ? `(object?)${Number(node.text)}d` : "(object?)double.PositiveInfinity";
      if (ts.isBigIntLiteral(node)) return `Js.Big(${text(String(BigInt(node.text.slice(0, -1))))})`;
      if (node.kind === K.ThisKeyword) return scope.get("this") ?? "Js.Undefined";
      if (ts.isYieldExpression(node)) {
        const value = node.expression ? visit(node.expression) : "Js.Undefined";
        return `(await ${task.generator}.${node.asteriskToken ? "All" : "Yield"}(${task.result && !node.asteriskToken ? `await Js.Await(${value})` : value}))`;
      }
      if (ts.isMetaProperty(node) && scope.get("new.target")) return scope.get("new.target");
      if (ts.isClassExpression(node)) return classOf(node, scope, node.name?.text ?? "");
      if (ts.isAwaitExpression(node)) return task ? `(await Js.Await(${visit(node.expression)}))` : issue(node, "Top-level await cannot be translated.");
      if (node.kind === K.TrueKeyword) return "Js.T";
      if (node.kind === K.FalseKeyword) return "Js.F";
      if (node.kind === K.NullKeyword) return "Js.Null";
      if (ts.isOmittedExpression(node)) return "Js.Undefined";
      if (ts.isIdentifier(node)) return node.text === "arguments" && !scope.get("arguments") ? "Js.Arr(a)" : reference(node, scope);
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) return chain(node, scope);
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return lambda(node, scope, node.name?.text ?? "");
      if (ts.isTaggedTemplateExpression(node)) {
        const { tag, template } = node;
        const parts = ts.isTemplateExpression(template) ? [template.head, ...template.templateSpans.map(item => item.literal)] : [template];
        const values = [`Js.Strings(${text(`${entry.id}:${node.pos}`)}, ${list(parts.map(item => ts.factory.createStringLiteral(item.text)), scope)}, ${list(parts.map(item => ts.factory.createStringLiteral(item.rawText)), scope)})`,
          ...(template.templateSpans ?? []).map(item => visit(item.expression))];
        const args = `new object?[] { ${values.join(", ")} }`;
        return ts.isPropertyAccessExpression(tag) || ts.isElementAccessExpression(tag) ? `Js.Invoke(${visit(tag.expression)}, ${member(tag, scope)}, ${args})` : `Js.Call(${visit(tag)}, ${args})`;
      }
      if (ts.isTemplateExpression(node)) {
        return `Js.Text(new object?[] { ${[literal(node.head.text), ...node.templateSpans.flatMap(item => [visit(item.expression), literal(item.literal.text)])].join(", ")} })`;
      }
      if (ts.isConditionalExpression(node) && fixed(node.condition) !== undefined) return visit(fixed(node.condition) ? node.whenTrue : node.whenFalse);
      if (ts.isConditionalExpression(node)) return `(Js.True(${visit(node.condition)}) ? ${visit(node.whenTrue)} : ${visit(node.whenFalse)})`;
      if (ts.isArrayLiteralExpression(node)) return `Js.Arr(${list(node.elements, scope)})`;
      if (ts.isObjectLiteralExpression(node)) {
        return "Js.Obj()" + node.properties.map(item => {
          if (ts.isSpreadAssignment(item)) return `.S(${visit(item.expression)})`;
          if (ts.isShorthandPropertyAssignment(item)) return `.P(${literal(item.name.text)}, ${reference(item.name, scope)})`;
          if (ts.isPropertyAssignment(item) && !ts.isComputedPropertyName(item.name) && item.name.text === "__proto__") return `.Above(${visit(item.initializer)})`;
          if (ts.isPropertyAssignment(item)) return `.P(${key(item.name, scope)}, ${ts.isArrowFunction(item.initializer) || ts.isFunctionExpression(item.initializer) ? lambda(item.initializer, scope, item.name.text ?? "") : visit(item.initializer)})`;
          const inner = new Scope(scope);
          inner.names.set("super", "");
          return `.${ts.isMethodDeclaration(item) ? "P" : ts.isGetAccessorDeclaration(item) ? "Getter" : "Setter"}(${key(item.name, scope)}, ${lambda(item, inner, item.name.text ?? "")})`;
        }).join("");
      }
      if (ts.isPrefixUnaryExpression(node)) {
        if (node.operator === K.PlusPlusToken || node.operator === K.MinusMinusToken) {
          return assign(node.operand, value => `Js.${node.operator === K.PlusPlusToken ? "Inc" : "Dec"}(${value})`, scope);
        }
        const value = visit(node.operand);
        return `Js.${{ [K.ExclamationToken]: "Not", [K.MinusToken]: "Neg", [K.PlusToken]: "Num", [K.TildeToken]: "BitNot" }[node.operator]}(${value})`;
      }
      if (ts.isPostfixUnaryExpression(node)) {
        const before = temp();
        return `Js.Seq(${assign(node.operand, value => `Js.${node.operator === K.PlusPlusToken ? "Inc" : "Dec"}(${before} = Js.Numeric(${value}))`, scope)}, ${before})`;
      }
      if (ts.isTypeOfExpression(node)) {
        const name = ts.isIdentifier(node.expression) ? node.expression.text : null;
        if (name && !scope.get(name) && !local(module, name) && !isGlobal(name)) return `(object?)"undefined"`;
        return isGlobal(name) && !scope.get(name) && !local(module, name) ? `Js.TypeOfGlobal(${text(name)})` : `Js.TypeOf(${visit(node.expression)})`;
      }
      if (ts.isVoidExpression(node)) return `Js.Seq(${visit(node.expression)}, Js.Undefined)`;
      if (ts.isDeleteExpression(node)) {
        const target = node.expression;
        if (ts.isPropertyAccessExpression(target)) return `Js.Delete(${visit(target.expression)}, ${literal(target.name.text)})`;
        if (ts.isElementAccessExpression(target)) return `Js.Delete(${visit(target.expression)}, ${visit(target.argumentExpression)})`;
      }
      if (ts.isRegularExpressionLiteral(node)) {
        const [, pattern, flags] = node.text.match(/^\/(.*)\/(\w*)$/s);
        return `Js.Regex(${text(/[uv]/.test(flags) ? withRanges(pattern) : pattern)}, ${text(flags)})`;
      }
      if (ts.isNewExpression(node)) {
        const owner = ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && !scope.get(node.expression.expression.text) ? node.expression.expression.text : null;
        const type = owner === "window" || owner === "globalThis" ? node.expression.name.text : node.expression.getText(module.source);
        if (owner === "window" || /^Intl\.\w+$/.test(type) || constructible.has(type) && !scope.get(type) && !local(module, type)) return `Js.New(${text(type)}, ${list(node.arguments ?? [], scope)})`;
        if (!isForeign(node.expression, scope)) return `Js.Create(${visit(node.expression)}, ${list(node.arguments ?? [], scope)})`;
      }
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind;
        if (ts.isPrivateIdentifier(node.left)) return `Js.In(${literal(scope.get(node.left.text))}, Js.Own(${visit(node.right)}))`;
        if (operator === K.CommaToken) return `Js.Seq(${visit(node.left)}, ${visit(node.right)})`;
        if (operator === K.EqualsToken) return assign(node.left, () => visit(node.right), scope);
        if (compound.has(operator)) return assign(node.left, value => `Js.${compound.get(operator)}(${value}, ${visit(node.right)})`, scope);
        const logic = { [K.AmpersandAmpersandToken]: "and", [K.BarBarToken]: "or", [K.QuestionQuestionToken]: "nullish",
          [K.AmpersandAmpersandEqualsToken]: "and", [K.BarBarEqualsToken]: "or", [K.QuestionQuestionEqualsToken]: "nullish" }[operator];
        if (logic === "and" && fixed(node.left) === false || logic === "or" && fixed(node.left)) return visit(node.left);
        if (logic) {
          const saved = temp();
          const choose = (left, right) => logic === "and" ? `(Js.True(${saved} = ${left}) ? ${right} : ${saved})` : logic === "or" ? `(Js.True(${saved} = ${left}) ? ${saved} : ${right})`
            : `(Js.Nullish(${saved} = ${left}) ? ${right} : ${saved})`;
          return ts.isAssignmentOperator(operator) ? assign(node.left, () => visit(node.right), scope, choose) : choose(visit(node.left), visit(node.right));
        }
        if (binary.has(operator)) return `Js.${binary.get(operator)}(${visit(node.left)}, ${visit(node.right)})`;
      }
      return issue(node, `${K[node.kind]} cannot be translated.`);
    }

    function lambda(node, scope, name) {
      const inner = new Scope(scope);
      const isAsync = node.modifiers?.some(item => item.kind === K.AsyncKeyword);
      const run = node.asteriskToken ? { generator: `g${++counter}`, ...isAsync && { result: `r${++counter}` } } : isAsync ? { promise: `p${++counter}`, result: `r${++counter}` } : null;
      const self = !ts.isArrowFunction(node) && usesThis(node) ? inner.add("this") : null;
      const own = node.name && ts.isFunctionExpression(node) && mentions(node.body, node.name.text) ? `own${++counter}` : null;
      const code = region(() => {
        task = run;
        if (!own) return content(node, inner);
        const named = inner.add(node.name.text);
        inner.marks.set(node.name.text, { isConst: true, isIgnored: !isStrictCode });
        return [`object? ${named} = ${own}[0];`, ...content(node, new Scope(inner))];
      });
      const end = node.parameters.findIndex(item => item.initializer || item.dotDotDotToken), size = end < 0 ? node.parameters.length : end;
      const isPreventing = always(node, "preventDefault"), isStopping = always(node, "stopPropagation");
      const created = `Js.Fn(${text(name)}, ${isPreventing || isStopping || self ? `${isPreventing}, ${isStopping}, ` : ""}${self ? `(${self}, a)` : "a"} => { ${!run ? code
        : run.generator && isAsync ? `return Js.AsyncGenerator(async ${run.generator} => { object? ${run.result} = Js.Undefined; try { ${code} } catch (System.Exception e) { ${run.generator}.Fail(e); } finally { ${run.generator}.Finish(${run.result}); } });`
        : run.generator ? `return Js.Generator(async ${run.generator} => { ${code} });`
        : `return Js.Async(async ${run.promise} => { object? ${run.result} = Js.Undefined; try { ${code} } catch (System.Exception e) { ${run.promise}.Reject(Js.Caught(e)); } finally { ${run.promise}.Resolve(${run.result}); } });`} }${size > 0 ? `, ${size}` : ""})`;
      return own ? `Js.Self(${own} => ${created})` : created;
    }

    function content(node, inner) {
      const lines = [];
      if (!ts.isArrowFunction(node)) inner.names.set("arguments", "Js.Arr(a)");
      lines.push(...hold(node.parameters, node, inner));
      node.parameters.forEach((item, index) => {
        const value = item.dotDotDotToken ? `Js.Rest(a, ${index})` : `Js.Arg(a, ${index})`;
        lines.push(...bind(item.name, value, item.initializer, inner, true));
      });
      if (ts.isBlock(node.body)) {
        for (const id of hoisted(node.body)) if (!inner.names.has(id)) lines.push(`object? ${inner.add(id)} = Js.Undefined;`);
        lines.push(...block(node.body.statements, inner), leave("Js.Undefined"));
      } else lines.push(leave(expression(node.body, inner)));
      return lines;
    }

    const has = (node, kind) => Boolean(node.modifiers?.some(item => item.kind === kind));

    function isForeign(node, scope) {
      const base = ts.skipParentheses(node);
      return ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base) ? isForeign(base.expression, scope)
        : ts.isIdentifier(base) && !scope.get(base.text) && !local(module, base.text) && globals.has(base.text) && !native.has(base.text);
    }

    function classOf(node, scope, name) {
      const heritage = node.heritageClauses?.[0]?.types[0].expression;
      const root = heritage && (ts.isPropertyAccessExpression(heritage) ? heritage.expression : heritage);
      if (root && ts.isIdentifier(root) && !scope.get(root.text) && !local(module, root.text) && (globals.has(root.text) || constructible.has(root.text)) && !native.has(root.text)) return issue(node, `Class '${root.text}' of the browser cannot be extended.`);
      const strange = node.members.find(item => has(item, K.AccessorKeyword) || item.modifiers?.some(ts.isDecorator)) ?? (node.modifiers?.some(ts.isDecorator) ? node : null);
      if (strange) return issue(strange, "Decorators cannot be translated.");
      const base = heritage ? expression(heritage, scope) : "null";
      const own = `own${++counter}`;
      const code = region(() => {
        const inner = new Scope(scope);
        const lines = node.name ? [`object? ${inner.add(node.name.text)} = ${own};`] : [];
        if (node.name) inner.marks.set(node.name.text, { isConst: true });
        for (const { name: item } of node.members) if (item && ts.isPrivateIdentifier(item)) inner.names.set(item.text, `${item.text}@${entry.id}_${++counter}`);
        const within = isStatic => { const next = new Scope(inner); next.names.set("super", isStatic ? own : `${own}.Prototype`); if (isStatic) next.names.set("this", own); return next; };
        const named = item => ts.isPrivateIdentifier(item.name) ? literal(inner.get(item.name.text)) : key(item.name, inner);
        const init = `i${++counter}`, each = [], last = [], starts = [];
        const field = (item, name) => (owner, next) => {
          const value = !item.initializer ? "Js.Undefined" : ts.isArrowFunction(item.initializer) || ts.isFunctionExpression(item.initializer) ? lambda(item.initializer, next, item.name.text ?? "") : expression(item.initializer, next);
          return `_ = ${ts.isPrivateIdentifier(item.name) ? `Js.Own(${owner})` : `((JsObject)${owner}!)`}.P(${name}, ${value});`;
        };
        for (const item of node.members) {
          const isStatic = has(item, K.StaticKeyword);
          if (ts.isMethodDeclaration(item) || ts.isAccessor(item)) {
            const call = `.${ts.isMethodDeclaration(item) ? "P" : ts.isGetAccessorDeclaration(item) ? "Getter" : "Setter"}(${named(item)}, ${lambda(item, within(isStatic), item.name.text ?? "")})`;
            if (!ts.isPrivateIdentifier(item.name)) lines.push(`_ = ${own}${isStatic ? "" : ".Prototype"}${call};`);
            else if (isStatic) lines.push(`_ = Js.Own(${own})${call};`);
            else starts.push(owner => `_ = Js.Own(${owner})${call};`);
          } else if (ts.isPropertyDeclaration(item)) {
            let name = named(item);
            if (ts.isComputedPropertyName(item.name)) { const saved = `k${++counter}`; lines.push(`object? ${saved} = ${name};`); name = saved; }
            if (isStatic) last.push(() => field(item, name)(own, within(true)));
            else each.push(field(item, name));
          } else if (ts.isClassStaticBlockDeclaration(item)) {
            last.push(() => { const next = within(true); return `{ ${[...[...hoisted(item.body)].map(id => `object? ${next.add(id)} = Js.Undefined;`), ...block(item.body.statements, next)].join("\n")} }`; });
          }
        }
        const prepare = within(false), current = prepare.add("this");
        lines.push(`System.Func<object?, object?> ${init} = ${current} => { ${region(() => [...starts.map(item => item(current)), ...each.map(item => item(current, prepare)), `return ${current};`])} };`);
        const next = within(false), self = next.add("this"), target = `n${++counter}`;
        const start = args => `${init}(${self} = Js.Super(${own}, ${args}, ${target}))`;
        next.names.set("new.target", target);
        if (heritage) next.names.set("super()", start);
        const constructor = node.members.find(item => ts.isConstructorDeclaration(item) && item.body);
        lines.push(`${own}.Builder = (a, ${target}) => { ${region(() => {
          maker = self;
          const begin = heritage ? [`object? ${self} = Js.Undefined;`] : [`object? ${self} = Js.Instance(${target});`, `_ = ${init}(${self});`];
          return constructor ? [...begin, ...content(constructor, next)] : [...begin, ...heritage ? [`_ = ${start("a")};`] : [], `return ${self};`];
        })} };`);
        return [...lines, ...last.map(item => item())];
      });
      return `Js.Class(${text(name)}, ${base}, ${Boolean(heritage)}, ${own} => { ${code} })`;
    }

    const leave = value => exit ? (exit.isUsed = true, `{ ${exit.value} = ${value}; ${exit.flag} = true; goto ${exit.label}; }`) : maker ? `return Js.Result(${value}, ${maker});` : task?.result ? `{ ${task.result} = ${task.generator && value !== "Js.Undefined" ? `await Js.Await(${value})` : value}; return; }` : `return ${value};`;

    function mentions(node, name) {
      return ts.isIdentifier(node) && node.text === name || ts.forEachChild(node, item => mentions(item, name) || undefined) === true;
    }

    function usesThis(node) {
      const visit = item => item.kind === K.ThisKeyword || item.kind === K.SuperKeyword || !(ts.isFunctionLike(item) && !ts.isArrowFunction(item)) && ts.forEachChild(item, visit) === true;
      return [...node.parameters, node.body].some(visit);
    }

    function always(node, method) {
      const event = node.parameters[0]?.name;
      if (!event || !ts.isIdentifier(event)) return false;
      const isOwn = (item, field) => ts.isPropertyAccessExpression(item) && ts.isIdentifier(item.expression) && item.expression.text === event.text && item.name.text === field;
      const calls = item => ts.isCallExpression(item) && isOwn(item.expression, method);
      const leaves = item => ts.isReturnStatement(item) || ts.isThrowStatement(item) || !ts.isFunctionLike(item) && ts.forEachChild(item, leaves) === true;
      if (!ts.isBlock(node.body)) return calls(node.body);
      for (const item of node.body.statements) {
        const [only] = ts.isIfStatement(item) && isOwn(item.expression, "cancelable") ? ts.isBlock(item.thenStatement) ? item.thenStatement.statements : [item.thenStatement] : [item];
        if (only && ts.isExpressionStatement(only) && calls(only.expression)) return true;
        if (leaves(item)) return false;
      }
      return false;
    }

    function hoisted(body) {
      const names = [];
      const collect = name => ts.isIdentifier(name) ? names.push(name.text) : name.elements.forEach(item => !ts.isOmittedExpression(item) && collect(item.name));
      const visit = node => {
        if (ts.isFunctionLike(node)) return;
        if (ts.isVariableDeclarationList(node) && !(node.flags & ts.NodeFlags.BlockScoped)) node.declarations.forEach(item => collect(item.name));
        ts.forEachChild(node, visit);
      };
      visit(body);
      return new Set(names);
    }

    // Parameters and the variables of a loop head that a default value or an initializer can read too early start unset.
    function hold(items, holder, scope, isConst = false) {
      const ends = new Map(), early = new Set();
      const collect = item => ts.isOmittedExpression(item) ? undefined : ts.isIdentifier(item.name) ? ends.set(item.name.text, item.end) : item.name.elements.forEach(collect);
      const visit = node => { if (ts.isIdentifier(node) && node.pos < ends.get(node.text)) early.add(node.text); ts.forEachChild(node, visit); };
      const scan = item => {
        if (ts.isOmittedExpression(item)) return;
        if (item.initializer) visit(item.initializer);
        if (item.propertyName && ts.isComputedPropertyName(item.propertyName)) visit(item.propertyName);
        if (!ts.isIdentifier(item.name)) item.name.elements.forEach(scan);
      };
      items.forEach(collect);
      items.forEach(scan);
      return [...early].map(name => {
        const id = scope.add(name);
        scope.marks.set(name, { block: holder, end: ends.get(name), isConst, isHeld: true });
        return `object? ${id} = Js.Unset;`;
      });
    }

    function bind(name, value, initializer, scope, isDeclared, isConst = false) {
      const saved = temp();
      const full = initializer ? `(Js.Undefined == (${saved} = ${value}) ? ${expression(initializer, scope)} : ${saved})` : value;
      if (ts.isIdentifier(name)) {
        const known = isDeclared ? scope.marks.get(name.text)?.isHeld && scope.names.get(name.text) : scope.get(name.text);
        if (known) return [`${known} = ${full};`];
        const lines = [`object? ${scope.add(name.text)} = ${full};`];
        if (isConst) scope.marks.set(name.text, { isConst });
        return lines;
      }
      const source = temp();
      const lines = [`${source} = ${listed(full, name)};`];
      const used = [];
      name.elements.forEach((item, index) => {
        if (ts.isOmittedExpression(item)) return;
        if (ts.isArrayBindingPattern(name)) {
          lines.push(...bind(item.name, item.dotDotDotToken ? `Js.Rest(${source}, ${index})` : `Js.Get(${source}, (object?)${index}d)`, item.initializer, scope, isDeclared, isConst));
        } else if (item.dotDotDotToken) lines.push(...bind(item.name, `Js.Omit(${source}, new object?[] { ${used.join(", ")} })`, null, scope, isDeclared, isConst));
        else {
          const field = item.propertyName ? key(item.propertyName, scope) : literal(item.name.text);
          used.push(field);
          lines.push(...bind(item.name, `Js.Get(${source}, ${field})`, item.initializer, scope, isDeclared, isConst));
        }
      });
      return lines;
    }

    function open(statements, scope, holder, isAlways = false) {
      const lines = [], marks = [];
      const collect = (name, end, isConst) => {
        if (!ts.isIdentifier(name)) { name.elements.forEach(item => !ts.isOmittedExpression(item) && collect(item.name, end, isConst)); return; }
        const id = scope.add(name.text);
        if (end) { const mark = { block: holder, end, isConst, isAlways, line: lines.length, id }; scope.marks.set(name.text, mark); marks.push(mark); }
        lines.push(`object? ${id} = Js.Undefined;`);
      };
      for (const node of statements) {
        if (ts.isVariableStatement(node) && node.declarationList.flags & ts.NodeFlags.BlockScoped) node.declarationList.declarations.forEach(item => collect(item.name, item.end, isConstant(node.declarationList)));
        if (ts.isFunctionDeclaration(node)) collect(node.name);
        if (ts.isClassDeclaration(node)) collect(node.name, node.end, false);
      }
      for (const node of statements) if (ts.isFunctionDeclaration(node)) lines.push(`${scope.get(node.name.text)} = ${lambda(node, scope, node.name.text)};`);
      return { lines, close: () => { for (const mark of marks) if (mark.isEarly) lines[mark.line] = `object? ${mark.id} = Js.Unset;`; return lines; } };
    }

    function block(statements, scope) {
      const { close } = open(statements, scope, statements[0]?.parent);
      const lines = statements.flatMap(node => statement(node, scope));
      return [...close(), ...lines];
    }

    const nested = (node, scope) => `{ ${(ts.isBlock(node) ? block(node.statements, new Scope(scope)) : statement(node, new Scope(scope))).join("\n")} }`;
    const declarations = (node, scope, isDeclared = false) => node.declarations.flatMap(item =>
      item.initializer || isDeclared || node.flags & ts.NodeFlags.BlockScoped ? bind(item.name, item.initializer ? expression(item.initializer, scope) : "Js.Undefined", null, scope, isDeclared, isConstant(node)) : []);

    function statement(node, scope) {
      if (ts.isFunctionDeclaration(node) || ts.isEmptyStatement(node)) return [];
      if (ts.isClassDeclaration(node)) return [`${scope.get(node.name.text)} = ${classOf(node, scope, node.name.text)};`];
      if (ts.isVariableStatement(node)) return declarations(node.declarationList, scope);
      if (ts.isExpressionStatement(node)) return [`_ = ${expression(node.expression, scope)};`];
      if (ts.isReturnStatement(node)) return [leave(node.expression ? expression(node.expression, scope) : "Js.Undefined")];
      if (ts.isBlock(node)) return [nested(node, scope)];
      if (ts.isIfStatement(node)) {
        const verdict = fixed(node.expression), kept = verdict ? node.thenStatement : node.elseStatement;
        if (verdict !== undefined) return kept ? [nested(kept, scope)] : [];
        return [`if (Js.True(${expression(node.expression, scope)})) ${nested(node.thenStatement, scope)}${node.elseStatement ? ` else ${nested(node.elseStatement, scope)}` : ""}`];
      }
      if (ts.isThrowStatement(node)) return [`throw Js.Thrown(${expression(node.expression, scope)});`];
      if (ts.isLabeledStatement(node)) {
        const own = { name: node.label.text, loop: node.statement, end: `l${++counter}`, next: `l${++counter}` };
        labels.push(own);
        const lines = statement(node.statement, scope);
        labels.pop();
        return own.isLeft ? [...lines, `${own.end}: ;`] : lines;
      }
      if ((ts.isBreakStatement(node) || ts.isContinueStatement(node)) && node.label) {
        const own = labels.findLast(item => item.name === node.label.text);
        own[ts.isBreakStatement(node) ? "isLeft" : "isRepeated"] = true;
        return [`goto ${ts.isBreakStatement(node) ? own.end : own.next};`];
      }
      if (ts.isBreakStatement(node) && !node.label) return ["break;"];
      if (ts.isContinueStatement(node) && !node.label) return [again ? (again.isUsed = true, `goto ${again.label};`) : "continue;"];
      if (ts.isWhileStatement(node)) return [`while (Js.True(${expression(node.expression, scope)})) ${cycle(node, scope)}`];
      if (ts.isDoStatement(node)) return [`do ${cycle(node, scope)} while (Js.True(${expression(node.expression, scope)}));`];
      if (ts.isForStatement(node)) {
        const inner = new Scope(scope);
        const isList = node.initializer && ts.isVariableDeclarationList(node.initializer);
        const isBlockScoped = isList && Boolean(node.initializer.flags & ts.NodeFlags.BlockScoped);
        const start = !node.initializer ? [] : isList ? [...isBlockScoped ? hold(node.initializer.declarations, node, inner, isConstant(node.initializer)) : [], ...declarations(node.initializer, inner, isBlockScoped)] : [`_ = ${expression(node.initializer, inner)};`];
        const names = isList ? node.initializer.declarations.flatMap(boundNames) : [];
        if (isBlockScoped && hasCapture(node, names)) {
          // Each turn has its own variables, copied from the turn before, so a function keeps the ones of its turn.
          const each = new Scope(inner), isLater = `b${++counter}`;
          const kept = names.map(item => ({ item, from: inner.get(item), last: `c${++counter}` }));
          for (const { item } of kept) { each.add(item); if (inner.marks.has(item)) each.marks.set(item, inner.marks.get(item)); }
          const step = node.incrementor ? `if (${isLater}) { _ = ${expression(node.incrementor, each)}; }` : "";
          const check = node.condition ? `if (!Js.True(${expression(node.condition, each)})) break;` : "";
          return [`{ ${start.join("\n")} bool ${isLater} = false; ${kept.map(({ from, last }) => `object? ${last} = ${from};`).join(" ")} while (true) { ${kept.map(({ item, last }) => `object? ${each.get(item)} = ${last};`).join(" ")} ${step} ${isLater} = true; ${check} ${cycle(node, each, true)} ${kept.map(({ item, last }) => `${last} = ${each.get(item)};`).join(" ")} } }`];
        }
        return [`{ ${start.join("\n")} for (; ${node.condition ? `Js.True(${expression(node.condition, inner)})` : "true"}; ${node.incrementor ? `_ = ${expression(node.incrementor, inner)}` : ""}) ${cycle(node, inner)} }`];
      }
      if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
        const inner = new Scope(scope);
        const item = `i${++counter}`;
        const target = node.initializer;
        const isOwn = ts.isVariableDeclarationList(target) && Boolean(target.flags & ts.NodeFlags.BlockScoped);
        const head = new Scope(scope), unset = [];
        for (const name of isOwn ? boundNames(target.declarations[0]).filter(name => mentions(node.expression, name)) : []) {
          unset.push(`object? ${head.add(name)} = Js.Unset;`);
          head.marks.set(name, { block: node, isAlways: true });
        }
        const whole = lines => unset.length ? `{ ${unset.join(" ")} ${lines} }` : lines;
        const lines = ts.isVariableDeclarationList(target) ? [...isOwn ? hold(target.declarations, node, inner, isConstant(target)) : [], ...bind(target.declarations[0].name, item, null, inner, isOwn, isConstant(target))] : [`_ = ${assign(target, () => item, inner)};`];
        if (node.awaitModifier) {
          if (!task) return [`_ = ${issue(node, "Top-level await cannot be translated.")};`];
          const [source, open, step] = [`i${++counter}`, `i${++counter}`, `i${++counter}`];
          return [whole(`{ object? ${source} = Js.AsyncIterator(${expression(node.expression, head)}); bool ${open} = false; try { while (true) { ${open} = false; object? ${step} = await Js.Await(Js.Invoke(${source}, "next", Js.None)); if (Js.True(Js.Get(${step}, "done"))) break; object? ${item} = Js.Get(${step}, "value"); ${open} = true; ${lines.join("\n")} ${cycle(node, inner)} } } finally { if (${open}) _ = await Js.Close(${source}); } }`)];
        }
        return [whole(`foreach (var ${item} in Js.${ts.isForOfStatement(node) ? "Each" : "Keys"}(${expression(node.expression, head)})) { ${lines.join("\n")} ${cycle(node, inner)} }`)];
      }
      if (ts.isSwitchStatement(node)) {
        const [value, inner] = [temp(), new Scope(scope)];
        const { clauses } = node.caseBlock;
        const all = clauses.flatMap(item => [...item.statements]);
        const { close } = open(all, inner, node.caseBlock, true);
        const fallback = clauses.findIndex(ts.isDefaultClause);
        const pick = clauses.reduceRight((rest, item, index) => ts.isDefaultClause(item) ? rest : `Js.IsSame(${value}, ${expression(item.expression, inner)}) ? ${index} : ${rest}`, String(fallback));
        const cases = clauses.map((item, index) => `case ${index}: { ${item.statements.flatMap(child => statement(child, inner)).join("\n")} } ${index + 1 < clauses.length ? `goto case ${index + 1};` : "break;"}`).join("\n");
        return [`{ ${value} = ${expression(node.expression, scope)}; ${close().join("\n")} switch (${pick}) { ${cases} } }`];
      }
      if (ts.isTryStatement(node)) {
        const inner = new Scope(scope);
        const caught = () => node.catchClause && `catch (System.Exception e${++counter}) when (e${counter} is not System.OperationCanceledException) { ${node.catchClause.variableDeclaration ? bind(node.catchClause.variableDeclaration.name, `Js.Caught(e${counter})`, null, inner, true).join("\n") : ""} ${nested(node.catchClause.block, inner)} }`;
        if (node.finallyBlock && jumps(node.finallyBlock, true)) {
          if (jumps(node.tryBlock, false) || node.catchClause && jumps(node.catchClause.block, false)) return [`_ = ${issue(node, "This jump out of a 'try' with an exit in its 'finally' cannot be translated.")};`];
          const [outer, own, error] = [exit, { value: `x${++counter}`, flag: `b${++counter}`, label: `l${++counter}` }, `f${++counter}`];
          exit = own;
          const guarded = nested(node.tryBlock, scope);
          const handler = caught();
          exit = outer;
          return [`{ object? ${own.value} = null; bool ${own.flag} = false; System.Runtime.ExceptionServices.ExceptionDispatchInfo? ${error} = null; try { ${handler ? `try ${guarded} ${handler}` : guarded} } catch (System.Exception e) { ${error} = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
${own.isUsed ? `${own.label}: ;` : ""} ${nested(node.finallyBlock, scope)} ${error}?.Throw(); ${own.isUsed ? `if (${own.flag}) ${leave(own.value)}` : ""} }`];
        }
        return [`try ${nested(node.tryBlock, scope)} ${caught()  ?? ""} ${node.finallyBlock ? `finally ${nested(node.finallyBlock, scope)}` : ""}`];
      }
      return [`_ = ${issue(node, `${K[node.kind]} cannot be translated.`)};`];
    }

    function cycle(node, scope, isCopied = false) {
      const outer = again, turn = again = isCopied ? { label: `l${++counter}` } : null;
      const body = nested(node.statement, scope);
      again = outer;
      const own = labels.findLast(item => item.loop === node);
      const ends = [own?.isRepeated && own.next, turn?.isUsed && turn.label].filter(Boolean);
      return ends.length ? `{ ${body} ${ends.map(item => `${item}: ;`).join(" ")} }` : body;
    }

    function jumps(block, hasReturn, canBreak = false, canContinue = false) {
      const visit = item => ts.isFunctionLike(item) || ts.isClassLike(item) ? false : ts.isReturnStatement(item) ? hasReturn
        : ts.isBreakStatement(item) ? !canBreak || item.label !== undefined : ts.isContinueStatement(item) ? !canContinue || item.label !== undefined
        : ts.isIterationStatement(item, false) ? jumps(item, hasReturn, true, true) : ts.isSwitchStatement(item) ? jumps(item, hasReturn, true, canContinue) : ts.forEachChild(item, visit) === true;
      return ts.forEachChild(block, visit) === true;
    }

    function hasCapture(loop, names) {
      let isFound = false;
      const visit = (node, isInside) => {
        if (isInside && ts.isIdentifier(node) && names.includes(node.text)) isFound = true;
        ts.forEachChild(node, child => visit(child, isInside || ts.isFunctionLike(node) || ts.isPropertyDeclaration(node)));
      };
      visit(loop, false);
      return isFound;
    }

    function partValue({ whole, steps }) {
      return steps.reduce((source, step) => partOf(source, step), link(request(module, whole)));
    }

    function partOf(source, { element, index }) {
      if (element.dotDotDotToken || element.propertyName && !ts.isIdentifier(element.propertyName) && !ts.isStringLiteral(element.propertyName))
        return issue(element, "This module-level destructuring cannot be translated.");
      const value = `Js.Get(${source}, ${literal(index === null ? (element.propertyName ?? element.name).text : String(index))})`;
      if (!element.initializer) return value;
      const saved = temp();
      return `(Js.Undefined == (${saved} = ${value}) ? ${expression(element.initializer, top)} : ${saved})`;
    }

    const top = new Scope(null);
    const value = declaration.copy ? `Js.Seq(${link(request(module, declaration.copy))}, v${entry.id})` : declaration.part ? partValue(declaration.part)
      : declaration.member ? (declaration.member === "default" ? `Js.Default(${link(request(module, "$common"))})` : `Js.Get(${link(request(module, "$common"))}, ${literal(declaration.member)})`)
      : !declaration.node ? "Js.Undefined" : ts.isFunctionDeclaration(declaration.node) || ts.isArrowFunction(declaration.node) || ts.isFunctionExpression(declaration.node)
        ? lambda(declaration.node, top, entry.name) : ts.isClassLike(declaration.node) ? classOf(declaration.node, top, declaration.node.name?.text ?? entry.name)
          : declaration.pattern ? listed(expression(declaration.node, top), declaration.pattern) : expression(declaration.node, top);
    const attached = declaration.attached.flatMap(item => {
      if (item.read) return [`_ = ${link(request(module, item.read))};`];
      if (item.keep) return [`v${link(request(module, item.keep))} = v${entry.id};`];
      const inner = new Scope(top);
      return [...[...hoisted(item)].map(name => `object? ${inner.add(name)} = Js.Undefined;`), ...statement(item, inner)];
    });
    if (module.declarations.has("$effects") && entry.name !== "$effects") attached.push(`_ = ${link(request(module, "$effects"))};`);
    // A base class may register its own derived classes, so it is created before the derived one starts, as in JavaScript.
    const base = value.match(/^Js\.Class\("[^"]*", ([\w$.]+), true/)?.[1];
    const own = temps.length ? `object? ${temps.map(item => `${item} = null`).join(", ")};` : "";
    const code = [own, `v${entry.id} = ${value};`, ...attached].join("\n        ");
    const body = value.startsWith("Js.Fn(") && !attached.length ? code : `using JsLoading loading = new(JsHost.Current);
        try { ${code} } catch { s${entry.id} = false; throw; }`;
    return `    object? v${entry.id};
    bool s${entry.id};
    public object? ${entry.id}
    {
        get { if (!s${entry.id}) I${entry.id}(); return v${entry.id}; }
        set { _ = ${entry.id}; v${entry.id} = value; }
    }
    void I${entry.id}()
    {
${base ? `        _ = ${base};
        if (s${entry.id}) { return; }
` : ""}        s${entry.id} = true;
        ${body}
    }`;
  }

  return {
    add(file, name, member) {
      let target = find(file, name);
      if (member !== undefined) target = target?.namespace ? find(target.namespace, member) : null;
      const entry = target?.module ? request(target.module, target.name) : null;
      while (waiting.length) waiting.pop()();
      return entry;
    },
    reach(entry) {
      const byKey = new Set([entry.key]);
      for (const item of byKey) entries.get(item).uses.forEach(use => byKey.add(use));
      return [...byKey].map(item => entries.get(item));
    },
    resolve: (from, spec) => resolve(from, spec).file,
    emit: (namespace, name, kept = [...entries.values()]) => `#nullable enable\nusing Transpiler.Runtime;\nnamespace ${namespace};\npublic sealed class ${name} : IJsModules\n{\n    public System.Collections.Generic.IEnumerable<System.Func<object?>> Effects => [${[...kept].filter(item => item.key.endsWith("#$effects")).map(item => `() => ${item.id}`).join(", ")}];\n    public static ${name} For(System.IServiceProvider services) => JsLibrary.For<${name}>(services);\n${[...kept].map(item => item.code).join("\n")}\n}\n`,
    entries
  };
}
