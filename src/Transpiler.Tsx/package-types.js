import ts from "typescript";

const pascal = name => name.replace(/(?:^|[^a-zA-Z0-9]+)([a-zA-Z0-9])/g, (_, letter) => letter.toUpperCase());
const isForeign = declaration => /[\\/]node_modules[\\/]@types[\\/]|[\\/]typescript[\\/]lib[\\/]/.test(declaration.getSourceFile().fileName);

export function readPackageTypes(file) {
  const program = ts.createProgram([file], { noEmit: true, strict: true, skipLibCheck: true, types: [], jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const module = source && checker.getSymbolAtLocation(source);
  if (!module) throw Object.assign(new Error("The type declarations of the package cannot be read."), { code: "missing-types" });
  if (!program.getSourceFiles().some(item => /[\\/]@types[\\/]react[\\/]index\.d\.ts$/.test(item.fileName))) {
    throw Object.assign(new Error("Install '@types/react' next to the package to read its component types."), { code: "missing-types" });
  }
  const exports = new Map(checker.getExportsOfModule(module).map(item => [item.name, item]));
  const target = symbol => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const has = (type, flags) => (type.flags & flags) !== 0;
  const concrete = type => has(type, ts.TypeFlags.TypeParameter) ? checker.getDefaultFromTypeParameter(type) ?? checker.getBaseConstraintOfType(type) ?? type : type;
  const members = type => { const own = concrete(type); return own.isUnion() ? own.types.flatMap(members) : [own]; };
  const parts = type => members(type).filter(item => !has(item, ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void));
  const isText = type => has(type, ts.TypeFlags.StringLike) || type.isIntersection() && type.types.some(isText);
  const isReact = (type, name) => [type.aliasSymbol, type.symbol].some(item => name.test(item?.name ?? "") && item.declarations?.some(isForeign));

  function kindOf(type) {
    const items = parts(type);
    if (isReact(type, /^(?:ReactNode|ReactElement|Element)$/) || items.some(item => isReact(item, /^(?:ReactElement|ReactPortal|Element)$/))) return "content";
    if (!items.length) return "value";
    if (items.every(item => has(item, ts.TypeFlags.BooleanLike))) return "flag";
    if (items.every(item => has(item, ts.TypeFlags.NumberLike))) return "number";
    if (items.every(isText)) return "text";
    if (items.every(item => isText(item) || has(item, ts.TypeFlags.NumberLike))) return "text-number";
    return items.some(isText) ? "text-value" : "value";
  }

  function eventKind(type) {
    const signatures = parts(type).flatMap(item => item.getCallSignatures());
    if (!signatures.length) return null;
    const [parameter] = signatures[0].getParameters();
    if (!parameter) return "event";
    const argument = checker.getTypeOfSymbol(parameter);
    if (parts(argument).some(item => /Event$/.test(item.symbol?.name ?? ""))) return "event";
    return { flag: "flag-event", number: "number-event", text: "text-event" }[kindOf(argument)] ?? "value-event";
  }

  const instanceOf = type => type.getConstructSignatures().map(item => item.getReturnType()).find(item => item.getProperty("render") && item.getProperty("setState"));

  function propertiesOf(name, type) {
    const alias = exports.get(name + "Props");
    if (alias) return checker.getDeclaredTypeOfSymbol(target(alias));
    const own = instanceOf(type)?.getProperty("props");
    if (own) return checker.getTypeOfSymbol(own);
    const [parameter] = (type.getCallSignatures().at(-1) ?? type.getConstructSignatures().at(-1)).getParameters();
    return parameter && checker.getTypeOfSymbol(parameter);
  }

  function describe(name) {
    const symbol = exports.get(name);
    if (!symbol || !/^[A-Z]/.test(name)) return null;
    const type = checker.getTypeOfSymbol(target(symbol));
    const signatures = type.getCallSignatures();
    const isClass = !signatures.length && instanceOf(type) !== undefined;
    const defaults = type.getProperty("defaultProps") && checker.getTypeOfSymbol(type.getProperty("defaultProps"));
    if (!signatures.length && !isClass || type.getProperty("Provider")) return null;
    if (!isClass && !signatures.some(item => kindOf(item.getReturnType()) === "content" || isReact(item.getReturnType(), /^Promise$/))) return null;
    const isPolymorphic = signatures.some(item => {
      const [parameter] = item.getParameters();
      return parameter && parts(checker.getTypeOfSymbol(parameter)).some(value => value.getProperty("component"));
    });
    const parameters = [];
    const used = new Set(["AdditionalAttributes", "ScriptScope", name]);
    function add(property, kind, { isNumeric = false, isRequired = false } = {}) {
      let parameter = property === "children" && kind === "content" ? "ChildContent" : pascal(property);
      while (used.has(parameter)) parameter += "Value";
      used.add(parameter);
      parameters.push({ name: parameter, source: property, kind, isNumeric, isRequired });
    }

    const own = propertiesOf(name, type);
    for (const property of own ? checker.getPropertiesOfType(own) : []) {
      const declarations = property.declarations ?? [];
      if (property.name === "ref" || property.name === "key" || property.name === "component" || !/^[a-zA-Z][\w-]*$/.test(property.name)) continue;
      if (declarations.length && declarations.every(isForeign) && property.name !== "children") continue;
      const value = checker.getTypeOfSymbol(property);
      const kind = property.name === "style" ? "style" : property.name === "children" && kindOf(value) === "content" ? "content" : (/^on[A-Z]/.test(property.name) && eventKind(value)) || kindOf(value);
      const isNumeric = kind === "text-number" || kind === "text-value" && parts(value).some(item => has(item, ts.TypeFlags.NumberLike));
      add(property.name, kind === "text-number" ? "text" : kind, { isNumeric, isRequired: !(property.flags & ts.SymbolFlags.Optional) && !defaults?.getProperty(property.name) });
    }
    if (isPolymorphic) add("component", "text");
    if (isPolymorphic && !used.has("ChildContent")) add("children", "content");
    return { name, parameters };
  }

  return { exports: [...exports.keys()].filter(name => target(exports.get(name)).flags & ts.SymbolFlags.Value).sort(), describe };
}
