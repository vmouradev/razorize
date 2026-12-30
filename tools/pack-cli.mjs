import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { rulesHash } from "../src/Transpiler.Tsx/library.js";

const root = resolve(import.meta.dirname, "..");
const cli = "src/Transpiler.Tsx";
const destination = resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2] ?? ".");
const work = mkdtempSync(join(tmpdir(), "razorize-pack-"));
const stage = join(work, "package");
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

try {
  const { version, license, dependencies, optionalDependencies } = JSON.parse(readFileSync(join(root, cli, "package.json"), "utf8"));
  const manifest = {
    name: "razorize",
    version,
    description: "Convert web UI libraries into Razor Class Libraries for Blazor Server and Blazor WebAssembly",
    repository: "github:vmouradev/razorize",
    license,
    type: "module",
    bin: { razorize: cli + "/cli.js" },
    engines: { node: ">=26" },
    dependencies,
    optionalDependencies
  };
  const files = execFileSync("git", ["ls-files", "-z", "--", cli, "src/Transpiler.Runtime"], { cwd: root, encoding: "utf8" });
  for (const file of files.split("\0")) {
    if (!/\.(js|cs)$/.test(file) || file.endsWith(".test.js")) continue;
    const target = join(stage, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, file), target);
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(join(stage, cli, "package.json"), JSON.stringify({ version, license, dependencies }) + "\n");
  copyFileSync(join(root, "LICENSE"), join(stage, "LICENSE"));
  writeFileSync(join(stage, "rules.sha256"), rulesHash() + "\n");
  copyFileSync(join(root, "tools/npm-readme.md"), join(stage, "README.md"));
  const inspector = "tools/Transpiler.Inspect";
  run("dotnet", ["publish", inspector, "-c", "Release", "--no-self-contained",
    "--artifacts-path", join(work, "artifacts"), "-p:UseAppHost=false", "-p:DebugType=None",
    "-o", join(stage, inspector, "bin/Release/net11.0")]);
  mkdirSync(destination, { recursive: true });
  run(process.execPath, [process.env.npm_execpath, "pack", stage, "--ignore-scripts", "--pack-destination", destination]);
} finally {
  rmSync(work, { recursive: true, force: true });
}
