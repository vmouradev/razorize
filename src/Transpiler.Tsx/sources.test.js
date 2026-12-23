import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { Header } from "tar";
import { fetchSource, openSource } from "./sources.js";

const npm = { kind: "npm", registry: "https://registry.test/v1/", name: "@ui/card", version: "1.0.0" };
const git = { kind: "git", url: "https://example.test/ui.git", commit: "1".repeat(40) };
const card = "export function Card(){return <button/>}";
function cli(...args) {
  const command = fileURLToPath(new URL("cli.js", import.meta.url));
  const { status, stdout } = cp.spawnSync(process.execPath, [command, "fetch", ...args], {
    encoding: "utf8", timeout: 30000, windowsHide: true
  });
  return { status, ...JSON.parse(stdout) };
}

test("fetch offline requires the previously recorded manifest digest", async t => {
  endpoint(t, tarball());
  const saved = await fetchSource(npm, cache(t));
  const result = cli("offline", saved.manifestPath, "--sha256", saved.sha256);
  assert.equal(result.status, 0);
  assert.equal(result.folder, saved.folder);
  assert.deepEqual(result.manifest.exports, ["Card"]);
  const changed = cli("offline", saved.manifestPath, "--sha256", "0".repeat(64));
  assert.equal(changed.status, 1);
  assert.equal(changed.diagnostics[0].code, "manifest-changed");
});

test("fetch rejects unpinned origins and duplicated flags before network access", () => {
  assert.equal(cli("npm", "lib", "--version", "latest", "--cache", ".").diagnostics[0].code, "invalid-origin");
  assert.equal(cli("git", git.url, "--commit", "main", "--cache", ".").diagnostics[0].code, "invalid-origin");
  assert.equal(cli("npm", "lib", "--version", "1.0.0", "--cache", ".", "--cache", ".").diagnostics[0].code, "option");
});
function cache(t) {
  const cacheDir = fs.mkdtempSync(join(tmpdir(), "source-test-"));
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  return { cacheDir };
}
function tarball(extra = {}, main = "index.tsx") {
  const files = {
    "package.json": JSON.stringify({ name: npm.name, version: npm.version, main, license: "MIT",
      scripts: { install: "exit 7", postinstall: "exit 9" } }),
    "index.tsx": card,
    ...extra
  };
  const blocks = [];
  for (const [name, content] of Object.entries(files)) {
    const bytes = Buffer.from(typeof content === "string" ? content : "");
    const h = new Header({ path: "package/" + name, size: bytes.length,
      type: typeof content === "string" ? "File" : content.type, linkpath: content.linkpath });
    h.encode();
    blocks.push(h.block, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
function endpoint(t, bytes, override = {}) {
  const tarball = npm.registry + "card.tgz";
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  return t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    if (String(url) === tarball) return new Response(bytes);
    assert.match(String(url), /^https:\/\/registry\.test\/v1\/(?:@|%40)ui%2[fF]card\/1\.0\.0$/);
    return Response.json({ name: npm.name, version: npm.version, dist: { tarball, integrity, ...override } });
  });
}
test("npm pins integrity, preserves nested files and reopens without requests", async t => {
  const options = cache(t);
  const requests = endpoint(t, tarball({ "node_modules/dep/package.json": '{"name":"dep","version":"2.0.0"}',
    "node_modules/dep/index.tsx": "export function Dep(){return <span/>}", "index.tsx": "export {Dep} from 'dep';" }));
  const saved = await fetchSource(npm, options);
  const restored = await openSource(saved.manifestPath, { sha256: saved.sha256 });
  assert.equal(requests.mock.callCount(), 2);
  assert.equal(restored.folder, saved.folder);
  assert.match(restored.manifest.integrity, /^sha512-/);
  assert.equal(restored.manifest.files.filter(f => f.sha256).length, 4);
  assert.equal(restored.manifest.files.filter(f => f.path.endsWith("/")).length, 2);
  assert.deepEqual(restored.manifest.exports, ["Dep"]);
  assert.equal(restored.manifest.license, "MIT");
});
test("local registry serves a scoped version and archive without any installation", async t => {
  const bytes = tarball();
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === "/v1/card.tgz") return res.end(bytes);
    res.end(JSON.stringify({ name:npm.name,version:npm.version,dist:{
      tarball: npm.registry + "card.tgz",
      integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64")
    }}));
  });
  server.listen(0,"127.0.0.1");
  t.after(() => server.close());
  await once(server,"listening");
  const local = "http://127.0.0.1:" + server.address().port;
  const transport = globalThis.fetch;
  t.mock.method(globalThis,"fetch",(url, options) => {
    assert.equal(new URL(url).origin,"https://registry.test");
    return transport(local + new URL(url).pathname, options);
  });
  const saved = await fetchSource(npm, cache(t));
  assert.deepEqual(saved.manifest.exports, ["Card"]);
  assert.deepEqual(requests, ["/v1/@ui%2Fcard/1.0.0","/v1/card.tgz"]);
});
test("rejects a nested import escaping the source root", async t => {
  endpoint(t, tarball({"index.tsx": "import '../outside.tsx'; " + card}));
  await assert.rejects(fetchSource(npm, cache(t)), {code:"outside-root"});
});
test("cache validation precedes creating directories below a link", async t => {
  const { cacheDir } = cache(t);
  const target = join(cacheDir, "real");
  fs.mkdirSync(target);
  fs.symlinkSync(target, join(cacheDir, "alias"), process.platform === "win32" ? "junction" : "dir");
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
  await assert.rejects(fetchSource(npm, { cacheDir: join(cacheDir, "alias", "new") }), { code: "unsafe-entry" });
  assert.deepEqual(fs.readdirSync(target), []);
});

test("edited files, extra files, hardlinks and edited manifests invalidate offline replay", async t => {
  endpoint(t, tarball());
  const saved = await fetchSource(npm, cache(t));
  const read = () => openSource(saved.manifestPath, { sha256: saved.sha256 });
  const path = join(saved.folder, "index.tsx");
  fs.writeFileSync(path, card + " ");
  await assert.rejects(read, { code: "content-changed" });
  fs.writeFileSync(path, card);
  fs.writeFileSync(join(saved.folder, "unexpected"), "extra");
  await assert.rejects(read, { code: "content-changed" });
  fs.unlinkSync(join(saved.folder, "unexpected"));
  fs.linkSync(path, join(saved.folder, "..", "hardlink"));
  await assert.rejects(read, { code: "unsafe-entry" });
  fs.appendFileSync(saved.manifestPath, " ");
  await assert.rejects(read, { code: "manifest-changed" });
});
for (const bad of [{...npm, version:"latest"}, {...git, commit:"HEAD"}, {...npm, version:"1.0.0-alpha.01"},
  {...npm, registry:"http://example.test"}, {...git,url:"https://user:pass@example.test/a.git"},
  {...npm, registry:"https://example.test?token=secret"}, {...npm,name:"../other"}]) {
  test("invalid origin fails before network " + bad.kind, async t => {
    t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
    await assert.rejects(fetchSource(bad, cache(t)), { code:"invalid-origin" });
  });
}
for (const extra of [{ "../escape": "x" }, { "a/../../escape": "x" }, { "NUL.txt":"x" }, { "x\\y":"x" },
  { "INDEX.tsx": card }, ...["Link","SymbolicLink"].map(type => ({ bad: { type, linkpath:"index.tsx" } }))]) {
  test("rejects unsafe archive " + Object.keys(extra)[0], async t => {
    endpoint(t, tarball(extra));
    await assert.rejects(fetchSource(npm, cache(t)), { code:"unsafe-entry" });
  });
}
test("rejects a utility module without a UI export", async t => {
  endpoint(t, tarball({"index.tsx":"export const version = 1;"}));
  await assert.rejects(fetchSource(npm, cache(t)), {code:"no-exportable-source"});
});
test("rejects a changed revision inside the archive", async t => {
  endpoint(t, tarball({"package.json":JSON.stringify({name:npm.name,version:"2.0.0"})}));
  await assert.rejects(fetchSource(npm, cache(t)), {code:"revision-mismatch"});
});
test("rejects digest mismatch", async t => {
  endpoint(t, tarball(), {integrity:"sha512-" + Buffer.alloc(64).toString("base64")});
  await assert.rejects(fetchSource(npm, cache(t)), { code:"integrity-mismatch" });
});
test("does not follow a cross-origin archive", async t => {
  const requests = endpoint(t, tarball(), {tarball:"https://evil.test/a.tgz"});
  await assert.rejects(fetchSource(npm, cache(t)), { code:"invalid-origin" });
  assert.equal(requests.mock.callCount(),1);
});
test("a demo HTML entry is not a component even alongside an unused TSX", async t => {
  endpoint(t, tarball({"demo.html":"<html><body>Only a page</body></html>"}, "demo.html"));
  await assert.rejects(fetchSource(npm, cache(t)), {code:"no-exportable-source"});
});
test("a named HTML template is a source", async t => {
  endpoint(t, tarball({"card.html":'<template id="Card"><button/></template>'}, "card.html"));
  const saved = await fetchSource(npm, cache(t));
  assert.deepEqual(saved.manifest.exports, ["Card"]);
});
test("rejects relative entry outside package", async t => {
  endpoint(t, tarball({}, "../index.tsx"));
  await assert.rejects(fetchSource(npm, cache(t)), {code:"outside-root"});
});
test("git fetch via local test transport validates objects and replay", async t => {
  const options = cache(t);
  const repo = join(options.cacheDir,"fixture");
  fs.mkdirSync(repo);
  const run = (...args) => cp.execFileSync("git", args, {cwd:repo,encoding:"utf8"}).trim();
  run("init","-q");
  fs.writeFileSync(join(repo,"index.tsx"),card);
  run("add","index.tsx");
  run("-c","user.name=Test","-c","user.email=test@example.invalid","-c","core.hooksPath=disabled","commit","-qm","fixture");
  const commit = run("rev-parse","HEAD");
  const exec = cp.execFileSync;
  t.mock.method(cp, "execFileSync", (program, args, opts) => {
    assert.equal(program, "git");
    if (args.includes("fetch")) {
      assert(args.includes(git.url));
      const env = {...opts.env, GIT_ALLOW_PROTOCOL:"file"};
      return exec(program, args.map(a => a === git.url ? repo : a), {...opts,env});
    }
    return exec(program,args,opts);
  });
  const saved = await fetchSource({...git, commit},options);
  assert.equal(saved.manifest.commit,commit);
  assert.deepEqual(saved.manifest.exports,["Card"]);
  assert.equal((await openSource(saved.manifestPath,{sha256:saved.sha256})).folder,saved.folder);
  await assert.rejects(fetchSource({...git,commit:"a".repeat(40)}, options), {code:"git-failed"});
});
