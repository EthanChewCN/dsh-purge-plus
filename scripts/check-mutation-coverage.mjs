#!/usr/bin/env node
// [dsh-purge-plus] 变异覆盖门禁（R17，R24 加固）
//
// [47] 只要求「每个行为组声明一条回归脚本」。但声明了不等于守住了：一条从没被
// 改坏过的回归，和一条不存在的回归，在验收输出里长得一模一样。
//
// 所以再进一步：**每个行为组声明的每一条回归脚本，都至少要有一条变异改坏它**。
// 变异条目里写
//   "groups": [19]
// 表示「这条改坏的就是 [19] 所声明的那个行为」。判定规则：
//
//   1. 认领必须有效 —— 组号是行为组，且该组声明的测试里包含这条变异的 test
//   2. 每个行为组至少被一条有效认领覆盖
//   3. **该组声明的每一条脚本都至少被一条认领覆盖**（R24 补：R23 之前只要求
//      「某个脚本被覆盖」，于是 [13] 的 test-p20.mjs、[20]/[23] 的
//      test-report-v2-ui.mjs 在没有任何变异的情况下照样判绿）
//   4. 变异本身要能被 mutate-check 跑出「断言级变红」（那是 [46] 的事）
//   5. 变异条目不能是空转的：find === replace（改坏前后字节一样）、目标文件
//      不存在，都在这里直接判红 —— 不能只指望 [46] 兜底（[46] 有 --manifest 口子）
//
// 为什么用 `groups` 而不是「按测试名反推」：一条回归脚本常常横跨多个组
// （test-r13-fixes.mjs 同时守 CVE 检索、任务板、补丁状态、备份），按名字反推
// 会让「随便哪个组的变异」都算覆盖。认领是显式的，错了看得出来。
//
// 孤儿变异（没写 groups）**算失败**（R18 起）。R17 时允许它存在，理由是「它们证明
// [33] 汇总里那条回归会红」。实测结果是：13 条变异成了孤儿，对应 13 条 R11–R15 修好的
// 真实缺陷 —— 它们在验收面上根本不存在，只有变异门禁自己知道被守住了。
// 允许孤儿 = 允许「这条修复没有任何验收组认领」悄悄堆积，所以现在必须认领（[50] 就是
// 为这批补的）。
//
// 用法：
//   node scripts/check-mutation-coverage.mjs
//   node scripts/check-mutation-coverage.mjs --file scripts/verify.mjs --manifest scripts/mutations.json
//   node scripts/check-mutation-coverage.mjs --pkg dist/build/package
//   node scripts/check-mutation-coverage.mjs --json

import fs from "node:fs";
import path from "node:path";
import { parseVerifyGroups } from "./verify-groups.mjs";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const FILE = path.resolve(argOf("file", path.join(ROOT, "scripts", "verify.mjs")));
const MANIFEST = path.resolve(argOf("manifest", path.join(ROOT, "scripts", "mutations.json")));
/* 变异条目的 file 是相对**包根**写的；要核「目标文件在不在」就得知道包根在哪。 */
const PKG = path.resolve(argOf("pkg",
  fs.existsSync(path.join(ROOT, "dist", "build", "package"))
    ? path.join(ROOT, "dist", "build", "package")
    : ROOT));
const asJson = argv.includes("--json");

const src = fs.readFileSync(FILE, "utf8");
/* 组头与归属声明与 check-proof-classes 共用 verify-groups.mjs（R28 单源）。
   这样模板串组头、\n 前缀与子检查组不会再只对其中一道门禁隐形。 */
const heads = parseVerifyGroups(src);
const mutations = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));

const groups = new Map();
for (const h of heads) {
  if (h.kind !== "regression") continue;
  groups.set(h.id, { id: h.id, tests: h.tests });
}

const ids = mutations.map((mu) => mu.id);
const dupIds = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
const badShape = mutations
  .filter((mu) => !mu.id || !mu.file || !mu.find || mu.replace === undefined || !mu.test || !mu.why)
  .map((mu) => mu.id || "(无 id)");
const badArgs = mutations
  .filter((mu) => mu.args !== undefined
    && (!Array.isArray(mu.args) || mu.args.some((a) => typeof a !== "string" || a.includes("\0"))))
  .map((mu) => mu.id || "(无 id)");
/* 空转变异：find 与 replace 相同 = 改坏前后字节一样，「检出」就成了必然。
   R23 审计用合成输入实测过：这种条目在 [48] 里判绿，只能指望 [46] 兜底。 */
const noop = mutations.filter((mu) => mu.find === mu.replace).map((mu) => mu.id);
/* 目标文件不存在：mutate-check 会报「目标文件不存在」并算未检出，但那是 [46] 的事，
   而 [46] 的 --manifest 可以换。这里先判一次，两个锁都要能自锁。 */
const ghost = mutations
  .filter((mu) => mu.file && !fs.existsSync(path.join(PKG, mu.file)))
  .map((mu) => `${mu.id}（${mu.file}）`);

const byId = new Map(mutations.map((mu) => [mu.id, mu]));
const invalid = [];
const claimsByGroup = new Map();
const unattached = [];
for (const mu of mutations) {
  const claimed = Array.isArray(mu.groups) ? mu.groups : [];
  if (claimed.length === 0) { unattached.push(mu.id); continue; }
  for (const gid of claimed) {
    /* 组号既可能是数字（1）也可能是带后缀的字符串（"2b"）。统一成字符串再查，
       不要走 Number() —— Number("2b") 是 NaN，会把子检查组当成「不是行为组」。 */
    const g = groups.get(String(gid).trim().toLowerCase());
    if (!g) { invalid.push(`${mu.id} 认领的 [${gid}] 不是行为组`); continue; }
    if (!g.tests.includes(mu.test)) {
      invalid.push(`${mu.id} 认领 [${gid}]，但该组声明的是 ${g.tests.join(" / ")}，不含 ${mu.test}`);
      continue;
    }
    if (!claimsByGroup.has(g.id)) claimsByGroup.set(g.id, []);
    claimsByGroup.get(g.id).push(mu.id);
  }
}

const uncovered = [...groups.values()].filter((g) => !claimsByGroup.has(g.id)).map((g) => g.id);

/* R24：逐脚本覆盖。一个行为组声明 N 条回归，就必须有 N 条互不相同的脚本各被改坏过。
   「组有变异」不等于「每条回归都有变异」—— 后者才是 [48] 想说的那句话。 */
const bareScripts = [];
let pairs = 0;
let pairsCovered = 0;
for (const g of groups.values()) {
  const coveredTests = new Set((claimsByGroup.get(g.id) || []).map((id) => byId.get(id).test));
  for (const t of g.tests) {
    pairs += 1;
    if (coveredTests.has(t)) pairsCovered += 1;
    else bareScripts.push(`[${g.id}] 的 ${t}`);
  }
}

const problems = [];
if (groups.size === 0) problems.push(`没有解析到任何行为组：${FILE}`);
if (mutations.length === 0) problems.push(`清单里没有任何变异：${MANIFEST}`);
if (uncovered.length > 0) problems.push(`有 ${uncovered.length} 个行为组没有任何变异认领：${uncovered.map((i) => `[${i}]`).join(" ")}`);
if (bareScripts.length > 0) problems.push(`有 ${bareScripts.length} 条被声明的回归脚本没有任何变异：${bareScripts.join("、")}`);
if (unattached.length > 0) problems.push(`有 ${unattached.length} 条孤儿变异（没写 groups）：${unattached.join("、")}`);
if (invalid.length > 0) problems.push(...invalid.map((x) => `无效认领：${x}`));
if (dupIds.length > 0) problems.push(`变异 id 重复：${dupIds.join(", ")}`);
if (badShape.length > 0) problems.push(`变异条目缺字段：${badShape.join(", ")}`);
if (badArgs.length > 0) problems.push(`变异 args 必须是字符串数组且不含 NUL：${badArgs.join(", ")}`);
if (noop.length > 0) problems.push(`变异的 find 与 replace 相同（空转，改坏前后字节一样）：${noop.join("、")}`);
if (ghost.length > 0) problems.push(`变异的目标文件在包里不存在：${ghost.join("、")}`);

const result = {
  file: FILE,
  manifest: MANIFEST,
  pkg: PKG,
  groups: groups.size,
  mutations: mutations.length,
  covered: groups.size - uncovered.length,
  scriptPairs: pairs,
  scriptPairsCovered: pairsCovered,
  bareScripts,
  uncovered,
  unattached,
  noop,
  ghost,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`变异覆盖：行为组 ${groups.size} · 有变异认领 ${result.covered}`
    + ` · 回归脚本 ${pairsCovered}/${pairs} · 变异 ${mutations.length}`
    + ` · 孤儿 ${unattached.length} · 空转 ${noop.length} · OK`);
} else {
  console.log(`变异覆盖：行为组 ${groups.size} · 有变异认领 ${result.covered}`
    + ` · 回归脚本 ${pairsCovered}/${pairs} · 变异 ${mutations.length}`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
