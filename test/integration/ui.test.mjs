import test from "node:test";
import { runLegacy } from "./legacy-runner.mjs";

const CASES = [
  "test-artifacts-tab.mjs",
  "test-attention-badge.mjs",
  "test-env-sections.mjs",
  "test-fullscreen.mjs",
  "test-host-414-fixes.mjs",
  "test-l10n.mjs",
  "test-nav-groups.mjs",
  "test-panel-error-guard.mjs",
  "test-report-v2-ui.mjs",
  "test-status-labels.mjs",
  "test-theme-toggle.mjs",
  "test-version-notice.mjs",
];

for (const file of CASES) {
  test(`legacy: ${file}`, () => runLegacy(file));
}
