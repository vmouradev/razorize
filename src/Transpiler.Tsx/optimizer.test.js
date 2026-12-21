import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { parseComponent, readContent, unwrap } from "./component.js";
import { readExpression } from "./reader.js";
import { optimizeSource } from "./optimizer.js";

const component = (body, expression) => `export function Button({ active, title }: { active: boolean; title: string }) {
  ${body}
  return <button>{${expression}}</button>;
}`;

// Only the closed set of synthetic operations below has an interpretation in these tests.
function observe(source, active = true) {
  const { body } = parseComponent(source);
  const values = new Map([["active", active], ["title", "Save"]]);
  const calls = [];
  function evaluate(input) {
    const node = unwrap(input);
    if (ts.isIdentifier(node)) {
      assert.ok(values.has(node.text));
      return values.get(node.text);
    }
    if (ts.isStringLiteral(node)) return node.text;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (ts.isConditionalExpression(node)) {
      return evaluate(node.condition) ? evaluate(node.whenTrue) : evaluate(node.whenFalse);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return evaluate(node.left) && evaluate(node.right);
    }
    if (ts.isCallExpression(node)) {
      calls.push(node.expression.getText());
      return calls.length;
    }
    if (ts.isPropertyAccessExpression(node)) {
      calls.push("get " + node.name.text);
      return calls.length;
    }
    assert.fail(node.getText());
  }
  for (const statement of body.statements) {
    if (ts.isReturnStatement(statement)) return { value: evaluate(readContent(statement)), calls };
    if (ts.isExpressionStatement(statement)) {
      values.set(statement.expression.left.text, evaluate(statement.expression.right));
    } else {
      const [binding] = statement.declarationList.declarations;
      values.set(binding.name.text, evaluate(binding.initializer));
    }
  }
  assert.fail("Expected a return statement.");
}

function compare(source) {
  const before = optimizeSource(source, { enabled: false });
  assert.deepEqual(before, { source, changes: [], diagnostics: [] });
  const after = optimizeSource(source);
  for (const active of [true, false]) {
    assert.deepEqual(observe(after.source, active), observe(before.source, active));
  }
  return after;
}

test("propagates copies and primitive literals with original coordinates", () => {
  const source = component('const text = title; const copy = text; const fallback = "Ação";',
    "active ? copy : fallback");
  const result = compare(source);
  assert.deepEqual(result.changes.map(c => c.reason), ["stable-copy", "stable-copy", "primitive-literal"]);
  assert.equal(result.changes[0].declaration, source.indexOf("text"));
  assert.equal(result.changes[1].origin, source.indexOf("title;"));
  assert.deepEqual(result.changes[1].uses, [source.indexOf("copy :")]);
  assert.deepEqual(readExpression(result.source), readExpression(component("", 'active ? title : "Ação"')));
  assert.equal(optimizeSource(result.source).changes.length, 0);
  assert.throws(() => readExpression(source), { code: "component" });
});

test("retains one call, preserves order and skips the inactive branch", () => {
  const result = compare(component(
    "const first = begin(); const value = tick(); const copy = value; const enabled = false;",
    "enabled ? skipped() : (copy ? copy : first)"));
  assert.deepEqual(observe(result.source), { value: 2, calls: ["begin", "tick"] });
  assert.deepEqual(result.changes.map(c => c.name), ["copy", "enabled"]);
  assert.equal(result.diagnostics.filter(d => d.code === "opaque-call").length, 3);
  assert.match(result.source, /skipped\(\)/);
});

test("keeps a snapshot of a mutable local across a write", () => {
  const result = compare(component('let state = title; const old = state; state = "changed";', "old"));
  assert.equal(observe(result.source).value, "Save");
  assert.deepEqual(result.changes, []);
  assert.ok(result.diagnostics.some(d => d.code === "mutable-read"));
});

test("preserves short circuiting when a logical operator is opaque", () => {
  const source = component("const enabled = active;", "enabled && tick()");
  const result = compare(source);
  assert.equal(result.source, source);
  assert.deepEqual(observe(result.source, false).calls, []);
  assert.deepEqual(observe(result.source, true).calls, ["tick"]);
});

test("uses original source offsets for repeated reads and escaped strings", () => {
  const source = component(String.raw`const text = "A\nB";`, "active ? text : text");
  const result = compare(source);
  assert.deepEqual(result.changes[0].uses, [source.indexOf("text :"), source.lastIndexOf("text")]);
  assert.equal(readExpression(result.source).expression.whenFalse.value, "A\nB");
});

test("does not replace a local component tag", () => {
  const source = component("const Label = title;", "Label").replaceAll("button", "Label");
  assert.equal(optimizeSource(source).source, source);
});

test("does not duplicate property reads", () => {
  const source = "export function Button(props: { title: string }) { const value = props.title; return <b>{value ? value : value}</b>; }";
  const result = compare(source);
  assert.deepEqual(observe(result.source).calls, ["get title"]);
  assert.equal(result.source, source);
});

test("keeps repeated conditional calculations in their original binding", () => {
  const source = component('const value = active ? title : "no";', "active ? value : value");
  assert.equal(compare(source).source, source);
});

for (const body of [
  "const value = Math.random();",
  "const value = compute(title);",
  "const value = amount * 0.10;",
  "const value = title; { const title = false; }",
  "const value = title; const other = value[title];"
]) {
  test("keeps an unsupported region intact: " + body, () => {
    const source = component(body, "value");
    const result = optimizeSource(source);
    assert.equal(result.source, source);
    assert.deepEqual(result.changes, []);
    assert.ok(result.diagnostics.length > 0);
  });
}
