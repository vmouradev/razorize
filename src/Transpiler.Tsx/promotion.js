import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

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

function previousFiles(target, lockFile) {
  const bytes = read(target, lockFile);
  if (!bytes) return new Map();
  try {
    const { files } = JSON.parse(bytes.toString("utf8"));
    return new Map(files.map(({ path, sha256 }) => {
      if (!path.split("/").every(part => /^[^\\/:]+$/.test(part) && !/^\.+$/.test(part)) || !/^[0-9a-f]{64}$/.test(sha256)) {
        throw new Error();
      }
      return [path, sha256];
    }));
  } catch {
    throw Object.assign(new Error("The manifest of the previous conversion is not valid."), { code: "invalid-manifest" });
  }
}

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
  for (const [path, bytes] of files) {
    if (path === lockFile) continue;
    const current = read(target, path);
    if (!current || digest(current) === digest(bytes)) continue;
    const expected = known.get(path.toLowerCase());
    if (!expected) conflicts.push({ code: "manual-file", source: path, message: "This file was not created by the converter." });
    else if (digest(current) !== expected) conflicts.push({ code: "edited-file", source: path, message: "This generated file was edited." });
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
  return { conflicts, stale };
}

function replace(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + ".transpiler-tmp";
  try {
    writeFileSync(temporary, bytes, { flag: "wx" });
    renameSync(temporary, path);
  } catch (error) {
    if (error.code !== "EEXIST") rmSync(temporary, { force: true });
    throw error;
  }
}

export function promote(target, files, stale, lockFile) {
  const done = [];
  const order = [...files.keys()].filter(path => path !== lockFile);
  function change(path, bytes) {
    const before = read(target, path);
    if (before && bytes && before.equals(bytes)) return;
    if (bytes) replace(join(target, path), bytes);
    else rmSync(join(target, path));
    done.push([path, before]);
  }
  try {
    for (const path of order) change(path, files.get(path));
    for (const path of stale) change(path, null);
    change(lockFile, files.get(lockFile));
  } catch (error) {
    const lost = [];
    for (const [path, before] of done.reverse()) {
      try {
        if (before) replace(join(target, path), before);
        else rmSync(join(target, path), { force: true });
      } catch {
        lost.push(path);
      }
    }
    const state = lost.length ? `Some files could not be restored: ${lost.join(", ")}.` : "The previous version was restored.";
    throw Object.assign(new Error(`Unable to write the library (${error.code ?? error.message}). ${state}`), { code: "promotion-failed" });
  }
}
