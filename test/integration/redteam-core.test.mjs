import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-attention.mjs",
  "test-blank-preset.mjs",
  "test-board-clock.mjs",
  "test-cleanup.mjs",
  "test-composite-tools.mjs",
  "test-coverage.mjs",
  "test-engagement-delete.mjs",
  "test-evidence-ledger.mjs",
  "test-f7-skill-parity.mjs",
  "test-p20.mjs",
  "test-proxy-pool.mjs",
  "test-r11-fixes.mjs",
  "test-r13-fixes.mjs",
  "test-r14-fixes.mjs",
  "test-r15-tools.mjs",
  "test-r19-fixes.mjs",
  "test-r20-fixes.mjs",
  "test-r21-features.mjs",
  "test-r22-alias.mjs",
  "test-r23-audit.mjs",
  "test-r23-port.mjs",
  "test-r29-runtime.mjs",
  "test-r37-p0.mjs",
  "test-r38-p2.mjs",
  "test-r39-fixes.mjs",
  "test-r42-423.mjs",
  "test-r42-data.mjs",
  "test-r42-fixes.mjs",
  "test-r43-424.mjs",
  "test-redo-20261216-fixes.mjs",
  "test-redteam-api-timeout.mjs",
  "test-redteam-origin.mjs",
  "test-report-v2.mjs",
  "test-runtime-ensure.mjs",
  "test-silent-failures.mjs",
  "test-slot-kev.mjs",
  "test-vault-equivalence.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
