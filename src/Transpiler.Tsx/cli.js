import { readFileSync } from "node:fs";
import { analyzeBindings, readExpression } from "./reader.js";
import { optimizeSource } from "./optimizer.js";
import { inventory } from "./inventory.js";
import { readReactComponents } from "./react-reader.js";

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

function run([mode, folder, ...args]) {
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
  const source = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(0));
  const extraArgs = folder ? [folder, ...args] : [];
  return inspect(source, mode, extraArgs);
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2))));
} catch (error) {
  const { code, line, column, message } = error;
  const diagnostic = line ? { code, line, column, message } :
    { code: "input", line: 1, column: 1, message: "Unable to read TSX input." };
  console.error(JSON.stringify(diagnostic));
  process.exitCode = 1;
}
