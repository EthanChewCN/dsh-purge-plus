import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-community-1813.mjs",
  "test-community-1816.mjs",
  "test-community-1820.mjs",
  "test-community-1822.mjs",
  "test-community-1823.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
