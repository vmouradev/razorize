const objects = new Map([["window", new WeakRef(window)], ["document", new WeakRef(document)]]);
const ids = new WeakMap([[window, "window"], [document, "document"]]);
const strong = new Set();
const detached = new Set();
const last = new Map();
const pathEvents = new Set(["mousedown", "mouseup", "touchstart", "touchend", "click", "pointerdown", "pointerup", "focusin", "focusout", "keydown"]);
let serial = 0;
const portals = new Map();
const starts = new WeakMap();
const ends = new WeakMap();
const activeAtBlur = new WeakMap();
window.addEventListener("blur", event => activeAtBlur.set(event, document.activeElement), true);

// A server render can move the clicked element after the browser's last
// pointer hit test. Give it a frame after layout to update :hover and leave events.
const afterClick = new MutationObserver(() => {
  afterClick.disconnect();
  requestAnimationFrame(() => requestAnimationFrame(() => {}));
});
function watchPointerLayout() {
  afterClick.disconnect();
  if (document.body?.matches(":hover")) {
    afterClick.observe(document.body, { childList: true, subtree: true });
  }
}
// The first interaction can itself load this module.
watchPointerLayout();
window.addEventListener("click", watchPointerLayout, true);
window.addEventListener("pointerout", () => afterClick.disconnect(), true);

const nativePath = Event.prototype.composedPath;
const paths = new WeakMap();
const typing = new WeakMap();
const history = new Map();
const historyLimit = 20;
const recent = new Map([...["mousemove", "pointermove", "touchmove"].map(type => [type, 1]), ...["mouseup", "pointerup", "pointercancel", "touchend", "touchcancel", "keyup", "animationend", "animationcancel", "transitionend", "transitioncancel", "load", "error"].map(type => [type, 20])].map(([type, limit]) => [type, { limit, events: [] }]));
const arrivals = new WeakMap();
let arrival = 0;
let left = null;
for (const type of ["click", "keydown"]) window.addEventListener(type, () => { left = null; }, { capture: true, passive: true });
// A field that controls a list answers these keys in C#, which can be too late to keep the page still. Space only scrolls when the field is read-only.
window.addEventListener("keydown", event => {
  if (event.key === " " && event.composedPath()[0].matches?.("input[readonly]:is([role=combobox], [aria-haspopup=listbox])")) event.preventDefault();
  if (/^Arrow(?:Up|Down)$/.test(event.key) && event.composedPath()[0].matches?.("input:is([role=combobox], [aria-haspopup=listbox]), button:is([role=combobox], [aria-haspopup=listbox])")) event.preventDefault();
});
const fieldState = new Set(["value", "selectionStart", "selectionEnd"]);
const styles = new WeakMap();
const frameTime = 20;
const editLimit = 50;
const editLifetime = 5000;
const edits = new Map();
const unedited = new Map();
const pendingEdits = new WeakMap();
const seen = new Map();
const managed = new WeakSet();
const asked = new WeakSet();
const isField = element => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
const textOf = ({ value, selectionStart, selectionEnd }) => ({ value, selectionStart, selectionEnd });
// Only a field that the component creates, listens to or writes has its text kept, and never a password.
const isManaged = element => managed.has(element) && element.type !== "password" && !typing.has(element);
const editTimers = new WeakMap();
// Only a new edit of the same field extends its time.
function forgetEditsLater(element) {
  clearTimeout(editTimers.get(element));
  editTimers.set(element, setTimeout(() => { edits.delete(element); seen.delete(element); editTimers.delete(element); }, editLifetime));
}
window.addEventListener("beforeinput", event => {
  const element = event.target;
  if (!isManaged(element)) return;
  const attempt = {};
  const descriptor = Object.getOwnPropertyDescriptor(event, "preventDefault");
  const preventDefault = event.preventDefault;
  const discard = () => {
    if (pendingEdits.get(element) === attempt) {
      unedited.delete(element);
      pendingEdits.delete(element);
    }
  };
  const restore = () => {
    try {
      if (Object.getOwnPropertyDescriptor(event, "preventDefault")?.value !== cancel) return;
      if (descriptor) Object.defineProperty(event, "preventDefault", descriptor);
      else delete event.preventDefault;
    } catch {}
  };
  function cancel(...args) {
    const result = Reflect.apply(preventDefault, this, args);
    if (event.defaultPrevented) {
      discard();
      restore();
    }
    return result;
  }
  pendingEdits.set(element, attempt);
  unedited.set(element, textOf(element));
  try {
    Object.defineProperty(event, "preventDefault", { configurable: true, writable: true, value: cancel });
  } catch {}
  if (event.defaultPrevented) discard();
  setTimeout(() => { discard(); restore(); });
}, true);
// The first item is the text before the edits.
window.addEventListener("input", event => {
  const element = event.target;
  if (!isManaged(element)) return void edits.delete(element);
  const before = unedited.get(element);
  let known = edits.get(element) ?? [];
  if (before && known.at(-1)?.value !== before.value) known = [before];
  unedited.delete(element);
  pendingEdits.delete(element);
  edits.set(element, [...known.slice(-editLimit), { event, typed: element.value, ...textOf(element) }]);
  forgetEditsLater(element);
}, true);

// Repeats on "text" the edit that turned "before" into "after". The distance to the end of the text gives the place.
function repeatEdit(before, after, text) {
  let start = 0, end = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before[start] === after[start]) start++;
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const to = Math.max(0, text.length - end), from = Math.max(0, to - (before.length - end - start));
  return text.slice(0, from) + after.slice(start, after.length - end) + text.slice(to);
}

// Code that answers an edit by writing the same text back must not undo the letters typed since then.
function isOutdated(element, value, source) {
  const known = edits.get(element) ?? [];
  const index = known.findIndex(item => item.event === source);
  return index >= 0 && index < known.length - 1 && known[index].value === value && known.at(-1).value === element.value;
}

function pathOf(event) {
  const path = nativePath.call(event);
  if (path.length) paths.set(event, path);
  return paths.get(event) ?? path;
}

function between(start, end) {
  const nodes = [];
  for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) nodes.push(node);
  return nodes;
}

const hasContent = (start, end) => between(start, end).some(node => node instanceof Element || node instanceof Text && node.data);

function writeStyle(style, element, name, write) {
  const property = name.startsWith("--") ? name : name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase()).replace(/^(webkit|moz|ms)-/, "-$1-");
  const read = () => [style.getPropertyValue(property), style.getPropertyPriority(property)];
  if (!styles.has(element)) {
    const values = new Map();
    const watcher = new MutationObserver(() => {
      for (const [key, { base, value }] of values) {
        if (style.getPropertyValue(key) !== base) values.delete(key);
        else style.setProperty(key, ...value);
      }
      watcher.takeRecords();
    });
    watcher.observe(element, { attributeFilter: ["style"] });
    styles.set(element, { values, watcher });
  }
  const { values, watcher } = styles.get(element);
  const base = values.get(property)?.base ?? style.getPropertyValue(property);
  const result = write();
  values.set(property, { base, value: read() });
  watcher.takeRecords();
  return result;
}

const nativeValue = element => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");

const isBehind = field => field?.now && field.queue.some(item => item.type === "input");

function trackTyping(element) {
  if (!element || typing.has(element)) return;
  const { get, set } = nativeValue(element);
  const field = { queue: [], now: null, isActive: false };
  typing.set(element, field);
  for (const type of ["keydown", "input"]) element.addEventListener(type, () => {
    field.queue.push({ type, value: element.value, selectionStart: element.selectionStart, selectionEnd: element.selectionEnd });
    if (field.queue.length > 200) field.queue.shift();
  }, { capture: true });
  element.addEventListener("focusout", () => { left = element; });
  element.addEventListener("focusin", () => { left = null; });
  Object.defineProperty(element, "value", { configurable: true, get, set(value) { if (!field.isActive && !field.queue.some(item => item.type === "input")) set.call(element, value); } });
}

function enterTyping(element, type) {
  const field = typing.get(element);
  if (!field) return;
  if (type === "blur") { left = null; return; }
  const index = field.queue.findIndex(item => item.type === type);
  field.now = index < 0 ? null : field.queue.splice(0, index + 1).at(-1);
  field.isActive = type === "input";
}

function settleTyping(element, value) {
  const field = typing.get(element);
  if (!field) return;
  field.isActive = false;
  if (element.value !== value) element.value = value;
}

const isLateFocus = element => {
  const field = typing.get(element);
  return field && document.activeElement !== element && (left === element || field.isActive || field.queue.some(item => item.type === "input"));
};

function writeTyping(element, kind, name, args) {
  const field = typing.get(element);
  if (kind === "set" && name === "value" && !isBehind(field)) nativeValue(element).set.call(element, args[0]);
  else if (!isBehind(field)) return false;
  else if (kind === "set") field.now[name] = args[0];
  else [field.now.selectionStart, field.now.selectionEnd] = args;
  return true;
}

function moveFocus(target, name, [ids, ...args], entryOf) {
  const known = new Map(ids.map(id => [find(id), id]));
  const follow = event => {
    const path = portals.size ? reactPath.call(event) : nativePath.call(event);
    const own = path.filter(item => known.has(item));
    if (!own.length) return;
    entryOf(event).path = own.map(item => known.get(item));
    event.composedPath = () => path.filter(item => !known.has(item));
  };
  for (const type of ["focusin", "focusout"]) window.addEventListener(type, follow, true);
  try {
    target[name](...args);
  } finally {
    for (const type of ["focusin", "focusout"]) window.removeEventListener(type, follow, true);
  }
}

function openPortal(id, slot, target) {
  if (!slot || !target) return;
  const known = portals.get(id);
  const { start, end } = known ?? { start: document.createComment("portal"), end: document.createComment("/portal") };
  target.append(start, ...(known ? between(start, end) : slot.childNodes), end);
  if (known) return;
  let isEmpty = !hasContent(start, end);
  const watcher = new MutationObserver(() => {
    const wasEmpty = isEmpty;
    isEmpty = !hasContent(start, end);
    if (wasEmpty && !isEmpty && end.nextSibling) end.parentNode.append(start, ...between(start, end), end);
  });
  watcher.observe(target, { childList: true });
  portals.set(id, { start, end, watcher });
  starts.set(start, slot);
  ends.set(end, start);
  Object.defineProperties(slot, { appendChild: { value: node => { end.before(node); return node; } }, lastChild: { get: () => end.previousSibling === start ? null : end.previousSibling } });
}

function closePortal(id) {
  const portal = portals.get(id);
  if (!portal) return;
  portals.delete(id);
  portal.watcher.disconnect();
  for (const node of [portal.start, ...between(portal.start, portal.end), portal.end]) node.remove();
}

function slotOf(node) {
  for (let item = node.previousSibling; item; item = item.previousSibling) {
    if (starts.has(item)) return starts.get(item);
    item = ends.get(item) ?? item;
  }
  return null;
}

function reactPath() {
  const path = nativePath.call(this);
  for (let index = 0; index < path.length - 2; index++) {
    const slot = path[index] instanceof Node && slotOf(path[index]);
    if (slot) { path.length = index + 1; for (let node = slot; node; node = node.parentNode) path.push(node); path.push(window); }
  }
  return path;
}

// The page does not hold a new node until it is inserted.
// shortcut: 10000 nodes outside the page stay alive, release them from C# if a library keeps more
function keepDetached(node) {
  if (detached.add(node).size % 1000) return;
  for (const item of detached) if (item.isConnected) detached.delete(item);
  while (detached.size > 10000) detached.delete(detached.values().next().value);
}

function keep(event, events, limit) {
  if (events.includes(event)) return;
  if (!arrivals.has(event)) arrivals.set(event, ++arrival);
  events.push(event);
  if (events.length > limit) events.shift();
  pathOf(event);
}

function idOf(value) {
  if (ids.has(value)) return ids.get(value);
  const own = value instanceof Element && value.getAttributeNames().find(name => name.startsWith("_bl_"));
  return register(value, own ? "b" + own.slice(4) : "o" + ++serial);
}

function register(value, id) {
  ids.set(value, id);
  objects.set(id, new WeakRef(value));
  // shortcut: only the last 1000 browser objects without a page reference stay alive, release them from C# if one is needed for longer
  if (!(value instanceof Node)) { if (strong.add(value).size > 1000) strong.delete(strong.values().next().value); }
  else if (!value.isConnected) {
    keepDetached(value);
    // The window does not hear an image that finishes before it enters the page.
    if (value instanceof HTMLImageElement) for (const type of ["load", "error"]) value.addEventListener(type, event => keep(event, recent.get(type).events, recent.get(type).limit));
  }
  return id;
}

function find(id) {
  const [root, ...path] = id.split("/");
  let value = objects.get(root)?.deref();
  if (!value && root[0] === "b") {
    value = document.querySelector(`[_bl_${CSS.escape(root.slice(1))}]`);
    if (value) { ids.set(value, root); objects.set(root, new WeakRef(value)); }
  }
  return path.reduce((item, name) => item?.[name], value);
}

function zone() {
  const shift = moment => { const date = new Date(moment); return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()) - moment; };
  const week = 7 * 86400000, last = Date.UTC(2101, 0, 1);
  let before = Date.UTC(1800, 0, 1);
  const starts = [before], shifts = [shift(before)];
  for (let moment = before + week; moment < last; before = moment, moment += week) {
    const next = shift(moment);
    if (next === shifts.at(-1)) continue;
    let low = before, high = moment;
    while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (shift(middle) === next) high = middle; else low = middle; }
    starts.push(high);
    shifts.push(next);
  }
  return [starts, shifts];
}

const kinds = value => { const names = []; for (let type = Object.getPrototypeOf(value); type && type !== Object.prototype; type = Object.getPrototypeOf(type)) names.push(type.constructor.name); return names; };
const plain = (value, names) => ({ o: Object.fromEntries(names.map(name => [name, pack(value[name])])) });
const unheard = new WeakSet();
const isPrimitive = value => value === null || ["string", "number", "boolean"].includes(typeof value);

function packEvent(event) {
  const cached = { arrival: arrivals.get(event) ?? null, isLate: Object.hasOwn(event, "currentTarget") };
  if (activeAtBlur.has(event)) cached.activeAtBlur = pack(activeAtBlur.get(event));
  for (const name in event) if (isPrimitive(event[name]) && name !== name.toUpperCase()) cached[name] = pack(event[name]);
  for (const name of ["target", "currentTarget", "relatedTarget"]) if (event[name]) cached[name] = pack(event[name]);
  for (const name of ["touches", "changedTouches", "targetTouches"]) if (event[name]) cached[name] = pack(event[name]);
  if (pathEvents.has(event.type)) cached.path = { a: pathOf(event).map(pack) };
  else pathOf(event);
  return { h: idOf(event), k: kinds(event), c: cached };
}

function pack(value) {
  if (value === undefined) return { u: 1 };
  if (typeof value === "number" && !Number.isFinite(value)) return { n: String(value) };
  if (isPrimitive(value)) return value;
  if (typeof value === "function") return /^[A-Z]/.test(value.name) && value !== Object && value !== Function && window[value.name] === value ? { g: value.name } : { m: 1 };
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return { a: value.map(pack) };
  if ([NodeList, HTMLCollection, window.TouchList, DOMRectList].some(type => type && value instanceof type)) return { a: [...value].map(pack), l: 1 };
  if (value instanceof DOMRectReadOnly) return plain(value, ["x", "y", "width", "height", "top", "right", "bottom", "left"]);
  if (window.Touch && value instanceof Touch) return plain(value, ["identifier", "clientX", "clientY", "pageX", "pageY", "screenX", "screenY"]);
  if (value instanceof ResizeObserverEntry) return plain(value, ["target", "contentRect", "borderBoxSize", "contentBoxSize"]);
  if (value instanceof ResizeObserverSize) return plain(value, ["blockSize", "inlineSize"]);
  if (value instanceof IntersectionObserverEntry) return plain(value, ["target", "isIntersecting", "intersectionRatio", "boundingClientRect"]);
  if (value instanceof MutationRecord) return plain(value, ["type", "target", "attributeName", "addedNodes", "removedNodes", "previousSibling", "nextSibling"]);
  if (value instanceof Event) return packEvent(value);
  if (value instanceof Date) return { d: Number.isNaN(value.getTime()) ? null : value.getTime() };
  if (value instanceof Node) return { h: idOf(value), k: kinds(value), c: { nodeType: value.nodeType, nodeName: value.nodeName, ...(value.tagName ? { tagName: value.tagName, ...(value.shadowRoot ? {} : { shadowRoot: null }) } : {}) } };
  if (window.Animation && value instanceof Animation) return { h: idOf(value), k: kinds(value), f: { playState: unheard.has(value) ? "running" : value.playState, pending: value.pending, startTime: pack(value.startTime), currentTime: pack(value.currentTime), playbackRate: pack(value.playbackRate) } };
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype ? plain(value, Object.keys(value)) : { h: idOf(value), k: kinds(value) };
}

const messageLimit = 16000;
const partLimit = 12000;
const listLimit = 200000;
const families = new WeakMap();
const isList = value => value !== null && typeof value === "object" && !(value instanceof Node) && !Array.isArray(value) && typeof value.length === "number" && typeof value[Symbol.iterator] === "function";
const chain = node => { const nodes = []; for (let item = node; item instanceof Element && nodes.length < 16; item = item.assignedSlot ?? item.parentElement ?? item.getRootNode().host) nodes.push(item); return nodes; };
const groupOf = value => value === window ? "window" : value === document ? "document" : value instanceof Element ? "Element" : value.constructor.name;

export function connect(host, events) {
  for (const type of events) {
    window.addEventListener(type, event => { arrivals.set(event, ++arrival); if (portals.size) event.composedPath = reactPath; }, { capture: true, passive: true });
    document.addEventListener(type, event => { last.set(type, event); pathOf(event); history.set(type, [...(history.get(type) ?? []).slice(1 - historyLimit), event]); }, { capture: true, passive: true });
  }
  for (const [type, { limit, events }] of recent) window.addEventListener(type, event => { if (type !== "load" && type !== "error" || event.target instanceof HTMLImageElement) keep(event, events, limit); }, { capture: true, passive: true });
  const callbacks = new Map();
  const collected = new FinalizationRegistry(id => { callbacks.delete(id); host.invokeMethodAsync("Release", id).catch(() => {}); });

  let current = 0;
  let opened = 0, reached = 0;
  const openings = new Map(), started = new Map(), ended = new Map();
  const motionName = value => value.animationName ?? value.transitionProperty ?? value.propertyName;
  const trim = (map, limit) => { while (map.size > limit) map.delete(map.keys().next().value); };
  for (const type of ["animationstart", "transitionrun"]) window.addEventListener(type, event => {
    if (!(event.target instanceof Element) || event.pseudoElement) return;
    for (const animation of event.target.getAnimations()) if (motionName(animation) === motionName(event)) started.set(animation, event.target);
    trim(started, 200);
  }, { capture: true, passive: true });
  for (const type of ["animationend", "transitionend"]) window.addEventListener(type, event => {
    for (const [animation, target] of started) if (target === event.target && motionName(animation) === motionName(event) && animation.playState === "finished") {
      started.delete(animation);
      if (animation.effect.getComputedTiming().endTime > frameTime) ended.set(animation, { target, event });
    }
    trim(ended, 50);
  }, { capture: true, passive: true });

  // The turn has not heard this end yet, so for it the animation is still running.
  const isUnheard = animation => arrivals.get(ended.get(animation)?.event) > opened;
  function animationsOf(target, options) {
    const list = target.getAnimations(options);
    for (const [animation, { target: owner }] of ended) {
      if (!isUnheard(animation) || list.includes(animation) || owner !== target && !((target === document || options?.subtree) && target.contains(owner))) continue;
      const style = getComputedStyle(owner), name = motionName(animation);
      if (!owner.isConnected || style.display === "none" || animation.animationName && !style.animationName.split(", ").includes(name)) continue;
      if (!owner.getAnimations().some(item => motionName(item) === name)) list.push(animation);
    }
    for (const animation of list) if (isUnheard(animation)) unheard.add(animation); else unheard.delete(animation);
    return list;
  }
  let source, given = null;
  const userScrolled = new WeakMap();
  const scriptScroll = new WeakMap();
  const origins = new Map();
  let activeGesture = null;
  let originArrival;

  const isEditable = node => node instanceof Element && (node.isContentEditable || node instanceof HTMLTextAreaElement
    || (node instanceof HTMLInputElement && !node.readOnly && !["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"].includes(node.type)));
  const isSpaceControl = node => node instanceof Element && node.matches("button, select, summary, [role=button], input[type=button], input[type=submit], input[type=reset], input[type=checkbox], input[type=radio]");
  const isScrollKey = event => {
    if (event.altKey || event.metaKey) return false;
    if (event.key === "PageDown" || event.key === "PageUp") return !event.ctrlKey;
    const target = pathOf(event)[0];
    if (event.key === "Home" || event.key === "End") return !isEditable(target);
    if (event.key === " ") return !event.ctrlKey && !isEditable(target) && !isSpaceControl(target);
    return false;
  };
  const isScrollableBox = node => {
    const style = getComputedStyle(node);
    return (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight)
      || (/(auto|scroll|overlay)/.test(style.overflowX) && node.scrollWidth > node.clientWidth);
  };
  function gestureTarget(gesture) {
    if (gesture.target !== undefined) return gesture.target;
    const root = document.scrollingElement;
    for (const node of gesture.path) {
      if (!(node instanceof Element) || node === root) continue;
      if (isScrollableBox(node)) return gesture.target = node;
    }
    return gesture.target = root;
  }
  function noteUserGesture(event) {
    if (!event.isTrusted || event.defaultPrevented) return;
    const arrived = arrivals.get(event) ?? (arrivals.set(event, ++arrival), arrival);
    activeGesture = { arrival: arrived, path: new Set(pathOf(event)), target: undefined, hasScrolled: false };
  }
  window.addEventListener("keydown", event => { if (isScrollKey(event)) noteUserGesture(event); }, { passive: true });
  window.addEventListener("wheel", noteUserGesture, { passive: true });
  window.addEventListener("touchmove", noteUserGesture, { passive: true });
  window.addEventListener("scroll", event => {
    const scroller = event.target === document ? document.scrollingElement : event.target;
    if (!(scroller instanceof Element)) return;
    const expected = scriptScroll.get(scroller);
    if (expected) {
      scriptScroll.delete(scroller);
      if (Math.abs(scroller.scrollTop - expected[0]) <= 1 && Math.abs(scroller.scrollLeft - expected[1]) <= 1) return;
    }
    if (!activeGesture) return;
    if (scroller !== document.scrollingElement && !activeGesture.path.has(scroller)) return;
    activeGesture.hasScrolled = true;
    userScrolled.set(scroller, Math.max(userScrolled.get(scroller) ?? 0, activeGesture.arrival));
  }, { capture: true, passive: true });
  window.addEventListener("scrollend", () => { if (activeGesture?.hasScrolled) activeGesture = null; }, { capture: true, passive: true });

  function runScriptScroll(scroller, body) {
    const beforeTop = scroller?.scrollTop, beforeLeft = scroller?.scrollLeft;
    const result = body();
    if (scroller instanceof Element && (scroller.scrollTop !== beforeTop || scroller.scrollLeft !== beforeLeft)) {
      scriptScroll.set(scroller, [scroller.scrollTop, scroller.scrollLeft]);
    }
    return result;
  }

  function resolveOrigin(origin) {
    if (!origin) return undefined;
    if (origin.a !== null && origin.a !== undefined) return origin.a;
    if (origins.has(origin.i)) return origins.get(origin.i);
    const target = origin.h ? find(origin.h) : null;
    const known = history.get(origin.t)?.findLast(event => (!target || pathOf(event).includes(target))
      && origin.f.every((value, index) => index % 2 === 0 || event[origin.f[index - 1]] === value))
      ?? (origin.f.length ? undefined : last.get(origin.t));
    const arrived = known ? arrivals.get(known) : undefined;
    if (arrived !== undefined) {
      origins.set(origin.i, arrived);
      if (origins.size > 200) origins.delete(origins.keys().next().value);
    }
    return arrived;
  }

  const isBlockedScroller = (scroller, origin) => origin !== undefined
    && ((userScrolled.get(scroller) ?? 0) > origin || Boolean(activeGesture && activeGesture.arrival > origin && gestureTarget(activeGesture) === scroller));

  function scrollAncestorsOf(element) {
    const root = document.scrollingElement;
    const list = [];
    let fixed = getComputedStyle(element).position === "fixed";
    for (let node = element.assignedSlot ?? element.parentElement ?? element.getRootNode().host; node instanceof Element && !fixed; node = node.assignedSlot ?? node.parentElement ?? node.getRootNode().host) {
      const style = getComputedStyle(node);
      if (node !== root) {
        const canY = style.overflowY !== "visible" && style.overflowY !== "clip" && node.scrollHeight > node.clientHeight;
        const canX = style.overflowX !== "visible" && style.overflowX !== "clip" && node.scrollWidth > node.clientWidth;
        if (canY || canX) list.push({ node, canX, canY });
      }
      if (style.position === "fixed") fixed = true;
    }
    if (!fixed && root) list.push({ node: root, canX: root.scrollWidth > root.clientWidth, canY: root.scrollHeight > root.clientHeight });
    return list;
  }

  function alignDelta(tStart, tEnd, bStart, bEnd, align) {
    if (align === "start") return tStart - bStart;
    if (align === "end") return tEnd - bEnd;
    if (align === "center") return (tStart + tEnd) / 2 - (bStart + bEnd) / 2;
    if ((tStart >= bStart && tEnd <= bEnd) || (tStart < bStart && tEnd > bEnd)) return 0;
    return Math.abs(tStart - bStart) <= Math.abs(tEnd - bEnd) ? tStart - bStart : tEnd - bEnd;
  }

  const scrollInset = (value, size) => value.endsWith("%") ? parseFloat(value) * size / 100 : parseFloat(value) || 0;

  function scrollIntoViewSafely(target, args) {
    if (originArrival === undefined || !(target instanceof Element)) return target.scrollIntoView(...args);
    const ancestors = scrollAncestorsOf(target);
    if (!ancestors.some(item => isBlockedScroller(item.node, originArrival))) return target.scrollIntoView(...args);
    if (!target.isConnected || target.getClientRects().length === 0) return undefined;
    const option = args[0];
    const block = option === false ? "end" : typeof option === "object" && option !== null ? (option.block ?? "start") : "start";
    const inline = typeof option === "object" && option !== null ? (option.inline ?? "nearest") : "nearest";
    const behavior = typeof option === "object" && option !== null ? (option.behavior ?? "auto") : "auto";
    const targetStyle = getComputedStyle(target);
    const margin = {
      top: parseFloat(targetStyle.scrollMarginTop) || 0,
      bottom: parseFloat(targetStyle.scrollMarginBottom) || 0,
      left: parseFloat(targetStyle.scrollMarginLeft) || 0,
      right: parseFloat(targetStyle.scrollMarginRight) || 0
    };
    const root = document.scrollingElement;
    for (const { node, canX, canY } of ancestors) {
      if (isBlockedScroller(node, originArrival)) continue;
      const rect = target.getBoundingClientRect();
      const raw = node === root
        ? { top: 0, bottom: document.documentElement.clientHeight, left: 0, right: document.documentElement.clientWidth }
        : (() => {
            const r = node.getBoundingClientRect();
            return { top: r.top + node.clientTop, bottom: r.top + node.clientTop + node.clientHeight, left: r.left + node.clientLeft, right: r.left + node.clientLeft + node.clientWidth };
          })();
      const style = getComputedStyle(node);
      const height = raw.bottom - raw.top, width = raw.right - raw.left;
      let bTop = raw.top + scrollInset(style.scrollPaddingTop, height);
      let bBottom = raw.bottom - scrollInset(style.scrollPaddingBottom, height);
      if (bTop > bBottom) bTop = bBottom = (raw.top + raw.bottom) / 2;
      let bLeft = raw.left + scrollInset(style.scrollPaddingLeft, width);
      let bRight = raw.right - scrollInset(style.scrollPaddingRight, width);
      if (bLeft > bRight) bLeft = bRight = (raw.left + raw.right) / 2;
      const dy = canY ? alignDelta(rect.top - margin.top, rect.bottom + margin.bottom, bTop, bBottom, block) : 0;
      const dx = canX ? alignDelta(rect.left - margin.left, rect.right + margin.right, bLeft, bRight, inline) : 0;
      if (!dx && !dy) continue;
      runScriptScroll(node, () => {
        if (behavior === "smooth") node.scrollBy({ left: dx, top: dy, behavior });
        else { node.scrollTop += dy; node.scrollLeft += dx; }
      });
    }
    return undefined;
  }

  // A handler works on the text of its own event, as it does in the browser, even when more was typed before its turn.
  function editSeen(element) {
    if (!isField(element) || !isManaged(element) || element.selectionStart === null) return null;
    const known = edits.get(element) ?? [];
    if (known.length && known.at(-1).value !== element.value) edits.delete(element);
    const list = edits.get(element) ?? [];
    let own = seen.get(element);
    // A Blazor input event brings the text that the browser had then, and the events come in order.
    if (given !== null && !own) {
      const index = list.findIndex(item => item.typed === given);
      if (index < 0) return null;
      list.splice(0, index);
      own = { edit: list[0] };
      source = arrivals.get(own.edit.event);
      seen.set(element, own);
    }
    if (!own || own.edit && !list.includes(own.edit)) {
      own = { edit: (source === undefined ? list.at(-1) : list.findLast(item => (arrivals.get(item.event) ?? 0) <= source) ?? list[0]) ?? null };
      seen.set(element, own);
      if (!editTimers.has(element)) forgetEditsLater(element);
    }
    own.edit ??= list[0] ?? null;
    return own.edit && own.edit !== list.at(-1) ? { edit: own.edit, later: list.slice(list.indexOf(own.edit) + 1) } : null;
  }

  function read(target, name) {
    if (name === "playState" && ended.has(target) && isUnheard(target)) return "running";
    if (!fieldState.has(name)) return target[name];
    if (isBehind(typing.get(target))) return typing.get(target).now[name];
    return (editSeen(target)?.edit ?? target)[name];
  }

  // What was typed after the text that the handler knows is typed again over the text that it writes.
  function writeBehind(element, kind, name, args) {
    const behind = editSeen(element);
    if (!behind) {
      const last = kind === "set" && name === "value" && edits.get(element)?.at(-1);
      if (!last || element.selectionStart === null) return false;
      element.value = args[0];
      Object.assign(last, textOf(element));
      return true;
    }
    const { edit, later } = behind;
    if (kind !== "set") [edit.selectionStart, edit.selectionEnd] = args;
    else if (name !== "value") edit[name] = args[0];
    else {
      const text = String(args[0] ?? "");
      let before = edit.value;
      Object.assign(edit, { value: text, ...(text === before ? {} : { selectionStart: text.length, selectionEnd: text.length }) });
      for (const [index, item] of later.entries()) {
        const typed = item.value;
        item.value = repeatEdit(before, typed, (later[index - 1] ?? edit).value);
        for (const side of ["selectionStart", "selectionEnd"]) item[side] = Math.max(0, item.value.length - typed.length + item[side]);
        before = typed;
      }
      const { value } = later.at(-1);
      if (value !== element.value) {
        const [start, end] = [element.selectionStart, element.selectionEnd].map(place => Math.max(0, value.length - element.value.length + place));
        element.value = value;
        if (element.matches(":focus")) element.setSelectionRange(start, end);
      }
    }
    return true;
  }
  let parcel = 0;
  function carry(value) {
    const text = JSON.stringify(value).replace(/[^ -~]/g, letter => "\\u" + letter.charCodeAt(0).toString(16).padStart(4, "0"));
    if (text.length <= 2 * partLimit) return value;
    const id = ++parcel;
    for (let start = 0; start < text.length; start += partLimit) host.invokeMethodAsync("Receive", id, text.slice(start, start + partLimit)).catch(error => console.error(error));
    return { parcel: id };
  }

  // Events caused by C# code reach its listeners in C#, before the call that caused them returns.
  const focusTypes = new Set(["focus", "blur", "focusin", "focusout"]);
  let emitting = null;
  function emit(event, body) {
    const outer = emitting, entries = new Map();
    const entryOf = item => entries.get(item) ?? entries.set(item, { event: item, type: item.type, before: [], path: [], after: [] }).get(item);
    emitting = { hears: item => event ? item === event : item instanceof FocusEvent && focusTypes.has(item.type), entryOf };
    try { body(entryOf); } finally { emitting = outer; }
    return [...entries.values()];
  }

  function callback({ f: id, p: isPreventing, s: isStopping }) {
    const known = callbacks.get(id)?.deref();
    if (known) return known;
    const created = (...args) => { if (emitting?.hears(args[0])) return void emitting.entryOf(args[0])[args[0].eventPhase === 1 || args[0].currentTarget instanceof Element ? "before" : "after"].push([args[0].currentTarget, id]); if (isPreventing && args[0]?.cancelable) args[0].preventDefault(); if (isStopping) args[0]?.stopPropagation?.(); host.invokeMethodAsync("Raise", id, [carry(args.map(pack))].flat()).catch(error => console.error(error)); };
    callbacks.set(id, new WeakRef(created));
    collected.register(created, id);
    return created;
  }

  function unpack(value) {
    if (value === null || typeof value !== "object") return value;
    if ("h" in value) return find(value.h) ?? null;
    if ("d" in value) return new Date(value.d ?? NaN);
    if ("f" in value) return callback(value);
    if ("t" in value) return new window[value.t](value.v.map(unpack));
    if ("a" in value) return value.a.map(unpack);
    if ("o" in value) return Object.fromEntries(Object.entries(value.o).map(([name, item]) => [name, unpack(item)]));
    return "n" in value ? Number(value.n) : undefined;
  }

  function compute(type, name, settings, args, moment) {
    const rest = args.map(unpack);
    if (moment === null) return [pack(type === "Date" ? Date[name](...rest) : new Intl[type](...settings.map(unpack))[name](...rest))];
    const own = type === "Date" ? null : new Intl[type](...settings.map(unpack));
    const run = date => own ? own[name](date) : date[name](...rest);
    const result = run(new Date(moment));
    if (typeof result !== "string") return [pack(result)];
    const near = [];
    for (let step = -42; step <= 42; step++) {
      const date = new Date(moment);
      date.setDate(date.getDate() + step);
      if (step && !Number.isNaN(date.getTime())) near.push([date.getTime(), run(date)]);
    }
    return [result, ...near];
  }

  function evaluate(target, key) {
    const [kind, name, detail] = key.split("\0");
    if (kind === "get") return read(target, name);
    if (kind === "has") return name in target;
    if (kind === "member") return name in Object.getPrototypeOf(target);
    if (kind === "call") return name === "getAnimations" ? animationsOf(target, ...JSON.parse(detail).map(unpack)) : target[name](...JSON.parse(detail).map(unpack));
    const style = getComputedStyle(target, detail || null);
    return name in style ? style[name] : style.getPropertyValue(name);
  }

  // Loops over browser lists read one field at a time, so an answer brings the whole list and the same field of its siblings.
  function relatives(target, key, value, isDirect) {
    const found = [], [kind, name] = key.split("\0");
    let room = listLimit;
    const add = (item, values) => {
      const entry = [idOf(item), kinds(item), values];
      room -= JSON.stringify(entry).length;
      if (room > 0) found.push(entry);
    };
    const expand = list => {
      if (!isList(list)) return;
      const items = [...list];
      add(list, { "get\0length": items.length, ...Object.fromEntries(items.map((item, index) => ["get\0" + index, pack(item)])) });
      for (const item of items) if (item !== null && typeof item === "object") families.set(item, new WeakRef(list));
    };
    expand(value);
    const family = kind === "get" && !(isDirect && target instanceof Node) && families.get(target)?.deref();
    for (const item of family ? [...family].slice([...family].indexOf(target) + 1) : []) {
      if (room <= 0) break;
      if (!(name in item)) continue;
      try {
        add(item, { [key]: pack(read(item, name)) });
        expand(item[name]);
      } catch { continue; }
    }
    return found;
  }

  // The text of a field that the code never asked for does not leave the page.
  const isPrivate = (item, key) => isField(item) && fieldState.has(key.slice(4)) && key.startsWith("get\0") && !managed.has(item) && !asked.has(item);

  function scan(id, key, plan) {
    const target = find(id);
    if (target === undefined || target === null) return { r: { u: 1 }, s: [] };
    if (isField(target) && fieldState.has(key.slice(4)) && key.startsWith("get\0")) asked.add(target);
    const value = evaluate(target, key), result = pack(value);
    if (Object.hasOwn(target, "constructor")) return { r: result, s: [] };
    const listed = id.includes("/") ? [] : relatives(target, key, value, !plan?.groups);
    // Reading ahead saves trips to a server. Blazor WebAssembly calls the browser directly, so it brings only related facts of the same element.
    if (!plan) return { r: result, s: listed };
    if (plan.near) {
      const values = {};
      for (const name of plan.near) if (name !== key) try { values[name] = pack(evaluate(target, name)); } catch { continue; }
      return { r: result, s: [[id, [], values], ...listed] };
    }
    const { groups, nodes } = plan;
    const known = nodes.map(find).filter(Boolean);
    const styles = new Map(known.filter(item => item instanceof Element && item.style && item.style !== target).map(item => [item.style, idOf(item) + "/style"]));
    const seen = [...new Set([target, window, document, ...styles.keys(), ...known.filter(item => !(item instanceof Element)), ...chain(target), ...known.flatMap(chain)])].map(item => {
      const values = {}, own = item === target ? id : styles.get(item) ?? idOf(item);
      for (const name of (own.includes("/") ? groups["Element/" + own.split("/")[1]] : groups[groupOf(item)]) ?? []) if (!isPrivate(item, name)) try { values[name] = pack(evaluate(item, name)); } catch { continue; }
      return [own, item instanceof CSSStyleDeclaration || item instanceof DOMTokenList || item instanceof DOMStringMap ? [] : kinds(item), values];
    });
    let room = messageLimit - JSON.stringify(result ?? null).length;
    return { r: result, s: [...seen.filter(item => Object.keys(item[2]).length && (room -= JSON.stringify(item).length) > 0), ...listed] };
  }

  function listen(target, [since, ...args]) {
    const [type, listener, options] = args.map(unpack);
    target.addEventListener(type, listener, options);
    // Without a source event, the listener hears what happened since its C# turn first reached the browser.
    const heard = arrivals.get(typeof since === "string" ? last.get(since) : unpack(since)), start = heard ?? opened;
    const pending = options?.replayMotion ? history.get(type) : recent.get(type)?.events;
    for (const event of pending ?? []) {
      // An animation shorter than a frame ends before the frame that adds the listener.
      if (heard === undefined && arrivals.get(event) <= reached && type.endsWith("end") && event.elapsedTime * 1000 <= frameTime) continue;
      if (arrivals.get(event) <= start || target !== window && !pathOf(event).includes(target)) continue;
      Object.defineProperty(event, "currentTarget", { configurable: true, value: target });
      listener(event);
      delete event.currentTarget;
      if (options?.once) return target.removeEventListener(type, listener, options);
    }
  }

  function apply({ kind, id, name, args }) {
    if (kind === "event") {
      // Events wait in a queue, so the last one of a type is not always the one being handled.
      const known = history.get(name)?.findLast(event => pathOf(event).includes(find(id)) && args.every((value, index) => index % 2 === 0 || event[args[index - 1]] === value));
      return known ?? (args.length ? undefined : last.get(name));
    }
    if (kind === "open") return openPortal(name, find("b" + name), find(id));
    if (kind === "close") return closePortal(name);
    if (kind === "manage") { const field = find(id); if (field) managed.add(field); return undefined; }
    if (kind === "track") return trackTyping(find(id));
    if (kind === "enter") return enterTyping(find(id), name);
    if (kind === "settle") return settleTyping(find(id), args[0]);
    if (kind === "zone") return zone();
    if (kind === "compute") return compute(id, name, ...args);
    if (kind === "make") {
      const made = document[name](...args.map(unpack));
      if (isField(made)) managed.add(made);
      return void register(made, id);
    }
    if (kind === "new") return new window[name](...args.map(unpack));
    const target = find(id);
    if (target === undefined || target === null || /^(un)?observe$/.test(name) && args[0]?.h && !find(args[0].h)) return kind === "focus" || kind === "emit" ? [] : undefined;
    if (isField(target) && (kind === "listen" || kind === "set" && fieldState.has(name))) managed.add(target);
    if (kind === "listen") return listen(target, args);
    if (kind === "emit") return emit(unpack(args[0]), () => target.dispatchEvent(unpack(args[0])));
    if (name === "focus" && isLateFocus(target)) return kind === "focus" ? [] : undefined;
    if (kind === "focus") return emit(null, entryOf => moveFocus(target, name, [args[0], ...args.slice(1).map(unpack)], entryOf));
    if (typing.has(target) && (kind === "set" && fieldState.has(name) || name === "setSelectionRange") && writeTyping(target, kind, name, args.map(unpack))) return undefined;
    if ((kind === "set" && fieldState.has(name) || name === "setSelectionRange") && !typing.has(target) && writeBehind(target, kind, name, args.map(unpack))) return undefined;
    if (id.endsWith("/style") && (kind === "set" && name !== "cssText" || /^(set|remove)Property$/.test(name))) {
      const write = () => kind === "set" ? void (target[name] = unpack(args[0])) : target[name](...args.map(unpack));
      return writeStyle(target, find(id.slice(0, -6)), kind === "set" ? name : args[0], write);
    }
    switch (kind) {
      case "get": return read(target, name);
      case "set":
        if (name === "value" && args.length > 1 && isOutdated(target, unpack(args[0]), unpack(args[1]))) return undefined;
        if (name === "scrollTop" || name === "scrollLeft") return void runScriptScroll(target, () => { target[name] = unpack(args[0]); });
        target[name] = unpack(args[0]);
        return undefined;
      case "has": return name in target;
      default:
        if (name === "composedPath") return pathOf(target);
        if (name === "getAnimations") return animationsOf(target, ...args.map(unpack));
        if (window.Animation && target instanceof Animation) for (const known of [started, ended, unheard]) known.delete(target);
        if (name === "scrollIntoView") return scrollIntoViewSafely(target, args.map(unpack));
        if (name === "scrollTo" || name === "scroll" || name === "scrollBy") return runScriptScroll(target === window ? document.scrollingElement : target, () => target[name](...args.map(unpack)));
        return target[name](...args.map(unpack));
    }
  }

  // Blazor WebAssembly runs a handler inside its event unless another one is still working. Then the last decision of the same listeners is used.
  const decisions = new Map(), scrolling = /^(?:Arrow|Page|Home$|End$)/;
  const decisionOf = (type, code, id) => [type, code, id].join();
  return {
    moment: () => { const event = window.event; if (!event) return 0; if (!arrivals.has(event)) arrivals.set(event, ++arrival); return arrivals.get(event); },
    prevent: serial => { const event = window.event; if (event?.cancelable && arrivals.get(event) === serial) event.preventDefault(); },
    decide: (type, code, id, listener, isPrevented) => {
      if (!scrolling.test(code)) return;
      const key = decisionOf(type, code, id), listeners = decisions.get(key) ?? new Set();
      if (isPrevented) listeners.add(listener); else listeners.delete(listener);
      decisions.delete(key);
      if (listeners.size) decisions.set(key, listeners);
      if (decisions.size > 1000) decisions.delete(decisions.keys().next().value);
    },
    recall: () => { const event = window.event; if (event?.cancelable && scrolling.test(event.code) && event.composedPath().some(node => decisions.has(decisionOf(event.type, event.code, idOf(node))))) event.preventDefault(); },
    frame: (turn, before, origin) => new Promise(resolve => {
      const start = openings.get(turn) ?? before ?? resolveOrigin(origin) ?? arrival, done = timestamp => resolve([timestamp, start]);
      const frame = requestAnimationFrame(timestamp => { clearTimeout(late); done(timestamp); });
      const late = setTimeout(() => { cancelAnimationFrame(frame); done(null); }, 1000);
    }),
    run: (operations, turn, isDirect, since, text, origin, start) => {
      if (turn !== current) {
        [current, opened, reached] = [turn, start ?? arrival, arrival];
        openings.set(turn, opened);
        if (openings.size > 200) openings.delete(openings.keys().next().value);
        seen.clear();
        given = null;
        // The handler of the last edit is over.
        for (const [element, list] of edits) if ((arrivals.get(list.at(-1).event) ?? Infinity) <= source) edits.delete(element);
        source = undefined;
      }
      if (text === null || text === undefined) source = since ? arrivals.get(find(since)) : undefined;
      else given ??= text;
      originArrival = resolveOrigin(origin);
      return isDirect ? run(operations) ?? null : carry(run(operations));
    }
  };

  function run(operations) {
    const scanning = operations.at(-1)?.kind === "scan" && operations.pop();
    const isRaw = ["zone", "compute"].includes(operations.at(-1)?.kind);
    let result;
    for (const [index, operation] of operations.entries()) {
      try {
        result = apply(operation);
      } catch (error) {
        if (index === operations.length - 1 && operation.isRead) return { e: error.message };
        console.error(error);
      }
    }
    if (result instanceof Promise) result.catch(() => {});
    if (!scanning) return isRaw ? result : pack(result);
    try { return scan(scanning.id, scanning.name, scanning.args[0]); } catch (error) { return { e: error.message }; }
  }
}
