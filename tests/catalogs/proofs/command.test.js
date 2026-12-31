import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mapProofs, runJson, verificationOptions } from "./command.js";

function child(t, source, options = {}) {
  const folder = mkdtempSync(join(tmpdir(), "proof-command-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { folder, run: () => runJson(process.execPath, ["-e", source], { folder, ...options }) };
}

test("valid JSON keeps the actual status and complete diagnostic streams", async t => {
  const { folder, run } = child(t, 'process.stderr.write("detail"); console.log(JSON.stringify({status:99,isPromoted:true}))');
  assert.deepEqual(await run(), { status: 0, isPromoted: true });
  assert.equal(readFileSync(join(folder, "stderr.log"), "utf8"), "detail");
  const processInfo = JSON.parse(readFileSync(join(folder, "process.json")));
  assert.equal(processInfo.status, 0);
  assert.equal(processInfo.failure, null);
  assert.ok(processInfo.bytes.stdout > 0);
  assert.equal(Object.hasOwn(processInfo, "env"), false);
});

test("partial conversion and strict verification remain failures with structured reports", async t => {
  const { run } = child(t, 'console.log(JSON.stringify({isPromoted:false,isApproved:false,totals:{failed:1}})); process.exitCode=2;');
  assert.deepEqual(await run(), { isPromoted: false, isApproved: false, totals: { failed: 1 }, status: 2 });
});

test("strict verifier reports distinguish regression, incomplete coverage and tool failure", async t => {
  for (const status of [1, 2, 3]) {
    const { run } = child(t, `console.log(JSON.stringify({isApproved:false})); process.exitCode=${status};`, verificationOptions(true));
    assert.deepEqual(await run(), { isApproved: false, status });
  }
});

test("an approval with a failing strict status is rejected as a protocol error", async t => {
  const { run } = child(t, 'console.log(JSON.stringify({isApproved:true,status:0})); process.exitCode=3;', verificationOptions(true));
  await assert.rejects(run(), error => error.code === "protocol" && error.diagnostic.status === 3);
});

test("strict verification rejects an unapproved zero exit while lenient verification retains it", async t => {
  const source = 'console.log(JSON.stringify({isApproved:false}));';
  await assert.rejects(child(t, source, verificationOptions(true)).run(), { code: "protocol" });
  assert.deepEqual(await child(t, source, verificationOptions(false)).run(), { isApproved: false, status: 0 });
  assert.deepEqual(await child(t, 'console.log(JSON.stringify({isApproved:true}));', verificationOptions(true)).run(), { isApproved: true, status: 0 });
});

for (const [name, source, code] of [
  ["empty response", "", "protocol"],
  ["truncated JSON", 'process.stdout.write("{broken");', "protocol"],
  ["non-object JSON", 'console.log("[]");', "protocol"],
  ["crash without stdout", 'process.stderr.write("crash-detail"); process.exitCode=17;', "exit"],
  ["nonzero status with valid JSON", 'console.log("{}"); process.exitCode=1;', "exit"]
]) test(name + " rejects with phase and saved output", async t => {
  const { folder, run } = child(t, source, { phase: "svelte:convert" });
  await assert.rejects(run(), error => {
    assert.equal(error.code, code);
    assert.equal(error.diagnostic.phase, "svelte:convert");
    assert.equal(error.diagnostic.stdoutPath, join(folder, "stdout.log"));
    return true;
  });
  assert.ok(readFileSync(join(folder, "process.json"), "utf8"));
});

test("timeout terminates the child and preserves its partial output", async t => {
  const { folder, run } = child(t, 'process.stdout.write("starting"); setInterval(()=>{},1000);', { timeout: 3000, phase: "svelte:convert" });
  await assert.rejects(run(), { code: "timeout" });
  assert.equal(readFileSync(join(folder, "stdout.log"), "utf8"), "starting");
});

test("output limit preserves received bytes and reports max-buffer", async t => {
  const { folder, run } = child(t, 'process.stdout.write("x".repeat(8192)); setInterval(()=>{},1000);', { maxBuffer: 1024 });
  await assert.rejects(run(), { code: "max-buffer" });
  assert.ok(readFileSync(join(folder, "stdout.log")).length >= 8192);
});

test("spawn failures are recorded and reject without parsing", async t => {
  const { folder } = child(t, "");
  await assert.rejects(runJson(join(folder, "absent-program"), [], { folder }), { code: "spawn" });
  assert.equal(JSON.parse(readFileSync(join(folder, "process.json"))).cause, "ENOENT");
});

test("an absent working directory produces a closed spawn failure diagnostic", async t => {
  const { folder } = child(t, "");
  await assert.rejects(runJson(process.execPath, ["-e", 'console.log("{}")'], { folder, cwd: join(folder, "absent") }), { code: "spawn" });
  const diagnostic = JSON.parse(readFileSync(join(folder, "process.json")));
  assert.equal(diagnostic.failure, "spawn");
  assert.equal(diagnostic.cause, "ENOENT");
});

test("proof concurrency is bounded and preserves input order", async () => {
  for (const concurrency of [1, 2, 4]) {
    let active = 0, maxActive = 0;
    const result = await mapProofs([3, 2, 1, 0], concurrency, async value => {
      maxActive = Math.max(maxActive, ++active);
      await new Promise(resolve => setTimeout(resolve, 5 * value));
      active--;
      return value * 2;
    });
    assert.deepEqual(result, [6, 4, 2, 0]);
    assert.equal(maxActive, concurrency);
  }
  await assert.rejects(mapProofs([1], 3, async value => value), /1, 2 or 4/);
});

test("a failed proof stops new work and waits for active workers before rejecting", async () => {
  const failure = new Error("first failure");
  const started = [];
  let finishSlow;
  const slow = new Promise(resolve => { finishSlow = resolve; });
  let rejected = false;
  const running = mapProofs([0, 1, 2, 3], 2, async item => {
    started.push(item);
    if (item === 0) throw failure;
    await slow;
    return item;
  });
  const observed = running.catch(error => { rejected = true; throw error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [0, 1]);
  assert.equal(rejected, false);
  finishSlow();
  await assert.rejects(observed, error => error === failure);
  assert.equal(rejected, true);
  assert.deepEqual(started, [0, 1]);
});
