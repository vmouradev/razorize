import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const extensions = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".vue", ".html", ".css"];

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function entryPoint(manifest, subpath = ".") {
  const exports = manifest.exports;
  if (exports === undefined) return subpath === "." ? manifest.module ?? manifest.main ?? "index" : subpath;
  let target = Object.hasOwn(exports ?? {}, subpath) ? exports[subpath] : subpath === "." ? exports : undefined;
  let capture;
  if (target === undefined && exports && typeof exports === "object") {
    const patterns = Object.keys(exports).filter(key => key.includes("*"))
      .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
    for (const pattern of patterns) {
      const [prefix, suffix] = pattern.split("*");
      if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
      capture = subpath.slice(prefix.length, subpath.length - suffix.length);
      if (!capture || capture.split("/").some(part => part === ".." || part === ".")) continue;
      target = exports[pattern];
      break;
    }
  }
  const path = typeof target === "string" ? target : target?.import ?? target?.default;
  if (typeof path !== "string") fail("unexported-path");
  return capture ? path.replaceAll("*", () => capture) : path;
}

export function localFiles(folder) {
  if (/^[\\/]{2}/.test(folder)) fail("outside-root");
  const root = realpathSync(folder);
  const id = path => relative(root, path).split(sep).join("/");

  // Check every component before opening files, including configuration and manifests.
  function file(path) {
    const name = relative(root, path);
    if (isAbsolute(name) || name === ".." || name.startsWith(".." + sep)) fail("outside-root");
    let current = root;
    for (const part of name.split(sep)) {
      current = join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat) return false;
      if (stat.isSymbolicLink()) fail("outside-root");
      if (stat.isFile()) return current === path;
      if (!stat.isDirectory()) fail("unsupported-file");
    }
    return false;
  }

  function config(path) {
    if (!file(path)) return {};
    const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(path, "utf8"));
    if (error || !config || typeof config !== "object") fail("invalid-config");
    return config;
  }

  const manifest = config(join(root, "package.json"));
  const options = config(join(root, "tsconfig.json")).compilerOptions ?? {};
  const base = resolve(root, options.baseUrl ?? ".");
  const aliases = Object.entries(options.paths ?? {}).sort(([a], [b]) => b.length - a.length);

  function find(path) {
    if (file(path)) return path;
    const candidates = [path, join(path, "index")]
      .flatMap(stem => extensions.map(ext => stem + ext)).filter(file);
    if (candidates.length > 1) fail("ambiguous-module");
    return candidates[0];
  }

  function locate(from, specifier) {
    if (/^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(specifier)) fail("remote-import");
    if (isAbsolute(specifier) || specifier.includes("\\")) fail("outside-root");
    const dir = dirname(from);
    if (specifier.startsWith(".")) return { path: find(resolve(dir, specifier)) };

    for (const [pattern, targets] of aliases) {
      const [prefix, suffix] = pattern.split("*");
      if (suffix === undefined ? pattern !== specifier :
        !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
      const value = specifier.slice(prefix.length, specifier.length - (suffix?.length ?? 0));
      for (const target of targets) {
        const path = find(resolve(base, target.replace("*", () => value)));
        if (path) return { path };
      }
    }
    if (options.baseUrl) {
      const path = find(resolve(base, specifier));
      if (path) return { path };
    }

    const parts = specifier.split("/");
    const name = parts.splice(0, specifier.startsWith("@") ? 2 : 1).join("/");
    const subpath = parts.length ? "./" + parts.join("/") : ".";
    for (let parent = dir; ; parent = dirname(parent)) {
      const dirName = join(parent, "node_modules", name);
      const metadata = join(dirName, "package.json");
      if (file(metadata)) {
        const pkg = config(metadata);
        return { path: find(resolve(dirName, entryPoint(pkg, subpath))), name, version: pkg.version };
      }
      if (!relative(root, parent) || dirname(parent) === parent) break;
    }
    return {};
  }

  return {
    id, locate, manifest,
    entry: find(resolve(root, entryPoint(manifest))),
    read: path => readFileSync(path)
  };
}
