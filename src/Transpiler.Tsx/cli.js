#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { analyzeBindings, readExpression } from "./reader.js";
import { optimizeSource } from "./optimizer.js";
import { inventory } from "./inventory.js";
import { readReactComponents } from "./react-reader.js";
import { collectDiagnostics, summarizeDiagnostics } from "./diagnostics.js";
import { readStrategy } from "./strategy.js";
import { watchLibrary } from "./watch.js";
import { convertLibrary } from "./library.js";
import { loadContracts } from "./package-contracts.js";
import { convertPackage } from "./package-library.js";
import { convertResources } from "./resources.js";
import { collectClasses, convertStyles } from "./styles.js";
import { commands, help, openSession, runCommand, show, showError, unknown, version } from "./terminal.js";

function inspect(source, mode, extraArgs) {
  switch (mode) {
    case undefined: return readExpression(source);
    case "--bindings": return analyzeBindings(source);
    case "--optimize": return readExpression(optimizeSource(source).source);
    case "--optimization-report": return optimizeSource(source);
    case "--component": {
      if (extraArgs.length === 0) return readReactComponents(source);
      if (extraArgs.length === 2 && extraArgs[0] === "--source" && extraArgs[1]) {
        return readReactComponents(source, extraArgs[1]);
      }
      throw Object.assign(new Error("Usage: --component [--source <file>]"), { code: "option", line: 1, column: 1 });
    }
    default:
      throw Object.assign(new Error("Unknown option."), { code: "option", line: 1, column: 1 });
  }
}

async function styles(source, args) {
  if (args.length !== 2 || args[0] !== "--scope") {
    throw Object.assign(new Error("Usage: --styles --scope <name>"), { code: "option", line: 1, column: 1 });
  }
  const { css, components } = JSON.parse(source);
  const used = collectClasses(components?.components ?? []);
  const result = await convertStyles(css, { scope: args[1], classes: used.classes });
  result.diagnostics.unshift(...used.diagnostics);
  if (result.diagnostics.length) process.exitCode = 1;
  return result;
}

function conversionError(error) {
  return { exitCode: 1, isPromoted: false, diagnostics: [{ code: error.code ?? "invalid-input", message: error.message }] };
}

function conversion(folder, args, analyzeOnly = false) {
  const isScriptAllowed = !args.includes("--no-js");
  const isStrict = args.includes("--strict");
  const isPreview = args.includes("--dry-run");
  const flags = args.filter(arg => !["--no-js", "--strict", "--dry-run", "--watch", "--no-cache"].includes(arg));
  const selection = flags.filter((_, i) => flags[i - 1] === "--select" && i % 2);
  const rest = flags.filter((_, i) => flags[i - i % 2] !== "--select");
  const options = Object.fromEntries(Array.from({ length: rest.length / 2 }, (_, i) => rest.slice(i * 2, i * 2 + 2)));
  const known = [...(analyzeOnly ? [] : ["--out", "--name"]), "--strategy", ...(options["--package"] ? ["--package", "--provider", "--plugin", "--contract"] : [])];
  if (!folder || flags.length % 2 || selection.some(name => !name) || rest.length !== Object.keys(options).length * 2 ||
    (analyzeOnly ? args.some(arg => ["--watch", "--dry-run", "--strict", "--no-cache"].includes(arg)) : !options["--out"] || !options["--name"]) ||
    Object.entries(options).some(([key, value]) => !known.includes(key) || !value) || (options["--package"] && !isScriptAllowed)) {
    throw Object.assign(new Error(analyzeOnly ? "Usage: analyze <folder> [--package name] [--select name] [--strategy mode]" : "Usage: convert <folder> --out <folder> --name <Name> [--package name [--provider Name[:property=export]] [--plugin module#export] [--contract file.mjs]] [--select name] [--strategy auto|native|hybrid|runtime] [--watch] [--no-cache] [--strict] [--dry-run] [--no-js]"), { code: "option", line: 1, column: 1 });
  }
  const packageName = options["--package"];
  const strategy = readStrategy(options["--strategy"], { isPackage: Boolean(packageName) });
  const output = options["--out"];
  const common = { output, analyzeOnly, name: analyzeOnly ? "RazorizeAnalysis" : options["--name"], isStrict, isPreview, selection, strategy, useCache: !args.includes("--no-cache") };
  const convertOnce = packageName
    ? async () => convertPackage(folder, { ...common, packageName, provider: options["--provider"], plugin: options["--plugin"],
      contracts: options["--contract"] ? await loadContracts(options["--contract"]) : undefined })
    : () => convertLibrary(folder, { ...common, isScriptAllowed });
  return { convertOnce, packageName, output };
}

const watching = args => args[0] === "convert" && args.includes("--watch");

async function watchCommand(args, { output = process.stdout, signal, isJson = false } = {}) {
  const [, folder, ...flags] = args;
  const { convertOnce, ...options } = conversion(folder, flags);
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (!signal) process.once("SIGINT", stop);
  const onResult = result => output.write((isJson ? JSON.stringify(result) : show(args, result)) + "\n");
  try {
    await watchLibrary(folder, convertOnce, { ...options, signal: signal ?? controller.signal,
      onResult, onError: error => onResult(conversionError(error)) });
  } finally {
    if (!signal) process.off("SIGINT", stop);
  }
}

async function run([mode, folder, ...args]) {
  if (mode === "fetch") {
    try {
      const { fetchCommand } = await import("./sources.js");
      return await fetchCommand(folder, ...args);
    } catch (error) {
      process.exitCode = 1;
      return { diagnostics: [{ code: error.code ?? "fetch-failed" }] };
    }
  }
  if (mode === "inspect") {
    if (!folder || args.length % 2 || args.some((arg, i) => i % 2 === 0 ? arg !== "--select" : !arg)) {
      throw Object.assign(new Error("Usage: inspect <folder> [--select name]"), { code: "option", line: 1, column: 1 });
    }
    try {
      const report = inventory(folder, args.filter((_, i) => i % 2));
      if (report.diagnostics.length) process.exitCode = 1;
      return report;
    } catch (error) {
      process.exitCode = 1;
      return { diagnostics: [{ code: error.code ?? "invalid-input" }] };
    }
  }
  if (mode === "analyze") {
    const { convertOnce } = conversion(folder, args, true);
    const result = await convertOnce().catch(conversionError);
    process.exitCode = result.exitCode;
    const diagnostics = collectDiagnostics(result);
    const strategies = { native: 0, runtime: 0 };
    for (const item of result.exports ?? []) if (item.strategy) strategies[item.strategy]++;
    const { totals, exports, omitted } = result;
    return { schemaVersion: 1, totals, exports, omitted, strategies, verification: "not-run",
      coverage: totals?.exports ? totals.complete / totals.exports : null,
      diagnostics, summary: summarizeDiagnostics(diagnostics) };
  }
  if (mode === "convert") {
    const { convertOnce } = conversion(folder, args);
    const { exitCode, ...result } = await convertOnce().catch(conversionError);
    process.exitCode = exitCode;
    return result;
  }
  if (mode === "verify") {
    const isStrict = args.includes("--strict");
    const rest = args.filter(arg => arg !== "--strict");
    const options = Object.fromEntries([rest.slice(0, 2), rest.slice(2, 4)]);
    if (!folder || rest.length !== 4 || !options["--plan"] || !options["--out"]) {
      throw Object.assign(new Error("Usage: verify <library> --plan <file> --out <folder> [--strict]"), { code: "option", line: 1, column: 1 });
    }
    try {
      const { verifyLibrary } = await import("./verify.js");
      const { exitCode, ...result } = await verifyLibrary(folder, { plan: options["--plan"], output: options["--out"] });
      if (isStrict) process.exitCode = exitCode;
      return result;
    } catch (error) {
      process.exitCode = 1;
      return { isApproved: false, diagnostics: [{ code: error.code ?? "tool-failure", message: error.message }] };
    }
  }
  if (mode === "resources") {
    if (!folder || args.length !== 2 || args[0] !== "--scope") {
      throw Object.assign(new Error("Usage: resources <folder> --scope <name>"), { code: "option", line: 1, column: 1 });
    }
    const result = await convertResources(folder, { scope: args[1] });
    if (!result.isDistributable) process.exitCode = 1;
    return result;
  }
  const source = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(0));
  const extraArgs = folder ? [folder, ...args] : [];
  if (mode === "--styles") return styles(source, extraArgs);
  return inspect(source, mode, extraArgs);
}

async function start(args) {
  const isJson = args.includes("--json") || !process.stdout.isTTY;
  args = args.filter(arg => arg !== "--json");
  const [command, topic] = args;
  const isKnown = Object.hasOwn(commands, command ?? "");
  const isTyped = process.stdin.isTTY && !command?.startsWith("--");
  try {
    if (["help", "--help", "-h"].includes(command)) return console.log(help(topic));
    if (["version", "--version"].includes(command)) return console.log(version());
    if (!command && isTyped) {
      if (isJson) return console.log(help());
      await openSession((args, options) => watching(args) ? watchCommand(args, options) : runCommand(args, options));
      process.exitCode = 0;
      return;
    }
    if (!isKnown && isTyped) throw unknown(command);
    if (watching(args)) return await watchCommand(args, { isJson });
    if (isKnown && !isJson) console.log(show(args, await runCommand(args)));
    else console.log(JSON.stringify(await run(args)));
  } catch (error) {
    process.exitCode = 1;
    if (error.code === "unknown-command" || !isJson && isKnown) return console.error(showError(error, command));
    const { code, line, column, message } = error;
    console.error(JSON.stringify(line ? { code, line, column, message } : { code: "input", line: 1, column: 1, message: "Unable to read TSX input." }));
  }
}

await start(process.argv.slice(2));
