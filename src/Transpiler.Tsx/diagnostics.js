import { external, reasons } from "./reasons.js";

export const DIAGNOSTIC_SCHEMA_VERSION = 1;
export const LICENSE_CODES = new Set(["missing-license", "license-review"]);
const WARNING_CODES = new Set(["missing-license", "license-review", "unused-api"]);
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

const HINTS = {
  "browser-unavailable": "Instale o navegador de testes com: npx playwright install chromium --only-shell.",
  "dotnet-unavailable": "Instale o SDK do .NET e garanta que o comando dotnet esteja no PATH.",
  "edited-file": "Mova personalizações para arquivos próprios ou remova o arquivo gerado antes de converter novamente.",
  "external-url": "Substitua o endereço remoto por um arquivo local dentro da biblioteca antes de distribuir.",
  "interrupted-update": "Execute convert sem --dry-run para restaurar a versão anterior antes de tentar novamente.",
  "invalid-css": "Corrija a sintaxe do arquivo CSS indicado e repita a conversão.",
  "license-review": "Revise manualmente a expressão SPDX declarada antes de redistribuir a biblioteca.",
  "manual-file": "Use outra pasta de saída ou mova o arquivo manual que conflita com o caminho gerado.",
  "missing-import": "Verifique se o arquivo ou pacote importado existe dentro da pasta de origem.",
  "missing-license": "Declare uma licença reconhecida em package.json ou em um arquivo .license ao lado do recurso.",
  "missing-package": "Instale o pacote na pasta de origem com npm install antes de converter.",
  "missing-types": "Verifique se o pacote publica arquivos .d.ts e instale @types/react para pacotes React.",
  "outside-root": "Mantenha todos os arquivos, estilos e pacotes dentro da pasta de origem sem escapar da raiz.",
  "previous-version-kept": "Corrija o componente bloqueado ou selecione explicitamente os exports com --select.",
  "tool-unavailable": "Compile o emissor uma vez com: dotnet build tools/Transpiler.Inspect -c Release.",
  "unresolved-resource": "Copie ou resolva o recurso local referenciado pelo CSS ou componente antes de distribuir.",
  "unsupported-script": "Isole o recurso de navegador ou JavaScript sem suporte, ou selecione os demais componentes com --select."
};

const CATEGORY_MAP = new Map([
  ["missing-license", "license"],
  ["license-review", "license"],
  ["invalid-css", "style"],
  ["dynamic-class", "style"],
  ["global-property", "style"],
  ["important-page-style", "style"],
  ["root-font-size", "style"],
  ["scoped-child-root", "style"],
  ["svg-id-selector", "style"],
  ["token-collision", "style"],
  ["unscopable-selector", "style"],
  ["unsupported-at-rule", "style"],
  ["unsupported-encapsulation", "style"],
  ["unsupported-nesting", "style"],
  ["unsupported-page-style", "style"],
  ["unsupported-scope", "style"],
  ["unsupported-scoped-style", "style"],
  ["unsupported-selector", "style"],
  ["unsupported-style", "style"],
  ["unsupported-tailwind", "style"],
  ["embedded-script", "resource"],
  ["external-url", "resource"],
  ["remote-import", "resource"],
  ["unresolved-resource", "resource"],
  ["unsupported-file", "resource"],
  ["unsupported-resource", "resource"],
  ["assignment", "script"],
  ["declaration", "script"],
  ["inline-handler", "script"],
  ["mutable-binding", "script"],
  ["mutable-read", "script"],
  ["mutated-binding", "script"],
  ["opaque-attribute", "script"],
  ["opaque-call", "script"],
  ["opaque-default", "script"],
  ["opaque-expression", "script"],
  ["opaque-handler", "script"],
  ["opaque-local", "script"],
  ["retained-initializer", "script"],
  ["script-required", "script"],
  ["statement", "script"],
  ["uninitialized", "script"],
  ["unsupported-expression", "script"],
  ["unsupported-script", "script"],
  ["edited-file", "promotion"],
  ["interrupted-update", "promotion"],
  ["library-changed", "promotion"],
  ["manual-file", "promotion"],
  ["previous-version-kept", "promotion"],
  ["promotion-failed", "promotion"],
  ["source-changed", "promotion"],
  ["content-changed", "source"],
  ["download-failed", "source"],
  ["fetch-failed", "source"],
  ["git-failed", "source"],
  ["integrity-mismatch", "source"],
  ["invalid-manifest", "source"],
  ["invalid-origin", "source"],
  ["manifest-changed", "source"],
  ["missing-integrity", "source"],
  ["outside-root", "source"],
  ["revision-mismatch", "source"],
  ["source-too-large", "source"],
  ["unsafe-entry", "source"],
  ["version-conflict", "source"],
  ["browser-unavailable", "tooling"],
  ["build-failed", "tooling"],
  ["dotnet-unavailable", "tooling"],
  ["emitter-failed", "tooling"],
  ["host-failed", "tooling"],
  ["tool-failure", "tooling"],
  ["tool-unavailable", "tooling"],
  ["invalid-library", "verification"],
  ["invalid-plan", "verification"],
  ["missing-parameter", "verification"],
  ["no-cases", "verification"],
  ["not-in-plan", "verification"],
  ["unused-api", "verification"],
  ["depth", "syntax"],
  ["invalid-syntax", "syntax"],
  ["invalid-template", "syntax"],
  ["syntax", "syntax"],
  ["type", "syntax"],
  ["unknown-html-entity", "syntax"],
  ["ENOENT", "input"],
  ["input", "input"],
  ["invalid-config", "input"],
  ["invalid-input", "input"],
  ["invalid-name", "input"],
  ["invalid-output", "input"],
  ["invalid-package", "input"],
  ["missing-entry", "input"],
  ["missing-module", "input"],
  ["missing-package", "input"],
  ["missing-types", "input"],
  ["no-components", "input"],
  ["no-exportable-source", "input"],
  ["option", "input"],
  ["unknown-export", "input"],
  ["unknown-plugin", "input"]
]);

const COMPONENT_CODES = new Set([
  "invalid-contract",
  "native-unavailable",
  "content-inspected",
  "different-parameters",
  "runtime-unavailable",
  "unscoped-element",
  "unscoped-style",
  "css-module",
  "external-script",
  "reader-not-proven",
  "parameter-not-proven",
  "identifier-not-proven",
  "slot-not-proven",
  "element-not-proven",
  "attribute-not-proven",
  "event-not-proven",
  "gesture-not-proven",
  "animation-not-proven",
  "list-not-proven",
  "child-not-proven",
  "construct-not-proven",
  "ambiguous-component", "ambiguous-export", "ambiguous-module", "blocked-component", "component",
  "component-cycle", "component-tag", "conditional-return", "content", "cycle", "data-ui",
  "duplicate", "duplicate-attribute", "duplicate-key", "duplicate-name", "duplicate-template",
  "element", "external-component", "inferred-prop-type", "missing-export", "missing-import",
  "missing-prop", "missing-slot", "missing-template", "not-a-component", "page-markup",
  "parameter", "react-key", "render-action", "spread-after-event", "unexported-path",
  "unknown-hook", "unknown-parameter", "unknown-reference", "unknown-render-function",
  "unknown-slot-context", "unknown-spread", "unnamed-template", "unresolved-export",
  "unsupported-animation", "unsupported-attribute", "unsupported-binding", "unsupported-decorator",
  "unsupported-directive", "unsupported-easing", "unsupported-element", "unsupported-event",
  "unsupported-gesture", "unsupported-import", "unsupported-input", "unsupported-list-content",
  "unsupported-member", "unsupported-metadata", "unsupported-module", "unsupported-output",
  "unsupported-prop-name", "unsupported-prop-type", "unsupported-reader", "unsupported-service",
  "unsupported-slot", "unsupported-slot-identity", "unsupported-state", "unsupported-template",
  "untyped-props", "void-content", "wrapped-component"
]);

const positiveInt = value => Number.isInteger(value) && value > 0 ? value : null;
const posixPath = value => typeof value === "string" && value.trim() ? value.trim().replaceAll("\\", "/") : null;

export function isLicenseDiagnostic(code) {
  return LICENSE_CODES.has(code);
}

export function classifyDiagnostic(code) {
  const category = CATEGORY_MAP.get(code) ?? (COMPONENT_CODES.has(code) ? "component" : null);
  const isLicense = LICENSE_CODES.has(code);
  const isExternal = external.has(code);
  const severity = WARNING_CODES.has(code) ? "warning" : "error";
  const isBlocking = severity === "error" && !isLicense;
  return {
    code,
    category: category ?? "input",
    isKnown: category !== null || Object.hasOwn(reasons, code) || isExternal,
    severity,
    isBlocking,
    isLicense,
    isExternal,
    hint: HINTS[code] ?? null
  };
}

function summarizeText(code, original, names) {
  const base = Object.hasOwn(reasons, code) ? reasons[code] : null;
  if (!base) return original || code;
  if (names?.length) return `${base}: ${names.join(", ")}`;
  const subject = original?.match(/'([^']+)'/)?.[1] ?? original?.match(/^(\w+) cannot be /)?.[1] ?? (original && !original.includes(" ") ? original : null);
  return subject && !/^(This|It|They)$/.test(subject) ? `${base}: ${subject}` : base;
}

export function normalizeDiagnostic(raw, defaults = {}) {
  const item = raw && typeof raw === "object" ? raw : { message: String(raw ?? "") };
  const code = typeof item.code === "string" && item.code.trim() ? item.code.trim() : defaults.code ?? "invalid-input";
  const info = classifyDiagnostic(code);
  const span = item.span && typeof item.span === "object" ? item.span : null;
  const source = posixPath(item.source ?? item.origin ?? span?.source ?? item.path ?? defaults.source ?? null);
  const line = positiveInt(item.line ?? span?.startLine ?? defaults.line ?? null);
  const column = positiveInt(item.column ?? span?.startColumn ?? defaults.column ?? null);
  const endLine = positiveInt(item.endLine ?? span?.endLine ?? null);
  const endColumn = positiveInt(item.endColumn ?? span?.endColumn ?? null);
  const names = Array.isArray(item.names) && item.names.length ? item.names.map(String) : null;
  const path = Array.isArray(item.path) && item.path.length ? item.path.map(String) : null;
  const rawMessage = item.message ?? item.reason ?? item.detail ?? (names ? names.join(", ") : null);
  const message = typeof rawMessage === "string" && rawMessage.trim()
    ? rawMessage.trim()
    : (Object.hasOwn(reasons, code) ? reasons[code] : code);
  const severity = ["error", "warning", "info"].includes(item.severity) ? item.severity : info.severity;
  const exportName = typeof (item.exportName ?? defaults.exportName) === "string" && (item.exportName ?? defaults.exportName).trim()
    ? (item.exportName ?? defaults.exportName).trim()
    : null;
  return {
    code,
    severity,
    category: info.category,
    message,
    summary: summarizeText(code, message, names),
    hint: typeof item.hint === "string" && item.hint.trim() ? item.hint.trim() : info.hint,
    source,
    line,
    column,
    endLine,
    endColumn,
    exportName,
    names,
    path,
    isBlocking: severity === "error" && !info.isLicense,
    isLicense: info.isLicense,
    isExternal: info.isExternal
  };
}

function compareText(left, right) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left < right ? -1 : 1;
}

function compareNumber(left, right) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

export function compareDiagnostics(left, right) {
  return (SEVERITY_ORDER[left.severity] ?? 9) - (SEVERITY_ORDER[right.severity] ?? 9)
    || compareText(left.source, right.source)
    || compareNumber(left.line, right.line)
    || compareNumber(left.column, right.column)
    || compareText(left.exportName, right.exportName)
    || compareText(left.code, right.code)
    || compareText(left.message, right.message);
}

export function deduplicateDiagnostics(diagnostics) {
  const seen = new Set();
  const unique = [];
  for (const item of diagnostics) {
    const normalized = item?.summary && Object.hasOwn(item, "isBlocking") ? item : normalizeDiagnostic(item);
    const key = JSON.stringify([
      normalized.code, normalized.severity, normalized.source, normalized.line,
      normalized.column, normalized.exportName, normalized.message, normalized.path, normalized.names
    ]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(normalized);
  }
  return unique;
}

export function collectDiagnostics(input, defaults = {}) {
  if (!input) return [];
  const collected = [];
  if (Array.isArray(input)) {
    for (const item of input) collected.push(normalizeDiagnostic(item, defaults));
  } else if (typeof input === "object") {
    for (const item of input.diagnostics ?? []) collected.push(normalizeDiagnostic(item, defaults));
    for (const item of input.conversionDiagnostics ?? []) collected.push(normalizeDiagnostic(item, defaults));
    for (const entry of input.exports ?? []) {
      const exportName = entry.export ?? entry.component ?? null;
      for (const issue of entry.diagnostics ?? []) collected.push(normalizeDiagnostic(issue, { ...defaults, exportName }));
      for (const issue of entry.blockedBy ?? []) collected.push(normalizeDiagnostic(issue, { ...defaults, exportName }));
    }
    for (const entry of input.items ?? []) {
      const exportName = entry.export ?? entry.name ?? null;
      for (const reason of entry.reasons ?? []) collected.push(normalizeDiagnostic(reason, { ...defaults, exportName }));
    }
  }
  return deduplicateDiagnostics(collected).sort(compareDiagnostics);
}

function countBy(items, select) {
  const counts = {};
  for (const item of items) {
    const key = select(item);
    if (!key) continue;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.keys(counts).sort().map(key => [key, counts[key]]));
}

export function summarizeDiagnostics(diagnostics) {
  const list = deduplicateDiagnostics(diagnostics);
  const bySeverity = { error: 0, warning: 0, info: 0 };
  let blocking = 0;
  for (const item of list) {
    bySeverity[item.severity] = (bySeverity[item.severity] ?? 0) + 1;
    if (item.isBlocking) blocking++;
  }
  return {
    schemaVersion: DIAGNOSTIC_SCHEMA_VERSION,
    total: list.length,
    blocking,
    warnings: bySeverity.warning,
    info: bySeverity.info,
    isDistributable: list.length === 0,
    hasBlockingErrors: blocking > 0,
    bySeverity,
    byCategory: countBy(list, item => item.category),
    byCode: countBy(list, item => item.code),
    bySource: countBy(list, item => item.source ?? "(sem origem)")
  };
}

export function groupDiagnostics(diagnostics, by = "code") {
  const list = deduplicateDiagnostics(diagnostics);
  const keyOf = {
    code: item => item.code,
    category: item => item.category,
    source: item => item.source ?? "(sem origem)",
    severity: item => item.severity,
    export: item => item.exportName ?? "(global)"
  }[by];
  if (!keyOf) throw new Error(`Unknown diagnostic grouping '${by}'.`);
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return Object.fromEntries([...groups.keys()].sort().map(key => [key, groups.get(key)]));
}

export function formatLocation(diagnostic) {
  if (!diagnostic.source) return null;
  if (!diagnostic.line) return diagnostic.source;
  return diagnostic.column ? `${diagnostic.source}:${diagnostic.line}:${diagnostic.column}` : `${diagnostic.source}:${diagnostic.line}`;
}

export function formatDiagnostic(diagnostic) {
  const item = diagnostic?.summary && Object.hasOwn(diagnostic, "isBlocking") ? diagnostic : normalizeDiagnostic(diagnostic);
  const location = formatLocation(item);
  const scope = item.exportName ? `(${item.exportName})` : null;
  const parts = [`[${item.severity}]`, item.summary, scope, location, `[${item.code}]`].filter(Boolean);
  return parts.join(" ");
}

const escapeCell = value => String(value ?? "").replaceAll("|", "\\|").replace(/\r?\n/g, " ");

export function formatDiagnosticsMarkdown(diagnostics, { title = "Diagnósticos" } = {}) {
  const list = deduplicateDiagnostics(diagnostics);
  const summary = summarizeDiagnostics(list);
  const lines = [
    `# ${title}`,
    "",
    `Total: ${summary.total} (${summary.blocking} bloqueante(s), ${summary.warnings} aviso(s)).`
  ];
  if (!list.length) return lines.join("\n") + "\n";
  lines.push("", "| Severidade | Código | Origem | Resumo |", "| --- | --- | --- | --- |");
  for (const item of list) {
    lines.push(`| ${escapeCell(item.severity)} | \`${escapeCell(item.code)}\` | ${escapeCell(formatLocation(item) ?? "—")} | ${escapeCell(item.summary)} |`);
  }
  const hints = [...new Map(list.filter(item => item.hint).map(item => [item.code, item.hint])).entries()];
  if (hints.length) {
    lines.push("", "## Ações sugeridas", "");
    for (const [code, hint] of hints) lines.push(`- \`${code}\`: ${hint}`);
  }
  return lines.join("\n") + "\n";
}

export function toSarif(diagnostics, { toolName = "Razorize", toolVersion = null } = {}) {
  const list = deduplicateDiagnostics(diagnostics);
  const rules = [...new Map(list.map(item => [item.code, item])).values()].map(item => ({
    id: item.code,
    name: item.code,
    shortDescription: { text: reasons[item.code] ?? item.summary },
    ...(item.hint ? { help: { text: item.hint } } : {}),
    defaultConfiguration: { level: item.severity === "warning" ? "warning" : item.severity === "info" ? "note" : "error" },
    properties: { category: item.category }
  }));
  const results = list.map(item => {
    const location = item.source ? [{
      physicalLocation: {
        artifactLocation: { uri: item.source },
        ...(item.line ? {
          region: {
            startLine: item.line,
            ...(item.column ? { startColumn: item.column } : {}),
            ...(item.endLine ? { endLine: item.endLine } : {}),
            ...(item.endColumn ? { endColumn: item.endColumn } : {})
          }
        } : {})
      }
    }] : [];
    return {
      ruleId: item.code,
      level: item.severity === "warning" ? "warning" : item.severity === "info" ? "note" : "error",
      message: { text: item.summary },
      ...(location.length ? { locations: location } : {}),
      properties: {
        category: item.category,
        ...(item.exportName ? { exportName: item.exportName } : {}),
        ...(item.path ? { path: item.path } : {}),
        ...(item.names ? { names: item.names } : {})
      }
    };
  });
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: toolName,
          ...(toolVersion ? { version: toolVersion } : {}),
          rules
        }
      },
      results
    }]
  };
}

export function auditDiagnosticCatalog() {
  const all = [...new Set([...Object.keys(reasons), ...external])].sort();
  const missing = all.filter(code => !CATEGORY_MAP.has(code) && !COMPONENT_CODES.has(code));
  return { total: all.length, missing };
}
