import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { digest, planPromotion, promote } from "./promotion.js";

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
  writeFileSync(join(root, "b.txt.transpiler-tmp"), "not mine");
  assert.throws(() => promote(root, next, stale, lock), error => error.code === "promotion-failed" && /was restored/.test(error.message));
  assert.deepEqual(["a.txt", "b.txt", "old.txt", lock].map(path => text(root, path)), ["1", "1", "1", before]);
  assert.equal(existsSync(join(root, "added.txt")), false);
  assert.equal(text(root, "b.txt.transpiler-tmp"), "not mine");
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
