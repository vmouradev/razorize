import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = import.meta.dirname;
const digest = data => createHash("sha256").update(data).digest("hex");
const inventory = JSON.parse(await readFile(join(root, "inventory.json"), "utf8"));

export function environment() {
  const keys = ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "PATH", "LANG"];
  return Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]));
}

function sourcePaths() {
  const files = new Set(["inventory.json", "package.json", "package-lock.json", "bundle.js", "prepare.js", ...inventory.resources]);
  for (const item of inventory.catalogs) {
    files.add(item.entry);
    for (const location of Object.values(item.components)) files.add(location.split("#")[0]);
  }
  for (const file of files) {
    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.[a-z]+$/.test(file)) {
      throw new Error("Invalid inventory path: " + file);
    }
  }
  return [...files].sort();
}

export async function fingerprint() {
  const sources = {};
  for (const file of sourcePaths()) sources[file] = digest(await readFile(join(root, file)));
  return { revision: inventory.revision, sources };
}

export function checkInventory(actual) {
  assert.deepEqual(actual, lock, "Catalog revision mismatch. Review the source inventory.");
}

const lock = JSON.parse(await readFile(join(root, "sources.lock.json"), "utf8"));

export async function buildCatalogs() {
  checkInventory(await fingerprint());
  const parent = resolve(tmpdir());
  const work = await mkdtemp(join(parent, "ui-catalogs-"));
  try {
    for (const file of sourcePaths()) {
      const target = join(work, file);
      await mkdir(dirname(target), { recursive: true });
      const bytes = await readFile(join(root, file));
      assert.equal(digest(bytes), lock.sources[file], "Changed during preparation: " + file);
      await writeFile(target, bytes);
    }
    execFileSync(process.execPath, [join(root, "bundle.js")], {
      cwd: work, env: environment(), timeout: 60000
    });
    const files = {};
    const hashes = {};
    for (const { technology } of inventory.catalogs) {
      const app = await readFile(join(work, "dist", technology, "app.js"));
      const html = await readFile(join(work, "index.html"));
      const css = await readFile(join(work, "theme.css"));
      files[technology] = { "index.html": html, "theme.css": css, "app.js": app };
      for (const [name, bytes] of Object.entries(files[technology])) {
        hashes[technology + "/" + name] = digest(bytes);
      }
    }
    return { files, hashes };
  } finally {
    assert.equal(dirname(work), parent);
    await rm(work, { recursive: true, force: true });
  }
}
