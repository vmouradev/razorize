import ts from "typescript";
import { displayValue } from "./value-access.js";
import { constantsOf, isAnimateCall, readAnimation, unwrapMotionCheck } from "./animation.js";
import { createGestures, isMotionProp, linkGestures, motionPackages, pointerEvents } from "./gesture.js";
import { pascal } from "./markup.js";

const HTML_BOOLEAN_ATTRIBUTE_MAP = new Map([
  ["allowFullScreen", "allowfullscreen"],
  ["allowfullscreen", "allowfullscreen"],
  ["alpha", "alpha"],
  ["async", "async"],
  ["autoFocus", "autofocus"],
  ["autofocus", "autofocus"],
  ["autoPlay", "autoplay"],
  ["autoplay", "autoplay"],
  ["checked", "checked"],
  ["controls", "controls"],
  ["default", "default"],
  ["defer", "defer"],
  ["disabled", "disabled"],
  ["formNoValidate", "formnovalidate"],
  ["formnovalidate", "formnovalidate"],
  ["inert", "inert"],
  ["isMap", "ismap"],
  ["ismap", "ismap"],
  ["itemScope", "itemscope"],
  ["itemscope", "itemscope"],
  ["loop", "loop"],
  ["multiple", "multiple"],
  ["muted", "muted"],
  ["noModule", "nomodule"],
  ["nomodule", "nomodule"],
  ["noValidate", "novalidate"],
  ["novalidate", "novalidate"],
  ["open", "open"],
  ["playsInline", "playsinline"],
  ["playsinline", "playsinline"],
  ["readOnly", "readonly"],
  ["readonly", "readonly"],
  ["required", "required"],
  ["reversed", "reversed"],
  ["selected", "selected"],
]);

const HTML_ATTRIBUTE_NAME_MAP = new Map([
  ["className", "class"],
  ["htmlFor", "for"],
]);

const SVG_ATTRIBUTE_NAME_MAP = new Map([
  ["className", "class"],
  ["clipPath", "clip-path"],
  ["clipRule", "clip-rule"],
  ["colorInterpolation", "color-interpolation"],
  ["colorInterpolationFilters", "color-interpolation-filters"],
  ["dominantBaseline", "dominant-baseline"],
  ["fillOpacity", "fill-opacity"],
  ["fillRule", "fill-rule"],
  ["floodColor", "flood-color"],
  ["floodOpacity", "flood-opacity"],
  ["fontFamily", "font-family"],
  ["fontSize", "font-size"],
  ["fontStyle", "font-style"],
  ["fontWeight", "font-weight"],
  ["letterSpacing", "letter-spacing"],
  ["markerEnd", "marker-end"],
  ["markerMid", "marker-mid"],
  ["markerStart", "marker-start"],
  ["paintOrder", "paint-order"],
  ["pointerEvents", "pointer-events"],
  ["shapeRendering", "shape-rendering"],
  ["stopColor", "stop-color"],
  ["stopOpacity", "stop-opacity"],
  ["strokeDasharray", "stroke-dasharray"],
  ["strokeDashoffset", "stroke-dashoffset"],
  ["strokeLinecap", "stroke-linecap"],
  ["strokeLinejoin", "stroke-linejoin"],
  ["strokeMiterlimit", "stroke-miterlimit"],
  ["strokeOpacity", "stroke-opacity"],
  ["strokeWidth", "stroke-width"],
  ["textAnchor", "text-anchor"],
  ["textDecoration", "text-decoration"],
  ["vectorEffect", "vector-effect"],
  ["wordSpacing", "word-spacing"],
  ["xlinkHref", "xlink:href"],
  ["xmlLang", "xml:lang"],
]);

const SVG_ONLY_TAGS = new Set([
  "animate",
  "animateMotion",
  "animateTransform",
  "circle",
  "clipPath",
  "defs",
  "desc",
  "ellipse",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
  "filter",
  "foreignObject",
  "g",
  "image",
  "line",
  "linearGradient",
  "marker",
  "mask",
  "metadata",
  "mpath",
  "path",
  "pattern",
  "polygon",
  "polyline",
  "radialGradient",
  "rect",
  "set",
  "stop",
  "switch",
  "symbol",
  "text",
  "textPath",
  "tspan",
  "use",
  "view",
]);

const REACT_DOM_EVENT_MAP = new Map([
  ["onDoubleClick", "dblclick"],
]);

const NAMED_HTML_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", "\""],
  ["apos", "'"],
  ["nbsp", "\u00A0"],
  ["copy", "\u00A9"],
  ["reg", "\u00AE"],
  ["trade", "\u2122"],
  ["mdash", "\u2014"],
  ["ndash", "\u2013"],
  ["hellip", "\u2026"],
  ["laquo", "\u00AB"],
  ["raquo", "\u00BB"],
  ["bull", "\u2022"],
  ["middot", "\u00B7"],
  ["times", "\u00D7"],
  ["divide", "\u00F7"],
  ["plusmn", "\u00B1"],
  ["deg", "\u00B0"],
  ["euro", "\u20AC"],
  ["pound", "\u00A3"],
  ["yen", "\u00A5"],
  ["cent", "\u00A2"],
  ["lsquo", "\u2018"],
  ["rsquo", "\u2019"],
  ["ldquo", "\u201C"],
  ["rdquo", "\u201D"],
  ["larr", "\u2190"],
  ["rarr", "\u2192"],
  ["uarr", "\u2191"],
  ["darr", "\u2193"],
  ["aacute", "\u00E1"],
  ["Aacute", "\u00C1"],
  ["acirc", "\u00E2"],
  ["Acirc", "\u00C2"],
  ["agrave", "\u00E0"],
  ["Agrave", "\u00C0"],
  ["atilde", "\u00E3"],
  ["Atilde", "\u00C3"],
  ["ccedil", "\u00E7"],
  ["Ccedil", "\u00C7"],
  ["eacute", "\u00E9"],
  ["Eacute", "\u00C9"],
  ["ecirc", "\u00EA"],
  ["Ecirc", "\u00CA"],
  ["iacute", "\u00ED"],
  ["Iacute", "\u00CD"],
  ["ntilde", "\u00F1"],
  ["Ntilde", "\u00D1"],
  ["oacute", "\u00F3"],
  ["Oacute", "\u00D3"],
  ["ocirc", "\u00F4"],
  ["Ocirc", "\u00D4"],
  ["otilde", "\u00F5"],
  ["Otilde", "\u00D5"],
  ["uacute", "\u00FA"],
  ["Uacute", "\u00DA"],
  ["uuml", "\u00FC"],
  ["Uuml", "\u00DC"],
  ["ordf", "\u00AA"],
  ["ordm", "\u00BA"],
  ["sup1", "\u00B9"],
  ["sup2", "\u00B2"],
  ["sup3", "\u00B3"],
  ["frac14", "\u00BC"],
  ["frac12", "\u00BD"],
  ["frac34", "\u00BE"],
]);

function fail(file, position, code, message) {
  const { line, character } = file.getLineAndCharacterOfPosition(position);
  throw Object.assign(new Error(message), { code, line: line + 1, column: character + 1 });
}

function spanOf(file, sourceName, node) {
  const start = file.getLineAndCharacterOfPosition(node.getStart(file));
  const endPos = Math.max(node.getStart(file), node.getEnd());
  const end = file.getLineAndCharacterOfPosition(endPos);
  return {
    source: sourceName,
    startLine: start.line + 1,
    startColumn: start.character + 1,
    endLine: end.line + 1,
    endColumn: Math.max(1, end.character + 1),
  };
}

function unwrap(node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isValidIdentifier(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

function decodeHtmlEntities(text, onUnknownEntity = null) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (match, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match;
    }
    if (NAMED_HTML_ENTITIES.has(body)) {
      return NAMED_HTML_ENTITIES.get(body);
    }
    if (onUnknownEntity) onUnknownEntity(match);
    return match;
  });
}

function normalizeJsxText(rawText, onUnknownEntity = null) {
  const lines = rawText.split(/\r\n|\n|\r/);
  if (lines.length === 1) {
    return decodeHtmlEntities(lines[0], onUnknownEntity);
  }

  let lastNonEmpty = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().length > 0) {
      lastNonEmpty = i;
    }
  }
  if (lastNonEmpty === -1) {
    return "";
  }

  const cleaned = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\t/g, " ");
    if (i > 0) line = line.replace(/^ +/, "");
    if (i < lines.length - 1) line = line.replace(/ +$/, "");
    if (line.length > 0) {
      cleaned.push(line);
    }
  }
  return decodeHtmlEntities(cleaned.join(" "), onUnknownEntity);
}

function containsJsx(root) {
  let isFound = false;
  const walk = node => {
    if (isFound) return;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      isFound = true;
      return;
    }
    ts.forEachChild(node, walk);
  };
  walk(root);
  return isFound;
}

function collectImports(file, sourceName) {
  const imports = [];
  const importsByLocal = new Map();
  const reactNamespaces = new Set(["React"]);
  const fragmentAliases = new Set();

  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    const specifier = statement.moduleSpecifier.text;
    const isReactModule = specifier === "react";
    const clause = statement.importClause;
    if (!clause) continue;

    const isClauseTypeOnly = Boolean(clause.isTypeOnly);

    if (clause.name) {
      const item = {
        localName: clause.name.text,
        importedName: "default",
        specifier,
        kind: "default",
        isTypeOnly: isClauseTypeOnly,
        span: spanOf(file, sourceName, clause.name),
      };
      imports.push(item);
      importsByLocal.set(item.localName, item);
      if (isReactModule) reactNamespaces.add(item.localName);
    }

    const bindings = clause.namedBindings;
    if (!bindings) continue;

    if (ts.isNamespaceImport(bindings)) {
      const item = {
        localName: bindings.name.text,
        importedName: "*",
        specifier,
        kind: "namespace",
        isTypeOnly: isClauseTypeOnly,
        span: spanOf(file, sourceName, bindings),
      };
      imports.push(item);
      importsByLocal.set(item.localName, item);
      if (isReactModule) reactNamespaces.add(item.localName);
    } else if (ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const localName = element.name.text;
        const importedName = element.propertyName ? element.propertyName.text : localName;
        const item = {
          localName,
          importedName,
          specifier,
          kind: "named",
          isTypeOnly: isClauseTypeOnly || Boolean(element.isTypeOnly),
          span: spanOf(file, sourceName, element),
        };
        imports.push(item);
        importsByLocal.set(item.localName, item);
        if (isReactModule && importedName === "Fragment" && !item.isTypeOnly) {
          fragmentAliases.add(localName);
        }
      }
    }
  }

  return { imports, importsByLocal, reactNamespaces, fragmentAliases };
}

export function collectTypeDeclarations(file) {
  const declarations = new Map();
  for (const statement of file.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      declarations.set(statement.name.text, statement);
    } else if (ts.isTypeAliasDeclaration(statement)) {
      declarations.set(statement.name.text, statement.type);
    }
  }
  return declarations;
}

function readConstantMap(file, name) {
  let entries = null;
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    const declaration = statement.declarationList.declarations.find(item => ts.isIdentifier(item.name) && item.name.text === name);
    const value = declaration?.initializer && unwrap(declaration.initializer);
    if (!value || !ts.isObjectLiteralExpression(value) || !value.properties.length || value.properties.length > 16) continue;
    entries = value.properties.map(property => {
      const text = ts.isPropertyAssignment(property) && unwrap(property.initializer);
      const isKnown = text && (ts.isStringLiteral(text) || ts.isNoSubstitutionTemplateLiteral(text)) &&
        (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text !== "__proto__";
      return isKnown ? [property.name.text, text.text] : null;
    });
  }
  if (!entries?.every(Boolean) || new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  let isReadOnly = true;
  const visit = node => {
    if (ts.isIdentifier(node) && node.text === name) {
      const parent = node.parent;
      const isDeclaration = ts.isVariableDeclaration(parent) && parent.name === node;
      const isPropertyName = (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) && parent.name === node;
      const isRead = ts.isElementAccessExpression(parent) && parent.expression === node &&
        !(ts.isBinaryExpression(parent.parent) && parent.parent.left === parent && isAssignmentOperator(parent.parent.operatorToken.kind)) &&
        !ts.isDeleteExpression(parent.parent) && !ts.isPrefixUnaryExpression(parent.parent) &&
        !ts.isPostfixUnaryExpression(parent.parent) && !ts.isCallExpression(parent.parent);
      if (!isDeclaration && !isPropertyName && !isRead && !ts.isTypeQueryNode(parent)) isReadOnly = false;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return isReadOnly ? entries : null;
}

function chooseFlag(condition, whenTrue, whenFalse) {
  const flag = value => typeof value === "boolean" ? { kind: "literal", value } : value;
  return { kind: "conditional", condition, whenTrue: flag(whenTrue), whenFalse: flag(whenFalse) };
}

function joinFiniteText(prefix, parts) {
  let remaining = 64;
  function join(text, index) {
    if (index === parts.length) return remaining-- > 0 ? { kind: "literal", value: text } : null;
    function expand(expression) {
      if (expression.kind === "literal") return join(text + expression.value + parts[index].text, index + 1);
      if (expression.kind !== "conditional") return null;
      const whenTrue = expand(expression.whenTrue);
      const whenFalse = whenTrue && expand(expression.whenFalse);
      return whenFalse && { kind: "conditional", condition: expression.condition, whenTrue, whenFalse };
    }
    return expand(parts[index].value.expression);
  }
  const expression = join(prefix, 0);
  const depth = node => node.kind === "conditional" ? 1 + Math.max(depth(node.whenTrue), depth(node.whenFalse)) : 1;
  return expression && depth(expression) <= 24 ? expression : null;
}

export function classifyPropType(typeNode, typeDeclarations, visiting = new Set()) {
  if (!typeNode) return { kind: "unknown" };
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return classifyPropType(typeNode.type, typeDeclarations, visiting);
  }
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) return { kind: "text" };
  if (typeNode.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" };
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "flag" };
  if (ts.isArrayTypeNode(typeNode) && typeNode.elementType.kind === ts.SyntaxKind.StringKeyword) {
    return { kind: "text-list" };
  }
  if (ts.isTypeLiteralNode(typeNode) || ts.isArrayTypeNode(typeNode)) return { kind: "data" };
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) &&
      typeNode.typeName.text === "Array" && !typeDeclarations.has("Array") &&
      typeNode.typeArguments?.length === 1 && typeNode.typeArguments[0].kind === ts.SyntaxKind.StringKeyword) {
    return { kind: "text-list" };
  }
  if (ts.isFunctionTypeNode(typeNode)) {
    const [arg] = typeNode.parameters;
    if (typeNode.parameters.length === 1 && arg.type?.kind === ts.SyntaxKind.BooleanKeyword &&
        !arg.dotDotDotToken && !arg.questionToken) return { kind: "flag-event" };
    return { kind: "event" };
  }

  if (ts.isLiteralTypeNode(typeNode)) {
    if (ts.isStringLiteral(typeNode.literal)) return { kind: "text" };
    if (
      typeNode.literal.kind === ts.SyntaxKind.TrueKeyword ||
      typeNode.literal.kind === ts.SyntaxKind.FalseKeyword
    ) {
      return { kind: "flag" };
    }
  }

  if (ts.isUnionTypeNode(typeNode)) {
    const nonNullish = typeNode.types.filter(
      item =>
        item.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isLiteralTypeNode(item) && item.literal.kind === ts.SyntaxKind.NullKeyword)
    );
    if (nonNullish.length > 0) {
      const kinds = nonNullish.map(item => classifyPropType(item, typeDeclarations, visiting).kind);
      if (kinds.every(k => k === "text")) return { kind: "text" };
      if (kinds.every(k => k === "flag")) return { kind: "flag" };
      if (kinds.every(k => k === "event")) return { kind: "event" };
      if (kinds.every(k => k === "flag-event")) return { kind: "flag-event" };
    }
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    const name = ts.isIdentifier(typeNode.typeName)
      ? typeNode.typeName.text
      : ts.isQualifiedName(typeNode.typeName)
        ? typeNode.typeName.right.text
        : "";
    if (ts.isIdentifier(typeNode.typeName) && typeDeclarations.has(name) && !visiting.has(name)) {
      const target = typeDeclarations.get(name);
      if (ts.isInterfaceDeclaration(target)) return { kind: "data" };
      visiting.add(name);
      const resolved = classifyPropType(target, typeDeclarations, visiting);
      visiting.delete(name);
      return resolved;
    }
    if (/(?:EventHandler|MouseEventHandler|KeyboardEventHandler|ChangeEventHandler|FocusEventHandler|FormEventHandler)$/.test(name)) {
      return { kind: "event" };
    }
    if (name === "ReactNode" || name === "ReactElement" || name === "Element") {
      return { kind: "children" };
    }
  }

  return { kind: "unknown" };
}

function extractLiteralUnionKeys(typeNode, typeDeclarations, visiting = new Set()) {
  if (!typeNode) return { isExact: false, keys: new Set() };
  while (ts.isParenthesizedTypeNode(typeNode)) {
    typeNode = typeNode.type;
  }
  if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteral(typeNode.literal)) {
    return { isExact: true, keys: new Set([typeNode.literal.text]) };
  }
  if (ts.isUnionTypeNode(typeNode)) {
    const keys = new Set();
    let isExact = true;
    for (const part of typeNode.types) {
      const sub = extractLiteralUnionKeys(part, typeDeclarations, visiting);
      if (!sub.isExact) isExact = false;
      for (const k of sub.keys) keys.add(k);
    }
    return { isExact, keys };
  }
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const refName = typeNode.typeName.text;
    if (typeDeclarations.has(refName) && !visiting.has(refName)) {
      visiting.add(refName);
      const resolved = extractLiteralUnionKeys(typeDeclarations.get(refName), typeDeclarations, visiting);
      visiting.delete(refName);
      return resolved;
    }
  }
  return { isExact: false, keys: new Set() };
}

function resolveNamedPropType(
  refName,
  isQualifiedReact,
  typeArguments,
  ownerNode,
  typeDeclarations,
  reactNamespaces,
  visiting
) {
  if (!refName) {
    return { props: new Map(), isOpen: true };
  }

  if (!isQualifiedReact && typeDeclarations.has(refName)) {
    if (visiting.has(refName)) {
      return { props: new Map(), isOpen: true };
    }
    visiting.add(refName);
    const resolved = resolvePropTypeShape(typeDeclarations.get(refName), typeDeclarations, reactNamespaces, visiting);
    visiting.delete(refName);
    return resolved;
  }

  if (refName === "PropsWithChildren") {
    const inner = typeArguments?.length >= 1
      ? resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting)
      : { props: new Map(), isOpen: false };
    const props = new Map(inner.props);
    if (!props.has("children")) {
      props.set("children", { name: "children", kind: "children", isOptional: true, node: ownerNode });
    }
    return { props, isOpen: inner.isOpen };
  }

  if ((refName === "PropsWithRef" || (!isQualifiedReact && refName === "Readonly")) && typeArguments?.length >= 1) {
    return resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting);
  }

  if (!isQualifiedReact && refName === "Partial" && typeArguments?.length >= 1) {
    const inner = resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting);
    const props = new Map();
    for (const [key, val] of inner.props) {
      props.set(key, { ...val, isOptional: true });
    }
    return { props, isOpen: inner.isOpen };
  }

  if (!isQualifiedReact && refName === "Required" && typeArguments?.length >= 1) {
    const inner = resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting);
    const props = new Map();
    for (const [key, val] of inner.props) {
      props.set(key, { ...val, isOptional: false });
    }
    return { props, isOpen: inner.isOpen };
  }

  if (!isQualifiedReact && refName === "Pick" && typeArguments?.length >= 2) {
    const inner = resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting);
    const keyInfo = extractLiteralUnionKeys(typeArguments[1], typeDeclarations);
    if (keyInfo.isExact) {
      const props = new Map();
      let isOpen = false;
      for (const key of keyInfo.keys) {
        if (inner.props.has(key)) {
          props.set(key, inner.props.get(key));
        } else if (inner.isOpen) {
          isOpen = true;
        }
      }
      return { props, isOpen };
    }
  }

  if (!isQualifiedReact && refName === "Omit" && typeArguments?.length >= 2) {
    const inner = resolvePropTypeShape(typeArguments[0], typeDeclarations, reactNamespaces, visiting);
    const keyInfo = extractLiteralUnionKeys(typeArguments[1], typeDeclarations);
    if (keyInfo.isExact) {
      const props = new Map(inner.props);
      for (const key of keyInfo.keys) {
        props.delete(key);
      }
      return { props, isOpen: inner.isOpen };
    }
  }

  return { props: new Map(), isOpen: true };
}

function resolvePropTypeShape(typeNode, typeDeclarations, reactNamespaces, visiting = new Set()) {
  if (!typeNode) {
    return { props: new Map(), isOpen: true };
  }

  if (ts.isParenthesizedTypeNode(typeNode)) {
    return resolvePropTypeShape(typeNode.type, typeDeclarations, reactNamespaces, visiting);
  }

  if (ts.isTypeLiteralNode(typeNode)) {
    const props = new Map();
    let isOpen = false;
    for (const member of typeNode.members) {
      if (ts.isIndexSignatureDeclaration(member)) {
        isOpen = true;
        continue;
      }
      if (!ts.isPropertySignature(member)) {
        isOpen = true;
        continue;
      }
      const propName = ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
        ? member.name.text
        : null;
      if (!propName) {
        isOpen = true;
        continue;
      }
      const classified = classifyPropType(member.type, typeDeclarations);
      props.set(propName, {
        name: propName,
        kind: classified.kind,
        isOptional: Boolean(member.questionToken),
        node: member,
      });
    }
    return { props, isOpen };
  }

  if (ts.isInterfaceDeclaration(typeNode)) {
    const props = new Map();
    let isOpen = false;
    if (typeNode.heritageClauses) {
      for (const clause of typeNode.heritageClauses) {
        for (const baseType of clause.types) {
          let baseName = null;
          let isQualifiedReact = false;
          if (ts.isIdentifier(baseType.expression)) {
            baseName = baseType.expression.text;
          } else if (
            ts.isPropertyAccessExpression(baseType.expression) &&
            ts.isIdentifier(baseType.expression.expression) &&
            reactNamespaces.has(baseType.expression.expression.text)
          ) {
            baseName = baseType.expression.name.text;
            isQualifiedReact = true;
          }
          const inherited = resolveNamedPropType(
            baseName,
            isQualifiedReact,
            baseType.typeArguments,
            baseType,
            typeDeclarations,
            reactNamespaces,
            visiting
          );
          for (const [key, val] of inherited.props) props.set(key, val);
          if (inherited.isOpen) isOpen = true;
        }
      }
    }
    for (const member of typeNode.members) {
      if (ts.isIndexSignatureDeclaration(member)) {
        isOpen = true;
        continue;
      }
      if (!ts.isPropertySignature(member)) {
        isOpen = true;
        continue;
      }
      const propName = ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
        ? member.name.text
        : null;
      if (!propName) {
        isOpen = true;
        continue;
      }
      const classified = classifyPropType(member.type, typeDeclarations);
      props.set(propName, {
        name: propName,
        kind: classified.kind,
        isOptional: Boolean(member.questionToken),
        node: member,
      });
    }
    return { props, isOpen };
  }

  if (ts.isIntersectionTypeNode(typeNode)) {
    const props = new Map();
    let isOpen = false;
    for (const branch of typeNode.types) {
      const part = resolvePropTypeShape(branch, typeDeclarations, reactNamespaces, visiting);
      for (const [key, val] of part.props) props.set(key, val);
      if (part.isOpen) isOpen = true;
    }
    return { props, isOpen };
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    let refName = null;
    let isQualifiedReact = false;
    if (ts.isIdentifier(typeNode.typeName)) {
      refName = typeNode.typeName.text;
    } else if (
      ts.isQualifiedName(typeNode.typeName) &&
      ts.isIdentifier(typeNode.typeName.left) &&
      reactNamespaces.has(typeNode.typeName.left.text)
    ) {
      refName = typeNode.typeName.right.text;
      isQualifiedReact = true;
    }

    return resolveNamedPropType(
      refName,
      isQualifiedReact,
      typeNode.typeArguments,
      typeNode,
      typeDeclarations,
      reactNamespaces,
      visiting
    );
  }

  return { props: new Map(), isOpen: true };
}

function hasModifier(node, syntaxKind) {
  return Boolean(node.modifiers?.some(item => item.kind === syntaxKind));
}

function collectExportAliases(file) {
  const aliasesByLocal = new Map();
  const addAlias = (localName, exportName) => {
    if (!aliasesByLocal.has(localName)) aliasesByLocal.set(localName, []);
    const list = aliasesByLocal.get(localName);
    if (!list.includes(exportName)) list.push(exportName);
  };

  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        const localName = element.propertyName ? element.propertyName.text : element.name.text;
        addAlias(localName, element.name.text);
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expr = unwrap(statement.expression);
      if (ts.isIdentifier(expr)) {
        addAlias(expr.text, "default");
      }
    }
  }

  return aliasesByLocal;
}

function getWrapperName(callExpr, reactNamespaces) {
  const callee = unwrap(callExpr.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    reactNamespaces.has(callee.expression.text)
  ) {
    return callee.name.text;
  }
  return null;
}

const REACT_COMPONENT_TYPE_NAMES = new Set([
  "FC",
  "FunctionComponent",
  "VFC",
  "VoidFunctionComponent",
  "ExoticComponent",
  "NamedExoticComponent",
  "ForwardRefExoticComponent",
]);

function extractPropsTypeFromComponentType(typeNode, reactNamespaces, typeDeclarations, visiting = new Set()) {
  if (!typeNode) return { hasType: false, typeNode: null };
  while (ts.isParenthesizedTypeNode(typeNode)) {
    typeNode = typeNode.type;
  }
  if (!ts.isTypeReferenceNode(typeNode)) {
    return { hasType: false, typeNode: null };
  }

  let shortName = null;
  if (ts.isIdentifier(typeNode.typeName)) {
    shortName = typeNode.typeName.text;
    if (typeDeclarations.has(shortName) && !visiting.has(shortName)) {
      visiting.add(shortName);
      const aliased = extractPropsTypeFromComponentType(
        typeDeclarations.get(shortName),
        reactNamespaces,
        typeDeclarations,
        visiting
      );
      visiting.delete(shortName);
      if (aliased.hasType) return aliased;
    }
  } else if (
    ts.isQualifiedName(typeNode.typeName) &&
    ts.isIdentifier(typeNode.typeName.left) &&
    reactNamespaces.has(typeNode.typeName.left.text)
  ) {
    shortName = typeNode.typeName.right.text;
  }

  if (!shortName) return { hasType: false, typeNode: null };
  if (shortName === "MemoExoticComponent" && typeNode.typeArguments?.length >= 1) {
    return extractPropsTypeFromComponentType(typeNode.typeArguments[0], reactNamespaces, typeDeclarations, visiting);
  }
  if (REACT_COMPONENT_TYPE_NAMES.has(shortName)) {
    return {
      hasType: true,
      typeNode: typeNode.typeArguments?.length >= 1 ? typeNode.typeArguments[0] : null,
    };
  }
  return { hasType: false, typeNode: null };
}

function unwrapComponentWrapper(expr, reactNamespaces) {
  let current = unwrap(expr);
  let hasForwardRef = false;
  let wrapperPropType = null;
  let outerWrapperName = null;
  let forwardRefNode = null;

  while (ts.isCallExpression(current)) {
    const wrapper = getWrapperName(current, reactNamespaces);
    if (!outerWrapperName) outerWrapperName = wrapper;
    if (wrapper !== "memo" && wrapper !== "forwardRef") {
      return { fnNode: null, hasForwardRef, wrapperPropType, wrapperName: outerWrapperName, forwardRefNode };
    }
    if (wrapper === "forwardRef") {
      hasForwardRef = true;
      forwardRefNode = current;
      if (!wrapperPropType && current.typeArguments?.length >= 2) {
        wrapperPropType = current.typeArguments[1];
      }
    } else if (wrapper === "memo" && !wrapperPropType && current.typeArguments?.length >= 1) {
      wrapperPropType = current.typeArguments[0];
    }
    const inner = current.arguments[0] ? unwrap(current.arguments[0]) : null;
    if (!inner) {
      return { fnNode: null, hasForwardRef, wrapperPropType, wrapperName: outerWrapperName, forwardRefNode };
    }
    if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) {
      return { fnNode: inner, hasForwardRef, wrapperPropType, wrapperName: outerWrapperName, forwardRefNode };
    }
    current = inner;
  }

  return { fnNode: null, hasForwardRef, wrapperPropType, wrapperName: outerWrapperName, forwardRefNode };
}

function extractComponentCandidates(file, sourceName, reactNamespaces, typeDeclarations, moduleDiagnostics) {
  const aliasesByLocal = collectExportAliases(file);
  const candidates = [];

  const registerCandidate = (
    localName,
    isDirectExport,
    isDefaultExport,
    fnNode,
    spanNode,
    extraDiag = null,
    fallbackPropTypeInfo = { hasType: false, typeNode: null }
  ) => {
    const isComponentShaped = /^[A-Z]/.test(localName) || containsJsx(fnNode.body);
    if (!isComponentShaped) return;

    const exportNames = [];
    if (isDefaultExport) exportNames.push("default");
    if (isDirectExport && !isDefaultExport && localName) exportNames.push(localName);
    for (const alias of aliasesByLocal.get(localName) ?? []) {
      if (!exportNames.includes(alias)) exportNames.push(alias);
    }
    const isExported = exportNames.length > 0;
    if (!isExported) {
      exportNames.push(localName);
    }

    for (const exportName of exportNames) {
      candidates.push({
        localName,
        exportName,
        isExported,
        isPrimaryForLocal: exportName === exportNames[0],
        fnNode,
        parameters: fnNode.parameters,
        body: fnNode.body,
        spanNode,
        extraDiag,
        fallbackPropTypeInfo,
      });
    }
  };

  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.body) {
      const isDirectExport = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      const isDefaultExport = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
      const localName = statement.name?.text ?? "default";
      registerCandidate(localName, isDirectExport, isDefaultExport, statement, statement);
      continue;
    }

    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expr = unwrap(statement.expression);
      if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
        registerCandidate("default", true, true, expr, statement);
      } else if (ts.isCallExpression(expr)) {
        const unwrapped = unwrapComponentWrapper(expr, reactNamespaces);
        if (unwrapped.fnNode) {
          const extraDiag = unwrapped.hasForwardRef
            ? {
                code: "wrapped-component",
                message: "forwardRef wrapper ref parameter is preserved as diagnostic.",
                span: spanOf(file, sourceName, unwrapped.forwardRefNode ?? expr),
              }
            : null;
          const fallbackPropTypeInfo = unwrapped.wrapperPropType
            ? { hasType: true, typeNode: unwrapped.wrapperPropType }
            : { hasType: false, typeNode: null };
          registerCandidate("default", true, true, unwrapped.fnNode, statement, extraDiag, fallbackPropTypeInfo);
        } else {
          moduleDiagnostics.push({
            code: "wrapped-component",
            message: `Default exported call expression '${unwrapped.wrapperName ?? "call"}' could not be statically unwrapped.`,
            span: spanOf(file, sourceName, statement),
          });
        }
      }
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      const isDirectExport = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const localName = decl.name.text;
        const init = unwrap(decl.initializer);
        const declPropTypeInfo = extractPropsTypeFromComponentType(decl.type, reactNamespaces, typeDeclarations);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          registerCandidate(localName, isDirectExport, false, init, statement, null, declPropTypeInfo);
          continue;
        }
        if (ts.isCallExpression(init)) {
          const unwrapped = unwrapComponentWrapper(init, reactNamespaces);
          if (unwrapped.fnNode) {
            const extraDiag = unwrapped.hasForwardRef
              ? {
                  code: "wrapped-component",
                  message: `forwardRef wrapper on '${localName}' preserves ref handling as diagnostic.`,
                  span: spanOf(file, sourceName, unwrapped.forwardRefNode ?? init),
                }
              : null;
            const fallbackPropTypeInfo = unwrapped.wrapperPropType
              ? { hasType: true, typeNode: unwrapped.wrapperPropType }
              : declPropTypeInfo;
            registerCandidate(localName, isDirectExport, false, unwrapped.fnNode, statement, extraDiag, fallbackPropTypeInfo);
          } else if ((isDirectExport || aliasesByLocal.has(localName)) && /^[A-Z]/.test(localName)) {
            moduleDiagnostics.push({
              code: "wrapped-component",
              message: `Exported component '${localName}' wrapped in '${unwrapped.wrapperName ?? "call"}' could not be statically lowered.`,
              span: spanOf(file, sourceName, decl),
            });
          }
        }
      }
    }
  }

  const usedExportNames = new Set();
  for (const candidate of candidates) {
    if (candidate.isExported) {
      usedExportNames.add(candidate.exportName);
    }
  }
  for (const candidate of candidates) {
    if (candidate.isExported) continue;
    if (!usedExportNames.has(candidate.exportName)) {
      usedExportNames.add(candidate.exportName);
      continue;
    }
    let suffix = 0;
    let uniqueName = `__local_${candidate.localName}`;
    while (usedExportNames.has(uniqueName)) {
      suffix += 1;
      uniqueName = `__local_${candidate.localName}_${suffix}`;
    }
    candidate.exportName = uniqueName;
    usedExportNames.add(uniqueName);
  }

  return candidates;
}

function getHookCallName(callExpr, reactNamespaces) {
  const callee = unwrap(callExpr.expression);
  if (ts.isIdentifier(callee) && (callee.text === "use" || /^use[A-Z]/.test(callee.text))) {
    return callee.text;
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    reactNamespaces.has(callee.expression.text) &&
    (callee.name.text === "use" || /^use[A-Z]/.test(callee.name.text))
  ) {
    return `${callee.expression.text}.${callee.name.text}`;
  }
  return null;
}

function normalizeElementAttrName(rawName, namespace) {
  if (namespace === "svg") {
    return SVG_ATTRIBUTE_NAME_MAP.get(rawName) ?? rawName;
  }
  if (HTML_ATTRIBUTE_NAME_MAP.has(rawName)) {
    return HTML_ATTRIBUTE_NAME_MAP.get(rawName);
  }
  if (HTML_BOOLEAN_ATTRIBUTE_MAP.has(rawName)) {
    return HTML_BOOLEAN_ATTRIBUTE_MAP.get(rawName);
  }
  return rawName;
}

function isEventAttrName(rawName) {
  return /^on[A-Z]/.test(rawName);
}

function isCaptureEventAttrName(rawName) {
  return /^on[A-Z].*Capture$/.test(rawName);
}

function normalizeElementEventName(rawName) {
  if (REACT_DOM_EVENT_MAP.has(rawName)) {
    return REACT_DOM_EVENT_MAP.get(rawName);
  }
  return rawName.slice(2).toLowerCase();
}

function hasAttribute(attributes, name, isHtml) {
  const comparer = isHtml
    ? (a, b) => a.toLowerCase() === b.toLowerCase()
    : (a, b) => a === b;
  return attributes.some(item => comparer(item.name, name));
}

function removeAttribute(attributes, name, isHtml) {
  const comparer = isHtml
    ? (a, b) => a.toLowerCase() === b.toLowerCase()
    : (a, b) => a === b;
  const idx = attributes.findIndex(item => comparer(item.name, name));
  if (idx >= 0) attributes.splice(idx, 1);
}

function mergeAttribute(attributes, nextAttr, isHtml) {
  removeAttribute(attributes, nextAttr.name, isHtml);
  attributes.push(nextAttr);
}

function hasEvent(events, name) {
  return events.some(item => item.name === name);
}

function removeEvent(events, name) {
  const idx = events.findIndex(item => item.name === name);
  if (idx >= 0) events.splice(idx, 1);
}

function mergeEvent(events, nextEvent) {
  removeEvent(events, nextEvent.name);
  events.push(nextEvent);
}

function inferKindFromInitializer(initNode, name) {
  if (isEventAttrName(name)) return "event";
  if (HTML_BOOLEAN_ATTRIBUTE_MAP.has(name)) return "flag";
  if (!initNode) return "text";
  const expr = unwrap(initNode);
  if (expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) {
    return "flag";
  }
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return "event";
  }
  return "text";
}

function isAssignmentOperator(kind) {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

export function readReactComponents(source, sourceName, options) {
  return readLinkedComponents(source, sourceName, options).document;
}

export function readLinkedComponents(source, sourceName = "input.tsx", { resolveAsset, resolveComponent } = {}) {
  const file = ts.createSourceFile(sourceName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const syntaxError = file.parseDiagnostics[0];
  if (syntaxError) {
    fail(file, syntaxError.start, "syntax", ts.flattenDiagnosticMessageText(syntaxError.messageText, " "));
  }

  const { imports, importsByLocal, reactNamespaces, fragmentAliases } = collectImports(file, sourceName);
  const typeDeclarations = collectTypeDeclarations(file);
  const moduleDiagnostics = [];
  const candidates = extractComponentCandidates(file, sourceName, reactNamespaces, typeDeclarations, moduleDiagnostics);

  if (candidates.length === 0 && moduleDiagnostics.length === 0) {
    fail(file, 0, "component", "Expected at least one functional React component.");
  }

  const localComponentMap = new Map();
  const componentContexts = [];

  candidates.forEach((candidate, index) => {
    const id = `comp-${index}-${candidate.exportName}`;
    candidate.id = id;

    const diagnostics = [];
    if (candidate.extraDiag) {
      diagnostics.push(candidate.extraDiag);
    }
    const parameters = [];
    const paramMeta = new Map();
    const unsupportedListDefaults = new Set();
    const localBindings = new Map();
    const localSpreadObjects = new Map();
    const opaqueLocals = new Map();
    const localRenderFunctions = new Set();
    let propsObjectName = null;
    let isPropsObjectMutated = false;
    let childrenLocalName = null;
    let childrenDefaultNode = null;
    let restInfo = null;

    const maxAllowedParams = candidate.extraDiag?.code === "wrapped-component" ? 2 : 1;
    if (candidate.parameters.length > maxAllowedParams) {
      fail(file, candidate.parameters[maxAllowedParams].getStart(file), "parameter", "Expected at most one props parameter.");
    }

    function canBeMissing(expression) {
      if (expression.kind === "conditional") return canBeMissing(expression.whenTrue) || canBeMissing(expression.whenFalse);
      const parameter = expression.kind === "reference" && parameters.find(item => item.name === expression.name);
      return Boolean(parameter && !parameter.isRequired && parameter.defaultValue.kind === "absent");
    }

    function lowerExpressionCore(input, depth = 1) {
      const node = unwrap(input);
      if (depth > 32) {
        return { isOk: false, code: "depth", message: "Expression exceeds 32 levels.", node };
      }

      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        return { isOk: true, type: "string", expression: { kind: "literal", value: node.text } };
      }

      if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
        return { isOk: true, type: "boolean", expression: { kind: "literal", value: node.kind === ts.SyntaxKind.TrueKeyword } };
      }

      if (ts.isIdentifier(node)) {
        if (opaqueLocals.has(node.text)) {
          return { isOk: false, code: opaqueLocals.get(node.text).code, message: opaqueLocals.get(node.text).message, node };
        }
        const bound = localBindings.get(node.text);
        if (bound?.kind === "prop") {
          const meta = paramMeta.get(bound.propName);
          if (meta && (meta.kind === "text" || meta.kind === "flag")) {
            return {
              isOk: true,
              type: meta.kind === "text" ? "string" : "boolean",
              expression: { kind: "reference", name: meta.name },
            };
          }
        }
        if (bound?.kind === "expr") {
          return bound.result;
        }
        const imported = bound ? null : importsByLocal.get(node.text);
        const asset = imported?.kind === "default" && !imported.isTypeOnly && node.text !== propsObjectName &&
          resolveAsset?.(imported.specifier);
        if (asset) return { isOk: true, type: "string", expression: { kind: "literal", value: asset } };
        return { isOk: false, code: "opaque-expression", message: `Unresolved identifier '${node.text}'.`, node };
      }

      if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
        const target = unwrap(node.expression);
        if (propsObjectName && ts.isIdentifier(target) && target.text === propsObjectName) {
          if (isPropsObjectMutated) {
            return {
              isOk: false,
              code: "mutated-binding",
              message: `Mutated props object '${propsObjectName}' cannot be statically propagated.`,
              node,
            };
          }
          if (opaqueLocals.has(`props.${node.name.text}`)) {
            const info = opaqueLocals.get(`props.${node.name.text}`);
            return { isOk: false, code: info.code, message: info.message, node };
          }
          const meta = paramMeta.get(node.name.text);
          if (meta && (meta.kind === "text" || meta.kind === "flag")) {
            return {
              isOk: true,
              type: meta.kind === "text" ? "string" : "boolean",
              expression: { kind: "reference", name: meta.name },
            };
          }
        }
        return { isOk: false, code: "opaque-expression", message: "Unsupported property access in expression.", node };
      }

      if (ts.isConditionalExpression(node)) {
        const cond = lowerExpressionCore(node.condition, depth + 1);
        const yes = lowerExpressionCore(node.whenTrue, depth + 1);
        const no = lowerExpressionCore(node.whenFalse, depth + 1);
        if (cond.isOk && cond.type === "boolean" && yes.isOk && no.isOk && yes.type === no.type) {
          return {
            isOk: true,
            type: yes.type,
            expression: {
              kind: "conditional",
              condition: cond.expression,
              whenTrue: yes.expression,
              whenFalse: no.expression,
            },
          };
        }
        return { isOk: false, code: "opaque-expression", message: "Conditional expression could not be statically typed.", node };
      }

      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
        const sides = [node.left, node.right].map(side => lowerExpressionCore(side, depth + 1));
        const known = sides.findIndex(side => side.isOk && side.type === "string" && side.expression.kind === "literal");
        const value = sides[1 - known];
        if (known >= 0 && value.isOk && value.type === "string") {
          const equality = { kind: "equals", value: value.expression, expected: sides[known].expression.value };
          return {
            isOk: true, type: "boolean",
            expression: node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? equality : {
              kind: "conditional", condition: equality,
              whenTrue: { kind: "literal", value: false }, whenFalse: { kind: "literal", value: true }
            }
          };
        }
      }

      if (ts.isNumericLiteral(node)) {
        return { isOk: true, type: "string", expression: { kind: "literal", value: node.text } };
      }

      if (ts.isPrefixUnaryExpression(node)) {
        const operand = unwrap(node.operand);
        if (node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(operand)) {
          return { isOk: true, type: "string", expression: { kind: "literal", value: String(-Number(operand.text)) } };
        }
        const value = node.operator === ts.SyntaxKind.ExclamationToken && lowerExpressionCore(operand, depth + 1);
        if (value?.isOk && value.type === "boolean") {
          return { isOk: true, type: "boolean", expression: chooseFlag(value.expression, false, true) };
        }
      }

      if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
        const left = lowerExpressionCore(node.left, depth + 1);
        const right = lowerExpressionCore(node.right, depth + 1);
        if (left.isOk && right.isOk && left.type === "boolean" && right.type === "boolean") {
          return {
            isOk: true, type: "boolean",
            expression: node.operatorToken.kind === ts.SyntaxKind.BarBarToken
              ? chooseFlag(left.expression, true, right.expression) : chooseFlag(left.expression, right.expression, false)
          };
        }
      }

      if (ts.isTemplateExpression(node)) {
        const parts = node.templateSpans.map(part => ({
          value: lowerExpressionCore(part.expression, depth + 1), text: part.literal.text
        }));
        if (parts.every(part => part.value.isOk && part.value.type === "string")) {
          const expression = joinFiniteText(node.head.text, parts);
          if (expression) return { isOk: true, type: "string", expression };
          if (parts.every(part => !canBeMissing(part.value.expression))) {
            const pieces = [node.head.text, ...parts.flatMap(part => [part.value.expression, part.text])]
              .map(part => typeof part === "string" ? { kind: "literal", value: part } : part)
              .filter(part => part.kind !== "literal" || part.value);
            return { isOk: true, type: "string", expression: pieces.reduce((left, right) => ({ kind: "concat", left, right })) };
          }
        }
        return { isOk: false, code: "opaque-expression", message: "Template depends on a value without a finite set.", node };
      }

      if (ts.isElementAccessExpression(node) && !node.questionDotToken) {
        const target = unwrap(node.expression);
        const isShadowed = ts.isIdentifier(target) && (localBindings.has(target.text) || opaqueLocals.has(target.text) ||
          localRenderFunctions.has(target.text) || target.text === propsObjectName);
        const entries = ts.isIdentifier(target) && !isShadowed && readConstantMap(file, target.text);
        const key = lowerExpressionCore(node.argumentExpression, depth + 1);
        if (entries && key.isOk && key.type === "string") {
          return {
            isOk: true, type: "string",
            expression: entries.reduceRight((whenFalse, [expected, value]) => ({
              kind: "conditional", condition: { kind: "equals", value: key.expression, expected },
              whenTrue: { kind: "literal", value }, whenFalse
            }), { kind: "literal", value: "" })
          };
        }
      }

      return { isOk: false, code: "opaque-expression", message: "Unsupported expression preserved as opaque.", node };
    }

    const seenOpaqueHandlerPositions = new Set();
    function scanOpaqueSubtreeHandlers(rootNode) {
      if (!rootNode) return;
      const visit = node => {
        if (ts.isJsxAttribute(node)) {
          const name = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(file);
          if (isEventAttrName(name) && !seenOpaqueHandlerPositions.has(node.getStart(file))) {
            seenOpaqueHandlerPositions.add(node.getStart(file));
            diagnostics.push({
              code: "opaque-handler",
              message: `Handler '${name}' inside opaque JSX subtree preserved as diagnostic.`,
              span: spanOf(file, sourceName, node),
            });
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(rootNode);
    }

    function lowerDefaultValue(initNode, paramKind, paramName) {
      const node = unwrap(initNode);
      if (node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === "undefined")) {
        return { kind: "absent" };
      }
      if (["text-list", "number", "data"].includes(paramKind)) {
        scanOpaqueSubtreeHandlers(node);
        unsupportedListDefaults.add(paramName);
        diagnostics.push({
          code: "opaque-default",
          message: `Default for '${paramName}' cannot be statically propagated.`,
          span: spanOf(file, sourceName, node),
        });
        return { kind: "absent" };
      }
      if (paramKind === "event" || paramKind === "flag-event") {
        scanOpaqueSubtreeHandlers(node);
        diagnostics.push({
          code: "opaque-handler",
          message: `Default event handler for '${paramName}' preserved as diagnostic.`,
          span: spanOf(file, sourceName, node),
        });
        return { kind: "absent" };
      }
      if (paramKind === "text") {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          return node.text.length === 0 ? { kind: "empty" } : { kind: "literal-text", value: node.text };
        }
        const lowered = lowerExpressionCore(node);
        if (lowered.isOk && lowered.type === "string") {
          return { kind: "text-expression", expression: lowered.expression };
        }
        scanOpaqueSubtreeHandlers(node);
        return {
          kind: "opaque",
          diagnostic: {
            code: "opaque-default",
            message: "Default value expression preserved as opaque.",
            span: spanOf(file, sourceName, node),
          },
        };
      }
      if (paramKind === "flag") {
        if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
          return { kind: "literal-flag", value: node.kind === ts.SyntaxKind.TrueKeyword };
        }
        const lowered = lowerExpressionCore(node);
        if (lowered.isOk && lowered.type === "boolean") {
          return { kind: "flag-expression", expression: lowered.expression };
        }
        scanOpaqueSubtreeHandlers(node);
        return {
          kind: "opaque",
          diagnostic: {
            code: "opaque-default",
            message: "Boolean default value preserved as opaque.",
            span: spanOf(file, sourceName, node),
          },
        };
      }
      scanOpaqueSubtreeHandlers(node);
      return { kind: "absent" };
    }

    let shape = { props: new Map(), isOpen: false };
    if (candidate.parameters.length >= 1) {
      const param = candidate.parameters[0];
      const fallbackInfo = candidate.fallbackPropTypeInfo ?? { hasType: false, typeNode: null };
      const effectivePropType = param.type ?? fallbackInfo.typeNode;
      if (effectivePropType) {
        shape = resolvePropTypeShape(effectivePropType, typeDeclarations, reactNamespaces);
      } else if (fallbackInfo.hasType) {
        shape = { props: new Map(), isOpen: false };
      } else {
        shape = { props: new Map(), isOpen: true };
        diagnostics.push({
          code: "untyped-props",
          message: "Component props parameter has no static TypeScript type; parameter kinds are inferred.",
          span: spanOf(file, sourceName, param),
        });
      }
      const declaredDestructured = new Set();
      const destructuredDefaults = new Map();
      const destructuredAliases = new Map();

      if (ts.isIdentifier(param.name)) {
        propsObjectName = param.name.text;
        for (const [propName, info] of shape.props) {
          if (propName === "children") continue;
          if (!isValidIdentifier(propName)) {
            diagnostics.push({
              code: "unsupported-prop-name",
              message: `Prop name '${propName}' is not a valid component parameter identifier.`,
              span: spanOf(file, sourceName, info.node),
            });
            continue;
          }
          if (["text", "flag", "event", "flag-event", "text-list", "number", "data"].includes(info.kind)) {
            paramMeta.set(propName, {
              name: propName,
              kind: info.kind,
              isRequired: !info.isOptional,
              defaultValue: { kind: "absent" },
              span: spanOf(file, sourceName, info.node),
            });
          } else {
            diagnostics.push({
              code: "unsupported-prop-type",
              message: `Prop '${propName}' has an unsupported TypeScript type.`,
              span: spanOf(file, sourceName, info.node),
            });
            opaqueLocals.set(`props.${propName}`, {
              code: "unsupported-prop-type",
              message: `Prop '${propName}' has an unsupported TypeScript type.`,
            });
          }
        }
      } else if (ts.isObjectBindingPattern(param.name)) {
        for (const element of param.name.elements) {
          if (element.dotDotDotToken) {
            if (ts.isIdentifier(element.name)) {
              restInfo = {
                localName: element.name.text,
                isOpen: shape.isOpen,
                hasUnsupportedKeys: false,
                unsupportedKeyNames: [],
                span: spanOf(file, sourceName, element),
                remainingProps: [],
              };
            }
            continue;
          }
          if (!ts.isIdentifier(element.name)) continue;
          const externalName =
            element.propertyName && (ts.isIdentifier(element.propertyName) || ts.isStringLiteral(element.propertyName))
              ? element.propertyName.text
              : element.name.text;
          const localName = element.name.text;
          declaredDestructured.add(externalName);
          destructuredAliases.set(localName, externalName);
          if (element.initializer) {
            destructuredDefaults.set(externalName, element.initializer);
          }
          if (externalName === "children") {
            childrenLocalName = localName;
            if (element.initializer) {
              childrenDefaultNode = element.initializer;
            }
          }
        }

        for (const [propName, info] of shape.props) {
          if (propName === "children") {
            if (!declaredDestructured.has("children") && restInfo) {
              restInfo.hasUnsupportedKeys = true;
              restInfo.unsupportedKeyNames.push("children");
            }
            continue;
          }
          if (!isValidIdentifier(propName)) {
            diagnostics.push({
              code: "unsupported-prop-name",
              message: `Prop name '${propName}' is not a valid component parameter identifier.`,
              span: spanOf(file, sourceName, info.node),
            });
            if (!declaredDestructured.has(propName) && restInfo) {
              restInfo.hasUnsupportedKeys = true;
              restInfo.unsupportedKeyNames.push(propName);
            }
            continue;
          }
          if (!["text", "flag", "event", "flag-event", "text-list", "number", "data"].includes(info.kind)) {
            diagnostics.push({
              code: "unsupported-prop-type",
              message: `Prop '${propName}' has an unsupported TypeScript type.`,
              span: spanOf(file, sourceName, info.node),
            });
            if (!declaredDestructured.has(propName) && restInfo) {
              restInfo.hasUnsupportedKeys = true;
              restInfo.unsupportedKeyNames.push(propName);
            }
            continue;
          }
          const hasDefault = destructuredDefaults.has(propName);
          paramMeta.set(propName, {
            name: propName,
            kind: info.kind,
            isRequired: !info.isOptional && !hasDefault,
            defaultValue: { kind: "absent" },
            span: spanOf(file, sourceName, info.node),
          });
        }

        for (const [localName, externalName] of destructuredAliases) {
          if (externalName === "children") continue;
          if (!isValidIdentifier(externalName)) {
            if (!shape.props.has(externalName)) {
              diagnostics.push({
                code: "unsupported-prop-name",
                message: `Prop name '${externalName}' is not a valid component parameter identifier.`,
                span: spanOf(file, sourceName, param),
              });
            }
            opaqueLocals.set(localName, {
              code: "unsupported-prop-name",
              message: `Prop name '${externalName}' is not a valid component parameter identifier.`,
            });
            continue;
          }
          if (shape.props.has(externalName) && !paramMeta.has(externalName)) {
            opaqueLocals.set(localName, {
              code: "unsupported-prop-type",
              message: `Prop '${externalName}' has an unsupported TypeScript type.`,
            });
            continue;
          }
          if (!paramMeta.has(externalName)) {
            const init = destructuredDefaults.get(externalName);
            const inferredKind = inferKindFromInitializer(init, externalName);
            if (shape.isOpen) {
              diagnostics.push({
                code: "inferred-prop-type",
                message: `Prop '${externalName}' comes from an open or unresolved type; kind '${inferredKind}' was inferred.`,
                span: spanOf(file, sourceName, param),
              });
            }
            paramMeta.set(externalName, {
              name: externalName,
              kind: inferredKind,
              isRequired: !shape.isOpen && !init,
              defaultValue: { kind: "absent" },
              span: spanOf(file, sourceName, param),
            });
          }
          if (paramMeta.has(externalName)) {
            localBindings.set(localName, { kind: "prop", propName: externalName });
          }
        }

        if (restInfo && !restInfo.isOpen) {
          for (const [propName, meta] of paramMeta) {
            if (!declaredDestructured.has(propName)) {
              restInfo.remainingProps.push(meta);
            }
          }
        }

        if (childrenDefaultNode) {
          scanOpaqueSubtreeHandlers(childrenDefaultNode);
        }

        for (const [externalName, initNode] of destructuredDefaults) {
          const meta = paramMeta.get(externalName);
          if (!meta) {
            scanOpaqueSubtreeHandlers(initNode);
            continue;
          }
          meta.defaultValue = lowerDefaultValue(initNode, meta.kind, externalName);
        }
      }

      for (const meta of paramMeta.values()) {
        parameters.push(meta);
      }
    }

    const ctx = {
      candidate,
      unsupportedListDefaults,
      shape,
      diagnostics,
      parameters,
      paramMeta,
      localBindings,
      localSpreadObjects,
      opaqueLocals,
      localRenderFunctions,
      propsObjectName,
      markPropsObjectMutated: () => {
        isPropsObjectMutated = true;
      },
      isPropsObjectMutated: () => isPropsObjectMutated,
      childrenLocalName,
      childrenDefaultNode,
      restInfo,
      lowerExpression: lowerExpressionCore,
      lowerDefaultValue,
      scanOpaqueSubtreeHandlers,
      bodyResult: null,
      isChildrenRef: null,
    };

    componentContexts.push(ctx);
    if (candidate.isPrimaryForLocal) {
      localComponentMap.set(candidate.localName, ctx);
    }
  });

  const MUTATING_ARRAY_METHODS = new Set([
    "copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"
  ]);
  const MUTATING_OBJECT_METHODS = new Set([
    "assign",
    "defineProperty",
    "defineProperties",
    "setPrototypeOf",
  ]);
  const MUTATING_REFLECT_METHODS = new Set(["set", "deleteProperty", "defineProperty", "setPrototypeOf"]);

  function collectTargetRootIdentifier(targetNode, mutatedIds) {
    let node = unwrap(targetNode);
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      node = unwrap(node.expression);
    }
    if (ts.isIdentifier(node)) {
      mutatedIds.add(node.text);
    }
  }

  function collectAssignedRootIdentifiers(targetNode, mutatedIds) {
    const node = unwrap(targetNode);
    if (ts.isIdentifier(node)) {
      mutatedIds.add(node.text);
      return;
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      collectAssignedRootIdentifiers(node.expression, mutatedIds);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isShorthandPropertyAssignment(prop)) {
          mutatedIds.add(prop.name.text);
        } else if (ts.isPropertyAssignment(prop)) {
          collectAssignedRootIdentifiers(prop.initializer, mutatedIds);
        } else if (ts.isSpreadAssignment(prop)) {
          collectAssignedRootIdentifiers(prop.expression, mutatedIds);
        }
      }
      return;
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const elem of node.elements) {
        if (ts.isSpreadElement(elem)) {
          collectAssignedRootIdentifiers(elem.expression, mutatedIds);
        } else if (!ts.isOmittedExpression(elem)) {
          collectAssignedRootIdentifiers(elem, mutatedIds);
        }
      }
      return;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      collectAssignedRootIdentifiers(node.left, mutatedIds);
    }
  }

  for (const ctx of componentContexts) {
    const {
      candidate,
      shape,
      diagnostics,
      parameters,
      paramMeta,
      localBindings,
      localSpreadObjects,
      opaqueLocals,
      localRenderFunctions,
      propsObjectName,
      markPropsObjectMutated,
      isPropsObjectMutated: getPropsObjectMutated,
      restInfo,
      lowerExpression,
      lowerDefaultValue,
      scanOpaqueSubtreeHandlers,
    } = ctx;

    ctx.states = [];
    ctx.identifiers = [];
    ctx.setters = new Map();
    ctx.handlers = new Map();
    ctx.elementRefs = new Map();
    ctx.animations = [];
    const loweredHooks = new Set();
    const gestures = createGestures(file, (node, isWhole) => {
      const owner = isWhole ? node : ts.isPropertyAccessExpression(node) && node.name.text === "current" ? unwrap(node.expression) : null;
      return owner && ts.isIdentifier(owner) && ctx.elementRefs.has(owner.text) ? owner.text : null;
    });

    function report(error) {
      if (!error.isRefusal) throw error;
      diagnostics.push({ code: error.code, message: error.message, span: spanOf(file, sourceName, error.node) });
    }

    function importedMotion(node) {
      if (!ts.isIdentifier(node) || isShadowed(node)) return null;
      const item = importsByLocal.get(node.text);
      return item?.kind === "named" && !item.isTypeOnly && motionPackages.has(item.specifier) ? item.importedName : null;
    }

    Object.assign(ctx, { gestures, report, importedMotion });

    function lowerMotionValue(decl, init, mutatedIds) {
      const hook = ts.isIdentifier(decl.name) && ts.isCallExpression(init) && !init.questionDotToken && importedMotion(unwrap(init.expression));
      if (!hook || !/^use[A-Z]/.test(hook) || mutatedIds.has(decl.name.text)) return false;
      loweredHooks.add(init);
      try {
        gestures.declare(decl.name.text, hook, init);
      } catch (error) {
        report(error);
      }
      return true;
    }

    function importedHook(call) {
      const callee = unwrap(call.expression);
      const root = ts.isPropertyAccessExpression(callee) ? callee.expression : callee;
      if (!ts.isIdentifier(root) || localBindings.has(root.text) || root.text === propsObjectName ||
          opaqueLocals.has(root.text) || localRenderFunctions.has(root.text)) return null;
      const item = importsByLocal.get(root.text);
      if (item?.specifier !== "react" || item.isTypeOnly) return null;
      const name = item.kind === "named" && root === callee ? item.importedName :
        item.kind !== "named" && root !== callee ? callee.name.text : "";
      return /^use[A-Z]/.test(name) ? name : null;
    }

    function lowerIdentifier(decl, init, mutatedIds) {
      if (!ts.isIdentifier(decl.name) || !ts.isCallExpression(init) || init.arguments.length || init.questionDotToken ||
          importedHook(init) !== "useId") return false;
      const name = decl.name.text;
      if (mutatedIds.has(name) || localBindings.has(name) || paramMeta.has(name) || !isValidIdentifier(name)) return false;
      ctx.identifiers.push({ name, span: spanOf(file, sourceName, decl) });
      localBindings.set(name, {
        kind: "expr", result: { isOk: true, type: "string", expression: { kind: "reference", name } }
      });
      loweredHooks.add(init);
      return true;
    }

    function lowerElementRef(decl, init, mutatedIds) {
      if (!ts.isIdentifier(decl.name) || !ts.isCallExpression(init) || init.questionDotToken || importedHook(init) !== "useRef" ||
          init.arguments.length !== 1 || init.arguments[0].kind !== ts.SyntaxKind.NullKeyword) return false;
      const name = decl.name.text;
      if (mutatedIds.has(name) || localBindings.has(name) || paramMeta.has(name)) return false;
      let owners = 0;
      let isValid = true;
      const visit = (node, isNested) => {
        if (ts.isIdentifier(node) && node.text === name && node !== decl.name && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
          const { parent } = node;
          if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent) && parent.parent.name.getText(file) === "ref" &&
            /^[a-z]/.test(parent.parent.parent.parent.tagName.getText(file)) && !isNested) owners++;
          else if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent) && parent.parent.name.getText(file) === "dragConstraints") return;
          else if (!(ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === "current")) isValid = false;
        }
        const entersFunction = node !== candidate.fnNode && ts.isFunctionLike(node);
        ts.forEachChild(node, child => visit(child, isNested || entersFunction));
      };
      visit(candidate.body, false);
      if (!isValid || owners !== 1) return false;
      ctx.elementRefs.set(name, null);
      loweredHooks.add(init);
      return true;
    }

    function lowerState(decl, init, mutatedIds) {
      if (!ts.isArrayBindingPattern(decl.name) || decl.name.elements.length !== 2 ||
          !ts.isCallExpression(init) || init.arguments.length !== 1 || init.questionDotToken ||
          importedHook(init) !== "useState") return false;
      const pair = decl.name.elements;
      if (!pair.every(item => ts.isBindingElement(item) && ts.isIdentifier(item.name) &&
          !item.initializer && !item.dotDotDotToken && isValidIdentifier(item.name.text) &&
          !mutatedIds.has(item.name.text) && !localBindings.has(item.name.text))) return false;
      const [name, setter] = pair.map(item => item.name.text);
      if (name === setter || paramMeta.has(name)) return false;
      const initial = lowerExpression(init.arguments[0]);
      if (initial.type !== "boolean") return false;
      const expr = initial.expression;
      if (expr.kind !== "literal" && !(expr.kind === "reference" && paramMeta.get(expr.name)?.kind === "flag")) {
        return false;
      }
      ctx.states.push({ name, initial: expr, span: spanOf(file, sourceName, decl) });
      ctx.setters.set(setter, name);
      localBindings.set(name, {
        kind: "expr",
        result: { isOk: true, type: "boolean", expression: { kind: "reference", name } },
      });
      localBindings.set(setter, { kind: "setter" });
      loweredHooks.add(init);
      return true;
    }

    function isSetterUse(node) {
      if (!ts.isIdentifier(node) || !ctx.setters.has(node.text)) return false;
      const parent = node.parent;
      return !(ts.isBindingElement(parent) ||
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        ts.isJsxAttribute(parent));
    }

    function collectHandlers(body) {
      if (!ts.isBlock(body)) return;
      for (const statement of body.statements) {
        const found = ts.isFunctionDeclaration(statement) ? [[statement.name, statement]]
          : ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const
            ? statement.declarationList.declarations.map(item => [item.name, item.initializer && unwrap(item.initializer)]) : [];
        for (const [name, fn] of found) {
          if (!name || !ts.isIdentifier(name) || !fn || !ts.isFunctionLike(fn) || containsJsx(fn)) continue;
          let isHandler = true;
          const visit = node => {
            if (ts.isIdentifier(node) && node !== name && node.text === name.text) {
              const { parent } = node;
              const isKey = (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isJsxAttribute(parent)) && parent.name === node;
              if (!isKey && !(ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent))) isHandler = false;
            }
            ts.forEachChild(node, visit);
          };
          visit(body);
          if (isHandler) ctx.handlers.set(name.text, fn);
        }
      }
    }

    function scanRenderActions(rootNode) {
      const handlers = new Set(ctx.handlers.values());
      const visit = (node, inHandler) => {
        if (handlers.has(node)) return;
        const isFunction = ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);
        if (inHandler && isFunction) return;
        const isCall = ts.isCallExpression(node);
        if (isSetterUse(node) || (isCall && resolveEventHandlerParam(node.expression))) {
          diagnostics.push({
            code: "render-action",
            message: "Using a setter or callback outside a supported event handler is not supported.",
            span: spanOf(file, sourceName, node),
          });
        }
        if (isCall) {
          const hookName = importedHook(node) ?? getHookCallName(node, reactNamespaces);
          if (hookName && !loweredHooks.has(node)) {
            diagnostics.push({
              code: "unknown-hook",
              message: `Hook '${hookName}' is not statically lowered.`,
              span: spanOf(file, sourceName, node),
            });
          }
        }
        const entersHandler = ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && isEventAttrName(node.name.text);
        ts.forEachChild(node, child => visit(child, inHandler || entersHandler));
      };
      visit(rootNode, false);
    }

    function scanMutations(rootNode) {
      const mutatedIds = new Set();
      const visit = node => {
        if (node !== candidate.fnNode && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) {
          return;
        }
        if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
          collectAssignedRootIdentifiers(node.left, mutatedIds);
        } else if (
          (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
          (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
        ) {
          collectTargetRootIdentifier(node.operand, mutatedIds);
        } else if (ts.isDeleteExpression(node)) {
          collectTargetRootIdentifier(node.expression, mutatedIds);
        } else if (ts.isCallExpression(node)) {
          const callee = unwrap(node.expression);
          if (ts.isPropertyAccessExpression(callee) && MUTATING_ARRAY_METHODS.has(callee.name.text)) {
            collectTargetRootIdentifier(callee.expression, mutatedIds);
          }
          if (
            node.arguments.length >= 1 &&
            ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            ((callee.expression.text === "Object" && MUTATING_OBJECT_METHODS.has(callee.name.text)) ||
              (callee.expression.text === "Reflect" && MUTATING_REFLECT_METHODS.has(callee.name.text)))
          ) {
            collectTargetRootIdentifier(node.arguments[0], mutatedIds);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(rootNode);
      return mutatedIds;
    }

    function resolveEventHandlerParam(exprNode) {
      const node = unwrap(exprNode);
      if (ts.isIdentifier(node)) {
        if (opaqueLocals.has(node.text)) return null;
        const bound = localBindings.get(node.text);
        if (bound?.kind === "prop") {
          const meta = paramMeta.get(bound.propName);
          if (meta?.kind === "event" || meta?.kind === "flag-event") return meta.name;
        }
        if (bound?.kind === "event") {
          return bound.propName;
        }
      }
      if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
        const target = unwrap(node.expression);
        if (propsObjectName && !getPropsObjectMutated() && ts.isIdentifier(target) && target.text === propsObjectName) {
          const meta = paramMeta.get(node.name.text);
          if (meta?.kind === "event" || meta?.kind === "flag-event") return meta.name;
        }
      }
      return null;
    }

    function isChildrenRef(exprNode) {
      const node = unwrap(exprNode);
      if (ctx.childrenLocalName && !opaqueLocals.has(ctx.childrenLocalName) && ts.isIdentifier(node) && node.text === ctx.childrenLocalName) {
        return true;
      }
      if (
        propsObjectName &&
        !getPropsObjectMutated() &&
        ts.isPropertyAccessExpression(node) &&
        !node.questionDotToken &&
        ts.isIdentifier(unwrap(node.expression)) &&
        unwrap(node.expression).text === propsObjectName &&
        node.name.text === "children"
      ) {
        return true;
      }
      return false;
    }

    ctx.resolveEventHandlerParam = resolveEventHandlerParam;
    ctx.isChildrenRef = isChildrenRef;

    function hasOtherPropsReference(bodyNode, targetName, ignoredInitNode) {
      let found = false;
      const visit = node => {
        if (found) return;
        if (node === ignoredInitNode) return;
        if (ts.isIdentifier(node) && node.text === targetName) {
          const parent = node.parent;
          const isPropertyName =
            parent &&
            ((ts.isPropertyAccessExpression(parent) && parent.name === node) ||
              (ts.isPropertyAssignment(parent) && parent.name === node) ||
              (ts.isBindingElement(parent) && parent.propertyName === node));
          if (!isPropertyName) {
            found = true;
            return;
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(bodyNode);
      return found;
    }

    function collectReturns(bodyNode) {
      const returns = [];
      const visit = (node, isTopLevel) => {
        if (node !== bodyNode && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) {
          return;
        }
        if (ts.isReturnStatement(node)) {
          returns.push({ node, isTopLevel });
          return;
        }
        ts.forEachChild(node, child => {
          const nextTop = isTopLevel && node === bodyNode;
          visit(child, nextTop);
        });
      };
      visit(bodyNode, true);
      return returns;
    }

    function collectBodyContext(bodyNode) {
      const mutatedIds = scanMutations(bodyNode);

      for (const name of mutatedIds) {
        if (localBindings.has(name)) {
          localBindings.delete(name);
          opaqueLocals.set(name, {
            code: "mutated-binding",
            message: `Mutated binding '${name}' cannot be statically propagated.`,
          });
        }
      }

      if (propsObjectName && mutatedIds.has(propsObjectName)) {
        markPropsObjectMutated();
        diagnostics.push({
          code: "mutated-binding",
          message: `Mutated props object '${propsObjectName}' cannot be statically propagated.`,
          span: spanOf(file, sourceName, candidate.parameters[0]),
        });
      }

      if (ctx.childrenLocalName && mutatedIds.has(ctx.childrenLocalName)) {
        opaqueLocals.set(ctx.childrenLocalName, {
          code: "mutated-binding",
          message: `Mutated children binding '${ctx.childrenLocalName}' cannot be statically propagated.`,
        });
      }

      if (restInfo && mutatedIds.has(restInfo.localName)) {
        restInfo.isMutated = true;
      }

      if (!ts.isBlock(bodyNode)) {
        return { returnExpr: bodyNode, hasConditionalReturns: false, extraReturnNodes: [] };
      }

      const allReturns = collectReturns(bodyNode);
      const topLevelReturns = allReturns.filter(item => item.isTopLevel);
      const nestedReturns = allReturns.filter(item => !item.isTopLevel);
      const hasConditionalReturns = nestedReturns.length > 0 || topLevelReturns.length > 1;

      for (const stmt of bodyNode.statements) {
        if (ts.isReturnStatement(stmt)) continue;

        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
          localRenderFunctions.add(stmt.name.text);
          scanOpaqueSubtreeHandlers(stmt);
          continue;
        }

        if (ts.isVariableStatement(stmt)) {
          const isConst = Boolean(stmt.declarationList.flags & ts.NodeFlags.Const);
          for (const decl of stmt.declarationList.declarations) {
            if (!decl.initializer) continue;
            const init = unwrap(decl.initializer);
            if (isConst && (lowerState(decl, init, mutatedIds) || lowerIdentifier(decl, init, mutatedIds) || lowerElementRef(decl, init, mutatedIds) ||
              lowerMotionValue(decl, init, mutatedIds))) continue;

            if (
              propsObjectName &&
              ts.isObjectBindingPattern(decl.name) &&
              ts.isIdentifier(init) &&
              init.text === propsObjectName
            ) {
              if (getPropsObjectMutated()) {
                for (const elem of decl.name.elements) {
                  if (ts.isIdentifier(elem.name)) {
                    opaqueLocals.set(elem.name.text, {
                      code: "mutated-binding",
                      message: `Destructured binding '${elem.name.text}' from mutated props object cannot be statically propagated.`,
                    });
                  }
                  if (elem.initializer) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                  }
                }
                continue;
              }
              const propsUsedElsewhere = hasOtherPropsReference(bodyNode, propsObjectName, init);
              for (const elem of decl.name.elements) {
                if (elem.dotDotDotToken || !ts.isIdentifier(elem.name)) continue;
                const extName =
                  elem.propertyName && (ts.isIdentifier(elem.propertyName) || ts.isStringLiteral(elem.propertyName))
                    ? elem.propertyName.text
                    : elem.name.text;
                const locName = elem.name.text;
                if (mutatedIds.has(locName)) {
                  if (elem.initializer) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                  }
                  opaqueLocals.set(locName, {
                    code: "mutated-binding",
                    message: `Mutated binding '${locName}' cannot be statically propagated.`,
                  });
                  continue;
                }
                if (extName === "children") {
                  if (elem.initializer && propsUsedElsewhere) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                    opaqueLocals.set(locName, {
                      code: "opaque-default",
                      message: `Body destructuring default on '${locName}' differs from direct '${propsObjectName}.children' access.`,
                    });
                    continue;
                  }
                  ctx.childrenLocalName = locName;
                  if (elem.initializer) {
                    ctx.childrenDefaultNode = elem.initializer;
                    scanOpaqueSubtreeHandlers(elem.initializer);
                  }
                  continue;
                }
                if (!isValidIdentifier(extName)) {
                  if (!shape.props.has(extName)) {
                    diagnostics.push({
                      code: "unsupported-prop-name",
                      message: `Prop name '${extName}' is not a valid component parameter identifier.`,
                      span: spanOf(file, sourceName, elem),
                    });
                  }
                  if (elem.initializer) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                  }
                  opaqueLocals.set(locName, {
                    code: "unsupported-prop-name",
                    message: `Prop name '${extName}' is not a valid component parameter identifier.`,
                  });
                  continue;
                }
                if (!paramMeta.has(extName) && shape.isOpen && !shape.props.has(extName)) {
                  const inferredKind = inferKindFromInitializer(elem.initializer, extName);
                  diagnostics.push({
                    code: "inferred-prop-type",
                    message: `Prop '${extName}' comes from an open or unresolved type; kind '${inferredKind}' was inferred.`,
                    span: spanOf(file, sourceName, elem),
                  });
                  const newMeta = {
                    name: extName,
                    kind: inferredKind,
                    isRequired: false,
                    defaultValue: { kind: "absent" },
                    span: spanOf(file, sourceName, elem),
                  };
                  paramMeta.set(extName, newMeta);
                  parameters.push(newMeta);
                }
                if (paramMeta.has(extName)) {
                  if (elem.initializer && propsUsedElsewhere) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                    opaqueLocals.set(locName, {
                      code: "opaque-default",
                      message: `Body destructuring default on '${locName}' differs from direct '${propsObjectName}.${extName}' access.`,
                    });
                    continue;
                  }
                  localBindings.set(locName, { kind: "prop", propName: extName });
                  if (elem.initializer) {
                    const meta = paramMeta.get(extName);
                    meta.defaultValue = lowerDefaultValue(elem.initializer, meta.kind, extName);
                    meta.isRequired = false;
                  }
                } else if (opaqueLocals.has(`props.${extName}`)) {
                  if (elem.initializer) {
                    scanOpaqueSubtreeHandlers(elem.initializer);
                  }
                  opaqueLocals.set(locName, opaqueLocals.get(`props.${extName}`));
                }
              }
              continue;
            }

            let detectedHook = null;
            const findHookInInit = node => {
              if (detectedHook) return;
              if (ts.isCallExpression(node)) {
                const name = getHookCallName(node, reactNamespaces);
                if (name) {
                  detectedHook = name;
                  return;
                }
              }
              ts.forEachChild(node, findHookInInit);
            };
            findHookInInit(init);

            if (detectedHook) {
              scanOpaqueSubtreeHandlers(init);
              const markOpaqueBinding = bindingName => {
                if (ts.isIdentifier(bindingName)) {
                  opaqueLocals.set(bindingName.text, {
                    code: "unknown-hook",
                    message: `Value from hook '${detectedHook}' is opaque.`,
                  });
                } else if (ts.isArrayBindingPattern(bindingName) || ts.isObjectBindingPattern(bindingName)) {
                  for (const elem of bindingName.elements) {
                    if (ts.isBindingElement(elem)) markOpaqueBinding(elem.name);
                  }
                }
              };
              markOpaqueBinding(decl.name);
              continue;
            }

            if (isConst && ts.isIdentifier(decl.name)) {
              if (mutatedIds.has(decl.name.text)) {
                scanOpaqueSubtreeHandlers(init);
                opaqueLocals.set(decl.name.text, {
                  code: "mutated-binding",
                  message: `Mutated local '${decl.name.text}' cannot be statically propagated.`,
                });
                continue;
              }
              if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
                localRenderFunctions.add(decl.name.text);
                scanOpaqueSubtreeHandlers(init);
                continue;
              }
              if (ts.isObjectLiteralExpression(init)) {
                scanOpaqueSubtreeHandlers(init);
                localSpreadObjects.set(decl.name.text, init);
                continue;
              }
              const handlerName = resolveEventHandlerParam(init);
              if (handlerName) {
                localBindings.set(decl.name.text, { kind: "event", propName: handlerName });
                continue;
              }
              const lowered = lowerExpression(init);
              if (lowered.isOk) {
                localBindings.set(decl.name.text, { kind: "expr", result: lowered });
                continue;
              }
              scanOpaqueSubtreeHandlers(init);
              opaqueLocals.set(decl.name.text, {
                code: "opaque-local",
                message: `Local binding '${decl.name.text}' could not be statically resolved.`,
              });
            } else {
              scanOpaqueSubtreeHandlers(init);
              if (ts.isIdentifier(decl.name)) {
                opaqueLocals.set(decl.name.text, {
                  code: "opaque-local",
                  message: `Mutable local binding '${decl.name.text}' could not be statically resolved.`,
                });
              }
            }
          }
          continue;
        }

        scanOpaqueSubtreeHandlers(stmt);
      }

      const mainReturn = topLevelReturns.at(-1)?.node.expression ?? null;
      const extraReturnNodes = hasConditionalReturns
        ? [...nestedReturns.map(item => item.node), ...topLevelReturns.slice(0, -1).map(item => item.node)]
        : [];
      return { returnExpr: mainReturn, hasConditionalReturns, extraReturnNodes };
    }

    ctx.bodyResult = collectBodyContext(candidate.body);
    collectHandlers(candidate.body);
    scanRenderActions(candidate.body);
  }

  function isShadowed(node) {
    const declares = binding => ts.isIdentifier(binding) ? binding.text === node.text
      : binding.elements.some(element => ts.isBindingElement(element) && declares(element.name));
    for (let parent = node.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) {
      if (parent.parameters?.some(item => declares(item.name))) return true;
      if (ts.isBlock(parent) && parent.statements.some(item => ts.isVariableStatement(item)
        ? item.declarationList.declarations.some(declaration => declares(declaration.name))
        : item.name && ts.isIdentifier(item.name) && declares(item.name))) return true;
    }
    return false;
  }

  function findTarget(tagName) {
    if (!ts.isIdentifier(tagName) || isShadowed(tagName)) return null;
    const imported = importsByLocal.get(tagName.text);
    return localComponentMap.get(tagName.text) ??
      (imported && !imported.isTypeOnly ? resolveComponent?.(tagName.text) : null) ?? null;
  }

  function resolveTargetSlotNamespace(targetCtx, visiting = new Set()) {
    if (targetCtx?.slotNamespace !== undefined) return targetCtx.slotNamespace;
    if (!targetCtx?.bodyResult?.returnExpr) return null;
    if (visiting.has(targetCtx.candidate.id)) return null;
    visiting.add(targetCtx.candidate.id);
    const found = new Set();

    const walk = (rawNode, currentNs) => {
      if (!rawNode) return;
      const node = unwrap(rawNode);

      if (targetCtx.isChildrenRef(node)) {
        found.add(currentNs ?? "neutral");
        return;
      }

      if (ts.isJsxFragment(node)) {
        for (const child of node.children) walk(child, currentNs);
        return;
      }

      if (ts.isJsxExpression(node) && node.expression) {
        walk(node.expression, currentNs);
        return;
      }

      if (ts.isConditionalExpression(node)) {
        walk(node.whenTrue, currentNs);
        walk(node.whenFalse, currentNs);
        return;
      }

      if (ts.isBinaryExpression(node)) {
        if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          walk(node.right, currentNs);
          return;
        }
        if (
          node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ) {
          walk(node.left, currentNs);
          walk(node.right, currentNs);
          return;
        }
      }

      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const opening = ts.isJsxElement(node) ? node.openingElement : node;
        const children = ts.isJsxElement(node) ? node.children : [];
        const tagText = opening.tagName.getText(file);
        const isFragmentTag =
          fragmentAliases.has(tagText) ||
          (tagText === "Fragment" && !importsByLocal.has("Fragment") && !localComponentMap.has("Fragment")) ||
          Array.from(reactNamespaces).some(ns => tagText === `${ns}.Fragment`);
        if (isFragmentTag) {
          for (const child of children) walk(child, currentNs);
          return;
        }
        if (/^[a-z]/.test(tagText)) {
          const elNs = tagText === "svg" || SVG_ONLY_TAGS.has(tagText) ? "svg" : (currentNs ?? "html");
          const childNs = tagText === "foreignObject" ? "html" : elNs;
          for (const child of children) walk(child, childNs);
          return;
        }
        const target = findTarget(opening.tagName);
        if (target) {
          const innerNs = resolveTargetSlotNamespace(target, visiting) ?? currentNs;
          for (const child of children) walk(child, innerNs);
        }
      }
    };

    walk(targetCtx.bodyResult.returnExpr, null);
    visiting.delete(targetCtx.candidate.id);
    if (found.size === 1) {
      const only = found.values().next().value;
      return only === "neutral" ? null : only;
    }
    return null;
  }

  const components = [];

  for (const ctx of componentContexts) {
    const {
      candidate,
      diagnostics,
      parameters,
      localSpreadObjects,
      opaqueLocals,
      localRenderFunctions,
      restInfo,
      lowerExpression,
      scanOpaqueSubtreeHandlers,
      resolveEventHandlerParam,
      isChildrenRef,
      gestures, report, importedMotion,
    } = ctx;

    const childrenDefaultNode = ctx.childrenDefaultNode;

    let nodeCounter = 0;
    const nextId = prefix => `${candidate.id}-${prefix}-${++nodeCounter}`;

    function resolveExpectedKind(rawName, namespace, targetCtx) {
      if (targetCtx) {
        const targetMeta = targetCtx.paramMeta.get(rawName);
        if (targetMeta?.kind === "flag") return "flag";
        return "text";
      }
      if (namespace === "html" && HTML_BOOLEAN_ATTRIBUTE_MAP.has(rawName)) {
        return "flag";
      }
      return "text";
    }

    function lowerAttributeValue(attrName, rawValueNode, expectedKind, attrSpan, isHtml) {
      const reportUnknownEntity = entity => {
        diagnostics.push({
          code: "unknown-html-entity",
          message: `Unrecognized HTML entity '${entity}' kept literal.`,
          span: attrSpan,
        });
      };

      if (!rawValueNode) {
        return { kind: "flag", value: { kind: "literal-flag", value: true } };
      }

      if (ts.isStringLiteral(rawValueNode)) {
        const text = decodeHtmlEntities(rawValueNode.text, reportUnknownEntity);
        if (isHtml && HTML_BOOLEAN_ATTRIBUTE_MAP.has(attrName)) {
          return {
            kind: "flag",
            value: {
              kind: "opaque",
              diagnostic: {
                code: "opaque-attribute",
                message: `String value on HTML boolean attribute '${attrName}' preserved as opaque.`,
                span: attrSpan,
              },
            },
          };
        }
        return {
          kind: "text",
          value: text.length === 0 ? { kind: "empty" } : { kind: "literal-text", value: text },
        };
      }

      if (ts.isJsxExpression(rawValueNode) && rawValueNode.expression) {
        const expr = unwrap(rawValueNode.expression);
        if (expr.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(expr) && expr.text === "undefined")) {
          return { kind: expectedKind, value: { kind: "absent" } };
        }
        if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
          if (isHtml && HTML_BOOLEAN_ATTRIBUTE_MAP.has(attrName)) {
            return {
              kind: "flag",
              value: {
                kind: "opaque",
                diagnostic: {
                  code: "opaque-attribute",
                  message: `String value on HTML boolean attribute '${attrName}' preserved as opaque.`,
                  span: attrSpan,
                },
              },
            };
          }
          return {
            kind: "text",
            value: expr.text.length === 0 ? { kind: "empty" } : { kind: "literal-text", value: expr.text },
          };
        }
        if (expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) {
          return {
            kind: "flag",
            value: { kind: "literal-flag", value: expr.kind === ts.SyntaxKind.TrueKeyword },
          };
        }

        const lowered = displayValue(expr, ctx, typeDeclarations) ?? lowerExpression(expr);
        if (lowered.isOk) {
          if (lowered.type === "string") {
            if (isHtml && HTML_BOOLEAN_ATTRIBUTE_MAP.has(attrName)) {
              return {
                kind: "flag",
                value: {
                  kind: "opaque",
                  diagnostic: {
                    code: "opaque-attribute",
                    message: `Text expression on HTML boolean attribute '${attrName}' preserved as opaque.`,
                    span: spanOf(file, sourceName, expr),
                  },
                },
              };
            }
            return { kind: "text", value: { kind: "text-expression", expression: lowered.expression } };
          }
          return { kind: "flag", value: { kind: "flag-expression", expression: lowered.expression } };
        }

        scanOpaqueSubtreeHandlers(expr);
        return {
          kind: expectedKind,
          value: {
            kind: "opaque",
            diagnostic: {
              code: lowered.code || "opaque-attribute",
              message: lowered.message || `Attribute '${attrName}' expression preserved as opaque.`,
              span: spanOf(file, sourceName, expr),
            },
          },
        };
      }

      return { kind: expectedKind, value: { kind: "absent" } };
    }

    function declareDomEvent(name, kind, node) {
      const parameter = "on" + pascal(name);
      const known = ctx.paramMeta.get(parameter);
      if (known) return known.isDomEvent && known.kind === kind ? parameter : null;
      if (!isValidIdentifier(parameter) || ctx.localBindings.has(parameter)) return null;
      const span = spanOf(file, sourceName, node);
      ctx.paramMeta.set(parameter, { name: parameter, kind, isDomEvent: true });
      parameters.push({ name: parameter, kind, isRequired: false, defaultValue: { kind: "absent" }, span });
      return parameter;
    }

    function readDomEvent(call) {
      const callee = unwrap(call.expression);
      const event = unwrap(call.arguments[0]);
      if (!ts.isPropertyAccessExpression(callee) || callee.getText(file) !== "document.dispatchEvent" || isShadowed(callee.expression) ||
          importsByLocal.has("document") || !ts.isNewExpression(event) || event.expression.getText(file) !== "CustomEvent") return null;
      const [name, options] = event.arguments ?? [];
      if (!name || !ts.isStringLiteralLike(name) || (options && !ts.isObjectLiteralExpression(options))) return null;
      const fields = new Map((options?.properties ?? []).map(item => [ts.isPropertyAssignment(item) ? item.name.getText(file) : "", item.initializer]));
      if ([...fields.keys()].some(key => !["detail", "bubbles", "composed"].includes(key))) return null;
      return { name: name.text, detail: fields.get("detail") };
    }

    function readNegated(node) {
      const arg = unwrap(node);
      if (!ts.isPrefixUnaryExpression(arg) || arg.operator !== ts.SyntaxKind.ExclamationToken) return null;
      const { type, expression } = lowerExpression(arg.operand);
      return type === "boolean" && expression.kind === "reference" ? expression.name : null;
    }

    function lowerToggle(expression) {
      const value = unwrap(expression);
      const fn = ts.isIdentifier(value) ? ctx.handlers.get(value.text) : value;
      if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) ||
          fn.parameters.length || fn.modifiers?.length || fn.asteriskToken) return null;
      const statements = ts.isBlock(fn.body) ? fn.body.statements : [fn.body];
      const animations = [];
      const isAnimation = (item, isMotionReducible) => {
        const call = ts.skipOuterExpressions(ts.isExpressionStatement(item) ? item.expression : item);
        const owner = isAnimateCall(call);
        if (!owner) return false;
        const local = ts.isPropertyAccessExpression(owner) && owner.name.text === "current" && ts.skipOuterExpressions(owner.expression);
        if (!local || !ts.isIdentifier(local) || !ctx.elementRefs.has(local.text)) throw Object.assign(
          new Error("The animated element cannot be found."), { isRefusal: true, code: "unsupported-animation", node: call });
        animations.push({ name: local.text, animation: {
          targetElementId: "", ...readAnimation(call, constantsOf(file)), isMotionReducible, span: spanOf(file, sourceName, call) } });
        return true;
      };
      const calls = statements.filter(item => !isAnimation(item, false) && !unwrapMotionCheck(item)?.every(inner => isAnimation(inner, true)))
        .map(item => unwrap(ts.isExpressionStatement(item) ? item.expression : item));
      if (!calls.length && animations.length) return withAnimations({ handlerParameter: "" }, animations);
      if (!calls.length || calls.length > 2 ||
          !calls.every(call => ts.isCallExpression(call) && call.arguments.length <= 1 && (!call.questionDotToken || !call.arguments.length))) return null;
      let state = null;
      let message = null;
      for (const call of calls) {
        const target = unwrap(call.expression);
        const setterState = ts.isIdentifier(target) ? ctx.setters.get(target.text) : undefined;
        if (setterState) {
          if (state || !call.arguments.length || readNegated(call.arguments[0]) !== setterState) return null;
          state = setterState;
          continue;
        }
        if (message) return null;
        const domEvent = call.arguments.length ? readDomEvent(call) : null;
        const handlerParameter = domEvent ? null : resolveEventHandlerParam(target);
        const isPlain = ctx.paramMeta.get(handlerParameter)?.kind === "event" && !call.arguments.length;
        if (!domEvent && !isPlain && ctx.paramMeta.get(handlerParameter)?.kind !== "flag-event") return null;
        const source = domEvent ? domEvent.detail : call.arguments[0];
        if (!source && !domEvent && !isPlain) return null;
        const flag = source ? readNegated(source) : null;
        if (source && !flag) return null;
        message = { domEvent, handlerParameter, flag, call };
      }
      if (message && state && message.flag !== state) return null;
      if (!animations.length && message && !message.flag && !message.domEvent) return null;
      if (message?.flag && !state && ctx.paramMeta.get(message.flag)?.kind !== "flag") return null;
      const toggle = state ?? message.flag;
      const handlerParameter = !message ? "" : message.domEvent
        ? declareDomEvent(message.domEvent.name, message.flag ? "flag-event" : "event", message.call) : message.handlerParameter;
      return handlerParameter === null ? null : withAnimations({ handlerParameter, ...(toggle ? { toggle } : {}) }, animations);
    }

    function withAnimations(event, animations) {
      ctx.animations.push(...animations);
      return animations.length ? { ...event, animations: animations.map(item => item.animation) } : event;
    }

    function addResolvedEvent(rawName, handlerParam, span, attributes, events, isHtml, targetCtx) {
      const isComponentRef = Boolean(targetCtx);
      const kind = ctx.paramMeta.get(handlerParam)?.kind;
      if (!isComponentRef && kind === "flag-event") {
        addOpaqueHandler(rawName, "Boolean callback cannot receive a DOM event.", span, attributes, events, isHtml, false);
        return;
      }
      if (isComponentRef) {
        const targetMeta = targetCtx.paramMeta.get(rawName);
        if (!targetMeta || targetMeta.kind !== kind) {
          addOpaqueHandler(
            rawName,
            `Event '${rawName}' does not match a declared event parameter on target component.`,
            span,
            attributes,
            events,
            false,
            true
          );
          return;
        }
      }
      const eventName = isComponentRef ? rawName : normalizeElementEventName(rawName);
      removeAttribute(attributes, rawName, isHtml);
      mergeEvent(events, {
        name: eventName,
        handlerParameter: handlerParam,
        span,
      });
    }

    function addOpaqueHandler(rawName, message, span, attributes, events, isHtml, isComponentRef) {
      const eventName = isComponentRef ? rawName : normalizeElementEventName(rawName);
      removeEvent(events, eventName);
      mergeAttribute(
        attributes,
        {
          name: rawName,
          kind: "text",
          value: {
            kind: "opaque",
            diagnostic: {
              code: "opaque-handler",
              message,
              span,
            },
          },
          span,
        },
        isHtml
      );
    }

    function pushUnknownSpread(attributes, events, isHtml, span, message, code = "unknown-spread") {
      if (events.length > 0) {
        diagnostics.push({
          code: "spread-after-event",
          message: "Unknown spread appears after declared event handlers and may override them at runtime.",
          span,
        });
      }
      mergeAttribute(
        attributes,
        {
          name: `...spread_${++nodeCounter}`,
          kind: "text",
          value: {
            kind: "opaque",
            diagnostic: {
              code,
              message,
              span,
            },
          },
          span,
        },
        isHtml
      );
    }

    function wrapComponentAttrIfUndeclared(rawName, lowered, attrSpan, targetCtx) {
      if (!targetCtx) return lowered;
      if (lowered.value.kind === "opaque") return lowered;
      const declared = targetCtx.paramMeta.get(rawName);
      if (!declared || declared.kind !== lowered.kind) {
        return {
          kind: "text",
          value: {
            kind: "opaque",
            diagnostic: {
              code: rawName === "key" ? "react-key" : "opaque-attribute",
              message: rawName === "key"
                ? "React reconciliation key preserved as opaque."
                : `Attribute '${rawName}' does not match a supported target parameter and is preserved as opaque.`,
              span: attrSpan,
            },
          },
        };
      }
      return lowered;
    }

    function applyObjectLiteralSpread(objLiteral, attributes, events, namespace, targetCtx, spreadSpan) {
      const isHtml = !targetCtx && namespace === "html";
      const isComponentRef = Boolean(targetCtx);

      for (const prop of objLiteral.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const nested = unwrap(prop.expression);
          if (ts.isObjectLiteralExpression(nested)) {
            applyObjectLiteralSpread(nested, attributes, events, namespace, targetCtx, spanOf(file, sourceName, prop));
          } else {
            pushUnknownSpread(
              attributes,
              events,
              isHtml,
              spanOf(file, sourceName, prop),
              "Spread with unknown key set preserved as opaque."
            );
          }
          continue;
        }

        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
          pushUnknownSpread(
            attributes,
            events,
            isHtml,
            spanOf(file, sourceName, prop),
            "Dynamic spread member preserved as opaque."
          );
          continue;
        }

        const rawKey = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
        const propSpan = spanOf(file, sourceName, prop);
        if (!rawKey) {
          pushUnknownSpread(
            attributes,
            events,
            isHtml,
            propSpan,
            "Computed or non-string property key in spread preserved as opaque."
          );
          continue;
        }

        const valueExpr = ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer;

        if (isEventAttrName(rawKey)) {
          if (!isComponentRef && isCaptureEventAttrName(rawKey)) {
            addOpaqueHandler(
              rawKey,
              `Capture phase handler '${rawKey}' preserved as opaque.`,
              propSpan,
              attributes,
              events,
              isHtml,
              isComponentRef
            );
            continue;
          }
          const handlerParam = resolveEventHandlerParam(valueExpr);
          if (handlerParam) {
            addResolvedEvent(rawKey, handlerParam, propSpan, attributes, events, isHtml, targetCtx);
          } else {
            addOpaqueHandler(
              rawKey,
              `Handler '${rawKey}' from spread preserved as opaque.`,
              propSpan,
              attributes,
              events,
              isHtml,
              isComponentRef
            );
          }
          continue;
        }

        const attrName = isComponentRef ? rawKey : normalizeElementAttrName(rawKey, namespace);
        const expectedKind = resolveExpectedKind(rawKey, namespace, targetCtx);
        const syntheticJsxExpr = ts.factory.createJsxExpression(undefined, unwrap(valueExpr));
        const lowered = wrapComponentAttrIfUndeclared(
          rawKey,
          lowerAttributeValue(attrName, syntheticJsxExpr, expectedKind, propSpan, isHtml),
          propSpan,
          targetCtx
        );
        mergeAttribute(
          attributes,
          {
            name: attrName,
            kind: lowered.kind,
            value: lowered.value,
            span: spreadSpan,
          },
          isHtml
        );
      }
    }

    function lowerJsxAttributes(jsxAttrs, namespace, targetCtx, consumedKey) {
      const isHtml = !targetCtx && namespace === "html";
      const isComponentRef = Boolean(targetCtx);
      const attributes = [];
      const events = [];

      for (const prop of jsxAttrs.properties) {
        if (prop === consumedKey) continue;
        if (ts.isJsxSpreadAttribute(prop)) {
          const spreadSpan = spanOf(file, sourceName, prop);
          const expr = unwrap(prop.expression);

          if (ts.isObjectLiteralExpression(expr)) {
            applyObjectLiteralSpread(expr, attributes, events, namespace, targetCtx, spreadSpan);
            continue;
          }

          if (ts.isIdentifier(expr) && localSpreadObjects.has(expr.text)) {
            applyObjectLiteralSpread(
              localSpreadObjects.get(expr.text),
              attributes,
              events,
              namespace,
              targetCtx,
              spreadSpan
            );
            continue;
          }

          if (restInfo && restInfo.isMutated && ts.isIdentifier(expr) && expr.text === restInfo.localName) {
            pushUnknownSpread(
              attributes,
              events,
              isHtml,
              spreadSpan,
              `Mutated rest object '${restInfo.localName}' preserved as opaque.`,
              "mutated-binding"
            );
            continue;
          }

          if (restInfo && !restInfo.isOpen && ts.isIdentifier(expr) && expr.text === restInfo.localName) {
            for (const meta of restInfo.remainingProps) {
              if (["text-list", "data", "number"].includes(meta.kind)) {
                pushUnknownSpread(attributes, events, isHtml, spreadSpan, "Non-scalar rest property preserved as opaque.");
                continue;
              }
              if (meta.kind === "event" || meta.kind === "flag-event") {
                const eventName = isComponentRef ? meta.name : normalizeElementEventName(meta.name);
                if (!meta.isRequired && (hasEvent(events, eventName) || hasAttribute(attributes, meta.name, isHtml))) {
                  pushUnknownSpread(
                    attributes,
                    events,
                    isHtml,
                    spreadSpan,
                    `Optional rest event '${meta.name}' may conditionally override earlier '${eventName}'.`
                  );
                  continue;
                }
                if (!isComponentRef && isCaptureEventAttrName(meta.name)) {
                  addOpaqueHandler(
                    meta.name,
                    `Capture phase handler '${meta.name}' from rest spread preserved as opaque.`,
                    spreadSpan,
                    attributes,
                    events,
                    isHtml,
                    isComponentRef
                  );
                } else {
                  addResolvedEvent(meta.name, meta.name, spreadSpan, attributes, events, isHtml, targetCtx);
                }
                continue;
              }

              const attrName = isComponentRef ? meta.name : normalizeElementAttrName(meta.name, namespace);
              if (!meta.isRequired && hasAttribute(attributes, attrName, isHtml)) {
                pushUnknownSpread(
                  attributes,
                  events,
                  isHtml,
                  spreadSpan,
                  `Optional rest property '${meta.name}' may conditionally override earlier '${attrName}'.`
                );
                continue;
              }

              const rawAttr = {
                kind: meta.kind,
                value:
                  meta.kind === "text"
                    ? { kind: "text-expression", expression: { kind: "reference", name: meta.name } }
                    : { kind: "flag-expression", expression: { kind: "reference", name: meta.name } },
              };
              const lowered = wrapComponentAttrIfUndeclared(meta.name, rawAttr, spreadSpan, targetCtx);
              mergeAttribute(
                attributes,
                {
                  name: attrName,
                  kind: lowered.kind,
                  value: lowered.value,
                  span: spreadSpan,
                },
                isHtml
              );
            }

            if (restInfo.hasUnsupportedKeys) {
              pushUnknownSpread(
                attributes,
                events,
                isHtml,
                spreadSpan,
                `Rest spread contains unsupported keys (${restInfo.unsupportedKeyNames.join(", ")}).`
              );
            }
            continue;
          }

          pushUnknownSpread(
            attributes,
            events,
            isHtml,
            spreadSpan,
            "Spread without statically known key set preserved as opaque."
          );
          continue;
        }

        if (!ts.isJsxAttribute(prop)) continue;
        const rawName = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(file);
        const attrSpan = spanOf(file, sourceName, prop);
        if (rawName === "ref" && !targetCtx && prop.initializer && ts.isJsxExpression(prop.initializer) &&
          ctx.elementRefs.has(prop.initializer.expression?.getText(file))) continue;

        const targetKind = targetCtx?.paramMeta.get(rawName)?.kind;
        if (isEventAttrName(rawName) || targetKind === "event" || targetKind === "flag-event") {
          if (!isComponentRef && isCaptureEventAttrName(rawName)) {
            addOpaqueHandler(
              rawName,
              `Capture phase handler '${rawName}' preserved as opaque.`,
              attrSpan,
              attributes,
              events,
              isHtml,
              isComponentRef
            );
            continue;
          }
          if (prop.initializer && ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
            if (!isComponentRef || targetKind === "event") {
              let toggle = null;
              try {
                toggle = lowerToggle(prop.initializer.expression);
              } catch (error) {
                report(error);
              }
              if (toggle && (isComponentRef || rawName === "onClick" || (toggle.animations && !toggle.toggle))) {
                removeAttribute(attributes, rawName, isHtml);
                mergeEvent(events, { name: isComponentRef ? rawName : normalizeElementEventName(rawName), ...toggle, span: attrSpan });
                continue;
              }
            }
            const handlerParam = resolveEventHandlerParam(prop.initializer.expression);
            if (handlerParam) {
              addResolvedEvent(rawName, handlerParam, attrSpan, attributes, events, isHtml, targetCtx);
              continue;
            }
          }
          addOpaqueHandler(
            rawName,
            `Event handler '${rawName}' preserved as opaque.`,
            attrSpan,
            attributes,
            events,
            isHtml,
            isComponentRef
          );
          continue;
        }

        const attrName = isComponentRef ? rawName : normalizeElementAttrName(rawName, namespace);
        const expectedKind = resolveExpectedKind(rawName, namespace, targetCtx);
        const lowered = wrapComponentAttrIfUndeclared(
          rawName,
          lowerAttributeValue(attrName, prop.initializer, expectedKind, attrSpan, isHtml),
          attrSpan,
          targetCtx
        );
        mergeAttribute(
          attributes,
          {
            name: attrName,
            kind: lowered.kind,
            value: lowered.value,
            span: attrSpan,
          },
          isHtml
        );
      }

      for (const attribute of attributes) {
        if (attribute.name === "key") {
          attribute.value = { kind: "opaque", diagnostic: unsupportedKey(attribute.span) };
        }
      }
      return { attributes, events };
    }

    function unsupportedKey(span) {
      return { code: "react-key", message: "Only explicit item keys on supported lists can be translated.", span };
    }

    function lowerChildrenFallback(defaultNode, currentNamespace) {
      if (!defaultNode) return [];
      const node = unwrap(defaultNode);
      const fallbackSpan = spanOf(file, sourceName, node);
      if (node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === "undefined")) {
        return [];
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        return [{ kind: "text", id: nextId("txt"), text: node.text, span: fallbackSpan }];
      }
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        return lowerJsxNode(node, currentNamespace);
      }
      const lowered = lowerExpression(node);
      if (lowered.isOk && lowered.type === "string") {
        return [{ kind: "expression", id: nextId("expr"), expression: lowered.expression, span: fallbackSpan }];
      }
      scanOpaqueSubtreeHandlers(node);
      return [
        {
          kind: "opaque",
          id: nextId("opaque"),
          diagnostic: {
            code: "opaque-default",
            message: "Default children fallback preserved as opaque.",
            span: fallbackSpan,
          },
          span: fallbackSpan,
        },
      ];
    }

    function resolveListName(source) {
      if (ts.isIdentifier(source) && !opaqueLocals.has(source.text)) {
        const binding = ctx.localBindings.get(source.text);
        if (binding?.kind === "prop") return binding.propName;
      }
      if (ts.isPropertyAccessExpression(source) && !source.questionDotToken && !ctx.isPropsObjectMutated()) {
        const target = unwrap(source.expression);
        if (ts.isIdentifier(target) && target.text === ctx.propsObjectName) return source.name.text;
      }
      return null;
    }

    function lowerKeyedList(call, namespace) {
      const access = call.expression;
      if (!ts.isPropertyAccessExpression(access) || access.name.text !== "map" ||
          access.questionDotToken || call.questionDotToken || call.arguments.length !== 1) return null;
      const items = resolveListName(unwrap(access.expression));
      if (ctx.paramMeta.get(items)?.kind !== "text-list" || ctx.unsupportedListDefaults.has(items)) return null;
      const callback = unwrap(call.arguments[0]);
      if (!ts.isArrowFunction(callback) || callback.modifiers?.length || callback.parameters.length !== 1) return null;
      const param = callback.parameters[0];
      if (!ts.isIdentifier(param.name) || param.dotDotDotToken || param.initializer) return null;
      const item = param.name.text;
      if (!isValidIdentifier(item) || item === "undefined" || ctx.paramMeta.has(item) ||
          ctx.localBindings.has(item) || opaqueLocals.has(item) || item === ctx.propsObjectName ||
          item === ctx.childrenLocalName || item === restInfo?.localName) return null;

      const body = unwrap(callback.body);
      if (!ts.isJsxElement(body) && !ts.isJsxSelfClosingElement(body)) return null;
      const opening = ts.isJsxElement(body) ? body.openingElement : body;
      const props = opening.attributes.properties;
      if (props.some(ts.isJsxSpreadAttribute)) return null;
      const keys = props.filter(prop => prop.name.getText(file) === "key");
      if (keys.length !== 1) return null;
      const init = keys[0].initializer;
      if (!init || !ts.isJsxExpression(init) || !init.expression) return null;
      const key = unwrap(init.expression);
      if (!ts.isIdentifier(key) || key.text !== item) return null;

      ctx.localBindings.set(item, {
        kind: "expr",
        result: { isOk: true, type: "string", expression: { kind: "reference", name: item } },
      });
      try {
        const content = lowerJsxNode(body, namespace, keys[0]);
        if (content.length !== 1 || !["element", "component"].includes(content[0].kind)) return null;
        return { kind: "keyed-list", id: nextId("list"), items, item, content, span: spanOf(file, sourceName, call) };
      } finally {
        ctx.localBindings.delete(item);
      }
    }

    function lowerComposition(node, namespace) {
      if (ts.isCallExpression(node)) return lowerKeyedList(node, namespace);
      const isGuard = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
      if (!isGuard && !ts.isConditionalExpression(node)) return null;
      const yes = unwrap(isGuard ? node.right : node.whenTrue);
      const no = isGuard ? null : unwrap(node.whenFalse);
      const isJsx = branch => ts.isJsxElement(branch) || ts.isJsxSelfClosingElement(branch) || ts.isJsxFragment(branch);
      const isEmpty = branch => !branch || branch.kind === ts.SyntaxKind.NullKeyword;
      if (isEmpty(yes) && isEmpty(no)) return null;
      if ((!isEmpty(yes) && !isJsx(yes)) || (!isEmpty(no) && !isJsx(no))) return null;
      const condition = lowerExpression(isGuard ? node.left : node.condition);
      if (!condition.isOk || condition.type !== "boolean") return null;
      return {
        kind: "conditional",
        id: nextId("conditional"),
        condition: condition.expression,
        whenTrue: isEmpty(yes) ? [] : lowerJsxNode(yes, namespace),
        whenFalse: isEmpty(no) ? [] : lowerJsxNode(no, namespace),
        span: spanOf(file, sourceName, node),
      };
    }

    function lowerJsxChildren(childrenNodes, currentNamespace) {
      const result = [];
      for (const child of childrenNodes) {
        if (ts.isJsxText(child)) {
          const textSpan = spanOf(file, sourceName, child);
          const normalized = normalizeJsxText(child.text, entity => {
            diagnostics.push({
              code: "unknown-html-entity",
              message: `Unrecognized HTML entity '${entity}' kept literal.`,
              span: textSpan,
            });
          });
          if (!normalized.length) continue;
          result.push({
            kind: "text",
            id: nextId("txt"),
            text: normalized,
            span: textSpan,
          });
          continue;
        }

        if (ts.isJsxExpression(child)) {
          if (!child.expression) continue;
          const expr = unwrap(child.expression);
          const childSpan = spanOf(file, sourceName, child);
          const composition = lowerComposition(expr, currentNamespace);
          if (composition) {
            result.push(composition);
            continue;
          }

          if (
            expr.kind === ts.SyntaxKind.NullKeyword ||
            expr.kind === ts.SyntaxKind.UndefinedKeyword ||
            expr.kind === ts.SyntaxKind.FalseKeyword ||
            expr.kind === ts.SyntaxKind.TrueKeyword ||
            (ts.isIdentifier(expr) && expr.text === "undefined")
          ) {
            continue;
          }

          if (isChildrenRef(expr)) {
            result.push({
              kind: "slot",
              id: nextId("slot"),
              name: "default",
              fallback: lowerChildrenFallback(childrenDefaultNode, currentNamespace),
              span: childSpan,
            });
            continue;
          }

          if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
            scanOpaqueSubtreeHandlers(expr);
            result.push({
              kind: "opaque",
              id: nextId("opaque"),
              diagnostic: {
                code: "unknown-render-function",
                message: "Render prop function child preserved as opaque.",
                span: childSpan,
              },
              span: childSpan,
            });
            continue;
          }

          if (ts.isCallExpression(expr)) {
            scanOpaqueSubtreeHandlers(expr);
            const callee = unwrap(expr.expression);
            const hookName = getHookCallName(expr, reactNamespaces);
            const isRenderCall =
              (ts.isIdentifier(callee) && (localRenderFunctions.has(callee.text) || /^render[A-Z]/.test(callee.text))) ||
              (ts.isPropertyAccessExpression(callee) &&
                (callee.name.text === "map" || /^render[A-Z]/.test(callee.name.text)));
            result.push({
              kind: "opaque",
              id: nextId("opaque"),
              diagnostic: {
                code: hookName ? "unknown-hook" : isRenderCall ? "unknown-render-function" : "opaque-expression",
                message: hookName
                  ? `Hook '${hookName}' in JSX content preserved as opaque.`
                  : isRenderCall
                    ? "Render function call preserved as opaque."
                    : "Function call in JSX content preserved as opaque.",
                span: childSpan,
              },
              span: childSpan,
            });
            continue;
          }

          const lowered = displayValue(expr, ctx, typeDeclarations) ?? lowerExpression(expr);
          if (lowered.isOk && lowered.type === "string") {
            result.push({
              kind: "expression",
              id: nextId("expr"),
              expression: lowered.expression,
              span: childSpan,
            });
            continue;
          }

          scanOpaqueSubtreeHandlers(expr);
          result.push({
            kind: "opaque",
            id: nextId("opaque"),
            diagnostic: {
              code: lowered.code || "opaque-expression",
              message: lowered.message || "Unsupported JSX child expression preserved as opaque.",
              span: childSpan,
            },
            span: childSpan,
          });
          continue;
        }

        result.push(...lowerJsxNode(child, currentNamespace));
      }
      return result;
    }

    function splitGesture(attributes) {
      const props = new Map();
      const handlers = [];
      const phases = [];
      const properties = [];
      for (const item of attributes.properties) {
        const name = ts.isJsxAttribute(item) ? item.name.getText(file) : "";
        const value = item.initializer && ts.isJsxExpression(item.initializer) ? item.initializer.expression : item.initializer;
        const eventName = isEventAttrName(name) ? normalizeElementEventName(name) : "";
        if (name === "onDragStart" || name === "onDragEnd") phases.push([name === "onDragEnd" ? "end" : "start", value, item]);
        else if (isMotionProp(name)) props.set(name, value ?? true);
        else if (pointerEvents.has(eventName) && value) {
          const input = unwrap(value);
          const fn = ts.isIdentifier(input) ? ctx.handlers.get(input.text) : input;
          if (fn && ts.isFunctionLike(fn)) handlers.push([eventName, fn]);
          else properties.push(item);
        } else properties.push(item);
      }
      return { props, handlers, phases, attributes: { properties } };
    }

    function lowerGesture({ props, handlers, phases }, opening, attributes) {
      const span = spanOf(file, sourceName, opening);
      try {
        const spread = attributes.find(item => isMotionProp(item.name));
        if (spread) throw Object.assign(new Error(`Write '${spread.name}' directly on the element.`), { isRefusal: true, code: "unsupported-gesture", node: opening });
        const { css, container, references, configuration, isDragged } = gestures.readElement(props, handlers, opening);
        if (css) attributes.push({ name: "style", kind: "text", value: { kind: "literal-text", value: css }, span });
        if (isDragged) mergeAttribute(attributes, { name: "draggable", kind: "text", value: { kind: "literal-text", value: "false" }, span }, true);
        const events = phases.map(([name, value, item]) => {
          const fn = value && unwrap(value);
          const isArrow = fn && ts.isArrowFunction(fn) && !fn.parameters.length && !fn.modifiers?.length;
          const [only, ...others] = isArrow && ts.isBlock(fn.body) ? fn.body.statements : [isArrow ? fn.body : null];
          const call = isArrow && only && !others.length && unwrap(ts.isExpressionStatement(only) ? only.expression : only);
          const handlerParameter = call && ts.isCallExpression(call) && !call.arguments.length ? resolveEventHandlerParam(call.expression) : value && resolveEventHandlerParam(value);
          if (ctx.paramMeta.get(handlerParameter)?.kind !== "event" || !isDragged) {
            throw Object.assign(new Error("The drag event must call a callback without values."), { isRefusal: true, code: "unsupported-gesture", node: item });
          }
          return { name, handlerParameter, span: spanOf(file, sourceName, item) };
        });
        return configuration && { configuration, container, references, events, span };
      } catch (error) {
        report(error);
        return null;
      }
    }

    function lowerJsxNode(rawNode, parentNamespace, consumedKey) {
      const node = unwrap(rawNode);

      if (ts.isJsxFragment(node)) {
        return lowerJsxChildren(node.children, parentNamespace);
      }

      if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) {
        const composition = lowerComposition(node, parentNamespace);
        if (composition) return [composition];
        scanOpaqueSubtreeHandlers(node);
        return [
          {
            kind: "opaque",
            id: nextId("opaque"),
            diagnostic: {
              code: "opaque-expression",
              message: "Non-JSX return expression preserved as opaque.",
              span: spanOf(file, sourceName, node),
            },
            span: spanOf(file, sourceName, node),
          },
        ];
      }

      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const children = ts.isJsxElement(node) ? node.children : [];
      const tagText = opening.tagName.getText(file);
      const nodeSpan = spanOf(file, sourceName, node);

      const isFragmentTag =
        fragmentAliases.has(tagText) ||
        (tagText === "Fragment" && !importsByLocal.has("Fragment") && !localComponentMap.has("Fragment")) ||
        Array.from(reactNamespaces).some(ns => tagText === `${ns}.Fragment`);
      if (isFragmentTag) {
        if (consumedKey) return [];
        if (opening.attributes.properties.some(p => ts.isJsxSpreadAttribute(p) || p.name.getText(file) === "key")) {
          return [{ kind: "opaque", id: nextId("opaque"), diagnostic: unsupportedKey(nodeSpan), span: nodeSpan }];
        }
        return lowerJsxChildren(children, parentNamespace);
      }

      if (/^[a-z]/.test(tagText)) {
        const elementNamespace = tagText === "svg" || SVG_ONLY_TAGS.has(tagText) ? "svg" : parentNamespace;
        const childNamespace = tagText === "foreignObject" ? "html" : elementNamespace;
        const isMotion = ts.isPropertyAccessExpression(opening.tagName) && importedMotion(opening.tagName.expression) === "motion";
        const split = isMotion ? splitGesture(opening.attributes) : { attributes: opening.attributes };
        const { attributes, events } = lowerJsxAttributes(split.attributes, elementNamespace, null, consumedKey);
        const gesture = isMotion ? lowerGesture(split, opening, attributes) : null;
        const elementId = nextId("el");
        const reference = opening.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.getText(file) === "ref");
        const referenceName = reference?.initializer?.expression?.getText(file);
        if (ctx.elementRefs.has(referenceName)) ctx.elementRefs.set(referenceName, elementId);
        return [
          {
            kind: "element",
            id: elementId,
            tagName: isMotion ? opening.tagName.name.text : tagText,
            namespace: elementNamespace,
            attributes,
            events,
            ...(gesture ? { gesture } : {}),
            children: lowerJsxChildren(children, childNamespace),
            span: nodeSpan,
          },
        ];
      }

      const targetCtx = findTarget(opening.tagName);
      if (targetCtx) {
        const { attributes, events } = lowerJsxAttributes(opening.attributes, "html", targetCtx, consumedKey);
        const childNamespace = resolveTargetSlotNamespace(targetCtx) ?? parentNamespace;
        return [
          {
            kind: "component",
            id: nextId("compref"),
            targetComponentId: targetCtx.candidate.id,
            attributes,
            events,
            children: lowerJsxChildren(children, childNamespace),
            span: nodeSpan,
          },
        ];
      }

      scanOpaqueSubtreeHandlers(node);
      const rootSymbol = tagText.split(".")[0];
      const imported = importsByLocal.get(rootSymbol);
      return [
        {
          kind: "opaque",
          id: nextId("opaque"),
          diagnostic: {
            code: imported ? "external-component" : "unknown-component",
            message: imported
              ? `Imported component '${tagText}' from '${imported.specifier}' preserved as opaque.`
              : `Unresolved component '${tagText}' preserved as opaque.`,
            span: nodeSpan,
          },
          span: nodeSpan,
        },
      ];
    }

    const { returnExpr, hasConditionalReturns, extraReturnNodes } = ctx.bodyResult;
    const content = returnExpr ? lowerJsxNode(returnExpr, "html") : [];
    for (const { name, animation } of ctx.animations) {
      animation.targetElementId = ctx.elementRefs.get(name) ?? "";
      if (animation.targetElementId) continue;
      diagnostics.push({ code: "unsupported-animation", message: "The animated element cannot be converted.", span: animation.span });
      content.length = 0;
    }
    diagnostics.push(...linkGestures(content, name => ctx.elementRefs.get(name)));
    if (hasConditionalReturns) {
      for (const extraNode of extraReturnNodes) {
        scanOpaqueSubtreeHandlers(extraNode);
      }
      const diagSpan = extraReturnNodes[0]
        ? spanOf(file, sourceName, extraReturnNodes[0])
        : spanOf(file, sourceName, candidate.body);
      diagnostics.push({
        code: "conditional-return",
        message: "Multiple or conditional return branches are preserved as opaque.",
        span: diagSpan,
      });
      content.unshift({
        kind: "opaque",
        id: nextId("opaque"),
        diagnostic: {
          code: "conditional-return",
          message: "Conditional return branch preserved as opaque.",
          span: diagSpan,
        },
        span: diagSpan,
      });
    }

    components.push({
      id: candidate.id,
      exportName: candidate.exportName,
      parameters,
      ...(ctx.states.length ? { states: ctx.states } : {}),
      ...(ctx.identifiers.length ? { identifiers: ctx.identifiers } : {}),
      content,
      diagnostics,
      span: spanOf(file, sourceName, candidate.spanNode),
    });
  }

  return {
    document: {
      componentSchemaVersion: 1,
      expressionSchemaVersion: 1,
      imports,
      components,
      diagnostics: moduleDiagnostics,
    },
    targets: new Map(componentContexts.map(ctx => [ctx.candidate.exportName, {
      candidate: { id: `${sourceName}#${ctx.candidate.id}` }, paramMeta: ctx.paramMeta,
      slotNamespace: resolveTargetSlotNamespace(ctx)
    }])),
  };
}
