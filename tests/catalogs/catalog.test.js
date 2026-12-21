import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";
import { buildCatalogs, checkInventory, environment, fingerprint } from "./prepare.js";

const inventory = JSON.parse(await readFile("inventory.json", "utf8"));

test("the three catalogs have an independent, complete inventory", async () => {
  assert.deepEqual(inventory.catalogs.map(item => item.technology), ["html", "react", "vue"]);
  for (const item of inventory.catalogs) {
    assert.deepEqual(Object.keys(item.components), ["ActionButton", "Disclosure", "Activity", "BuildCard"]);
    for (const location of Object.values(item.components)) {
      const [file, name] = location.split("#");
      const source = await readFile(file, "utf8");
      if (name) assert.ok(source.includes(name), location);
    }
  }
  const modified = await fingerprint();
  modified.sources["theme.css"] = "changed";
  assert.throws(() => checkInventory(modified), /revision/i);
});

test("two clean builds produce identical files and working catalogs", async t => {
  const first = await buildCatalogs();
  const second = await buildCatalogs();
  assert.deepEqual(first.hashes, second.hashes);
  const browser = await chromium.launch({ env: environment() });
  t.after(() => browser.close());
  console.log("Chromium", browser.version());
  for (const { technology } of inventory.catalogs) {
    for (const theme of inventory.expected.themes) {
      await t.test(technology + " " + theme, async () => {
        const page = await browser.newPage({
          viewport: { width: 390, height: 844 }, serviceWorkers: "block", offline: true
        });
        try {
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.route("**/*", route => {
            const url = new URL(route.request().url());
            const file = url.pathname.slice(1);
            if (url.origin !== "https://catalog.test" || !Object.hasOwn(first.files[technology], file)) {
              errors.push(url.href);
              return route.abort();
            }
            return route.fulfill({ body: first.files[technology][file],
              contentType: { "index.html": "text/html; charset=utf-8", "app.js": "text/javascript", "theme.css": "text/css" }[file] });
          });
          page.setDefaultTimeout(3000);
          const expected = inventory.expected;
          await page.goto("https://catalog.test/index.html?theme=" + theme);
          assert.deepEqual(errors, []);
          assert.equal(await page.getByRole("heading").innerText(), expected.heading);
          const button = page.getByRole("button", { name: expected.action });
          const panel = page.locator("#steps");
          assert.equal(await button.getAttribute("aria-controls"), "steps");
          assert.equal(await button.getAttribute("aria-expanded"), "false");
          assert.equal(await panel.isVisible(), false);
          assert.equal(await page.getByRole("status").innerText(), expected.status);
          const indicator = page.getByRole("status").locator("span");
          assert.equal(await indicator.evaluate(el => getComputedStyle(el).animationName), expected.animation);
          assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
          const background = await page.locator("article").evaluate(el => getComputedStyle(el).backgroundColor);
          assert.equal(background, expected.surface[theme]);
          await button.focus();
          await page.keyboard.press("Enter");
          const collapse = page.getByRole("button", { name: expected.collapse });
          assert.equal(await collapse.getAttribute("aria-expanded"), "true");
          assert.equal(await panel.innerText(), expected.details);
          await page.keyboard.press("Space");
          assert.equal(await button.getAttribute("aria-expanded"), "false");
          assert.equal(await button.evaluate(el => el === document.activeElement), true);
          assert.equal(await panel.isVisible(), false);
          await button.click();
          assert.equal(await panel.isVisible(), true);
          await page.emulateMedia({ reducedMotion: "reduce" });
          assert.equal(await indicator.evaluate(el => getComputedStyle(el).animationName), "none");
          assert.deepEqual(errors, []);
        } finally {
          await page.close();
        }
      });
    }
  }
});
