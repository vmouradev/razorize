import { createRequire } from "node:module";
import { booleanAttributes, pascal } from "./markup.js";

const require = createRequire(import.meta.url);
const literal = value => ({ kind: "literal", value });
const choose = (condition, yes, no) => ({ kind: "conditional", condition, whenTrue: yes, whenFalse: no });
const identifier = (node, name) => node?.type === "Identifier" && node.name === name;
const absent = { kind: "absent" };
const isCall = (node, name) => node?.type === "CallExpression" && !node.optional && identifier(node.callee, name);

function parseComponent(source, id) {
  try {
    return require("svelte/compiler").parse(source, { filename: id, modern: true });
  } catch (error) {
    throw Object.assign(new Error(error.message), {
      code: "syntax", line: error.start?.line ?? 1, column: (error.start?.column ?? 0) + 1
    });
  }
}

export function scanSvelteComponent(source, id, warn) {
  const edges = [];
  const result = { reader: "svelte", evidence: ".svelte", edges, names: new Set(["default"]), hasStyles: false };
  let ast;
  try {
    ast = parseComponent(source, id);
  } catch (error) {
    if (!warn) throw error;
    warn("invalid-syntax", id);
    return result;
  }
  for (const node of ast.instance?.content.body ?? []) {
    if (node.type !== "ImportDeclaration" || node.importKind === "type") continue;
    const spec = node.source.value;
    if (!node.specifiers.length) edges.push({ spec, isEffect: true });
    for (const item of node.specifiers) {
      if (item.importKind === "type") continue;
      const original = item.type === "ImportDefaultSpecifier" ? "default" : item.imported?.name;
      edges.push(original ? { spec, original, local: item.local.name } : { spec });
    }
  }
  return result;
}

export function readSvelteComponent(source, id, { resolveComponent } = {}) {
  const ast = parseComponent(source, id);
  const parameters = new Map();
  const states = new Map();
  const handlers = new Map();
  const imports = new Set();
  const names = new Set(["document", "CustomEvent"]);
  const diagnostics = [];
  const componentId = "comp-0-default";
  let sequence = 0;
  const lines = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") lines.push(i + 1);
  function position(offset) {
    let lo = 0, hi = lines.length;
    while (hi > lo + 1) {
      const mid = (hi + lo) >> 1;
      if (lines[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return [lo + 1, offset - lines[lo] + 1];
  }
  function span(node) {
    const [startLine, startColumn] = position(node.start);
    const [endLine, endColumn] = position(node.end);
    return { source: id, startLine, startColumn, endLine, endColumn };
  }
  function refuse(node, code) {
    throw Object.assign(new Error("Unsupported Svelte " + node.type + "."), { diagnostic: {
      code, message: "Cannot lower Svelte " + node.type + ".", span: span(node)
    } });
  }
  function claim(node) {
    if (node.type !== "Identifier" || !/^[a-zA-Z_]\w*$/.test(node.name) || names.has(node.name)) refuse(node, "unsupported-binding");
    names.add(node.name);
    return node.name;
  }
  function props(pattern) {
    const type = pattern.typeAnnotation?.typeAnnotation;
    if (pattern.type !== "ObjectPattern" || type?.type !== "TSTypeLiteral" ||
        type.members.length !== pattern.properties.length) refuse(pattern, "unsupported-prop-type");
    for (const prop of pattern.properties) {
      if (!prop.shorthand || prop.computed) refuse(prop, "unsupported-binding");
      const name = claim(prop.key);
      const member = type.members.find(({ type, computed, key }) =>
        type === "TSPropertySignature" && !computed && identifier(key, name));
      const annotation = member?.typeAnnotation?.typeAnnotation;
      let kind;
      if (annotation?.type === "TSBooleanKeyword") kind = "flag";
      else if (annotation?.type === "TSStringKeyword") kind = "text";
      else if (annotation?.type === "TSFunctionType" && !annotation.parameters.length &&
          annotation.typeAnnotation.typeAnnotation.type === "TSVoidKeyword" && !member.optional) kind = "event";
      else if (annotation?.type === "TSFunctionType" && annotation.parameters.length === 1 &&
          annotation.parameters[0].typeAnnotation?.typeAnnotation.type === "TSBooleanKeyword" &&
          annotation.typeAnnotation.typeAnnotation.type === "TSVoidKeyword" && !member.optional) kind = "flag-event";
      else refuse(prop, "unsupported-prop-type");
      const init = prop.value.type === "AssignmentPattern" && prop.value.right;
      let defaultValue = absent;
      if (init) {
        if (init.type !== "Literal") refuse(init, "opaque-default");
        if (kind === "flag" && typeof init.value === "boolean") defaultValue = { kind: "literal-flag", value: init.value };
        else if (kind === "text" && typeof init.value === "string") defaultValue = init.value
          ? { kind: "literal-text", value: init.value } : { kind: "empty" };
        else refuse(init, "opaque-default");
      } else if (member.optional) refuse(prop, "opaque-default");
      parameters.set(name, { name, kind, isRequired: !member.optional && !init, defaultValue, span: span(prop) });
    }
  }
  function handler(node) {
    const name = claim(node.id);
    const statements = node.body.body;
    if (node.async || node.generator || node.params.length || !statements.length || statements.length > 2 ||
        statements.some(s => s.type !== "ExpressionStatement")) refuse(node, "opaque-handler");
    const change = statements[0].expression;
    const toggle = change.left?.name;
    if (change.type !== "AssignmentExpression" || change.operator !== "=" || !states.has(toggle) ||
        change.right.type !== "UnaryExpression" || change.right.operator !== "!" ||
        !identifier(change.right.argument, toggle)) refuse(node, "opaque-handler");
    let handlerParameter = "";
    if (statements.length === 2) {
      const call = statements[1].expression;
      const target = call.callee;
      if (call.type !== "CallExpression" || call.optional || target.type !== "MemberExpression" ||
          target.optional || target.computed || !identifier(target.object, "document") ||
          !identifier(target.property, "dispatchEvent") || call.arguments.length !== 1) refuse(call, "opaque-handler");
      const event = call.arguments[0];
      if (event.type !== "NewExpression" || !identifier(event.callee, "CustomEvent") ||
          event.arguments.length !== 2) refuse(event, "opaque-handler");
      const [key, options] = event.arguments;
      const detail = options.properties?.[0];
      if (key.type !== "Literal" || typeof key.value !== "string" || !/^[a-zA-Z][\w-]*$/.test(key.value) ||
          options.type !== "ObjectExpression" || options.properties.length !== 1 || detail.kind !== "init" ||
          detail.computed || !identifier(detail.key, "detail") || !identifier(detail.value, toggle)) refuse(event, "opaque-handler");
      handlerParameter = "on" + pascal(key.value);
      if (names.has(handlerParameter)) refuse(event, "duplicate-name");
      names.add(handlerParameter);
      parameters.set(handlerParameter, { name: handlerParameter, kind: "flag-event", isRequired: false,
        defaultValue: absent, span: span(event) });
    }
    handlers.set(name, { toggle, handlerParameter });
  }
  function statement(node) {
    if (node.type === "ImportDeclaration") {
      if (node.importKind === "type") return;
      if (!node.specifiers.length && node.source.value.endsWith(".css")) return;
      if (node.specifiers.length !== 1 || node.specifiers[0].type !== "ImportDefaultSpecifier" ||
          !node.source.value.endsWith(".svelte")) refuse(node, "unsupported-import");
      imports.add(claim(node.specifiers[0].local));
      return;
    }
    if (node.type === "FunctionDeclaration") return handler(node);
    if (node.type !== "VariableDeclaration" || node.kind !== "let" || node.declarations.length !== 1) refuse(node, "unsupported-script");
    const { id: binding, init } = node.declarations[0];
    if (isCall(init, "$props") && !init.arguments.length && !parameters.size) return props(binding);
    if (!isCall(init, "$state") || init.arguments.length !== 1) refuse(node, "unsupported-state");
    const name = claim(binding);
    const initial = evaluate(init.arguments[0], "flag");
    if (!["reference", "literal"].includes(initial.kind) || states.has(initial.name)) refuse(node, "unsupported-state");
    states.set(name, { name, initial, span: span(node) });
  }
  function evaluate(node, kind) {
    if (node.type === "Literal" && typeof node.value === (kind === "flag" ? "boolean" : "string")) return literal(node.value);
    if (node.type === "Identifier" && (parameters.get(node.name)?.kind === kind || (kind === "flag" && states.has(node.name)))) {
      return { kind: "reference", name: node.name };
    }
    if (kind === "flag" && node.type === "UnaryExpression" && node.operator === "!") {
      return choose(evaluate(node.argument, "flag"), literal(false), literal(true));
    }
    if (kind === "flag" && node.type === "BinaryExpression" && node.operator === "===" &&
        node.right.type === "Literal" && typeof node.right.value === "string") {
      return { kind: "equals", value: evaluate(node.left, "text"), expected: node.right.value };
    }
    if (node.type === "ConditionalExpression") {
      return choose(evaluate(node.test, "flag"), evaluate(node.consequent, kind), evaluate(node.alternate, kind));
    }
    refuse(node, "opaque-expression");
  }
  function lower(node) {
    const common = { id: componentId + "-" + ++sequence, span: span(node) };
    if (node.type === "Text") return { ...common, kind: "text", text: node.data };
    if (node.type === "ExpressionTag") return { ...common, kind: "expression", expression: evaluate(node.expression, "text") };
    const isChild = node.type === "Component";
    if (!isChild && (node.type !== "RegularElement" || !/^[a-z][a-z0-9-]*$/.test(node.name) ||
        ["svg", "math", "script", "style", "template"].includes(node.name))) refuse(node, "unsupported-element");
    const target = isChild && imports.has(node.name) && resolveComponent?.(node.name);
    if (isChild && !target) refuse(node, "external-component");
    const events = [], attributes = [];
    for (const attr of node.attributes) {
      if (attr.type !== "Attribute") refuse(attr, "opaque-attribute");
      const name = attr.name;
      const meta = target && target.paramMeta.get(name);
      if (target && !meta) refuse(attr, "unknown-parameter");
      const part = Array.isArray(attr.value) && attr.value.length === 1 ? attr.value[0] : attr.value;
      const expr = part.type === "ExpressionTag" && part.expression;
      if (!target && name === "onclick" && expr.type === "ArrowFunctionExpression") {
        const call = expr.body;
        const arg = call.arguments?.[0];
        if (expr.async || expr.params.length || call.type !== "CallExpression" || call.optional ||
            call.callee.type !== "Identifier" || parameters.get(call.callee.name)?.kind !== "flag-event" ||
            call.arguments.length !== 1 || arg.type !== "UnaryExpression" || arg.operator !== "!" ||
            arg.argument.type !== "Identifier" || parameters.get(arg.argument.name)?.kind !== "flag")
          refuse(attr, "opaque-handler");
        events.push({ name: "click", handlerParameter: call.callee.name, toggle: arg.argument.name, span: span(attr) });
        continue;
      }
      if (meta?.kind === "flag-event") {
        if (expr.type !== "Identifier" || parameters.get(expr.name)?.kind !== "flag-event") refuse(attr, "opaque-handler");
        events.push({ name, handlerParameter: expr.name, span: span(attr) });
        continue;
      }
      if (meta?.kind === "event" || (!target && /^on/i.test(name))) {
        if ((!target && name !== "onclick") || expr.type !== "Identifier") refuse(attr, "opaque-handler");
        const action = handlers.get(expr.name) ?? (parameters.get(expr.name)?.kind === "event" && { handlerParameter: expr.name });
        if (!action) refuse(attr, "opaque-handler");
        events.push({ name: target ? name : "click", ...action, span: span(attr) });
        continue;
      }
      const flag = booleanAttributes.has(name) || name === "hidden";
      const kind = meta?.kind ?? (flag || (name.startsWith("aria-") && expr &&
        (states.has(expr.name) || parameters.get(expr.name)?.kind === "flag")) ? "flag" : "text");
      let value;
      if (part === true && kind === "flag") value = { kind: "literal-flag", value: true };
      else if (part.type === "Text" && kind === "text") value = part.data
        ? { kind: "literal-text", value: part.data } : { kind: "empty" };
      else if (expr) value = { kind: kind + "-expression", expression: evaluate(expr, kind) };
      else refuse(attr, "opaque-attribute");
      attributes.push({ name, kind, value, span: span(attr) });
    }
    const children = fragment(node.fragment);
    if (!target) return { ...common, kind: "element", namespace: "html", tagName: node.name, attributes, events, children };
    if (children.length) refuse(node, "unsupported-slot");
    for (const prop of target.paramMeta.values()) {
      if (prop.isRequired && !node.attributes.some(attr => attr.name === prop.name)) refuse(node, "missing-parameter");
    }
    return { ...common, kind: "component", targetComponentId: target.candidate.id, attributes, events, children };
  }
  function fragment(value) {
    return value.nodes.filter(node => node.type !== "Comment" &&
      !(node.type === "Text" && !node.data.trim() && /[\r\n]/.test(node.data))).map(lower);
  }

  let content = [];
  try {
    if (ast.module || ast.options) refuse(ast.module ?? ast.options, "unsupported-script");
    if (ast.css) refuse(ast.css, "unsupported-scoped-style");
    for (const node of ast.instance?.content.body ?? []) statement(node);
    content = fragment(ast.fragment);
    if (!content.length) refuse(ast, "missing-template");
  } catch (error) {
    if (!error.diagnostic) throw error;
    diagnostics.push(error.diagnostic);
  }
  const component = { id: componentId, exportName: "default", parameters: [...parameters.values()],
    ...(states.size ? { states: [...states.values()] } : {}), content, diagnostics, span: span(ast) };
  return {
    document: { componentSchemaVersion: 1, expressionSchemaVersion: 1, imports: [], components: [component], diagnostics: [] },
    targets: new Map([["default", { candidate: { id: id + "#" + componentId }, paramMeta: parameters,
      slotNamespace: null, roots: content.length === 1 && content[0].kind === "element" ? content : [] }]])
  };
}
