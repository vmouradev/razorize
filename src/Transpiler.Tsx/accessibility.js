import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

const engine = await readFile(new URL(import.meta.resolve("axe-core/axe.min.js")), "utf8");

export async function auditAccessibility(page, region) {
  await page.evaluate(engine);
  return page.evaluate(async selector => {
    const root = document.querySelector(selector);
    const elements = Array.from(root.querySelectorAll("*"));
    const { violations } = await window.axe.run(root, { elementRef: true, resultTypes: ["violations"] });
    return violations.flatMap(rule => rule.nodes.map(node =>
      ({ rule: rule.id, impact: rule.impact, element: elements.indexOf(node.element) })))
      .sort((a, b) => a.element - b.element || a.rule.localeCompare(b.rule));
  }, region);
}

export async function readSemantics(page, region) {
  const semantics = await page.locator(region).evaluate(root => {
    const elements = Array.from(root.querySelectorAll("*"));
    const relations = elements.flatMap((element, index) =>
      ["for", "aria-controls", "aria-labelledby", "aria-describedby"].filter(name => element.hasAttribute(name))
        .map(name => [index, name, element.getAttribute(name).split(/\s+/).map(id => elements.indexOf(document.getElementById(id)))]));
    const states = elements.flatMap((element, index) => Array.from(element.attributes)
      .filter(({ name }) => (name.startsWith("aria-") && !/^aria-(?:controls|labelledby|describedby)$/.test(name)) ||
        ["role", "tabindex", "disabled", "hidden"].includes(name))
      .map(({ name, value }) => [index, name, value]).sort());
    const ids = elements.map(element => element.id).filter(Boolean);
    return { focus: elements.indexOf(document.activeElement), relations, states, duplicateIds: ids.length - new Set(ids).size };
  });
  return { ...semantics, tree: await page.locator(region).ariaSnapshot() };
}

export function compareAccessibility(reference, actual) {
  const key = issue => JSON.stringify([issue.rule, issue.element]);
  const known = new Set(reference.issues.map(key));
  const found = new Set(actual.issues.map(key));
  const regressions = actual.issues.filter(issue => !known.has(key(issue)));
  const differences = reference.steps.flatMap((step, index) =>
    isDeepStrictEqual(step, actual.steps[index]) ? [] : [{ step: step.name, expected: step, actual: actual.steps[index] ?? null }]);
  return {
    referenceIssues: reference.issues,
    resolved: reference.issues.filter(issue => !found.has(key(issue))),
    regressions, differences,
    failed: regressions.length > 0 || differences.length > 0 || reference.steps.length !== actual.steps.length
  };
}
