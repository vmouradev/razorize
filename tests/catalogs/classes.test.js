import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { openApp } from "./script-app.js";

const source = `
import React, { Component, PureComponent, createContext, createRef, memo, useContext, useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
const log = text => document.body.setAttribute("data-log", (document.body.getAttribute("data-log") ?? "") + text + " ");
const Tone = createContext("neutro");
const button = (id, onClick) => jsx("button", { id, onClick, children: id });
class Life extends Component {
  static defaultProps = { tone: "claro", tail: null };
  static getDerivedStateFromProps(props, state) { return props.value === state.last ? null : { last: props.value, changes: state.changes + 1 }; }
  state = { last: undefined, changes: 0, count: 0 };
  box = createRef();
  constructor(props) { super(props); this.first = props.tone + this.props.value; }
  componentDidMount() { log("m" + this.props.name + this.box.current.textContent.length); }
  getSnapshotBeforeUpdate(props) { return props.name + this.box.current.textContent.length; }
  componentDidUpdate(props, state, snapshot) { log("u" + props.value + state.count + snapshot + "/" + this.box.current.textContent.length); }
  componentWillUnmount() { log("d" + this.props.name + (this.box.current ? "vivo" : "morto")); }
  add = () => { this.setState({ count: this.state.count + 1 }); this.setState((state, props) => ({ count: state.count + props.step }), () => log("cb" + this.state.count)); this.setState(() => null); log("antes" + this.state.count); };
  label() { return [this.first, this.props.tone, this.state.changes, this.state.count].join("-"); }
  render() { return jsxs("div", { children: [jsx("output", { ref: this.box, children: this.label() + "x".repeat(this.state.count) }), button("somar-" + this.props.name, this.add), this.props.children] }); }
}
class Early extends React.Component {
  constructor(props) { super(props); this.state = { value: props.value, seen: "" }; }
  UNSAFE_componentWillMount() { this.setState({ seen: "wm" }); }
  UNSAFE_componentWillReceiveProps(next) { if (next.value !== this.props.value) this.setState(state => ({ seen: state.seen + this.props.value + next.value })); }
  UNSAFE_componentWillUpdate(props, state) { this.next = props.value + state.seen; }
  render() { return jsx("output", { children: this.state.seen + "|" + this.next }); }
}
class Still extends PureComponent { count = 0; render() { this.count++; return jsx("output", { children: "puro" + this.props.value + this.count }); } }
class Picky extends Component { count = 0; shouldComponentUpdate(props, state) { return props.value % 2 === 0 || state?.on; } render() { this.count++; return jsxs("p", { children: [jsx("output", { children: "exigente" + this.props.value + this.count }), button("forcar", () => this.forceUpdate(() => log("forcado")))] }); } }
class Toned extends Component { static contextType = Tone; componentDidUpdate() { log("tom" + this.context); } render() { return jsx("output", { children: this.context }); } }
class Wall extends Component { shouldComponentUpdate() { return false; } render() { return this.props.children; } }
class Counter extends Component { state = { n: 1 }; componentWillUnmount() { log("solto"); } double() { this.setState({ n: this.state.n * 2 }); return this.state.n; } render() { return jsx("output", { children: "ref" in this.props ? "vazou" : this.state.n }); } }
const Holder = () => { const ref = useRef(null); const [shown, setShown] = useState(true); return jsxs("section", { children: [shown && jsx(Counter, { ref: item => { ref.current = item; log(item ? "ref" + item.state.n : "refnulo"); } }), button("dobrar", () => log("d" + ref.current.double())), button("sumir", () => setShown(false))] }); };
const Bomb = ({ when, where, name }) => { useEffect(() => { if (when && where === "efeito") throw new Error("falha no efeito"); }, [when]); if (when && where === "desenho") throw new Error("falha no desenho"); return jsx("output", { children: "inteira" + name }); };
class Guard extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { log("pegou:" + error.message + typeof info.componentStack); }
  render() { return this.state.error ? jsxs("p", { children: [jsx("output", { children: this.props.name + this.state.error.message }), button("refazer-" + this.props.name, () => this.setState({ error: null }))] }) : this.props.children; }
}
class Stubborn extends Component { static getDerivedStateFromError() { return { failed: true }; } render() { return this.props.children; } }
class Catcher extends Component { state = { text: "" }; componentDidCatch(error) { this.setState({ text: error.message }); } render() { return this.state.text ? jsx("output", { children: "tardio" + this.state.text }) : this.props.children; } }
const Trouble = ({ name, where, wrap: Wrap = "div" }) => { const [when, setWhen] = useState(false); return jsxs("section", { children: [button("estourar-" + name, () => setWhen(!when)), jsx(Guard, { name, children: jsxs(Wrap, { children: [jsx(Bomb, { when, where, name }), jsx(Bomb, { when, where, name: name + "2" })] }) })] }); };
class Clicks extends Component { state = { n: 0 }; render() { return jsxs("p", { children: [jsx("output", { children: "cliques" + this.state.n }), button("errar", () => { this.setState({ n: this.state.n + 1 }); throw new Error("falha no clique"); })] }); } }
class Fixed extends Component { state = { n: 0 }; componentDidMount() { log("fixo"); this.setState({ n: 5 }); } componentWillUnmount() { log("fixosaiu"); } render() { return jsx("output", { children: "fixo" + this.state.n }); } }
const Swap = () => { const [on, setOn] = useState(true); return jsxs("p", { children: [on ? jsx("b", { children: "com" }, "k") : jsx(Still, { value: 7 }), jsx(Fixed, {}), on && jsx("i", {}, "i"), button("trocar", () => setOn(!on))] }); };
class Reopen extends Component {
  state = { open: false }; guard = false; input = createRef();
  choose = () => { this.guard = true; this.input.current.focus(); this.guard = false; log("fim"); this.setState({ open: false }, () => { setTimeout(() => log("tempo")); this.setState({}, () => requestAnimationFrame(() => log("quadro"))); for (const end = performance.now() + 40; performance.now() < end;); }); };
  render() { return jsxs("div", { onFocus: event => log("pai" + this.guard + event.target.id), children: [jsx("input", { id: "campo", ref: this.input, onBlur: () => log("saiu"), onFocus: () => { log("foco" + this.guard); if (!this.guard) this.setState({ open: true }); } }), jsx("output", { children: "aberto" + this.state.open }), jsx("button", { id: "escolher", onFocus: event => { event.stopPropagation(); log("botao"); }, onClick: this.choose })] }); }
}
const Quiet = memo(({ value }) => { const count = useRef(0), tone = useContext(Tone), [own, setOwn] = useState(0); count.current++; return jsxs("p", { children: [jsx("output", { children: ["quieto", value, tone, own, count.current].join() }), button("quieto", () => setOwn(own + 1))] }); });
const Paired = memo(({ value }) => { const count = useRef(0); count.current++; return jsx("output", { children: ["par", value, count.current].join() }); }, (before, after) => before.value >> 1 === after.value >> 1);
const Loud = memo(class extends Component { count = 0; render() { this.count++; return jsx("output", { children: ["classe", this.props.value, this.count].join() }); } });
const Fragile = memo(class extends Component { static getDerivedStateFromError() { return { failed: true }; } state = {}; render() { return this.state.failed ? jsx("output", { children: "contido" }) : jsx(Broken, {}); } });
const Broken = () => { throw new Error("falha no memo"); };
export function App() {
  const [step, setStep] = useState(0);
  return jsxs("main", { children: [button("passo", () => setStep(step + 1)), step < 3 && jsx(Life, { name: "a", value: step, step: 2, children: jsx(Life, { name: "b", value: 0, step: 1, tone: undefined }) }), jsx(Early, { value: step }), jsx(Still, { value: step > 1 ? 1 : 0 }), jsx(Picky, { value: step }),
    jsx(Reopen, {}), jsx(Tone, { value: step > 1 ? "escuro" : "claro", children: jsx(Wall, { children: jsx(Toned, {}) }) }), jsx(Toned, {}), jsx(Holder, {}), jsx(Trouble, { name: "d", where: "desenho" }), jsx(Trouble, { name: "e", where: "efeito" }), jsx(Trouble, { name: "t", where: "desenho", wrap: Stubborn }), jsx(Trouble, { name: "c", where: "desenho", wrap: Catcher }), jsx(Guard, { name: "clique", children: jsx(Clicks, {}) }), jsx(Swap, {}), jsx(Tone, { value: step > 1 ? "escuro" : "claro", children: jsx(Quiet, { value: 1 }) }), jsx(Paired, { value: step }), jsx(Loud, { value: 1 }), jsx(Loud, { value: step >> 1 }), jsx(Fragile, {})] });
}`;
const clicks = ["passo", "quieto", "somar-a", "somar-b", "passo", "forcar", "passo", "dobrar", "dobrar", "sumir", "estourar-d", "refazer-d", "estourar-d", "refazer-d", "estourar-e", "estourar-t", "estourar-c", "errar", "errar", "trocar", "trocar", "campo", "escolher", "escolher", "passo", "quieto"];

test("translated class components follow the life cycle of the original", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "classes", source);

  async function run(url, target) {
    const page = await browser.newPage();
    const errors = [], states = [];
    page.on("pageerror", error => !error.message.includes("falha") && errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon|falha/.test(message.text()) && errors.push(message.text()));
    const snapshot = () => page.evaluate(() => ({ log: document.body.getAttribute("data-log"), text: [...document.querySelectorAll("output")].map(item => item.textContent), buttons: [...document.querySelectorAll("button")].map(item => item.id) }));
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
  if (process.env.SHOW_STATES) console.log(JSON.stringify(expected, null, 1));
  await run(address, expected);
});

test("a blur update sees the focus at dispatch until the handler moves it", async t => {
  const source = `import { Component, createRef } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export class App extends Component {
  state = { left: false };
  target = createRef();
  componentDidUpdate() {
    const active = document.activeElement;
    if (active === document.body) this.target.current.focus();
    document.body.setAttribute("data-transition", active.tagName + ":" + document.activeElement.id);
  }
  render() {
    return jsxs("main", { children: [
      jsx("input", { id: "field", onBlur: () => this.setState({ left: true }) }),
      jsx("button", { id: "move", children: "Move" }),
      jsx("div", { id: "destination", ref: this.target, tabIndex: -1, children: this.state.left ? "Moved" : "Ready" })
    ] });
  }
}`;
  const { react, address, browser } = await openApp(t, "blur", source);
  async function read(url) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.click("#field");
    await page.click("#move");
    await page.locator("body[data-transition]").waitFor();
    return page.evaluate(() => [document.body.dataset.transition, document.activeElement.id]);
  }
  const expected = await read(react);
  assert.deepEqual(expected, ["BODY:destination", "destination"]);
  assert.deepEqual(await read(address), expected);
});
