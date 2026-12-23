import ts from "typescript";

function resolve(type, declarations) {
  const seen = new Set();
  while (type && !seen.has(type)) {
    seen.add(type);
    if (ts.isParenthesizedTypeNode(type)) type = type.type;
    else if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && !type.typeArguments)
      type = declarations.get(type.typeName.text);
    else return type;
  }
}

function leaf(type, path, declarations) {
  for (const key of path) {
    type = resolve(type, declarations);
    if (!type) return false;
    if (ts.isArrayTypeNode(type) && /^(0|[1-9]\d{0,5})$/.test(key)) {
      type = type.elementType;
    } else if (ts.isTypeLiteralNode(type) || ts.isInterfaceDeclaration(type)) {
      type = type.members.find(field => ts.isPropertySignature(field) &&
        ts.isIdentifier(field.name) && field.name.text === key)?.type;
    } else return false;
  }
  return [ts.SyntaxKind.StringKeyword, ts.SyntaxKind.NumberKeyword].includes(resolve(type, declarations)?.kind);
}

export function displayValue(node, context, declarations) {
  const path = [];
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    if (path.length >= 32) return null;
    if (ts.isPropertyAccessExpression(node)) {
      if (!/^[A-Za-z_$][\w$]*$/.test(node.name.text)) return null;
      path.unshift(node.name.text);
    } else {
      if (!ts.isNumericLiteral(node.argumentExpression) || !/^(0|[1-9]\d{0,5})$/.test(node.argumentExpression.text)) return null;
      path.unshift(node.argumentExpression.text);
    }
    node = node.expression;
  }
  if (!ts.isIdentifier(node) || context.opaqueLocals.has(node.text)) return null;
  const binding = context.localBindings.get(node.text);
  const name = node.text === context.propsObjectName && !context.isPropsObjectMutated()
    ? path.shift() : binding?.kind === "prop" ? binding.propName : null;
  if (!name || context.opaqueLocals.has("props." + name)) return null;
  const kind = context.paramMeta.get(name)?.kind;
  if (kind === "number" && !path.length) {
    return { isOk: true, type: "string", expression: { kind: "number-text", name } };
  }
  if (kind === "data" && path.length && leaf(context.shape.props.get(name)?.node.type, path, declarations)) {
    return { isOk: true, type: "string", expression: { kind: "data-text", name, path: path.join(".") } };
  }
  return null;
}
