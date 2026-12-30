import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { convertPackage } from "./package-library.js";

const files = {
  "node_modules/@types/react/package.json": '{"name":"@types/react","version":"19.0.0","types":"index.d.ts"}',
  "node_modules/@types/react/index.d.ts": `export interface ReactElement { type: any; props: any; key: string | null }
export type ReactNode = ReactElement | string | number | boolean | null | undefined;
export interface MouseEvent { type: string }`,
  "node_modules/simple/package.json": '{"name":"simple","version":"1.0.0","license":"MIT","types":"index.d.ts","module":"index.mjs"}',
  "node_modules/simple/index.d.ts": `import type { MouseEvent, ReactElement, ReactNode } from "react";
export declare function Badge(props: { label: string; isActive?: boolean; onPick?: () => void; children?: ReactNode }): ReactElement;
export declare function Counter(props: { label: string; step?: number }): ReactElement;
export declare function Hidden(props: { label: string }): ReactElement;
export declare function Loose(props: { label: string; title?: string }): ReactElement;
export declare function Press(props: { label: string; onPress?: (event: MouseEvent) => void }): ReactElement;`,
  "node_modules/simple/index.mjs": `import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export const Badge = ({ label, isActive = false, onPick, children }) => {
  const [open, setOpen] = useState(false);
  return jsxs("div", { className: "badge", children: [
    jsx("button", { type: "button", "aria-pressed": isActive, onClick: onPick, children: label }),
    jsx("button", { type: "button", "aria-expanded": open, onClick: () => setOpen(!open), children: "More" }),
    open ? jsx("p", { children: children }) : null
  ] });
};
Badge.displayName = "Badge";
export function Counter({ label, step = 1 }) {
  const [count, setCount] = useState(0);
  useEffect(() => {}, [count]);
  return jsx("button", { onClick: () => setCount(value => value + step), children: label + count });
}
export function Hidden({ label, title }) { return jsx("i", { title, children: label }); }
export function Loose({ label, ...rest }) { return jsx("b", { ...rest, children: label }); }
export function Press({ label, onPress }) { return jsx("button", { onClick: onPress, children: label }); }`
};

async function convert(t, strategy, { change = {}, ...options } = {}) {
  const root = mkdtempSync(join(tmpdir(), "package-native-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const [path, content] of Object.entries({ ...files, ...change })) {
    mkdirSync(dirname(join(root, "in", path)), { recursive: true });
    writeFileSync(join(root, "in", path), content);
  }
  const output = join(root, "out");
  const result = await convertPackage(join(root, "in"), { packageName: "simple", output, name: "Simple", strategy, compile: () => [], ...options });
  return { result, output, of: name => result.exports.find(item => item.export === name), has: path => existsSync(join(output, path)), read: path => readFileSync(join(output, path), "utf8") };
}

test("a hybrid package emits simple compiled components as Razor and builds", { timeout: 240000 }, async t => {
  const { result, of, has, read } = await convert(t, "hybrid", { compile: undefined });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.deepEqual(result.exports.map(item => [item.export, item.strategy]), [["Badge", "native"], ["Counter", "runtime"], ["Hidden", "runtime"], ["Loose", "runtime"], ["Press", "runtime"]]);
  assert.equal(of("Badge").file, "src/Simple/Components/Badge.razor");
  assert.match(read("src/Simple/Components/Badge.razor"), /aria-expanded/);
  assert.doesNotMatch(read("src/Simple/Components/Badge.razor"), /data-ui/);
  assert.equal(has("src/Simple/Components/Badge.cs"), false);
  assert.ok(of("Counter").strategyReasons.some(item => item.code === "unknown-hook" && item.origin === "node_modules/simple/index.mjs" && item.line === 14), JSON.stringify(of("Counter").strategyReasons));
  assert.ok(of("Hidden").strategyReasons.some(item => item.code === "different-parameters"));
  assert.ok(of("Loose").strategyReasons.some(item => item.code === "unsupported-script" && item.line === 18), JSON.stringify(of("Loose").strategyReasons));
  assert.ok(of("Press").strategyReasons.length);
  const { locations } = JSON.parse(read("reports/mapping.json"));
  const markup = locations.find(item => item.component === "Badge" && item.kind === "markup");
  assert.deepEqual([markup.original.source, markup.original.startLine], ["node_modules/simple/index.mjs", 5]);
});

test("a native package has no runtime and blocks what needs it", async t => {
  const { result, of, has } = await convert(t, "native", { selection: ["Badge", "Counter"] });
  assert.equal(result.exitCode, 2);
  assert.deepEqual([of("Badge").strategy, of("Counter").strategy], ["native", null]);
  assert.equal(has("src/Simple/Runtime"), false);
  assert.equal(has("src/Simple/Scripts"), false);
});

test("auto keeps packages in the runtime until their reader is proven", async t => {
  const { of } = await convert(t, "auto", { selection: ["Badge"] });
  assert.equal(of("Badge").strategy, "runtime");
});

test("a package that reads the properties of its content stays in the runtime", async t => {
  const { of } = await convert(t, "hybrid", { selection: ["Badge", "Press"], change: { "node_modules/simple/index.mjs": files["node_modules/simple/index.mjs"]
    .replace("useEffect, useState", "Children, useEffect, useState").replace('jsx("button", { onClick: onPress, children: label })', 'jsx("button", { onClick: onPress, children: Children.toArray(label) })') } });
  assert.equal(of("Badge").strategy, "runtime");
  assert.ok(of("Badge").strategyReasons.some(item => item.code === "content-inspected" && item.reason.includes("Press")));
});

test("an unselected component that reads its content does not change the others", async t => {
  const { of } = await convert(t, "hybrid", { selection: ["Badge", "Counter"], change: { "node_modules/simple/index.mjs": files["node_modules/simple/index.mjs"]
    .replace("useEffect, useState", "Children, useEffect, useState").replace('jsx("button", { onClick: onPress, children: label })', 'jsx("button", { onClick: onPress, children: Children.toArray(label) })') } });
  assert.deepEqual([of("Badge").strategy, of("Counter").strategy], ["native", "runtime"]);
});

test("a component that the module changes later stays in the runtime", async t => {
  const { of } = await convert(t, "hybrid", { selection: ["Badge"], change: { "node_modules/simple/index.mjs": files["node_modules/simple/index.mjs"] + "\nBadge.defaultProps = { isActive: true };" } });
  assert.equal(of("Badge").strategy, "runtime");
});
