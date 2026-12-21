import test from "node:test";
import assert from "node:assert/strict";
import { readExpression } from "./reader.js";

const button = expression => `export function Button({ ativo, rotulo }: { ativo: boolean; rotulo: string }) {
  return <button>{${expression}}</button>;
}`;

test("preserves names, literal text and nested conditions", () => {
  const result = readExpression(button('((ativo) ? rotulo : (false ? rotulo : "Ação"))'));
  const label = { kind: "reference", name: "rotulo" };
  assert.deepEqual(result, {
    schemaVersion: 1,
    parameters: { ativo: "boolean", rotulo: "string" },
    resultType: "string",
    expression: {
      kind: "conditional",
      condition: { kind: "reference", name: "ativo" },
      whenTrue: label,
      whenFalse: {
        kind: "conditional",
        condition: { kind: "literal", value: false },
        whenTrue: label,
        whenFalse: { kind: "literal", value: "Ação" }
      }
    }
  });
});

test("accepts multiline JSX and boolean results", () => {
  const result = readExpression(button("\n    ativo ? true : false\n  ").replace("export", "export default"));
  assert.equal(result.resultType, "boolean");
  assert.equal(result.expression.whenTrue.value, true);
});

test("keeps valid names that overlap object properties", () => {
  const result = readExpression(button("rotulo").replaceAll("rotulo", "__proto__"));
  assert.equal(result.parameters.__proto__, "string");
});

for (const [description, source, code] of [
  ["call in inactive branch", button('false ? run() : rotulo'), "unsupported-expression"],
  ["member access", button("rotulo[ativo]"), "unsupported-expression"],
  ["free name", button("Rotulo"), "unknown-reference"],
  ["non-boolean condition", button('rotulo ? "a" : "b"'), "type"],
  ["different branch types", button("ativo ? rotulo : false"), "type"],
  ["optional property", button("rotulo").replace("ativo:", "ativo?:"), "parameter"],
  ["default value", button("rotulo").replace("ativo,", "ativo = true,"), "parameter"],
  ["extra child", button("rotulo").replace("{rotulo}", "{rotulo}{ativo}"), "content"],
  ["text outside expression", button("rotulo").replace("{rotulo}", " {rotulo}"), "content"],
  ["attribute", button("rotulo").replace("<button>", "<button hidden>"), "element"],
  ["duplicate binding", button("rotulo").replace("ativo,", "rotulo,"), "parameter"],
  ["invalid syntax", button("rotulo +"), "syntax"],
  ["multiple functions", button("ativo") + button("rotulo"), "component"],
  ["missing export", button("ativo").replace("export ", ""), "component"],
  ["unbound prop", button("rotulo").replace("ativo, ", ""), "parameter"],
  ["numeric literal", button("1"), "unsupported-expression"]
]) {
  test("rejects " + description, () => {
    assert.throws(() => readExpression(source), error =>
      error.code === code && error.line >= 1 && error.column >= 1);
  });
}

test("reports the start of an unknown identifier in one-based coordinates", () => {
  assert.throws(() => readExpression(button("missing")), { code: "unknown-reference", line: 2, column: 19 });
});

test("matches the depth limit of the JSON reader", () => {
  const nested = n => button("ativo ? rotulo : ".repeat(n) + "rotulo");
  assert.equal(readExpression(nested(31)).resultType, "string");
  assert.throws(() => readExpression(nested(32)), { code: "depth" });
});
