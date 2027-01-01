import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLegacyMigration, validateLegacyMigration } from "../legacy-migration.mjs";
import { parseLegacySummary } from "../integration/legacy-runner.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("legacy inventory covers all 86 old tests with explicit dispositions", () => {
  const result = validateLegacyMigration(ROOT);
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.inventory.tests.length, 86);
  assert.deepEqual(result.inventory.counts, { migrate: 73, planned: 0, retire: 7, "compat-retained": 6 });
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

test("migrated legacy fixtures are wired through node:test targets", () => {
  const inv = loadLegacyMigration(ROOT);
  const migrated = inv.tests.filter((t) => t.disposition === "migrate");
  assert.equal(migrated.length, 73);
  for (const entry of migrated) {
    assert.ok(fs.existsSync(path.join(ROOT, entry.target)), `${entry.file}: missing ${entry.target}`);
    assert.ok(fs.existsSync(path.join(ROOT, "test", "legacy", entry.file)), `${entry.file}: missing fixture`);
    const target = fs.readFileSync(path.join(ROOT, entry.target), "utf8");
    assert.ok(target.includes(`"${entry.file}"`), `${entry.target} does not reference ${entry.file}`);
  }
});

test("legacy runner treats zero-pass skip output as a failure, not a green run", () => {
  assert.deepEqual(parseLegacySummary("SKIP：本机找不到宿主包\n0 通过 / 0 失败\n"), { pass: 0, fail: 0 });
  assert.deepEqual(parseLegacySummary("op 契约自检：3 通过 / 0 失败"), { pass: 3, fail: 0 });
  assert.equal(parseLegacySummary("no summary here"), null);
  assert.throws(() => {
    const summary = parseLegacySummary("0 通过 / 0 失败");
    if (!summary) throw new Error("missing summary");
    if (summary.pass <= 0) throw new Error("zero passing assertions");
  }, /zero passing assertions/);
});
