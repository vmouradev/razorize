import cp from "node:child_process";
import fs from "node:fs";
import { dirname, join, resolve, parse, sep } from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { parse as parseMarkup } from "parse5";
import { entriesSync } from "tar";
import { inventory } from "./inventory.js";
import { readReactComponents } from "./react-reader.js";

const MiB = 1024 * 1024;
const maxBytes = 64 * MiB;
const maxFiles = 8000;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const number = "(?:0|[1-9][0-9]*)";
const identifier = "(?:" + number + "|[0-9]*[a-zA-Z-][a-zA-Z0-9-]*)";
const exact = new RegExp("^" + [number, number, number].join("\\.") +
  "(?:-" + identifier + "(?:\\." + identifier + ")*)?$");

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function https(raw) {
  if (typeof raw !== "string" || !/^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/.test(raw) ||
      /[\s\\\x00-\x1f]|%(?:2e|2f|5c)|\/\.{1,2}(?:\/|$)/i.test(raw)) fail("invalid-origin");
  let url;
  try { url = new URL(raw); } catch { fail("invalid-origin"); }
  if (url.username || url.password || !url.hostname) fail("invalid-origin");
  return url;
}

function normalize(request) {
  if (request?.kind === "git") {
    const { url, commit } = request;
    if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit)) fail("invalid-origin");
    return { kind: "git", url: https(url).href, commit };
  }
  if (request?.kind !== "npm") fail("invalid-origin");
  const { name, version, registry = "https://registry.npmjs.org/" } = request;
  if (typeof name !== "string" || name.length > 214 ||
      !/^(?:@[a-z0-9-][a-z0-9._-]*\/)?[a-z0-9-][a-z0-9._-]*$/.test(name) ||
      typeof version !== "string" || version.length > 256 || !exact.test(version)) fail("invalid-origin");
  return { kind: "npm", registry: https(registry).href.replace(/\/?$/, "/"), name, version };
}

function safePath(path) {
  const parts = path.split("/");
  if (parts.length > 64 || path.length > 1024 || parts.some(part =>
    !part || part === "." || /[. ]$|[\x00-\x1f\\:*?"<>|~\ufffd]/.test(part) ||
    /^(?:\.git|con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))) fail("unsafe-entry");
  return parts;
}

function store(folder) {
  const seen = new Map();
  let bytes = 0;
  return (path, data) => {
    const parts = safePath(path);
    let current = folder;
    for (let i = 0; i < parts.length; i++) {
      current = join(current, parts[i]);
      const key = current.normalize("NFC").toLowerCase();
      const isFile = data !== undefined && i === parts.length - 1;
      if (seen.has(key)) {
        if (isFile || seen.get(key) !== current) fail("unsafe-entry");
        continue;
      }
      if (seen.size >= maxFiles) fail("source-too-large");
      if (isFile) {
        bytes += data.length;
        if (bytes > maxBytes) fail("source-too-large");
        fs.writeFileSync(current, data, { flag: "wx", mode: 0o600 });
      } else fs.mkdirSync(current, { mode: 0o700 });
      seen.set(key, isFile ? null : current);
    }
  };
}

async function download(url, max) {
  const res = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000) });
  if (!res.ok || !res.body) fail("download-failed");
  const chunks = [];
  let size = 0;
  for await (const bytes of res.body) {
    size += bytes.length;
    if (size > max) fail("source-too-large");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

async function npmSource(origin, put) {
  const { registry, name, version } = origin;
  const endpoint = registry + name.replace("/", "%2F") + "/" + version;
  const pkg = JSON.parse((await download(endpoint, MiB)).toString());
  if (pkg?.name !== name || pkg.version !== version) fail("revision-mismatch");
  const url = https(pkg.dist?.tarball);
  if (url.origin !== new URL(registry).origin) fail("invalid-origin");
  const integrity = pkg.dist.integrity;
  if (typeof integrity !== "string" || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) fail("missing-integrity");
  const compressed = await download(url.href, 16 * MiB);
  if ("sha512-" + createHash("sha512").update(compressed).digest("base64") !== integrity) fail("integrity-mismatch");
  const tar = gunzipSync(compressed, { maxOutputLength: maxBytes });
  for (const entry of entriesSync(tar, { strict: true, win32: false })) {
    const isDirectory = entry.type === "Directory";
    if ((!isDirectory && entry.type !== "File") || entry.linkpath || entry.invalid || entry.unsupported ||
        entry.header.path.includes("\\") || !entry.path.startsWith("package/")) fail("unsafe-entry");
    const path = entry.path.slice(8);
    if (!isDirectory) put(path, entry.bytes());
    else if (path) put(path.replace(/\/$/, ""));
  }
  return { ...origin, integrity, archive: url.href };
}

function gitSource(origin, put, work) {
  const { commit, url } = origin;
  const repo = join(work, "objects.git");
  const blank = join(work, "empty");
  fs.mkdirSync(repo);
  fs.mkdirSync(blank);
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: blank, XDG_CONFIG_HOME: blank,
    GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_NO_REPLACE_OBJECTS: "1" };
  function run(args, input) {
    try {
      return cp.execFileSync("git", ["-c", "credential.helper=", "-c", "http.followRedirects=false",
        "-c", "core.hooksPath=" + blank, ...args], { env, cwd: repo, input, windowsHide: true,
          stdio: ["pipe","pipe","pipe"], timeout: 90000, maxBuffer: maxBytes + 2 * MiB });
    } catch { fail("git-failed"); }
  }
  run(["init","--bare","--template=" + blank]);
  run(["-c","fetch.fsckObjects=true","fetch","--depth=1","--no-tags","--no-recurse-submodules",url,commit]);
  if (run(["rev-parse","FETCH_HEAD^{commit}"]).toString().trim() !== commit) fail("revision-mismatch");
  const tree = run(["rev-parse",commit + "^{tree}"]).toString().trim();
  const records = run(["ls-tree","-rzl",commit]).toString().split("\0").filter(Boolean);
  if (records.length > maxFiles) fail("source-too-large");
  let total = 0;
  const files = records.map(record => {
    const match = /^100(?:644|755) blob ([a-f0-9]{40}) +(\d+)\t(.+)$/s.exec(record);
    if (!match) fail("unsafe-entry");
    const [, id, size, path] = match;
    safePath(path);
    total += Number(size);
    if (total > maxBytes) fail("source-too-large");
    return { id, size: Number(size), path };
  });
  const batch = run(["cat-file","--batch"], files.map(f => f.id + "\n").join(""));
  let offset = 0;
  for (const {id, size, path} of files) {
    const header = id + " blob " + size + "\n";
    if (batch.toString("ascii",offset,offset + header.length) !== header) fail("integrity-mismatch");
    offset += header.length;
    const data = batch.subarray(offset,offset + size);
    if (createHash("sha1").update("blob " + size + "\0").update(data).digest("hex") !== id) fail("integrity-mismatch");
    put(path,data);
    offset += size + 1;
  }
  fs.rmSync(repo,{recursive:true,force:true});
  fs.rmdirSync(blank);
  return { ...origin, tree };
}

function validatePath(path, isFile = false, createDirectories = false) {
  if (/^[\\/]{2}/.test(path)) fail("unsafe-entry");
  const root = parse(path).root;
  let current = root;
  for (const part of path.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: !createDirectories });
    if (!stat) {
      fs.mkdirSync(current, { mode: 0o700 });
      continue;
    }
    if (stat.isSymbolicLink() || (isFile && current === path
      ? !stat.isFile() || stat.nlink !== 1
      : !stat.isDirectory())) fail("unsafe-entry");
  }
}

function snapshot(folder) {
  const files = [];
  let size = 0;
  let count = 0;
  function visit(dir, prefix) {
    for (const name of fs.readdirSync(dir).sort()) {
      const path = prefix + name;
      safePath(path);
      if (++count > maxFiles) fail("source-too-large");
      const local = join(dir,name);
      const stat = fs.lstatSync(local);
      if (stat.isSymbolicLink()) fail("unsafe-entry");
      if (stat.isDirectory()) {
        files.push({ path: path + "/" });
        visit(local,path + "/");
      } else {
        if (!stat.isFile() || stat.nlink !== 1) fail("unsafe-entry");
        size += stat.size;
        if (size > maxBytes) fail("source-too-large");
        files.push({ path, bytes: stat.size, sha256: sha(fs.readFileSync(local)) });
      }
    }
  }
  validatePath(folder);
  visit(folder,"");
  return files;
}

function catalog(folder, origin) {
  const metadata = join(folder,"package.json");
  const pkg = fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata,"utf8")) : {};
  if (origin.kind === "npm" && (origin.name !== pkg.name || origin.version !== pkg.version)) fail("revision-mismatch");
  let report;
  try {
    report = inventory(folder);
  } catch (error) {
    if (error.code === "missing-entry") fail("no-exportable-source");
    throw error;
  }
  if (report.diagnostics.some(d => d.code === "outside-root")) fail("outside-root");
  const components = new Map();
  const exports = report.exports.filter(name => {
    const origins = report.origins[name];
    if (origins?.length !== 1) return false;
    const [[path, local]] = origins;
    if (report.modules.some(m => m.id === path && m.reader === "angular")) return true;
    if (!/\.(?:jsx|tsx|vue|svelte)$/.test(path)) return false;
    if (!components.has(path)) {
      const text = fs.readFileSync(join(folder,path),"utf8");
      let identifiers = [];
      if (/\.[jt]sx$/.test(path)) {
        try {
          identifiers = readReactComponents(text,path).components.map(c => c.exportName);
        } catch {
          return false;
        }
      } else {
        const body = text.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,"");
        if (path.endsWith(".vue") ? /<template\b/i.test(body) : /<[a-z][^>]*>/i.test(body)) identifiers = ["default"];
      }
      components.set(path,new Set(identifiers));
    }
    return components.get(path).has(local);
  });
  for (const mod of report.modules.filter(m => m.reader === "html")) {
    const html = fs.readFileSync(join(folder,mod.id),"utf8");
    const tree = parseMarkup(html,{sourceCodeLocationInfo:true});
    let isPage = false;
    let hasMarkup = false;
    let hasTemplate = false;
    function visit(node) {
      if (node.sourceCodeLocation && node.tagName) {
        if (node.tagName === "html") isPage = true;
        else if (node.tagName === "template") {
          hasTemplate = true;
          const id = node.attrs.find(attr => attr.name === "id")?.value;
          if (id && /^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) exports.push(id);
        } else if (!["script","style","link","meta","head","body","title"].includes(node.tagName)) hasMarkup = true;
      }
      for (const child of node.childNodes ?? []) visit(child);
    }
    visit(tree);
    if (!isPage && !hasTemplate && hasMarkup) exports.push(mod.id.split("/").pop().slice(0,-5));
  }
  if (!exports.length) fail("no-exportable-source");
  return { license: typeof pkg.license === "string" ? pkg.license : null,
    exports: [...new Set(exports)].sort(), entry: report.entry, packages: report.packages };
}

export function fetchCommand(kind, source, ...flags) {
  const allowed = new Map([
    ["git", ["--cache", "--commit"]],
    ["npm", ["--cache", "--version", "--registry"]],
    ["offline", ["--sha256"]]
  ]).get(kind);
  if (!allowed || !source || flags.length % 2) fail("option");
  const options = new Map();
  for (let i = 0; i < flags.length; i += 2) {
    const [key, value] = flags.slice(i, i + 2);
    if (!allowed.includes(key) || options.has(key) || !value || value.startsWith("--")) fail("option");
    options.set(key, value);
  }
  if (kind === "offline") {
    const sha256 = options.get("--sha256");
    if (!/^[a-f0-9]{64}$/.test(sha256)) fail("option");
    return openSource(source, { sha256 });
  }
  const cacheDir = options.get("--cache");
  if (!cacheDir || !options.has(allowed[1])) fail("option");
  const request = kind === "git"
    ? { kind, url: source, commit: options.get("--commit") }
    : { kind, name: source, version: options.get("--version"), registry: options.get("--registry") };
  return fetchSource(request, { cacheDir });
}

export async function fetchSource(request, { cacheDir }) {
  const origin = normalize(request);
  const root = resolve(cacheDir);
  validatePath(root, false, true);
  const work = fs.mkdtempSync(join(root,"source-"));
  try {
    const folder = join(work,"files");
    fs.mkdirSync(folder,{mode:0o700});
    const put = store(folder);
    const provenance = origin.kind === "git" ? gitSource(origin,put,work) : await npmSource(origin,put);
    const files = snapshot(folder);
    const manifest = { schemaVersion: 1, ...provenance, ...catalog(folder,origin), files };
    const manifestPath = join(work,"source.json");
    const bytes = JSON.stringify(manifest,null,2) + "\n";
    fs.writeFileSync(manifestPath,bytes,{flag:"wx",mode:0o600});
    return { manifestPath, sha256: sha(bytes), folder, manifest };
  } catch (error) {
    fs.rmSync(work,{recursive:true,force:true});
    throw error;
  }
}

export async function openSource(path, { sha256 }) {
  const manifestPath = resolve(path);
  validatePath(manifestPath,true);
  const bytes = fs.readFileSync(manifestPath);
  if (sha(bytes) !== sha256) fail("manifest-changed");
  const manifest = JSON.parse(bytes);
  if (manifest.schemaVersion !== 1) fail("invalid-manifest");
  normalize(manifest);
  const folder = join(dirname(manifestPath),"files");
  if (JSON.stringify(snapshot(folder)) !== JSON.stringify(manifest.files)) fail("content-changed");
  return { manifestPath, sha256, folder, manifest };
}
