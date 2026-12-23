import ts from "typescript";

export const motionPackages = new Set(["motion/react", "framer-motion", "motion-v"]);
export const pointerEvents = new Set(["pointermove", "pointerenter", "pointerleave", "pointercancel", "mousemove", "mouseenter", "mouseleave"]);
export const isMotionProp = name => name === "style" || /^(?:animate|initial|exit|transition|variants|viewport|custom|inherit|transformTemplate|values)$/.test(name) ||
  /^(?:while[A-Z]|layout|drag(?!gable$)|on(?:Drag|Pan|Tap|Hover|Viewport|Animation|Update|Direction|Measure|BeforeLayout|Layout))/.test(name);

const movable = new Set(["x", "y", "scale", "rotate", "opacity"]);
const edges = new Set(["left", "top", "right", "bottom", "width", "height"]);
const unitless = new Set(["opacity", "zIndex", "flexGrow", "flexShrink", "fontWeight", "lineHeight", "order"]);
const positive = value => Number.isFinite(value) && value > 0;
const notNegative = value => Number.isFinite(value) && value >= 0;
const springOptions = { stiffness: positive, damping: notNegative, mass: positive, restSpeed: positive, restDelta: positive };
const releaseOptions = { power: Number.isFinite, timeConstant: positive, bounceStiffness: positive, bounceDamping: notNegative,
  restDelta: positive, restSpeed: positive };
const operators = new Map([[ts.SyntaxKind.PlusToken, "+"], [ts.SyntaxKind.MinusToken, "-"],
  [ts.SyntaxKind.AsteriskToken, "*"], [ts.SyntaxKind.SlashToken, "/"]]);
const isNumber = value => typeof value === "number" && Number.isFinite(value);
const isObject = value => Boolean(value) && typeof value === "object";

function refuse(node, message, code = "unsupported-gesture") {
  throw Object.assign(new Error(message), { isRefusal: true, code, node });
}

function constantOf(file, name) {
  const uses = [];
  const visit = node => {
    if (ts.isIdentifier(node) && node.text === name) uses.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const isDeclared = ({ parent }, node) => (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) && parent.name === node;
  const declarations = uses.filter(node => isDeclared(node, node));
  const declaration = declarations[0]?.parent;
  if (declarations.length !== 1 || !ts.isVariableDeclaration(declaration) || !declaration.initializer ||
    !(declaration.parent.flags & ts.NodeFlags.Const)) return undefined;
  const value = ts.skipOuterExpressions(declaration.initializer);
  if (!ts.isObjectLiteralExpression(value)) return value;
  const isRead = ({ parent }) => ts.isJsxExpression(parent) || (ts.isCallExpression(parent) && /^use[A-Z]/.test(parent.expression.getText(file)));
  return uses.every(node => node === declarations[0] || isRead(node)) ? value : undefined;
}

export function createGestures(file, elementOf, isFrameTimed = false) {
  const values = new Map();
  const owners = new Map();

  function read(input) {
    const node = ts.skipOuterExpressions(input);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return node.kind === ts.SyntaxKind.TrueKeyword;
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
      const value = read(node.operand);
      if (isNumber(value)) return -value;
    }
    if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(item => {
      if (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteralLike(item.name))) {
        refuse(item, "The gesture depends on a value that cannot be read.");
      }
      return [item.name.text, read(item.initializer)];
    }));
    const found = ts.isIdentifier(node) && constantOf(file, node.text);
    return found ? read(found) : refuse(node, "The gesture depends on a value that cannot be read.");
  }

  function readOptions(node, allowed, message, code) {
    const options = read(node);
    if (!isObject(options)) refuse(node, message, code);
    for (const [name, value] of Object.entries(options)) if (!allowed[name]?.(value)) refuse(node, `${message} See '${name}'.`, code);
    return options;
  }

  function declare(name, hook, call) {
    const [first, second, ...others] = call.arguments;
    if (!first || others.length || call.arguments.some(ts.isSpreadElement) || !["useMotionValue", "useSpring"].includes(hook) ||
      (second && hook !== "useSpring")) refuse(call, `'${hook}' cannot be converted.`);
    const node = ts.skipOuterExpressions(first);
    let source = hook === "useSpring" && ts.isIdentifier(node) && values.has(node.text) ? node.text : null;
    const initial = source ? values.get(source).initial : read(first);
    if (!isNumber(initial)) refuse(first, "A motion value needs an initial number.");
    if (hook === "useMotionValue") values.set(name, { initial });
    else {
      const options = second ? readOptions(second, springOptions, "The spring needs a stiffness, damping and mass that can be read.", "unsupported-spring") : {};
      if (!source) values.set(source = name + ":target", { initial });
      values.set(name, { initial, source, options });
    }
  }

  function targetOf(name, node) {
    const { source } = values.get(name);
    if (!source) return name;
    return source === name + ":target" ? source : refuse(node, "A spring that follows another value cannot be set.");
  }

  function readHandler(fn) {
    const assignments = [];
    if (fn.modifiers?.length || fn.asteriskToken || fn.parameters.length > 1) refuse(fn, "The pointer handler cannot be converted.");
    const env = new Map();

    function kindOf(input) {
      const node = ts.skipOuterExpressions(input);
      if (ts.isIdentifier(node)) return env.get(node.text) ?? null;
      const reference = elementOf(node);
      if (reference) return { kind: "element", reference };
      if (ts.isPropertyAccessExpression(node) && node.name.text === "currentTarget" && kindOf(node.expression)?.kind === "event") return { kind: "element" };
      if (ts.isCallExpression(node) && !node.arguments.length && ts.isPropertyAccessExpression(ts.skipOuterExpressions(node.expression))) {
        const callee = ts.skipOuterExpressions(node.expression);
        const owner = callee.name.text === "getBoundingClientRect" && kindOf(callee.expression);
        if (owner?.kind === "element") return { ...owner, kind: "box" };
      }
      return null;
    }

    function measure(owner, name, node) {
      if (owner?.kind === "event" && ["clientX", "clientY"].includes(name)) return name;
      if (owner?.kind !== "box") return refuse(node, "The pointer handler reads a value that cannot be converted.");
      if (owner.reference) references.add(owner.reference);
      const known = { x: "left", y: "top" }[name] ?? name;
      if (!edges.has(known)) refuse(node, "The pointer handler reads a value that cannot be converted.");
      return known === "right" ? ["+", "left", "width"] : known === "bottom" ? ["+", "top", "height"] : known;
    }

    function calculate(input, depth = 1) {
      const node = ts.skipOuterExpressions(input);
      const visit = child => calculate(child, depth + 1);
      if (depth > 24) refuse(node, "The calculation is too long to convert.");
      if (ts.isIdentifier(node) && env.has(node.text)) {
        const found = env.get(node.text);
        return found.kind === "number" ? found.expression : refuse(node, "The pointer handler reads a value that cannot be converted.");
      }
      if (ts.isPropertyAccessExpression(node)) return measure(kindOf(node.expression), node.name.text, node);
      if (ts.isBinaryExpression(node) && operators.has(node.operatorToken.kind)) {
        return [operators.get(node.operatorToken.kind), visit(node.left), visit(node.right)];
      }
      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return ["-", 0, visit(node.operand)];
      const math = ts.isCallExpression(node) && /^Math\.(min|max|abs)$/.exec(node.expression.getText());
      if (math && node.arguments.length && !node.arguments.some(ts.isSpreadElement) && (math[1] !== "abs" || node.arguments.length === 1)) {
        return [math[1], ...node.arguments.map(visit)];
      }
      const value = read(node);
      return isNumber(value) ? value : refuse(node, "The calculation needs numbers.");
    }

    function bind(name, owner, node) {
      if (ts.isIdentifier(name)) return env.set(name.text, owner ?? { kind: "number", expression: calculate(node) });
      if (!ts.isObjectBindingPattern(name) || !owner) return refuse(name, "The pointer handler cannot be converted.");
      for (const item of name.elements) {
        const key = (item.propertyName ?? item.name).text;
        if (item.dotDotDotToken || item.initializer || !ts.isIdentifier(item.name) || !key) refuse(item, "The pointer handler cannot be converted.");
        env.set(item.name.text, key === "currentTarget" && owner.kind === "event" ? { kind: "element" }
          : { kind: "number", expression: measure(owner, key, item) });
      }
      return undefined;
    }

    const isMissing = input => {
      const node = ts.skipOuterExpressions(input);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return isMissing(node.left) && isMissing(node.right);
      return ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && ["element", "box"].includes(kindOf(node.operand)?.kind);
    };
    const isExit = node => ts.isReturnStatement(node) ? !node.expression : ts.isBlock(node) && node.statements.length === 1 && isExit(node.statements[0]);

    function run(node) {
      const call = ts.skipOuterExpressions(ts.isExpressionStatement(node) ? node.expression : node);
      if (ts.isVariableStatement(node) && node.declarationList.flags & ts.NodeFlags.Const) {
        for (const item of node.declarationList.declarations) bind(item.name, kindOf(item.initializer), item.initializer);
      } else if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "set" &&
        ts.isIdentifier(call.expression.expression) && values.has(call.expression.expression.text) &&
        !env.has(call.expression.expression.text) && call.arguments.length === 1) {
        assignments.push([targetOf(call.expression.expression.text, call), calculate(call.arguments[0])]);
      } else if (!(ts.isIfStatement(node) && !node.elseStatement && isMissing(node.expression) && isExit(node.thenStatement)) && !ts.isEmptyStatement(node)) {
        refuse(node, "The pointer handler does something that cannot be converted.");
      }
    }

    const references = new Set();
    if (fn.parameters.length) bind(fn.parameters[0].name, { kind: "event" });
    if (ts.isBlock(fn.body)) fn.body.statements.forEach(run);
    else run(fn.body);
    return { assignments, references };
  }

  function readStyle(node, style, own) {
    const css = [];
    if (!node) return css;
    const object = ts.skipOuterExpressions(node);
    if (!ts.isObjectLiteralExpression(object)) refuse(node, "The style of an animated element must be written in place.");
    for (const item of object.properties) {
      const isShorthand = ts.isShorthandPropertyAssignment(item);
      if (!isShorthand && (!ts.isPropertyAssignment(item) || !(ts.isIdentifier(item.name) || ts.isStringLiteralLike(item.name)))) {
        refuse(item, "The style depends on a value that cannot be read.");
      }
      const name = item.name.text;
      const value = isShorthand ? item.name : ts.skipOuterExpressions(item.initializer);
      if (ts.isIdentifier(value) && values.has(value.text)) {
        if (!movable.has(name)) refuse(item, `The property '${name}' cannot follow a motion value.`);
        style[name] = value.text;
        continue;
      }
      const constant = read(value);
      if (movable.has(name) && name !== "opacity") {
        if (!isNumber(constant)) refuse(item, `The property '${name}' needs a number.`);
        own[style[name] = "=" + name] = { initial: constant };
      } else {
        const isText = typeof constant === "string" && !/[;{}\\]|url\(|\/\*/i.test(constant);
        if (!isText && !isNumber(constant) || /^(?:transform|translate|scale|rotate|perspective|skew|origin)/.test(name)) {
          refuse(item, `The property '${name}' cannot be converted.`);
        }
        const unit = isNumber(constant) && constant && !unitless.has(name) && !name.startsWith("--") ? "px" : "";
        css.push(`${name.startsWith("--") ? name : name.replace(/^(?:Webkit|Moz)|[A-Z]/g, text => "-" + text.toLowerCase())}: ${constant}${unit}`);
      }
    }
    return css;
  }

  function readDrag(props, style, own, node) {
    const value = name => props.has(name) ? props.get(name) === true ? true : read(props.get(name)) : undefined;
    const direction = value("drag");
    const at = props.get("drag") === true ? node : props.get("drag");
    if (!direction) return null;
    if (direction !== true && !["x", "y"].includes(direction)) refuse(at, "The drag direction cannot be converted.");
    for (const axis of ["x", "y"]) if ((own[style[axis]] ?? values.get(style[axis]))?.source) refuse(at, "A dragged element cannot also follow a spring.");
    const drag = { elastic: 0.35, momentum: true, ...(isFrameTimed ? { isFrameTimed } : {}), ...(direction === true ? {} : { axis: direction }) };
    let container = null;
    const limits = props.get("dragConstraints");
    if (limits && limits !== true) {
      container = elementOf(ts.skipOuterExpressions(limits), true);
      const constraints = container ? null : read(limits);
      if (constraints) {
        if (!isObject(constraints) || !Object.entries(constraints).every(([name, item]) => ["left", "right", "top", "bottom"].includes(name) && isNumber(item))) {
          refuse(limits, "The drag limits need numbers or an element.");
        }
        drag.constraints = constraints;
      }
    }
    const elastic = value("dragElastic");
    if (elastic !== undefined) {
      const isValid = isObject(elastic) ? Object.entries(elastic).every(([name, item]) => ["left", "right", "top", "bottom"].includes(name) && isNumber(item))
        : typeof elastic === "boolean" || isNumber(elastic);
      if (!isValid) refuse(props.get("dragElastic"), "The drag elasticity cannot be converted.");
      drag.elastic = elastic === true ? 0.35 : elastic || 0;
    }
    const momentum = value("dragMomentum");
    if (momentum !== undefined) drag.momentum = typeof momentum === "boolean" ? momentum : refuse(props.get("dragMomentum"), "The drag momentum cannot be converted.");
    const snap = value("dragSnapToOrigin");
    if (snap) drag.snap = [true, "x", "y"].includes(snap) ? snap : refuse(props.get("dragSnapToOrigin"), "The drag return cannot be converted.");
    if (isObject(props.get("dragTransition"))) drag.transition = readOptions(props.get("dragTransition"), releaseOptions, "The drag release cannot be converted.");
    return { drag, container, css: ["user-select: none", "-webkit-user-select: none", "-webkit-touch-callout: none",
      `touch-action: ${direction === true ? "none" : direction === "x" ? "pan-y" : "pan-x"}`] };
  }

  function readElement(props, handlers, node) {
    const known = ["style", "drag", "dragConstraints", "dragElastic", "dragMomentum", "dragSnapToOrigin", "dragTransition"];
    const other = [...props.keys()].find(name => !known.includes(name));
    if (other) refuse(props.get(other) === true ? node : props.get(other), `The property '${other}' cannot be converted.`);
    const own = {};
    const style = {};
    const css = readStyle(props.get("style"), style, own);
    const pointer = {};
    const references = new Set();
    for (const [event, fn] of handlers) {
      const result = readHandler(fn);
      pointer[event] = result.assignments;
      result.references.forEach(item => references.add(item));
    }
    const found = readDrag(props, style, own, node);
    const used = new Set([...Object.values(style), ...Object.values(pointer).flat().map(([name]) => name)]);
    for (const name of used) {
      const value = values.get(name);
      if (!value) continue;
      if (owners.has(name) && owners.get(name) !== node) refuse(node, `The motion value '${name}' is used by more than one element.`);
      owners.set(name, node);
      own[name] = value;
      if (value.source) used.add(value.source);
    }
    if (found) css.push(...found.css);
    const start = name => own[style[name]]?.initial;
    const transform = [start("x") && `translateX(${start("x")}px)`, start("y") && `translateY(${start("y")}px)`,
      (start("scale") ?? 1) !== 1 && `scale(${start("scale")})`, start("rotate") && `rotate(${start("rotate")}deg)`].filter(Boolean).join(" ");
    if (transform) css.push(`transform: ${transform}`);
    if (start("opacity") !== undefined) css.push(`opacity: ${start("opacity")}`);
    const isMoving = found || Object.keys(pointer).length || Object.values(style).some(name => values.has(name));
    return {
      css: css.length ? css.join("; ") + ";" : "", container: found?.container ?? null, references, isDragged: Boolean(found),
      configuration: isMoving ? { values: own, style, ...(handlers.length ? { pointer } : {}), ...(found ? { drag: found.drag } : {}) } : null
    };
  }

  return { values, declare, readElement };
}

export function linkGestures(content, idOf) {
  const failures = [];
  const steady = new Map();
  const visitSteady = nodes => {
    for (const node of nodes) {
      if (node.kind !== "element") continue;
      steady.set(node.id, node);
      visitSteady(node.children);
    }
  };
  visitSteady(content);
  const visit = value => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isObject(value)) return undefined;
    if (value.kind === "element" && value.gesture) {
      const { container, references, ...gesture } = value.gesture;
      const containerId = container && idOf(container);
      const isLinked = (!container || steady.has(containerId)) && [...references].every(name => idOf(name) === value.id);
      if (!isLinked || !steady.has(value.id)) {
        failures.push({ code: "unsupported-gesture", span: gesture.span, message: isLinked
          ? "A moving element cannot be inside a list, a condition or another component." : "The element used by the gesture cannot be found." });
        delete value.gesture;
      } else value.gesture = { ...gesture, ...(container ? { containerElementId: containerId } : {}) };
    }
    return Object.values(value).forEach(visit);
  };
  visit(content);
  return failures;
}
