import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import ts from "typescript";
import { readLinkedComponents } from "./react-reader.js";

const K = ts.SyntaxKind;
const typeOf = { text: "string", flag: "boolean", number: "number", "flag-event": "(value: boolean) => void" };

function refuse(message, line = 1) {
  throw Object.assign(new Error(message), { isRefusal: true, line });
}

// Writes the jsx() calls of a compiled module as JSX again, and gives its components the types of the declaration.
function restore(file, code, models) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const calls = new Set(), fragments = new Set();
  const imports = source.statements.filter(node => ts.isImportDeclaration(node) && /^react\/jsx(?:-dev)?-runtime$/.test(node.moduleSpecifier.text));
  for (const { importClause } of imports) {
    if (!importClause?.namedBindings || !ts.isNamedImports(importClause.namedBindings)) refuse("The JSX runtime is not imported by name.");
    for (const item of importClause.namedBindings.elements) ((item.propertyName ?? item.name).text === "Fragment" ? fragments : calls).add(item.name.text);
  }
  if (!calls.size) refuse("The module does not call the JSX runtime.");
  const refused = new Map();
  const lineOf = node => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const transform = context => root => {
    const { factory } = context;
    const visit = node => {
      if (ts.isImportDeclaration(node) && imports.some(item => item === ts.getOriginalNode(node))) return undefined;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && calls.has(node.expression.text)) return element(node);
      if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && ts.isIdentifier(node.name ?? node) && models.has(node.name?.text)) return typed(node);
      return ts.visitEachChild(node, visit, context);
    };
    const child = node => {
      if (ts.isSpreadElement(node) || ts.isOmittedExpression(node)) refuse(`The children are not a fixed list.`, lineOf(node));
      const next = ts.visitNode(node, visit);
      return ts.isJsxElement(next) || ts.isJsxSelfClosingElement(next) || ts.isJsxFragment(next) ? next : factory.createJsxExpression(undefined, next);
    };
    function element(node) {
      const [tag, props, key] = node.arguments;
      if (!props || !ts.isObjectLiteralExpression(props) || node.arguments.length > 3) refuse(`The element does not have a literal list of properties.`, lineOf(node));
      const isFragment = ts.isIdentifier(tag) && fragments.has(tag.text);
      if (!isFragment && !(ts.isStringLiteral(tag) && /^[a-z][\w-]*$/.test(tag.text)) && !(ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text))) refuse(`The element does not have a fixed name.`, lineOf(node));
      const attributes = [], children = [];
      for (const item of props.properties) {
        // The runtime component accepts any other attribute, and a Razor component only what it declares.
        if (ts.isSpreadAssignment(item)) refuse(`The element passes on properties that it does not name.`, lineOf(item));
        const name = item.name && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) ? item.name.text : null;
        const value = ts.isShorthandPropertyAssignment(item) ? item.name : ts.isPropertyAssignment(item) ? item.initializer : null;
        if (!name || !value || !/^[A-Za-z_][\w-]*$/.test(name)) refuse(`A property cannot be written as JSX.`, lineOf(item));
        if (name !== "children") attributes.push(factory.createJsxAttribute(factory.createIdentifier(name), factory.createJsxExpression(undefined, ts.visitNode(value, visit))));
        else children.push(...(ts.isArrayLiteralExpression(value) && node.expression.text !== "jsx" ? value.elements : [value]).map(child));
      }
      if (key) attributes.push(factory.createJsxAttribute(factory.createIdentifier("key"), factory.createJsxExpression(undefined, ts.visitNode(key, visit))));
      if (isFragment && !attributes.length) return factory.createJsxFragment(factory.createJsxOpeningFragment(), children, factory.createJsxJsxClosingFragment());
      const name = factory.createIdentifier(isFragment ? "React.Fragment" : tag.text);
      const list = factory.createJsxAttributes(attributes);
      return children.length ? factory.createJsxElement(factory.createJsxOpeningElement(name, undefined, list), children, factory.createJsxClosingElement(name))
        : factory.createJsxSelfClosingElement(name, undefined, list);
    }
    function typed(node) {
      const own = ts.isVariableDeclaration(node) ? node.initializer : node;
      if (!own || !(ts.isFunctionDeclaration(own) || ts.isFunctionExpression(own) || ts.isArrowFunction(own))) refuse(`'${node.name.text}' is not a plain function.`, lineOf(node));
      if (own.parameters.length > 1) refuse(`'${node.name.text}' has more than one parameter.`, lineOf(node));
      const members = models.get(node.name.text).parameters.filter(item => item.kind !== "reference").map(item => {
        const text = item.kind === "content" ? "React.ReactNode" : item.kind === "event" && item.isBare ? "() => void" : typeOf[item.kind] ?? "unknown";
        return factory.createPropertySignature(undefined, /^[\w$]+$/.test(item.source) ? item.source : factory.createStringLiteral(item.source), item.isRequired ? undefined : factory.createToken(K.QuestionToken), factory.createTypeReferenceNode(text.includes("=>") ? `(${text})` : text));
      });
      const parameters = own.parameters.map(item => factory.updateParameterDeclaration(item, undefined, undefined, item.name, undefined, factory.createTypeLiteralNode(members), item.initializer));
      const body = ts.visitNode(own.body, visit);
      if (ts.isFunctionDeclaration(own)) return factory.updateFunctionDeclaration(own, own.modifiers, undefined, own.name, undefined, parameters, undefined, body);
      const next = ts.isArrowFunction(own) ? factory.updateArrowFunction(own, own.modifiers, undefined, parameters, undefined, own.equalsGreaterThanToken, body)
        : factory.updateFunctionExpression(own, own.modifiers, undefined, own.name, undefined, parameters, undefined, body);
      return factory.updateVariableDeclaration(node, node.name, undefined, undefined, next);
    }
    // One component that cannot be written again does not stop the others of the module.
    const visitStatement = node => {
      const names = ts.isVariableStatement(node) ? node.declarationList.declarations.map(item => item.name.text) : [node.name?.text];
      if (names.some(item => refused.has(item))) return undefined;
      try {
        return visit(node);
      } catch (error) {
        if (!error.isRefusal) throw error;
        for (const item of names) refused.set(item, error);
        return undefined;
      }
    };
    return ts.visitEachChild(root, visitStatement, context);
  };

  for (const node of source.statements) {
    const own = ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression) ? node.expression.left : null;
    if (!own || ts.isPropertyAccessExpression(own) && own.name.text === "displayName") continue;
    refused.set((ts.isPropertyAccessExpression(own) ? own.expression : own).getText(source), { message: "The module changes the component after its declaration.", line: lineOf(node) });
  }
  const { outputText, sourceMapText } = ts.transpileModule(code, { fileName: file.replace(/\.[cm]?jsx?$/, ".jsx"), transformers: { after: [transform] },
    compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, sourceMap: true } });
  return { text: outputText.replace(/^\/\/# sourceMappingURL=.*$/m, ""), map: new SourceMap(JSON.parse(sourceMapText)), refused };
}

// Reads the compiled components of a package as if they were sources. "models" maps the name in each file to the declared component.
export function readCompiled(file, id, models) {
  const issue = ({ message, line = 1 }) => ({ code: "unsupported-script", message, span: { source: id, startLine: line, startColumn: 1, endLine: line, endColumn: 1 } });
  try {
    const { text, map, refused } = restore(file, readFileSync(file, "utf8"), models);
    const issues = new Map([...refused].map(([name, error]) => [name, [issue(error)]]));
    if ([...models.keys()].every(name => issues.has(name))) return { components: [], issues };
    const { document } = readLinkedComponents(text, id);
    const place = span => {
      const { originalLine, originalColumn } = map.findEntry(span.startLine - 1, span.startColumn - 1);
      const line = (originalLine ?? 0) + 1, column = (originalColumn ?? 0) + 1;
      return { source: id, startLine: line, startColumn: column, endLine: line, endColumn: column };
    };
    const seen = new Set();
    const move = node => {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (node.span) node.span = place(node.span);
      Object.values(node).forEach(move);
    };
    move(document);
    for (const name of models.keys()) if (!issues.has(name)) issues.set(name, document.diagnostics);
    return { components: document.components, issues };
  } catch (error) {
    if (!error.isRefusal && !error.code) throw error;
    return { components: [], issues: new Map([...models.keys()].map(name => [name, [issue(error)]])) };
  }
}
