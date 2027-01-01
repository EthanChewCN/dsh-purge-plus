import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-release-notes.mjs",
  "test-update-latest.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
