#!/usr/bin/env node
// [dsh-purge-plus] 断言基线（R25）
//
// 门禁审计 D §2.5 指出：[50] 的断言下限是**手写常量**
//   MIN = { r11: 40, r13: 25, r14: 30, r15: 12 }，而实测 46 / 29 / 34 / 15 ——
//   余量只有 6 / 4 / 4 / 3。把某个脚本一半的断言删掉（不删到地板以下）不会有任何
//   门禁发现，因为常量不会随脚本变化而移动。
//
// 做法：把「每个回归脚本在**今天**跑出的断言数」记成快照，判据变成棘轮：
//   · 比基线少 1 条 → 红（删断言、或某条断言被改成静默跳过）
//   · 比基线多     → 提示「基线该更新了」并给出更新命令（不自动写，更新是人的决定）
//   · 脚本消失     → 红
//
// 为什么用「通过 + 失败」而不是「通过」：把一条断言从「通过」改成「失败」时，
// 通过数同样会掉，但那是测试红了、[33]/[46] 会先响。基线记总数，掉 1 条就红，
// 两种改动都拦得住，且不会因为「某条断言按条件跳过」而误报成「删了断言」。
//
// 用法：
//   node scripts/check-assertion-baseline.mjs                 # 核对（只读）
//   node scripts/check-assertion-baseline.mjs --json
//   node scripts/check-assertion-baseline.mjs --update        # 把当前实测写回基线
//
// 基线文件：scripts/assertion-baseline.json（随包分发，装好的包里也能核对）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isTestScript, listTestScripts } from "./verify-groups.mjs";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE = path.resolve(argOf("baseline", path.join(ROOT, "scripts", "assertion-baseline.json")));
const asJson = argv.includes("--json");
const doUpdate = argv.includes("--update");
/* 「删除 / 减少」是合法动作，但必须是人明确点头的。
   不加这个口子的话 `--update` 对这两种情形永远拒绝（死锁）：删掉一个脚本、
   或某个脚本确实该少几条断言时，唯一出路是手改 JSON —— 手改没有记录、也不可审计。
   R26 审计 §4.3 实测过这个死锁。 */
const allowShrink = argv.includes("--allow-shrink");

if (!fs.existsSync(BASELINE)) {
  console.error(`✗ 基线文件不存在：${BASELINE}`);
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(BASELINE, "utf8"));

/* 自指脚本：它自己就在验基线，不能进基线。
   test-assertion-baseline.mjs 会拿真基线做「自洽」断言（基线 N · 实测 M · skip 差额），
   基线一过期它就红；而 `--update` 又要求所有脚本先跑绿 —— 两个条件互锁，死结。
   所以它必须排除，且**只能**排除它：下面那条完整性判据会挡住「顺手多排几个」。 */
const SELF_TESTS = new Set(["test-assertion-baseline.mjs"]);

const entries = Object.entries(doc.scripts || {}).filter(([k]) => isTestScript(k));
if (entries.length === 0) {
  console.error("✗ 基线里没有任何 test-*.mjs 条目（门禁会退化成「全部放行」）");
  process.exit(1);
}

/* 完整性（R26）：磁盘上每一个 test-*.mjs 都必须在基线里。
   以前只遍历基线自己的键 —— 新建一个 test-*.mjs 就自动逃出这条门禁，
   而 [60] 只查「条目数 ≥ 40」这个地板，多一个少一个它看不出来。 */
const onDisk = listTestScripts(path.join(ROOT, "scripts"))
  .filter((n) => !SELF_TESTS.has(n));
const absentFromBaseline = onDisk.filter((n) => !entries.some(([k]) => k === n));

/** 跑一个脚本，取汇总行。判据与 [50] 一致：退出码 0 且失败数 0。 */
function run(name) {
  const fp = path.join(ROOT, "scripts", name);
  if (!fs.existsSync(fp)) return { name, missing: true };
  let out = "";
  let code = 0;
  try {
    out = execFileSync(process.execPath, [fp], {
      cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180000,
    });
  } catch (e) {
    code = e.status === undefined ? 1 : e.status;
    out = `${e.stdout || ""}${e.stderr || ""}`;
  }
  /* 取**最后一处**汇总行，不是第一处。
     R26 实测：某个测试的标题里写了「打印「1 通过 / 0 失败」骗不过去」，
     第一处匹配就落在标题上，于是这个脚本的断言数被记成 1（真实 17）。
     汇总行按约定是最后打印的，取最后一个匹配才对。 */
  const all = [...out.matchAll(/(\d+)\s*通过\s*\/\s*(\d+)\s*失败/g)];
  const m = all.length ? all[all.length - 1] : null;
  if (!m) return { name, code, noSummary: true, out };
  return { name, code, passed: Number(m[1]), failed: Number(m[2]), total: Number(m[1]) + Number(m[2]) };
}

/* 跑的对象是「基线里的 ∪ 磁盘上新出现的」：只跑基线自己的键，新脚本就永远
   进不来 —— 上面那条完整性判据会一直红，而 `--update` 又只重写它跑过的那批，
   于是红到永远。这正是 R26 第一版踩的坑（`--update` 跑完仍然报同一个 FAIL）。 */
const toRun = [...new Set([...entries.map(([k]) => k), ...onDisk])];
const results = toRun.map((name) => ({
  ...run(name), name, base: name in (doc.scripts || {}) ? doc.scripts[name] : undefined,
}));
const problems = [];
const raised = [];
/* 「变少 / 消失」单独一类：正常跑要红，但 `--update --allow-shrink` 允许写回。 */
const shrunk = [];
/* 「本副本跑不到的脚本」与「少了断言的脚本」是两件事，必须分开：
   test-anchor-idempotent.mjs 在仓库里跑金丝雀 + 真实锚点（5 条），
   在装好的包里 vendor/ 不随包分发，它只能跑金丝雀（2 条）——
   这不是删断言，是环境差异。把它当红的后果很严重：
   包内自证永远失败，而 [45] 门的「装完能自证」就此变成空话。
   判定：skipped[name].package 登记该环境**应当**跑出的精确条数，且 exit 0、失败 0。
   少 1 条或多 1 条都与登记不符；不能再用「任意非零缩减」掩盖删断言。 */
const skippedHere = [];

for (const r of results) {
  if (r.missing) { shrunk.push(`${r.name}：脚本不存在（基线里有它）`); continue; }
  if (r.noSummary) { problems.push(`${r.name}：没跑到汇总行（exit ${r.code}）`); continue; }
  if (r.code !== 0 || r.failed !== 0) {
    problems.push(`${r.name}：${r.passed} 通过 / ${r.failed} 失败（exit ${r.code}）—— 脚本本身红了`);
    continue;
  }
  /* 基线里没有它（新脚本）：不是「少了断言」，是「还没登记」。
     登记由 --update 做，正常跑的时候由 registryProblems 报红。 */
  if (r.base === undefined) continue;
  const skipExpected = Number(doc.skipped?.[r.name]?.package);
  if (r.total < r.base && Number.isInteger(skipExpected) && skipExpected > 0 && r.total === skipExpected) {
    skippedHere.push(`${r.name}：${r.total} 条（基线 ${r.base}，本环境登记值 ${skipExpected}）`);
  } else if (r.total < r.base) {
    const detail = doc.skipped?.[r.name] !== undefined ? `，本环境登记值 ${doc.skipped[r.name]?.package ?? "无效"}` : "";
    shrunk.push(`${r.name}：断言 ${r.total} 条 < 基线 ${r.base} 条（少 ${r.base - r.total} 条${detail}）`);
  } else if (r.total > r.base) {
    raised.push(`${r.name}：${r.total} > 基线 ${r.base}（加断言是好事，但要更新基线）`);
  }
}

/* 没登记的脚本也算失败：它们的断言数没人看着。
   但这两条不能挡住 `--update` —— 它们正是 update 要修的东西，挡在一起就死锁了。 */
const registryProblems = [];
if (absentFromBaseline.length > 0) {
  registryProblems.push(`有 ${absentFromBaseline.length} 个 test-*.mjs 不在基线里（新脚本要显式登记）：${absentFromBaseline.join("、")}`);
}
/* 自指排除名单必须恰好 1 个（R26 审计 §4.2 第 3 条）：
   注释写着「只能排除它」，但代码里没有这条约束 —— 往 SELF_TESTS 里加第二个名字
   并从基线删掉对应条目，门禁照样绿。现在把它变成断言。 */
if (SELF_TESTS.size !== 1) {
  registryProblems.push(`SELF_TESTS 只能有 1 项（自指脚本），实际 ${SELF_TESTS.size} 项：${[...SELF_TESTS].join("、")}`);
}
const stale = entries.filter(([k]) => !onDisk.includes(k)).map(([k]) => k);
if (stale.length > 0) {
  registryProblems.push(`基线里有 ${stale.length} 个脚本已不存在（基线过期）：${stale.join("、")}`);
}

for (const [name, spec] of Object.entries(doc.skipped || {})) {
  const expected = Number(spec?.package);
  if (!Number.isInteger(expected) || expected <= 0 || expected >= Number(doc.scripts?.[name] || 0)) {
    registryProblems.push(`${name}：skipped.package 必须是 0 < 条数 < 基线的整数，实际 ${spec?.package ?? JSON.stringify(spec)}`);
  }
}

const current = Object.fromEntries(results.filter((r) => !r.missing && !r.noSummary).map((r) => [r.name, r.total]));


if (doUpdate) {
  if (problems.length > 0) {
    console.error("✗ 有脚本没跑绿，拒绝更新基线：");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  if (shrunk.length > 0 && !allowShrink) {
    console.error("✗ 有脚本被删除或断言变少，拒绝更新基线（确认要接受就加 --allow-shrink）：");
    for (const p of shrunk) console.error(`  ${p}`);
    process.exit(1);
  }
  for (const p of shrunk) console.log(`  · 已接受缩减：${p}`);
  const next = {
    ...doc,
    _about: doc._about,
    updated_at: new Date().toISOString(),
    scripts: current,
  };
  fs.writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  console.log(`✓ 基线已更新：${Object.keys(current).length} 个脚本 · 合计 ${Object.values(current).reduce((a, b) => a + b, 0)} 条断言`);
  process.exit(0);
}

const sumBase = results.reduce((a, r) => a + (r.base || 0), 0);
const sumNow = results.reduce((a, r) => a + (r.total || 0), 0);
const allProblems = [...problems, ...shrunk, ...registryProblems];
const result = {
  baseline: BASELINE,
  skippedHere,
  scripts: current,
  baselineTotal: sumBase,
  currentTotal: sumNow,
  raised,
  shrunk,
  problems: allProblems,
  ok: allProblems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`断言基线：${results.length} 个脚本 · 当前 ${sumNow} 条 / 基线 ${sumBase} 条 · OK`);
  for (const r of raised) console.log(`  · ${r}`);
  for (const r of skippedHere) console.log(`  ○ ${r}`);
} else {
  console.log(`断言基线：${results.length} 个脚本 · 当前 ${sumNow} 条 / 基线 ${sumBase} 条`);
  for (const p of allProblems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
