import assert from "node:assert/strict";
import test from "node:test";
import { openApp, isWasm } from "./script-app.js";

const source = `
import { useEffect, useRef, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
export function App() {
  const index = useRef(-1), list = useRef(null), [picked, setPicked] = useState([]), [mode, setMode] = useState("sync"), [step, setStep] = useState(0);
  useEffect(() => { document.body.setAttribute("data-ready", "yes"); }, []);
  const press = event => {
    if (event.code === "ArrowDown") {
      event.preventDefault();
      if (mode === "sync") { index.current++; setStep(value => value + 1); }
      else setTimeout(() => { index.current++; setStep(value => value + 1); }, 0);
    }
    if (event.code === "Enter") list.current.children[index.current]?.click();
  };
  const reset = value => { index.current = -1; setPicked([]); setStep(0); setMode(value); };
  const causal = () => {
    document.body.setAttribute("data-chain", "start");
    setTimeout(() => {
      document.body.setAttribute("data-chain", document.body.getAttribute("data-chain") + ",timer");
      requestAnimationFrame(() => {
        document.body.setAttribute("data-chain", document.body.getAttribute("data-chain") + ",frame");
        setTimeout(() => document.body.setAttribute("data-chain", document.body.getAttribute("data-chain") + ",end"), 0);
      });
    }, 0);
  };
  return jsxs("main", { children: [
    jsx("input", { id: "field", role: "combobox", onKeyDown: press }),
    jsx("output", { id: "picked", children: picked.join(",") }),
    jsx("output", { id: "step", children: step }),
    jsx("output", { id: "mode", children: mode }),
    jsx("div", { ref: list, children: [0, 1, 2, 3].map(value => jsx("button", { onClick: () => { index.current = -1; setPicked(values => [...values, value]); }, children: value }, value)) }),
    jsx("ul", { children: Array.from({ length: 300 }, (_, value) => jsx("li", { children: step + "." + value }, value)) }),
    jsx("button", { id: "sync", onClick: () => reset("sync"), children: "sync" }),
    jsx("button", { id: "timer", onClick: () => reset("timer"), children: "timer" }),
    jsx("button", { id: "chain", onClick: causal, children: "chain" })
  ] });
}
`;

const observer = `
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text.Json;
sealed class ScheduleObserver : IObserver<DiagnosticListener>, IObserver<KeyValuePair<string, object?>>
{
    static readonly List<IDisposable> subscriptions = [];
    int count;
    int failures;
    [ModuleInitializer]
    internal static void Start() => subscriptions.Add(DiagnosticListener.AllListeners.Subscribe(new ScheduleObserver()));
    public void OnNext(DiagnosticListener value)
    {
        if (value.Name == "Razorize.Runtime.Scheduling") subscriptions.Add(value.Subscribe(this));
    }
    public void OnNext(KeyValuePair<string, object?> value)
    {
        if (Interlocked.Increment(ref count) <= 512) Console.WriteLine("SCHEDULE " + JsonSerializer.Serialize(value.Value));
        if (value.Key == "EventStarted" && Interlocked.CompareExchange(ref failures, 1, 0) == 0) throw new InvalidOperationException("observer failure");
    }
    public void OnError(Exception error) { }
    public void OnCompleted() { }
}
`;

test("keyboard order and causal timer/frame chains match React without assuming concurrent task order", { timeout: 240000 }, async t => {
  const { react, address, browser, output } = await openApp(t, "keyboard-order", source, "App", [
    { relativePath: "ScheduleObserver.cs", content: observer }
  ]);
  const traces = [];
  async function run(url) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      const text = message.text();
      if (text.startsWith("SCHEDULE ")) traces.push(JSON.parse(text.slice(9)));
    });
    try {
      await page.goto(url);
      await page.waitForSelector('body[data-ready="yes"]');
      await page.focus("#field");
      for (const key of ["ArrowDown", "Enter", "ArrowDown", "ArrowDown", "Enter"]) await page.keyboard.press(key);
      await page.waitForFunction(() => document.getElementById("picked").textContent === "0,1");
      const sync = await page.textContent("#picked");
      await page.click("#timer");
      await page.waitForFunction(() => document.getElementById("mode").textContent === "timer");
      await page.focus("#field");
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(() => document.getElementById("step").textContent === "1");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.getElementById("picked").textContent === "0");
      const timer = await page.textContent("#picked");
      const rounds = Number(process.env.RAZORIZE_STRESS_ROUNDS ?? 0);
      for (let round = 0; round < rounds; round++) {
        await page.click("#timer");
        await page.waitForFunction(() => document.getElementById("picked").textContent === "" && document.getElementById("step").textContent === "0");
        await page.focus("#field");
        for (const key of ["ArrowDown", "Enter", "ArrowDown", "ArrowDown", "Enter"]) {
          await page.keyboard.press(key);
          await page.waitForTimeout(20);
        }
        await page.waitForFunction(() => document.getElementById("picked").textContent === "0,1", null, { timeout: 10000 }).catch(async error => {
          t.diagnostic(JSON.stringify({ round, reference: url === react, state: await page.textContent("#picked"), trace: isWasm ? traces.slice(-150) : output().split(/\r?\n/).filter(line => line.startsWith("SCHEDULE ")).slice(-150) }));
          throw error;
        });
      }
      await page.click("#chain");
      await page.waitForSelector('body[data-chain="start,timer,frame,end"]');
      const chain = await page.getAttribute("body", "data-chain");
      assert.deepEqual(errors, [], output().slice(-1500));
      return { sync, timer, chain };
    } finally {
      await page.close();
    }
  }
  const expected = await run(react);
  assert.deepEqual(expected, { sync: "0,1", timer: "0", chain: "start,timer,frame,end" });
  assert.deepEqual(await run(address), expected, output().slice(-1500));
  if (!isWasm) for (const line of output().split(/\r?\n/)) if (line.startsWith("SCHEDULE ")) traces.push(JSON.parse(line.slice(9)));
  assert.ok(traces.some(item => item.Stage === "EventStarted"), "the opt-in observer receives event scheduling");
  assert.ok(traces.some(item => item.Stage === "TimerFired"), "the observer identifies timers");
  assert.ok(traces.some(item => item.Stage === "FrameFired"), "the observer distinguishes animation frames");
  assert.ok(traces.some(item => item.ObserverFailures > 0), "observer exceptions are counted without stopping handlers");
  const fields = ["Host", "Stage", "Time", "Turn", "Event", "Origin", "Arrival", "Timer", "Due", "Waiting", "Version", "Requested", "Rendering", "ObserverFailures"].sort();
  for (const item of traces) {
    assert.deepEqual(Object.keys(item).sort(), fields);
    assert.equal(typeof item.Time, "number");
    assert.equal(typeof item.Event, "number");
    for (const [key, value] of Object.entries(item)) if (!["Host", "Stage"].includes(key)) assert.ok(value === null || typeof value === "number", key);
  }
});

test("keys that reach the server together still run the timers asked between them", { timeout: 180000 }, async t => {
  const { address, browser, output } = await openApp(t, "keys-together", source);
  for (let round = 0; round < 3; round++) {
    const page = await browser.newPage();
    const held = [];
    let isHolding = false, release = () => {};
    await page.routeWebSocket(/_blazor/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => { if (isHolding) held.push(message); else server.send(message); });
      release = () => { isHolding = false; for (const message of held.splice(0)) server.send(message); };
    });
    await page.goto(address);
    await page.waitForSelector('body[data-ready="yes"]');
    await page.click("#timer");
    await page.waitForFunction(() => document.getElementById("mode").textContent === "timer");
    await page.focus("#field");
    await page.waitForTimeout(300);
    isHolding = true;
    for (const key of ["ArrowDown", "Enter", "ArrowDown", "ArrowDown", "Enter"]) { await page.keyboard.press(key); await page.waitForTimeout(20); }
    release();
    await page.waitForFunction(() => document.getElementById("step").textContent === "3", null, { timeout: 10000 });
    await page.waitForTimeout(500);
    assert.equal(await page.textContent("#picked"), "0,1", output().slice(-1500));
    await page.close();
  }
});
