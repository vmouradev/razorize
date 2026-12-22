import assert from "node:assert/strict";
import test from "node:test";
import { readVueComponent, readVueStyles } from "./vue-reader.js";

const setup = (script, template, rest = "") => `<script setup lang="ts">\n${script}\n</script>\n<template>${template}</template>\n${rest}`;
const read = (source, options) => {
  const { document, targets } = readVueComponent(source, "ui/Box.vue", options);
  return { ...document.components[0], target: targets.get("default") };
};
const flag = 'import { ref } from "vue"; const on = ref(false);';

function codes(value) {
  const found = [];
  JSON.stringify(value, (key, item) => {
    if (item?.code && item.message) found.push(item.code);
    return item;
  });
  return [...new Set(found)];
}

const attributesOf = node => Object.fromEntries(node.attributes.map(item => [item.name, item.value.expression ?? item.value.value ?? item.value.kind]));

test("typed and runtime declarations give the same parameters and events", () => {
  const typed = read(setup(`type Size = "sm" | "lg";
    withDefaults(defineProps<{ title: string; size?: Size; open?: boolean; items: string[] }>(), { size: "sm" });
    defineEmits<{ (event: "update:open", value: boolean): void; (event: "row-close"): void }>();`, "<p />"));
  assert.deepEqual(codes(typed), []);
  assert.deepEqual(typed.parameters.map(item => [item.name, item.kind, item.isRequired, item.defaultValue.value ?? item.defaultValue.kind]), [
    ["title", "text", true, "absent"], ["size", "text", false, "sm"], ["open", "flag", false, false], ["items", "text-list", true, "absent"],
    ["onOpenChanged", "flag-event", false, "absent"], ["onRowClose", "event", false, "absent"]
  ]);
  const runtime = read(setup('defineProps({ title: { type: String, required: true }, open: Boolean, "aria-note": { type: String, default: "x" } }); defineEmits(["close"]);', "<p />"));
  assert.deepEqual(codes(runtime), []);
  assert.deepEqual(runtime.parameters.map(item => [item.name, item.kind, item.isRequired]),
    [["title", "text", true], ["open", "flag", false], ["ariaNote", "text", false], ["onClose", "event", false]]);
});

test("bindings, classes, text and slots become common operations", () => {
  const { content, ...component } = read(setup('defineProps<{ name: string; big: boolean }>();',
    `<label class="a" :class="{ b: big }" :title="name" :hidden="!big">Olá {{ name }} <slot>vazio</slot></label>`));
  assert.deepEqual(codes(component), []);
  const [label] = content;
  const big = { kind: "reference", name: "big" };
  assert.deepEqual(attributesOf(label), {
    title: { kind: "reference", name: "name" },
    hidden: { kind: "conditional", condition: big, whenTrue: { kind: "literal", value: false }, whenFalse: { kind: "literal", value: true } },
    class: { kind: "conditional", condition: big, whenTrue: { kind: "literal", value: "a b" }, whenFalse: { kind: "literal", value: "a" } }
  });
  assert.deepEqual(label.children.map(item => item.kind), ["text", "expression", "text", "slot"]);
});

test("v-if removes, v-show hides and each branch keeps its own identity", () => {
  const { content } = read(setup(flag, '<div><p v-if="on">a</p><p v-else>b</p><p v-show="on">c</p></div>'));
  assert.deepEqual(codes(content), []);
  const [yes, no, shown] = content[0].children;
  const on = { kind: "reference", name: "on" };
  assert.deepEqual([yes.kind, yes.condition, yes.whenFalse], ["conditional", on, []]);
  assert.deepEqual([no.kind, no.condition.condition, no.condition.whenTrue.value, no.whenFalse], ["conditional", on, false, []]);
  assert.equal(shown.kind, "element");
  assert.deepEqual([shown.attributes[0].name, shown.attributes[0].value.expression.whenFalse.value], ["style", "display: none;"]);
});

test("lists need the item as key", () => {
  const props = "defineProps<{ items: string[] }>();";
  const { content } = read(setup(props, '<ul><li v-for="item in items" :key="item">{{ item }}</li></ul>'));
  const [list] = content[0].children;
  assert.deepEqual([list.kind, list.items, list.item, list.content.length], ["keyed-list", "items", "item", 1]);
  assert.deepEqual(codes(read(setup(props, '<li v-for="item in items">{{ item }}</li>'))), ["missing-key"]);
  assert.deepEqual(codes(read(setup(props, '<li v-for="(item, index) in items" :key="index">{{ item }}</li>'))), ["unsupported-list"]);
});

test("handlers toggle the state and send its new value", () => {
  const handler = (script, code) => read(setup(`${flag}\n${script}`, `<button @click="${code}">x</button>`));
  const { content, parameters } = handler(`function go() { on.value = !on.value;
    document.dispatchEvent(new CustomEvent("panel-toggle", { detail: on.value })); }`, "go");
  assert.deepEqual([content[0].events[0].toggle, content[0].events[0].handlerParameter], ["on", "onPanelToggle"]);
  assert.deepEqual(parameters.map(item => [item.name, item.kind]), [["onPanelToggle", "flag-event"]]);
  assert.equal(handler("", "on = !on").content[0].events[0].toggle, "on");
  assert.equal(handler('const emit = defineEmits(["done"]);', "emit('done')").content[0].events[0].handlerParameter, "onDone");
  for (const [script, code, expected] of [
    ["", "on = on", "unsupported-state-change"], ["", "on = true", "opaque-handler"], ["", "save()", "opaque-handler"], ["", "$emit('x', $event)", "opaque-handler"],
    ["function go() { on.value = !on.value; document.dispatchEvent(new CustomEvent('x', { detail: !on.value })); }", "go", "opaque-handler"],
    ["async function go() { on.value = !on.value; }", "go", "opaque-handler"]
  ]) assert.deepEqual(codes(handler(script, code)), [expected], script + code);
});

test("unknown directives, effects and options are reported", () => {
  for (const [template, expected] of [
    ["<p v-focus />", "custom-directive"], ['<input v-model="on">', "unsupported-directive"], ['<p v-html="on" />', "unsupported-directive"],
    ['<a @click.prevent="on = !on" />', "unsupported-modifier"], ['<slot name="head" />', "unsupported-slot"],
    ["<Transition><p /></Transition>", "unsupported-element"], ["<Other />", "unknown-component"], ["<p>{{ on + 1 }}</p>", "opaque-expression"]
  ]) assert.deepEqual(codes(read(setup(flag, template))), [expected], template);
  for (const [script, expected] of [
    ['import { watch } from "vue"; watch(() => 1, () => {});', "unsupported-effect"], ['import { onMounted } from "vue"; onMounted(() => {});', "unsupported-effect"],
    ['import { ref } from "vue"; const total = ref(0);', "unsupported-state"], ["defineExpose({});", "unsupported-macro"],
    ["window.title = 1;", "unsupported-script"], ["defineProps<{ at: Date }>();", "unsupported-prop-type"]
  ]) assert.deepEqual(codes(read(setup(script, "<p />"))), [expected], script);
  assert.deepEqual(codes(read("<script>export default {}</script><template><p /></template>")), ["unsupported-script"]);
  const [{ span }] = read(setup("\n  window.title = 1;", "<p />")).diagnostics;
  assert.deepEqual([span.startLine, span.startColumn], [3, 3]);
  assert.throws(() => read("<template><p></template>"), { code: "syntax", line: 1 });
});

test("a scoped style that reaches the root of a child component is refused", () => {
  const child = read('<template><b class="k"><slot /></b></template>').target;
  const parent = css => codes(read(setup('import Child from "./Child.vue";', '<div class="own"><Child /></div>', `<style scoped>${css}</style>`),
    { resolveComponent: name => name === "Child" ? child : null }));
  for (const css of [".k { top: 0 }", "div b:hover { top: 0 }", "* { top: 0 }"]) assert.deepEqual(parent(css), ["scoped-child-root"], css);
  for (const css of [".own { top: 0 }", ".own :deep(.k) { top: 0 }", ".k .own { top: 0 }"]) assert.deepEqual(parent(css), [], css);
});

test("styles keep their scope, order and position", () => {
  const { sheets, diagnostics } = readVueStyles("<template><p /></template>\n<style>.a { top: 0 }</style>\n<style scoped>.b { top: 0 }</style>", "ui/Box.vue");
  assert.deepEqual(diagnostics, []);
  assert.match(sheets[0].css, /^\n\.a \{/);
  assert.match(sheets[1].css, /\.b\[data-v-[0-9a-f]{8}\]/);
  const marker = sheets[1].css.match(/data-v-[0-9a-f]{8}/)[0];
  const { content } = read("<template><p /></template><style scoped>.b { top: 0 }</style>");
  assert.equal(content[0].attributes[0].name, marker);
  for (const style of ['<style lang="scss">.a{}</style>', "<style module>.a{top:0}</style>", "<style>.a{top:v-bind(x)}</style>"]) {
    assert.deepEqual(codes(readVueStyles("<template><p /></template>" + style, "a.vue").diagnostics), ["unsupported-style"], style);
  }
});
