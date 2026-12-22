import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { compare, classify, pixels } from "./metrics.js";
import { run } from "./run.js";

function image(width, differences = 0, delta = 17) {
  const png = new PNG({ width, height: 1 });
  png.data.fill(255);
  for (let i = 0; i < differences; i++) png.data[i * 4] -= delta;
  return PNG.sync.write(png);
}

test("pixel limits are inclusive and dimension changes never pass", () => {
  assert.equal(pixels(image(200), image(200, 1)).failed, false);
  assert.equal(pixels(image(200), image(200, 2)).failed, true);
  assert.equal(pixels(image(200), image(200, 200, 16)).changed, 0);
  assert.equal(pixels(image(200), image(201)).failed, true);
});

function sample(edge = 0) {
  return {
    states: [{ name: "initial", boxes: [edge], focus: "button", aria: "closed", events: [],
      screen: image(10), region: image(10) }],
    motion: { period: 800, frames: [{ time: 0, opacity: 1, position: [0, 0], matrix: [1, 0] }] }
  };
}

test("calibration checks every pair and requires three observations", () => {
  const stable = sample();
  assert.equal(classify([stable, stable], stable).status, "inconclusive");
  assert.equal(classify([stable, sample(-1), sample(1)], stable).status, "inconclusive");
  assert.equal(classify([stable, stable, stable], sample(2)).status, "failed");
});

test("focus and motion changes are detected without pixel changes", () => {
  const candidate = sample();
  candidate.states[0].focus = "body";
  candidate.motion.frames[0].opacity = 0.9;
  assert.deepEqual(compare(sample(), candidate).failures.sort(), ["focus", "motion"]);
});

test("isolated pages distinguish a stable control, three regressions and unstable calibration", async t => {
  const dir = await mkdtemp(join(tmpdir(), "catalog-comparison-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const report = await run(dir, [{ width: 390, theme: "light", motion: "no-preference" }]);
  const [scenario] = report.scenarios;
  assert.equal(scenario.calibration.length, 3);
  assert.equal(scenario.results.react.status, "passed");
  assert.equal(scenario.results.vue.status, "passed");
  assert.equal(scenario.results.control.status, "passed");
  assert.equal(scenario.results.unstable.status, "inconclusive");
  assert.deepEqual(scenario.results.duplicate.failures, ["events"]);
  assert.ok(scenario.results.color.failures.includes("pixels"));
  assert.ok(scenario.results.missing.failures.includes("motion"));
  for (const name of ["color", "duplicate", "missing"]) {
    assert.equal(scenario.results[name].status, "failed");
  }
  assert.ok((await readFile(join(dir, scenario.id, "color", "initial-region-diff.png"))).length);
  assert.equal(JSON.parse(await readFile(join(dir, "report.json"), "utf8")).passed, true);
});
