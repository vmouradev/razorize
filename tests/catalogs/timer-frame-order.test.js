import assert from "node:assert/strict";
import test from "node:test";
import { openApp } from "./script-app.js";

const source = `
import { useEffect } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  useEffect(() => { document.body.setAttribute("data-ready", "yes"); }, []);
  const draw = timestamp => {
    document.body.setAttribute("data-stamp", String(timestamp));
    document.body.setAttribute("data-now", String(performance.now()));
    document.body.setAttribute("data-frame", String(Number(document.body.getAttribute("data-frame") ?? 0) + 1));
  };
  const plan = reverse => {
    document.body.setAttribute("data-registered", String(performance.now()));
    if (reverse) requestAnimationFrame(draw);
    setTimeout(() => document.body.setAttribute("data-timer", "done"), 0);
    if (!reverse) requestAnimationFrame(draw);
  };
  const cancel = immediate => { const id = requestAnimationFrame(draw); const stop = () => { cancelAnimationFrame(id); document.body.setAttribute("data-canceled", "yes"); }; if (immediate) stop(); else setTimeout(stop, 0); };
  return jsxs("main", { children: [
    jsx("button", { id: "start", onClick: () => setTimeout(() => plan(false), 0), children: "timer" }),
    jsx("button", { id: "direct", onClick: () => plan(false), children: "direct" }),
    jsx("button", { id: "reverse", onClick: () => setTimeout(() => plan(true), 0), children: "reverse" }),
    jsx("button", { id: "cancel", onClick: () => cancel(false), children: "cancel" }),
    jsx("button", { id: "cancel-now", onClick: () => cancel(true), children: "cancel now" })
  ] });
}
`;

test("a timer does not wait for an independent frame scheduled after it", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "timer-before-frame", source);
  async function run(url, button) {
    const page = await browser.newPage();
    try {
      await page.goto(url);
      await page.waitForSelector('body[data-ready="yes"]');
      await page.evaluate(button => {
        const native = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
        const held = new Map();
        let serial = 0, canceled = 0;
        window.requestAnimationFrame = callback => { const id = --serial; held.set(id, callback); return id; };
        window.cancelAnimationFrame = id => { if (held.delete(id)) canceled++; else cancel(id); };
        window.frameCount = () => held.size;
        window.frameStats = () => ({ pending: held.size, canceled, requested: -serial });
        window.releaseFrames = () => { window.requestAnimationFrame = native; window.cancelAnimationFrame = cancel; for (const callback of held.values()) native(callback); held.clear(); };
        document.getElementById(button).click();
      }, button);
      await page.waitForFunction(isCancel => window.frameStats().requested > 0 || isCancel && document.body.getAttribute("data-canceled") === "yes", button.startsWith("cancel"), { polling: 20 });
      if (button.startsWith("cancel")) {
        await page.waitForFunction(() => document.body.getAttribute("data-canceled") === "yes", null, { polling: 20 });
        await page.waitForFunction(() => window.frameStats().pending === 0, null, { polling: 20, timeout: 10000 });
        assert.equal(await page.getAttribute("body", "data-frame"), null);
        assert.equal((await page.evaluate(() => window.frameStats())).pending, 0, "canceling a frame releases its pending browser request");
        await page.evaluate(() => window.releaseFrames());
        await page.waitForTimeout(100);
        assert.equal(await page.getAttribute("body", "data-frame"), null, "a canceled frame never fires after release");
        return ["canceled", null];
      }
      await page.waitForFunction(() => document.body.getAttribute("data-timer") === "done", null, { polling: 20, timeout: 10000 });
      const beforeFrame = await page.evaluate(() => [document.body.getAttribute("data-timer"), document.body.getAttribute("data-frame")]);
      if (url === address) await page.waitForFunction(() => window.frameStats().canceled >= 1, null, { polling: 20, timeout: 10000 });
      else await page.waitForTimeout(1100);
      assert.equal(await page.getAttribute("body", "data-frame"), null, "a frame timeout cannot execute the animation callback");
      const stats = await page.evaluate(() => window.frameStats());
      if (url === address) assert.ok(stats.canceled >= 1, "the bridge cancels expired browser frame requests");
      await page.evaluate(() => window.releaseFrames());
      await page.waitForFunction(() => document.body.getAttribute("data-frame") === "1");
      await page.waitForTimeout(100);
      assert.equal(await page.getAttribute("body", "data-frame"), "1", "the released frame fires only once");
      const clock = await page.evaluate(() => Object.fromEntries(["stamp", "now", "registered"].map(name => [name, Number(document.body.getAttribute("data-" + name))])));
      assert.ok(Number.isFinite(clock.stamp) && clock.stamp >= clock.registered + 1000, JSON.stringify(clock));
      assert.ok(clock.stamp <= clock.now + 1, "the callback timestamp uses the browser performance time origin");
      return beforeFrame;
    } catch (error) {
      t.diagnostic(JSON.stringify({ reference: url === react, state: await page.evaluate(() => ({ timer: document.body.getAttribute("data-timer"), frame: document.body.getAttribute("data-frame"), held: window.frameCount?.() })) }));
      throw error;
    } finally {
      await page.evaluate(() => window.releaseFrames?.()).catch(() => {});
      await page.close();
    }
  }
  for (const button of ["start", "direct", "reverse"]) {
    assert.deepEqual(await run(react, button), ["done", null]);
    assert.deepEqual(await run(address, button), ["done", null], output().slice(-1500));
  }
  for (const button of ["cancel", "cancel-now"]) {
    assert.deepEqual(await run(react, button), ["canceled", null]);
    assert.deepEqual(await run(address, button), ["canceled", null]);
  }
});

test("timers fire by delay and then by the order in which they were requested", { timeout: 180000 }, async t => {
  const { react, address, browser } = await openApp(t, "timer-order", `import { jsx, jsxs } from "react/jsx-runtime";
const sets = { zero: [0, 0, 0, 0, 0], ten: [10, 10, 10, 10, 10], fifty: [50, 50, 50, 50, 50], mixed: [60, 40, 20, 5, 0] };
export function App() {
  const run = name => sets[name].forEach((wait, index) => setTimeout(() => document.body.setAttribute("data-log", document.body.getAttribute("data-log") + index), wait));
  return jsxs("main", { children: Object.keys(sets).map(name => jsx("button", { id: name, onClick: () => run(name), children: name }, name)) });
}`);
  for (const url of [react, address]) {
    const page = await browser.newPage();
    await page.goto(url);
    await page.waitForSelector("#mixed");
    await page.waitForTimeout(1000);
    for (const [name, expected] of [["zero", "01234"], ["ten", "01234"], ["fifty", "01234"], ["mixed", "43210"]]) for (let round = 0; round < 5; round++) {
      await page.evaluate(() => document.body.setAttribute("data-log", ""));
      await page.click("#" + name);
      await page.waitForFunction(() => document.body.getAttribute("data-log").length === 5, null, { timeout: 10000 });
      assert.equal(await page.getAttribute("body", "data-log"), expected, `${name}, ${url === react ? "react" : "runtime"}`);
    }
    await page.close();
  }
});
