import ts from "typescript";

const number = String.raw`-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const easing = new RegExp(String.raw`^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end` +
  String.raw`|cubic-bezier\(\s*${number}(?:\s*,\s*${number}){3}\s*\)|steps\(\s*\d+\s*(?:,\s*[a-z-]+\s*)?\)` +
  String.raw`|linear\(\s*${number}[\d.\s,%e+-]*\))$`, "i");
const timings = {
  duration: value => value >= 0, delay: Number.isFinite, endDelay: Number.isFinite, iterationStart: value => value >= 0,
  iterations: value => value === null || value >= 0,
  direction: value => ["normal", "reverse", "alternate", "alternate-reverse"].includes(value),
  fill: value => ["none", "forwards", "backwards", "both", "auto"].includes(value)
};
const mediaQuery = /^\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)$/;

function refuse(node, message, code = "unsupported-animation") {
  throw Object.assign(new Error(message), { isRefusal: true, code, node });
}

export function readAnimation(call, resolve = () => undefined) {
  function read(input) {
    const node = ts.skipOuterExpressions(input);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.NullKeyword) return null;
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
      return -Number(node.operand.text);
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(read);
    if (ts.isObjectLiteralExpression(node)) {
      return Object.fromEntries(node.properties.map(item => {
        if (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteralLike(item.name))) {
          refuse(item, "The animation depends on a value that cannot be read.");
        }
        const name = item.name.text;
        const value = ts.skipOuterExpressions(item.initializer);
        if (name === "iterations" && ts.isIdentifier(value) && value.text === "Infinity") return [name, null];
        return [name, name === "easing" ? curves(value) : read(value)];
      }));
    }
    const found = ts.isIdentifier(node) ? resolve(node) : undefined;
    if (found === undefined) refuse(node, "The animation depends on a value that cannot be read.");
    return typeof found === "object" ? read(found) : found;
  }

  function curves(node) {
    const failure = "The animation curve cannot be represented.";
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isCallExpression(node)) refuse(node, failure, "unsupported-easing");
    const value = read(node);
    if (![value].flat().every(item => typeof item === "string" && easing.test(item.trim()))) refuse(node, failure, "unsupported-easing");
    return value;
  }

  const [first, second, ...others] = call.arguments;
  if (!first || !second || others.length || call.arguments.some(ts.isSpreadElement)) {
    refuse(call, "The animation needs keyframes and a duration.");
  }
  const keyframes = read(first);
  const value = read(second);
  const timing = typeof value === "number" ? { duration: value } : value;
  const isPrimitive = item => ["string", "number"].includes(typeof item);
  const isFrame = frame => frame && typeof frame === "object" && !Array.isArray(frame);
  const isValid = Array.isArray(keyframes)
    ? keyframes.every(frame => isFrame(frame) && Object.values(frame).every(isPrimitive))
    : isFrame(keyframes) && Object.values(keyframes).every(item => isPrimitive(item) || Array.isArray(item) && item.every(isPrimitive));
  if (!isValid || !Object.keys(keyframes).length) refuse(first, "The keyframes cannot be read.");
  if (/url\(|image-set\(/i.test(JSON.stringify(keyframes))) refuse(first, "The keyframes use an external resource.");
  if (!isFrame(timing) || !Object.entries(timing).every(([name, item]) => name === "easing" || timings[name]?.(item))) {
    refuse(second, "The animation options cannot be converted.");
  }
  return { keyframes, timing };
}

export function isMotionCheck(input) {
  let node = ts.skipOuterExpressions(input);
  const isNegated = ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken;
  if (isNegated) node = ts.skipOuterExpressions(node.operand);
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== "matches") return false;
  const call = ts.skipOuterExpressions(node.expression);
  if (!ts.isCallExpression(call) || !["matchMedia", "window.matchMedia"].includes(call.expression.getText()) ||
    call.arguments.length !== 1 || !ts.isStringLiteralLike(call.arguments[0])) return false;
  const match = mediaQuery.exec(call.arguments[0].text.trim());
  return Boolean(match) && isNegated === (match[1] !== "no-preference");
}

export const isAnimateCall = node => {
  if (!ts.isCallExpression(node)) return null;
  const callee = ts.skipOuterExpressions(node.expression);
  return ts.isPropertyAccessExpression(callee) && callee.name.text === "animate" ? ts.skipOuterExpressions(callee.expression) : null;
};

export function unwrapMotionCheck(statement) {
  if (!ts.isIfStatement(statement) || statement.elseStatement || !isMotionCheck(statement.expression)) return null;
  return ts.isBlock(statement.thenStatement) ? [...statement.thenStatement.statements] : [statement.thenStatement];
}

export function constantsOf(file) {
  return identifier => {
    const uses = [];
    const visit = node => {
      if (ts.isIdentifier(node) && node.text === identifier.text) uses.push(node);
      ts.forEachChild(node, visit);
    };
    visit(file);
    const [declaration, ...others] = uses;
    const { parent } = declaration;
    if (!ts.isVariableDeclaration(parent) || parent.name !== declaration || !parent.initializer || !(parent.parent.flags & ts.NodeFlags.Const)) return undefined;
    const isRead = node => {
      let current = node.parent;
      while (ts.isPropertyAssignment(current) || ts.isObjectLiteralExpression(current) || ts.isArrayLiteralExpression(current) ||
        ts.isAsExpression(current) || ts.isSatisfiesExpression(current)) current = current.parent;
      return ts.isCallExpression(current) && Boolean(isAnimateCall(current)) ||
        ts.isVariableDeclaration(current) && Boolean(current.parent.flags & ts.NodeFlags.Const);
    };
    return others.every(isRead) ? parent.initializer : undefined;
  };
}

export const motionModule = `export function animate(target, keyframes, timing, isMotionReducible) {
  if (!target || (isMotionReducible && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  const options = JSON.parse(timing);
  if (options.iterations === null) options.iterations = Infinity;
  target.animate(JSON.parse(keyframes), options);
}
`;
