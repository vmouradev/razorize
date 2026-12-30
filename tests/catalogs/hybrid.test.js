import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("a hybrid library matches React in structure, computed styles, state and events", { timeout: 240000 }, async t => {
  // What opens last closes first: a folder is only free after the host that runs from it.
  const closers = [];
  t.after(async () => { for (const close of closers.reverse()) await close(); });
  const folder = name => { const path = mkdtempSync(join(tmpdir(), name)); closers.push(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 })); return path; };
  const root = folder("hybrid-source-"), output = folder("hybrid-output-");
  for (const [path, content] of Object.entries(source)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); }
  const result = await convertLibrary(root, { output, name: "Mixed", strategy: "hybrid", compile: () => [] });
  assert.deepEqual(result.exports.map(item => [item.export, item.strategy]), [["Card", "native"], ["Page", "runtime"], ["Timer", "runtime"]]);

  const showcase = `@using Microsoft.AspNetCore.Components.Web
@using Mixed.Components
<div id="root"><Card Title="Native"><b>inside</b></Card><Page Name="Page" /><Timer Label="Timer" Step="3" OnTick="value => ticks += value + 1" /><output>@ticks</output></div>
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
    compile("build", gallery);
    const host = spawn("dotnet", ["bin/Release/net11.0/Mixed.Gallery.dll", "--urls", "http://127.0.0.1:0"], { cwd: gallery, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    closers.push(async () => { const closed = new Promise(done => host.once("close", done)); host.kill(); await closed; });
    blazor = await new Promise((done, reject) => { createInterface({ input: host.stdout }).on("line", line => { const found = line.match(/Now listening on: (\S+)/); if (found) done(found[1]); }); host.once("close", code => reject(new Error("exited " + code))); });
  }

  const { outputFiles } = await build({ bundle: true, write: false, outdir: "out", jsx: "automatic", loader: { ".svg": "dataurl" }, nodePaths: [join(import.meta.dirname, "node_modules")], define: { "process.env.NODE_ENV": '"production"' },
    stdin: { loader: "tsx", resolveDir: root, contents: `import { useState } from "react"; import { createRoot } from "react-dom/client"; import { Card, Page, Timer } from "./index";
      function Host() { const [ticks, setTicks] = useState(0); return <><Card title="Native"><b>inside</b></Card><Page name="Page"/><Timer label="Timer" step={3} onTick={value => setTicks(all => all + value + 1)}/><output>{ticks}</output></>; }
      createRoot(document.getElementById("root")!).render(<Host/>);` } });
  const [script, style] = [".js", ".css"].map(end => outputFiles.find(item => item.path.endsWith(end)).text);
  const server = createServer((request, response) => { response.setHeader("content-type", request.url === "/a.js" ? "text/javascript" : "text/html"); response.end(request.url === "/a.js" ? script : `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><style>${style}</style><body><div id="root"></div><script src="/a.js"></script></body></html>`); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  closers.push(() => { server.closeAllConnections(); server.close(); });

  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
  closers.push(() => browser.close());
  const snapshot = page => page.locator("#root").evaluate(root => {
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
    for (const text of ["Page:", "Timer:", "Timer:"]) { await page.getByRole("button", { name: text }).click(); await read(); }
    await page.close();
    assert.deepEqual(errors, []);
    return states;
  };
  const expected = await run(`http://127.0.0.1:${server.address().port}`);
  assert.equal(new Set(expected.map(item => JSON.stringify(item))).size, 4);
  assert.deepEqual(await run(blazor, expected), expected);
});
