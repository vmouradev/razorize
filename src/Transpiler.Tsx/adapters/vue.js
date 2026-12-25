// Runs Vue components inside the translated React tree. It is translated together with the package and uses the Vue installed next to it.
import { createElement, Fragment, isValidElement, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { attributes } from "razorize/content";
import { createApp, createTextVNode, h, inject, onBeforeUnmount, onMounted, onUpdated, provide, shallowRef } from "vue";

const wrappers = new Map();
const types = new Map();
const contents = { display: "contents" };
const places = Symbol("places");

// Content that only Blazor can draw keeps its owner. Vue reserves an element for it, found by its path in the content.
const Outlet = {
  props: ["path"],
  setup(props) {
    const own = inject(places);
    const element = shallowRef(null);
    onMounted(() => own.set(element, element.value, props.path));
    onUpdated(() => own.set(element, element.value, props.path));
    onBeforeUnmount(() => own.remove(element));
    return () => h("div", { ref: element, style: contents });
  }
};

const keyOf = (value, index) => isValidElement(value) && value.key !== null ? "$" + value.key : index;
const slotsOf = values => Object.keys(values).filter(name => name === "children" || name[0] === "#");
const isEmpty = value => value === null || value === undefined || typeof value === "boolean";
const isText = value => typeof value === "string" || typeof value === "number";

function propsOf(values, path) {
  const props = {};
  for (const name of Object.keys(values)) if (name !== "children" && name[0] !== "#" && name !== "key" && name !== "ref") props[name === "className" ? "class" : name] = values[name];
  return [props, Object.fromEntries(slotsOf(values).map(name => [name === "children" ? "default" : name.slice(1), () => nodesOf(values[name], path + "/" + name)]))];
}

function nodesOf(value, path) {
  if (isEmpty(value)) return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => nodesOf(item, path + "." + keyOf(item, index)));
  if (isText(value)) return [createTextVNode(String(value))];
  if (isValidElement(value)) {
    const { type, key, props } = value;
    const named = own => key === null ? own : { ...own, key };
    if (type === Fragment) return nodesOf(props.children, path);
    if (types.has(type)) {
      const [own, slots] = propsOf(props, path);
      return [h(types.get(type), named(own), slots)];
    }
    const own = typeof type === "string" ? attributes(value) : undefined;
    if (own) return [h(type, named(own), nodesOf(props.children, path + "/children"))];
  }
  return [h(Outlet, { path, key: path })];
}

// The same walk as nodesOf, for the content that stays with Blazor.
function outletsOf(value, path, found) {
  if (isEmpty(value) || isText(value)) return;
  if (Array.isArray(value)) value.forEach((item, index) => outletsOf(item, path + "." + keyOf(item, index), found));
  else if (isValidElement(value) && value.type === Fragment) outletsOf(value.props.children, path, found);
  else if (isValidElement(value) && types.has(value.type)) for (const name of slotsOf(value.props)) outletsOf(value.props[name], path + "/" + name, found);
  else if (isValidElement(value) && typeof value.type === "string" && attributes(value)) outletsOf(value.props.children, path + "/children", found);
  else found.set(path, value);
}

export function adapt(type, plugin) {
  if (wrappers.has(type)) return wrappers.get(type);
  function Mounted(props) {
    const place = useRef(null);
    const current = useRef(null);
    const serial = useRef(0);
    const [outlets, setOutlets] = useState([]);
    current.current ??= shallowRef(props);
    useLayoutEffect(() => { current.current.value = props; });
    useLayoutEffect(() => {
      const ids = new Map();
      const known = {
        set: (owner, element, path) => {
          if (!ids.has(owner)) ids.set(owner, String(++serial.current));
          const next = { owner, id: ids.get(owner), element, path };
          setOutlets(list => !list.some(item => item.owner === owner) ? [...list, next] : list.some(item => item.owner === owner && item.path === path) ? list : list.map(item => item.owner === owner ? next : item));
        },
        remove: owner => setOutlets(list => list.filter(item => item.owner !== owner))
      };
      const app = createApp({ setup() { provide(places, known); return () => h(type, ...propsOf(current.current.value, "")); } });
      if (plugin) app.use(typeof plugin === "function" && !plugin.length ? plugin() : plugin);
      app.mount(place.current);
      return () => app.unmount();
    }, []);
    const found = new Map();
    for (const name of outlets.length ? slotsOf(props) : []) outletsOf(props[name], "/" + name, found);
    return createElement(Fragment, null, createElement("div", { ref: place, style: contents }), outlets.map(({ id, element, path }) => createPortal(found.get(path), element, id)));
  }
  wrappers.set(type, Mounted);
  types.set(Mounted, type);
  return Mounted;
}
