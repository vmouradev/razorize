import { readFileSync } from "node:fs";
import { analyzeBindings, readExpression } from "./reader.js";
import { optimizeSource } from "./optimizer.js";

function inspect(source, mode) {
  switch (mode) {
    case undefined: return readExpression(source);
    case "--bindings": return analyzeBindings(source);
    case "--optimize": return readExpression(optimizeSource(source).source);
    case "--optimization-report": return optimizeSource(source);
    default:
      throw Object.assign(new Error("Unknown option."), { code: "option", line: 1, column: 1 });
  }
}

try {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(0));
  console.log(JSON.stringify(inspect(source, process.argv[2])));
} catch (error) {
  const { code, line, column, message } = error;
  const diagnostic = line ? { code, line, column, message } :
    { code: "input", line: 1, column: 1, message: "Unable to read TSX input." };
  console.error(JSON.stringify(diagnostic));
  process.exitCode = 1;
}
