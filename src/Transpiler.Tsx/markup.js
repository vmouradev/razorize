export const booleanAttributes = new Set(["allowfullscreen", "alpha", "async", "autofocus", "autoplay", "checked", "controls", "default", "defer",
  "disabled", "formnovalidate", "inert", "ismap", "itemscope", "loop", "multiple", "muted", "nomodule", "novalidate", "open",
  "playsinline", "readonly", "required", "reversed", "selected"]);

export const pascal = text => text.split(/[^A-Za-z0-9]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join("")
  .replace(/^(?=\d)/, "Ui");

let counter = 0;
const identities = new WeakMap();

export function cellKey(owner, name) {
  if (!identities.has(owner)) identities.set(owner, ++counter);
  return identities.get(owner) + ":" + name;
}

export const isBlank = node => node.type === "text" && !node.text.trim();
export const elements = node => node.children.filter(child => child.type === "element")
  .flatMap(child => [child, ...elements(child)]);
export const textOf = node => node.type === "text" ? node.text : node.children.map(textOf).join("");

export function rootOf(node) {
  let root = node;
  while (root.parent) root = root.parent;
  return root;
}

export function cloneTree(node) {
  const { parent, origin, template, isTouched, ...copy } = node;
  if (node.type === "text") return copy;
  copy.attributes = new Map(node.attributes);
  copy.spans = new Map(node.spans);
  copy.children = node.children.map(child => {
    const result = cloneTree(child);
    result.parent = copy;
    return result;
  });
  if (node.content) copy.content = Object.assign(cloneTree(node.content), { origin: node.content.origin });
  return copy;
}

export function serialize(node) {
  if (node.type === "text") return JSON.stringify(node.text);
  return JSON.stringify([node.tag, node.namespace, [...node.attributes].sort(), node.children.map(serialize),
    node.content && serialize(node.content)]);
}
