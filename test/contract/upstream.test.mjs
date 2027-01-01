import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const upstream = await import(pathToFileURL(path.join(ROOT, "scripts", "upstream.mjs")).href);

test("upstream lock matches current vendor digests", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "upstream.lock.json"), "utf8"));
  for (const [name, entry] of Object.entries(lock.upstreams)) {
    const vendor = path.join(ROOT, entry.vendor);
    assert.equal(upstream.contentDigest(vendor), entry.contentDigest, `${name} digest`);
    assert.match(String(entry.commit || ""), /^[0-9a-f]{40}$/, `${name} commit must be pinned`);
  }
});

test("diffTrees is zero against itself and reports added files", () => {
  const vendor = path.join(ROOT, "vendor", "community");
  const zero = upstream.diffTrees("community", vendor, vendor);
  assert.deepEqual(zero.counts, { added: 0, removed: 0, modified: 0 });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-upstream-test-"));
  try {
    fs.cpSync(vendor, tmp, { recursive: true });
    fs.mkdirSync(path.join(tmp, "lib"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "lib", "new-capability.js"), "export const x = 1;\n");
    const diff = upstream.diffTrees("community", tmp, vendor);
    assert.ok(diff.added.includes("lib/new-capability.js"));
    assert.ok(diff.candidates.some((c) => c.kind === "file" && c.path === "lib/new-capability.js" && c.decision === "unreviewed"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("current baseline decision records are complete", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "upstream.lock.json"), "utf8"));
  for (const entry of Object.values(lock.upstreams)) {
    const fp = path.join(ROOT, entry.decisions);
    assert.ok(fs.existsSync(fp), entry.decisions);
    const rec = JSON.parse(fs.readFileSync(fp, "utf8"));
    assert.equal(rec.candidates.filter((c) => !c.decision || c.decision === "unreviewed").length, 0);
  }
});

test("retained patches keep 13 ids and the DSH 0.3 local adaptations", async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, "overlay", "files", "lib", "patches", "retained.mjs")).href);
  const rows = mod.RETAINED_PATCHES;
  assert.deepEqual(rows.map((p) => p.id), [6, 7, 8, 9, 10, 14, 15, 16, 35, 51, 59, 60, 62]);
  assert.equal(rows.find((p) => p.id === 9).replacements.length, 3, "#9 保留 DSH 0.3 pauseId 适配");
  const p60 = rows.find((p) => p.id === 60);
  assert.deepEqual(p60.file, ["ptc-tool", "escalation"]);
  assert.ok(p60.replacements[2].pattern.includes("and its nested tool calls"));
  assert.equal(p60.markers.length, 2);
  const p62 = rows.find((p) => p.id === 62);
  assert.deepEqual(p62.file, ["dsh-tools-pipeline"]);
  assert.equal(Object.hasOwn(p62, "fileOptional"), false);
  assert.ok(p62.replacements[0].pattern.includes("approvalDenial"));
});
