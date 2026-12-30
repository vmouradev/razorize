import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describeChanges } from "./changes.js";
import { digest, generatedFiles, hasPendingUpdate, readManifest } from "./promotion.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const native = { readFileSync: fs.readFileSync, existsSync: fs.existsSync, statSync: fs.statSync, lstatSync: fs.lstatSync, readdirSync: fs.readdirSync, realpathSync: fs.realpathSync };
const hash = value => createHash("sha256").update(value).digest("hex");
const isInside = (parent, path) => { const name = relative(parent, path); return !isAbsolute(name) && name !== ".." && !name.startsWith(".." + sep); };

export function cacheFolder(env = process.env, platform = process.platform, home = homedir()) {
  if (platform === "win32" && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, "razorize", "cache");
  return join(env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : join(home, ".cache"), "razorize");
}

const kindOf = stat => !stat ? "none" : stat.isSymbolicLink() ? "link" : stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "other";

// Each fact is something the conversion asked the disk, and the answer it must still get.
const facts = {
  kind(path) {
    const kind = kindOf(native.lstatSync(path, { throwIfNoEntry: false }));
    return kind === "link" ? `link ${native.realpathSync(path)} ${kindOf(native.statSync(path, { throwIfNoEntry: false }))}` : kind;
  },
  bytes: path => hash(native.readFileSync(path)),
  utf8: path => hash(native.readFileSync(path, "utf8")),
  names: path => hash(JSON.stringify(native.readdirSync(path).sort())),
  tree: path => hash(JSON.stringify(native.readdirSync(path, { recursive: true }).sort()))
};

function ask(name, path) {
  try {
    return facts[name](path);
  } catch (error) {
    return "error " + error.code;
  }
}

let isTracing = false;

// Records what a conversion reads, and what it looks for and does not find, without a change in each reader.
async function trace(isIgnored, body) {
  const seen = new Map();
  const add = (name, path, answer) => {
    const key = name + "\0" + path;
    if (!seen.has(key)) seen.set(key, [name, path, answer ?? ask(name, path)]);
  };
  const watch = (name, after) => {
    const own = native[name];
    const watched = (path, ...rest) => {
      const place = typeof path === "string" ? resolve(path) : path instanceof URL ? fileURLToPath(path) : null;
      const isSeen = place !== null && !isIgnored(place);
      if (isSeen) add("kind", place);
      const value = own(path, ...rest);
      if (isSeen) after?.(place, value, rest[0]);
      return value;
    };
    fs[name] = Object.assign(watched, own);
  };
  watch("existsSync");
  watch("statSync");
  watch("lstatSync");
  watch("realpathSync");
  const real = fs.realpathSync.native;
  fs.realpathSync.native = (path, ...rest) => { if (typeof path === "string" && !isIgnored(resolve(path))) add("kind", resolve(path)); return real(path, ...rest); };
  watch("readFileSync", (path, value) => add(typeof value === "string" ? "utf8" : "bytes", path, hash(value)));
  watch("readdirSync", (path, _, options) => add(options?.recursive ? "tree" : "names", path));
  syncBuiltinESMExports();
  isTracing = true;
  try {
    return { result: await body(), facts: [...seen.values()] };
  } finally {
    Object.assign(fs, native);
    syncBuiltinESMExports();
    isTracing = false;
  }
}

export function openCache({ root, target, lockFile, options, rules, tools, isEnabled = true, folder = cacheFolder() }) {
  const entry = join(folder, hash(JSON.stringify([root, target])));
  const settings = hash(JSON.stringify([1, options, rules, tools]));
  const ignored = [target, folder, repository, tmpdir(), native.realpathSync.native(tmpdir())];
  const isIgnored = path => !isInside(root, path) && ignored.some(item => isInside(item, path));

  function read(path) {
    try {
      const value = JSON.parse(native.readFileSync(path, "utf8"));
      return value.settings === settings ? value : null;
    } catch {
      return null;
    }
  }

  // A cache that cannot be written only makes the next conversion slower.
  function write(path, value) {
    const draft = `${path}.${randomUUID()}`;
    try {
      fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      fs.writeFileSync(draft, JSON.stringify({ settings, ...value }), { flag: "wx", mode: 0o600 });
      fs.renameSync(draft, path);
    } catch {
      try { fs.rmSync(draft, { force: true }); } catch { /* The folder is not available. */ }
    }
  }

  const manifestHash = () => digest(native.readFileSync(join(target, lockFile)));

  function reuse() {
    const known = read(entry + ".json");
    try {
      if (!known || hasPendingUpdate(target) || manifestHash() !== known.manifest) return null;
      if (!known.facts.every(([name, path, answer]) => ask(name, path) === answer)) return null;
      generatedFiles(target, lockFile);
      const manifest = readManifest(target, lockFile);
      return { ...known.result, removed: [], changes: { ...describeChanges(manifest, manifest, new Map(), new Set()), files: { added: [], changed: [], removed: [] } } };
    } catch {
      return null;
    }
  }

  return {
    async convert(run) {
      if (!isEnabled || isTracing) return run();
      const known = reuse();
      if (known) return known;
      const { result, facts: seen } = await trace(isIgnored, run);
      if (result.isPromoted) {
        const { isRecovered, changes, removed, ...stable } = result;
        try {
          write(entry + ".json", { manifest: manifestHash(), facts: seen, result: stable });
        } catch { /* The output changed again, so there is nothing to store. */ }
      }
      return result;
    },
    compile(build) {
      if (!isEnabled) return build;
      return files => {
        const content = hash(JSON.stringify([...files].filter(([path]) => path !== lockFile).map(([path, bytes]) => [path, hash(bytes)]).sort(([a], [b]) => a < b ? -1 : 1)));
        if (read(entry + ".build")?.content === content) return [];
        const failures = build(files);
        if (!failures.length) write(entry + ".build", { content });
        return failures;
      };
    }
  };
}
