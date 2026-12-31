export const MAPPING_SCHEMA_VERSION = 1;

export const CSHARP_KEYWORDS = new Set((
  "abstract as base bool break byte case catch char checked class const continue decimal default " +
  "delegate do double else enum event explicit extern false finally fixed float for foreach goto if " +
  "implicit in int interface internal is lock long namespace new null object operator out override " +
  "params private protected public readonly ref return sbyte sealed short sizeof stackalloc static " +
  "string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual " +
  "void volatile while file global"
).split(" "));

const RAZOR_RESERVED = new Set([
  "BuildRenderTree", "SetParametersAsync", "OnInitialized", "OnInitializedAsync",
  "OnParametersSet", "OnParametersSetAsync", "OnAfterRender", "OnAfterRenderAsync",
  "ShouldRender", "StateHasChanged", "InvokeAsync", "DispatchExceptionAsync",
  "RendererInfo", "AssignedRenderMode", "Assets", "Equals", "GetHashCode",
  "GetType", "ToString", "MemberwiseClone", "Finalize", "ReferenceEquals",
  "Con", "Prn", "Aux", "Nul", "Microsoft", "System", "ChildContent"
].map(item => item.toLowerCase()));

const PACKAGE_RESERVED = new Set([
  "AdditionalAttributes", "ScriptScope", "ScriptType", "ScriptServices", "WriteProps",
  "Set", "SetText", "SetStyle", "SetEvent", "SetReference", "ReadFlag", "ReadNumber",
  "ReadText", "ReadValue", "Js", "Dispose", "Equals", "GetType", "ToString", "GetHashCode"
].map(item => item.toLowerCase()));

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const compareAscii = (left, right) => left < right ? -1 : left > right ? 1 : 0;

export function isValidLibraryName(name) {
  return /^(?!(?:System|Microsoft)(?:\.|$))[A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)*$/.test(name ?? "");
}

export function isValidNamespace(value) {
  if (typeof value !== "string" || !value.length) return false;
  return value.split(".").every(part =>
    part.length > 0 && !CSHARP_KEYWORDS.has(part) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(part));
}

export function isValidScope(scope) {
  return /^[a-z][a-z0-9-]*$/.test(scope ?? "");
}

export function scopeFromName(name) {
  if (!isValidLibraryName(name)) {
    throw Object.assign(new Error("The name must use PascalCase parts separated by dots."), { code: "invalid-name" });
  }
  return name.replace(/([a-z0-9])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$2-").replaceAll(".", "-").toLowerCase();
}

export function tokenOverrideName(tokenName, scope) {
  if (!isValidScope(scope)) {
    throw Object.assign(new Error("Scope must start with a letter and use lowercase letters, digits or hyphens."), { code: "option" });
  }
  if (typeof tokenName !== "string" || !/^--[\w-]+$/.test(tokenName)) {
    throw Object.assign(new Error(`'${tokenName}' is not a valid CSS custom property.`), { code: "invalid-input" });
  }
  return `--${scope}-${tokenName.slice(2)}`;
}

export function tokenSourceName(overrideName, scope) {
  if (!isValidScope(scope) || typeof overrideName !== "string") return null;
  const prefix = `--${scope}-`;
  if (!overrideName.startsWith(prefix) || overrideName.length <= prefix.length) return null;
  return `--${overrideName.slice(prefix.length)}`;
}

export function toPascalIdentifier(name) {
  let result = "";
  let capitalize = true;
  for (const ch of String(name ?? "")) {
    if (!/[A-Za-z0-9]/.test(ch)) {
      capitalize = true;
      continue;
    }
    result += capitalize ? ch.toUpperCase() : ch;
    capitalize = false;
  }
  if (!result.length || /^[0-9]/.test(result)) result = "Ui" + result;
  if (/^(?:Com|Lpt)[1-9]$/i.test(result)) result = "Ui" + result;
  return result;
}

export function mapParameterNames(parameters, { owner = null, mode = "razor" } = {}) {
  if (!["razor", "package"].includes(mode)) {
    throw Object.assign(new Error(`Unsupported mapping mode '${mode}'.`), { code: "invalid-input" });
  }
  const items = parameters.map(item => typeof item === "string"
    ? { name: item, kind: "text", isRequired: false }
    : { name: item.name, kind: item.kind ?? "text", isRequired: Boolean(item.isRequired), defaultValue: item.defaultValue ?? null });

  const used = new Set(mode === "package" ? PACKAGE_RESERVED : RAZOR_RESERVED);
  if (owner) used.add(owner.toLowerCase());
  const sourceToTarget = {};
  const targetToSource = {};
  const entries = [];

  if (mode === "razor") {
    const ordered = [...items].sort((a, b) => compareAscii(a.name, b.name));
    for (const item of ordered) {
      const stem = toPascalIdentifier(item.name);
      let candidate = stem;
      for (let suffix = 2; used.has(candidate.toLowerCase()); suffix++) candidate = stem + suffix;
      used.add(candidate.toLowerCase());
      sourceToTarget[item.name] = candidate;
    }
    for (const flag of items.filter(item => item.kind === "flag")) {
      const callback = "on" + flag.name[0].toUpperCase() + flag.name.slice(1) + "Changed";
      const target = sourceToTarget[flag.name] + "Changed";
      if (items.some(item => item.kind === "flag-event" && item.name === callback) && !used.has(target.toLowerCase())) {
        used.add(target.toLowerCase());
        sourceToTarget[callback] = target;
      }
    }
    for (const item of ordered) {
      const target = sourceToTarget[item.name];
      targetToSource[target] = item.name;
      entries.push({
        source: item.name,
        target,
        kind: item.kind,
        isRequired: item.isRequired,
        objectTarget: null,
        binds: null
      });
    }
    return { sourceToTarget, targetToSource, entries };
  }

  for (const item of items) {
    const isRef = item.name === "ref" && item.kind === "reference";
    const isUpdate = item.name.startsWith("onUpdate:");
    const label = isRef ? "elementRef" : isUpdate ? `${item.name.slice(9)}-changed` : item.name;
    const suffix = isRef ? "Capture" : "Value";
    let candidate = item.name === "children" && item.kind === "content" ? "ChildContent" : toPascalIdentifier(label);
    while (used.has(candidate.toLowerCase())) candidate += suffix;
    used.add(candidate.toLowerCase());
    sourceToTarget[item.name] = candidate;
    targetToSource[candidate] = item.name;
    entries.push({
      source: item.name,
      target: candidate,
      kind: item.kind,
      isRequired: item.isRequired,
      objectTarget: null,
      binds: null
    });
  }

  const takenCaseSensitive = new Set(entries.map(item => item.target));
  for (const entry of entries) {
    if (["text-value", "style"].includes(entry.kind)) {
      let objectTarget = entry.target + "Object";
      while (takenCaseSensitive.has(objectTarget)) objectTarget += "Value";
      takenCaseSensitive.add(objectTarget);
      entry.objectTarget = objectTarget;
    }
    if (entry.source.startsWith("onUpdate:")) {
      const bound = entries.find(other => other.source === entry.source.slice(9));
      if (bound) {
        entry.kind = "value-event";
        entry.binds = bound.kind;
      }
    }
  }
  return { sourceToTarget, targetToSource, entries };
}

export function generatedLocations(component, file, text, entries) {
  let line = 1, start = 0, next = text.indexOf("\n");
  return entries.map(({ kind, parameter, original, offset }) => {
    while (next !== -1 && next < offset) {
      line++;
      start = next + 1;
      next = text.indexOf("\n", start);
    }
    return { component, kind, parameter, original, generated: { file, line, column: offset - start + 1 } };
  });
}

export function buildMapping(conversion, { lock = null, tokens = [], locations = [] } = {}) {
  const lib = conversion?.library ?? {};
  const contractComponents = lock?.contract?.components ?? {};
  const contractTokens = lock?.contract?.tokens ?? {};
  const components = (conversion?.exports ?? []).map(entry => {
    const componentName = entry.component ?? null;
    const contractParams = new Map((componentName ? contractComponents[componentName] ?? [] : []).map(item => [item.name, item]));
    const parameters = Object.entries(entry.parameters ?? {}).map(([source, target]) => {
      const meta = contractParams.get(target);
      return {
        source,
        target,
        kind: meta?.kind ?? null,
        isRequired: Boolean(meta?.isRequired),
        defaultValue: meta?.default ?? null
      };
    }).sort((a, b) => compareAscii(a.source, b.source));
    return {
      exportName: entry.export,
      component: componentName,
      qualifiedName: componentName && lib.namespace ? `${lib.namespace}.${componentName}` : componentName,
      file: entry.file ?? null,
      status: entry.conversion ?? "blocked",
      parameters,
      dependencies: [...(entry.dependencies ?? [])].sort(compareAscii)
    };
  }).sort((a, b) => compareAscii(a.exportName, b.exportName));

  const tokenMap = new Map();
  for (const [source, data] of Object.entries(contractTokens)) {
    tokenMap.set(source, { source, override: data.override, values: data.values ?? [] });
  }
  for (const item of tokens) {
    tokenMap.set(item.name, { source: item.name, override: item.override, values: item.values ?? [] });
  }
  const normalizedTokens = [...tokenMap.values()].sort((a, b) => compareAscii(a.source, b.source));

  const byComponent = Object.fromEntries(
    components.filter(item => item.component && item.file).map(item => [item.component, item.file])
  );
  const sources = [...new Set((lock?.source?.modules ?? []).map(item => item.path))].sort(compareAscii);

  return {
    schemaVersion: MAPPING_SCHEMA_VERSION,
    library: {
      name: lib.name ?? null,
      namespace: lib.namespace ?? null,
      scope: lib.scope ?? null,
      source: lib.source ?? null,
      version: lib.version ?? null
    },
    components,
    tokens: normalizedTokens,
    locations,
    files: { byComponent, sources }
  };
}

export function lookupBySource(mapping, exportName, propName = null) {
  const component = (mapping?.components ?? []).find(item => item.exportName === exportName) ?? null;
  if (!component) return null;
  if (propName === null) return { component, parameter: null };
  const parameter = component.parameters.find(item => item.source === propName) ?? null;
  return { component, parameter };
}

export function lookupByTarget(mapping, componentName, parameterName = null) {
  const component = (mapping?.components ?? []).find(item => item.component === componentName) ?? null;
  if (!component) return null;
  if (parameterName === null) return { component, parameter: null };
  const wanted = parameterName.toLowerCase();
  const parameter = component.parameters.find(item => item.target.toLowerCase() === wanted) ?? null;
  return { component, parameter };
}

export function lookupToken(mapping, name) {
  return (mapping?.tokens ?? []).find(item => item.source === name || item.override === name) ?? null;
}

export function diffMappings(before, after) {
  const beforeComponents = new Map((before?.components ?? []).filter(item => item.component).map(item => [item.component, item]));
  const afterComponents = new Map((after?.components ?? []).filter(item => item.component).map(item => [item.component, item]));

  const addedComponents = [...afterComponents.keys()].filter(name => !beforeComponents.has(name)).sort(compareAscii);
  const removedComponents = [...beforeComponents.keys()].filter(name => !afterComponents.has(name)).sort(compareAscii);
  const sharedComponents = [...afterComponents.keys()].filter(name => beforeComponents.has(name)).sort(compareAscii);

  const parameters = [];
  for (const name of sharedComponents) {
    const oldParams = new Map(beforeComponents.get(name).parameters.map(item => [item.target, item]));
    const newParams = new Map(afterComponents.get(name).parameters.map(item => [item.target, item]));
    const added = [...newParams.keys()].filter(key => !oldParams.has(key)).sort(compareAscii);
    const changed = [...newParams.keys()].filter(key => oldParams.has(key) && !same(oldParams.get(key), newParams.get(key))).sort(compareAscii);
    const removed = [...oldParams.keys()].filter(key => !newParams.has(key)).sort(compareAscii);
    for (const key of added) {
      const next = newParams.get(key);
      parameters.push({ component: name, parameter: key, change: "added", isBreaking: Boolean(next.isRequired), after: next });
    }
    for (const key of changed) {
      const prev = oldParams.get(key);
      const next = newParams.get(key);
      const isBreaking = (next.isRequired && !prev.isRequired) || prev.kind !== next.kind || prev.source !== next.source;
      parameters.push({ component: name, parameter: key, change: "changed", isBreaking, before: prev, after: next });
    }
    for (const key of removed) {
      parameters.push({ component: name, parameter: key, change: "removed", isBreaking: true, before: oldParams.get(key) });
    }
  }

  const beforeTokens = new Map((before?.tokens ?? []).map(item => [item.source, item]));
  const afterTokens = new Map((after?.tokens ?? []).map(item => [item.source, item]));
  const tokens = [];
  for (const source of [...afterTokens.keys()].filter(key => !beforeTokens.has(key)).sort(compareAscii)) {
    tokens.push({ source, change: "added", isBreaking: false, after: afterTokens.get(source) });
  }
  for (const source of [...afterTokens.keys()].filter(key => beforeTokens.has(key) && !same(beforeTokens.get(key), afterTokens.get(key))).sort(compareAscii)) {
    const prev = beforeTokens.get(source);
    const next = afterTokens.get(source);
    tokens.push({ source, change: "changed", isBreaking: prev.override !== next.override, before: prev, after: next });
  }
  for (const source of [...beforeTokens.keys()].filter(key => !afterTokens.has(key)).sort(compareAscii)) {
    tokens.push({ source, change: "removed", isBreaking: true, before: beforeTokens.get(source) });
  }

  const hasBreakingChanges = removedComponents.length > 0
    || parameters.some(item => item.isBreaking)
    || tokens.some(item => item.isBreaking);

  return {
    schemaVersion: MAPPING_SCHEMA_VERSION,
    hasBreakingChanges,
    components: { added: addedComponents, removed: removedComponents },
    parameters,
    tokens
  };
}

const escapeCell = value => String(value ?? "").replaceAll("|", "\\|").replace(/\r?\n/g, " ");

export function formatMappingMarkdown(mapping) {
  const title = mapping?.library?.name ? `Mapeamento ${mapping.library.name}` : "Mapeamento";
  const lines = [
    `# ${title}`,
    "",
    "| Export | Componente Blazor | Status | Parâmetros |",
    "| --- | --- | --- | --- |"
  ];
  for (const item of mapping?.components ?? []) {
    const params = item.parameters.map(param => `\`${param.source}\` → \`${param.target}\``).join(", ") || "—";
    lines.push(`| \`${escapeCell(item.exportName)}\` | ${item.component ? `\`${escapeCell(item.component)}\`` : "—"} | ${escapeCell(item.status)} | ${params} |`);
  }
  if (mapping?.tokens?.length) {
    lines.push("", "## Tokens CSS", "", "| Original | Override |", "| --- | --- |");
    for (const token of mapping.tokens) {
      lines.push(`| \`${escapeCell(token.source)}\` | \`${escapeCell(token.override)}\` |`);
    }
  }
  return lines.join("\n") + "\n";
}
