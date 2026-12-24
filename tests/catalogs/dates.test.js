import assert from "node:assert/strict";
import test from "node:test";
import { openApp } from "./script-app.js";

const source = `import { useState } from "react"; import { jsx, jsxs } from "react/jsx-runtime";
const moments = [[2026, 4, 10], [2026, 2, 8, 2, 30], [2026, 10, 1, 1, 30], [2026, 2, 29, 1, 30], [2018, 10, 4], [2018, 1, 17, 23, 30], [2026, 3, 5, 1, 45], [1950, 6, 1], [2150, 6, 1], [2151, 0, 1], [9999, 11, 31], [1890, 0, 1]];
const describe = date => [date.getTime(), date.getHours(), date.getDay(), date.getTimezoneOffset(), String(date), date.toLocaleDateString("pt-BR", { weekday: "long", month: "short", day: "numeric", year: "numeric" }), date.toLocaleTimeString("en-US")];
const formats = date => [new Intl.DateTimeFormat("de-DE", { dateStyle: "full", timeZone: "Asia/Tokyo" }).format(date), new Intl.DateTimeFormat("en-US", { month: "long" }).formatToParts(date).map(part => part.type + part.value), new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(1234.5), (1234567.891).toLocaleString("en-US"), new Intl.PluralRules("en-US", { type: "ordinal" }).select(2), new Intl.Collator("sv").compare("z", "ö"), Intl.DateTimeFormat().resolvedOptions().timeZone, new Date("May 10, 2026 10:00").getTime(), new Date("2026/05/10").getTime(), String(new Date("nada"))];
export function App() {
  const [month, move] = useState(new Date(2026, 0, 31));
  const start = new Date(month.getFullYear(), month.getMonth(), 1);
  const days = Array.from({ length: 42 }, (_, index) => { const day = new Date(start); day.setDate(index - start.getDay() + 1); return day; });
  return jsxs("main", { children: [jsx("button", { onClick: () => move(old => { const next = new Date(old); next.setMonth(old.getMonth() + 1, 1); return next; }), children: month.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }) }),
    jsx("ol", { children: days.map((day, index) => jsx("li", { "aria-label": day.toLocaleDateString("pt-BR", { dateStyle: "full" }), children: day.getDate() }, index)) }),
    jsx("pre", { children: JSON.stringify([moments.map(item => describe(new Date(...item))), formats(new Date(2026, 4, 10))], null, 1) })] });
}`;

test("matches the browser dates in every time zone", async t => {
  const { react, address, browser } = await openApp(t, "dates", source);
  const read = async (url, timezoneId) => {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    await page.goto(url);
    const seen = [];
    for (let step = 0; step < 3; step++) {
      const name = ["janeiro", "fevereiro", "março"][step];
      await page.locator("button", { hasText: name }).waitFor();
      seen.push(await page.locator("ol").evaluate(list => list.innerHTML.replace(/ _bl_[^=]*=""/g, "").replaceAll("<!--!-->", "")), await page.locator("pre").textContent());
      await page.locator("button").click();
    }
    await context.close();
    return seen;
  };
  await Promise.all(["America/New_York", "America/Sao_Paulo", "Europe/London", "Australia/Lord_Howe", "Asia/Kolkata", "Pacific/Apia"].map(async zone => assert.deepEqual(await read(address, zone), await read(react, zone), zone)));
});
