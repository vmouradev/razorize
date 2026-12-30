import assert from "node:assert/strict";
import test from "node:test";
import { external, reasons } from "./reasons.js";
import {
  DIAGNOSTIC_SCHEMA_VERSION,
  auditDiagnosticCatalog,
  classifyDiagnostic,
  collectDiagnostics,
  deduplicateDiagnostics,
  formatDiagnostic,
  formatDiagnosticsMarkdown,
  groupDiagnostics,
  normalizeDiagnostic,
  summarizeDiagnostics,
  toSarif
} from "./diagnostics.js";

test("diagnostic catalog covers every code in reasons.js and external set with valid categories", () => {
  const audit = auditDiagnosticCatalog();
  assert.equal(DIAGNOSTIC_SCHEMA_VERSION, 1);
  assert.deepEqual(audit.missing, []);
  assert.ok(audit.total >= Object.keys(reasons).length);
  for (const code of [...Object.keys(reasons), ...external]) {
    const info = classifyDiagnostic(code);
    assert.ok(info.category, code);
    assert.ok(["error", "warning", "info"].includes(info.severity), code);
  }
  assert.equal(classifyDiagnostic("missing-license").isLicense, true);
  assert.equal(classifyDiagnostic("missing-license").isBlocking, false);
  assert.equal(classifyDiagnostic("license-review").severity, "warning");
  assert.equal(classifyDiagnostic("unresolved-resource").isBlocking, true);
  assert.equal(classifyDiagnostic("build-failed").isExternal, true);
});

test("normalizeDiagnostic unifies all Razorize diagnostic shapes with POSIX paths and spans", () => {
  const fromSpan = normalizeDiagnostic({
    code: "unknown-hook",
    message: "Hook 'useLayoutEffect' is not supported.",
    span: { source: "src\\Card.tsx", startLine: 12, startColumn: 5, endLine: 12, endColumn: 20 }
  });
  assert.equal(fromSpan.code, "unknown-hook");
  assert.equal(fromSpan.source, "src/Card.tsx");
  assert.equal(fromSpan.line, 12);
  assert.equal(fromSpan.column, 5);
  assert.equal(fromSpan.endLine, 12);
  assert.equal(fromSpan.endColumn, 20);
  assert.equal(fromSpan.severity, "error");
  assert.equal(fromSpan.category, "component");
  assert.equal(fromSpan.isBlocking, true);
  assert.match(fromSpan.summary, /useLayoutEffect/);

  const fromInventory = normalizeDiagnostic({
    code: "missing-import",
    source: "src\\index.ts",
    detail: "./missing.css"
  });
  assert.equal(fromInventory.source, "src/index.ts");
  assert.equal(fromInventory.message, "./missing.css");
  assert.match(fromInventory.summary, /\.\/missing\.css/);

  const fromExport = normalizeDiagnostic({
    code: "unsupported-script",
    origin: "node_modules/@acme/ui/index.mjs",
    line: 16,
    column: 1,
    reason: "ClassDeclaration extends HTMLElement"
  }, { exportName: "Loader" });
  assert.equal(fromExport.exportName, "Loader");
  assert.equal(fromExport.source, "node_modules/@acme/ui/index.mjs");
  assert.equal(fromExport.line, 16);
  assert.equal(fromExport.category, "script");
  assert.ok(fromExport.hint);

  const fromVerify = normalizeDiagnostic({
    code: "unused-api",
    names: ["disabled", "variant"]
  }, { exportName: "Option" });
  assert.deepEqual(fromVerify.names, ["disabled", "variant"]);
  assert.equal(fromVerify.severity, "warning");
  assert.equal(fromVerify.isBlocking, false);
  assert.match(fromVerify.message, /disabled, variant/);

  const fromPromotion = normalizeDiagnostic({
    code: "edited-file",
    path: "src\\Demo\\Components\\Tab.cs",
    diff: "@@ -1 +1 @@\n-old\n+new"
  });
  assert.equal(fromPromotion.source, "src/Demo/Components/Tab.cs");
  assert.equal(fromPromotion.category, "promotion");
  assert.ok(fromPromotion.hint);
});

test("collectDiagnostics extracts, deduplicates and deterministically orders report diagnostics", () => {
  const report = {
    diagnostics: [
      { code: "missing-license", source: "node_modules/@acme/ui/package.json", line: 1, column: 1, message: "No license was found for this package." },
      { code: "unresolved-resource", source: "node_modules/@acme/ui/styles.css", line: 4, column: 3, message: "Resource './icon.png' must be resolved before distribution." },
      { code: "unresolved-resource", source: "node_modules/@acme/ui/styles.css", line: 4, column: 3, message: "Resource './icon.png' must be resolved before distribution." }
    ],
    exports: [
      {
        export: "Loader",
        conversion: "blocked",
        diagnostics: [
          { code: "unsupported-script", origin: "node_modules/@acme/ui/index.mjs", line: 16, column: 1, reason: "ClassDeclaration" }
        ],
        blockedBy: [
          { path: ["Loader", "Helper"], code: "missing-import", origin: "node_modules/@acme/ui/index.mjs", line: 2, column: 1, reason: "./helper" }
        ]
      }
    ]
  };
  const collected = collectDiagnostics(report);
  assert.equal(collected.length, 4);
  assert.deepEqual(collected.map(item => [item.severity, item.code, item.exportName]), [
    ["error", "missing-import", "Loader"],
    ["error", "unsupported-script", "Loader"],
    ["error", "unresolved-resource", null],
    ["warning", "missing-license", null]
  ]);
  assert.deepEqual(collected[0].path, ["Loader", "Helper"]);
  assert.equal(deduplicateDiagnostics([...collected, collected[0]]).length, 4);

  const verifyReport = {
    items: [
      { name: "Option", export: "Option", status: "inconclusive", reasons: [{ code: "unused-api", names: ["variant"] }] }
    ],
    diagnostics: []
  };
  const fromVerify = collectDiagnostics(verifyReport);
  assert.equal(fromVerify.length, 1);
  assert.equal(fromVerify[0].code, "unused-api");
  assert.equal(fromVerify[0].exportName, "Option");
});

test("summarizeDiagnostics and groupDiagnostics compute exact counts and groups", () => {
  const list = collectDiagnostics([
    { code: "external-url", source: "styles.css", line: 2, column: 1, message: "Address 'https://cdn.test/a.png' is remote." },
    { code: "unresolved-resource", source: "styles.css", line: 5, column: 1, message: "Resource './b.png' must be resolved before distribution." },
    { code: "license-review", source: "package.json", line: 1, column: 1, message: "License 'GPL-3.0' needs a manual review." }
  ]);
  const summary = summarizeDiagnostics(list);
  assert.equal(summary.schemaVersion, 1);
  assert.equal(summary.total, 3);
  assert.equal(summary.blocking, 2);
  assert.equal(summary.warnings, 1);
  assert.equal(summary.info, 0);
  assert.equal(summary.isDistributable, false);
  assert.equal(summary.hasBlockingErrors, true);
  assert.deepEqual(summary.byCategory, { license: 1, resource: 2 });
  assert.deepEqual(summary.bySource, { "package.json": 1, "styles.css": 2 });

  const grouped = groupDiagnostics(list, "source");
  assert.deepEqual(Object.keys(grouped), ["package.json", "styles.css"]);
  assert.equal(grouped["styles.css"].length, 2);

  const clean = summarizeDiagnostics([]);
  assert.equal(clean.isDistributable, true);
  assert.equal(clean.hasBlockingErrors, false);
});

test("formatDiagnostic, formatDiagnosticsMarkdown and toSarif render actionable outputs", () => {
  const items = collectDiagnostics([
    { code: "unresolved-resource", source: "styles.css", line: 3, column: 12, message: "Resource './bg.png' must be resolved before distribution." },
    { code: "missing-license", source: "package.json", line: 1, column: 1, message: "No license was found for this package." }
  ]);
  const line = formatDiagnostic(items[0]);
  assert.match(line, /^\[error\]/);
  assert.match(line, /styles\.css:3:12/);
  assert.match(line, /\[unresolved-resource\]/);

  const markdown = formatDiagnosticsMarkdown(items, { title: "Diagnósticos da conversão" });
  assert.match(markdown, /^# Diagnósticos da conversão/m);
  assert.match(markdown, /\| Severidade \| Código \| Origem \| Resumo \|/);
  assert.match(markdown, /unresolved-resource/);
  assert.match(markdown, /missing-license/);

  const sarif = toSarif(items, { toolVersion: "0.3.2" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, "Razorize");
  assert.equal(sarif.runs[0].tool.driver.version, "0.3.2");
  assert.equal(sarif.runs[0].tool.driver.rules.length, 2);
  assert.equal(sarif.runs[0].results.length, 2);
  assert.equal(sarif.runs[0].results[0].ruleId, "unresolved-resource");
  assert.equal(sarif.runs[0].results[0].level, "error");
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, "styles.css");
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine, 3);
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.region.startColumn, 12);
  assert.equal(sarif.runs[0].results[1].level, "warning");
});
