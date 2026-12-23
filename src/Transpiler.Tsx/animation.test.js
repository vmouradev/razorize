import assert from "node:assert/strict";
import test from "node:test";
import { readHtmlComponents } from "./html-reader.js";
import { readReactComponents } from "./react-reader.js";
import { readVueComponent } from "./vue-reader.js";

const reduce = '!matchMedia("(prefers-reduced-motion: reduce)").matches';
const react = (body, hook = "const icon = useRef<HTMLElement>(null);", markup = "<i ref={icon}/>") => readReactComponents(
  `import { useRef, useState } from "react"; const frames = [{ opacity: 0 }, { opacity: 1, offset: 1 }]; const speed = 200;
  export function A({ onSave }: { onSave?: () => void }) { const [open, setOpen] = useState(false); ${hook}
    return <button aria-expanded={open} onClick={() => { ${body} }}>${markup}</button>; }`).components[0];
const vue = (body, markup = '<i ref="icon"/>') => readVueComponent(`<script setup lang="ts">
  import { ref, useTemplateRef } from "vue"; const open = ref(false); const icon = ref<HTMLElement | null>(null);
  const frames = [{ opacity: 0 }, { opacity: 1, offset: 1 }]; const speed = 200;
  const emit = defineEmits<{ save: [] }>(); function run() { ${body} }</script>
  <template><button :aria-expanded="open" @click="run">${markup}</button></template>`, "A.vue").document.components[0];
const html = body => readHtmlComponents([{ id: "ui.html", text: '<template id="a"><button aria-expanded="false"><i></i></button></template>' }],
  [{ id: "ui.js", page: null, imports: new Map([["./ui.html", "ui.html"]]), text: `import html from "./ui.html";
    const page = new DOMParser().parseFromString(html, "text/html");
    const button = page.getElementById("a").content.firstElementChild.cloneNode(true); const icon = button.querySelector("i");
    const frames = [{ opacity: 0 }, { opacity: 1, offset: 1 }]; const speed = 200;
    button.addEventListener("click", () => { ${body} }); document.body.append(button);` }])[0].document.components[0];

const codes = component => component.diagnostics.map(item => item.code);
const eventOf = component => component.content[0].events[0];
function plain({ animations, ...event }, component) {
  const [target] = component.content[0].children;
  return { ...event, span: null, animations: animations.map(({ span, targetElementId, ...item }) => {
    assert.equal(targetElementId, target.id);
    return item;
  }) };
}

test("the three technologies read the same keyframes, timing and state change", () => {
  const timing = "{ duration: speed, delay: -20, easing: 'cubic-bezier(.2, 0, 0, 1.2)', iterations: Infinity, direction: 'alternate', fill: 'both' }";
  const results = [
    react(`icon.current?.animate(frames, ${timing}); setOpen(!open);`),
    vue(`icon.value?.animate(frames, ${timing}); open.value = !open.value;`),
    html(`icon.animate(frames, ${timing}); button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));`)
  ];
  for (const component of results) {
    assert.deepEqual(codes(component), []);
    const { animations, toggle, handlerParameter } = plain(eventOf(component), component);
    assert.ok(toggle);
    assert.equal(handlerParameter, "");
    assert.deepEqual(animations, [{
      keyframes: [{ opacity: 0 }, { opacity: 1, offset: 1 }], isMotionReducible: false,
      timing: { duration: 200, delay: -20, easing: "cubic-bezier(.2, 0, 0, 1.2)", iterations: null, direction: "alternate", fill: "both" }
    }]);
  }
});

test("the motion preference check and an animation without state are kept", () => {
  const call = target => `if (${reduce}) { ${target}.animate({ rotate: ["0deg", "90deg"] }, 300); }`;
  for (const component of [react(call("icon.current!")), vue(call("icon.value!")), html(call("icon"))]) {
    assert.deepEqual(codes(component), []);
    assert.deepEqual(plain(eventOf(component), component).animations,
      [{ keyframes: { rotate: ["0deg", "90deg"] }, timing: { duration: 300 }, isMotionReducible: true }]);
  }
  const saved = react("icon.current?.animate(frames, 100); onSave?.();");
  assert.deepEqual([codes(saved), eventOf(saved).handlerParameter], [[], "onSave"]);
  const emitted = vue("icon.value?.animate(frames, 100); emit('save');");
  assert.deepEqual([codes(emitted), eventOf(emitted).handlerParameter], [[], "onSave"]);
});

test("a curve or value that cannot be represented is reported", () => {
  const cases = {
    "frames, { duration: 100, easing: x => x * x }": "unsupported-easing",
    "frames, { duration: 100, easing: 'spring(1 80 10)' }": "unsupported-easing",
    "[{ opacity: 0, easing: 'bounce' }], 100": "unsupported-easing",
    "frames, { duration: Math.random() }": "unsupported-animation",
    "frames, { duration: 100, composite: 'add' }": "unsupported-animation",
    "frames, { duration: 100, fill: 'later' }": "unsupported-animation",
    "[{ background: 'url(a.png)' }], 100": "unsupported-animation",
    "frames": "unsupported-animation"
  };
  for (const [args, code] of Object.entries(cases)) {
    for (const component of [react(`icon.current?.animate(${args});`), vue(`icon.value?.animate(${args});`), html(`icon.animate(${args});`)]) {
      assert.ok(JSON.stringify(component).includes(`"code":"${code}"`), `${args}: ${JSON.stringify(codes(component))}`);
    }
  }
});

test("control of a running animation and unsafe targets are refused", () => {
  const isBlocked = component => /"diagnostic":|"diagnostics":\[\{/.test(JSON.stringify(component));
  assert.ok(isBlocked(react("const motion = icon.current?.animate(frames, 100); motion?.pause();")));
  assert.ok(isBlocked(react("icon.current?.animate(frames, 100).cancel();")));
  assert.ok(isBlocked(react("icon.current?.animate(frames, 100);", undefined, "{open ? <i ref={icon}/> : <b ref={icon}/>}")));
  assert.ok(isBlocked(vue("icon.value?.animate(frames, 100);", '<i v-for="x in [1]" ref="icon"/>')));
  assert.ok(isBlocked(vue("icon.value?.animate(frames, 100);", "<i/>")));
  assert.ok(isBlocked(vue("open.value = !open.value;", "<i :title=\"speed\"/>")));
  assert.ok(isBlocked(html("icon.animate(frames, 100).cancel();")));
  assert.ok(isBlocked(html(`if (${reduce}) button.hidden = !button.hidden;`)));
  assert.ok(isBlocked(html('if (button.getAttribute("aria-expanded") === "true") icon.animate(frames, 100); button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));')));
  assert.ok(isBlocked(react("frames.push({ opacity: 0 }); icon.current?.animate(frames, 100);")));
});
