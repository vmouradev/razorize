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

test("repeated visits keep each diagnostic once in first occurrence order", t => {
  const root = fixture(t, {
    "index.js": 'export {A} from "./m"; export {B} from "./m"; import "./absent";',
    "m.js": 'import "./absent"; import "./another"; export const A=1, B=2;'
  });
  assert.deepEqual(inspect(root, [], 1).diagnostics, [
    { code: "missing-import", source: "m.js", detail: "./absent" },
    { code: "missing-import", source: "m.js", detail: "./another" },
    { code: "missing-import", source: "index.js", detail: "./absent" }
  ]);
});

test("asset suffixes are stripped in CSS and markup but retained in script imports", t => {
  const root = fixture(t, {
    "index.js": 'import "./base.css"; import "./page.html"; import "./view.vue"; import "./i.svg#x";',
    "base.css": 'a { src: url("f.eot?#iefix"); background: url(i.svg#x) }',
    "page.html": '<img src="i.svg#x"><link href="base.css?v=2">',
    "view.vue": '<template><img src="i.svg?v=1#x"><link href="base.css#y"></template>',
    "f.eot": "",
    "i.svg": "<svg/>"
  });
  const report = inspect(root, [], 1);
  assert.deepEqual(report.diagnostics, [
    { code: "missing-import", source: "index.js", detail: "./i.svg#x" }
  ]);
  const dependencies = id => report.modules.find(m => m.id === id).dependencies;
  assert.deepEqual(dependencies("base.css"), ["f.eot", "i.svg"]);
  assert.deepEqual(dependencies("page.html"), ["base.css", "i.svg"]);
  assert.deepEqual(dependencies("view.vue"), ["base.css", "i.svg"]);
});

test("selection drops only imports used exclusively by unselected local exports", t => {
  const files = {
    "index.js": 'import {A} from "./a"; import {B} from "./b"; export {A}; export {B};',
    "a.js": "export const A = 1;",
    "b.js": "export const B = 2;"
  };
  const root = fixture(t, files);
  assert.deepEqual(inspect(root, ["A"]).modules.map(m => m.id), ["a.js", "index.js"]);
  assert.deepEqual(inspect(root).modules.map(m => m.id), ["a.js", "b.js", "index.js"]);
  const shared = fixture(t, {
    ...files,
    "index.js": files["index.js"] + ' const copy = B; import "./effects"; import * as ns from "./ns"; export {ns};',
    "effects.js": "",
    "ns.js": ""
  });
  assert.deepEqual(inspect(shared, ["A"]).modules.map(m => m.id),
    ["a.js", "b.js", "effects.js", "index.js", "ns.js"]);
});

test("a cyclic import through the entry can request a different export", t => {
  const root = fixture(t, {
    "index.js": 'import {A} from "./a"; import {B} from "./b"; export {A, B};',
    "a.js": 'import {B} from "./index"; export const A = () => B;',
    "b.js": "export const B = 2;"
  });
  const report = inspect(root, ["A"], 1);
  assert.deepEqual(report.modules.map(m => m.id), ["a.js", "b.js", "index.js"]);
  assert.deepEqual(report.modules.at(-1).dependencies, ["a.js", "b.js"]);
  assert.deepEqual(report.diagnostics, [{ code: "cycle", source: "a.js", detail: "index.js" }]);
});

test("cycle detection uses the combined dependencies of distinct exports", t => {
  const root = fixture(t, {
    "index.js": 'export {Q} from "./b"; export {A1} from "./a";',
    "b.js": 'import {A2} from "./a"; export const Q = () => A2;',
    "a.js": 'import {Q} from "./b"; export {Q as A1}; export const A2 = 1;'
  });
  assert.deepEqual(inspect(root, [], 1).diagnostics,
    [{ code: "cycle", source: "a.js", detail: "b.js" }]);
  assert.deepEqual(inspect(root, ["Q"]).diagnostics, []);
});

test("a side effect import back to a named module reports one cycle", t => {
  const root = fixture(t, {
    "index.js": 'export {X} from "./a";',
    "a.js": 'import "./loop"; export const X = 1;',
    "loop.js": 'import "./a";'
  });
  assert.deepEqual(inspect(root, ["X"], 1).diagnostics,
    [{ code: "cycle", source: "loop.js", detail: "a.js" }]);
});

test("remote asset diagnostics retain distinct query strings", t => {
  const root = fixture(t, {
    "index.css": '@import "https://example.org/css?family=A"; @import "https://example.org/css?family=B";'
  });
  assert.deepEqual(inspect(root, [], 1).diagnostics.map(d => d.detail),
    ["https://example.org/css?family=A", "https://example.org/css?family=B"]);
});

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

test("the same package version installed twice is read once, unless its dependencies differ", t => {
  const install = (parent, version, text) => ({
    [`${parent}/node_modules/c/package.json`]: JSON.stringify({ name: "c", version, main: "index.jsx" }),
    [`${parent}/node_modules/c/index.jsx`]: text
  });
  const files = second => ({
    "index.js": 'export { A } from "./a/a"; export { B } from "./b/b";',
    "a/a.jsx": 'import { C } from "c"; export function A() { return <C/>; }',
    "b/b.jsx": 'import { C } from "c"; export function B() { return <C/>; }',
    ...install("a", "1.0.0", "export function C() { return <i/>; }"), ...second
  });
  const same = inspect(fixture(t, files(install("b", "1.0.0", "export function C() { return <i/>; }"))));
  const of = report => report.modules.filter(item => item.id.includes("/c/")).map(item => item.id);
  assert.deepEqual(of(same), ["a/node_modules/c/index.jsx"]);
  assert.deepEqual(same.modules.find(item => item.id === "b/b.jsx").dependencies, ["a/node_modules/c/index.jsx"]);
  assert.equal(of(inspect(fixture(t, files(install("b", "2.0.0", "export function C() { return <i/>; }"))), [], 1)).length, 2);
  assert.equal(of(inspect(fixture(t, files(install("b", "1.0.0", "export function C() { return <b/>; }"))))).length, 2);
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

test("Vue, HTML and CSS references share a single local image", t => {
  const root = fixture(t, {
    "index.ts": 'export { default as Tile } from "./Tile.vue";',
    "Tile.vue": '<script setup>import "./card.html"</script><style>@import "./base.css";</style>',
    "card.html": '<img src="icon.png">',
    "base.css": 'div { background: url(icon.png) }',
    "icon.png": "data"
  });
  const report = inspect(root, ["Tile"]);
  assert.deepEqual(report.modules.map(m => m.reader), ["vue", "css", "html", "asset", "ts"]);
});

test("ambiguous module paths and missing named imports are reported", t => {
  const root = fixture(t, {
    "index.js": 'import "./button"; import { Missing } from "./labels";',
    "button.ts": "",
    "button.js": "",
    "labels.js": "export const Label = 'label';"
  });
  assert.deepEqual(inspect(root, [], 1).diagnostics.map(d => d.code).sort(),
    ["ambiguous-module", "missing-export"]);
});

test("a manifest link cannot redirect inspection outside the library", t => {
  const outside = fixture(t, { "package.json": '{"main":"secret.js"}' });
  const root = fixture(t, { "index.js": 'import "pkg";' });
  symlinkSync(outside, join(root, "node_modules"), "junction");
  assert.equal(inspect(root, [], 1).diagnostics[0].code, "outside-root");
});

test("selection ignores unresolved siblings and type-only imports", t => {
  const root = fixture(t, {
    "index.ts": 'export { A } from "./a"; export { B } from "./absent";',
    "a.ts": 'import { type Props } from "./types"; export const A = 1;'
  });
  assert.deepEqual(inspect(root, ["A"]).diagnostics, []);
  assert.deepEqual(inspect(root, [], 1).diagnostics.map(d => d.detail), ["./absent"]);
});

test("diamond reexports identify the same declaration through both paths", t => {
  const root = fixture(t, {
    "index.ts": 'export * from "./a"; export * from "./b";',
    "a.ts": 'export * from "./shared";',
    "b.ts": 'export { X } from "./shared";',
    "shared.ts": "export const X = 1;"
  });
  assert.deepEqual(inspect(root).exports, ["X"]);
});

test("package exports restrict subpaths even if a private file exists", t => {
  const root = fixture(t, {
    "index.js": 'import "kit/private";',
    "node_modules/kit/package.json": '{"exports":{".":"./public.js"}}',
    "node_modules/kit/private.js": ""
  });
  assert.equal(inspect(root, [], 1).diagnostics[0].code, "unexported-path");
});

test("CSS imports accept url syntax and declarations expose destructured bindings", t => {
  const root = fixture(t, {
    "index.js": 'import "./main.css"; export const { Button, Card: [Panel] } = kit;',
    "main.css": "@import url(theme.css);",
    "theme.css": ""
  });
  assert.deepEqual(inspect(root).exports, ["Button", "Panel"]);
});

test("subpath patterns map imports to public package files", t => {
  const root = fixture(t, {
    "index.js": 'import "kit/components/Button";',
    "node_modules/kit/package.json": '{"exports":{"./components/*":"./dist/*.js"}}',
    "node_modules/kit/dist/Button.js": ""
  });
  assert.equal(inspect(root).modules[1].id, "node_modules/kit/dist/Button.js");
});

test("reexporting an imported alias preserves its declaration identity", t => {
  const root = fixture(t, {
    "index.js": 'export * from "./a"; export * from "./b";',
    "a.js": 'import { X as Y } from "./shared"; export { Y as X };',
    "b.js": 'export { X } from "./shared";',
    "shared.js": "export const X = 1;"
  });
  assert.deepEqual(inspect(root).exports, ["X"]);
});

test("failed wildcard discovery explains an unavailable selection", t => {
  const root = fixture(t, { "index.js": 'export * from "./absent";' });
  assert.deepEqual(inspect(root, ["A"], 1).diagnostics.map(d => d.code).sort(),
    ["missing-import", "unknown-export"]);
});
