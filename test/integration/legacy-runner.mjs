import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function parseLegacySummary(output) {
  const matches = [...String(output || "").matchAll(/(\d+)\s*通过\s*\/\s*(\d+)\s*失败/g)];
  if (!matches.length) return null;
  const last = matches[matches.length - 1];
  return { pass: Number(last[1]), fail: Number(last[2]) };
}

/** Run one moved 0.2.5 behavioral fixture in its own Node process. */
export function runLegacy(file) {
  const script = path.join(ROOT, "test", "legacy", file);
  const result = spawnSync(process.execPath, [script], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
    throw new Error(`${file} exited ${result.status}\n${output.slice(-3000)}`);
  }
  const output = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
  const summary = parseLegacySummary(output);
  if (!summary) throw new Error(`${file} printed no "N 通过 / M 失败" summary\n${output.slice(-3000)}`);
  if (summary.fail !== 0) throw new Error(`${file} reported ${summary.fail} failed assertions despite exit 0\n${output.slice(-3000)}`);
  if (summary.pass <= 0) throw new Error(`${file} reported 0 passing assertions (skip/empty fixture is not a pass)\n${output.slice(-3000)}`);
}
