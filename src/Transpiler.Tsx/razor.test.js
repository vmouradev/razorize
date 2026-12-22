import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const inspector = fileURLToPath(new URL(
  "../../tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll", import.meta.url));
const button = `export function ActionButton({label, active = false, onClick}:
  {label:string; active?:boolean; onClick?:()=>void}) {
    return <button disabled={active} title={label} onClick={onClick}>
      {active ? label : "Off"}{' @code { "x" } <em>&</em>'}
    </button>;
}`;

function read(source) {
  const cli = fileURLToPath(new URL("cli.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "--component"], { input: source, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function emit(document, status = 0) {
  const result = spawnSync("dotnet", [inspector, "--razor"], {
    input: JSON.stringify(document), encoding: "utf8"
  });
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test("a standalone Blazor consumer renders both branches and encodes literal and parameter text", t => {
  const document = read(button + `
    export function Status({title = "Ready", active = true, label = title}:
      {title?:string; active?:boolean; label?:string}) {
      return <div hidden={active} title={label}><svg viewBox="0 0 2 2"><path d="M0 1"/></svg>{label}</div>;
    }
    export function Badge({badge, buildRenderTree, Label, label}:
      {badge:string;buildRenderTree:string;Label:string;label:string}) {
      return <span>{badge}{buildRenderTree}{Label}{label}</span>;
    }`);
  const result = emit(document);
  assert.deepEqual(result, emit(document));
  assert.deepEqual(result.files.map(f => f.relativePath), ["ActionButton.razor", "Status.razor", "Badge.razor"]);
  assert.deepEqual(result.components[0].parameterMap, { label: "Label", active: "Active", onClick: "OnClick" });
  assert.match(result.files[0].content, /@onclick=/);
  const root = mkdtempSync(join(tmpdir(), "razor-consumer-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of result.files) writeFileSync(join(root, file.relativePath), file.content);
  writeFileSync(join(root, "Consumer.csproj"), `<Project Sdk="Microsoft.NET.Sdk.Razor">
    <PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType>
      <Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors>
    </PropertyGroup>
    <ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /></ItemGroup>
  </Project>`);
  writeFileSync(join(root, "Program.cs"), `using System;
using System.Collections.Generic;
using Generated.Components;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using var services = new ServiceCollection().AddLogging().BuildServiceProvider();
await using var renderer = new HtmlRenderer(services, services.GetRequiredService<ILoggerFactory>());
await renderer.Dispatcher.InvokeAsync(async () =>
{
    foreach (var active in new[] { false, true })
    {
        var values = new Dictionary<string, object?>
        {
            [nameof(ActionButton.Active)] = active,
            [nameof(ActionButton.Label)] = active ? "@{<b>} & \\"ok\\"" : "Start"
        };
        var view = await renderer.RenderComponentAsync<ActionButton>(ParameterView.FromDictionary(values));
        Console.WriteLine(view.ToHtmlString());
    }
    var status = await renderer.RenderComponentAsync<Status>();
    Console.WriteLine(status.ToHtmlString());
});`);
  const run = spawnSync("dotnet", ["run", "-c", "Release"], { cwd: root, encoding: "utf8", timeout: 120000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const literal = ' @code { &quot;x&quot; } &lt;em&gt;&amp;&lt;/em&gt;';
  const label = '@{&lt;b&gt;} &amp; &quot;ok&quot;';
  assert.deepEqual(run.stdout.trim().split(/\r?\n/), [
    '<button title="Start">Off' + literal + '</button>',
    '<button disabled title="' + label + '">' + label + literal + '</button>',
    '<div hidden title="Ready"><svg viewBox="0 0 2 2"><path d="M0 1"></path></svg>Ready</div>'
  ]);
});

test("case insensitive collisions are resolved consistently for parameters and file names", () => {
  const doc = read(`export function Badge({badge, label, Label}:{badge:string;label:string;Label:string}){
    return <span>{badge}{label}{Label}</span>;
  }
  export function BADGE(){return <span/>}`);
  const result = emit(doc);
  assert.equal(new Set(result.files.map(f => f.relativePath.toLowerCase())).size, 2);
  const badge = result.components.find(c => c.exportName === "Badge");
  const names = [badge.razorTypeName, ...Object.values(badge.parameterMap)];
  assert.equal(new Set(names.map(n => n.toLowerCase())).size, 4);
  doc.components.reverse();
  assert.deepEqual(emit(doc).components.find(c => c.exportName === "Badge"), badge);
});

test("opaque expressions and malformed markup block only their own exports", () => {
  const doc = read(button + `
    export function Unsupported(){return <div>{Math.random()}</div>}
    export function Unsafe(){return <div/>}`);
  doc.components.find(c => c.exportName === "Unsafe").content[0].tagName = 'div>@code{';
  const result = emit(doc, 1);
  assert.deepEqual(result.files.map(f => f.relativePath), ["ActionButton.razor"]);
  assert.equal(result.components.filter(c => c.status === "blocked").length, 2);
  assert.ok(result.diagnostics.length >= 2);
});

test("invalid attribute names and executable contexts produce no markup", () => {
  const doc = read(button);
  const node = doc.components[0].content[0];
  for (const name of ["@onclick", 'x" disabled', "ONerror", "srcdoc"]) {
    node.attributes[1].name = name;
    const result = emit(doc, 1);
    assert.deepEqual(result.files, []);
    assert.equal(result.diagnostics[0].code, "unsupported-attribute");
  }
  node.attributes[1].name = "title";
  node.tagName = "script";
  assert.equal(emit(doc, 1).diagnostics[0].code, "unsupported-element");
});
