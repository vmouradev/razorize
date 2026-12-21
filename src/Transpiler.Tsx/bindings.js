import ts from "typescript";
import { parseComponent, readContent, reject, unwrap } from "./component.js";

function position(node) {
  const start = node.getStart();
  const { line, character } = node.getSourceFile().getLineAndCharacterOfPosition(start);
  return { line: line + 1, column: character + 1 };
}

class Scope {
  names = new Map();

  constructor(parent, report) {
    this.parent = parent;
    this.report = report;
  }

  declare(node, kind, mutable = false) {
    if (!ts.isIdentifier(node)) reject(node, "parameter", "Expected a simple identifier.");
    if (this.names.has(node.text)) reject(node, "duplicate", "Duplicate declaration in this scope.");
    const symbol = { id: node.getStart(), name: node.text, kind, mutable, ...position(node) };
    this.names.set(node.text, symbol);
    this.report.declarations.push(symbol);
    return symbol;
  }

  use(node, access = "read", property) {
    let scope = this;
    while (scope && !scope.names.has(node.text)) scope = scope.parent;
    if (!scope) reject(node, "unknown-reference", "Undeclared identifier.");
    const symbol = scope.names.get(node.text);
    if (!this.report.initialized.has(symbol)) {
      reject(node, "uninitialized", "Reference before initialization or cyclic dependency.");
    }
    if (access === "write" && !symbol.mutable) {
      reject(node, "assignment", "Only local let bindings can be reassigned.");
    }
    const use = { name: node.text, ...position(node), declaration: symbol.id, access };
    if (property) use.property = property;
    this.report.uses.push(use);
    this.report.onUse?.(symbol, node);
    return symbol;
  }

  initialize(name, source, property) {
    const symbol = this.names.get(name.text);
    if (source) symbol.initialFrom = source.id;
    const origin = property ?? (source?.mutable ? undefined : source?.initialProperty);
    if (origin) symbol.initialProperty = origin;
    this.report.initialized.add(symbol);
  }
}

function visitValue(input, scope) {
  const node = unwrap(input);
  if (scope.report.onOpaqueCall && ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
      !node.arguments.length && !node.questionDotToken && !node.typeArguments &&
      !scope.names.has(node.expression.text) && !scope.parent) {
    scope.report.onOpaqueCall(node);
    return {};
  }
  if (ts.isIdentifier(node)) {
    const source = scope.use(node);
    if (source.kind === "props") reject(node, "unsupported-expression", "Select a property.");
    return { source };
  }
  if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
    const target = unwrap(node.expression);
    if (!ts.isIdentifier(target)) reject(node, "unsupported-expression", "Expected direct property access.");
    const source = scope.use(target, "read", node.name.text);
    if (source.kind !== "props" || !scope.report.types.has(node.name.text)) {
      reject(node.name, "unknown-reference", "Unknown property.");
    }
    return { source, property: node.name.text };
  }
  if (ts.isConditionalExpression(node)) {
    visitValue(node.condition, scope);
    visitValue(node.whenTrue, scope);
    visitValue(node.whenFalse, scope);
    return {};
  }
  if (ts.isStringLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword) return {};
  reject(node, "unsupported-expression", "Cannot resolve this expression statically.");
}

function declareVariables(statement, scope) {
  const list = statement.declarationList;
  if (!(list.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
    reject(statement, "declaration", "Expected const or let.");
  }
  const mutable = Boolean(list.flags & ts.NodeFlags.Let);
  for (const { name, initializer } of list.declarations) {
    if (!initializer) reject(name, "declaration", "Missing initializer.");
    if (ts.isObjectBindingPattern(name)) {
      for (const item of name.elements) {
        if (item.initializer || item.dotDotDotToken || !ts.isIdentifier(item.propertyName ?? item.name)) {
          reject(item, "declaration", "Expected a static property binding.");
        }
        scope.declare(item.name, "alias", mutable);
      }
    } else {
      scope.declare(name, "local", mutable);
    }
  }
}

function initializeVariables(statement, scope) {
  for (const { name, initializer } of statement.declarationList.declarations) {
    if (ts.isObjectBindingPattern(name)) {
      const target = unwrap(initializer);
      if (!ts.isIdentifier(target)) reject(target, "unsupported-expression", "Expected the props object.");
      const source = scope.use(target);
      if (source.kind !== "props") reject(target, "declaration", "Expected the props parameter.");
      for (const item of name.elements) {
        const key = item.propertyName ?? item.name;
        if (!scope.report.types.has(key.text)) reject(key, "unknown-reference", "Unknown property.");
        scope.initialize(item.name, source, key.text);
      }
    } else {
      const { source, property } = visitValue(initializer, scope);
      scope.initialize(name, source, property);
    }
  }
}

function visitBlock(block, scope, functions) {
  // Register the whole block first so a later declaration shadows outer names immediately.
  for (const statement of block.statements) {
    if (ts.isVariableStatement(statement)) declareVariables(statement, scope);
    if (ts.isFunctionDeclaration(statement)) {
      if (!statement.name || !statement.body) reject(statement, "declaration", "Expected a named function.");
      scope.declare(statement.name, "function");
      scope.initialize(statement.name);
      functions.push({ fn: statement, parent: scope });
    }
  }

  for (const statement of block.statements) {
    if (ts.isVariableStatement(statement)) {
      initializeVariables(statement, scope);
    } else if (ts.isBlock(statement)) {
      visitBlock(statement, new Scope(scope, scope.report), functions);
    } else if (ts.isFunctionDeclaration(statement)) {
      continue;
    } else if (ts.isReturnStatement(statement) && statement.expression) {
      const value = unwrap(statement.expression);
      visitValue(ts.isJsxElement(value) ? readContent(statement) : value, scope);
    } else if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) &&
               statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
               ts.isIdentifier(statement.expression.left)) {
      scope.use(statement.expression.left, "write");
      visitValue(statement.expression.right, scope);
    } else {
      reject(statement, "statement", "Unsupported statement in binding analysis.");
    }
  }

}

function visitFunction(body, scope) {
  const functions = [];
  visitBlock(body, scope, functions);
  // Resolve closures after declarations in all surrounding blocks have been initialized.
  for (const { fn, parent } of functions) {
    const inner = new Scope(parent, scope.report);
    for (const parameter of fn.parameters) {
      if (parameter.initializer || parameter.dotDotDotToken || parameter.questionToken) {
        reject(parameter, "parameter", "Expected a simple function parameter.");
      }
      inner.declare(parameter.name, "parameter");
      inner.initialize(parameter.name);
    }
    visitFunction(fn.body, inner);
  }
}

export function analyzeBindings(source) {
  return resolveBindings(parseComponent(source));
}

export function resolveBindings({ body, parameters }, { onUse, onOpaqueCall } = {}) {
  const report = { declarations: [], uses: [], initialized: new Set(), types: parameters.types, onUse, onOpaqueCall };
  const scope = new Scope(null, report);
  if (parameters.object) {
    scope.declare(parameters.object, "props");
    scope.initialize(parameters.object);
  }
  for (const { node, property } of parameters.bindings.values()) {
    scope.declare(node, node.text === property ? "property" : "alias");
    scope.initialize(node, undefined, property);
  }
  visitFunction(body, scope);
  report.declarations.sort((a, b) => a.id - b.id);
  report.uses.sort((a, b) => a.line - b.line || a.column - b.column);
  return { declarations: report.declarations, uses: report.uses };
}
