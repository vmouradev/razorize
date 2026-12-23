import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

const catalog = import.meta.dirname;
const fixture = join(catalog, "angular");
const styles = ["theme.css", "proofs/option.css"];

async function renderAngular(page) {
  const bundle = await build({
    entryPoints: [join(fixture, "reference.ts")], bundle: true, write: false, platform: "browser",
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } }
  });
  const css = await Promise.all(styles.map(name => readFile(join(catalog, name), "utf8")));
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="pt-BR"><head><base href="/"></head><body><main style="width:min(26rem,90vw)"></main></body></html>' }));
  await page.goto("http://angular.test/");
  await page.addStyleTag({ content: css.join("\n") });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator("body[data-ready]").waitFor();
}

async function renderBlazor(page, t) {
  const folder = await mkdtemp(join(tmpdir(), "angular-probe-"));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  const source = join(folder, "source");
  const output = join(folder, "converted");
  await cp(join(fixture, "controls"), source, { recursive: true });
  await Promise.all(styles.map(name => cp(join(catalog, name), join(source, name.split("/").at(-1)))));
  await writeFile(join(source, "package.json"), '{"name":"angular-controls","main":"index.ts","license":"MIT"}');
  const entry = join(source, "index.ts");
  await writeFile(entry, 'import "./theme.css"; import "./option.css";\n' + await readFile(entry, "utf8"));
  const cli = resolve(catalog, "../../src/Transpiler.Tsx/cli.js");
  const result = JSON.parse(execFileSync(process.execPath, [cli, "convert", source, "--out", output, "--name", "Lib"],
    { encoding: "utf8", timeout: 90000, maxBuffer: 1 << 25 }));
  assert.deepEqual(result.totals, { exports: 6, complete: 6, blocked: 0 });
  assert.deepEqual(result.diagnostics, []);
  const gallery = join(output, "samples/Gallery");
  await writeFile(join(gallery, "Showcase.razor"), `@using Microsoft.AspNetCore.Components.Web
<main style="width:min(26rem,90vw)">
    <Lib.Components.BuildCard OnPanelToggle="Panel" />
    <Lib.Components.Frame><strong>Entrega de hoje</strong></Lib.Components.Frame>
    <Lib.Components.Option Label="Avisar" Selected="@accepted" Variant="@(accepted ? "strong" : "plain")" SelectedChanged="Option" />
    <Lib.Components.Option Label="Bloqueada" Disabled="true" Selected="true" SelectedChanged="Disabled" />
    <button id="accept" @onclick="() => accepted = !accepted">Alterar pelo pai</button>
    <output id="log">@log</output>
</main>
@code {
    private bool accepted;
    private string log = "";
    private void Panel(bool value) => log += "panel" + Convert.ToInt32(value);
    private void Option(bool value) => log += "option" + Convert.ToInt32(value);
    private void Disabled(bool value) => log += "disabled" + Convert.ToInt32(value);
}`);
  execFileSync("dotnet", ["build", "-c", "Release", "--nologo", "-v", "quiet"], { cwd: gallery, timeout: 90000, stdio: "inherit" });
  const host = spawn("dotnet", ["bin/Release/net11.0/Lib.Gallery.dll", "--urls", "http://127.0.0.1:0"],
    { cwd: gallery, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const closed = new Promise(done => host.once("close", done));
  try {
    const address = await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error("Angular probe gallery startup timed out")), 20000);
      host.once("error", fail);
      closed.then(code => {
        clearTimeout(timer);
        fail(new Error("Gallery exited before startup: " + code));
      });
      createInterface({ input: host.stdout }).on("line", line => {
        const url = line.match(/Now listening on: (\S+)/)?.[1];
        if (url) {
          clearTimeout(timer);
          done(url);
        }
      });
    });
    await page.goto(address, { waitUntil: "networkidle" });
    await page.evaluate(() => { document.documentElement.lang = "pt-BR"; });
    return async () => {
      host.kill();
      await closed;
    };
  } catch (error) {
    host.kill();
    await closed;
    throw error;
  }
}

async function exercise(page) {
  const history = [];
  const primary = page.locator("ui-option button").first();
  const disabled = page.locator("ui-option button").last();
  const action = page.locator("article button");
  const details = page.locator("ui-disclosure div");
  assert.equal(await page.locator("ui-frame section strong").textContent(), "Entrega de hoje");
  assert.equal(await disabled.isDisabled(), true);

  async function capture(log, open, selected) {
    await page.waitForFunction(value => document.getElementById("log")?.textContent === value, log);
    await page.waitForFunction(value => document.querySelector("ui-option button")?.getAttribute("aria-pressed") === String(value), selected);
    assert.equal(await action.getAttribute("aria-expanded"), String(open));
    assert.equal(await details.isVisible(), open);
    assert.equal(await disabled.getAttribute("aria-pressed"), "true");
    assert.equal(await primary.evaluate(node => node.classList.contains("strong")), selected);
    history.push(await page.locator("main").ariaSnapshot());
    history.push(await page.evaluate(() => ({
      focus: Array.from(document.querySelectorAll("button")).indexOf(document.activeElement),
      events: document.getElementById("log").textContent
    })));
  }

  async function design(target) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await (target ? target.hover() : page.mouse.move(0, 0));
      if (target) await page.waitForFunction(node => node.matches(":hover"), await target.elementHandle());
      for (const theme of ["light", "dark"]) {
        history.push(await page.evaluate(theme => {
          document.documentElement.dataset.theme = theme;
          return Array.from(document.querySelectorAll("article, article button, .option, [role=status], ui-frame section"), el => {
            const style = getComputedStyle(el);
            return [el.localName, style.color, style.backgroundColor, style.padding, style.fontSize, style.borderRadius,
              style.outline, style.opacity, style.letterSpacing, style.boxShadow, style.width, style.height];
          });
        }, theme));
      }
    }
  }

  await capture("", false, false);
  await page.keyboard.press("Tab");
  assert.equal(await action.evaluate(node => document.activeElement === node), true);
  await design();
  await page.keyboard.press("Enter");
  await capture("panel1", true, false);
  await page.keyboard.press("Space");
  await capture("panel1panel0", false, false);
  await primary.click();
  await capture("panel1panel0option1", false, false);
  const box = await disabled.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator("#accept").click();
  await capture("panel1panel0option1", false, true);
  await design(primary);
  await primary.press("Space");
  await capture("panel1panel0option1option0", false, true);
  return history;
}

test("Angular and Blazor agree on projected content, state, outputs, focus and styles", async t => {
  const browser = await chromium.launch();
  let stop;
  try {
    const errors = [];
    const [reference, blazor] = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of [reference, blazor]) {
      page.setDefaultTimeout(10000);
      page.on("pageerror", error => errors.push(error.message));
    }
    await renderAngular(reference);
    const expected = await exercise(reference);
    stop = await renderBlazor(blazor, t);
    assert.deepEqual(await exercise(blazor), expected);
    assert.deepEqual(errors, []);
  } finally {
    await stop?.();
    await browser.close();
  }
});
