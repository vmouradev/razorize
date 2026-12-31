import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runtime = fileURLToPath(new URL("../Transpiler.Runtime/", import.meta.url));
const types = { text: "string?", style: "string?", "text-value": "string?", flag: "bool?", number: "double?", content: "RenderFragment?", value: "object?", reference: "Action<ElementReference>?", event: "EventCallback<EventArgs>",
  "flag-event": "EventCallback<bool>", "number-event": "EventCallback<double>", "text-event": "EventCallback<string?>", "value-event": "EventCallback<object?>" };
// A bound event has the type of its parameter, as @bind requires.
const eventType = ({ kind, binds }) => binds ? `EventCallback<${types[binds]}>` : types[kind];
const boundReader = kind => kind === "flag" ? "value => Js.Nullish(value) ? null : ReadFlag(value)" : kind === "number" ? "value => Js.Nullish(value) ? null : ReadNumber(value)" : kind.startsWith("text") ? "ReadText" : "ReadValue";
const readers = { "flag-event": "ReadFlag", "number-event": "ReadNumber", "text-event": "ReadText", "value-event": "ReadValue" };

function memberOf(parameters) {
  const declared = parameters.flatMap(item => [`    [Parameter] public ${eventType(item)} ${item.name} { get; set; }`,
    ...(item.objectName ? [`    [Parameter] public object? ${item.objectName} { get; set; }`] : [])]);
  const writes = parameters.flatMap(({ name: parameter, objectName, source, kind, isNumeric, binds }) => {
    const key = JSON.stringify(source);
    return [binds ? `SetEvent(props, ${key}, ${parameter}, ${boundReader(binds)});` : readers[kind] ? `SetEvent(props, ${key}, ${parameter}, ${readers[kind]});` : kind === "event" ? `SetEvent(props, ${key}, ${parameter});`
      : kind === "reference" ? `SetReference(props, ${parameter});` : kind === "style" ? `SetStyle(props, ${parameter});` : kind.startsWith("text") ? `SetText(props, ${key}, ${parameter}, ${Boolean(isNumeric)});` : `Set(props, ${key}, ${parameter});`,
    ...(objectName ? [`Set(props, ${key}, ${objectName});`] : [])];
  });
  return { declared, writes };
}

const signature = ({ name, objectName, source, kind, isNumeric, binds }) => JSON.stringify([name, objectName, source, kind, isNumeric, binds]);

// Libraries with style properties repeat hundreds of them in every component, which can exhaust the memory of the compiler.
export function sharedParameters(models) {
  const owners = new Map();
  for (const model of models) for (const key of model.parameters.map(signature)) owners.set(key, (owners.get(key) ?? new Set()).add(model.name));
  const groups = new Map();
  for (const names of owners.values()) if (names.size > 1) groups.set([...names].join(), { names, size: (groups.get([...names].join())?.size ?? 0) + 1 });
  const taken = new Set(models.flatMap(model => [model.name, ...model.parameters.flatMap(item => [item.name, item.objectName])]));
  const bases = new Map();
  for (const { names } of [...groups.values()].filter(item => item.size >= 100).sort((a, b) => b.names.size * b.size - a.names.size * a.size)) {
    if ([...names].some(item => bases.has(item))) continue;
    const keys = new Set([...owners].filter(([, own]) => own.size >= names.size && [...names].every(item => own.has(item))).map(([key]) => key));
    let name = "SharedParameters";
    for (let index = 2; taken.has(name); index++) name = "SharedParameters" + index;
    taken.add(name);
    const base = { name, keys, parameters: models.find(item => names.has(item.name)).parameters.filter(item => keys.has(signature(item))) };
    for (const item of names) bases.set(item, base);
  }
  return bases;
}

export function packageLocations(files, library, converted, bases) {
  const indexed = new Map();
  function declarations(name) {
    if (indexed.has(name)) return indexed.get(name);
    const file = library + "Components/" + name + ".cs";
    const positions = new Map();
    for (const [index, line] of files.get(file).toString("utf8").split("\n").entries()) {
      const match = /^(?:public sealed class |    \[Parameter\] public \S+ )(\w+)\s/.exec(line);
      if (match) positions.set(match[1], { file, line: index + 1, column: match[0].length - match[1].length });
    }
    indexed.set(name, positions);
    return positions;
  }

  const locations = [];
  for (const { model } of converted) {
    const component = model.name;
    const base = bases.get(component);
    const own = declarations(component);
    if (model.span && own.has(component)) {
      locations.push({ component, kind: "component", parameter: null, original: model.span, generated: own.get(component) });
    }
    for (const parameter of model.parameters) {
      if (!parameter.span) continue;
      const owner = base?.keys.has(signature(parameter)) ? declarations(base.name) : own;
      const generated = owner.get(parameter.name);
      if (generated) locations.push({ component, kind: "parameter", parameter: parameter.name, original: parameter.span, generated });
    }
  }
  return locations;
}

export function component(namespace, { name, parameters }, { script, defaults = [], base }) {
  const { declared, writes } = memberOf(base ? parameters.filter(item => !base.keys.has(signature(item))) : parameters);
  return `#nullable enable
using Microsoft.AspNetCore.Components;
using ${namespace}.Runtime;

namespace ${namespace}.Components;

public ${script ? "sealed" : "abstract"} class ${name} : ${base?.name ?? "JsComponent"}
{
${declared.join("\n")}
${script ? `
    protected override object? ScriptType => ${script};
` : ""}
    protected override void WriteProps(JsObject props)
    {
${[...(base ? ["base.WriteProps(props);"] : []), ...writes, ...defaults.map(({ source, value }) => `if (props.Read(${JSON.stringify(source)}) is JsUndefined) { _ = props.P(${JSON.stringify(source)}, ${value}); }`)].map(item => "        " + item).join("\n")}
    }
}
`;
}

export function withObjects(item) {
  const used = new Set(item.parameters.map(({ name }) => name));
  return { ...item, parameters: item.parameters.map(parameter => {
    if (!["text-value", "style"].includes(parameter.kind)) return parameter;
    let objectName = parameter.name + "Object";
    while (used.has(objectName)) objectName += "Value";
    used.add(objectName);
    return { ...parameter, objectName };
  }) };
}

// The names of the components that read or change the elements they receive. Razor components reach them as closed content.
export function inspectorsOf(items) {
  return items.filter(({ reached }) => reached.some(({ module, name }) => {
    const code = module.source.text;
    const names = ["Children", "cloneElement", "isValidElement", ...[...code.matchAll(/\b(?:Children|cloneElement|isValidElement)\s+as\s+([\w$]+)/g)].map(item => item[1])];
    const text = module.declarations.get(name)?.node?.getText(module.source) ?? code;
    return names.some(item => new RegExp(`(?<![\\w$])${item.replaceAll("$", "\\$")}(?![\\w$])`).test(text)) || /\bchild(?:ren)?(?:\[\d+\])?\??\.(?:props|type)\b/.test(text);
  })).map(({ name }) => name);
}
export const inspectedReason = names => ({ code: "content-inspected", reason: `A native component would be closed content for ${names.map(item => `'${item}'`).join(", ")}, which reads the elements it receives.` });

// The scripts and the runtime that every component of the library shares.
export function writeRuntime(write, { name, scope, library, code }) {
  write(`${library}Scripts/Library.cs`, code.replace("using Transpiler.Runtime;", `using ${name}.Runtime;`).replace("public sealed class Library", "internal sealed class Library"));
  for (const file of readdirSync(runtime).filter(item => item.endsWith(".cs"))) write(`${library}Runtime/${file}`, readFileSync(join(runtime, file), "utf8").replaceAll("_content/Transpiler.Runtime/", `_content/${scope}/`).replaceAll("Transpiler.Runtime", name + ".Runtime"));
  write(`${library}wwwroot/script-bridge.js`, readFileSync(join(runtime, "wwwroot/script-bridge.js"), "utf8"));
}

export const runtimeProject = text => text.replace("  </PropertyGroup>", "    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>\n    <RunAnalyzers>false</RunAnalyzers>\n    <NoWarn>$(NoWarn);CS0108;CS0162;CS0164;CS0168;CS0219;CS1717;CS1998;BL0006</NoWarn>\n  </PropertyGroup>");
