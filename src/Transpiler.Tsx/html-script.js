import ts from "typescript";
import { isAnimateCall, readAnimation, unwrapMotionCheck } from "./animation.js";
import { cellKey, cloneTree, elements, rootOf, textOf } from "./markup.js";

const reflected = new Map([["hidden", "hidden"], ["disabled", "disabled"], ["id", "id"], ["className", "class"], ["title", "title"]]);
const flags = new Set(["hidden", "disabled"]);
const live = new Set(["open", "checked", "selected", "value"]);
const nativeEvents = new Set(["click", "change", "input", "focus", "blur", "keydown", "keyup", "submit"]);
const maxSteps = 20000;
const maxDepth = 32;
const isPrimitive = value => value === null || typeof value !== "object";

function find(root, selector, isHandler) {
  const match = /^([a-z][\w-]*)?((?:#[\w-]+|\.[\w-]+|\[[\w-]+(?:=(?:"[^"\]]*"|'[^'\]]*'|[\w-]+))?\])*)$/i.exec(selector);
  if (!selector || !match || (isHandler && /[.[]/.test(selector))) return undefined;
  const tests = (match[2].match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) ?? []).map(part => {
    if (part[0] === "#") return node => node.attributes.get("id") === part.slice(1);
    if (part[0] === ".") return node => (node.attributes.get("class") ?? "").split(/\s+/).includes(part.slice(1));
    const [, name, , value] = /^\[([\w-]+)(=["']?(.*?)["']?)?\]$/.exec(part);
    return node => node.attributes.has(name) && (value === undefined || node.attributes.get(name) === value);
  });
  return elements(root).find(node => (!match[1] || node.tag === match[1].toLowerCase()) && tests.every(test => test(node))) ?? null;
}

export function runScript(unit, pages) {
  const file = ts.createSourceFile(unit.id, unit.text, ts.ScriptTarget.Latest, true,
    /\.[cm]?ts$/.test(unit.id) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const listeners = [];
  const roots = new Set();
  const deferred = [];
  let steps = 0;
  let depth = 0;
  let handler = null;

  function spanOf(node) {
    const place = position => {
      const { line, character } = file.getLineAndCharacterOfPosition(position);
      return [line + (unit.line ?? 1), character + (line ? 1 : unit.column ?? 1)];
    };
    const [startLine, startColumn] = place(node.getStart(file));
    const [endLine, endColumn] = place(node.end);
    return { source: unit.id, startLine, startColumn, endLine, endColumn };
  }

  function refuse(node, message = "This script cannot be converted without running it.", code = "unsupported-script") {
    throw Object.assign(new Error(message), { isRefusal: true, diagnostic: { code, message, span: spanOf(node) } });
  }

  const readCell = (owner, name) => handler?.reads.add(cellKey(owner, name));

  function current(owner, name) {
    if (owner.variables) return owner.variables.get(name).value;
    if (name === "#text") return owner.children.some(child => child.type !== "text") ? owner.children : textOf(owner);
    return owner.attributes.get(name) ?? (name === "class" ? "" : null);
  }

  function touch(node) {
    node.isTouched = true;
    roots.add(rootOf(node));
  }

  function store(owner, name, value) {
    if (owner.variables) owner.variables.get(name).value = value;
    else if (name === "#text") {
      const children = Array.isArray(value) ? value : value ? [{ type: "text", text: value, span: owner.span, parent: owner }] : [];
      for (const child of owner.children) if (!children.includes(child)) child.parent = undefined;
      owner.children = children;
    } else if (value === null || (name === "class" && !value)) owner.attributes.delete(name);
    else owner.attributes.set(name, value);
  }

  function write(owner, name, value, at) {
    if (!owner.variables) {
      if (/^on|^(?:style|srcdoc)$/i.test(name) || (handler && (live.has(name) || name === "id"))) {
        refuse(at, `Changing '${name}' from a script cannot be converted.`);
      }
      if (!handler) touch(owner);
    }
    if (handler && !owner.isLocal) {
      const key = cellKey(owner, name);
      if (!handler.writes.has(key)) handler.writes.set(key, { owner, name, before: current(owner, name) });
    }
    store(owner, name, value);
  }

  const createScope = (parent, variables = new Map()) => ({ variables, parent, isLocal: Boolean(handler) });

  function lookup(env, name) {
    for (let scope = env; scope; scope = scope.parent) if (scope.variables.has(name)) return scope;
    return null;
  }

  function truthy(value) {
    return isPrimitive(value) ? Boolean(value) : true;
  }

  function primitive(value, node) {
    if (!isPrimitive(value)) refuse(node);
    return value;
  }

  function append(target, items, node, atStart = false) {
    if (handler) refuse(node, "Changing the structure of the page from a handler cannot be converted.", "dom-mutation");
    const added = items.flatMap(item => {
      if (typeof item === "string") return [{ type: "text", text: item, span: spanOf(node) }];
      if (item?.kind !== "node") refuse(node);
      if (item.node.type !== "fragment") return [item.node];
      return [...item.node.children];
    });
    if (target.kind === "host") {
      for (const item of items) if (item?.kind === "node") {
        if (item.node.parent) detach(item.node);
        touch(item.node);
      }
      return;
    }
    for (const child of added) {
      if (child === target.node || (child.children && elements(child).includes(target.node))) refuse(node);
      detach(child);
      child.parent = target.node;
    }
    target.node.children = atStart ? [...added, ...target.node.children] : [...target.node.children, ...added];
    touch(target.node);
  }

  function detach(node) {
    const { parent } = node;
    if (!parent) return;
    const root = rootOf(node);
    parent.children = parent.children.filter(child => child !== node);
    node.parent = undefined;
    node.origin ??= root.origin;
    if (parent.type !== "fragment" || root.origin !== node.origin) parent.isTouched = true;
  }

  function clone(node) {
    const copy = cloneTree(node);
    const root = rootOf(node);
    copy.origin = node.origin ?? root.origin;
    if (root.origin && root.isTemplateContent) {
      const mark = item => { item.template = root.origin; };
      if (copy.type === "fragment") copy.children.forEach(mark);
      else if (node.parent === root) mark(copy);
    }
    return copy;
  }

  function dispatch(target, value, node) {
    if (value?.kind !== "event") refuse(node);
    if (!handler) refuse(node, "An event sent while the page loads has no equivalent.");
    handler.sent.push(value);
    return true;
  }

  function classList(node, method, args, at) {
    const names = () => (node.attributes.get("class") ?? "").split(/\s+/).filter(Boolean);
    const [name, force] = args.map(value => primitive(value, at));
    if (typeof name !== "string" || !name || /\s/.test(name)) refuse(at);
    readCell(node, "class");
    const has = names().includes(name);
    if (method === "contains" && args.length === 1) return has;
    const isWanted = method === "add" ? true : method === "remove" ? false
      : method === "toggle" ? (args.length > 1 ? truthy(force) : !has) : refuse(at);
    if (method !== "toggle" && args.length !== 1) refuse(at);
    if (isWanted !== has) write(node, "class", (isWanted ? [...names(), name] : names().filter(item => item !== name)).join(" "), at);
    return isWanted;
  }

  function callMethod(target, method, args, at) {
    const argument = args[0];
    if (target.kind === "parser" && method === "parseFromString" && argument?.kind === "html" && args[1] === "text/html") {
      const page = pages.get(argument.id);
      const root = cloneTree(page.root);
      root.origin = page.root.origin ?? { file: page.id, name: "Page" };
      markTemplates(root);
      return { kind: "document", node: root };
    }
    if (target.kind === "host") {
      if (["getElementById", "querySelector"].includes(method) && typeof argument === "string") return { kind: "host" };
      if (["append", "appendChild", "prepend"].includes(method)) return append(target, args, at);
      if (method === "dispatchEvent") return dispatch(target, argument, at);
      if (method === "importNode" && argument?.kind === "node" && args[1] === true) return { kind: "node", node: clone(argument.node) };
    }
    if (["host", "document"].includes(target.kind) && method === "addEventListener" && argument === "DOMContentLoaded" &&
      args[1]?.kind === "closure" && args.length === 2 && !handler) {
      deferred.push([args[1], at]);
      return undefined;
    }
    if (target.kind === "classList") return classList(target.node, method, args, at);
    const { node } = target;
    if (!node) refuse(at);
    if (method === "getElementById" && target.kind === "document" && typeof argument === "string") {
      const found = elements(node).find(item => item.attributes.get("id") === argument);
      return found ? place(target, found) : null;
    }
    if (method === "querySelector" && typeof argument === "string") {
      const found = find(node, argument, Boolean(handler));
      if (found === undefined) refuse(at, `Selector '${argument}' cannot be resolved.`);
      return found && place(target, found);
    }
    if (method === "dispatchEvent") return dispatch(target, argument, at);
    if (method === "importNode" && target.kind === "document" && argument?.kind === "node" && args[1] === true) {
      return { kind: "node", node: clone(argument.node) };
    }
    if (target.kind !== "node") refuse(at);
    const name = typeof argument === "string" ? argument.toLowerCase() : null;
    switch (method) {
      case "cloneNode":
        if (argument !== true || handler) refuse(at);
        return { kind: "node", node: clone(node) };
      case "append": case "appendChild": case "prepend":
        append(target, args, at, method === "prepend");
        return argument;
      case "addEventListener":
        if (handler || args.length !== 2 || name !== argument || args[1]?.kind !== "closure") refuse(at);
        listeners.push({ node, name, closure: args[1], at });
        touch(node);
        return undefined;
      case "getAttribute": case "hasAttribute":
        if (!name) refuse(at);
        readCell(node, name);
        return method === "hasAttribute" ? node.attributes.has(name) : node.attributes.get(name) ?? null;
      case "setAttribute":
        if (!name || args.length !== 2) refuse(at);
        write(node, name, String(primitive(args[1], at)), at);
        return undefined;
      case "removeAttribute":
        if (!name) refuse(at);
        write(node, name, null, at);
        return undefined;
      case "toggleAttribute": {
        if (!name) refuse(at);
        readCell(node, name);
        const isWanted = args.length > 1 ? truthy(primitive(args[1], at)) : !node.attributes.has(name);
        if (isWanted !== node.attributes.has(name)) write(node, name, isWanted ? "" : null, at);
        return isWanted;
      }
      default: return refuse(at);
    }
  }

  function place(target, node) {
    const page = pages.get(unit.page);
    const isHost = target.kind === "document" && page?.isPage && target.node === page.root && node.tag !== "template";
    return isHost ? { kind: "host" } : { kind: "node", node };
  }

  function getProperty(target, name, at) {
    if (target === null || target === undefined) refuse(at, "The script uses an element that was not found.", "missing-element");
    const { node } = target;
    if (target.kind === "host" && ["body", "document"].includes(name)) return { kind: "host" };
    if (target.kind === "document" && name === "body") return pages.get(unit.page)?.isPage ? { kind: "host" } : { kind: "node", node };
    if (target.kind !== "node") refuse(at);
    if (reflected.has(name)) {
      const attribute = reflected.get(name);
      readCell(node, attribute);
      return flags.has(name) ? node.attributes.has(attribute) : node.attributes.get(attribute) ?? "";
    }
    if (name === "classList") return { kind: "classList", node };
    if (name === "content" && node.content) return { kind: "node", node: node.content };
    if (name === "firstElementChild") {
      const child = node.children.find(item => item.type === "element");
      return child ? { kind: "node", node: child } : null;
    }
    if (name === "textContent") {
      if (elements(node).length) refuse(at);
      readCell(node, "#text");
      return textOf(node);
    }
    return refuse(at);
  }

  function setProperty(target, name, value, at) {
    if (target?.kind !== "node") refuse(at);
    primitive(value, at);
    if (name === "textContent") return write(target.node, "#text", value === null ? "" : String(value), at);
    if (!reflected.has(name)) refuse(at, `Changing '${name}' from a script cannot be converted.`);
    const text = flags.has(name) ? (truthy(value) ? "" : null) : String(value);
    return write(target.node, reflected.get(name), text, at);
  }

  function animate(target, node, env) {
    if (!handler) refuse(node, "An animation started while the page loads cannot be converted.", "unsupported-animation");
    try {
      const { keyframes, timing } = readAnimation(node, ({ text }) => {
        const variable = lookup(env, text)?.variables.get(text);
        if (!variable?.isConst) return undefined;
        return variable.value?.kind === "data" ? variable.value.node : isPrimitive(variable.value) ? variable.value : undefined;
      });
      handler.animations.push({ node: target.node, keyframes, timing, isMotionReducible: handler.isMotionReducible, at: node });
    } catch (error) {
      if (!error.node) throw error;
      refuse(error.node, error.message, error.code);
    }
    return { kind: "animation" };
  }

  function call(closure, args, at) {
    const { node, env } = closure;
    if (node.modifiers?.length || node.asteriskToken || node.parameters.length < args.length) refuse(at);
    const variables = new Map();
    node.parameters.forEach((parameter, index) => {
      if (!ts.isIdentifier(parameter.name) || parameter.initializer || parameter.dotDotDotToken) refuse(parameter);
      variables.set(parameter.name.text, { value: index < args.length ? args[index] : { kind: "unknown" }, isConst: true });
    });
    const scope = createScope(env, variables);
    if (++depth > maxDepth) refuse(at);
    const result = ts.isBlock(node.body) ? run(node.body.statements, scope)?.value : evaluate(node.body, scope);
    depth--;
    return result;
  }

  function evaluate(input, env) {
    if (++steps > maxSteps) refuse(input);
    const node = ts.skipOuterExpressions(input);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return { kind: "closure", node, env };
    if (ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)) return { kind: "data", node };
    if (ts.isIdentifier(node)) {
      const scope = lookup(env, node.text);
      if (scope) {
        const variable = scope.variables.get(node.text);
        if (!variable.isConst && !scope.isLocal) readCell(scope, node.text);
        if (variable.value?.kind === "unknown") refuse(node);
        return variable.value;
      }
      if (node.text === "undefined") return undefined;
      if (node.text === "window") return { kind: "host" };
      if (node.text === "document") return unit.page ? { kind: "document", node: pages.get(unit.page).root } : { kind: "host" };
      return refuse(node);
    }
    if (ts.isTemplateExpression(node)) {
      return node.head.text + node.templateSpans.map(part =>
        String(primitive(evaluate(part.expression, env), part)) + part.literal.text).join("");
    }
    if (ts.isConditionalExpression(node)) {
      return evaluate(truthy(evaluate(node.condition, env)) ? node.whenTrue : node.whenFalse, env);
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return !truthy(evaluate(node.operand, env));
    if (ts.isPropertyAccessExpression(node)) {
      const target = evaluate(node.expression, env);
      if (node.questionDotToken && (target === null || target === undefined)) return undefined;
      return getProperty(target, node.name.text, node);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && !lookup(env, node.expression.text)) return construct(node, env);
    if (ts.isCallExpression(node)) return evaluateCall(node, env);
    if (ts.isBinaryExpression(node)) return evaluateBinary(node, env);
    return refuse(node);
  }

  function construct(node, env) {
    const name = node.expression.text;
    const args = node.arguments ?? [];
    if (name === "DOMParser" && !args.length) return { kind: "parser" };
    if (!["CustomEvent", "Event"].includes(name) || args.length < 1 || args.length > 2) refuse(node);
    const type = evaluate(args[0], env);
    const event = { kind: "event", type };
    if (typeof type !== "string" || !/[a-z]/i.test(type) || nativeEvents.has(type)) refuse(node);
    if (!args[1]) return event;
    if (!ts.isObjectLiteralExpression(args[1])) refuse(node);
    for (const item of args[1].properties) {
      if (!ts.isPropertyAssignment(item) || !ts.isIdentifier(item.name) || !["detail", "bubbles", "composed"].includes(item.name.text)) refuse(item);
      const value = evaluate(item.initializer, env);
      if (item.name.text === "detail") {
        if (typeof value !== "boolean") refuse(item, "Only a boolean event detail can be converted.");
        event.detail = value;
      }
    }
    return event;
  }

  function evaluateCall(node, env) {
    if (node.arguments.some(ts.isSpreadElement)) refuse(node);
    const callee = ts.skipOuterExpressions(node.expression);
    const isMethod = ts.isPropertyAccessExpression(callee);
    const target = evaluateCallee(callee, env, isMethod);
    if (isMethod && (target === null || target === undefined)) {
      if (callee.questionDotToken) return undefined;
      refuse(node, "The script uses an element that was not found.", "missing-element");
    }
    if (target?.kind === "node" && isAnimateCall(node)) return animate(target, node, env);
    const args = node.arguments.map(argument => evaluate(argument, env));
    if (target === String || target === Boolean) {
      if (args.length !== 1) refuse(node);
      return target === Boolean ? truthy(args[0]) : String(primitive(args[0], node));
    }
    if (isMethod) return isPrimitive(target) ? refuse(node) : callMethod(target, callee.name.text, args, node);
    return target?.kind === "closure" ? call(target, args, node) : refuse(node);
  }

  function evaluateCallee(callee, env, isMethod) {
    if (isMethod) return evaluate(callee.expression, env);
    if (ts.isIdentifier(callee) && !lookup(env, callee.text)) {
      if (callee.text === "String") return String;
      if (callee.text === "Boolean") return Boolean;
    }
    return evaluate(callee, env);
  }

  function evaluateBinary(node, env) {
    const { left, right, operatorToken: { kind } } = node;
    if (kind === ts.SyntaxKind.EqualsToken) {
      const value = evaluate(right, env);
      const place = ts.skipOuterExpressions(left);
      if (ts.isIdentifier(place)) {
        const scope = lookup(env, place.text);
        if (!scope || scope.variables.get(place.text).isConst) refuse(node);
        write(scope, place.text, handler ? primitive(value, node) : value, node);
      } else if (ts.isPropertyAccessExpression(place) && !place.questionDotToken) {
        setProperty(evaluate(place.expression, env), place.name.text, value, node);
      } else refuse(node);
      return value;
    }
    const first = evaluate(left, env);
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return truthy(first) ? evaluate(right, env) : first;
    if (kind === ts.SyntaxKind.BarBarToken) return truthy(first) ? first : evaluate(right, env);
    const values = [first, evaluate(right, env)].map(value => primitive(value, node));
    if (kind === ts.SyntaxKind.EqualsEqualsEqualsToken) return values[0] === values[1];
    if (kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) return values[0] !== values[1];
    if (kind === ts.SyntaxKind.PlusToken && values.some(value => typeof value === "string")) return String(values[0]) + String(values[1]);
    return refuse(node);
  }

  function run(statements, env) {
    for (const node of statements) {
      if (ts.isFunctionDeclaration(node) && node.name) {
        const closure = { ...node, modifiers: node.modifiers?.filter(item => item.kind !== ts.SyntaxKind.ExportKeyword) };
        env.variables.set(node.name.text, { value: { kind: "closure", node: closure, env }, isConst: true });
      }
    }
    for (const node of statements) {
      if (++steps > maxSteps) refuse(node);
      if (ts.isFunctionDeclaration(node) || ts.isEmptyStatement(node) || ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportDeclaration(node)) continue;
      if (ts.isVariableStatement(node)) {
        const isConst = Boolean(node.declarationList.flags & ts.NodeFlags.Const);
        for (const item of node.declarationList.declarations) {
          if (!ts.isIdentifier(item.name)) refuse(item);
          env.variables.set(item.name.text, { value: item.initializer ? evaluate(item.initializer, env) : undefined, isConst });
        }
      } else if (handler && unwrapMotionCheck(node)) {
        const before = handler.writes.size + handler.sent.length;
        const { isMotionReducible } = handler;
        handler.isMotionReducible = true;
        const result = run(unwrapMotionCheck(node), createScope(env));
        handler.isMotionReducible = isMotionReducible;
        if (result || handler.writes.size + handler.sent.length !== before) {
          refuse(node, "Only an animation can depend on the motion preference.", "unsupported-animation");
        }
      } else if (ts.isExpressionStatement(node)) evaluate(node.expression, env);
      else if (ts.isExportAssignment(node)) evaluate(node.expression, env);
      else if (ts.isReturnStatement(node)) return { value: node.expression ? evaluate(node.expression, env) : undefined };
      else if (ts.isIfStatement(node)) {
        const branch = truthy(evaluate(node.expression, env)) ? node.thenStatement : node.elseStatement;
        const result = branch && run(ts.isBlock(branch) ? branch.statements : [branch], createScope(env));
        if (result) return result;
      } else if (ts.isBlock(node)) {
        const result = run(node.statements, createScope(env));
        if (result) return result;
      } else refuse(node);
    }
    return undefined;
  }

  function trigger(listener) {
    handler = { reads: new Set(), writes: new Map(), sent: [], animations: [], isMotionReducible: false };
    call(listener.closure, [], listener.at);
    const result = handler;
    handler = null;
    for (const item of result.writes.values()) item.after = current(item.owner, item.name);
    return result;
  }

  function observe(listener) {
    const first = trigger(listener);
    const second = trigger(listener);
    const cells = new Map(first.writes);
    for (const [key, item] of second.writes) if (!cells.has(key)) cells.set(key, { ...item, after: item.before });
    for (const item of cells.values()) {
      if (current(item.owner, item.name) !== item.before) {
        refuse(listener.at, "The second activation does not return to the initial state.", "unsupported-state-change");
      }
      store(item.owner, item.name, item.before);
    }
    const changed = new Map([...cells].filter(([, item]) => item.after !== item.before));
    const access = new Set([...first.reads, ...second.reads, ...cells.keys()]);
    const sent = [first.sent, second.sent];
    if (sent.some(items => items.length > 1) || sent[0].length !== sent[1].length || sent[0][0]?.type !== sent[1][0]?.type) {
      refuse(listener.at, "The handler must send the same event on every activation.");
    }
    const [animations, again] = [first, second].map(item => item.animations);
    const describe = ({ keyframes, timing, isMotionReducible }) => JSON.stringify([keyframes, timing, isMotionReducible]);
    if (animations.length !== again.length || animations.some((item, i) => item.node !== again[i].node || describe(item) !== describe(again[i]))) {
      refuse(listener.at, "The handler must start the same animation on every activation.", "unsupported-animation");
    }
    for (const { node, at } of animations) {
      if (rootOf(node) !== rootOf(listener.node)) refuse(at, "The animated element belongs to a separate component.", "unsupported-animation");
      node.isTouched = true;
    }
    const [details, type] = [sent.map(items => items[0]?.detail), sent[0][0]?.type];
    if (changed.size) {
      if (listener.name !== "click") refuse(listener.at, "Only a click can change the state.");
      if (type && (typeof details[0] !== "boolean" || details[0] === details[1])) {
        refuse(listener.at, "The event detail must follow the state.");
      }
    } else if (!type && !animations.length || details.some(value => value !== undefined)) {
      refuse(listener.at, "The handler has no effect that can be converted.");
    }
    return { ...listener, changed, access, type, detail: details[0], animations };
  }

  function summarize() {
    const cells = new Map();
    const events = new Map();
    const observed = listeners.map(observe);
    const groups = new Map();
    for (const item of observed.filter(value => value.changed.size)) {
      const key = JSON.stringify([...item.changed].map(([name, { before, after }]) => [name, before, after]).sort());
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const lists = [...groups.values()];
    lists.forEach((group, index) => {
      const { changed, at } = group[0];
      for (const other of observed) {
        if (!group.includes(other) && [...other.access].some(key => changed.has(key))) {
          refuse(other.at, "Handlers that change or read the same state in different ways cannot be converted.", "unsupported-state-change");
        }
      }
      const details = new Set(group.filter(item => item.type).map(item => item.detail));
      if (details.size > 1) refuse(at, "The handlers report opposite values for the same state.");
      const activated = details.size ? [...details][0] : true;
      const state = { name: index ? "active" + (index + 1) : "active", initial: !activated, span: spanOf(at) };
      const owners = new Set(group.map(item => rootOf(item.node)));
      for (const [key, { owner, name, before, after }] of changed) {
        if (owner.variables) continue;
        owners.add(rootOf(owner));
        if (name !== "#text" && !flags.has(name) && (before === null || after === null)) {
          refuse(at, `Adding or removing '${name}' cannot be converted.`, "unsupported-state-change");
        }
        if (name === "#text" && (Array.isArray(before) || Array.isArray(after))) refuse(at);
        cells.set(key, { node: owner, name, state, values: activated ? [after, before] : [before, after] });
      }
      if (owners.size > 1) refuse(at, "The state is shared by separate components.", "unsupported-state-change");
      for (const item of group) item.state = state;
    });
    const parameters = new Map();
    for (const { node, name, state, type, at, animations } of observed) {
      const list = events.get(node) ?? [];
      if (list.some(item => item.name === name)) refuse(at, "An element can have one handler for each event.");
      const parameter = type && "on" + type.split(/[^A-Za-z0-9]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join("");
      if (parameter) {
        const signature = type + Boolean(state);
        if ((parameters.get(parameter) ?? signature) !== signature) refuse(at, `Different events produce the name '${parameter}'.`);
        parameters.set(parameter, signature);
      }
      list.push({ name, state, parameter, span: spanOf(at),
        animations: animations.map(({ at: place, ...item }) => ({ ...item, span: spanOf(place) })) });
      events.set(node, list);
    }
    return { cells, events, roots: [...new Set([...roots].map(rootOf))].filter(root => root.origin) };
  }

  function markTemplates(root) {
    for (const node of elements(root)) if (node.content) node.content.isTemplateContent = true;
  }

  try {
    if (file.parseDiagnostics.length) refuse(file, "The script has a syntax error.", "invalid-syntax");
    const env = createScope(null);
    for (const page of pages.values()) markTemplates(page.root);
    for (const node of file.statements) {
      if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue;
      const specifier = node.moduleSpecifier.text;
      const html = unit.imports.get(specifier);
      const clause = node.importClause;
      if (html && clause?.name && !clause.namedBindings) env.variables.set(clause.name.text, { value: { kind: "html", id: html }, isConst: true });
      else if (clause || !(/\.css$/.test(specifier) || unit.analyzed?.has(specifier))) {
        refuse(node, `Import '${specifier}' cannot be converted with this script.`);
      }
    }
    run(file.statements, env);
    for (const [closure, at] of deferred) call(closure, [], at);
    return summarize();
  } catch (error) {
    if (!error.isRefusal) throw error;
    return { diagnostic: error.diagnostic };
  }
}
