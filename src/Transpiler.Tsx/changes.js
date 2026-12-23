const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = values => [...values].sort();

function edits(before, after) {
  let start = 0;
  let end = 0;
  while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const [a, b] = [before, after].map(lines => lines.slice(start, lines.length - end));
  const middle = [];
  // shortcut: very large rewrites are shown as one block, use a linear-space diff if they become common.
  if (a.length * b.length > 4e6) middle.push(...a.map(text => ["-", text]), ...b.map(text => ["+", text]));
  else {
    const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
    for (let i = 0, j = 0; i < a.length || j < b.length;) {
      if (i < a.length && j < b.length && a[i] === b[j]) middle.push([" ", a[i++], j++]);
      else if (j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1])) middle.push(["-", a[i++]]);
      else middle.push(["+", b[j++]]);
    }
  }
  const equal = lines => lines.map(text => [" ", text]);
  return [...equal(before.slice(0, start)), ...middle, ...equal(end ? before.slice(-end) : [])];
}

export function diff(before, after) {
  if (before.includes(0) || after.includes(0)) return null;
  const lines = edits(...[before, after].map(bytes => bytes.toString("utf8").replaceAll("\r\n", "\n").split("\n")));
  const isNear = lines.map((_, i) => lines.slice(Math.max(0, i - 3), i + 4).some(([mark]) => mark !== " "));
  const output = [];
  let [oldLine, newLine] = [1, 1];
  for (const [i, [mark, text]] of lines.entries()) {
    if (isNear[i]) {
      if (!isNear[i - 1]) output.push(`@@ -${oldLine} +${newLine} @@`);
      output.push(mark + text);
    }
    if (mark !== "+") oldLine++;
    if (mark !== "-") newLine++;
  }
  return output.join("\n");
}

export function contractOf(components, tokens) {
  return {
    components: Object.fromEntries(components.map(({ name, model, parameterMap, hasContent }) => [name, [
      ...model.parameters.map(({ name: source, kind, isRequired, defaultValue }) =>
        ({ name: parameterMap[source] ?? source, kind, isRequired, default: defaultValue.kind === "absent" ? null : defaultValue })),
      ...(hasContent ? [{ name: "ChildContent", kind: "content", isRequired: false, default: null }] : [])
    ]]).sort(([a], [b]) => a < b ? -1 : 1)),
    tokens: Object.fromEntries(tokens.map(({ name, override, values }) => [name, { override, values }]))
  };
}

function compare(before, after) {
  return {
    added: sorted(after.keys()).filter(key => !before.has(key)),
    changed: sorted(after.keys()).filter(key => before.has(key) && !same(before.get(key), after.get(key))),
    removed: sorted(before.keys()).filter(key => !after.has(key))
  };
}

const entries = value => new Map(Object.entries(value ?? {}));

function compareApi(before, after) {
  const components = compare(before, after);
  const changes = [
    ...components.added.map(component => ({ component, change: "added", isBreaking: false })),
    ...components.removed.map(component => ({ component, change: "removed", isBreaking: true }))
  ];
  for (const component of components.changed) {
    const [old, current] = [before, after].map(map => new Map(map.get(component).map(({ name, ...item }) => [name, item])));
    const parameters = compare(old, current);
    for (const change of ["added", "changed", "removed"]) for (const parameter of parameters[change]) {
      const [a, b] = [old.get(parameter), current.get(parameter)];
      changes.push({ component, parameter, change, isBreaking: change === "removed" || (b.isRequired && !a?.isRequired) || Boolean(a && a.kind !== b.kind),
        ...(a ? { before: a } : {}), ...(b ? { after: b } : {}) });
    }
  }
  return changes;
}

export function describeChanges(previous, current, exportSources, globalSources) {
  const modulesOf = lock => new Map((lock?.source?.modules ?? []).map(({ path, sha256 }) => [path, sha256]));
  const modules = compare(modulesOf(previous), modulesOf(current));
  const touched = new Set(Object.values(modules).flat());
  const isRulesChanged = Boolean(previous) && (previous.rules !== current.rules || !same(previous.tools, current.tools));
  const isGlobal = !previous || isRulesChanged || [...touched].some(path => globalSources.has(path));
  const [before, after] = [previous?.contract, current.contract];
  const tokens = compare(entries(before?.tokens), entries(after.tokens));
  return {
    isFirst: !previous, isRulesChanged, modules,
    affected: sorted(exportSources.keys()).filter(name => isGlobal || [...exportSources.get(name)].some(path => touched.has(path))),
    api: before ? compareApi(entries(before.components), entries(after.components)) : null,
    tokens: before ? Object.entries(tokens).flatMap(([change, names]) => names.map(name =>
      ({ name, change, ...(before.tokens[name] ? { before: before.tokens[name] } : {}), ...(after.tokens[name] ? { after: after.tokens[name] } : {}) }))) : null
  };
}
