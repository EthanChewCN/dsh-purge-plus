#!/usr/bin/env node
// 0.3.0 verification orchestrator. It verifies the current architecture through
// the new seams: manifest, tiered tests, build, generated docs, upstream lock,
// package shape, and optional curated compatibility regressions.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
/* --no-host 是旧发布手册的兼容写法：新入口没有宿主组，保留它时仍执行全部兼容回归。 */
const compat = args.has("--compat") || args.has("--full") || args.has("--no-host");
const noBuild = args.has("--no-build");
const release = args.has("--release");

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
run("legacy-inventory", process.execPath, [path.join(ROOT, "test", "legacy-migration.mjs")]);
if (!noBuild) run("build", process.execPath, [path.join(ROOT, "scripts", "build.mjs")]);
else assert(fs.existsSync(path.join(ROOT, "dist", "build", "package", "package.json")), "--no-build requires an existing dist/build/package");
run("tests", process.execPath, [path.join(ROOT, "test", "run.mjs")]);
run("docs", process.execPath, [path.join(ROOT, "scripts", "gen-docs.mjs"), "--check"]);
run("upstream", process.execPath, [path.join(ROOT, "scripts", "upstream.mjs"), "check"]);

process.stdout.write("\n[package]\n");
const repo = JSON.parse(fs.readFileSync(path.join(ROOT, "overlay", "repo.json"), "utf8"));
const pkgRoot = path.join(ROOT, "dist", "build", "package");
const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));
assert(pkg.version === repo.version, `package version ${pkg.version} != repo version ${repo.version}`);
const tgz = path.join(ROOT, "dist", `dsh-purge-plus-${repo.version}.tgz`);
assert(fs.existsSync(tgz), `missing ${tgz}`);
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "dist", "build", ".manifest.json"), "utf8"));
assert(manifest.version === repo.version, `build manifest version ${manifest.version} != repo version ${repo.version}`);
const tgzSha = crypto.createHash("sha256").update(fs.readFileSync(tgz)).digest("hex");
assert(tgzSha === manifest.tgz?.sha256, "tgz sha256 does not match build manifest");
const contentFile = fs.readFileSync(path.join(ROOT, "dist", `dsh-purge-plus-${repo.version}.tgz.content`), "utf8").trim();
assert(contentFile === manifest.digest && manifest.tgz?.content === manifest.digest, "tgz content digest does not match build manifest");
assert(fs.existsSync(path.join(pkgRoot, "lib", "runtime-policy.js")), "runtime-policy.js missing from package");
assert(fs.existsSync(path.join(pkgRoot, "lib", "safe3", "routes.js")), "safe3/routes.js missing from package");
const client = fs.readFileSync(path.join(pkgRoot, "client.js"), "utf8");
assert(client.includes("RuntimePolicySection"), "client.js missing RuntimePolicySection");
assert(client.includes("/dsh-purge-plus/policy"), "client.js missing unified policy endpoint");
assert(client.includes("dshpp-policy-summary") && client.includes("dshpp-policy-caps"), "client.js missing responsive policy grid");
assert(client.includes("dshpp-policy-pill") && client.includes("background: #2563eb"), "client.js missing deep-blue policy dots");
assert(client.includes("Safe 版同轮重抽") && client.includes("Community 版单次重试"), "client.js missing readable refusal engine labels");
assert(!client.includes("需要 refusal.engine="), "client.js still exposes raw refusal.engine requirement ids");
const policyLib = fs.readFileSync(path.join(pkgRoot, "lib", "runtime-policy.js"), "utf8");
assert(policyLib.includes("REFUSAL_ENGINE_LABELS") && policyLib.includes("需开启“") && policyLib.includes("需选择："), "runtime-policy.js missing readable requirement labels");
assert(!policyLib.includes("需要先开启 ${req}") && !policyLib.includes("需要 ${eq[0]}=${eq[1]}"), "runtime-policy.js still exposes raw requirement ids");
assert(!client.includes("h(Safe3SettingsSection"), "client.js still renders legacy Safe3SettingsSection");
assert(!fs.existsSync(path.join(pkgRoot, "test")), "test directory must not ship in package");
const pkgScripts = path.join(pkgRoot, "scripts");
if (fs.existsSync(pkgScripts)) {
  const leaked = fs.readdirSync(pkgScripts).filter((name) => /^(?:test-|check-|mutate-check)|baseline.*\.json$/i.test(name));
  assert(leaked.length === 0, `test/gate tooling leaked into package: ${leaked.join(", ")}`);
}
console.log(`  package ${pkg.name}@${pkg.version}, tgz present, unified policy panel present`);

if (compat) {
  const inventory = JSON.parse(fs.readFileSync(path.join(ROOT, "test", "legacy-migration.json"), "utf8"));
  const regressions = inventory.tests.filter((t) => t.disposition === "compat-retained");
  assert(regressions.length > 0, "legacy-migration.json has no compat-retained entries");
  for (const entry of regressions) {
    run(`compat:${entry.file}`, process.execPath, [path.join(ROOT, entry.source)]);
  }
}

if (release) {
  run("release-notes", process.execPath, [path.join(ROOT, "scripts", "check-release-notes.mjs")]);
  run("tracked-strict", process.execPath, [path.join(ROOT, "scripts", "check-tracked.mjs"), "--strict"]);
  run("rebuild", process.execPath, [path.join(ROOT, "scripts", "check-rebuild.mjs")]);
}

console.log(`\nverify: OK${compat ? " (with curated compatibility regressions)" : ""}`);
