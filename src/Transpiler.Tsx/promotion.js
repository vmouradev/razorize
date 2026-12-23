import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { diff } from "./changes.js";

const updateFolder = ".transpiler-update";
const journalFile = "journal.json";
const isSafe = path => typeof path === "string" && path.split("/").every(part => /^[^\\/:]+$/.test(part) && !/^\.+$/.test(part));
const isHash = value => /^[0-9a-f]{64}$/.test(value);

// Git may rewrite line endings in a checkout, so text hashes ignore them.
export function digest(bytes) {
  const content = bytes.includes(0) ? bytes : Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
  return createHash("sha256").update(content).digest("hex");
}

function read(target, path) {
  let current = target;
  const parts = path.split("/");
  for (const [index, part] of ["", ...parts].entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return null;
    const isLast = index === parts.length;
    if (stat.isSymbolicLink() || (isLast ? !stat.isFile() : !stat.isDirectory())) {
      throw Object.assign(new Error(`'${path}' is blocked by a link or another kind of file.`), { code: "invalid-output" });
    }
  }
  return readFileSync(current);
}

export function readManifest(target, lockFile) {
  const bytes = read(target, lockFile);
  if (!bytes) return null;
  try {
    const manifest = JSON.parse(bytes.toString("utf8"));
    if (!manifest.files.every(({ path, sha256 }) => isSafe(path) && isHash(sha256))) throw new Error();
    return manifest;
  } catch {
    throw Object.assign(new Error("The manifest of the previous conversion is not valid."), { code: "invalid-manifest" });
  }
}

const previousFiles = (target, lockFile) => new Map((readManifest(target, lockFile)?.files ?? []).map(({ path, sha256 }) => [path, sha256]));

export function generatedFiles(target, lockFile) {
  const files = new Map();
  for (const [path, hash] of previousFiles(target, lockFile)) {
    const bytes = read(target, path);
    if (!bytes || digest(bytes) !== hash) {
      throw Object.assign(new Error(`Generated file '${path}' ${bytes ? "was edited" : "is missing"}. Convert the library again.`), { code: "library-changed" });
    }
    files.set(path, bytes);
  }
  if (!files.size) throw Object.assign(new Error("The folder has no converted library."), { code: "invalid-library" });
  return files;
}

export function planPromotion(target, files, lockFile) {
  const previous = previousFiles(target, lockFile);
  const known = new Map([...previous].map(([path, hash]) => [path.toLowerCase(), hash]));
  const conflicts = [];
  const added = [];
  const changed = [];
  for (const [path, bytes] of files) {
    if (path === lockFile) continue;
    const current = read(target, path);
    if (!current) {
      added.push(path);
      continue;
    }
    if (digest(current) === digest(bytes)) continue;
    const difference = diff(current, bytes);
    changed.push({ path, diff: difference });
    const expected = known.get(path.toLowerCase());
    if (!expected) conflicts.push({ code: "manual-file", source: path, message: "This file was not created by the converter.", diff: difference });
    else if (digest(current) !== expected) conflicts.push({ code: "edited-file", source: path, message: "This generated file was edited.", diff: difference });
  }
  const names = new Set([...files.keys()].map(path => path.toLowerCase()));
  const stale = [];
  for (const [path, hash] of previous) {
    if (names.has(path.toLowerCase())) continue;
    const current = read(target, path);
    if (!current) continue;
    if (digest(current) === hash) stale.push(path);
    else conflicts.push({ code: "edited-file", source: path, message: "This generated file was edited and is no longer produced." });
  }
  const lock = files.has(lockFile) && read(target, lockFile);
  const isUnchanged = !added.length && !changed.length && !stale.length && !conflicts.length && Boolean(lock) && digest(lock) === digest(files.get(lockFile));
  return { conflicts, stale, added, changed, isUnchanged };
}

function store(path, bytes) {
  writeFileSync(path, bytes, { flag: "wx", flush: true });
}

export function hasPendingUpdate(target) {
  return Boolean(lstatSync(join(target, updateFolder), { throwIfNoEntry: false }));
}

// shortcut: two conversions into the same folder at the same time are not detected, add a process lock if that is needed.
export function recover(target) {
  const folder = join(target, updateFolder);
  const stat = lstatSync(folder, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || !readdirSync(folder).every(name => /^(?:\d+\.(?:old|new)|journal\.(?:json|new))$/.test(name))) {
    throw Object.assign(new Error(`'${updateFolder}' was not created by the converter.`), { code: "invalid-output" });
  }
  const journal = lstatSync(join(folder, journalFile), { throwIfNoEntry: false });
  const lost = [];
  let isRestored = false;
  if (journal) {
    let files;
    try {
      ({ files } = JSON.parse(readFileSync(join(folder, journalFile), "utf8")));
      if (!files.every(({ path, before, after }) => isSafe(path) && [before, after].every(value => value === null || isHash(value)))) throw new Error();
    } catch {
      throw Object.assign(new Error("The record of the interrupted update is not valid."), { code: "invalid-manifest" });
    }
    const stateOf = path => {
      const bytes = read(target, path);
      return bytes ? digest(bytes) : null;
    };
    for (const [index, { path, before, after }] of [...files.entries()].reverse()) {
      try {
        if (before === after || stateOf(path) !== after) continue;
        if (before === null) rmSync(join(target, path));
        else {
          const backup = join(folder, `${index}.old`);
          if (digest(readFileSync(backup)) !== before) throw new Error();
          mkdirSync(dirname(join(target, path)), { recursive: true });
          rmSync(join(folder, `${index}.new`), { force: true });
          store(join(folder, `${index}.new`), readFileSync(backup));
          renameSync(join(folder, `${index}.new`), join(target, path));
        }
        isRestored = true;
      } catch {
        lost.push(path);
      }
    }
  }
  if (lost.length) {
    throw Object.assign(new Error(`Some files could not be restored: ${lost.join(", ")}. The copies are in '${updateFolder}'.`), { code: "promotion-failed" });
  }
  rmSync(join(folder, journalFile), { force: true });
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  return isRestored;
}

export function promote(target, files, stale, lockFile) {
  const folder = join(target, updateFolder);
  const order = [...[...files.keys()].filter(path => path !== lockFile), ...stale, lockFile];
  let hasFolder = false;
  try {
    mkdirSync(target, { recursive: true });
    mkdirSync(folder);
    hasFolder = true;
    const changes = order.map(path => ({ path, before: read(target, path), after: files.get(path) ?? null }))
      .filter(({ before, after }) => !(before && after && before.equals(after)));
    for (const [index, { before }] of changes.entries()) if (before) store(join(folder, `${index}.old`), before);
    const hashOf = bytes => bytes && digest(bytes);
    store(join(folder, "journal.new"), JSON.stringify({ files: changes.map(({ path, before, after }) => ({ path, before: hashOf(before), after: hashOf(after) })) }));
    renameSync(join(folder, "journal.new"), join(folder, journalFile));
    for (const [index, { path, after }] of changes.entries()) {
      if (after) {
        mkdirSync(dirname(join(target, path)), { recursive: true });
        store(join(folder, `${index}.new`), after);
        renameSync(join(folder, `${index}.new`), join(target, path));
      } else rmSync(join(target, path));
    }
  } catch (error) {
    let state = "The previous version was restored.";
    try {
      if (hasFolder) recover(target);
    } catch (failure) {
      state = failure.message;
    }
    throw Object.assign(new Error(`Unable to write the library (${error.code ?? error.message}). ${state}`), { code: "promotion-failed" });
  }
  rmSync(join(folder, journalFile), { force: true });
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
