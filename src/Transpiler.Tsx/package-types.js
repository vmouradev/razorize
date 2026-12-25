import ts from "typescript";
import { defaultContracts } from "./package-contracts.js";

const pascal = name => name.replace(/(?:^|[^a-zA-Z0-9]+)([a-zA-Z0-9])/g, (_, letter) => letter.toUpperCase());
const isForeign = declaration => /[\\/]node_modules[\\/]@types[\\/]|[\\/]typescript[\\/]lib[\\/]/.test(declaration.getSourceFile().fileName);

export function readPackageTypes(file, contracts = defaultContracts) {
  const program = ts.createProgram([file], { noEmit: true, strict: true, skipLibCheck: true, types: [], jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const module = source && checker.getSymbolAtLocation(source);
  if (!module) throw Object.assign(new Error("The type declarations of the package cannot be read."), { code: "missing-types" });
  const exports = new Map(checker.getExportsOfModule(module).map(item => [item.name, item]));
  const target = symbol => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const has = (type, flags) => (type.flags & flags) !== 0;
  const concrete = type => has(type, ts.TypeFlags.TypeParameter) ? checker.getDefaultFromTypeParameter(type) ?? checker.getBaseConstraintOfType(type) ?? type : type;
  const members = type => { const own = concrete(type); return own.isUnion() ? own.types.flatMap(members) : [own]; };
  const parts = type => members(type).filter(item => !has(item, ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void));
  const isText = type => has(type, ts.TypeFlags.StringLike) || type.isIntersection() && type.types.some(isText);
  const adapters = contracts.map(create => create({ program, checker, exports, target, parts, isText, isForeign })).filter(Boolean);

  function kindOf(type, adapter) {
    const items = parts(type);
    if (adapter.isContent?.(type, items)) return "content";
    if (!items.length) return "value";
    if (items.every(item => has(item, ts.TypeFlags.BooleanLike))) return "flag";
    if (items.every(item => has(item, ts.TypeFlags.NumberLike))) return "number";
    if (items.every(isText)) return "text";
    if (items.every(item => isText(item) || has(item, ts.TypeFlags.NumberLike))) return "text-number";
    return items.some(isText) ? "text-value" : "value";
  }

  function eventKind(type, adapter) {
    const signatures = parts(type).flatMap(item => item.getCallSignatures());
    if (!signatures.length) return null;
    const [parameter] = signatures[0].getParameters();
    if (!parameter) return "event";
    const argument = checker.getTypeOfSymbol(parameter);
    if (parts(argument).some(item => /Event$/.test(item.symbol?.name ?? ""))) return "event";
    return { flag: "flag-event", number: "number-event", text: "text-event" }[kindOf(argument, adapter)] ?? "value-event";
  }

  function describe(name) {
    const symbol = exports.get(name);
    if (!symbol || !/^[A-Z]/.test(name)) return null;
    const type = checker.getTypeOfSymbol(target(symbol));
    const matches = adapters.map(adapter => ({ adapter, model: adapter.match(name, type) })).filter(item => item.model);
    if (!matches.length) return null;
    if (matches.length > 1) throw Object.assign(new Error(`Multiple component contracts match '${name}'.`), { code: "ambiguous-component" });
    const [{ adapter, model: { props: own, defaults, isPolymorphic } }] = matches;
    const parameters = [];
    const used = new Set(["AdditionalAttributes", "ScriptScope", name]);
    function add(property, kind, { isNumeric = false, isRequired = false } = {}) {
      let parameter = property === "children" && kind === "content" ? "ChildContent" : pascal(property);
      while (used.has(parameter)) parameter += "Value";
      used.add(parameter);
      parameters.push({ name: parameter, source: property, kind, isNumeric, isRequired });
    }

    for (const property of own ? checker.getPropertiesOfType(own) : []) {
      const declarations = property.declarations ?? [];
      if (adapter.reserved?.includes(property.name) || !/^[a-zA-Z][\w-]*$/.test(property.name)) continue;
      if (declarations.length && declarations.every(isForeign) && property.name !== "children") continue;
      const value = checker.getTypeOfSymbol(property);
      const kind = adapter.hasStyle && property.name === "style" ? "style" : (/^on[A-Z]/.test(property.name) && eventKind(value, adapter)) || kindOf(value, adapter);
      const isNumeric = kind === "text-number" || kind === "text-value" && parts(value).some(item => has(item, ts.TypeFlags.NumberLike));
      add(property.name, kind === "text-number" ? "text" : kind, { isNumeric, isRequired: !(property.flags & ts.SymbolFlags.Optional) && !defaults?.getProperty(property.name) });
    }
    if (isPolymorphic) add("component", "text");
    if (isPolymorphic && !used.has("ChildContent")) add("children", "content");
    return { name, parameters };
  }

  const bindings = [...new Set(adapters.flatMap(adapter => adapter.bindings ?? []))];
  return { exports: [...exports.keys()].filter(name => target(exports.get(name)).flags & ts.SymbolFlags.Value).sort(), describe, bindings };
}
