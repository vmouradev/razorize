import ts from "typescript";

function fail(file, position, code, message) {
  const { line, character } = file.getLineAndCharacterOfPosition(position);
  throw Object.assign(new Error(message), { code, line: line + 1, column: character + 1 });
}

function reject(node, code, message) {
  fail(node.getSourceFile(), node.getStart(), code, message);
}

function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function readParameters(parameter) {
  if (!ts.isObjectBindingPattern(parameter.name) || !parameter.type ||
      !ts.isTypeLiteralNode(parameter.type) || parameter.initializer ||
      parameter.questionToken || parameter.dotDotDotToken || parameter.modifiers) {
    reject(parameter, "parameter", "Expected destructured properties with an inline type.");
  }

  const types = new Map();
  for (const member of parameter.type.members) {
    if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name) ||
        member.questionToken || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(member.name.text) ||
        types.has(member.name.text)) {
      reject(member, "parameter", "Expected a unique required property.");
    }

    const kind = member.type?.kind;
    if (kind !== ts.SyntaxKind.StringKeyword && kind !== ts.SyntaxKind.BooleanKeyword) {
      reject(member, "parameter", "Only string and boolean properties are supported.");
    }
    types.set(member.name.text, kind === ts.SyntaxKind.StringKeyword ? "string" : "boolean");
  }

  const parameters = new Map();
  for (const binding of parameter.name.elements) {
    if (!ts.isIdentifier(binding.name) || binding.propertyName || binding.initializer ||
        binding.dotDotDotToken || !types.has(binding.name.text) || parameters.has(binding.name.text)) {
      reject(binding, "parameter", "Expected one simple binding per declared property.");
    }
    parameters.set(binding.name.text, types.get(binding.name.text));
  }
  if (parameters.size !== types.size) {
    reject(parameter, "parameter", "Every declared property must be bound.");
  }
  return parameters;
}

function readContent(body) {
  const [statement] = body.statements;
  if (body.statements.length !== 1 || !ts.isReturnStatement(statement) || !statement.expression) {
    reject(body, "component", "Expected a single return statement.");
  }

  const element = unwrap(statement.expression);
  if (!ts.isJsxElement(element) || !ts.isIdentifier(element.openingElement.tagName) ||
      element.openingElement.typeArguments || element.openingElement.attributes.properties.length) {
    reject(element, "element", "Expected a single JSX element without attributes.");
  }

  const children = element.children.filter(child =>
    !(ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces && /[\r\n]/.test(child.text)));
  const [child] = children;
  if (children.length !== 1 || !ts.isJsxExpression(child) || !child.expression || child.dotDotDotToken) {
    reject(element, "content", "Expected one expression as the entire JSX content.");
  }
  return child.expression;
}

function translate(input, parameters, depth = 1) {
  const node = unwrap(input);
  if (depth > 32) reject(node, "depth", "Expression exceeds 32 levels.");

  if (ts.isIdentifier(node)) {
    const type = parameters.get(node.text);
    if (!type) reject(node, "unknown-reference", "Undeclared property.");
    return { type, expression: { kind: "reference", name: node.text } };
  }

  if (ts.isStringLiteral(node)) {
    if (!node.text.isWellFormed()) reject(node, "unsupported-expression", "Invalid Unicode literal.");
    return { type: "string", expression: { kind: "literal", value: node.text } };
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
    return { type: "boolean", expression: { kind: "literal", value: node.kind === ts.SyntaxKind.TrueKeyword } };
  }

  if (ts.isConditionalExpression(node)) {
    const condition = translate(node.condition, parameters, depth + 1);
    if (condition.type !== "boolean") reject(node.condition, "type", "Expected a boolean condition.");
    const yes = translate(node.whenTrue, parameters, depth + 1);
    const no = translate(node.whenFalse, parameters, depth + 1);
    if (yes.type !== no.type) reject(node.whenFalse, "type", "Conditional branches must have the same type.");
    return {
      type: yes.type,
      expression: {
        kind: "conditional",
        condition: condition.expression,
        whenTrue: yes.expression,
        whenFalse: no.expression
      }
    };
  }
  reject(node, "unsupported-expression", "Expected a property, literal or conditional.");
}

export function readExpression(source) {
  const file = ts.createSourceFile("input.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const error = file.parseDiagnostics[0];
  if (error) fail(file, error.start, "syntax", ts.flattenDiagnosticMessageText(error.messageText, " "));

  const [fn] = file.statements;
  if (file.statements.length !== 1 || !ts.isFunctionDeclaration(fn) || !fn.body ||
      !fn.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ||
      fn.modifiers.some(m => m.kind !== ts.SyntaxKind.ExportKeyword && m.kind !== ts.SyntaxKind.DefaultKeyword) ||
      fn.parameters.length !== 1 || fn.asteriskToken || fn.typeParameters) {
    fail(file, fn?.getStart() ?? 0, "component", "Expected one exported function with one parameter.");
  }

  const parameters = readParameters(fn.parameters[0]);
  const { type, expression } = translate(readContent(fn.body), parameters);
  return { schemaVersion: 1, parameters: Object.fromEntries(parameters), resultType: type, expression };
}
