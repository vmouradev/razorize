import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { chromium, firefox, webkit } from "playwright";

const bridge = readFileSync(new URL("../../src/Transpiler.Runtime/wwwroot/script-bridge.js", import.meta.url));
for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
  test(name + " discards canceled input snapshots without changing native cancellation", { timeout: 90000 }, async t => {
    const server = createServer((request, response) => {
      response.setHeader("content-type", request.url === "/bridge.js" ? "text/javascript" : "text/html");
      response.end(request.url === "/bridge.js" ? bridge : "<!doctype html><body></body>");
    });
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    t.after(() => new Promise(done => server.close(done)));
    const browser = await engine.launch(name === "chromium" && process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.evaluate(async () => {
      const maps = new Set();
      window.retained = new Set();
      const originalSet = Map.prototype.set;
      Map.prototype.set = function (key, value) {
        if (key instanceof HTMLInputElement) {
          maps.add(this);
          if (JSON.stringify(value)?.includes("sample")) retained.add(key.id);
        }
        return originalSet.call(this, key, value);
      };
      window.kept = field => [...maps].some(map => JSON.stringify(map.get(field))?.includes("sample"));
      window.inputCounts = {};
      const { connect } = await import("/bridge.js");
      const bridge = connect({ invokeMethodAsync: async () => {} }, []);
      window.fields = {};
      for (const [id, type] of [["direct", "text"], ["stopped", "text"], ["removed", "text"], ["prototype", "text"], ["returnValue", "text"], ["receiver", "text"], ["sealed", "text"], ["newer", "text"], ["secret", "password"], ["outside", "text"]]) {
        const field = document.createElement("input");
        Object.assign(field, { id, type, value: "sample" });
        document.body.append(field);
        fields[id] = field;
        if (id !== "outside") {
          field.setAttribute("_bl_" + id, "");
          bridge.run([{ kind: "manage", id: "b" + id, name: "", args: [] }], 1, true);
        }
        field.addEventListener("input", () => { inputCounts[id] = (inputCounts[id] ?? 0) + 1; });
      }
      const originalPreventDefault = Event.prototype.preventDefault;
      for (const id of ["direct", "stopped", "removed", "secret", "outside"]) {
        fields[id].addEventListener("beforeinput", event => {
          if (id === "stopped") event.stopImmediatePropagation();
          event.preventDefault();
          if (id === "removed") fields[id].remove();
          fields[id].dataset.keptDuringCancellation = String(kept(fields[id]));
        });
      }
      window.cancel = (id, sealed = false) => {
        const event = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "y" });
        if (sealed) Object.preventExtensions(event);
        fields[id].addEventListener("beforeinput", event => {
          if (id === "returnValue") event.returnValue = false;
          else originalPreventDefault.call(event);
        }, { once: true });
        const result = fields[id].dispatchEvent(event);
        return { result, prevented: event.defaultPrevented, kept: kept(fields[id]) };
      };
      window.originalPreventDefault = originalPreventDefault;
    });
    for (const id of ["direct", "stopped", "removed"]) {
      if (id === "removed") {
        const result = await page.evaluate(() => {
          const event = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "y" });
          const result = fields.removed.dispatchEvent(event);
          return { result, kept: kept(fields.removed), during: fields.removed.dataset.keptDuringCancellation, value: fields.removed.value, connected: fields.removed.isConnected, ownMethod: Object.hasOwn(event, "preventDefault") };
        });
        assert.deepEqual(result, { result: false, kept: false, during: "false", value: "sample", connected: false, ownMethod: false });
      } else {
        await page.locator("#" + id).press("y");
        assert.equal(await page.locator("#" + id).inputValue(), "sample");
        assert.equal(await page.locator("#" + id).getAttribute("data-kept-during-cancellation"), "false");
      }
    }
    assert.equal(await page.evaluate(() => Event.prototype.preventDefault === originalPreventDefault), true);
    assert.deepEqual(await page.evaluate(() => inputCounts), {});
    for (const id of ["secret", "outside"]) {
      await page.locator("#" + id).press("y");
      assert.equal(await page.evaluate(id => kept(fields[id]), id), false);
    }
    for (const [id, sealed] of [["prototype", false], ["returnValue", false], ["sealed", true]]) {
      const result = await page.evaluate(([id, sealed]) => cancel(id, sealed), [id, sealed]);
      assert.deepEqual(result, { result: false, prevented: true, kept: true });
      assert.equal(await page.evaluate(async id => {
        await new Promise(done => setTimeout(done));
        return kept(fields[id]);
      }, id), false);
    }
    assert.deepEqual(await page.evaluate(() => {
      const field = fields.receiver;
      let result;
      field.addEventListener("beforeinput", event => {
        const cancel = event.preventDefault;
        let invalidReceiver = false;
        try { cancel.call({}); } catch (error) { invalidReceiver = error instanceof TypeError; }
        const keptAfterInvalidReceiver = kept(field);
        const returned = cancel.call(event);
        result = { invalidReceiver, keptAfterInvalidReceiver, returnedUndefined: returned === undefined, kept: kept(field), restored: !Object.hasOwn(event, "preventDefault") };
      }, { once: true });
      field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
      return result;
    }), { invalidReceiver: true, keptAfterInvalidReceiver: true, returnedUndefined: true, kept: false, restored: true });
    for (const mode of ["freeze", "redefine"]) {
      assert.deepEqual(await page.evaluate(mode => {
        const field = fields.receiver;
        let after;
        field.addEventListener("beforeinput", event => {
          if (mode === "freeze") Object.freeze(event);
          else Object.defineProperty(event, "preventDefault", { configurable: false, writable: false, value: event.preventDefault });
          event.preventDefault();
          after = { kept: kept(field), prevented: event.defaultPrevented, completed: true };
        }, { once: true });
        field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
        return after;
      }, mode), { kept: false, prevented: true, completed: true });
    }
    assert.deepEqual(await page.evaluate(async () => {
      const field = fields.receiver;
      let reads = 0, after;
      field.addEventListener("beforeinput", event => {
        const cancel = event.preventDefault;
        Object.defineProperty(event, "preventDefault", { configurable: true, get() { reads++; throw new Error("getter must not run"); } });
        cancel.call(event);
        after = { kept: kept(field), prevented: event.defaultPrevented };
      }, { once: true });
      field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
      await new Promise(done => setTimeout(done));
      return { ...after, reads };
    }), { kept: false, prevented: true, reads: 0 });
    const newer = await page.evaluate(() => {
      const field = fields.newer;
      const timers = [], setTimeout = window.setTimeout;
      try {
        window.setTimeout = callback => { timers.push(callback); return 0; };
        field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
        field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true }));
        timers[0]();
        const afterOld = kept(field);
        field.value = "sampley";
        field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "y" }));
        const afterInput = kept(field);
        timers[1]();
        return { afterOld, afterInput, value: field.value };
      } finally {
        window.setTimeout = setTimeout;
      }
    });
    assert.deepEqual(newer, { afterOld: true, afterInput: true, value: "sampley" });
    assert.deepEqual(await page.evaluate(() => [...retained].filter(id => id === "secret" || id === "outside")), []);
    assert.deepEqual(errors, []);
  });
}

