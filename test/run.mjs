#!/usr/bin/env node
// 0.3.0 test entry. Runs the new tiered node:test suite; legacy verify remains
// separate until migration is complete.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listTests } from "./manifest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const update = args.includes("--update-manifest");
const checkOnly = args.includes("--check-manifest");

if (update) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "test", "manifest.mjs"), "--update"], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const check = spawnSync(process.execPath, [path.join(ROOT, "test", "manifest.mjs")], { stdio: "inherit" });
if (check.status !== 0) process.exit(check.status ?? 1);
if (checkOnly) process.exit(0);

const files = listTests().map((x) => path.join(ROOT, x.path));
if (!files.length) {
  console.error("test: no test files found");
  process.exit(1);
}
if (!fs.existsSync(path.join(ROOT, "dist", "build", "package", "package.json"))) {
  console.error("test: dist/build/package missing; run `node test/verify.mjs` or build first");
  process.exit(1);
}
const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-test-report-"));
const reportFile = path.join(reportDir, "junit.xml");
let status = 1;
try {
  const r = spawnSync(process.execPath, [
    "--test",
    "--test-reporter=spec", "--test-reporter-destination=stdout",
    "--test-reporter=junit", `--test-reporter-destination=${reportFile}`,
    ...files,
  ], { cwd: ROOT, stdio: "inherit" });
  if (r.error) throw r.error;
  status = r.status ?? 1;
  if (!fs.existsSync(reportFile)) {
    console.error("test: node:test did not produce a JUnit report; cannot verify real test cases");
    status = status || 1;
  } else {
    const xml = fs.readFileSync(reportFile, "utf8");
    const decode = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const counts = new Map();
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>)/g)) {
      const name = decode((m[1].match(/\bname="([^"]*)"/) || [])[1] || "");
      const file = decode((m[1].match(/\bfile="([^"]*)"/) || [])[1] || "");
      if (!file) continue;
      let real = path.resolve(file);
      try { real = fs.realpathSync(real); } catch { /* keep resolved path */ }
      let realName = name;
      if (name && path.isAbsolute(name)) {
        try { realName = fs.realpathSync(name); } catch { /* keep name */ }
      }
      if (realName === real) continue; // node:test file-level placeholder for a zero-test file
      counts.set(real, (counts.get(real) || 0) + 1);
    }
    const missing = [];
    for (const file of files) {
      let real = path.resolve(file);
      try { real = fs.realpathSync(real); } catch { /* keep resolved path */ }
      if (!counts.get(real)) missing.push(path.relative(ROOT, file));
    }
    if (missing.length) {
      console.error(`test: files registered no real test cases: ${missing.join(", ")}`);
      status = status || 1;
    }
  }
} finally {
  fs.rmSync(reportDir, { recursive: true, force: true });
}
process.exit(status);
