import { createRequire } from "node:module";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { compileScript, compileStyle, parse } from "@vue/compiler-sfc";
import { build } from "esbuild";
import { plan } from "./plans.js";

const catalog = join(import.meta.dirname, "..");
const originals = {
  svelte: {},
  html: { "catalog.html": "html/catalog.html", "card.js": "html/index.js" },
  react: { "BuildCard.tsx": "react/BuildCard.tsx" },
  vue: Object.fromEntries(["ActionButton", "Activity", "BuildCard", "Disclosure"].map(name => [`${name}.vue`, `vue/${name}.vue`]))
};

const vuePlugin = {
  name: "vue",
  setup(builder) {
    builder.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
      const id = "data-v-" + basename(path, ".vue").toLowerCase();
      const text = await readFile(path, "utf8");
      const { descriptor } = parse(text.includes("<script") ? text : "<script setup>;</script>" + text, { filename: path });
      const { content } = compileScript(descriptor, { id, inlineTemplate: true, isProd: true, genDefaultAs: "component" });
      const css = descriptor.styles.map(style => compileStyle({ source: style.content, filename: path, id, scoped: true }).code).join("\n");
      return { loader: "ts", contents: `${content}\ncomponent.__scopeId = ${css ? JSON.stringify(id) : "undefined"};
        document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} }));
        export default component;` };
    });
  }
};

function svelteOptions(source) {
  const reader = join(catalog, "../../src/Transpiler.Tsx");
  const { compile, compileModule } = createRequire(join(reader, "package.json"))("svelte/compiler");
  const plugin = {
    name: "svelte",
    setup(builder) {
      builder.onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
        const text = await readFile(path, "utf8");
        return { contents: compile(text, { filename: path, generate: "client" }).js.code, loader: "js" };
      });
    }
  };
  return {
    options: { plugins: [plugin], nodePaths: [join(reader, "node_modules")] },
    contents: compileModule(source, { filename: "reference.svelte.js", generate: "client" }).js.code
  };
}

export const bundleOptions = {
  bundle: true, jsx: "automatic", loader: { ".html": "text" }, plugins: [vuePlugin], nodePaths: [join(catalog, "node_modules")],
  define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true", __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" }
};

export async function prepareProof(technology, folder, isQuick) {
  const library = join(folder, "library");
  const reference = join(folder, "reference");
  await Promise.all([library, reference].map(path => mkdir(path, { recursive: true })));
  const own = join(import.meta.dirname, technology);
  const files = (await readdir(own)).filter(name => !name.startsWith("reference."));
  await Promise.all([
    ...files.map(name => cp(join(own, name), join(library, name))),
    ...Object.entries(originals[technology]).map(([name, path]) => cp(join(catalog, path), join(library, name))),
    cp(join(catalog, "theme.css"), join(library, "theme.css")),
    cp(join(import.meta.dirname, "option.css"), join(library, "option.css")),
    writeFile(join(library, "package.json"), JSON.stringify({ name: `catalog-${technology}`, main: technology === "react" ? "index.ts" : "index.js", license: "MIT" })),
    writeFile(join(folder, "plan.json"), JSON.stringify(plan(technology, isQuick), null, 2)),
    writeFile(join(reference, "index.html"), `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">
<link rel="stylesheet" href="app.css"></head><body><main data-verify></main><script type="module" src="app.js"></script></body></html>\n`)
  ]);
  const [entry] = (await readdir(own)).filter(name => name.startsWith("reference."));
  const source = await readFile(join(own, entry), "utf8");
  const { options, contents } = technology === "svelte" ? svelteOptions(source) : { options: {}, contents: source };
  await build({
    ...bundleOptions, ...options, format: "esm", outfile: join(reference, "app.js"),
    stdin: { resolveDir: library, loader: "jsx", contents: `import "./theme.css"; import "./option.css";\n${contents}` }
  });
  return { library, plan: join(folder, "plan.json") };
}
