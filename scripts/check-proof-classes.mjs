#!/usr/bin/env node
// [dsh-purge-plus] 行为归属门禁（审计 B-3，R24 加固）
//
// 问题：验收里大量断言只是「这行字符串还在文件里」。那种断言能证明代码没被删，
// 但证明不了它做对了事 —— R11 的 18 条缺陷全都在「44/45 组全绿」的验收下活着。
//
// 做法：每个验收组必须在行尾声明它凭什么算数：
//
//   console.log("[12] P0 静默失败四件");  // 回归 test-silent-failures.mjs
//   console.log("[2] 补丁表不变式");      // 结构
//   console.log("[55b] 权限组与补丁表同源"); // 行为
//
//   // 结构            —— 断言的是构建产物本身（计数、命名、文档一致性、能否 import）
//   // 回归 test-a.mjs —— 断言的是行为，由那条回归脚本证明（可逗号列多条）
//   // 行为            —— 断言的是行为，但**内联在本组里**（没有可跑的回归脚本）
//
// 三类各有下限/上限，全部锁在当前实际值上（棘轮：只许按需显式改，不许悄悄漂）：
//   · MIN_STRUCTURAL / MIN_REGRESSION —— 防止「把行为组改标成结构组」绕过 [48]
//   · MAX_INLINE                     —— 「行为」是唯一不受变异认领约束的类，
//                                      没有上限就成了绕过 [48] 最省事的办法
//
// R24（门禁审计 D）修掉的三条自开天窗：
//   P1 组体里可以没有任何判定（把 ok(/bad( 全换成 void( 仍判绿）
//      → 现在每组体内必须至少有一个判定出口（ok/bad/na），且全文件断言数有下限。
//   P2 行尾写 `// 行为` 不在词表里，该组对归属/覆盖统计永久隐形
//      → `行为` 进词表，并计入内联上限。
//   P3 组号正则只认纯数字，`[2b]/[10b]/[55b]` 三个子检查根本不被解析
//      → 组号正则改成 `\d+[a-z]?`，子检查必须有自己的数字基组。
//
// 本脚本只做「归属是否完整 + 组体有没有判定」的判定，不判断归属得对不对 ——
// 那是人和变异门禁的事（scripts/mutate-check.mjs 证明「声明的测试真的会红」，
// scripts/check-mutation-coverage.mjs 证明「每个声明的脚本都被改坏过」）。
//
// 用法：
//   node scripts/check-proof-classes.mjs                 # 查 scripts/verify.mjs
//   node scripts/check-proof-classes.mjs --file X.mjs    # 查别的文件
//   node scripts/check-proof-classes.mjs --pkg DIR       # 指定「包内 scripts」在哪
//   node scripts/check-proof-classes.mjs --json

import fs from "node:fs";
import path from "node:path";
import {
  parseVerifyGroups, groupBodyRange, maskNonCode, perGroupAssertionCounts,
} from "./verify-groups.mjs";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const FILE = path.resolve(argOf("file", path.join(ROOT, "scripts", "verify.mjs")));
const PKG = path.resolve(argOf("pkg",
  fs.existsSync(path.join(ROOT, "dist", "build", "package"))
    ? path.join(ROOT, "dist", "build", "package")
    : ROOT));
const asJson = argv.includes("--json");
/* 元测试口子：合成文件达不到真实断言量，允许压低下限；汇总行会带「下限覆盖」标记。 */
const MIN_ASSERTIONS_ARG = argOf("min-assertions", "");

/** 期望的组数下限/上限。防止「把组拆碎/合并」「改标类别」绕过归属检查。
 *  R17 起锁到当时实际值；R24 因为 2b/10b/55b 三个子检查进入统计而整体 +3；
 *  R26 新增 [60] 断言基线与 [61] 断言形态两组回归 → 结构 27 / 回归 35 / 内联 2 = 64 组。
 *  R27 新增 [62] 编辑进产物 → 回归 36，共 65 组。
 *  R28 新增 [63] Latest 更新通道 → 回归 37，共 66 组。
 *  R29 新增 [67] 红队包迁移块（B-1）→ 结构 28，共 70 组。
 *  任何一类少一个都必须红 —— 把行为组改标成结构组是绕过 [48] 变异覆盖最省事的办法。 */
const MIN_STRUCTURAL = 28;
const MIN_REGRESSION = 37;
const MAX_INLINE = 2;
/** 全文件 ok(/bad( 出现次数的下限（R24 棘轮，当前 767）。
 *  这条守的是 P1 那个实验：把断言全 void 化之后，组头还在、声明还在，
 *  只有这条计数会掉下来。
 *  合成用例（scripts/test-proof-classes.mjs）造的文件只有几十条断言，
 *  所以它用 `--min-assertions=` 把这个下限压到 0；**覆盖会打印在汇总行里**，
 *  verify [47] 断言汇总行不含这个标记 —— 口子只对元测试开，不对验收开。 */
const MIN_ASSERTIONS = 700;

const srcPath = FILE;
let src = fs.readFileSync(srcPath, "utf8");
/* 生产路径内存自挑战（R28）：FILE 保持真实路径，只把指定组的归属声明在内存里
   摘掉。这样「只对生产 verify.mjs 返回正常桩」也无法同时骗过正向与反向两次调用。 */
const SELF_CHALLENGE = argOf("self-challenge", "");
if (SELF_CHALLENGE) {
  const target = parseVerifyGroups(src).find((g) => g.id === SELF_CHALLENGE);
  if (!target) {
    console.error(`FAIL 自挑战组不存在：[${SELF_CHALLENGE}] ${srcPath}`);
    process.exit(1);
  }
  const stripped = target.raw.replace(/\/\/\s*(结构|行为|回归\s+(.+))$/, "// 自挑战：声明已在内存中移除");
  if (stripped === target.raw) {
    console.error(`FAIL 自挑战组本来就没有可移除的声明：[${SELF_CHALLENGE}]`);
    process.exit(1);
  }
  src = src.slice(0, target.index) + stripped + src.slice(target.index + target.raw.length);
}
/* 组头、归属声明、组体边界与逐组计数都来自 verify-groups.mjs（R28 单源）。 */
const heads = parseVerifyGroups(src);
const VERDICT = /\b(ok|bad|na)\s*\(/;
const maskedSrc = maskNonCode(src);
const perGroup = perGroupAssertionCounts(src, heads);

const structural = [];
const regression = [];
const inline = [];
const unmarked = [];
const empty = [];
const badTest = [];
const dup = [];
const seen = new Set();
const numeric = new Set();

for (const h of heads) {
  const id = h.id;
  if (seen.has(id)) dup.push(id);
  seen.add(id);
  if (/^\d+$/.test(id)) numeric.add(id);
}
for (const h of heads) {
  const id = h.id;
  if (h.kind === "unmarked") { unmarked.push(id); continue; }

  /* 组体必须有判定出口：否则「组头 + 声明」就是一个永远绿的壳。 */
  const [from, to] = groupBodyRange(src, heads, h);
  if (!VERDICT.test(src.slice(from, to))) empty.push(id);

  if (h.kind === "structural") { structural.push(id); continue; }
  if (h.kind === "inline") { inline.push(id); continue; }

  const names = h.tests;
  if (names.length === 0) { unmarked.push(id); continue; }
  for (const n of names) {
    if (!/^test-[a-z0-9-]+\.mjs$/.test(n)) badTest.push(`${id}:${n}（名字不合法）`);
    else if (!fs.existsSync(path.join(PKG, "scripts", n))) badTest.push(`${id}:${n}（包内没有）`);
  }
  regression.push(id);
}

/* 子检查（2b/10b/55b）必须有对应的数字基组，否则就是「凭空多出来的一组」 */
const orphanSuffix = [...seen].filter((id) => /[a-z]$/.test(id) && !numeric.has(id.slice(0, -1)));

const assertions = (maskedSrc.match(/\b(ok|bad)\s*\(/g) || []).length;

const problems = [];
if (heads.length === 0) problems.push(`没有解析到任何验收组：${FILE}`);
if (dup.length > 0) problems.push(`组号重复：${dup.join(", ")}`);
if (unmarked.length > 0) problems.push(`没有声明 结构/回归/行为：${unmarked.join(", ")}`);
if (empty.length > 0) problems.push(`组体里没有任何判定（ok/bad/na）：${empty.join(", ")}`);
if (orphanSuffix.length > 0) problems.push(`子检查组没有对应的数字基组：${orphanSuffix.join(", ")}`);
if (badTest.length > 0) problems.push(`声明的回归脚本有问题：${badTest.join(", ")}`);
if (regression.length < MIN_REGRESSION) problems.push(`回归组只有 ${regression.length} 个，下限 ${MIN_REGRESSION}`);
if (structural.length < MIN_STRUCTURAL) problems.push(`结构组只有 ${structural.length} 个，下限 ${MIN_STRUCTURAL}`);
if (inline.length > MAX_INLINE) problems.push(`内联行为组 ${inline.length} 个，上限 ${MAX_INLINE}（「行为」不能拿来绕过变异认领）`);
const minAssertions = MIN_ASSERTIONS_ARG === "" ? MIN_ASSERTIONS : Number(MIN_ASSERTIONS_ARG);
/* ── 逐组断言基线（R27）─────────────────────────────────────────
   元测试（--min-assertions）用的是合成文件，没有真基线；但它可以显式给
   --group-baseline= 来测这条逻辑本身。验收这条路永远走默认基线。 */
const GROUP_BASELINE = path.resolve(argOf("group-baseline",
  path.join(ROOT, "scripts", "group-assertions-baseline.json")));
const UPDATE_GROUPS = argv.includes("--update-groups");
const ALLOW_GROUP_SHRINK = argv.includes("--allow-shrink");
const enforceGroups = UPDATE_GROUPS || MIN_ASSERTIONS_ARG === ""
  || argv.some((a) => a.startsWith("--group-baseline="));
const groupTotal = [...perGroup.values()].reduce((a, b) => a + b, 0);

/* 只在**其它判定全绿**时落盘（R27 审计）：旧版在判定之前无条件写，
   一次「跑一下 --update-groups 让它绿」就把当轮（被掏空的）值固化成新基线，
   而那次运行本来就是红的，没人会把红归因到它。 */
const groupProblems = [];
if (enforceGroups && !UPDATE_GROUPS) {
  const groupDoc = fs.existsSync(GROUP_BASELINE)
    ? JSON.parse(fs.readFileSync(GROUP_BASELINE, "utf8"))
    : null;
  const baseGroups = groupDoc?.groups || null;
  const baseFloors = groupDoc?.floors || null;
  if (baseGroups === null) {
    groupProblems.push(`缺少逐组断言基线 ${GROUP_BASELINE}（先跑 --update-groups）`);
  } else {
    if (!baseFloors || typeof baseFloors !== "object") {
      groupProblems.push("逐组基线缺少独立 floors（不能用下调 groups 单项来洗白删断言）");
    }
    const baselineIds = new Set([...Object.keys(baseGroups), ...Object.keys(baseFloors || {})]);
    for (const id of baselineIds) {
      if (!(Number(baseGroups[id]) > 0) || !(Number(baseFloors?.[id]) > 0)) {
        groupProblems.push(`[${id}] 基线 groups/floors 都必须是正整数且同时存在`);
      }
    }
    for (const [id, now] of perGroup) {
      const floor = Number(baseFloors?.[id]);
      const was = Number(baseGroups[id]);
      if (Number.isFinite(floor) && now < floor) {
        groupProblems.push(`[${id}] 组体断言低于独立地板 ${floor} → ${now}（下调 groups 也不能缩减）`);
      } else if (Number.isFinite(was) && now < was) {
        groupProblems.push(`[${id}] 组体断言 ${was} → ${now}（只许增不许减）`);
      }
    }
    for (const id of baselineIds) {
      if (!perGroup.has(id)) groupProblems.push(`[${id}] 组消失了（基线里有、文件里没有）`);
    }
    /* 基线文件本身的地板（R27 审计）：把每个值改成 0、或删掉某个键，旧代码两条都静默 ——
       `Number(0) < 0` 不成立，`Number(undefined)` 是 NaN 被 `!isFinite` 跳过。
       整个棘轮是单点，改一个 JSON 数字就全关，而 git diff 里只是几行数字。 */
    /* 地板只对**验收路径**生效：元测试用合成文件（几十条断言），走的是
       --min-assertions 口子，拿真实下限去量它只会把合格输入判红。 */
    if (MIN_ASSERTIONS_ARG === "") {
      const baseSum = Object.values(baseGroups).reduce((a, b) => a + (Number(b) || 0), 0);
      const baseKeys = Object.keys(baseGroups).length;
      if (baseKeys < 60) groupProblems.push(`逐组基线只有 ${baseKeys} 个组，下限 60 —— 基线被删空了`);
      if (baseSum < 700) groupProblems.push(`逐组基线合计只有 ${baseSum} 条，下限 700 —— 基线被压平了`);
    }
  }
}
/* 逐组问题单独记账：--update-groups 要重写的正是它们，所以「拒绝重写」的判据
   只看**其它**问题（组号重复 / 未声明 / 空组 / 脚本缺失 / 计数下限）。 */
const structuralProblems = problems.slice();
if (UPDATE_GROUPS && structuralProblems.length > 0) {
  console.error("拒绝重写逐组基线（先把这些修掉）：");
  for (const p of structuralProblems) console.error(`  FAIL ${p}`);
  process.exit(1);
}
if (UPDATE_GROUPS) {
  const previous = fs.existsSync(GROUP_BASELINE)
    ? JSON.parse(fs.readFileSync(GROUP_BASELINE, "utf8")) : {};
  const oldGroups = previous.groups || {};
  const oldFloors = previous.floors || oldGroups;
  const reductions = [];
  for (const id of new Set([...Object.keys(oldGroups), ...Object.keys(oldFloors)])) {
    const old = Math.max(Number(oldGroups[id]) || 0, Number(oldFloors[id]) || 0);
    if (!perGroup.has(id)) reductions.push(`[${id}] 组被删除`);
    else if (perGroup.get(id) < old) reductions.push(`[${id}] ${old} → ${perGroup.get(id)}`);
  }
  if (reductions.length > 0 && !ALLOW_GROUP_SHRINK) {
    console.error("拒绝缩减逐组断言基线（确认要接受就同时加 --allow-shrink）：");
    for (const p of reductions) console.error(`  FAIL ${p}`);
    process.exit(1);
  }
  for (const p of reductions) console.log(`  · 已接受逐组缩减：${p}`);
  const sorted = {};
  for (const id of [...perGroup.keys()].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)
    || a.localeCompare(b))) sorted[id] = perGroup.get(id);
  fs.writeFileSync(GROUP_BASELINE, JSON.stringify({
    note: "每组组体里 ok(/bad( 的条数下限。groups 是上次登记值，floors 是独立缩减地板；缩减须 --update-groups --allow-shrink。",
    generatedAt: new Date().toISOString(),
    groups: sorted,
    floors: { ...sorted },
  }, null, 2) + "\n", "utf8");
}

for (const g of groupProblems) problems.push(g);
const assertionsOverridden = MIN_ASSERTIONS_ARG !== "";
if (assertions < minAssertions) problems.push(`全文件断言只有 ${assertions} 处，下限 ${minAssertions}（断言被批量删掉了？）`);

const result = {
  file: FILE,
  groups: heads.length,
  structural: structural.length,
  regression: regression.length,
  inline: inline.length,
  assertions,
  minAssertions,
  perGroup: Object.fromEntries(perGroup),
  groupTotal,
  groupsEnforced: enforceGroups,
  assertionsOverridden,
  unmarked,
  empty,
  badTest,
  dup,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  /* 下限一起打印：调用方（verify [47]）要在人看的输出里写「下限 N / M」。
     写在调用方的字符串里就会漂 —— R18 实测它写着「下限 22 / 26」而实际是 26 / 24。 */
  console.log(`行为归属：${heads.length} 组 · 结构 ${structural.length} · 回归 ${regression.length}`
    + ` · 内联 ${inline.length} · 下限 ${MIN_STRUCTURAL} / ${MIN_REGRESSION} · 上限 ${MAX_INLINE}`
    + ` · 断言 ${assertions}（下限 ${minAssertions}${assertionsOverridden ? "，下限覆盖" : ""}）`
    + ` · 逐组 ${perGroup.size} 组（合计 ${groupTotal}${enforceGroups ? "，逐组棘轮已启用" : "，未启用"}）· OK`);
} else {
  console.log(`行为归属：${heads.length} 组 · 结构 ${structural.length} · 回归 ${regression.length}`
    + ` · 内联 ${inline.length} · 断言 ${assertions}`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
