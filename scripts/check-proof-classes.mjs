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
 *  任何一类少一个都必须红 —— 把行为组改标成结构组是绕过 [48] 变异覆盖最省事的办法。 */
const MIN_STRUCTURAL = 27;
const MIN_REGRESSION = 35;
const MAX_INLINE = 2;
/** 全文件 ok(/bad( 出现次数的下限（R24 棘轮，当前 767）。
 *  这条守的是 P1 那个实验：把断言全 void 化之后，组头还在、声明还在，
 *  只有这条计数会掉下来。
 *  合成用例（scripts/test-proof-classes.mjs）造的文件只有几十条断言，
 *  所以它用 `--min-assertions=` 把这个下限压到 0；**覆盖会打印在汇总行里**，
 *  verify [47] 断言汇总行不含这个标记 —— 口子只对元测试开，不对验收开。 */
const MIN_ASSERTIONS = 700;

const src = fs.readFileSync(FILE, "utf8");
/* 组头 = console.log("[N] 标题"); 行尾可带 // 声明。N 允许后缀字母（2b/10b/55b）。
   允许字符串里以 \n 开头（[23] 就是这么写的）：漏掉这种写法会让那一组
   既不被统计、也不被要求声明 —— 门禁自己开的天窗。 */
const heads = [...src.matchAll(/console\.log\("(?:\\n)?\[(\d+[a-z]?)\][^"]*"\)(.*)$/gm)];

/* 组体 = 本组组头行 → 下一个组头行。末组的右界用汇总行 `console.log("");`
   （verify.mjs 在收尾处打印它），否则末组会把 helpers 段一起算进来。 */
const tailAt = src.search(/\nconsole\.log\(""\);/);
const VERDICT = /\b(ok|bad|na)\s*\(/;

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
  const id = h[1];
  if (seen.has(id)) dup.push(id);
  seen.add(id);
  if (/^\d+$/.test(id)) numeric.add(id);
}
for (const h of heads) {
  const id = h[1];
  const tail = h[2] || "";
  const m = tail.match(/\/\/\s*(结构|行为|回归\s+(.+))$/);
  if (!m) { unmarked.push(id); continue; }

  /* 组体必须有判定出口：否则「组头 + 声明」就是一个永远绿的壳。 */
  const from = h.index + h[0].length;
  const nextAt = heads.map((x) => x.index).find((i) => i > h.index);
  const to = nextAt ?? (tailAt > from ? tailAt : src.length);
  if (!VERDICT.test(src.slice(from, to))) empty.push(id);

  if (m[1] === "结构") { structural.push(id); continue; }
  if (m[1] === "行为") { inline.push(id); continue; }

  const names = m[2].split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) { unmarked.push(id); continue; }
  for (const n of names) {
    if (!/^test-[a-z0-9-]+\.mjs$/.test(n)) badTest.push(`${id}:${n}（名字不合法）`);
    else if (!fs.existsSync(path.join(PKG, "scripts", n))) badTest.push(`${id}:${n}（包内没有）`);
  }
  regression.push(id);
}

/* 子检查（2b/10b/55b）必须有对应的数字基组，否则就是「凭空多出来的一组」 */
const orphanSuffix = [...seen].filter((id) => /[a-z]$/.test(id) && !numeric.has(id.slice(0, -1)));

const assertions = (src.match(/\b(ok|bad)\s*\(/g) || []).length;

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
    + ` · 断言 ${assertions}（下限 ${minAssertions}${assertionsOverridden ? "，下限覆盖" : ""}）· OK`);
} else {
  console.log(`行为归属：${heads.length} 组 · 结构 ${structural.length} · 回归 ${regression.length}`
    + ` · 内联 ${inline.length} · 断言 ${assertions}`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
