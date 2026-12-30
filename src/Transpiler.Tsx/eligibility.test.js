import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const path = name => fileURLToPath(new URL(name, import.meta.url));

function evaluate(source) {
  const read = spawnSync(process.execPath, [path("cli.js"), "--component"], { input: source, encoding: "utf8" });
  assert.equal(read.status, 0, read.stderr);
  const emitted = spawnSync("dotnet", [path("../../tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll"), "--razor"], { input: read.stdout, encoding: "utf8" });
  const { components, eligibility } = JSON.parse(emitted.stdout);
  assert.deepEqual(eligibility.map(item => item.componentId), components.map(item => item.componentId));
  return Object.fromEntries(components.map((item, index) => [item.exportName, { status: item.status, isEligible: eligibility[index].isEligible, codes: eligibility[index].reasons.map(({ code }) => code), span: eligibility[index].reasons[0]?.span }]));
}

test("text, flags, clicks, conditions, slots and local state are eligible", () => {
  const result = evaluate(`import { useState } from "react";
export function Frame({children}:{children:React.ReactNode}) { return <aside data-kind="frame">{children}</aside>; }
export function Card({title, active=false, onClick}:{title:string; active?:boolean; onClick?:()=>void}) {
  const [open, setOpen] = useState(false);
  return <section className="card" hidden={active}><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title}</button>
    <button disabled={active} onClick={onClick}>Go</button>{open ? <Frame><p>{title}</p></Frame> : <span>Closed</span>}</section>;
}`);
  assert.deepEqual(Object.values(result).map(item => [item.status, item.isEligible, item.codes]), [["complete", true, []], ["complete", true, []]]);
});

const doubts = {
  "list-not-proven": `export function A({items}:{items:string[]}) { return <ul>{items.map(item => <li key={item}>{item}</li>)}</ul>; }`,
  "element-not-proven": `export function A({label}:{label:string}) { return <input title={label}/>; }`,
  "attribute-not-proven": `export function A({label}:{label:string}) { return <p lang={label}>x</p>; }`,
  "identifier-not-proven": `import { useId } from "react"; export function A() { const id = useId(); return <p id={id}>x</p>; }`
};
for (const [code, source] of Object.entries(doubts)) test(`a component that the emitter accepts can still have the doubt ${code}`, () => {
  const { A } = evaluate(source);
  assert.equal(A.status, "complete");
  assert.equal(A.isEligible, false);
  assert.ok(A.codes.includes(code), A.codes.join());
  assert.equal(A.span.startLine, 1);
});

test("a doubt in a child reaches every parent, and a blocked component keeps its own reason", () => {
  const result = evaluate(`export function Field({label}:{label:string}) { return <input title={label}/>; }
export function Row({label}:{label:string}) { return <div><Field label={label}/></div>; }
export function Page({label}:{label:string}) { return <main><Row label={label}/></main>; }
export function Broken({label}:{label:string}) { return <p style={label as any} {...(globalThis as any).x}>x</p>; }`);
  assert.deepEqual([result.Row.codes, result.Page.codes], [["child-not-proven"], ["child-not-proven"]]);
  assert.equal(result.Broken.status, "blocked");
  assert.equal(result.Broken.isEligible, false);
  assert.ok(result.Broken.codes.length);
});
