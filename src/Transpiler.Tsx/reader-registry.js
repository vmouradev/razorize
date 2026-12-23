import { basename } from "node:path";

export function createRegistry(readers) {
  const extensions = new Map();
  const names = new Map();
  for (const spec of readers) {
    const { name, version, schema, priority = 0, capabilities, dependencies, evidence } = spec;
    if (schema !== 1) throw new Error("incompatible-reader-schema");
    if (typeof name !== "string" || !/^[a-z][a-z0-9-]*$/.test(name) || names.has(name) ||
        !/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(priority) ||
        !Array.isArray(capabilities) || !capabilities.length || !Array.isArray(dependencies) ||
        !Array.isArray(evidence) || !evidence.length ||
        [...capabilities, ...dependencies].some(value => typeof value !== "string" || !value)) {
      throw new Error("invalid-reader");
    }
    const descriptor = Object.freeze({
      name, version, schema, priority, capabilities: Object.freeze([...capabilities]),
      dependencies: Object.freeze([...dependencies]), evidence: Object.freeze([...evidence])
    });
    names.set(name, descriptor);
    for (const suffix of evidence) {
      if (typeof suffix !== "string" || !/^(?:\.[a-z0-9]+)+$/.test(suffix)) throw new Error("invalid-reader-evidence");
      const candidates = extensions.get(suffix) ?? [];
      if (candidates.some(other => other.priority === priority)) throw new Error("ambiguous-reader");
      candidates.push(descriptor);
      extensions.set(suffix, candidates.sort((a, b) => b.priority - a.priority));
    }
  }
  return Object.freeze({
    select(file) {
      const [, ...parts] = basename(file).toLowerCase().split(".");
      const suffix = parts.map((_, index) => "." + parts.slice(index).join(".")).find(item => extensions.has(item));
      return extensions.get(suffix)?.[0];
    },
    has: name => names.has(name),
    supports: (name, capability) => names.get(name)?.capabilities.includes(capability) ?? false,
    manifest(modules) {
      const used = new Set(modules.map(item => item.reader));
      return [...names.values()].filter(reader => used.has(reader.name));
    }
  });
}

function define(name, dependencies, ...capabilities) {
  return { name, version: "1.0.0", schema: 1, evidence: [name === "angular" ? ".component.ts" : "." + name], capabilities, dependencies };
}

export const readers = createRegistry([
  define("tsx", ["typescript"], "components", "slots", "events", "motion"),
  define("jsx", ["typescript"], "components", "slots", "events", "motion"),
  define("vue", ["@vue/compiler-sfc", "typescript"], "components", "slots", "events", "styles"),
  define("html", ["parse5"], "markup", "events"),
  define("svelte", ["svelte", "typescript"], "components", "events"),
  define("angular", ["@angular/compiler", "typescript"], "components", "slots", "events")
]);

export const isComponentReader = name => readers.supports(name, "components");
