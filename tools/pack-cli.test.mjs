import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the installed npm archive analyzes and builds a native library outside the repository", t => {
  const cwd = mkdtempSync(join(tmpdir(), "razorize consumer "));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
  const json = path => JSON.parse(readFileSync(join(cwd, path), "utf8"));
  const run = (...args) => execFileSync(process.execPath, args, { cwd, encoding: "utf8" });
  const { version } = JSON.parse(readFileSync(new URL("../src/Transpiler.Tsx/package.json", import.meta.url)));
  run(join(import.meta.dirname, "pack-cli.mjs"), cwd);
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  run(process.env.npm_execpath, "install", "--ignore-scripts", "--no-audit", "--no-fund",
    "--prefer-offline", "./razorize-" + version + ".tgz");
  const root = "node_modules/razorize";
  const manifest = json(root + "/package.json");
  assert.equal(manifest.version, version);
  const cli = (...args) => JSON.parse(run(join(cwd, root, manifest.bin.razorize), ...args, "--json"));
  mkdirSync(join(cwd, "ui"));
  writeFileSync(join(cwd, "ui/package.json"), '{"name":"ui","main":"index.tsx","license":"MIT"}');
  writeFileSync(join(cwd, "ui/index.tsx"), "export function Hello(){return <p>Hello</p>}");
  assert.equal(cli("analyze", "./ui").coverage, 1);
  const result = cli("convert", "./ui", "--out", "./generated", "--name", "SmokeUI", "--strategy", "auto", "--no-cache");
  assert.equal(result.isPromoted, true);
  assert.equal(result.exports[0].strategy, "native");
  assert.match(readFileSync(join(cwd, "generated", result.exports[0].file), "utf8"), /<p\b[^>]*>.*Hello.*<\/p>/);
  assert.equal(json("generated/reports/diagnostics.sarif").version, "2.1.0");
  assert.equal(json("generated/reports/mapping.json").locations[0].original.source, "index.tsx");
});
