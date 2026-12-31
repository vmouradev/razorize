import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function verificationOptions(isStrict) {
  return {
    acceptedStatuses: [0, 1, 2, 3],
    validate: (value, status) => typeof value.isApproved === "boolean" &&
      (isStrict ? value.isApproved === (status === 0) : status === 0 || value.isApproved === false)
  };
}

export function runJson(file, args, { folder, cwd, phase = "command", timeout = 900000, maxBuffer = 1 << 26,
  acceptedStatuses = [0, 2], validate = () => true } = {}) {
  folder ??= mkdtempSync(join(tmpdir(), "razorize-proof-"));
  mkdirSync(folder, { recursive: true });
  const stdoutPath = join(folder, "stdout.log"), stderrPath = join(folder, "stderr.log");
  writeFileSync(stdoutPath, "");
  writeFileSync(stderrPath, "");
  return new Promise((resolve, reject) => {
    const started = Date.now(), stdout = [];
    const sizes = { stdout: 0, stderr: 0 };
    let failure, cause;
    const child = spawn(file, args, { cwd, windowsHide: true });
    const stop = code => {
      if (failure) return;
      failure = code;
      child.kill();
    };
    const timer = setTimeout(() => stop("timeout"), timeout);
    child.once("error", error => { failure ??= "spawn"; cause = error.code; });
    for (const [name, path] of [["stdout", stdoutPath], ["stderr", stderrPath]]) {
      child[name].on("data", chunk => {
        try {
          appendFileSync(path, chunk);
          sizes[name] += chunk.length;
          if (sizes[name] > maxBuffer) stop("max-buffer");
          else if (name === "stdout") stdout.push(chunk);
        } catch (error) {
          cause = error.code;
          stop("artifact-write");
        }
      });
    }
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      let value;
      if (!failure && !acceptedStatuses.includes(status)) failure = signal ? "signal" : "exit";
      if (!failure) {
        try {
          value = JSON.parse(Buffer.concat(stdout).toString("utf8"));
          if (!value || typeof value !== "object" || Array.isArray(value)) failure = "protocol";
          else if (!validate(value, status)) failure = "protocol";
        } catch { failure = "protocol"; }
      }
      const diagnostic = { phase, pid: child.pid ?? null, status, signal, cause: cause ?? null,
        durationMs: Date.now() - started, timeoutMs: timeout, maxBuffer, bytes: sizes, stdoutPath, stderrPath, failure: failure ?? null };
      try {
        const temporary = join(folder, "process.json.tmp");
        writeFileSync(temporary, JSON.stringify(diagnostic, null, 2) + "\n");
        renameSync(temporary, join(folder, "process.json"));
      } catch (error) {
        return reject(Object.assign(new Error(`Cannot write process diagnostic in ${folder}`, { cause: error }), { code: "artifact-write" }));
      }
      if (failure) return reject(Object.assign(new Error(`${phase} failed (${failure}, exit ${status}, signal ${signal}). See ${folder}`), { code: failure, diagnostic }));
      resolve({ ...value, status });
    });
  });
}

export async function mapProofs(items, concurrency, run) {
  if (![1, 2, 4].includes(concurrency)) throw new Error("Proof concurrency must be 1, 2 or 4.");
  const results = new Array(items.length);
  let next = 0;
  let failed = false, failure;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failed) {
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = await run(items[index], index);
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
      }
    }
  }));
  if (failed) throw failure;
  return results;
}
