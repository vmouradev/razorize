import assert from "node:assert/strict";
import test from "node:test";
import { createRegistry, readers } from "./reader-registry.js";

test("reader selection rejects ambiguous evidence regardless of declaration order", () => {
  const base = { name: "example", version: "1.0.0", priority: 1, schema: 1, capabilities: ["components"],
    evidence: [".component"], dependencies: [] };
  const another = { ...base, name: "another" };
  assert.throws(() => createRegistry([base, another]), /ambiguous-reader/);
  assert.throws(() => createRegistry([{ ...base, schema: 2 }]), /incompatible-reader-schema/);
  assert.throws(() => createRegistry([base, base]), /invalid-reader/);
  for (const specs of [[base, another], [another, base]]) {
    const registry = createRegistry(specs.map(r => r === base ? r : { ...r, priority: 2 }));
    assert.equal(registry.select("Card.COMPONENT").name, "another");
    assert.equal(registry.select("Card.component.txt"), undefined);
  }
});

test("the manifest identifies only active readers and their schema", () => {
  const report = readers.manifest([{ reader: "css" }, { reader: "svelte" }, { reader: "svelte" }]);
  assert.equal(report.length, 1);
  assert.deepEqual(report[0].dependencies, ["svelte", "typescript"]);
  assert.equal(report[0].schema, 1);
  assert.equal(readers.select("Button.svelte").name, "svelte");
  assert.equal(readers.select("Button.svelte.js"), undefined);
});
