import { isDeepStrictEqual } from "node:util";
import { PNG } from "pngjs";

export const limits = Object.freeze({
  channel: 16, pixelFraction: 0.005, edge: 1, positionP95: 2, opacityP95: 0.03, matrix: 0.001
});

export function crop(screen, [left, top, right, bottom]) {
  const image = PNG.sync.read(screen);
  const x = Math.max(0, Math.floor(left) - 48);
  const y = Math.max(0, Math.floor(top) - 48);
  const width = Math.min(image.width, Math.ceil(right) + 48) - x;
  const height = Math.min(image.height, Math.ceil(bottom) + 48) - y;
  const result = new PNG({ width, height });
  PNG.bitblt(image, result, x, y, width, height, 0, 0);
  return PNG.sync.write(result, { deflateLevel: 1 });
}

export function pixels(left, right, onDiff) {
  if (left.equals(right)) return { changed: 0, fraction: 0, failed: false };
  const a = PNG.sync.read(left);
  const b = PNG.sync.read(right);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const resized = a.width !== b.width || a.height !== b.height;
  const diff = onDiff && new PNG({ width, height });
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * a.width + x) * 4;
      const j = (y * b.width + x) * 4;
      if (x >= a.width || x >= b.width || y >= a.height || y >= b.height ||
          Math.abs(a.data[i] - b.data[j]) > limits.channel ||
          Math.abs(a.data[i + 1] - b.data[j + 1]) > limits.channel ||
          Math.abs(a.data[i + 2] - b.data[j + 2]) > limits.channel) {
        changed++;
        if (diff) diff.data.writeUInt32BE(0xff2050ff, (y * width + x) * 4);
      }
    }
  }
  const fraction = changed / (width * height);
  if (diff && changed) onDiff(PNG.sync.write(diff));
  return { changed, fraction, resized, failed: resized || fraction > limits.pixelFraction };
}

function distance(a, b) {
  if (a.length !== b.length) return Infinity;
  return Math.max(0, ...a.map((n, i) => Math.abs(n - b[i])));
}

function p95(errors) {
  return errors.sort((a, b) => a - b)[Math.ceil(errors.length * 0.95) - 1];
}

function movement(a, b) {
  if (a.period !== b.period || !a.frames.length || a.frames.length !== b.frames.length) {
    return { failed: true, expectedPeriod: a.period, actualPeriod: b.period };
  }
  const position = [], opacity = [];
  let matrix = 0;
  for (const [i, frame] of a.frames.entries()) {
    const other = b.frames[i];
    if (frame.time !== other.time) return { failed: true, reason: "timeline" };
    position.push(distance(frame.position, other.position));
    opacity.push(distance([frame.opacity].flat(), [other.opacity].flat()));
    matrix = Math.max(matrix, distance(frame.matrix, other.matrix));
  }
  const positionP95 = p95(position);
  const opacityP95 = p95(opacity);
  return { positionP95, opacityP95, matrix,
    failed: positionP95 > limits.positionP95 || opacityP95 > limits.opacityP95 || matrix > limits.matrix };
}

export function compare(reference, candidate, saveDiff) {
  const failures = new Set();
  const states = [];
  if (reference.states.length !== candidate.states.length) failures.add("states");
  for (const [i, expected] of reference.states.entries()) {
    const actual = candidate.states[i];
    if (actual?.name !== expected.name) {
      failures.add("states");
      continue;
    }
    const state = { name: expected.name, edge: distance(expected.boxes, actual.boxes), differences: [] };
    if (state.edge > limits.edge) state.differences.push("geometry");
    for (const key of ["events", "focus", "aria", "semantics", "styles"]) {
      if (!isDeepStrictEqual(expected[key], actual[key])) state.differences.push(key);
    }
    for (const key of ["screen", "region"]) {
      state[key] = pixels(expected[key], actual[key],
        saveDiff && (bytes => saveDiff(expected.name + "-" + key + "-diff.png", bytes)));
      if (state[key].failed && !state.differences.includes("pixels")) state.differences.push("pixels");
    }
    for (const reason of state.differences) failures.add(reason);
    states.push(state);
  }
  const motion = movement(reference.motion, candidate.motion);
  if (motion.failed) failures.add("motion");
  return { failures: [...failures], states, motion };
}

export function calibrate(samples) {
  if (samples.length !== 3) return [];
  return [[0, 1], [0, 2], [1, 2]].map(([a, b]) => ({
    pair: [a, b], ...compare(samples[a], samples[b])
  }));
}

export function classify(samples, candidate, saveDiff) {
  const checks = calibrate(samples);
  if (!checks.length || checks.some(check => check.failures.length)) {
    return { status: "inconclusive", failures: ["calibration"] };
  }
  const result = compare(samples[0], candidate, saveDiff);
  return { status: result.failures.length ? "failed" : "passed", ...result };
}
