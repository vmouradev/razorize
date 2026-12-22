import assert from "node:assert/strict";
import test from "node:test";
import { readHtmlComponents } from "./html-reader.js";

const id = "ui.html";
const intro = 'import html from "./ui.html"; const doc = new DOMParser().parseFromString(html, "text/html");\n' +
  "const make = name => doc.getElementById(name).content.firstElementChild.cloneNode(true);\n";
const markup = `<template id="toggle-button"><button aria-expanded="false" class="b">Open</button></template>
<template id="panel"><div hidden>Text</div></template><template id="box"><section></section></template>`;

function read(html, script, options) {
  const units = script === undefined ? [] : [{ id: "ui.js", text: script, imports: new Map([["./ui.html", id]]) }];
  const [{ document }] = readHtmlComponents([{ id, text: html }], units, options);
  return document;
}

const find = (document, name) => document.components.find(item => item.exportName === name);
const codes = document => [...new Set(document.components.flatMap(item => item.diagnostics.map(({ code }) => code)))];
const wire = (handler, before = "") => intro + `const button = make("toggle-button"); const panel = make("panel"); const box = make("box");
  ${before}
  button.addEventListener("click", ${handler});
  box.append(button, panel); document.body.append(box);`;

function assertRefused(script, code = "unsupported-script") {
  const document = read(markup, script);
  assert.deepEqual(codes(document), [code], script);
  assert.equal(document.components.length, 3);
}

test("templates and fragments keep attributes, text, slots and SVG names", () => {
  const document = read(`<template id="field"><label class="a" for="x">Nome <b>*</b></label><input id="x" disabled value="">
    <svg viewBox="0 0 1 1"><use xlink:href="#g"/></svg><slot>vazio</slot></template>`);
  const [field] = document.components;
  assert.equal(field.exportName, "Field");
  assert.deepEqual(field.diagnostics, []);
  const [label, input] = field.content;
  assert.deepEqual(label.attributes.map(({ name, kind, value }) => [name, kind, value.value]), [["class", "text", "a"], ["for", "text", "x"]]);
  assert.deepEqual(label.children.map(item => item.text ?? item.tagName), ["Nome ", "b"]);
  assert.deepEqual(input.attributes.map(({ name, kind, value }) => [name, kind, value.kind]),
    [["id", "text", "literal-text"], ["disabled", "flag", "literal-flag"], ["value", "text", "empty"]]);
  const svg = field.content.find(item => item.tagName === "svg");
  assert.equal(svg.namespace, "svg");
  assert.equal(svg.attributes[0].name, "viewBox");
  assert.equal(svg.children[0].attributes[0].name, "xlink:href");
  assert.equal(field.content.at(-1).kind, "slot");
  assert.equal(field.content.at(-1).fallback[0].text, "vazio");
  assert.equal(label.span.startLine, 1);
  assert.equal(svg.span.startLine, 2);
  assert.deepEqual(read('<template id="1-a"><i></i></template>').components.map(item => item.exportName), ["Ui1A"]);
  const [fragment] = read("<p>one</p>\n<p>two</p>").components;
  assert.equal(fragment.exportName, "Ui");
  assert.equal(fragment.content.filter(item => item.tagName === "p").length, 2);
});

test("a click that alternates the page becomes state shared by every changed element", () => {
  const document = read(markup, wire(`() => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    button.textContent = panel.hidden ? "Open" : "Close";
    button.classList.toggle("on", !panel.hidden);
    document.dispatchEvent(new CustomEvent("panel-toggle", { detail: !panel.hidden }));
  }`));
  assert.deepEqual(codes(document), []);
  const box = find(document, "Box");
  assert.deepEqual(box.states.map(({ name, initial }) => [name, initial.value]), [["active", false]]);
  assert.deepEqual(box.parameters.map(({ name, kind }) => [name, kind]), [["onPanelToggle", "flag-event"]]);
  const [button, panel] = box.content[0].children;
  assert.equal(panel.kind, "element");
  const { condition, whenTrue, whenFalse } = panel.attributes[0].value.expression;
  assert.deepEqual([condition.name, whenTrue.value, whenFalse.value], ["active", false, true]);
  const values = Object.fromEntries(button.attributes.map(item => [item.name,
    [item.value.expression.whenTrue.value, item.value.expression.whenFalse.value]]));
  assert.deepEqual(values, { "aria-expanded": ["true", "false"], class: ["b on", "b"] });
  assert.deepEqual([button.children[0].expression.whenTrue.value, button.children[0].expression.whenFalse.value], ["Close", "Open"]);
  assert.deepEqual([button.events[0].name, button.events[0].toggle, button.events[0].handlerParameter], ["click", "active", "onPanelToggle"]);
  assert.equal(find(document, "Panel").content[0].attributes[0].value.kind, "literal-flag");
});

test("equivalent handler styles produce the same component", () => {
  const strip = document => JSON.stringify(find(document, "Box"), (key, value) => key === "span" ? undefined : value);
  const reference = strip(read(markup, wire("() => { panel.hidden = !panel.hidden; }")));
  for (const script of [
    wire("() => { if (panel.hidden) { panel.hidden = false; } else { panel.hidden = true; } }"),
    wire("() => { open = !open; panel.hidden = !open; }", "let open = false;"),
    wire("function () { flip(panel); }", "function flip(target) { target.toggleAttribute('hidden'); }"),
    wire("() => { let next = false; next = !panel.hidden; panel.hidden = next; }")
  ]) assert.equal(strip(read(markup, script)), reference, script);
});

test("page scripts, loading events and plain events are understood", () => {
  const inline = read(`<button id="save">Save</button><script>document.addEventListener("DOMContentLoaded", () => {
    const save = document.querySelector("#save"); save.addEventListener("click", () => save.dispatchEvent(new Event("saved"))); });</script>`);
  assert.deepEqual(codes(inline), []);
  const [component] = inline.components;
  assert.deepEqual(component.parameters.map(({ name, kind }) => [name, kind]), [["onSaved", "event"]]);
  assert.deepEqual(component.content.map(item => item.tagName), ["button"]);
  const composed = read(markup, intro + 'const box = make("box"); box.append(make("panel"), make("panel")); box.id = "a"; document.body.append(box);');
  assert.deepEqual(find(composed, "Box").content[0].children.map(item => item.kind), ["component", "component"]);
});

test("independent states stay separate and duplicated instances receive their own component", () => {
  const document = read(markup, intro + `const group = name => { const button = make("toggle-button"); const panel = make("panel"); const box = make("box");
      button.addEventListener("click", () => { panel.hidden = !panel.hidden; }); box.append(button, panel); return box; };
    const first = group("a"); const second = group("b"); document.body.append(first, second);`);
  assert.deepEqual(codes(document), []);
  assert.deepEqual(document.components.map(item => item.exportName), ["ToggleButton", "Panel", "Box", "Box2"]);
  const pair = read(markup, wire("() => { panel.hidden = !panel.hidden; }",
    'const other = make("toggle-button"); other.addEventListener("click", () => { other.classList.toggle("on"); }); box.append(other);'));
  assert.deepEqual(find(pair, "Box").states.map(item => item.name), ["active", "active2"]);
});

test("mutations and scripts that need execution are refused for every component they can reach", () => {
  for (const handler of [
    "() => { panel.innerHTML = '<b/>'; }", "() => { panel.style.color = 'red'; }", "() => { fetch('/x'); }",
    "event => { event.target.hidden = true; }", "async () => { panel.hidden = !panel.hidden; }",
    "() => { setTimeout(() => { panel.hidden = true; }, 5); }", "() => { panel.hidden = Math.random() > 0.5; }",
    "() => { for (const item of [panel]) item.hidden = true; }", "() => { panel.onclick = null; }",
    "() => { document.dispatchEvent(new CustomEvent('x', { detail: panel.hidden })); }", "() => {}",
    "() => { flip(); }"
  ]) assertRefused(wire(handler, "const flip = () => flip();"));
  assertRefused(wire("() => { panel.remove(); }"));
  assertRefused(wire("() => { box.append(make('panel')); }"));
  assertRefused(wire("() => { box.append(panel); }"), "dom-mutation");
  assertRefused(wire("() => { panel.hidden = false; }"), "unsupported-state-change");
  assertRefused(wire("() => { button.textContent = button.textContent + '!'; }"), "unsupported-state-change");
  assertRefused(wire("() => { button.toggleAttribute('data-on'); }"), "unsupported-state-change");
  assertRefused(wire("() => { panel.hidden = !panel.hidden; button.textContent = panel.hidden ? 'A' : 'B'; }"), "unsupported-state-change");
  assertRefused(wire("() => { panel.hidden = !panel.hidden; }",
    "button.addEventListener('focus', () => { if (panel.hidden) button.dispatchEvent(new Event('x')); });"), "unsupported-state-change");
  assertRefused(intro + "make('missing').hidden = true;", "missing-element");
  assertRefused(intro + "while (true) {}");
  assertRefused(intro + "const x = ;", "invalid-syntax");
  assertRefused('import { helper } from "./helper.js";\n' + intro);
});

test("handlers that disagree about a shared state are refused", () => {
  assertRefused(wire("() => { panel.hidden = !panel.hidden; }",
    "const other = make('toggle-button'); box.append(other); other.addEventListener('click', () => { panel.hidden = !panel.hidden; other.classList.toggle('on'); });"),
  "unsupported-state-change");
  const shared = read(markup, wire("() => { panel.hidden = !panel.hidden; }",
    "const other = make('toggle-button'); box.append(other); other.addEventListener('click', () => { panel.hidden = !panel.hidden; });"));
  assert.deepEqual(codes(shared), []);
  assert.equal(find(shared, "Box").states.length, 1);
  const plain = read(markup, wire("() => { panel.classList.toggle('on'); }"));
  assert.deepEqual(codes(plain), []);
  const { whenTrue, whenFalse } = find(plain, "Box").content[0].children[1].attributes.find(item => item.name === "class").value.expression;
  assert.deepEqual([whenTrue.value, whenFalse.value], ["on", ""]);
});

test("inline handlers, embedded styles and loose page markup are reported", () => {
  const inline = read('<button onclick="go()">x</button>');
  assert.equal(inline.components[0].content[0].attributes[0].value.diagnostic.code, "inline-handler");
  const page = read("<!doctype html><html><body><style>p{}</style><main id=app></main><p>loose</p><template><i/></template></body></html>");
  assert.deepEqual(page.diagnostics.map(item => item.code), ["unsupported-style", "unnamed-template", "page-markup"]);
  assert.deepEqual(page.components, []);
  const nested = read('<template id="a"><b></b><script>go()</script></template>').components[0];
  assert.deepEqual(nested.content.map(item => item.tagName), ["b", "script"]);
  assert.deepEqual(read('<p>x</p><script src="https://x.test/a.js"></script>').diagnostics.map(item => item.code), ["unsupported-script"]);
  const twice = read('<button id="a">x</button><script>document.getElementById("a").hidden = true;</script><script>document.getElementById("a").hidden = false;</script>');
  assert.deepEqual(codes(twice), ["unsupported-script"]);
});
