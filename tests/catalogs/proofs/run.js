import { execFile } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { prepareProof } from "./prepare.js";

const cli = resolve(import.meta.dirname, "../../../src/Transpiler.Tsx/cli.js");

export function command(...args) {
  return new Promise((done, reject) => {
    execFile(process.execPath, [cli, ...args], { timeout: 900000, maxBuffer: 1 << 26 }, (error, stdout, stderr) => {
      if (!stdout) return reject(new Error(`${stderr || error?.message} (code ${error?.code}, signal ${error?.signal})`));
      return done({ status: error ? error.code : 0, ...JSON.parse(stdout) });
    });
  });
}

export async function convertProof(technology, folder, isQuick) {
  const { library, plan } = await prepareProof(technology, folder, isQuick);
  const output = join(folder, "converted");
  return { library, plan, output, conversion: await command("convert", library, "--out", output, "--name", "Catalog") };
}

export const verifyProof = ({ output, plan }, report) => command("verify", output, "--plan", plan, "--out", report, "--strict");

if (import.meta.main) {
  const isQuick = process.argv.includes("--quick");
  const onlySvelte = process.argv.includes("--svelte-only");
  const technologies = onlySvelte ? ["svelte"] : ["html", "react", "vue", "svelte"];
  const root = join(import.meta.dirname, onlySvelte ? "../artifacts/svelte-proof" : "../artifacts/proofs");
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const proofs = await Promise.all(technologies.map(async technology =>
    ({ technology, ...await convertProof(technology, join(root, technology), isQuick) })));
  for (const { technology, ...proof } of proofs) {
    const result = proof.conversion.isPromoted ? await verifyProof(proof, join(root, technology, "report")) : proof.conversion;
    console.log(technology, JSON.stringify(proof.conversion.totals), JSON.stringify(result));
    if (proof.conversion.status || result.status) process.exitCode = 1;
  }
}
