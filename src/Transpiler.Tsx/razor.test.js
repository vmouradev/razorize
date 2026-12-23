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

function emit(document, status = 0, ...args) {
  const result = spawnSync("dotnet", [inspector, "--razor", ...args], {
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
  const lines = render(t, result, `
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
    Console.WriteLine(status.ToHtmlString());`);
  const literal = ' @code { &quot;x&quot; } &lt;em&gt;&amp;&lt;/em&gt;';
  const label = '@{&lt;b&gt;} &amp; &quot;ok&quot;';
  assert.deepEqual(lines, [
    '<button title="Start">Off' + literal + '</button>',
    '<button disabled title="' + label + '">' + label + literal + '</button>',
    '<div hidden title="Ready"><svg viewBox="0 0 2 2"><path d="M0 1"></path></svg>Ready</div>'
  ]);
});

function render(t, result, program) {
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
${program}
});`);
  const run = spawnSync("dotnet", ["run", "-c", "Release"], { cwd: root, encoding: "utf8", timeout: 120000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  return run.stdout.trim().split(/\r?\n/);
}

test("structured values render indexed fields and invariant numbers without changing simple components", t => {
  const result = emit(read(`
    export function Price({row: item,amount}:{row?:{cells:{label:string}[]};amount:number}) {
      return <span title={item?.cells[0]?.label}>{amount}</span>
    }
    export function Plain(){return <b>ok</b>}
  `));
  assert.doesNotMatch(result.files.find(f => f.relativePath === "Plain.razor").content, /JsonElement|__Data|__Number/);
  assert.deepEqual(render(t, result, `
    System.Globalization.CultureInfo.CurrentCulture = new System.Globalization.CultureInfo("pt-BR");
    foreach (var row in new object[] { new { cells = new[] { new { label = "<a>" } } }, new { cells = Array.Empty<object>() } })
    {
        var values = new Dictionary<string, object?> {
            ["Row"] = System.Text.Json.JsonSerializer.SerializeToElement(row), ["Amount"] = 1.25
        };
        Console.WriteLine((await renderer.RenderComponentAsync<Price>(ParameterView.FromDictionary(values))).ToHtmlString());
    }
    foreach (var amount in new[] { -0d, 1e-7, -1e-6, 1e20, 1e21 })
    {
        var values = new Dictionary<string, object?> { ["Amount"] = amount };
        Console.WriteLine((await renderer.RenderComponentAsync<Price>(ParameterView.FromDictionary(values))).ToHtmlString());
    }`), ['<span title="&lt;a&gt;">1.25</span>', '<span>1.25</span>',
      '<span>0</span>', '<span>1e-7</span>', '<span>-0.000001</span>', '<span>100000000000000000000</span>',
      '<span>1e&#x2B;21</span>']);
});

test("local flags initialize once and typed callbacks support Blazor binding", t => {
  const result = emit(read(`import { useState } from "react";
    export function Local({initial=true}:{initial?:boolean}) {
      const [active,setActive] = useState(initial);
      return <button onClick={() => setActive(!active)}>{active ? "yes" : "no"}</button>;
    }
    export function Toggle({value,onValueChanged}:{value:boolean;onValueChanged:(next:boolean)=>void}) {
      return <button onClick={() => onValueChanged(!value)}>{value ? "yes" : "no"}</button>;
    }
    export function Relay({value,onValueChanged}:{value:boolean;onValueChanged:(next:boolean)=>void}) {
      return <Toggle value={value} onValueChanged={onValueChanged}/>;
    }`));
  assert.deepEqual(result.components[0].parameterMap, { initial: "Initial" });
  assert.deepEqual(result.components[1].parameterMap, { value: "Value", onValueChanged: "ValueChanged" });
  result.files.push({ relativePath: "Owner.razor", content: `@namespace Generated.Components
<Relay @bind-Value="selected" />
@code { private bool selected = false; }` });
  assert.deepEqual(render(t, result, `
    Console.WriteLine((await renderer.RenderComponentAsync<Local>()).ToHtmlString());
    Console.WriteLine((await renderer.RenderComponentAsync<Owner>()).ToHtmlString());`), [
    "<button>yes</button>", "<button>no</button>"
  ]);
});

test("finite variants select the same classes in Blazor", t => {
  const result = emit(read(`const sizes = { sm: "p-1", lg: "p-6" } as const;
    export function Sized({size = "sm", tone}:{size?:"sm"|"lg";tone:string}) {
      return <i className={\`b \${sizes[size]} \${tone === 'a"b' ? "x" : "y"}\`} hidden={size !== "sm"}/>;
    }`));
  assert.deepEqual(render(t, result, `
    foreach (var (size, tone) in new[] { (null, "a\\"b"), ("lg", "z") })
        Console.WriteLine((await renderer.RenderComponentAsync<Sized>(ParameterView.FromDictionary(
            new Dictionary<string, object?> { ["Size"] = size, ["Tone"] = tone }))).ToHtmlString());`), [
    '<i class="b p-1 x"></i>', '<i class="b p-6 y" hidden></i>'
  ]);
});

test("ARIA states, identifiers and numeric attributes match the HTML produced by React", t => {
  const result = emit(read(`import { useId } from "react";
    export function Panel({open, busy, extra}:{open:boolean; busy?:boolean; extra:boolean}) {
      const id = useId();
      return <section data-open={open} draggable={false} spellCheck={true}>
        <button aria-expanded={open} aria-controls={\`\${id}-body\`} aria-busy={busy} tabIndex={-1} disabled={!open}>x</button>
        <div id={\`\${id}-body\`} hidden={!open || !extra} tabIndex={0} aria-hidden={open && extra}>y</div></section>;
    }`));
  const html = render(t, result, `
    foreach (var isOpen in new[] { true, false })
        Console.WriteLine((await renderer.RenderComponentAsync<Panel>(ParameterView.FromDictionary(
            new Dictionary<string, object?> { ["Open"] = isOpen, ["Extra"] = true }))).ToHtmlString());`);
  const ids = html.map(line => line.match(/id="(id-[0-9a-f]{32})-body"/)[1]);
  assert.notEqual(ids[0], ids[1]);
  assert.deepEqual(html.map((line, index) => line.replaceAll(ids[index], "ID")), [
    '<section data-open="true" draggable="false" spellCheck="true"><button aria-expanded="true" aria-controls="ID-body" tabIndex="-1">x</button><div id="ID-body" tabIndex="0" aria-hidden="true">y</div></section>',
    '<section data-open="false" draggable="false" spellCheck="true"><button aria-expanded="false" aria-controls="ID-body" tabIndex="-1" disabled>x</button><div id="ID-body" hidden tabIndex="0" aria-hidden="false">y</div></section>'
  ]);
  const title = emit(read("export function A({on}:{on:boolean}){return <i title={on}/>}"), 1);
  assert.equal(title.diagnostics[0].code, "unsupported-attribute");
});

test("effects without a disposal translation block emission", () => {
  const doc = read(`import {useEffect} from "react";
    export function Alert(){useEffect(()=>{document.title="title"},[]);return <span>Ok</span>}`);
  assert.equal(emit(doc, 1).files.length, 0);
});

test("a style scope marks every generated element without touching consumer content", t => {
  const document = read(`export function Box({on, children}:{on:boolean; children:React.ReactNode}) {
    return <section>{on && <b>on</b>}<br/>{children}</section>;
  }`);
  assert.doesNotMatch(emit(document).files[0].content, /data-ui/);
  const result = emit(document, 0, "--scope", "lib");
  assert.deepEqual(render(t, result, `
    var values = new Dictionary<string, object?> { ["On"] = true,
      ["ChildContent"] = (RenderFragment)(b => b.AddMarkupContent(0, "<i>mine</i>")) };
    Console.WriteLine((await renderer.RenderComponentAsync<Box>(ParameterView.FromDictionary(values))).ToHtmlString());`),
  ['<section data-ui="lib"><b data-ui="lib">on</b><br data-ui="lib"><i>mine</i></section>']);
  const invalid = spawnSync("dotnet", [inspector, "--razor", "--scope", 'x"y'], { input: "{}", encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stderr).code, "option");
  document.components[0].content[0].attributes.push({
    name: "data-ui", kind: "text", value: { kind: "literal-text", value: "other" }, span: document.components[0].span
  });
  assert.equal(emit(document, 1, "--scope", "lib").diagnostics[0].code, "unsupported-attribute");
});

const frame = `export function Frame({children="empty", onClick}:{children?:React.ReactNode; onClick?:()=>void}) {
  return <button onClick={onClick}>{children}</button>;
}
export function Wrapper({onClick}:{onClick?:()=>void}) {
  return <Frame onClick={onClick}><span>OK</span></Frame>;
}`;

test("local references project content and preserve slot fallback and callbacks", t => {
  const doc = read(frame);
  doc.components.reverse();
  const result = emit(doc);
  assert.deepEqual(render(t, result, `
    Console.WriteLine((await renderer.RenderComponentAsync<Wrapper>()).ToHtmlString());
    Console.WriteLine((await renderer.RenderComponentAsync<Frame>()).ToHtmlString());`), [
    "<button><span>OK</span></button>", "<button>empty</button>"
  ]);
});

test("forwarding missing values preserves child defaults and distinguishes false and empty", t => {
  const result = emit(read(`
    export function Target({children="none", title="default", active=true}:
      {children?:React.ReactNode; title?:string; active?:boolean}) {
      return <div hidden={active} title={title}>{children}</div>;
    }
    export function Relay({children, title, active}:
      {children?:React.ReactNode; title?:string; active?:boolean}) {
      return <Target title={title} active={active}>{children}</Target>;
    }
    export function Forward({on, active}:{on:boolean; active?:boolean}) {
      return <Target active={on ? active : false}/>;
    }`));
  assert.deepEqual(render(t, result, `
    Console.WriteLine((await renderer.RenderComponentAsync<Relay>()).ToHtmlString());
    var values = new Dictionary<string, object?> { ["Title"] = "", ["Active"] = false };
    var view = await renderer.RenderComponentAsync<Relay>(ParameterView.FromDictionary(values));
    Console.WriteLine(view.ToHtmlString());
    var args = new Dictionary<string, object?> { ["On"] = true };
    Console.WriteLine((await renderer.RenderComponentAsync<Forward>(ParameterView.FromDictionary(args))).ToHtmlString());`), [
    '<div hidden title="default">none</div>', '<div title="">none</div>', '<div hidden title="default">none</div>'
  ]);
});

test("explicit keys outside lists are never silently discarded or rendered as HTML", () => {
  const result = emit(read(`
    export function Field(){ return <input key="a"/> }
    export function Group(){ return <React.Fragment key="b"><span/></React.Fragment> }`), 1);
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.diagnostics.map(d => d.code), ["react-key", "react-key"]);
});

test("unknown slots block dependent parents without suppressing independent exports", () => {
  const doc = read(frame + button);
  doc.components[0].content[0].children[0].name = "context";
  const result = emit(doc, 1);
  assert.deepEqual(result.files.map(file => file.relativePath), ["ActionButton.razor"]);
  assert.deepEqual(result.diagnostics.map(d => d.code), ["unknown-slot-context", "blocked-component"]);
});

test("keyed components support both mount branches and reject duplicate keys", t => {
  const result = emit(read(`
    export function Item({label}:{label:string}) {return <li>{label}</li>}
    export function Rows({items, mounted}:{items:string[]; mounted:boolean}) {
      return <div>{mounted ? <ul>{items.map(item => <Item key={item} label={item}/>)}</ul> : <span>off</span>}</div>
    }`));
  const rows = result.files.find(f => f.relativePath === "Rows.razor");
  assert.match(rows.content, /@key=/);
  assert.deepEqual(render(t, result, `
    async System.Threading.Tasks.Task Show(bool mounted, string[] items)
    {
        var args = new Dictionary<string, object?> { ["Items"] = items, ["Mounted"] = mounted };
        var view = await renderer.RenderComponentAsync<Rows>(ParameterView.FromDictionary(args));
        Console.WriteLine(view.ToHtmlString());
    }
    await Show(true, ["b", "a"]);
    await Show(false, ["a", "a"]);
    try { await Show(true, ["a", "a"]); }
    catch (InvalidOperationException e) { Console.WriteLine(e.Message); }`), [
    "<div><ul><li>b</li><li>a</li></ul></div>", "<div><span>off</span></div>", "duplicate-key"
  ]);
});

test("guarded fragments keep sibling key scopes separate and preserve text", t => {
  const result = emit(read(`export function Nested({on, items}:{on:boolean; items:string[]}) {
    return <>{on && <>{items.map(x => <b key={x}>{x}</b>)}{items.map(y => <i key={y}>{y}</i>)}</>}</>
  }`));
  assert.deepEqual(render(t, result, `
    var values = new Dictionary<string, object?> { ["Items"] = new[] { "x&y" }, ["On"] = true };
    var view = await renderer.RenderComponentAsync<Nested>(ParameterView.FromDictionary(values));
    Console.WriteLine(view.ToHtmlString());`), ["<b>x&amp;y</b><i>x&amp;y</i>"]);
});

test("SVG text is preserved inside conditional and keyed code blocks", t => {
  const result = emit(read(`export function Chart({on, items}:{on:boolean; items:string[]}) {
    return <svg>{on && <text>Title</text>}{items.map(x => <text key={x}>{x}</text>)}</svg>
  }`));
  assert.deepEqual(render(t, result, `
    var values = new Dictionary<string, object?> { ["Items"] = new[] { "x" }, ["On"] = true };
    var view = await renderer.RenderComponentAsync<Chart>(ParameterView.FromDictionary(values));
    Console.WriteLine(view.ToHtmlString());`), ["<svg><text>Title</text><text>x</text></svg>"]);
});

test("list mutations cannot silently change the order used for rendering", () => {
  const result = emit(read(`export function Sorted({items}:{items:string[]}) {
    items.sort();
    return <div>{items.map(item => <i key={item}>{item}</i>)}</div>;
  }`), 1);
  assert.deepEqual(result.files, []);
});

test("component cycles are diagnosed before emitting recursive markup", () => {
  const result = emit(read("export function Recursive(){return <Recursive/>}"), 1);
  assert.deepEqual(result.files, []);
  assert.equal(result.diagnostics[0].code, "component-cycle");
});

test("shared slots are forwarded once or diagnosed when their identity cannot be guaranteed", () => {
  const result = emit(read(`
    export function Direct({children, on}:{children:React.ReactNode; on:boolean}) {
      return on ? <>{children}</> : <>{children}</>;
    }
    export function NestedSlot({children, on}:{children:React.ReactNode; on:boolean}) {
      return on ? <div>{children}</div> : <div>{children}</div>;
    }`), 1);
  assert.deepEqual(result.files.map(file => file.relativePath), ["Direct.razor"]);
  assert.equal(result.files[0].content.match(/@\(ChildContent\)/g).length, 1);
  assert.equal(result.diagnostics[0].code, "unsupported-slot-identity");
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
