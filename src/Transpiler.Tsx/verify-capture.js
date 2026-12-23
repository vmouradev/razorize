import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { auditAccessibility, readSemantics } from "./accessibility.js";
import { crop } from "./metrics.js";

const region = "[data-verify]";
const origin = "https://reference.test";
const contentTypes = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", svg: "image/svg+xml",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", ico: "image/x-icon",
  json: "application/json", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf" };

function install({ item, component, instances }) {
  const native = { request: window.requestAnimationFrame.bind(window), now: performance.now.bind(performance) };
  const queue = new Map();
  let [count, offset, heldAt, isRequested] = [0, 0, null, false];
  const run = () => {
    const callbacks = [...queue.values()];
    queue.clear();
    for (const callback of callbacks) callback(performance.now());
  };
  const schedule = () => {
    if (isRequested || heldAt !== null || !queue.size) return;
    isRequested = true;
    native.request(() => {
      isRequested = false;
      if (heldAt === null) run();
      schedule();
    });
  };
  performance.now = () => heldAt ?? native.now() - offset;
  window.requestAnimationFrame = callback => {
    queue.set(++count, callback);
    schedule();
    return count;
  };
  window.cancelAnimationFrame = id => queue.delete(id);
  const clock = {
    frame: () => new Promise(resolve => native.request(resolve)),
    hold: () => { heldAt = performance.now(); },
    advance(time) {
      heldAt += time;
      run();
    },
    resume() {
      if (heldAt === null) return;
      offset = native.now() - heldAt;
      heldAt = null;
      schedule();
    }
  };
  const active = new Map();
  const track = (type, id, change) => active.set(type, new Set(change ? [...active.get(type) ?? [], id] : [...active.get(type) ?? []].filter(item => item !== id)));
  const ids = new WeakMap();
  const idOf = value => ids.get(value) ?? (ids.set(value, ++count), count);
  for (const target of [window, document]) {
    for (const [method, isAdded] of [["addEventListener", true], ["removeEventListener", false]]) {
      const original = target[method].bind(target);
      target[method] = (type, listener, options) => {
        const isCapture = typeof options === "object" ? Boolean(options?.capture) : Boolean(options);
        if (listener) track("listeners", `${type} ${isCapture} ${idOf(listener)}`, isAdded);
        return original(type, listener, options);
      };
    }
  }
  const Observer = window.ResizeObserver;
  window.ResizeObserver = class extends Observer {
    observe(...values) {
      track("observers", idOf(this), true);
      super.observe(...values);
    }
    disconnect() {
      track("observers", idOf(this), false);
      super.disconnect();
    }
  };
  let resolveReady;
  const isReady = new Promise(resolve => { resolveReady = resolve; });
  window.verify = {
    item, component, instances, isReady, events: [], clock,
    resources: () => queue.size + [...active.values()].reduce((sum, items) => sum + items.size, 0),
    ready: () => resolveReady(true),
    emit(instance, name, value) {
      this.events.push({ instance, name, value: typeof value === "boolean" ? value : null });
    },
    settle: async () => {},
    update() { throw new Error("The reference does not support parameter changes."); }
  };
}

function readStyles({ selector, prefix }) {
  const normalize = (name, value) => name === "animation-name" ? value.split(",").map(item => item.trim() === "none" ? "none" : "animation").join()
    : value.replaceAll(prefix, "").replace(/url\((?:"[^"]*"|[^)]*)\)/g, "url()");
  return Array.from(document.querySelectorAll(selector)).flatMap(element => [null, "::before", "::after"].flatMap(pseudo => {
    const style = getComputedStyle(element, pseudo);
    if (pseudo && ["none", "normal"].includes(style.content)) return [];
    return [[element.localName + (pseudo ?? ""), Object.fromEntries(Array.from(style).filter(name => !name.startsWith("--"))
      .map(name => [name, normalize(name, style.getPropertyValue(name))]))]];
  }));
}

function readMotion({ selector, count }) {
  const root = document.querySelector(selector);
  const animations = document.getAnimations().filter(item => root.contains(item.effect?.target));
  if (!animations.length) return { period: null, frames: [{ time: 0, opacity: [], position: [], matrix: [], values: [] }] };
  const period = Math.max(...animations.map(item => {
    const { delay, duration } = item.effect.getComputedTiming();
    return delay + Number(duration);
  }));
  const order = Array.from(root.querySelectorAll("*"));
  const targets = [...new Map(animations.map(({ effect: { target, pseudoElement } }) =>
    [order.indexOf(target) + (pseudoElement ?? ""), { target, pseudoElement }])).entries()].sort(([a], [b]) => parseInt(a) - parseInt(b));
  const skipped = new Set(["offset", "computedOffset", "easing", "composite", "opacity", "transform"]);
  const properties = targets.map(([, { target, pseudoElement }]) => [...new Set(animations.filter(item =>
    item.effect.target === target && item.effect.pseudoElement === pseudoElement).flatMap(item => item.effect.getKeyframes())
    .flatMap(Object.keys))].filter(name => !skipped.has(name)).sort());
  const frames = [];
  for (let i = 0; i <= count; i++) {
    const time = i * 2 * period / count;
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = time;
    }
    const frame = { time, opacity: [], position: [], matrix: [], values: [] };
    for (const [index, [, { target, pseudoElement }]] of targets.entries()) {
      const style = getComputedStyle(target, pseudoElement);
      const { a, b, c, d } = new DOMMatrix(style.transform);
      const { left, top, right, bottom } = target.getBoundingClientRect();
      frame.opacity.push(Number(style.opacity));
      frame.position.push(left, top, right, bottom);
      frame.matrix.push(a, b, c, d);
      for (const name of properties[index]) frame.values.push(...(style[name] ?? "").match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? []);
    }
    frames.push(frame);
  }
  return { period, properties, frames };
}

function rest() {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime === Infinity) {
      animation.pause();
      animation.currentTime = 0;
    } else animation.finish();
  }
}

async function settle(page) {
  await page.evaluate(async () => {
    const { frame } = window.verify.clock;
    await frame();
    await window.verify.settle();
    await frame();
    await frame();
  });
}

function seek({ selector, time }) {
  const root = document.querySelector(selector);
  for (const animation of document.getAnimations()) {
    if (animation.playState === "running" && root.contains(animation.effect?.target)) animation.currentTime = time;
  }
}

function advance({ selector, frames }) {
  return Array.from({ length: frames }, () => {
    window.verify.clock.advance(16);
    const elements = Array.from(document.querySelectorAll(`${selector} *`));
    return {
      position: elements.flatMap(element => {
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return [left, top, right, bottom];
      }),
      opacity: elements.map(element => Number(getComputedStyle(element).opacity))
    };
  });
}

async function trace(page, { action, value, path }) {
  const target = page.locator(region).locator(value);
  await target.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.evaluate(() => window.verify.clock.hold());
  const rest = () => page.evaluate(() => { for (let i = 0; i < 1250; i++) window.verify.clock.advance(16); });
  await rest();
  const box = await target.boundingBox();
  if (!box) throw new Error(`'${value}' is not visible.`);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const sample = frames => page.evaluate(advance, { selector: region, frames });
  await page.mouse.move(x, y);
  if (action === "drag") await page.mouse.down();
  const samples = await sample(1);
  for (const [left, top] of path) {
    await page.mouse.move(x + left, y + top);
    samples.push(...await sample(1));
  }
  if (action === "drag") await page.mouse.up();
  samples.push(...await sample(120));
  await rest();
  return samples;
}

async function act(page, { action, value, times, instance, at, path }, names, isTouch) {
  if (path) return trace(page, { action, value, path });
  for (let i = 0; i < times; i++) {
    if (i && at !== undefined) {
      await settle(page);
      await page.evaluate(seek, { selector: region, time: at });
    }
    if (action === "press") await page.keyboard.press(value);
    else if (action === "set") {
      await page.evaluate(([index, values]) => window.verify.update(index, values), [instance, rename(value, names)]);
    } else {
      const target = page.locator(region).locator(value);
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (!box) throw new Error(`'${value}' is not visible.`);
      const point = [box.x + box.width / 2, box.y + box.height / 2];
      if (action === "hover") await page.mouse.move(...point);
      else if (action === "tap" && isTouch) await page.touchscreen.tap(...point);
      else await page.mouse.click(...point);
      await page.waitForFunction(selector => !document.querySelector(`${selector} :active`), region);
    }
  }
  return null;
}

async function snapshot(page, name, prefix, folder, motion, trajectory) {
  await page.evaluate(rest);
  const boxes = await page.locator(region).evaluate(root => Array.from(root.querySelectorAll("*")).flatMap(element => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return [left, top, right, bottom];
  }));
  const { focus, tree, ...semantics } = await readSemantics(page, region);
  const styles = await page.evaluate(readStyles, { selector: `${region} *`, prefix });
  const events = await page.evaluate(() => window.verify.events);
  const screen = await page.screenshot({ fullPage: true });
  const visible = Array.from({ length: boxes.length / 4 }, (_, i) => boxes.slice(i * 4, i * 4 + 4)).filter(([l, t, r, b]) => r > l && b > t);
  const bounds = visible.length ? [0, 1, 2, 3].map(i => Math[i < 2 ? "min" : "max"](...visible.map(box => box[i]))) : [0, 0, 1, 1];
  const image = crop(screen, bounds);
  if (folder) {
    await Promise.all([writeFile(join(folder, `${name}-screen.png`), screen), writeFile(join(folder, `${name}-region.png`), image)]);
  }
  return { name, ...(motion ? { motion } : {}), ...(trajectory ? { trajectory } : {}), boxes, focus, aria: tree, semantics, styles, events, screen, region: image };
}

async function attach(page) {
  for (let i = 0; i < 3; i++) await settle(page);
}

async function checkRemoval(page, motion) {
  const failures = [];
  await page.evaluate(() => window.verify.unmount());
  await settle(page);
  if (motion) {
    await attach(page);
    const count = () => page.evaluate(() => window.verify.resources());
    const before = await count();
    await page.evaluate(async () => {
      for (let i = 0; i < 50; i++) {
        await window.verify.mount();
        if (i % 2) for (let j = 0; j < 3; j++) await window.verify.settle();
        await window.verify.unmount();
      }
    });
    await attach(page);
    if (await count() !== before) failures.push("resources");
  }
  const left = await page.evaluate(selector => [document.querySelector(selector).childElementCount, document.getAnimations().length], region);
  if (left.some(Boolean)) failures.push("lifecycle");
  const isIsolated = await page.evaluate(() => {
    const probe = document.createElement("aside");
    probe.innerHTML = '<h1>T</h1><p role="status"><span>S</span></p><label>L <input></label><button>B</button><a href="#">A</a><ul><li>I</li></ul>';
    document.body.append(probe);
    const library = document.getElementById("verify-library");
    const read = () => JSON.stringify([document.documentElement, document.body, ...probe.querySelectorAll("*")].map(element => {
      const style = getComputedStyle(element);
      return Array.from(style).filter(name => !name.startsWith("--")).map(name => style.getPropertyValue(name));
    }));
    const before = read();
    if (library) library.disabled = true;
    return before === read();
  });
  if (!isIsolated) failures.push("isolation");
  return failures;
}

export const rename = (values, names) => Object.fromEntries(Object.entries(values).map(([key, value]) => [names?.[key] ?? key, value]));

export async function capture(browser, target, { item, component, entry, scenario, stage, folder }) {
  if (folder) await mkdir(folder, { recursive: true });
  const { viewport: { width, height, touch }, theme, motion } = scenario;
  const isReference = Boolean(target.files);
  const base = isReference ? origin : target.url;
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, hasTouch: touch, reducedMotion: motion, colorScheme: theme.colorScheme,
    locale: "en-US", timezoneId: "UTC", serviceWorkers: "block", offline: isReference
  });
  const errors = [];
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(30000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("response", response => { if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`); });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) {
        errors.push(`Remote request to ${url.origin}.`);
        return route.abort();
      }
      if (!isReference) return route.continue();
      const path = decodeURIComponent(url.pathname.slice(1)) || "index.html";
      const body = target.files.get(path);
      if (!body) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ body, contentType: contentTypes[path.split(".").at(-1).toLowerCase()] ?? "application/octet-stream" });
    });
    await page.addInitScript(install, { item, component, instances: entry.instances.map(values => rename(values, target.names)) });
    await page.goto(base + "/");
    await page.evaluate(attributes => {
      for (const [name, value] of Object.entries(attributes)) document.documentElement.setAttribute(name, value);
    }, theme.attributes);
    if (stage) await page.addStyleTag({ content: stage });
    await page.waitForFunction(() => window.verify.isReady);
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await settle(page);
    if (target.motion) {
      await page.evaluate(path => import(path), target.motion);
      await attach(page);
    }
    const session = await context.newCDPSession(page);
    await session.send("Animation.enable");
    await session.send("Animation.setPlaybackRate", { playbackRate: 1e-6 });
    await page.evaluate(() => document.getAnimations().filter(item => item instanceof CSSTransition).forEach(item => item.finish()));
    const series = await page.evaluate(readMotion, { selector: region, count: 96 });
    const prefix = target.prefix ?? "\0";
    const states = [await snapshot(page, "initial", prefix, folder)];
    const issues = await auditAccessibility(page, region);
    for (const step of entry.steps) {
      const trajectory = await act(page, step, target.names, touch);
      await settle(page);
      states.push(await snapshot(page, step.name, prefix, folder, await page.evaluate(readMotion, { selector: region, count: 48 }), trajectory));
      await page.evaluate(() => window.verify.clock.resume());
    }
    if (entry.steps.length) issues.push(...await auditAccessibility(page, region));
    const failures = isReference ? [] : await checkRemoval(page, target.motion);
    for (const state of states) for (const event of state.events) event.name = target.events?.[event.name] ?? event.name;
    if (folder) {
      const trace = states.map(({ screen, region: image, styles, ...state }) => state);
      await writeFile(join(folder, "trace.json"), JSON.stringify({ states: trace, motion: series, issues }, null, 2) + "\n");
    }
    return { states, motion: series, issues, failures, errors };
  } catch (error) {
    return { errors: [...errors, error.message.split("\n")[0]], isBroken: true };
  } finally {
    await context.close();
  }
}
