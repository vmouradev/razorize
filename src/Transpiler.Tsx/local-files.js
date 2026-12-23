import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

const extensions = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".vue", ".svelte", ".html", ".css"];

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
  const root = realpathSync.native(folder);
  const id = path => relative(root, path).split(sep).join("/");

  const listings = new Map();
  function names(directory) {
    if (!listings.has(directory)) listings.set(directory, new Set(readdirSync(directory)));
    return listings.get(directory);
  }

  function insideRoot(path) {
    const name = relative(root, path);
    if (isAbsolute(name) || name === ".." || name.startsWith(".." + sep) || join(root, name) !== path) fail("outside-root");
    return name;
  }

  // Check every component before opening files, including configuration and manifests.
  function kind(path) {
    const name = insideRoot(path);
    if (!name) return "directory";
    let current = root;
    for (const part of name.split(sep)) {
      if (!names(current).has(part)) return;
      current = join(current, part);
      const stat = lstatSync(current, { throwIfNoEntry: false });
      if (!stat) return;
      if (stat.isSymbolicLink()) fail("outside-root");
      if (stat.isFile()) return current === path ? "file" : undefined;
      if (!stat.isDirectory()) fail("unsupported-file");
    }
    return "directory";
  }

  const file = path => kind(path) === "file";

  function checkedResolve(directory, request) {
    const destination = resolve(directory, request);
    insideRoot(destination);
    if (kind(directory) !== "directory") return;
    for (const parent of request.matchAll(/[\\/]\.\.(?=[\\/]|$)/g)) {
      const prefix = resolve(directory, request.slice(0, parent.index));
      if (kind(prefix) !== "directory") return;
    }
    return destination;
  }

  function config(path) {
    if (!file(path)) return {};
    const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(path, "utf8"));
    if (error || !config || typeof config !== "object") fail("invalid-config");
    return config;
  }

  const manifest = config(join(root, "package.json"));
  const options = config(join(root, "tsconfig.json")).compilerOptions ?? {};
  const base = checkedResolve(root, options.baseUrl ?? ".");
  const aliases = Object.entries(options.paths ?? {}).sort(([a], [b]) => b.length - a.length);

  function single(paths) {
    const found = paths.filter(file);
    const scripts = found.filter(path => !/\.(?:css|html)$/.test(path));
    const candidates = scripts.length ? scripts : found;
    if (candidates.length > 1) fail("ambiguous-module");
    return candidates[0];
  }

  function find(directory, request) {
    if (!directory) return;
    const path = checkedResolve(directory, request);
    if (!path) return;
    if (path === root || /(?:^|[\\/])\.{0,2}$/.test(request)) {
      return single(extensions.map(ext => join(path, "index" + ext)));
    }
    if (file(path)) return path;
    const stem = path.replace(/\.jsx?$/, "");
    const sources = request.endsWith(".js") ? [stem + ".ts", stem + ".tsx"] :
      request.endsWith(".jsx") ? [stem + ".tsx"] : [];
    const conventional = [path, join(path, "index")].flatMap(name => extensions.map(ext => name + ext));
    return single([...sources, ...conventional]);
  }

  function locate(from, specifier) {
    if (/^(?:[a-z][\w+.-]*:|[\\/]{2})/i.test(specifier)) fail("remote-import");
    if (isAbsolute(specifier) || specifier.includes("\\")) fail("outside-root");
    const dir = dirname(from);
    if (specifier.startsWith(".")) return { path: find(dir, specifier) };

    for (const [pattern, targets] of aliases) {
      const [prefix, suffix] = pattern.split("*");
      if (suffix === undefined ? pattern !== specifier :
        !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
      const value = specifier.slice(prefix.length, specifier.length - (suffix?.length ?? 0));
      for (const target of targets) {
        const path = find(base, target.replace("*", () => value));
        if (path) return { path };
      }
    }
    if (options.baseUrl) {
      const path = find(base, specifier);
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
        return { path: find(dirName, entryPoint(pkg, subpath)), name, version: pkg.version };
      }
      if (!relative(root, parent) || dirname(parent) === parent) break;
    }
    return {};
  }

  function owner(path) {
    let directory = dirname(path);
    while (directory !== root && !file(join(directory, "package.json"))) directory = dirname(directory);
    if (directory === root) return null;
    const { name, version } = config(join(directory, "package.json"));
    return name && version ? { name, version, path: relative(directory, path).split(sep).join("/") } : null;
  }

  return {
    id, locate, manifest, owner,
    entry: find(root, entryPoint(manifest)),
    read: path => readFileSync(path)
  };
}
