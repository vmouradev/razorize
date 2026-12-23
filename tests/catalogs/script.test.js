import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "../../src/Transpiler.Tsx/script-translator.js";

const { parseFragment } = createRequire(resolve(import.meta.dirname, "../../src/Transpiler.Tsx/cli.js"))("parse5");
const runtime = resolve(import.meta.dirname, "../../src/Transpiler.Runtime/Transpiler.Runtime.csproj");
const names = ["Attributes", "Styles", "Children", "Elements", "Contexts", "Hooks", "Raw", "Counter"];
const source = `
import { Children, Fragment, cloneElement, createContext, forwardRef, isValidElement, memo, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const Theme = createContext("claro");
const Label = memo(() => jsx("i", { children: useContext(Theme) }));
const Field = forwardRef((props, ref) => jsx("input", { ...props, ref }));
export const Attributes = () => jsxs("form", { className: "a b", noValidate: true, "aria-hidden": false, "data-on": true, "data-off": false, hidden: false, title: null, tabIndex: 0, children: [
  jsx("label", { htmlFor: "campo", children: "Nome" }), jsx(Field, { id: "campo", defaultValue: "<&\\"", readOnly: true, maxLength: 5, onChange: () => 1 }),
  jsx("input", { type: "checkbox", defaultChecked: true, disabled: true }), jsx("textarea", { defaultValue: "linha & <b>" }), jsx("td", { colSpan: 2 }),
  jsx("svg", { viewBox: "0 0 2 2", strokeWidth: 2, children: jsx("path", { d: "M0 0", strokeLinecap: "round", fillRule: "evenodd" }) })] });
export const Styles = () => jsxs(Fragment, { children: [jsx("p", { style: { marginTop: 3, lineHeight: 2, opacity: 0, "--gap": 4, color: "red", padding: 0, WebkitLineClamp: 2, width: null, top: "" } }), jsx("style", { children: ["a > b{", "color:red}"] }), jsx("style", { children: "a > b{color:red}" }), jsx("style", { children: "</style><b>x</b></STYLE>" }), jsx("script", { type: "text/plain", children: "</script><b>x</b>" })] });
const Row = ({ children }) => jsx("ul", { "data-count": Children.count(children), children: Children.map(children, (child, index) => isValidElement(child) ? cloneElement(child, { "data-index": index }) : jsx("li", { children: child })) });
export { Rows as Children };
const Rows = () => jsxs(Row, { children: ["texto", 0, null, false, jsx("li", { children: "item" }, "k"), [1, [2, "3"]]] });
export const Elements = ({ as: Tag = "section" }) => jsxs(Tag, { children: ["a", 1, true, undefined, [jsx("b", { children: "x" }, 1), "y"], jsx(Fragment, { children: "z" })] });
export const Contexts = () => jsxs("div", { children: [jsx(Label, {}), jsxs(Theme.Provider, { value: "escuro", children: [jsx(Label, {}), jsx(Theme, { value: "alto", children: jsx(Label, {}) }), jsx(Label, {})] })] });
export const Hooks = () => { const ref = useRef(3); const [state] = useReducer((a, b) => a + b, 2, n => n * 5); const twice = useMemo(() => ref.current * 2, []); const read = useCallback(() => state + 1, [state]); useEffect(() => { throw new Error("efeito"); }); return jsx("p", { children: [ref.current, state, twice, read()].join() }); };
export const Raw = () => jsx("div", { dangerouslySetInnerHTML: { __html: "<em>a</em> &amp; b" } });
const Step = ({ value }) => { const [first] = useState(value); return jsx("s", { children: first + "/" + value }); };
export const Counter = ({ start = 0, kept = start }) => { const [count, setCount] = useState(() => start); return jsxs("div", { children: [jsx("button", { type: "button", onClick: () => { setCount(count + 1); setCount(n => n + 1); }, children: "Somar" }), jsx("output", { children: count }), jsx("b", { children: kept }), count > 1 && jsx(Step, { value: count })] }); };
`;
const program = library => `using Generated; using Transpiler.Runtime; using Microsoft.AspNetCore.Components; using Microsoft.AspNetCore.Components.HtmlRendering.Infrastructure; using Microsoft.AspNetCore.Components.RenderTree; using Microsoft.Extensions.DependencyInjection; using Microsoft.Extensions.Logging.Abstractions;
Console.OutputEncoding = System.Text.Encoding.UTF8;
ServiceProvider services = new ServiceCollection().BuildServiceProvider();
Dictionary<string, object?> components = new() { ${names.map(name => `["${name}"] = Library.For(services).${library[name]}`).join(", ")} };
Dictionary<string, string> output = [];
await using Probe probe = new(services);
await probe.Dispatcher.InvokeAsync(async () =>
{
    foreach ((string name, object? type) in components)
    {
        var root = probe.BeginRenderingComponent(typeof(JsNode), ParameterView.FromDictionary(new Dictionary<string, object?> { ["Type"] = type, ["Props"] = new JsObject() }));
        await root.QuiescenceTask;
        output[name] = root.ToHtmlString();
        if (name != "Counter") continue;
        for (int click = 1; click <= 2; click++) { await probe.Click(); output["Counter" + click] = root.ToHtmlString(); }
    }
});
Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(output));
sealed class Probe(IServiceProvider services) : StaticHtmlRenderer(services, NullLoggerFactory.Instance)
{
    ulong handler;
    protected override Task UpdateDisplayAsync(in RenderBatch batch)
    {
        for (int index = 0; index < batch.ReferenceFrames.Count; index++) if (batch.ReferenceFrames.Array[index] is { FrameType: RenderTreeFrameType.Attribute, AttributeName: "onclick" } frame) handler = frame.AttributeEventHandlerId;
        return base.UpdateDisplayAsync(batch);
    }
    public Task Click() => DispatchEventAsync(handler, null, new Microsoft.AspNetCore.Components.Web.MouseEventArgs());
}`;
const normalize = html => {
  const read = node => node.nodeName === "#text" ? node.value : { tag: node.tagName, attributes: (node.attrs ?? []).map(({ name, value }) => `${name}=${value}`).sort(), children: node.childNodes.map(read) };
  return read(parseFragment(html)).children;
};

test("translated React components render and update like the original", async t => {
  mkdirSync(join(import.meta.dirname, "artifacts"), { recursive: true });
  const root = mkdtempSync(join(import.meta.dirname, "artifacts/script-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, "components.mjs");
  writeFileSync(file, source);
  const translator = createTranslator();
  const entries = Object.fromEntries(names.map(name => [name, translator.add(file, name)]));
  assert.deepEqual(Object.values(entries).flatMap(entry => translator.reach(entry).flatMap(item => item.issues)), []);
  writeFileSync(join(root, "Library.g.cs"), translator.emit("Generated", "Library"));
  writeFileSync(join(root, "Program.cs"), program(Object.fromEntries(names.map(name => [name, entries[name].id]))));
  writeFileSync(join(root, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable>
<EnforceCodeStyleInBuild>false</EnforceCodeStyleInBuild><TreatWarningsAsErrors>false</TreatWarningsAsErrors><CodeAnalysisTreatWarningsAsErrors>false</CodeAnalysisTreatWarningsAsErrors><RunAnalyzers>false</RunAnalyzers><NoWarn>CS0162;CS0168;CS0219;CS1998;CS1591;BL0006</NoWarn></PropertyGroup>
<ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /><ProjectReference Include="${runtime}" /></ItemGroup></Project>`);
  const run = spawnSync("dotnet", ["run", "-c", "Release", "--project", root], { encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const actual = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1));
  const original = await import(pathToFileURL(file));
  for (const name of names) assert.deepEqual(normalize(actual[name]), normalize(renderToStaticMarkup(createElement(original[name]))), name);
  assert.deepEqual(normalize(actual.Counter1), normalize(renderToStaticMarkup(createElement(original.Counter, { start: 2, kept: 0 }))), "Counter after one click");
  assert.deepEqual(normalize(actual.Counter2), normalize(renderToStaticMarkup(createElement(original.Counter, { start: 4, kept: 0 }))).map(item => ({ ...item, children: item.children.map(child => child.tag === "s" ? { ...child, children: ["2/4"] } : child) })), "Counter keeps the state of its child");
});
