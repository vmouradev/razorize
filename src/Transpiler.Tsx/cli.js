import { readFileSync } from "node:fs";
import { analyzeBindings, readExpression } from "./reader.js";

try {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(0));
  const read = process.argv[2] === "--bindings" ? analyzeBindings : readExpression;
  console.log(JSON.stringify(read(source)));
} catch (error) {
  const { code, line, column, message } = error;
  const diagnostic = line ? { code, line, column, message } :
    { code: "input", line: 1, column: 1, message: "Unable to read TSX input." };
  console.error(JSON.stringify(diagnostic));
  process.exitCode = 1;
}
