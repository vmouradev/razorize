import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright";
import { createTranslator } from "../../src/Transpiler.Tsx/script-translator.js";

const runtime = resolve(import.meta.dirname, "../../src/Transpiler.Runtime/Transpiler.Runtime.csproj");
const source = `
import { Activity, forwardRef, useCallback, useEffect, useImperativeHandle, useInsertionEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const Watch = ({ name, value, children }) => {
  useInsertionEffect(() => { log("i" + name); }, []);
  useLayoutEffect(() => { log("l" + name + value); return () => log("cl" + name + value); }, [value]);
  useEffect(() => { log("e" + name + value); return () => log("ce" + name + value); }, [value]);
  return jsxs("span", { children: [name, value, children] });
};
const Timer = () => { const [ticks, setTicks] = useState(0); useEffect(() => { if (ticks === 3) return; const id = setTimeout(() => setTicks(ticks + 1), 20); return () => clearTimeout(id); }, [ticks]); return jsx("output", { id: "ticks", children: ticks }); };
const Focus = forwardRef((props, ref) => { const input = useRef(null); useImperativeHandle(ref, () => ({ focus: () => input.current.focus(), width: () => input.current.getBoundingClientRect().width }), []); return jsx("input", { id: "alvo", ref: input, style: { width: 120, padding: 0, border: 0 } }); });
const store = { value: "a", listeners: new Set(), set(value) { store.value = value; store.listeners.forEach(item => item()); } };
const subscribe = listener => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; };
const Stored = () => jsx("output", { id: "loja", children: useSyncExternalStore(subscribe, () => store.value, () => "servidor") });
const Upper = () => { const [text, setText] = useState(""); return jsx("input", { id: "maiuscula", value: text, onChange: event => setText(event.target.value.toUpperCase().slice(0, 12)) }); };
const Keys = () => {
  const [last, setLast] = useState("-");
  const node = useRef(null);
  useEffect(() => { const listen = event => setLast(event.key + event.target.id); document.addEventListener("keydown", listen); return () => document.removeEventListener("keydown", listen); }, []);
  return jsx("output", { id: "tecla", ref: node, children: last });
};
const Order = () => { const [list, setList] = useState([]); const add = name => () => setList(items => [...items, name]);
  return jsxs("div", { onMouseDownCapture: add("pai"), onMouseDown: add("sobe"), children: [jsx("button", { id: "ordem", onMouseDown: event => { event.preventDefault(); add("filho")(); }, children: "ordem" }), jsx("output", { id: "lista", children: list.join() })] }); };
const Radios = () => jsxs("div", { children: ["x", "y"].map(value => jsx("input", { type: "radio", id: "fixo-" + value, name: "fixo", value, checked: value === "x", onChange: () => {} }, value)) });
export function App() {
  const [step, setStep] = useState(0);
  const [size, setSize] = useState(0);
  const field = useRef(null);
  const measure = useCallback(node => { if (node) setSize(node.offsetWidth); log(node ? "r+" : "r-"); }, []);
  return jsxs("main", { children: [
    jsx("button", { id: "passo", onClick: () => setStep(step + 1), children: "passo" }),
    jsx(Watch, { name: "a", value: step }), jsx(Watch, { name: "b", value: 0, children: jsx(Watch, { name: "c", value: step }) }),
    step < 2 && jsx(Watch, { name: "d", value: 0, children: jsx("i", { ref: measure, style: { display: "inline-block", width: 37 } }) }),
    jsx(Activity, { mode: step === 1 ? "visible" : "hidden", children: jsx("p", { id: "oculto", children: jsx(Watch, { name: "h", value: 0 }) }) }),
    jsx("output", { id: "tamanho", children: size }), jsx(Timer, {}), jsx(Focus, { ref: field }), jsx("button", { id: "focar", onClick: () => { field.current.focus(); setSize(field.current.width()); }, children: "focar" }),
    jsx(Stored, {}), jsx("button", { id: "guardar", onClick: () => store.set("b"), children: "guardar" }), jsx(Upper, {}), jsx(Keys, {}), jsx(Order, {}), jsx(Radios, {}) ] });
}`;
const program = id => `using Generated; using Transpiler.Runtime; using Microsoft.AspNetCore.Components; using Microsoft.AspNetCore.Components.Rendering; using Microsoft.AspNetCore.Components.Web;
var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseStaticWebAssets();
builder.Services.AddRazorComponents().AddInteractiveServerComponents();
var app = builder.Build();
app.UseAntiforgery();
app.MapStaticAssets();
app.MapRazorComponents<Page>().AddInteractiveServerRenderMode();
app.Run();
[Route("/")] public sealed class Page : ComponentBase
{
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.AddMarkupContent(0, "<!DOCTYPE html>"); b.OpenElement(1, "html"); b.OpenElement(2, "body"); b.OpenComponent<Host>(3); b.AddComponentRenderMode(new InteractiveServerRenderMode(prerender: false)); b.CloseComponent();
        b.AddMarkupContent(4, "<script src=\\"_framework/blazor.web.js\\"></script>"); b.CloseElement(); b.CloseElement();
    }
}
public sealed class Host : ComponentBase
{
    [Inject] private IServiceProvider Services { get; set; } = default!;
    protected override void BuildRenderTree(RenderTreeBuilder b) { b.OpenComponent<JsNode>(0); b.AddComponentParameter(1, "Type", Library.For(Services).${id}); b.AddComponentParameter(2, "Props", new JsObject()); b.CloseComponent(); }
}`;

test("translated effects, refs and events act on the browser like the original", { timeout: 180000 }, async t => {
  mkdirSync(join(import.meta.dirname, "artifacts"), { recursive: true });
  const root = mkdtempSync(join(import.meta.dirname, "artifacts/effects-"));
  const closing = [() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })];
  t.after(async () => { for (const close of closing.reverse()) await close(); });
  const file = join(root, "components.mjs");
  writeFileSync(file, source);
  writeFileSync(join(root, "react.mjs"), `import { createRoot } from "react-dom/client"; import { jsx } from "react/jsx-runtime"; import { App } from "./components.mjs"; createRoot(document.getElementById("root")).render(jsx(App, {}));`);
  const translator = createTranslator();
  const entry = translator.add(file, "App");
  assert.deepEqual(translator.reach(entry).flatMap(item => [...item.issues, ...item.limits]), []);
  writeFileSync(join(root, "Library.g.cs"), translator.emit("Generated", "Library"));
  writeFileSync(join(root, "Program.cs"), program(entry.id));
  writeFileSync(join(root, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net11.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultContentItems>false</EnableDefaultContentItems><RequiresAspNetWebAssets>true</RequiresAspNetWebAssets>
<EnforceCodeStyleInBuild>false</EnforceCodeStyleInBuild><TreatWarningsAsErrors>false</TreatWarningsAsErrors><CodeAnalysisTreatWarningsAsErrors>false</CodeAnalysisTreatWarningsAsErrors><RunAnalyzers>false</RunAnalyzers><NoWarn>CS0162;CS0168;CS0219;CS1591;BL0006</NoWarn></PropertyGroup>
<ItemGroup><ProjectReference Include="${runtime}" /></ItemGroup></Project>`);
  const compiled = spawnSync("dotnet", ["build", root, "-c", "Release", "-v", "q", "--nologo"], { encoding: "utf8", windowsHide: true });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const bundle = (await build({ entryPoints: [join(root, "react.mjs")], bundle: true, write: false, minify: true, logLevel: "error" })).outputFiles[0].text;
  const server = createServer((request, response) => { response.setHeader("content-type", request.url === "/" ? "text/html" : "text/javascript"); response.end(request.url === "/" ? `<!DOCTYPE html><html><body><div id="root"></div><script src="react.js"></script></body></html>` : bundle); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  closing.push(() => { server.closeAllConnections(); server.close(); });
  const app = spawn("dotnet", [join(root, "bin/Release/net11.0/App.dll"), "--urls", "http://127.0.0.1:0"], { cwd: root, windowsHide: true });
  closing.push(() => app.exitCode !== null || new Promise(done => { app.once("exit", done); app.kill(); }));
  let output = "";
  const address = await new Promise((done, fail) => { const read = data => { output += data; const found = output.match(/Now listening on: (\S+)/); if (found) done(found[1]); }; app.stdout.on("data", read); app.stderr.on("data", read); app.once("exit", () => fail(new Error(output))); });
  const browser = await chromium.launch();
  closing.push(() => browser.close());

  async function run(url, target) {
    const page = await browser.newPage();
    const errors = [], states = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !message.text().includes("favicon") && errors.push(message.text()));
    const read = async name => {
      for (const limit = Date.now() + 10000; target && Date.now() < limit && !isDeepStrictEqual(await snapshot(), target[states.length][1]);) await page.waitForTimeout(50);
      await page.waitForTimeout(400);
      states.push([name, await snapshot()]);
      await page.evaluate(() => document.body.removeAttribute("data-log"));
    };
    const snapshot = () => page.evaluate(() => { const log = ["ih ", "ced0 "].reduce((text, late) => text?.includes(late) ? text.replace(late, "") + late : text, document.body.getAttribute("data-log"));
        return { log, focus: document.activeElement.id, text: [...document.querySelectorAll("output")].map(item => item.id + "=" + item.textContent).join(" "), shown: getComputedStyle(document.querySelector("#oculto")).display, value: document.querySelector("#maiuscula").value, checked: document.querySelector("#fixo-x").checked }; });
    await page.goto(url);
    await page.waitForSelector("main", { timeout: 10000 }).catch(error => { throw new Error([error.message, ...errors, output].join("\n")); });
    await read("mount");
    await page.click("#passo"); await read("update");
    await page.click("#passo"); await read("unmount");
    await page.click("#focar"); await read("focus");
    await page.click("#guardar"); await read("store");
    await page.click("#maiuscula"); await page.keyboard.type("texto bem rapido", { delay: 20 }); await read("typing");
    await page.click("#ordem"); await read("order");
    await page.click("#fixo-y"); await read("radio");
    return { states, errors };
  }

  const expected = await run(`http://127.0.0.1:${server.address().port}/`);
  const actual = await run(address, expected.states);
  assert.deepEqual(expected.errors, []);
  assert.deepEqual(actual, expected, output);
  const other = await browser.newPage();
  await other.goto(address);
  await other.waitForSelector("#loja");
  await other.waitForTimeout(400);
  assert.equal(await other.textContent("#loja"), "a", "Module state must not reach another user");
});
