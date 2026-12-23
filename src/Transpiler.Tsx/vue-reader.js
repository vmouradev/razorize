import { createHash } from "node:crypto";
import { compileStyle, parse } from "@vue/compiler-sfc";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";
import ts from "typescript";
import { constantsOf, isAnimateCall, readAnimation, unwrapMotionCheck } from "./animation.js";
import { createGestures, isMotionProp, linkGestures, motionPackages, pointerEvents } from "./gesture.js";
import { booleanAttributes, pascal } from "./markup.js";
import { classifyPropType, collectTypeDeclarations } from "./react-reader.js";

const literal = value => ({ kind: "literal", value });
const reference = name => ({ kind: "reference", name });
const choose = (condition, whenTrue, whenFalse) => condition.kind === "literal" ? (condition.value ? whenTrue : whenFalse)
  : { kind: "conditional", condition, whenTrue, whenFalse };
const negate = value => choose(value, literal(false), literal(true));
const camel = text => text.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
const builtIn = new Set(["component", "Transition", "TransitionGroup", "Teleport", "KeepAlive", "Suspense"]);
const scopeId = id => "data-v-" + createHash("sha256").update(id).digest("hex").slice(0, 8);
const absent = { kind: "absent" };

function eventParameter(name) {
  const update = /^update:(.+)$/.exec(name);
  return update ? `on${pascal(update[1])}Changed` : "on" + pascal(name);
}

function parseFile(source, id) {
  const { descriptor, errors } = parse(source, { filename: id, sourceMap: false, ignoreEmpty: false });
  if (errors.length) {
    const [{ message, loc }] = errors;
    throw Object.assign(new Error(message), { code: "syntax", line: loc?.start.line ?? 1, column: loc?.start.column ?? 1 });
  }
  return descriptor;
}

function scopedCompounds(descriptor, id) {
  const compounds = [];
  const marker = scopeId(id);
  for (const block of descriptor.styles.filter(item => item.scoped && !item.src && [undefined, "css"].includes(item.lang))) {
    const result = compileStyle({ source: block.content, filename: id, id: marker, scoped: true });
    if (result.errors.length) continue;
    postcss.parse(result.code).walkRules(rule => {
      if (!rule.selector.includes(marker)) return;
      selectorParser().astSync(rule.selector).walkAttributes(node => {
        if (node.attribute !== marker) return;
        const siblings = node.parent.nodes;
        const index = siblings.indexOf(node);
        const start = siblings.findLastIndex((item, position) => position < index && item.type === "combinator") + 1;
        const end = siblings.findIndex((item, position) => position > index && item.type === "combinator");
        compounds.push(siblings.slice(start, end < 0 ? undefined : end));
      });
    });
  }
  return compounds;
}

function classesOf(expression) {
  if (expression.kind === "literal") return expression.value.split(/\s+/);
  if (expression.kind !== "conditional") return null;
  const [yes, no] = [classesOf(expression.whenTrue), classesOf(expression.whenFalse)];
  return yes && no && [...yes, ...no];
}

function canMatch(compound, { tagName, attributes }) {
  const possible = name => {
    const value = attributes.find(item => item.name === name)?.value;
    if (!value || value.kind === "empty") return [];
    return value.kind === "literal-text" ? value.value.split(/\s+/)
      : value.kind === "text-expression" ? classesOf(value.expression) : null;
  };
  return compound.every(node => {
    if (node.type === "tag") return node.value.toLowerCase() === tagName.toLowerCase();
    if (node.type !== "class" && node.type !== "id") return true;
    return possible(node.type)?.includes(node.value) ?? true;
  });
}

export function readVueStyles(source, id) {
  const diagnostics = [];
  const { styles } = parseFile(source, id);
  const sheets = styles.flatMap(block => {
    const { line, column } = block.loc.start;
    const report = message => {
      diagnostics.push({ code: "unsupported-style", message, line, column });
      return [];
    };
    if (block.src) return block.scoped ? report("A scoped style needs its rules inside the component.") : [];
    if (block.lang && block.lang !== "css") return report(`Style language '${block.lang}' cannot be converted.`);
    if (block.module) return report("CSS modules cannot be converted.");
    if (/\bv-bind\s*\(|:slotted\b|::v-/.test(block.content)) return report("This style depends on a Vue feature that cannot be converted.");
    const css = "\n".repeat(line - 1) + block.content;
    if (!block.scoped) return [{ source: id, css }];
    const result = compileStyle({ source: css, filename: id, id: scopeId(id), scoped: true });
    if (result.errors.length) return report("The scoped style is not valid CSS.");
    return [{ source: id, css: result.code }];
  });
  return { sheets, diagnostics };
}

export function readVueComponent(source, id, { resolveAsset, resolveComponent } = {}) {
  const descriptor = parseFile(source, id);
  const componentId = "comp-0-default";
  const diagnostics = [];
  const parameters = new Map();
  const elementIds = new Map();
  const animated = [];
  const events = new Map();
  const states = new Map();
  const identifiers = [];
  const bindings = new Map();
  const imports = new Map();
  const vueImports = new Map();
  const motionImports = new Map();
  const markup = descriptor.template;
  const hasScopedStyle = descriptor.styles.some(block => block.scoped);
  const script = descriptor.scriptSetup;
  const scriptStart = script?.loc.start ?? { line: 1, column: 1 };
  const file = ts.createSourceFile(id, script?.content ?? "", ts.ScriptTarget.Latest, true,
    script?.lang === "ts" ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const gestures = createGestures(file, (node, isWhole) =>
    isWhole && ts.isIdentifier(node) && bindings.get(node.text)?.kind === "element" ? bindings.get(node.text).name : null, true);
  const compounds = scopedCompounds(descriptor, id);
  const childRoots = new Map();
  let counter = 0;
  const nextId = prefix => `${componentId}-${prefix}-${++counter}`;

  function markupSpan({ loc }) {
    return { source: id, startLine: loc.start.line, startColumn: loc.start.column, endLine: loc.end.line, endColumn: loc.end.column };
  }

  function scriptSpan(node) {
    const place = position => {
      const { line, character } = file.getLineAndCharacterOfPosition(position);
      return [line + scriptStart.line, character + (line ? 1 : scriptStart.column)];
    };
    const [startLine, startColumn] = place(node.getStart(file));
    const [endLine, endColumn] = place(node.end);
    return { source: id, startLine, startColumn, endLine, endColumn };
  }

  const wholeSpan = markup ? markupSpan(markup) : { source: id, startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 };
  const warn = (code, message, span = wholeSpan) => diagnostics.push({ code, message, span });
  const opaque = (code, message, span) => ({ kind: "opaque", id: nextId("opaque"), diagnostic: { code, message, span }, span });

  function refuse(message, code = "opaque-expression") {
    throw Object.assign(new Error(message), { isRefusal: true, code });
  }

  function attempt(action, span) {
    try {
      return action();
    } catch (error) {
      if (!error.isRefusal) throw error;
      return { failure: { code: error.code, message: error.message, span } };
    }
  }

  function addParameter(propName, kind, { isRequired = false, defaultNode, node }) {
    const span = scriptSpan(node);
    if (!["text", "flag", "event", "flag-event", "text-list"].includes(kind) || !/^[A-Za-z_$][\w$]*$/.test(propName)) {
      warn("unsupported-prop-type", `Prop '${propName}' has an unsupported type.`, span);
      return;
    }
    let defaultValue = absent;
    const value = defaultNode && ts.skipOuterExpressions(defaultNode);
    if (kind === "flag") {
      if (value && ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(value.kind)) {
        warn("opaque-default", `Default for '${propName}' cannot be converted.`, span);
      }
      if (!isRequired) defaultValue = { kind: "literal-flag", value: value?.kind === ts.SyntaxKind.TrueKeyword };
    } else if (value && kind === "text" && ts.isStringLiteralLike(value)) {
      defaultValue = value.text ? { kind: "literal-text", value: value.text } : { kind: "empty" };
    } else if (value && !(ts.isIdentifier(value) && value.text === "undefined")) {
      warn("opaque-default", `Default for '${propName}' cannot be converted.`, span);
    }
    parameters.set(propName, { name: propName, kind, isRequired, defaultValue, span });
  }

  function readRuntimeProps(node) {
    if (ts.isArrayLiteralExpression(node)) {
      for (const item of node.elements) warn("unsupported-prop-type", `Prop ${item.getText(file)} needs a declared type.`, scriptSpan(item));
      return;
    }
    if (!ts.isObjectLiteralExpression(node)) refuse("The props declaration cannot be read.", "unsupported-macro");
    const constructors = { String: "text", Boolean: "flag" };
    for (const item of node.properties) {
      if (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteral(item.name))) {
        refuse("The props declaration cannot be read.", "unsupported-macro");
      }
      const propName = camel(item.name.text);
      const value = ts.skipOuterExpressions(item.initializer);
      if (ts.isIdentifier(value)) {
        addParameter(propName, constructors[value.text], { node: item });
        continue;
      }
      const fields = new Map(ts.isObjectLiteralExpression(value) ? value.properties.map(field => [field.name?.text, field.initializer]) : []);
      if (!fields.size || [...fields].some(([field, content]) => !content || !["type", "required", "default"].includes(field))) {
        warn("unsupported-prop-type", `Prop '${propName}' has an unsupported declaration.`, scriptSpan(item));
        continue;
      }
      const type = ts.skipOuterExpressions(fields.get("type") ?? value);
      let kind = ts.isIdentifier(type) ? constructors[type.text] : undefined;
      if (ts.isAsExpression(fields.get("type") ?? value)) {
        const { type: cast } = fields.get("type");
        const isPropType = ts.isTypeReferenceNode(cast) && cast.typeName.getText(file) === "PropType" && cast.typeArguments?.length === 1;
        kind = isPropType ? classifyPropType(cast.typeArguments[0], types).kind : undefined;
      }
      addParameter(propName, kind, { node: item, defaultNode: fields.get("default"),
        isRequired: fields.get("required")?.kind === ts.SyntaxKind.TrueKeyword });
    }
  }

  function membersOf(typeNode) {
    const resolved = ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) && !typeNode.typeArguments
      ? types.get(typeNode.typeName.text) : typeNode;
    if (!resolved || resolved.heritageClauses || !(ts.isTypeLiteralNode(resolved) || ts.isInterfaceDeclaration(resolved))) {
      refuse("The declared type cannot be read.", "unsupported-macro");
    }
    return resolved.members;
  }

  function readProps(call, defaults) {
    const [argument] = call.arguments;
    const [typeNode] = call.typeArguments ?? [];
    if (typeNode) {
      for (const member of membersOf(typeNode)) {
        if (!ts.isPropertySignature(member) || !(ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
          refuse("The declared type cannot be read.", "unsupported-macro");
        }
        const propName = camel(member.name.text);
        const defaultNode = defaults?.get(propName);
        addParameter(propName, classifyPropType(member.type, types).kind,
          { node: member, defaultNode, isRequired: !member.questionToken && !defaultNode });
      }
    } else if (argument) {
      readRuntimeProps(ts.skipOuterExpressions(argument));
      for (const [propName, value] of defaults ?? []) {
        const parameter = parameters.get(propName);
        if (parameter) addParameter(propName, parameter.kind, { node: value, defaultNode: value });
      }
    }
  }

  function declareEvent(event, kind, span) {
    const parameter = eventParameter(event);
    const known = events.get(parameter);
    if (known && known.event !== event) refuse(`Different events produce the name '${parameter}'.`, "opaque-handler");
    if (known?.kind && kind && known.kind !== kind) refuse(`Event '${event}' is sent with different values.`, "opaque-handler");
    events.set(parameter, { event, kind: known?.kind ?? kind, span: known?.span ?? span });
    return parameter;
  }

  function readEmits(call) {
    const [argument] = call.arguments;
    const [typeNode] = call.typeArguments ?? [];
    const payloadKind = payload => payload.length === 0 ? "event"
      : payload.length === 1 && classifyPropType(payload[0], types).kind === "flag" ? "flag-event" : null;
    const declare = (event, kind, node) => {
      if (kind === null) warn("unsupported-event", `Event '${event}' has a value that cannot be converted.`, scriptSpan(node));
      else declareEvent(event, kind, scriptSpan(node));
    };
    if (typeNode) {
      const members = ts.isFunctionTypeNode(typeNode) ? [typeNode] : membersOf(typeNode);
      for (const member of members) {
        if (ts.isPropertySignature(member) && ts.isTupleTypeNode(member.type)) {
          declare(member.name.text, payloadKind(member.type.elements.map(item => ts.isNamedTupleMember(item) ? item.type : item)), member);
        } else if (ts.isCallSignatureDeclaration(member) || ts.isFunctionTypeNode(member)) {
          const [first, ...others] = member.parameters;
          const options = first && (ts.isUnionTypeNode(first.type) ? first.type.types : [first.type]);
          if (!options?.every(item => ts.isLiteralTypeNode(item) && ts.isStringLiteral(item.literal))) {
            refuse("The events declaration cannot be read.", "unsupported-macro");
          }
          for (const item of options) declare(item.literal.text, payloadKind(others.map(parameter => parameter.type)), member);
        } else refuse("The events declaration cannot be read.", "unsupported-macro");
      }
    } else if (argument && ts.isArrayLiteralExpression(argument) && argument.elements.every(ts.isStringLiteralLike)) {
      for (const item of argument.elements) declareEvent(item.text, undefined, scriptSpan(item));
    } else if (argument) refuse("The events declaration cannot be read.", "unsupported-macro");
  }

  const types = collectTypeDeclarations(file);

  const calls = (node, macro) => node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === macro;
  const isVueCall = (node, original) => node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
    vueImports.get(node.expression.text) === original;

  function readPropsCall(node, extraDefaults) {
    if (calls(node, "defineProps")) {
      readProps(node, extraDefaults);
      return true;
    }
    if (!calls(node, "withDefaults") || !calls(node.arguments[0], "defineProps") || !ts.isObjectLiteralExpression(node.arguments[1])) return false;
    readProps(node.arguments[0], new Map(node.arguments[1].properties.map(item => {
      if (!ts.isPropertyAssignment(item) || ts.isComputedPropertyName(item.name)) refuse("The defaults cannot be read.", "unsupported-macro");
      return [camel(item.name.text), item.initializer];
    })));
    return true;
  }

  function readDeclaration(item) {
    const value = item.initializer && ts.skipOuterExpressions(item.initializer);
    if (ts.isObjectBindingPattern(item.name)) {
      const defaults = new Map();
      const aliases = [];
      for (const element of item.name.elements) {
        if (element.dotDotDotToken || !ts.isIdentifier(element.name) || (element.propertyName && !ts.isIdentifier(element.propertyName))) {
          refuse("The props declaration cannot be read.", "unsupported-macro");
        }
        const propName = (element.propertyName ?? element.name).text;
        if (element.initializer) defaults.set(propName, element.initializer);
        aliases.push([element.name.text, propName]);
      }
      if (!calls(value, "defineProps") || !readPropsCall(value, defaults)) refuse("This declaration cannot be converted.", "unsupported-script");
      for (const [local, propName] of aliases) bindings.set(local, { kind: "prop", name: propName });
      return;
    }
    const local = item.name.text;
    if (readPropsCall(value)) bindings.set(local, { kind: "props" });
    else if (calls(value, "defineEmits")) {
      readEmits(value);
      bindings.set(local, { kind: "emit" });
    } else if (value && ts.isIdentifier(item.name) && (isVueCall(value, "useTemplateRef") && value.arguments.length === 1 && ts.isStringLiteralLike(value.arguments[0]) ||
      (isVueCall(value, "ref") || isVueCall(value, "shallowRef")) && (!value.arguments.length || value.arguments[0].kind === ts.SyntaxKind.NullKeyword))) {
      bindings.set(local, { kind: "element", name: isVueCall(value, "useTemplateRef") ? value.arguments[0].text : local });
    } else if (isVueCall(value, "ref") && value.arguments.length === 1) {
      const initial = evaluate(value.arguments[0], new Map(), false);
      if (initial.type !== "flag") refuse("Only a boolean state can be converted.", "unsupported-state");
      states.set(local, { name: local, initial: initial.expression, span: scriptSpan(item) });
      bindings.set(local, { kind: "state", name: local });
    } else if (isVueCall(value, "computed") && value.arguments.length === 1 && ts.isArrowFunction(value.arguments[0]) &&
      !value.arguments[0].parameters.length && !ts.isBlock(value.arguments[0].body)) {
      bindings.set(local, { kind: "computed", node: value.arguments[0].body });
    } else if (isVueCall(value, "useId") && !value.arguments.length) {
      identifiers.push({ name: local, span: scriptSpan(item) });
      bindings.set(local, { kind: "value", value: { type: "text", expression: reference(local) } });
    } else if (value && ts.isIdentifier(item.name) && ts.isCallExpression(value) && ts.isIdentifier(value.expression) &&
      /^use[A-Z]/.test(motionImports.get(value.expression.text) ?? "")) {
      gestures.declare(local, motionImports.get(value.expression.text), value);
      bindings.set(local, { kind: "motion" });
    } else if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))) bindings.set(local, { kind: "function", node: value });
    else if (value && ts.isStringLiteralLike(value) && item.parent.flags & ts.NodeFlags.Const) {
      bindings.set(local, { kind: "value", value: { type: "text", expression: literal(value.text) } });
    } else if (value && item.parent.flags & ts.NodeFlags.Const &&
      (ts.isNumericLiteral(value) || ts.isArrayLiteralExpression(value) || ts.isObjectLiteralExpression(value))) {
      bindings.set(local, { kind: "data" });
    } else if (value && ts.isCallExpression(value)) {
      refuse(`Call '${value.expression.getText(file)}' cannot be converted.`, "unsupported-effect");
    } else refuse("This declaration cannot be converted.", "unsupported-script");
  }

  function readStatement(node) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEmptyStatement(node)) return;
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const specifier = node.moduleSpecifier.text;
      if (clause?.isTypeOnly || (!clause && /\.css$/i.test(specifier))) return;
      if (!clause) refuse(`Import '${specifier}' runs code that cannot be converted.`, "unsupported-script");
      const named = clause.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
      if (clause.name) imports.set(clause.name.text, specifier);
      for (const item of named) {
        if (item.isTypeOnly) continue;
        if (specifier === "vue") vueImports.set(item.name.text, (item.propertyName ?? item.name).text);
        else imports.set(item.name.text, specifier);
        if (motionPackages.has(specifier)) motionImports.set(item.name.text, (item.propertyName ?? item.name).text);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name) bindings.set(node.name.text, { kind: "function", node });
    else if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(readDeclaration);
    else if (ts.isExpressionStatement(node)) {
      const call = ts.skipOuterExpressions(node.expression);
      if (readPropsCall(call)) return;
      if (calls(call, "defineEmits")) return readEmits(call);
      if (calls(call, "defineSlots")) return;
      const options = calls(call, "defineOptions") && call.arguments[0];
      if (options && ts.isObjectLiteralExpression(options) && options.properties.every(item => item.name?.getText(file) === "name")) return;
      if (ts.isCallExpression(call)) {
        const callee = call.expression.getText(file);
        refuse(`Call '${callee}' cannot be converted.`, /^define[A-Z]/.test(callee) ? "unsupported-macro" : "unsupported-effect");
      }
      refuse("This statement cannot be converted.", "unsupported-script");
    } else refuse("This statement cannot be converted.", "unsupported-script");
    return undefined;
  }

  function parseCode(content, kind = "expression") {
    const text = kind === "expression" ? `(${content}\n)` : content;
    const parsed = ts.createSourceFile("expression.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    if (parsed.parseDiagnostics.length) refuse("The expression has a syntax error.");
    if (kind !== "expression") return parsed.statements;
    if (parsed.statements.length !== 1 || !ts.isExpressionStatement(parsed.statements[0])) refuse("Unsupported expression preserved as opaque.");
    return parsed.statements[0].expression;
  }

  function readParameter(propName) {
    const parameter = parameters.get(propName);
    if (!parameter || !["text", "flag"].includes(parameter.kind)) refuse(`Value '${propName}' cannot be used in this expression.`);
    return { type: parameter.kind, expression: reference(propName),
      isOptional: parameter.kind === "text" && !parameter.isRequired && parameter.defaultValue === absent };
  }

  function readName(local, scope, isTemplate, depth) {
    if (scope.has(local)) return scope.get(local);
    const binding = bindings.get(local);
    if (binding?.kind === "prop") return readParameter(binding.name);
    if (binding?.kind === "value") return binding.value;
    if (isTemplate && binding?.kind === "state") return { type: "flag", expression: reference(binding.name) };
    if (isTemplate && binding?.kind === "computed") return evaluate(binding.node, new Map(), false, depth + 1);
    if (isTemplate && !binding && parameters.has(local)) return readParameter(local);
    const asset = isTemplate && !binding && imports.has(local) && resolveAsset?.(imports.get(local));
    if (asset) return { type: "text", expression: literal(asset) };
    return refuse(`Unresolved identifier '${local}'.`);
  }

  function toText(value) {
    if (value.type === "flag") return choose(value.expression, literal("true"), literal("false"));
    if (value.isOptional) refuse("The text depends on an optional value.");
    return value.expression;
  }

  function join(left, right) {
    if (left.kind === "literal" && right.kind === "literal") return literal(left.value + right.value);
    if (left.kind === "literal" && !left.value) return right;
    if (right.kind === "literal" && !right.value) return left;
    return { kind: "concat", left, right };
  }

  function evaluate(input, scope, isTemplate, depth = 1) {
    if (depth > 24) refuse("Expression exceeds the supported depth.", "depth");
    const node = ts.skipOuterExpressions(input);
    const visit = child => evaluate(child, scope, isTemplate, depth + 1);
    const flag = child => {
      const value = visit(child);
      return value.type === "flag" ? value.expression : refuse("Only boolean conditions can be converted.");
    };
    if (ts.isStringLiteralLike(node)) return { type: "text", expression: literal(node.text) };
    if (ts.isNumericLiteral(node)) return { type: "text", isNumber: true, expression: literal(node.text) };
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
      return { type: "flag", expression: literal(node.kind === ts.SyntaxKind.TrueKeyword) };
    }
    if (ts.isIdentifier(node)) return readName(node.text, scope, isTemplate, depth);
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && !node.questionDotToken && !scope.has(node.expression.text)) {
      const binding = bindings.get(node.expression.text);
      if (binding?.kind === "props" || (isTemplate && !binding && node.expression.text === "$props")) return readParameter(node.name.text);
      if (!isTemplate && node.name.text === "value") {
        if (binding?.kind === "state") return { type: "flag", expression: reference(binding.name) };
        if (binding?.kind === "computed") return evaluate(binding.node, new Map(), false, depth + 1);
      }
    }
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.ExclamationToken) return { type: "flag", expression: negate(flag(node.operand)) };
      if (node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
        return { type: "text", isNumber: true, expression: literal(String(-Number(node.operand.text))) };
      }
    }
    if (ts.isConditionalExpression(node)) {
      const condition = flag(node.condition);
      const [yes, no] = [visit(node.whenTrue), visit(node.whenFalse)];
      if (yes.type !== no.type) refuse("Both results of a condition need the same type.");
      return { type: yes.type, expression: choose(condition, yes.expression, no.expression), isOptional: yes.isOptional || no.isOptional };
    }
    if (ts.isTemplateExpression(node)) {
      return { type: "text", expression: node.templateSpans.reduce((text, part) =>
        join(join(text, toText(visit(part.expression))), literal(part.literal.text)), literal(node.head.text)) };
    }
    if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken: { kind } } = node;
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return { type: "flag", expression: choose(flag(left), flag(right), literal(false)) };
      if (kind === ts.SyntaxKind.BarBarToken) return { type: "flag", expression: choose(flag(left), literal(true), flag(right)) };
      const values = [visit(left), visit(right)];
      const isEqual = kind === ts.SyntaxKind.EqualsEqualsEqualsToken;
      if (isEqual || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        const known = values.findIndex(item => item.type === "text" && item.expression.kind === "literal");
        const other = values[1 - known];
        if (known < 0 || other.type !== "text" || values.some(item => item.isNumber)) refuse("Unsupported comparison.");
        const result = other.expression.kind === "literal" ? literal(other.expression.value === values[known].expression.value)
          : { kind: "equals", value: other.expression, expected: values[known].expression.value };
        return { type: "flag", expression: isEqual ? result : negate(result) };
      }
      if (kind === ts.SyntaxKind.PlusToken && values.some(item => item.type === "text" && !item.isNumber)) {
        return { type: "text", expression: join(toText(values[0]), toText(values[1])) };
      }
    }
    return refuse("Unsupported expression preserved as opaque.");
  }

  function readClass(node, scope, depth = 1) {
    const input = ts.skipOuterExpressions(node);
    const condition = child => {
      const value = evaluate(child, scope, true);
      return value.type === "flag" ? value.expression : refuse("Only boolean conditions can be converted.");
    };
    if (depth > 8) refuse("Expression exceeds the supported depth.", "depth");
    if (ts.isArrayLiteralExpression(input)) return input.elements.flatMap(item => readClass(item, scope, depth + 1));
    if (ts.isObjectLiteralExpression(input)) {
      return input.properties.map(item => {
        const isShorthand = ts.isShorthandPropertyAssignment(item);
        if (!isShorthand && (!ts.isPropertyAssignment(item) || ts.isComputedPropertyName(item.name))) refuse("Unsupported class expression.");
        return choose(condition(isShorthand ? item.name : item.initializer), literal(item.name.text), literal(""));
      });
    }
    const value = evaluate(input, scope, true);
    return value.type === "text" ? [value.isOptional ? refuse("The class depends on an optional value.") : value.expression]
      : refuse("Unsupported class expression.");
  }

  function joinClasses(parts) {
    let budget = 64;
    function build(index, text) {
      if (--budget < 0) refuse("Too many class combinations.");
      if (index === parts.length) return literal(text);
      const part = parts[index];
      if (part.kind === "conditional") {
        const rest = parts.slice(index + 1);
        const branch = value => joinClasses([literal(text), value, ...rest]);
        return choose(part.condition, branch(part.whenTrue), branch(part.whenFalse));
      }
      if (part.kind === "literal") return build(index + 1, [text, part.value.trim().replace(/\s+/g, " ")].filter(Boolean).join(" "));
      const rest = joinClasses(parts.slice(index + 1));
      const tail = rest.kind === "literal" ? literal(rest.value && " " + rest.value) : refuse("Unsupported class expression.");
      return join(join(literal(text && text + " "), part), tail);
    }
    return build(0, "");
  }

  function analyzeHandler(content, scope) {
    const current = new Map();
    const operations = [];
    let isMotionReducible = false;
    let steps = 0;

    function flagOf(node, env, isTemplate) {
      const input = ts.skipOuterExpressions(node);
      if (ts.isPrefixUnaryExpression(input) && input.operator === ts.SyntaxKind.ExclamationToken) {
        const value = flagOf(input.operand, env, isTemplate);
        return { ...value, isNegated: !value.isNegated };
      }
      if (ts.isIdentifier(input) && env.has(input.text)) return env.get(input.text) ?? refuse("The handler uses its event argument.", "opaque-handler");
      const { type, expression } = evaluate(input, new Map(), isTemplate);
      if (type !== "flag" || expression.kind !== "reference") refuse("The handler depends on a value that cannot be converted.", "opaque-handler");
      return current.get(expression.name) ?? { name: expression.name, isNegated: false };
    }

    function send(event, payload, env, isTemplate) {
      operations.push({ kind: "send", event, value: payload && flagOf(payload, env, isTemplate) });
    }

    function invoke(node, env, isTemplate) {
      const input = ts.skipOuterExpressions(node);
      if (++steps > 200) refuse("The handler is too long to convert.", "opaque-handler");
      if (ts.isBinaryExpression(input) && input.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = ts.skipOuterExpressions(input.left);
        const local = isTemplate ? target : ts.isPropertyAccessExpression(target) && target.name.text === "value" ? target.expression : null;
        const binding = local && ts.isIdentifier(local) && !env.has(local.text) && !scope.has(local.text) && bindings.get(local.text);
        if (binding?.kind !== "state") refuse("The handler changes something other than a boolean state.", "opaque-handler");
        const value = flagOf(input.right, env, isTemplate);
        const before = current.get(binding.name) ?? { name: binding.name, isNegated: false };
        if (value.name !== before.name || value.isNegated === before.isNegated) {
          refuse("Only a state that alternates can be converted.", "unsupported-state-change");
        }
        current.set(binding.name, value);
        operations.push({ kind: "toggle", state: binding.name });
        return;
      }
      if (!ts.isCallExpression(input)) refuse("The handler cannot be converted.", "opaque-handler");
      const owner = isAnimateCall(input);
      if (owner) {
        const local = isTemplate ? owner : ts.isPropertyAccessExpression(owner) && owner.name.text === "value" ? ts.skipOuterExpressions(owner.expression) : owner;
        const binding = ts.isIdentifier(local) && !env.has(local.text) && !scope.has(local.text) && (isTemplate || local !== owner) && bindings.get(local.text);
        if (binding?.kind !== "element") refuse("The animated element cannot be found.", "unsupported-animation");
        const animation = { targetElementId: "", ...readAnimation(input, constantsOf(file)), isMotionReducible };
        operations.push({ kind: "animate", name: binding.name, animation });
        return;
      }
      const callee = ts.skipOuterExpressions(input.expression);
      const [first, second] = input.arguments;
      if (ts.isIdentifier(callee)) {
        const binding = env.has(callee.text) || scope.has(callee.text) ? null : bindings.get(callee.text);
        if (binding?.kind === "emit" || (isTemplate && callee.text === "$emit" && !binding)) {
          if (!first || !ts.isStringLiteralLike(first) || input.arguments.length > 2) refuse("The event cannot be read.", "opaque-handler");
          send(first.text, second, env, isTemplate);
          return;
        }
        if (binding?.kind === "function" && !input.arguments.length) {
          runFunction(binding.node, false);
          return;
        }
      }
      const event = first && ts.skipOuterExpressions(first);
      if (!isTemplate && callee.getText() === "document.dispatchEvent" && !bindings.has("document") && input.arguments.length === 1 &&
        ts.isNewExpression(event) && ["CustomEvent", "Event"].includes(event.expression.getText()) &&
        event.arguments?.length && ts.isStringLiteralLike(event.arguments[0])) {
        const options = event.arguments[1];
        const properties = options ? (ts.isObjectLiteralExpression(options) ? options.properties : refuse("The event cannot be read.", "opaque-handler")) : [];
        if (!properties.every(item => ts.isPropertyAssignment(item) && ["detail", "bubbles", "composed"].includes(item.name.text))) {
          refuse("The event cannot be read.", "opaque-handler");
        }
        send(event.arguments[0].text, properties.find(item => item.name.text === "detail")?.initializer, env, isTemplate);
        return;
      }
      refuse("The handler calls something that cannot be converted.", "opaque-handler");
    }

    function runStatements(statements, env, isTemplate) {
      for (const node of statements) {
        const guarded = isTemplate || isMotionReducible ? null : unwrapMotionCheck(node);
        if (guarded) {
          const before = operations.length;
          isMotionReducible = true;
          runStatements(guarded, env, isTemplate);
          isMotionReducible = false;
          if (operations.slice(before).some(item => item.kind !== "animate")) refuse("Only an animation can depend on the motion preference.", "unsupported-animation");
        } else if (ts.isExpressionStatement(node)) invoke(node.expression, env, isTemplate);
        else if (ts.isVariableStatement(node) && node.declarationList.flags & ts.NodeFlags.Const) {
          for (const item of node.declarationList.declarations) {
            if (!ts.isIdentifier(item.name) || !item.initializer) refuse("The handler cannot be converted.", "opaque-handler");
            env.set(item.name.text, flagOf(item.initializer, env, isTemplate));
          }
        } else if (!ts.isEmptyStatement(node)) refuse("The handler cannot be converted.", "opaque-handler");
      }
    }

    function runFunction(node, isTemplate) {
      if (++steps > 200 || node.modifiers?.length || node.asteriskToken) refuse("The handler cannot be converted.", "opaque-handler");
      const env = new Map(node.parameters.map(item => ts.isIdentifier(item.name) && !item.dotDotDotToken ? [item.name.text, null]
        : refuse("The handler cannot be converted.", "opaque-handler")));
      if (ts.isBlock(node.body)) runStatements(node.body.statements, env, isTemplate);
      else invoke(node.body, env, isTemplate);
    }

    const statements = parseCode(content, "statements");
    const only = statements.length === 1 && ts.isExpressionStatement(statements[0]) && ts.skipOuterExpressions(statements[0].expression);
    if (only && ts.isIdentifier(only)) {
      const binding = scope.has(only.text) ? null : bindings.get(only.text);
      if (binding?.kind !== "function") refuse(`Handler '${only.text}' cannot be converted.`, "opaque-handler");
      runFunction(binding.node, false);
    } else if (only && (ts.isArrowFunction(only) || ts.isFunctionExpression(only))) runFunction(only, true);
    else runStatements(statements, new Map([["$event", null]]), true);

    const toggles = operations.filter(item => item.kind === "toggle");
    const sent = operations.filter(item => item.kind === "send");
    if (toggles.length > 1 || sent.length > 1 || !operations.length) refuse("The handler must have one effect that can be converted.", "opaque-handler");
    const [message] = sent;
    const animations = operations.filter(item => item.kind === "animate");
    if (toggles.length) {
      const { state } = toggles[0];
      if (message && !(message.value?.name === state && message.value.isNegated)) {
        refuse("The event value must follow the changed state.", "opaque-handler");
      }
      return { toggle: state, message, animations };
    }
    if (!message?.value) return { message, animations };
    if (states.has(message.value.name) || !message.value.isNegated) refuse("The event value cannot be converted.", "opaque-handler");
    return { toggle: message.value.name, message, animations };
  }

  function lowerHandler(directive, eventName, scope, span) {
    const { toggle, message, animations } = analyzeHandler(directive.exp?.content ?? "", scope);
    const handlerParameter = message ? declareEvent(message.event, message.value ? "flag-event" : "event", span) : "";
    for (const { name, animation } of animations) {
      animation.span = span;
      animated.push([name, animation]);
    }
    return { name: eventName, handlerParameter, ...(toggle ? { toggle } : {}),
      ...(animations.length ? { animations: animations.map(item => item.animation) } : {}), span };
  }

  function lowerValue(attributeName, value, isHtml, span) {
    const isFlagAttribute = isHtml && (booleanAttributes.has(attributeName) || attributeName === "hidden");
    if (isFlagAttribute && value.type !== "flag") refuse(`Attribute '${attributeName}' needs a boolean.`, "opaque-attribute");
    const { expression } = value;
    if (value.type === "flag") {
      return { name: attributeName, kind: "flag", span, value: expression.kind === "literal"
        ? { kind: "literal-flag", value: expression.value } : { kind: "flag-expression", expression } };
    }
    return { name: attributeName, kind: "text", span, value: { kind: "text-expression", expression } };
  }

  function opaqueAttribute(name, failure) {
    return { name, kind: "text", value: { kind: "opaque", diagnostic: failure }, span: failure.span };
  }

  function valueOf(directive, scope) {
    const content = directive.exp?.content ?? camel(directive.arg.content);
    return evaluate(parseCode(content), scope, true);
  }

  const structural = new Set(["if", "else-if", "else", "for", "slot"]);

  function lowerProps(node, scope, target) {
    const attributes = [];
    const bound = [];
    const classes = [];
    let classSpan;
    let show = null;
    let style = null;
    let text = null;
    const isHtml = node.ns === 0;
    for (const item of node.props) {
      const span = markupSpan(item);
      const failed = attempt(() => {
        if (item.type === 6) {
          const value = item.value?.content ?? "";
          if (item.name === "ref" && !target && !scope.size && !elementIds.has(value) &&
            [...bindings.values()].some(binding => binding.kind === "element" && binding.name === value)) {
            elementIds.set(value, null);
            return null;
          }
          if (["ref", "key", "is"].includes(item.name) || /^on/i.test(item.name)) refuse(`Attribute '${item.name}' cannot be converted.`, "unsupported-attribute");
          if (target) {
            const parameter = target.paramMeta.get(camel(item.name));
            if (!parameter || !["text", "flag"].includes(parameter.kind)) {
              refuse(`Attribute '${item.name}' is not declared by the component and would go to its root element.`, "fallthrough-attribute");
            }
            if (parameter.kind === "flag" && value && value !== item.name) refuse(`Attribute '${item.name}' needs a boolean.`, "opaque-attribute");
            attributes.push(lowerValue(parameter.name, parameter.kind === "flag" ? { type: "flag", expression: literal(true) }
              : { type: "text", expression: literal(value) }, false, span));
          } else if (item.name === "class") {
            classes.unshift(literal(value));
            classSpan ??= span;
          } else if (item.name === "style") style = { value, span };
          else if (isHtml && (booleanAttributes.has(item.name) || item.name === "hidden")) {
            attributes.push({ name: item.name, kind: "flag", value: { kind: "literal-flag", value: true }, span });
          } else {
            const isResource = ["src", "poster"].includes(item.name) ||
              (/^(?:xlink:)?href$/.test(item.name) && ["image", "use", "feImage"].includes(node.tag));
            const resolved = (isResource && value && !value.startsWith("#") && resolveAsset?.(value)) || value;
            attributes.push({ name: item.name, kind: "text", span, value: resolved ? { kind: "literal-text", value: resolved } : { kind: "empty" } });
          }
          return null;
        }
        if (structural.has(item.name) || item.name === "cloak" || (item.name === "bind" && item.arg?.content === "key" && node.isListItem)) return null;
        if (item.modifiers.length) refuse(`Modifier '${item.modifiers[0].content}' cannot be converted.`, "unsupported-modifier");
        if (item.arg && !item.arg.isStatic) refuse("A dynamic name cannot be converted.", "unsupported-directive");
        const argument = item.arg?.content;
        if (item.name === "on" && argument) {
          if (target) {
            const parameter = eventParameter(argument);
            const kind = target.paramMeta.get(parameter)?.kind;
            if (!kind) refuse(`Event '${argument}' is not declared by the component.`, "fallthrough-attribute");
            const binding = lowerHandler(item, parameter, scope, span);
            const isForwarded = !binding.toggle && kind === "event";
            if (!isForwarded && !(binding.toggle && kind === "event")) refuse(`Event '${argument}' has a value that cannot be received.`, "opaque-handler");
            bound.push(binding);
          } else {
            const binding = lowerHandler(item, argument.toLowerCase(), scope, span);
            if (binding.toggle && binding.name !== "click") refuse("Only a click can change the state.", "opaque-handler");
            if (bound.some(other => other.name === binding.name)) refuse("An element can have one handler for each event.", "opaque-handler");
            bound.push(binding);
          }
        } else if (item.name === "bind" && argument) {
          if (["key", "ref", "is"].includes(argument)) refuse(`Attribute '${argument}' cannot be converted.`, "unsupported-attribute");
          if (target) {
            const parameter = target.paramMeta.get(camel(argument));
            if (!parameter) refuse(`Attribute '${argument}' is not declared by the component and would go to its root element.`, "fallthrough-attribute");
            const value = valueOf(item, scope);
            if (parameter.kind !== value.type) refuse(`Attribute '${argument}' does not match the declared type.`, "opaque-attribute");
            attributes.push(lowerValue(parameter.name, value, false, span));
          } else if (argument === "class") {
            classes.push(...readClass(parseCode(item.exp?.content ?? "class"), scope));
            classSpan ??= span;
          } else if (argument === "style") refuse("A dynamic style cannot be converted.", "opaque-attribute");
          else attributes.push(lowerValue(argument, valueOf(item, scope), isHtml, span));
        } else if (item.name === "show" && !target) {
          const value = evaluate(parseCode(item.exp.content), scope, true);
          if (value.type !== "flag") refuse("Only boolean conditions can be converted.");
          show = { expression: value.expression, span };
        } else if (item.name === "text" && !target) {
          if (node.children.length) refuse("v-text needs an empty element.", "unsupported-directive");
          const value = evaluate(parseCode(item.exp.content), scope, true);
          text = { kind: "expression", id: nextId("expr"), expression: value.type === "flag" ? toText(value) : value.expression, span };
        } else {
          const isKnown = ["bind", "on", "show", "text", "html", "model", "once", "memo", "pre"].includes(item.name);
          refuse(`Directive '${item.rawName ?? "v-" + item.name}' cannot be converted.`, isKnown ? "unsupported-directive" : "custom-directive");
        }
        return null;
      }, span);
      if (failed?.failure) attributes.push(opaqueAttribute(item.rawName ?? item.name, failed.failure));
    }
    const names = new Set();
    for (const { name: attributeName, span } of attributes) {
      if (names.has(attributeName)) warn("duplicate-attribute", `Attribute '${attributeName}' has more than one value.`, span);
      names.add(attributeName);
    }
    if (target) return { attributes, events: bound, text };
    if (classes.length) {
      const joined = attempt(() => joinClasses(classes), classSpan);
      attributes.push(joined.failure ? opaqueAttribute("class", joined.failure)
        : { name: "class", kind: "text", value: { kind: "text-expression", expression: joined }, span: classSpan });
    }
    if (show || style) {
      const base = style?.value.trim().replace(/;?$/, ";").replace(/^;$/, "") ?? "";
      const expression = show ? choose(show.expression, literal(base), literal((base && base + " ") + "display: none;")) : literal(style.value);
      attributes.push({ name: "style", kind: "text", value: { kind: "text-expression", expression }, span: (show ?? style).span });
    }
    if (hasScopedStyle) attributes.push({ name: scopeId(id), kind: "text", value: { kind: "empty" }, span: markupSpan(node) });
    return { attributes: attributes.filter((item, index) => attributes.findIndex(other => other.name === item.name) === index), events: bound, text };
  }

  function lowerGesture(node, scope) {
    const props = new Map();
    const handlers = [];
    const phases = [];
    const rest = [];
    let fixed = "";
    const readFunction = content => {
      const only = ts.skipOuterExpressions(parseCode(content));
      const binding = ts.isIdentifier(only) && !scope.has(only.text) ? bindings.get(only.text) : null;
      return binding?.kind === "function" ? binding.node : ts.isFunctionLike(only) ? only : null;
    };
    for (const item of node.props) {
      const isDirective = item.type === 7;
      const argument = isDirective ? item.arg?.isStatic && !item.modifiers.length ? item.arg.content : "" : item.name;
      const name = isDirective && item.name === "on" ? "on" + pascal(argument) : camel(argument);
      if (isDirective && item.name === "on" && /^onDrag(?:Start|End)$/.test(name)) phases.push([name === "onDragEnd" ? "end" : "start", item]);
      else if (isDirective && item.name === "on" && pointerEvents.has(argument.toLowerCase())) {
        const content = item.exp?.content ?? "";
        const isFunction = attempt(() => readFunction(content));
        const fn = isFunction?.failure || !isFunction ? ts.skipOuterExpressions(parseCode(`($event) => { ${content}\n}`)) : isFunction;
        handlers.push([argument.toLowerCase(), fn]);
      } else if (!isDirective && name === "style") fixed = item.value?.content.trim().replace(/;?$/, ";") ?? "";
      else if (argument && isMotionProp(name) && (!isDirective || ["bind", "on"].includes(item.name))) {
        props.set(name, isDirective ? parseCode(item.exp?.content ?? name) : item.value ? ts.factory.createStringLiteral(item.value.content) : true);
      } else rest.push(item);
    }
    if (fixed && props.has("style")) refuse("Use one style for the animated element.", "unsupported-gesture");
    const { css, container, references, configuration, isDragged } = gestures.readElement(props, handlers, node);
    const events = phases.map(([name, item]) => {
      const event = lowerHandler(item, name, scope, markupSpan(item));
      if (!event.handlerParameter || event.toggle || event.animations || !isDragged) refuse("The drag event must send an event without values.", "unsupported-gesture");
      return event;
    });
    return { rest, style: [fixed, css].filter(Boolean).join(" "),
      gesture: configuration && { configuration, container, references, events, span: markupSpan(node) } };
  }

  const directiveOf = (node, ...names) => node.type === 1 && node.props.find(item => item.type === 7 && names.includes(item.name));

  function lowerChildren(nodes, scope) {
    const result = [];
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (!directiveOf(node, "if")) {
        if (directiveOf(node, "else-if", "else")) result.push(opaque("unsupported-directive", "A v-else needs a v-if before it.", markupSpan(node)));
        else result.push(...lowerNode(node, scope));
        continue;
      }
      const branches = [node];
      let last = index;
      for (let next = index + 1; next < nodes.length; next++) {
        if (nodes[next].type === 3 || (nodes[next].type === 2 && !nodes[next].content.trim())) continue;
        if (!directiveOf(nodes[next], "else-if", "else")) break;
        branches.push(nodes[next]);
        last = next;
        if (directiveOf(nodes[next], "else")) break;
      }
      index = last;
      let isPending = literal(true);
      result.push(...branches.flatMap(branch => {
        const directive = directiveOf(branch, "if", "else-if");
        if (directiveOf(branch, "for")) {
          return [opaque("unsupported-directive", "Use v-if and v-for on separate elements.", markupSpan(branch))];
        }
        const content = lowerNode(branch, scope);
        if (!directive) {
          return [{ kind: "conditional", id: nextId("conditional"), condition: isPending, whenTrue: content, whenFalse: [], span: markupSpan(branch) }];
        }
        const span = markupSpan(directive);
        const condition = attempt(() => {
          const value = evaluate(parseCode(directive.exp?.content ?? ""), scope, true);
          return value.type === "flag" ? value : refuse("Only boolean conditions can be converted.");
        }, span);
        if (condition.failure) return [opaque(condition.failure.code, condition.failure.message, span)];
        const isActive = choose(isPending, condition.expression, literal(false));
        isPending = choose(isPending, negate(condition.expression), literal(false));
        return [{ kind: "conditional", id: nextId("conditional"), condition: isActive, whenTrue: content, whenFalse: [], span }];
      }));
    }
    return result;
  }

  function lowerList(node, directive, scope) {
    const span = markupSpan(directive);
    const { source: items, value, key, index } = directive.forParseResult ?? {};
    const [list, item] = [items?.content.trim(), value?.content.trim()];
    const local = list?.replace(/^(?:\$props|props)\./, "");
    const isProps = !list?.startsWith("props.") || bindings.get("props")?.kind === "props";
    const binding = bindings.get(local);
    const parameter = binding ? (binding.kind === "prop" ? binding.name : null) : local;
    if (!isProps || key || index || !/^[A-Za-z_$][\w$]*$/.test(item ?? "") || scope.has(local) || parameters.get(parameter)?.kind !== "text-list") {
      return [opaque("unsupported-list", "Only a list of texts received as a prop can be repeated.", span)];
    }
    if (parameters.has(item) || states.has(item) || scope.has(item)) {
      return [opaque("unsupported-list", `The name '${item}' is already used.`, span)];
    }
    const identity = node.props.find(prop => prop.type === 7 && prop.name === "bind" && prop.arg?.content === "key");
    if ((identity?.exp?.content.trim() ?? (identity && "key")) !== item) {
      return [opaque("missing-key", "The list needs its own item as the key.", span)];
    }
    const inner = new Map([...scope, [item, { type: "text", expression: reference(item) }]]);
    node.isListItem = true;
    return [{ kind: "keyed-list", id: nextId("list"), items: parameter, item, content: lowerElement(node, inner), span }];
  }

  function lowerNode(node, scope) {
    const span = markupSpan(node);
    if (node.type === 3) return [];
    if (node.type === 2) return node.content ? [{ kind: "text", id: nextId("txt"), text: node.content, span }] : [];
    if (node.type === 5) {
      const value = attempt(() => evaluate(parseCode(node.content.content), scope, true), span);
      if (value.failure) return [opaque(value.failure.code, value.failure.message, span)];
      return [{ kind: "expression", id: nextId("expr"), expression: value.type === "flag" ? toText(value) : value.expression, span }];
    }
    if (node.type !== 1) return [opaque("unsupported-element", "This markup cannot be converted.", span)];
    const list = directiveOf(node, "for");
    return list ? lowerList(node, list, scope) : lowerElement(node, scope);
  }

  function findTarget(tag) {
    const candidates = [tag, camel(tag), pascal(tag)];
    const local = candidates.find(item => imports.has(item) && !bindings.has(item));
    const target = local ? resolveComponent?.(local) : null;
    return { local, target: target?.roots ? target : null };
  }

  function lowerElement(node, scope) {
    const span = markupSpan(node);
    const { tag } = node;
    if (tag === "template") {
      const other = node.props.find(item => !(item.type === 7 && (structural.has(item.name) && item.name !== "slot" || item.arg?.content === "key" && node.isListItem)));
      if (other) return [opaque("unsupported-directive", "This template cannot be converted.", markupSpan(other))];
      return lowerChildren(node.children, scope);
    }
    if (tag === "slot") {
      if (node.props.some(item => !(item.type === 7 && structural.has(item.name)) && !(item.type === 6 && item.name === "name" && item.value?.content === "default"))) {
        return [opaque("unsupported-slot", "Only the default slot without values can be converted.", span)];
      }
      return [{ kind: "slot", id: nextId("slot"), name: "default", fallback: lowerChildren(node.children, scope), span }];
    }
    if (builtIn.has(tag) || builtIn.has(pascal(tag)) && tag.includes("-")) {
      return [opaque("unsupported-element", `Built-in component '${tag}' cannot be converted.`, span)];
    }
    const [root, motionTag, ...others] = tag.split(".");
    if (motionTag && !others.length && motionImports.get(root) === "motion" && !bindings.has(root)) return lowerMotion(node, motionTag, scope, span);
    const { local, target } = findTarget(tag);
    if (local || node.tagType === 1) {
      if (!target) {
        return [opaque(local ? "external-component" : "unknown-component",
          local ? `Imported component '${tag}' from '${imports.get(local)}' could not be resolved.` : `Component '${tag}' could not be resolved.`, span)];
      }
      return lowerComponent(node, target, scope, span);
    }
    if (node.ns > 1) return [opaque("unsupported-element", `Element '${tag}' cannot be converted.`, span)];
    const { attributes, events: bound, text } = lowerProps(node, scope, null);
    const elementId = nextId("el");
    const own = node.props.find(item => item.type === 6 && item.name === "ref")?.value?.content;
    if (elementIds.has(own)) elementIds.set(own, elementId);
    return [{ kind: "element", id: elementId, tagName: tag, namespace: node.ns === 1 ? "svg" : "html", attributes, events: bound,
      children: text ? [text] : lowerChildren(node.children, scope), span }];
  }

  function lowerMotion(node, tagName, scope, span) {
    const result = attempt(() => lowerGesture(node, scope), span);
    if (result.failure) return [opaque(result.failure.code, result.failure.message, span)];
    const { rest, style, gesture } = result;
    const [element] = lowerElement({ ...node, tag: tagName, tagType: 0, props: rest }, scope);
    if (element.kind !== "element") return [element];
    if (style) element.attributes.push({ name: "style", kind: "text", value: { kind: "literal-text", value: style }, span });
    return [{ ...element, ...(gesture ? { gesture } : {}) }];
  }

  function lowerComponent(node, target, scope, span) {
    const { attributes, events: bound } = lowerProps(node, scope, target);
    const supplied = new Set([...attributes.map(item => item.name), ...bound.map(item => item.name)]);
    for (const parameter of target.paramMeta.values()) {
      if (parameter.isRequired && !supplied.has(parameter.name)) warn("missing-prop", `Component '${node.tag}' needs the prop '${parameter.name}'.`, span);
    }
    const isSlot = child => child.type === 1 && child.tag === "template" && directiveOf(child, "slot");
    const isDefault = item => (!item.arg || (item.arg.isStatic && item.arg.content === "default")) && !item.exp;
    const own = directiveOf(node, "slot");
    const slots = node.children.filter(isSlot);
    if ((own && !isDefault(own)) || slots.some(child => !isDefault(directiveOf(child, "slot"))) ||
      (slots.length && node.children.some(child => !isSlot(child) && child.type !== 3 && !(child.type === 2 && !child.content.trim())))) {
      return [opaque("unsupported-slot", "Only the default slot without values can be converted.", span)];
    }
    if (compounds.some(compound => target.roots.some(root => canMatch(compound, root)))) {
      warn("scoped-child-root", `The scoped style also reaches the root element of '${node.tag}'.`, span);
    }
    const content = slots.length ? slots.flatMap(child => child.children) : node.children;
    const referenceId = nextId("compref");
    childRoots.set(referenceId, target.roots);
    return [{ kind: "component", id: referenceId, targetComponentId: target.candidate.id, attributes, events: bound,
      children: lowerChildren(content, scope), span }];
  }

  if (descriptor.script) warn("unsupported-script", "Only components with <script setup> can be converted.");
  if (script?.src || markup?.src || (markup?.lang && markup.lang !== "html")) warn("unsupported-script", "Keep the script and an HTML template inside the component.");
  if (script && ![undefined, "ts", "js"].includes(script.lang)) warn("unsupported-script", `Script language '${script.lang}' cannot be converted.`);
  if (file.parseDiagnostics.length) warn("invalid-syntax", "The script has a syntax error.");
  if (!markup?.ast) warn("missing-template", "The component has no template.");
  const deferred = [];
  for (const node of diagnostics.length ? [] : file.statements) {
    const isMacro = /\bdefine(?:Props|Emits)\b/.test(node.getText(file)) || ts.isImportDeclaration(node);
    if (isMacro) {
      const result = attempt(() => readStatement(node), scriptSpan(node));
      if (result?.failure) diagnostics.push(result.failure);
    } else deferred.push(node);
  }
  for (const node of deferred) {
    const result = attempt(() => readStatement(node), scriptSpan(node));
    if (result?.failure) diagnostics.push(result.failure);
  }
  for (const local of [...states.keys(), ...identifiers.map(item => item.name)]) {
    if (parameters.has(local)) warn("duplicate-name", `The name '${local}' is used by a prop and by the script.`);
  }
  let content = markup?.ast && !diagnostics.length ? lowerChildren(markup.ast.children, new Map()) : [];
  for (const [name, animation] of animated) {
    animation.targetElementId = elementIds.get(name) ?? "";
    if (animation.targetElementId) continue;
    warn("unsupported-animation", `No element uses the reference '${name}'.`, animation.span);
    content = [];
  }
  diagnostics.push(...linkGestures(content, name => elementIds.get(name)));
  for (const [parameter, { kind = "event", span }] of events) {
    if (parameters.has(parameter)) warn("duplicate-name", `The name '${parameter}' is used by a prop and by an event.`, span);
    else parameters.set(parameter, { name: parameter, kind, isRequired: false, defaultValue: absent, span });
  }
  const rootsOf = nodes => nodes.flatMap(node => node.kind === "element" ? [node]
    : node.kind === "component" ? childRoots.get(node.id)
      : node.kind === "conditional" ? (node.whenTrue.length === 1 ? rootsOf(node.whenTrue) : []) : []);
  const isSingleRoot = content.length === 1 || content.every(node => node.kind === "conditional");
  const component = {
    id: componentId, exportName: "default", parameters: [...parameters.values()],
    ...(states.size ? { states: [...states.values()] } : {}),
    ...(identifiers.length ? { identifiers } : {}),
    content, diagnostics, span: wholeSpan
  };
  return {
    document: { componentSchemaVersion: 1, expressionSchemaVersion: 1, imports: [], components: [component], diagnostics: [] },
    targets: new Map([["default", {
      candidate: { id: `${id}#${componentId}` }, paramMeta: parameters, slotNamespace: null, roots: isSingleRoot ? rootsOf(content) : []
    }]])
  };
}
