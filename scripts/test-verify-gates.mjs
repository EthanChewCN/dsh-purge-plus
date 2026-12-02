import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "scripts/verify.mjs"), "utf8");
const start = source.indexOf("function regressionResult(");
const end = source.indexOf('console.log("[33]', start);
let passed = 0;
let failed = 0;
const check = (condition, label, actual) => {
  if (condition) { passed += 1; console.log("✓", label); }
  else { failed += 1; console.error("✗", label, actual || ""); }
};
check(start >= 0 && end > start, "verify 暴露可独立测试的回归汇总判据");
if (start >= 0 && end > start) {
  const judge = new Function(source.slice(start, end) + "\nreturn regressionResult;")();
  const redExit = judge("red-exit.mjs", "2 通过 / 0 失败", 1);
  check(redExit.error !== null && redExit.pass === 0, "非零退出始终失败");
  const badCount = judge("bad-count.mjs", "1 通过 / 1 失败", 0);
  check(badCount.error !== null && badCount.pass === 0, "exit 0 也不能掩盖汇总里的失败数", badCount);
  const empty = judge("empty.mjs", "0 通过 / 0 失败", 0);
  check(empty.error !== null && empty.pass === 0, "零断言仍被门禁拒绝");
  const missing = judge("missing.mjs", "no summary", 0);
  check(missing.error !== null, "缺汇总仍被门禁拒绝");
  const green = judge("green.mjs", "noise\n1 通过 / 1 失败\n12 通过 / 0 失败", 0);
  check(green.error === null && green.pass === 12, "读取最后一个汇总且只累计真实全绿", green);
}
console.log(`${passed} 通过 / ${failed} 失败`);
process.exitCode = failed ? 1 : 0;
