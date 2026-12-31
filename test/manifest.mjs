#!/usr/bin/env node
// 0.3.0 test manifest: prevents tests from silently disappearing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEST_ROOT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST_ROOT, "..");
const MANIFEST = path.join(TEST_ROOT, "manifest.json");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(fp));
    else if (entry.isFile() && entry.name.endsWith(".test.mjs")) out.push(fp);
  }
  return out;
}

export function listTests() {
  return walk(TEST_ROOT).map((fp) => {
    const rel = path.relative(ROOT, fp).split(path.sep).join("/");
    const category = rel.split("/")[1] || "root";
    return { path: rel, category };
  }).sort((a, b) => a.path.localeCompare(b.path));
}

function writeManifest(list) {
  fs.writeFileSync(MANIFEST, JSON.stringify({ version: 1, files: list }, null, 2) + "\n");
  console.log(`test manifest: wrote ${list.length} files`);
}

function checkManifest(list) {
  if (!fs.existsSync(MANIFEST)) {
    console.error("test manifest: missing test/manifest.json (run node scripts/test-manifest.mjs --update)");
    return 1;
  }
  const saved = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const expected = new Map((saved.files || []).map((x) => [x.path, x.category]));
  const actual = new Map(list.map((x) => [x.path, x.category]));
  const missing = [...expected.keys()].filter((p) => !actual.has(p));
  const extra = [...actual.keys()].filter((p) => !expected.has(p));
  const changed = [...actual.keys()].filter((p) => expected.has(p) && expected.get(p) !== actual.get(p));
  if (missing.length || extra.length || changed.length) {
    if (missing.length) console.error("test manifest: missing from disk:\n  " + missing.join("\n  "));
    if (extra.length) console.error("test manifest: not listed:\n  " + extra.join("\n  "));
    if (changed.length) console.error("test manifest: category changed:\n  " + changed.join("\n  "));
    return 1;
  }
  console.log(`test manifest: OK (${list.length} files)`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const list = listTests();
  if (process.argv.includes("--update")) process.exit(writeManifest(list) || 0);
  process.exit(checkManifest(list));
}
