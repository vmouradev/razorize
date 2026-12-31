import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { convertStyles } from "./styles.js";

const flat = css => css.replace(/\s+/g, " ").replace(/\s*}/g, " }").trim();
const convert = (css, options) => convertStyles(css, { scope: "lib", ...options });
const mark = ':where([data-ui="lib"])';
const top = ':where([data-ui="lib"]:not([data-ui="lib"] *))';

test("component selectors keep specificity, order and pseudo-elements while matching only marked elements", async () => {
  const { css, diagnostics } = await convert(`
    button { color: red }
    .card > h1, .card p + p { margin: 0 }
    a:hover::before { content: "x" }
    ::placeholder { opacity: 1 }
    * { box-sizing: border-box }
    :where(.stack > :not(:last-child)) { margin: 1px }
    .menu { &:hover { color: blue } & > li { color: green } @media (width > 1px) { color: gray } }`);
  assert.deepEqual(diagnostics, []);
  const out = flat(css);
  let position = -1;
  for (const selector of [
    `button${mark} {`, `.card > h1${mark}, .card p + p${mark} {`, `a:hover${mark}::before {`,
    `${mark}::placeholder {`, `*${mark} {`, `:where(.stack > :not(:last-child))${mark} {`,
    `.menu${mark} {`, `&:hover${mark} {`, `& > li${mark} {`
  ]) {
    const next = out.indexOf(selector, position + 1);
    assert.ok(next > position, selector + "\n" + out);
    position = next;
  }
});

test("page styles reach component roots only through inheritance and expose replaceable tokens", async () => {
  const { css, inventory, diagnostics } = await convert(`
    :root { --accent: blue; color-scheme: light }
    :root[data-theme="dark"] { --accent: cyan }
    body { margin: 0; display: grid; color: var(--accent); font: 16px/1.5 sans-serif }
    button { color: var(--accent) }`);
  const out = flat(css);
  assert.deepEqual(diagnostics, []);
  assert.ok(out.includes(`:root ${top} { --accent: var(--lib-accent, blue); color-scheme: light }`), out);
  assert.ok(out.includes(`:root[data-theme="dark"] ${top} { --accent: var(--lib-accent, cyan) }`), out);
  assert.ok(out.includes(`body ${top} { color: var(--accent); font: 16px/1.5 sans-serif }`), out);
  assert.ok(out.indexOf("@layer lib.page.html") < out.indexOf("@layer lib.page.body"));
  assert.ok(out.indexOf("@layer lib.page.body") < out.indexOf(`button${mark}`));
  assert.deepEqual(inventory.tokens, [{
    name: "--accent", override: "--lib-accent", values: [
      { selector: ":root", conditions: [], value: "blue" },
      { selector: ':root[data-theme="dark"]', conditions: [], value: "cyan" }
    ]
  }]);
  assert.deepEqual(inventory.pageStyles.map(item => item.property), ["margin", "display"]);
});

test("theme selectors without an element also apply from an ancestor of the library", async () => {
  const { css, inventory } = await convert(
    ":root{--bg:white}.dark{--bg:black}.card{--bg:gray}.dark .card{color:white}", { classes: ["card"] });
  const out = flat(css);
  assert.ok(out.includes(`.dark ${top}`), out);
  assert.ok(out.includes(`.dark${mark}`), out);
  assert.ok(!out.includes(`.card ${top}`), out);
  assert.ok(out.includes(`.dark .card${mark}`), out);
  assert.deepEqual(inventory.themes, [".dark"]);
});

test("layers and animations cannot collide with names used by the consumer", async () => {
  const { css, inventory } = await convert(`
    @layer reset, ui;
    @layer reset { html { line-height: 1.5 } * { margin: 0 } }
    @layer ui { .a { animation: spin 1s linear, fade 2s } .b { animation: var(--motion) } }
    :root { --motion: spin 3s; --label: spin }
    @keyframes spin { from { opacity: 0 } to { opacity: 1 } }
    @keyframes fade { 50% { opacity: .5 } }`);
  const out = flat(css);
  assert.ok(out.includes("@layer lib.reset, lib.ui"), out);
  assert.ok(out.includes("animation: lib-spin 1s linear, lib-fade 2s"), out);
  assert.ok(out.includes("--motion: var(--lib-motion, lib-spin 3s)"), out);
  assert.ok(out.includes("--label: var(--lib-label, spin)"), out);
  assert.ok(out.includes("@keyframes lib-spin { from { opacity: 0 } to { opacity: 1 } }"), out);
  assert.deepEqual(inventory.keyframes, ["spin", "fade"]);
  assert.ok(out.includes("@layer lib.page.html { @layer reset { html " + top), out);
});

test("quoted animations, mixed theme rules and image sets are not lost silently", async () => {
  const { css, diagnostics } = await convert(`:root { --a: 1 }
    .dark { --a: 2; color: red; margin: 0 }
    .x { animation-name: "spin"; background: image-set("x.png" 1x) }
    @keyframes "spin" { to { top: 0 } }`);
  const out = flat(css);
  assert.ok(out.includes(`.dark ${top} { --a: var(--lib-a, 2); color: red }`), out);
  assert.ok(out.includes('animation-name: "lib-spin"'), out);
  assert.deepEqual(diagnostics.map(item => item.code), ["unresolved-resource"]);
});

test("conditions, states and resources are listed", async () => {
  const { inventory } = await convert(`
    @media (max-width: 600px) { .a:hover { color: red } }
    @media (prefers-color-scheme: dark) { :root { --x: 1 } }
    @container (width > 1px) { .a:disabled { background: url("data:image/png;base64,AA==") } }`);
  assert.deepEqual(inventory.conditions,
    ["@media (max-width: 600px)", "@media (prefers-color-scheme: dark)", "@container (width > 1px)"]);
  assert.deepEqual(inventory.states, [":disabled", ":hover"]);
  assert.deepEqual(inventory.tokens[0].values[0].conditions, ["@media (prefers-color-scheme: dark)"]);
});

test("styles that cannot be isolated or preserved are diagnosed at their source", async () => {
  const cases = {
    ":is(html, .a) { color: red }": "unscopable-selector",
    "::view-transition-old(root) { color: red }": "unscopable-selector",
    ":host { color: red }": "unscopable-selector",
    ".a :deep(.b) { color: red }": "unscopable-selector",
    ":root { &.dark { --a: 1 } }": "unsupported-nesting",
    "html { font-size: 62.5% }": "root-font-size",
    "body { color: red !important }": "important-page-style",
    "body { all: unset }": "unsupported-page-style",
    "@import './other.css';": "unsupported-at-rule",
    "@page { margin: 0 }": "unsupported-at-rule",
    "@property --size { syntax: '*'; inherits: false }": "global-property",
    "@font-face { font-family: X; src: url(x.woff2) }": "unresolved-resource",
    ".a { background: url(./x.png) }": "unresolved-resource",
    ":root { --a: 1; --lib-a: 2 }": "token-collision",
  };
  for (const [css, code] of Object.entries(cases)) {
    const { diagnostics } = await convert("\n" + css);
    assert.ok(diagnostics.some(item => item.code === code && item.line === 2), css + JSON.stringify(diagnostics));
  }
  await assert.rejects(convert(".a {"), { code: "invalid-css", line: 1 });
  await assert.rejects(convert(".a{}", { scope: "a b" }), { code: "option" });
});

test("Tailwind classes compile with the pinned version and share the same isolation", async () => {
  const source = '@import "tailwindcss";\n@theme { --color-brand: #154dca }';
  const { css, inventory, diagnostics } = await convert(source,
    { classes: ["bg-brand", "md:p-4", "hover:bg-brand", "animate-spin", "missing-class"] });
  assert.deepEqual(diagnostics, []);
  const out = flat(css);
  assert.ok(out.includes(`.bg-brand${mark}`), out);
  assert.ok(out.includes(`.hover\\:bg-brand:hover${mark}`), out);
  assert.ok(out.includes("var(--lib-color-brand, #154dca)"), out);
  assert.ok(out.includes("lib-spin 1s linear infinite"), out);
  assert.ok(!/(^|[},;]) ?(html|body|\*|button)[ ,{]/.test(out), out);
  assert.equal(inventory.tailwind, "4.3.5");
  assert.deepEqual(inventory.unmatchedClasses, ["missing-class"]);
  const plugin = await convert('@import "tailwindcss";\n@plugin "./x.js";');
  assert.equal(plugin.diagnostics[0].code, "unsupported-tailwind");
});

test("the command combines CSS with classes from component documents", () => {
  const cli = fileURLToPath(new URL("./cli.js", import.meta.url));
  const document = execFileSync(process.execPath, [cli, "--component"], {
    encoding: "utf8", input: `export function A({on}:{on:boolean}){return <i className={on ? "p-4 a" : "p-2"}/>}
      export function B({className}:{className:string}){return <i className={className}/>}`
  });
  const run = (args, input) => {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input });
    return { ...JSON.parse(result.stdout || result.stderr), status: result.status };
  };
  const result = run(["--styles", "--scope", "lib"], JSON.stringify({ css: '@import "tailwindcss";', components: JSON.parse(document) }));
  assert.equal(result.status, 1);
  assert.deepEqual(result.inventory.classes, ["a", "p-2", "p-4"]);
  assert.ok(result.css.includes(".p-4"));
  assert.deepEqual(result.diagnostics.map(item => item.code), ["dynamic-class"]);
  assert.equal(run(["--styles"], "{}").code, "option");
});

test("inherit on the outermost element keeps the page style of the library", async () => {
  const { css } = await convertStyles(`body { font: italic 600 16px/1.5 Inter, sans-serif; color: red } @media print { body { color: blue } }
    button { font: inherit; font-weight: 700 } a { color: inherit } b { cursor: inherit }`, { scope: "ui" });
  assert.match(css, /--_ui-font-style: italic;\s*--_ui-font-weight: 600;\s*--_ui-font-size: 16px;\s*--_ui-line-height: 1\.5;\s*--_ui-font-family: Inter, sans-serif/);
  assert.match(css, /@media print[^}]*--_ui-color: blue/);
  assert.match(css, /font: inherit;\s*font-style: var\(--_ui-font-style, inherit\);[^}]*font-family: var\(--_ui-font-family, inherit\);\s*font-weight: 700/);
  assert.match(css, /color: var\(--_ui-color, inherit\)/);
  assert.match(css, /cursor: inherit/);
  assert.match(css, /:where\(\[data-ui="ui"\] \[data-ui="ui"\]\) \{[^}]*--_ui-color: initial/);
  assert.doesNotMatch((await convertStyles("body { color: red } a { top: 0 }", { scope: "ui" })).css, /--_ui/);
});

test("shared CSS resource scanning ignores strings, comments, fragments and data URIs while catching real URLs", async () => {
  const safe = await convert(`
    /* @import "./ignored.css"; url(./ignored.png) */
    .a {
      mask: url(#mask);
      clip-path: url("#mask");
      filter: url('#mask');
      mask-image: url( #mask );
      background: /* url(./comment.png) */ url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>"), image-set("data:image/png;base64,AA==" 1x, url('#shape') 2x);
      content: "url(./not-a-url.png)";
    }`);
  assert.deepEqual(safe.diagnostics, []);
  assert.deepEqual(safe.inventory.resources, []);
});
