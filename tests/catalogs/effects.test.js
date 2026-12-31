import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { openApp } from "./script-app.js";

const source = `
import { Activity, Fragment, createContext, createElement, useContext, forwardRef, useCallback, useEffect, useImperativeHandle, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { jsx, jsxs } from "react/jsx-runtime";
const Plain = forwardRef(({ mark, other }) => mark + "-" + other);
Plain.defaultProps = { mark: "padrao", other: "outro" };
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const Watch = ({ name, value, children }) => {
  useInsertionEffect(() => { log("i" + name); }, []);
  useLayoutEffect(() => { log("l" + name + value); return () => log("cl" + name + value); }, [value]);
  useEffect(() => { log("e" + name + value); return () => log("ce" + name + value); }, [value]);
  return jsxs("span", { children: [name, value, children] });
};
const Timer = () => { const [ticks, setTicks] = useState(0); useEffect(() => { if (ticks === 3) return; const id = setTimeout(() => setTicks(ticks + 1), 20); return () => clearTimeout(id); }, [ticks]); return jsx("output", { id: "ticks", children: ticks }); };
const Focus = forwardRef((props, ref) => { const input = useRef(null); useImperativeHandle(ref, () => ({ focus: () => input.current.focus(), width: () => input.current.getBoundingClientRect().width }), []); return jsx("input", { id: "alvo", ref: input, style: { width: 120, padding: 0, border: 0 } }); });
const store = { value: "a", listeners: new Set(), set(value) { store.value = value; store.listeners.forEach(item => item()); } };
const subscribe = listener => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; };
const Stored = () => jsx("output", { id: "loja", children: useSyncExternalStore(subscribe, () => store.value, () => "servidor") });
const Upper = () => { const [text, setText] = useState(""); return jsx("input", { id: "maiuscula", value: text, onChange: event => setText(event.target.value.toUpperCase().slice(0, 12)) }); };
const Keys = () => {
  const [last, setLast] = useState("-");
  const node = useRef(null);
  useEffect(() => { const listen = event => setLast(event.key + event.target.id); document.addEventListener("keydown", listen); return () => document.removeEventListener("keydown", listen); }, []);
  return jsx("output", { id: "tecla", ref: node, children: last });
};
const Order = () => { const [list, setList] = useState([]); const add = name => () => setList(items => [...items, name]);
  return jsxs("div", { onMouseDownCapture: add("pai"), onMouseDown: add("sobe"), children: [jsx("button", { id: "ordem", onMouseDown: event => { event.preventDefault(); add("filho")(); }, children: "ordem" }), jsx("output", { id: "lista", children: list.join() })] }); };
const Radios = () => jsxs("div", { children: ["x", "y"].map(value => jsx("input", { type: "radio", id: "fixo-" + value, name: "fixo", value, checked: value === "x", onChange: () => {} }, value)) });
const Floating = () => {
  const [target, setTarget] = useState(null), [items, setItems] = useState(["um"]), [heard, setHeard] = useState([]), [place, setPlace] = useState("-");
  const anchor = useRef(null);
  const hear = name => () => setHeard(list => [...list, name]);
  useEffect(() => { const node = document.createElement("section"); node.id = "destino"; document.body.append(node); setTarget(node); return () => node.remove(); }, []);
  const measure = useCallback(async node => {
    if (!node) return;
    const inside = node.parentNode.id;
    const { width } = await Promise.resolve(node.getBoundingClientRect());
    await new Promise(done => setTimeout(done, 5));
    setPlace([inside, width, this === undefined].join("/"));
  }, []);
  return jsxs("div", { id: "origem", onClick: hear("origem"), children: [
    target && createPortal(jsxs(Fragment, { children: [
      jsx("i", { ref: measure, style: { display: "inline-block", width: 21 } }), items.map(item => jsx("b", { children: item }, item)),
      items.length > 1 && createPortal(jsx("button", { id: "dentro", onClick: hear("dentro"), children: "dentro" }), document.body, "chave"),
      jsx("button", { id: "mais", onClick: () => setItems(list => ["antes" + list.length, ...list, "depois" + list.length]), children: "mais" }),
      jsx("button", { id: "parar", onClick: event => { event.stopPropagation(); hear("parar")(); }, children: "parar" }), items.length > 3 && jsx("em", { children: "fim" })] }), target),
    jsx("output", { id: "ouvidos", ref: anchor, children: heard.join() }), jsx("output", { id: "lugar", children: place })] });
};
const Caret = () => {
  const [text, setText] = useState("");
  const change = event => {
    const { target } = event, { value, selectionStart } = target, next = value.replace(/\\D/g, "");
    target.value = next;
    target.focus();
    target.setSelectionRange(selectionStart, selectionStart);
    setText(next + (target.selectionStart === selectionStart && value.length === selectionStart ? "" : "!"));
  };
  return jsxs("div", { children: [jsx("input", { id: "cursor", value: text, onKeyDown: () => {}, onChange: change }), jsx("input", { id: "seguinte" }), jsx("output", { id: "digitado", children: text })] });
};
const Line = ({ name }) => { const [count, setCount] = useState(0); useEffect(() => () => log("fim" + name), []); return jsx("button", { className: "linha", onClick: () => setCount(count + 1), children: name + count }); };
const First = () => { const [text] = useState("um"); return jsx("output", { id: "troca", children: text }); };
const Second = () => { const ref = useRef("dois"); return jsx("output", { id: "troca", children: ref.current }); };
const Keyed = () => { const [items, setItems] = useState(["x", "y", "z"]); return jsxs("div", { children: [jsx("button", { id: "tirar", onClick: () => setItems(items.slice(1).reverse()), children: "tirar" }), jsx("output", { id: "linhas", children: items.map(item => jsx(Line, { name: item }, item)) }), items.length > 2 ? jsx(First, {}) : jsx(Second, {})] }); };
const Fold = () => {
  const box = useRef(null); const [state, setState] = useState("fechado");
  const end = event => { if (event.target === box.current && event.propertyName === "height") setState(event.propertyName + " fim"); };
  return jsxs("div", { children: [jsx("button", { id: "dobrar", onClick: () => { box.current.style.height = "40px"; box.current.style.opacity = "0.5"; }, children: "dobrar" }), jsx("div", { ref: box, onTransitionEnd: end, style: { height: 10, opacity: 1, transition: "height 40ms, opacity 40ms" } }), jsx("output", { id: "dobra", children: state })] });
};
const Drag = () => {
  const [state, setState] = useState("solto"), box = useRef(null);
  useEffect(() => { const node = box.current; const up = () => { document.removeEventListener("mouseup", up); setState(value => value + " soltou"); }; const down = () => { setState("preso"); document.addEventListener("mouseup", up); }; node.addEventListener("mousedown", down); return () => node.removeEventListener("mousedown", down); }, []);
  return jsx("output", { id: "arraste", ref: box, children: state });
};
const Away = () => {
  const [open, setOpen] = useState(false), box = useRef(null), now = useRef(false); now.current = open;
  useEffect(() => { const away = event => { if (now.current && !event.composedPath().includes(box.current)) setOpen(false); }; document.addEventListener("mousedown", away); return () => document.removeEventListener("mousedown", away); }, []);
  return jsxs("div", { children: [jsx("label", { id: "rotulo", htmlFor: "campo", onMouseDown: () => {}, children: "rotulo" }), jsx("input", { id: "campo", ref: box, onFocus: () => {}, onClick: () => setOpen(!open) }), jsx("output", { id: "aberto", children: open ? "aberto" : "fechado" })] });
};
const Shared = () => {
  const [heard, setHeard] = useState(""), [kept, setKept] = useState(0);
  useEffect(() => { const hear = event => { const at = event.currentTarget === document ? "d" : event.currentTarget === window ? "w" : "?"; setHeard(value => value + at); document.removeEventListener("apito", hear); }; document.addEventListener("apito", hear); window.addEventListener("apito", hear); return () => window.removeEventListener("apito", hear); }, []);
  return jsxs("div", { children: [jsx("button", { id: "apitar", onClick: () => { document.dispatchEvent(new CustomEvent("apito", { bubbles: true })); setKept(kept + 1); }, children: "apitar" }), jsx("output", { id: "apitos", children: heard + kept })] });
};
const Slide = () => {
  const [at, setAt] = useState(0), box = useRef(null), held = useRef(false), frame = useRef(0);
  useEffect(() => {
    const move = event => { const x = event.clientX; cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(() => { if (held.current) setAt(Math.round(x - box.current.getBoundingClientRect().left)); }); };
    const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); };
    const down = event => { document.addEventListener("mousemove", move); document.addEventListener("mouseup", up); move(event); };
    const node = box.current; node.addEventListener("mousedown", down); return () => node.removeEventListener("mousedown", down);
  }, []);
  return jsx("div", { id: "trilho", ref: box, onMouseDownCapture: () => { held.current = true; }, onMouseUpCapture: () => { held.current = false; }, style: { width: 200, height: 10 }, children: jsx("output", { id: "posicao", children: at }) });
};
const Hold = () => {
  const [seen, setSeen] = useState(""), one = useRef(null);
  return jsxs("div", { onKeyDownCapture: () => { const at = document.activeElement.id; setSeen(value => value + at + " "); if (!at) one.current.focus(); }, children: [jsx("button", { id: "segura-1", ref: one, children: "1" }), jsx("button", { id: "segura-2", children: "2" }), jsx("output", { id: "segurado", children: seen })] });
};
const Counted = () => { const [count, setCount] = useState(0); return jsx("button", { id: "contar", onClick: () => setCount(count + 1), children: count }); };
const Unwrapped = () => { const [on, setOn] = useState(false); return jsxs("div", { children: [jsx("output", { id: "contado", children: jsx(Wrapper, { on }) }), jsx("button", { id: "embrulhar", onClick: () => setOn(!on), children: "embrulhar" })] }); };
const Wrapper = ({ on }) => on ? jsx(Fragment, { children: jsx(Counted, {}) }) : jsx(Counted, {});
const Tidy = () => { const [text, setText] = useState("a"); return jsx("textarea", { id: "arrumar", value: text, onChange: event => setText(event.target.value), onBlur: () => setText(value => "[" + value + "]") }); };
const Nested = () => {
  const box = useRef(null), [seen, setSeen] = useState("");
  useEffect(() => { const outer = () => {}; document.addEventListener("keydown", outer); window.addEventListener("keydown", outer); return () => { document.removeEventListener("keydown", outer); window.removeEventListener("keydown", outer); }; }, []);
  return jsxs("div", { id: "camada", ref: box, onKeyDownCapture: event => { const size = box.current.scrollHeight >= 0 && event.target.matches("#na-camada"); const own = event.currentTarget === box.current; setSeen(value => value + (size && own ? "s" : "n")); }, children: [jsx("button", { id: "na-camada", children: "camada" }), jsx("output", { id: "alvos", children: seen })] });
};
const Slow = ({ at }) => { for (const end = Date.now() + 1300; Date.now() < end;); return jsx("input", { id: "demorado", ref: at }); };
const Late = () => { const [open, setOpen] = useState(false), field = useRef(null); return jsxs("div", { children: [jsx("button", { id: "demorar", onClick: () => { setOpen(!open); setTimeout(() => field.current?.focus(), 0); }, children: "demorar" }), open && jsx(Slow, { at: field })] }); };
const Hint = () => {
  const [open, setOpen] = useState(false), box = useRef(null), timer = useRef(0);
  useEffect(() => {
    const node = box.current, enter = () => { timer.current = setTimeout(() => setOpen(true), 50); }, leave = () => { clearTimeout(timer.current); if (open) setOpen(false); };
    node.addEventListener("mouseenter", enter); node.addEventListener("mouseleave", leave);
    return () => { node.removeEventListener("mouseenter", enter); node.removeEventListener("mouseleave", leave); };
  }, [open]);
  return jsx("output", { id: "dica", ref: box, style: { display: "block", width: 100, height: 20 }, children: open ? "aberta" : "fechada" });
};
const Balloon = () => { const [target, setTarget] = useState(null); useEffect(() => setTarget(document.body), []); return jsx("svg", { id: "desenho", width: 20, height: 20, children: jsxs("g", { children: [jsx("circle", { r: 5 }), target && createPortal(jsx("div", { id: "balao", onClick: () => {}, style: { width: 30, height: 10 }, children: "balao" }), target)] }) }); };
const Mode = createContext("a");
const Still = () => { const count = useRef(0); count.current++; return jsx("output", { id: "parado", children: count.current }); };
const Reader = () => jsx("output", { id: "contexto", children: useContext(Mode) });
const Paint = () => { const [seen, setSeen] = useState(""); return jsxs("div", { style: { position: "fixed", top: 0, right: 80 }, children: [jsx("button", { id: "pintar", onClick: () => requestAnimationFrame(() => { const before = window.quadros; requestAnimationFrame(() => setSeen(String(window.quadros > before))); }), children: "pintar" }), jsx("output", { id: "pintado", children: seen })] }); };
const Many = () => { const [read, setRead] = useState(""), [seen, setSeen] = useState("");
  const measure = () => { const items = [...document.querySelectorAll("#muitos i")]; setRead(items.length + items.at(-1).title); const observer = new ResizeObserver(entries => { setSeen(entries.length + entries.at(-1).target.tagName); observer.disconnect(); }); items.forEach(item => observer.observe(item)); };
  return jsxs("div", { style: { position: "fixed", top: 0, right: 160 }, children: [jsx("button", { id: "contar-muitos", onClick: measure, children: "muitos" }), jsx("output", { id: "lidos", children: read }), jsx("output", { id: "observados", children: seen }), jsx("p", { id: "muitos", style: { height: 1, overflow: "hidden" }, children: Array.from({ length: 300 }, (_, index) => jsx("i", { title: "ação 😀 " + index, style: { display: "block" }, children: "x" }, index)) })] }); };
const Supply = createContext(null);
const Leaf = () => jsx("output", { id: "folha", children: useContext(Supply).count });
const Between = () => { const count = useRef(0); count.current++; return jsxs("p", { children: [jsx("output", { id: "meio", children: count.current }), jsx(Leaf, {})] }); };
const Entry = ({ id }) => jsx("li", { children: useContext(Supply).names[id].toUpperCase() });
const Supplier = ({ children }) => { const [count, setCount] = useState(0), names = Object.fromEntries((count > 1 ? "a" : "abcdefghijkl").split("").map(id => [id, id])); return jsxs("div", { style: { position: "fixed", top: 0, right: 0 }, children: [jsx("button", { id: "fornecer", onClick: () => setCount(count + 1), children: count }), jsxs(Supply, { value: { count, names }, children: [children, jsx("ul", { id: "nomes", children: Object.keys(names).map(id => jsx(Entry, { id }, id)) })] })] }); };
const Frame = ({ still, reader }) => { const [count, setCount] = useState(0); return jsxs("div", { children: [jsx("button", { id: "refazer", onClick: () => setCount(count + 1), children: count }), still, jsx(Mode, { value: count > 1 ? "b" : "a", children: reader })] }); };
const Picks = () => { const [list, setList] = useState([]); return jsxs("div", { children: [["p1", "p2", "p3"].map(id => jsx("button", { id, onClick: () => setList([...list, id]), children: id }, id)), jsx("output", { id: "escolhas", children: list.join() })] }); };
const Outside = () => {
  const [keys, setKeys] = useState([]), [open, setOpen] = useState(false), [node, setNode] = useState(null), [size, setSize] = useState("-");
  const box = useRef(null);
  const [taken, setTaken] = useState(() => () => "nada");
  let late;
  if (node && taken.of !== node) { const next = () => late; next.of = node; setTaken(() => next); }
  late = node ? node.tagName + node.hasAttribute("id") : "sem";
  const seen = useMemo(() => node ? [node.hasAttribute("data-dono"), node.closest("#fora").id, getComputedStyle(node).display].join("/") : "-", [node]);
  useEffect(() => {
    if (!open) return;
    const close = event => { if (!event.composedPath().includes(box.current)) setOpen(false); };
    const tag = document.createElement("style");
    tag.setAttribute("type", "text/css");
    tag.appendChild(document.createTextNode("#fora { --trava: 3px; padding-left: 7px }"));
    document.head.appendChild(tag);
    document.addEventListener("keydown", close);
    document.addEventListener("mousedown", close);
    return () => { tag.parentNode.removeChild(tag); document.removeEventListener("keydown", close); document.removeEventListener("mousedown", close); };
  }, [open]);
  useLayoutEffect(() => { if (!open) return; Object.assign(box.current.style, { width: "40px" }); const before = box.current.offsetWidth; box.current.style.width = "55px"; setSize([before, box.current.offsetWidth, getComputedStyle(box.current).width, getComputedStyle(document.querySelector("#fora")).getPropertyValue("--trava")].join("/")); }, [open]);
  return jsxs("div", { id: "fora", onKeyDown: event => { const { key, defaultPrevented } = event; setKeys(list => [...list, key + defaultPrevented]); }, children: [jsx("output", { id: "teclas", children: keys.join() }), jsx("button", { id: "abrir", onClick: () => setOpen(true), children: "abrir" }),
    open && jsxs("div", { ref: box, style: { color: node ? "red" : "blue", height: 30 }, onKeyDown: event => { if (event.key === "ArrowDown") box.current.querySelectorAll("button")[event.target.id === "um" ? 1 : 0].focus(); }, children: [jsx("button", { id: "um", ref: setNode, "data-dono": "", children: "um" }), jsx("button", { id: "dois", onKeyDown: event => { if (event.key === "a") event.stopPropagation(); if (event.key === "b") event.preventDefault(); }, children: "dois" })] }),
    createPortal(open && jsx("p", { id: "tarde", children: "tarde" }), document.body), jsx("output", { id: "sobra", children: createElement(Plain, { mark: undefined, other: "dado" }) }), jsx("output", { id: "visto", children: seen }), jsx("output", { id: "guardado", onClick: event => { event.currentTarget.textContent.length && setSize(String(taken())); }, children: "ver" }), jsx("output", { id: "medida", children: size }), jsx("output", { id: "aberto", children: String(open) })] });
};
const Visit = () => {
  const [seen, setSeen] = useState(""), box = useRef(null), inside = useRef(null);
  const [stand] = useState(() => { let made = null; const real = () => { if (!made) { made = document.createElement("div"); made.className = "real"; document.body.append(made); } return made; };
    return new Proxy({}, { get: (_, name) => { if (name === "nodeType") return 1; const value = real()[name]; return typeof value === "function" ? value.bind(real()) : value; } }); });
  useEffect(() => {
    const sheet = document.createElement("style"), marks = [];
    sheet.setAttribute("data-a", "1"); marks.push(sheet.getAttribute("data-a")); sheet.setAttribute("data-a", "2"); marks.push(sheet.getAttribute("data-a")); sheet.dataset.a = "3"; marks.push(sheet.getAttribute("data-a")); sheet.id = "x"; marks.push(sheet.getAttribute("id")); sheet.removeAttribute("data-a"); marks.push(sheet.hasAttribute("data-a"));
    const filter = node => node.id === "pula" ? 3 : node.id === "corta" ? 2 : 1, names = [];
    const visit = (shown, moves) => { const walker = document.createTreeWalker(box.current, shown, { acceptNode: filter }); for (const move of moves.split(" ")) { const node = walker[move](); names.push(node ? node.id || node.nodeValue : "-"); } };
    visit(1, "firstChild firstChild nextSibling nextSibling previousSibling parentNode parentNode lastChild previousNode");
    visit(4, "nextNode nextNode nextNode nextNode previousNode previousNode previousNode");
    setSeen(marks.join() + names.join() + inside.current.parentNode.className + [...document.querySelectorAll(".texto")].map(item => item.value));
  }, []);
  return jsxs("div", { style: { position: "fixed", top: 0, right: 240 }, children: [jsx("div", { ref: box, hidden: true, children: jsxs("ul", { id: "lista-a", children: [jsx("li", { id: "pula", children: jsx("b", { id: "neto", children: "n" }) }), jsx("li", { id: "corta", children: jsx("b", { id: "nunca", children: "x" }) }), jsx("li", { id: "fica", children: "f" })] }) }), createPortal(jsx("i", { ref: inside }), stand), jsx("textarea", { className: "texto", hidden: true, value: undefined, defaultValue: undefined, readOnly: true, children: "dentro do campo" }), jsx("textarea", { className: "texto", hidden: true, defaultValue: "padrao", readOnly: true }), jsx("output", { id: "visita", children: seen })] });
};
export function App() {
  const [step, setStep] = useState(0);
  const [size, setSize] = useState(0);
  const field = useRef(null);
  const measure = useCallback(node => { if (node) setSize(node.offsetWidth); log(node ? "r+" : "r-"); }, []);
  return jsxs("main", { children: [
    jsx("button", { id: "passo", onClick: () => setStep(step + 1), children: "passo" }),
    jsx(Watch, { name: "a", value: step }), jsx(Watch, { name: "b", value: 0, children: jsx(Watch, { name: "c", value: step }) }),
    step < 2 && jsx(Watch, { name: "d", value: 0, children: jsx(Watch, { name: "e", value: 0, children: jsx("i", { ref: measure, style: { display: "inline-block", width: 37 } }) }) }),
    jsx(Activity, { mode: step === 1 ? "visible" : "hidden", children: jsx("p", { id: "oculto", children: jsx(Watch, { name: "h", value: 0 }) }) }),
    jsx("output", { id: "tamanho", children: size }), jsx(Timer, {}), jsx(Focus, { ref: field }), jsx("button", { id: "focar", onClick: () => { field.current.focus(); setSize(field.current.width()); }, children: "focar" }),
    jsx(Stored, {}), jsx("button", { id: "guardar", onClick: () => store.set("b"), children: "guardar" }), jsx(Upper, {}), jsx(Keys, {}), jsx(Order, {}), jsx(Radios, {}), jsx(Outside, {}), jsx(Picks, {}), jsx(Keyed, {}), jsx(Fold, {}), jsx(Drag, {}), jsx(Away, {}), jsx(Shared, {}), jsx(Slide, {}), jsx(Visit, {}), jsx(Hold, {}), jsx(Unwrapped, {}), jsx(Tidy, {}), jsx(Nested, {}), jsx(Late, {}), jsx(Hint, {}), jsx(Balloon, {}), jsx(Paint, {}), jsx(Many, {}), jsx(Supplier, { children: jsx(Between, {}) }), jsx(Frame, { still: jsx(Still, {}), reader: jsx(Reader, {}) }), jsx(Caret, {}), step < 3 && jsx(Floating, {}) ] });
}`;
test("translated effects, refs and events act on the browser like the original", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "effects", source);

  async function run(url, target) {
    const page = await browser.newPage();
    const errors = [], states = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !message.text().includes("favicon") && errors.push(message.text()));
    const read = async name => {
      for (const limit = Date.now() + 10000; target && Date.now() < limit && !isDeepStrictEqual(await snapshot(), target[states.length][1]);) await page.waitForTimeout(50);
      await page.waitForTimeout(400);
      states.push([name, await snapshot()]);
      if (target) assert.deepEqual([...states.at(-1), errors], [...target[states.length - 1], []], output());
      await page.evaluate(() => document.body.removeAttribute("data-log"));
    };
    const snapshot = () => page.evaluate(() => { const log = ["ih "].reduce((text, late) => text?.includes(late) ? text.replace(late, "") + late : text, document.body.getAttribute("data-log"));
        return { log, focus: document.activeElement.id, text: [...document.querySelectorAll("output")].map(item => item.id + "=" + item.textContent).join(" "), shown: getComputedStyle(document.querySelector("#oculto")).display, value: document.querySelector("#maiuscula").value, area: document.querySelector("#arrumar").value, balloon: [document.querySelector("#balao")?.namespaceURI, document.querySelector("#balao")?.offsetWidth, document.querySelector("#desenho circle")?.namespaceURI], checked: document.querySelector("#fixo-x").checked,
          portal: document.querySelector("#destino")?.innerHTML.replace(/<script-portal.*?<\/script-portal>|<!--.*?-->| _bl_[^ >]*| style="[^"]*"/g, ""), outside: [...document.body.children].filter(item => item.id).map(item => item.id).filter(id => id !== "root"), kept: [...document.querySelectorAll("#fora > div")].map(item => [item.offsetWidth, item.offsetHeight, getComputedStyle(item).color].join()), nested: document.querySelector("#dentro")?.parentNode === document.body }; });
    await page.goto(url);
    await page.waitForSelector("main", { timeout: 10000 }).catch(error => { throw new Error([error.message, ...errors, output()].join("\n")); });
    await read("mount");
    await page.click("#passo"); await read("update");
    await page.click("#passo"); await read("unmount");
    await page.click("#focar"); await read("focus");
    await page.click("#guardar"); await read("store");
    await page.click("#maiuscula"); await page.keyboard.type("texto bem rapido", { delay: 20 }); await read("typing");
    await page.click("#ordem"); await read("order");
    await page.click("#fixo-y"); await read("radio");
    await page.evaluate(async () => { for (const id of ["p1", "p2", "p3"]) { document.getElementById(id).click(); await new Promise(done => setTimeout(done)); } }); await read("picks");
    await page.click(".linha >> nth=1"); await page.waitForTimeout(100); await page.click("#tirar"); await read("keyed");
    await page.click("#dobrar"); await read("transition");
    await page.click("#arraste"); await read("press and release");
    await page.click("#rotulo"); await read("event order");
    await page.click("#apitar"); await read("shared listener"); await page.click("#apitar"); await read("shared listener again");
    const rail = await page.locator("#trilho").boundingBox(); await page.mouse.move(rail.x + 10, rail.y + 5); await page.mouse.down(); await page.mouse.move(rail.x + 60, rail.y + 5, { steps: 3 }); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); await page.mouse.up(); await read("quick drag");
    await page.click("#contar"); await page.waitForTimeout(100); await page.click("#embrulhar"); await read("fragment keeps state");
    await page.click("#arrumar"); await page.keyboard.press("End"); await page.keyboard.type("bc", { delay: 30 }); await page.keyboard.press("Tab"); await read("text set after typing");
    await page.focus("#na-camada"); await page.keyboard.press("a"); await page.waitForTimeout(300); await page.keyboard.press("b"); await read("target of each listener");
    await page.click("#demorar"); await read("timer after a slow render");
    for (const turn of [1, 2]) { await page.click("#refazer"); await read(`children kept by the parent ${turn}`); }
    await page.click("#contar-muitos"); await read("messages above the connection limit");
    for (const turn of [1, 2, 3]) { await page.click("#fornecer"); await read(`context reaches only its readers ${turn}`); }
    await page.focus("#segura-1"); await page.keyboard.press("Tab"); await page.keyboard.press("Tab"); await read("focus when pressed");
    await page.click("#abrir"); await read("outside open");
    await page.focus("#um"); await page.keyboard.press("ArrowDown"); await read("outside arrow");
    await page.evaluate(() => document.querySelector("#guardado").click()); await read("outside closure"); await page.click("#abrir"); await page.waitForTimeout(300); await page.focus("#dois");
    for (const key of ["a", "b", "c", "a", "c"]) { await page.keyboard.press(key); await page.waitForTimeout(80); } await read("outside keys");
    await page.click("#ordem"); await read("outside closed");
    await page.click("#mais"); await read("portal children");
    await page.click("#mais"); await read("portal siblings");
    await page.click("#dentro"); await read("portal bubbling");
    await page.click("#parar"); await read("portal stop");
    await page.click("#passo"); await read("portal removed");
    return { states, errors };
  }

  const expected = await run(react);
  const actual = await run(address, expected.states);
  assert.deepEqual(expected.errors, []);
  assert.deepEqual(actual, expected, output());
  const other = await browser.newPage();
  await other.goto(address);
  await other.waitForSelector("#loja");
  await other.waitForFunction(() => {
    const store = document.getElementById("loja");
    return store && store.textContent !== "servidor";
  }, null, { timeout: 10000 });
  assert.equal(await other.textContent("#loja"), "a", "Module state must not reach another user");
  const slow = await browser.newPage();
  await slow.addInitScript(() => {
    let waiting = [];
    window.quadros = 0;
    window.requestAnimationFrame = body => waiting.push(body);
    setInterval(() => { const ready = waiting; waiting = []; window.quadros++; ready.forEach(body => body(performance.now())); }, 100);
  });
  await slow.goto(address);
  await slow.waitForFunction(() => document.querySelector("#ticks")?.textContent === "3", null, { timeout: 20000 });
  for (let turn = 0; turn < 3; turn++) {
    await slow.click("#pintar");
    await slow.waitForTimeout(500);
    assert.equal(await slow.textContent("#pintado"), "true", "An animation frame must wait for the browser to draw");
  }
  await slow.close();
  const distant = await browser.newPage();
  await distant.routeWebSocket(/_blazor/, socket => { const server = socket.connectToServer(); server.onMessage(message => setTimeout(() => socket.send(message), 70)); });
  await distant.goto(address);
  await distant.waitForFunction(() => document.querySelector("#ticks")?.textContent === "3", null, { timeout: 20000 });
  await distant.waitForTimeout(1000);
  const rail = await distant.locator("#trilho").boundingBox();
  for (const end of ["60", "110", "40", "90", "30"]) {
    await distant.mouse.move(rail.x + 10, rail.y + 5);
    await distant.mouse.down();
    await distant.mouse.move(rail.x + Number(end), rail.y + 5, { steps: 3 });
    await distant.mouse.up();
    await distant.waitForFunction(value => document.querySelector("#posicao").textContent === value, end, { timeout: 8000 }).catch(() => {});
    assert.equal(await distant.textContent("#posicao"), end, "A drag that ends before the runtime answers must stop where the pointer was released");
  }
  for (const stay of [90, 110, 130]) {
    await distant.hover("#dica");
    await distant.waitForTimeout(stay);
    await distant.mouse.move(900, 5);
    await distant.waitForTimeout(1500);
    assert.equal(await distant.textContent("#dica"), "fechada", `The pointer left after ${stay} ms, while the listeners were being replaced`);
  }
  await distant.click("#cursor");
  await distant.keyboard.type("12345678", { delay: 50 });
  await distant.keyboard.press("Tab");
  await distant.waitForFunction(() => document.querySelector("#digitado").textContent.length === 8, null, { timeout: 8000 }).catch(() => {});
  await distant.waitForTimeout(500);
  assert.deepEqual(await distant.evaluate(() => [document.querySelector("#cursor").value, document.querySelector("#digitado").textContent, document.activeElement.id]), ["12345678", "12345678", "seguinte"], "Each key must see the field as it was when it was pressed");
  for (const delay of [180, 210]) {
    await distant.click("#maiuscula");
    await distant.keyboard.press("Control+A");
    await distant.keyboard.type("abcdefghijkl", { delay });
    await distant.waitForFunction(() => document.getElementById("maiuscula").value === "ABCDEFGHIJKL",
      null, { timeout: 8000 });
    await distant.waitForTimeout(500);
    assert.equal(await distant.inputValue("#maiuscula"), "ABCDEFGHIJKL", `A slow connection must not drop text typed every ${delay} ms`);
  }
});

test("a component that leaves right after entering cleans up in the same order", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "leaving", `
import { useLayoutEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const Region = ({ name, close, leave }) => {
  const made = useRef(null), [size, setSize] = useState(0);
  useLayoutEffect(() => {
    setSize(document.body.offsetWidth);
    queueMicrotask(() => { const node = document.createElement("i"); node.className = "sobra-" + name; document.body.append(node); made.current = node; });
    leave(close);
    return () => {
      made.current?.remove();
      document.body.setAttribute("data-closed", name);
    };
  }, []);
  return size > 0 && "aqui";
};
const leaves = { mesmo: close => close(), tarefa: close => queueMicrotask(close), relogio: close => setTimeout(close, 0), depois: close => setTimeout(close, 15), clique: () => setTimeout(() => document.getElementById("fechar-clique").click(), 0) };
const Brief = ({ name }) => { const [on, setOn] = useState(false); return jsxs("div", { children: [jsx("button", { id: "abrir-" + name, onClick: () => setOn(true), children: name }), jsx("button", { id: "fechar-" + name, onClick: () => setOn(false), children: "fechar" }), jsx("output", { id: "breve-" + name, children: on && jsx(Region, { name, close: () => setOn(false), leave: leaves[name] }) })] }); };
export const App = () => jsx("main", { children: Object.keys(leaves).map(name => jsx(Brief, { name }, name)) });
`);
  const names = ["mesmo", "tarefa", "relogio", "depois", "clique"];
  const run = async url => {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#abrir-clique");
    for (const name of names) for (let turn = 0; turn < 4; turn++) {
      await page.evaluate(() => document.body.removeAttribute("data-closed"));
      await page.click("#abrir-" + name);
      await page.waitForFunction(key => document.body.getAttribute("data-closed") === key &&
        document.getElementById("breve-" + key).textContent === "", name, { timeout: 10000 });
    }
    const seen = await page.evaluate(names => names.map(name => [name, document.querySelectorAll(".sobra-" + name).length, document.getElementById("breve-" + name).textContent]), names);
    await page.close();
    return seen;
  };
  assert.deepEqual(await run(address), await run(react), output());
});

test("a component removed by the page finishes entering before it cleans up", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "removed", `
import { useLayoutEffect, useRef, useState } from "react";
import { jsx } from "react/jsx-runtime";
export const App = () => {
  const made = useRef(null), [size, setSize] = useState(0);
  useLayoutEffect(() => {
    setSize(document.body.offsetWidth);
    queueMicrotask(() => { const node = document.createElement("i"); node.className = "sobra"; document.body.append(node); made.current = node; });
    return () => made.current?.remove();
  }, []);
  return jsx("output", { children: size > 0 && "aqui" });
};
`, "toggle");
  const run = async url => {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#alternar");
    await page.waitForTimeout(1000);
    for (let wait = 0; wait < 60; wait += 2) for (let turn = 0; turn < 2; turn++) await page.evaluate(wait => new Promise(done => { document.getElementById("alternar").click(); setTimeout(done, wait); }), wait);
    await page.waitForTimeout(1000);
    const seen = await page.evaluate(() => [document.querySelectorAll(".sobra").length, document.querySelectorAll("output").length]);
    await page.close();
    return seen;
  };
  const expected = await run(react);
  assert.deepEqual(expected, [0, 0]);
  assert.deepEqual(await run(address), expected, output());
});

test("parents and children enter and leave in the same order", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "order", `
import { useEffect, useInsertionEffect, useLayoutEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const useSteps = (name, box) => {
  useInsertionEffect(() => { log(name + ":insere"); return () => log(name + ":tira"); }, []);
  useLayoutEffect(() => { log(name + ":mede" + Boolean(box.current)); return () => log(name + ":solta" + Boolean(box.current)); }, []);
  useEffect(() => { log(name + ":liga"); return () => log(name + ":desliga"); }, []);
};
const mark = (name, box) => node => { box.current = node; log(name + (node ? ":ref" : ":semref")); };
const Child = ({ name }) => { const box = useRef(null), ref = useRef(null); ref.current ??= mark(name, box); useSteps(name, box); return jsx("i", { ref: ref.current, children: name }); };
const Parent = () => { const box = useRef(null), ref = useRef(null); ref.current ??= mark("pai", box); useSteps("pai", box); return jsxs("b", { ref: ref.current, children: [jsx(Child, { name: "um" }), jsx(Child, { name: "dois" })] }); };
const Quick = () => { const [on, setOn] = useState(true), box = useRef(null); useSteps("rapido", box); useLayoutEffect(() => { setOn(false); }, []); return on ? jsx(Child, { name: "breve" }) : jsx("u", { children: "fim" }); };
export const App = () => { const [open, setOpen] = useState(""); return jsxs("main", { children: [jsx("button", { id: "pai", onClick: () => setOpen(open ? "" : "pai") }), jsx("button", { id: "rapido", onClick: () => setOpen("rapido") }), open === "pai" && jsx(Parent, {}), open === "rapido" && jsx(Quick, {})] }); };
`);
  const run = async (url, target) => {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#rapido");
    await page.waitForTimeout(500);
    const seen = [];
    for (const id of ["pai", "pai", "rapido"]) {
      await page.click("#" + id);
      const size = target?.[seen.length].length ?? 0;
      await page.waitForFunction(size => (document.body.getAttribute("data-log") ?? "").length >= size, size, { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(700);
      seen.push(await page.evaluate(() => { const text = document.body.getAttribute("data-log"); document.body.removeAttribute("data-log"); return text; }));
    }
    await page.close();
    return seen;
  };
  const expected = await run(react);
  assert.match(expected[2], /breve:solta/);
  assert.deepEqual(await run(address, expected), expected, output());
});

test("a component removed by the page leaves in the same order", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "leave-order", `
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
let turns = 0;
const log = text => { const item = document.createElement("li"); item.textContent = text; document.body.append(item); };
const useSteps = (name, turn, box) => {
  useLayoutEffect(() => { log(turn + name + ":mede"); queueMicrotask(() => log(turn + name + ":tarefa")); return () => log(turn + name + ":solta" + Boolean(box.current)); }, []);
  useEffect(() => { log(turn + name + ":liga"); return () => log(turn + name + ":desliga"); }, []);
};
const Child = ({ turn }) => { const box = useRef(null); useSteps("filho", turn, box); return jsx("i", { ref: box }); };
export const App = () => {
  const box = useRef(null), turn = useRef(0), ref = useRef(null), [size, setSize] = useState(0);
  turn.current ||= ++turns;
  ref.current ??= node => { box.current = node; log(turn.current + (node ? "ref" : "semref")); };
  useSteps("pai", turn.current, box);
  useLayoutEffect(() => setSize(document.body.offsetWidth), []);
  return jsxs("output", { ref: ref.current, children: [size > 0 && "aqui", jsx(Child, { turn: turn.current })] });
};
`, "toggle");
  // Each turn is read alone: a slow click may never open the component, and that is not what is measured here.
  const run = async (url, waits) => {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#alternar");
    await page.waitForTimeout(1000);
    const seen = [];
    for (const wait of waits) {
      await page.evaluate(wait => new Promise(done => { document.getElementById("alternar").click(); setTimeout(() => { document.getElementById("alternar").click(); done(); }, wait); }), wait);
      await page.waitForTimeout(400);
      if (await page.locator("body > li").count()) {
        await page.waitForFunction(() => [...document.querySelectorAll("body > li")].some(item =>
          item.textContent.endsWith("filho:desliga")), null, { timeout: 10000 });
      }
      seen.push(await page.evaluate(() => { const items = [...document.querySelectorAll("body > li")]; items.forEach(item => item.remove()); return items.map(item => item.textContent.replace(/^\d+/, "")); }));
    }
    await page.close();
    return seen.filter(item => item.length);
  };
  const [expected] = await run(react, [300]);
  assert.ok(expected.includes("paisolta") === false && expected.includes("pai:soltatrue"), expected.join());
  const waits = [300, ...Array.from({ length: 24 }, (_, index) => index * 3)], seen = await run(address, waits);
  assert.ok(seen.length > 12, `${seen.length} turns opened`);
  for (const item of seen) assert.deepEqual(item, expected, output());
});

test("a reference that fails reaches the boundary and stops nothing else", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "failing-ref", `
import { Component, useEffect, useLayoutEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
class Guard extends Component { state = {}; static getDerivedStateFromError(error) { return { error }; } render() { return this.state.error ? jsx("em", { children: this.state.error.message }) : this.props.children; } }
const enters = node => { if (node) throw new Error("ao entrar"); };
const Broken = () => { useEffect(() => () => { throw new Error("na limpeza"); }, []); return jsx("u", {}); };
const leaves = node => { if (!node) throw new Error("ao sair"); };
const Steps = ({ name }) => { useLayoutEffect(() => { log(name + ":mede"); return () => log(name + ":solta"); }, []); useEffect(() => { log(name + ":liga"); return () => log(name + ":desliga"); }, []); return jsx("i", { children: name }); };
export const App = () => { const [kind, setKind] = useState(""); return jsxs("main", { children: [
  ...["entra", "sai", "efeito", "nada"].map(name => jsx("button", { id: name, onClick: () => setKind(name) }, name)),
  jsx(Guard, { children: kind === "entra" ? jsx("b", { ref: enters }) : kind === "sai" ? jsx("b", { ref: leaves }) : kind === "efeito" && jsx(Broken, {}) }, kind === "entra" ? 1 : 2), jsx(Steps, { name: kind || "inicio" }, kind)] }); };
`);
  const run = async (url, target) => {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#nada");
    await page.waitForTimeout(500);
    const seen = [];
    for (const id of ["entra", "sai", "nada", "entra", "efeito", "nada"]) {
      await page.click("#" + id);
      const size = target?.[seen.length][0].length ?? 0;
      await page.waitForFunction(size => (document.body.getAttribute("data-log") ?? "").length >= size, size, { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(600);
      seen.push(await page.evaluate(() => { const text = document.body.getAttribute("data-log"); document.body.removeAttribute("data-log"); return [text, [...document.querySelectorAll("main > :not(button)")].map(item => item.tagName + item.textContent).join(" ")]; }));
    }
    await page.close();
    return seen;
  };
  const expected = await run(react);
  assert.match(expected[0][1], /ao entrar/);
  assert.deepEqual(await run(address, expected), expected, output());
});

test("a render that needs the browser continues where it stopped", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "paused-render", `
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const calls = {};
const count = name => { calls[name] = (calls[name] ?? 0) + 1; return calls[name]; };
const memo = compute => { let known, result; return key => { if (key !== known) { known = key; result = compute(key); } return result; }; };
const zone = memo(key => { count("zone"); return new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, key, 1))).split(" "); });
const width = memo(key => { count("width"); return [window.innerWidth > key ? "largo" : "estreito"]; });
const loaded = (() => { const size = window.innerHeight > 1 ? "alto" : "baixo"; return { size }; })();
const Reader = ({ name, read, step }) => { const runs = count(name + step); return jsx("b", { children: name + ":" + read(step)[0] + ":" + (runs > 0) }); };
const Derived = ({ step }) => { const [seen, setSeen] = useState(step), [turns, setTurns] = useState(0); if (seen !== step) { setSeen(step); setTurns(turns + 1); } useEffect(() => { log("derivado" + seen + "/" + turns); }); return jsx("i", { children: seen + "/" + turns }); };
const Late = ({ step }) => { const box = useRef(null), text = useMemo(() => document.title.length >= 0 ? "titulo" + step : "", [step]); useLayoutEffect(() => { log("mede" + (box.current.offsetWidth >= 0)); return () => log("solta" + step); }, [step]); return jsx("u", { ref: box, children: text + loaded.size }); };
const Micro = ({ step }) => { const order = []; Promise.resolve().then(() => order.push("depois")); order.push("antes"); return jsx("s", { children: order.join() + step }); };
export const App = () => { const [step, setStep] = useState(0); return jsxs("main", { children: [
  jsx("button", { id: "passo", onClick: () => setStep(step + 1) }), jsx("button", { id: "conta", onClick: () => log(calls.zone + "," + calls.width) }),
  jsx(Reader, { name: "mes", read: zone, step }), jsx(Reader, { name: "tela", read: width, step }), jsx(Derived, { step }), jsx(Late, { step }), jsx(Micro, { step }),
  step > 1 && jsx("ol", { children: Array.from({ length: 30 }, (_, index) => jsx("li", { children: jsx(Reader, { name: "n" + index, read: memo(key => [getComputedStyle(document.body).display + key + index]), step }) }, index)) })] }); };
`);
  const run = async (url, target) => {
    const page = await browser.newPage();
    const errors = [], seen = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon|404/.test(message.text()) && errors.push(message.text()));
    await page.goto(url);
    await page.waitForSelector("#passo");
    const read = () => page.evaluate(() => [document.body.getAttribute("data-log"), [...document.querySelectorAll("main > :not(button), main li")].map(item => item.tagName + item.textContent)]);
    for (const id of ["", "passo", "passo", "conta", "passo", "conta"]) {
      if (id) await page.click("#" + id);
      for (const limit = Date.now() + 8000; target && Date.now() < limit && JSON.stringify(await read()) !== JSON.stringify(target[seen.length]);) await page.waitForTimeout(50);
      await page.waitForTimeout(400);
      seen.push(await read());
      await page.evaluate(() => document.body.removeAttribute("data-log"));
    }
    await page.close();
    return [...seen, errors];
  };
  const expected = await run(react);
  assert.equal(expected[3][0], "3,3 ");
  assert.deepEqual(await run(address, expected), expected, output().slice(-3000));
});

test("a conditional preventDefault stops the page from scrolling on WebAssembly", { timeout: 180000, skip: process.env.BLAZOR_HOST !== "wasm" }, async t => {
  const { react, address, browser } = await openApp(t, "keys", `import { useEffect, useRef, useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
export const App = () => {
  const [count, setCount] = useState(0), [heard, setHeard] = useState(0), [slow, setSlow] = useState(0), box = useRef(null);
  const press = event => { if (event.key === "ArrowDown") { event.preventDefault(); setCount(value => value + 1); } };
  useEffect(() => { const node = box.current, hear = event => { if (event.key === "ArrowDown") { event.preventDefault(); setHeard(value => value + 1); } }; node.addEventListener("keydown", hear); return () => node.removeEventListener("keydown", hear); }, []);
  return jsxs("main", { style: { height: 4000 }, children: [
    jsx("button", { id: "react", onKeyDown: press, children: "a" }), jsx("button", { id: "native", ref: box, children: "b" }),
    jsx("div", { onKeyDown: () => setHeard(value => value + 1), children: jsx("button", { id: "both", onKeyDown: press, children: "c" }) }),
    jsx("button", { id: "busy", onKeyDown: event => { press(event); setSlow(value => value + 1); }, children: "d" }),
    jsx("ul", { children: Array.from({ length: slow ? 400 : 0 }, (_, index) => jsx(Row, { text: slow + "." + index }, index)) }), jsx("output", { children: count + "/" + heard })] });
};
const Row = ({ text }) => jsx("li", { children: text });`);
  const seen = [];
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#busy");
    const rows = [];
    for (const id of ["react", "native", "both", "busy"]) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.focus("#" + id);
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(1000);
      for (let index = 0; index < 8; index++) { await page.keyboard.down("ArrowDown"); await page.waitForTimeout(33); }
      await page.keyboard.up("ArrowDown");
      await page.waitForTimeout(1500);
      rows.push([id, await page.evaluate(() => scrollY)]);
    }
    await page.waitForFunction(() => document.querySelector("output").textContent === "27/18", null, { timeout: 15000 });
    await page.focus("#react");
    await page.keyboard.press("PageDown");
    await page.waitForFunction(() => scrollY > 0);
    seen.push(rows);
  }
  assert.deepEqual(seen[0], [["react", 0], ["native", 0], ["both", 0], ["busy", 0]]);
  assert.deepEqual(seen[1], seen[0]);
});

test("keys pressed while the runtime is busy keep their order and do not scroll the page", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "fast-keys", `import { useRef, useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
const names = ["a", "b", "c", "d"];
const Row = ({ text }) => jsx("li", { children: text });
export const App = () => {
  const [picked, setPicked] = useState([]), [count, setCount] = useState(0), index = useRef(-1), list = useRef(null);
  const press = event => {
    const code = event.nativeEvent.code;
    if (code === "ArrowDown") { event.preventDefault(); setCount(value => value + 1); setTimeout(() => { index.current += 1; }, 0); }
    if (code === "Enter") list.current.children[index.current]?.click();
  };
  const pick = name => { index.current = -1; setPicked(value => [...value, name]); };
  return jsxs("main", { style: { height: 4000 }, children: [
    jsx("input", { id: "field", role: "combobox", onKeyDown: press }), jsx("output", { children: picked.join() }),
    jsx("div", { ref: list, children: names.map(name => jsx("button", { onClick: () => pick(name), children: name }, name)) }),
    jsx("ul", { children: Array.from({ length: 300 }, (_, row) => jsx(Row, { text: count + "." + row }, row)) })] });
};`);
  const seen = [];
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#field");
    await page.waitForTimeout(1500);
    await page.focus("#field");
    for (const key of ["ArrowDown", "Enter", "ArrowDown", "ArrowDown", "Enter"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(20);
      // On a busy machine the next key can reach the React page before its own timer.
      if (url === react) await page.evaluate(() => new Promise(done => setTimeout(done, 5)));
    }
    await page.waitForFunction(() => document.querySelector("output").textContent.length >= 3, null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1000);
    seen.push([await page.textContent("output"), await page.evaluate(() => scrollY)]);
    await page.close();
  }
  assert.deepEqual(seen[0], ["a,b", 0]);
  assert.deepEqual(seen[1], seen[0], output().slice(-3000));
});

test("a page receives the element of a component and passes one of its own", { timeout: 120000 }, async t => {
  const { address, browser } = await openApp(t, "reference", `import { useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
export const App = ({ target, ref }) => {
  const [seen, setSeen] = useState("");
  return jsxs("main", { children: [jsx("input", { id: "campo", ref }), jsx("button", { id: "ler", onClick: () => setSeen([target.id, target instanceof HTMLElement, target.getBoundingClientRect().width > 0].join()), children: "ler" }), jsx("output", { children: seen })] });
};`, "reference");
  const page = await browser.newPage();
  await page.goto(address);
  await page.waitForSelector("#campo");
  await page.waitForTimeout(500);
  await page.click("#focar");
  await page.waitForFunction(() => document.activeElement.id === "campo");
  await page.click("#ler");
  await page.waitForFunction(() => document.querySelector("output").textContent === "alvo,true,true");
});
