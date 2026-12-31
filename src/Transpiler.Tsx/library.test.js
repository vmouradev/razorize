import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { convertLibrary } from "./library.js";

const cli = fileURLToPath(new URL("cli.js", import.meta.url));
const approve = () => [];

function folder(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "ui-library-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

function tree(root) {
  return Object.fromEntries(readdirSync(root, { recursive: true }).filter(path => statSync(join(root, path)).isFile())
    .map(path => [path.replaceAll("\\", "/"), readFileSync(join(root, path), "base64")]).sort(([a], [b]) => a < b ? -1 : 1));
}

function convert(source, output, name = "MinhaUI", ...flags) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "convert", source, "--out", output, "--name", name, ...flags]);
    let text = "";
    child.stdout.on("data", data => { text += data; });
    child.stderr.on("data", data => { text += data; });
    child.on("error", reject);
    child.on("close", status => resolve({ status, ...JSON.parse(text) }));
  });
}

const svg = color => `<svg xmlns="http://www.w3.org/2000/svg"><path fill="${color}" d="M0 0h9v9z"/></svg>`;
const library = {
  "package.json": '{"name":"sample","version":"1.0.0","main":"index.ts","license":"MIT","author":"Ana"}',
  LICENSE: "MIT License text",
  "index.ts": 'export { default as Card, Pill as Tag } from "./card"; export { default as Panel } from "./panel"; export { Pill } from "./card";',
  "card.tsx": `import type { ReactNode } from "react"; import { useState } from "react"; import "./card.css"; import icon from "./icon.svg";
    export default function Anything({title, open, items, onClose, onOpenChange, size = "sm", children}: {title: string; open: boolean;
      items: string[]; onClose: () => void; onOpenChange: (value: boolean) => void; size?: "sm" | "lg"; children: ReactNode}) {
      const [on, setOn] = useState(false);
      return <div className="card" title={size} hidden={open} onClick={onClose}><Icon/><img src={icon} alt={title}/>
        <button aria-pressed={on} onClick={() => setOn(!on)}>{title}</button>
        <button onClick={() => onOpenChange(!open)}>x</button>{items.map(item => <b key={item}>{item}</b>)}{children}</div>;
    }
    export function Pill({text}: {text: string}) { return <span className="pill">{text}<Icon/></span>; }
    function Icon() { return <svg><linearGradient id="g"/><path fill="url(#g)"/></svg>; }`,
  "panel.tsx": `export default function Panel() { return <section><Icon/></section>; }
    function Icon() { return <svg><linearGradient id="g"/><circle fill="url(#g)"/></svg>; }`,
  "card.css": ":root { --accent: red } .card { color: var(--accent); background: url(icon.svg) } .pill { color: blue }",
  "icon.svg": svg("red")
};

test("two clean destinations receive the same library, which builds without the source", { concurrency: true }, async t => {
  const source = folder(t, library);
  const outputs = [folder(t), join(folder(t), "new", "library")];
  const results = await Promise.all(outputs.map(output => convert(source, output)));
  for (const result of results) {
    assert.equal(result.status, 0, JSON.stringify(result.diagnostics));
    assert.equal(result.isPromoted, true);
    assert.equal(result.isDistributable, true);
    assert.deepEqual(result.totals, { exports: 4, complete: 4, blocked: 0 });
  }
  const files = tree(outputs[0]);
  assert.deepEqual(tree(outputs[1]), files);
  const text = path => Buffer.from(files[path], "base64").toString();
  assert.ok(!Object.keys(files).some(path => /(?:^|\/)(?:bin|obj)\//.test(path)));
  const content = Object.keys(files).map(text).join("\n");
  for (const path of [source, ...outputs, tmpdir()]) {
    assert.ok(!content.includes(path) && !content.includes(path.replaceAll("\\", "/")), path);
  }
  const names = Object.keys(files).filter(path => path.endsWith(".razor") && path.startsWith("src/")).map(path => path.split("/").at(-1));
  assert.deepEqual(names, ["Card.razor", "CardIcon.razor", "PanelIcon.razor", "Panel.razor", "Pill.razor", "Tag.razor"].sort());
  assert.ok(text("src/MinhaUI/Components/Panel.razor").includes("<PanelIcon"));
  assert.ok(text("src/MinhaUI/Components/PanelIcon.razor").includes("circle"));
  assert.ok(text("src/MinhaUI/Components/PanelIcon.razor").includes("minha-ui-panel-Icon-g"));
  assert.ok(text("src/MinhaUI/Components/CardIcon.razor").includes("minha-ui-card-Icon-g"));
  assert.match(text("THIRD-PARTY-NOTICES.txt"), /License: MIT[\s\S]*card\.tsx[\s\S]*MIT License text/);
  const lock = JSON.parse(text("source.lock.json"));
  assert.deepEqual(lock.files.map(item => item.path), Object.keys(files).filter(path => path !== "source.lock.json"));
  assert.ok(lock.source.modules.some(item => item.path === "card.tsx"));

  writeFileSync(join(outputs[0], "mine.txt"), "mine");
  writeFileSync(join(outputs[0], "README.md"), "edited");
  const edited = await convertLibrary(source, { output: outputs[0], name: "MinhaUI", compile: approve });
  assert.equal(edited.exitCode, 1);
  assert.deepEqual(edited.diagnostics.map(item => [item.code, item.source]), [["edited-file", "README.md"]]);
  assert.equal(readFileSync(join(outputs[0], "README.md"), "utf8"), "edited");
  assert.equal(readFileSync(join(outputs[0], "mine.txt"), "utf8"), "mine");
});

test("unsupported exports are counted and reported without entering the library", async t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.tsx"}',
    "index.tsx": `import { useEffect, useRef } from "react"; import { Other } from "remote-ui";
      export function Good() { return <p>ok</p>; }
      export function Focus() { const ref = useRef<HTMLInputElement>(null); useEffect(() => ref.current?.focus()); return <input ref={ref}/>; }
      export function Remote() { return <img src="https://example.com/a.png"/>; }
      export function Outer() { return <Other/>; }
      export const size = 3;`
  });
  const output = folder(t);
  const result = await convert(source, output);
  assert.equal(result.status, 2, JSON.stringify(result.diagnostics));
  assert.equal(result.isPromoted, true);
  assert.equal(result.isDistributable, false);
  assert.deepEqual(result.totals, { exports: 5, complete: 1, blocked: 4 });
  const codes = Object.fromEntries(result.exports.map(item => [item.export, item.diagnostics.map(({ code }) => code)]));
  assert.deepEqual(codes.Good, []);
  assert.ok(codes.Focus.includes("unknown-hook"), codes.Focus);
  assert.deepEqual(codes.Remote, ["external-url"]);
  assert.deepEqual(codes.Outer, ["external-component"]);
  assert.deepEqual(codes.size, ["not-a-component"]);
  assert.deepEqual(readdirSync(join(output, "src/MinhaUI/Components")), ["Good.razor"]);
});

test("animations use a local module, keep their names isolated and are refused without JavaScript", async t => {
  const source = folder(t, {
    "package.json": '{"name":"motion","main":"index.js","license":"MIT"}',
    "index.js": 'import "./ui.html"; import "./ui.css"; import "./ui.js";',
    "ui.css": "@keyframes spin { to { rotate: 1turn } } .a { animation: spin 1s }",
    "ui.html": '<template id="still"><i style="animation: spin 2s; color: red"></i></template><template id="active"><button><b></b></button></template>',
    "ui.js": `import html from "./ui.html"; const page = new DOMParser().parseFromString(html, "text/html");
      const button = page.getElementById("active").content.firstElementChild.cloneNode(true); const mark = button.querySelector("b");
      button.addEventListener("click", () => mark.animate({ opacity: [0, 1] }, 200)); document.body.append(button);`
  });
  const [output, plain] = [folder(t), folder(t)];
  const full = await convertLibrary(source, { output, name: "MinhaUI", compile: approve });
  assert.deepEqual([full.exitCode, full.totals.complete], [0, 2], JSON.stringify(full));
  const read = (root, path) => readFileSync(join(root, "src/MinhaUI", path), "utf8");
  assert.match(read(output, "Components/Still.razor"), /animation: minha-ui-spin 2s; color: red/);
  assert.match(read(output, "Components/Active.razor"), /"import", "\.\/_content\/minha-ui\/motion\.js"/);
  assert.match(read(output, "wwwroot/motion.js"), /export function animate/);
  const license = readFileSync(new URL("../../LICENSE", import.meta.url), "utf8").replaceAll("\r\n", "\n").trim();
  assert.ok(readFileSync(join(output, "THIRD-PARTY-NOTICES.txt"), "utf8").includes(`Razorize (wwwroot/motion.js)\n\n${license}`));

  const restricted = await convertLibrary(source, { output: plain, name: "MinhaUI", isScriptAllowed: false, compile: approve });
  assert.equal(restricted.exitCode, 2);
  assert.doesNotMatch(readFileSync(join(plain, "THIRD-PARTY-NOTICES.txt"), "utf8"), /Razorize \(wwwroot\/motion\.js\)/);
  assert.deepEqual(restricted.exports.map(item => [item.export, item.conversion, item.diagnostics.map(({ code }) => code)]),
    [["Active", "blocked", ["script-required"]], ["Still", "complete", []]]);
  assert.equal(existsSync(join(plain, "src/MinhaUI/wwwroot/motion.js")), false);
});

test("gestures compile, use the local module and are refused without JavaScript", async t => {
  const source = folder(t, {
    "package.json": '{"name":"gestures","main":"index.tsx","license":"MIT"}',
    "index.tsx": `import { useRef } from "react"; import { motion, useSpring } from "motion/react";
      export function Magnet() { const x = useSpring(0, { stiffness: 150, damping: 15 });
        return <motion.b style={{ x }} onPointerMove={event => x.set(event.clientX)} onPointerLeave={() => x.set(0)}/>; }
      export function Slider({ onGrab, onDrop }: { onGrab?: () => void; onDrop?: () => void }) { const area = useRef<HTMLDivElement>(null);
        return <div ref={area}><motion.i drag dragConstraints={area} onDragStart={() => onGrab?.()} onDragEnd={() => onDrop?.()}/></div>; }`
  });
  const [output, plain] = [folder(t), folder(t)];
  const full = await convertLibrary(source, { output, name: "MinhaUI" });
  assert.deepEqual([full.exitCode, full.totals.complete, full.isPromoted], [0, 2, true], JSON.stringify(full));
  const read = path => readFileSync(join(output, "src/MinhaUI", path), "utf8");
  assert.match(read("Components/Slider.razor"), /0 => OnGrab\.InvokeAsync\(\)[\s\S]*1 => OnDrop\.InvokeAsync\(\)/);
  assert.match(read("wwwroot/motion.js"), /export function attach/);
  const restricted = await convertLibrary(source, { output: plain, name: "MinhaUI", isScriptAllowed: false, compile: approve });
  assert.deepEqual(restricted.exports.map(item => [item.export, item.conversion, item.diagnostics.map(({ code }) => code)]),
    [["Magnet", "blocked", ["script-required"]], ["Slider", "blocked", ["script-required"]]]);
});

test("a failed build keeps the previous version", async t => {
  const source = folder(t, library);
  const output = folder(t);
  assert.equal((await convertLibrary(source, { output, name: "MinhaUI", compile: approve })).exitCode, 0);
  const before = tree(output);
  writeFileSync(join(source, "panel.tsx"), "export default function Panel() { return <em/>; }");
  const failed = await convertLibrary(source, { output, name: "MinhaUI", compile: () => [{ code: "build-failed", message: "x" }] });
  assert.deepEqual([failed.exitCode, failed.isPromoted, failed.diagnostics[0].code], [1, false, "build-failed"]);
  assert.deepEqual(tree(output), before);
  const updated = await convertLibrary(source, { output, name: "MinhaUI", compile: approve });
  assert.deepEqual(updated.removed, ["src/MinhaUI/Components/PanelIcon.razor"]);
});

test("an update previews files, API and tokens, invalidates dependents and repeats without changes", async t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.ts","license":"MIT"}',
    "index.ts": 'import "./theme.css"; export { Card, Alone } from "./card"; export { Page } from "./page"; export { Solo } from "./solo";',
    "theme.css": ":root { --accent: red; --gap: 4px } .a { color: var(--accent); margin: var(--gap) }",
    "icon.tsx": "export function Icon() { return <i>*</i>; }",
    "card.tsx": `import { Icon } from "./icon"; export function Card({ title, note = "n" }: { title: string; note?: string }) {
      return <div className="a" title={title}>{note}<Icon/></div>; }
      export function Alone() { return <p>x</p>; }`,
    "page.tsx": 'import { Card } from "./card"; export function Page() { return <main><Card title="t"/></main>; }',
    "solo.tsx": "export function Solo() { return <p>solo</p>; }"
  });
  const output = folder(t);
  const options = { output, name: "MinhaUI", compile: approve };
  const change = (path, action) => writeFileSync(join(source, path), action(readFileSync(join(source, path), "utf8")));
  const first = await convertLibrary(source, options);
  assert.deepEqual([first.exitCode, first.changes.isFirst, first.changes.api], [0, true, null]);
  const before = tree(output);
  const again = await convertLibrary(source, { ...options, compile: () => assert.fail("Nothing changed.") });
  assert.deepEqual([again.exitCode, again.isPromoted], [0, true]);
  assert.deepEqual(again.changes, { isFirst: false, isRulesChanged: false, modules: { added: [], changed: [], removed: [] }, affected: [], api: [], tokens: [],
    files: { added: [], changed: [], removed: [] } });

  change("icon.tsx", text => text.replace("*", "x"));
  const icon = await convertLibrary(source, { ...options, isPreview: true, compile: () => assert.fail("A preview does not build.") });
  assert.deepEqual([icon.exitCode, icon.isPromoted, icon.changes.modules.changed, icon.changes.affected], [0, false, ["icon.tsx"], ["Alone", "Card", "Page"]]);
  assert.deepEqual(icon.changes.files.changed.map(item => item.path), ["src/MinhaUI/Components/Icon.razor"]);
  assert.match(icon.changes.files.changed[0].diff, /^-.*"\*".*\n\+.*"x"/m);
  assert.deepEqual(tree(output), before);

  change("theme.css", text => text.replace("red", "blue"));
  change("card.tsx", text => text.replace("title, note", "title, size, note").replace("title: string; note?: string", "title: string; size: string; note: string").replace(' = "n"', "").replace("title={title}", "title={title} lang={size}"));
  change("page.tsx", text => text.replace('title="t"', 'title="t" size="s" note="n"'));
  const next = (await convertLibrary(source, { ...options, isPreview: true })).changes;
  assert.deepEqual(next.affected, ["Alone", "Card", "Page", "Solo"]);
  assert.deepEqual(next.api.map(({ component, parameter, change: kind, isBreaking }) => [component, parameter, kind, isBreaking]),
    [["Card", "Size", "added", true], ["Card", "Note", "changed", true]]);
  assert.deepEqual(next.tokens.map(item => [item.name, item.change, item.before.values[0].value, item.after.values[0].value]), [["--accent", "changed", "red", "blue"]]);
  assert.equal((await convertLibrary(source, options)).isPromoted, true);

  change("card.tsx", text => text.replace("{ title, size, note }", "{ title, size }").replace("; note: string", "").replace("{note}", ""));
  change("page.tsx", text => text.replace(' note="n"', ""));
  const card = "src/MinhaUI/Components/Card.razor";
  writeFileSync(join(output, card), readFileSync(join(output, card), "utf8") + "<!-- mine -->\n");
  const edited = tree(output);
  const conflict = await convertLibrary(source, options);
  assert.deepEqual([conflict.exitCode, conflict.isPromoted, conflict.diagnostics.map(item => [item.code, item.source])], [1, false, [["edited-file", card]]]);
  assert.match(conflict.diagnostics[0].diff, /^-<!-- mine -->$/m);
  assert.deepEqual(conflict.changes.api.map(({ parameter, change: kind, isBreaking }) => [parameter, kind, isBreaking]), [["Note", "removed", true]]);
  assert.deepEqual(tree(output), edited);
});

test("invalid outputs and names are rejected before writing", async t => {
  const parent = folder(t, { "file.txt": "x", ...Object.fromEntries(Object.entries(library).map(([path, text]) => ["lib/" + path, text])) });
  const source = join(parent, "lib");
  const before = tree(parent);
  for (const output of [source, join(source, "out"), parent, "//server/share", join(parent, "file.txt")]) {
    await assert.rejects(convertLibrary(source, { output, name: "MinhaUI", compile: approve }), { code: "invalid-output" }, output);
  }
  for (const name of ["minha", "../x", "A..B", "System.UI", "A B", ""]) {
    await assert.rejects(convertLibrary(source, { output: join(parent, "out"), name, compile: approve }), { code: "invalid-name" }, name);
  }
  assert.deepEqual(tree(parent), before);
  assert.equal(existsSync(join(parent, "out")), false);
});

test("components from other files are linked through barrels, aliases and default exports", async t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.ts","license":"MIT"}',
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./*"]}}}',
    "index.ts": 'export * from "./card"; export { Button as Action } from "./ui"; export { Loop } from "./loop";',
    "ui/index.ts": 'export { default as Button } from "./button"; export * from "./icon"; export { Broken } from "./broken";',
    "ui/button.tsx": `import type { ReactNode } from "react"; import Glyph from "../glyph/index";
      export function Button({label, busy = false, className = "p-1", onPress, children}: {label: string; busy?: boolean; className?: string;
        onPress: () => void; children: ReactNode}) {
        return <button className={className} aria-label={label} disabled={busy} onClick={onPress}><Glyph/>{children}</button>; }
      export default Button;`,
    "glyph/index.tsx": "export default function G() { return <i>*</i>; }",
    "ui/icon.tsx": 'import type { ReactNode } from "react"; export function Icon({children}: {children: ReactNode}) { return <svg>{children}</svg>; }',
    "ui/broken.tsx": 'import { useEffect } from "react"; export function Broken() { useEffect(() => {}); return <i/>; }',
    "loop.tsx": 'import { Back } from "./back"; export function Loop() { return <Back/>; }',
    "back.tsx": 'import { Loop } from "./loop"; export function Back() { return <Loop/>; }',
    "card.tsx": `import { Button, Icon, Broken } from "@/ui"; import Direct from "./ui/button";
      export function Card({title, onSave}: {title: string; onSave: () => void}) {
        return <div><Button label={title} onPress={onSave} className="mt-4">Save</Button><Direct label="x" onPress={onSave} busy>y</Direct>
          <Icon><a>t</a></Icon></div>; }
      export function Wrong() { return <Broken/>; }
      export function Shadow({Icon}: {Icon: string}) { return <Icon/>; }`
  });
  const output = folder(t);
  const result = await convert(source, output);
  assert.equal(result.status, 2, JSON.stringify(result));
  const codes = Object.fromEntries(result.exports.map(item => [item.export, item.diagnostics.map(({ code }) => code)]));
  assert.deepEqual(codes.Action, []);
  assert.deepEqual(codes.Card, []);
  assert.deepEqual(codes.Wrong, ["blocked-component"]);
  assert.ok(codes.Loop.length > 0);
  assert.ok(codes.Shadow.length > 0);
  const components = join(output, "src/MinhaUI/Components");
  assert.deepEqual(readdirSync(components).sort(), ["Action.razor", "Card.razor", "Glyph.razor", "Icon.razor"]);
  const card = readFileSync(join(components, "Card.razor"), "utf8");
  assert.equal(card.match(/<Action /g).length, 2);
  assert.match(card, /ClassName="@\("mt-4"\)"/);
  assert.match(card, /<Icon[^>]*><a/);
});

const c = JSON.stringify({ name: "c", version: "2.0.0", main: "index.tsx", license: "MIT" });
const mixed = {
  "package.json": '{"name":"mixed","main":"index.ts","license":"MIT"}',
  "index.ts": `import "./page.html"; import "./page.css"; export { Card, Page } from "./card"; export { default as Badge } from "./Badge.vue";
    export { Left } from "./left/left"; export { Right } from "./right/right"; export { Odd } from "./odd"; export { Styled } from "./styled";`,
  "card.tsx": `import { Icon } from "./shared/icon"; export function Card() { return <div><Icon/></div>; }
    export function Page() { return <main><Card/></main>; }`,
  "shared/icon.tsx": "export function Icon() { return <i>*</i>; }",
  "Badge.vue": '<script setup lang="ts">\nimport Star from "./shared/Star.vue";\n</script>\n<template><b><Star/></b></template>',
  "shared/Star.vue": "<template><i>s</i></template>",
  "left/left.tsx": 'import { C } from "c"; export function Left() { return <u><C/></u>; }',
  "right/right.tsx": 'import { C } from "c"; export function Right() { return <u><C/></u>; }',
  "left/node_modules/c/package.json": c, "left/node_modules/c/index.tsx": "export function C() { return <s>c</s>; }",
  "right/node_modules/c/package.json": c, "right/node_modules/c/index.tsx": "export function C() { return <s>c</s>; }",
  "odd.tsx": "export function Odd() { return <p>odd</p>; }",
  "styled.tsx": 'import "./styled.css"; export function Styled() { return <p className="z">x</p>; }',
  "styled.css": ".z { color: red }", "page.css": ".k { color: blue }",
  "page.html": '<template id="tag"><em class="k">t</em></template><template id="other"><b>o</b></template>'
};
const table = result => Object.fromEntries(result.exports.map(item => [item.export, item.conversion]));

test("a mixed collection reports each export, shares dependencies and fails only what depends on the missing one", async t => {
  const source = folder(t, mixed);
  const [output, clean] = [folder(t), folder(t)];
  const options = { output, name: "MinhaUI", compile: approve };
  const full = await convertLibrary(source, { ...options, compile: undefined });
  assert.equal(full.exitCode, 0, JSON.stringify(full));
  assert.deepEqual(full.totals, { exports: 9, complete: 9, blocked: 0 });
  assert.deepEqual(full.omitted, []);
  assert.deepEqual(full.included.map(({ component, origin, requiredBy }) => [component, origin, requiredBy]).sort(), [
    ["C", "left/node_modules/c/index.tsx", ["Left", "Right"]], ["Icon", "shared/icon.tsx", ["Card", "Page"]], ["Star", "shared/Star.vue", ["Badge"]]
  ]);
  const before = tree(output);

  rmSync(join(source, "shared/icon.tsx"));
  rmSync(join(source, "shared/Star.vue"));
  rmSync(join(source, "styled.css"));
  writeFileSync(join(source, "odd.tsx"), "export function Odd() { return <p onWheelCapture={() => scroll()}>odd</p>; }");
  const expected = { Badge: "blocked", Card: "blocked", Left: "complete", Odd: "blocked", Other: "complete", Page: "blocked", Right: "complete",
    Styled: "blocked", Tag: "complete" };
  const failed = await convertLibrary(source, options);
  assert.deepEqual([failed.exitCode, failed.isPromoted, failed.totals], [2, false, { exports: 9, complete: 4, blocked: 5 }]);
  assert.deepEqual(table(failed), expected);
  const paths = Object.fromEntries(failed.exports.map(item => [item.export, item.blockedBy.map(({ path, code }) => [code, ...path])]));
  assert.deepEqual(paths, { Badge: [["missing-import", "Badge", "./shared/Star.vue"]], Card: [["missing-import", "Card", "./shared/icon"]], Left: [], Odd: [],
    Other: [], Page: [["missing-import", "Page", "Card", "./shared/icon"]], Right: [], Styled: [], Tag: [] });
  assert.deepEqual(failed.exports.find(item => item.export === "Styled").diagnostics.map(({ code }) => code), ["missing-import"]);
  assert.deepEqual(failed.diagnostics.filter(item => item.code === "previous-version-kept").map(item => item.source), ["Badge", "Card", "Odd", "Page", "Styled"]);
  writeFileSync(join(source, "odd.tsx"), "export const Odd = 3;");
  assert.ok((await convertLibrary(source, options)).diagnostics.some(item => item.code === "previous-version-kept" && item.source === "Odd"));
  assert.deepEqual(tree(output), before);

  const strict = await convertLibrary(source, { ...options, output: clean, isStrict: true });
  assert.deepEqual([strict.exitCode, strict.isPromoted, table(strict)], [2, false, expected]);
  assert.deepEqual(tree(clean), {});
  const partial = await convertLibrary(source, { ...options, output: clean });
  assert.deepEqual([partial.exitCode, partial.isPromoted], [2, true]);
  assert.deepEqual(readdirSync(join(clean, "src/MinhaUI/Components")).sort(), ["C.razor", "Left.razor", "Other.razor", "Right.razor", "Tag.razor"]);
});

test("a selection converts its dependencies and ignores problems of the other exports", async t => {
  const source = folder(t, { ...mixed, "odd.tsx": "export function Odd() { return <p>{window.name}</p>; }",
    "page.html": mixed["page.html"].replace("<b>o</b>", '<img src="https://example.com/a.png">') });
  rmSync(join(source, "shared/Star.vue"));
  const output = folder(t);
  const page = await convert(source, output, "MinhaUI", "--select", "Page", "--strict", "--select", "Right");
  assert.deepEqual([page.status, page.isPromoted, page.totals], [0, true, { exports: 2, complete: 2, blocked: 0 }], JSON.stringify(page));
  assert.deepEqual(page.omitted, ["Badge", "Card", "Left", "Odd", "Other", "Styled", "Tag"]);
  assert.deepEqual(page.included.map(({ component, requiredBy }) => [component, requiredBy]).sort(), [["C", ["Right"]], ["Card", ["Page"]], ["Icon", ["Page"]]]);
  assert.deepEqual(readdirSync(join(output, "src/MinhaUI/Components")).sort(), ["C.razor", "Card.razor", "Icon.razor", "Page.razor", "Right.razor"]);
  const mapping = JSON.parse(readFileSync(join(output, "reports/mapping.json"), "utf8"));
  assert.deepEqual(mapping.components.map(item => item.exportName), ["Page", "Right"]);
  assert.equal(JSON.parse(readFileSync(join(output, "reports/diagnostics.sarif"), "utf8")).version, "2.1.0");
  assert.deepEqual(JSON.parse(readFileSync(join(output, "reports/conversion.json"), "utf8")).omitted, page.omitted);
  const { modules } = JSON.parse(readFileSync(join(output, "source.lock.json"), "utf8")).source;
  assert.equal(page.input.files, modules.length);
  assert.ok(!modules.some(({ path }) => /odd|styled|Badge/.test(path)));

  const options = { output: folder(t), name: "MinhaUI", compile: approve, isStrict: true };
  const tag = await convertLibrary(source, { ...options, selection: ["Tag"] });
  assert.deepEqual([tag.exitCode, table(tag)], [0, { Tag: "complete" }], JSON.stringify(tag));
  const other = await convertLibrary(source, { ...options, selection: ["Tag", "Other"] });
  assert.deepEqual([other.exitCode, other.isPromoted, table(other)], [2, false, { Other: "blocked", Tag: "complete" }]);
  await assert.rejects(convertLibrary(source, { ...options, selection: ["Nope"] }), { code: "unknown-export" });
  for (const flags of [["--select"], ["--select", ""], ["--strict", "x"]]) assert.equal((await convert(source, options.output, "MinhaUI", ...flags)).code, "option");
});

test("a missing stylesheet of the entry blocks everything it was meant to style", async t => {
  const source = folder(t, mixed);
  rmSync(join(source, "page.css"));
  const result = await convertLibrary(source, { output: folder(t), name: "MinhaUI", compile: approve });
  assert.deepEqual([result.exitCode, result.isPromoted, result.totals.complete], [2, false, 0]);
});

test("tailwind classes passed to a component from another file are generated", async t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.tsx","license":"MIT"}',
    "index.tsx": `import "./x.css"; import { Box } from "./box";
      export function Page() { return <Box className="mt-4"/>; }`,
    "box.tsx": 'export function Box({className = "p-3"}: {className?: string}) { return <div className={className}/>; }',
    "x.css": '@import "tailwindcss";'
  });
  const output = folder(t);
  const result = await convertLibrary(source, { output, name: "MinhaUI", compile: approve });
  assert.equal(result.isPromoted, true, JSON.stringify(result));
  const css = readFileSync(join(output, "src/MinhaUI/wwwroot/minha-ui.css"), "utf8");
  assert.ok(css.includes(".mt-4") && css.includes(".p-3"));
});

test("splitting a library into files does not change the generated markup", async t => {
  const badge = `export function Badge({text, on, onPick, children}: {text: string; on: boolean; onPick: () => void; children: ReactNode}) {
    return <button aria-pressed={on} title={text} onClick={onPick}>{children}</button>; }`;
  const mark = "export function Mark({children}: {children: ReactNode}) { return <svg><g>{children}</g></svg>; }";
  const list = `export function List({items, onPick}: {items: string[]; onPick: () => void}) {
    const [open, setOpen] = useState(false);
    return <div><button onClick={() => setOpen(!open)}>x</button>{items.map(item => <Badge key={item} text={item} on={open} onPick={onPick}>
      <b>{item}</b></Badge>)}{open ? <Mark><a/></Mark> : <Mark><title>t</title></Mark>}</div>; }`;
  const react = 'import { useState, type ReactNode } from "react";\n';
  const manifest = { "package.json": '{"name":"sample","main":"index.tsx","license":"MIT"}' };
  const together = { ...manifest, "index.tsx": [react, badge, mark, list].join("\n") };
  const apart = { ...manifest, "index.tsx": 'export * from "./list"; export * from "./parts/badge"; export * from "./parts/mark";',
    "parts/badge.tsx": react + badge, "parts/mark.tsx": react + mark,
    "list.tsx": react + 'import { Badge } from "./parts/badge"; import { Mark } from "./parts/mark";\n' + list };
  const [first, second] = await Promise.all([together, apart].map(async files => {
    const output = folder(t);
    const result = await convertLibrary(folder(t, files), { output, name: "MinhaUI", compile: approve });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    return tree(join(output, "src/MinhaUI/Components"));
  }));
  assert.deepEqual(Object.keys(first), ["Badge.razor", "List.razor", "Mark.razor"]);
  assert.deepEqual(second, first);
});

test("Vue components keep scoped styles and refuse only what cannot be converted", async t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.js","license":"MIT"}',
    "index.js": 'export { default as Card } from "./Card.vue"; export { default as Broken } from "./Broken.vue";',
    "Card.vue": `<script setup lang="ts">
import { ref } from "vue";
import Tag from "./Tag.vue";
import icon from "./icon.svg";
const open = ref(false);
</script>
<template><div class="card"><img :src="icon" alt=""><Tag @toggle="open = !open">x</Tag><p v-if="open">y</p></div></template>
<style scoped>.card { background: url(./icon.svg) }</style>`,
    "Tag.vue": '<script setup>defineEmits(["toggle"])</script><template><button class="tag" @click="$emit(\'toggle\')"><slot /></button></template><style scoped>.tag { color: red }</style>',
    "Broken.vue": "<template><p v-focus>z</p></template>",
    "icon.svg": svg("red")
  });
  const output = folder(t);
  const result = await convert(source, output, "Lib");
  assert.equal(result.status, 2);
  assert.deepEqual(result.exports.map(item => [item.export, item.conversion, item.diagnostics.map(({ code }) => code)]),
    [["Broken", "blocked", ["custom-directive"]], ["Card", "complete", []]]);
  const card = readFileSync(join(output, "src/Lib/Components/Card.razor"), "utf8");
  assert.match(card, /<Tag OnToggle="@\(\(\) => __state0 = !__state0\)">/);
  const [marker] = card.match(/data-v-[0-9a-f]{8}/);
  const css = Object.entries(tree(join(output, "src/Lib/wwwroot"))).filter(([path]) => path.endsWith(".css"))
    .map(([, content]) => Buffer.from(content, "base64").toString()).join("");
  assert.ok(css.includes(`.card[${marker}]`));
  assert.ok(css.indexOf(".tag[") < css.indexOf(".card["));
});
test("conversion strategies respect the selected backend and do not promote previews", async t => {
  const source = folder(t, {
    "package.json": '{"name":"ui","main":"index.tsx","license":"MIT"}',
    "index.tsx": 'export function Hello() { return <p>Hello</p>; }'
  });
  const output = folder(t);
  const preview = strategy => convert(source, output, "MinhaUI", "--no-cache", "--strategy", strategy, "--dry-run");
  const result = await preview("auto");
  assert.equal(result.status, 0, JSON.stringify(result));
  assert.equal(result.exports[0].strategy, "native");
  assert.equal(result.exports[0].verification, "not-run");
  const blocked = await preview("runtime");
  assert.equal(blocked.status, 2);
  assert.equal(blocked.exports[0].strategy, null);
  assert.ok(blocked.exports[0].strategyReasons.some(item => item.code === "missing-types"));
  assert.equal((await preview("unknown")).code, "option");
  assert.deepEqual(readdirSync(output), []);
});

test("watch streams every conversion and recovers after an invalid input", { timeout: 60000 }, async t => {
  const source = folder(t, { "package.json": "{" });
  const output = folder(t);
  const child = spawn(process.execPath, [cli, "convert", source, "--out", output, "--name", "MinhaUI", "--watch", "--dry-run", "--json"]);
  t.after(() => child.kill());
  const { createInterface } = await import("node:readline");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const first = await lines.next();
  assert.equal(first.done, false);
  assert.equal(JSON.parse(first.value).exitCode, 1);
  writeFileSync(join(source, "index.tsx"), "export function Hello() { return <p>Hello</p>; }");
  writeFileSync(join(source, "package.json"), '{"name":"ui","main":"index.tsx","license":"MIT"}');
  const second = JSON.parse((await lines.next()).value);
  assert.equal(second.exitCode, 0, JSON.stringify(second));
  assert.deepEqual(readdirSync(output), []);
});

test("maps original TSX lines to emitted markup and the public parameter", async t => {
  const source = folder(t, {
    "package.json": '{"name":"ui","main":"index.tsx","license":"MIT"}',
    "index.tsx": 'import { useState } from "react";\nexport function Greeting({ title }: {\n  title: string;\n}) {\n  const [open, setOpen] = useState(false);\n  return <button onClick={() => setOpen(!open)} hidden={open}>{title}</button>;\n}'
  });
  const output = folder(t);
  const result = await convertLibrary(source, { output, name: "Demo", compile: approve });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  const { locations } = JSON.parse(readFileSync(join(output, "reports/mapping.json"), "utf8"));
  const markup = locations.find(item => item.kind === "markup");
  const parameter = locations.find(item => item.kind === "parameter");
  const content = readFileSync(join(output, "src/Demo/Components/Greeting.razor"), "utf8").split("\n");
  assert.equal(markup.original.source, "index.tsx");
  assert.equal(markup.original.startLine, 6);
  assert.equal(content[markup.generated.line - 1].slice(markup.generated.column - 1, markup.generated.column + 6), "<button");
  assert.equal(parameter.original.startLine, 3);
  const state = locations.find(item => item.kind === "state");
  assert.equal(state.original.startLine, 5);
  assert.ok(content[state.generated.line - 1].slice(state.generated.column - 1).startsWith("__state0;"));
  assert.equal(parameter.generated.file, "src/Demo/Components/Greeting.razor");
  assert.ok(content[parameter.generated.line - 1].slice(parameter.generated.column - 1).startsWith("Title {"));
});

test("maps nested elements, attributes, events and expressions without changing the output", async t => {
  const source = folder(t, {
    "package.json": '{"name":"ui","main":"index.tsx","license":"MIT"}',
    "index.tsx": `import { useState } from "react";
export function Greeting({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return <section>
    <h2
      title={title}>{title}</h2>
    {open ? <p>one</p> : <Mark/>}
    <button
      onClick={() => setOpen(!open)}>go</button>
  </section>;
}
function Mark() { return <i>mark</i>; }`
  });
  const output = folder(t);
  const result = await convertLibrary(source, { output, name: "Demo", compile: approve });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  const content = readFileSync(join(output, "src/Demo/Components/Greeting.razor"), "utf8");
  assert.doesNotMatch(content, /[\u0000-\u0008\u000b-\u001f]/);
  const rows = content.split("\n");
  const { locations } = JSON.parse(readFileSync(join(output, "reports/mapping.json"), "utf8"));
  const found = locations.filter(item => item.component === "Greeting").map(({ kind, original, generated }) => [kind, original.startLine, rows[generated.line - 1].slice(generated.column - 1)]);
  const at = (kind, line, start) => assert.ok(found.some(item => item[0] === kind && item[1] === line && item[2].startsWith(start)), `${kind} ${line} ${start}\n${JSON.stringify(found)}`);
  at("element", 5, "<h2");
  at("attribute", 6, "title=");
  at("expression", 6, "@(Title)");
  at("element", 7, "<p");
  at("element", 7, "<Mark");
  at("element", 8, "<button");
  at("event", 9, "@onclick=");
  assert.equal(found.filter(([kind, line]) => line === 4 && ["markup", "element"].includes(kind)).length, 1);
});

test("analyze reports blocked source exports without a destination or build", t => {
  const source = folder(t, {
    "package.json": '{"name":"sample","main":"index.tsx","license":"MIT"}',
    "index.tsx": 'export function Good(){return <p>ok</p>} export function Missing(){return <Other/>}'
  });
  const before = tree(source);
  const run = spawnSync(process.execPath, [cli, "analyze", source, "--json"], { encoding: "utf8" });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  const report = JSON.parse(run.stdout);
  assert.deepEqual(report.totals, { exports: 2, complete: 1, blocked: 1 });
  assert.deepEqual(report.strategies, { native: 1, runtime: 0 });
  assert.equal(report.coverage, 0.5);
  assert.ok(report.diagnostics.some(item => item.exportName === "Missing"));
  assert.equal(report.verification, "not-run");
  assert.deepEqual(tree(source), before);
});
