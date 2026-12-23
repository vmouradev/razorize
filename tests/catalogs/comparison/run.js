import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { buildCatalogs, environment, fingerprint } from "../prepare.js";
import { capture } from "./capture.js";
import { calibrate, classify, limits } from "../../../src/Transpiler.Tsx/metrics.js";

const matrix = [390, 768, 1440].flatMap(width =>
  ["light", "dark"].flatMap(theme =>
    ["no-preference", "reduce"].map(motion => ({ width, theme, motion }))));

async function measure(browser, files, scenario, output, probes) {
  const id = [scenario.width, scenario.theme, scenario.motion].join("-");
  const dir = join(output, id);
  const samples = [];
  for (let i = 0; i < 3; i++) {
    samples.push(await capture(browser, files.html, scenario, join(dir, "reference-" + i)));
  }
  const calibration = calibrate(samples);
  const results = {};
  async function check(name, catalog, mutation) {
    const folder = join(dir, name);
    const observation = await capture(browser, catalog, scenario, folder, mutation);
    const diffs = [];
    results[name] = classify(samples, observation, (file, bytes) => diffs.push(writeFile(join(folder, file), bytes)));
    await Promise.all(diffs);
    return observation;
  }
  await check("react", files.react);
  await check("vue", files.vue);
  let passed = results.react.status === "passed" && results.vue.status === "passed";
  if (probes) {
    const control = await check("control", files.html);
    const color = await check("color", files.html, "color");
    await check("duplicate", files.html, "duplicate");
    await check("missing", files.html, "missing");
    results.unstable = classify([samples[0], samples[1], color], control);
    passed &&= results.control.status === "passed" &&
      results.color.failures.includes("pixels") &&
      results.duplicate.failures.includes("events") &&
      results.missing.failures.includes("motion") &&
      results.unstable.status === "inconclusive";
  }
  return { id, ...scenario, calibration, results, passed };
}

export async function run(output, scenarios = matrix) {
  await mkdir(output, { recursive: true });
  const { files, hashes } = await buildCatalogs();
  const browser = await chromium.launch({ env: environment() });
  const report = { chromium: browser.version(), node: process.version, sources: await fingerprint(),
    hashes, limits, scenarios: [], passed: false };
  try {
    for (const scenario of scenarios) {
      const probes = scenario.width === 390 && scenario.theme === "light" && scenario.motion === "no-preference";
      const measured = await measure(browser, files, scenario, output, probes);
      report.scenarios.push(measured);
      console.log(measured.id, measured.passed ? "OK" : "CHECK", Object.fromEntries(
        Object.entries(measured.results).map(([name, result]) => [name, result.status])));
    }
    report.passed = report.scenarios.length > 0 && report.scenarios.every(s => s.passed);
    return report;
  } finally {
    await browser.close();
    await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  }
}

if (import.meta.main) {
  const output = join(import.meta.dirname, "..", "artifacts", new Date().toISOString().replaceAll(":", "-"));
  console.log(output);
  const result = await run(output);
  if (!result.passed) process.exitCode = 1;
}
