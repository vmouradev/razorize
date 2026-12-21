import ts from "typescript";
import { parseComponent, readContent, reject, unwrap } from "./component.js";

export { analyzeBindings } from "./bindings.js";

function translate(input, parameters, depth = 1) {
  const node = unwrap(input);
  if (depth > 32) reject(node, "depth", "Expression exceeds 32 levels.");

  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    let name;
    if (ts.isIdentifier(node)) {
      name = parameters.bindings.get(node.text)?.property;
    } else {
      const target = unwrap(node.expression);
      if (!ts.isIdentifier(target) || target.text !== parameters.object?.text || node.questionDotToken) {
        reject(node, "unsupported-expression", "Expected direct property access.");
      }
      name = node.name.text;
    }
    const type = parameters.types.get(name);
    if (!type) reject(node, "unknown-reference", "Undeclared property.");
    return { type, expression: { kind: "reference", name } };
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
  const { body, parameters } = parseComponent(source);
  if (body.statements.length !== 1) {
    reject(body, "component", "Expected a single return statement.");
  }
  const { type, expression } = translate(readContent(body.statements[0]), parameters);
  return { schemaVersion: 1, parameters: Object.fromEntries(parameters.types), resultType: type, expression };
}
