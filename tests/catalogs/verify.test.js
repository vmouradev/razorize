import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest } from "../../src/Transpiler.Tsx/promotion.js";
import { command, convertProof } from "./proofs/run.js";

const readJson = async path => JSON.parse(await readFile(path, "utf8"));

async function change(path, action) {
  await writeFile(path, action(await readFile(path, "utf8")));
}

test("strict exit codes separate approval, tool failure, missing coverage and regression", async t => {
  const root = await mkdtemp(join(tmpdir(), "ui-proof-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const { output, conversion } = await convertProof("react", root, true);
  assert.deepEqual(conversion.totals, { exports: 8, complete: 8, blocked: 0 });
  const base = await readJson(join(root, "plan.json"));
  const pick = name => ({ ...base.items.find(item => item.name === name) });

  async function verify(name, { items = [pick("Activity")], reference, library, isStrict = true } = {}) {
    const folder = join(root, name);
    const source = library ? join(folder, "library") : output;
    await cp(join(root, "reference"), join(folder, "reference"), { recursive: true });
    if (library) {
      await cp(output, source, { recursive: true });
      await library(source);
    }
    await reference?.(join(folder, "reference"));
    await writeFile(join(folder, "plan.json"), JSON.stringify({ ...base, themes: { light: base.themes.light }, items }));
    const result = await command("verify", source, "--plan", join(folder, "plan.json"), "--out", join(folder, "report"), ...isStrict ? ["--strict"] : []);
    return { ...result, folder: join(folder, "report"), item: result.items?.[0] };
  }

  const others = ["ActionButton", "BuildCard", "Disclosure", "Magnet", "Option", "Pulse", "Slider"];
  const button = { name: "BuildCard", cases: [{ name: "press", steps: [{ name: "open", press: "Tab" }, { name: "enter", press: "Enter" }] }] };
  const prepend = code => folder => change(join(folder, "app.js"), text => code + "\n" + text);
  const edit = (path, action) => async folder => {
    await change(join(folder, path), action);
    const sha256 = digest(await readFile(join(folder, path)));
    await change(join(folder, "source.lock.json"), text => JSON.stringify({ ...JSON.parse(text),
      files: JSON.parse(text).files.map(item => item.path === path ? { path, sha256 } : item) }));
  };
  const replace = (before, after) => text => {
    assert.ok(text.includes(before), before);
    return text.replace(before, after);
  };
  const cases = {
    partial: () => verify("partial", { items: [pick("Activity"), { name: "ActionButton" }, { name: "Missing" }] }),
    repeated: () => verify("repeated", { items: [pick("Activity"), { name: "ActionButton" }, { name: "Missing" }] }),
    color: () => verify("color", { reference: folder => change(join(folder, "app.css"), css => css + '[role="status"] { color: #a00000 }') }),
    lenient: () => verify("lenient", { isStrict: false, reference: folder => change(join(folder, "app.css"), css => css + '[role="status"] { color: #a00000 }') }),
    motion: () => verify("motion", { reference: folder => change(join(folder, "app.css"), css => css + '[role="status"] span { animation: none }') }),
    transition: () => verify("transition", { items: [pick("Pulse")],
      reference: folder => change(join(folder, "app.css"), css => css + ".pulse i { transition-timing-function: linear !important }") }),
    curve: () => verify("curve", { items: [pick("Pulse")], reference: prepend(`{ const { animate } = Element.prototype;
      Element.prototype.animate = function (frames, options) { return animate.call(this, frames, { ...options, duration: 400 }); }; }`) }),
    events: () => verify("events", { items: [button],
      reference: prepend("{ const { emit } = window.verify; window.verify.emit = function (...values) { emit.apply(this, values); emit.apply(this, values); }; }") }),
    unstable: () => verify("unstable", {
      reference: prepend("document.head.append(Object.assign(document.createElement('style'), { textContent: `p { letter-spacing: ${Math.random() * 9}px }` }));") }),
    unused: () => verify("unused", { items: [{ name: "Option", cases: [{ name: "one", instances: [{ label: "A", selected: false }] }] }] }),
    leak: () => verify("leak", { library: edit("src/Catalog/wwwroot/catalog.css", css => css + "\nbutton { color: red }") }),
    spring: () => verify("spring", { items: [pick("Magnet")], library: edit("src/Catalog/Components/Magnet.razor", replace("damping\\u0022:15", "damping\\u0022:14")) }),
    release: () => verify("release", { items: [pick("Slider")], library: edit("src/Catalog/wwwroot/motion.js", replace("timeConstant: 750", "timeConstant: 700")) }),
    resources: () => verify("resources", { items: [pick("Slider")],
      library: edit("src/Catalog/wwwroot/motion.js", replace('window.removeEventListener("resize", resize);', "")) }),
    edited: () => verify("edited", { library: folder => change(join(folder, "README.md"), text => text + "x") })
  };
  const results = {};
  const queue = Object.entries(cases);
  await Promise.all([0, 1].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await next[1]();
  }));
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([name, { status }]) => [name, status])), {
    partial: 2, repeated: 2, color: 3, lenient: 0, motion: 3, transition: 3, curve: 3, events: 3, unstable: 2, unused: 2, leak: 3, spring: 3, release: 3, resources: 3, edited: 1
  });

  assert.deepEqual(results.partial.totals, { items: 9, approved: 1, failed: 0, inconclusive: 0, blocked: 0, omitted: 8 });
  assert.deepEqual(results.partial.items.map(item => [item.name, item.status, item.reasons.map(({ code }) => code)]), [
    ["Activity", "approved", []], ["ActionButton", "omitted", ["no-cases"]], ["Missing", "omitted", ["missing-export"]],
    ...others.slice(1).map(name => [name, "omitted", ["not-in-plan"]])
  ]);
  const [first, second] = await Promise.all(["partial", "repeated"].map(name => readFile(join(results[name].folder, "verification.json"), "utf8")));
  assert.equal(first, second);
  const report = JSON.parse(first);
  const [{ scenarios: [scenario] }] = report.items;
  assert.equal(scenario.motion.failed, false);
  assert.ok((await stat(join(results.partial.folder, scenario.artifacts, "candidate/initial-region.png"))).size);
  assert.equal((await readJson(join(results.partial.folder, scenario.artifacts, "reference-0/trace.json"))).motion.frames.length, 97);

  assert.equal(results.color.item.dimensions.design, "failed");
  const [{ scenarios: [colored] }] = (await readJson(join(results.color.folder, "verification.json"))).items;
  assert.ok(colored.styles.some(item => item.property === "color" && item.expected === "rgb(160, 0, 0)"));
  assert.equal(results.lenient.isApproved, false);
  assert.equal(results.motion.item.dimensions.motion, "failed");
  for (const name of ["spring", "release"]) assert.deepEqual([results[name].item.dimensions.motion, results[name].item.dimensions.design], ["failed", "passed"], name);
  assert.deepEqual([results.resources.item.dimensions.interaction, results.resources.item.dimensions.motion], ["failed", "passed"]);
  for (const name of ["transition", "curve"]) assert.equal(results[name].item.dimensions.motion, "failed", name);
  assert.equal(results.curve.item.dimensions.design, "passed");
  assert.deepEqual([results.events.item.dimensions.interaction, results.events.item.dimensions.design], ["failed", "passed"]);
  assert.equal(results.unstable.item.status, "inconclusive");
  assert.deepEqual(results.unused.item.reasons, [{ code: "unused-api", names: ["disabled", "onSelectedChange", "variant"] }]);
  const [{ scenarios: [leaked] }] = (await readJson(join(results.leak.folder, "verification.json"))).items;
  assert.ok(leaked.failures.includes("isolation"));
  assert.equal(results.edited.diagnostics[0].code, "library-changed");
});
