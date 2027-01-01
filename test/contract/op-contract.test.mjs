import test from "node:test";
import { runLegacy } from "../integration/legacy-runner.mjs";

const CASES = [
  "test-op-contract.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
