import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-intel-cve-sync.mjs",
  "test-intel-net.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
