import ts from "typescript";
import { resolveBindings } from "./bindings.js";
import { parseComponent, readContent, unwrap } from "./component.js";

function isSimpleDeclaration(statement) {
  if (!ts.isVariableStatement(statement) || statement.modifiers) return false;
  const { declarations, flags } = statement.declarationList;
  if (!(flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) || declarations.length !== 1) return false;
  const [declaration] = declarations;
  return ts.isIdentifier(declaration.name) && !declaration.type && !declaration.exclamationToken;
}

function isAssignment(statement) {
  return ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) &&
    statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(statement.expression.left);
}

function isPrimitive(node) {
  return ts.isStringLiteral(node) || node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword;
}

function applyEdits(source, edits) {
  const parts = [];
  let cursor = 0;
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    // A removed declaration also removes any substitutions inside its initializer.
    if (end <= cursor) continue;
    parts.push(source.slice(cursor, start), text);
    cursor = end;
  }
  parts.push(source.slice(cursor));
  return parts.join("");
}

export function optimizeSource(source, { enabled = true } = {}) {
  const changes = [];
  const diagnostics = [];
  const unchanged = { source, changes, diagnostics };
  if (!enabled) return unchanged;

  const component = parseComponent(source);
  const statements = component.body.statements;
  const last = statements.at(-1);
  const preceding = statements.slice(0, -1);
  const unsupported = preceding.find(s => !isSimpleDeclaration(s) && !isAssignment(s));
  if (unsupported || !last || !ts.isReturnStatement(last)) {
    diagnostics.push({ code: "unsupported-scope", start: (unsupported ?? component.body).getStart() });
    return unchanged;
  }

  readContent(last);
  const tag = unwrap(last.expression).openingElement.tagName;
  if (!/^[a-z]/.test(tag.text)) {
    diagnostics.push({ code: "component-tag", start: tag.getStart() });
    return unchanged;
  }

  const uses = new Map();
  let declarations;
  try {
    ({ declarations } = resolveBindings(component, {
      onUse(symbol, node) {
        if (!uses.has(symbol.id)) uses.set(symbol.id, []);
        uses.get(symbol.id).push(node);
      },
      onOpaqueCall(node) {
        diagnostics.push({ code: "opaque-call", start: node.getStart() });
      }
    }));
  } catch (error) {
    if (error.code !== "unsupported-expression") throw error;
    diagnostics.push({ code: error.code, line: error.line, column: error.column });
    return unchanged;
  }

  const symbols = new Map(declarations.map(d => [d.id, d]));
  const replacements = new Map();
  const edits = [];
  for (const statement of preceding) {
    if (!ts.isVariableStatement(statement)) continue;
    const [declaration] = statement.declarationList.declarations;
    const id = declaration.name.getStart();
    const symbol = symbols.get(id);
    const value = unwrap(declaration.initializer);
    if (symbol.mutable) {
      diagnostics.push({ code: "mutable-binding", start: id });
      continue;
    }
    if (ts.isIdentifier(value) && symbols.get(symbol.initialFrom).mutable) {
      diagnostics.push({ code: "mutable-read", start: value.getStart() });
      continue;
    }
    if (!ts.isIdentifier(value) && !isPrimitive(value)) {
      diagnostics.push({ code: "retained-initializer", start: value.getStart() });
      continue;
    }

    const origin = replacements.get(symbol.initialFrom) ?? value;
    replacements.set(id, origin);
    edits.push({ start: statement.getStart(), end: statement.end, text: "" });
    changes.push({
      name: symbol.name,
      reason: ts.isIdentifier(value) ? "stable-copy" : "primitive-literal",
      declaration: id,
      origin: origin.getStart(),
      uses: (uses.get(id) ?? []).map(node => node.getStart())
    });
  }

  for (const [id, origin] of replacements) {
    for (const use of uses.get(id) ?? []) {
      edits.push({ start: use.getStart(), end: use.end, text: origin.getText() });
    }
  }
  return { source: applyEdits(source, edits), changes, diagnostics };
}
