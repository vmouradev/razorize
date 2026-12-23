import assert from "node:assert/strict";
import test from "node:test";
import { createRegistry, readers } from "./reader-registry.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inventory } from "./inventory.js";

test("the inspected package cannot install or override readers", t => {
  const root = mkdtempSync(join(tmpdir(), "reader-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), JSON.stringify({
    main: "Badge.svelte", readers: [{ name: "svelte", module: "./override.js" }]
  }));
  writeFileSync(join(root, "override.js"), "throw new Error('unexpected execution')");
  writeFileSync(join(root, "Badge.svelte"), "<b>Badge</b>");
  const report = inventory(root);
  assert.deepEqual(report.modules.map(m => m.reader), ["svelte"]);
  assert.deepEqual(report.exports, ["default"]);
});

test("Angular components are read by suffix and other files with that name stay TypeScript", t => {
  const root = mkdtempSync(join(tmpdir(), "reader-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), '{"main":"index.ts"}');
  writeFileSync(join(root, "index.ts"), 'export { Tag } from "./tag.component";\nexport { size } from "./size.component";');
  writeFileSync(join(root, "tag.component.ts"), 'import { Component } from "@angular/core";\n@Component({ selector: "ui-tag", template: "<b>Tag</b>" })\nexport class Tag {}');
  writeFileSync(join(root, "size.component.ts"), 'export const size = "sm";');
  const report = inventory(root);
  assert.deepEqual(Object.fromEntries(report.modules.map(m => [m.id, m.reader])),
    { "index.ts": "ts", "size.component.ts": "ts", "tag.component.ts": "angular" });
  assert.deepEqual(report.exports, ["Tag", "size"]);
  assert.equal(readers.select("Tag.COMPONENT.ts").name, "angular");
  assert.equal(readers.select("component.ts"), undefined);
  assert.equal(readers.select("tag.component.spec.ts"), undefined);
});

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
