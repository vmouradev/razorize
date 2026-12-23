import { basename, extname } from "node:path";
import { parse, parseFragment } from "parse5";
import { runScript } from "./html-script.js";
import { booleanAttributes, cellKey, elements, isBlank, pascal, serialize, textOf } from "./markup.js";

const namespaces = new Map([["http://www.w3.org/1999/xhtml", "html"], ["http://www.w3.org/2000/svg", "svg"]]);
function createSpan(source, location) {
  return { source, startLine: location?.startLine ?? 1, startColumn: location?.startCol ?? 1,
    endLine: location?.endLine ?? 1, endColumn: location?.endCol ?? 1 };
}

function convertTree(node, source, parentSpan) {
  const span = node.sourceCodeLocation ? createSpan(source, node.sourceCodeLocation) : parentSpan;
  if (node.nodeName === "#text") return { type: "text", text: node.value, span };
  if (node.nodeName === "#comment" || node.nodeName === "#documentType") return null;
  const result = { type: node.tagName ? "element" : "fragment", tag: node.tagName, namespace: namespaces.get(node.namespaceURI),
    attributes: new Map(), spans: new Map(), children: [], span };
  for (const { prefix, name, value } of node.attrs ?? []) {
    if (name === "xmlns" || prefix === "xmlns") continue;
    const key = prefix ? `${prefix}:${name}` : name;
    result.attributes.set(key, value);
    result.spans.set(key, createSpan(source, node.sourceCodeLocation?.attrs?.[key] ?? node.sourceCodeLocation));
  }
  const add = (target, children) => {
    for (const child of children) {
      const item = convertTree(child, source, span);
      if (!item) continue;
      item.parent = target;
      target.children.push(item);
    }
  };
  add(result, node.childNodes ?? []);
  if (node.content) {
    result.content = { type: "fragment", attributes: new Map(), spans: new Map(), children: [], span };
    add(result.content, node.content.childNodes);
  }
  return result;
}

function trim(nodes) {
  const isContent = node => !isBlank(node);
  return nodes.slice(Math.max(nodes.findIndex(isContent), 0), nodes.findLastIndex(isContent) + 1);
}

function readFile({ id, text }) {
  const isPage = /<(?:!doctype|html|head|body)\b/i.test(text.replace(/<!--[\s\S]*?-->/g, ""));
  const parsed = (isPage ? parse : parseFragment)(text, { sourceCodeLocationInfo: true });
  const span = createSpan(id);
  const root = convertTree(parsed, id, span);
  const diagnostics = [];
  const warn = (code, message, node) => diagnostics.push({ code, message, span: node.span });
  const scripts = [];
  const templates = new Map();
  for (const node of elements(root)) {
    if (node.tag === "script") {
      const type = node.attributes.get("type") ?? "";
      if (/^\s*(?:[a-z][\w+.-]*:|\/\/)/i.test(node.attributes.get("src") ?? "")) {
        warn("unsupported-script", "Remote scripts cannot be converted.", node);
      }
      if (node.attributes.has("src") || !textOf(node).trim()) continue;
      if (/^(?:module|text\/javascript|application\/javascript)?$/i.test(type)) scripts.push({ text: textOf(node), span: node.children[0].span });
      else warn("unsupported-script", `Script type '${type}' cannot be converted.`, node);
    } else if (node.tag === "style") {
      warn("unsupported-style", "Move this style block to a CSS file.", node);
    } else if (node.tag === "template") {
      const name = pascal(node.attributes.get("id") ?? "");
      if (!name) warn("unnamed-template", "The template needs an id to become a component.", node);
      else if (templates.has(name)) warn("duplicate-template", `Another template also produces the name '${name}'.`, node);
      else {
        templates.set(name, node);
        node.content.origin = { file: id, name };
      }
    }
  }
  const isMarkup = node => !["template", "script", "style", "link", "meta", "title", "base", "head"].includes(node.tag);
  let hasFragment = false;
  if (isPage) {
    const body = elements(root).find(node => node.tag === "body");
    for (const node of body?.children ?? []) {
      if (isBlank(node) || !isMarkup(node) || (node.type === "element" && !textOf(node).trim() && !elements(node).length)) continue;
      warn("page-markup", "Move reusable markup from the page body to a template or a separate file.", node);
    }
  } else {
    hasFragment = root.children.some(node => !isBlank(node) && isMarkup(node));
    root.origin = { file: id, name: pascal(basename(id, extname(id))) };
  }
  return { id, root, isPage, hasFragment, templates, scripts, diagnostics, isMarkup };
}

export function readHtmlComponents(files, scripts, { resolveAsset } = {}) {
  const pages = new Map(files.map(file => [file.id, readFile(file)]));
  const failures = new Map(files.map(file => [file.id, []]));
  const touched = [];
  const cells = new Map();
  const events = new Map();
  const units = [
    ...[...pages.values()].flatMap(page => page.scripts.map(({ text, span }) =>
      ({ id: page.id, text, line: span.startLine, column: span.startColumn, page: page.id, imports: new Map() }))),
    ...scripts
  ];
  for (const unit of units) {
    const used = new Set([...unit.imports.values(), ...(unit.page ? [unit.page] : [])]);
    const result = runScript(unit, pages);
    const shared = result.roots?.find(root => touched.includes(root));
    if (shared) result.diagnostic = { code: "unsupported-script", message: "Only one script can change the same markup.", span: shared.span };
    if (result.diagnostic) for (const id of used) failures.get(id)?.push(result.diagnostic);
    else {
      touched.push(...result.roots);
      for (const [key, value] of result.cells) cells.set(key, value);
      for (const [node, value] of result.events) events.set(node, value);
    }
  }

  const live = new Map();
  for (const root of touched) {
    const { file, name } = root.origin;
    if (!live.has(file)) live.set(file, new Map());
    const names = live.get(file);
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(root);
  }
  const results = [];
  const order = [...pages.keys()];
  const componentId = (file, name) => `html-${order.indexOf(file)}-${name}`;

  function reference(node) {
    const { template } = node;
    if (!template || live.get(template.file)?.has(template.name)) return null;
    const inside = new Set([node, ...elements(node)]);
    if ([...inside].some(item => events.has(item) || item.isTouched)) return null;
    if ([...cells.values()].some(cell => inside.has(cell.node))) return null;
    const content = trim(pages.get(template.file).templates.get(template.name).content.children);
    return content.length === 1 && serialize(content[0]) === serialize(node) ? template : null;
  }

  function build(file, name, root, nodes) {
    const id = componentId(file, name);
    const states = new Map();
    const parameters = new Map();
    const elementIds = new Map();
    const animated = [];
    let counter = 0;
    const nextId = prefix => `${id}-${prefix}-${++counter}`;
    const conditional = (state, whenTrue, whenFalse) => {
      states.set(state.name, state);
      return { kind: "conditional", condition: { kind: "reference", name: state.name },
        whenTrue: { kind: "literal", value: whenTrue }, whenFalse: { kind: "literal", value: whenFalse } };
    };
    const opaque = (code, message, span) => ({ kind: "opaque", id: nextId("opaque"), diagnostic: { code, message, span }, span });

    function attribute(node, attributeName) {
      const span = node.spans.get(attributeName) ?? node.span;
      const cell = cells.get(cellKey(node, attributeName));
      const isFlag = node.namespace === "html" && (booleanAttributes.has(attributeName) || attributeName === "hidden");
      const text = node.attributes.get(attributeName);
      const result = { name: attributeName, kind: isFlag ? "flag" : "text", span };
      if (/^on/i.test(attributeName)) {
        return { ...result, kind: "text", value: { kind: "opaque",
          diagnostic: { code: "inline-handler", message: `Inline handler '${attributeName}' cannot be converted.`, span } } };
      }
      if (cell) {
        const values = isFlag ? cell.values.map(value => value !== null) : cell.values.map(value => value ?? "");
        const expression = conditional(cell.state, ...values);
        return { ...result, value: { kind: isFlag ? "flag-expression" : "text-expression", expression } };
      }
      if (attributeName === "hidden" && text.toLowerCase() === "until-found") {
        return { ...result, kind: "text", value: { kind: "literal-text", value: "until-found" } };
      }
      if (isFlag) return { ...result, value: { kind: "literal-flag", value: true } };
      const isResource = ["src", "poster"].includes(attributeName) ||
        (/^(?:xlink:)?href$/.test(attributeName) && ["image", "use", "feImage"].includes(node.tag));
      const value = (isResource && text && !text.startsWith("#") && resolveAsset?.(file, text)) || text;
      return { ...result, value: value ? { kind: "literal-text", value } : { kind: "empty" } };
    }

    function link({ node, ...animation }) {
      const result = { targetElementId: "", ...animation };
      animated.push([node, result]);
      return result;
    }

    function lower(node) {
      const { span } = node;
      if (node.type === "text") return node.text ? [{ kind: "text", id: nextId("txt"), text: node.text, span }] : [];
      if (node.type === "fragment") return node.children.flatMap(lower);
      const target = node === root ? null : reference(node);
      if (target) {
        const targetId = componentId(target.file, target.name);
        return [{ kind: "component", id: nextId("compref"), targetComponentId: target.file === file ? targetId : `${target.file}#${targetId}`,
          attributes: [], events: [], children: [], span }];
      }
      if (!node.namespace || node.tag === "template") {
        return [opaque("unsupported-element", `Element '${node.tag}' cannot be converted.`, span)];
      }
      if (node.tag === "slot" && node.namespace === "html") {
        if (node.attributes.size) return [opaque("unsupported-slot", "Only an unnamed slot without attributes can be converted.", span)];
        return [{ kind: "slot", id: nextId("slot"), name: "default", fallback: trim(node.children).flatMap(lower), span }];
      }
      const names = new Set(node.attributes.keys());
      for (const { node: owner, name: changed } of cells.values()) if (owner === node && changed !== "#text") names.add(changed);
      const attributes = [...names].map(item => attribute(node, item));
      const bindings = (events.get(node) ?? []).map(({ name: event, state, parameter, span: eventSpan, animations }) => {
        if (state) states.set(state.name, state);
        if (parameter) parameters.set(parameter, { name: parameter, kind: state ? "flag-event" : "event", isRequired: false,
          defaultValue: { kind: "absent" }, span: eventSpan });
        return { name: event, ...(state ? { toggle: state.name } : {}), handlerParameter: parameter ?? "",
          ...(animations.length ? { animations: animations.map(link) } : {}), span: eventSpan };
      });
      const cell = cells.get(cellKey(node, "#text"));
      const children = cell
        ? [{ kind: "expression", id: nextId("expr"), expression: conditional(cell.state, ...cell.values), span }]
        : node.children.flatMap(lower);
      const elementId = nextId("el");
      elementIds.set(node, elementId);
      return [{ kind: "element", id: elementId, tagName: node.tag, namespace: node.namespace, attributes, events: bindings, children, span }];
    }

    const content = trim(nodes).flatMap(lower);
    const span = root.span;
    const problems = [];
    for (const [node, animation] of animated) {
      animation.targetElementId = elementIds.get(node) ?? "";
      if (!animation.targetElementId) problems.push({ code: "unsupported-animation", message: "The animated element cannot be converted.", span: animation.span });
    }
    return {
      id, exportName: name, parameters: [...parameters.values()],
      ...(states.size ? { states: [...states.values()].map(item =>
        ({ name: item.name, initial: { kind: "literal", value: item.initial }, span: item.span })) } : {}),
      content: problems.length ? [] : content, diagnostics: [...failures.get(file), ...problems], span
    };
  }

  for (const page of pages.values()) {
    const own = live.get(page.id) ?? new Map();
    const components = [];
    const used = new Set([...page.templates.keys(), ...(page.hasFragment ? [page.root.origin.name] : [])]);
    const add = (name, root) => components.push(build(page.id, name, root,
      root === page.root ? root.children.filter(page.isMarkup) : [root]));
    const pristine = [...[...page.templates].map(([name, node]) => [name, node.content]),
      ...(page.hasFragment ? [[page.root.origin.name, page.root]] : [])];
    for (const [name, root] of pristine) {
      if (page.hasFragment && root === page.root && page.templates.has(name)) {
        page.diagnostics.push({ code: "duplicate-template", message: `A template also produces the name '${name}'.`, span: root.span });
        continue;
      }
      const [first, ...others] = own.get(name) ?? [root];
      own.delete(name);
      add(name, first);
      for (const other of others) {
        let suffix = 2;
        while (used.has(name + suffix)) suffix++;
        used.add(name + suffix);
        add(name + suffix, other);
      }
    }
    for (const [name, roots] of own) {
      for (const [index, root] of roots.entries()) add(index ? name + (index + 1) : name, root);
    }
    results.push({ source: page.id, document: {
      componentSchemaVersion: 1, expressionSchemaVersion: 1, imports: [], components, diagnostics: page.diagnostics
    } });
  }
  return results;
}
