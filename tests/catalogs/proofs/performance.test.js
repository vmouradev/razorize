import assert from "node:assert/strict";
import test from "node:test";
import { frameStats } from "./performance.js";

test("frame estimates use the observed median interval and discard the first timestamp", () => {
  assert.deepEqual(frameStats([20, 30, 40, 60, 70, 100]), {
    intervals: 5, medianMs: 10, maxMs: 30, estimatedMissed: 3
  });
  assert.throws(() => frameStats([1]), /samples/);
  assert.throws(() => frameStats([2, 2, 4]), /samples/);
});
