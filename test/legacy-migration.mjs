#!/usr/bin/env node
// Legacy 0.2.5 test disposition inventory: every old test has one explicit
// destination (compat-retained / migrate / retire). This is a record, not a
// second test runner.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INVENTORY = path.join(ROOT, "test", "legacy-migration.json");
const DISPOSITIONS = new Set(["compat-retained", "migrate", "planned", "retire"]);

export function loadLegacyMigration(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, "test", "legacy-migration.json"), "utf8"));
}

export function validateLegacyMigration(root = ROOT) {
  const errors = [];
  let inv;
  try {
    inv = loadLegacyMigration(root);
  } catch (error) {
    return { ok: false, errors: [`cannot read legacy-migration.json: ${error.message}`], inventory: null };
  }
  if (inv.version !== 1) errors.push(`unsupported version ${inv.version}`);
  if (!Number.isInteger(inv.expectedCount) || inv.expectedCount !== 86) errors.push("expectedCount must be 86 (0.2.5 baseline)");
  if (!Array.isArray(inv.tests)) return { ok: false, errors: [...errors, "tests must be an array"], inventory: inv };
  if (inv.tests.length !== inv.expectedCount) errors.push(`expected ${inv.expectedCount} legacy tests, got ${inv.tests.length}`);

  const seen = new Set();
  const counts = {};
  for (const [i, entry] of inv.tests.entries()) {
    const at = `tests[${i}]`;
    if (!entry || typeof entry !== "object") { errors.push(`${at} is not an object`); continue; }
    if (typeof entry.file !== "string" || !/^test-.*\.mjs$/.test(entry.file)) errors.push(`${at}.file is invalid`);
    if (seen.has(entry.file)) errors.push(`${entry.file} is listed more than once`);
    seen.add(entry.file);
    if (entry.source !== `scripts/${entry.file}`) errors.push(`${entry.file}: source must be scripts/${entry.file}`);
    if (!DISPOSITIONS.has(entry.disposition)) errors.push(`${entry.file}: unknown disposition ${entry.disposition}`);
    counts[entry.disposition] = (counts[entry.disposition] || 0) + 1;
    for (const field of ["domain", "target", "reason"]) {
      if (typeof entry[field] !== "string" || !entry[field].trim()) errors.push(`${entry.file}: missing ${field}`);
    }
    if (entry.disposition === "compat-retained" && !fs.existsSync(path.join(root, entry.source))) {
      errors.push(`${entry.file}: compat-retained file is missing from ${entry.source}`);
    }
    if (entry.disposition === "migrate") {
      if (!fs.existsSync(path.join(root, entry.target))) errors.push(`${entry.file}: migrate target is missing from ${entry.target}`);
      if (!fs.existsSync(path.join(root, "test", "legacy", entry.file))) errors.push(`${entry.file}: migrated fixture is missing from test/legacy/${entry.file}`);
    }
    if (entry.disposition === "retire" && fs.existsSync(path.join(root, entry.source))) {
      errors.push(`${entry.file}: retired script still exists at ${entry.source}`);
    }
  }
  for (const key of DISPOSITIONS) {
    if ((inv.counts?.[key] || 0) !== (counts[key] || 0)) errors.push(`counts.${key}=${inv.counts?.[key] || 0}, actual ${counts[key] || 0}`);
  }
  const scriptsDir = path.join(root, "scripts");
  const onDisk = fs.existsSync(scriptsDir)
    ? fs.readdirSync(scriptsDir).filter((n) => /^test-.*\.mjs$/.test(n)).sort()
    : [];
  for (const name of onDisk) {
    if (!seen.has(name)) errors.push(`${name}: present in scripts/ but missing from legacy-migration.json`);
  }
  if (inv.legacyVerify?.sha256) {
    const archive = path.join(root, inv.legacyVerify.path || "");
    if (fs.existsSync(archive)) {
      const actual = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
      if (actual !== inv.legacyVerify.sha256) errors.push(`legacy verify archive digest changed: ${actual}`);
    }
  }
  return { ok: errors.length === 0, errors, inventory: inv };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateLegacyMigration(ROOT);
  if (!result.ok) {
    for (const error of result.errors) console.error(`legacy-migration: FAIL ${error}`);
    process.exit(1);
  }
  const { counts } = result.inventory;
  console.log(`legacy-migration: OK (${result.inventory.tests.length} old tests: ${counts.migrate || 0} migrate, ${counts.planned || 0} planned, ${counts["compat-retained"] || 0} compat-retained, ${counts.retire || 0} retire)`);
}
