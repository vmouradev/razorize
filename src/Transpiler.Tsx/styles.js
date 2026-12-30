import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";
import { compile } from "tailwindcss";

const packages = createRequire(import.meta.url);
const inherited = new Set(`accent-color border-collapse border-spacing caption-side caret-color color color-scheme cursor
  direction empty-cells font font-family font-feature-settings font-kerning font-language-override font-optical-sizing
  font-palette font-size font-size-adjust font-stretch font-style font-synthesis font-variant font-variant-alternates
  font-variant-caps font-variant-east-asian font-variant-emoji font-variant-ligatures font-variant-numeric
  font-variant-position font-variation-settings font-weight font-width hanging-punctuation hyphenate-character
  hyphenate-limit-chars hyphens image-rendering letter-spacing line-break line-height list-style list-style-image
  list-style-position list-style-type orphans overflow-wrap paint-order pointer-events print-color-adjust quotes
  ruby-position scrollbar-color stroke stroke-width fill tab-size text-align text-align-last text-indent text-justify
  text-rendering text-shadow text-size-adjust text-transform text-underline-offset text-underline-position text-wrap
  text-wrap-mode text-wrap-style visibility white-space white-space-collapse widows word-break word-spacing writing-mode
  -moz-osx-font-smoothing -webkit-font-smoothing -webkit-tap-highlight-color -webkit-text-fill-color
  -webkit-text-size-adjust -webkit-text-stroke`.split(/\s+/));
const conditional = new Set(["media", "supports", "container", "layer", "starting-style"]);
const pageTargets = ["html", "body", "theme"];
const customName = /var\(\s*(--[\w-]+)/g;

const genericFonts = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|math|emoji|fangsong|inherit|initial|unset|revert|revert-layer|caption|icon|menu|message-box|small-caption|status-bar|-apple-system|blinkmacsystemfont)$/i;
const fontSize = /(?:^|\s)(?:[\d.]+(?:[a-z]+|%)|(?:x+-)?(?:small|large)|medium|smaller|larger|\S*\))(?:\s*\/\s*\S+)?\s+/i;
const isKeyframes = node => /^(?:-\w+-)?keyframes$/i.test(node.name);
const isAlternative = node => node.type === "pseudo" && /^:(?:is|where)$/i.test(node.value);
const isShadowOrGlobal = node => node.type === "pseudo" &&
  /^(?::host|:deep|::v-deep|:global|:slotted|::slotted|::part|::view-transition)/i.test(node.value);
const isInlineCssUrl = reference => !reference || /^(?:data:|#)/i.test(reference);
const isRemoteCssUrl = reference => /^(?:https?:)?\/\//i.test(reference);
const isIdentChar = ch => ch !== undefined && /[a-zA-Z0-9_-]/.test(ch);

function readQuotedString(text, start) {
  const quote = text[start];
  let index = start + 1;
  let value = "";
  while (index < text.length) {
    const ch = text[index];
    if (ch === "\\") {
      if (index + 1 < text.length) {
        value += text[index + 1];
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }
    if (ch === quote) return { value, end: index + 1 };
    value += ch;
    index += 1;
  }
  return { value, end: text.length };
}

function skipComment(text, start) {
  const end = text.indexOf("*/", start + 2);
  return end < 0 ? text.length : end + 2;
}

function readUrlCall(text, start) {
  let index = start;
  while (index < text.length && /\s/.test(text[index])) index++;
  if (index >= text.length) return { reference: "", end: index };
  if (text[index] === '"' || text[index] === "'") {
    const { value, end } = readQuotedString(text, index);
    let close = end;
    while (close < text.length && text[close] !== ")") {
      if (text[close] === "/" && text[close + 1] === "*") close = skipComment(text, close);
      else close++;
    }
    return { reference: value.trim(), end: close < text.length ? close + 1 : close };
  }
  let value = "";
  while (index < text.length && text[index] !== ")") {
    if (text[index] === "\\" && index + 1 < text.length) {
      value += text[index + 1];
      index += 2;
      continue;
    }
    if (text[index] === "/" && text[index + 1] === "*") {
      index = skipComment(text, index);
      continue;
    }
    value += text[index++];
  }
  return { reference: value.trim(), end: index < text.length ? index + 1 : index };
}

function scanCssValue(text, { onUrl, onImageSetString }) {
  let out = "";
  let index = 0;
  let imageSetDepth = 0;
  const stack = [];
  while (index < text.length) {
    const ch = text[index];
    if (ch === "/" && text[index + 1] === "*") {
      const end = skipComment(text, index);
      out += text.slice(index, end);
      index = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const { value, end } = readQuotedString(text, index);
      const raw = text.slice(index, end);
      if (imageSetDepth > 0 && stack.at(-1) === "image-set") onImageSetString?.(value.trim());
      out += raw;
      index = end;
      continue;
    }
    if (!isIdentChar(text[index - 1])) {
      const rest = text.slice(index);
      const urlMatch = rest.match(/^url\(/i);
      if (urlMatch) {
        const { reference, end } = readUrlCall(text, index + urlMatch[0].length);
        const raw = text.slice(index, end);
        const replacement = onUrl?.(reference, raw);
        out += replacement ?? raw;
        index = end;
        continue;
      }
      const imageSetMatch = rest.match(/^(?:-webkit-)?image-set\(/i);
      if (imageSetMatch) {
        stack.push("image-set");
        imageSetDepth++;
        out += imageSetMatch[0];
        index += imageSetMatch[0].length;
        continue;
      }
      const fnMatch = rest.match(/^[a-zA-Z_-][a-zA-Z0-9_-]*\(/);
      if (fnMatch) {
        stack.push("fn");
        out += fnMatch[0];
        index += fnMatch[0].length;
        continue;
      }
    }
    if (ch === "(") stack.push("group");
    else if (ch === ")" && stack.length) {
      if (stack.pop() === "image-set") imageSetDepth--;
    }
    out += ch;
    index++;
  }
  return out;
}

function readImportReference(params) {
  let index = 0;
  while (index < params.length) {
    if (/\s/.test(params[index])) { index++; continue; }
    if (params[index] === "/" && params[index + 1] === "*") { index = skipComment(params, index); continue; }
    break;
  }
  if (index >= params.length) return "";
  if (params[index] === '"' || params[index] === "'") return readQuotedString(params, index).value.trim();
  const urlMatch = params.slice(index).match(/^url\(/i);
  if (urlMatch) return readUrlCall(params, index + urlMatch[0].length).reference;
  return params.slice(index).trim();
}

function inspectDeclResources(decl, { source, resolveUrl, resources, resolvedUrls, report }) {
  const references = [];
  decl.value = scanCssValue(decl.value, {
    onUrl(reference) {
      if (isInlineCssUrl(reference)) return null;
      if (!isRemoteCssUrl(reference) && resolveUrl) {
        const resolved = resolveUrl(reference, source);
        if (resolved) {
          resources.add(reference);
          resolvedUrls.add(resolved);
          return `url("${resolved}")`;
        }
      }
      references.push(reference);
      return null;
    },
    onImageSetString(reference) {
      if (!isInlineCssUrl(reference)) references.push(reference);
    }
  });
  for (const reference of references) {
    if (resolvedUrls.has(reference)) continue;
    resources.add(reference);
    if (isRemoteCssUrl(reference)) report("external-url", `Address '${reference}' is remote.`, decl);
    else report("unresolved-resource", `Resource '${reference}' must be resolved before distribution.`, decl);
  }
}

export function inspectCssResources(css, { source = null, resolveUrl } = {}) {
  const diagnostics = [];
  const resources = new Set();
  const resolvedUrls = new Set();
  const report = (code, message, node) => {
    const start = node?.source?.start;
    diagnostics.push({
      code, ...(source ? { source } : {}), line: start?.line ?? 1, column: start?.column ?? 1, message
    });
  };
  let root;
  try {
    root = postcss.parse(css);
  } catch (error) {
    if (error.name === "CssSyntaxError") {
      diagnostics.push({
        code: "invalid-css", ...(source ? { source } : {}), line: error.line ?? 1, column: error.column ?? 1, message: "Invalid CSS."
      });
      return { resources: [], diagnostics };
    }
    throw error;
  }
  root.walkAtRules(/^import$/i, rule => {
    const reference = readImportReference(rule.params);
    if (/^data:/i.test(reference)) return;
    if (reference) resources.add(reference);
    if (isRemoteCssUrl(reference)) report("external-url", `Address '${reference}' is remote.`, rule);
    else report("unresolved-resource", `Style sheet import '${reference || rule.params.trim()}' was not copied.`, rule);
  });
  root.walkDecls(decl => {
    inspectDeclResources(decl, { source, resolveUrl, resources, resolvedUrls, report });
  });
  return { resources: [...resources], diagnostics };
}

function subject(selector) {
  const last = selector.nodes.findLastIndex(node => node.type === "combinator");
  return selector.nodes.slice(last + 1).filter(node => node.type !== "comment");
}

function pageTarget(selector) {
  const nodes = subject(selector);
  for (const node of nodes) {
    if (node.type === "tag" && /^(?:html|body)$/i.test(node.value)) return node.value.toLowerCase();
    if (node.type === "pseudo" && node.value.toLowerCase() === ":root") return "html";
    if (isAlternative(node)) {
      const targets = new Set(node.nodes.map(pageTarget));
      if (targets.size > 1) return "mixed";
      if (!targets.has(null)) return [...targets][0];
    }
  }
  return null;
}

export async function expandTailwind(source, classes) {
  const compiler = await compile(source, {
    base: "/",
    async loadStylesheet(id, base) {
      if (!/^tailwindcss(?:\/(?:index|theme|preflight|utilities)(?:\.css)?)?$/.test(id)) {
        throw new Error(`Stylesheet '${id}' is not part of the pinned Tailwind package.`);
      }
      const path = id === "tailwindcss" ? "tailwindcss/index.css" : id.replace(/(?:\.css)?$/, ".css");
      return { path: id, base, content: readFileSync(packages.resolve(path), "utf8") };
    }
  });
  return compiler.build(classes);
}

export function collectClasses(components) {
  const classes = new Set();
  const diagnostics = [];
  function report(span) {
    diagnostics.push({
      code: "dynamic-class", line: span.startLine, column: span.startColumn,
      message: "Class names depend on a value that is unknown during conversion."
    });
  }
  const add = text => text.split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
  function readExpression(expression, span) {
    if (expression.kind === "literal") add(expression.value);
    else if (expression.kind === "conditional") {
      readExpression(expression.whenTrue, span);
      readExpression(expression.whenFalse, span);
    } else report(span);
  }
  function visit(node) {
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") {
      const text = node.value ?? node.defaultValue;
      if (/^class$|^className$|ClassName$/.test(node.name) && text?.kind) {
        const { kind, value, expression } = text;
        if (kind === "literal-text") add(value);
        else if (kind === "text-expression") readExpression(expression, node.span);
        else if (kind === "opaque") report(node.span);
      }
      Object.values(node).forEach(visit);
    }
  }
  visit(components.map(({ parameters, content }) => [parameters, content]));
  return { classes: [...classes].sort(), diagnostics };
}

const fontLonghands = new Set(["font-style", "font-weight", "font-size", "line-height", "font-family"]);

function longhands(property, value) {
  if (property !== "font") return [[property, value]];
  const size = value.match(fontSize);
  if (!size || /var\(/.test(value)) return [];
  const before = value.slice(0, size.index).toLowerCase();
  const [fontSizeValue, lineHeight = "normal"] = size[0].trim().split(/\s*\/\s*/);
  return [
    ["font-style", before.match(/italic|oblique/)?.[0] ?? "normal"], ["font-weight", before.match(/bolder|bold|lighter|\b\d+\b/)?.[0] ?? "normal"],
    ["font-size", fontSizeValue], ["line-height", lineHeight], ["font-family", value.slice(size.index + size[0].length)]
  ];
}

export function checkScope(scope) {
  if (/^[a-z][a-z0-9-]*$/.test(scope ?? "")) return;
  throw Object.assign(new Error("Scope must start with a letter and use lowercase letters, digits or hyphens."),
    { code: "option", line: 1, column: 1 });
}

function familyName(text) {
  return text.trim().replace(/^(["'])(.*)\1$/s, "$2").replace(/\s+/g, " ");
}

export async function convertStyles(input, { scope, classes = [], resolveUrl } = {}) {
  checkScope(scope);
  const diagnostics = [];
  const sheets = typeof input === "string" ? [{ source: null, css: input }] : input;
  const tailwindSheets = new Set(sheets.filter(sheet => /@import\s+["']tailwindcss|@tailwind\b/.test(sheet.css)));
  const isTailwind = tailwindSheets.size > 0;
  const origins = new Map();
  function report(code, message, node) {
    const sheet = origins.get(node?.source?.input);
    const start = tailwindSheets.has(sheet) ? undefined : node?.source?.start;
    diagnostics.push({
      code, ...(sheet?.source ? { source: sheet.source } : {}), line: start?.line ?? 1, column: start?.column ?? 1, message
    });
  }

  const root = postcss.root();
  for (const sheet of sheets) {
    const isExpanded = tailwindSheets.has(sheet);
    try {
      const parsed = postcss.parse(isExpanded ? await expandTailwind(sheet.css, classes) : sheet.css);
      origins.set(parsed.source.input, sheet);
      root.append(parsed.nodes);
    } catch (error) {
      if (error.name === "CssSyntaxError" && !isExpanded) {
        throw Object.assign(new Error("Invalid CSS."),
          { code: "invalid-css", source: sheet.source, line: error.line, column: error.column });
      }
      diagnostics.push({
        code: "unsupported-tailwind", ...(sheet.source ? { source: sheet.source } : {}), line: 1, column: 1, message: error.message
      });
    }
  }

  const marker = `[data-ui="${scope}"]`;
  const scoped = `:where(${marker})`;
  const topmost = `:where(${marker}:not(${marker} *))`;
  const tokens = new Map();
  const conditions = new Set();
  const states = new Set();
  const themes = new Set();
  const resources = new Set();
  const resolvedUrls = new Set();
  const names = new Set();
  const ids = new Set();
  const layers = new Set();
  const pageStyles = [];
  const pageRules = Object.fromEntries(pageTargets.map(target => [target, []]));
  const known = new Set(classes);
  const rootTokens = new Set();

  root.walkAtRules("layer", rule => {
    if (!rule.params) return;
    for (const name of rule.params.split(",")) layers.add(name.trim());
  });
  const keyframes = new Set();
  root.walkAtRules(rule => { if (isKeyframes(rule)) keyframes.add(rule.params.replace(/^["']|["']$/g, "")); });

  function isInKeyframes(node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.type === "atrule" && isKeyframes(parent)) return true;
    }
    return false;
  }

  function variablesOf(property) {
    const variables = new Set();
    root.walkDecls(property, decl => {
      for (const [, name] of decl.value.matchAll(customName)) variables.add(name);
    });
    for (let size = -1; size !== variables.size;) {
      size = variables.size;
      root.walkDecls(/^--/, decl => {
        if (variables.has(decl.prop)) for (const [, name] of decl.value.matchAll(customName)) variables.add(name);
      });
    }
    return variables;
  }
  const animated = variablesOf(/^(?:-\w+-)?animation(?:-name)?$/i);
  const fontVariables = variablesOf(/^font(?:-family)?$/i);
  const isFace = decl => decl.parent.type === "atrule" && decl.parent.name === "font-face";
  const declaredFonts = new Map();
  const externalFonts = new Set();
  root.walkDecls(/^font-family$/i, decl => {
    if (isFace(decl)) declaredFonts.set(familyName(decl.value).toLowerCase(), familyName(decl.value));
  });

  function scopeFonts(value, isShorthand) {
    return postcss.list.comma(value).map((item, index) => {
      const prefix = isShorthand && index === 0 ? item.match(fontSize) : null;
      if (isShorthand && index === 0 && !prefix) return item;
      const start = prefix ? prefix.index + prefix[0].length : 0;
      const name = familyName(item.slice(start));
      const declared = declaredFonts.get(name.toLowerCase());
      if (declared) return item.slice(0, start) + `"${scope}-${declared}"`;
      if (name && !genericFonts.test(name) && !/[(!]/.test(name)) externalFonts.add(name);
      return item;
    }).join(", ");
  }

  function scopeAnimation(decl) {
    if (animated.has(decl.prop) || /^(?:-\w+-)?animation(?:-name)?$/i.test(decl.prop)) {
      decl.value = decl.value.replace(/((?:^|[\s,])["']?)([\w-]+)(?=$|[\s,)"'])/g,
        (match, before, name) => keyframes.has(name) ? `${before}${scope}-${name}` : match);
    }
  }

  function scopeInline(text) {
    try {
      const inline = postcss.parse(text);
      const before = inline.toString();
      inline.walkDecls(scopeAnimation);
      return inline.toString() === before ? text : inline.toString();
    } catch {
      return text;
    }
  }

  root.walkDecls(decl => {
    scopeAnimation(decl);
    const property = decl.prop.toLowerCase();
    if (property === "font-family" || property === "font" || fontVariables.has(decl.prop)) {
      decl.value = isFace(decl) ? `"${scope}-${familyName(decl.value)}"`
        : scopeFonts(decl.value, property === "font" || (property !== "font-family" && fontSize.test(decl.value)));
    }
    inspectDeclResources(decl, {
      source: origins.get(decl.source.input)?.source,
      resolveUrl,
      resources,
      resolvedUrls,
      report
    });
    if (decl.prop.startsWith(`--${scope}-`) || new RegExp(`var\\(\\s*--${scope}-`).test(decl.value)) {
      report("token-collision", `Custom properties starting with '--${scope}-' are reserved for consumer overrides.`, decl);
    }
  });

  root.walkRules(rule => {
    if (isInKeyframes(rule)) return;
    selectorParser().astSync(rule.selector).each(selector => {
      if (pageTarget(selector) !== "html") return;
      rule.walkDecls(/^--/, decl => { rootTokens.add(decl.prop); });
    });
  });

  root.walkAtRules(rule => {
    if (isKeyframes(rule)) rule.params = `${scope}-${rule.params.replace(/^["']|["']$/g, "")}`;
    else if (rule.name === "property") {
      if (!rule.params.startsWith("--tw-")) {
        report("global-property", `Registering '${rule.params}' would affect the whole page.`, rule);
      }
    } else if (conditional.has(rule.name)) {
      if (rule.name !== "layer") conditions.add(`@${rule.name} ${rule.params}`.trim());
    } else if (rule.name !== "font-face" && rule.name !== "charset") {
      report("unsupported-at-rule", `At-rule '@${rule.name}' cannot be isolated.`, rule);
    }
  });

  function chainOf(rule) {
    const chain = [];
    for (let parent = rule.parent; parent.type !== "root"; parent = parent.parent) chain.unshift(parent);
    return chain;
  }

  function pageRule(rule, target, selectors) {
    const chain = chainOf(rule);
    const conditionNames = chain.filter(node => node.name !== "layer").map(node => `@${node.name} ${node.params}`);
    if (rule.some(node => node.type === "rule") || chain.some(node => node.type === "rule")) {
      report("unsupported-nesting", "Nested selectors inside page styles are not supported.", rule);
      return;
    }
    const copy = rule.clone({ selectors: selectors.map(selector => `${selector} ${topmost}`) });
    copy.walkDecls(decl => {
      const isToken = decl.prop.startsWith("--");
      if (!isToken && !inherited.has(decl.prop.toLowerCase())) {
        pageStyles.push({ selector: selectors.join(", "), property: decl.prop, value: decl.value });
        if (decl.prop.toLowerCase() === "all") report("unsupported-page-style", "Page reset 'all' cannot be isolated.", decl);
        decl.remove();
        return;
      }
      if (decl.important) report("important-page-style", "Important page styles would override component rules.", decl);
      if (target === "html" && /^font(?:-size)?$/i.test(decl.prop) &&
          !(decl.prop.toLowerCase() === "font-size" && /^(?:100%|16px|1rem)$/.test(decl.value))) {
        report("root-font-size", "Changing the root font size changes every rem on the page.", decl);
      }
      if (!isToken) return;
      const value = decl.value.trim();
      const override = `--${scope}-${decl.prop.slice(2)}`;
      if (!tokens.has(decl.prop)) tokens.set(decl.prop, { name: decl.prop, override, values: [] });
      const inner = [];
      for (let parent = decl.parent; parent !== copy; parent = parent.parent) inner.unshift(`@${parent.name} ${parent.params}`);
      tokens.get(decl.prop).values.push({
        selector: selectors.join(", "), conditions: [...conditionNames, ...inner], value
      });
      decl.value = `var(${override}, ${value})`;
    });
    copy.walkAtRules(node => { if (!node.nodes?.length) node.remove(); });
    if (!copy.nodes.length) return;
    let wrapped = copy;
    for (const parent of chain.toReversed()) wrapped = parent.clone({ nodes: [wrapped] });
    pageRules[target].push(wrapped);
  }

  function isTheme(rule, selector) {
    const nodes = subject(selector);
    const properties = [];
    rule.walkDecls(decl => { properties.push(decl.prop); });
    const isTokenRule = properties.some(name => rootTokens.has(name));
    return isTokenRule && nodes.length > 0 &&
      nodes.every(node => node.type === "attribute" || (node.type === "class" && !known.has(node.value)));
  }

  const rules = [];
  root.walkRules(rule => { if (!isInKeyframes(rule)) rules.push(rule); });
  for (const rule of rules) {
    const kept = [];
    const pages = new Map();
    const tree = selectorParser().astSync(rule.selector);
    tree.walkPseudos(node => { if (!selectorParser.isPseudoElement(node) && !node.nodes.length && node.value !== ":root") states.add(node.value); });
    tree.walkIds(node => { ids.add(node.value); });
    tree.walkClasses(node => { names.add(node.value); });
    const selectors = tree.nodes.filter(selector =>
      tree.nodes.length === 1 || !subject(selector).some(node => node.value === ":host"));
    for (const selector of selectors) {
      const text = selector.toString().trim();
      const target = pageTarget(selector);
      let isUnsafe = target === "mixed";
      selector.walk(node => { if (isShadowOrGlobal(node)) isUnsafe = true; });
      if (isUnsafe) {
        report("unscopable-selector", `Selector '${text}' cannot be limited to the converted components.`, rule);
        continue;
      }
      if (target) {
        if (/^(?:html|:root)[.[:]/i.test(text)) themes.add(text);
        pages.set(target, [...pages.get(target) ?? [], text]);
        continue;
      }
      if (isTheme(rule, selector)) {
        themes.add(text);
        pages.set("theme", [...pages.get("theme") ?? [], text]);
      }
      const nodes = subject(selector);
      const last = nodes.at(-1);
      const element = nodes.find(node => selectorParser.isPseudoElement(node));
      const scopeNode = selectorParser().astSync(scoped).first.first.clone();
      if (last) last.spaces.after = "";
      if (element) {
        scopeNode.spaces.before = element.spaces.before;
        element.spaces.before = "";
        selector.insertBefore(element, scopeNode);
      } else if (last) selector.insertAfter(last, scopeNode);
      kept.push(selector.toString().trim());
    }
    for (const [target, list] of pages) pageRule(rule, target, list);
    if (kept.length) rule.selectors = kept;
    else rule.remove();
  }

  // The outermost element has no themed parent, so "inherit" reads a copy of the page style there.
  const inheriting = [];
  root.walkDecls(decl => {
    if (/^(?:inherit|unset)$/i.test(decl.value) && inherited.has(decl.prop.toLowerCase()) && !isInKeyframes(decl)) inheriting.push(decl);
  });
  const mirrored = new Set();
  if (inheriting.length) {
    for (const rule of pageTargets.flatMap(target => pageRules[target])) {
      rule.walkDecls(decl => {
        if (decl.prop.startsWith("--")) return;
        for (const [property, value] of longhands(decl.prop.toLowerCase(), decl.value).toReversed()) {
          mirrored.add(property);
          decl.after(postcss.decl({ prop: `--_${scope}-${property}`, value }));
        }
      });
    }
  }
  for (const decl of inheriting) {
    const property = decl.prop.toLowerCase();
    const own = value => `var(--_${scope}-${value}, inherit)`;
    if (mirrored.has(property)) decl.value = own(property);
    else if (property === "font") {
      for (const name of [...fontLonghands].filter(item => mirrored.has(item)).toReversed()) decl.after(decl.clone({ prop: name, value: own(name) }));
    }
  }

  root.walkAtRules("layer", rule => {
    if (rule.params) rule.params = rule.params.split(",").map(name => `${scope}.${name.trim()}`).join(", ");
  });
  const page = postcss.root();
  const used = pageTargets.filter(target => pageRules[target].length);
  if (used.length) {
    page.append(postcss.atRule({
      name: "layer",
      params: used.flatMap(target => [...layers].map(name => `${scope}.page.${target}.${name}`)
        .concat(`${scope}.page.${target}`)).join(", ")
    }));
    if (mirrored.size) {
      page.append(postcss.rule({ selector: `:where(${marker} ${marker})`,
        nodes: [...mirrored].map(property => postcss.decl({ prop: `--_${scope}-${property}`, value: "initial" })) }));
    }
    for (const target of used) {
      page.append(postcss.atRule({ name: "layer", params: `${scope}.page.${target}`, nodes: pageRules[target] }));
    }
  }
  root.walkAtRules(rule => { if (rule.nodes && !rule.nodes.length && rule.name !== "layer") rule.remove(); });
  const css = [page, root].map(part => part.toString().trim()).filter(Boolean).join("\n") + "\n";
  return {
    css,
    inventory: {
      tailwind: isTailwind ? packages("tailwindcss/package.json").version : null,
      tokens: [...tokens.values()], themes: [...themes], conditions: [...conditions], states: [...states].sort(),
      keyframes: [...keyframes], fonts: { declared: [...declaredFonts.values()], external: [...externalFonts].sort() },
      ids: [...ids].sort(), resources: [...resources], classes: [...known].sort(),
      unmatchedClasses: [...known].filter(name => !names.has(name)).sort(), pageStyles
    },
    scopeInline, diagnostics
  };
}
