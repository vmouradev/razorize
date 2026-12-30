import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { build, convertLibrary } from "./library.js";

const types = {
  "node_modules/@types/react/package.json": '{"name":"@types/react","version":"19.0.0","types":"index.d.ts"}',
  "node_modules/@types/react/jsx-runtime.d.ts": 'export { JSX } from "./index";',
  "node_modules/@types/react/index.d.ts": `export interface ReactElement { type: any; props: any; key: string | null }
export type ReactNode = ReactElement | string | number | boolean | null | undefined;
export namespace JSX { interface Element extends ReactElement {} interface IntrinsicElements { [name: string]: any } interface ElementChildrenAttribute { children: {} } }
export function useState<T>(value: T): [T, (next: T | ((value: T) => T)) => void];
export function useRef<T>(value: T): { current: T };
export function useEffect(run: () => void, deps?: any[]): void;
export function createElement(...args: any[]): ReactElement; export function cloneElement(...args: any[]): ReactElement; export function isValidElement(value: any): boolean; export const Children: any;`
};
const base = {
  "package.json": '{"name":"mixed","version":"1.0.0","main":"index.ts","license":"MIT"}',
  "index.ts": 'export { Card } from "./card"; export { Timer } from "./timer"; export { Page } from "./page";',
  "card.tsx": 'import type { ReactNode } from "react"; import "./card.css";\nexport function Card({ title, children }: { title: string; children?: ReactNode }) { return <section className="card"><h2>{title}</h2>{children}</section>; }',
  "card.css": ".card { color: rgb(1, 2, 3) }",
  "icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9v9z"/></svg>',
  "timer.tsx": `import { useEffect, useRef, useState } from "react";
import { Card } from "./card";
import icon from "./icon.svg";
export interface TimerProps { label: string; step?: number; onTick?: (value: number) => void }
export function Timer({ label, step = 1, onTick }: TimerProps) {
  const [count, setCount] = useState(0);
  const last = useRef<number>(0);
  useEffect(() => { last.current = count; onTick?.(count); }, [count]);
  return <Card title={label}><img src={icon} alt=""/><button onClick={() => setCount(value => value + step)}>{\`\${label}: \${count}\`}</button></Card>;
}`,
  "page.tsx": 'import { Timer } from "./timer";\nexport function Page({ name }: { name: string }) { return <main><Timer label={name}/></main>; }'
};

async function convert(t, files, { compile = () => [], ...options } = {}) {
  const [source, output] = ["mixed-source-", "mixed-output-"].map(name => mkdtempSync(join(tmpdir(), name)));
  t.after(() => [source, output].forEach(path => rmSync(path, { recursive: true, force: true, maxRetries: 5 })));
  for (const [path, content] of Object.entries({ ...types, ...base, ...files })) {
    if (content === null) continue;
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), content);
  }
  const result = await convertLibrary(source, { output, name: "MinhaUI", strategy: "hybrid", compile, ...options });
  const read = path => readFileSync(join(output, path), "utf8");
  return { result, output, read, of: name => result.exports.find(item => item.export === name), codes: name => result.exports.find(item => item.export === name).diagnostics.map(item => item.code) };
}

test("a hybrid library builds with native and runtime components side by side", { timeout: 200000 }, async t => {
  const { result, output, read, of } = await convert(t, {}, { compile: build });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.deepEqual(result.exports.map(item => [item.export, item.strategy, item.file.split(".").at(-1)]), [["Card", "native", "razor"], ["Page", "runtime", "cs"], ["Timer", "runtime", "cs"]]);
  assert.ok(of("Timer").strategyReasons.some(item => item.code === "unknown-hook" && item.origin === "timer.tsx"));
  assert.deepEqual(of("Timer").parameters, { label: "Label", step: "Step", onTick: "OnTick", ref: "ElementRef" });
  assert.match(read("src/MinhaUI/Components/Timer.cs"), /EventCallback<double> OnTick/);
  assert.match(read("src/MinhaUI/Scripts/Library.cs"), /data-ui.*minha-ui/);
  assert.match(read("src/MinhaUI/Scripts/Library.cs"), /_content\/minha-ui\/assets\/icon-/);
  assert.ok(existsSync(join(output, "src/MinhaUI/wwwroot/script-bridge.js")));
  const mapping = JSON.parse(read("reports/mapping.json"));
  const timer = mapping.locations.find(item => item.component === "Timer" && item.kind === "parameter" && item.parameter === "Step");
  assert.deepEqual([timer.original.source, timer.original.startLine, timer.generated.file], ["timer.tsx", 4, "src/MinhaUI/Components/Timer.cs"]);
  assert.deepEqual(Object.keys(JSON.parse(read("source.lock.json")).contract.components).sort(), ["Card", "Page", "Timer"]);
});

test("the default strategy of a folder stays native and brings no runtime", async t => {
  const { result, output, of } = await convert(t, {}, { strategy: "native" });
  assert.deepEqual(["Card", "Timer"].map(name => of(name).strategy), ["native", null]);
  assert.equal(result.exitCode, 2);
  assert.equal(existsSync(join(output, "src/MinhaUI/Runtime")), false);
});

test("a folder converts entirely by the runtime when it is asked to", async t => {
  const { result, output } = await convert(t, {}, { strategy: "runtime" });
  assert.equal(result.exitCode, 0, JSON.stringify(result.exports));
  assert.deepEqual(result.exports.map(item => item.strategy), ["runtime", "runtime", "runtime"]);
  assert.equal(existsSync(join(output, "src/MinhaUI/Components/Card.razor")), false);
});

test("auto sends what has no native proof to the runtime", async t => {
  const { of } = await convert(t, { "card.tsx": 'import "./card.css";\nexport function Card({ items }: { items: string[] }) { return <ul className="card">{items.map(item => <li key={item}>{item}</li>)}</ul>; }',
    "timer.tsx": 'export function Timer({ label }: { label: string }) { return <p>{label}</p>; }' }, { strategy: "auto" });
  assert.deepEqual(["Card", "Timer", "Page"].map(name => of(name).strategy), ["runtime", "native", "native"]);
  assert.ok(of("Card").strategyReasons.some(item => item.code === "list-not-proven"));
});

test("a library without JavaScript does not receive the runtime", async t => {
  const { output, of, codes } = await convert(t, {}, { isScriptAllowed: false });
  assert.deepEqual(["Card", "Timer"].map(name => of(name).strategy), ["native", null]);
  assert.ok(codes("Timer").includes("runtime-unavailable"), codes("Timer").join());
  assert.equal(existsSync(join(output, "src/MinhaUI/wwwroot/script-bridge.js")), false);
});

test("components go to the runtime when another one reads the properties of its content", async t => {
  const { result, of } = await convert(t, {
    "timer.tsx": `import { Children, cloneElement, type ReactNode } from "react";
export function Timer({ label, children }: { label: string; children?: ReactNode }) { return <div title={label}>{Children.map(children, (child: any) => cloneElement(child, { title: label }))}</div>; }`,
    "page.tsx": "export function Page({ name }: { name: string }) { return <main>{name}</main>; }"
  });
  assert.deepEqual(result.exports.map(item => item.strategy), ["runtime", "runtime", "runtime"]);
  assert.ok(of("Card").strategyReasons.some(item => item.code === "content-inspected" && item.reason.includes("Timer")));
});

const refusals = {
  "missing-types": { "node_modules/@types/react/index.d.ts": null, "node_modules/@types/react/package.json": null, "node_modules/@types/react/jsx-runtime.d.ts": null },
  "unsupported-script": { "timer.tsx": 'import { useEffect } from "react";\nimport { missing } from "not-installed";\nexport function Timer({ label }: { label: string }) {\n  useEffect(() => {\n    missing();\n  });\n  return <p>{label}</p>;\n}' },
  "unscoped-element": { "timer.tsx": 'import { useEffect } from "react";\nexport function Timer({ label, as: Tag }: { label: string; as: any }) {\n  useEffect(() => {});\n  return <Tag className="card">{label}</Tag>;\n}' },
  "unscoped-style": { "card.css": "@keyframes spin { to { rotate: 1turn } } .card { animation: spin 1s }", "timer.tsx": 'import { useEffect } from "react";\nexport function Timer({ label }: { label: string }) {\n  useEffect(() => {});\n  return <p style={{ animation: "spin 1s" }}>{label}</p>;\n}' },
  "css-module": { "a.module.css": ".x { color: red }", "timer.tsx": 'import { useEffect } from "react";\nimport styles from "./a.module.css";\nexport function Timer({ label }: { label: string }) {\n  useEffect(() => {});\n  return <p className={styles.x}>{label}</p>;\n}' },
  "external-url": { "timer.tsx": 'import { useEffect } from "react";\nexport function Timer({ label }: { label: string }) {\n  useEffect(() => {});\n  return <img alt={label} src="https://example.com/a.png"/>;\n}' }
};
const lines = { "unsupported-script": 5, "unscoped-element": 4, "unscoped-style": 5, "css-module": 2, "external-url": 4 };
for (const [code, files] of Object.entries(refusals)) test(`a component that the runtime cannot reproduce is blocked with ${code}`, async t => {
  const { of, codes } = await convert(t, files);
  assert.equal(of("Timer").strategy, null);
  assert.ok(codes("Timer").includes(code), codes("Timer").join());
  assert.equal(of("Card").strategy, "native");
  if (lines[code] && code !== "unscoped-style") assert.ok(of("Timer").diagnostics.some(item => item.code === code && item.origin === "timer.tsx" && item.line === lines[code]), JSON.stringify(of("Timer").diagnostics));
});
