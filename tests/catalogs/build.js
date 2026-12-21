import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildCatalogs } from "./prepare.js";

const { files, hashes } = await buildCatalogs();
for (const [technology, assets] of Object.entries(files)) {
  const target = join(import.meta.dirname, "dist", technology);
  await mkdir(target, { recursive: true });
  for (const [file, data] of Object.entries(assets)) await writeFile(join(target, file), data);
}
await writeFile(join(import.meta.dirname, "dist", "sha256.json"), JSON.stringify(hashes, null, 2) + "\n");
console.log(hashes);
