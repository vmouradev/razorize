import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cacheFolder, openCache } from "./cache.js";
import { digest } from "./promotion.js";

const lockFile = "source.lock.json";

function prepare(t) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "razorize-cache-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const [root, target, folder] = ["source", "output", "cache"].map(name => join(base, name));
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "index.js"), "one");
  writeFileSync(join(root, "assets/a.txt"), "a");
  const state = { root, target, folder, runs: 0, builds: 0 };
  // Reads one file, looks for one that is missing and lists a folder, as a module resolution does.
  state.convert = async () => {
    state.runs++;
    const content = readFileSync(join(root, "index.js"), "utf8") + existsSync(join(root, "index.ts")) + readdirSync(join(root, "assets")).join() + Boolean(lstatSync(join(root, "theme.css"), { throwIfNoEntry: false }));
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "Card.razor"), content);
    writeFileSync(join(target, lockFile), JSON.stringify({ files: [{ path: "Card.razor", sha256: digest(Buffer.from(content)) }], contract: { components: {}, tokens: {} } }));
    return { exitCode: 0, isPromoted: true, isRecovered: true, totals: { exports: 1 }, removed: ["Old.razor"], changes: { isFirst: true, files: { added: ["Card.razor"], changed: [], removed: [] } } };
  };
  state.open = (settings = {}) => openCache({ root, target, lockFile, folder, options: { name: "Ui" }, rules: "r1", tools: { node: "1" }, ...settings });
  state.run = settings => state.open(settings).convert(state.convert);
  return state;
}

test("an unchanged conversion is reused and reports no new changes", async t => {
  const state = prepare(t);
  const first = await state.run();
  const second = await state.run();
  assert.equal(state.runs, 1);
  assert.deepEqual(first.changes.files.added, ["Card.razor"]);
  assert.deepEqual([second.exitCode, second.isPromoted, second.totals, second.removed], [0, true, { exports: 1 }, []]);
  assert.deepEqual(second.changes.files, { added: [], changed: [], removed: [] });
  assert.equal(second.changes.isFirst, false);
  assert.equal("isRecovered" in second, false);
});

const edits = {
  "a file that was read changes": ({ root }) => writeFileSync(join(root, "index.js"), "two"),
  "a file that was read disappears": ({ root }) => { rmSync(join(root, "index.js")); mkdirSync(join(root, "index.js")); },
  "a missing file that was looked for appears": ({ root }) => writeFileSync(join(root, "index.ts"), ""),
  "a missing file seen without following links appears": ({ root }) => writeFileSync(join(root, "theme.css"), ""),
  "a listed folder gains a file": ({ root }) => writeFileSync(join(root, "assets/b.txt"), "b"),
  "a generated file is edited": ({ target }) => writeFileSync(join(target, "Card.razor"), "mine"),
  "a generated file is removed": ({ target }) => rmSync(join(target, "Card.razor")),
  "the manifest changes": ({ target }) => writeFileSync(join(target, lockFile), readFileSync(join(target, lockFile), "utf8") + " "),
  "an update was interrupted": ({ target }) => mkdirSync(join(target, ".transpiler-update")),
  "the entry is corrupt": ({ folder }) => { for (const name of readdirSync(folder)) writeFileSync(join(folder, name), "{"); }
};
for (const [name, edit] of Object.entries(edits)) test(`the conversion runs again when ${name}`, async t => {
  const state = prepare(t);
  await state.run();
  edit(state);
  await state.run().catch(error => assert.equal(error.code, "EISDIR"));
  assert.equal(state.runs, 2);
});

for (const [name, settings] of Object.entries({ options: { options: { name: "Other" } }, rules: { rules: "r2" }, tools: { tools: { node: "2" } } })) {
  test(`the conversion runs again when the ${name} change`, async t => {
    const state = prepare(t);
    await state.run();
    await state.run(settings);
    assert.equal(state.runs, 2);
  });
}

test("an unrelated file does not discard the entry", async t => {
  const state = prepare(t);
  await state.run();
  writeFileSync(join(state.root, "notes.md"), "x");
  await state.run();
  assert.equal(state.runs, 1);
});

test("only a promoted conversion is stored", async t => {
  const state = prepare(t);
  const preview = async () => ({ ...await state.convert(), isPromoted: false });
  await state.open().convert(preview);
  await state.open().convert(preview);
  assert.equal(state.runs, 2);
});

test("a disabled cache neither reads nor writes", async t => {
  const state = prepare(t);
  await state.run({ isEnabled: false });
  assert.equal(existsSync(state.folder), false);
  await state.run();
  await state.run({ isEnabled: false });
  assert.equal(state.runs, 3);
});

test("an unavailable folder counts as a miss", async t => {
  const state = prepare(t);
  writeFileSync(state.folder, "a file");
  await state.run();
  assert.equal((await state.run()).exitCode, 0);
  assert.equal(state.runs, 2);
});

test("a failed conversion keeps its error and restores the file system functions", async t => {
  const state = prepare(t);
  const original = readFileSync;
  await assert.rejects(state.open().convert(async () => { throw Object.assign(new Error("x"), { code: "own" }); }), { code: "own" });
  assert.equal(readFileSync, original);
  await state.run();
  assert.equal(readFileSync, original);
});

test("a build is skipped only for the same files, apart from the manifest, and the same tools", t => {
  const state = prepare(t);
  const failures = [];
  const build = settings => state.open(settings).compile(() => { state.builds++; return failures; });
  const files = (code, lock) => new Map([["Card.razor", Buffer.from(code)], [lockFile, Buffer.from(lock)]]);
  assert.deepEqual(build()(files("a", "1")), []);
  assert.deepEqual(build()(files("a", "2")), []);
  assert.equal(state.builds, 1);
  build({ tools: { node: "2" } })(files("a", "2"));
  assert.equal(state.builds, 2);
  failures.push({ code: "build-failed" });
  build()(files("b", "2"));
  assert.deepEqual(build()(files("b", "2")), failures);
  assert.equal(state.builds, 4);
  build({ isEnabled: false })(files("a", "2"));
  assert.equal(state.builds, 5);
});

test("the cache lives in the local folder of the user", () => {
  assert.equal(cacheFolder({ LOCALAPPDATA: "L" }, "win32", "H"), join("L", "razorize", "cache"));
  assert.equal(cacheFolder({ XDG_CACHE_HOME: "/x" }, "linux", "H"), join("/x", "razorize"));
  assert.equal(cacheFolder({ XDG_CACHE_HOME: "relative" }, "linux", "H"), join("H", ".cache", "razorize"));
  assert.equal(cacheFolder({}, "win32", "H"), join("H", ".cache", "razorize"));
});
