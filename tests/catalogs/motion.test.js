import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { bundleOptions } from "./proofs/prepare.js";

const { chromium } = createRequire(new URL("../../src/Transpiler.Tsx/package.json", import.meta.url))("playwright");
const spring = { stiffness: 150, damping: 15, mass: 0.1 };
const magnet = {
  values: { x: { initial: 0 }, y: { initial: 0 }, sx: { initial: 0, source: "x", options: spring }, sy: { initial: 0, source: "y", options: spring } },
  style: { x: "sx", y: "sy" },
  pointer: {
    pointermove: [["x", ["*", ["-", ["-", "clientX", "left"], ["/", "width", 2]], 0.4]], ["y", ["*", ["-", ["-", "clientY", "top"], ["/", "height", 2]], 0.4]]],
    pointerleave: [["x", 0], ["y", 0]]
  }
};
const still = { values: {}, style: {} };
const base = { elastic: 0.35, momentum: true };
const hold = (point, count = 8) => Array(count).fill(point);
const flick = [[10, 2], [30, 6], [60, 10], [100, 14]];
const cases = {
  magnet: { config: magnet, isHover: true, path: [[5, 5], [20, 8], ...hold([50, -20]), [12, 4], [300, 200]] },
  reentry: { config: magnet, isHover: true, path: [...hold([50, 10]), ...hold([300, 200], 3), ...hold([-40, -10]), [300, 200]] },
  overdamped: { config: { ...magnet, values: { ...magnet.values, sx: { initial: 0, source: "x", options: { stiffness: 80, damping: 60, mass: 1 } } } },
    isHover: true, path: [...hold([50, 5], 30), [300, 200]] },
  underdamped: { config: { ...magnet, values: { ...magnet.values, sx: { initial: 0, source: "x", options: { stiffness: 200, damping: 10, mass: 1 } } } },
    isHover: true, path: [...hold([50, 5], 30), [300, 200]] },
  critical: { config: { ...magnet, values: { ...magnet.values, sx: { initial: 0, source: "x", options: { stiffness: 100, damping: 20, mass: 1 } } } },
    isHover: true, path: [...hold([50, 5], 30), [300, 200]] },
  free: { config: { ...still, drag: base }, props: {}, path: flick },
  axis: { config: { ...still, drag: { ...base, axis: "x", constraints: { left: -40, right: 120 } } }, props: { drag: "x", dragConstraints: { left: -40, right: 120 } }, path: flick },
  axisY: { config: { ...still, drag: { ...base, axis: "y", constraints: { top: -30, bottom: 90 } } }, props: { drag: "y", dragConstraints: { top: -30, bottom: 90 } }, path: [[2, 10], [6, 30], [10, 60], [14, 100]] },
  elastic: { config: { ...still, drag: { ...base, elastic: 0.2, momentum: false, constraints: { left: 0, right: 40, top: 0, bottom: 0 } } },
    props: { dragElastic: 0.2, dragMomentum: false, dragConstraints: { left: 0, right: 40, top: 0, bottom: 0 } }, path: [[50, 50], [150, 90]] },
  rigid: { config: { ...still, drag: { ...base, elastic: 0, constraints: { left: 0, right: 40, top: 0, bottom: 20 } } },
    props: { dragElastic: 0, dragConstraints: { left: 0, right: 40, top: 0, bottom: 20 } }, path: flick },
  snap: { config: { ...still, drag: { ...base, snap: true, transition: { bounceStiffness: 500, bounceDamping: 15 } } },
    props: { dragSnapToOrigin: true, dragTransition: { bounceStiffness: 500, bounceDamping: 15 } }, path: flick },
  held: { config: { ...still, drag: base }, props: {}, path: [...flick, ...Array(20).fill([100, 14])] },
  container: { config: { ...still, drag: base }, hasContainer: true, props: {}, path: [[60, 30], [160, 80], [260, 130]] },
  caught: { config: { ...still, drag: { ...base, snap: true } }, props: { dragSnapToOrigin: true }, path: [...flick, "up", ...hold([104, 14]), "down", ...hold([90, 20], 3), [60, 0]] },
  clicked: { config: { ...still, drag: { ...base, snap: true } }, props: { dragSnapToOrigin: true }, path: [...flick, "up", ...hold([104, 14], 4), "down", "up"] },
  cancelled: { config: { ...still, drag: base }, props: {}, path: [...flick, "cancel", [200, 90], [240, 90]] },
  resized: { config: { ...still, drag: { ...base, momentum: false } }, hasContainer: true, props: { dragMomentum: false }, path: [[60, 30], [100, 60], "up", "resize"] },
  offset: { config: { values: { start: { initial: 12 } }, style: { x: "start" }, drag: { ...base, axis: "x", elastic: { left: 0, right: 0.5 }, constraints: { left: 0, right: 60 } } },
    props: { drag: "x", style: { x: 12 }, dragElastic: { left: 0, right: 0.5 }, dragConstraints: { left: 0, right: 60 } }, path: [[30, 0], [150, 0], [-90, 0], [90, 0]] },
  touch: { config: { ...still, drag: base }, isTouch: true, props: { style: { touchAction: "none" } }, path: flick },
  small: { config: { ...still, drag: base }, props: {}, path: [[1, 1], [2, 0]] }
};

const css = `body{margin:0} #area{position:absolute;left:100px;top:100px;width:300px;height:200px;background:#ddd}
  .item{position:absolute;left:60px;top:50px;width:120px;height:60px;background:#46f;touch-action:none}`;
const reference = `import { createRoot } from "react-dom/client"; import { flushSync } from "react-dom"; import { createElement as h, useRef } from "react";
  import { motion, useMotionValue, useSpring } from "motion/react";
  function Magnet({ options }) {
    const x = useMotionValue(0), y = useMotionValue(0);
    const sx = useSpring(x, options.sx), sy = useSpring(y, options.sy);
    return h(motion.div, { className: "item", style: { x: sx, y: sy }, onPointerLeave() { x.set(0); y.set(0); }, onPointerMove(event) {
      const rect = event.currentTarget.getBoundingClientRect();
      x.set((event.clientX - rect.left - rect.width / 2) * 0.4); y.set((event.clientY - rect.top - rect.height / 2) * 0.4);
    } });
  }
  function Drag({ props, hasContainer }) {
    const area = useRef(null);
    return h("div", { id: "area", ref: area }, h(motion.div, { drag: true, className: "item", ...props, ...(hasContainer ? { dragConstraints: area } : {}) }));
  }
  window.mount = item => flushSync(() => createRoot(document.querySelector("main")).render(item.isHover
    ? h("div", { id: "area" }, h(Magnet, { options: { sx: item.config.values.sx.options, sy: item.config.values.sy.options } })) : h(Drag, item)));`;
const candidate = `import { attach } from "../../src/Transpiler.Tsx/motion.js"; window.mount = item => {
  document.querySelector("main").innerHTML = '<div id="area"><div class="item"></div></div>';
  window.handle = attach(document.querySelector(".item"), JSON.stringify(item.config), item.hasContainer ? document.querySelector("#area") : null); };`;

async function bundle(contents) {
  const { outputFiles } = await build({ ...bundleOptions, format: "iife", write: false, stdin: { contents, resolveDir: import.meta.dirname, loader: "jsx" } });
  return outputFiles[0].text;
}

async function trajectory(browser, script, item) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, hasTouch: Boolean(item.isTouch) });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const callbacks = new Map();
    let [now, count] = [5000, 0];
    performance.now = () => now;
    window.requestAnimationFrame = callback => callbacks.set(++count, callback) && count;
    window.cancelAnimationFrame = id => callbacks.delete(id);
    window.sample = frames => Array.from({ length: frames }, () => {
      now += 16;
      const current = [...callbacks.values()];
      callbacks.clear();
      for (const callback of current) callback(now);
      const { left, top } = document.querySelector(".item").getBoundingClientRect();
      return [left, top];
    });
  });
  await page.goto("about:blank");
  await page.setContent(`<style>${css}</style><main></main>`);
  await page.addScriptTag({ content: script });
  await page.evaluate(value => window.mount(value), item);
  await page.evaluate(() => window.sample(10));
  const frames = [];
  const sample = async (count = 1) => {
    if (item.isTouch && count === 1) await page.waitForTimeout(50);
    frames.push(...await page.evaluate(value => window.sample(value), count));
  };
  const [x, y] = [220, 180];
  const session = item.isTouch && await context.newCDPSession(page);
  const touch = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const actions = {
    move: (left, top) => item.isTouch ? touch("touchMove", { x: left, y: top }) : page.mouse.move(left, top),
    down: () => item.isTouch ? touch("touchStart", { x, y }) : page.mouse.down(),
    up: () => item.isTouch ? touch("touchEnd") : page.mouse.up(),
    cancel: () => page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true }))),
    resize: () => page.evaluate(() => {
      document.querySelector("#area").style.width = "240px";
      window.dispatchEvent(new Event("resize"));
    })
  };
  if (!item.isTouch) await actions.move(x, y);
  if (!item.isHover) await actions.down();
  await sample();
  for (const step of item.path) {
    await (typeof step === "string" ? actions[step]() : actions.move(x + step[0], y + step[1]));
    await sample();
  }
  if (!item.isHover) await actions.up();
  await sample(130);
  await context.close();
  return frames;
}

test("springs, magnetic return and drag follow Motion frame by frame", async t => {
  const [original, converted, browser] = await Promise.all([bundle(reference), bundle(candidate), chromium.launch()]);
  t.after(() => browser.close());
  const report = {};
  const queue = Object.entries(cases);
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, item] = next;
      const [expected, actual] = [await trajectory(browser, original, item), await trajectory(browser, converted, item)];
      const errors = expected.map((point, i) => Math.max(...point.map((value, axis) => Math.abs(value - actual[i][axis]))));
      const worst = errors.indexOf(Math.max(...errors));
      report[name] = { error: errors[worst], frame: worst, expected: expected[worst], actual: actual[worst],
        travel: Math.max(...expected.map(([left, top]) => Math.hypot(left - expected[0][0], top - expected[0][1]))) };
    }
  }));
  if (process.env.REPORT) console.log(report);
  for (const [name, { error, travel }] of Object.entries(report)) {
    assert.ok(error <= 0.5, `${name}: ${JSON.stringify(report[name])}`);
    assert.equal(travel > 5, name !== "small", name);
  }
});

test("fifty mounts leave no listener, observer or frame behind", async t => {
  const [script, browser] = await Promise.all([bundle(candidate), chromium.launch()]);
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<style>${css}</style><main></main>`);
  await page.evaluate(() => {
    window.active = { listeners: 0, observers: 0, frames: new Set() };
    for (const [method, change] of [["addEventListener", 1], ["removeEventListener", -1]]) {
      const original = EventTarget.prototype[method];
      EventTarget.prototype[method] = function (...values) {
        window.active.listeners += change;
        return original.apply(this, values);
      };
    }
    window.ResizeObserver = class extends ResizeObserver {
      constructor(callback) { super(callback); window.active.observers++; }
      disconnect() { super.disconnect(); window.active.observers--; }
    };
    const request = window.requestAnimationFrame;
    window.requestAnimationFrame = callback => {
      const id = request(time => { window.active.frames.delete(id); callback(time); });
      window.active.frames.add(id);
      return id;
    };
  });
  await page.addScriptTag({ content: script });
  const result = await page.evaluate(async items => {
    const peaks = [];
    const before = window.active.listeners;
    for (let i = 0; i < 50; i++) for (const item of items) {
      window.mount(item);
      const target = document.querySelector(".item");
      const send = (type, clientX) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX, clientY: 180 }));
      send("pointerdown", 200);
      send("pointermove", 240);
      if (i % 3) await new Promise(resolve => setTimeout(resolve, 2));
      if (i % 2) send("pointerup", 260);
      peaks.push(window.active.listeners);
      window.handle.dispose();
      window.handle.dispose();
    }
    await new Promise(resolve => setTimeout(resolve, 60));
    const { listeners, observers, frames } = window.active;
    return { listeners: listeners - before, observers, frames: frames.size, peak: Math.max(...peaks) };
  }, [cases.magnet, cases.container, cases.snap]);
  assert.ok(result.peak > 0);
  assert.deepEqual({ ...result, peak: 0 }, { listeners: 0, observers: 0, frames: 0, peak: 0 });
});

test("animate honors prefers-reduced-motion when reducible and runs otherwise", async t => {
  const script = await bundle(`import { animate } from "../../src/Transpiler.Tsx/motion.js"; window.runAnimate = animate;`);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [reducedMotion, isMotionReducible, expectedCount] of [
    ["reduce", true, 0],
    ["reduce", false, 1],
    ["no-preference", true, 1]
  ]) {
    const context = await browser.newContext({ reducedMotion });
    const page = await context.newPage();
    await page.setContent(`<div class="item"></div>`);
    await page.addScriptTag({ content: script });
    const count = await page.evaluate(reducible => {
      const target = document.querySelector(".item");
      window.runAnimate(target, JSON.stringify([{ opacity: 0 }, { opacity: 1 }]), JSON.stringify({ duration: 400, iterations: null }), reducible);
      return target.getAnimations().length;
    }, isMotionReducible);
    assert.equal(count, expectedCount, `${reducedMotion} reducible=${isMotionReducible}`);
    await context.close();
  }
});
