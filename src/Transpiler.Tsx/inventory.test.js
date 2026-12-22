import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "ui-inventory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return root;
}

function inspect(root, selection = [], status = 0) {
  const cli = fileURLToPath(new URL("./cli.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "inspect", root,
    ...selection.flatMap(name => ["--select", name])], { input: "", encoding: "utf8" });
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

const library = {
  "package.json": '{"name":"kit","version":"1.2.0","exports":"./src/index.ts"}',
  "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}',
  "src/index.ts": 'export { Button as Action } from "@/button"; export * from "./more";',
  "src/button.tsx": 'import "./base.css"; throw Error("never run"); export const Button = () => <button/>;',
  "src/more.ts": 'import "./base.css"; export function Card() {}',
  "src/base.css": 'button { background: url("./dot.svg") }',
  "src/dot.svg": "<svg/>"
};

test("inventory is portable, versioned and deduplicates shared assets", t => {
  const root = fixture(t, library);
  const report = inspect(root);
  assert.deepEqual(report, inspect(fixture(t, library)));
  assert.equal(report.version, "1.2.0");
  assert.deepEqual(report.exports, ["Action", "Card"]);
  assert.equal(report.modules.length, 5);
  for (const item of report.modules) {
    assert.equal(item.bytes, Buffer.byteLength(library[item.id]));
    assert.match(item.revision, /^[a-f0-9]{64}$/);
    assert.ok(item.reader && item.evidence);
  }
  writeFileSync(join(root, "src/dot.svg"), "<svg>changed</svg>");
  assert.notEqual(inspect(root).revision, report.revision);
});

test("selection follows aliases and asset edges without unrelated reexports", t => {
  const root = fixture(t, library);
  const report = inspect(root, ["Action"]);
  assert.deepEqual(report.modules.map(m => m.id), [
    "src/base.css", "src/button.tsx", "src/dot.svg", "src/index.ts"
  ]);
  assert.deepEqual(report.modules.at(-1).dependencies, ["src/button.tsx"]);
  assert.equal(inspect(root, ["Missing"], 1).diagnostics[0].code, "unknown-export");
});

test("cycles, missing imports, ambiguous exports and distinct installed versions", t => {
  const root = fixture(t, {
    "index.js": 'export * from "./a"; export * from "./b";',
    "a/index.js": 'import "./loop"; import "lib"; export const X = 1;',
    "a/loop.js": 'import "./index"; import "./absent";',
    "b/index.js": 'import "lib"; export const X = 2;',
    "a/node_modules/lib/package.json": '{"version":"1.0.0"}',
    "b/node_modules/lib/package.json": '{"version":"2.0.0"}',
    "a/node_modules/lib/index.js": "",
    "b/node_modules/lib/index.js": ""
  });
  const report = inspect(root, [], 1);
  assert.deepEqual(report.diagnostics.map(d => d.code).sort(),
    ["ambiguous-export", "cycle", "missing-import", "version-conflict"]);
  assert.equal(report.modules.filter(m => m.id.endsWith("lib/index.js")).length, 2);
});

test("refuses traversal, external links and remote imports", t => {
  const outside = fixture(t, { "secret.js": "export const secret = true;" });
  const root = fixture(t, {
    "index.js": 'import "../escape"; import "./link/secret.js"; import "https://example.org/ui";'
  });
  symlinkSync(outside, join(root, "link"), "junction");
  const report = inspect(root, [], 1);
  assert.deepEqual(report.diagnostics.map(d => d.code).sort(),
    ["outside-root", "outside-root", "remote-import"]);
  assert.equal(report.modules.length, 1);
});
