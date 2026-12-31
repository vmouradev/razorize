import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { prepareProof } from "./prepare.js";
import { mapProofs, runJson, verificationOptions } from "./command.js";

const cli = resolve(import.meta.dirname, "../../../src/Transpiler.Tsx/cli.js");

export function command(...args) {
  return runJson(process.execPath, [cli, ...args], args[0] === "verify" ? verificationOptions(args.includes("--strict")) : {});
}

export async function convertProof(technology, folder, isQuick) {
  let prepared;
  try {
    prepared = await prepareProof(technology, folder, isQuick);
  } catch (error) {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "prepare-error.json"), JSON.stringify({ technology, phase: "prepare", message: error.message, stack: error.stack }, null, 2));
    throw error;
  }
  const { library, plan } = prepared;
  const output = join(folder, "converted");
  return { library, plan, output, conversion: await runJson(process.execPath,
    [cli, "convert", library, "--out", output, "--name", "Catalog"], { folder: join(folder, "convert-process"), phase: `${technology}:convert` }) };
}

export const verifyProof = ({ output, plan }, report) => runJson(process.execPath,
  [cli, "verify", output, "--plan", plan, "--out", report, "--strict"], { ...verificationOptions(true), folder: report + "-process", phase: "verify" });

if (import.meta.main) {
  const isQuick = process.argv.includes("--quick");
  const onlySvelte = process.argv.includes("--svelte-only");
  const technologies = onlySvelte ? ["svelte"] : ["html", "react", "vue", "svelte"];
  const concurrency = Number(process.argv.find(arg => arg.startsWith("--concurrency="))?.split("=")[1] ?? 1);
  if (![1, 2, 4].includes(concurrency)) throw new Error("Proof concurrency must be 1, 2 or 4.");
  const root = join(import.meta.dirname, onlySvelte ? "../artifacts/svelte-proof" : "../artifacts/proofs");
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const proofs = await mapProofs(technologies, concurrency, async technology =>
    ({ technology, ...await convertProof(technology, join(root, technology), isQuick) }));
  for (const { technology, ...proof } of proofs) {
    const result = proof.conversion.isPromoted ? await verifyProof(proof, join(root, technology, "report")) : proof.conversion;
    console.log(technology, JSON.stringify(proof.conversion.totals), JSON.stringify(result));
    if (proof.conversion.status || result.status) process.exitCode = 1;
  }
}
