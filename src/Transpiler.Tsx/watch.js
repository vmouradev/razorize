import { existsSync, realpathSync, statSync, watch } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const DEBOUNCE_MS = 150;
const isWindows = process.platform === "win32";
const norm = value => isWindows ? value.toLowerCase() : value;

function resolveRealMaybeMissing(target) {
  let current = resolve(target);
  const missing = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return resolve(target);
    missing.unshift(basename(current));
    current = parent;
  }
  return join(realpathSync.native(current), ...missing);
}

function insideRelative(root, target) {
  const rel = relative(root, target).split(sep).join("/");
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
  return rel;
}

function isRelevantRootPath(filename, { outputRel, packageParts }) {
  if (filename == null) return true;
  const clean = String(filename).replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!clean) return false;
  const parts = clean.split("/").filter(Boolean);
  if (outputRel && (norm(clean) === norm(outputRel) || norm(clean).startsWith(norm(outputRel) + "/"))) {
    return false;
  }
  if (parts.some(part => norm(part) === ".git")) return false;
  const nmIndex = parts.findIndex(part => norm(part) === "node_modules");
  if (nmIndex === -1) return true;
  if (nmIndex > 0) return false;
  const after = parts.slice(1);
  if (!after.length) return false;
  if (after.length === 1 && norm(after[0]) === ".package-lock.json") return true;
  if (!packageParts) return false;
  return after.length >= packageParts.length && packageParts.every((part, index) => norm(after[index]) === norm(part));
}

function isRelevantExternalPath(filename, { externalRoot, realOutput }) {
  if (filename == null) return true;
  const clean = String(filename).replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!clean) return false;
  const parts = clean.split("/").filter(Boolean);
  if (parts.some(part => norm(part) === ".git")) return false;
  if (realOutput) {
    const outRel = insideRelative(externalRoot, realOutput);
    if (outRel && (norm(clean) === norm(outRel) || norm(clean).startsWith(norm(outRel) + "/"))) return false;
  }
  return true;
}

export async function watchLibrary(folder, convertOnce, { output, packageName, onResult, onError, signal } = {}) {
  if (typeof convertOnce !== "function") {
    throw Object.assign(new Error("convertOnce must be a function."), { code: "invalid-input" });
  }
  if (typeof folder !== "string" || !folder.trim()) {
    throw Object.assign(new Error("Watch folder must be a valid path."), { code: "invalid-input" });
  }
  if (signal?.aborted) return;

  const root = realpathSync.native(folder);
  if (!statSync(root).isDirectory()) {
    throw Object.assign(new Error("Watch folder must be a directory."), { code: "invalid-input" });
  }

  const realOutput = output ? resolveRealMaybeMissing(output) : null;
  const outputRel = realOutput ? insideRelative(root, realOutput) : null;
  const packageParts = typeof packageName === "string" && packageName.trim()
    ? packageName.trim().split("/").filter(Boolean)
    : null;

  let rootWatcher = null;
  let externalWatcher = null;
  let externalTarget = null;
  let timer = null;
  let running = false;
  let pending = false;
  let aborted = false;
  let resolveDone = null;

  const reportError = async error => {
    if (aborted) return;
    try {
      await onError?.(error);
    } catch {
      // Errors thrown by onError must not terminate the watch loop.
    }
  };

  function closeExternalWatcher() {
    if (externalWatcher) {
      try {
        externalWatcher.close();
      } catch {
        // Ignore close errors during cleanup or reinstall.
      }
      externalWatcher = null;
      externalTarget = null;
    }
  }

  function cleanup() {
    if (aborted) return;
    aborted = true;
    pending = false;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (rootWatcher) {
      try {
        rootWatcher.close();
      } catch {
        // Ignore close errors during cleanup.
      }
      rootWatcher = null;
    }
    closeExternalWatcher();
    signal?.removeEventListener("abort", onAbort);
  }

  function finish() {
    const done = resolveDone;
    resolveDone = null;
    done?.();
  }

  function onAbort() {
    cleanup();
    if (!running) finish();
  }

  function schedule() {
    if (aborted) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (aborted) return;
      if (running) {
        pending = true;
        return;
      }
      void runConversion();
    }, DEBOUNCE_MS);
  }

  function syncExternalPackageWatcher(isStartup = false) {
    if (!packageParts || aborted) return;
    const pkgPath = join(root, "node_modules", ...packageParts);
    let target = null;
    try {
      if (existsSync(pkgPath) && statSync(pkgPath).isDirectory()) {
        const realPkg = realpathSync.native(pkgPath);
        if (norm(realPkg) !== norm(root) && insideRelative(root, realPkg) === null) target = realPkg;
      }
    } catch (error) {
      if (isStartup) throw error;
      closeExternalWatcher();
      return;
    }
    if (target && externalTarget && norm(target) === norm(externalTarget)) return;
    closeExternalWatcher();
    if (!target) return;
    try {
      externalWatcher = watch(target, { recursive: true }, (_eventType, filename) => {
        if (aborted) return;
        if (isRelevantExternalPath(filename, { externalRoot: target, realOutput })) schedule();
      });
      externalTarget = target;
      externalWatcher.on("error", error => {
        closeExternalWatcher();
        void reportError(error);
      });
    } catch (error) {
      if (isStartup) throw error;
      void reportError(error);
    }
  }

  async function runConversion() {
    if (aborted || running) return;
    running = true;
    pending = false;
    try {
      const result = await convertOnce();
      if (!aborted) await onResult?.(result);
    } catch (error) {
      await reportError(error);
    } finally {
      running = false;
      if (aborted) {
        finish();
      } else if (pending && timer === null) {
        pending = false;
        void runConversion();
      }
    }
  }

  try {
    syncExternalPackageWatcher(true);
    rootWatcher = watch(root, { recursive: true }, (_eventType, filename) => {
      if (aborted) return;
      if (!isRelevantRootPath(filename, { outputRel, packageParts })) return;
      if (packageParts) syncExternalPackageWatcher(false);
      schedule();
    });
    rootWatcher.on("error", error => {
      void reportError(error);
    });
  } catch (error) {
    cleanup();
    throw error;
  }

  const done = new Promise(resolvePromise => {
    resolveDone = resolvePromise;
  });
  signal?.addEventListener("abort", onAbort, { once: true });
  void runConversion();
  await done;
}
