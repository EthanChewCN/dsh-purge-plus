#!/usr/bin/env node
// 0.3.0 upstream intake workflow: fetch -> diff -> triage -> decide -> check.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCK_FILE = path.join(ROOT, "upstream.lock.json");
const SKIP_DIRS = new Set([".git", "node_modules"]);
const SKIP_FILES = (name) => name.startsWith("._") || name === ".DS_Store";

function die(message) {
  console.error(message);
  process.exit(1);
}

function readJson(fp) {
  return JSON.parse(fs.readFileSync(fp, "utf8"));
}

function sha256File(fp) {
  return crypto.createHash("sha256").update(fs.readFileSync(fp)).digest("hex");
}

function walk(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || SKIP_FILES(entry.name)) continue;
    const fp = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(fp, base, out);
    else if (entry.isFile()) out.push(path.relative(base, fp).split(path.sep).join("/"));
  }
  return out;
}

export function contentDigest(dir) {
  const hash = crypto.createHash("sha256");
  const visit = (rel = "") => {
    const abs = path.join(dir, rel);
    const entries = fs.readdirSync(abs, { withFileTypes: true })
      .map((d) => d.name)
      .filter((name) => !SKIP_FILES(name) && !SKIP_DIRS.has(name))
      .sort();
    for (const name of entries) {
      const childRel = rel ? `${rel}/${name}` : name;
      const childAbs = path.join(dir, childRel);
      if (fs.statSync(childAbs).isDirectory()) visit(childRel);
      else {
        hash.update(`${childRel}\0`);
        hash.update(crypto.createHash("sha256").update(fs.readFileSync(childAbs)).digest("hex"));
        hash.update("\n");
      }
    }
  };
  visit("");
  return hash.digest("hex");
}

function listFilesWithHashes(dir) {
  const map = new Map();
  for (const rel of walk(dir)) map.set(rel, sha256File(path.join(dir, rel)));
  return map;
}

function routesOf(dir) {
  const routes = new Set();
  const re = /["'`](\/dsh-purge(?:-plus)?\/[a-z0-9/_-]+)["'`]/gi;
  for (const rel of walk(dir)) {
    if (!rel.endsWith(".js") && !rel.endsWith(".mjs")) continue;
    const text = fs.readFileSync(path.join(dir, rel), "utf8");
    let m;
    while ((m = re.exec(text))) routes.add(m[1]);
  }
  return [...routes].sort();
}

function packageInfo(dir) {
  const fp = path.join(dir, "package.json");
  if (!fs.existsSync(fp)) return {};
  const pkg = readJson(fp);
  return { name: pkg.name || "", version: pkg.version || "" };
}

export function diffTrees(name, upstreamDir, vendorDir) {
  const a = listFilesWithHashes(upstreamDir);
  const b = listFilesWithHashes(vendorDir);
  const added = [...a.keys()].filter((p) => !b.has(p)).sort();
  const removed = [...b.keys()].filter((p) => !a.has(p)).sort();
  const modified = [...a.keys()].filter((p) => b.has(p) && a.get(p) !== b.get(p)).sort();
  const upstreamRoutes = routesOf(upstreamDir);
  const vendorRoutes = routesOf(vendorDir);
  const candidates = [];
  for (const p of added.filter((x) => x.startsWith("lib/") || x.startsWith("skills/") || x.startsWith("presets/"))) {
    candidates.push({ kind: "file", path: p, decision: "unreviewed" });
  }
  for (const r of upstreamRoutes.filter((x) => !vendorRoutes.includes(x))) {
    candidates.push({ kind: "route", path: r, decision: "unreviewed" });
  }
  return {
    name,
    upstream: packageInfo(upstreamDir),
    vendor: packageInfo(vendorDir),
    counts: { added: added.length, removed: removed.length, modified: modified.length },
    added, removed, modified,
    routes: { upstream: upstreamRoutes, vendor: vendorRoutes, added: upstreamRoutes.filter((x) => !vendorRoutes.includes(x)) },
    candidates,
  };
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function writeReport(name, diff) {
  const dir = path.join(ROOT, "reports", "upstream");
  ensureDir(dir);
  const version = diff.upstream.version || "unknown";
  const json = path.join(dir, `${name}-${version}.json`);
  const md = path.join(dir, `${name}-${version}.md`);
  fs.writeFileSync(json, JSON.stringify(diff, null, 2) + "\n");
  const lines = [
    `# Upstream diff: ${name} ${version}`,
    "",
    `- vendor: ${diff.vendor.name || ""} ${diff.vendor.version || ""}`,
    `- counts: added=${diff.counts.added} removed=${diff.counts.removed} modified=${diff.counts.modified}`,
    `- new routes: ${diff.routes.added.length ? diff.routes.added.join(", ") : "(none)"}`,
    "",
    "## Added",
    ...(diff.added.length ? diff.added.map((p) => `- ${p}`) : ["- (none)"]),
    "",
    "## Removed",
    ...(diff.removed.length ? diff.removed.map((p) => `- ${p}`) : ["- (none)"]),
    "",
    "## Modified",
    ...(diff.modified.length ? diff.modified.map((p) => `- ${p}`) : ["- (none)"]),
    "",
    "## Triage candidates",
    ...(diff.candidates.length ? diff.candidates.map((c) => `- [${c.kind}] ${c.path} — ${c.decision}`) : ["- (none)"]),
    "",
  ];
  fs.writeFileSync(md, lines.join("\n"));
  return { json, md };
}

function writeTriage(name, diff) {
  const dir = path.join(ROOT, "upstream-decisions");
  ensureDir(dir);
  const version = diff.upstream.version || "unknown";
  const fp = path.join(dir, `${name}-${version}.json`);
  const existing = fs.existsSync(fp) ? readJson(fp) : null;
  const prior = new Map((existing?.candidates || []).map((c) => [`${c.kind}:${c.path}`, c.decision]));
  const out = {
    upstream: name,
    version,
    status: existing?.status || "unreviewed",
    candidates: diff.candidates.map((c) => ({
      ...c,
      decision: prior.get(`${c.kind}:${c.path}`) || "unreviewed",
    })),
  };
  fs.writeFileSync(fp, JSON.stringify(out, null, 2) + "\n");
  return fp;
}

function checkLock() {
  const lock = readJson(LOCK_FILE);
  let bad = 0;
  for (const [name, entry] of Object.entries(lock.upstreams || {})) {
    const vendorDir = path.join(ROOT, entry.vendor);
    if (!fs.existsSync(vendorDir)) { console.error(`upstream check: ${name} vendor missing: ${entry.vendor}`); bad += 1; continue; }
    const actual = contentDigest(vendorDir);
    if (actual !== entry.contentDigest) {
      console.error(`upstream check: ${name} digest mismatch: lock=${entry.contentDigest} vendor=${actual}`);
      bad += 1;
    }
    const decisionPath = entry.decisions ? path.join(ROOT, entry.decisions) : "";
    if (!decisionPath || !fs.existsSync(decisionPath)) {
      console.error(`upstream check: ${name} decision record missing: ${entry.decisions || "(unset)"}`);
      bad += 1;
      continue;
    }
    const decision = readJson(decisionPath);
    const unresolved = (decision.candidates || []).filter((c) => !c.decision || c.decision === "unreviewed");
    if (unresolved.length) {
      console.error(`upstream check: ${name} has ${unresolved.length} unreviewed candidates`);
      bad += 1;
    }
  }
  if (bad) process.exit(1);
  console.log("upstream check: OK");
}

function main() {
  const [cmd, name, ...rest] = process.argv.slice(2);
  if (cmd === "check") return checkLock();
  if (cmd === "diff" || cmd === "triage") {
    if (!name || !rest[0]) die(`usage: node scripts/upstream.mjs ${cmd} <name> <upstream-dir>`);
    const lock = readJson(LOCK_FILE);
    const entry = lock.upstreams?.[name];
    if (!entry) die(`unknown upstream: ${name}`);
    const upstreamDir = path.resolve(rest[0]);
    const vendorDir = path.join(ROOT, entry.vendor);
    const diff = diffTrees(name, upstreamDir, vendorDir);
    if (cmd === "triage") {
      const fp = writeTriage(name, diff);
      console.log(`upstream triage: wrote ${path.relative(ROOT, fp)} (${diff.candidates.length} candidates)`);
      return;
    }
    const { json, md } = writeReport(name, diff);
    console.log(`upstream diff: ${diff.counts.added} added, ${diff.counts.removed} removed, ${diff.counts.modified} modified`);
    console.log(`  ${path.relative(ROOT, json)}`);
    console.log(`  ${path.relative(ROOT, md)}`);
    return;
  }
  if (cmd === "fetch") {
    if (!name) die("usage: node scripts/upstream.mjs fetch <name> [--ref <ref>] [--dest <dir>]");
    const lock = readJson(LOCK_FILE);
    const entry = lock.upstreams?.[name];
    if (!entry) die(`unknown upstream: ${name}`);
    const refIdx = rest.indexOf("--ref");
    const destIdx = rest.indexOf("--dest");
    const ref = refIdx >= 0 ? rest[refIdx + 1] : entry.ref;
    const dest = destIdx >= 0 ? path.resolve(rest[destIdx + 1]) : path.join(ROOT, ".upstream-cache", `${name}-${ref || "main"}`);
    if (fs.existsSync(dest)) die(`destination exists: ${dest}`);
    ensureDir(path.dirname(dest));
    const args = ["clone", "--depth", "1"];
    if (ref) args.push("--branch", ref);
    args.push(entry.repo, dest);
    const r = spawnSync("git", args, { stdio: "inherit" });
    if (r.status !== 0) process.exit(r.status ?? 1);
    console.log(`upstream fetch: ${name} -> ${dest}`);
    return;
  }
  die("usage: node scripts/upstream.mjs <fetch|diff|triage|check> ...");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
