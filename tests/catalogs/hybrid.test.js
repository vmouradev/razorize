import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright";
import { isWasm, serve, wasmPage, wasmProject } from "./script-app.js";
import { convertLibrary } from "../../src/Transpiler.Tsx/library.js";
import { loadContracts } from "../../src/Transpiler.Tsx/package-contracts.js";
import { convertPackage } from "../../src/Transpiler.Tsx/package-library.js";

const source = {
  "package.json": '{"name":"mixed","version":"1.0.0","main":"index.ts","license":"MIT"}',
  "index.ts": 'export { Card } from "./card"; export { Timer } from "./timer"; export { Page } from "./page";',
  "card.tsx": `import type { ReactNode } from "react"; import "./card.css";
export function Card({ title, children }: { title: string; children?: ReactNode }) { return <section className="card" title={title}><h2>{title}</h2>{children}</section>; }`,
  "card.css": ".card { color: rgb(1, 2, 3); padding: 7px } .card h2 { font-size: 21px } .card button { background: rgb(4, 5, 6) } .big { width: 30px }",
  "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0h9v9z"/></svg>',
  "timer.tsx": `import { useEffect, useRef, useState } from "react";
import { Card } from "./card";
import icon from "./icon.svg";
export interface TimerProps { label: string; step?: number; onTick?: (value: number) => void }
export function Timer({ label, step = 1, onTick }: TimerProps) {
  const [count, setCount] = useState(0);
  const last = useRef<number>(-1);
  useEffect(() => { last.current = count; onTick?.(count); }, [count]);
  return <Card title={label}><img className="big" src={icon} alt=""/><button onClick={() => setCount(value => value + step)}>{\`\${label}: \${count}\`}</button></Card>;
}`,
  "page.tsx": 'import { Timer } from "./timer";\nexport function Page({ name }: { name: string }) { return <main><Timer label={name} step={2}/></main>; }',
  "node_modules/@types/react/package.json": '{"name":"@types/react","version":"19.0.0","types":"index.d.ts"}',
  "node_modules/@types/react/jsx-runtime.d.ts": 'export { JSX } from "./index";',
  "node_modules/@types/react/index.d.ts": `export interface ReactElement { type: any; props: any; key: string | null }
export type ReactNode = ReactElement | string | number | boolean | null | undefined;
export namespace JSX { interface Element extends ReactElement {} interface IntrinsicElements { [name: string]: any } interface ElementChildrenAttribute { children: {} } }
export function useState<T>(value: T): [T, (next: T | ((value: T) => T)) => void]; export function useRef<T>(value: T): { current: T }; export function useEffect(run: () => void, deps?: any[]): void;`
};

const packaged = {
  "node_modules/@types/react/package.json": source["node_modules/@types/react/package.json"],
  "node_modules/@types/react/index.d.ts": source["node_modules/@types/react/index.d.ts"],
  "node_modules/simple/package.json": '{"name":"simple","version":"1.0.0","license":"MIT","types":"index.d.ts","module":"index.mjs","style":"styles.css"}',
  "node_modules/simple/styles.css": ".badge { color: rgb(1, 2, 3); padding: 7px } .badge button { background: rgb(4, 5, 6) }",
  "node_modules/simple/index.d.ts": `import type { ReactElement, ReactNode } from "react";
export declare function Badge(props: { label: string; isActive?: boolean; onPick?: () => void; children?: ReactNode }): ReactElement;
export declare function Counter(props: { label: string; step?: number }): ReactElement;`,
  "node_modules/simple/index.mjs": `import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export const Badge = ({ label, isActive = false, onPick, children }) => {
  const [open, setOpen] = useState(false);
  return jsxs("div", { className: "badge", children: [
    jsx("button", { type: "button", "aria-pressed": isActive, onClick: onPick, children: label }),
    jsx("button", { type: "button", "aria-expanded": open, onClick: () => setOpen(!open), children: "More" }),
    open ? jsx("p", { children: children }) : null
  ] });
};
export function Counter({ label, step = 1 }) {
  const [count, setCount] = useState(0);
  useEffect(() => {}, [count]);
  return jsx("button", { className: "badge", onClick: () => setCount(value => value + step), children: label + count });
}`
};

// A widget without a framework. Only the two local files teach razorize how to use it.
const extended = {
  "node_modules/stars/package.json": '{"name":"stars","version":"1.0.0","license":"MIT","types":"index.d.ts","module":"index.mjs","style":"styles.css"}',
  "node_modules/stars/styles.css": ".stars button { color: rgb(1, 2, 3); padding: 5px } .stars [aria-pressed=true] { background: rgb(4, 5, 6) }",
  "node_modules/stars/index.d.ts": `export interface RatingOptions { value?: number; label: string; onRate?: (value: number) => void }
export declare class Rating { constructor(element: Element, options: RatingOptions); update(options: RatingOptions): void; destroy(): void }`,
  "node_modules/stars/index.mjs": `export class Rating {
  constructor(element, options) {
    this.element = element;
    this.buttons = [1, 2, 3].map(value => {
      const button = document.createElement("button");
      button.type = "button";
      button.addEventListener("click", () => this.options.onRate?.(value));
      element.appendChild(button);
      return button;
    });
    this.update(options);
  }
  update(options) {
    this.options = options;
    this.buttons.forEach((button, index) => { button.textContent = options.label + " " + (index + 1); button.setAttribute("aria-pressed", String(index < (options.value ?? 0))); });
  }
  destroy() { this.buttons.forEach(button => button.remove()); }
}`,
  "contract.mjs": `import { fileURLToPath } from "node:url";
export const apiVersion = 1;
export default ({ checker, bindings }) => ({
  match(name, type) {
    const [signature] = type.getConstructSignatures();
    if (!signature?.getReturnType().getProperty("destroy")) return null;
    return { props: checker.getTypeOfSymbol(signature.getParameters()[1]) };
  },
  mount: fileURLToPath(new URL("adapter.mjs", import.meta.url)),
  bindings: [bindings.react]
});`,
  "adapter.mjs": `import { createElement, useEffect, useRef } from "react";
export function adapt(Widget) {
  return function Mounted(props) {
    const place = useRef(null), widget = useRef(null);
    useEffect(() => { widget.current = new Widget(place.current, props); return () => widget.current.destroy(); }, []);
    useEffect(() => { widget.current.update(props); });
    return createElement("div", { className: "stars", ref: place });
  };
}`
};

const cases = [{
  title: "library", files: source, strategies: [["Card", "native"], ["Page", "runtime"], ["Timer", "runtime"]],
  convert: (root, options) => convertLibrary(root, options), clicks: ["Page:", "Timer:", "Timer:"],
  markup: '<Card Title="Native"><b>inside</b></Card><Page Name="Page" /><Timer Label="Timer" Step="3" OnTick="value => ticks += value + 1" />',
  imports: 'import { Card, Page, Timer } from "./index"; import "./card.css";',
  jsx: '<Card title="Native"><b>inside</b></Card><Page name="Page"/><Timer label="Timer" step={3} onTick={value => setTicks(all => all + value + 1)}/>'
}, {
  title: "package", files: packaged, strategies: [["Badge", "native"], ["Counter", "runtime"]],
  convert: (root, options) => convertPackage(root, { ...options, packageName: "simple" }), clicks: ["Pick", "More", "Count", "More"],
  markup: '<Badge Label="Pick" IsActive="@(ticks > 0)" OnPick="() => ticks++"><b>inside</b></Badge><Counter Label="Count" Step="2" />',
  imports: 'import { Badge, Counter } from "simple"; import "simple/styles.css";',
  jsx: '<Badge label="Pick" isActive={ticks > 0} onPick={() => setTicks(all => all + 1)}><b>inside</b></Badge><Counter label="Count" step={2}/>'
}, {
  title: "package with a local adapter", files: extended, strategies: [["Rating", "runtime"]],
  convert: async (root, options) => convertPackage(root, { ...options, packageName: "stars", contracts: await loadContracts(join(root, "contract.mjs")) }), clicks: ["Star 2", "Star 3", "Star 1"],
  markup: '<Rating Label="Star" Value="@ticks" OnRate="value => ticks = value" />',
  imports: 'import { Rating as Widget } from "stars"; import "stars/styles.css"; import { adapt } from "./adapter.mjs"; const Rating = adapt(Widget);',
  jsx: '<Rating label="Star" value={ticks} onRate={setTicks}/>'
}];

for (const { title, files, strategies, convert, clicks, markup, imports, jsx } of cases) test(`a hybrid ${title} matches React in structure, computed styles, state and events`, { timeout: 240000 }, async t => {
  // What opens last closes first: a folder is only free after the host that runs from it.
  const closers = [];
  t.after(async () => { for (const close of closers.reverse()) await close(); });
  const folder = name => { const path = mkdtempSync(join(tmpdir(), name)); closers.push(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 })); return path; };
  const root = folder("hybrid-source-"), output = folder("hybrid-output-");
  for (const [path, content] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); }
  const result = await convert(root, { output, name: "Mixed", strategy: "hybrid", compile: () => [] });
  assert.deepEqual(result.exports.map(item => [item.export, item.strategy]), strategies);

  const showcase = `@using Microsoft.AspNetCore.Components.Web
@using Mixed.Components
<div id="root">${markup}<output>@ticks</output></div>
@code { double ticks; }`;
  const compile = (command, folder) => {
    const compiled = spawnSync("dotnet", [command, "-c", "Release", "--nologo", "-v", "quiet"], { cwd: folder, encoding: "utf8", timeout: 180000 });
    assert.equal(compiled.status, 0, compiled.stdout.slice(-3000));
  };
  let blazor;
  if (isWasm) {
    const app = join(output, "samples/Wasm");
    mkdirSync(join(app, "wwwroot"), { recursive: true });
    writeFileSync(join(app, "Showcase.razor"), showcase);
    writeFileSync(join(app, "wwwroot/index.html"), wasmPage.replace("</head>", '<link rel="stylesheet" href="_content/mixed/mixed.css" /></head>'));
    writeFileSync(join(app, "App.csproj"), wasmProject.replace(/<ProjectReference Include="[^"]*"/, '<ProjectReference Include="../../src/Mixed/Mixed.csproj"'));
    writeFileSync(join(app, "Program.cs"), `using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<App.Showcase>("body");
await builder.Build().RunAsync();`);
    compile("publish", app);
    const files = await serve(join(app, "bin/Release/net10.0/publish/wwwroot"));
    closers.push(() => { files.closeAllConnections(); files.close(); });
    blazor = `http://127.0.0.1:${files.address().port}/`;
  } else {
    const gallery = join(output, "samples/Gallery");
    writeFileSync(join(gallery, "Showcase.razor"), showcase);
    // The interactive page replaces a prerendered one at any moment, also between a click and its answer.
    const app = join(gallery, "App.razor"), page = readFileSync(app, "utf8");
    assert.ok(page.includes('"RenderMode.InteractiveServer"'));
    writeFileSync(app, page.replace('"RenderMode.InteractiveServer"', '"new InteractiveServerRenderMode(prerender: false)"'));
    compile("build", gallery);
    const host = spawn("dotnet", ["bin/Release/net11.0/Mixed.Gallery.dll", "--urls", "http://127.0.0.1:0"], { cwd: gallery, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    closers.push(async () => { const closed = new Promise(done => host.once("close", done)); host.kill(); await closed; });
    blazor = await new Promise((done, reject) => { createInterface({ input: host.stdout }).on("line", line => { const found = line.match(/Now listening on: (\S+)/); if (found) done(found[1]); }); host.once("close", code => reject(new Error("exited " + code))); });
  }

  const { outputFiles } = await build({ bundle: true, write: false, outdir: "out", jsx: "automatic", loader: { ".svg": "dataurl" }, nodePaths: [join(import.meta.dirname, "node_modules")], define: { "process.env.NODE_ENV": '"production"' },
    stdin: { loader: "tsx", resolveDir: root, contents: `import { useState } from "react"; import { createRoot } from "react-dom/client"; ${imports}
      function Host() { const [ticks, setTicks] = useState(0); return <>${jsx}<output>{ticks}</output></>; }
      createRoot(document.getElementById("root")!).render(<Host/>);` } });
  const [script, style] = [".js", ".css"].map(end => outputFiles.find(item => item.path.endsWith(end)).text);
  const server = createServer((request, response) => { response.setHeader("content-type", request.url === "/a.js" ? "text/javascript" : "text/html"); response.end(request.url === "/a.js" ? script : `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><style>${style}</style><body><div id="root"></div><script src="/a.js"></script></body></html>`); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  closers.push(() => { server.closeAllConnections(); server.close(); });

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
  closers.push(() => browser.close());
  const snapshot = page => page.evaluate(() => {
    const root = globalThis.document.querySelector("#root");
    if (!root) return [];
    const read = node => node.nodeType === 3 ? node.data : node.nodeType !== 1 ? null : [node.tagName,
      [...node.attributes].filter(({ name }) => !/^_bl_|^(?:src|data-ui)$/.test(name)).map(item => item.name + "=" + item.value).sort(),
      ["color", "padding", "fontSize", "backgroundColor", "width", "height", "display"].map(name => getComputedStyle(node)[name]), node.tagName === "IMG" ? node.naturalWidth : null,
      [...node.childNodes].map(read).filter(item => item !== null && (Array.isArray(item) || item.trim()))];
    return [...root.childNodes].map(read).filter(Array.isArray);
  });
  const run = async (url, expected) => {
    const page = await browser.newPage(), errors = [], states = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon/.test(message.text() + message.location().url) && errors.push(message.text()));
    await page.goto(url);
    const read = async () => {
      let state = await snapshot(page);
      for (const limit = Date.now() + 15000; Date.now() < limit && (expected ? !isDeepStrictEqual(state, expected[states.length]) : !state.length); state = await snapshot(page)) await page.waitForTimeout(100);
      await page.waitForTimeout(150);
      states.push(await snapshot(page));
    };
    await read();
    for (const text of clicks) { await page.getByRole("button", { name: text }).click(); await read(); }
    await page.close();
    assert.deepEqual(errors, []);
    return states;
  };
  const expected = await run(`http://127.0.0.1:${server.address().port}`);
  assert.equal(new Set(expected.map(item => JSON.stringify(item))).size > clicks.length - 1, true);
  assert.deepEqual(await run(blazor, expected), expected);
});
