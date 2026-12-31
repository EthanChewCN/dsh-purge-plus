#!/usr/bin/env node
// 0.3.0 test entry. Runs the new tiered node:test suite; legacy verify remains
// separate until migration is complete.
import fs from "node:fs";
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
const r = spawnSync(process.execPath, ["--test", ...files], { cwd: ROOT, stdio: "inherit" });
process.exit(r.status ?? 1);
