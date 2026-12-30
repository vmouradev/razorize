import ts from "typescript";
import { realpathSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { contentBinding, reactBinding } from "./script-bindings.js";

export function reactComponents({ program, checker, exports, target, parts, isForeign }) {
  const files = program.getSourceFiles();
  if (!files.some(item => /[\\/]@types[\\/]react[\\/]index\.d\.ts$/.test(item.fileName))) {
    if (files.some(file => !program.isSourceFileDefaultLibrary(file) && file.statements.some(node =>
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier?.text === "react"))) {
      throw Object.assign(new Error("Install '@types/react' next to the package to read its component types."), { code: "missing-types" });
    }
    return null;
  }
  const isReact = (type, name) => [type.aliasSymbol, type.symbol].some(item => name.test(item?.name ?? "") && item.declarations?.some(isForeign));

  const isContent = (type, items) => isReact(type, /^(?:ReactNode|ReactElement|Element)$/) || items.some(item => isReact(item, /^(?:ReactElement|ReactPortal|Element)$/));
  const instanceOf = type => type.getConstructSignatures().map(item => item.getReturnType()).find(item => item.getProperty("render") && item.getProperty("setState"));

  function propertiesOf(name, type) {
    const alias = exports.get(name + "Props");
    if (alias && target(alias).flags & ts.SymbolFlags.Type) return checker.getDeclaredTypeOfSymbol(target(alias));
    const own = instanceOf(type)?.getProperty("props");
    if (own) return checker.getTypeOfSymbol(own);
    const [parameter] = (type.getCallSignatures().at(-1) ?? type.getConstructSignatures().at(-1)).getParameters();
    return parameter && checker.getNonNullableType(checker.getTypeOfSymbol(parameter));
  }

  function match(name, type) {
    const signatures = type.getCallSignatures();
    const isClass = !signatures.length && instanceOf(type) !== undefined;
    const defaults = type.getProperty("defaultProps") && checker.getTypeOfSymbol(type.getProperty("defaultProps"));
    if (!signatures.length && !isClass || type.getProperty("Provider")) return null;
    if (!isClass && !type.getProperty("$$typeof") && !signatures.some(item => isContent(item.getReturnType(), parts(item.getReturnType())) || isReact(item.getReturnType(), /^Promise$/))) return null;
    const isPolymorphic = signatures.some(item => {
      const [parameter] = item.getParameters();
      return parameter && parts(checker.getTypeOfSymbol(parameter)).some(value => value.getProperty("component"));
    });
    return { props: propertiesOf(name, type), defaults, isPolymorphic };
  }

  return { match, isContent, reserved: ["ref", "key", "component"], hasReference: true, hasStyle: true, bindings: [reactBinding] };
}

export function textComponents({ checker, exports, target, isText }) {
  function match(name, type) {
    const signatures = type.getCallSignatures();
    const alias = exports.get(name + "Props");
    if (!alias || signatures.length !== 1) return null;
    const [signature] = signatures;
    const parameters = signature.getParameters();
    if (parameters.length !== 1 || !isText(signature.getReturnType())) return null;
    const props = checker.getDeclaredTypeOfSymbol(target(alias));
    if (!(props.flags & ts.TypeFlags.Object) || checker.getTypeOfSymbol(parameters[0]) !== props) return null;
    return { props };
  }

  return { match };
}

export function vueComponents({ program, checker }) {
  if (!program.getSourceFiles().some(item => /[\\/]node_modules[\\/]vue[\\/]dist[\\/]vue\.d\.m?ts$/.test(item.fileName))) return null;
  const isForeign = declaration => /[\\/]node_modules[\\/](?:@vue[\\/]|vue[\\/]|csstype[\\/])|[\\/]typescript[\\/]lib[\\/]/.test(declaration.getSourceFile().fileName);

  function match(name, type) {
    const instance = type.getConstructSignatures().map(item => item.getReturnType()).find(item => item.getProperty("$props"));
    if (!instance) return null;
    const declared = instance.getProperty("$slots") && checker.getTypeOfSymbol(instance.getProperty("$slots"));
    const slots = declared ? checker.getPropertiesOfType(declared).map(item => item.name).filter(item => /^[a-zA-Z][\w-]*$/.test(item)) : [];
    return { props: checker.getTypeOfSymbol(instance.getProperty("$props")), slots: [...new Set(["default", ...slots])] };
  }

  return { match, isForeign, reserved: ["key", "ref", "ref_for", "ref_key", "class", "style"], rename: name => name.startsWith("onUpdate:") ? `${name.slice(9)}-changed` : name,
    mount: fileURLToPath(new URL("adapters/vue.js", import.meta.url)), bindings: [reactBinding, contentBinding] };
}

export const defaultContracts = [reactComponents, textComponents, vueComponents];

export async function loadContracts(path) {
  const invalid = message => Object.assign(new Error(message), { code: "invalid-contract" });
  if (!path.endsWith(".mjs") || /^(?:[a-z][a-z0-9+.-]*:\/\/|[\\/]{2})/i.test(path)) {
    throw invalid("Specify a local .mjs contract file.");
  }
  let extension;
  try {
    extension = await import(pathToFileURL(realpathSync.native(path)).href);
  } catch (error) {
    throw invalid("Cannot load the package contract: " + error.message);
  }
  if (extension.apiVersion !== 1 || typeof extension.default !== "function") {
    throw invalid("A contract must export apiVersion = 1 and a default factory.");
  }
  return [...defaultContracts, context => {
    const adapter = extension.default({ ...context, bindings: { react: reactBinding, content: contentBinding } });
    if (adapter !== null && typeof adapter?.match !== "function") {
      throw invalid("The contract factory must return null or an adapter with match(name, type).");
    }
    return adapter;
  }];
}
