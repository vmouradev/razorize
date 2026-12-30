#!/usr/bin/env node
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const useStdinDiff = args.includes("--stdin-diff");
const baseRef = process.env.DIFF_BASE_REF || "";

function runGitOrFail(gitArgs) {
  const r = spawnSync("git", gitArgs, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (r.status !== 0) {
    process.stderr.write(
      `[diff-guard] FAILED: git ${gitArgs.join(" ")} exited with ${r.status}: ${(r.stderr || r.stdout || "").trim()}\n`
    );
    process.exit(1);
  }
  return r.stdout || "";
}

function getDiffText() {
  if (useStdinDiff) {
    try {
      return fs.readFileSync(0, "utf8");
    } catch {
      return "";
    }
  }

  const parts = [];
  if (baseRef) {
    const committed = runGitOrFail(["diff", "--unified=0", `${baseRef}...HEAD`]);
    if (committed) parts.push(committed);
  }

  for (const gitArgs of [
    ["diff", "--unified=0"],
    ["diff", "--cached", "--unified=0"],
  ]) {
    const out = runGitOrFail(gitArgs);
    if (out) parts.push(out);
  }

  const untrackedOut = runGitOrFail([
    "ls-files",
    "--others",
    "--exclude-standard",
    "--",
    "src",
    "tests",
  ]);
  for (const rel of untrackedOut.split(/\r?\n/).filter(Boolean)) {
    if (!/\.(cs|csproj|props)$/i.test(rel)) continue;
    const content = fs.readFileSync(rel, "utf8");
    const fakeLines = content
      .split(/\r?\n/)
      .map((l) => `+${l}`)
      .join("\n");
    parts.push(`+++ b/${rel.replace(/\\/g, "/")}\n@@ -0,0 +1,1 @@\n${fakeLines}`);
  }

  return parts.join("\n");
}

function findCodeComment(line) {
  let inDouble = false;
  let inSingle = false;
  let verbatim = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1] || "";

    if (inDouble) {
      if (verbatim) {
        if (ch === '"' && next === '"') {
          i++;
        } else if (ch === '"') {
          inDouble = false;
          verbatim = false;
        }
      } else if (ch === "\\") {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (inSingle) {
      if (ch === "\\") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (ch === "@" && next === '"') {
      inDouble = true;
      verbatim = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === "/" && next === "/") return "//";
    if (ch === "/" && next === "*") return "/*";
  }

  return null;
}

const diffText = getDiffText();
if (!diffText.trim()) process.exit(0);

const ignoredFiles = [/^scripts\/guards\//i, /\.md$/i, /\.Designer\.cs$/i, /AssemblyInfo\.cs$/i];
const violations = [];
let currentFile = "";
let currentLine = 0;

for (const rawLine of diffText.split(/\r?\n/)) {
  if (rawLine.startsWith("+++ b/")) {
    currentFile = rawLine.slice(6).trim().replace(/\\/g, "/");
    continue;
  }
  if (rawLine.startsWith("@@ ")) {
    const m = rawLine.match(/\+(\d+)/);
    currentLine = m ? Number(m[1]) - 1 : 0;
    continue;
  }
  if (!rawLine.startsWith("+") || rawLine.startsWith("+++")) continue;
  currentLine += 1;
  if (!currentFile || ignoredFiles.some((re) => re.test(currentFile))) continue;

  const line = rawLine.slice(1);
  const isCs = /\.cs$/i.test(currentFile);

  if (isCs && findCodeComment(line)) {
    violations.push({
      file: currentFile,
      line: currentLine,
      id: "NO-COMMENTS",
      msg: "Remove comments from C# code; express intent with clear names or document context in a .md file.",
      snippet: line.trim().slice(0, 120),
    });
  }

  if (isCs && /^\s*#(region|endregion)\b/i.test(line)) {
    violations.push({
      file: currentFile,
      line: currentLine,
      id: "NO-REGION",
      msg: "Do not use #region/#endregion; decompose into focused types or methods.",
      snippet: line.trim().slice(0, 120),
    });
  }

  const antiTamper = [
    { id: "NO-PRAGMA-DISABLE", re: /#pragma\s+warning\s+disable\b/i, msg: "Fix the analyzer warning instead of suppressing it with #pragma warning disable." },
    { id: "NO-SKIPPED-TEST", re: /\[(Fact|Theory)\s*\([^)]*Skip\s*=|\[Ignore\b/, msg: "Do not skip tests to force a green build." },
    { id: "NO-VERIFY-BYPASS", re: /(^|[\s"'`])--no-verify\b/i, msg: "Do not bypass hooks with --no-verify." },
    { id: "NO-CONTINUE-ON-ERROR", re: /continue-on-error\s*:\s*true\b/i, msg: "Do not weaken CI gates with continue-on-error: true." },
    { id: "NO-MASK-EXIT", re: /\|\|\s*true\b/, msg: "Do not mask failing exit codes with '|| true'." },
  ];

  for (const rule of antiTamper) {
    if (rule.re.test(line)) {
      violations.push({
        file: currentFile,
        line: currentLine,
        id: rule.id,
        msg: rule.msg,
        snippet: line.trim().slice(0, 120),
      });
    }
  }
}

if (violations.length > 0) {
  process.stderr.write(`[diff-guard] FAILED with ${violations.length} violation(s):\n`);
  for (const v of violations) {
    process.stderr.write(`  - ${v.file}:${v.line} [${v.id}] ${v.msg}\n    > ${v.snippet}\n`);
  }
  process.exit(1);
}

process.exit(0);
