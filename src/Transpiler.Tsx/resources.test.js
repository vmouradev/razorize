import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { convertResources } from "./resources.js";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "ui-resources-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { "package.json": manifest, ...others } = files;
  const all = { "package.json": JSON.stringify({ name: "lib", main: "index.tsx", license: "MIT", author: "Ana", ...manifest }), ...others };
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}
const convert = root => convertResources(root, { scope: "lib" });
const codes = result => result.diagnostics.map(item => item.code);
const svg = color => `<svg xmlns="http://www.w3.org/2000/svg"><path fill="${color}" d="M0 0h9v9z"/></svg>`;

test("identical resources are emitted once and same-named variants stay distinct", async t => {
  const root = fixture(t, {
    "index.tsx": `import "./a/a.css"; import one from "./a/icon.svg"; import two from "./b/icon.svg"; import copy from "./b/copy.svg";
      export function Icons({on}:{on:boolean}){return <p><img src={one}/><img src={on ? two : copy}/></p>}`,
    "a/a.css": ".a { background: url('icon.svg#x') } .b { background: url(../b/icon.svg) }",
    "a/icon.svg": svg("red"), "b/icon.svg": svg("blue"), "b/copy.svg": svg("red")
  });
  const result = await convert(root);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.isDistributable, true);
  assert.equal(result.resources.length, 2);
  const [red, blue] = result.resources;
  assert.deepEqual(red.sources.map(item => item.path), ["a/icon.svg", "b/copy.svg"]);
  assert.deepEqual(red.sources[0], { path: "a/icon.svg", license: "MIT", author: "Ana", package: "lib" });
  assert.deepEqual(blue.sources.map(item => item.path), ["b/icon.svg"]);
  assert.match(red.output, /^assets\/icon-[0-9a-f]{16}\.svg$/);
  assert.notEqual(red.output, blue.output);
  assert.match(red.sha256, /^[0-9a-f]{64}$/);
  const css = result.style.css;
  assert.ok(css.includes(`url("${red.output}#x")`), css);
  assert.ok(css.includes(`url("${blue.output}")`), css);
  const [first, second] = result.components[0].document.components[0].content[0].children;
  assert.deepEqual(first.attributes[0].value.expression, { kind: "literal", value: "_content/lib/" + red.output });
  assert.equal(second.attributes[0].value.expression.whenFalse.value, "_content/lib/" + red.output);
  assert.deepEqual(await convert(root), result);
});

test("distribution is blocked without a license that allows it", async t => {
  const files = { "index.tsx": 'import x from "./x.png"; export function A(){return <img src={x}/>}', "x.png": "png" };
  const run = async (manifest, extra = {}) => {
    const result = await convert(fixture(t, { ...files, "package.json": manifest, ...extra }));
    assert.equal(result.isDistributable, codes(result).length === 0);
    return result;
  };
  assert.deepEqual(codes(await run({ license: undefined })), ["missing-license"]);
  assert.deepEqual(codes(await run({ license: "UNLICENSED" })), ["license-review"]);
  assert.deepEqual(codes(await run({ license: "SEE LICENSE IN x" })), ["license-review"]);
  assert.deepEqual(codes(await run({ license: "MIT AND Custom-1" })), ["license-review"]);
  assert.deepEqual(codes(await run({ license: "(MIT OR Custom-1)" })), []);
  const own = await run({ license: undefined }, {
    "x.png.license": "SPDX-FileCopyrightText: 2024 Bia\nSPDX-License-Identifier: CC0-1.0\n", "LICENSE": "text"
  });
  assert.deepEqual(own.resources[0].sources[0], { path: "x.png", license: "CC0-1.0", author: "2024 Bia", package: "lib" });
  assert.deepEqual(own.notices.map(item => item.path), ["LICENSE"]);
  const notices = (await run({}, { "LICENSE": "text" })).notices;
  assert.deepEqual(notices, [{ package: "lib", path: "LICENSE", text: "text" }]);
});

test("fonts receive the scope and undeclared families are reported", async t => {
  const result = await convert(fixture(t, {
    "index.tsx": 'import "./x.css"; export function A(){return <i/>}', "f.woff2": "font",
    "x.css": `@font-face { font-family: Inter; src: url(f.woff2) format("woff2"), local("Arial") }
      :root { --font: "Inter", Brand; --word: Inter }
      .a { font-family: inter, "Inter Tight", sans-serif } .b { font: 600 16px/1.5 Inter, serif } .c { font-family: var(--font) }
      .d { font: 16px My Inter }`
  }));
  const { css } = result.style;
  assert.match(css, /font-family: "lib-Inter"; src: url\("assets\/f-/);
  assert.ok(css.includes('font-family: "lib-Inter", "Inter Tight", sans-serif'), css);
  assert.ok(css.includes('font: 600 16px/1.5 "lib-Inter", serif'), css);
  assert.ok(css.includes('var(--lib-font, "lib-Inter", Brand)'), css);
  assert.ok(css.includes("var(--lib-word, Inter)"), css);
  assert.ok(css.includes("font: 16px My Inter"), css);
  assert.deepEqual(result.style.inventory.fonts, { declared: ["Inter"], external: ["Brand", "Inter Tight", "My Inter"] });
  assert.deepEqual(result.diagnostics, []);
});

test("missing files, remote addresses and active SVG content are reported", async t => {
  const result = await convert(fixture(t, {
    "index.tsx": `import "./x.css"; import bad from "./bad.svg"; import gone from "./gone.png";
      export function A(){return <p><img src={bad}/><img src="https://example.com/a.png"/><img src="/local.png"/>
        <a href="https://example.com">ok</a><img src="data:image/png;base64,AA=="/></p>}
      export function B(){return <img src={gone}/>}`,
    "x.css": ".a { background: url(https://example.com/b.png) } .b { background: url(none.png) }",
    "bad.svg": '<svg onload="x()"><script>1</script><image href="//example.com/c.png"/><a href="java&#115;cript:x()"/></svg>'
  }));
  assert.equal(result.isDistributable, false);
  const has = (code, source) => assert.ok(result.diagnostics.some(item => item.code === code && item.source === source),
    code + " " + source + JSON.stringify(result.diagnostics));
  has("embedded-script", "bad.svg");
  has("external-url", "bad.svg");
  has("external-url", "index.tsx");
  has("external-url", "x.css");
  has("unresolved-resource", "index.tsx");
  has("unresolved-resource", "x.css");
  has("missing-import", "index.tsx");
  assert.equal(result.diagnostics.filter(item => item.code === "external-url" && item.source === "index.tsx").length, 1);
});

test("SVG identifiers are unique per component and keep their references", async t => {
  const icon = name => `export function ${name}(){return <svg aria-labelledby="t g"><title id="t">x</title><defs><linearGradient id="g"/></defs>
    <use href="#g"/><path fill="url(#g)" stroke="url('#other')"/></svg>}`;
  const result = await convert(fixture(t, {
    "index.tsx": icon("One") + icon("Two") + 'export function Three(){return <div id="g" aria-controls="g"/>}'
  }));
  const text = result.components[0].document.components.map(item => JSON.stringify(item.content));
  assert.ok(text[0].includes('"lib-index-One-t lib-index-One-g"') && text[0].includes('"#lib-index-One-g"') && text[0].includes('"url(#lib-index-One-g)"'), text[0]);
  assert.ok(text[0].includes("url('#other')"));
  assert.ok(text[1].includes('"url(#lib-index-Two-g)"') && !text[1].includes("One"));
  assert.ok(!text[2].includes("lib-"));
});

test("the resources command reports a failing status without touching the source", t => {
  const cli = fileURLToPath(new URL("./cli.js", import.meta.url));
  const root = fixture(t, { "index.tsx": 'import x from "./x.png"; export function A(){return <img src={x}/>}', "x.png": "png" });
  const run = (...args) => spawnSync(process.execPath, [cli, "resources", ...args], { input: "", encoding: "utf8" });
  const good = run(root, "--scope", "lib");
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).resources[0].sources[0].path, "x.png");
  assert.equal(run(root).status, 1);
});

test("unsupported files are reported and shadowed imports keep their local meaning", async t => {
  const result = await convert(fixture(t, {
    "index.tsx": `import "./x.css"; import clip from "./v.mp4"; import x from "./i.png";
      export function A({x}:{x:string}){return <img alt={x}/>}
      export function B({items}:{items:string[]}){return <p>{items.map(x => <img key={x} alt={x}/>)}</p>}
      export function C(){return <video src={clip}/>}`,
    "x.css": '.a { background: image-set(url(i.png) 1x, "i.png" 2x) }', "v.mp4": "v", "i.png": "i"
  }));
  assert.deepEqual(result.diagnostics.map(({ code, source, message }) => [code, source, message]), [
    ["unsupported-resource", "v.mp4", "This file type cannot be converted."],
    ["unresolved-resource", "x.css", "Resource 'i.png' must be resolved before distribution."]
  ]);
  assert.ok(!JSON.stringify(result.components[0].document.components).includes("_content"));
});

test("styles from several files are converted together in import order", async t => {
  const result = await convert(fixture(t, {
    "index.tsx": 'import "./z.css"; import { A } from "./card"; import "./last.css"; export { A };',
    "card.tsx": 'import "./a.css"; export function A(){return <i className="x"/>}',
    "z.css": ':root { --bg: white } @font-face { font-family: Inter; src: url(i.woff2) } @keyframes spin { to { top: 0 } }',
    "a.css": '.dark { --bg: black } .x { font-family: Inter; animation: spin 1s }',
    "last.css": '.x { color: red } @page { margin: 0 }', "i.woff2": "font"
  }));
  assert.deepEqual(result.style.sources, ["z.css", "a.css", "last.css"]);
  const { css } = result.style;
  assert.ok(css.includes("var(--lib-bg, black)"), css);
  assert.ok(css.includes('font-family: "lib-Inter"; animation: lib-spin 1s'), css);
  assert.ok(css.indexOf("animation: lib-spin") < css.indexOf("color: red"), css);
  assert.deepEqual(result.diagnostics.map(({ code, source, line }) => [code, source, line]), [["unsupported-at-rule", "last.css", 1]]);
});
