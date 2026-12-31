#!/usr/bin/env node
// 0.3.0 verification orchestrator. It verifies the current architecture through
// the new seams: manifest, tiered tests, build, generated docs, upstream lock,
// package shape, and optional curated compatibility regressions.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const compat = args.has("--compat") || args.has("--full");
const noBuild = args.has("--no-build");

function run(label, command, cmdArgs, options = {}) {
  process.stdout.write(`\n[${label}] ${command} ${cmdArgs.join(" ")}\n`);
  const r = spawnSync(command, cmdArgs, { cwd: ROOT, stdio: "inherit", ...options });
  if (r.status !== 0) {
    console.error(`verify: FAIL at ${label} (exit ${r.status})`);
    process.exit(r.status ?? 1);
  }
  return r;
}

function assert(cond, message) {
  if (!cond) {
    console.error(`verify: FAIL ${message}`);
    process.exit(1);
  }
}

run("manifest", process.execPath, [path.join(ROOT, "test", "run.mjs"), "--check-manifest"]);
run("tests", process.execPath, [path.join(ROOT, "test", "run.mjs")]);
if (!noBuild) run("build", process.execPath, [path.join(ROOT, "scripts", "build.mjs")]);
run("docs", process.execPath, [path.join(ROOT, "scripts", "gen-docs.mjs"), "--check"]);
run("upstream", process.execPath, [path.join(ROOT, "scripts", "upstream.mjs"), "check"]);

process.stdout.write("\n[package]\n");
const repo = JSON.parse(fs.readFileSync(path.join(ROOT, "overlay", "repo.json"), "utf8"));
const pkgRoot = path.join(ROOT, "dist", "build", "package");
const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));
assert(pkg.version === repo.version, `package version ${pkg.version} != repo version ${repo.version}`);
const tgz = path.join(ROOT, "dist", `dsh-purge-plus-${repo.version}.tgz`);
assert(fs.existsSync(tgz), `missing ${tgz}`);
assert(fs.existsSync(path.join(pkgRoot, "lib", "runtime-policy.js")), "runtime-policy.js missing from package");
assert(fs.existsSync(path.join(pkgRoot, "lib", "safe3", "routes.js")), "safe3/routes.js missing from package");
const client = fs.readFileSync(path.join(pkgRoot, "client.js"), "utf8");
assert(client.includes("RuntimePolicySection"), "client.js missing RuntimePolicySection");
assert(client.includes("/dsh-purge-plus/policy"), "client.js missing unified policy endpoint");
assert(!client.includes("h(Safe3SettingsSection"), "client.js still renders legacy Safe3SettingsSection");
assert(!fs.existsSync(path.join(pkgRoot, "test")), "test directory must not ship in package");
console.log(`  package ${pkg.name}@${pkg.version}, tgz present, unified policy panel present`);

if (compat) {
  const regressions = [
    "scripts/test-safe3-parity.mjs",
    "scripts/test-community-1912.mjs",
    "scripts/test-community-194.mjs",
    "scripts/test-community-196.mjs",
    "scripts/test-community-197.mjs",
    "scripts/test-community-198.mjs",
  ];
  for (const rel of regressions) run(`compat:${path.basename(rel)}`, process.execPath, [path.join(ROOT, rel)]);
}

console.log(`\nverify: OK${compat ? " (with curated compatibility regressions)" : ""}`);
