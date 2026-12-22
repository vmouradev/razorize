import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { compileScript, compileStyle, parse } from "@vue/compiler-sfc";
import { auditAccessibility, compareAccessibility, readSemantics } from "./comparison/accessibility.js";
import { buildCatalogs } from "./prepare.js";
import { expandTailwind } from "../../src/Transpiler.Tsx/styles.js";

const catalog = import.meta.dirname;
const root = resolve(catalog, "../..");
const source = `import { useId, useState } from "react";
export function Unnamed() { return <p><button/></p> }
export function Disclosure({title,disabled}:{title:string;disabled:boolean}) {
  const id = useId();
  const [open,setOpen] = useState(false);
  return <div><h2 id={\`\${id}-title\`}><button aria-expanded={open} aria-controls={\`\${id}-panel\`} disabled={disabled}
    onClick={() => setOpen(!open)}>{title}</button></h2>
    <div id={\`\${id}-panel\`} role="region" aria-labelledby={\`\${id}-title\`} hidden={!open}><a href="#more">More</a></div></div>;
}
export function Local({initial,disabled}:{initial:boolean;disabled:boolean}) {
  const [active,setActive]=useState(initial);
  return <button disabled={disabled} onClick={()=>setActive(!active)}>{active?"yes":"no"}</button>
}
export function Controlled({value,onValueChange,disabled}:{value:boolean;onValueChange:(next:boolean)=>void;disabled:boolean}) {
  return <button disabled={disabled} onClick={()=>onValueChange(!value)}>{value?"yes":"no"}</button>
}
export function EditItem({label, title="default"}:{label:string; title?:string}) { return <input data-id={label} title={title}/>; }
export function Frame({children}:{children:React.ReactNode}) { return <aside>{children}</aside> }
export function Choice({first, names}:{first:boolean; names:string[]}) {
  return first ? <><Frame><EditItem label="left" title="initial"/></Frame><main>{names.map(n => <input key={n} data-id={n}/>)}</main></>
    : <><Frame><EditItem label="right"/></Frame><main>{names.map(n => <input key={n} data-id={n}/>)}</main></>;
}
export function Panel({items, mounted, hidden}:{items:string[];mounted:boolean;hidden:boolean}) { return <section hidden={hidden}>{mounted && <div>{items.map(item => <EditItem key={item} label={item}/>)}</div>}</section>; }`;

async function buildHost(dir) {
  const document = execFileSync(process.execPath, ["src/Transpiler.Tsx/cli.js", "--component"],
    { cwd: root, input: source, timeout: 15000 });
  const result = JSON.parse(execFileSync("dotnet",
    ["tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll", "--razor"],
    { cwd: root, input: document, encoding: "utf8", timeout: 15000 }));
  await cp(join(catalog, "composition"), dir, { recursive: true });
  for (const { relativePath, content } of result.files) {
    const path = resolve(dir, relativePath);
    assert.equal(dirname(path), dir);
    await writeFile(path, content);
  }
  await writeFile(join(dir, "NuGet.Config"), "<configuration><packageSources><clear/></packageSources></configuration>");
  execFileSync("dotnet", ["build", "-c", "Release", "--nologo"], { cwd: dir, timeout: 90000, stdio: "inherit" });
}

function startHost(dir, name = "Host") {
  const child = spawn("dotnet", [`bin/Release/net11.0/${name}.dll`, "--urls", "http://127.0.0.1:0"],
    { cwd: dir, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const closed = new Promise(resolve => child.once("close", resolve));
  const url = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Blazor startup timed out")), 20000);
    child.once("error", reject);
    closed.then(code => {
      clearTimeout(timer);
      reject(new Error(`Blazor exited before startup (${code})`));
    });
    createInterface({ input: child.stdout }).on("line", line => {
      const address = line.match(/(?:^READY |Now listening on: )(\S+)/)?.[1];
      if (address) {
        clearTimeout(timer);
        resolve(address);
      }
    });
  });
  async function stop() {
    if (child.exitCode === null) child.kill();
    await closed;
  }
  return { url, stop };
}

async function renderReact(page) {
  const instrumented = source.replace("return <input",
    "useLayoutEffect(() => () => { disposals++; }, []); return <input");
  const bundle = await build({
    bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: { loader: "tsx", resolveDir: catalog, contents: `
      import { useLayoutEffect, useRef } from "react";
      import { createRoot } from "react-dom/client";
      let disposals = 0;
      ${instrumented}
      function StateProbe() {
        const [step, advance] = useState(0);
        const [value, setValue] = useState(false);
        const [calls, record] = useState("");
        const [status, mark] = useState("idle");
        const release = useRef(null);
        async function change(next) {
          record(history => history + Number(next));
          if (step === 1) setValue(next);
          if (step === 3) {
            mark("pending");
            await new Promise(resolve => { release.current = resolve; });
            mark("completed");
          }
        }
        return <>
          <button id="stage" data-step={step} data-calls={calls} data-status={status}
            onClick={() => { if (!step) setValue(true); advance(step + 1); }}>Next stage</button>
          <button id="release" onClick={() => release.current()}>Release</button>
          <div id="events">
            <div id="first"><Local initial={step > 0} disabled={step === 2}/></div>
            <Local initial={step > 0} disabled={step === 2}/>
            <div id="controlled">{step !== 4 &&
              <Controlled value={value} disabled={step === 2} onValueChange={change}/>}</div>
          </div>
        </>;
      }
      function Probe() {
        const [step, advance] = useState(0);
        const [measurement, measure] = useState({ step: -1, count: 0 });
        return <>
          <button id="advance" data-step={step} onClick={() => advance(step + 1)}>Next</button>
          <button id="measure" onClick={() => measure({ step, count: disposals })}>Measure</button>
          <output data-step={measurement.step}>{measurement.count}</output>
          <Choice first={step === 0} names={["other"]}/>
          <Panel items={step ? ["b", "a", "c"] : ["a", "b", "c"]}
                 mounted={step !== 4} hidden={step === 2}/>
          <StateProbe/>
          <div id="disclosures">
            <button id="start">Start</button>
            <Disclosure title="First" disabled={false}/>
            <Disclosure title="Blocked" disabled={true}/>
            <Disclosure title="Second" disabled={false}/>
            <Unnamed/>
          </div>
        </>;
      }
      createRoot(document.getElementById("root")).render(<Probe/>);
    ` }
  });
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}

async function exercise(page) {
  page.setDefaultTimeout(5000);
  await page.locator('input[data-id="left"]').fill("retained");
  await page.locator('input[data-id="other"]').fill("other-value");
  for (const id of ["a", "b", "c"]) {
    await page.locator(`input[data-id="${id}"]`).fill("edited-" + id);
  }
  await page.locator('[data-id="b"]').focus();
  const states = [];
  for (let step = 0; step <= 5; step++) {
    if (step) await page.locator("#advance").evaluate(button => button.click());
    await page.locator(`#advance[data-step="${step}"]`).waitFor();
    await page.locator("#measure").evaluate(button => button.click());
    await page.locator(`output[data-step="${step}"]`).waitFor();
    states.push(await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        rows: Array.from(document.querySelectorAll("section input"), input => [input.dataset.id, input.value]),
        choice: document.querySelector("input").value,
        extra: document.querySelector("main input").value,
        title: document.querySelector("input").title,
        focus: document.activeElement.dataset.id ?? null,
        hidden: document.querySelector("section").hidden,
        disposals: Number(document.querySelector("output").textContent)
      };
    }));
  }
  return states;
}

async function exerciseKeyboard(page) {
  const region = "#disclosures";
  const steps = [];
  const issues = [];
  const toggle = index => page.locator(region + " [aria-expanded]").nth(index);
  async function record(name) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    steps.push({ name, ...await readSemantics(page, region) });
  }
  async function press(key, index, expanded) {
    await page.keyboard.press(key);
    if (index !== undefined) {
      await toggle(index).and(page.locator(`[aria-expanded="${expanded}"]`)).waitFor({ timeout: 2000 }).catch(() => {});
    }
    await record(key + steps.length);
  }
  await page.locator("#start").focus();
  await record("start");
  issues.push(...await auditAccessibility(page, region));
  await press("Tab");
  await press("Enter", 0, true);
  await press("Tab");
  await press("Tab");
  await press("Space", 2, true);
  issues.push(...await auditAccessibility(page, region));
  await press("Space", 2, false);
  await press("Shift+Tab");
  await press("Shift+Tab");
  await press("Enter", 0, false);
  await press("Tab");
  return { steps, issues };
}

async function exerciseEvents(page) {
  const local = page.locator("#first button");
  const controlled = page.locator("#controlled button");
  const states = [];
  async function capture(step, calls, status = "idle") {
    await page.locator(`#stage[data-step="${step}"][data-calls="${calls}"][data-status="${status}"]`).waitFor();
    states.push(await page.locator("#events button").evaluateAll(buttons =>
      buttons.map(button => [button.textContent, button.disabled])));
  }
  const advance = () => page.locator("#stage").click();
  await capture(0, "");
  await local.click();
  await page.locator("#first button:text-is('yes')").waitFor();
  await capture(0, "");
  await controlled.dblclick();
  await capture(0, "11");
  await advance();
  await capture(1, "11");
  await controlled.click();
  await capture(1, "110");
  await advance();
  await capture(2, "110");
  await page.locator("#events button").evaluateAll(buttons => buttons.forEach(button => button.click()));
  await advance();
  await capture(3, "110");
  await controlled.click();
  await capture(3, "1101", "pending");
  await advance();
  await capture(4, "1101", "pending");
  await page.locator("#release").click();
  await capture(4, "1101", "completed");
  await advance();
  await capture(5, "1101", "completed");
  return states;
}

test("Blazor matches React for keyed composition, local state and controlled callbacks", async t => {
  const dir = await mkdtemp(join(tmpdir(), "composition-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await buildHost(dir);
  const host = startHost(dir);
  try {
    const url = await host.url;
    const browser = await chromium.launch();
    try {
      const reference = await browser.newPage();
      await renderReact(reference);
      const expected = await exercise(reference);
      const edited = [["a", "edited-a"], ["b", "edited-b"], ["c", "edited-c"]];
      const reordered = [edited[1], edited[0], edited[2]];
      assert.deepEqual(expected.map(state => state.rows),
        [edited, reordered, reordered, reordered, [], [["b", ""], ["a", ""], ["c", ""]]]);
      assert.deepEqual(expected.map(state => state.focus), ["b", "b", null, null, null, null]);
      assert.deepEqual(expected.map(state => state.hidden), [false, false, true, false, false, false]);
      assert.deepEqual(expected.map(state => state.disposals), [0, 0, 0, 0, 3, 3]);
      assert.ok(expected.every(state => state.choice === "retained"));
      assert.ok(expected.every(state => state.extra === "other-value"));
      assert.deepEqual(expected.map(state => state.title),
        ["initial", "default", "default", "default", "default", "default"]);
      const page = await browser.newPage();
      await page.goto(url);
      assert.deepEqual(await exercise(page), expected);
      const events = await exerciseEvents(reference);
      const off = ["no", false], on = ["yes", false];
      assert.deepEqual(events, [
        [off, off, off], [on, off, off], [on, off, off],
        [on, off, on], [on, off, off],
        [["yes", true], ["no", true], ["no", true]],
        [on, off, off], [on, off, off], [on, off], [on, off], [on, off, off]
      ]);
      assert.deepEqual(await exerciseEvents(page), events);
      const accessible = await exerciseKeyboard(reference);
      assert.deepEqual(accessible.steps.map(step => step.focus), [0, 3, 3, 5, 13, 13, 13, 5, 3, 3, 13]);
      assert.ok(accessible.steps.every(step => step.duplicateIds === 0 && step.relations.length === 6));
      assert.ok(accessible.steps.every(step => step.relations.every(([, , targets]) => targets.every(target => target >= 0))));
      const comparison = compareAccessibility(accessible, await exerciseKeyboard(page));
      assert.deepEqual(comparison.differences, []);
      assert.deepEqual(comparison.regressions, []);
      assert.deepEqual([...new Set(comparison.referenceIssues.map(issue => issue.rule))], ["button-name"]);
      assert.equal(comparison.failed, false);
      await page.locator("#disclosures [aria-expanded]").first().evaluate(button => {
        const lookalike = document.createElement("div");
        for (const { name, value } of button.attributes) lookalike.setAttribute(name, value);
        lookalike.append(...button.childNodes);
        button.replaceWith(lookalike);
      });
      const broken = compareAccessibility(accessible, await exerciseKeyboard(page));
      assert.equal(broken.failed, true);
      assert.ok(broken.differences.some(item => item.step === "Tab1"));
    } finally {
      await browser.close();
    }
  } finally {
    await host.stop();
  }
});

const styled = {
  plain: {
    source: `export function Sample({disabled}:{disabled:boolean}) {
      return <article><h1>Title</h1><p role="status"><span aria-hidden="true"/>Working</p>
        <button disabled={disabled}>{disabled ? "Off" : "On"}</button><div id="steps">Steps</div></article>;
    }`,
    css: await readFile(join(catalog, "theme.css"), "utf8")
  },
  utility: {
    source: `export function Sample({disabled}:{disabled:boolean}) {
      return <section className="space-y-2 rounded-lg bg-brand p-4 text-white shadow-md md:p-8 dark:bg-black">
        <h1 className="text-xl font-bold">Title</h1><ul className="list-disc"><li>One</li><li>Two</li></ul>
        <span className="block size-4 animate-spin border-2"/>
        <button disabled={disabled} className={disabled ? "opacity-50" : "px-3 hover:bg-red-500 focus-visible:outline-2"}>Go</button>
      </section>;
    }`,
    css: '@import "tailwindcss";\n@theme { --color-brand: #154dca }'
  }
};

function transpile(args, input) {
  return JSON.parse(execFileSync(process.execPath, ["src/Transpiler.Tsx/cli.js", ...args],
    { cwd: root, input, encoding: "utf8", timeout: 60000 }));
}

async function renderStatic(dir, scope, components) {
  const { files } = JSON.parse(execFileSync("dotnet",
    ["tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll", "--razor", "--scope", scope],
    { cwd: root, input: JSON.stringify(components), encoding: "utf8", timeout: 60000 }));
  for (const { relativePath, content } of files) {
    assert.equal(dirname(resolve(dir, relativePath)), dir);
    await writeFile(join(dir, relativePath), content);
  }
  await writeFile(join(dir, "NuGet.Config"), "<configuration><packageSources><clear/></packageSources></configuration>");
  await writeFile(join(dir, "Host.csproj"), `<Project Sdk="Microsoft.NET.Sdk.Razor"><PropertyGroup>
    <TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType><Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
    <ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /></ItemGroup></Project>`);
  await writeFile(join(dir, "Program.cs"), `using Generated.Components;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using var services = new ServiceCollection().AddLogging().BuildServiceProvider();
await using var renderer = new HtmlRenderer(services, services.GetRequiredService<ILoggerFactory>());
await renderer.Dispatcher.InvokeAsync(async () => {
    foreach (var isDisabled in new[] { false, true })
        Console.WriteLine((await renderer.RenderComponentAsync<Sample>(ParameterView.FromDictionary(
            new Dictionary<string, object?> { ["Disabled"] = isDisabled }))).ToHtmlString());
});`);
  return execFileSync("dotnet", ["run", "-c", "Release"], { cwd: dir, encoding: "utf8", timeout: 90000 });
}

function computedStyles(selector) {
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = 0;
  }
  return Array.from(document.querySelectorAll(selector)).flatMap(element => [null, "::before"].map(pseudo => {
    const style = getComputedStyle(element, pseudo);
    return [element.localName + (pseudo ?? ""), Object.fromEntries(Array.from(style, name => [name,
      style.getPropertyValue(name).replace(/\blib-(?=spin\b)/g, "")]).filter(([name]) => !name.startsWith("--")))];
  }));
}

test("isolated styles match the original in every width, theme and state without changing the consumer", async t => {
  const browser = await chromium.launch();
  try {
    await Promise.all(Object.entries(styled).map(async ([name, { source, css }]) => {
      const dir = await mkdtemp(join(tmpdir(), "styles-" + name + "-"));
      t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
      const components = transpile(["--component"], source);
      const converted = transpile(["--styles", "--scope", "lib"], JSON.stringify({ css, components }));
      assert.deepEqual(converted.diagnostics, []);
      const html = await renderStatic(dir, "lib", components);
      const original = name === "plain" ? css : await expandTailwind(css, converted.inventory.classes);
      const layout = "html, body { margin: 0 } main { display: block; width: min(26rem, 90vw) !important; margin: 0 }";
      const pages = await Promise.all([browser.newPage(), browser.newPage()]);
      const [reference, blazor] = pages;
      pages.forEach(page => page.setDefaultTimeout(5000));
      await reference.setContent("<!doctype html><style>" + original + "</style><style>" + layout +
        " body { display: block }</style><main>" + html.replaceAll(' data-ui="lib"', "") + "</main>");
      await blazor.setContent("<!doctype html><style>" + layout +
        (name === "plain" ? "body { font: 20px serif; color: purple }" : "body { font-family: serif; line-height: 3 }") +
        " @layer theme { aside h1 { color: green } }" +
        '</style><style id="library">' + converted.css + "</style><main>" + html +
        '</main><aside><h1 class="p-4">Mine</h1><button>Mine</button><input placeholder="Mine"><ul><li>Mine</li></ul></aside>');
      const inside = "main *", outside = "html, body, main, aside, aside *";
      for (const width of [390, 768, 1440]) {
        for (const theme of ["light", "dark"]) {
          for (const page of pages) {
            await page.setViewportSize({ width, height: 844 });
            await page.emulateMedia({ colorScheme: theme });
            await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
          }
          const button = page => page.locator("main button").first();
          for (const state of ["rest", "hover", "focus"]) {
            const results = [];
            for (const page of pages) {
              await page.mouse.move(0, 0);
              await button(page).evaluate(element => element.blur());
              if (state === "hover") await button(page).hover();
              if (state === "focus") {
                await page.keyboard.press("Tab");
                await button(page).focus();
              }
              results.push(await page.evaluate(computedStyles, inside));
            }
            assert.ok(results[0].length > 10);
            assert.deepEqual(results[1], results[0], [name, width, theme, state].join(" "));
          }
          await button(blazor).evaluate(element => element.blur());
          const withLibrary = await blazor.evaluate(computedStyles, outside);
          await blazor.evaluate(() => { document.getElementById("library").disabled = true; });
          const without = await blazor.evaluate(computedStyles, outside);
          await blazor.evaluate(() => { document.getElementById("library").disabled = false; });
          assert.deepEqual(withoutSize(withLibrary), withoutSize(without), [name, width, theme, "outside"].join(" "));
        }
      }
      const token = name === "plain" ? "--lib-accent" : "--lib-color-brand";
      await blazor.evaluate(value => document.body.style.setProperty(value, "rgb(1, 2, 3)"), token);
      await blazor.emulateMedia({ colorScheme: "light" });
      assert.equal(await blazor.evaluate(isPlain => isPlain
        ? getComputedStyle(document.querySelector("main button")).color
        : getComputedStyle(document.querySelector("main section")).backgroundColor, name === "plain"), "rgb(1, 2, 3)");
    }));
  } finally {
    await browser.close();
  }
});

test("resources load once from the converted library without unexpected requests", async t => {
  const library = await mkdtemp(join(tmpdir(), "resources-library-"));
  const dir = await mkdtemp(join(tmpdir(), "resources-host-"));
  t.after(() => Promise.all([library, dir].map(path => rm(path, { recursive: true, force: true, maxRetries: 5 }))));
  const icon = color => `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path fill="${color}" d="M0 0h9v9H0z"/></svg>`;
  await cp(join(catalog, "node_modules/@fontsource-variable/inter"), join(library, "node_modules/inter"), { recursive: true });
  for (const folder of ["a", "b"]) await mkdir(join(library, folder));
  const face = path => `@font-face { font-family: Inter; font-weight: 100 900; src: url(${path}) format("woff2") }`;
  const font = "../node_modules/inter/files/inter-latin-wght-normal.woff2";
  await Promise.all(Object.entries({
    "package.json": '{"name":"sample","main":"index.tsx","license":"MIT"}',
    "a/icon.svg": icon("red"), "b/icon.svg": icon("blue"),
    "a/a.css": face(font) + ".x { font-family: Inter; background: url(icon.svg) }",
    "b/b.css": face(font) + ".y { font-family: Inter; font-weight: 700 }",
    "index.tsx": `import "./a/a.css"; import "./b/b.css"; import one from "./a/icon.svg"; import two from "./b/icon.svg";
      export function Sample({disabled}:{disabled:boolean}) {
        return <p><img src={one}/><img src={two}/><b className="x" hidden={disabled}>x</b><b className="y">y</b>
          <svg width="9" height="9"><linearGradient id="g"><stop stopColor="lime"/></linearGradient><path fill="url(#g)" d="M0 0h9v9H0z"/></svg></p>;
      }`
  }).map(([name, content]) => writeFile(join(library, name), content)));
  const result = transpile(["resources", library, "--scope", "lib"], "");
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.resources.map(item => item.sources[0].license).sort(), ["MIT", "MIT", "OFL-1.1"]);
  assert.ok(result.notices.some(item => item.path.endsWith("inter/LICENSE")));
  const html = await renderStatic(dir, "lib", result.components[0].document);
  const served = new Map([["/", ["text/html", "<!doctype html><base href='/'><link rel=stylesheet href='_content/lib/lib.css'>" + html]]]);
  served.set("/_content/lib/lib.css", ["text/css", result.style.css]);
  for (const { output, sources } of result.resources) {
    served.set("/_content/lib/" + output,
      [output.endsWith(".svg") ? "image/svg+xml" : "font/woff2", await readFile(join(library, sources[0].path))]);
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const requests = [];
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      const [contentType, body] = served.get(path) ?? [];
      return body ? route.fulfill({ contentType, body }) : route.abort();
    });
    await page.goto("http://library.test/");
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        fonts: [...document.fonts].filter(face => face.status === "loaded").map(face => face.family.replaceAll('"', "")),
        images: Array.from(document.images, image => image.naturalWidth),
        identifiers: Array.from(document.querySelectorAll("svg [id]"), item => item.id)
      };
    });
    assert.ok(loaded.fonts.length && loaded.fonts.every(name => name === "lib-Inter"));
    assert.deepEqual(loaded.images, [9, 9, 9, 9]);
    assert.deepEqual(new Set(loaded.identifiers), new Set(["lib-index-Sample-g"]));
    assert.deepEqual(requests.sort(), [...served.keys()].sort());
  } finally {
    await browser.close();
  }
});

const layoutSizes = new Set(["height", "block-size", "perspective-origin", "transform-origin"]);

function withoutSize(entries) {
  return entries.map(([name, style]) => [name, ["html", "body", "main"].includes(name)
    ? Object.fromEntries(Object.entries(style).filter(([property]) => !layoutSizes.has(property))) : style]);
}

test("the generated gallery runs without the source and loads every library resource", async t => {
  const [source, output] = await Promise.all(["convert-source-", "convert-output-"].map(name => mkdtemp(join(tmpdir(), name))));
  t.after(() => Promise.all([source, output].map(path => rm(path, { recursive: true, force: true, maxRetries: 5 }))));
  await cp(join(catalog, "node_modules/@fontsource-variable/inter"), join(source, "node_modules/inter"), { recursive: true });
  await Promise.all(Object.entries({
    "package.json": '{"name":"sample","main":"index.ts","license":"MIT"}',
    "index.ts": 'export { default as Switch } from "./switch"; export { Badge } from "./badge";',
    "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path fill="red" d="M0 0h9v9H0z"/></svg>',
    "switch.css": `@font-face { font-family: Inter; src: url(node_modules/inter/files/inter-latin-wght-normal.woff2) format("woff2") }
      :root { --accent: rgb(1, 2, 3) } .switch { font-family: Inter; color: var(--accent); background: url(icon.svg) }`,
    "frame.tsx": `import type { ReactNode } from "react"; export function Frame({pressed, onToggle, children}:
      {pressed: boolean; onToggle: () => void; children: ReactNode}) {
        return <button className="switch" aria-pressed={pressed} onClick={onToggle}>{children}</button>; }`,
    "switch.tsx": `import { useState } from "react"; import { Frame } from "./frame"; import "./switch.css";
      export default function Toggle({label, onReset}: {label: string; onReset: () => void}) {
        const [on, setOn] = useState(false);
        return <div><Frame pressed={on} onToggle={onReset}><b>{label}</b></Frame>
          <button id="toggle" onClick={() => setOn(!on)}>Toggle</button></div>;
      }`,
    "badge.tsx": 'import icon from "./icon.svg"; export function Badge() { return <img src={icon} alt="Badge"/>; }'
  }).map(([name, content]) => writeFile(join(source, name), content)));
  const result = transpile(["convert", source, "--out", output, "--name", "MinhaUI"], "");
  assert.deepEqual([result.isPromoted, result.isDistributable, result.diagnostics], [true, true, []]);
  await rm(source, { recursive: true, force: true, maxRetries: 5 });
  const gallery = join(output, "samples/Gallery");
  execFileSync("dotnet", ["build", "-c", "Release", "--nologo", "-v", "quiet"], { cwd: gallery, timeout: 90000, stdio: "inherit" });
  const host = startHost(gallery, "MinhaUI.Gallery");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const responses = [], errors = [];
    page.on("response", response => responses.push([new URL(response.url()).pathname, response.status()]));
    page.on("requestfailed", request => errors.push(request.url()));
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(await host.url);
    const button = page.locator("#Switch .switch");
    await button.waitFor();
    for (let i = 0; i < 20 && await button.getAttribute("aria-pressed") !== "true"; i++) {
      await page.locator("#toggle").click();
      await page.waitForTimeout(100);
    }
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.equal(await button.innerHTML(), '<b data-ui="minha-ui">Label</b>');
    assert.equal(await button.evaluate(element => getComputedStyle(element).color), "rgb(1, 2, 3)");
    assert.equal(await page.locator("#Badge img").evaluate(async image => { await image.decode(); return image.naturalWidth; }), 9);
    await page.evaluate(() => document.fonts.ready);
    const loaded = responses.filter(([path]) => path.startsWith("/_content/minha-ui/"));
    assert.deepEqual([...new Set(loaded.map(([path]) => path.replace(/-[0-9a-f]{16}(?=\.)/, "").split("/").at(-1)))].sort(),
      ["icon.svg", "inter-latin-wght-normal.woff2", "minha-ui.css"]);
    assert.deepEqual(responses.filter(([path, status]) => status >= 400 && path !== "/favicon.ico"), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await host.stop();
  }
});

test("the converted HTML catalog keeps names, themes, styles and one event per activation", async t => {
  const [source, output] = await Promise.all(["html-source-", "html-output-"].map(name => mkdtemp(join(tmpdir(), name))));
  t.after(() => Promise.all([source, output].map(path => rm(path, { recursive: true, force: true, maxRetries: 5 }))));
  const { files } = await buildCatalogs();
  await Promise.all([
    cp(join(catalog, "html/catalog.html"), join(source, "catalog.html")),
    cp(join(catalog, "theme.css"), join(source, "theme.css")),
    writeFile(join(source, "package.json"), '{"name":"catalog","main":"index.js","license":"MIT"}'),
    writeFile(join(source, "index.js"), 'import "./theme.css";\n' + await readFile(join(catalog, "html/index.js"), "utf8"))
  ]);
  const result = transpile(["convert", source, "--out", output, "--name", "Lib"], "");
  assert.deepEqual(result.totals, { exports: 4, complete: 4, blocked: 0 });
  assert.deepEqual(result.diagnostics, []);
  const gallery = join(output, "samples/Gallery");
  await writeFile(join(gallery, "Showcase.razor"), `<main style="width: min(26rem, 90vw)"><Lib.Components.Card OnPanelToggle="Record" /></main>
<output id="log">@string.Join(",", values)</output>
@code {
    private readonly List<bool> values = [];
    private void Record(bool value) => values.Add(value);
}`);
  execFileSync("dotnet", ["build", "-c", "Release", "--nologo", "-v", "quiet"], { cwd: gallery, timeout: 90000, stdio: "inherit" });
  const host = startHost(gallery, "Lib.Gallery");
  const browser = await chromium.launch();
  try {
    const [reference, blazor] = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of [reference, blazor]) page.setDefaultTimeout(10000);
    await reference.route("**/*", route => {
      const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
      const body = files.html[name];
      const contentType = { html: "text/html", css: "text/css", js: "text/javascript" }[name.split(".").at(-1)];
      return body ? route.fulfill({ contentType, body: Buffer.from(body) }) : route.abort();
    });
    await reference.goto("http://catalog.test/");
    await reference.evaluate(() => {
      window.values = [];
      document.addEventListener("panel-toggle", event => window.values.push(event.detail));
    });
    await blazor.goto(await host.url, { waitUntil: "networkidle" });
    await blazor.evaluate(() => { document.documentElement.lang = "pt-BR"; });
    const press = async (page, key, expected) => {
      await page.locator("main button").focus();
      await page.keyboard.press(key);
      await page.locator(`main button[aria-expanded="${expected}"]`).waitFor();
    };
    for (const [key, expected] of [[null, "false"], ["Enter", "true"], ["Space", "false"], ["Enter", "true"]]) {
      if (key) await Promise.all([press(reference, key, expected), press(blazor, key, expected)]);
      assert.equal(await blazor.locator("article").ariaSnapshot(), await reference.locator("article").ariaSnapshot());
      for (const theme of ["light", "dark"]) {
        const [original, converted] = await Promise.all([reference, blazor].map(async page => {
          await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
          return page.evaluate(computedStyles, "main *");
        }));
        assert.ok(original.length > 10);
        assert.deepEqual(converted, original, [key, theme].join(" "));
      }
    }
    assert.deepEqual(await reference.evaluate(() => window.values), [true, false, true]);
    assert.equal(await blazor.locator("#log").textContent(), "True,False,True");
  } finally {
    await browser.close();
    await host.stop();
  }
});

const modes = {
  "Modes.vue": `<script setup lang="ts">
import { ref } from "vue";
import Frame from "./Frame.vue";
import Switch from "./Switch.vue";
defineProps<{ items: string[] }>();
const shown = ref(false);
</script>
<template>
  <section class="modes" :class="{ shown }">
    <button class="mode" @click="shown = !shown">Modo</button>
    <p v-if="shown" class="mark">Presente</p>
    <p v-else class="other">Ausente</p>
    <p v-show="shown" class="mark">Visível</p>
    <ul><li v-for="item in items" :key="item" class="mark">{{ item }}</li></ul>
    <Switch v-if="shown" label="A" />
    <Switch v-else label="B" />
    <Frame><em class="mark">Conteúdo</em></Frame>
  </section>
</template>
<style scoped>
.modes { padding: 4px; }
.shown { padding: 8px; }
.mark { color: rgb(200, 0, 0); }
.modes :deep(.inner) { letter-spacing: 2px; }
</style>`,
  "Frame.vue": `<template><div class="frame"><b class="mark inner">Moldura</b><slot /></div></template>
<style scoped>.mark { color: rgb(0, 0, 200); } .frame { border: 1px solid; }</style>`,
  "Switch.vue": `<script setup>
import { ref } from "vue";
defineProps({ label: String });
const active = ref(false);
</script>
<template><button class="switch" :aria-pressed="active" @click="active = !active">{{ label }}</button></template>`
};

const vuePlugin = {
  name: "vue",
  setup(builder) {
    builder.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
      const id = "data-v-" + basename(path, ".vue").toLowerCase();
      const text = await readFile(path, "utf8");
      const { descriptor } = parse(text.includes("<script") ? text : "<script setup>;</script>" + text, { filename: path });
      const { content } = compileScript(descriptor, { id, inlineTemplate: true, isProd: true, genDefaultAs: "component" });
      const css = descriptor.styles.map(style => compileStyle({ source: style.content, filename: path, id, scoped: true }).code).join("\n");
      return { loader: "ts", contents: `${content}\ncomponent.__scopeId = ${css ? JSON.stringify(id) : "undefined"};
        document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} }));
        export default component;` };
    });
  }
};

test("the converted Vue catalog matches Vue, including v-if, v-show, scoped styles and local state", async t => {
  const [source, output] = await Promise.all(["vue-source-", "vue-output-"].map(name => mkdtemp(join(tmpdir(), name))));
  t.after(() => Promise.all([source, output].map(path => rm(path, { recursive: true, force: true, maxRetries: 5 }))));
  await Promise.all([
    ...["ActionButton", "Activity", "BuildCard", "Disclosure"].map(name => cp(join(catalog, `vue/${name}.vue`), join(source, `${name}.vue`))),
    ...Object.entries(modes).map(([name, content]) => writeFile(join(source, name), content)),
    cp(join(catalog, "theme.css"), join(source, "theme.css")),
    writeFile(join(source, "package.json"), '{"name":"catalog","main":"index.js","license":"MIT"}'),
    writeFile(join(source, "index.js"), 'import "./theme.css"; export { default as BuildCard } from "./BuildCard.vue"; export { default as Modes } from "./Modes.vue";')
  ]);
  const result = transpile(["convert", source, "--out", output, "--name", "Lib"], "");
  assert.deepEqual(result.totals, { exports: 2, complete: 2, blocked: 0 });
  assert.deepEqual(result.diagnostics, []);
  const gallery = join(output, "samples/Gallery");
  await writeFile(join(gallery, "Showcase.razor"), `<main style="width: min(26rem, 90vw)"><Lib.Components.BuildCard OnPanelToggle="Record" /><Lib.Components.Modes Items="@(["um", "dois"])" /></main>
<output id="log">@string.Join(",", values)</output>
@code {
    private readonly List<bool> values = [];
    private void Record(bool value) => values.Add(value);
}`);
  const [bundle] = await Promise.all([
    build({
      stdin: { resolveDir: source, contents: `import { createApp, h } from "vue"; import BuildCard from "./BuildCard.vue"; import Modes from "./Modes.vue";
        createApp({ render: () => [h(BuildCard), h(Modes, { items: ["um", "dois"] })] }).mount("main");` },
      bundle: true, write: false, plugins: [vuePlugin], nodePaths: [join(catalog, "node_modules")],
      define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" }
    }),
    new Promise((resolve, reject) => spawn("dotnet", ["build", "-c", "Release", "--nologo", "-v", "quiet"], { cwd: gallery, stdio: "inherit", timeout: 90000 })
      .on("error", reject).on("close", code => code === 0 ? resolve() : reject(new Error("The gallery did not build."))))
  ]);
  const host = startHost(gallery, "Lib.Gallery");
  const browser = await chromium.launch();
  try {
    const [reference, blazor] = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of [reference, blazor]) page.setDefaultTimeout(10000);
    const pages = {
      "": ["text/html", '<!doctype html><html lang="pt-BR"><head><link rel="stylesheet" href="theme.css"></head><body><main style="width: min(26rem, 90vw)"></main><script src="app.js"></script></body></html>'],
      "theme.css": ["text/css", await readFile(join(catalog, "theme.css"), "utf8")],
      "app.js": ["text/javascript", bundle.outputFiles[0].text]
    };
    await reference.route("**/*", route => {
      const page = pages[new URL(route.request().url()).pathname.slice(1)];
      return page ? route.fulfill({ contentType: page[0], body: page[1] }) : route.abort();
    });
    await reference.goto("http://catalog.test/");
    await reference.evaluate(() => {
      window.values = [];
      document.addEventListener("panel-toggle", event => window.values.push(event.detail));
    });
    await blazor.goto(await host.url, { waitUntil: "networkidle" });
    await blazor.evaluate(() => { document.documentElement.lang = "pt-BR"; });
    const press = async (page, target, key, expected) => {
      await page.locator(target).focus();
      await page.keyboard.press(key);
      await page.locator(expected).waitFor();
    };
    const steps = [
      null,
      ["article button", "Enter", 'article button[aria-expanded="true"]'],
      [".switch", "Enter", '.switch[aria-pressed="true"]'],
      [".mode", "Space", ".modes.shown"],
      [".switch", "Enter", '.switch[aria-pressed="true"]'],
      ["article button", "Space", 'article button[aria-expanded="false"]'],
      [".mode", "Enter", ".modes:not(.shown)"],
      ["article button", "Enter", 'article button[aria-expanded="true"]']
    ];
    for (const step of steps) {
      if (step) await Promise.all([press(reference, ...step), press(blazor, ...step)]);
      assert.equal(await blazor.locator("main").ariaSnapshot(), await reference.locator("main").ariaSnapshot(), String(step));
      for (const theme of ["light", "dark"]) {
        const [original, converted] = await Promise.all([reference, blazor].map(async page => {
          await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
          return page.evaluate(computedStyles, "main *");
        }));
        assert.ok(original.length > 30);
        assert.deepEqual(converted, original, [step, theme].join(" "));
      }
      const [original, converted] = await Promise.all([reference, blazor].map(page =>
        page.locator(".switch").evaluate(item => [item.textContent, item.getAttribute("aria-pressed")])));
      assert.deepEqual(converted, original);
    }
    assert.deepEqual(await reference.evaluate(() => window.values), [true, false, true]);
    assert.equal(await blazor.locator("#log").textContent(), "True,False,True");
  } finally {
    await browser.close();
    await host.stop();
  }
});
