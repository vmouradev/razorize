import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";
import { createTranslator } from "../../src/Transpiler.Tsx/script-translator.js";

const runtime = resolve(import.meta.dirname, "../../src/Transpiler.Runtime/Transpiler.Runtime.csproj");
export const isWasm = process.env.BLAZOR_HOST === "wasm";
// BROWSER_CHANNEL runs the suite on an installed browser, such as "msedge".
const launch = () => {
  const name = process.env.BROWSER_ENGINE ?? "chromium";
  const engine = new Map([["chromium", chromium], ["firefox", firefox], ["webkit", webkit]]).get(name);
  if (!engine) throw new Error(`Unknown BROWSER_ENGINE '${name}'.`);
  return engine.launch(name === "chromium" ? { channel: process.env.BROWSER_CHANNEL } : {});
};
const hosts = {
  App: id => `public sealed class Host : JsComponent
{
    protected override object? ScriptType => Library.For(ScriptServices).${id};
    protected override void WriteProps(JsObject props) { }
}`,
  toggle: id => `public sealed class Host : ComponentBase
{
    bool isOpen;
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.OpenElement(0, "button"); b.AddAttribute(1, "id", "alternar"); b.AddAttribute(2, "onclick", EventCallback.Factory.Create(this, () => isOpen = !isOpen)); b.CloseElement();
        if (isOpen) { b.OpenComponent<Entry>(3); b.CloseComponent(); }
    }
}
public sealed class Entry : JsComponent
{
    protected override object? ScriptType => Library.For(ScriptServices).${id};
    protected override void WriteProps(JsObject props) { }
}`,
  reference: id => `public sealed class Host : ComponentBase
{
    ElementReference anchor, field;
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.OpenElement(0, "p"); b.AddAttribute(1, "id", "alvo"); b.AddElementReferenceCapture(2, value => anchor = value); b.CloseElement();
        b.OpenElement(3, "button"); b.AddAttribute(4, "id", "focar"); b.AddAttribute(5, "onclick", EventCallback.Factory.Create(this, async () => await field.FocusAsync())); b.CloseElement();
        b.OpenComponent<Entry>(6); b.AddComponentParameter(7, "ElementRef", (Action<ElementReference>)(value => field = value)); b.AddComponentParameter(8, "Target", anchor); b.CloseComponent();
    }
}
public sealed class Entry : JsComponent
{
    [Parameter] public Action<ElementReference>? ElementRef { get; set; }
    [Parameter] public object? Target { get; set; }
    protected override object? ScriptType => Library.For(ScriptServices).${id};
    protected override void WriteProps(JsObject props) { SetReference(props, ElementRef); Set(props, "target", Target); }
}`,
  both: id => `public sealed class Host : ComponentBase
{
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.OpenElement(0, "div"); b.AddAttribute(1, "id", "native"); b.OpenComponent<Generated.Components.App>(2); b.CloseComponent(); b.CloseElement();
        b.OpenElement(3, "div"); b.AddAttribute(4, "id", "runtime"); b.OpenComponent<Entry>(5); b.CloseComponent(); b.CloseElement();
    }
}
public sealed class Entry : JsComponent
{
    protected override object? ScriptType => Library.For(ScriptServices).${id};
    protected override void WriteProps(JsObject props) { }
}`,
  mount: id => `public sealed class Host : ComponentBase
{
    bool isClosed;
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.OpenElement(0, "button"); b.AddAttribute(1, "id", "fechar"); b.AddAttribute(2, "onclick", EventCallback.Factory.Create(this, () => isClosed = true)); b.CloseElement();
        if (!isClosed) { b.OpenComponent<JsMount>(3); b.AddComponentParameter(4, "Script", (Func<IServiceProvider, object?>)(services => Library.For(services).${id})); b.AddComponentParameter(5, "id", "root"); b.CloseComponent(); }
    }
}`
};
const originals = {
  reference: `import "./components.mjs";`,
  App: `import { createRoot } from "react-dom/client"; import { jsx } from "react/jsx-runtime"; import { App } from "./components.mjs"; createRoot(document.getElementById("root")).render(jsx(App, {}));`,
  toggle: `import { createRoot } from "react-dom/client"; import { jsx } from "react/jsx-runtime"; import { App } from "./components.mjs"; let root; document.getElementById("alternar").onclick = () => { if (root) { root.unmount(); root = undefined; } else { root = createRoot(document.getElementById("root")); root.render(jsx(App, {})); } };`,
  mount: `import { mount } from "./components.mjs"; const clean = mount(document.getElementById("root")); document.getElementById("fechar").onclick = () => { clean?.(); document.getElementById("root").remove(); };`
};
originals.both = originals.App;
const usings = "using Generated; using Transpiler.Runtime; using Microsoft.AspNetCore.Components; using Microsoft.AspNetCore.Components.Rendering; using Microsoft.AspNetCore.Components.Web;";
const program = host => `${usings}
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
        b.AddMarkupContent(0, "<!DOCTYPE html>"); b.OpenElement(1, "html"); b.AddMarkupContent(9, "<head><link rel=\\"icon\\" href=\\"data:,\\"></head>"); b.OpenElement(2, "body"); b.OpenComponent<Host>(3); b.AddComponentRenderMode(new InteractiveServerRenderMode(prerender: false)); b.CloseComponent();
        b.AddMarkupContent(4, "<script src=\\"_framework/blazor.web.js\\"></script>"); b.CloseElement(); b.CloseElement();
    }
}
${host}`;

const wasmProgram = host => `${usings} using Microsoft.AspNetCore.Components.WebAssembly.Hosting;
var builder = WebAssemblyHostBuilder.CreateDefault(args);
builder.RootComponents.Add<Host>("body");
await builder.Build().RunAsync();
${host}`;
export const wasmProject = `<Project Sdk="Microsoft.NET.Sdk.BlazorWebAssembly"><PropertyGroup><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><WasmFingerprintAssets>false</WasmFingerprintAssets><CompressionEnabled>false</CompressionEnabled>
<EnforceCodeStyleInBuild>false</EnforceCodeStyleInBuild><TreatWarningsAsErrors>false</TreatWarningsAsErrors><CodeAnalysisTreatWarningsAsErrors>false</CodeAnalysisTreatWarningsAsErrors><RunAnalyzers>false</RunAnalyzers><NoWarn>CS0162;CS0168;CS0219;CS1998;CS1591;BL0006</NoWarn></PropertyGroup>
<ItemGroup><PackageReference Include="Microsoft.AspNetCore.Components.WebAssembly" Version="10.0.16" /><ProjectReference Include="${runtime}" /></ItemGroup></Project>`;
export const wasmPage = '<!DOCTYPE html><html><head><link rel="icon" href="data:," /><base href="/" /></head><body><script src="_framework/blazor.webassembly.js"></script></body></html>';
const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml" };

export async function serve(root) {
  const server = createServer((request, response) => {
    const path = request.url === "/" ? "index.html" : request.url.split("?")[0];
    try {
      const content = readFileSync(join(root, path));
      response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
      response.end(content);
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return server;
}

// "App" is a React component. "toggle" opens and closes it from the page. "mount" is any function that fills an element, so its framework is translated too. "both" also shows the Razor files given in "files".
export async function openApp(t, name, source, kind = "App", files = []) {
  mkdirSync(join(import.meta.dirname, "artifacts"), { recursive: true });
  const root = mkdtempSync(join(import.meta.dirname, `artifacts/${name}-`));
  const closing = [() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })];
  t.after(async () => { for (const close of closing.reverse()) await close(); });
  const file = join(root, "components.mjs");
  writeFileSync(file, source);
  writeFileSync(join(root, "react.mjs"), originals[kind]);
  const translator = createTranslator(kind === "mount" ? { bindings: [] } : {});
  const entry = translator.add(file, ["toggle", "reference", "both"].includes(kind) ? "App" : kind);
  assert.deepEqual(translator.reach(entry).flatMap(item => item.issues), []);
  writeFileSync(join(root, "Library.g.cs"), translator.emit("Generated", "Library"));
  for (const { relativePath, content } of files) writeFileSync(join(root, relativePath), content);
  if (isWasm) {
    mkdirSync(join(root, "wwwroot"));
    writeFileSync(join(root, "wwwroot/index.html"), wasmPage);
  }
  writeFileSync(join(root, "Program.cs"), (isWasm ? wasmProgram : program)(hosts[kind](entry.id)));
  writeFileSync(join(root, "App.csproj"), isWasm ? wasmProject : `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net11.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableDefaultContentItems>false</EnableDefaultContentItems><RequiresAspNetWebAssets>true</RequiresAspNetWebAssets>
<EnforceCodeStyleInBuild>false</EnforceCodeStyleInBuild><TreatWarningsAsErrors>false</TreatWarningsAsErrors><CodeAnalysisTreatWarningsAsErrors>false</CodeAnalysisTreatWarningsAsErrors><RunAnalyzers>false</RunAnalyzers><NoWarn>CS0162;CS0168;CS0219;CS1998;CS1591;BL0006</NoWarn></PropertyGroup>
<ItemGroup><Content Include="*.razor" /><ProjectReference Include="${runtime}" /></ItemGroup></Project>`);
  const compiled = spawnSync("dotnet", [isWasm ? "publish" : "build", root, "-c", "Release", "-v", "q", "--nologo"], { encoding: "utf8", windowsHide: true });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const bundle = (await build({ entryPoints: [join(root, "react.mjs")], bundle: true, write: false, minify: true, define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" })).outputFiles[0].text;
  const server = createServer((request, response) => { response.setHeader("content-type", request.url === "/" ? "text/html" : "text/javascript"); response.end(request.url === "/" ? `<!DOCTYPE html><html><head><link rel="icon" href="data:,"></head><body>${{ mount: "<button id=fechar></button>", toggle: "<button id=alternar></button>" }[kind] ?? ""}<div id="root"></div><script src="react.js"></script></body></html>` : bundle); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  closing.push(() => { server.closeAllConnections(); server.close(); });
  if (isWasm) {
    const files = await serve(join(root, "bin/Release/net10.0/publish/wwwroot"));
    closing.push(() => { files.closeAllConnections(); files.close(); });
    const browser = await launch();
    closing.push(() => browser.close());
    return { react: `http://127.0.0.1:${server.address().port}/`, address: `http://127.0.0.1:${files.address().port}/`, browser, output: () => "" };
  }
  const app = spawn("dotnet", [join(root, "bin/Release/net11.0/App.dll"), "--urls", "http://127.0.0.1:0"], { cwd: root, windowsHide: true });
  closing.push(() => app.exitCode !== null || new Promise(done => { app.once("exit", done); app.kill(); }));
  let output = "";
  const address = await new Promise((done, fail) => { const read = data => { output += data; const found = output.match(/Now listening on: (\S+)/); if (found) done(found[1]); }; app.stdout.on("data", read); app.stderr.on("data", read); app.once("exit", () => fail(new Error(output))); });
  const browser = await launch();
  closing.push(() => browser.close());
  return { react: `http://127.0.0.1:${server.address().port}/`, address, browser, output: () => output };
}
