import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const label = /^[A-Za-z0-9][\w-]{0,63}$/;
const actions = ["press", "click", "tap", "hover", "drag", "set"];

function fail(path, message) {
  throw Object.assign(new Error(`${path}: ${message}`), { code: "invalid-plan" });
}

function record(value, path, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "expected an object.");
  for (const key of Object.keys(value)) if (allowed && !allowed.includes(key)) fail(`${path}.${key}`, "unknown field.");
  return value;
}

function list(value, path, isOptional = false) {
  if (isOptional && value === undefined) return [];
  if (!Array.isArray(value) || (!isOptional && !value.length)) fail(path, "expected a list with items.");
  return value;
}

function names(items, path) {
  const seen = new Set();
  for (const [index, { name }] of items.entries()) {
    if (typeof name !== "string" || !label.test(name)) fail(`${path}[${index}].name`, "use letters, digits, hyphens or underscores.");
    if (seen.has(name.toLowerCase())) fail(`${path}[${index}].name`, `'${name}' is repeated.`);
    seen.add(name.toLowerCase());
  }
}

function values(input, path) {
  for (const [name, value] of Object.entries(record(input, path))) {
    const isText = item => typeof item === "string";
    if (!isText(value) && typeof value !== "boolean" && !(Array.isArray(value) && value.every(isText))) {
      fail(`${path}.${name}`, "use a text, a boolean or a list of texts.");
    }
  }
  return input;
}

function readStep(step, path, count) {
  record(step, path, ["name", "times", "at", "path", "instance", ...actions]);
  const [action, ...others] = actions.filter(key => step[key] !== undefined);
  if (!action || others.length) fail(path, `use exactly one of ${actions.join(", ")}.`);
  if (action === "set") values(step.set, `${path}.set`);
  else if (typeof step[action] !== "string" || !step[action]) fail(`${path}.${action}`, "expected a text.");
  const { times = 1, instance = 0 } = step;
  if (!Number.isInteger(times) || times < 1 || times > 20) fail(`${path}.times`, "use a number from 1 to 20.");
  if (step.at !== undefined && (times < 2 || !(step.at >= 0 && step.at <= 60000))) {
    fail(`${path}.at`, "use a time in milliseconds in a step that repeats.");
  }
  const isPoint = point => Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value) && Math.abs(value) <= 4000);
  if (action === "drag" || step.path !== undefined) {
    if (!["drag", "hover"].includes(action)) fail(`${path}.path`, "use a path in a drag or hover step.");
    if (!Array.isArray(step.path) || !step.path.length || step.path.length > 200 || !step.path.every(isPoint)) {
      fail(`${path}.path`, "use from 1 to 200 points relative to the center of the element.");
    }
    if (times !== 1) fail(`${path}.times`, "a step with a path runs once.");
  }
  if (!Number.isInteger(instance) || instance < 0 || instance >= count) fail(`${path}.instance`, "the instance does not exist.");
  return { name: step.name, action, value: step[action], times, instance, ...(step.at === undefined ? {} : { at: step.at }),
    ...(step.path ? { path: step.path } : {}) };
}

function readFolder(folder) {
  const files = new Map();
  let paths;
  try {
    paths = readdirSync(folder, { recursive: true });
  } catch {
    fail("$.reference", "the folder does not exist.");
  }
  for (const path of paths.map(item => item.replaceAll("\\", "/")).sort()) {
    if (statSync(join(folder, path)).isFile()) files.set(path, readFileSync(join(folder, path)));
  }
  if (!files.has("index.html")) fail("$.reference", "the folder needs an index.html.");
  const hash = createHash("sha256");
  for (const [path, bytes] of files) hash.update(`${path}\0${createHash("sha256").update(bytes).digest("hex")}\n`);
  return { files, sha256: hash.digest("hex") };
}

export function readPlan(path) {
  const bytes = readFileSync(path);
  let plan;
  try {
    plan = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("$", "the plan is not valid JSON.");
  }
  record(plan, "$", ["schemaVersion", "reference", "stage", "viewports", "themes", "motion", "items"]);
  if (plan.schemaVersion !== 1) fail("$.schemaVersion", "expected 1.");
  if (typeof plan.reference !== "string") fail("$.reference", "expected a folder.");
  if (plan.stage !== undefined && typeof plan.stage !== "string") fail("$.stage", "expected CSS text.");
  const viewports = list(plan.viewports, "$.viewports").map((item, index) => {
    const { width, height, touch = false } = record(item, `$.viewports[${index}]`, ["width", "height", "touch"]);
    if (![width, height].every(size => Number.isInteger(size) && size >= 100 && size <= 4000) || typeof touch !== "boolean") {
      fail(`$.viewports[${index}]`, "use a width and a height from 100 to 4000.");
    }
    return { width, height, touch };
  });
  const themes = Object.entries(record(plan.themes ?? { light: {} }, "$.themes")).map(([name, theme]) => {
    const { attributes = {}, colorScheme = "light" } = record(theme, `$.themes.${name}`, ["attributes", "colorScheme"]);
    if (!label.test(name) || !["light", "dark"].includes(colorScheme)) fail(`$.themes.${name}`, "invalid theme.");
    if (!Object.values(record(attributes, `$.themes.${name}.attributes`)).every(value => typeof value === "string")) {
      fail(`$.themes.${name}.attributes`, "expected texts.");
    }
    return { name, attributes, colorScheme };
  });
  const motion = list(plan.motion ?? ["no-preference", "reduce"], "$.motion");
  if (!themes.length || !motion.every(item => ["no-preference", "reduce"].includes(item))) fail("$.motion", "use no-preference or reduce.");
  const items = list(plan.items, "$.items").map((item, index) => {
    const at = `$.items[${index}]`;
    record(item, at, ["name", "export", "cases"]);
    const cases = list(item.cases, `${at}.cases`, true).map((entry, position) => {
      const path = `${at}.cases[${position}]`;
      record(entry, path, ["name", "instances", "steps"]);
      const instances = list(entry.instances ?? [{}], `${path}.instances`).map((value, i) => values(value, `${path}.instances[${i}]`));
      const steps = list(entry.steps, `${path}.steps`, true).map((step, i) => readStep(step, `${path}.steps[${i}]`, instances.length));
      names([{ name: "initial" }, ...steps], `${path}.steps`);
      return { name: entry.name, instances, steps };
    });
    names(cases, `${at}.cases`);
    return { name: item.name, exportName: item.export ?? item.name, cases };
  });
  names(items, "$.items");
  const scenarios = viewports.flatMap(viewport => themes.flatMap(theme => motion.map(preference =>
    ({ id: `${viewport.width}-${theme.name}-${preference}`, viewport, theme, motion: preference }))));
  if (new Set(scenarios.map(item => item.id)).size !== scenarios.length) fail("$.viewports", "a width or a motion preference is repeated.");
  return {
    stage: plan.stage ?? "", items, scenarios, reference: readFolder(resolve(dirname(path), plan.reference)),
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
}
