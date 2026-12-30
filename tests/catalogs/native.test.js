import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { transformSync } from "esbuild";
import { openApp } from "./script-app.js";

const root = resolve(import.meta.dirname, "../..");
const tags = ["article", "code", "div", "em", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "main", "nav", "section", "small", "span", "strong"];
// Every construct that NativeEligibility accepts. Add the construct here before adding it there.
const source = `import { useState } from "react";
export function Frame({children}:{children:React.ReactNode}) { return <aside data-kind="frame" role="note">{children}</aside>; }
export function Card({title, tone = "plain", isMuted = false, isLocked, onClick}:{title:string; tone?:string; isMuted?:boolean; isLocked:boolean; onClick?:()=>void}) {
  const [open, setOpen] = useState(false);
  return <section className={tone} title={title} hidden={isMuted}>
    <button type="button" aria-expanded={open} disabled={isLocked} onClick={() => setOpen(!open)}>{title}</button>
    <button type="button" onClick={onClick}>Parent</button>
    {open ? <Frame><p tabIndex={0}>{title} <strong>open</strong></p></Frame> : <span>Closed &amp; "quoted" {"<b>"}</span>}
  </section>;
}
export function App() {
  const [locked, setLocked] = useState(false);
  return <div>
    <button id="lock" type="button" onClick={() => setLocked(!locked)}>{locked ? "Unlock" : "Lock"}</button>
    <Card title="First" isLocked={locked}/><Card title="Second" tone="loud" isLocked={false} isMuted={locked}/>
    <ul><li>one</li></ul><ol><li>two</li></ol>${tags.map(tag => `<${tag} data-tag="${tag}">${tag}</${tag}>`).join("")}
  </div>;
}`;

test("the constructs that auto emits as native Razor match React and the runtime", { timeout: 180000 }, async t => {
  const document = execFileSync(process.execPath, ["src/Transpiler.Tsx/cli.js", "--component"], { cwd: root, input: source });
  const emitted = JSON.parse(execFileSync("dotnet", ["tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll", "--razor"], { cwd: root, input: document, encoding: "utf8" }));
  assert.deepEqual(emitted.eligibility.map(({ isEligible, reasons }) => [isEligible, reasons]), [[true, []], [true, []], [true, []]]);
  const script = transformSync(source, { loader: "tsx", jsx: "automatic", format: "esm" }).code;
  const { react, address, browser, output } = await openApp(t, "native", script, "both", emitted.files);

  const snapshot = (page, place) => page.locator(place).evaluate(place => {
    const read = node => node.nodeType === 3 ? node.data : node.nodeType !== 1 ? null
      : [node.tagName, [...node.attributes].filter(({ name }) => !/^_bl_/.test(name)).map(item => item.name + "=" + item.value).sort(), node.disabled ?? null, getComputedStyle(node).display,
        [...node.childNodes].map(read).filter(item => item !== null).reduce((list, item) => { if (typeof item === "string" && typeof list.at(-1) === "string") list[list.length - 1] += item; else list.push(item); return list; }, []).filter(item => item !== "")];
    const buttons = [...place.querySelectorAll("*")];
    return { tree: [...place.childNodes].map(read).filter(item => item !== null && !(typeof item === "string" && !item.trim())), focus: buttons.indexOf(globalThis.document.activeElement) };
  });

  const steps = [
    ["open", async (page, place) => page.locator(`${place} section button`).first().click()],
    ["tab into the content", page => page.keyboard.press("Tab").then(() => page.keyboard.press("Tab"))],
    ["lock by keyboard", async (page, place) => { await page.locator(`${place} #lock`).focus(); await page.keyboard.press("Enter"); }],
    ["unlock with space", page => page.keyboard.press("Space")],
    ["a missing handler does nothing", async (page, place) => page.locator(`${place} section button`).nth(1).click()],
    ["close", async (page, place) => page.locator(`${place} section button`).first().click()]
  ];
  const run = async (url, place, expected) => {
    const page = await browser.newPage(), errors = [], states = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && errors.push(message.text()));
    await page.goto(url);
    await page.locator(`${place} #lock`).waitFor({ timeout: 20000 });
    for (const [name, act] of [["mount", async () => {}], ...steps]) {
      await act(page, place);
      const target = expected?.[states.length][1];
      let state = await snapshot(page, place);
      for (const limit = Date.now() + 5000; target && Date.now() < limit && !isDeepStrictEqual(state, target); state = await snapshot(page, place)) await page.waitForTimeout(50);
      if (!target) { await page.waitForTimeout(100); state = await snapshot(page, place); }
      else assert.deepEqual(state, target, `${place} after ${name} ${output().slice(-800)}`);
      states.push([name, state]);
    }
    await page.close();
    assert.deepEqual(errors, []);
    return states;
  };
  const expected = await run(react, "#root");
  assert.equal(new Set(expected.map(([, state]) => JSON.stringify(state))).size, steps.length + 1, "Each step must change something");
  await run(address, "#native", expected);
  await run(address, "#runtime", expected);
});
