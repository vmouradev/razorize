import { writeSync } from "node:fs";

// The terminal screen runs a command in another process and reads these lines from its error output.
export function progress(stage, done, total) {
  if (process.env.RAZORIZE_PROGRESS) writeSync(2, JSON.stringify({ progress: { stage, done, total } }) + "\n");
}
