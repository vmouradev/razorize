import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { command, convertProof } from "./run.js";

export function frameStats(times) {
  const intervals = times.slice(1).map((time, index) => time - times[index]);
  if (!intervals.length || intervals.some(ms => !Number.isFinite(ms) || ms <= 0)) throw new Error("Invalid frame samples");
  intervals.sort((a, b) => a - b);
  const median = intervals[Math.floor(intervals.length / 2)];
  const estimatedMissed = intervals.reduce((sum, ms) => sum + Math.max(0, Math.round(ms / median) - 1), 0);
  return { intervals: intervals.length, medianMs: +median.toFixed(2), maxMs: +intervals.at(-1).toFixed(2), estimatedMissed };
}

async function sample(browser, address, id) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    const rendered = new Promise(resolve => page.on("websocket", socket => {
      if (new URL(socket.url()).pathname !== "/_blazor") return;
      socket.on("framesent", ({ payload }) => {
        if (payload.includes("OnRenderCompleted")) resolve();
      });
    }));
    await page.goto(address);
    const button = page.locator("#" + id + " button[aria-expanded]");
    await button.waitFor();
    let timer;
    try {
      await Promise.race([rendered, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("No interactive render acknowledgement")), 15000);
      })]);
    } finally {
      clearTimeout(timer);
    }
    await button.click();
    await page.locator("#" + id + ' button[aria-expanded="true"]').waitFor({ timeout: 10000 });
    const startupMs = await page.evaluate(() => Math.round(performance.now()));
    const times = await page.evaluate(async selector => {
      const samples = [];
      const button = document.querySelector(selector);
      for (let i = 0; i <= 120; i++) {
        samples.push(await new Promise(resolve => requestAnimationFrame(resolve)));
        if (i % 30 === 0 && i < 120) button.click();
      }
      return samples;
    }, "#" + id + " button[aria-expanded]");
    return { startupMs, ...frameStats(times) };
  } finally {
    await page.close();
  }
}

async function measure(technology, root, browser) {
  const { library, output, conversion } = await convertProof(technology, root, true);
  if (conversion.status || !conversion.isPromoted) throw new Error(JSON.stringify(conversion.diagnostics));
  const inspection = await command("inspect", library);
  const expectedImports = new Set(["react", "motion/react", "vue", "motion-v"]);
  const diagnostics = inspection.diagnostics ?? [];
  if (!inspection.modules?.length || diagnostics.some(item =>
    item.code !== "missing-import" || !expectedImports.has(item.detail))) {
    throw new Error(JSON.stringify(diagnostics));
  }
  const cwd = join(output, "samples/Gallery");
  execFileSync("dotnet", ["build", "-c", "Release", "--nologo"], { cwd, timeout: 120000, windowsHide: true });
  const dll = "bin/Release/net11.0/Catalog.dll";
  const dllBytes = (await stat(join(output, "src/Catalog", dll))).size;
  const lock = JSON.parse(await readFile(join(output, "source.lock.json"), "utf8"));
  const sizes = await Promise.all(lock.files.filter(f => f.path.startsWith("src/Catalog/wwwroot/"))
    .map(async f => (await stat(join(output, f.path))).size));
  const child = spawn("dotnet", ["bin/Release/net11.0/Catalog.Gallery.dll", "--urls", "http://127.0.0.1:0"],
    { cwd, stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const closed = new Promise(resolve => child.once("close", resolve));
  try {
    const address = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Gallery startup timed out")), 30000);
      child.once("error", reject);
      closed.then(() => { clearTimeout(timer); reject(new Error("Gallery stopped")); });
      createInterface({ input: child.stdout }).on("line", line => {
        const match = line.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await sample(browser, address, technology === "html" ? "Card" : "BuildCard"));
    return { technology, revision: lock.source.revision, inspectStatus: inspection.status,
      unresolvedImports: [...new Set(diagnostics.map(item => item.detail))], exports: conversion.totals.complete, dllBytes,
      assetBytes: sizes.reduce((a, b) => a + b, 0), runs };
  } finally {
    child.kill();
    await closed;
  }
}

if (import.meta.main) {
  const browser = await chromium.launch();
  const root = await mkdtemp(join(tmpdir(), "catalog-performance-"));
  try {
    const results = [];
    for (const technology of ["html", "react", "vue", "svelte"]) {
      results.push(await measure(technology, join(root, technology), browser));
    }
    console.log(JSON.stringify({ node: process.versions.node, chromium: browser.version(), results }, null, 2));
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}
