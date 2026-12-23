import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { diff } from "./changes.js";
import { digest, hasPendingUpdate, planPromotion, promote, recover } from "./promotion.js";

const lock = "source.lock.json";

function folder(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "ui-promotion-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function version(files) {
  const map = new Map(Object.entries(files).map(([path, content]) => [path, Buffer.from(content)]));
  map.set(lock, Buffer.from(JSON.stringify({ files: [...map].map(([path, bytes]) => ({ path, sha256: digest(bytes) })) })));
  return map;
}

const text = (root, path) => readFileSync(join(root, path), "utf8");

function apply(root, files) {
  const { conflicts, stale } = planPromotion(root, files, lock);
  assert.deepEqual(conflicts, []);
  promote(root, files, stale, lock);
}

test("a new version replaces generated files and leaves manual files alone", t => {
  const root = folder(t, { "a/mine.txt": "mine" });
  apply(root, version({ "a/one.txt": "1", "a/old.txt": "old", "Card.razor": "x" }));
  writeFileSync(join(root, "a/one.txt"), "1");
  apply(root, version({ "a/one.txt": "2", "card.razor": "y" }));
  assert.equal(text(root, "a/one.txt"), "2");
  assert.equal(text(root, "a/mine.txt"), "mine");
  assert.equal(existsSync(join(root, "a/old.txt")), false);
  assert.equal(text(root, "card.razor"), "y");
});

test("edited and manual files stop the replacement, but line endings do not", t => {
  const root = folder(t);
  apply(root, version({ "a.txt": "1\n2\n", "gone.txt": "x", "same.txt": "1\n" }));
  writeFileSync(join(root, "a.txt"), "1\r\n2\r\n");
  assert.deepEqual(planPromotion(root, version({ "a.txt": "3" }), lock).conflicts, []);
  writeFileSync(join(root, "a.txt"), "edited");
  writeFileSync(join(root, "gone.txt"), "edited");
  writeFileSync(join(root, "new.txt"), "manual");
  const { conflicts } = planPromotion(root, version({ "a.txt": "3", "new.txt": "4", "same.txt": "1\n" }), lock);
  assert.deepEqual(conflicts.map(item => [item.code, item.source]),
    [["edited-file", "a.txt"], ["manual-file", "new.txt"], ["edited-file", "gone.txt"]]);
});

test("a write failure restores the previous version", t => {
  const root = folder(t);
  apply(root, version({ "a.txt": "1", "b.txt": "1", "old.txt": "1" }));
  const before = text(root, lock);
  const next = version({ "a.txt": "2", "added.txt": "2", "b.txt": "2" });
  const { stale } = planPromotion(root, next, lock);
  rmSync(join(root, "b.txt"));
  mkdirSync(join(root, "b.txt/inside"), { recursive: true });
  assert.throws(() => promote(root, next, stale, lock), error => error.code === "promotion-failed" && /was restored/.test(error.message));
  assert.deepEqual(["a.txt", "old.txt", lock].map(path => text(root, path)), ["1", "1", before]);
  assert.equal(existsSync(join(root, "added.txt")), false);
  assert.equal(existsSync(join(root, "b.txt/inside")), true);
  assert.equal(hasPendingUpdate(root), false);
});

const stop = `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
  const [module, root, lock, files, stale, limit] = process.argv.slice(1); let count = 0;
  for (const name of ["mkdirSync", "writeFileSync", "renameSync", "rmSync"]) {
    const original = fs[name];
    fs[name] = (...values) => { if (++count > Number(limit)) process.exit(9); return original(...values); };
  }
  syncBuiltinESMExports();
  const { promote } = await import(module);
  promote(root, new Map(JSON.parse(files).map(([path, value]) => [path, Buffer.from(value)])), JSON.parse(stale), lock);`;

test("stopping the process at any step of an update leaves one whole version after recovery", t => {
  const [old, next] = [version({ "a.txt": "1", "b/b.txt": "1", "old.txt": "1" }), version({ "a.txt": "2", "b/b.txt": "2", "c/new.txt": "2" })];
  const contents = files => Object.fromEntries([...files].map(([path, bytes]) => [path, bytes.toString()]));
  const seen = new Set();
  let status = 9;
  for (let limit = 1; status === 9; limit++) {
    const root = folder(t, { "mine.txt": "mine" });
    apply(root, old);
    ({ status } = spawnSync(process.execPath, ["--input-type=module", "-e", stop, new URL("promotion.js", import.meta.url).href, root, lock,
      JSON.stringify(Object.entries(contents(next))), '["old.txt"]', String(limit)]));
    assert.ok([0, 9].includes(status), String(status));
    recover(root);
    const isNew = text(root, "a.txt") === "2";
    const expected = isNew ? next : old;
    for (const path of ["a.txt", "b/b.txt", "old.txt", "c/new.txt", lock]) {
      assert.equal(existsSync(join(root, path)) ? text(root, path) : undefined, contents(expected)[path], `${limit} ${path}`);
    }
    assert.equal(text(root, "mine.txt"), "mine");
    assert.equal(hasPendingUpdate(root), false);
    assert.deepEqual(planPromotion(root, next, lock).conflicts, []);
    seen.add(isNew);
  }
  assert.deepEqual([...seen].sort(), [false, true]);
});

test("recovery keeps what was edited after the interruption and refuses unknown folders", t => {
  const root = folder(t);
  apply(root, version({ "a.txt": "1", "b.txt": "1" }));
  const next = version({ "a.txt": "2", "b.txt": "2" });
  const files = JSON.stringify([...next].map(([path, bytes]) => [path, bytes.toString()]));
  const run = limit => spawnSync(process.execPath, ["--input-type=module", "-e", stop, new URL("promotion.js", import.meta.url).href, root, lock, files, "[]", String(limit)]);
  for (let limit = 1; text(root, "b.txt") !== "2"; limit++) {
    recover(root);
    run(limit);
  }
  writeFileSync(join(root, "a.txt"), "mine");
  assert.equal(recover(root), true);
  assert.deepEqual([text(root, "a.txt"), text(root, "b.txt")], ["mine", "1"]);
  assert.deepEqual(planPromotion(root, next, lock).conflicts.map(({ code, source, diff }) => [code, source, diff]), [["edited-file", "a.txt", "@@ -1 +1 @@\n-mine\n+2"]]);
  mkdirSync(join(root, ".transpiler-update"));
  writeFileSync(join(root, ".transpiler-update/notes.txt"), "mine");
  assert.throws(() => recover(root), { code: "invalid-output" });
  assert.equal(text(root, ".transpiler-update/notes.txt"), "mine");
});

test("a difference shows only the lines around each change", () => {
  const [before, after] = ["a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk", "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl"].map(value => Buffer.from(value));
  assert.equal(diff(before, after), "@@ -1 +1 @@\n a\n-b\n+B\n c\n d\n e\n@@ -9 +9 @@\n i\n j\n k\n+l");
  assert.equal(diff(before, Buffer.from(before.toString().replaceAll("\n", "\r\n"))), "");
  assert.equal(diff(Buffer.from([0]), after), null);
});

test("links and unsafe manifests are rejected", t => {
  const outside = folder(t, { "keep.txt": "keep" });
  const root = folder(t);
  symlinkSync(outside, join(root, "a"), "junction");
  assert.throws(() => planPromotion(root, version({ "a/keep.txt": "x" }), lock), { code: "invalid-output" });
  for (const path of ["../keep.txt", "a/../../keep.txt", "C:/keep.txt", "/keep.txt", "a\\..\\keep.txt"]) {
    writeFileSync(join(root, lock), JSON.stringify({ files: [{ path, sha256: digest(Buffer.from("keep")) }] }));
    assert.throws(() => planPromotion(root, version({ "b.txt": "x" }), lock), { code: "invalid-manifest" }, path);
  }
  assert.equal(text(outside, "keep.txt"), "keep");
});
