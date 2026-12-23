import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest } from "./promotion.js";
import { readPlan } from "./verify-plan.js";
import { verifyLibrary } from "./verify.js";

const valid = {
  schemaVersion: 1, reference: "reference", viewports: [{ width: 390, height: 844 }],
  items: [{ name: "Card", cases: [{ name: "open", steps: [{ name: "press", press: "Enter" }] }] }]
};

function folder(t, plan = valid) {
  const root = mkdtempSync(join(tmpdir(), "ui-plan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "reference"));
  writeFileSync(join(root, "reference/index.html"), "<!doctype html>");
  writeFileSync(join(root, "plan.json"), typeof plan === "string" ? plan : JSON.stringify(plan));
  return root;
}

test("a plan expands every viewport, theme and motion preference", t => {
  const { scenarios, items } = readPlan(join(folder(t, { ...valid, themes: { light: {}, dark: { colorScheme: "dark" } } }), "plan.json"));
  assert.deepEqual(scenarios.map(item => item.id),
    ["390-light-no-preference", "390-light-reduce", "390-dark-no-preference", "390-dark-reduce"]);
  assert.deepEqual(items[0].cases[0].steps, [{ name: "press", action: "press", value: "Enter", times: 1, instance: 0 }]);
});

test("an invalid plan is refused with the position of the problem", t => {
  const step = value => ({ ...valid, items: [{ name: "Card", cases: [{ name: "open", steps: [value] }] }] });
  for (const [plan, expected] of [
    ["{", "$"], [{ ...valid, schemaVersion: 2 }, "$.schemaVersion"], [{ ...valid, extra: 1 }, "$.extra"], [{ ...valid, items: [] }, "$.items"],
    [{ ...valid, reference: "missing" }, "$.reference"], [{ ...valid, items: [{ name: "../a" }] }, "$.items[0].name"],
    [{ ...valid, items: [{ name: "A" }, { name: "a" }] }, "$.items[1].name"], [{ ...valid, viewports: [{ width: 1, height: 1 }] }, "$.viewports[0]"],
    [step({ name: "a" }), "$.items[0].cases[0].steps[0]"], [step({ name: "a", press: "x", click: "y" }), "$.items[0].cases[0].steps[0]"],
    [step({ name: "initial", press: "x" }), "$.items[0].cases[0].steps[1].name"], [step({ name: "a", set: { x: 1 } }), "$.items[0].cases[0].steps[0].set.x"],
    [step({ name: "a", press: "x", instance: 1 }), "$.items[0].cases[0].steps[0].instance"],
    [step({ name: "a", press: "x", at: 10 }), "$.items[0].cases[0].steps[0].at"],
    [step({ name: "a", press: "x", times: 2, at: -1 }), "$.items[0].cases[0].steps[0].at"],
    [step({ name: "a", drag: "i" }), "$.items[0].cases[0].steps[0].path"],
    [step({ name: "a", drag: "i", path: [[1, "2"]] }), "$.items[0].cases[0].steps[0].path"],
    [step({ name: "a", click: "i", path: [[1, 2]] }), "$.items[0].cases[0].steps[0].path"],
    [step({ name: "a", drag: "i", path: [[1, 2]], times: 2 }), "$.items[0].cases[0].steps[0].times"]
  ]) {
    assert.throws(() => readPlan(join(folder(t, plan), "plan.json")),
      error => error.code === "invalid-plan" && error.message.startsWith(expected + ":"), JSON.stringify(plan));
  }
});

test("an edited or incomplete library and an unsafe report folder are refused before any measurement", async t => {
  const root = folder(t);
  const plan = join(root, "plan.json");
  const library = join(root, "library");
  mkdirSync(library);
  await assert.rejects(verifyLibrary(library, { plan, output: join(root, "report") }), { code: "invalid-library" });
  writeFileSync(join(library, "a.txt"), "a");
  writeFileSync(join(library, "source.lock.json"), JSON.stringify({ files: [{ path: "a.txt", sha256: digest(Buffer.from("b")) }] }));
  await assert.rejects(verifyLibrary(library, { plan, output: join(root, "report") }), { code: "library-changed" });
  await assert.rejects(verifyLibrary(library, { plan, output: join(library, "report") }), { code: "invalid-output" });
  await assert.rejects(verifyLibrary(library, { plan, output: root }), { code: "invalid-output" });
});
