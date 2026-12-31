import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { isWasm, openApp } from "./script-app.js";

const source = `
import { createContext, createElement, forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const pressed = [];
function onReady(body) { body(); }
onReady(() => window.addEventListener("click", event => pressed.push(event.target.id), { capture: true }));
const button = (id, onClick) => jsx("button", { id, onClick, children: id });
const Tone = createContext("neutro");
const Field = forwardRef((props, ref) => { const { label, ...rest } = props; return jsx("input", { ref, "aria-label": label + ("ref" in props), ...rest }); });
const Late = () => {
  const [n, setN] = useState(0);
  useLayoutEffect(() => { if (n < 2) setN(n + 1); }, [n]);
  useEffect(() => { log("entra" + n); return () => log("sai" + n); }, [n]);
  return jsx("output", { children: "tarde" + n });
};
const Events = () => {
  const box = useRef(null);
  const send = () => {
    const node = box.current, detail = { run: value => value * 2 };
    const listen = event => { log("ouviu" + event.type + (event.currentTarget === node) + (event.detail === detail)); event.preventDefault(); };
    node.addEventListener("proprio", listen);
    const Alias = CustomEvent, event = new Alias("proprio", { cancelable: true, detail });
    log("envio" + node.dispatchEvent(event) + event.defaultPrevented + event.detail.run(4));
    node.removeEventListener("proprio", listen);
    log("depois" + node.dispatchEvent(new CustomEvent("proprio", { cancelable: true })));
    const old = document.createEvent("HTMLEvents");
    old.initEvent("antigo", true, false);
    const outer = inner => { log("fora" + (inner.target === node)); };
    const middle = inner => { log("meio"); inner.stopPropagation(); };
    document.addEventListener("antigo", outer);
    node.dispatchEvent(old);
    node.parentElement.addEventListener("antigo", middle);
    node.dispatchEvent(new Event("antigo", { bubbles: true }));
    node.parentElement.removeEventListener("antigo", middle);
    document.removeEventListener("antigo", outer);
  };
  const own = () => {
    const node = box.current, bag = { run: () => "guardado" };
    node.bag = bag;
    log(String(node.bag === bag) + node.bag.run() + (node instanceof HTMLElement) + (node instanceof SVGElement) + (node instanceof HTMLDivElement) + CSS.escape("1a b:c"));
    log(Object.getOwnPropertyDescriptor(Node.prototype, "nodeType").get.call(node) + Element.prototype.getAttribute.call(node, "id"));
  };
  const copy = event => { const twin = new event.nativeEvent.constructor(event.type, event.nativeEvent); Object.defineProperty(twin, "target", { writable: true, value: { value: 7 } }); log(twin.type + twin.target.value); };
  return jsxs("section", { children: [jsx("div", { id: "caixa", ref: box, children: "caixa" }), button("enviar", send), button("proprios", own), button("copiar", copy)] });
};
const Focus = () => {
  const [open, setOpen] = useState(false), field = useRef(null);
  useEffect(() => {
    if (!open) return;
    let isOwn = false;
    const seen = event => log((isOwn ? "proprio-" : "alheio-") + event.target.id);
    document.addEventListener("focusin", seen);
    isOwn = true; field.current.focus(); isOwn = false;
    return () => document.removeEventListener("focusin", seen);
  }, [open]);
  return jsxs("section", { children: [button("abrir", () => setOpen(!open)), jsx(Field, { id: "campo", ref: field, label: "campo", onFocus: () => log("foco"), onBlur: event => log("saiu" + (event.target === event.currentTarget)) })] });
};
const Motion = () => {
  const [n, setN] = useState(0), name = event => log(event.type + (event.animationName ?? event.propertyName));
  return jsxs("section", { children: [jsx("style", { children: "@keyframes surge { to { opacity: 1 } }" }), button("animar", () => setN(n + 1)), n > 0 && jsx("i", { style: { display: "block", animation: "surge 60ms" }, onAnimationStart: name, onAnimationEnd: name, children: "i" })] });
};
const Pace = () => {
  const [n, setN] = useState(0), field = useRef(null), then = useRef([]);
  const after = body => { then.current.push(body); setN(value => value + 1); };
  useLayoutEffect(() => { then.current.splice(0).forEach(body => body()); });
  const run = () => { after(() => setTimeout(() => { field.current.focus(); log("relogio"); })); after(() => after(() => after(() => requestAnimationFrame(() => { field.current.blur(); log("quadro"); })))); };
  return jsxs("section", { children: [button("ritmo", run), jsx("input", { id: "ritmado", ref: field })] });
};
const Extra = ({ name }) => { const [n, setN] = useState(0); useEffect(() => () => log("raiz-saiu"), []); return jsxs("p", { children: [jsx("output", { children: name + n }), button("mais", () => setN(n + 1))] }); };
const Roots = () => {
  const place = useRef(null), root = useRef(null);
  return jsxs("section", { children: [button("raiz", () => { root.current ??= createRoot(place.current); root.current.render(jsx(Extra, { name: "raiz" + pressed.length })); }), button("desfazer", () => { root.current.unmount(); root.current = null; }), jsx("div", { ref: place })] });
};
export function App() {
  const [tone, setTone] = useState("claro");
  return jsxs("main", { children: [jsx(Late, {}), jsx(Events, {}), jsx(Focus, {}), jsx(Roots, {}), jsx(Motion, {}), jsx(Pace, {}), button("tom", () => setTone("escuro")), button("cliques", () => log(pressed.join())), jsx(Tone.Provider, { value: tone, children: createElement(Tone.Consumer, null, value => jsx("output", { children: value })) })] });
}`;
const clicks = ["enviar", "proprios", "copiar", "abrir", "enviar", "abrir", "raiz", "mais", "raiz", "desfazer", "animar", "ritmo", "tom", "cliques"];

test("translated code that talks to the browser follows the original", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "browser", source);

  async function run(url, target) {
    const page = await browser.newPage();
    const errors = [], states = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon/.test(message.text()) && errors.push(message.text()));
    const snapshot = () => page.evaluate(() => ({ log: document.body.getAttribute("data-log"), text: [...document.querySelectorAll("output")].map(item => item.textContent), label: document.querySelector("input").getAttribute("aria-label"), focus: document.activeElement.id }));
    const read = async name => {
      for (const limit = Date.now() + 5000; target && Date.now() < limit && !isDeepStrictEqual(await snapshot(), target[states.length][1]);) await page.waitForTimeout(50);
      await page.waitForTimeout(200);
      states.push([name, await snapshot()]);
      if (target) assert.deepEqual([...states.at(-1), errors], [...target[states.length - 1], []], output().slice(-1500));
      await page.evaluate(() => document.body.removeAttribute("data-log"));
    };
    await page.goto(url);
    await page.waitForSelector("main", { timeout: 10000 }).catch(error => { throw new Error([error.message, ...errors, output()].join("\n")); });
    await read("mount");
    for (const id of clicks) { await page.click("#" + id, { timeout: 5000 }); await read(id); }
    assert.deepEqual(errors, []);
    return states;
  }

  const expected = await run(react);
  if (process.env.SHOW_STATES) console.log(JSON.stringify(expected));
  await run(address, expected);
});

test("a stationary pointer leaves a button displaced by a render", async t => {
  const source = `import { useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [shown, show] = useState(false);
  return jsxs("main", { children: [
    shown && jsx("div", { id: "notice", style: { height: "100px" }, onClick: () => show(false), children: "Notice" }),
    jsx("button", { onClick: () => show(true), children: "Show" })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "hover", source);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    const button = page.locator("button");
    for (let pass = 0; pass < 2; pass++) {
      await button.hover();
      assert.equal(await button.evaluate(element => element.matches(":hover")), true);
      await button.click();
      await page.locator("#notice").waitFor();
      await page.waitForFunction(() => document.querySelector("#notice:hover"), null, { polling: 100, timeout: 3000 });
      assert.equal(await button.evaluate(element => element.matches(":hover")), false);
      await page.click("#notice");
      await page.locator("#notice").waitFor({ state: "detached" });
    }
    await page.close();
  }
});

test("a layout update commits before its deferred DOM measurement", { timeout: 180000 }, async t => {
  const source = `
import { useLayoutEffect, useRef, useState } from "react";
import { jsx } from "react/jsx-runtime";
export function App() {
  const [measuring, setMeasuring] = useState(false);
  const target = useRef(null);
  useLayoutEffect(() => {
    if (measuring) {
      Promise.resolve().then(() => {
        target.current.style.width = "96px";
        target.current.setAttribute("data-measured", "yes");
      });
      setMeasuring(false);
    }
  }, [measuring]);
  return jsx("button", { ref: target, style: {width: measuring ? undefined : "max-content"},
    onClick: () => setMeasuring(true), children: measuring ? "Wait" : "Size" });
}`;
  const { react, address, browser } = await openApp(t, "layout", source);
  async function read(url) {
    const page = await browser.newPage();
    await page.goto(url);
    const button = page.locator("button");
    await button.click({ timeout: 15000 });
    await page.locator('[data-measured="yes"]').waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector("button").textContent === "Size");
    const width = await button.evaluate(node => node.style.width);
    await page.close();
    return width;
  }
  const expected = await read(react);
  assert.equal(expected, "96px");
  assert.equal(await read(address), expected);
});

test("a handler keeps seeing the page from before its own state change", { timeout: 180000 }, async t => {
  const source = `
import { useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [open, setOpen] = useState(false), [seen, setSeen] = useState("");
  const box = useRef(null);
  const run = () => {
    setOpen(true);
    const heights = [];
    for (let step = 0; step < 6; step++) { box.current.setAttribute("data-step", step); heights.push(box.current.offsetHeight); }
    box.current.scrollIntoView({ block: "nearest" });
    setSeen(heights.join());
  };
  return jsxs("main", { style: { height: "3000px" }, children: [
    jsx("div", { ref: box, style: { display: open ? "block" : "none", height: "40px" } }),
    jsx("button", { onClick: run, style: { marginTop: "900px" }, children: "Open" }),
    jsx("output", { children: seen })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "batch", source);
  async function read(url) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator("button").waitFor();
    await page.evaluate(() => scrollTo(0, 600));
    await page.locator("button").click();
    await page.waitForFunction(() => document.querySelector("output").textContent);
    const state = await page.evaluate(() => ({ seen: document.querySelector("output").textContent, top: scrollY, height: document.querySelector("[data-step]").offsetHeight }));
    await page.close();
    return state;
  }
  const expected = await read(react);
  assert.deepEqual(expected, { seen: "0,0,0,0,0,0", top: 600, height: 40 });
  for (let pass = 0; pass < 3; pass++) assert.deepEqual(await read(address), expected);
  // On a slow connection the render follows the last operation of the handler without waiting for its answer.
  const slow = await browser.newPage();
  await slow.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), 400)); });
  await slow.goto(address);
  await slow.locator("button").waitFor();
  await slow.evaluate(() => {
    const scroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (...args) { window.scrolled = performance.now(); return scroll.apply(this, args); };
    new MutationObserver(() => { window.gap ??= performance.now() - window.scrolled; }).observe(document.querySelector("output"), { childList: true, characterData: true, subtree: true });
  });
  await slow.locator("button").click();
  await slow.waitForFunction(() => window.gap !== undefined);
  const gap = await slow.evaluate(() => window.gap);
  assert.ok(gap < 300, `The render waited ${gap} ms after the last operation`);
});

test("the space key keeps the page still in a read-only field that opens a list", { timeout: 180000 }, async t => {
  const source = `
import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [count, setCount] = useState(0);
  useEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  const toggle = event => { if (event.key === " ") { event.preventDefault(); setCount(value => value + 1); } };
  const field = (id, extra) => jsx("input", { id, "aria-haspopup": "listbox", onKeyDown: toggle, ...extra }, id);
  return jsxs("main", { style: { padding: "900px 0 3000px" }, children: [
    field("closed", { readOnly: true }),
    jsx("input", { id: "typed", "aria-haspopup": "listbox" }),
    jsx("button", { id: "button", "aria-haspopup": "listbox", onClick: () => setCount(value => value + 1), children: "Button" }),
    jsx("output", { children: count })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "space", source);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator("[data-ready] #closed").waitFor();
    const press = async (id, count) => {
      await page.evaluate(name => { document.getElementById(name).focus({ preventScroll: true }); scrollTo(0, 600); }, id);
      await page.keyboard.press("Space");
      await page.waitForFunction(value => document.querySelector("output").textContent === value, String(count));
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => scrollY), 600, `${id} at ${url}`);
    };
    await press("closed", 1);
    await press("closed", 2);
    await press("typed", 2);
    assert.equal(await page.inputValue("#typed"), " ");
    await press("button", 3);
    await page.close();
  }
});

test("short animations deliver start and end when the listener arrives late", { timeout: 180000 }, async t => {
  const source = `import { useLayoutEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [run, start] = useState(false);
  useLayoutEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  const record = event => document.body.setAttribute("data-events", (document.body.getAttribute("data-events") ?? "") + event.type + " ");
  return jsxs("main", { children: [
    jsx("style", { children: "@keyframes appear { from { opacity: 0 } to { opacity: 1 } }" }),
    jsx("button", { onClick: () => start(true), children: "Start" }),
    run && jsx("div", { style: { animation: "appear 40ms" }, onAnimationStart: record, onAnimationEnd: record, children: "Ready" })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "short-motion", source);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.routeWebSocket(/_blazor/, socket => {
      const server = socket.connectToServer();
      server.onMessage(message => setTimeout(() => socket.send(message), 120));
    });
    await page.goto(url);
    await page.locator("body[data-ready]").waitFor();
    await page.click("button");
    await page.waitForFunction(() => document.body.dataset.events?.includes("animationend"), null, { timeout: 5000 });
    assert.equal(await page.getAttribute("body", "data-events"), "animationstart animationend ");
    await page.close();
  }
});

test("a listener added after seeing an animation run still hears its end", { timeout: 180000 }, async t => {
  const source = `import { useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [phase, enter] = useState("idle"), box = useRef(null);
  useEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  useEffect(() => {
    if (phase !== "leaving") return;
    requestAnimationFrame(() => {
      if (!box.current.getAnimations().some(item => item.playState === "running")) return enter("missed");
      box.current.addEventListener("animationend", () => {
        document.body.setAttribute("data-ends", (document.body.getAttribute("data-ends") ?? "") + "end ");
        enter("gone");
      }, { once: true });
    });
  }, [phase]);
  return jsxs("main", { children: [
    jsx("style", { children: "@keyframes leave { to { opacity: 0 } }" }),
    jsx("button", { onClick: () => enter("leaving"), children: "Leave" }),
    phase !== "gone" && jsx("div", { ref: box, style: phase === "leaving" ? { animation: "leave 300ms" } : {}, children: "Box" }),
    jsx("output", { children: phase })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "late-listener", source);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.routeWebSocket(/_blazor/, socket => {
      const server = socket.connectToServer();
      server.onMessage(message => setTimeout(() => socket.send(message), 120));
    });
    await page.goto(url);
    await page.locator("body[data-ready]").waitFor();
    await page.click("button");
    await page.waitForFunction(() => !["idle", "leaving"].includes(document.querySelector("output").textContent), null, { timeout: 5000 });
    await page.waitForTimeout(300);
    assert.deepEqual([await page.locator("output").textContent(), await page.getAttribute("body", "data-ends")], ["gone", "end "]);
    await page.close();
  }
});

test("a controlled field resets to the latest committed value", { timeout: 180000 }, async t => {
  const source = `import { useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [value, setValue] = useState("initial");
  return jsxs("form", { children: [
    jsx("input", { value, onChange: event => setValue(event.target.value.toUpperCase()) }),
    jsx("button", { type: "button", onClick: () => setValue("changed"), children: "Change" }),
    jsx("output", { children: value })
  ] });
}`;
  const { react, address, browser } = await openApp(t, "controlled-reset", source);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    const input = page.locator("input");
    await input.waitFor();
    const check = async value => {
      await page.waitForFunction(expected => document.querySelector("output").textContent === expected && document.querySelector("input").defaultValue === expected, value, { timeout: 5000 });
      assert.deepEqual(await input.evaluate(field => [field.value, field.defaultValue, field.getAttribute("value")]), [value, value, value]);
    };
    await check("initial");
    await page.click("button");
    await check("changed");
    await input.fill("edited");
    await check("EDITED");
    await input.evaluate(field => { field.value = "temporary"; field.form.reset(); });
    assert.equal(await input.inputValue(), "EDITED");
    await page.close();
  }
});

test("asking an element for its kind does not travel to the browser each time", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "kind", `
import { useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export const App = () => {
  const box = useRef(null), link = useRef(null), [text, setText] = useState("");
  const read = () => {
    const kinds = new Set(), addresses = [];
    for (let turn = 0; turn < 60; turn++) { box.current.title = String(turn); kinds.add(box.current.toString() + window.toString()); }
    for (const hash of ["#a", "#b"]) { link.current.href = hash; addresses.push(link.current.toString().split("#")[1]); }
    setText([...kinds, ...addresses, box.current.title].join());
  };
  return jsxs("main", { children: [jsx("button", { id: "ler", onClick: read, children: "ler" }), jsx("div", { ref: box }), jsx("a", { ref: link, children: "link" }), jsx("output", { children: text })] });
};
`.trim());
  const run = async url => {
    const page = await browser.newPage();
    let messages = 0;
    page.on("websocket", socket => socket.on("framereceived", () => messages++));
    await page.goto(url);
    await page.waitForSelector("#ler");
    await page.waitForTimeout(700);
    messages = 0;
    await page.click("#ler");
    await page.waitForFunction(() => document.querySelector("output").textContent);
    const text = await page.locator("output").textContent();
    await page.close();
    return { text, messages };
  };
  const expected = await run(react), actual = await run(address);
  assert.equal(expected.text, "[object HTMLDivElement][object Window],a,b,59");
  assert.equal(actual.text, expected.text, output());
  assert.ok(actual.messages < 40, "messages: " + actual.messages);
});

test("a long answer and compatible text forms match the original", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "long-answer", `
import { useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export const App = () => {
  const box = useRef(null), [result, setResult] = useState("");
  useEffect(() => {
    const text = "\\u00e9a".repeat(100000);
    box.current.textContent = text;
    const read = box.current.textContent;
    setResult([read.length, read === text, "\\ufb01\\u2460".normalize("NFKC"), "\\ufb01".normalize("NFKD"), "e\\u0301".normalize().length].join());
  }, []);
  return jsxs("main", { children: [jsx("p", { ref: box }), jsx("output", { children: result })] });
};
`.trim());
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector("output")?.textContent, null, { timeout: 30000 }).catch(() => {});
    assert.equal(await page.locator("output").textContent(), "200000,true,fi1,fi,1", output());
    await page.close();
  }
});

test("useId is stable within a page and independent across browser sessions", { timeout: 180000 }, async t => {
  const source = `import { useId, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
function Field({ label }) {
  const id = useId();
  return jsxs("div", { children: [jsx("label", { htmlFor: id, children: label }), jsx("input", { id })] });
}
export function App() {
  const [label, setLabel] = useState("Before");
  return jsxs("main", { children: [
    jsx("button", { onClick: () => setLabel("After"), children: "Update" }),
    Array.from({ length: 34 }, (_, key) => jsx(Field, { label }, key))
  ] });
}`;
  const { react, address, browser } = await openApp(t, "field-ids", source);
  async function read(url) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator("input").nth(33).waitFor();
    const ids = () => page.locator("label").evaluateAll(labels => labels.map(label => label.control?.id));
    const initial = await ids();
    assert.equal(new Set(initial).size, 34);
    await page.click("button");
    await page.locator("label").filter({ hasText: "After" }).nth(33).waitFor();
    assert.deepEqual(await ids(), initial);
    await page.close();
    return initial;
  }
  const expected = await read(react);
  assert.deepEqual(await read(address), expected);
  assert.deepEqual(await read(address), expected);
});

const frameworks = {
  vue: { source: `import { createApp, h, ref, computed, Transition, TransitionGroup } from "vue";
const App = { setup() {
  const count = ref(0), name = ref(""), open = ref(false), double = computed(() => count.value * 2);
  return () => h("main", { class: ["app", { cheio: count.value > 1 }], "data-tipo": Object.prototype.toString.call(document.body) }, [
    h("button", { id: "somar", onClick: () => { count.value++; } }, "Somar " + count.value + "/" + double.value),
    h("input", { id: "nome", value: name.value, onInput: event => { name.value = event.target.value; } }),
    h("output", "Olá " + name.value),
    h("button", { id: "abrir", onClick: () => { open.value = !open.value; } }, "Abrir"),
    h(Transition, { name: "suave" }, { default: () => open.value ? h("p", { class: "aviso", style: { color: "rgb(1, 2, 3)" } }, "Aviso") : null }),
    h(TransitionGroup, { tag: "ul" }, { default: () => Array.from({ length: count.value }, (_, index) => h("li", { key: count.value - index }, "item " + (count.value - index))) }),
    h("style", ".suave-enter-active, .suave-leave-active { transition: opacity 80ms } .suave-enter-from, .suave-leave-to { opacity: 0 }")
  ]);
} };
export function mount(element) { const app = createApp(App); app.mount(element); return () => app.unmount(); }`, steps: ["#somar", "#somar", "texto", "#abrir", "#abrir", "#somar"] },
  plain: { source: `export function mount(element) {
  const list = document.createElement("ul"), field = document.createElement("input"), add = document.createElement("button");
  field.id = "nome"; add.id = "somar"; add.textContent = "Somar";
  add.addEventListener("click", function (event) { const item = document.createElement("li"); item.textContent = field.value + list.children.length + this.id + (event.currentTarget === this); list.prepend(item); });
  field.addEventListener("input", () => { field.value = field.value.toUpperCase(); });
  const styles = document.createElement("style"); styles.textContent = Array.from({ length: 150 }, (_, index) => ".r" + index + " { --cor" + index + ": " + index + "px }").join("");
  const total = document.createElement("output");
  element.append(styles, field, add, list, total);
  for (const sheet of Array.from(document.styleSheets)) for (const rule of Array.from(sheet.cssRules)) for (const name of Array.from(rule.style)) if (name === "--cor149") total.textContent = rule.style.getPropertyValue(name).trim();
}`, steps: ["#somar", "texto", "#somar"] }
};

for (const [name, { source, steps }] of Object.entries(frameworks)) test(`a ${name} page mounts without a framework binding and follows the original`, { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, name, source, "mount");
  const snapshot = page => page.evaluate(() => {
    const read = node => node.nodeType === 3 ? node.data : node.nodeType !== 1 || node.tagName === "SCRIPT" ? null
      : [node.tagName, node.value ?? "", [...node.attributes].filter(item => !/^_bl_/.test(item.name) && !(item.name === "class" && !item.value)).map(item => item.name + "=" + item.value).sort(), [...node.childNodes].map(read).filter(item => item !== null && item !== "")];
    return [read(document.getElementById("root")), document.activeElement.id];
  });
  const errors = [];
  const pages = await Promise.all([react, address].map(async url => {
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon/.test(message.text()) && errors.push(message.text()));
    await page.goto(url);
    await page.locator("#somar").waitFor({ timeout: 10000 }).catch(error => { throw new Error([error.message, ...errors, output()].join("\n")); });
    return page;
  }));
  const compare = async step => {
    let states;
    for (const limit = Date.now() + 5000; Date.now() < limit;) {
      await pages[0].waitForTimeout(150);
      states = await Promise.all(pages.map(snapshot));
      if (isDeepStrictEqual(...states)) break;
    }
    assert.deepEqual(states[1], states[0], step + output().slice(-1000));
  };
  await compare("mount");
  for (const step of steps) {
    await Promise.all(pages.map(page => step === "texto" ? page.locator("#nome").pressSequentially("digitado", { delay: 25 }) : page.click(step)));
    await compare(step);
  }
  await Promise.all(pages.map(page => page.click("#fechar")));
  await Promise.all(pages.map(page => page.locator("#root").waitFor({ state: "detached" })));
  assert.deepEqual(errors, []);
});

const fields = `
const add = (element, id, type, listen) => { const field = document.createElement(type); field.id = id; element.append(field); listen(field); };
export function mount(element) {
  const form = document.createElement("form");
  element.append(form);
  add(form, "upper", "input", field => field.addEventListener("input", () => { field.value = field.value.toUpperCase(); }));
  add(form, "measured", "textarea", field => field.addEventListener("input", () => { const text = field.value, width = form.offsetWidth; field.value = width ? text.toUpperCase() : ""; }));
  add(form, "masked", "input", field => field.addEventListener("input", () => {
    field.value = field.value.replace(/-/g, "").replace(/(.{3})(?=.)/g, "$1-");
    field.setSelectionRange(field.value.length, field.value.length);
  }));
  add(form, "kept", "input", field => field.addEventListener("input", () => { const place = field.selectionStart; field.value = field.value.toUpperCase(); field.setSelectionRange(place, place); }));
  add(form, "sent", "input", field => field.addEventListener("keydown", event => { if (event.key !== "Enter") return; form.title = field.value; field.value = ""; }));
  add(form, "cleared", "input", field => field.addEventListener("keydown", event => { if (event.key !== "Enter") return; const before = field.value; form.reset(); form.title = before + "|" + field.value; }));
}`;

test("letters typed while a handler works stay in a field that the page writes", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "typed", fields, "mount");
  const run = async (url, expected) => {
    const page = await browser.newPage(), states = [];
    if (expected) await page.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), 100)); });
    await page.goto(url);
    await page.locator("#cleared").waitFor();
    await page.waitForTimeout(500);
    const step = async (id, text, place) => {
      const field = page.locator(id);
      await field.focus();
      if (place !== undefined) await field.evaluate((field, place) => field.setSelectionRange(place, place), place);
      for (const key of text) { await page.keyboard.press(key === "\n" ? "Enter" : key === "<" ? "Backspace" : key); await page.waitForTimeout(25); }
      const read = () => field.evaluate(field => [field.value, field.selectionStart, field.form.title]);
      let state = await read();
      for (const limit = Date.now() + 10000; expected && Date.now() < limit && !isDeepStrictEqual(state, expected[states.length]); state = await read()) await page.waitForTimeout(50);
      // A late write would undo a state that is already right.
      await page.waitForTimeout(expected ? 500 : 50);
      states.push(await read());
    };
    for (const id of ["#upper", "#measured", "#masked"]) await step(id, "digitado");
    await step("#kept", "abcd");
    await step("#kept", "xyz", 2);
    await step("#kept", "<<<");
    await step("#sent", "one\ntwo");
    await step("#cleared", "one");
    await step("#cleared", "\n");
    return states;
  };
  const expected = await run(react);
  assert.deepEqual(expected.map(([value]) => value), ["DIGITADO", "DIGITADO", "dig-ita-do", "ABCD", "ABXYZCD", "ABCD", "two", "one", ""]);
  assert.deepEqual(await run(address, expected), expected, output().slice(-1000));
});

test("only the text fields of the component keep what was typed, and only while a handler can need it", { timeout: 180000 }, async t => {
  const { address, browser, output } = await openApp(t, "kept", `
    export function mount(element) {
      for (const [id, type] of [["own", "text"], ["secret", "password"]]) {
        const field = document.createElement("input");
        Object.assign(field, { id, type });
        field.addEventListener("input", () => { field.value = field.value.toUpperCase(); });
        element.append(field);
      }
      for (const id of ["first", "second"]) { const field = document.createElement("input"); field.id = id; element.append(field); }
      document.addEventListener("input", event => { element.title = event.target.id; });
    }`, "mount");
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const holders = new Set(), reads = globalThis.outsideReads = [], ever = globalThis.everKept = new Set();
    const hasSample = value => (JSON.stringify(value) ?? "").toLowerCase().includes("samp");
    for (const type of [Map, WeakMap]) {
      const { set } = type.prototype;
      type.prototype.set = function (key, value) { if (key instanceof HTMLInputElement) { holders.add(this); if (hasSample(value)) ever.add(key.id); } return set.call(this, key, value); };
    }
    globalThis.isKept = id => { const field = document.getElementById(id); return [...holders].some(map => hasSample(map.get(field))); };
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(HTMLInputElement.prototype, "value", { configurable: true, get() { if (this.id === "outside") reads.push(1); return get.call(this); }, set });
  });
  await page.goto(address);
  await page.locator("#secret").waitFor();
  await page.evaluate(() => document.body.append(Object.assign(document.createElement("input"), { id: "outside" })));
  for (const id of ["own", "secret", "outside"]) {
    await page.locator("#" + id).pressSequentially("sample", { delay: 60 });
    await page.waitForFunction(id => document.getElementById("root").title === id, id);
  }
  assert.deepEqual(await page.evaluate(() => [...globalThis.everKept]), ["own"], output().slice(-500));
  assert.equal(await page.evaluate(() => globalThis.outsideReads.length), 0);
  await page.waitForFunction(() => !globalThis.isKept("own"), null, { timeout: 10000 });

  // Nothing answers these two fields, so only time discards their text, and one does not extend the time of the other.
  await page.evaluate(() => { for (const id of ["first", "second"]) document.getElementById(id).addEventListener("input", event => event.stopPropagation()); });
  await page.locator("#first").pressSequentially("sample");
  await page.locator("#second").pressSequentially("sample");
  assert.equal(await page.evaluate(() => globalThis.isKept("first")), true);
  for (const limit = Date.now() + 6500; Date.now() < limit;) await page.locator("#second").pressSequentially("x", { delay: 300 });
  assert.deepEqual(await page.evaluate(() => ["first", "second"].map(globalThis.isKept)), [false, true]);

  // A refused edit never reaches "input", so its text goes away at once.
  await page.evaluate(() => { const field = document.getElementById("first"); field.addEventListener("beforeinput", event => { globalThis.isHeld = globalThis.isKept("first"); event.preventDefault(); }); });
  await page.locator("#first").press("y");
  assert.equal(await page.evaluate(() => globalThis.isHeld), true);
  assert.equal(await page.locator("#first").inputValue(), "sample");
  assert.equal(await page.evaluate(() => globalThis.isKept("first")), false);
});

test("a React field without a value keeps the letters typed while its handler writes", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "free", `
    import { jsx, jsxs } from "react/jsx-runtime";
    const upper = event => { event.target.value = event.target.value.toUpperCase(); };
    export function App() {
      return jsxs("div", { children: [
        jsx("input", { id: "changed", defaultValue: "", onChange: upper }), jsx("input", { id: "inputted", onInput: upper }), jsx("textarea", { id: "area", defaultValue: "x", onChange: upper }),
        jsx("input", { id: "digits", onChange: event => { event.target.value = event.target.value.replace(/[0-9]/g, ""); } }),
        jsx("input", { id: "cleared", onChange: event => { if (event.target.value.endsWith(";")) event.target.value = ""; } })] });
    }`);
  const run = async (url, expected) => {
    const page = await browser.newPage(), values = {};
    if (expected) await page.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), 100)); });
    await page.goto(url);
    await page.locator("#cleared").waitFor();
    await page.waitForTimeout(800);
    for (const [id, text] of [["changed", "digitado"], ["inputted", "digitado"], ["area", "aabbab"], ["digits", "a1b22c3d"], ["cleared", "one;two"]]) {
      const field = page.locator("#" + id);
      await field.focus();
      await page.keyboard.press("End");
      await page.keyboard.type(text, { delay: 25 });
      for (const limit = Date.now() + 10000; expected && Date.now() < limit && await field.inputValue() !== expected[id];) await page.waitForTimeout(50);
      // A late write would undo a text that is already right.
      await page.waitForTimeout(expected ? 500 : 50);
      values[id] = await field.inputValue();
    }
    return values;
  };
  const expected = await run(react);
  assert.deepEqual(expected, { changed: "DIGITADO", inputted: "DIGITADO", area: "XAABBAB", digits: "abcd", cleared: "two" });
  assert.deepEqual(await run(address, expected), expected, output().slice(-1000));
});

test("a late scrollIntoView does not undo a newer user scroll while still scrolling its inner list", { timeout: 180000 }, async t => {
  const source = `
import { useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [selected, setSelected] = useState(-1);
  const [done, setDone] = useState(0);
  const list = useRef(null);
  const padded = useRef(null);
  useEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  const move = (mode, event) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    const next = mode === "timer" ? 13 : 12;
    const container = mode === "padded" ? padded.current : list.current;
    setSelected(next);
    const scroll = () => {
      container.children[next].scrollIntoView({ block: "nearest", behavior: "instant" });
      setDone(value => value + 1);
    };
    if (mode === "timer") setTimeout(scroll, 0);
    else scroll();
  };
  const scriptScroll = () => {
    const next = 12;
    setSelected(next);
    window.scrollTo(0, 1800);
    setTimeout(() => {
      list.current.children[next].scrollIntoView({ block: "nearest", behavior: "instant" });
      setDone(value => value + 1);
    }, 60);
  };
  return jsxs("main", { style: { padding: "900px 0 3000px" }, children: [
    jsx("input", { id: "direct", "aria-haspopup": "listbox", onKeyDown: event => move("direct", event) }),
    jsx("input", { id: "timer", "aria-haspopup": "listbox", onKeyDown: event => move("timer", event) }),
    jsx("input", { id: "padded-field", "aria-haspopup": "listbox", onKeyDown: event => move("padded", event) }),
    jsx("button", { id: "script", type: "button", onClick: scriptScroll, children: "Script" }),
    jsx("div", { id: "list", ref: list, role: "listbox", style: { height: "150px", overflowY: "auto", width: "200px", border: "1px solid #999" },
      children: Array.from({ length: 30 }, (_, index) => jsx("div", { role: "option", "data-selected": selected === index ? "yes" : "no", style: { height: "32px" }, children: "Item " + index }, index)) }),
    jsx("div", { id: "padded", ref: padded, role: "listbox", style: { height: "150px", overflowY: "auto", width: "200px", border: "1px solid #999", scrollPaddingTop: "12px", scrollPaddingBottom: "12px" },
      children: Array.from({ length: 30 }, (_, index) => jsx("div", { role: "option", style: { height: "32px", scrollMarginTop: "8px", scrollMarginBottom: "8px" }, children: "Padded " + index }, index)) }),
    jsx("output", { id: "done", children: done })
  ] });
}`;
  const { react, address, browser, output } = await openApp(t, "late-scroll", source);
  const waitStopped = async (page, expectedDone, listId = "list") => {
    await page.waitForFunction(value => Number(document.getElementById("done").textContent) >= value, expectedDone, { timeout: 10000 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const read = () => page.evaluate(id => ({ docTop: Math.round(document.documentElement.scrollTop), listTop: Math.round(document.getElementById(id).scrollTop) }), listId);
    let previous = await read(), same = 0;
    for (const limit = Date.now() + 5000; Date.now() < limit;) {
      await page.waitForTimeout(100);
      const current = await read();
      if (current.docTop === previous.docTop && current.listTop === previous.listTop) {
        if (++same >= 6) return current;
      } else {
        same = 0;
        previous = current;
      }
    }
    return previous;
  };
  const run = async (url, isSlow) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: "reduce" });
    if (isSlow) await page.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), 150)); });
    await page.goto(url);
    await page.locator("body[data-ready]").waitFor();
    const prepare = async (id, top) => {
      await page.evaluate(([name, y]) => {
        document.getElementById("list").scrollTop = 0;
        document.getElementById("padded").scrollTop = 0;
        document.getElementById(name).focus({ preventScroll: true });
        window.scrollTo(0, y);
      }, [id, top]);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.waitForTimeout(150);
    };
    let done = 0;
    const states = {};
    // 1. Direct scrollIntoView from ArrowDown followed immediately by PageDown.
    await prepare("direct", 600);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("PageDown");
    states.directPageDown = await waitStopped(page, ++done);
    // 2. Timer (setTimeout 0) scrollIntoView from ArrowDown followed immediately by PageDown.
    await prepare("timer", 600);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("PageDown");
    states.timerPageDown = await waitStopped(page, ++done);
    // 3. Scroll-padding and scroll-margin inside the inner list while outer PageDown is preserved.
    await prepare("padded-field", 600);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("PageDown");
    states.paddedPageDown = await waitStopped(page, ++done, "padded");
    // 4. Direct scrollIntoView from ArrowDown followed immediately by mouse wheel.
    await prepare("direct", 600);
    await page.mouse.move(10, 10);
    await page.keyboard.press("ArrowDown");
    await page.mouse.wheel(0, 600);
    states.wheel = await waitStopped(page, ++done);
    // 5. scrollIntoView without a subsequent user scroll still scrolls both page and list.
    await prepare("direct", 0);
    await page.keyboard.press("ArrowDown");
    states.noUserScroll = await waitStopped(page, ++done);
    // 6. Script scroll (window.scrollTo) does not count as a user scroll.
    await prepare("direct", 600);
    await page.click("#script");
    states.scriptScroll = await waitStopped(page, ++done);
    await page.close();
    return states;
  };
  const expected = await run(react, false);
  assert.ok(expected.directPageDown.docTop > 1000 && expected.directPageDown.listTop > 0, JSON.stringify(expected.directPageDown));
  assert.ok(expected.timerPageDown.docTop > 1000 && expected.timerPageDown.listTop > 0, JSON.stringify(expected.timerPageDown));
  assert.ok(expected.paddedPageDown.docTop > 1000 && expected.paddedPageDown.listTop === expected.directPageDown.listTop + 20, JSON.stringify(expected.paddedPageDown));
  assert.ok(expected.wheel.docTop > 1000 && expected.wheel.listTop > 0, JSON.stringify(expected.wheel));
  assert.ok(expected.noUserScroll.docTop > 0 && expected.noUserScroll.listTop > 0, JSON.stringify(expected.noUserScroll));
  assert.ok(expected.scriptScroll.docTop < 1500 && expected.scriptScroll.listTop > 0, JSON.stringify(expected.scriptScroll));
  assert.deepEqual(await run(address, true), expected, output().slice(-1000));
});

test("an attribute that disappears does not take the others of the element with it", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "attributes", `import { useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
export const App = () => {
  const [step, setStep] = useState(0), [clicks, setClicks] = useState(0), mark = step % 2 ? "yes" : undefined, count = () => setClicks(value => value + 1);
  return jsxs("main", { children: [jsx("button", { id: "go", onClick: () => setStep(step + 1), children: "go" + step }), jsx("output", { children: clicks }), jsxs("section", { children: [
    jsx("p", { "data-mark": mark, style: { height: "32px" } }),
    jsx("p", { style: { height: "32px" }, "data-mark": mark }),
    jsx("p", { hidden: Boolean(mark), "aria-label": mark, style: { width: "40px", height: mark ? undefined : "9px" } }),
    jsx("p", { style: mark ? undefined : { height: "32px" }, title: "kept", className: mark }),
    jsx("p", { onClick: count, "data-mark": mark, style: { height: "32px" }, title: "kept" }),
    jsx("p", { "data-mark": mark, onClick: mark ? undefined : count, style: { height: "32px" }, title: mark }),
    jsx("p", { "data-mark": mark, onMouseDown: mark ? count : undefined, onClick: count, style: { height: "32px" } })] })] });
};`);
  const run = async url => {
    const page = await browser.newPage(), states = [];
    await page.goto(url);
    await page.waitForSelector("#go");
    const rows = page.locator("section p");
    let clicks = 0;
    for (let step = 0; step < 4; step++) {
      await page.waitForFunction(text => document.getElementById("go").textContent === text, "go" + step);
      const shown = await rows.evaluateAll(items => items.map(item => [item.style.cssText, ...[...item.attributes].filter(({ name }) => name !== "style" && !name.startsWith("_bl_")).map(({ name, value }) => name + "=" + value).sort()]));
      for (const index of [4, 5, 6]) await rows.nth(index).click();
      clicks += 3;
      await page.waitForFunction(count => document.querySelector("output").textContent === String(count), clicks);
      states.push(shown);
      await page.click("#go");
    }
    await page.close();
    return states;
  };
  const expected = await run(react);
  assert.deepEqual(await run(address), expected, output().slice(-1000));
});

test("animation state arrives with getAnimations without caching past mutations or turns", { timeout: 180000 }, async t => {
  const source = `import { useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [step, setStep] = useState("idle");
  const [shortRun, setShortRun] = useState(false);
  const [seen, setSeen] = useState("");
  const box = useRef(null), shortBox = useRef(null), anim = useRef(null), shortAnim = useRef(null);
  useEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  const read = () => {
    const item = box.current.getAnimations()[0];
    anim.current = item;
    setSeen(["read", item.playState, typeof item.pending, typeof item.startTime, typeof item.currentTime, item.playbackRate].join(","));
  };
  const mutate = () => {
    const item = anim.current;
    const states = [];
    item.pause(); states.push(item.playState);
    item.play(); states.push(item.playState);
    item.playbackRate = 2; states.push(item.playbackRate);
    item.currentTime = 500; states.push(item.currentTime >= 500 && item.currentTime < 1500);
    item.pause(); item.reverse(); states.push(item.playState);
    item.finish(); states.push(item.playState);
    item.cancel(); states.push(item.playState);
    setSeen("mutate:" + states.join(","));
  };
  const grabShort = () => {
    const item = shortBox.current.getAnimations()[0];
    shortAnim.current = item;
    setSeen("short:" + item.playState);
  };
  const recheckShort = () => setSeen("after:" + shortAnim.current.playState);
  return jsxs("main", { children: [
    jsx("style", { children: "@keyframes fade { from { opacity: 1 } to { opacity: 0.2 } }" }),
    jsx("button", { id: "start", onClick: () => setStep("running"), children: "Start" }),
    jsx("button", { id: "read", onClick: read, children: "Read" }),
    jsx("button", { id: "mutate", onClick: mutate, children: "Mutate" }),
    jsx("button", { id: "short", onClick: () => setShortRun(true), children: "Short" }),
    jsx("button", { id: "grab", onClick: grabShort, children: "Grab" }),
    jsx("button", { id: "recheck", onClick: recheckShort, children: "Recheck" }),
    jsx("div", { id: "box", ref: box, style: step === "running" ? { animation: "fade 2s linear forwards" } : {}, children: "Box" }),
    jsx("div", { id: "short-box", ref: shortBox, style: shortRun ? { animation: "fade 2s linear forwards" } : {}, children: "Short" }),
    jsx("output", { children: seen })
  ] });
}`;
  const { react, address, browser, output } = await openApp(t, "animation-fresh", source);
  const run = async (url, checkScans) => {
    const page = await browser.newPage();
    let watching = false;
    const scans = [];
    if (checkScans) {
      page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
        if (!watching) return;
        const text = typeof payload === "string" ? payload : Buffer.from(payload).toString("utf8");
        for (const prop of ["playState", "pending", "startTime", "currentTime", "playbackRate"]) {
          if (text.includes(`get\\u0000${prop}`) || text.includes(`get\0${prop}`)) scans.push(prop);
        }
      }));
    }
    await page.goto(url);
    await page.locator("body[data-ready]").waitFor();
    await page.click("#start");
    await page.waitForFunction(() => document.getElementById("box").getAnimations().some(item => item.playState === "running"));
    watching = true;
    await page.click("#read");
    await page.waitForFunction(() => document.querySelector("output").textContent.startsWith("read,"));
    watching = false;
    const readOut = await page.locator("output").textContent();
    await page.click("#mutate");
    await page.waitForFunction(() => document.querySelector("output").textContent.startsWith("mutate:"));
    const mutateOut = await page.locator("output").textContent();
    await page.click("#short");
    await page.waitForFunction(() => document.getElementById("short-box").getAnimations().some(item => item.playState === "running"));
    await page.click("#grab");
    await page.waitForFunction(() => document.querySelector("output").textContent.startsWith("short:"));
    const shortOut = await page.locator("output").textContent();
    await page.evaluate(() => document.getElementById("short-box").getAnimations()[0].finish());
    await page.click("#recheck");
    await page.waitForFunction(() => document.querySelector("output").textContent.startsWith("after:"));
    const afterOut = await page.locator("output").textContent();
    await page.close();
    return { readOut, mutateOut, shortOut, afterOut, scans };
  };
  const expected = await run(react, false);
  assert.equal(expected.readOut, "read,running,boolean,number,number,1");
  assert.equal(expected.mutateOut, "mutate:paused,running,2,true,running,finished,idle");
  assert.equal(expected.shortOut, "short:running");
  assert.equal(expected.afterOut, "after:finished");
  const actual = await run(address, !isWasm);
  assert.deepEqual({ readOut: actual.readOut, mutateOut: actual.mutateOut, shortOut: actual.shortOut, afterOut: actual.afterOut },
    { readOut: expected.readOut, mutateOut: expected.mutateOut, shortOut: expected.shortOut, afterOut: expected.afterOut }, output().slice(-1000));
  if (!isWasm) assert.deepEqual(actual.scans, [], `Extra browser scans after getAnimations(): ${actual.scans.join(", ")}`);
});

test("a page works in a browser without touch types, like Firefox on a computer", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "no-touch", `import { useEffect, useRef, useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const [count, setCount] = useState(0), box = useRef(null);
  useEffect(() => { box.current.focus(); document.body.dataset.ready = box.current.tagName; }, []);
  return jsxs("main", { children: [jsx("button", { ref: box, onClick: event => setCount(count + event.detail), children: "n" + count })] });
}`);
  const seen = [];
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.addInitScript(() => { delete window.Touch; delete window.TouchList; delete window.TouchEvent; });
    await page.goto(url);
    await page.waitForSelector("body[data-ready=BUTTON]", { timeout: 10000 }).catch(() => assert.fail(output().slice(-1500)));
    await page.click("button");
    await page.waitForFunction(() => document.querySelector("button").textContent === "n1");
    seen.push(await page.evaluate(() => document.activeElement.textContent));
    await page.close();
  }
  assert.deepEqual(seen, ["n1", "n1"]);
});

test("a frame reads the animations as they were when it was asked for", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "frame-animations", `import { useEffect, useRef, useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
const looks = { run: { animation: "leave 300ms" }, plain: {}, zero: { animation: "leave 0s" }, endless: { animation: "leave 300ms infinite" }, finish: { animation: "leave 300ms" }, cancel: { animation: "leave 300ms" }, none: { animation: "leave 300ms" }, hidden: { animation: "leave 300ms" }, move: { transition: "opacity 300ms", opacity: 0.2 } };
export function App() {
  const [mode, setMode] = useState("idle"), box = useRef(null);
  const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
  useEffect(() => document.body.setAttribute("data-ready", "yes"), []);
  useEffect(() => {
    if (mode === "idle") return;
    requestAnimationFrame(() => {
      const node = box.current, first = node.getAnimations()[0];
      log(node.getAnimations().map(item => item.playState).join() || "nothing");
      if (mode === "finish" || mode === "cancel") { first[mode](); log(first.playState + node.getAnimations().length); return; }
      if (mode === "none") { node.style.animation = "none"; log(String(node.getAnimations().length)); return; }
      if (mode === "hidden") { node.style.display = "none"; log(String(node.getAnimations().length)); return; }
      for (const type of ["animationend", "transitionend"]) node.addEventListener(type, () => log(type));
    });
  }, [mode]);
  return jsxs("main", { children: [jsx("style", { children: "@keyframes leave { to { opacity: 0 } }" }), ...Object.keys(looks).map(name => jsx("button", { id: name, onClick: () => setMode(name), children: name }, name)), jsx("div", { ref: box, style: { opacity: 1, ...looks[mode] }, children: "Box" }, "box")] });
}`);
  const read = async (url, mode, delay) => {
    const page = await browser.newPage();
    if (delay) await page.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), delay)); });
    await page.goto(url);
    await page.locator("body[data-ready]").waitFor();
    await page.click("#" + mode);
    await page.waitForTimeout(delay ? 5000 : 900);
    const seen = await page.getAttribute("body", "data-log");
    await page.close();
    return seen;
  };
  const modes = ["run", "plain", "zero", "endless", "finish", "cancel", "none", "hidden", "move"];
  const all = (url, delay) => Promise.all(modes.map(async mode => [mode, await read(url, mode, delay)]));
  const expected = Object.fromEntries(await all(react, 0));
  assert.deepEqual([expected.run, expected.plain, expected.move], ["running animationend ", "nothing ", "running transitionend "]);
  assert.deepEqual(Object.fromEntries(await all(address, 220)), expected, output().slice(-1500));
});
