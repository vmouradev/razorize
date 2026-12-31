import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { localFiles } from "./local-files.js";
import { readPackageTypes } from "./package-types.js";
import { withObjects } from "./runtime-files.js";
import { reactBinding } from "./script-bindings.js";
import { createTranslator } from "./script-translator.js";

const isMedia = specifier => /\.(?:svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|mp3)$/i.test(specifier);
const styleNames = new Set(["animation", "animationName", "font", "fontFamily"]);

// Reads the components of a source folder with the translator that also serves the packages.
export function createSourceRuntime({ folder, root, report, converted, scope, isScriptAllowed }) {
  const files = localFiles(folder);
  const id = path => relative(root, path).split(sep).join("/");
  const outputs = new Map(converted.resources.flatMap(item => item.sources.map(({ path }) => [path, `_content/${scope}/${item.output}`])));
  const css = report.styles.map(path => readFileSync(join(root, path), "utf8")).join("\n");
  const isStyled = report.styles.length > 0;
  const renamesNames = /@(?:-webkit-)?keyframes|@font-face/i.test(css);
  const usesTailwind = /@tailwind\b|@import\s+["']tailwindcss|@theme\b/.test(css);
  const issues = new Map();
  const maps = new Map();

  function locate(from, specifier) {
    try {
      const { path, name } = files.locate(from, specifier);
      return name ? null : path;
    } catch {
      return null;
    }
  }

  function prepare(file, written) {
    if (file.includes(sep + "node_modules" + sep) || !/\.[jt]sx?$/.test(file)) return written;
    const found = [];
    issues.set(file, found);
    const source = ts.createSourceFile(file, written, ts.ScriptTarget.Latest, true);
    const report = (node, code, message) => found.push({ code, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, message });
    const local = new Set(), foreign = new Set();
    for (const node of source.statements) {
      if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) local.add(node.name?.text);
      if (ts.isVariableStatement(node)) for (const item of node.declarationList.declarations) if (ts.isIdentifier(item.name)) local.add(item.name.text);
      if (!ts.isImportDeclaration(node) || !node.importClause) continue;
      const { name, namedBindings } = node.importClause;
      const names = [name, ...(!namedBindings ? [] : ts.isNamespaceImport(namedBindings) ? [namedBindings.name] : namedBindings.elements.map(item => item.name))].filter(Boolean);
      const own = locate(file, node.moduleSpecifier.text) ? local : foreign;
      for (const item of names) own.add(item.text);
    }

    const transform = context => root => {
      const { factory } = context;
      const mark = node => factory.updateJsxAttributes(node, [...node.properties, factory.createJsxAttribute(factory.createIdentifier("data-ui"), factory.createStringLiteral(scope))]);
      function visitTag(node) {
        const tag = node.tagName;
        const isIntrinsic = ts.isIdentifier(tag) && /^[a-z]/.test(tag.text);
        if (isIntrinsic) return mark(node.attributes);
        const owner = ts.isPropertyAccessExpression(tag) ? tag.expression.getText(source) : tag.getText(source);
        const isFragment = /(?:^|\.)(?:Fragment|Suspense|StrictMode|Provider|Consumer)$/.test(tag.getText(source));
        if (isStyled && !isFragment && (foreign.has(owner) || !local.has(owner))) report(tag, "unscoped-element", `The element that '${tag.getText(source)}' creates cannot receive the scope of the styles.`);
        return node.attributes;
      }
      const visit = node => {
        if (ts.isImportDeclaration(node)) {
          const specifier = node.moduleSpecifier.text;
          if (/\.css$/i.test(specifier)) {
            if (node.importClause) report(node, "css-module", "Class names from a CSS module are not available to the runtime.");
            return undefined;
          }
          const target = isMedia(specifier) && node.importClause?.name && locate(file, specifier);
          const output = target && outputs.get(id(target));
          if (output) return factory.createVariableStatement(undefined, factory.createVariableDeclarationList([factory.createVariableDeclaration(node.importClause.name, undefined, undefined, factory.createStringLiteral(output))], ts.NodeFlags.Const));
        }
        if (isStyled && ts.isCallExpression(node) && /(?:^|\.)createElement$/.test(node.expression.getText(source))) report(node, "unscoped-element", "An element from 'createElement' cannot receive the scope of the styles.");
        if (renamesNames && ts.isPropertyAssignment(node) && styleNames.has(node.name.text)) report(node, "unscoped-style", `The library renames its animations and fonts, and '${node.name.text}' is set by the script.`);
        const next = ts.visitEachChild(node, visit, context);
        if (ts.isJsxOpeningElement(node)) return factory.updateJsxOpeningElement(next, next.tagName, next.typeArguments, visitTag({ tagName: node.tagName, attributes: next.attributes }));
        if (ts.isJsxSelfClosingElement(node)) return factory.updateJsxSelfClosingElement(next, next.tagName, next.typeArguments, visitTag({ tagName: node.tagName, attributes: next.attributes }));
        return next;
      };
      return ts.visitEachChild(root, visit, context);
    };
    const { outputText, sourceMapText } = ts.transpileModule(written, { fileName: file, transformers: { before: [transform] },
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, sourceMap: true } });
    maps.set(file, new SourceMap(JSON.parse(sourceMapText)));
    return outputText;
  }

  let described = null;
  function types() {
    if (described) return described;
    try {
      const found = readPackageTypes([{ file: join(root, report.entry), spec: "" }]);
      if (!found.bindings.includes(reactBinding)) throw Object.assign(new Error("Install '@types/react' next to the library to read its component types."), { code: "missing-types" });
      described = { bindings: found.bindings, describe: name => found.describe(name, declaration) };
    } catch (error) {
      if (error.code !== "missing-types") throw error;
      described = { error };
    }
    return described;
  }
  function declaration(node) {
    const name = node.name ?? node;
    const source = name.getSourceFile();
    const path = id(source.fileName.split("/").join(sep));
    if (path.startsWith("../")) return null;
    const [start, end] = [name.getStart(source), name.getEnd()].map(place => source.getLineAndCharacterOfPosition(place));
    return { source: path, startLine: start.line + 1, startColumn: start.character + 1, endLine: end.line + 1, endColumn: end.character + 1 };
  }

  let translator = null;
  const kept = new Set();
  const originalLine = (file, line) => maps.get(file)?.findEntry(line - 1, 1e6)?.originalLine + 1 || line;

  return {
    kept,
    get translator() { return translator; },
    read(exportName) {
      const [source, original] = report.origins[exportName]?.[0] ?? [report.entry];
      const at = (code, reason, origin = source, line = 1) => ({ code, origin, line, column: 1, reason });
      const refuse = issue => ({ issues: [issue] });
      if (!isScriptAllowed) return refuse(at("runtime-unavailable", "The runtime needs JavaScript, and '--no-js' forbids it."));
      if (report.origins[exportName]?.length !== 1) return refuse(at("unresolved-export", "The export does not have a single local origin."));
      if (!["tsx", "jsx"].includes(report.modules.find(item => item.id === source)?.reader)) return refuse(at("runtime-unavailable", "The runtime reads only React sources in a folder."));
      const { error, describe, bindings } = types();
      if (error) return refuse(at("missing-types", error.message));
      const described = describe(exportName);
      if (!described) return refuse(at("not-a-component", "The types of the export do not describe a component."));
      translator ??= createTranslator({ bindings, prepare, locate });
      const entry = translator.add(join(root, source), original);
      if (!entry) return refuse(at("not-a-component", "The export is not declared in the source."));
      const reached = translator.reach(entry);
      const paths = new Set(reached.map(item => item.module.file));
      const found = reached.flatMap(item => item.issues.map(({ file, line, message }) => at("unsupported-script", message, id(file), originalLine(file, line))));
      for (const file of paths) {
        const path = id(file);
        for (const { code, line, message } of issues.get(file) ?? []) found.push(at(code, message, path, line));
        if (path.startsWith("../") || path.startsWith("node_modules/")) found.push(at("external-script", `'${path}' comes from an installed package. Convert the package itself.`));
        for (const item of converted.diagnostics) if (item.source === path && ["external-url", "unresolved-resource"].includes(item.code)) found.push(at(item.code, item.message, path, item.line));
      }
      if (usesTailwind) found.push(at("unscoped-style", "Tailwind needs the class names of every component, and the runtime decides them later."));
      return { issues: found, model: withObjects(described), entry, reached };
    }
  };
}
