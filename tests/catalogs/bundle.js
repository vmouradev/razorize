import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { build } from "esbuild";
import { parse, compileScript } from "@vue/compiler-sfc";

const vue = {
  name: "vue-sfc",
  setup(builder) {
    builder.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
      const filename = basename(path);
      const { descriptor, errors } = parse(await readFile(path, "utf8"), { filename });
      if (errors.length) throw errors[0];
      const { content } = compileScript(descriptor, { id: filename, inlineTemplate: true, isProd: true });
      return { contents: content, loader: "js" };
    });
  }
};

const { catalogs } = JSON.parse(await readFile("inventory.json", "utf8"));
for (const { technology, entry } of catalogs) {
  await build({
    entryPoints: [entry],
    outfile: join("dist", technology, "app.js"),
    bundle: true,
    minify: true,
    jsx: "automatic",
    loader: { ".html": "text" },
    nodePaths: [join(import.meta.dirname, "node_modules")],
    plugins: [vue],
    define: {
      "process.env.NODE_ENV": '"production"',
      __VUE_OPTIONS_API__: "true",
      __VUE_PROD_DEVTOOLS__: "false",
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false"
    }
  });
}
