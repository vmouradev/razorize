import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { localFiles } from "./local-files.js";

function fixture(t, names, manifest = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ui-local-files-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["package.json", "index.js", ...names]) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, name.endsWith("package.json") ? JSON.stringify(manifest) : "");
  }
  return root;
}

function resolver(root) {
  const files = localFiles(root);
  return specifier => {
    const { path } = files.locate(files.entry, specifier);
    return path && files.id(path);
  };
}

test("JavaScript extensions resolve to their TypeScript source", t => {
  const locate = resolver(fixture(t, ["a.ts", "b.tsx", "c.tsx", "d.ts"]));
  assert.equal(locate("./a.js"), "a.ts");
  assert.equal(locate("./b.js"), "b.tsx");
  assert.equal(locate("./c.jsx"), "c.tsx");
  assert.equal(locate("./d.jsx"), undefined);
});

test("an explicit directory import cannot select a sibling TypeScript file", t => {
  const locate = resolver(fixture(t, ["widgets.js/index.ts", "widgets.js/nested/child.ts", "widgets.ts", "empty.tsx"]));
  assert.equal(locate("./widgets.js/"), "widgets.js/index.ts");
  assert.equal(locate("./widgets.js/."), "widgets.js/index.ts");
  assert.equal(locate("./widgets.js/nested/.."), "widgets.js/index.ts");
  assert.equal(locate("./empty.jsx/"), undefined);
  assert.throws(() => locate("./widgets.js"), { code: "ambiguous-module" });
});

test("the exact JavaScript file wins over TypeScript sources", t => {
  const locate = resolver(fixture(t, ["a.js", "a.ts", "a.tsx", "b.jsx", "b.tsx"]));
  assert.equal(locate("./a.js"), "a.js");
  assert.equal(locate("./b.jsx"), "b.jsx");
});

test("two TypeScript sources for one JavaScript import are ambiguous", t => {
  const locate = resolver(fixture(t, ["a.ts", "a.tsx"]));
  assert.throws(() => locate("./a.js"), { code: "ambiguous-module" });
});

test("an import with divergent casing is missing on every platform", t => {
  const locate = resolver(fixture(t, ["ui/Button.ts", "ui/Card/index.ts"]));
  assert.equal(locate("./ui/Button"), "ui/Button.ts");
  assert.equal(locate("./ui/Card"), "ui/Card/index.ts");
  for (const specifier of ["./ui/button", "./UI/Button", "./ui/Button.TS", "./ui/button.js", "./ui/card"])
    assert.equal(locate(specifier), undefined, specifier);
});

test("package names and exported files require the real casing", t => {
  const locate = resolver(fixture(t, ["node_modules/kit/package.json", "node_modules/kit/Button.js"],
    { exports: { ".": "./index.js", "./good": "./Button.js", "./bad": "./button.js" } }));
  assert.equal(locate("kit/good"), "node_modules/kit/Button.js");
  assert.equal(locate("kit/bad"), undefined);
  assert.equal(locate("Kit/good"), undefined);
});

test("links are refused by real name and missing under divergent casing", t => {
  const outside = fixture(t, ["secret.js"]);
  const root = fixture(t, []);
  symlinkSync(outside, join(root, "link"), "junction");
  const locate = resolver(root);
  assert.throws(() => locate("./link/secret.js"), { code: "outside-root" });
  assert.throws(() => locate("./link/../index.js"), { code: "outside-root" });
  assert.throws(() => locate("./missing/../../outside"), { code: "outside-root" });
  assert.equal(locate("./LINK/secret.js"), undefined);
  assert.equal(locate("./LINK/../index.js"), undefined);
});

test("baseUrl cannot hide an external junction before a parent segment", t => {
  const root = fixture(t, ["Button.ts"]);
  symlinkSync(fixture(t, []), join(root, "link"), "junction");
  writeFileSync(join(root, "tsconfig.json"), '{"compilerOptions":{"baseUrl":"link/.."}}');
  assert.throws(() => resolver(root)("Button"), { code: "outside-root" });
  writeFileSync(join(root, "tsconfig.json"), '{"compilerOptions":{"baseUrl":"link","paths":{"X":["../Button"]}}}');
  assert.throws(() => resolver(root)("X"), { code: "outside-root" });
});

test("explicit directory aliases do not fall back to sibling files", t => {
  const root = fixture(t, ["Button.ts"]);
  const paths = { X: ["Button/"], Y: ["Button\\"] };
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths } }));
  const locate = resolver(root);
  assert.equal(locate("X"), undefined);
  assert.equal(locate("Y"), undefined);
});

test("reentering the root through another casing escapes it", t => {
  const root = fixture(t, ["Button.ts"]);
  const locate = resolver(root);
  assert.equal(locate(`../${basename(root)}`), "index.js");
  assert.equal(locate(`../${basename(root)}/Button`), "Button.ts");
  assert.throws(() => locate(`../${basename(root).toUpperCase()}`), { code: "outside-root" });
  assert.throws(() => locate(`../${basename(root).toUpperCase()}/Button`), { code: "outside-root" });
});

test("the casing used to inform the root does not matter", t => {
  const root = fixture(t, ["Button.ts"]);
  const variants = [root.toUpperCase(), root.toLowerCase()].filter(folder => existsSync(folder));
  for (const folder of [root, ...variants]) {
    const locate = resolver(folder);
    assert.equal(locate("./Button"), "Button.ts");
    assert.equal(locate("./button"), undefined);
    assert.equal(locate(`../${basename(root)}/Button`), "Button.ts");
  }
});

test("a stylesheet next to a component does not make its import ambiguous", t => {
  const root = mkdtempSync(join(tmpdir(), "ui-siblings-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["index.tsx", "card.tsx", "card.css", "card.html", "theme.css"]) writeFileSync(join(root, name), "");
  const files = localFiles(root);
  assert.equal(files.id(files.locate(files.entry, "./card").path), "card.tsx");
  assert.equal(files.id(files.locate(files.entry, "./card.css").path), "card.css");
  assert.equal(files.id(files.locate(files.entry, "./theme").path), "theme.css");
  writeFileSync(join(root, "card.ts"), "");
  assert.throws(() => localFiles(root).locate(files.entry, "./card"), { code: "ambiguous-module" });
});
