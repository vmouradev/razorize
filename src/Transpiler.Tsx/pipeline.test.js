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

function run(command, script, input) {
  const result = spawnSync(command, [script], { input, encoding: "utf8", timeout: 15000 });
  assert.ifError(result.error);
  return result;
}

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
