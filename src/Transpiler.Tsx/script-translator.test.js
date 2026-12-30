import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { createTranslator } from "./script-translator.js";

const runtime = resolve(import.meta.dirname, "../Transpiler.Runtime/Transpiler.Runtime.csproj");

test("runtime module bindings are explicit, isolated and validated", t => {
  const root = mkdtempSync(join(tmpdir(), "module-binding-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "index.mjs");
  writeFileSync(join(root, "api.mjs"), 'export { format as display, unavailable } from "virtual-view";');
  writeFileSync(file, 'import { display, unavailable } from "./api.mjs"; export const show = x => display(x); export const bad = () => unavailable(); import * as api from "./api.mjs"; export const whole = () => api.display(1);');
  const binding = { name: "View", modules: ["virtual-view"], runtime: "View.Module", members: ["format"] };
  const translator = createTranslator({ bindings: [binding] });
  const issues = (engine, name) => engine.reach(engine.add(file, name)).flatMap(item => item.issues.map(issue => issue.message));
  assert.deepEqual(issues(translator, "show"), []);
  assert.match(translator.emit("Demo", "Library"), /Js\.Get\(View\.Module, "format"\)/);
  assert.deepEqual(issues(translator, "whole"), []);
  assert.match(translator.emit("Demo", "Library"), /\["display"\] = \(\) => Js\.Get\(View\.Module, "format"\), \["unavailable"\] = \(\) => Js\.Fail\(/);
  assert.deepEqual(issues(translator, "bad"), ["View 'unavailable' is not available."]);
  assert.deepEqual(issues(createTranslator({ bindings: [] }), "show"), ["Package 'virtual-view' is not available."]);
  assert.throws(() => createTranslator({ bindings: [binding, binding] }), /invalid-script-module/);
  assert.throws(() => createTranslator({ bindings: [{ ...binding, runtime: "View.Module()" }] }), /invalid-script-binding/);
});

const values = `
import tag, { half as divide, list as shared } from "./parts.mjs";
import * as parts from "./parts.mjs";
import { size } from "pack";
import { extra } from "./extra.mjs";
const table = { b: 1, 2: "dois", a: [1, , 3], 1: "um" };
const [first, , third = "padrão"] = ["x", "y"];
const [outerPart, { innerPart, deep: [, lastPart = "fim"] = [] }] = [1, { innerPart: 2 }];
let total = 0;
let choose = () => "a";
const isLocal = size > 0;
if (isLocal) { choose = () => "b"; }
const engine = { name: "motor", use(item) { item.install(this); } };
const addon = { install(own) { this.owner = own.name; } };
engine.use(addon);
function outer(value) { return inner(value) + 1; function inner(item) { return item * 2; } }
function Panel() {}
Panel.title = "painel";
Panel.nested = { deep: true };
var Source;
(function (Source) { Source["event"] = "evento"; Source["props"] = "prop"; })(Source || (Source = {}));
class Shape {
  static made = 0;
  static #hidden = "oculto";
  static { Shape.first = this.made + 1; }
  static create(...args) { return new this(...args); }
  static reveal() { return Shape.#hidden; }
  sides = 0;
  label = () => this.name + ":" + this.sides;
  constructor(name = "forma") { this.name = name; Shape.made++; }
  get title() { return this.name.toUpperCase(); }
  set title(value) { this.name = value; }
  area() { return 0; }
  describe() { return \`\${this.name} \${this.area()}\`; }
  toString() { return "<" + this.name + ">"; }
}
class Rule { static all = {}; static add(name, type) { if (name in Rule.all) throw new Error("duplicate " + name); Rule.all[name] = type; type.prototype.id = name; } }
class LongRule extends Rule {}
class ShortRule extends Rule {}
Rule.add("long", LongRule);
Rule.add("short", ShortRule);
class Square extends Shape {
  sides = 4;
  #size;
  constructor(size) { super("quadrado"); this.#size = size; this.kind = new.target.name; }
  area() { return this.#size ** 2; }
  grow() { this.#size += 1; this.#size++; return this.#twice(); }
  #twice() { return this.#size * 2; }
  get #half() { return this.#size / 2; }
  half() { return this.#half; }
  describe() { const read = () => super.describe(); return read() + "!" + super.title; }
  static create(size) { return super.create(size); }
  static is(item) { return #size in item; }
}
class Problem extends RangeError { constructor(message, code) { super(message); this.name = "Problem"; this.code = code; } }
class Stack extends Array { top() { return this[this.length - 1]; } push(...items) { return super.push(...items.map(item => item * 2)); } }
function Legacy(value) { if (!(this instanceof Legacy)) return new Legacy(value); this.value = value; }
Legacy.prototype.read = function () { return this.value; };
function* naturals(limit = Infinity) { let n = 0; try { while (n < limit) { const sent = yield n++; if (sent) n = sent; } return "fim"; } finally { closed.push(n); } }
const closed = [];
const [zero, one] = naturals();
const registry = [];
registry.push("um");
for (const item of ["dois", "tres"]) registry.push(item);
if (registry.length > 2) { registry.push("fim"); }
function setParent(own, parent) { return setParent = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function (own, parent) { return own.__proto__ = parent, own; }, setParent(own, parent); }
function isNativeConstruct() { try { var made = !Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {})); } catch (made) {} return (isNativeConstruct = function () { return !!made; })(); }
function inherit(own, parent) { own.prototype = Object.create(parent && parent.prototype, { constructor: { value: own, writable: !0, configurable: !0 } }), Object.defineProperty(own, "prototype", { writable: !1 }), parent && setParent(own, parent); }
function describeAll(target, items) { for (var index = 0; index < items.length; index++) { var item = items[index]; item.enumerable = item.enumerable || !1, item.configurable = !0, "value" in item && (item.writable = !0), Object.defineProperty(target, item.key, item); } }
function makeClass(own, members, statics) { return members && describeAll(own.prototype, members), statics && describeAll(own, statics), Object.defineProperty(own, "prototype", { writable: !1 }), own; }
function makeSuper(own) { var isNative = isNativeConstruct(); return function () { var made, parent = Object.getPrototypeOf(own); if (isNative) { var target = Object.getPrototypeOf(this).constructor; made = Reflect.construct(parent, arguments, target); } else made = parent.apply(this, arguments); return made && typeof made === "object" ? made : this; }; }
function checkClass(self, own) { if (!{}.isPrototypeOf.call(own.prototype, self)) throw new TypeError("Cannot call a class as a function"); }
var Old = function () { function Old(name) { checkClass(this, Old); this.name = name; } return makeClass(Old, [{ key: "read", value: function () { return "lido " + this.name; } }, { key: "size", get: function () { return this.name.length; }, set: function (value) { this.name = "x".repeat(value); } }], [{ key: "make", value: function (name) { return new this(name); } }]); }();
var Newer = function (parent) { inherit(Newer, parent); var above = makeSuper(Newer); function Newer() { var self; checkClass(this, Newer); for (var count = arguments.length, args = new Array(count), index = 0; index < count; index++) args[index] = arguments[index]; self = above.call.apply(above, [this].concat(args)); self.extra = args.length; return self; } return makeClass(Newer, [{ key: "read", value: function () { return Object.getPrototypeOf(Newer.prototype).read.call(this) + "!"; } }]); }(Old);
var Fresh = function (parent) { inherit(Fresh, parent); var above = makeSuper(Fresh); function Fresh() { checkClass(this, Fresh); return above.apply(this, arguments); } return makeClass(Fresh); }(Shape);
export const cases = {
  ...extra,
  compiled: () => { const old = new Old("ab"), newer = Newer.make("abc", 1), fresh = new Fresh("novo"); newer.size = 2; let failed; try { Old("x"); } catch (error) { failed = error.message; } const seen = {}; Object.defineProperty(seen, "oculto", { value: 1, configurable: true }); Object.defineProperty(seen, "claro", { get: () => 2, enumerable: true }); Object.defineProperties(seen, { outro: { value: 3, enumerable: true } }); seen.depois = 4;
    return [old.read(), old.size, newer.read(), newer.extra, newer instanceof Old, newer instanceof Newer, newer.constructor === Newer, fresh.label(), fresh instanceof Shape, fresh instanceof Fresh, failed, Object.keys(old), Object.keys(seen), JSON.stringify(seen), { ...seen }, seen.oculto, "oculto" in seen, seen.hasOwnProperty("oculto"), Object.getOwnPropertyNames(seen), Object.keys(Old.prototype), Reflect.ownKeys(seen).length, Reflect.apply(Math.max, null, [1, 5]), Reflect.has(seen, "claro")]; },
  numbers: () => [0.1 + 0.2, 1e21, 1e-7, 123456789012345680000, -0, 5 % 3, -5 % 3, 7 / 0, 0 / 0, 2 ** 10, 1.5e300, 100, 0.000001, 1 / 3].map(String),
  conversions: () => [+"12px", +" 7 ", +"", +"0x1f", +true, +null, +undefined, "5" * "2", "5" + 2, 1 + null, [] + {}, [1, [2, 3]] + ""].map(String),
  bits: () => [5 & 3, 5 | 3, 5 ^ 3, ~5, 1 << 31, -8 >> 1, -8 >>> 28, 2 ** 32 | 0],
  comparisons: () => [1 == "1", null == undefined, null == 0, "" == 0, NaN === NaN, "b" > "a", "10" < "9", 10 < "9", null >= 0, undefined == 0, [1] == 1],
  truth: () => [0, "", null, undefined, NaN, [], {}, "0", -1].map(Boolean),
  types: () => [1, "", true, null, undefined, () => 1, [], {}].map(item => typeof item).concat(typeof missing, typeof window),
  logic: () => [0 || "a", 0 ?? "a", null ?? "b", "x" && "y", "" && "y", !1],
  order: () => [Object.keys(table), Object.entries({ ...table, c: 2, b: 3 }), "b" in table, "z" in table, 0 in [1]],
  chains: () => { const item = { a: { b: () => 7 }, n: null }; return [item?.a?.b?.(), item.n?.a.b.c(), item.x?.[1], item.a.c?.(1), item.a?.b()]; },
  destructuring: () => { const { a: { b = 2, ...rest }, c: [d, ...e], ["k" + 1]: f = "?" } = { a: { x: 1, y: 2 }, c: [1, 2, 3] }; return [b, rest, d, e, f, first, third, outerPart, innerPart, lastPart]; },
  buffers: () => { const whole = new Int32Array(4).fill(-1), exact = new Float64Array([3, 20, 100]), short = new Uint16Array(2), single = new Float32Array([0.1]); whole[0] = 2.9; whole[1] = 2 ** 32 + 5; whole[9] = 7; short[0] = -1; short.set([70000], 1); whole.set(exact.subarray(1, 3), 2); const mapped = exact.map(x => x / 8);
    return [[...whole], whole.length, whole[9] === undefined, [...short], single[0] === 0.1, [...exact].length, [...exact.sort()], [...mapped], [...exact.slice(-1)], Array.isArray(whole), whole instanceof Int32Array, [...new Int32Array(whole)], [...new Uint8ClampedArray([300, -5, 1.5])], [...Int16Array.from([1, 2], x => x * 2), ...Int8Array.of(200)], new Uint8Array([300, -1]).byteLength, [...new Uint8Array([300, -1])], ArrayBuffer.isView(short), short.BYTES_PER_ELEMENT]; },
  registered: () => [new LongRule().id, new ShortRule().id, Object.keys(Rule.all)],
  syntax: () => { try { throw new SyntaxError("ruim"); } catch (error) { return [error.name, error.message, error instanceof SyntaxError, error instanceof RangeError]; } },
  descriptors: () => { const list = ["a", "b"], of = key => Object.getOwnPropertyDescriptor(list, key); return [Reflect.ownKeys(list), of("1"), of("length"), of("2") === undefined]; },
  watched: () => { const log = [], plain = [3, 1, 2], list = new Proxy(plain, { get: (own, key, self) => Reflect.get(own, key, self), set: (own, key, value) => { log.push(String(key)); own[key] = value; return true; } });
    const bare = new Proxy([1, 2], {}), deep = new Proxy(list, {}), item = new Proxy({ a: 1 }, { get: (own, key) => own[key] });
    list.push(4); const removed = list.splice(0, 1);
    return [Array.isArray(list), Array.isArray(deep), [...list], removed, log.includes("length"), list.length, list.map(x => x * 2), list.includes(4), JSON.stringify(list), JSON.stringify({ list: deep }), [].concat(bare), [0].concat(bare, 3), bare.indexOf(2), plain,
      Object.prototype.hasOwnProperty.call(item, "a"), Object.prototype.hasOwnProperty.call(item, "b"), Object.prototype.toString.call(list), Object.keys(list), Array.from(bare), list instanceof Array, bare.slice().concat([[5]]).flat(), Array.prototype.join.call({ length: 2, 0: "x", 1: "y" }, "+")]; },
  parents: () => { class Base { #kept = 1; get size() { return this.#kept; } set size(value) { this.#kept = value * 2; } name() { return "base"; } }
    class Own extends Base { get size() { return super.size + 100; } set size(value) { super.size = value; super.size += 1; } rename() { super.name = () => "novo"; return this; } }
    const own = new Own(); own.size = 5; return [own.size, own.name(), own.rename().name(), Object.keys(own), new Own().name()]; },
  weak: () => { const item = { a: 1 }, ref = new WeakRef(item), registry = new FinalizationRegistry(() => {}); registry.register(item, 1); registry.unregister(item); return [ref.deref() === item, ref instanceof WeakRef, typeof WeakRef, Function("return this")().Object === Object, new Function("return this")().Math === Math, (() => 1) instanceof Function, ref instanceof Function, typeof Function, typeof window === "undefined" ? "sem janela" : global]; },
  parameters: () => { const add = ({ a = 1, b } = {}, ...rest) => [a, b, rest]; return [add(), add({ a: null, b: 2 }, 3, 4), (function () { return arguments.length; })(1, 2)]; },
  copies: () => { const mark = Symbol("m"), from = { b: 1, 10: "x", 2: "y", get c() { return this.b + 1; }, d: undefined, [mark]: 3 }, all = { a: 0, b: 9, ...from }, { b, 2: two, ...rest } = from; from.b = 5; const shy = Object.defineProperty({ e: 1 }, "f", { value: 2, enumerable: false }); return [Object.entries(all), all.c, all[mark], "d" in all, b, two, Object.keys(rest), rest.c, rest[mark], Object.keys({ ...shy }), { ...[7, 8] }]; },
  spread: () => [Math.max(...[1, 5, 3]), [...[1, 2], ..."ab"], [...new Set([1, 1, 2])], { ...null, ..."hi" }],
  closures: () => { const list = []; for (const item of [1, 2, 3]) list.push(() => item * 2); return list.map(run => run()); },
  hoisting: () => [outer(4), Panel.title, Panel.nested.deep, Panel.name, Source, registry],
  loops: () => { const out = []; for (let i = 0, n = 5; i < n; i++) { if (i === 1) continue; if (i === 4) break; out.push(i); } let k = 3; while (k--) out.push(k); do out.push("d"); while (false); for (const key in { p: 1, q: 2 }) out.push(key); return out; },
  switches: () => ["a", "b", "c", "z"].map(item => { let out = ""; switch (item) { case "a": out += "A"; case "b": out += "B"; break; case "c": return "C"; default: out = "?"; } return out; }),
  updates: () => { const item = { n: 1, list: [1] }; const before = item.n++; ++item.n; item.n *= 4; item.list[2] = 9; item.s ??= "novo"; item.s ||= "outro"; delete item.n; let i = 5; return [before, item, i-- + --i, i]; },
  shared: () => [(total += 2, total), divide(9), shared, parts.half(4), tag, size],
  errors: () => { const out = []; try { null.x; } catch (error) { out.push(error.message); } finally { out.push("fim"); } try { throw new Error("ops"); } catch ({ message }) { out.push(message); } try { ({}).run(); } catch { out.push("sem função"); } return out; },
  arrays: () => { const list = [3, 1, 10, 2]; return [Array.from({ length: -2 }), [...list].sort(), [...list].sort((a, b) => a - b), list.slice(-2), list.slice(1, -1), list.indexOf(10), list.find(x => x > 3), list.reduce((a, b) => a + b), [[1, [2]], 3].flat(), list.splice(1, 2, "n"), list, Array.from({ length: 3 }, (_, i) => i * i), Array(2).fill(0), new Array(2).fill(1), new Array(3, 4), list.concat([1], 2), [null, undefined, 1].join("-"), [1, 2, 3].reverse(), list.length]; },
  texts: () => ["a-b-c".split("-"), "abc".slice(-2), "abc".substring(2, 0), "aXbX".replace("X", "$&!"), "a1b22".replace(/\\d+/g, m => "<" + m + ">"), "camelCaseText".replace(/([A-Z])/g, "-$1").toLowerCase(), "é".normalize("NFD").length, "7".padStart(3, "0"), "ab".repeat(2), "x".charCodeAt(0), "abc"[1], "abc".at(-1), " a ".trim(), "a,b".split(/,/), "k:v".match(/(\\w):(\\w)/).slice(1), "aba".match(/a/g), "abc".match(/z/), \`\${1}\${null}\${[1, 2]}\`],
  formats: () => [(255).toString(16), (0.5).toString(2), (1.005).toFixed(2), (1.45).toFixed(1), (-2.5).toFixed(0), (10).toFixed(2), parseInt("12.7px", 10), parseInt("ff", 16), parseInt("x"), parseFloat("1.5rem"), Math.round(-2.5), Math.round(2.5), Number.isInteger(5), Number("1e3")].map(String),
  collections: () => { const map = new Map([["a", 1]]); map.set("b", 2).set("a", 3); const keys = []; map.forEach((value, key) => keys.push(key + value)); return [map.get("a"), map.size, map.has("z"), keys, [...map].length, new Set("aab").size]; },
  symbols: () => { const one = Symbol("x"), two = Symbol("x"), shared = Symbol.for("y"), log = []; const own = { [one]: 1, [two]: 2, [shared]: 3, plain: 4 }, copy = { ...own }, watched = new Proxy(own, { get: (target, key) => { log.push(typeof key); return target[key]; } });
    return [typeof shared, own[one], own[two], own[Symbol.for("y")], Symbol.for("y") === shared, one === two, Object.keys(own), JSON.stringify(own), Object.getOwnPropertySymbols(own).map(item => item === one || item === two || item === shared), Reflect.ownKeys(own).length, copy[one] + copy[two], watched[one], watched.plain, log, one in own, Object.hasOwn(own, two), own.hasOwnProperty(Symbol("x")), String(one), one.toString(), one.description, new Map([[one, "a"], [two, "b"]]).get(two), Object.assign({}, own)[shared]]; },
  zeros: () => { const signed = value => Object.is(value, -0) ? "-0" : value; return [0, -0, -0 + 0, Math.round(-0.2), Math.round(0.49999999999999994), Math.round(-2.5), Math.round(4503599627370497), Math.max(-0, 0)].map(signed).concat([Object.is(0, -0), Object.is(NaN, NaN), [0].includes(-0), 0 === -0, 1 ** Infinity, Math.pow(-1, -Infinity)].map(String)); },
  limits: () => ["a,b,c".split(",", undefined), "a,b,c".split(",", 2), "a,b,c".split(/,/, -1), "abc".split("", 0), "7".padStart(3, undefined), "7".padEnd(3, undefined), "7".padStart(3, ""), "\\ufeff\\u00a0 a\\u0085".trim().length, "stra\\u00dfe".toUpperCase(), String.fromCharCode(65601, -65438), [1, 2].splice(), [3, 1, undefined, 2].sort()],
  templates: () => ["$$", "$&", "$\u0060", "$'", "$1-$2", "$3", "$0", "$10", "$01", "$<n>"].flatMap(to => ["xaby".replace("ab", to), "xabcab".replaceAll("ab", to), "xabcy".replace(/(a)(b)/, to), "xabcy".replace(/(?<n>a)(b)?/, to)]),
  named: () => { const found = /(x)?(?<n>a)([(]?)(?<m>b)\\k<n>/.exec("-aba"), seen = []; "ab".replace(/(?<n>a)(b)/, (...all) => { seen.push(all); return ""; }); return [[...found], found.groups.n, found.groups.m, found.index, seen, [..."a1b2".matchAll(/(?<k>[a-z])(\\d)/g)].map(item => [...item, item.groups.k])]; },
  radixes: () => [(255).toString(undefined), (0.1).toString(3), (-0.5).toString(3), (123.456).toString(36), (1e21).toString(16), (-255).toString(2), NaN.toString(2), (-Infinity).toString(16), parseInt("zz", 36), parseInt("0x1F"), parseInt("0x1F", 0), parseInt("9", 8), parseInt("1", 1), parseInt("1", 37), parseInt("-0b1"), parseInt("\\u0661"), parseFloat("-Infinityx"), parseFloat("\\u0661"), parseInt("12", "10")].map(String),
  digits: () => [0, -0, 0.5, 1.005, 25, 123.456, -1.5, 1e21, 5e-324, 1.7976931348623157e308, NaN].map(value => [value.toExponential(), value.toExponential(0), value.toExponential(2), value.toExponential(30), value.toPrecision(), value.toPrecision(1), value.toPrecision(4), value.toPrecision(40)]),
  ranges: () => [() => (1).toString(1), () => (1).toString(37), () => (1).toPrecision(0), () => (1).toPrecision(101), () => (1).toExponential(-1), () => "a".repeat(-1), () => "a".repeat(Infinity), () => JSON.parse("{a:1}"), () => JSON.parse(""), () => { const own = { list: [] }; own.list.push(own); return JSON.stringify(own); }, () => { const own = new Map(), item = { own }; own.item = item; return JSON.stringify(item); }, () => { const part = { a: 1 }; return JSON.stringify([part, part, { part }]); }].map(run => { try { return run(); } catch (error) { return error.name; } }),
  revived: () => { const seen = []; const made = JSON.parse('{"b":1,"a":{"c":2,"gone":3},"list":[1,2]}', function (key, value) { seen.push(key, Array.isArray(this)); return key === "gone" ? undefined : typeof value === "number" ? value + 1 : value; }); return [made, Object.keys(made.a), seen, JSON.parse("5", (key, value) => [key, value])]; },
  repeated: () => { const map = new Map([[NaN, 1], [0, 2]]), out = [], list = [1, 2]; map.set(NaN, 3); map.set(-0, 4); list.forEach(item => { list.push(item); out.push(item); }); return [map.size, map.get(NaN), map.get(0), new Set([NaN, NaN, 0, -0]).size, out, list, Object.is([...new Set([-0])][0], 0)]; },
  owned: () => ["ab".hasOwnProperty("length"), "ab".hasOwnProperty(1), "ab".hasOwnProperty("x"), (3).hasOwnProperty("x"), true.hasOwnProperty("x"), Symbol.iterator.hasOwnProperty("x"), "a".propertyIsEnumerable(0)],
  segments: () => [["grapheme", "e\u0301👍🏽a"], ["word", "Olá, mundo 2x"], ["sentence", "Um. Dois?"]].map(([granularity, text]) => Array.from(new Intl.Segmenter("pt", { granularity }).segment(text), item => [item.segment, item.index, item.isWordLike])),
  described: () => { const key = Symbol("k"), own = Object.defineProperties({}, { [key]: { value: () => 5 }, plain: { value: 1 } }); return [own[key](), own.plain, Object.keys(own)]; },
  replaced: () => [choose(), addon.owner],
  blanks: () => ["a \\u00a0b\\u3000\\u200bc".replace(/\\p{White_Space}|\\p{Cf}/gu, "_"), "a b".replace(/[^\\P{White_Space}]/u, "-")],
  remaining: () => { const key = Symbol("k"), { a, ...rest } = { a: 1, b: 2, [key]: 3 }; return [a, rest, rest[key]]; },
  wrapped: () => { const map = new Map([["a", 1], ["b", 2]]), wrap = inner => Object.assign(Object.create(inner), { next() { const { value, done } = inner.next(); return done ? { value, done } : { value: [value], done }; } }); const empty = new Map(), late = empty.values(); empty.set("x", 1); return [Array.from(wrap(map.values())), [...wrap(map.entries())], [...late], [...empty.values()]]; },
  resolved: () => [{}, { useGrouping: false, minimumFractionDigits: 4 }, { useGrouping: true }].map(options => new Intl.NumberFormat("en-US", options).resolvedOptions()),
  pieces: () => [1234.5, -0.25, 7, NaN].map(item => new Intl.NumberFormat("en-US").formatToParts(item)),
  borrowed: () => { const own = new Set([1]), map = new Map([["a", 2]]), above = Object.getPrototypeOf(own); return [above.has.call(own, 1), above.add.call(own, 3).size, Map.prototype.get.call(map, "a"), Object.keys(above), typeof Set.prototype.get, Array.from(Set.prototype.values.call(own))]; },
  ancestors: () => [{}, [], () => 1, new Map(), /a/, new Square(1)].map(item => { let depth = 0; for (let above = item; above && depth < 9; above = Object.getPrototypeOf(Object(above))) depth++; return depth; }),
  prototypes: () => { const isPlain = item => { const prototype = Object.getPrototypeOf(item); return prototype === null || Object.hasOwn(prototype, "constructor") && typeof prototype.constructor === "function" && Function.prototype.toString.call(prototype.constructor) === Function.prototype.toString.call(Object); }; return [{}, [], new Map(), () => 1, /a/].map(isPlain); },
  borrowed: () => { const own = Object.prototype.hasOwnProperty, tag = Object.prototype.toString; const rest = (source, names) => { const left = {}; for (const key in source) if (Object.prototype.hasOwnProperty.call(source, key) && names.indexOf(key) < 0) left[key] = source[key]; return left; };
    return [rest({ a: 1, b: 2, c: 3 }, ["b"]), own.call({ x: 1 }, "x"), own.call({ x: 1 }, "y"), own.call([5], 0), [5].hasOwnProperty("length"), ({ z: 1 }).propertyIsEnumerable("z"), [[], {}, "t", 1, null, undefined, true, () => 1, /a/, new Map(), new Set()].map(item => tag.call(item)), Array.prototype.slice.call([1, 2, 3], 1), Array.prototype.concat.apply([1], [[2], 3])]; },
  json: () => [JSON.stringify(["\u00a0\u2028é😀<>&'+", "\u0001\b\t\ud800"]), JSON.stringify({ a: [1, undefined, () => 1], b: undefined, c: "á\\"\\n", d: NaN }), JSON.parse('{"x":[1,{"y":null}]}')],
  receivers: () => { const item = { n: 2, twice() { return this.n * 2; }, later: function () { return [1, 2].map(x => x * this.n); }, bare: function () { return this === undefined; } }; const { bare } = item; const other = { n: 5, twice: item.twice }; return [item.twice(), item.later(), bare(), other.twice(), item.twice.call({ n: 7 }), item.twice.apply({ n: 8 }, []), item.twice.bind({ n: 9 })()]; },
  names: () => { const pick = value => value + 1; const item = { pick: function (value) { return pick(value) * 2; }, nested: { pick: value => pick(value) } }; const count = function down(n) { return n < 1 ? ["fim"] : [n, ...down(n - 1)]; }; return [item.pick(1), item.nested.pick(1), count(2), item.pick.name, count.name]; },
  accessors: () => { const seen = []; const item = { base: 1, get value() { return this.base + 1; }, set value(next) { seen.push(next); this.base = next; } }; const first = item.value; item.value = 10; item.value += 5; const copy = { ...item }; item.base = 0; return [first, item.value, copy.value, seen, Object.keys(item)]; },
  swaps: () => { let a = 1, b = 2, c, d; const box = {}; [a, b] = [b, a]; ({ a: c, x: d = 9, ...box.rest } = { a: 5, y: 6 }); [box.first, , ...box.others] = [1, 2, 3, 4]; return [a, b, c, d, box]; },
  counters: () => { const out = []; for (let i = 0; i < 3; i++) { if (i === 1) continue; out.push(() => i); } return out.map(run => run()); },
  bigints: () => { const big = BigInt("9007199254740993"); return [String(big + BigInt(2)), String(big * 2n), typeof big, big > 5, big === BigInt("9007199254740993"), String(-7n / 2n), String(-7n % 3n), Number(12n), Boolean(0n), big.toString()]; },
  dates: () => { const date = new Date("2026-01-02T03:04:05.678Z"); return [date.getTime(), date.toISOString(), new Date(date).getTime(), new Date("2026-01-02").getTime(), new Date("nada").getTime(), new Date(5) - new Date(2), typeof Date.now(), JSON.stringify({ date }), date instanceof Date]; },
  dates: () => { const day = new Date(2026, 4, 10, 15, 30, 5, 7), copy = new Date(day), text = day + 1; copy.setMonth(12); copy.setHours(-1, 90); const late = new Date(2026, 0, 31); late.setMonth(1); class Own extends Date { twice() { return this.getTime() * 2; } } const own = new Own(1000); const failed = () => { try { return new Date(NaN).toISOString(); } catch (error) { return error.name; } };
    return [day.getFullYear(), day.getMonth(), day.getDate(), day.getDay(), day.getHours(), day.getMilliseconds(), day.getTime(), day.getTimezoneOffset(), day.toISOString(), day.toDateString(), day.toUTCString(), copy.getTime(), late.getTime(), text.slice(0, 33), new Date(2026, 11, 31) - new Date(2026, 0, 1), day < copy, day > copy, new Date(99, 0).getFullYear(), new Date(2026, 1, 30).getDate(), JSON.stringify({ day }), day instanceof Date, own instanceof Own, own instanceof Date, own.twice(), new day.constructor(5).getTime(), Object.prototype.toString.call(day), String(new Date(NaN)), new Date(NaN).getDay(), failed(), Date.UTC(2024, 1, 29), Date.UTC(-1, 0), new Date(-1e13).toISOString(), new Date(8.64e15).toISOString(), new Date(8.64e15 + 1).getTime(), new Date(-62198755200000).toISOString(),
      ...["2026-05-10", "2026-05-10T10:00", "2026-05-10T10:00:00.123456Z", "2026-05-10T10:00+05:30", "2026-05", "2026", "+012026-01-01", "2026-02-30T24:00:00Z"].map(value => Date.parse(value)), ...[1, 59, 366, 719528, 2932896, -719529].map(value => { const own = new Date(value * 86400000); return [own.getUTCFullYear(), own.getUTCMonth(), own.getUTCDate(), own.getUTCDay()]; }), day.setTime(3), +day, new Date(2026, 0, 1).setFullYear(2024, 1, 29), new Date(NaN).setMonth(3)]; },
  values: () => { const own = { valueOf() { return 7; }, toString() { return "x"; } }; return [own + 1, own * 2, own > 6, String(own), +own, own == 7]; },
  formatting: () => { const plain = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 20 }), fixed = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return [plain.format(1e21), plain.format(1.5e-7), fixed.format(1234567.005), fixed.format(-0.5), new Intl.NumberFormat("en-US").format(1234.5678)]; },
  failures: () => { const kinds = []; for (const make of [() => new Error("a"), () => new RangeError("b"), () => new TypeError("c")]) { const error = make(); kinds.push([error instanceof Error, error instanceof RangeError, String(error), error.name]); } try { null.x; } catch (error) { kinds.push(error instanceof Error); } return kinds; },
  classes: () => { const shape = new Shape(), square = Square.create(3); square.title = "novo"; return [Shape.first, Shape.reveal(), shape.label(), shape.title, shape.describe(), String(shape), \`\${square}\`, square.label(), square.describe(), square.kind, square.grow(), square.half(), Object.keys(square), { ...square }.name, JSON.stringify(shape), "area" in square, square.hasOwnProperty("area"), Square.is(square), Square.is(shape), Square.name, square.constructor === Square, typeof Square]; },
  heritage: () => { const square = new Square(1), problem = new Problem("ops", 7), stack = new Stack(); stack.push(1, 2); return [square instanceof Square, square instanceof Shape, new Shape() instanceof Square, problem instanceof Problem, problem instanceof RangeError, problem instanceof Error, problem instanceof TypeError, String(problem), problem.code, stack.top(), stack.length, Array.isArray(stack), stack instanceof Stack, [...stack], Object.getPrototypeOf(square) === Square.prototype, Object.getPrototypeOf(Square) === Shape]; },
  expressions: () => { const field = "campo"; const Made = class Inner { static [field] = 1; [field + 1] = 2; [field]() { return Inner[field]; } }; const mix = Base => class extends Base { extra() { return "x" + super.area(); } }; class Mixed extends mix(Shape) {} const made = new Made(); return [Made.campo, made.campo1, made.campo(), new Mixed().extra(), new Mixed("m").name, new (class { n = 5; })().n]; },
  results: () => { class Same { constructor(item) { if (item) return item; this.own = true; } } class Late extends Same { constructor(item) { const start = () => super(item); start(); this.late = true; } } const kept = {}; try { Same(); } catch (error) { kept.message = error.message; } return [new Same(kept) === kept, new Same().own, new Late(kept) === kept, kept, new Late().own]; },
  legacy: () => { const own = new Legacy(3), bare = Legacy(4); const Dynamic = [Legacy, Map][0]; class Next extends Legacy { read() { return super.read() + 1; } } return [own.read(), bare.read(), own instanceof Legacy, new Dynamic(5).read(), new Next(6).read(), new Next(6) instanceof Legacy, new own.constructor(8).read(), Object.create(own).read()]; },
  generators: () => { const start = [zero, one]; closed.length = 0; const run = naturals(3), steps = [run.next(), run.next(10), run.next(), run.next()]; const out = []; for (const n of naturals()) { if (n > 2) break; out.push(n); } const early = naturals(); early.next(); return [start, steps, out, [...naturals(3)], early.return("cedo"), early.next(), Math.max(...naturals(4)), closed, new Map([...naturals(2)].map(n => [n, n])).size]; },
  delegation: () => { const log = []; function* inner() { try { log.push(yield 1); yield 2; } catch (error) { log.push(error.message); yield "tratado"; } finally { log.push("fecha"); } return "valor"; } function* outer() { log.push(yield* inner()); yield* [7, 8]; yield* "ab"; } const first = outer(); const got = [first.next(), first.next("enviado"), first.throw(new Error("falha")), first.next(), first.next()]; const second = outer(); second.next(); got.push(second.return("r"), second.next()); try { outer().throw(new Error("antes")); } catch (error) { got.push(error.message); } return [got, log, [...outer()]]; },
  iterables: () => { const range = { from: 1, to: 3, *[Symbol.iterator]() { for (let n = this.from; n <= this.to; n++) yield n; } }; class List { items = [4, 5]; [Symbol.iterator]() { let index = 0; return { next: () => index < this.items.length ? { value: this.items[index++], done: false } : { value: undefined, done: true } }; } } const map = new Map([["a", 1], ["b", 2]]); const [head, ...tail] = range; const [[key]] = map; let last; [, last] = new Set([8, 9]); const entries = [7, 8].entries(); return [[...range], Array.from(new List()), head, tail, key, last, map.keys().next().value, [...map.values()], Array.from(map.entries()), entries.next(), entries.next().value, entries.next().done, typeof [][Symbol.iterator], typeof ({})[Symbol.iterator], new Set(range).size, "é!"[Symbol.iterator]().next()]; },
  patterns: () => { const out = [], search = /(\\w)(\\d)?/g; let found; while ((found = search.exec("a1 b")) !== null) out.push([found[0], found[2], found.index, search.lastIndex]); const sticky = /b/y; sticky.lastIndex = 1; const named = "2026-12".match(/(?<ano>\\d+)-(?<mes>\\d+)/).groups;
    return [out, search.lastIndex, sticky.test("abc"), sticky.lastIndex, sticky.test("abc"), named.ano, [..."a1b22".matchAll(/[a-z](\\d+)/g)].map(item => [item[1], item.index]), "a\\n".replace(/a$/, "x"), "a\\nb".replace(/^b$/m, "x"), "é b".split(/\\b/), "a1b".split(/(\\d)|(x)/), "abc".split(/(?:)/), "".split(/x/), ",a,".split(/,/), /^[\\w-.]+$/.test("a-.b"), "ação".normalize("NFD").replace(/\\p{M}/gu, ""), "ação ى".normalize("NFD").replace(/(?=\\p{M})[\\p{Diacritic}\\p{Script=Arabic}]/gu, ""), "a\\u3000b".split(/\\p{White_Space}/u), "a b".replace(/\\P{White_Space}/gu, "x"), /a.c/s.test("a\\nc"), /a.c/.test("a\\rc"), /[^]/.test("\\n"), "٣".search(/\\d/), String(/a\\/b/gi), /x/gi.flags, new RegExp(/x/g).global, "a.b".match(".").index, Math.hypot(3, 4), Number.isSafeInteger(2 ** 53)]; },
  json: () => { const data = { a: 1, b: [1, { c: "x" }], d: [], e: {}, f: undefined, g: () => 1 }; return [JSON.stringify(data, null, 2), JSON.stringify(data, null, "--"), JSON.stringify(data, ["b", "c"]), JSON.stringify(data, (key, value) => typeof value === "number" ? value + 1 : value), JSON.stringify([undefined, NaN], null, 1), String(JSON.stringify(undefined)), JSON.stringify({ at: { toJSON: key => "k" + key } })]; },
  builds: () => { const out = []; if (process.env.NODE_ENV !== "production") { out.push(ausente.dev()); } else out.push("final"); if (process.env.NODE_ENV === "development") out.push(ausente); process.env.NODE_ENV !== "production" && ausente(); process.env.NODE_ENV === "production" || ausente(); let kept = "nada"; try { kept = require("opcional"); } catch (error) { kept = error.name + error.message; } const lost = new ReferenceError("sumiu"); return [out, process.env.NODE_ENV !== "production" ? ausente : "curto", kept.startsWith("ReferenceError"), lost instanceof ReferenceError, String(lost), size]; },
  exits: () => { const log = []; const wins = mode => { try { if (mode === 1) return log.push("dentro"); if (mode === 2) throw new Error("erro"); log.push("corpo"); } catch (error) { if (mode === 2) return "tratado" + error.message; } finally { if (mode < 3) { log.push("fim"); if (mode) return "final" + mode; } } return "depois"; };
    const keeps = flag => { try { return "valor"; } finally { if (flag) return "troca"; log.push("limpa"); } }; const fails = flag => { try { throw new Error("sobe"); } finally { if (flag) return "engole"; } }; const loops = () => { for (let i = 0; i < 3; i++) { try { throw new Error("x"); } finally { if (i < 2) continue; break; } } return "saiu"; };
    const limit = (list, count) => { let step, run, done = true, failed = false, error; const out = [], source = list[Symbol.iterator](); try { if (count === 0) { if (Object(source) !== source) return; done = false; } else for (; !(done = (step = source.next()).done) && (out.push(step.value), out.length !== count); done = true); } catch (item) { failed = true; error = item; } finally { try { if (!done && source.return != null && (run = source.return(), Object(run) !== run)) return; } finally { if (failed) throw error; } } return out; };
    let raised; try { fails(false); } catch (error) { raised = error.message; } return [wins(0), wins(1), wins(2), wins(3), keeps(true), keeps(false), fails(true), raised, loops(), limit(new Set([1, 2, 3]), 2), limit([4], 3), log]; },
  encoding: () => [encodeURI("a b/é?x=1&y"), encodeURIComponent("a b/é?x=1&y'(z)!*")]
};
const wait = (value, times = 1) => times ? Promise.resolve().then(() => wait(value, times - 1)) : value;
export const later = {
  loading: async out => { const task = import("./parts.mjs"); out.push(typeof task.then); const all = await task; out.push(typeof all.default, all.half(8)); await import("./parts.mjs").then(({ half }) => out.push(half(4))); try { await import("not-installed"); } catch { out.push("ausente"); } },
  order: async out => { out.push(1); const task = (async () => { out.push(2); await null; out.push(5); return 6; })(); Promise.resolve().then(() => out.push("t1")).then(() => out.push("t2")); out.push(3); const value = await task; out.push(value); },
  nested: async out => { const inner = async () => wait("a", 2); Promise.resolve().then(() => out.push(1)).then(() => out.push(2)).then(() => out.push(3)).then(() => out.push(4)).then(() => out.push(5)).then(() => out.push(6)); out.push(await inner()); },
  errors: async out => { const fail = async () => { throw new Error("ops"); }; try { await fail(); } catch (error) { out.push(error.message); } finally { await null; out.push("fim"); } await fail().catch(error => out.push("c:" + error.message)); await Promise.reject(3).finally(() => out.push("f")).then(null, value => out.push(value)); },
  returns: async out => { const early = async flag => { try { if (flag) return "cedo"; await null; } finally { out.push("fecha"); } return "tarde"; }; out.push(await early(true), await early(false)); },
  groups: async out => { out.push(await Promise.all([1, wait(2, 3), Promise.resolve(3)]), await Promise.race([wait("lento", 5), wait("rapido", 1)]), await Promise.allSettled([wait(1), Promise.reject("r")])); try { await Promise.all([wait(1, 4), Promise.reject("x")]); } catch (error) { out.push(error); } },
  exits: async out => { const run = async flag => { try { return await wait("a"); } finally { await null; if (flag) return "b"; } }; out.push(await run(true), await run(false)); },
  loops: async out => { for (const item of [1, 2]) out.push(await wait(item, item)); for (let i = 0; i < 3; i++) { if (i === 1) continue; out.push(await i); } let { a, b = await wait(4) } = await { a: 3 }; ({ a } = await wait({ a: a + 1 })); out.push(a, b, [await 1, await 2], \`\${await wait("m")}\`, (await wait({ x: () => 9 })).x()); },
  streams: async out => { const log = []; async function* count(to) { try { for (let n = 0; n < to; n++) { const got = yield wait(n, 2); if (got) log.push(got); } return wait("fim"); } finally { await null; log.push("fecha"); } }
    const run = count(3); out.push(await Promise.all([run.next(), run.next("x"), run.next(), run.next("y"), run.next()])); const early = count(9); await early.next(); out.push(await early.return(wait("cedo")), await early.next(), await count(2).return("antes")); const failed = count(9); await failed.next(); try { await failed.throw(new Error("ops")); } catch (error) { out.push(error.message); } out.push(await failed.next(), log, typeof run.next, run[Symbol.asyncIterator]() === run); },
  awaiting: async out => { async function* letters() { try { yield "a"; yield "b"; yield "c"; } finally { out.push("solta"); } } for await (const item of letters()) { if (item === "b") continue; out.push(item); } for await (const item of letters()) { out.push(item); break; } try { for await (const item of letters()) throw new Error(item); } catch (error) { out.push(error.message); }
    for await (const [key, value] of [wait(["k", 1], 2), ["j", 2]]) out.push(key + value); class Feed { items = [1, 2]; async *[Symbol.asyncIterator]() { for (const item of this.items) yield item * 2; } } let last; for await (last of new Feed()) out.push(last); const own = { [Symbol.asyncIterator]() { let n = 0; return { next: async () => ({ value: n++, done: n > 3 }), return: async () => { out.push("fechou"); return {}; } }; } }; for await (const n of own) if (n === 1) break; const read = async () => { for await (const n of own) if (n === 2) return "saiu" + n; }; out.push(await read()); },
  handing: async out => { async function* inner() { try { out.push("r:" + (yield 1)); yield 2; } catch (error) { out.push("c:" + error.message); yield "tratado"; } finally { out.push("f"); } return "valor"; } async function* outer() { out.push(yield* inner()); yield* [wait(7), 8]; } const first = outer(); out.push(await first.next(), await first.next("enviado"), await first.throw(new Error("falha")), await first.next(), await first.next(), await first.next()); const second = outer(); await second.next(); out.push(await second.return("r"), await second.next()); },
  turns: async out => { async function* two() { out.push("i"); yield 1; out.push("m"); yield 2; } const run = two(); out.push("antes"); const ended = run.next().then(step => out.push(step)); out.push("depois"); Promise.resolve().then(() => out.push("t1")).then(() => out.push("t2")).then(() => out.push("t3")); await ended; const broken = (async function* () { throw new Error("quebra"); })(); await broken.next().catch(error => out.push(error.message)); out.push(await broken.next()); },
  custom: async out => { out.push(await { then(done) { done("proprio"); } }); out.push(await new Promise((done, fail) => { done(1); fail(2); })); await new Promise(() => { throw new Error("no executor"); }).catch(error => out.push(error.message)); const item = { n: 4, async read() { await null; return this.n; } }; out.push(await item.read()); await new Promise(done => queueMicrotask(done)); out.push("fila"); }
};`;
const parts = `export function half(value) { return value / 2; }
export const list = Object.freeze(["l"]);
const label = "tag";
export default label;`;

const extra = `
import old from "old";
import * as whole from "old";
import { loose } from "old/loose";
import named from "old/tools/named";
import * as reexported from "./reexported.mjs";
import { seen } from "./effects.mjs";
import { shared as hooked } from "./shared.mjs";
import { wrapped } from "./hooks.mjs";
import inner from "old/inner";
const label = (parts, ...values) => [parts, parts.raw, values];
const same = () => label\`a\${1}b\`[0];
export const extra = {
  packages: () => [old.twice(4), old.deep.value, whole.default.twice(6), named.default, loose, Object.keys(reexported).sort(), reexported.first, old.name, old.mode],
  effects: () => seen,
  hooks: () => [hooked.run(1), wrapped(2), inner],
  shapes: () => { const own = { a: 1, b: 2 }; Object.defineProperty(own, "a", { value: 3, enumerable: true }); const body = () => 1; class Tagged { get [Symbol.toStringTag]() { return "Marcado"; } }
    return [Object.keys(own), "call" in body, "push" in [], "length" in [], "nada" in body, body.constructor === Function, [new Error("x"), new Tagged(), [], {}, null].map(item => Object.prototype.toString.call(item)), decodeURI("%C3%A1%20%2f%3F%41")]; },
  tagged: () => { const own = { n: 3, tag(parts, value) { return parts[0] + value * this.n; } }; return [label\`x\${1}\\n\${"y"}\`, own.tag\`v\${2}\`, same() === same(), String.raw\`a\\n\${1}\`]; },
  live: () => { const out = [], map = new Map([[1, "a"], [2, "b"], [3, "c"]]); map.forEach((value, key) => { out.push(key + value); if (key === 1 && value === "a") { map.delete(1); map.delete(2); map.set(4, "d"); map.set(1, "z"); } if (key === 4) map.set(3, "x"); }); const set = new Set([1, 2, 3]); for (const item of set) { out.push(item); if (item < 3) { set.delete(item); set.add(item + 10); } if (item === 12) set.clear(); } const keys = map.keys(); keys.next(); map.set(9, "n"); out.push(...keys, [...map.values()].join(), set.size); return out; },
  labels: () => { const out = []; outer: for (let i = 0; i < 4; i++) { for (const j of [0, 1, 2]) { if (j === 1 && i === 1) continue outer; if (i === 3) break outer; out.push(i * 10 + j); } out.push("fim" + i); } block: { if (out.length) break block; out.push("nunca"); } let n = 0; again: do { n++; while (true) { if (n < 3) continue again; break again; } } while (true); return [out, n]; },
  proxies: () => { const log = []; const own = new Proxy({ a: 1 }, { get: (target, key) => { log.push(key); return target[key] ?? "sem"; }, set: (target, key, value) => { target[key] = value * 2; return true; }, has: (_, key) => key === "x" }); own.b = 4; const call = new Proxy((a, b) => a + b, { apply: (target, self, args) => target(...args) * 10, get: (_, key) => key + "!" }); return [own.a, own.b, own.c, "x" in own, "a" in own, call(1, 2), call.nome, typeof call, log]; },
  arrays: () => { const list = [3, 1, 2, 1]; return [list.findLastIndex(x => x === 1), list.reduceRight((all, x, i) => all + x + ":" + i, ""), list.toSorted(), list.toReversed(), list.toSpliced(1, 2, 9), list.with(-1, 7), list.indexOf(1, 2), list.indexOf(1, -1), list.lastIndexOf(1, 2), list.includes(3, 1), [1, 2, 3, 4, 5].copyWithin(0, 3), [3, undefined, 1, NaN].sort((a, b) => a - b).length, [5, undefined, 1].sort(), list]; },
  texts: () => ["abcdef".substr(-3, 2), "abcdef".substr(1), "abc".endsWith("b", 2), "abcabc".lastIndexOf("abc", 2), "ÁB".toLocaleLowerCase(), " a ".trimLeft(), "\\ud800a".isWellFormed(), "\\ud800a".toWellFormed(), "a\\udc00".codePointAt(1), "😀".codePointAt(0)],
  numbers: () => [(123.456).toPrecision(4), (0.00001).toPrecision(1), (1e-9).toPrecision(3), (123456).toPrecision(2), (0).toPrecision(3), (12345).toExponential(2), (0.5).toExponential(), Math.sign(NaN), Math.sign(-3), Math.log2(8), Math.log10(1000), Math.cbrt(27), Math.clz32(1), Math.imul(0xffffffff, 5), Math.fround(0.1), Math.tan(0), Math.exp(0), Math.LN2],
  detached: () => { const list = Function.prototype.bind.call(Function.prototype.call, [].slice); const cut = [].slice.bind([4, 5, 6], 1); return [list([1, 2, 3], 1), cut(), cut(2), Function.prototype.call.call(function (x) { return this.a + x; }, { a: 1 }, 2), Function.prototype.apply.call(Math.max, null, [1, 9]), ({}).hasOwnProperty.call({ a: 1 }, "a"), "".trim.call(" b ")]; },
  lengths: () => [(() => 1).length, ((a, b) => a).length, ((a, b = 1, c) => a).length, ((a, ...rest) => a).length, function (a) { return this; }.length, (async a => a).length, ((a, b, c) => a).bind(null, 1).length],
  objects: () => { class Kind { get [Symbol.toStringTag]() { return "tipo"; } } return [({}).constructor === Object, [].constructor === Array, "a".constructor === String, ({}).toString === Object.prototype.toString, Object.groupBy([1, 2, 3], x => x % 2 ? "impar" : "par"), Reflect.set({}, "a", 1), decodeURIComponent("%C3%A1%20b"), Object.isFrozen(1), Object.getOwnPropertyDescriptors({ a: 1 }), new Kind()[Symbol.toStringTag]]; }
};`;

const binding = `
import { useState } from "virtual-view";
export let n = 0; export function inc() { n++; } export let made = {}; export const zeta = 1; export { useState };
export default "padrão"; export * as inner from "./inner.mjs"; export function own() { return this === undefined ? "nada" : typeof this; }`;
const exact = `
import * as space from "./binding.mjs";
import { n as live, inc } from "./binding.mjs";
import legacy, * as old from "./legacy.cjs";
import { trace } from "./inner.mjs";
import frozen, { changing, change } from "./snapshot.mjs";
import partial, { partly, alter } from "./snapshot-part.mjs";
import * as snapshot from "./snapshot.mjs";
import * as mixed from "./mixed.mjs";
const caught = run => { try { return run(); } catch (error) { return error.name; } };
const all = list => list.map(run => run());
const moduleConst = 1;
const { moduleField } = { moduleField: 1 };
export const exact = {
  stringPositions: () => [-Infinity, -3, -1, 0, 1.9, 3, Infinity, NaN, undefined].map(i =>
    ["abc".startsWith("c", i), "abc".endsWith("ab", i), "abc".includes("a", i), "abc".indexOf("a", i), "abc".lastIndexOf("c", i), "abc".slice(i)]),
  fixedDecimals: () => [2.55, 1.005, -2.5, -0, -0.001, 1e-30, 1e20, 1e21, NaN, Infinity].map(n =>
    [n.toFixed(0), n.toFixed(1), n.toFixed(2), n.toFixed(100)]),
  loopControl: () => { const out = []; for (let i = 0; i < 3; i++) out.push(i); return out; },
  loopRewritten: () => { const runs = []; for (let i = 0; i < 3; i++) { runs.push(() => i); for (i of [i + 1]); } return all(runs); },
  loopChanged: () => { const runs = []; for (let i = 0; i < 6; i++) { runs.push(() => i); i += 1; runs.push(() => i); } return all(runs); },
  loopShared: () => { const runs = []; for (let i = 0; i < 3; i++) { runs.push(() => i, () => i++, () => i); } return [all(runs), all(runs)]; },
  loopHead: () => { const runs = []; for (let i = 0, start = () => i; runs.push(start, () => i), i < 3; runs.push(() => i), i++) { runs.push(() => i); } return all(runs); },
  loopJumps: () => { const runs = []; for (let i = 0; i < 9; i++) { runs.push(() => i); if (i === 1) continue; if (i === 6) break; i++; switch (i) { case 3: continue; default: i++; } } return all(runs); },
  loopFinally: () => { const runs = [], log = []; for (let i = 0; i < 5; i++) { try { runs.push(() => i); i++; } finally { log.push(i); if (i === 3) continue; } log.push("f" + i); } return [all(runs), log]; },
  loopLabels: () => { const runs = []; outer: for (let i = 0; i < 5; i++) { for (let j = 0; j < 3; j++) { runs.push(() => i * 10 + j); if (j === 1) { i++; continue outer; } if (i === 4) break outer; } } return all(runs); },
  loopParts: () => { const runs = []; for (let [a, { b }] = [0, { b: 5 }]; a < b; a++, b--) { runs.push(() => [a, b]); [a] = [a + 0]; } return all(runs); },
  loopClass: () => { const kinds = []; for (let i = 0; i < 2; i++) { kinds.push(class { value = i; }); i += 0; } return kinds.map(Kind => new Kind().value); },
  loopReturn: () => { for (let i = 0; ; i++) { const read = () => i; if (i === 2) return read(); } },
  loopNested: () => { const runs = []; for (let i = 0; i < 2; i++) { runs.push(() => i); for (const x of [1, 2, 3]) { if (x === 2) continue; i += 0; runs.push(() => x + i); } let k = 0; while (k < 2) { k++; if (k === 1) continue; } } return all(runs); },
  constant: () => [caught(() => { const value = 1; value = 2; return value; }), caught(() => { const value = 1; value += 1; return value; }), caught(() => { const value = 1; value++; return value; }), caught(() => { const value = 1; [value] = [2]; return value; }),
    caught(() => { const value = 1; for (value of [2]); return value; }), caught(() => { for (const i = 0; i < 2; i++); return "sem erro"; }), caught(() => { const { value } = { value: 1 }; ({ value } = { value: 2 }); return value; })],
  constantLogic: () => { const log = [], one = 1, none = null; const add = value => (log.push(value), value); return [caught(() => one ??= add(2)), caught(() => none ??= add(3)), caught(() => one ||= add(4)), caught(() => one &&= add(5)), caught(() => { one = add(6); }), one, none, log]; },
  constantModule: () => [caught(() => { moduleConst = 2; }), caught(() => { moduleField++; }), caught(() => { live = 2; }), caught(() => { space = 2; }), moduleConst, moduleField],
  constantClass: () => [caught(() => { class Own { static change() { Own = 1; } } Own.change(); return "sem erro"; }), (() => { class Own {} Own = 3; return Own; })()],
  temporal: () => [caught(() => { const read = () => pending; return String(read()); let pending = 5; }), caught(() => { const value = other; const other = 1; return String(value); }), caught(() => { let own = own + 1; return String(own); }), caught(() => { typeof late; let late; return "sem erro"; }),
    caught(() => { late = 1; let late; return late; }), caught(() => { return read(); const value = 1; function read() { return String(value); } }), caught(() => { const made = new Late(); class Late {} return typeof made; }), caught(() => { const { a = b, b } = {}; return String(a); })],
  temporalOuter: () => { const x = "fora"; return [caught(() => { { const seen = x; let x = 1; return seen; } }), x]; },
  temporalSwitch: () => { const pick = key => caught(() => { switch (key) { case 0: let value = "um"; return value; case 1: return String(value); default: value = 1; return value; } }); return [pick(0), pick(1), pick(2)]; },
  switchFunction: () => { switch (1) { case 0: function twice(x) { return x * 2; } default: return twice(4); } },
  temporalFine: () => { const out = []; for (let turn = 0; turn < 2; turn++) { const read = () => value; let value; out.push(read()); value = turn; out.push(read()); } const even = n => n === 0 || odd(n - 1), odd = n => n !== 0 && even(n - 1); return [out, even(4), run(), typeof later]; var later = 1; function run() { return "içada"; } },
  integers: () => [String(2n ** 64n), String(2n ** 64n + 1n), caught(() => String(2n ** -1n)), caught(() => String(2n ** 1)), caught(() => String(1n / 0n)), caught(() => String(1n % 0n)), caught(() => String(+1n)), caught(() => String(Math.pow(2n, 2n))), caught(() => String(Math.max(1n, 2)))],
  integerSteps: () => { let big = 2n ** 64n; const before = big++; const after = ++big; big--; big **= 2n; return [String(before), String(after), String(big), typeof before]; },
  integerBits: () => [String(12n & 10n), String(12n | 3n), String(12n ^ 10n), String(1n << 70n), String(-5n >> 1n), String(8n << -2n), String(~5n), caught(() => String(8n >>> 1n)), caught(() => String(1n & 1)), 12 & 10, -5 >>> 28],
  integerOrder: () => [2n ** 64n < 2n ** 64n + 1n, 2n ** 64n >= 2n ** 64n + 1n, 1n < 1.5, 2n > 1.5, 1n == 1, 2n ** 64n + 1n == 2 ** 64, 1n === 1, 3n > "2", "4" > 3n, 1n < NaN, 1n < Infinity, -1n > -Infinity, 1n == "1", 0n == "", 1n == true],
  nominal: () => { const list = new Int32Array(1), map = new Map(), error = new TypeError("x"), done = Promise.resolve(); { function Int32Array() {} function Map() {} function TypeError() {} class Promise {} function Array() {} function Object() {} return [list instanceof Int32Array, map instanceof Map, error instanceof TypeError, done instanceof Promise, [] instanceof Array, {} instanceof Object]; } },
  nominalKnown: () => [new Int32Array(1) instanceof Int32Array, new Map() instanceof Map, new Set() instanceof Map, new TypeError("x") instanceof Error, new Error("x") instanceof TypeError, [] instanceof Array, [] instanceof Object, (() => 1) instanceof Function, /a/ instanceof RegExp, Promise.resolve() instanceof Promise],
  nominalOwn: () => { class Even { static [Symbol.hasInstance](value) { return value % 2 === 0; } } class Many extends Map {} return [2 instanceof Even, 3 instanceof Even, new Many() instanceof Many, new Many() instanceof Map]; },
  live: () => { const alias = space, before = space.n; space.inc(); inc(); return [space.n - before, alias.n === space.n, live === space.n, alias === space, space.made === space.made]; },
  spaceKeys: () => [Object.keys(space), space.default, space.inner.trace(1), space.inner === space.inner, "n" in space, "nada" in space, space.nada, "toString" in space, space.hasOwnProperty, typeof space.useState, Object.keys({ ...space }).length, space.own(), Object.prototype.toString.call(space)],
  spaceClosed: () => [caught(() => { space.n = 9; }), caught(() => { space.nova = 9; }), caught(() => { delete space.n; }), caught(() => delete space.nada), caught(() => Object.defineProperty(space, "nova", { value: 1 })), "nova" in space],
  spaceCommon: () => { const before = old.default.count; legacy.add(); return [old.default === legacy, old === old, old.default.count - before]; },
  faults: () => [caught(() => null.a), caught(() => { undefined.a = 1; }), caught(() => (1)()), caught(() => ({}).nada()), caught(() => { for (const x of 5); }), caught(() => [].reduce((a, b) => a)), caught(() => "a" in 1), caught(() => { class A {} A(); }), caught(() => Promise())],
  traced: () => trace(2),
  logicOnce: () => { const log = [], own = { b: 1 }, key = name => (log.push(name), name), at = () => (log.push("dono"), own); at()[key("a")] ??= 5; at()[key("a")] ||= 6; at()[key("b")] &&= 7; at()[key("c")] ||= key("valor"); at().b ??= key("nunca"); return [own, log]; },
  logicSuper: () => { const log = []; class Base { get kept() { return this.store; } set kept(value) { this.store = value; } } class Own extends Base { fill() { return [super[(log.push("x"), "kept")] ??= 4, super.kept ||= 5]; } } return [new Own().fill(), log]; },
  logicName: () => { const seen = []; const make = {}; make.run ??= () => 1; let named; named ??= () => 2; return [make.run(), named(), seen]; },
  early: () => { const b = "fora", a = "fora"; return [caught(() => ((a = b, b = 1) => a)()), ((a = b, b = 1) => a)(5), caught(() => ((a = a) => a)()), caught(() => (({ x = b }, b) => x)({}, 1)), caught(() => (([x = y, y]) => x)([undefined, 1])),
    ((a = () => b, b = 1) => a())(), ((a, b = a) => b)(3), (function (a = 1, b = () => a) { a = 9; return b(); })(), ((run = n => n ? run(n - 1) : "fim") => run(3))(), caught(() => new (class { constructor(a = b, b = 1) { this.a = a; } })().a), ((a, { b = a } = {}) => b)(4)]; },
  earlyHead: () => { const x = 1, list = [1, 2], out = []; return [caught(() => { for (let x = x + 1; ;) return x; }), caught(() => { for (let a = x2, x2 = 1; ;) return a; }), caught(() => { for (const list of list) return list; }), caught(() => { for (const key in { a: key }) return key; }),
    caught(() => { for (const list of [() => list]) return list(); }), caught(() => { for (const [a = b, b] of [[undefined, 1]]) return a; }), (() => { for (let i = 0, read = () => i; i < 2; i++) out.push(read()); return out; })(), (() => { for (let a = 1, b = a + 1; ;) return b; })()]; },
  ownName: () => [caught(() => (function own() { own = 1; return typeof own; })()), (function own(own) { own = 1; return own; })(2), (function own() { var own = 3; own = 4; return own; })()],
  snapshots: () => { const before = [frozen, changing, partial, partly]; change(); alter(); return [before, frozen, changing, snapshot.default, partial, partly]; },
  mixedStars: () => [Object.keys(mixed), "same" in mixed, mixed.same, mixed.local, mixed.shared],
  spaceNature: () => [Object.getPrototypeOf(space), Object.isExtensible(space), Object.isFrozen(space), Object.isSealed(space), Reflect.set(space, "zeta", 2), Reflect.deleteProperty(space, "zeta"), Reflect.deleteProperty(space, "nada"), Reflect.defineProperty(space, "nova", { value: 1 }), caught(() => typeof Object.freeze(space)), typeof space.constructor, space.zeta],
  integerTexts: () => [16n == "0x10", "0b101" == 5n, 8n == "0o10", 1n == "0x", 1n == "-0x1", 17n > "0x10", 1n == "abc", String(BigInt("0x10")), String(BigInt("0b101")), String(BigInt(" 12 ")), String(BigInt("-7")), String(BigInt(true)), caught(() => BigInt("1.5")), caught(() => BigInt(1.5)), caught(() => BigInt(undefined)), caught(() => BigInt(null)), Number("0b101"), Number("0o17"), Number("0xffffffffffffffffff"), Number("-0x1"), Number("0x"), +"0xg"],
  integerParts: () => [(255n).toString(16), (-255n).toString(2), (0n).toString(8), (35n).toString(36), (2n ** 70n).toString(), String(BigInt.asUintN(8, 257n)), String(BigInt.asUintN(8, -1n)), String(BigInt.asIntN(8, 255n)), String(BigInt.asIntN(8, 127n)), String(BigInt.asIntN(0, 5n)), caught(() => JSON.stringify({ a: 1n })), caught(() => isNaN(1n)), caught(() => isFinite(1n)), caught(() => new Int32Array([1n]).length)],
  integerLimits: () => { const huge = 2n ** 40n; return [1n ** huge, 0n ** huge, (-1n) ** (huge + 1n), (-1n) ** huge, 1n >> huge, -1n >> huge, 0n << huge, 5n << -huge].map(String).concat(caught(() => 2n ** huge), caught(() => 1n << huge)); },
  integerObjects: () => { const own = { valueOf: () => 5n }, one = { valueOf: () => 3 }; return [own * 2n, own - 1n, own ** 2n, own / 2n, own % 3n, -own, ~own].map(String).concat(typeof -own, caught(() => +own), caught(() => own * 2), one * 2, one - 1, -one, +one, new Date(5) - new Date(2), -new Date(4), [3] * [2], Number(own)); },
  listNature: () => { const list = new Int32Array([1, 2]); return [list.constructor === Int32Array, Object.getPrototypeOf(list) === Int32Array.prototype, Object.prototype.toString.call(list), list.constructor.name, [].constructor === Array, new list.constructor(2).length]; },
  instances: () => { const list = new Int32Array(1), Own = class {}, Bound = Own.bind(null), bare = Object.create(null); return [list instanceof Int32Array.bind(null), new Own() instanceof Bound, new Own() instanceof Bound.bind(null), caught(() => list instanceof {}), caught(() => list instanceof 5), caught(() => list instanceof "a"), bare instanceof Object, ({}) instanceof Object, Object.create({}) instanceof Object]; },
  bareObject: () => { const bare = Object.create(null), cut = Object.setPrototypeOf({ a: 1 }, null), written = { __proto__: null, a: 1 }, above = { __proto__: { b: 2 }, a: 1 }; bare.x = 1; return [Object.getPrototypeOf(bare), Object.getPrototypeOf(cut), "toString" in bare, "constructor" in cut, typeof bare.hasOwnProperty, typeof bare.constructor, Object.keys(bare), Object.keys(written), Object.getPrototypeOf(written), above.b, Object.keys(above), Object.prototype.toString.call(bare), { ...bare }.x, typeof { ...bare }.toString]; }
};`;

test("translated scripts give the same values as Node", async t => {
  const root = mkdtempSync(join(tmpdir(), "script-translator-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(root, "node_modules/pack/dist"), { recursive: true });
  writeFileSync(join(root, "node_modules/pack/package.json"), '{"name":"pack","type":"module","exports":{".":{"require":"./no.cjs","import":"./node.mjs","module":"./dist/index.js"}}}');
  writeFileSync(join(root, "node_modules/pack/node.mjs"), 'import { readFileSync } from "node:fs"; export const size = readFileSync ? 12 : 0;');
  writeFileSync(join(root, "node_modules/pack/dist/index.js"), 'export { size } from "./size.js";');
  writeFileSync(join(root, "node_modules/pack/dist/size.js"), "export const size = 12;");
  mkdirSync(join(root, "node_modules/old/cjs"), { recursive: true });
  writeFileSync(join(root, "node_modules/old/package.json"), '{"name":"old","exports":{".":{"default":"./index.js"},"./loose":{"module":"./loose.js","default":"./loose.mjs"},"./tools/*":{"import":"./cjs/*.js"},"./inner":"./inner.mjs"},"imports":{"#parts/*":"./parts/*.mjs"}}');
  writeFileSync(join(root, "node_modules/old/index.js"), "'use strict';\nif (process.env.NODE_ENV === 'production') { module.exports = require('./cjs/production.js'); } else { module.exports = require('./cjs/missing.js'); }");
  writeFileSync(join(root, "node_modules/old/cjs/production.js"), "const { factor } = require('./factor.json'); exports.twice = value => value * factor; exports.deep = { value: require('./named').default }; exports.name = 'antigo'; exports.mode = typeof module + typeof define;");
  mkdirSync(join(root, "node_modules/old/parts"));
  writeFileSync(join(root, "node_modules/old/inner.mjs"), 'export { default } from "#parts/one";');
  writeFileSync(join(root, "node_modules/old/parts/one.mjs"), 'export default "interno";');
  writeFileSync(join(root, "node_modules/old/loose.js"), 'import named from "./cjs/named.js"; export const loose = named;');
  writeFileSync(join(root, "node_modules/old/loose.mjs"), 'import named from "./cjs/named.js"; export const loose = named.default;');
  writeFileSync(join(root, "node_modules/old/cjs/factor.json"), '{"factor":2}');
  writeFileSync(join(root, "node_modules/old/cjs/named.js"), 'Object.defineProperty(exports, "__esModule", { value: true }); exports.default = "padrao";');
  writeFileSync(join(root, "reexported.mjs"), 'export * from "./reexported-parts.mjs"; export const first = 1;');
  writeFileSync(join(root, "reexported-parts.mjs"), "export const second = 2; export default 3;");
  writeFileSync(join(root, "effects-setup.mjs"), "let prefix = ''; export const setup = value => { prefix = value; }; export const read = value => prefix + value;");
  writeFileSync(join(root, "effects.mjs"), 'import { setup, read } from "./effects-setup.mjs"; const log = []; function add(value) { log.push(value); } add("um"); setup("p:"); add(read("dois")); export const seen = { get log() { return log; } };');
  writeFileSync(join(root, "shared.mjs"), "export const shared = { run: value => 'base' + value };");
  writeFileSync(join(root, "hooks.mjs"), 'import { shared } from "./shared.mjs"; const own = shared, before = own.run; own.run = value => "novo" + before(value); export const wrapped = value => own.run(value) + before(value);');
  writeFileSync(join(root, "extra.mjs"), extra);
  writeFileSync(join(root, "values.mjs"), values);
  writeFileSync(join(root, "parts.mjs"), parts);
  writeFileSync(join(root, "binding.mjs"), binding);
  writeFileSync(join(root, "inner.mjs"), "import * as self from './inner.mjs'; export const trace = value => self.trace === trace ? value : 'outra';");
  writeFileSync(join(root, "snapshot.mjs"), "export let changing = 0; export const change = () => { changing++; }; changing = 1; export default changing; changing = 2;");
  writeFileSync(join(root, "snapshot-part.mjs"), "let { partly } = { partly: 'antes' }; export const alter = () => { partly = 'depois'; }; export default partly; export { partly };");
  writeFileSync(join(root, "mixed.mjs"), 'export * from "./mixed-one.mjs"; export * from "./mixed-two.mjs"; export const local = "aqui";');
  writeFileSync(join(root, "mixed-one.mjs"), 'export const same = 1, one = 1, local = "um"; export * from "./mixed-base.mjs";');
  writeFileSync(join(root, "mixed-two.mjs"), 'export const same = 2, two = 2; export * from "./mixed-base.mjs";');
  writeFileSync(join(root, "mixed-base.mjs"), "export const shared = 'base';");
  writeFileSync(join(root, "legacy.cjs"), "exports.count = 0; exports.add = () => { exports.count++; };");
  mkdirSync(join(root, "node_modules/virtual-view"));
  writeFileSync(join(root, "node_modules/virtual-view/package.json"), '{"name":"virtual-view","type":"module","exports":"./index.js"}');
  writeFileSync(join(root, "node_modules/virtual-view/index.js"), "export const useState = () => 1;");
  writeFileSync(join(root, "exact.mjs"), exact);
  const translator = createTranslator();
  const precise = translator.add(join(root, "exact.mjs"), "exact");
  const entry = translator.add(join(root, "values.mjs"), "cases");
  const later = translator.add(join(root, "values.mjs"), "later");
  assert.deepEqual([entry, later, precise].flatMap(item => translator.reach(item)).flatMap(item => item.issues.map(issue => issue.message)), []);
  const app = join(root, "app");
  mkdirSync(app);
  writeFileSync(join(app, "Library.g.cs"), translator.emit("Generated", "Library"));
  writeFileSync(join(app, "Program.cs"), `using Generated; using Transpiler.Runtime;
Console.OutputEncoding = System.Text.Encoding.UTF8;
Library library = new();
foreach (var effect in library.Effects) _ = effect();
foreach (string name in Js.Keys(library.${entry.id})) Console.WriteLine(name + "=" + Js.Str(Js.Invoke(Js.Global("JSON"), "stringify", [Js.Invoke(library.${entry.id}, name, [])])));
foreach (string name in Js.Keys(library.${precise.id})) { string text; try { text = Js.Str(Js.Invoke(Js.Global("JSON"), "stringify", [Js.Invoke(library.${precise.id}, name, [])])); } catch (Exception error) { text = "falhou: " + error.Message; } Console.WriteLine("exact." + name + "=" + text); }
foreach (string name in Js.Keys(library.${later.id})) { var seen = Js.Arr([]); JsTasks.Run(() => Js.Invoke(library.${later.id}, name, [seen])); Console.WriteLine("later." + name + "=" + Js.Str(Js.Invoke(Js.Global("JSON"), "stringify", [seen]))); }`);
  writeFileSync(join(app, "App.csproj"), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType>
<ImplicitUsings>enable</ImplicitUsings><NoWarn>CS0162;CS0168;CS0219;CS1998</NoWarn></PropertyGroup><ItemGroup><ProjectReference Include="${runtime}" /></ItemGroup></Project>`);
  const run = spawnSync("dotnet", ["run", "-c", "Release", "--project", app], { encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const actual = Object.fromEntries(run.stdout.trim().split(/\r?\n/).map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  const mode = process.env.NODE_ENV;
  t.after(() => { if (mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = mode; });
  process.env.NODE_ENV = "production";
  const { cases, later: tasks } = await import(pathToFileURL(join(root, "values.mjs")));
  const expected = Object.fromEntries(Object.entries(cases).map(([name, body]) => [name, JSON.stringify(body())]));
  const { exact: silent } = await import(pathToFileURL(join(root, "exact.mjs")));
  for (const [name, body] of Object.entries(silent)) expected["exact." + name] = JSON.stringify(body());
  for (const [name, body] of Object.entries(tasks)) { const seen = []; await body(seen); expected["later." + name] = JSON.stringify(seen); }
  assert.deepEqual(actual, expected);
});

test("constructs without a translation are reported with file and line", t => {
  const root = mkdtempSync(join(tmpdir(), "script-translator-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "index.mjs");
  writeFileSync(file, `import { gone } from "absent"; import { Component, lazy as slow } from "react";
export async function* load() { yield 1; }
export function* steps() { yield 1; }
export const self = () => { class Own extends Component {} class Tag extends HTMLElement {} return 1; };
export const made = () => new Widget();
export const used = () => gone();
export const late = () => { const out = []; for (let i = 0; i < 2; i++) { out.push(() => i); i += 0; } return out; };
export const swap = () => new Date().getDay();
export const probe = () => typeof ausente !== "undefined" ? ausente : 1;
export const known = () => [new DOMParser(), new CustomEvent("a"), new TextEncoder(), CSS.escape("a")];
export const fine = () => self; export const lazy = () => slow;
export const { a: [...deep], ...others } = { a: [1], b: 2 };`);
  const translator = createTranslator();
  const issues = name => translator.reach(translator.add(file, name)).flatMap(item => item.issues.map(({ line, message }) => `${line} ${message}`));
  assert.deepEqual(["load", "steps", "self", "made", "used", "late", "swap", "probe", "known", "fine", "deep", "others", "lazy"].map(issues), [
    [], [],
    ["4 Class 'HTMLElement' of the browser cannot be extended."], ["5 Name 'Widget' is not available."], ["6 Package 'absent' is not available."],
    [], [], [], [], ["4 Class 'HTMLElement' of the browser cannot be extended."],
    ["12 This module-level destructuring cannot be translated."], ["12 This module-level destructuring cannot be translated."], ["11 React 'lazy' is not available."]
  ]);
  assert.equal(translator.add(file, "nothing"), null);
});

test("a long chain of declarations does not reach the limit of the stack", t => {
  const root = mkdtempSync(join(tmpdir(), "script-translator-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "index.mjs");
  writeFileSync(file, Array.from({ length: 20000 }, (_, index) => `export const f${index} = () => f${index + 1}();`).join("\n") + "\nexport const f20000 = () => 1;");
  const translator = createTranslator();
  assert.equal(translator.reach(translator.add(file, "f0")).length, 20001);
});
