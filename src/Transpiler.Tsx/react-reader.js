import ts from "typescript";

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

function collectImports(file, sourceName) {
  const imports = [];
  const importsByLocal = new Map();

  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    const specifier = statement.moduleSpecifier.text;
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
      }
    }
  }

  return { imports, importsByLocal };
}

function collectTypeDeclarations(file) {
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

function classifyPropType(typeNode) {
  if (!typeNode) return { kind: "unknown" };
  if (typeNode.kind === ts.SyntaxKind.StringKeyword) return { kind: "text" };
  if (typeNode.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "flag" };
  if (ts.isFunctionTypeNode(typeNode)) return { kind: "event" };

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
      const kinds = nonNullish.map(classifyPropType).map(item => item.kind);
      if (kinds.every(k => k === "text")) return { kind: "text" };
      if (kinds.every(k => k === "flag")) return { kind: "flag" };
      if (kinds.every(k => k === "event")) return { kind: "event" };
    }
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    const name = ts.isIdentifier(typeNode.typeName)
      ? typeNode.typeName.text
      : ts.isQualifiedName(typeNode.typeName)
        ? typeNode.typeName.right.text
        : "";
    if (/(?:EventHandler|MouseEventHandler|KeyboardEventHandler|ChangeEventHandler|FocusEventHandler|FormEventHandler)$/.test(name)) {
      return { kind: "event" };
    }
    if (name === "ReactNode" || name === "ReactElement" || name === "Element") {
      return { kind: "children" };
    }
  }

  return { kind: "unknown" };
}

function resolvePropTypeShape(typeNode, typeDeclarations, visiting = new Set()) {
  if (!typeNode) {
    return { props: new Map(), isOpen: true };
  }

  if (ts.isParenthesizedTypeNode(typeNode)) {
    return resolvePropTypeShape(typeNode.type, typeDeclarations, visiting);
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
      const classified = classifyPropType(member.type);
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
          const baseName = ts.isIdentifier(baseType.expression) ? baseType.expression.text : null;
          if (!baseName || !typeDeclarations.has(baseName) || visiting.has(baseName)) {
            isOpen = true;
            continue;
          }
          visiting.add(baseName);
          const inherited = resolvePropTypeShape(typeDeclarations.get(baseName), typeDeclarations, visiting);
          visiting.delete(baseName);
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
      const classified = classifyPropType(member.type);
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
      const part = resolvePropTypeShape(branch, typeDeclarations, visiting);
      for (const [key, val] of part.props) props.set(key, val);
      if (part.isOpen) isOpen = true;
    }
    return { props, isOpen };
  }

  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const refName = typeNode.typeName.text;
    if (typeDeclarations.has(refName) && !visiting.has(refName)) {
      visiting.add(refName);
      const resolved = resolvePropTypeShape(typeDeclarations.get(refName), typeDeclarations, visiting);
      visiting.delete(refName);
      return resolved;
    }
  }

  return { props: new Map(), isOpen: true };
}

function hasModifier(node, syntaxKind) {
  return Boolean(node.modifiers?.some(item => item.kind === syntaxKind));
}

function getExportAliasMap(file) {
  const aliases = new Map();
  for (const statement of file.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) {
      continue;
    }
    if (statement.moduleSpecifier) continue;
    for (const element of statement.exportClause.elements) {
      const localName = element.propertyName ? element.propertyName.text : element.name.text;
      const exportedName = element.name.text;
      aliases.set(localName, exportedName);
    }
  }
  return aliases;
}

function extractComponentCandidates(file) {
  const aliasMap = getExportAliasMap(file);
  const candidates = [];

  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.body) {
      const localName = statement.name?.text ?? "DefaultComponent";
      const isDirectExport = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      const exportName = aliasMap.get(localName) ?? localName;
      const isExported = isDirectExport || aliasMap.has(localName);
      if (isExported || /^[A-Z]/.test(localName)) {
        candidates.push({
          localName,
          exportName,
          isExported,
          fnNode: statement,
          parameters: statement.parameters,
          body: statement.body,
          spanNode: statement,
        });
      }
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      const isDirectExport = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = unwrap(decl.initializer);
        if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue;
        const localName = decl.name.text;
        const exportName = aliasMap.get(localName) ?? localName;
        const isExported = isDirectExport || aliasMap.has(localName);
        if (isExported || /^[A-Z]/.test(localName)) {
          candidates.push({
            localName,
            exportName,
            isExported,
            fnNode: init,
            parameters: init.parameters,
            body: init.body,
            spanNode: statement,
          });
        }
      }
    }
  }

  return candidates;
}

function getHookCallName(callExpr) {
  const callee = unwrap(callExpr.expression);
  if (ts.isIdentifier(callee) && /^use[A-Z]/.test(callee.text)) {
    return callee.text;
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "React" &&
    /^use[A-Z]/.test(callee.name.text)
  ) {
    return `React.${callee.name.text}`;
  }
  return null;
}

function normalizeHtmlAttrName(rawName) {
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

function normalizeElementEventName(rawName) {
  return rawName.slice(2).toLowerCase();
}

function mergeAttribute(attributes, nextAttr, isHtml) {
  const comparer = isHtml
    ? (a, b) => a.toLowerCase() === b.toLowerCase()
    : (a, b) => a === b;
  const existingIndex = attributes.findIndex(item => comparer(item.name, nextAttr.name));
  if (existingIndex >= 0) {
    attributes.splice(existingIndex, 1);
  }
  attributes.push(nextAttr);
}

function mergeEvent(events, nextEvent) {
  const existingIndex = events.findIndex(item => item.name === nextEvent.name);
  if (existingIndex >= 0) {
    events.splice(existingIndex, 1);
  }
  events.push(nextEvent);
}

export function readReactComponents(source, sourceName = "input.tsx") {
  const file = ts.createSourceFile(sourceName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const syntaxError = file.parseDiagnostics[0];
  if (syntaxError) {
    fail(file, syntaxError.start, "syntax", ts.flattenDiagnosticMessageText(syntaxError.messageText, " "));
  }

  const { imports, importsByLocal } = collectImports(file, sourceName);
  const typeDeclarations = collectTypeDeclarations(file);
  const candidates = extractComponentCandidates(file);

  if (candidates.length === 0) {
    fail(file, 0, "component", "Expected at least one functional React component.");
  }

  const localComponentMap = new Map();
  candidates.forEach((candidate, index) => {
    const id = `comp-${index}-${candidate.exportName}`;
    candidate.id = id;
    localComponentMap.set(candidate.localName, candidate);
  });

  const moduleDiagnostics = [];
  const components = [];

  for (const candidate of candidates) {
    const diagnostics = [];
    const parameters = [];
    const paramMeta = new Map();
    const localBindings = new Map();
    let propsObjectName = null;
    let childrenLocalName = null;
    let restInfo = null;

    if (candidate.parameters.length > 1) {
      fail(file, candidate.parameters[1].getStart(file), "parameter", "Expected at most one props parameter.");
    }

    if (candidate.parameters.length === 1) {
      const param = candidate.parameters[0];
      const shape = resolvePropTypeShape(param.type, typeDeclarations);

      const declaredDestructured = new Set();
      const destructuredDefaults = new Map();
      const destructuredAliases = new Map();

      if (ts.isIdentifier(param.name)) {
        propsObjectName = param.name.text;
        for (const [propName, info] of shape.props) {
          if (propName === "children" && info.kind === "children") {
            continue;
          }
          if (!isValidIdentifier(propName)) continue;
          if (info.kind === "text" || info.kind === "flag" || info.kind === "event") {
            paramMeta.set(propName, {
              name: propName,
              kind: info.kind,
              isRequired: !info.isOptional,
              defaultValue: { kind: "absent" },
              span: spanOf(file, sourceName, info.node),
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
                span: spanOf(file, sourceName, element),
                remainingProps: [],
              };
            }
            continue;
          }
          if (!ts.isIdentifier(element.name)) continue;
          const externalName = element.propertyName && ts.isIdentifier(element.propertyName)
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
          }
        }

        for (const [propName, info] of shape.props) {
          if (propName === "children" && (info.kind === "children" || childrenLocalName)) {
            continue;
          }
          if (!isValidIdentifier(propName)) continue;
          if (info.kind !== "text" && info.kind !== "flag" && info.kind !== "event") {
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
          if (!paramMeta.has(externalName) && isValidIdentifier(externalName)) {
            const init = destructuredDefaults.get(externalName);
            const inferredKind = inferKindFromInitializer(init, externalName);
            paramMeta.set(externalName, {
              name: externalName,
              kind: inferredKind,
              isRequired: !init,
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

        for (const [externalName, initNode] of destructuredDefaults) {
          const meta = paramMeta.get(externalName);
          if (!meta) continue;
          meta.defaultValue = lowerDefaultValue(initNode, meta.kind);
        }
      }

      for (const meta of paramMeta.values()) {
        parameters.push(meta);
      }
    }

    const localSpreadObjects = new Map();
    const opaqueLocals = new Map();
    const localRenderFunctions = new Set();

    function inferKindFromInitializer(initNode, name) {
      if (isEventAttrName(name)) return "event";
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

    function lowerExpression(input, depth = 1) {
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
        return { isOk: false, code: "opaque-expression", message: `Unresolved identifier '${node.text}'.`, node };
      }

      if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
        const target = unwrap(node.expression);
        if (propsObjectName && ts.isIdentifier(target) && target.text === propsObjectName) {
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
        const cond = lowerExpression(node.condition, depth + 1);
        const yes = lowerExpression(node.whenTrue, depth + 1);
        const no = lowerExpression(node.whenFalse, depth + 1);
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

      return { isOk: false, code: "opaque-expression", message: "Unsupported expression preserved as opaque.", node };
    }

    function lowerDefaultValue(initNode, paramKind) {
      const node = unwrap(initNode);
      if (node.kind === ts.SyntaxKind.UndefinedKeyword || (ts.isIdentifier(node) && node.text === "undefined")) {
        return { kind: "absent" };
      }
      if (paramKind === "text") {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          return node.text.length === 0 ? { kind: "empty" } : { kind: "literal-text", value: node.text };
        }
        const lowered = lowerExpression(node);
        if (lowered.isOk && lowered.type === "string") {
          return { kind: "text-expression", expression: lowered.expression };
        }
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
        const lowered = lowerExpression(node);
        if (lowered.isOk && lowered.type === "boolean") {
          return { kind: "flag-expression", expression: lowered.expression };
        }
        return {
          kind: "opaque",
          diagnostic: {
            code: "opaque-default",
            message: "Boolean default value preserved as opaque.",
            span: spanOf(file, sourceName, node),
          },
        };
      }
      return { kind: "absent" };
    }

    function resolveEventHandlerParam(exprNode) {
      const node = unwrap(exprNode);
      if (ts.isIdentifier(node)) {
        const bound = localBindings.get(node.text);
        if (bound?.kind === "prop") {
          const meta = paramMeta.get(bound.propName);
          if (meta?.kind === "event") return meta.name;
        }
        if (bound?.kind === "event") {
          return bound.propName;
        }
      }
      if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) {
        const target = unwrap(node.expression);
        if (propsObjectName && ts.isIdentifier(target) && target.text === propsObjectName) {
          const meta = paramMeta.get(node.name.text);
          if (meta?.kind === "event") return meta.name;
        }
      }
      return null;
    }

    function isChildrenRef(exprNode) {
      const node = unwrap(exprNode);
      if (childrenLocalName && ts.isIdentifier(node) && node.text === childrenLocalName) {
        return true;
      }
      if (
        propsObjectName &&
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

    function collectBodyContext(bodyNode) {
      if (!ts.isBlock(bodyNode)) {
        return bodyNode;
      }

      let returnExpr = null;

      function scanStatementForHooks(stmt) {
        const visit = node => {
          if (ts.isCallExpression(node)) {
            const hookName = getHookCallName(node);
            if (hookName) {
              diagnostics.push({
                code: "unknown-hook",
                message: `Hook '${hookName}' is not statically lowered.`,
                span: spanOf(file, sourceName, node),
              });
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(stmt);
      }

      for (const stmt of bodyNode.statements) {
        if (ts.isReturnStatement(stmt)) {
          returnExpr = stmt.expression ?? null;
          continue;
        }

        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
          localRenderFunctions.add(stmt.name.text);
          continue;
        }

        if (ts.isVariableStatement(stmt)) {
          const isConst = Boolean(stmt.declarationList.flags & ts.NodeFlags.Const);
          for (const decl of stmt.declarationList.declarations) {
            if (!decl.initializer) continue;
            const init = unwrap(decl.initializer);

            if (ts.isCallExpression(init)) {
              const hookName = getHookCallName(init);
              if (hookName) {
                diagnostics.push({
                  code: "unknown-hook",
                  message: `Hook '${hookName}' is not statically lowered.`,
                  span: spanOf(file, sourceName, init),
                });
                const markOpaqueBinding = bindingName => {
                  if (ts.isIdentifier(bindingName)) {
                    opaqueLocals.set(bindingName.text, {
                      code: "unknown-hook",
                      message: `Value from hook '${hookName}' is opaque.`,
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
            }

            if (isConst && ts.isIdentifier(decl.name)) {
              if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
                localRenderFunctions.add(decl.name.text);
                continue;
              }
              if (ts.isObjectLiteralExpression(init)) {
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
              opaqueLocals.set(decl.name.text, {
                code: "opaque-local",
                message: `Local binding '${decl.name.text}' could not be statically resolved.`,
              });
            }
          }
          continue;
        }

        scanStatementForHooks(stmt);
      }

      return returnExpr;
    }

    let nodeCounter = 0;
    const nextId = prefix => `${candidate.id}-${prefix}-${++nodeCounter}`;

    function lowerAttributeValue(attrName, rawValueNode, expectedKind, attrSpan, isHtml) {
      if (!rawValueNode) {
        return { kind: "flag", value: { kind: "literal-flag", value: true } };
      }

      if (ts.isStringLiteral(rawValueNode)) {
        const text = rawValueNode.text;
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

        const lowered = lowerExpression(expr);
        if (lowered.isOk) {
          if (lowered.type === "string") {
            return { kind: "text", value: { kind: "text-expression", expression: lowered.expression } };
          }
          return { kind: "flag", value: { kind: "flag-expression", expression: lowered.expression } };
        }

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

    function applyObjectLiteralSpread(objLiteral, attributes, events, isHtml, isComponentRef, spreadSpan) {
      for (const prop of objLiteral.properties) {
        if (ts.isSpreadAssignment(prop)) {
          const nested = unwrap(prop.expression);
          if (ts.isObjectLiteralExpression(nested)) {
            applyObjectLiteralSpread(nested, attributes, events, isHtml, isComponentRef, spanOf(file, sourceName, prop));
          } else {
            mergeAttribute(
              attributes,
              {
                name: `...spread_${++nodeCounter}`,
                kind: "text",
                value: {
                  kind: "opaque",
                  diagnostic: {
                    code: "unknown-spread",
                    message: "Spread with unknown key set preserved as opaque.",
                    span: spanOf(file, sourceName, prop),
                  },
                },
                span: spanOf(file, sourceName, prop),
              },
              isHtml
            );
          }
          continue;
        }

        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) {
          mergeAttribute(
            attributes,
            {
              name: `...spread_${++nodeCounter}`,
              kind: "text",
              value: {
                kind: "opaque",
                diagnostic: {
                  code: "unknown-spread",
                  message: "Dynamic spread member preserved as opaque.",
                  span: spanOf(file, sourceName, prop),
                },
              },
              span: spanOf(file, sourceName, prop),
            },
            isHtml
          );
          continue;
        }

        const rawKey = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : null;
        if (!rawKey) continue;
        const propSpan = spanOf(file, sourceName, prop);
        const valueExpr = ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer;

        if (isEventAttrName(rawKey)) {
          const handlerParam = resolveEventHandlerParam(valueExpr);
          if (handlerParam) {
            mergeEvent(events, {
              name: isComponentRef ? rawKey : normalizeElementEventName(rawKey),
              handlerParameter: handlerParam,
              span: propSpan,
            });
          } else {
            mergeAttribute(
              attributes,
              {
                name: rawKey,
                kind: "text",
                value: {
                  kind: "opaque",
                  diagnostic: {
                    code: "opaque-handler",
                    message: `Handler '${rawKey}' from spread preserved as opaque.`,
                    span: propSpan,
                  },
                },
                span: propSpan,
              },
              isHtml
            );
          }
          continue;
        }

        const attrName = isHtml ? normalizeHtmlAttrName(rawKey) : rawKey;
        const expectedKind = isHtml && HTML_BOOLEAN_ATTRIBUTE_MAP.has(rawKey) ? "flag" : "text";
        const unwrappedVal = unwrap(valueExpr);
        const syntheticJsxExpr = ts.factory.createJsxExpression(undefined, unwrappedVal);
        const lowered = lowerAttributeValue(attrName, syntheticJsxExpr, expectedKind, propSpan, isHtml);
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

    function lowerJsxAttributes(jsxAttrs, isHtml, isComponentRef) {
      const attributes = [];
      const events = [];

      for (const prop of jsxAttrs.properties) {
        if (ts.isJsxSpreadAttribute(prop)) {
          const spreadSpan = spanOf(file, sourceName, prop);
          const expr = unwrap(prop.expression);

          if (ts.isObjectLiteralExpression(expr)) {
            applyObjectLiteralSpread(expr, attributes, events, isHtml, isComponentRef, spreadSpan);
            continue;
          }

          if (ts.isIdentifier(expr) && localSpreadObjects.has(expr.text)) {
            applyObjectLiteralSpread(
              localSpreadObjects.get(expr.text),
              attributes,
              events,
              isHtml,
              isComponentRef,
              spreadSpan
            );
            continue;
          }

          if (restInfo && !restInfo.isOpen && ts.isIdentifier(expr) && expr.text === restInfo.localName) {
            for (const meta of restInfo.remainingProps) {
              if (meta.kind === "event") {
                mergeEvent(events, {
                  name: isComponentRef ? meta.name : normalizeElementEventName(meta.name),
                  handlerParameter: meta.name,
                  span: spreadSpan,
                });
              } else {
                const attrName = isHtml ? normalizeHtmlAttrName(meta.name) : meta.name;
                mergeAttribute(
                  attributes,
                  {
                    name: attrName,
                    kind: meta.kind,
                    value:
                      meta.kind === "text"
                        ? { kind: "text-expression", expression: { kind: "reference", name: meta.name } }
                        : { kind: "flag-expression", expression: { kind: "reference", name: meta.name } },
                    span: spreadSpan,
                  },
                  isHtml
                );
              }
            }
            continue;
          }

          mergeAttribute(
            attributes,
            {
              name: `...spread_${++nodeCounter}`,
              kind: "text",
              value: {
                kind: "opaque",
                diagnostic: {
                  code: "unknown-spread",
                  message: "Spread without statically known key set preserved as opaque.",
                  span: spreadSpan,
                },
              },
              span: spreadSpan,
            },
            isHtml
          );
          continue;
        }

        if (!ts.isJsxAttribute(prop)) continue;
        const rawName = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(file);
        const attrSpan = spanOf(file, sourceName, prop);

        if (isEventAttrName(rawName)) {
          if (prop.initializer && ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
            const handlerParam = resolveEventHandlerParam(prop.initializer.expression);
            if (handlerParam) {
              mergeEvent(events, {
                name: isComponentRef ? rawName : normalizeElementEventName(rawName),
                handlerParameter: handlerParam,
                span: attrSpan,
              });
              continue;
            }
          }
          mergeAttribute(
            attributes,
            {
              name: rawName,
              kind: "text",
              value: {
                kind: "opaque",
                diagnostic: {
                  code: "opaque-handler",
                  message: `Event handler '${rawName}' preserved as opaque.`,
                  span: attrSpan,
                },
              },
              span: attrSpan,
            },
            isHtml
          );
          continue;
        }

        const attrName = isHtml ? normalizeHtmlAttrName(rawName) : rawName;
        const expectedKind = isHtml && HTML_BOOLEAN_ATTRIBUTE_MAP.has(rawName) ? "flag" : "text";
        const lowered = lowerAttributeValue(attrName, prop.initializer, expectedKind, attrSpan, isHtml);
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

      return { attributes, events };
    }

    function lowerJsxChildren(childrenNodes, currentNamespace) {
      const result = [];
      for (const child of childrenNodes) {
        if (ts.isJsxText(child)) {
          if (child.containsOnlyTriviaWhiteSpaces && /[\r\n]/.test(child.text)) {
            continue;
          }
          const normalized = child.text.replace(/\r?\n\s*/g, " ");
          if (!normalized.length) continue;
          result.push({
            kind: "text",
            id: nextId("txt"),
            text: normalized,
            span: spanOf(file, sourceName, child),
          });
          continue;
        }

        if (ts.isJsxExpression(child)) {
          if (!child.expression) continue;
          const expr = unwrap(child.expression);
          const childSpan = spanOf(file, sourceName, child);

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
              fallback: [],
              span: childSpan,
            });
            continue;
          }

          if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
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
            const callee = unwrap(expr.expression);
            const isRenderCall =
              (ts.isIdentifier(callee) && (localRenderFunctions.has(callee.text) || /^render[A-Z]/.test(callee.text))) ||
              (ts.isPropertyAccessExpression(callee) &&
                (callee.name.text === "map" || /^render[A-Z]/.test(callee.name.text)));
            result.push({
              kind: "opaque",
              id: nextId("opaque"),
              diagnostic: {
                code: isRenderCall ? "unknown-render-function" : "opaque-expression",
                message: isRenderCall
                  ? "Render function call preserved as opaque."
                  : "Function call in JSX content preserved as opaque.",
                span: childSpan,
              },
              span: childSpan,
            });
            continue;
          }

          const lowered = lowerExpression(expr);
          if (lowered.isOk && lowered.type === "string") {
            result.push({
              kind: "expression",
              id: nextId("expr"),
              expression: lowered.expression,
              span: childSpan,
            });
            continue;
          }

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

    function lowerJsxNode(rawNode, parentNamespace) {
      const node = unwrap(rawNode);

      if (ts.isJsxFragment(node)) {
        return lowerJsxChildren(node.children, parentNamespace);
      }

      if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) {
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

      if (tagText === "Fragment" || tagText === "React.Fragment") {
        return lowerJsxChildren(children, parentNamespace);
      }

      if (/^[a-z]/.test(tagText)) {
        const elementNamespace = tagText === "svg" ? "svg" : parentNamespace;
        const childNamespace = tagText === "foreignObject" ? "html" : elementNamespace;
        const { attributes, events } = lowerJsxAttributes(
          opening.attributes,
          elementNamespace === "html",
          false
        );
        return [
          {
            kind: "element",
            id: nextId("el"),
            tagName: tagText,
            namespace: elementNamespace,
            attributes,
            events,
            children: lowerJsxChildren(children, childNamespace),
            span: nodeSpan,
          },
        ];
      }

      if (localComponentMap.has(tagText)) {
        const target = localComponentMap.get(tagText);
        const { attributes, events } = lowerJsxAttributes(opening.attributes, false, true);
        return [
          {
            kind: "component",
            id: nextId("compref"),
            targetComponentId: target.id,
            attributes,
            events,
            children: lowerJsxChildren(children, "html"),
            span: nodeSpan,
          },
        ];
      }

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

    const returnExpr = collectBodyContext(candidate.body);
    const content = returnExpr ? lowerJsxNode(returnExpr, "html") : [];

    components.push({
      id: candidate.id,
      exportName: candidate.exportName,
      parameters,
      content,
      diagnostics,
      span: spanOf(file, sourceName, candidate.spanNode),
    });
  }

  return {
    componentSchemaVersion: 1,
    expressionSchemaVersion: 1,
    imports,
    components,
    diagnostics: moduleDiagnostics,
  };
}
