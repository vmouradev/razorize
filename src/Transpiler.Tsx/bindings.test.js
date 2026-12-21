import assert from "node:assert/strict";
import test from "node:test";
import * as reader from "./reader.js";

const component = body => `export function Button(props: { rotulo: string }) {
${body}
}`;

test("records the declaration and initial source of each copy", () => {
  const { declarations, uses } = reader.analyzeBindings(component(
    "  const { rotulo: label } = props;\n  const text = label;\n  const message = text;\n  return <b>{message}</b>;"
  ));
  assert.deepEqual(declarations.map(d => [d.name, d.kind, d.line, d.column, d.initialProperty]), [
    ["props", "props", 1, 24, undefined],
    ["label", "alias", 2, 19, "rotulo"],
    ["text", "local", 3, 9, "rotulo"],
    ["message", "local", 4, 9, "rotulo"]
  ]);
  assert.deepEqual(uses.map(u => [u.line, u.column, u.declaration]), [
    [2, 29, declarations[0].id], [3, 16, declarations[1].id],
    [4, 19, declarations[2].id], [5, 14, declarations[3].id]
  ]);
  assert.equal(declarations[3].initialFrom, declarations[2].id);
});

test("resolves the nearest declaration and restores the outer binding", () => {
  const source = `export function Button({ rotulo }: { rotulo: string }) {
    { const rotulo = "inner"; const local = rotulo; }
    { const rotulo = "other"; const copy = rotulo; }
    function nested(rotulo: string) { return rotulo; }
    return <b>{rotulo}</b>;
  }`;
  const { declarations, uses } = reader.analyzeBindings(source);
  const targets = uses.map(u => declarations.find(d => d.id === u.declaration));
  assert.deepEqual(targets.map(d => d.line), [2, 3, 4, 1]);
  assert.deepEqual(targets.map(d => d.kind), ["local", "local", "parameter", "property"]);
  assert.equal(new Set(targets.map(d => d.id)).size, 4);
  assert.equal(targets[0].initialProperty, undefined);
});

test("tracks a mutable initializer without treating later reads as aliases", () => {
  const { declarations, uses } = reader.analyzeBindings(component(
    'let state = props.rotulo; state = "changed"; const copy = state; return <b>{copy}</b>;'
  ));
  const state = declarations.find(d => d.name === "state");
  assert.equal(state.initialProperty, "rotulo");
  assert.equal(state.mutable, true);
  assert.equal(declarations.find(d => d.name === "copy").initialProperty, undefined);
  assert.equal(uses.find(u => u.access === "write").declaration, state.id);
});

test("keeps the external property name in v1", () => {
  const named = reader.readExpression(component("return <b>{props.rotulo}</b>;"));
  const renamed = reader.readExpression(
    "export function Button({ rotulo: label }: { rotulo: string }) { return <b>{label}</b>; }");
  assert.deepEqual(named, renamed);
  assert.deepEqual(named.parameters, { rotulo: "string" });
  assert.deepEqual(named.expression, { kind: "reference", name: "rotulo" });
});

test("resolves outer captures even when the declaration follows the function", () => {
  const { declarations, uses } = reader.analyzeBindings(component(
    "function nested() { return later; }\nconst later = props.rotulo;\nreturn <b>{later}</b>;"
  ));
  const later = declarations.find(d => d.name === "later");
  assert.deepEqual(uses.map(u => u.line), [2, 3, 4]);
  assert.equal(uses[0].declaration, later.id);
  assert.equal(uses[2].declaration, later.id);
});

test("distinguishes source properties from the same local name", () => {
  const source = `export function Button({ rotulo: label }: { rotulo: string }) {
    const rotulo = "local";
    return <b>{true ? label : rotulo}</b>;
  }`;
  const { declarations, uses } = reader.analyzeBindings(source);
  assert.deepEqual(uses.map(u => u.declaration), declarations.map(d => d.id));
  assert.equal(declarations[0].initialProperty, "rotulo");
  assert.equal(declarations[1].initialProperty, undefined);
  assert.throws(() => reader.readExpression(source), { code: "component" });
});

test("captures the outer declaration across an intervening block", () => {
  const { declarations, uses } = reader.analyzeBindings(component(
    "{ function inner() { return label; } } const label = props.rotulo; return <b>{label}</b>;"
  ));
  assert.equal(uses[0].declaration, declarations.find(d => d.name === "label").id);
});

for (const [body, code] of [
  ["const a = a;", "uninitialized"],
  ["const a = b; const b = a;", "uninitialized"],
  ["{ const copy = props; const props = false; }", "uninitialized"],
  ["const x = props[key];", "unsupported-expression"],
  ["const x = props.missing;", "unknown-reference"],
  ["const x = missing;", "unknown-reference"],
  ["const x = getValue();", "unsupported-expression"],
  ["const x = true; x = false;", "assignment"],
  ["const x = true; let x = false;", "duplicate"],
  ["{ const x = true; } const y = x;", "unknown-reference"]
]) {
  test("rejects " + body, () => {
    assert.throws(() => reader.analyzeBindings(component(body + " return <b>{props.rotulo}</b>;")),
      e => e.code === code && e.line === 2 && e.column > 0);
  });
}
