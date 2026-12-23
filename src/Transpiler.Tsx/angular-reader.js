import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const literal = value => ({ kind: "literal", value });
const choice = (condition, whenTrue, whenFalse) => ({ kind: "conditional", condition, whenTrue, whenFalse });
const absent = { kind: "absent" };
const isFlag = node => node && [ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.TrueKeyword].includes(node.kind);
const exported = node => node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
const script = (source, id) => ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const isText = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));

export const isAngularSource = (source, id) => script(source, id).statements.some(node =>
  ts.isImportDeclaration(node) && node.moduleSpecifier.text === "@angular/core");

export function scanAngularComponent(source, id, warn) {
  const file = script(source, id);
  if (file.parseDiagnostics.length) warn?.("invalid-syntax", id);
  const edges = [];
  const names = new Set();
  for (const node of file.statements) {
    if (ts.isClassDeclaration(node) && exported(node) && node.name) names.add(node.name.text);
    if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue;
    const spec = node.moduleSpecifier.text;
    if (spec === "@angular/core") continue;
    if (!node.importClause) edges.push({ spec, isEffect: true });
    const bindings = node.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) if (!item.isTypeOnly) {
        edges.push({ spec, original: item.propertyName?.text ?? item.name.text, local: item.name.text });
      }
    }
  }
  return { reader: "angular", evidence: ".component.ts", names, edges, hasStyles: false };
}

export function readAngularComponent(source, id, { resolveComponent } = {}) {
  const ng = require("@angular/compiler");
  const file = script(source, id);
  const declarations = file.statements.filter(node => ts.isClassDeclaration(node) && exported(node));
  const declaration = declarations[0];
  const exportName = declaration?.name?.text ?? "default";
  const componentId = "comp-0-" + exportName;
  const parameters = new Map(), states = new Map(), handlers = new Map(), children = new Map();
  const core = new Map(), imports = new Set(), names = new Set();
  const diagnostics = [];
  let selector, templateStart = 0, counter = 0, hasSlot = false;

  function span(node) {
    const start = node.sourceSpan ? templateStart + node.sourceSpan.start.offset : node.getStart(file);
    const end = node.sourceSpan ? templateStart + node.sourceSpan.end.offset : node.end;
    const first = file.getLineAndCharacterOfPosition(start);
    const last = file.getLineAndCharacterOfPosition(end);
    return { source: id, startLine: first.line + 1, startColumn: first.character + 1, endLine: last.line + 1, endColumn: last.character + 1 };
  }
  function fail(node, code) {
    const message = "Cannot convert Angular " + (node.sourceSpan ? node.constructor.name : ts.SyntaxKind[node.kind]) + ".";
    throw Object.assign(new Error(message), { diagnostic: { code, message, span: span(node) } });
  }
  function decorator(node) {
    const decorators = ts.getDecorators(node) ?? [];
    if (!decorators.length) return {};
    const call = decorators[0].expression;
    if (decorators.length !== 1 || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression) ||
        !core.has(call.expression.text) || call.questionDotToken) fail(node, "unsupported-decorator");
    return { name: core.get(call.expression.text), args: call.arguments };
  }
  function readScript() {
    if (file.parseDiagnostics.length) fail(file, "invalid-syntax");
    if (declarations.length !== 1 || !declaration.name || declaration.heritageClauses ||
        declaration.modifiers.some(m => !ts.isDecorator(m) && m.kind !== ts.SyntaxKind.ExportKeyword)) fail(file, "unsupported-script");
    for (const node of file.statements) {
      if (node === declaration || ts.isEmptyStatement(node)) continue;
      if (!ts.isImportDeclaration(node)) fail(node, "unsupported-script");
      const spec = node.moduleSpecifier.text;
      const clause = node.importClause;
      if (clause?.isTypeOnly || (!clause && spec.endsWith(".css"))) continue;
      if (!clause?.namedBindings || !ts.isNamedImports(clause.namedBindings) || clause.name) fail(node, "unsupported-import");
      for (const binding of clause.namedBindings.elements) {
        if (binding.isTypeOnly) continue;
        const local = binding.name.text;
        if (core.has(local) || imports.has(local) || local === exportName) fail(binding, "duplicate-name");
        if (spec === "@angular/core") core.set(local, binding.propertyName?.text ?? local);
        else if (spec.startsWith(".")) imports.add(local);
        else fail(binding, "unsupported-import");
      }
    }
    const dec = decorator(declaration);
    if (dec.name !== "Component" || dec.args.length !== 1 || !ts.isObjectLiteralExpression(dec.args[0])) {
      fail(declaration, "unsupported-decorator");
    }
    const meta = new Map();
    for (const field of dec.args[0].properties) {
      if (!ts.isPropertyAssignment(field) || !ts.isIdentifier(field.name) || meta.has(field.name.text)) fail(field, "unsupported-metadata");
      const name = field.name.text;
      if (["providers", "viewProviders"].includes(name)) fail(field, "unsupported-service");
      if (["styles", "styleUrls", "styleUrl", "encapsulation"].includes(name)) fail(field, "unsupported-encapsulation");
      if (!["selector", "template", "standalone", "imports"].includes(name)) fail(field, "unsupported-metadata");
      meta.set(name, field.initializer);
    }
    const tag = meta.get("selector"), template = meta.get("template");
    if (!isText(tag) || !/^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)+$/.test(tag.text)) fail(declaration, "unsupported-selector");
    selector = tag.text;
    if (meta.has("standalone") && meta.get("standalone").kind !== ts.SyntaxKind.TrueKeyword) fail(declaration, "unsupported-module");
    const list = meta.get("imports");
    if (list && !ts.isArrayLiteralExpression(list)) fail(list, "unsupported-import");
    for (const binding of list?.elements ?? []) {
      if (!ts.isIdentifier(binding) || !imports.has(binding.text)) fail(binding, "unsupported-directive");
      const child = resolveComponent?.(binding.text);
      if (!child?.selector || children.has(child.selector)) fail(binding, "external-component");
      children.set(child.selector, child);
    }
    if (!isText(template) || template.getText(file).slice(1, -1).replaceAll("\r\n", "\n") !== template.text) fail(declaration, "unsupported-template");
    templateStart = template.getStart(file) + 1;
    return template;
  }

  function member(node) {
    if (ts.isConstructorDeclaration(node)) fail(node, "unsupported-service");
    if (!node.name || !ts.isIdentifier(node.name) || names.has(node.name.text) ||
        node.modifiers?.some(m => !ts.isDecorator(m) && ![ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(m.kind))) {
      fail(node, "unsupported-member");
    }
    const name = node.name.text;
    names.add(name);
    const dec = decorator(node);
    if (ts.isMethodDeclaration(node) && !dec.name) return;
    if (!ts.isPropertyDeclaration(node)) fail(node, "unsupported-member");
    const init = node.initializer;
    if (!dec.name && isFlag(init)) {
      states.set(name, { name, initial: literal(init.kind === ts.SyntaxKind.TrueKeyword), span: span(node) });
      return;
    }
    if (dec.name === "Output" && !dec.args.length && init && ts.isNewExpression(init) &&
        ts.isIdentifier(init.expression) && core.get(init.expression.text) === "EventEmitter" &&
        !init.arguments?.length && init.typeArguments?.length === 1) {
      const type = init.typeArguments[0].kind;
      if (![ts.SyntaxKind.BooleanKeyword, ts.SyntaxKind.VoidKeyword].includes(type)) fail(node, "unsupported-output");
      const kind = type === ts.SyntaxKind.BooleanKeyword ? "flag-event" : "event";
      parameters.set(name, { name, kind, isRequired: false, defaultValue: absent, span: span(node) });
      return;
    }
    if (!dec.name && init && ts.isCallExpression(init) && core.get(init.expression.getText(file)) === "inject") fail(node, "unsupported-service");
    if (dec.name !== "Input" || dec.args.length > 1) fail(node, "unsupported-member");
    const [options] = dec.args;
    if (options) {
      if (!ts.isObjectLiteralExpression(options) || options.properties.length !== 1) fail(node, "unsupported-input");
      const [field] = options.properties;
      if (!ts.isPropertyAssignment(field) || field.name.getText(file) !== "required" ||
          field.initializer.kind !== ts.SyntaxKind.TrueKeyword) fail(node, "unsupported-input");
    }
    const kind = isFlag(init) || (!init && node.type?.kind === ts.SyntaxKind.BooleanKeyword) ? "flag"
      : isText(init) || (!init && node.type?.kind === ts.SyntaxKind.StringKeyword) ? "text" : null;
    if (!kind || Boolean(options) === Boolean(init) || (node.type &&
        node.type.kind !== (kind === "flag" ? ts.SyntaxKind.BooleanKeyword : ts.SyntaxKind.StringKeyword))) fail(node, "unsupported-input");
    const defaultValue = !init ? absent : kind === "flag" ? { kind: "literal-flag", value: init.kind === ts.SyntaxKind.TrueKeyword }
      : init.text ? { kind: "literal-text", value: init.text } : { kind: "empty" };
    parameters.set(name, { name, kind, isRequired: Boolean(options), defaultValue, span: span(node) });
  }

  function own(node) {
    return node && ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword ? node.name.text : null;
  }
  function method(node) {
    if (!node.body || node.parameters.length || node.asteriskToken || /^ng[A-Z]/.test(node.name.text)) fail(node, "opaque-handler");
    const body = node.body.statements;
    if (!body.length || body.length > 2 || !body.every(ts.isExpressionStatement)) fail(node, "opaque-handler");
    const update = body[0].expression;
    const toggle = ts.isBinaryExpression(update) && own(update.left);
    if (!states.has(toggle) || update.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPrefixUnaryExpression(update.right) || update.right.operator !== ts.SyntaxKind.ExclamationToken ||
        own(update.right.operand) !== toggle) fail(node, "opaque-handler");
    let handlerParameter = "";
    if (body.length === 2) {
      const call = body[1].expression;
      if (!ts.isCallExpression(call) || call.questionDotToken || call.arguments.length !== 1 ||
          own(call.arguments[0]) !== toggle || !ts.isPropertyAccessExpression(call.expression) ||
          call.expression.name.text !== "emit" || call.expression.questionDotToken) fail(node, "opaque-handler");
      handlerParameter = own(call.expression.expression);
      if (parameters.get(handlerParameter)?.kind !== "flag-event") fail(node, "opaque-handler");
    }
    handlers.set(node.name.text, { toggle, handlerParameter });
  }

  const field = expr => expr instanceof ng.PropertyRead && expr.receiver instanceof ng.ImplicitReceiver ? expr.name : null;
  function evaluate(expr, kind, node) {
    if (expr instanceof ng.LiteralPrimitive && typeof expr.value === (kind === "flag" ? "boolean" : "string")) {
      return literal(expr.value);
    }
    const name = field(expr);
    if (parameters.get(name)?.kind === kind || (kind === "flag" && states.has(name))) return { kind: "reference", name };
    if (kind === "flag" && expr instanceof ng.PrefixNot) return choice(evaluate(expr.expression, kind, node), literal(false), literal(true));
    if (kind === "flag" && expr instanceof ng.Binary && expr.operation === "===" &&
        expr.right instanceof ng.LiteralPrimitive && typeof expr.right.value === "string") {
      return { kind: "equals", value: evaluate(expr.left, "text", node), expected: expr.right.value };
    }
    if (expr instanceof ng.Conditional) {
      return choice(evaluate(expr.condition, "flag", node), evaluate(expr.trueExp, kind, node), evaluate(expr.falseExp, kind, node));
    }
    fail(node, "opaque-expression");
  }
  function event(node, target) {
    const { name } = node;
    const action = node.handler.ast;
    if (node.type !== ng.ParsedEventType.Regular || node.target || node.phase ||
        (target ? target.paramMeta.get(name)?.kind !== "event" : name !== "click") ||
        !(action instanceof ng.Call)) fail(node, "opaque-handler");
    const binding = handlers.get(field(action.receiver));
    if (binding && !action.args.length) return { name, ...binding, span: span(node) };
    if (!(action.receiver instanceof ng.PropertyRead) || action.receiver.name !== "emit") fail(node, "opaque-handler");
    const handlerParameter = field(action.receiver.receiver);
    const kind = parameters.get(handlerParameter)?.kind;
    if (!action.args.length && kind === "event") return { name, handlerParameter, span: span(node) };
    if (!target && kind === "flag-event" && action.args.length === 1 && action.args[0] instanceof ng.PrefixNot) {
      const toggle = field(action.args[0].expression);
      if (parameters.get(toggle)?.kind === "flag") return { name, handlerParameter, toggle, span: span(node) };
    }
    fail(node, "opaque-handler");
  }
  function attribute(node, target) {
    const { name } = node;
    const meta = target?.paramMeta.get(name);
    if (node.i18n || (target && !["flag", "text"].includes(meta?.kind))) fail(node, "unsupported-binding");
    if (node instanceof ng.TmplAstTextAttribute) {
      if ((!target && !/^(id|role|class|title|type|name|aria-[\w-]+|data-[\w-]+)$/.test(name)) ||
          meta?.kind === "flag") fail(node, "unsupported-binding");
      const value = node.value ? { kind: "literal-text", value: node.value } : { kind: "empty" };
      return { name, kind: "text", value, span: span(node) };
    }
    let kind;
    if (node.type === ng.BindingType.Property) {
      kind = meta?.kind ?? (["disabled", "hidden"].includes(name) ? "flag" : ["title", "class"].includes(name) ? "text" : null);
    } else if (!target && node.type === ng.BindingType.Attribute && /^aria-(pressed|expanded|hidden|disabled)$/.test(name)) kind = "flag";
    if (!kind) fail(node, "unsupported-binding");
    const expression = evaluate(node.value.ast, kind, node);
    return { name, kind, value: { kind: kind + "-expression", expression }, span: span(node) };
  }
  const common = node => ({ id: componentId + "-" + ++counter, span: span(node) });
  function lower(node) {
    if (node.i18n) fail(node, "unsupported-directive");
    if (node instanceof ng.TmplAstText) return [{ ...common(node), kind: "text", text: node.value }];
    if (node instanceof ng.TmplAstBoundText && node.value.ast instanceof ng.Interpolation) {
      const { strings, expressions } = node.value.ast;
      return strings.flatMap((text, index) => [
        ...text ? [{ ...common(node), kind: "text", text }] : [],
        ...index < expressions.length ? [{ ...common(node), kind: "expression", expression: evaluate(expressions[index], "text", node) }] : []
      ]);
    }
    if (node instanceof ng.TmplAstContent) {
      if (hasSlot || node.selector !== "*" || node.attributes.length) fail(node, "unsupported-slot");
      hasSlot = true;
      return [{ ...common(node), kind: "slot", name: "default", fallback: node.children.flatMap(lower) }];
    }
    if (!(node instanceof ng.TmplAstElement) || node.references.length) fail(node, "unsupported-directive");
    const target = children.get(node.name);
    if (!target && !/^(article|section|main|header|footer|aside|button|span|div|p|label|strong|em|small|h[1-6]|ul|ol|li|i|b)$/.test(node.name)) {
      fail(node, "external-component");
    }
    const attributes = [...node.attributes, ...node.inputs].map(item => attribute(item, target));
    const events = node.outputs.map(item => event(item, target));
    for (const group of [attributes, events]) {
      if (new Set(group.map(item => item.name)).size !== group.length) fail(node, "duplicate-name");
    }
    const content = node.children.flatMap(lower);
    const base = { ...common(node), attributes, events, children: content };
    if (!target) return [{ ...base, kind: "element", namespace: "html", tagName: node.name }];
    if (content.length && !target.hasSlot) fail(node, "unsupported-slot");
    for (const prop of target.paramMeta.values()) {
      if (prop.isRequired && !attributes.some(item => item.name === prop.name)) fail(node, "missing-parameter");
    }
    return [{ ...base, kind: "component", targetComponentId: target.candidate.id }];
  }

  let content = [];
  try {
    const template = readScript();
    for (const node of declaration.members) member(node);
    for (const node of declaration.members.filter(ts.isMethodDeclaration)) method(node);
    const parsed = ng.parseTemplate(template.getText(file).slice(1, -1), id, { preserveWhitespaces: false });
    if (parsed.errors?.length) fail(template, "invalid-template");
    if (parsed.styles.length || parsed.styleUrls.length) fail(template, "unsupported-encapsulation");
    if (/<\s*script\b/i.test(template.text) || !parsed.nodes.length) fail(template, "unsupported-template");
    content = [{ ...common(declaration), kind: "element", namespace: "html", tagName: selector,
      attributes: [], events: [], children: parsed.nodes.flatMap(lower) }];
  } catch (error) {
    if (!error.diagnostic) throw error;
    diagnostics.push(error.diagnostic);
  }
  const model = { id: componentId, exportName, parameters: [...parameters.values()],
    ...(states.size ? { states: [...states.values()] } : {}), content, diagnostics, span: span(declaration ?? file) };
  return {
    document: { componentSchemaVersion: 1, expressionSchemaVersion: 1, imports: [], components: [model], diagnostics: [] },
    targets: new Map([[exportName, { candidate: { id: id + "#" + componentId }, paramMeta: parameters,
      selector, hasSlot, slotNamespace: null, roots: content }]])
  };
}
