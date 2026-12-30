import assert from "node:assert/strict";
import test from "node:test";
import { openApp } from "./script-app.js";

const source = `
import { useEffect, useId, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

const items = Array.from({ length: 20 }, (_, i) => "Item " + (i + 1));

function Combo({ id, searchable = false, mountDelay = 0 }) {
  const ssrId = useId();
  const [open, setOpen] = useState(false);
  const [listId, setListId] = useState("mantine-" + ssrId);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [pills, setPills] = useState([]);
  const [value, setValue] = useState("");
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const start = performance.now();
    while (performance.now() - start < mountDelay) { /* simulate mount work */ }
    setListId("mantine-client-" + id);
    setMounted(true);
    document.body.setAttribute("data-ready-" + id, "yes");
  }, [id, mountDelay]);

  const toggle = () => setOpen(current => {
    if (current) setSelectedIndex(-1);
    return !current;
  });

  const handleKeyDown = event => {
    if (event.defaultPrevented) return;
    if (event.key === " " && !searchable) {
      event.preventDefault();
      toggle();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setSelectedIndex(0);
      } else {
        setSelectedIndex(index => (index + 1) % items.length);
      }
      return;
    }
    if (event.key === "Enter" && open && selectedIndex >= 0) {
      event.preventDefault();
      const chosen = items[selectedIndex];
      setPills(current => current.includes(chosen) ? current : [...current, chosen]);
      return;
    }
    if (event.key === "Backspace" && value.length === 0 && pills.length > 0) {
      setPills(current => current.slice(0, -1));
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setSelectedIndex(-1);
    }
  };

  return jsxs("section", { "data-mounted": mounted ? "yes" : "no", children: [
    jsx("div", {
      className: "combo-root",
      "data-expanded": open || undefined,
      children: jsx("input", {
        ref: inputRef,
        id,
        role: "combobox",
        "aria-haspopup": "listbox",
        "aria-expanded": !!(listId && open),
        "aria-controls": open && listId ? listId : undefined,
        "data-expanded": open || undefined,
        readOnly: !searchable,
        value,
        onKeyDown: handleKeyDown,
        onChange: event => {
          if (!searchable) return;
          setValue(event.target.value);
          setOpen(true);
        }
      })
    }),
    jsx("div", { className: "pills-count", "data-for": id, children: String(pills.length) }),
    jsx("div", {
      id: listId,
      role: "listbox",
      "data-for": id,
      style: { display: open ? "block" : "none", maxHeight: "150px", overflow: "auto" },
      children: items.map((item, index) => jsx("div", {
        role: "option",
        "data-combobox-selected": open && index === selectedIndex ? "true" : undefined,
        children: item
      }, item))
    })
  ] });
}

export function App() {
  return jsxs("main", { style: { padding: "900px 20px 2500px" }, children: [
    jsx(Combo, { id: "plain", searchable: false, mountDelay: 120 }),
    jsx(Combo, { id: "search", searchable: true, mountDelay: 0 })
  ] });
}
`;

const readState = (page, id) => page.evaluate(name => {
  const input = document.getElementById(name);
  const list = document.querySelector(`[role="listbox"][data-for="${name}"]`);
  const pills = Number(document.querySelector(`.pills-count[data-for="${name}"]`)?.textContent ?? "0");
  return {
    scrollY: Math.round(scrollY),
    expanded: input.getAttribute("aria-expanded"),
    dataExpanded: input.dataset.expanded ?? null,
    dropdownVisible: Boolean(list && getComputedStyle(list).display !== "none"),
    selected: list?.querySelector("[data-combobox-selected]")?.textContent ?? "-",
    pills,
    value: input.value,
    active: document.activeElement?.id ?? ""
  };
}, id);

async function waitForStableState(page, id, target, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await readState(page, id);
    if (
      current.expanded === target.expanded &&
      current.dataExpanded === target.dataExpanded &&
      current.dropdownVisible === target.dropdownVisible &&
      current.selected === target.selected &&
      current.pills === target.pills &&
      current.value === target.value &&
      current.active === target.active
    ) {
      return current;
    }
    await page.waitForTimeout(40);
  }
  return readState(page, id);
}

test("early Space before mount effects finish is queued rather than lost and reaches React state", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "space-early", source);

  async function runEarly(url, target) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon/.test(message.text()) && errors.push(message.text()));
    try {
      await page.goto(url);
      await page.waitForSelector("#plain", { timeout: 30000 });
      await page.evaluate(() => {
        document.getElementById("plain").focus({ preventScroll: true });
        scrollTo(0, 600);
      });
      await page.keyboard.press("Space");
      await page.waitForSelector('body[data-ready-plain="yes"]', { timeout: 15000 });
      const afterFirst = target
        ? await waitForStableState(page, "plain", target.afterFirst)
        : await waitForStableState(page, "plain", {
          expanded: "true", dataExpanded: "true", dropdownVisible: true, selected: "-", pills: 0, value: "", active: "plain"
        });
      await page.keyboard.press("Space");
      const afterSecond = target
        ? await waitForStableState(page, "plain", target.afterSecond)
        : await waitForStableState(page, "plain", {
          expanded: "false", dataExpanded: null, dropdownVisible: false, selected: "-", pills: 0, value: "", active: "plain"
        });
      return { afterFirst, afterSecond, errors };
    } finally {
      await page.close();
    }
  }

  const expected = await runEarly(react);
  assert.deepEqual(expected.errors, []);
  assert.equal(expected.afterFirst.expanded, "true");
  assert.equal(expected.afterFirst.scrollY, 600);
  assert.equal(expected.afterSecond.expanded, "false");
  assert.equal(expected.afterSecond.scrollY, 600);

  const actual = await runEarly(address, expected);
  assert.deepEqual(actual.errors, [], output().slice(-1000));
  assert.deepEqual(
    { ...actual.afterFirst, scrollY: expected.afterFirst.scrollY },
    expected.afterFirst,
    `early Space#1 diverged: ${JSON.stringify(actual.afterFirst)}`
  );
  assert.equal(actual.afterFirst.scrollY, 600, `early Space#1 scrolled page to ${actual.afterFirst.scrollY}`);
  assert.deepEqual(actual.afterSecond, expected.afterSecond, `Space#2 after early Space#1 diverged`);
});

test("settled Space sequence on read-only and searchable combobox matches React", { timeout: 180000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "space-settled", source);
  const steps = {
    plain: ["Space", "Space", "ArrowDown", "Enter", "Escape", "Space", "Backspace", "Escape"],
    search: ["ArrowDown", "Space", "Backspace", "Escape"]
  };

  async function runSettled(url, expectedStates) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => message.type() === "error" && !/favicon/.test(message.text()) && errors.push(message.text()));
    const recorded = [];
    try {
      await page.goto(url);
      await page.waitForSelector('body[data-ready-plain="yes"][data-ready-search="yes"]', { timeout: 30000 });
      await page.waitForFunction(() => {
        const plainList = document.querySelector('[role="listbox"][data-for="plain"]');
        const searchList = document.querySelector('[role="listbox"][data-for="search"]');
        return plainList?.id === "mantine-client-plain" && searchList?.id === "mantine-client-search";
      }, null, { timeout: 15000 });
      for (const id of Object.keys(steps)) {
        await page.evaluate(name => {
          document.getElementById(name).focus({ preventScroll: true });
          scrollTo(0, 600);
        }, id);
        let index = 0;
        for (const key of steps[id]) {
          index++;
          const label = `${id}#${index}:${key}`;
          await page.keyboard.press(key);
          const wanted = expectedStates?.[recorded.length]?.[1];
          const current = wanted
            ? await waitForStableState(page, id, wanted)
            : (await page.waitForTimeout(100), await readState(page, id));
          recorded.push([label, current]);
        }
      }
      return { recorded, errors };
    } finally {
      await page.close();
    }
  }

  const expected = await runSettled(react);
  assert.deepEqual(expected.errors, []);
  const actual = await runSettled(address, expected.recorded);
  assert.deepEqual(actual.errors, [], output().slice(-1000));
  assert.deepEqual(actual.recorded, expected.recorded, output().slice(-1000));
});
