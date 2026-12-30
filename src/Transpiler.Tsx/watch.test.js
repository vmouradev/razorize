import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { watchLibrary } from "./watch.js";

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function createTempDir(t, prefix = "razorize-watch-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function startWatch(t, folder, convertOnce, options = {}) {
  const controller = new AbortController();
  const done = watchLibrary(folder, convertOnce, { ...options, signal: controller.signal });
  t.after(async () => {
    controller.abort();
    await done.catch(() => {});
  });
  return { controller, done };
}

async function waitFor(predicate, timeoutMs = 4000, stepMs = 20) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(stepMs);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms.`);
}

test("runs immediately once with no arguments, watches recursively and groups burst edits by 150ms", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  mkdirSync(join(dir, "src/nested"), { recursive: true });
  writeFileSync(join(dir, "src/nested/Button.tsx"), "export const Button = () => null;");

  const argCounts = [];
  const results = [];
  const timestamps = [];
  let count = 0;

  const { controller, done } = startWatch(t, dir, async (...args) => {
    argCounts.push(args.length);
    timestamps.push(Date.now());
    return { run: ++count };
  }, {
    output: join(dir, "out"),
    onResult: result => results.push(result),
    onError: error => { throw error; }
  });

  await waitFor(() => results.length === 1);
  assert.deepEqual(argCounts, [0]);
  assert.deepEqual(results, [{ run: 1 }]);

  const burstStart = Date.now();
  writeFileSync(join(dir, "src/nested/Button.tsx"), "export const Button = () => 'a';");
  await delay(25);
  mkdirSync(join(dir, "src/nested/deep"), { recursive: true });
  writeFileSync(join(dir, "src/nested/deep/Card.tsx"), "export const Card = () => 'b';");
  await delay(25);
  writeFileSync(join(dir, "src/nested/Button.tsx"), "export const Button = () => 'c';");
  await delay(25);
  writeFileSync(join(dir, "src/nested/deep/Card.tsx"), "export const Card = () => 'd';");

  await waitFor(() => results.length === 2);
  assert.ok(timestamps[1] - burstStart >= 150, `Expected >=150ms debounce, got ${timestamps[1] - burstStart}ms`);
  await delay(300);
  assert.equal(results.length, 2, "Burst edits within 150ms must coalesce into a single run");

  controller.abort();
  await done;
});

test("serializes conversions and coalesces multiple changes during a run into at most one follow-up", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  writeFileSync(join(dir, "index.tsx"), "export const A = () => 1;");

  const results = [];
  let active = 0;
  let maxActive = 0;
  let run = 0;
  const secondStarted = deferred();
  const releaseSecond = deferred();

  const { controller, done } = startWatch(t, dir, async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    const current = ++run;
    try {
      if (current === 2) {
        secondStarted.resolve();
        await releaseSecond.promise;
      }
      return { run: current };
    } finally {
      active--;
    }
  }, {
    onResult: result => results.push(result),
    onError: error => { throw error; }
  });
  t.after(() => releaseSecond.resolve());

  await waitFor(() => results.length === 1);

  writeFileSync(join(dir, "index.tsx"), "export const A = () => 2;");
  await secondStarted.promise;

  for (let i = 3; i <= 7; i++) {
    writeFileSync(join(dir, "index.tsx"), `export const A = () => ${i};`);
    await delay(50);
  }
  await delay(220);
  assert.equal(run, 2, "Must not overlap conversions while run 2 is active");

  releaseSecond.resolve();
  await waitFor(() => results.length === 3);
  await delay(300);

  assert.equal(maxActive, 1);
  assert.equal(run, 3, "Multiple edits during an active run must schedule only one follow-up conversion");
  assert.deepEqual(results, [{ run: 1 }, { run: 2 }, { run: 3 }]);

  controller.abort();
  await done;
});

test("ignores output, .git and unrelated node_modules while watching lockfiles, scoped package and reinstallation", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  const outDir = join(dir, "dist-blazor");
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(dir, ".git/objects"), { recursive: true });
  mkdirSync(join(dir, "node_modules/unrelated"), { recursive: true });
  mkdirSync(join(dir, "node_modules/@acme/other"), { recursive: true });
  mkdirSync(join(dir, "node_modules/@acme/ui"), { recursive: true });
  writeFileSync(join(dir, "node_modules/@acme/ui/index.mjs"), "export const Tab = 1;");
  writeFileSync(join(dir, "package-lock.json"), '{"lockfileVersion":3}');

  const results = [];
  let count = 0;

  const { controller, done } = startWatch(t, dir, async () => ({ run: ++count }), {
    output: outDir,
    packageName: "@acme/ui",
    onResult: result => results.push(result),
    onError: error => { throw error; }
  });

  await waitFor(() => results.length === 1);

  writeFileSync(join(outDir, "Tab.cs"), "// generated");
  writeFileSync(join(dir, ".git/HEAD"), "ref: refs/heads/v1");
  writeFileSync(join(dir, ".git/objects/tmp"), "data");
  writeFileSync(join(dir, "node_modules/unrelated/index.js"), "export const x = 1;");
  mkdirSync(join(dir, "node_modules/brand-new"), { recursive: true });
  writeFileSync(join(dir, "node_modules/brand-new/index.js"), "export const y = 2;");
  writeFileSync(join(dir, "node_modules/@acme/other/index.js"), "export const z = 3;");
  await delay(350);
  assert.equal(results.length, 1, "Ignored paths must not trigger conversions");

  writeFileSync(join(dir, "node_modules/@acme/ui/index.mjs"), "export const Tab = 2;");
  await waitFor(() => results.length === 2);

  writeFileSync(join(dir, "package-lock.json"), '{"lockfileVersion":3,"rev":2}');
  await waitFor(() => results.length === 3);

  writeFileSync(join(dir, "node_modules/.package-lock.json"), '{"lockfileVersion":3,"rev":3}');
  await waitFor(() => results.length === 4);

  rmSync(join(dir, "node_modules/@acme/ui"), { recursive: true, force: true });
  mkdirSync(join(dir, "node_modules/@acme/ui"), { recursive: true });
  writeFileSync(join(dir, "node_modules/@acme/ui/index.mjs"), "export const Tab = 3;");
  await waitFor(() => results.length === 5);

  const staged = join(dir, "node_modules/@acme/.ui-stage");
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(staged, "index.mjs"), "export const Tab = 4;");
  rmSync(join(dir, "node_modules/@acme/ui"), { recursive: true, force: true });
  renameSync(staged, join(dir, "node_modules/@acme/ui"));
  await waitFor(() => results.length === 6);

  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  mkdirSync(join(dir, "node_modules/@acme/ui"), { recursive: true });
  writeFileSync(join(dir, "node_modules/@acme/ui/index.mjs"), "export const Tab = 5;");
  await waitFor(() => results.length === 7);

  controller.abort();
  await done;
});

test("ignores all packages in node_modules when packageName is omitted", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  mkdirSync(join(dir, "node_modules/some-pkg"), { recursive: true });
  writeFileSync(join(dir, "index.tsx"), "export const A = () => 1;");

  const results = [];
  let count = 0;

  const { controller, done } = startWatch(t, dir, async () => ({ run: ++count }), {
    onResult: result => results.push(result),
    onError: error => { throw error; }
  });

  await waitFor(() => results.length === 1);

  writeFileSync(join(dir, "node_modules/some-pkg/index.js"), "export const x = 1;");
  await delay(350);
  assert.equal(results.length, 1);

  writeFileSync(join(dir, "index.tsx"), "export const A = () => 2;");
  await waitFor(() => results.length === 2);

  controller.abort();
  await done;
});

test("conversion errors are reported via onError and do not stop watching", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  writeFileSync(join(dir, "index.tsx"), "export const Broken = () => 1;");

  const results = [];
  const errors = [];
  let attempt = 0;

  const { controller, done } = startWatch(t, dir, async () => {
    attempt++;
    if (attempt === 1) throw new Error("syntax error");
    return { attempt };
  }, {
    onResult: result => results.push(result),
    onError: error => errors.push(error.message)
  });

  await waitFor(() => errors.length === 1);
  assert.deepEqual(errors, ["syntax error"]);
  assert.deepEqual(results, []);

  writeFileSync(join(dir, "index.tsx"), "export const Fixed = () => 2;");
  await waitFor(() => results.length === 1);
  assert.deepEqual(results, [{ attempt: 2 }]);

  controller.abort();
  await done;
});

test("rejects when watcher startup fails and cleans up timers and watchers on AbortSignal", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  const missing = join(dir, "does-not-exist");
  const file = join(dir, "plain.txt");
  writeFileSync(file, "hello");

  await assert.rejects(watchLibrary(missing, async () => ({})));
  await assert.rejects(watchLibrary(file, async () => ({})));
  await assert.rejects(watchLibrary(dir, null));

  const preAborted = new AbortController();
  preAborted.abort();
  let preRan = false;
  await watchLibrary(dir, async () => { preRan = true; }, { signal: preAborted.signal });
  assert.equal(preRan, false);

  const watchDir = join(dir, "watched");
  mkdirSync(watchDir, { recursive: true });
  writeFileSync(join(watchDir, "a.tsx"), "1");
  let runs = 0;
  const { controller, done } = startWatch(t, watchDir, async () => ({ run: ++runs }));

  await waitFor(() => runs === 1);
  writeFileSync(join(watchDir, "a.tsx"), "2");
  await delay(40);
  controller.abort();
  await done;
  await delay(250);
  assert.equal(runs, 1, "Aborted debounce timer must not trigger another conversion");
  rmSync(watchDir, { recursive: true, force: true });
});

test("aborting during an active conversion waits for settlement and skips queued follow-ups", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  writeFileSync(join(dir, "index.tsx"), "export const A = () => 1;");

  const started = deferred();
  const release = deferred();
  let runs = 0;
  let results = 0;

  const { controller, done } = startWatch(t, dir, async () => {
    runs++;
    started.resolve();
    await release.promise;
    return { runs };
  }, {
    onResult: () => { results++; }
  });
  t.after(() => release.resolve());

  await started.promise;
  writeFileSync(join(dir, "index.tsx"), "export const A = () => 2;");
  await delay(200);
  controller.abort();

  let settled = false;
  const wrapped = done.then(() => { settled = true; });
  await delay(40);
  assert.equal(settled, false, "watchLibrary should wait for the in-flight conversion to settle");

  release.resolve();
  await wrapped;
  await delay(220);
  assert.equal(runs, 1);
  assert.equal(results, 0);
});

test("watches an unscoped package in node_modules while ignoring sibling packages", { timeout: 15000 }, async t => {
  const dir = createTempDir(t);
  mkdirSync(join(dir, "node_modules/demo-ui"), { recursive: true });
  mkdirSync(join(dir, "node_modules/other-ui"), { recursive: true });
  writeFileSync(join(dir, "node_modules/demo-ui/index.mjs"), "export const A = 1;");

  let runs = 0;
  const { controller, done } = startWatch(t, dir, async () => ({ run: ++runs }), {
    packageName: "demo-ui"
  });

  await waitFor(() => runs === 1);
  writeFileSync(join(dir, "node_modules/other-ui/index.mjs"), "export const B = 1;");
  await delay(300);
  assert.equal(runs, 1);

  writeFileSync(join(dir, "node_modules/demo-ui/index.mjs"), "export const A = 2;");
  await waitFor(() => runs === 2);

  controller.abort();
  await done;
});
