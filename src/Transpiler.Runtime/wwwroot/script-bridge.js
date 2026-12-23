const objects = new Map([["window", new WeakRef(window)], ["document", new WeakRef(document)]]);
const ids = new WeakMap([[window, "window"], [document, "document"]]);
const strong = new Set();
const last = new Map();
const pathEvents = new Set(["mousedown", "mouseup", "touchstart", "touchend", "click", "pointerdown", "pointerup", "focusin", "focusout"]);
let serial = 0;

function idOf(value) {
  if (ids.has(value)) return ids.get(value);
  const own = value instanceof Element && value.getAttributeNames().find(name => name.startsWith("_bl_"));
  const id = own ? "b" + own.slice(4) : "o" + ++serial;
  ids.set(value, id);
  objects.set(id, new WeakRef(value));
  // shortcut: only the last 1000 browser objects without a page reference stay alive, release them from C# if one is needed for longer
  if (!(value instanceof Node) && strong.add(value).size > 1000) strong.delete(strong.values().next().value);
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

const kinds = value => { const names = []; for (let type = Object.getPrototypeOf(value); type && type !== Object.prototype; type = Object.getPrototypeOf(type)) names.push(type.constructor.name); return names; };
const plain = (value, names) => ({ o: Object.fromEntries(names.map(name => [name, pack(value[name])])) });
const isPrimitive = value => value === null || ["string", "number", "boolean"].includes(typeof value);

function packEvent(event) {
  const cached = {};
  for (const name in event) if (isPrimitive(event[name]) && name !== name.toUpperCase()) cached[name] = pack(event[name]);
  for (const name of ["target", "currentTarget", "relatedTarget"]) if (event[name]) cached[name] = pack(event[name]);
  for (const name of ["touches", "changedTouches", "targetTouches"]) if (event[name]) cached[name] = pack(event[name]);
  if (pathEvents.has(event.type)) cached.path = { a: event.composedPath().map(pack) };
  return { h: idOf(event), k: kinds(event), c: cached };
}

function pack(value) {
  if (value === undefined) return { u: 1 };
  if (typeof value === "number" && !Number.isFinite(value)) return { n: String(value) };
  if (isPrimitive(value)) return value;
  if (typeof value === "function") return { m: 1 };
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value) || value instanceof NodeList || value instanceof HTMLCollection || value instanceof TouchList || value instanceof DOMRectList) return { a: [...value].map(pack) };
  if (value instanceof DOMRectReadOnly) return plain(value, ["x", "y", "width", "height", "top", "right", "bottom", "left"]);
  if (value instanceof Touch) return plain(value, ["identifier", "clientX", "clientY", "pageX", "pageY", "screenX", "screenY"]);
  if (value instanceof ResizeObserverEntry) return plain(value, ["target", "contentRect", "borderBoxSize", "contentBoxSize"]);
  if (value instanceof ResizeObserverSize) return plain(value, ["blockSize", "inlineSize"]);
  if (value instanceof IntersectionObserverEntry) return plain(value, ["target", "isIntersecting", "intersectionRatio", "boundingClientRect"]);
  if (value instanceof MutationRecord) return plain(value, ["type", "target", "attributeName"]);
  if (value instanceof Event) return packEvent(value);
  if (value instanceof Node) return { h: idOf(value), k: kinds(value), c: { nodeType: value.nodeType, nodeName: value.nodeName, ...(value.tagName ? { tagName: value.tagName } : {}) } };
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype ? plain(value, Object.keys(value)) : { h: idOf(value), k: kinds(value) };
}

export function connect(host, events) {
  for (const type of events) document.addEventListener(type, event => last.set(type, event), { capture: true, passive: true });
  const callbacks = new Map();
  const collected = new FinalizationRegistry(id => { callbacks.delete(id); host.invokeMethodAsync("Release", id).catch(() => {}); });

  function callback({ f: id, p: isPreventing, s: isStopping }) {
    const known = callbacks.get(id)?.deref();
    if (known) return known;
    const created = (...args) => { if (isPreventing && args[0]?.cancelable) args[0].preventDefault(); if (isStopping) args[0]?.stopPropagation?.(); host.invokeMethodAsync("Raise", id, args.map(pack)).catch(error => console.error(error)); };
    callbacks.set(id, new WeakRef(created));
    collected.register(created, id);
    return created;
  }

  function unpack(value) {
    if (value === null || typeof value !== "object") return value;
    if ("h" in value) return find(value.h) ?? null;
    if ("f" in value) return callback(value);
    if ("a" in value) return value.a.map(unpack);
    if ("o" in value) return Object.fromEntries(Object.entries(value.o).map(([name, item]) => [name, unpack(item)]));
    return "n" in value ? Number(value.n) : undefined;
  }

  function apply({ kind, id, name, args }) {
    if (kind === "event") return last.get(name);
    if (kind === "new") return new window[name](...args.map(unpack));
    const target = find(id);
    if (target === undefined || target === null) return undefined;
    switch (kind) {
      case "get": return target[name];
      case "set": target[name] = unpack(args[0]); return undefined;
      case "has": return name in target;
      default: return target[name](...args.map(unpack));
    }
  }

  return {
    run(operations) {
      let result;
      for (const [index, operation] of operations.entries()) {
        try {
          result = apply(operation);
        } catch (error) {
          if (index === operations.length - 1 && operation.isRead) return { e: error.message };
          console.error(error);
        }
      }
      return pack(result);
    }
  };
}
