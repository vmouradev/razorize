import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { compareAccessibility } from "./accessibility.js";
import { dotnet, environment, licenseCodes, lockFile } from "./library.js";
import { classify, limits } from "./metrics.js";
import { progress } from "./progress.js";
import { digest, generatedFiles } from "./promotion.js";
import { capture } from "./verify-capture.js";
import { hostFiles } from "./verify-host.js";
import { readPlan } from "./verify-plan.js";

const dimensions = {
  design: ["pixels", "geometry", "styles", "isolation"],
  interaction: ["states", "events", "focus", "lifecycle", "resources"],
  accessibility: ["aria", "semantics", "issues"],
  motion: ["motion"],
  runtime: ["runtime"]
};
const dimensionOf = failure => Object.keys(dimensions).find(name => dimensions[name].includes(failure));
const json = value => JSON.stringify(value, null, 2) + "\n";

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

async function openBrowser() {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    fail("browser-unavailable", "Playwright is not installed. Run npm ci in src/Transpiler.Tsx.");
  }
  try {
    return await chromium.launch();
  } catch {
    fail("browser-unavailable", "Chromium is not installed. Run npx playwright install chromium --only-shell.");
  }
}

function startHost(folder, name) {
  const child = spawn("dotnet", [`bin/Release/net11.0/${name}.Gallery.dll`, "--urls", "http://127.0.0.1:0"],
    { cwd: folder, env: environment(), stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  const closed = new Promise(done => child.once("close", done));
  const url = new Promise((done, reject) => {
    const stop = () => reject(Object.assign(new Error("The Blazor consumer did not start."), { code: "host-failed" }));
    const timer = setTimeout(stop, 30000);
    child.once("error", stop);
    child.once("close", stop);
    createInterface({ input: child.stdout }).on("line", line => {
      const address = line.match(/Now listening on: (\S+)/)?.[1];
      if (!address) return;
      clearTimeout(timer);
      done(address);
    });
  });
  return { url, stop: async () => { child.kill(); await closed; } };
}

function styleChanges(reference, candidate) {
  return reference.states.flatMap((state, index) => state.styles.flatMap(([element, style], position) => {
    const [other, actual] = candidate.states[index]?.styles[position] ?? [];
    if (other !== element) return [{ step: state.name, element, property: null, expected: element, actual: other ?? null }];
    return Object.keys(style).filter(name => style[name] !== actual[name])
      .map(property => ({ step: state.name, element, property, expected: style[property], actual: actual[property] ?? null }));
  })).slice(0, 20);
}

function judge(references, candidate, folder) {
  const broken = references.find(item => item.errors.length);
  if (broken) return { status: "inconclusive", failures: ["reference"], errors: broken.errors };
  if (candidate.isBroken) return { status: "failed", failures: ["runtime"], errors: candidate.errors };
  const result = classify(references, candidate, (file, bytes) => writeFileSync(join(folder, "candidate", file), bytes));
  if (result.status === "inconclusive") return result;
  const accessibility = compareAccessibility({ issues: references[0].issues, steps: [] }, { issues: candidate.issues, steps: [] });
  const failures = [...result.failures, ...candidate.failures];
  if (accessibility.failed) failures.push("issues");
  if (candidate.errors.length) failures.push("runtime");
  return {
    status: failures.length ? "failed" : "passed", failures, errors: candidate.errors,
    motion: result.motion, steps: result.states,
    referenceIssues: accessibility.referenceIssues, regressions: accessibility.regressions,
    ...(failures.includes("styles") ? { styles: styleChanges(references[0], candidate) } : {})
  };
}

function summarize(item, scenarios, events) {
  const failures = new Set(scenarios.flatMap(result => result.failures));
  const names = new Set(Object.keys(item.parameters));
  for (const { instances, steps } of item.cases) {
    for (const values of [...instances, ...steps.filter(step => step.action === "set").map(step => step.value)]) {
      for (const name of Object.keys(values)) names.delete(name);
    }
  }
  for (const name of events) names.delete(name);
  const has = status => scenarios.some(result => result.status === status);
  const reasons = names.size ? [{ code: "unused-api", names: [...names].sort() }] : [];
  return {
    status: has("failed") ? "failed" : has("inconclusive") || names.size ? "inconclusive" : "approved", reasons,
    dimensions: Object.fromEntries(Object.entries(dimensions).map(([name, codes]) =>
      [name, codes.some(code => failures.has(code)) ? "failed" : has("inconclusive") ? "inconclusive" : "passed"]))
  };
}

function matchItems(plan, conversion) {
  const byExport = new Map(conversion.exports.map(item => [item.export, item]));
  const items = plan.items.map(({ name, exportName, cases }) => {
    const converted = byExport.get(exportName);
    byExport.delete(exportName);
    const item = { name, export: exportName, component: converted?.component ?? null, conversion: converted?.conversion ?? "missing",
      parameters: converted?.parameters ?? {}, cases };
    if (!converted) return { ...item, status: "omitted", reasons: [{ code: "missing-export" }] };
    if (converted.conversion !== "complete") {
      return { ...item, status: "blocked", reasons: [...new Set(converted.diagnostics.map(({ code }) => code))].map(code => ({ code })) };
    }
    if (!cases.length) return { ...item, status: "omitted", reasons: [{ code: "no-cases" }] };
    const known = new Set([...Object.keys(item.parameters), "children"]);
    const missing = cases.flatMap(({ instances, steps }) => [...instances, ...steps.filter(step => step.action === "set").map(step => step.value)])
      .flatMap(Object.keys).filter(key => !known.has(key));
    if (missing.length) return { ...item, status: "inconclusive", reasons: [{ code: "missing-parameter", names: [...new Set(missing)].sort() }] };
    return item;
  });
  const others = [...byExport.values()].map(converted => ({
    name: converted.export, export: converted.export, component: converted.component, conversion: converted.conversion, parameters: {}, cases: [],
    status: converted.conversion === "complete" ? "omitted" : "blocked", reasons: [{ code: "not-in-plan" }]
  }));
  return [...items, ...others];
}

async function measure(items, plan, library, output, workers) {
  const work = mkdtempSync(join(tmpdir(), "ui-verify-"));
  let host;
  let browser;
  try {
    const { files, conversion: { library: { name, scope, namespace } } } = library;
    const contents = new Map([...files, ...hostFiles({
      name, scope, hasStyle: files.has(`src/${name}/wwwroot/${scope}.css`), component: `${namespace}.${items[0].component}`
    })]);
    for (const [path, bytes] of contents) {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), bytes);
    }
    const gallery = join(work, "samples/Gallery");
    progress("compile");
    const built = dotnet(["build", "-c", "Release", "-v", "quiet"], { cwd: gallery });
    if (built.status) {
      const [message = "The consumer did not build."] = (built.stdout + built.stderr).match(/error [A-Z]+\d+: [^\r\n[]+/) ?? [];
      fail("build-failed", message.trim());
    }
    browser = await openBrowser();
    host = startHost(gallery, name);
    const url = await host.url;
    const queue = items.flatMap(item => item.cases.flatMap(entry => plan.scenarios.map(scenario => ({ item, entry, scenario }))));
    const results = new Map(items.map(item => [item, { scenarios: [], events: new Set() }]));
    let finished = 0;
    const jobs = queue.map((job, index) => ({ ...job, index }));
    async function worker() {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const { item, entry, scenario, index } = job;
        const path = `artifacts/${item.name}/${entry.name}/${scenario.id}`;
        const folder = join(output, path);
        const shared = { item: item.name, component: `${namespace}.${item.component}`, entry, scenario, stage: plan.stage };
        const motion = files.has(`src/${name}/wwwroot/motion.js`) ? `/_content/${scope}/motion.js` : null;
        const candidateTarget = { url, motion, prefix: `${scope}-`, names: { ...item.parameters, children: "ChildContent" },
          events: Object.fromEntries(Object.entries(item.parameters).map(([key, value]) => [value, key])) };
        const [candidate, ...references] = await Promise.all([
          capture(browser, candidateTarget, { ...shared, folder: join(folder, "candidate") }),
          ...[0, 1, 2].map(i => capture(browser, { files: plan.reference.files }, { ...shared, folder: join(folder, `reference-${i}`) }))
        ]);
        progress("compare", ++finished, queue.length);
        const { scenarios, events } = results.get(item);
        for (const event of references[0].states?.at(-1).events ?? []) events.add(event.name);
        scenarios.push({ index, case: entry.name, scenario: scenario.id, ...judge(references, candidate, folder), artifacts: path });
      }
    }
    await Promise.all(Array.from({ length: workers }, worker));
    return { results, chromium: browser.version() };
  } finally {
    await browser?.close();
    await host?.stop();
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export async function verifyLibrary(folder, { plan: planPath, output, workers = 2 }) {
  const target = resolve(output);
  const root = resolve(folder);
  if ((target + "/").replaceAll("\\", "/").startsWith((root + "/").replaceAll("\\", "/"))) {
    fail("invalid-output", "The report folder must be outside the library.");
  }
  if (existsSync(target) && readdirSync(target).length) fail("invalid-output", "The report folder must be empty.");
  const plan = readPlan(planPath);
  const files = generatedFiles(root, lockFile);
  const conversion = JSON.parse(files.get("reports/conversion.json"));
  const items = matchItems(plan, conversion);
  const pending = items.filter(item => !item.status);
  let measured = null;
  try {
    if (pending.length) measured = await measure(pending, plan, { files, conversion }, target, workers);
  } catch (error) {
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
  const results = items.map(({ cases, parameters, ...item }) => {
    const source = items.find(other => other.name === item.name && other.export === item.export);
    const found = measured?.results.get(source);
    const scenarios = (found?.scenarios ?? []).sort((a, b) => a.index - b.index).map(({ index, ...result }) => result);
    return { ...item, ...(found ? summarize(source, scenarios, found.events) : { dimensions: {} }), scenarios };
  });
  const count = status => results.filter(item => item.status === status).length;
  const totals = { items: results.length, approved: count("approved"), failed: count("failed"), inconclusive: count("inconclusive"),
    blocked: count("blocked"), omitted: count("omitted") };
  const pendingConversion = conversion.diagnostics.filter(item => !licenseCodes.has(item.code));
  const isApproved = totals.approved === totals.items && !pendingConversion.length;
  const exitCode = totals.failed ? 3 : isApproved ? 0 : 2;
  const report = {
    schemaVersion: 1, isApproved, strictExitCode: exitCode, totals, coverage: totals.approved / totals.items,
    library: { ...conversion.library, sha256: digest(Buffer.from(JSON.stringify([...files].map(([path, bytes]) => [path, digest(bytes)])))) },
    plan: { sha256: plan.sha256, reference: plan.reference.sha256, scenarios: plan.scenarios.map(item => item.id) },
    environment: { platform: `${process.platform}-${process.arch}`, node: process.versions.node, chromium: measured?.chromium ?? null,
      dotnet: dotnet(["--version"], { cwd: tmpdir() }).stdout.trim() },
    limits, conversionDiagnostics: pendingConversion, items: results
  };
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "verification.json"), json(report));
  return { exitCode, isApproved, totals, coverage: report.coverage, report: join(target, "verification.json"),
    items: results.map(({ name, status, reasons = [], dimensions: found }) => ({ name, status, dimensions: found, reasons })), diagnostics: pendingConversion };
}
