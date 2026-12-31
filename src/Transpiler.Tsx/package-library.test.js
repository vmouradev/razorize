import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { convertPackage } from "./package-library.js";
import { readPackageTypes } from "./package-types.js";

const source = {
  "node_modules/@types/react/package.json": '{"name":"@types/react","version":"19.0.0","types":"index.d.ts"}',
  "node_modules/@types/react/index.d.ts": `export interface ReactElement { type: any; props: any; key: string | null }
export type ReactNode = ReactElement | string | number | boolean | null | undefined;
export interface SyntheticEvent { type: string }
export interface MouseEvent extends SyntheticEvent { clientX: number }
export interface HTMLAttributes { title?: string; onClick?: (event: MouseEvent) => void; children?: ReactNode }
export class Component<P = {}, S = {}> { constructor(props: P); readonly props: Readonly<P>; state: Readonly<S>; setState(state: Partial<S>): void; render(): ReactNode }
export interface Context<T> { Provider: any; (props: { value: T }): ReactElement }`,
  "node_modules/@acme/ui/package.json": '{"name":"@acme/ui","version":"2.1.0","license":"MIT","author":"Acme","exports":{".":{"import":{"types":"./index.d.ts","default":"./index.mjs"}},"./styles.css":"./styles.css"}}',
  "node_modules/@acme/ui/LICENSE": "MIT License",
  "node_modules/@acme/ui/notice/index.txt": "a component folder",
  "node_modules/@acme/ui/styles.css": ".tab { color: red }",
  "node_modules/@acme/ui/index.d.ts": `import { Component } from "react";
import type { Context, HTMLAttributes, ReactElement, ReactNode } from "react";
type Space = "sm" | "md" | (string & {}) | number;
export interface ProviderSettings { tone?: string; children?: ReactNode }
export declare function Provider(props?: ProviderSettings): ReactElement;
export interface TabsProps<Value extends string | number = string> extends HTMLAttributes { value?: Value | null; gap?: Space | { base?: Space }; size?: number; loop?: boolean; items?: string[]; legend?: ReactNode; style?: { [name: string]: any };
  className?: string; __size?: string; tabs?: string; onPick?: (value: string) => void; onOpen?: (value: boolean) => void; onPress?: (event: MouseEvent) => void; component?: any }
export declare function Tabs(props: TabsProps): ReactElement;
export interface TabProps { name: string; isActive?: boolean; onPick?: () => void; children?: any }
export declare const Tab: (props: TabProps) => ReactElement;
export declare const Portal: { (props: { children?: ReactNode }): any; $$typeof: symbol };
export declare function Loader(props: { url: string }): ReactElement;
export interface MeterProps { from?: string; set?: string; label: string; unit: string; onRead?: (value: string) => void }
export declare class Meter extends Component<MeterProps, { count: number }> { static defaultProps: { unit: string }; read(): void }
export declare class Store { constructor(name: string); name: string }
export declare const Tone: Context<string>;
export declare function toTone(value: string): string;
export declare const VERSION: string;`,
  "node_modules/@acme/ui/index.mjs": `import { Children, Component, cloneElement, createContext, isValidElement, useContext, useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { createPortal } from "react-dom";
export const Tone = createContext("none");
export const VERSION = "2";
export const toTone = value => value;
export function Provider({ tone = "light", children }) { useEffect(() => { document.title = tone; }); return jsx(Tone, { value: tone, children }); }
export const Tab = ({ name, isActive, onPick, children }) => jsx("button", { type: "button", "aria-pressed": isActive, onClick: onPick, children: children ?? name });
export function Tabs({ value: initial, gap, size, loop, items, legend, tabs, onPick, onOpen, onPress, component: Root = "div", children, ...rest }) {
  const [value, setValue] = useState(initial);
  const list = Children.map(children, child => isValidElement(child) && child.props.name ? cloneElement(child, { isActive: child.props.name === value, onPick: () => { setValue(child.props.name); onPick?.(child.props.name); onOpen?.(true); } })
    : isValidElement(child) ? cloneElement(child, { className: [child.props.className, "extra"].join(" ") }) : jsx("i", { children: child }));
  return jsxs(Root, { ...rest, "data-gap": typeof gap === "object" ? gap.base : typeof gap + gap, "data-tone": useContext(Tone), "data-count": Children.count(children), "data-items": items?.join(), "data-size": size, children: [legend && jsx("b", { children: legend }), list] });
}
export function Portal({ children }) { return createPortal(children, document.body); }
export function Loader({ url }) { class Own extends HTMLElement {} return new Own(url); }
export class Store { constructor(name) { this.name = name; } }
export class Meter extends Component { static defaultProps = { unit: "cm" }; state = { count: 1 }; render() { return jsx("s", { children: this.props.label + this.state.count + this.props.unit }); } }`
};

const program = `using Demo.Ui.Components; using Demo.Ui.Runtime; using Microsoft.AspNetCore.Components; using Microsoft.AspNetCore.Components.HtmlRendering.Infrastructure; using Microsoft.AspNetCore.Components.Rendering; using Microsoft.AspNetCore.Components.RenderTree; using Microsoft.AspNetCore.Components.Web; using Microsoft.Extensions.DependencyInjection; using Microsoft.Extensions.Logging.Abstractions;
ServiceProvider services = new ServiceCollection().BuildServiceProvider();
await using Probe probe = new(services);
await probe.Dispatcher.InvokeAsync(async () => { var root = probe.BeginRenderingComponent(typeof(Page), ParameterView.Empty); await root.QuiescenceTask; Console.WriteLine(root.ToHtmlString()); await probe.Click("second"); Console.WriteLine(root.ToHtmlString()); await probe.Click("own"); Console.WriteLine(root.ToHtmlString()); });
await services.DisposeAsync();
sealed class Page : ComponentBase
{
    string log = "";
    protected override void BuildRenderTree(RenderTreeBuilder b)
    {
        b.OpenComponent<Provider>(0); b.AddComponentParameter(1, "Tone", "dark"); b.AddComponentParameter(2, "ChildContent", (RenderFragment)(c =>
        {
            c.OpenComponent<Tabs>(0); c.AddComponentParameter(1, "Value", "first"); c.AddComponentParameter(2, "Gap", "8"); c.AddComponentParameter(3, "Size", 2.5); c.AddComponentParameter(4, "Items", new[] { "a", "b" });
            c.AddComponentParameter(5, "Legend", (RenderFragment)(l => l.AddMarkupContent(0, "<u>Legenda</u>"))); c.AddComponentParameter(6, "class", "tabs"); c.AddComponentParameter(7, "Style", "margin-top: 2px; --x: 1"); c.AddComponentParameter(8, "data-id", 7);
            c.AddComponentParameter(9, "OnPick", EventCallback.Factory.Create<string?>(this, value => log += value)); c.AddComponentParameter(10, "OnOpen", EventCallback.Factory.Create<bool>(this, value => log += value));
            c.AddComponentParameter(11, "ChildContent", (RenderFragment)(t =>
            {
                t.AddMarkupContent(0, "\\n    "); t.OpenComponent<Tab>(1); t.AddComponentParameter(2, "Name", "first"); t.CloseComponent(); t.AddMarkupContent(3, "\\n    ");
                t.OpenComponent<Tab>(4); t.AddComponentParameter(5, "Name", "second"); t.AddComponentParameter(6, "ChildContent", (RenderFragment)(x => x.AddContent(0, "Segunda"))); t.CloseComponent();
                t.AddMarkupContent(7, "<a class=\\"link\\" href=\\"/x?a=1&amp;b=2\\">Um &lt;b&gt;</a>\\n<hr>"); t.AddContent(8, "solto");
                t.OpenElement(9, "input"); t.AddAttribute(10, "value", "v"); t.AddAttribute(11, "onclick", EventCallback.Factory.Create<MouseEventArgs>(this, _ => log += "!")); t.CloseElement();
            })); c.CloseComponent();
            c.OpenComponent<Tabs>(12); c.AddComponentParameter(13, "GapObject", new { @base = "sm" }); c.AddComponentParameter(14, "Component", "nav"); c.CloseComponent();
        })); b.CloseComponent(); b.AddContent(20, log); b.OpenComponent<Meter>(21); b.AddComponentParameter(22, "Label", "alto"); b.CloseComponent();
    }
}
sealed class Probe(IServiceProvider services) : StaticHtmlRenderer(services, NullLoggerFactory.Instance)
{
    public Task Click(string target) => DispatchEventAsync(Find(target), null, new MouseEventArgs());
    ulong Find(string target) { ulong result = 0; void Visit(int id) { var frames = GetCurrentRenderTreeFrames(id); string tag = ""; for (int i = 0; i < frames.Count; i++) { var f = frames.Array[i]; if (f.FrameType == RenderTreeFrameType.Element) tag = f.ElementName; if (f.FrameType == RenderTreeFrameType.Attribute && f.AttributeName == "onclick" && (target == "own") == (tag == "input")) result = f.AttributeEventHandlerId; if (f.FrameType == RenderTreeFrameType.Component) Visit(f.ComponentId); } } Visit(0); return result; }
}`;

function workspace(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "package-library-")));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const [path, content] of Object.entries(source)) {
    mkdirSync(dirname(join(root, "in", path)), { recursive: true });
    writeFileSync(join(root, "in", path), content);
  }
  return { root, input: join(root, "in"), options: { packageName: "@acme/ui", provider: "Provider", output: join(root, "out"), name: "Demo.Ui" } };
}

test("package contracts can be supplied independently and conflicting matches are rejected", t => {
  const root = mkdtempSync(join(tmpdir(), "component-contract-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, "index.d.ts");
  writeFileSync(file, "export declare function Score(props: { points: number }): number;");
  const numeric = ({ checker }) => ({
    match(name, type) {
      const [signature] = type.getCallSignatures();
      if (!signature || checker.typeToString(signature.getReturnType()) !== "number") return null;
      return { props: checker.getTypeOfSymbol(signature.getParameters()[0]) };
    }
  });
  assert.equal(readPackageTypes(file).describe("Score"), null);
  const described = readPackageTypes(file, [numeric]);
  assert.deepEqual(described.bindings, []);
  assert.equal(described.describe("Score").parameters[0].kind, "number");
  assert.throws(() => readPackageTypes(file, [numeric, numeric]).describe("Score"), { code: "ambiguous-component" });
});

test("names combined by the types stay as free attributes instead of parameters", t => {
  const root = mkdtempSync(join(tmpdir(), "combined-names-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, "index.d.ts");
  writeFileSync(file, `
interface Parts { root: { title: string; hidden: boolean }; icon: { title: string } }
type Combined = { [Key in { [Part in keyof Parts]: \`pt-\${Part}-\${keyof Parts[Part] & string}\` }[keyof Parts]]?: string };
type Events = { [Name in "open" | "close" as \`on\${Capitalize<Name>}\`]?: () => void };
export interface PanelProps extends Combined, Events { pt?: Parts; "aria-level"?: number }
export declare function Panel(props: PanelProps): string;`);
  assert.deepEqual(readPackageTypes(file).describe("Panel").parameters.map(item => item.source).sort(), ["aria-level", "onClose", "onOpen", "pt"]);
});

test("parameters that many components repeat are declared once", async t => {
  const root = mkdtempSync(join(tmpdir(), "shared-parameters-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const input = join(root, "in"), home = join(input, "node_modules", "sample-ui"), output = join(root, "out"), app = join(root, "app");
  mkdirSync(home, { recursive: true });
  mkdirSync(app);
  const shared = Array.from({ length: 120 }, (_, index) => "tone" + index);
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "sample-ui", version: "1.0.0", license: "MIT", types: "index.d.ts", module: "index.mjs" }));
  writeFileSync(join(home, "index.d.ts"), `interface Shared { ${shared.map(item => `${item}?: string;`).join(" ")} }
export interface BoxProps extends Shared { label: string }
export declare function Box(props: BoxProps): string;
export interface CardProps extends Shared { count: number }
export declare function Card(props: CardProps): string;
export interface PlainProps { tone1?: string }
export declare function Plain(props: PlainProps): string;`);
  writeFileSync(join(home, "index.mjs"), `export const Box = props => "box " + props.label + " " + props.tone1 + " " + props.tone119;
export const Card = props => "card " + props.count + " " + props.tone7;
export const Plain = props => "plain " + props.tone1;`);
  const result = await convertPackage(input, { packageName: "sample-ui", name: "Demo.Ui", output, compile: () => [] });
  assert.equal(result.exitCode, 0, JSON.stringify(result.diagnostics));
  const declared = name => [...readFileSync(join(output, "src/Demo.Ui/Components", name + ".cs"), "utf8").matchAll(/\[Parameter\] public \S+ (\w+) /g)].map(match => match[1]);
  assert.deepEqual([declared("Box"), declared("Card"), declared("Plain"), declared("SharedParameters").length], [["Label"], ["Count"], ["Tone1"], 120]);
  writeFileSync(join(app, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup>
<ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /><ProjectReference Include="../out/src/Demo.Ui/Demo.Ui.csproj" /></ItemGroup></Project>`);
  writeFileSync(join(app, "Program.cs"), `using Demo.Ui.Components;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
await using var services = new ServiceCollection().BuildServiceProvider();
await using var renderer = new HtmlRenderer(services, NullLoggerFactory.Instance);
await renderer.Dispatcher.InvokeAsync(async () => {
    var box = await renderer.RenderComponentAsync<Box>(ParameterView.FromDictionary(new Dictionary<string, object?> { ["Label"] = "a", ["Tone1"] = "b", ["Tone119"] = "c" }));
    var card = await renderer.RenderComponentAsync<Card>(ParameterView.FromDictionary(new Dictionary<string, object?> { ["Count"] = 2d, ["Tone7"] = "d" }));
    Console.WriteLine(box.ToHtmlString() + "|" + card.ToHtmlString());
});`);
  const run = spawnSync("dotnet", ["run", "-c", "Release", "--project", app], { encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout.trim().split("\n").at(-1), "box a b c|card 2 d");
});

test("typed text components render without a framework or its type declarations", async t => {
  const root = mkdtempSync(join(tmpdir(), "plain-ui-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const input = join(root, "in"), home = join(input, "node_modules", "sample-ui");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "sample-ui", version: "1.0.0", license: "MIT", types: "index.d.ts", module: "index.mjs" }));
  writeFileSync(join(home, "index.d.ts"), `
export interface AmountProps { label: string; count: number; active?: boolean }
export declare function Amount(props: AmountProps): string;
export declare function Format(value: string): string;
export declare function Unknown(props: AmountProps): unknown;`);
  writeFileSync(join(home, "index.mjs"), `
export function Amount({ label, count, active }) { return active ? label + " " + count * 2 : label; }
export function Format(value) { return value; }
export function Unknown(props) { return props; }`);
  const output = join(root, "out");
  const options = { packageName: "sample-ui", name: "Demo.Ui", output };
  const result = await convertPackage(input, options);
  assert.equal(result.exitCode, 0, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.exports.map(item => item.export), ["Amount"]);
  assert.deepEqual(result.exports[0].parameters, { label: "Label", count: "Count", active: "Active" });
  assert.doesNotMatch(readFileSync(join(output, "src/Demo.Ui/Scripts/Library.cs"), "utf8"), /JsReact/);
  await assert.rejects(convertPackage(input, { ...options, selection: ["Unknown"] }), { code: "unknown-export" });
  const app = join(root, "app");
  mkdirSync(app);
  writeFileSync(join(app, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup>
<ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /><ProjectReference Include="../out/src/Demo.Ui/Demo.Ui.csproj" /></ItemGroup></Project>`);
  writeFileSync(join(app, "Program.cs"), `using Demo.Ui.Components;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
await using var services = new ServiceCollection().BuildServiceProvider();
await using var renderer = new HtmlRenderer(services, NullLoggerFactory.Instance);
await renderer.Dispatcher.InvokeAsync(async () => {
    var parameters = ParameterView.FromDictionary(new Dictionary<string, object?> { ["Label"] = "<qty>", ["Count"] = 3d, ["Active"] = true });
    var root = await renderer.RenderComponentAsync<Amount>(parameters);
    Console.WriteLine(root.ToHtmlString());
});`);
  const run = spawnSync("dotnet", ["run", "-c", "Release", "--project", app], { encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout.trim().split("\n").at(-1), "&lt;qty&gt; 6");
});

test("a published package becomes a typed library that reads Blazor content", async t => {
  const { root, input, options } = workspace(t);
  const result = await convertPackage(input, { ...options, provider: "Provider:tone=VERSION" });
  assert.equal(result.exitCode, 2, JSON.stringify(result.diagnostics));
  assert.equal(result.isPromoted, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.totals, { exports: 6, complete: 5, blocked: 1 });
  assert.deepEqual(result.exports.map(item => [item.export, item.conversion, item.diagnostics.map(({ code, line }) => `${code}:${line}`)]), [
    ["Loader", "blocked", ["unsupported-script:16"]], ["Meter", "complete", []], ["Portal", "complete", []], ["Provider", "complete", []], ["Tab", "complete", []], ["Tabs", "complete", []]]);
  const mapping = JSON.parse(readFileSync(join(root, "out/reports/mapping.json"), "utf8"));
  assert.ok(mapping.components.find(item => item.exportName === "Tabs").parameters.some(item => item.source === "gap" && item.target === "Gap"));
  const sarif = JSON.parse(readFileSync(join(root, "out/reports/diagnostics.sarif"), "utf8"));
  assert.ok(sarif.runs[0].results.some(item => item.ruleId === "unsupported-script"));
  const tabs = readFileSync(join(root, "out/src/Demo.Ui/Components/Tabs.cs"), "utf8");
  assert.deepEqual([...tabs.matchAll(/\[Parameter\] public (\S+) (\w+) /g)].map(match => match.slice(1).join(" ")), ["string? Value", "string? Gap", "object? GapObject", "double? Size", "bool? Loop", "object? Items",
    "RenderFragment? Legend", "string? Style", "object? StyleObject", "string? ClassName", "string? TabsValue", "EventCallback<string?> OnPick", "EventCallback<bool> OnOpen", "EventCallback<EventArgs> OnPress", "RenderFragment? ChildContent", "string? Component", "Action<ElementReference>? ElementRef"]);
  assert.match(readFileSync(join(root, "out/src/Demo.Ui/Components/Meter.cs"), "utf8"), /string\? Label [\s\S]*string\? Unit [\s\S]*EventCallback<string\?> OnRead /);
  const meter = readPackageTypes(join(input, "node_modules/@acme/ui/index.d.ts")).describe("Meter");
  assert.deepEqual(meter.parameters.map(item => [item.name, item.isRequired]), [["From", false], ["SetValue", false], ["Label", true], ["Unit", false], ["OnRead", false], ["ElementRef", false]]);
  const notices = readFileSync(join(root, "out/THIRD-PARTY-NOTICES.txt"), "utf8");
  const license = readFileSync(new URL("../../LICENSE", import.meta.url), "utf8").replaceAll("\r\n", "\n").trim();
  assert.match(notices, /@acme\/ui@2\.1\.0[\s\S]*MIT License[\s\S]*Razorize/);
  assert.ok(notices.includes(`Razorize (Runtime/*.cs, wwwroot/script-bridge.js)\n\n${license}`));
  assert.equal(readFileSync(join(root, "out/src/Demo.Ui/wwwroot/demo-ui.css"), "utf8"), source["node_modules/@acme/ui/styles.css"]);

  assert.match(readFileSync(join(root, "out/src/Demo.Ui/Components/Provider.cs"), "utf8"), /is JsUndefined\) \{ _ = props\.P\("tone", Demo\.Ui\.Scripts\.Library\.For\(ScriptServices\)\.\w+\)/);

  const app = join(root, "app");
  mkdirSync(app);
  writeFileSync(join(app, "Program.cs"), program);
  writeFileSync(join(app, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><NoWarn>BL0006</NoWarn></PropertyGroup>
<ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /><ProjectReference Include="${join(root, "out/src/Demo.Ui/Demo.Ui.csproj")}" /></ItemGroup></Project>`);
  const run = spawnSync("dotnet", ["run", "-c", "Release", "--project", app], { encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const html = (active, log) => `<div class="tabs" style="margin-top:2px;--x:1" data-id="7" data-gap="number8" data-tone="dark" data-count="6" data-items="a,b" data-size="2.5"><b><u>Legenda</u></b>` +
    `<button type="button" aria-pressed="${active === "first"}">first</button><button type="button" aria-pressed="${active === "second"}">Segunda</button>` +
    `<a class="link extra" href="/x?a=1&amp;b=2">Um &lt;b&gt;</a><hr class=" extra" /><i>solto</i><input value="v" class=" extra" /></div><nav data-gap="sm" data-tone="dark" data-count="0"></nav>${log}<s>alto1cm</s>`;
  const lines = run.stdout.trim().split(/\r?\n/);
  const sorted = text => text.replace(/<(\w+)((?: [\w-]+="[^"]*")+)/g, (_, tag, attributes) => `<${tag} ${attributes.match(/[\w-]+="[^"]*"/g).sort().join(" ")}`).replaceAll(" />", ">").replaceAll('class=" extra"', 'class="extra"');
  assert.deepEqual(lines.map(sorted), [html("first", ""), html("second", "secondTrue"), html("second", "secondTrue!")].map(sorted));

  options.provider = "Provider:tone=VERSION";
  assert.equal((await convertPackage(input, options)).changes.files.added.length, 0);
  writeFileSync(join(root, "out/src/Demo.Ui/Components/Tab.cs"), "edited");
  const conflict = await convertPackage(input, options);
  assert.deepEqual([conflict.exitCode, conflict.diagnostics.map(item => item.code)], [1, ["edited-file"]]);
});

test("package conversion rejects incomplete results and missing inputs", async t => {
  const { root, input, options } = workspace(t);
  const compile = () => { throw new Error("must not build"); };
  assert.equal((await convertPackage(input, { ...options, isStrict: true, compile })).isPromoted, false);
  assert.equal((await convertPackage(input, { ...options, provider: null, selection: ["Tab"], isStrict: true, isPreview: true, compile })).exitCode, 0);
  assert.equal(existsSync(join(root, "out")), false);
  const code = async change => { try { await convertPackage(input, { ...options, compile, ...change }); } catch (error) { return error.code; } };
  assert.deepEqual([await code({ packageName: "absent" }), await code({ packageName: "../ui" }), await code({ selection: ["toTone"] }), await code({ name: "demo" }), await code({ output: join(input, "out") })],
    ["missing-package", "invalid-package", "unknown-export", "invalid-name", "invalid-output"]);
  rmSync(join(input, "node_modules/@types"), { recursive: true });
  assert.equal(await code({}), "missing-types");
  const cli = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "cli.js"), "convert", input, "--out", join(root, "out"), "--name", "Demo", ...args], { encoding: "utf8", windowsHide: true });
  assert.match(cli("--provider", "Provider").stderr, /Usage: convert/);
  assert.match(cli("--package", "@acme/ui", "--no-js").stderr, /Usage: convert/);
  assert.equal(JSON.parse(cli("--package", "@acme/ui").stdout).diagnostics[0].code, "missing-types");
});

test("grouped exports and packages split by path keep every component", async t => {
  const root = mkdtempSync(join(tmpdir(), "grouped-ui-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const input = join(root, "in");
  const types = names => names.map(name => `export interface ${name}Props { label: string }\nexport declare function ${name}(props: ${name}Props): string;`).join("\n");
  const code = names => names.map(name => `export function ${name}({ label }) { return "${name} " + label; }`).join("\n");
  const add = (name, manifest, files) => {
    for (const [path, content] of Object.entries({ "package.json": JSON.stringify({ name, version: "1.0.0", license: "MIT", ...manifest }), ...files })) {
      const file = join(input, "node_modules", name, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  };
  add("grouped-ui", { types: "index.d.ts", module: "index.mjs" }, {
    "index.d.ts": 'export * as Panel from "./panel";\nexport * as unstable_Card from "./panel";', "index.mjs": 'import * as Own from "./panel.mjs";\nexport { Own as Panel, Own as unstable_Card };',
    "panel.d.ts": types(["Root", "PanelItem"]), "panel.mjs": code(["Root", "PanelItem"])
  });
  add("split-ui", { exports: { ".": { types: "./index.d.ts", import: "./index.mjs" }, "./*": { types: "./*/index.d.ts", import: "./*/index.mjs" } } }, {
    "index.mjs": "export {};", "button/index.d.ts": types(["Button"]), "button/index.mjs": code(["Button"]), "form/field/index.d.ts": types(["Field"]), "form/field/index.mjs": code(["Field"]),
    "other/index.d.ts": types(["Button"]), "other/index.mjs": code(["Button"])
  });
  const convert = packageName => convertPackage(input, { packageName, name: "Demo.Ui", output: join(root, packageName), compile: () => [] });
  const grouped = await convert("grouped-ui");
  assert.equal(grouped.exitCode, 0, JSON.stringify(grouped.diagnostics));
  assert.deepEqual(grouped.exports.map(item => item.export), ["PanelItem", "PanelRoot", "UnstableCardPanelItem", "UnstableCardRoot"]);
  assert.deepEqual(grouped.exports[1].parameters, { label: "Label" });
  const split = await convert("split-ui");
  assert.equal(split.exitCode, 0, JSON.stringify(split.diagnostics));
  assert.deepEqual(split.exports.map(item => item.export), ["Button", "Field", "OtherButton"]);
});

test("package CSS rejects missing declared stylesheets in strict preview", async t => {
  const compile = () => { throw new Error("must not build"); };
  const preview = (input, options) => convertPackage(input, { ...options, provider: null, selection: ["Tab"], isStrict: true, isPreview: true, compile });

  {
    const { input, options } = workspace(t);
    rmSync(join(input, "node_modules/@acme/ui/styles.css"));
    const missing = await preview(input, options);
    assert.equal(missing.exitCode, 2, JSON.stringify(missing));
    assert.equal(missing.isPromoted, false);
    assert.equal(missing.isDistributable, false);
    assert.ok(missing.diagnostics.some(item => item.code === "unresolved-resource"), JSON.stringify(missing.diagnostics));
  }

  {
    const { input, options } = workspace(t);
    const pkgPath = join(input, "node_modules/@acme/ui/package.json");
    const manifest = JSON.parse(readFileSync(pkgPath, "utf8"));
    delete manifest.exports["./styles.css"];
    manifest.style = "./missing.css";
    writeFileSync(pkgPath, JSON.stringify(manifest));
    const missingField = await preview(input, options);
    assert.equal(missingField.exitCode, 2, JSON.stringify(missingField));
    assert.equal(missingField.isDistributable, false);
    assert.ok(missingField.diagnostics.some(item => item.code === "unresolved-resource"), JSON.stringify(missingField.diagnostics));
  }

  {
    const { input, options } = workspace(t);
    const pkgPath = join(input, "node_modules/@acme/ui/package.json");
    const manifest = JSON.parse(readFileSync(pkgPath, "utf8"));
    manifest.exports["./styles.css"] = "../outside.css";
    writeFileSync(pkgPath, JSON.stringify(manifest));
    const outside = await preview(input, options);
    assert.equal(outside.exitCode, 2, JSON.stringify(outside));
    assert.equal(outside.isDistributable, false);
    assert.ok(outside.diagnostics.some(item => item.code === "outside-root"), JSON.stringify(outside.diagnostics));
  }
});

test("package CSS accepts fragments, data URIs, comments and string literals while rejecting real imports and URLs in strict preview", async t => {
  const compile = () => { throw new Error("must not build"); };
  const preview = (input, options) => convertPackage(input, { ...options, provider: null, selection: ["Tab"], isStrict: true, isPreview: true, compile });

  {
    const { input, options } = workspace(t);
    const cssPath = join(input, "node_modules/@acme/ui/styles.css");
    writeFileSync(cssPath, `/* @import "./ignored.css"; background: url(./ignored.png); */
.tab {
  mask: url(#mask);
  clip-path: url("#mask");
  filter: url('#mask');
  mask-image: url( #mask );
  background-image: /* url(./commented.png) */ url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>"), url('data:image/png;base64,AA=='), url(data:image/gif;base64,R0lGODlhAQABAAAAACw=);
  content: "url(./literal.png) @import './literal.css'";
}
`);
    const safe = await preview(input, options);
    assert.equal(safe.exitCode, 0, JSON.stringify(safe.diagnostics));
    assert.equal(safe.isDistributable, true);
    assert.deepEqual(safe.diagnostics, []);
  }

  const rejectedCases = [
    ["\n.tab { background: url(./icon.png); }", "unresolved-resource", 2],
    ["\n.tab { background: url(\"https://cdn.example.com/icon.png\"); }", "external-url", 2],
    ["\n.tab { background: image-set(\"icon.png\" 1x, url(\"data:image/png;base64,AA==\") 2x); }", "unresolved-resource", 2],
    ["\n@import \"./tokens.css\";", "unresolved-resource", 2],
    ["\n@import url(\"https://cdn.example.com/tokens.css\");", "external-url", 2],
    ["\n.tab { color: red", "invalid-css", 2]
  ];
  for (const [css, expectedCode, expectedLine] of rejectedCases) {
    const { input, options } = workspace(t);
    writeFileSync(join(input, "node_modules/@acme/ui/styles.css"), css);
    const rejected = await preview(input, options);
    assert.equal(rejected.exitCode, 2, `${css} => ${JSON.stringify(rejected)}`);
    assert.equal(rejected.isPromoted, false);
    assert.equal(rejected.isDistributable, false);
    assert.ok(rejected.diagnostics.some(item => item.code === expectedCode && item.line === expectedLine),
      `${css} => ${JSON.stringify(rejected.diagnostics)}`);
  }
});

test("package strategies only promote exports supported by the package backend", async t => {
  const { input, options } = workspace(t);
  const preview = strategy => convertPackage(input, { ...options, strategy, provider: null, selection: ["Tab"], isPreview: true });
  const forced = await preview("native");
  assert.equal(forced.exitCode, 2);
  assert.equal(forced.exports[0].strategy, null);
  assert.deepEqual(forced.exports[0].diagnostics.map(item => [item.code, item.origin]), [["opaque-expression", "node_modules/@acme/ui/index.mjs"]]);
  const automatic = await preview("auto");
  assert.equal(automatic.exitCode, 0);
  assert.equal(automatic.exports[0].strategy, "runtime");
  assert.equal(automatic.exports[0].verification, "not-run");
});

test("maps original package declarations to generated C# properties", async t => {
  const { input, options } = workspace(t);
  const result = await convertPackage(input, { ...options, selection: ["Tabs"], compile: () => [] });
  assert.equal(result.exitCode, 0);
  const { locations } = JSON.parse(readFileSync(join(options.output, "reports/mapping.json"), "utf8"));
  const component = locations.find(item => item.component === "Tabs" && item.kind === "component");
  assert.ok(readFileSync(join(options.output, component.generated.file), "utf8").split("\n")[component.generated.line - 1].slice(component.generated.column - 1).startsWith("Tabs :"));
  const { original, generated } = locations.find(item => item.component === "Tabs" && item.parameter === "Gap");
  assert.equal(original.source, "node_modules/@acme/ui/index.d.ts");
  assert.ok(readFileSync(join(input, original.source), "utf8").split("\n")[original.startLine - 1].slice(original.startColumn - 1).startsWith("gap"));
  assert.ok(readFileSync(join(options.output, generated.file), "utf8").split("\n")[generated.line - 1].slice(generated.column - 1).startsWith("Gap {"));
});

test("CLI package contracts are explicit, versioned and preserve built-in contracts", t => {
  const root = mkdtempSync(join(tmpdir(), "contract-extension-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const home = join(root, "input/node_modules/scores");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "scores", version: "1.0.0", license: "MIT", types: "index.d.ts", module: "index.mjs" }));
  writeFileSync(join(home, "index.d.ts"), "export declare function Score(props: { points: number }): number; export interface LabelProps { text: string } export declare function Label(props: LabelProps): string;");
  writeFileSync(join(home, "index.mjs"), "export function Score({points}) { return points; } export function Label({text}) { return text; }");
  const extension = join(root, "numeric contract.mjs");
  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "cli.js"), "convert", join(root, "input"),
      "--package", "scores", "--out", join(root, "output"), "--name", "ScoreUI", "--json", "--dry-run", ...args], { encoding: "utf8" });
    return { status: result.status, ...JSON.parse(result.stdout || result.stderr) };
  };
  writeFileSync(extension, "export const apiVersion = 1; export default ({checker}) => ({ match(name,type) { if(name !== 'Score') return null; return {props: checker.getTypeOfSymbol(type.getCallSignatures()[0].getParameters()[0])}; } });");
  assert.deepEqual(invoke().exports.map(item => item.export), ["Label"]);
  const result = invoke("--contract", extension);
  assert.equal(result.status, 0, JSON.stringify(result));
  assert.deepEqual(result.exports.map(item => item.export), ["Label", "Score"]);
  assert.deepEqual(result.exports[1].parameters, { points: "Points" });
  writeFileSync(extension, "export const apiVersion = 2; export default () => null;");
  assert.equal(invoke("--contract", extension).diagnostics[0].code, "invalid-contract");
  writeFileSync(extension, "export const apiVersion = 1; export default () => ({match: () => ({})});");
  assert.equal(invoke("--contract", extension).diagnostics[0].code, "ambiguous-component");
  assert.equal(invoke("--contract", "https://example.invalid/plugin.mjs").diagnostics[0].code, "invalid-contract");
  assert.equal(existsSync(join(root, "output")), false);
});

test("analyze reports selected package exports without promoting files", t => {
  const { input, options } = workspace(t);
  const run = spawnSync(process.execPath, [join(import.meta.dirname, "cli.js"), "analyze", input, "--package", "@acme/ui", "--select", "Tab", "--json"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.coverage, 1);
  assert.deepEqual(report.strategies, { native: 0, runtime: 1 });
  assert.deepEqual(report.exports.map(item => item.export), ["Tab"]);
  assert.equal(existsSync(options.output), false);
});
