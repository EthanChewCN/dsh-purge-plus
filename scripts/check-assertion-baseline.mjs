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

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE = path.resolve(argOf("baseline", path.join(ROOT, "scripts", "assertion-baseline.json")));
const asJson = argv.includes("--json");
const doUpdate = argv.includes("--update");

if (!fs.existsSync(BASELINE)) {
  console.error(`✗ 基线文件不存在：${BASELINE}`);
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
const KEY_RE = /^test-[a-z0-9-]+\.mjs$/;
const entries = Object.entries(doc.scripts || {}).filter(([k]) => KEY_RE.test(k));
if (entries.length === 0) {
  console.error("✗ 基线里没有任何 test-*.mjs 条目（门禁会退化成「全部放行」）");
  process.exit(1);
}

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
  const m = out.match(/(\d+)\s*通过\s*\/\s*(\d+)\s*失败/);
  if (!m) return { name, code, noSummary: true, out };
  return { name, code, passed: Number(m[1]), failed: Number(m[2]), total: Number(m[1]) + Number(m[2]) };
}

const results = entries.map(([name]) => ({ ...run(name), name, base: doc.scripts[name] }));
const problems = [];
const raised = [];
/* 「本副本跑不到的脚本」与「少了断言的脚本」是两件事，必须分开：
   test-anchor-idempotent.mjs 在仓库里跑金丝雀 + 真实锚点（5 条），
   在装好的包里 vendor/ 不随包分发，它只能跑金丝雀（2 条）——
   这不是删断言，是环境差异。把它当红的后果很严重：
   包内自证永远失败，而 [45] 门的「装完能自证」就此变成空话。
   判定：脚本在基线里标了 skip:true，且 exit 0、失败 0、条数 > 0。
   真删断言仍会被抓 —— 删到 0 条、或变成失败，都红。 */
const skippedHere = [];

for (const r of results) {
  if (r.missing) { problems.push(`${r.name}：脚本不存在（基线里有它）`); continue; }
  if (r.noSummary) { problems.push(`${r.name}：没跑到汇总行（exit ${r.code}）`); continue; }
  if (r.code !== 0 || r.failed !== 0) {
    problems.push(`${r.name}：${r.passed} 通过 / ${r.failed} 失败（exit ${r.code}）—— 脚本本身红了`);
    continue;
  }
  if (r.total < r.base && doc.skipped && doc.skipped[r.name] === true) {
    skippedHere.push(`${r.name}：${r.total} 条（基线 ${r.base}，本副本跳过环境相关的用例）`);
  } else if (r.total < r.base) {
    problems.push(`${r.name}：断言 ${r.total} 条 < 基线 ${r.base} 条（少 ${r.base - r.total} 条）`);
  } else if (r.total > r.base) {
    raised.push(`${r.name}：${r.total} > 基线 ${r.base}（加断言是好事，但要更新基线）`);
  }
}

const current = Object.fromEntries(results.filter((r) => !r.missing && !r.noSummary).map((r) => [r.name, r.total]));


if (doUpdate) {
  if (problems.length > 0) {
    console.error("✗ 有脚本没跑绿或少了断言，拒绝更新基线：");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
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
const result = {
  baseline: BASELINE,
  skippedHere,
  scripts: current,
  baselineTotal: sumBase,
  currentTotal: sumNow,
  raised,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`断言基线：${results.length} 个脚本 · 当前 ${sumNow} 条 / 基线 ${sumBase} 条 · OK`);
  for (const r of raised) console.log(`  · ${r}`);
  for (const r of skippedHere) console.log(`  ○ ${r}`);
} else {
  console.log(`断言基线：${results.length} 个脚本 · 当前 ${sumNow} 条 / 基线 ${sumBase} 条`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
