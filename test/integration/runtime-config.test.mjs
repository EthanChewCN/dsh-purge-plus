import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-inject-controls.mjs",
  "test-patch-rollup.mjs",
  "test-preset-diagnostic.mjs",
  "test-preset-repair.mjs",
  "test-prompt-enhance.mjs",
  "test-sandbox-net.mjs",
  "test-session-binding.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
