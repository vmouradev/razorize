#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { analyzeBindings, readExpression } from "./reader.js";
import { optimizeSource } from "./optimizer.js";
import { inventory } from "./inventory.js";
import { readReactComponents } from "./react-reader.js";
import { convertLibrary } from "./library.js";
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
  if (mode === "convert") {
    const isScriptAllowed = !args.includes("--no-js");
    const isStrict = args.includes("--strict");
    const isPreview = args.includes("--dry-run");
    const flags = args.filter(arg => !["--no-js", "--strict", "--dry-run"].includes(arg));
    const selection = flags.filter((_, i) => flags[i - 1] === "--select" && i % 2);
    const rest = flags.filter((_, i) => flags[i - i % 2] !== "--select");
    const options = Object.fromEntries(Array.from({ length: rest.length / 2 }, (_, i) => rest.slice(i * 2, i * 2 + 2)));
    const known = ["--out", "--name", ...(options["--package"] ? ["--package", "--provider", "--plugin"] : [])];
    if (!folder || flags.length % 2 || selection.some(name => !name) || rest.length !== Object.keys(options).length * 2 || !options["--out"] || !options["--name"] ||
      Object.entries(options).some(([key, value]) => !known.includes(key) || !value) || (options["--package"] && !isScriptAllowed)) {
      throw Object.assign(new Error("Usage: convert <folder> --out <folder> --name <Name> [--package name [--provider Name[:property=export]] [--plugin module#export]] [--select name] [--strict] [--dry-run] [--no-js]"), { code: "option", line: 1, column: 1 });
    }
    try {
      const { exitCode, ...result } = options["--package"]
        ? await convertPackage(folder, { packageName: options["--package"], provider: options["--provider"], plugin: options["--plugin"], output: options["--out"], name: options["--name"], isStrict, isPreview, selection })
        : await convertLibrary(folder, { output: options["--out"], name: options["--name"], isScriptAllowed, isStrict, isPreview, selection });
      process.exitCode = exitCode;
      return result;
    } catch (error) {
      process.exitCode = 1;
      return { isPromoted: false, diagnostics: [{ code: error.code ?? "invalid-input", message: error.message }] };
    }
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
      await openSession(runCommand);
      process.exitCode = 0;
      return;
    }
    if (!isKnown && isTyped) throw unknown(command);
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
