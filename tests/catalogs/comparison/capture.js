import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";

const font = await readFile(new URL(import.meta.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2")));
const styles = `
  @font-face {
    font-family: Reference;
    src: url("/font.woff2") format("woff2");
    font-weight: 100 900;
  }
  body { font-family: Reference, sans-serif; }
`;

function crop(screen, [left, top, right, bottom]) {
  const image = PNG.sync.read(screen);
  const x = Math.max(0, Math.floor(left) - 48);
  const y = Math.max(0, Math.floor(top) - 48);
  const width = Math.min(image.width, Math.ceil(right) + 48) - x;
  const height = Math.min(image.height, Math.ceil(bottom) + 48) - y;
  const result = new PNG({ width, height });
  PNG.bitblt(image, result, x, y, width, height, 0, 0);
  return PNG.sync.write(result, { deflateLevel: 1 });
}

async function captureMotion(page) {
  return page.evaluate(() => {
    const indicator = document.querySelector('[role="status"] span');
    const animations = indicator.getAnimations();
    const period = animations[0]?.effect.getTiming().duration ?? null;
    const frames = [];
    for (let i = 0; i <= 96; i++) {
      const time = i * 1600 / 96;
      for (const animation of animations) animation.currentTime = time;
      const style = getComputedStyle(indicator);
      const matrix = new DOMMatrix(style.transform);
      const rect = indicator.getBoundingClientRect();
      frames.push({ time, opacity: Number(style.opacity),
        position: [rect.left, rect.top, rect.right, rect.bottom],
        matrix: [matrix.a, matrix.b, matrix.c, matrix.d] });
    }
    return { period, frames };
  });
}

async function snapshot(page, dir, name, time) {
  const metadata = await page.evaluate(time => {
    for (const animation of document.getAnimations()) animation.currentTime = time;
    const boxes = ["article", "h1", "button", "#steps", '[role="status"]', '[role="status"] span']
      .flatMap(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return [rect.left, rect.top, rect.right, rect.bottom];
      });
    const active = document.activeElement;
    return { boxes, focus: active.id || active.tagName, events: window.observedEvents };
  }, time);
  const aria = await page.locator("article").ariaSnapshot();
  const screen = await page.screenshot({ fullPage: true, path: join(dir, name + "-screen.png") });
  const region = crop(screen, metadata.boxes);
  await writeFile(join(dir, name + "-region.png"), region);
  return { name, time, ...metadata, aria, screen, region };
}

export async function capture(browser, files, scenario, dir, mutation) {
  await mkdir(dir, { recursive: true });
  const { width, theme, motion } = scenario;
  const touch = width === 390;
  const context = await browser.newContext({
    viewport: { width, height: 844 }, deviceScaleFactor: 1, hasTouch: touch,
    reducedMotion: motion, locale: "pt-BR", timezoneId: "UTC",
    serviceWorkers: "block", offline: true, recordVideo: { dir }
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.setDefaultNavigationTimeout(30000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    const resources = { ...files, "font.woff2": font };
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      const file = url.pathname.slice(1);
      if (url.origin !== "https://catalog.test" || !Object.hasOwn(resources, file)) {
        errors.push(url.href);
        return route.abort();
      }
      const contentType = { "index.html": "text/html; charset=utf-8", "app.js": "text/javascript",
        "theme.css": "text/css", "font.woff2": "font/woff2" }[file];
      return route.fulfill({ body: resources[file], contentType });
    });
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
    await page.goto("https://catalog.test/index.html?theme=" + theme);
    const button = page.getByRole("button");
    await button.waitFor();
    await page.addStyleTag({ content: styles });
    if (mutation === "color") await page.addStyleTag({ content: "article { background: #e05040; }" });
    if (mutation === "missing") await page.addStyleTag({ content: '[role="status"] span { animation: none; }' });
    await page.evaluate(async duplicate => {
      await document.fonts.load("600 16px Reference");
      await document.fonts.ready;
      if (!document.fonts.check("600 16px Reference")) throw new Error("Reference font unavailable");
      window.observedEvents = [];
      const record = event => window.observedEvents.push({ name: event.type, open: event.detail });
      document.addEventListener("panel-toggle", record);
      if (duplicate) document.addEventListener("panel-toggle", event => record(event));
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
    }, mutation === "duplicate");

    const series = await captureMotion(page);
    const states = [];
    let time = 0;
    async function step(name, at, act) {
      await page.clock.runFor(at - time);
      time = at;
      if (act) await act();
      states.push(await snapshot(page, dir, name, time));
    }
    await step("initial", 0);
    await step("focus", 100, () => page.keyboard.press("Tab"));
    await step("open", 200, () => page.keyboard.press("Enter"));
    await step("closed", 400, () => page.keyboard.press("Space"));
    await step("pointer", 800, async () => {
      const box = await button.boundingBox();
      const device = touch ? page.touchscreen : page.mouse;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      if (touch) await device.tap(x, y);
      else await device.click(x, y);
      await button.and(page.locator(":not(:active)")).waitFor();
    });
    await page.evaluate(() => document.querySelector("article").remove());
    await page.clock.runFor(100);
    if (await page.evaluate(() => document.getAnimations().length)) errors.push("Animation after removal");
    if (errors.length) throw new Error(errors.join("\n"));
    const trace = states.map(({ screen, region, ...metadata }) => metadata);
    await writeFile(join(dir, "trace.json"), JSON.stringify({ states: trace, motion: series }, null, 2));
    return { states, motion: series };
  } finally {
    await context.close();
  }
}
