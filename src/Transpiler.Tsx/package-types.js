import ts from "typescript";
import { defaultContracts } from "./package-contracts.js";

const pascal = name => name.replace(/(?:^|[^a-zA-Z0-9]+)([a-zA-Z0-9])/g, (_, letter) => letter.toUpperCase());
const isForeign = declaration => /[\\/]node_modules[\\/]@types[\\/]|[\\/]typescript[\\/]lib[\\/]/.test(declaration.getSourceFile().fileName);

// Each entry is a declaration file, or { file, spec } for a package that publishes its components in separate paths.
export function readPackageTypes(input, contracts = defaultContracts) {
  const entries = [input].flat().map(item => typeof item === "string" ? { file: item, spec: "" } : item);
  const program = ts.createProgram(entries.map(item => item.file), { noEmit: true, strict: true, skipLibCheck: true, types: [], jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });
  const checker = program.getTypeChecker();
  const modules = entries.map(({ file, spec }) => { const source = program.getSourceFile(file); return { spec, module: source && checker.getSymbolAtLocation(source) }; }).filter(item => item.module);
  if (!modules.length) throw Object.assign(new Error("The type declarations of the package cannot be read."), { code: "missing-types" });
  const target = symbol => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const exports = new Map();
  const origins = new Map();
  const include = (name, symbol, spec, path) => {
    const known = exports.get(name);
    if (known && target(known) === target(symbol)) return;
    const own = known ? pascal(spec.split("/").at(-1)) + pascal(name) : name;
    if (exports.has(own)) return;
    exports.set(own, symbol);
    origins.set(own, { spec, path });
  };
  for (const { spec, module } of modules) for (const item of checker.getExportsOfModule(module)) include(item.name, item, spec, [item.name]);
  for (const { spec, module } of modules) for (const item of checker.getExportsOfModule(module)) {
    const group = target(item);
    if (!(group.flags & ts.SymbolFlags.ValueModule) || group.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Class | ts.SymbolFlags.Variable)) continue;
    // A group called "components" lists the components, it is not a family of parts.
    const prefix = item.name.toLowerCase() === "components" ? "" : pascal(item.name);
    for (const member of checker.getExportsOfModule(group).filter(own => /^[A-Z]/.test(own.name))) {
      const name = member.name.startsWith(prefix) ? member.name : prefix + member.name;
      if (!exports.has(name)) include(name, member, spec, [item.name, member.name]);
    }
  }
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

  function describe(name, locate) {
    const symbol = exports.get(name);
    if (!symbol || !/^[A-Z]/.test(name)) return null;
    const type = checker.getTypeOfSymbol(target(symbol));
    const matches = adapters.map(adapter => ({ adapter, model: adapter.match(name, type) })).filter(item => item.model);
    if (!matches.length) return null;
    if (matches.length > 1) throw Object.assign(new Error(`Multiple component contracts match '${name}'.`), { code: "ambiguous-component" });
    const [{ adapter, model: { props: own, defaults, isPolymorphic, slots = [] } }] = matches;
    const parameters = [];
    // Blazor finds parameters without looking at the letter case.
    const used = new Set(["AdditionalAttributes", "ScriptScope", "ScriptType", "ScriptServices", "WriteProps", "Set", "SetText", "SetStyle", "SetEvent", "SetReference", "ReadFlag", "ReadNumber", "ReadText", "ReadValue", "Js", "Dispose", "Equals", "GetType", "ToString", "GetHashCode", name].map(item => item.toLowerCase()));
    function add(property, kind, { isNumeric = false, isRequired = false, label = property, suffix = "Value", source = property } = {}) {
      let parameter = property === "children" && kind === "content" ? "ChildContent" : pascal(label);
      while (used.has(parameter.toLowerCase())) parameter += suffix;
      used.add(parameter.toLowerCase());
      parameters.push({ name: parameter, source, kind, isNumeric, isRequired });
    }

    for (const property of own ? checker.getPropertiesOfType(own) : []) {
      const declarations = property.declarations ?? [];
      if (adapter.reserved?.includes(property.name) || !/^(?:onUpdate:)?[a-zA-Z][\w-]*$/.test(property.name)) continue;
      // Names that types combine can be thousands; they reach the script as free attributes.
      if (!declarations.length && property.name.includes("-")) continue;
      if (declarations.length && declarations.every(adapter.isForeign ?? isForeign) && property.name !== "children") continue;
      const value = checker.getTypeOfSymbol(property);
      const isOpenContent = property.name === "children" && adapter.isContent && has(value, ts.TypeFlags.Any | ts.TypeFlags.Unknown);
      const kind = isOpenContent ? "content" : adapter.hasStyle && property.name === "style" ? "style" : (/^on[A-Z]/.test(property.name) && eventKind(value, adapter)) || kindOf(value, adapter);
      const isNumeric = kind === "text-number" || kind === "text-value" && parts(value).some(item => has(item, ts.TypeFlags.NumberLike));
      add(property.name, kind === "text-number" ? "text" : kind, { isNumeric, label: adapter.rename?.(property.name), isRequired: !(property.flags & ts.SymbolFlags.Optional) && !defaults?.getProperty(property.name) });
      if (kind === "event" && parts(value).every(item => item.getCallSignatures().every(own => !own.getParameters().length))) parameters.at(-1).isBare = true;
      if (locate && declarations.length === 1) parameters.at(-1).span = locate(declarations[0]);
    }
    if (isPolymorphic) add("component", "text");
    if (isPolymorphic && !used.has("childcontent")) add("children", "content");
    if (adapter.hasReference) add("elementRef", "reference", { source: "ref", suffix: "Capture" });
    for (const slot of slots) add(slot === "default" ? "children" : slot, "content", slot === "default" ? {} : { suffix: "Content", source: "#" + slot });
    for (const item of parameters.filter(own => own.source.startsWith("onUpdate:"))) {
      const bound = parameters.find(own => own.source === item.source.slice(9));
      if (bound) Object.assign(item, { kind: "value-event", binds: bound.kind });
    }
    const declaration = target(symbol).valueDeclaration;
    return { name, parameters, ...(locate && declaration ? { span: locate(declaration) } : {}), ...(adapter.mount ? { mount: adapter.mount } : {}) };
  }

  const bindings = [...new Set(adapters.flatMap(adapter => adapter.bindings ?? []))];
  return { exports: [...exports.keys()].filter(name => target(exports.get(name)).flags & ts.SymbolFlags.Value).sort(), describe, bindings, origin: name => origins.get(name) };
}
