import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";

const boundNames = element => ts.isOmittedExpression(element) ? [] : ts.isIdentifier(element.name) ? [element.name.text] : element.name.elements.flatMap(boundNames);

export function createTranslator() {
  const K = ts.SyntaxKind;
  const provided = new Set(["react", "react/jsx-runtime", "react-dom"]);
  const globals = new Set(["Object", "Array", "Math", "Number", "String", "Boolean", "JSON", "Symbol", "Function", "parseInt", "parseFloat", "isNaN", "isFinite", "console",
    "window", "document", "navigator", "globalThis", "NaN", "Infinity", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "process", "localStorage", "Date", "Intl", "HTMLElement", "Element", "Node",
    "HTMLInputElement", "HTMLAnchorElement", "ShadowRoot", "MouseEvent", "TouchEvent", "KeyboardEvent", "PointerEvent", "CSS", "performance", "getComputedStyle", "BigInt", "queueMicrotask", "encodeURI", "encodeURIComponent"]);
  const constructible = new Set(["Array", "Error", "TypeError", "RangeError", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Promise", "Date", "URL", "Blob", "File", "AbortController", "Event", "CustomEvent",
    "KeyboardEvent", "MouseEvent", "PointerEvent", "ResizeObserver", "MutationObserver", "IntersectionObserver"]);
  const modules = new Map();
  const entries = new Map();
  const isFile = path => existsSync(path) && statSync(path).isFile();
  const text = value => JSON.stringify(value).replace(/[\u2028\u2029\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

  const candidates = base => [base, base + ".mjs", base + ".js", join(base, "index.mjs"), join(base, "index.js")].find(isFile);

  function resolve(from, spec) {
    if (provided.has(spec)) return { react: spec };
    if (spec.startsWith(".")) {
      const base = join(dirname(from), spec);
      return { file: candidates(base) };
    }
    const parts = spec.split("/");
    const name = parts.splice(0, spec.startsWith("@") ? 2 : 1).join("/");
    for (let folder = dirname(from); ; folder = dirname(folder)) {
      const home = join(folder, "node_modules", name);
      if (isFile(join(home, "package.json"))) {
        const manifest = JSON.parse(readFileSync(join(home, "package.json"), "utf8"));
        const subpath = parts.length ? "./" + parts.join("/") : ".";
        const { exports } = manifest;
        let target = !exports ? (parts.length ? subpath : manifest.module ?? manifest.main)
          : typeof exports === "string" || !Object.keys(exports).some(item => item.startsWith(".")) ? (parts.length ? undefined : exports) : exports[subpath];
        while (target && typeof target === "object") target = target.import ?? target.module ?? target.browser ?? target.default;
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
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    module.source = source;
    const declare = (name, value) => module.declarations.set(name, { name, attached: [], ...value });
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
        else if (ts.isNamedExports(node.exportClause)) for (const item of node.exportClause.elements) module.exports.set(item.name.text, [spec, (item.propertyName ?? item.name).text]);
      } else if (ts.isExportAssignment(node)) {
        if (ts.isIdentifier(node.expression)) module.exports.set("default", [undefined, node.expression.text]);
        else { declare("default", { node: node.expression }); module.exports.set("default", [undefined, "default"]); }
      } else if (ts.isFunctionDeclaration(node)) {
        const isExported = node.modifiers?.some(item => item.kind === K.ExportKeyword);
        const isDefault = node.modifiers?.some(item => item.kind === K.DefaultKeyword);
        const name = node.name?.text ?? "default";
        declare(name, { node });
        if (isExported) module.exports.set(isDefault ? "default" : name, [undefined, name]);
      } else if (ts.isVariableStatement(node)) {
        const isExported = node.modifiers?.some(item => item.kind === K.ExportKeyword);
        for (const item of node.declarationList.declarations) {
          if (ts.isIdentifier(item.name)) {
            declare(item.name.text, { node: item.initializer });
            if (isExported) module.exports.set(item.name.text, [undefined, item.name.text]);
          } else {
            const whole = "$" + item.pos;
            declare(whole, { node: item.initializer });
            item.name.elements.forEach((element, index) => {
              for (const name of boundNames(element)) {
                declare(name, { part: { whole, element, index: ts.isArrayBindingPattern(item.name) ? index : null } });
                if (isExported) module.exports.set(name, [undefined, name]);
              }
            });
          }
        }
      } else if (!ts.isEmptyStatement(node) && !(ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression))) module.effects.push(node);
    }
    for (const node of module.effects) {
      const own = new Set();
      const visit = item => {
        if (ts.isFunctionLike(item)) return undefined;
        if (ts.isPropertyAccessExpression(item)) return visit(item.expression);
        if (ts.isVariableDeclaration(item)) { boundNames(item).forEach(name => own.add(name)); return item.initializer && visit(item.initializer); }
        return ts.isIdentifier(item) && !globals.has(item.text) && !own.has(item.text) ? item.text : ts.forEachChild(item, visit);
      };
      module.declarations.get(visit(node))?.attached.push(node);
    }
    return module;
  }

  function find(file, name, seen = new Set()) {
    if (seen.has(file + "#" + name)) return null;
    seen.add(file + "#" + name);
    const module = load(file);
    const follow = ([spec, original]) => {
      if (!spec) return local(module, original, seen);
      const target = resolve(file, spec);
      if (target.react) return { react: target.react, name: original };
      return target.file ? (original === "*" ? { namespace: target.file } : find(target.file, original, seen)) : { missing: spec };
    };
    if (module.exports.has(name)) return follow(module.exports.get(name));
    for (const spec of module.stars) {
      const found = follow([spec, name]);
      if (found) return found;
    }
    return null;
  }

  function local(module, name, seen = new Set()) {
    if (module.declarations.has(name)) return { module, name };
    if (!module.imports.has(name)) return null;
    const [spec, original] = module.imports.get(name);
    const target = resolve(module.file, spec);
    if (target.react) return { react: target.react, name: original };
    if (!target.file) return { missing: spec };
    if (original === "*") return { namespace: target.file };
    return find(target.file, original, seen) ?? { missing: `${spec}#${original}` };
  }

  function request(module, name) {
    const key = module.file + "#" + name;
    if (!entries.has(key)) {
      const entry = { key, name, module, id: `V${entries.size}_${name.replace(/\W/g, "_")}`, uses: new Set(), issues: [] };
      entries.set(key, entry);
      entry.code = compile(entry);
    }
    return entries.get(key);
  }

  function compile(entry) {
    const { module } = entry;
    const declaration = module.declarations.get(entry.name);
    let counter = 0;
    let temps = [];
    let task = null;
    const issue = (node, message) => {
      const { line } = module.source.getLineAndCharacterOfPosition(node.getStart(module.source));
      entry.issues.push({ file: module.file, line: line + 1, message });
      return `Js.Fail(${text(message)})`;
    };
    const temp = () => { const name = `t${++counter}`; temps.push(name); return name; };
    const link = target => { entry.uses.add(target.key); return target.id; };

    class Scope {
      constructor(parent) { this.parent = parent; this.names = new Map(); }
      add(name) { const id = `${name.replace(/\W/g, "_")}_${++counter}`; this.names.set(name, id); return id; }
      get(name) { return this.names.get(name) ?? this.parent?.get(name); }
    }

    function reference(node, scope) {
      const name = node.text;
      const own = scope.get(name);
      if (own) return own;
      if (name === "undefined") return "Js.Undefined";
      const target = local(module, name);
      if (target?.module) return link(request(target.module, target.name));
      if (target?.react) return target.name === "*" || target.name === "default" ? "JsReact.Module" : `Js.Get(JsReact.Module, ${text(target.name)})`;
      if (target?.missing) return issue(node, `Package '${target.missing}' is not available.`);
      if (target?.namespace) {
        const names = [...load(target.namespace).exports.keys()];
        return `Js.Obj()${names.map(item => { const found = find(target.namespace, item); return found?.module ? `.P(${text(item)}, ${link(request(found.module, found.name))})` : ""; }).join("")}`;
      }
      if (globals.has(name) || constructible.has(name)) return `Js.Global(${text(name)})`;
      if (new RegExp(`\\btypeof ${name.replace(/\$/g, "\\$")}\\b`).test(module.source.text)) return `Js.Fail(${text(`${name} is not defined`)})`;
      return issue(node, `Name '${name}' is not available.`);
    }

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
    const compound = new Map([[K.PlusEqualsToken, "Add"], [K.MinusEqualsToken, "Sub"], [K.AsteriskEqualsToken, "Mul"], [K.SlashEqualsToken, "Div"], [K.PercentEqualsToken, "Mod"], [K.BarEqualsToken, "BitOr"], [K.AmpersandEqualsToken, "BitAnd"],
      [K.CaretEqualsToken, "BitXor"], [K.LessThanLessThanEqualsToken, "Shl"], [K.GreaterThanGreaterThanEqualsToken, "Shr"], [K.GreaterThanGreaterThanGreaterThanEqualsToken, "UShr"]]);

    function assign(target, change, scope) {
      const node = ts.skipParentheses(target);
      if (ts.isIdentifier(node)) {
        const id = reference(node, scope);
        return `(${id} = ${change(id)})`;
      }
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const [owner, name] = [temp(), temp()];
        const field = ts.isPropertyAccessExpression(node) ? literal(node.name.text) : expression(node.argumentExpression, scope);
        return `Js.Seq(${owner} = ${expression(node.expression, scope)}, ${name} = ${field}, Js.Set(${owner}, ${name}, ${change(`Js.Get(${owner}, ${name})`)}))`;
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
      if (ts.isArrayLiteralExpression(pattern)) return pattern.elements.flatMap((item, index) => ts.isOmittedExpression(item) ? []
        : [ts.isSpreadElement(item) ? put(item.expression, `Js.Rest(${source}, ${index})`) : put(item, `Js.Get(${source}, (object?)${index}d)`)]);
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

    function chain(node, scope) {
      const steps = [];
      let base = node;
      while (ts.isPropertyAccessExpression(base) || ts.isElementAccessExpression(base) || ts.isCallExpression(base) || ts.isNonNullExpression(base)) {
        if (!ts.isNonNullExpression(base)) steps.unshift(base);
        base = base.expression;
      }
      let start = expression(base, scope);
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
        const field = ts.isPropertyAccessExpression(step) ? literal(step.name.text) : expression(step.argumentExpression, scope);
        if (next && ts.isCallExpression(next)) {
          if (!next.questionDotToken) return run(index + 2, `Js.Invoke(${current}, ${field}, ${list(next.arguments, scope)})`);
          const [owner, name] = [temp(), temp()];
          return `(Js.Nullish(Js.Seq(${owner} = ${current}, ${name} = ${field}, Js.Get(${owner}, ${name}))) ? Js.Undefined : ${run(index + 2, `Js.Invoke(${owner}, ${name}, ${list(next.arguments, scope)})`)})`;
        }
        return run(index + 1, `Js.Get(${current}, ${field})`);
      };
      return run(0, start);
    }

    function expression(input, scope) {
      const node = ts.skipPartiallyEmittedExpressions(input);
      const visit = child => expression(child, scope);
      if (ts.isParenthesizedExpression(node)) return visit(node.expression);
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return literal(node.text);
      if (ts.isNumericLiteral(node)) return Number.isFinite(Number(node.text)) ? `(object?)${Number(node.text)}d` : "(object?)double.PositiveInfinity";
      if (ts.isBigIntLiteral(node)) return `Js.Big(${text(String(BigInt(node.text.slice(0, -1))))})`;
      if (node.kind === K.ThisKeyword) return scope.get("this") ?? "Js.Undefined";
      if (ts.isAwaitExpression(node)) return task ? `(await Js.Await(${visit(node.expression)}))` : issue(node, "Top-level await cannot be translated.");
      if (node.kind === K.TrueKeyword) return "Js.T";
      if (node.kind === K.FalseKeyword) return "Js.F";
      if (node.kind === K.NullKeyword) return "Js.Null";
      if (ts.isOmittedExpression(node)) return "Js.Undefined";
      if (ts.isIdentifier(node)) return node.text === "arguments" && !scope.get("arguments") ? "Js.Arr(a)" : reference(node, scope);
      if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) return chain(node, scope);
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return lambda(node, scope, node.name?.text ?? "");
      if (ts.isTemplateExpression(node)) {
        return `Js.Text(new object?[] { ${[literal(node.head.text), ...node.templateSpans.flatMap(item => [visit(item.expression), literal(item.literal.text)])].join(", ")} })`;
      }
      if (ts.isConditionalExpression(node)) return `(Js.True(${visit(node.condition)}) ? ${visit(node.whenTrue)} : ${visit(node.whenFalse)})`;
      if (ts.isArrayLiteralExpression(node)) return `Js.Arr(${list(node.elements, scope)})`;
      if (ts.isObjectLiteralExpression(node)) {
        return "Js.Obj()" + node.properties.map(item => {
          if (ts.isSpreadAssignment(item)) return `.S(${visit(item.expression)})`;
          if (ts.isShorthandPropertyAssignment(item)) return `.P(${literal(item.name.text)}, ${reference(item.name, scope)})`;
          if (ts.isPropertyAssignment(item)) return `.P(${key(item.name, scope)}, ${ts.isArrowFunction(item.initializer) || ts.isFunctionExpression(item.initializer) ? lambda(item.initializer, scope, item.name.text ?? "") : visit(item.initializer)})`;
          if (ts.isMethodDeclaration(item)) return `.P(${key(item.name, scope)}, ${lambda(item, scope, item.name.text ?? "")})`;
          return `.${ts.isGetAccessorDeclaration(item) ? "Getter" : "Setter"}(${key(item.name, scope)}, ${lambda(item, scope, item.name.text ?? "")})`;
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
        return `Js.Seq(${assign(node.operand, value => `Js.${node.operator === K.PlusPlusToken ? "Inc" : "Dec"}(${before} = Js.Num(${value}))`, scope)}, ${before})`;
      }
      if (ts.isTypeOfExpression(node)) {
        const name = ts.isIdentifier(node.expression) ? node.expression.text : null;
        if (name && !scope.get(name) && !local(module, name) && !globals.has(name) && !constructible.has(name)) return `(object?)"undefined"`;
        return globals.has(name) && !scope.get(name) && !local(module, name) ? `Js.TypeOfGlobal(${text(name)})` : `Js.TypeOf(${visit(node.expression)})`;
      }
      if (ts.isVoidExpression(node)) return `Js.Seq(${visit(node.expression)}, Js.Undefined)`;
      if (ts.isDeleteExpression(node)) {
        const target = node.expression;
        if (ts.isPropertyAccessExpression(target)) return `Js.Delete(${visit(target.expression)}, ${literal(target.name.text)})`;
        if (ts.isElementAccessExpression(target)) return `Js.Delete(${visit(target.expression)}, ${visit(target.argumentExpression)})`;
      }
      if (ts.isRegularExpressionLiteral(node)) {
        const [, pattern, flags] = node.text.match(/^\/(.*)\/(\w*)$/s);
        return `Js.Regex(${text(pattern)}, ${text(flags)})`;
      }
      if (ts.isNewExpression(node)) {
        const owner = ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && !scope.get(node.expression.expression.text) ? node.expression.expression.text : null;
        const type = owner === "window" || owner === "globalThis" ? node.expression.name.text : node.expression.getText(module.source);
        if (owner === "window" || type === "Intl.NumberFormat" || constructible.has(type) && !scope.get(type) && !local(module, type)) return `Js.New(${text(type)}, ${list(node.arguments ?? [], scope)})`;
      }
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind;
        if (operator === K.CommaToken) return `Js.Seq(${visit(node.left)}, ${visit(node.right)})`;
        if (operator === K.EqualsToken) return assign(node.left, () => visit(node.right), scope);
        if (compound.has(operator)) return assign(node.left, value => `Js.${compound.get(operator)}(${value}, ${visit(node.right)})`, scope);
        const logic = { [K.AmpersandAmpersandToken]: "and", [K.BarBarToken]: "or", [K.QuestionQuestionToken]: "nullish",
          [K.AmpersandAmpersandEqualsToken]: "and", [K.BarBarEqualsToken]: "or", [K.QuestionQuestionEqualsToken]: "nullish" }[operator];
        if (logic) {
          const saved = temp();
          const isAssignment = ts.isAssignmentOperator(operator);
          const right = isAssignment ? assign(node.left, () => visit(node.right), scope) : visit(node.right);
          const left = `${saved} = ${visit(node.left)}`;
          return logic === "and" ? `(Js.True(${left}) ? ${right} : ${saved})` : logic === "or" ? `(Js.True(${left}) ? ${saved} : ${right})`
            : `(Js.Nullish(${left}) ? ${right} : ${saved})`;
        }
        if (binary.has(operator)) return `Js.${binary.get(operator)}(${visit(node.left)}, ${visit(node.right)})`;
      }
      return issue(node, `${K[node.kind]} cannot be translated.`);
    }

    function lambda(node, scope, name) {
      const outer = temps;
      temps = [];
      const inner = new Scope(scope);
      const lines = [];
      if (node.asteriskToken) {
        temps = outer;
        return issue(node, "Generator functions cannot be translated.");
      }
      const caller = task;
      task = node.modifiers?.some(item => item.kind === K.AsyncKeyword) ? { promise: `p${++counter}`, result: `r${++counter}` } : null;
      const self = !ts.isArrowFunction(node) && usesThis(node) ? inner.add("this") : null;
      const own = node.name && ts.isFunctionExpression(node) && mentions(node.body, node.name.text) ? `own${++counter}` : null;
      if (own) lines.push(`object? ${inner.add(node.name.text)} = ${own}[0];`);
      if (!ts.isArrowFunction(node)) inner.names.set("arguments", "Js.Arr(a)");
      node.parameters.forEach((item, index) => {
        const value = item.dotDotDotToken ? `Js.Rest(a, ${index})` : `Js.Arg(a, ${index})`;
        lines.push(...bind(item.name, value, item.initializer, inner, true));
      });
      if (ts.isBlock(node.body)) {
        for (const id of hoisted(node.body)) if (!inner.names.has(id)) lines.push(`object? ${inner.add(id)} = Js.Undefined;`);
        lines.push(...block(node.body.statements, inner), leave("Js.Undefined"));
      } else lines.push(leave(expression(node.body, inner)));
      const saved = temps.length ? [`object? ${temps.map(item => `${item} = null`).join(", ")};`] : [];
      const code = task ? `return Js.Async(async ${task.promise} => { object? ${task.result} = Js.Undefined; try { ${[...saved, ...lines].join("\n")} } catch (System.Exception e) { ${task.promise}.Reject(Js.Caught(e)); } finally { ${task.promise}.Resolve(${task.result}); } });` : [...saved, ...lines].join("\n");
      temps = outer;
      task = caller;
      const isPreventing = always(node, "preventDefault"), isStopping = always(node, "stopPropagation");
      const created = `Js.Fn(${text(name)}, ${isPreventing || isStopping || self ? `${isPreventing}, ${isStopping}, ` : ""}${self ? `(${self}, a)` : "a"} => { ${code} })`;
      return own ? `Js.Self(${own} => ${created})` : created;
    }

    const leave = value => task ? `{ ${task.result} = ${value}; return; }` : `return ${value};`;

    function mentions(node, name) {
      return ts.isIdentifier(node) && node.text === name || ts.forEachChild(node, item => mentions(item, name) || undefined) === true;
    }

    function usesThis(node) {
      const visit = item => item.kind === K.ThisKeyword || !(ts.isFunctionLike(item) && !ts.isArrowFunction(item)) && ts.forEachChild(item, visit) === true;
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

    function bind(name, value, initializer, scope, isDeclared) {
      const saved = temp();
      const full = initializer ? `(Js.Undefined == (${saved} = ${value}) ? ${expression(initializer, scope)} : ${saved})` : value;
      if (ts.isIdentifier(name)) {
        const known = !isDeclared && scope.get(name.text);
        return [known ? `${known} = ${full};` : `object? ${scope.add(name.text)} = ${full};`];
      }
      const source = temp();
      const lines = [`${source} = ${full};`];
      const used = [];
      name.elements.forEach((item, index) => {
        if (ts.isOmittedExpression(item)) return;
        if (ts.isArrayBindingPattern(name)) {
          lines.push(...bind(item.name, item.dotDotDotToken ? `Js.Rest(${source}, ${index})` : `Js.Get(${source}, (object?)${index}d)`, item.initializer, scope, isDeclared));
        } else if (item.dotDotDotToken) lines.push(...bind(item.name, `Js.Omit(${source}, new object?[] { ${used.join(", ")} })`, null, scope, isDeclared));
        else {
          const field = item.propertyName ? key(item.propertyName, scope) : literal(item.name.text);
          used.push(field);
          lines.push(...bind(item.name, `Js.Get(${source}, ${field})`, item.initializer, scope, isDeclared));
        }
      });
      return lines;
    }

    function block(statements, scope) {
      const lines = [];
      const collect = name => ts.isIdentifier(name) ? lines.push(`object? ${scope.add(name.text)} = Js.Undefined;`)
        : name.elements.forEach(item => !ts.isOmittedExpression(item) && collect(item.name));
      for (const node of statements) {
        if (ts.isVariableStatement(node) && node.declarationList.flags & ts.NodeFlags.BlockScoped) node.declarationList.declarations.forEach(item => collect(item.name));
        if (ts.isFunctionDeclaration(node)) collect(node.name);
      }
      for (const node of statements) if (ts.isFunctionDeclaration(node)) lines.push(`${scope.get(node.name.text)} = ${lambda(node, scope, node.name.text)};`);
      for (const node of statements) lines.push(...statement(node, scope));
      return lines;
    }

    const nested = (node, scope) => `{ ${(ts.isBlock(node) ? block(node.statements, new Scope(scope)) : statement(node, new Scope(scope))).join("\n")} }`;
    const declarations = (node, scope, isDeclared = false) => node.declarations.flatMap(item =>
      item.initializer || isDeclared ? bind(item.name, item.initializer ? expression(item.initializer, scope) : "Js.Undefined", null, scope, isDeclared) : []);

    function statement(node, scope) {
      if (ts.isFunctionDeclaration(node) || ts.isEmptyStatement(node)) return [];
      if (ts.isVariableStatement(node)) return declarations(node.declarationList, scope);
      if (ts.isExpressionStatement(node)) return [`_ = ${expression(node.expression, scope)};`];
      if (ts.isReturnStatement(node)) return [leave(node.expression ? expression(node.expression, scope) : "Js.Undefined")];
      if (ts.isBlock(node)) return [nested(node, scope)];
      if (ts.isIfStatement(node)) {
        return [`if (Js.True(${expression(node.expression, scope)})) ${nested(node.thenStatement, scope)}${node.elseStatement ? ` else ${nested(node.elseStatement, scope)}` : ""}`];
      }
      if (ts.isThrowStatement(node)) return [`throw Js.Thrown(${expression(node.expression, scope)});`];
      if (ts.isBreakStatement(node) && !node.label) return ["break;"];
      if (ts.isContinueStatement(node) && !node.label) return ["continue;"];
      if (ts.isWhileStatement(node)) return [`while (Js.True(${expression(node.expression, scope)})) ${nested(node.statement, scope)}`];
      if (ts.isDoStatement(node)) return [`do ${nested(node.statement, scope)} while (Js.True(${expression(node.expression, scope)}));`];
      if (ts.isForStatement(node)) {
        const inner = new Scope(scope);
        const isList = node.initializer && ts.isVariableDeclarationList(node.initializer);
        const isBlockScoped = isList && Boolean(node.initializer.flags & ts.NodeFlags.BlockScoped);
        const start = !node.initializer ? [] : isList ? declarations(node.initializer, inner, isBlockScoped) : [`_ = ${expression(node.initializer, inner)};`];
        const names = isList ? node.initializer.declarations.flatMap(boundNames) : [];
        if (isBlockScoped && hasCapture(node, names)) {
          if ([node.condition, node.incrementor].some(item => item && hasCapture(item, names)) || hasChange(node.statement, names)) return [`_ = ${issue(node, "A function inside this loop captures its counter.")};`];
          const each = new Scope(inner);
          const copies = names.map(item => { const from = inner.get(item); return `object? ${each.add(item)} = ${from};`; });
          return [`{ ${start.join("\n")} for (; ${node.condition ? `Js.True(${expression(node.condition, inner)})` : "true"}; ${node.incrementor ? `_ = ${expression(node.incrementor, inner)}` : ""}) { ${copies.join(" ")} ${nested(node.statement, each)} } }`];
        }
        return [`{ ${start.join("\n")} for (; ${node.condition ? `Js.True(${expression(node.condition, inner)})` : "true"}; ${node.incrementor ? `_ = ${expression(node.incrementor, inner)}` : ""}) ${nested(node.statement, inner)} }`];
      }
      if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !node.awaitModifier) {
        const inner = new Scope(scope);
        const item = `i${++counter}`;
        const target = node.initializer;
        const lines = ts.isVariableDeclarationList(target) ? bind(target.declarations[0].name, item, null, inner, Boolean(target.flags & ts.NodeFlags.BlockScoped)) : [`_ = ${assign(target, () => item, inner)};`];
        return [`foreach (var ${item} in Js.${ts.isForOfStatement(node) ? "Each" : "Keys"}(${expression(node.expression, scope)})) { ${lines.join("\n")} ${nested(node.statement, inner)} }`];
      }
      if (ts.isSwitchStatement(node)) {
        const [value, inner] = [temp(), new Scope(scope)];
        const { clauses } = node.caseBlock;
        const all = clauses.flatMap(item => [...item.statements]);
        const names = block(all.filter(item => ts.isVariableStatement(item) || ts.isFunctionDeclaration(item)), inner).filter(line => /^object\? \w+ = Js\.Undefined;$/.test(line));
        const fallback = clauses.findIndex(ts.isDefaultClause);
        const pick = clauses.reduceRight((rest, item, index) => ts.isDefaultClause(item) ? rest : `Js.IsSame(${value}, ${expression(item.expression, inner)}) ? ${index} : ${rest}`, String(fallback));
        return [`{ ${value} = ${expression(node.expression, scope)}; ${names.join("\n")} switch (${pick}) { ${clauses.map((item, index) =>
          `case ${index}: { ${item.statements.flatMap(child => statement(child, inner)).join("\n")} } ${index + 1 < clauses.length ? `goto case ${index + 1};` : "break;"}`).join("\n")} } }`];
      }
      if (ts.isTryStatement(node)) {
        const inner = new Scope(scope);
        const caught = node.catchClause && `catch (System.Exception e${++counter}) when (e${counter} is not System.OperationCanceledException) { ${node.catchClause.variableDeclaration ? bind(node.catchClause.variableDeclaration.name, `Js.Caught(e${counter})`, null, inner, true).join("\n") : ""} ${nested(node.catchClause.block, inner)} }`;
        return [`try ${nested(node.tryBlock, scope)} ${caught ?? ""} ${node.finallyBlock ? `finally ${nested(node.finallyBlock, scope)}` : ""}`];
      }
      return [`_ = ${issue(node, `${K[node.kind]} cannot be translated.`)};`];
    }

    function hasChange(body, names) {
      const isOwn = item => ts.isIdentifier(item) ? names.includes(item.text) : !ts.isPropertyAccessExpression(item) && !ts.isElementAccessExpression(item) && ts.forEachChild(item, isOwn) === true;
      const visit = item => ts.isBinaryExpression(item) && ts.isAssignmentOperator(item.operatorToken.kind) && isOwn(item.left)
        || (ts.isPostfixUnaryExpression(item) || ts.isPrefixUnaryExpression(item) && (item.operator === K.PlusPlusToken || item.operator === K.MinusMinusToken)) && isOwn(item.operand) || ts.forEachChild(item, visit) === true;
      return visit(body);
    }

    function hasCapture(loop, names) {
      let isFound = false;
      const visit = (node, isInside) => {
        if (isInside && ts.isIdentifier(node) && names.includes(node.text)) isFound = true;
        ts.forEachChild(node, child => visit(child, isInside || ts.isFunctionLike(node)));
      };
      visit(loop, false);
      return isFound;
    }

    function partValue({ whole, element, index }) {
      if (element.dotDotDotToken || !ts.isIdentifier(element.name) || element.propertyName && !ts.isIdentifier(element.propertyName) && !ts.isStringLiteral(element.propertyName))
        return issue(element, "This module-level destructuring cannot be translated.");
      const value = `Js.Get(${link(request(module, whole))}, ${literal(index === null ? (element.propertyName ?? element.name).text : String(index))})`;
      if (!element.initializer) return value;
      const saved = temp();
      return `(Js.Undefined == (${saved} = ${value}) ? ${expression(element.initializer, top)} : ${saved})`;
    }

    const top = new Scope(null);
    const value = declaration.part ? partValue(declaration.part)
      : !declaration.node ? "Js.Undefined" : ts.isFunctionDeclaration(declaration.node) || ts.isArrowFunction(declaration.node) || ts.isFunctionExpression(declaration.node)
        ? lambda(declaration.node, top, entry.name) : expression(declaration.node, top);
    const attached = declaration.attached.flatMap(item => {
      const inner = new Scope(top);
      return [...[...hoisted(item)].map(name => `object? ${inner.add(name)} = Js.Undefined;`), ...statement(item, inner)];
    });
    const own = temps.length ? `object? ${temps.map(item => `${item} = null`).join(", ")};` : "";
    const code = [own, `v${entry.id} = ${value};`, ...attached].join("\n        ");
    const body = value.startsWith("Js.Fn(") && !attached.length ? code : `try { ${code} } catch (System.OperationCanceledException) { s${entry.id} = false; throw; }`;
    return `    object? v${entry.id};
    bool s${entry.id};
    public object? ${entry.id}
    {
        get { if (!s${entry.id}) I${entry.id}(); return v${entry.id}; }
        set { _ = ${entry.id}; v${entry.id} = value; }
    }
    void I${entry.id}()
    {
        s${entry.id} = true;
        ${body}
    }`;
  }

  return {
    add(file, name) {
      const target = find(file, name);
      return target?.module ? request(target.module, target.name) : null;
    },
    reach(entry) {
      const byKey = new Set([entry.key]);
      for (const item of byKey) entries.get(item).uses.forEach(use => byKey.add(use));
      return [...byKey].map(item => entries.get(item));
    },
    resolve: (from, spec) => resolve(from, spec).file,
    emit: (namespace, name, kept = entries.values()) => `#nullable enable\nusing Transpiler.Runtime;\nnamespace ${namespace};\npublic sealed class ${name}\n{\n    public static ${name} For(System.IServiceProvider services) => JsLibrary.For<${name}>(services);\n${[...kept].map(item => item.code).join("\n")}\n}\n`,
    entries
  };
}
