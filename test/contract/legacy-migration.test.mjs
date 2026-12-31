import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLegacyMigration, validateLegacyMigration } from "../legacy-migration.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("legacy inventory covers all 86 old tests with explicit dispositions", () => {
  const result = validateLegacyMigration(ROOT);
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.inventory.tests.length, 86);
  assert.deepEqual(result.inventory.counts, { migrate: 74, retire: 6, "compat-retained": 6 });
});

test("compat-retained is exactly the curated 0.3.0 compatibility set", () => {
  const inv = loadLegacyMigration(ROOT);
  const compat = inv.tests.filter((t) => t.disposition === "compat-retained").map((t) => t.file).sort();
  assert.deepEqual(compat, [
    "test-community-1912.mjs",
    "test-community-194.mjs",
    "test-community-196.mjs",
    "test-community-197.mjs",
    "test-community-198.mjs",
    "test-safe3-parity.mjs",
  ]);
  for (const name of compat) assert.ok(fs.existsSync(path.join(ROOT, "scripts", name)), name);
});

test("retired legacy tests name their replacement or rationale", () => {
  const inv = loadLegacyMigration(ROOT);
  for (const entry of inv.tests.filter((t) => t.disposition === "retire")) {
    assert.ok(entry.reason.length > 10, `${entry.file} needs a reason`);
    assert.ok(entry.target.length > 0, `${entry.file} needs a replacement pointer`);
  }
});
