import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PKG = path.join(ROOT, "dist", "build", "package");
const lib = (rel) => import(pathToFileURL(path.join(PKG, "lib", rel)).href);

test("preset plugin named import and bundled preset dir remain wired", async () => {
  const plugin = await lib("presets-plugin.js");
  const presets = await lib("presets.js");
  assert.equal(typeof plugin.apply, "function");
  assert.equal(typeof presets.bundledPresetDir, "function");
  assert.equal(typeof presets.bundledPresetDir(), "string");
});
