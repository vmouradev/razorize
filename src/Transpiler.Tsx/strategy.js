export const strategies = ["auto", "native", "hybrid", "runtime"];
// tests/catalogs/native.test.js proves the emitter only for React sources, which these readers handle.
const provenReaders = new Set(["tsx", "jsx"]);

export function readStrategy(value, { isPackage }) {
  if (value === undefined) return isPackage ? "runtime" : "native";
  if (strategies.includes(value)) return value;
  throw Object.assign(new Error(`Unknown strategy '${value}'. Use ${strategies.join(", ")}.`), { code: "option", line: 1, column: 1 });
}

// "native" and "hybrid" accept what the emitter accepts. "auto" also needs every construct to be proven equal to the original.
export function planStrategies(strategy, items) {
  return items.map(({ export: name, reader, native, runtime }) => {
    const isReaderProven = strategy !== "auto" || provenReaders.has(reader);
    const isNative = strategy !== "runtime" && native.isEmittable && (strategy !== "auto" || (native.isProven && isReaderProven));
    const isRuntime = !isNative && strategy !== "native" && runtime.isTranslatable;
    const reasons = isNative ? [] : [...(strategy === "runtime" ? [] : native.reasons), ...(isReaderProven ? [] : [{ code: "reader-not-proven", reason: `Native Razor has no proof of equivalence for the reader '${reader}'.` }]), ...(strategy === "native" || isRuntime ? [] : runtime.reasons)];
    return { export: name, strategy: isNative ? "native" : isRuntime ? "runtime" : null, reasons, verification: "not-run" };
  });
}
