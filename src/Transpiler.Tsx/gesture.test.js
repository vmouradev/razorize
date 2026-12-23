import assert from "node:assert/strict";
import test from "node:test";
import { readReactComponents } from "./react-reader.js";
import { readVueComponent } from "./vue-reader.js";

const react = (markup, setup = "", type = "") => readReactComponents(`import { useRef } from "react";
  import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
  const spring = { stiffness: 150, damping: 15, mass: 0.1 }; const strength = 0.4;
  export function A({ label, onDrop }: { label: string; onDrop?: () => void }) {
    const area = useRef<HTMLDivElement>(null);
    const x = useMotionValue(0); const sx = useSpring(x, spring); ${setup}
    return <div ref={area}>${markup}</div>; }`).components[0];
const vue = (markup, setup = "") => readVueComponent(`<script setup lang="ts">
  import { ref } from "vue"; import { motion, useMotionValue, useSpring } from "motion-v";
  const spring = { stiffness: 150, damping: 15, mass: 0.1 }; const strength = 0.4;
  defineProps<{ label: string }>(); const emit = defineEmits<{ drop: [] }>();
  const area = ref<HTMLElement | null>(null); const x = useMotionValue(0); const sx = useSpring(x, spring); ${setup}
  </script><template><div ref="area">${markup}</div></template>`, "A.vue").document.components[0];

const codes = component => [...JSON.stringify(component).matchAll(/"code":"([^"]+)"/g)].map(([, code]) => code);
const itemOf = component => component.content[0].children[0];
const move = `const rect = event.currentTarget.getBoundingClientRect();
  x.set((event.clientX - rect.left - rect.width / 2) * strength);`;
const styleOf = element => element.attributes.find(item => item.name === "style")?.value.value;

test("the magnetic pointer is read with the same spring and calculation", () => {
  const results = [
    react("<motion.button className='m' style={{ x: sx, color: 'red', padding: 4 }} onPointerMove={move} onPointerLeave={() => x.set(0)}>{label}</motion.button>",
      `const move = (event: React.PointerEvent<HTMLElement>) => { ${move} };`),
    vue(`<motion.button class="m" :style="{ x: sx, color: 'red', padding: 4 }" @pointermove="move" @pointerleave="x.set(0)">{{ label }}</motion.button>`,
      `function move(event: PointerEvent) { ${move.replace("event.currentTarget", "(event.currentTarget as HTMLElement)")} }`)
  ];
  for (const component of results) {
    assert.deepEqual(codes(component), []);
    const element = itemOf(component);
    assert.equal(element.tagName, "button");
    assert.equal(styleOf(element), "color: red; padding: 4px;");
    assert.deepEqual(element.gesture.configuration, {
      values: { sx: { initial: 0, source: "x", options: { stiffness: 150, damping: 15, mass: 0.1 } }, x: { initial: 0 } },
      style: { x: "sx" },
      pointer: { pointermove: [["x", ["*", ["-", ["-", "clientX", "left"], ["/", "width", 2]], 0.4]]], pointerleave: [["x", 0]] }
    });
  }
  const own = react(`<motion.button ref={button} style={{ x: sx }} onMouseMove={event => { const { clientX } = event;
    if (!button.current) return; const { left, width } = button.current.getBoundingClientRect();
    x.set(Math.max(-10, clientX - left - width)); }}/>`, "const button = useRef<HTMLButtonElement>(null);");
  assert.deepEqual(codes(own), []);
  assert.deepEqual(itemOf(own).gesture.configuration.pointer.mousemove, [["x", ["max", ["-", 0, 10], ["-", ["-", "clientX", "left"], "width"]]]]);
});

test("drag keeps its limits, elasticity, release and semantic events", () => {
  const results = [
    react(`<motion.div drag="x" dragConstraints={{ left: -20, right: 80 }} dragElastic={0.2} dragSnapToOrigin
      dragTransition={{ bounceStiffness: 500, bounceDamping: 15 }} style={{ x: 12 }} onDragEnd={() => onDrop?.()}/>`),
    vue(`<motion.div drag="x" :drag-constraints="{ left: -20, right: 80 }" :drag-elastic="0.2" drag-snap-to-origin
      :dragTransition="{ bounceStiffness: 500, bounceDamping: 15 }" :style="{ x: 12 }" @drag-end="emit('drop')"/>`)
  ];
  for (const component of results) {
    assert.deepEqual(codes(component), []);
    const { gesture, ...element } = itemOf(component);
    const { isFrameTimed, ...drag } = gesture.configuration.drag;
    assert.equal(isFrameTimed, component === results[1] || undefined);
    assert.deepEqual({ ...gesture.configuration, drag }, {
      values: { "=x": { initial: 12 } }, style: { x: "=x" },
      drag: { elastic: 0.2, momentum: true, axis: "x", constraints: { left: -20, right: 80 }, snap: true,
        transition: { bounceStiffness: 500, bounceDamping: 15 } }
    });
    assert.deepEqual(gesture.events.map(({ name, handlerParameter }) => [name, handlerParameter]), [["end", "onDrop"]]);
    assert.match(styleOf(element), /touch-action: pan-y; transform: translateX\(12px\);$/);
  }
  for (const component of [react("<motion.div drag dragConstraints={area}/>"), vue('<motion.div drag :drag-constraints="area"/>')]) {
    assert.deepEqual(codes(component), []);
    assert.equal(itemOf(component).gesture.containerElementId, component.content[0].id);
  }
});

test("what has no exact equivalent is reported", () => {
  const cases = [
    ["unsupported-spring", "const s = useSpring(x, { duration: 400, bounce: 0.2 });", "style={{ x: s }}"],
    ["unsupported-spring", "const s = useSpring(x, { stiffness: 0 });", "style={{ x: s }}"],
    ["unsupported-gesture", "const s = useTransform(x, [0, 1], [0, 2]);", "style={{ x: s }}"],
    ["unsupported-gesture", "", "animate={{ x: 10 }}"], ["unsupported-gesture", "", "whileHover={{ scale: 2 }}"],
    ["unsupported-gesture", "", "drag onDrag={() => onDrop?.()}"], ["unsupported-gesture", "", "drag dragDirectionLock"],
    ["unsupported-gesture", "", "drag style={{ x: sx }}"], ["unsupported-gesture", "", "drag onDragEnd={(_, info) => onDrop?.()}"],
    ["unsupported-gesture", "", "style={{ color: label }}"], ["unsupported-gesture", "", "style={{ width: sx }}"],
    ["unsupported-gesture", "", "style={{ x: sx }} onPointerMove={() => sx.set(1)}"],
    ["unsupported-gesture", "", "style={{ x: sx }} onPointerMove={event => { if (event.clientX > 3) x.set(1); }}"],
    ["unsupported-gesture", "", "style={{ x: sx }} onPointerMove={() => x.set(area.current!.getBoundingClientRect().left)}"],
    ["unsupported-gesture", "", "style={{ background: 'url(a.png)', x: sx }}"]
  ];
  for (const [code, setup, props] of cases) {
    const component = react(`<motion.div ${props}/>`, setup);
    assert.ok(codes(component).includes(code), `${setup}${props}: ${codes(component)}`);
  }
  for (const markup of [
    "{label === 'a' ? <motion.div drag/> : null}", "<motion.div style={{ x: sx }}/><motion.div style={{ x: sx }}/>",
    "<motion.div {...{ drag: true }}/>"
  ]) assert.ok(codes(react(markup)).length, markup);
  for (const markup of ['<motion.div v-if="label === \'a\'" drag/>', '<motion.div :animate="{ x: 1 }"/>', '<motion.div drag @drag="emit(\'drop\')"/>',
    '<motion.div drag @drag-end="x.set(0)"/>', '<motion.div :style="{ x: sx }" @pointermove="event => sx.set(event.clientX)"/>']) {
    assert.ok(codes(vue(markup)).length, markup);
  }
});

test("a motion element without movement becomes a plain element", () => {
  for (const component of [react("<motion.p className='t'>{label}</motion.p>"), vue('<motion.p class="t">{{ label }}</motion.p>')]) {
    assert.deepEqual([codes(component), itemOf(component).tagName, itemOf(component).gesture], [[], "p", undefined]);
  }
});
