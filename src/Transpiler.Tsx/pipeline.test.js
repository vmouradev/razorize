import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("cli.js", import.meta.url));
const inspector = fileURLToPath(new URL(
  "../../tools/Transpiler.Inspect/bin/Release/net11.0/Transpiler.Inspect.dll", import.meta.url));
const component = expr => `export function Botao({ ativo, rotulo }: { ativo: boolean; rotulo: string }) {
  return <button>{${expr}}</button>;
}`;

function run(command, script, input, ...args) {
  const result = spawnSync(command, [script, ...args], { input, encoding: "utf8", timeout: 15000 });
  assert.ifError(result.error);
  return result;
}

test("reports local bindings separately from the JSON expression", () => {
  const source = component("copy").replace("return", "const copy = rotulo; return");
  const result = run(process.execPath, cli, source, "--bindings");
  assert.equal(result.status, 0, result.stderr);
  const { declarations, uses } = JSON.parse(result.stdout);
  const copy = declarations.find(d => d.name === "copy");
  assert.equal(copy.initialProperty, "rotulo");
  assert.equal(uses.at(-1).declaration, copy.id);
});

test("only optimizes on request and sends the v1 expression to C#", () => {
  const source = component("ativo ? copy : fallback")
    .replace("return", 'const copy = rotulo; const fallback = "off"; return');
  const original = run(process.execPath, cli, source);
  assert.equal(original.status, 1);
  assert.equal(original.stdout, "");

  const result = run(process.execPath, cli, source, "--optimize");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const analysis = run("dotnet", inspector, result.stdout);
  assert.equal(analysis.status, 0, analysis.stderr);
  assert.deepEqual(JSON.parse(analysis.stdout), ["ativo", "rotulo"]);
});

test("reports a retained call and never sends a partial expression", () => {
  const source = component("copy").replace("return", "const value = tick(); const copy = value; return");
  const report = run(process.execPath, cli, source, "--optimization-report");
  assert.equal(report.status, 0, report.stderr);
  const { changes, diagnostics, source: optimized } = JSON.parse(report.stdout);
  assert.equal(changes[0].reason, "stable-copy");
  assert.equal(diagnostics[0].code, "opaque-call");
  assert.match(optimized, /const value = tick\(\)/);

  const result = run(process.execPath, cli, source, "--optimize");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});

test("passes the original name of a renamed property to C#", () => {
  const source = component("label").replace("ativo, rotulo", "ativo, rotulo: label");
  const result = run(process.execPath, cli, source);
  assert.equal(result.status, 0, result.stderr);
  const analysis = run("dotnet", inspector, result.stdout);
  assert.equal(analysis.status, 0, analysis.stderr);
  assert.deepEqual(JSON.parse(analysis.stdout), ["rotulo"]);
});

for (const [expression, expected] of [
  ['ativo ? rotulo : "Indisponível"', ["ativo", "rotulo"]],
  ["ativo ? true : ativo", ["ativo", "ativo"]],
  ['"Ação"', []]
]) {
  test("collects references in C# for " + expression, () => {
    const reader = run(process.execPath, cli, component(expression));
    assert.equal(reader.status, 0, reader.stderr);
    assert.equal(reader.stderr, "");
    const analysis = run("dotnet", inspector, reader.stdout);
    assert.equal(analysis.status, 0, analysis.stderr);
    assert.equal(analysis.stderr, "");
    assert.deepEqual(JSON.parse(analysis.stdout), expected);
  });
}

test("rejects a call without executing it or emitting partial JSON", () => {
  const result = run(process.execPath, cli, component("ativo ? rotulo : process.exit(42)"));
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  const error = JSON.parse(result.stderr);
  assert.equal(error.code, "unsupported-expression");
  assert.equal(error.line, 2);
  assert.equal(error.column, 36);
});

test("returns structured diagnostics on invalid JSON input to the inspector", () => {
  const result = run("dotnet", inspector, '{"schemaVersion":2}');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.deepEqual(JSON.parse(result.stderr), { code: "structure", path: "$.schemaVersion" });
});

test("sends a React TSX component document to C# ComponentReader and returns validated summary", () => {
  const source = `
import { useEffect } from "react";
import Badge from "./badge";

interface Props {
  label: string;
  disabled?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
}

export function ActionButton({ label, disabled = false, onClick, children }: Props) {
  useEffect(() => {});
  return (
    <button type="button" disabled={disabled} onClick={onClick}>
      <Badge />
      {disabled ? "Bloqueado" : label}
      {children}
    </button>
  );
}
`;

  const reader = run(process.execPath, cli, source, "--component", "--source", "src/ActionButton.tsx");
  assert.equal(reader.status, 0, reader.stderr);
  assert.equal(reader.stderr, "");

  const analysis = run("dotnet", inspector, reader.stdout, "--component");
  assert.equal(analysis.status, 0, analysis.stderr);
  assert.equal(analysis.stderr, "");

  const summary = JSON.parse(analysis.stdout);
  assert.equal(summary.componentSchemaVersion, 1);
  assert.equal(summary.expressionSchemaVersion, 1);
  assert.equal(summary.imports.length, 2);
  assert.equal(summary.components.length, 1);
  assert.equal(summary.components[0].exportName, "ActionButton");
  assert.deepEqual(summary.components[0].references, ["disabled", "onClick", "disabled", "label"]);
  assert.deepEqual(summary.diagnostics.map(item => item.code), ["unknown-hook", "external-component"]);
});

test("sends composed local React components with SVG className, key, default prop reference, and $ import to C#", () => {
  const source = `
import $ from "jquery";

function LocalIcon({ name, disabled }: { name: string; disabled?: boolean }) {
  return <svg className="ico"><path data-name={name} /></svg>;
}

export function CardButton({ label, title = label, onPress }: { label: string; title?: string; onPress?: () => void }) {
  return (
    <button title={title} onDoubleClick={onPress}>
      <LocalIcon key="k1" name="ok" disabled={undefined} />
      {label}
    </button>
  );
}
`;

  const reader = run(process.execPath, cli, source, "--component", "--source", "src/CardButton.tsx");
  assert.equal(reader.status, 0, reader.stderr);

  const analysis = run("dotnet", inspector, reader.stdout, "--component");
  assert.equal(analysis.status, 0, analysis.stderr);

  const summary = JSON.parse(analysis.stdout);
  assert.equal(summary.imports[0].localName, "$");
  assert.equal(summary.components.length, 2);
  assert.equal(summary.components[1].exportName, "CardButton");
  assert.deepEqual(summary.diagnostics.map(item => item.code), ["react-key"]);
});

test("sends open inherited React props, Fragment aliases, accented entities, and props.children slot to C#", () => {
  const source = `
import * as R from "react";
import { Fragment as Frag } from "react";

interface OpenButtonProps extends R.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

export function OpenBtn({ label, disabled, "aria-label": ariaLabel }: OpenButtonProps) {
  return (
    <R.Fragment>
      <Frag>
        <button disabled={disabled} aria-label={ariaLabel}>A&ccedil;&atilde;o: {label}</button>
      </Frag>
    </R.Fragment>
  );
}

export function TextSlot(props: { children: string }) {
  return <span>{props.children}</span>;
}
`;

  const reader = run(process.execPath, cli, source, "--component", "--source", "src/OpenBtn.tsx");
  assert.equal(reader.status, 0, reader.stderr);

  const analysis = run("dotnet", inspector, reader.stdout, "--component");
  assert.equal(analysis.status, 0, analysis.stderr);

  const summary = JSON.parse(analysis.stdout);
  assert.equal(summary.components.length, 2);
  assert.equal(summary.components[0].exportName, "OpenBtn");
  assert.deepEqual(summary.components[0].references, ["disabled", "label"]);
  assert.equal(summary.components[1].exportName, "TextSlot");
  assert.deepEqual(summary.components[1].references, []);
});

test("sends React.FC generics, SVG root subcomponents, and colliding internal/exported alias names to C#", () => {
  const source = `
import * as R from "react";

function Button() {
  return <path strokeWidth="2" className="p" />;
}

const Fancy: R.FC<{ label: string }> = ({ label }) => (
  <svg>
    <Button />
    <text>{label} m&sup2;</text>
  </svg>
);

export { Fancy as Button };
`;

  const reader = run(process.execPath, cli, source, "--component", "--source", "src/AliasCollision.tsx");
  assert.equal(reader.status, 0, reader.stderr);

  const analysis = run("dotnet", inspector, reader.stdout, "--component");
  assert.equal(analysis.status, 0, analysis.stderr);

  const summary = JSON.parse(analysis.stdout);
  assert.equal(summary.components.length, 2);
  assert.equal(summary.components[0].exportName, "__local_Button");
  assert.equal(summary.components[1].exportName, "Button");
  assert.deepEqual(summary.components[1].references, ["label"]);
});

test("sends forward-referenced body-destructured components, PropsWithChildren, and foreignObject SVG slots to C#", () => {
  const source = `
import * as R from "react";

export function Caller({ onSave }: { onSave: () => void }) {
  return <Target disabled onClick={onSave} />;
}

function Target(props: R.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { disabled, onClick } = props;
  return <button disabled={disabled} onClick={onClick} />;
}

function ForeignBox({ children }: R.PropsWithChildren<{}>) {
  return <foreignObject>{children}</foreignObject>;
}

export function Panel() {
  return <svg><ForeignBox><label htmlFor="id">Texto</label></ForeignBox></svg>;
}
`;

  const reader = run(process.execPath, cli, source, "--component", "--source", "src/OrderAndForeign.tsx");
  assert.equal(reader.status, 0, reader.stderr);

  const analysis = run("dotnet", inspector, reader.stdout, "--component");
  assert.equal(analysis.status, 0, analysis.stderr);

  const summary = JSON.parse(analysis.stdout);
  assert.equal(summary.components.length, 4);
  assert.deepEqual(summary.components[0].references, ["onSave"]);
});
