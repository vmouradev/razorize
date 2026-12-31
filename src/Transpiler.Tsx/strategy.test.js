import assert from "node:assert/strict";
import test from "node:test";
import { planStrategies, readStrategy } from "./strategy.js";

const reason = code => ({ code, origin: "a.tsx", line: 1, column: 1 });
const item = ({ isEmittable = true, isProven = true, isTranslatable = true, reader = "tsx" } = {}) => ({
  export: "Card", reader,
  native: { isEmittable, isProven, reasons: isProven && isEmittable ? [] : [reason("list-not-proven")] },
  runtime: { isTranslatable, reasons: isTranslatable ? [] : [reason("unsupported-script")] }
});
const plan = (strategy, settings) => planStrategies(strategy, [item(settings)])[0];

test("without the option a folder stays native and a package stays in the runtime", () => {
  assert.equal(readStrategy(undefined, { isPackage: false }), "native");
  assert.equal(readStrategy(undefined, { isPackage: true }), "runtime");
  assert.equal(readStrategy("auto", { isPackage: true }), "auto");
  for (const value of ["Auto", "", "toString"]) assert.throws(() => readStrategy(value, { isPackage: false }), { code: "option" });
});

test("auto uses native only for proven constructs and explains the rest", () => {
  assert.deepEqual(plan("auto"), { export: "Card", strategy: "native", reasons: [], verification: "not-run" });
  const doubtful = plan("auto", { isProven: false });
  assert.equal(doubtful.strategy, "runtime");
  assert.deepEqual(doubtful.reasons, [reason("list-not-proven")]);
});

test("hybrid uses native whenever the emitter accepts the component", () => {
  assert.equal(plan("hybrid", { isProven: false }).strategy, "native");
  assert.equal(plan("hybrid", { isEmittable: false }).strategy, "runtime");
});

test("a forced strategy never falls back", () => {
  const native = plan("native", { isEmittable: false });
  assert.deepEqual([native.strategy, native.reasons], [null, [reason("list-not-proven")]]);
  const runtime = plan("runtime", { isTranslatable: false });
  assert.deepEqual([runtime.strategy, runtime.reasons], [null, [reason("unsupported-script")]]);
});

test("auto does not trade a proven doubt for a blocked component in silence", () => {
  const blocked = plan("auto", { isProven: false, isTranslatable: false });
  assert.equal(blocked.strategy, null);
  assert.deepEqual(blocked.reasons.map(({ code }) => code), ["list-not-proven", "unsupported-script"]);
});

test("auto keeps native for the React readers, the only ones with a browser proof", () => {
  assert.equal(plan("auto", { reader: "jsx" }).strategy, "native");
  for (const reader of ["vue", "svelte", "angular", "html", "react", undefined]) {
    const [{ strategy, reasons }] = planStrategies("auto", [{ ...item(), reader }]);
    assert.deepEqual([strategy, reasons.map(({ code }) => code)], ["runtime", ["reader-not-proven"]]);
  }
  assert.equal(plan("hybrid", { reader: "vue" }).strategy, "native");
  assert.equal(plan("native", { reader: "vue" }).strategy, "native");
});
