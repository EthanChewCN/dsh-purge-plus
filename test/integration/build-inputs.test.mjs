import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-anchor-idempotent.mjs",
  "test-anchor-mnemon.mjs",
  "test-build-syntax-gate.mjs",
  "test-edit-effect.mjs",
  "test-extract-resigned.mjs",
  "test-single-source.mjs",
  "test-tracked.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
