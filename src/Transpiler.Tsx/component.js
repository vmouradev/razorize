import ts from "typescript";

function fail(file, position, code, message) {
  const { line, character } = file.getLineAndCharacterOfPosition(position);
  throw Object.assign(new Error(message), { code, line: line + 1, column: character + 1 });
}

export function reject(node, code, message) {
  fail(node.getSourceFile(), node.getStart(), code, message);
}

export function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function readParameters(parameter) {
  if ((!ts.isObjectBindingPattern(parameter.name) && !ts.isIdentifier(parameter.name)) || !parameter.type ||
      !ts.isTypeLiteralNode(parameter.type) || parameter.initializer ||
      parameter.questionToken || parameter.dotDotDotToken || parameter.modifiers) {
    reject(parameter, "parameter", "Expected properties with an inline type.");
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

  const bindings = new Map();
  if (ts.isIdentifier(parameter.name)) {
    return { types, bindings, object: parameter.name };
  }

  const bound = new Set();
  for (const item of parameter.name.elements) {
    const property = item.propertyName ?? item.name;
    if (!ts.isIdentifier(item.name) || !ts.isIdentifier(property) || item.initializer ||
        item.dotDotDotToken || !types.has(property.text) || bound.has(property.text) ||
        bindings.has(item.name.text)) {
      reject(item, "parameter", "Expected one simple binding per declared property.");
    }
    bound.add(property.text);
    bindings.set(item.name.text, { node: item.name, property: property.text });
  }
  if (bound.size !== types.size) {
    reject(parameter, "parameter", "Every declared property must be bound.");
  }
  return { types, bindings };
}

export function readContent(statement) {
  if (!ts.isReturnStatement(statement) || !statement.expression) {
    reject(statement, "component", "Expected a JSX return statement.");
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

export function parseComponent(source) {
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

  return { body: fn.body, parameters: readParameters(fn.parameters[0]) };
}
