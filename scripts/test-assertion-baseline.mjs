#!/usr/bin/env node
// [dsh-purge-plus] 断言基线闸门自己的回归（R25 的元测试）
//
// scripts/check-assertion-baseline.mjs 把「每个回归脚本该有多少条断言」从手写常量
// 换成快照棘轮。判定器不判的时候，验收会显示「断言数达标」而实际没人管 ——
// 与它要防的东西同形。这里用合成包把判定器逐个弄坏，断言它必须红。
//
// R25 要堵的形状（门禁审计 D §2.5）：把某个脚本一半的断言删掉（不退到地板以下），
// 旧的手写常量发现不了。新判据必须发现。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHECKER = path.join(ROOT, "scripts", "check-assertion-baseline.mjs");
const testArgs = process.argv.slice(2);
const REAL_ONLY = testArgs.includes("--real-only");
const SYNTHETIC_ONLY = testArgs.includes("--synthetic-only");
if ((REAL_ONLY && SYNTHETIC_ONLY)
  || testArgs.some((a) => a !== "--real-only" && a !== "--synthetic-only")) {
  console.error("用法：node scripts/test-assertion-baseline.mjs [--real-only | --synthetic-only]");
  process.exit(2);
}

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "assert-base-"));
const SCRIPTS = path.join(tmp, "scripts");
fs.mkdirSync(SCRIPTS, { recursive: true });

/* R26：每个用例必须先清空合成 scripts/（只留判定器自己）。
   在此之前所有用例共用一个目录，前面用例留下的**故意弄坏的**脚本会被后面的
   `--update` 一起跑到 —— 于是「有红时拒绝更新」这条正确行为把 [9] 判成了失败。
   共享可变夹具制造的失败，读起来像是判定器坏了，实际是夹具脏了。 */
function resetFixtures() {
  for (const f of fs.readdirSync(SCRIPTS)) {
    if (f !== "check-assertion-baseline.mjs" && f !== "verify-groups.mjs") fs.rmSync(path.join(SCRIPTS, f), { force: true });
  }
}

/** 造一个「回归脚本」：打 n 条断言，failed 条失败。 */
function makeTest(name, { n = 10, failed = 0, exitCode } = {}) {
  const lines = [`let bad = 0;`];
  for (let i = 0; i < n - failed; i += 1) lines.push(`console.log("  ✓ 断言 ${i}");`);
  for (let i = 0; i < failed; i += 1) lines.push(`bad += 1; console.error("  ✗ 断言失败 ${i}");`);
  lines.push(`console.log("${n} 通过 / " + bad + " 失败");`);
  lines.push(`process.exit(${exitCode === undefined ? "bad > 0 ? 1 : 0" : exitCode});`);
  fs.writeFileSync(path.join(SCRIPTS, name), lines.join("\n") + "\n", "utf8");
}

function writeBaseline(scripts, extra = {}) {
  const fp = path.join(tmp, "baseline.json");
  fs.writeFileSync(fp, JSON.stringify({ scripts, ...extra }, null, 2), "utf8");
  return fp;
}

function run(baselinePath, extra = []) {
  try {
    const out = execFileSync(process.execPath, [
      CHECKER, `--baseline=${baselinePath}`, ...extra,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: tmp });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

/* CHECKER 用 import.meta.dirname 找 ROOT，再读 ROOT/scripts/<name>.mjs。
   合成包要测就得让判定器在**合成根**下跑，所以复制一份判定器到 tmp/scripts。 */
fs.copyFileSync(CHECKER, path.join(SCRIPTS, "check-assertion-baseline.mjs"));
fs.copyFileSync(path.join(ROOT, "scripts", "verify-groups.mjs"), path.join(SCRIPTS, "verify-groups.mjs"));
const LOCAL_CHECKER = path.join(SCRIPTS, "check-assertion-baseline.mjs");

function run2(baselinePath, extra = []) {
  try {
    const out = execFileSync(process.execPath, [
      LOCAL_CHECKER, `--baseline=${baselinePath}`, ...extra,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: tmp });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

/* 本元测试的合成用例**不需要**围堵真实基线：它们全部用 --baseline= 指向自己的
   临时文件，判定器只读那一个。唯一会碰到真文件的是 [10]，那也是只读核对。 */
let restoreRealBaseline = () => {};
process.on("exit", () => restoreRealBaseline());

/* 默认仍跑完整 18 条。变异清单可只跑与该变异有关的子集，避免每条合成变异
   都重复真实仓库的 51 脚本全量；真实基线变异则反向只跑 [10]。 */
if (!REAL_ONLY) {
console.log("[1] 断言数与基线相同 → 通过");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 10 });
  makeTest("test-beta.mjs", { n: 6 });
  const b = writeBaseline({ "test-alpha.mjs": 10, "test-beta.mjs": 6 });
  const r = run2(b);
  r.code === 0 && /当前 16 条 \/ 基线 16 条/.test(r.out)
    ? ok("与基线一致判绿，并输出两侧数字")
    : bad(`合格输入被判红：${r.out.trim()}`);
}

console.log("[2] 删掉一半断言（仍全绿）→ 必须红（这是旧手写常量漏掉的形状）");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 5 });
  const b = writeBaseline({ "test-alpha.mjs": 10, "test-beta.mjs": 6 });
  const r = run2(b);
  r.code !== 0 && /test-alpha\.mjs：断言 5 条 < 基线 10 条/.test(r.out)
    ? ok("少一半断言被点出并判红")
    : bad(`少断言没被抓：${r.out.trim()}`);
}

console.log("[3] 断言变多 → 不判红，但要提示更新基线");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 12 });
  makeTest("test-beta.mjs", { n: 6 });
  const b = writeBaseline({ "test-alpha.mjs": 10, "test-beta.mjs": 6 });
  const r = run2(b);
  r.code === 0 && /test-alpha\.mjs：12 > 基线 10/.test(r.out)
    ? ok("加断言判绿并提示更新")
    : bad(`加断言处理不对：${r.out.trim()}`);
}

console.log("[4] 脚本本身红了 → 必须红（不能只看条数）");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 10, failed: 3 });
  const b = writeBaseline({ "test-alpha.mjs": 10 });
  const r = run2(b);
  r.code !== 0 && /10 通过 \/ 3 失败/.test(r.out)
    ? ok("失败的脚本被点出来")
    : bad(`失败脚本没被抓：${r.out.trim()}`);
}

console.log("[5] 脚本消失 → 必须红（基线里有它，盘上没有）");
{
  resetFixtures();
  fs.rmSync(path.join(SCRIPTS, "test-alpha.mjs"), { force: true });
  makeTest("test-beta.mjs", { n: 6 });
  const b = writeBaseline({ "test-alpha.mjs": 10, "test-beta.mjs": 6 });
  const r = run2(b);
  r.code !== 0 && /test-alpha\.mjs：脚本不存在/.test(r.out)
    ? ok("消失的脚本被点出来")
    : bad(`消失的脚本没被抓：${r.out.trim()}`);
}

console.log("[6] 跑到一半崩（没有汇总行）→ 必须红");
{
  resetFixtures();
  fs.writeFileSync(path.join(SCRIPTS, "test-crash.mjs"), 'throw new Error("boom");\n', "utf8");
  const b = writeBaseline({ "test-crash.mjs": 3 });
  const r = run2(b);
  r.code !== 0 && /没跑到汇总行/.test(r.out)
    ? ok("崩溃脚本被点出来")
    : bad(`崩溃脚本没被抓：${r.out.trim()}`);
}

console.log("[7] 基线文件不存在 → 必须红（缺基线就是「全部放行」）");
{
  resetFixtures();
  const r = run2(path.join(tmp, "no-such-baseline.json"));
  r.code !== 0 && /基线文件不存在/.test(r.out)
    ? ok("缺基线被拒")
    : bad(`缺基线通过了：${r.out.trim()}`);
}

console.log("[8] 基线为空（没有任何 test-*.mjs 条目）→ 必须红");
{
  resetFixtures();
  const b = writeBaseline({ "not-a-test.json": 5 });
  const r = run2(b);
  r.code !== 0 && /没有任何 test-\*\.mjs 条目/.test(r.out)
    ? ok("空基线被拒")
    : bad(`空基线通过了：${r.out.trim()}`);
}

console.log("[9] --update 会把当前实测写回基线，但有红时拒绝");
{
  resetFixtures();
  makeTest("test-gamma.mjs", { n: 7 });
  const b = writeBaseline({ "test-gamma.mjs": 5 });
  const r1 = run2(b, ["--update"]);
  const written = JSON.parse(fs.readFileSync(b, "utf8"));
  r1.code === 0 && written.scripts["test-gamma.mjs"] === 7
    ? ok("--update 写回实测值（5 → 7）")
    : bad(`--update 没写回：${r1.out.trim()} / ${JSON.stringify(written.scripts)}`);

  makeTest("test-gamma.mjs", { n: 3 });
  const r2 = run2(b, ["--update"]);
  r2.code !== 0 && /拒绝更新基线/.test(r2.out)
    ? ok("断言变少时 --update 拒绝（不能拿更新抹掉删除）")
    : bad(`--update 在断言变少时也更新了：${r2.out.trim()}`);
}
}

if (!SYNTHETIC_ONLY) {
console.log("[10] 真实仓库的基线必须自洽（基线就在本仓库里）");
{
  resetFixtures();
  /* 这一条是**棘轮**：当前实测必须等于基线。
     第一版写成「跑一遍判定器，退出码 0 就算绿」—— 那是错的：基线被抬高 1 条时
     判定器判红（少 1 条），但这里只看退出码，所以照样绿。审计的变异 M86
     （把基线改小 1 条）因此没被检出，是变异门禁把它抓出来的。 */
  restoreRealBaseline();
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "assertion-baseline.json"), "utf8"));
  const baseTotal = Object.values(doc.scripts || {}).reduce((a, b) => a + Number(b || 0), 0);
  let report = null;
  let runError = "";
  try {
    const out = execFileSync(process.execPath, [CHECKER, "--json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    report = JSON.parse(out);
  } catch (e) {
    runError = `${e.stdout || ""}${e.stderr || ""}`.trim();
    try { report = JSON.parse(e.stdout || ""); } catch { /* 保留原始错误 */ }
  }
  if (!report) {
    bad(`真实基线判定器没有返回 JSON：${runError}`);
  } else {
    /* 一次 --json 同时给出判定状态、总数与逐脚本数；不再为同一批 51 个脚本
       先跑普通汇总、再跑 JSON 汇总（R29 性能审计：重复全量约占此元测试一半）。 */
    const cur = Number(report.currentTotal);
    const curPer = report.scripts || {};
    const skipNames = Object.keys(doc.skipped || {});
    const expect = baseTotal - skipNames.reduce((a, n) => a + (Number(doc.scripts?.[n] || 0) - Number(curPer[n] || 0)), 0);
    report.ok === true && expect === cur
      ? ok(`真实基线自洽（基线 ${baseTotal} · 实测 ${cur} · skip 差额 ${baseTotal - expect}）`)
      : bad(`真实基线对不上：基线 ${baseTotal} 条，实测 ${cur} 条，按 skip 扣除应为 ${expect} 条；${(report.problems || []).join(" | ") || runError}`);
  }
}
}

if (!REAL_ONLY) {
console.log("[11] 缩减必须有明确的出口：--update 拒绝，--update --allow-shrink 接受");
{
  /* R26 审计 §4.3：不加这个口子的话，删掉一个脚本或某个脚本确实该少几条断言时，
     `--update` 永远拒绝，唯一出路是手改 JSON —— 手改没有记录、也不可审计。 */
  resetFixtures();
  makeTest("test-shrink.mjs", { n: 10 });
  const b = writeBaseline({ "test-shrink.mjs": 10 });
  makeTest("test-shrink.mjs", { n: 5 });
  const r1 = run2(b, ["--update"]);
  r1.code !== 0 && /allow-shrink/.test(r1.out)
    ? ok("--update 在断言变少时拒绝，并提示 --allow-shrink")
    : bad(`--update 没有拒绝或没给出口：${r1.out.trim()}`);
  const r2 = run2(b, ["--update", "--allow-shrink"]);
  const written = JSON.parse(fs.readFileSync(b, "utf8"));
  r2.code === 0 && written.scripts["test-shrink.mjs"] === 5
    ? ok("--allow-shrink 之后写回缩减后的值（5）")
    : bad(`--allow-shrink 没生效：${r2.out.trim()} / ${JSON.stringify(written.scripts)}`);
  /* 缩减出口只对「变少 / 消失」开放；脚本自己红了仍然必须拒绝。 */
  makeTest("test-shrink.mjs", { n: 5, failed: 2 });
  const r3 = run2(b, ["--update", "--allow-shrink"]);
  r3.code !== 0 && /拒绝更新基线/.test(r3.out)
    ? ok("脚本本身红了时，--allow-shrink 也不放行")
    : bad(`--allow-shrink 放行了红脚本：${r3.out.trim()}`);
}

console.log("[12] test-Weak.mjs 与小写脚本走同一完整性口径（R28）");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 3 });
  makeTest("test-Weak.mjs", { n: 4 });
  const missing = writeBaseline({ "test-alpha.mjs": 3 });
  const r1 = run2(missing);
  r1.code !== 0 && /test-Weak\.mjs/.test(r1.out) && /不在基线里/.test(r1.out)
    ? ok("大写/混合名测试未被 [60] 漏掉，缺登记会红")
    : bad(`test-Weak.mjs 仍逃出 [60]：${r1.out.trim()}`);
  const complete = writeBaseline({ "test-alpha.mjs": 3, "test-Weak.mjs": 4 });
  const r2 = run2(complete);
  r2.code === 0 && /当前 7 条 \/ 基线 7 条/.test(r2.out)
    ? ok("登记后同一文件正常计入断言总数")
    : bad(`test-Weak.mjs 登记后仍不通过：${r2.out.trim()}`);
}

console.log("[13] 环境跳过只能等于登记的精确条数，不能任意缩减");
{
  resetFixtures();
  makeTest("test-alpha.mjs", { n: 1 });
  const b = writeBaseline({ "test-alpha.mjs": 5 }, {
    skipped: { "test-alpha.mjs": { package: 2 } },
  });
  const reduced = run2(b);
  reduced.code !== 0 && /本环境登记值 2/.test(reduced.out)
    ? ok("环境跳过从登记 2 条再减到 1 条会红")
    : bad(`任意非零缩减仍被跳过标记洗绿：${reduced.out.trim()}`);
  makeTest("test-alpha.mjs", { n: 2 });
  const exact = run2(b);
  exact.code === 0 && /本环境登记值 2/.test(exact.out)
    ? ok("精确跑出登记的 2 条时才按环境差异放行")
    : bad(`精确环境条数未通过：${exact.out.trim()}`);
}
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
