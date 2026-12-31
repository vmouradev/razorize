import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";
import { external, reasons } from "./reasons.js";
import { banner, commands, help, openSession, progressLine, runCommand, show, splitLine } from "./terminal.js";

const cli = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "cli.js"), ...args], { encoding: "utf8", input: "" });

test("help lists every command and explains one of them", () => {
  const list = cli("help");
  assert.equal(list.status, 0);
  const visible = stripVTControlCharacters(list.stdout);
  for (const name of Object.keys(commands)) assert.match(visible, new RegExp(`^ +${name} `, "m"));
  assert.equal(cli("--help").stdout, list.stdout);
  const convert = cli("help", "convert").stdout;
  for (const flag of ["--out", "--name", "--package", "--provider", "--select", "--strict", "--dry-run", "--no-js", "--watch", "--no-cache", "--strategy", "--contract"]) assert.ok(convert.includes(flag), flag);
  const unknown = cli("help", "converter");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /converter/);
});

test("the banner fits narrow terminals", () => {
  assert.ok(banner(80).split("\n").length > banner(20).split("\n").length);
  assert.ok(stripVTControlCharacters(banner(20)).split("\n").every(line => line.length <= 20));
});

test("a line keeps quoted values and Windows paths", () => {
  assert.deepEqual(splitLine(String.raw`convert "C:\Meus Projetos\ui" --out .\saida --name ''`), ["convert", String.raw`C:\Meus Projetos\ui`, "--out", String.raw`.\saida`, "--name", ""]);
  assert.deepEqual(splitLine("  "), []);
});

test("results show what was converted, why the rest was not and where it is", () => {
  const blocked = Array.from({ length: 12 }, (_, i) => ({ export: "Item" + i, conversion: "blocked", diagnostics: [{ code: "unsupported-script", reason: "WithStatement" }] }));
  const text = show(["convert", "./ui", "--out", "./saida", "--name", "MinhaUI"], { isPromoted: true, totals: { exports: 13, complete: 1, blocked: 12 }, exports: [{ export: "Button", conversion: "complete", diagnostics: [] }, ...blocked], diagnostics: [] });
  assert.match(text, /1 de 13/);
  assert.match(text, /Item0.*WithStatement/);
  assert.match(text, /mais 2/);
  assert.match(text, /dotnet add reference .*MinhaUI\.csproj/);
  assert.match(text, /dotnet run/);
  assert.match(show(["convert", "./ui"], { isPromoted: false, diagnostics: [{ code: "missing-package", message: "Install 'x' in the source folder first." }] }), /npm install/);
  assert.ok(show(["fetch", "npm"], { diagnostics: [{ code: "option" }] }).includes(help("fetch")));
  assert.match(show(["inspect", "./ui"], { diagnostics: [{ code: "missing-entry" }] }), /entrada.*missing-entry/);
  assert.match(show(["inspect", "./ui"], { diagnostics: [{ code: "new-code", message: "Original text." }] }), /Original text/);
});

test("every reason the tool reports has a text in Portuguese", () => {
  const files = readdirSync(import.meta.dirname).filter(file => file.endsWith(".js") && !file.endsWith(".test.js"));
  const codes = files.flatMap(file => [...readFileSync(join(import.meta.dirname, file), "utf8").matchAll(/(?:\bcode: |\bcode = |\bfail\(|\bwarn\(|\b(?:fail|refuse|reject)\([^"\n]{0,40}, )"([a-z]+(?:-[a-z]+)*)"/g)].map(match => match[1]));
  assert.ok(codes.length > 100);
  assert.deepEqual([...new Set(codes)].filter(code => !reasons[code] && !external.has(code) && code !== "unknown-command").sort(), []);
});

test("a session runs commands until the person leaves", async () => {
  const input = new PassThrough(), output = new PassThrough(), calls = [];
  let text = "";
  output.on("data", data => { text += data; });
  input.end("help\nconvertt x\n\nrazorize inspect ./ui\nconvert\nsair\ninspect ./depois\n");
  await openSession(async args => {
    calls.push(args);
    if (args.length === 1) throw Object.assign(new Error("Usage"), { code: "option" });
    return { name: "ui", version: "1.0.0", exports: ["Button"], modules: [{}], diagnostics: [] };
  }, { input, output });
  assert.deepEqual(calls, [["inspect", "./ui"], ["convert"]]);
  assert.ok(text.includes(help()));
  assert.ok(text.includes(help("convert")));
  assert.match(text, /convertt/);
  assert.match(text, /Button/);
});

test("other programs still receive JSON", () => {
  const { stdout, status } = cli("inspect", join(import.meta.dirname, "missing-folder"));
  assert.equal(status, 1);
  assert.ok(JSON.parse(stdout).diagnostics.length);
});

test("a command reports its progress and its errors from another process", async () => {
  const output = new PassThrough();
  let text = "";
  output.on("data", data => { text += data; });
  const args = ["convert", import.meta.dirname, "--out", join(import.meta.dirname, "../../fora"), "--name", "invalido"];
  const result = await runCommand(args, { output });
  assert.equal(process.exitCode, 1);
  process.exitCode = 0;
  assert.equal(result.diagnostics[0].code, "invalid-name");
  assert.match(text, /Trabalhando/);
  await assert.rejects(runCommand(["convert"], { output }), { code: "option" });
  process.exitCode = 0;
  const progress = progressLine({ stage: "translate", done: 5, total: 10 }, 3);
  assert.match(stripVTControlCharacters(progress), /Traduzindo.*█{10}░{10}.* 5 de 10 .*3s/);
  await assert.rejects(runCommand(["inspect", import.meta.dirname], { output, signal: AbortSignal.abort() }), /cancelado/);
});

test("analysis shows counts and blockers without claiming visual equivalence", () => {
  const text = stripVTControlCharacters(show(["analyze", "ui"], {
    totals: { exports: 2, complete: 1, blocked: 1 }, strategies: { native: 1, runtime: 0 },
    diagnostics: [{ exportName: "Card", code: "unsupported-script", message: "WithStatement" }]
  }));
  assert.match(text, /1 de 2/);
  assert.match(text, /Card.*unsupported-script/);
  assert.match(text, /ainda não verificada/);
});
