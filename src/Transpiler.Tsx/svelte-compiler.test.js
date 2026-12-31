import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { readSvelteComponent } from "./svelte-reader.js";

const { compile } = createRequire(import.meta.url)("svelte/compiler");

test("an undeclared group binding produces a positioned compiler diagnostic", () => {
  assert.throws(() => compile('<input bind:group={missing.value} />', { filename: "Group.svelte" }), error =>
    error.code === "bind_invalid_value" && error.start.line === 1 && Number.isInteger(error.start.column));
});

test("out of range CSS escapes do not crash a Svelte reference compilation", () => {
  const source = String.raw`<p class="a&#xfffd;">Text</p><style>.a\ffffff { color: green; }</style>`;
  const result = compile(source, { filename: "Escapes.svelte", generate: "client" });
  assert.ok(result.js.code.length);
  assert.match(result.css.code, /color:\s*green/);
  assert.equal(readSvelteComponent(source, "Escapes.svelte").document.components.length, 1);
});
