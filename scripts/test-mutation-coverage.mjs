#!/usr/bin/env node
// [dsh-purge-plus] 变异覆盖门禁自己的回归（R17 的元测试）
//
// scripts/check-mutation-coverage.mjs 是「每个行为组声明的每条回归脚本都要被
// 改坏过」的判定器。判定器不判的时候，验收会显示「覆盖完整」而实际没人管 ——
// 与它要防的东西同形。这里用合成输入把判定器逐个弄坏，断言它必须红。
//
// R24（门禁审计 D）补的四条用例，对应审计里被实测绕过的形状：
//   §2.2 组声明两条脚本、只覆盖一条 → 旧判定器判绿   → [10]
//   §2.3 find === replace（空转变异）→ 判绿          → [11]
//   §2.3 目标文件不存在 → 判绿                       → [12]
//   P3   `[2b]` 这类子检查组不被解析                  → [13]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHECKER = path.join(ROOT, "scripts", "check-mutation-coverage.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mut-cov-"));
/* 假包：变异条目的 file 是相对包根写的，R24 起判定器会核「目标文件在不在」，
   所以合成用例必须给一个真的包根，否则所有用例都会因为「幽灵文件」变红。 */
const PKG = path.join(tmp, "pkg");
fs.mkdirSync(path.join(PKG, "lib"), { recursive: true });
fs.writeFileSync(path.join(PKG, "lib", "a.js"), "const a = 1;\n", "utf8");
fs.writeFileSync(path.join(PKG, "lib", "b.js"), "const b = 2;\n", "utf8");

/** 造一份验收文件：两个行为组 + 一个结构组。 */
function makeVerify(name, extra = []) {
  const fp = path.join(tmp, name);
  fs.writeFileSync(fp, [
    'console.log("[1] 行为组一");  // 回归 test-alpha.mjs',
    'console.log("[2] 行为组二");  // 回归 test-beta.mjs',
    'console.log("[3] 结构组");  // 结构',
    ...extra,
    "",
  ].join("\n"), "utf8");
  return fp;
}

function mutation(over) {
  return {
    id: "M-x", file: "lib/a.js", find: "const a = 1;", replace: "const a = 2;",
    test: "test-alpha.mjs", groups: [1], why: "合成用例",
    ...over,
  };
}

function run(manifest, file) {
  const mp = path.join(tmp, `${manifest.name || "m"}.json`);
  fs.writeFileSync(mp, JSON.stringify(manifest.items, null, 2), "utf8");
  try {
    const out = execFileSync(process.execPath, [
      CHECKER, `--file=${file}`, `--manifest=${mp}`, `--pkg=${PKG}`,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

const GOOD = makeVerify("good.mjs");

console.log("[1] 每个行为组都有有效认领 → 通过");
{
  const r = run({ name: "good", items: [mutation({}), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] })] }, GOOD);
  r.code === 0 ? ok("两个行为组各一条认领 → 通过") : bad(`合格输入被判红：${r.out.trim()}`);
  /孤儿 0/.test(r.out) ? ok("孤儿计数如实输出") : bad(`孤儿计数不对：${r.out.trim()}`);
  /回归脚本 2\/2/.test(r.out) ? ok("逐脚本覆盖计数如实输出（2/2）") : bad(`逐脚本计数不对：${r.out.trim()}`);
}

console.log("[2] 有一个组没人认领 → 必须红，并点出组号");
{
  const r = run({ name: "uncov", items: [mutation({})] }, GOOD);
  r.code !== 0 && /\[2\]/.test(r.out) && /没有任何变异认领/.test(r.out)
    ? ok("未覆盖的组被点出来")
    : bad(`未覆盖没被抓：${r.out.trim()}`);
}

console.log("[3] 认领结构组 → 必须红（结构组没有行为可证）");
{
  const r = run({ name: "struct", items: [mutation({ groups: [3] }), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] })] }, GOOD);
  r.code !== 0 && /不是行为组/.test(r.out) ? ok("认领结构组被拒") : bad(`认领结构组通过了：${r.out.trim()}`);
}

console.log("[4] 认领的组并不声明这条测试 → 必须红（挂错门）");
{
  const r = run({ name: "wrong", items: [mutation({ groups: [2] }), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] })] }, GOOD);
  r.code !== 0 && /不含 test-alpha\.mjs/.test(r.out) ? ok("错配被点出来") : bad(`错配没被抓：${r.out.trim()}`);
}

console.log("[5] 孤儿变异（没写 groups）→ R18 起判红");
{
  /* R17 时这条用例断言的是「孤儿只计数、不判红」。R18 改了规则：13 条孤儿对应
     13 条 R11–R15 修好的缺陷，它们在验收面上不存在 —— 允许孤儿就是允许
     「这条修复没人认领」悄悄堆积。旧断言因此反过来：必须红，且要点名。 */
  const r = run({ name: "orphan", items: [
    mutation({}), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
    mutation({ id: "M-z", groups: undefined }),
  ] }, GOOD);
  r.code !== 0 && /孤儿变异/.test(r.out) && /M-z/.test(r.out)
    ? ok("孤儿被点名并判红")
    : bad(`孤儿处理不对：${r.out.trim()}`);
}

console.log("[6] 变异 id 重复 → 必须红");
{
  const r = run({ name: "dup", items: [mutation({}), mutation({ test: "test-beta.mjs", groups: [2] })] }, GOOD);
  r.code !== 0 && /id 重复/.test(r.out) ? ok("重号被点出来") : bad(`重号没被抓：${r.out.trim()}`);
}

console.log("[7] 条目缺字段 → 必须红（没有 why 的变异等于没写理由）");
{
  const r = run({ name: "shape", items: [
    mutation({ why: "" }), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, GOOD);
  r.code !== 0 && /缺字段/.test(r.out) ? ok("缺字段被点出来") : bad(`缺字段没被抓：${r.out.trim()}`);
}

console.log("[8] 空清单 → 必须红（脚本被清空时的兜底）");
{
  const r = run({ name: "empty", items: [] }, GOOD);
  r.code !== 0 && /没有任何变异/.test(r.out) ? ok("空清单被拒") : bad(`空清单通过了：${r.out.trim()}`);
}

console.log("[9] 真实 verify.mjs + 真实 mutations.json → 通过");
{
  try {
    const out = execFileSync(process.execPath, [CHECKER,
      `--file=${path.join(ROOT, "scripts", "verify.mjs")}`,
      `--manifest=${path.join(ROOT, "scripts", "mutations.json")}`,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    ok(`真实验收与清单一致（${(out.match(/行为组 (\d+)/) || [])[1]} 个行为组）`);
  } catch (e) {
    bad(`真实文件被判红：${`${e.stdout || ""}${e.stderr || ""}`.trim()}`);
  }
}

console.log("[10] §2.2：组声明两条脚本、只覆盖一条 → 必须红（这是审计里最实的一条）");
{
  /* 合成输入与审计用的完全同形：A 组声明 alpha+beta，只有 alpha 有变异。
     旧判定器判绿（「A 组有变异」），新判定器要点出 test-beta.mjs 裸奔。 */
  const fp = makeVerify("two-scripts.mjs", [
    'console.log("[4] 双脚本组");  // 回归 test-alpha.mjs, test-beta.mjs',
  ]);
  /* 先造一个「只覆盖 alpha」的清单：A 组 alpha ✓、4 组 alpha ✓、2 组 beta ✓ */
  const r = run({ name: "partial", items: [
    mutation({ groups: [1, 4] }),
    mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, fp);
  r.code !== 0 && /\[4\] 的 test-beta\.mjs/.test(r.out)
    ? ok("声明了却没被改坏的那条脚本被点名")
    : bad(`逐脚本缺口没被抓：${r.out.trim()}`);
  /* 补齐之后必须绿：否则上面那条红可能是别的原因。 */
  const r2 = run({ name: "partial2", items: [
    mutation({ groups: [1, 4] }),
    mutation({ id: "M-y", test: "test-beta.mjs", groups: [2, 4] }),
  ] }, fp);
  r2.code === 0 ? ok("补齐后判绿（红的原因确实是缺那一条）") : bad(`补齐后仍红：${r2.out.trim()}`);
}

console.log("[11] §2.3：find === replace（空转变异）→ 必须红");
{
  const r = run({ name: "noop", items: [
    mutation({ find: "const a = 1;", replace: "const a = 1;" }),
    mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, GOOD);
  r.code !== 0 && /空转/.test(r.out) ? ok("空转变异被拒") : bad(`空转变异通过了：${r.out.trim()}`);
}

console.log("[12] §2.3：目标文件不存在 → 必须红（不能只指望 [46] 兜底）");
{
  const r = run({ name: "ghost", items: [
    mutation({ file: "lib/ghost.js" }),
    mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, GOOD);
  r.code !== 0 && /不存在/.test(r.out) && /lib\/ghost\.js/.test(r.out)
    ? ok("幽灵目标文件被拒")
    : bad(`幽灵文件通过了：${r.out.trim()}`);
}

console.log("[13] P3：子检查组 `[2b]` 也要被解析并计入覆盖");
{
  const fp = makeVerify("suffix.mjs", [
    'console.log("[2b] 子检查组");  // 回归 test-beta.mjs',
  ]);
  const r = run({ name: "suffix", items: [
    mutation({}), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2, "2b"] }),
  ] }, fp);
  r.code === 0 && /行为组 3/.test(r.out)
    ? ok("子检查组进入统计（3 个行为组）")
    : bad(`子检查组没被解析：${r.out.trim()}`);
}

console.log("[14] 模板字面量组头与 [47] 同口径，不能逃出变异认领（R28）");
{
  const fp = makeVerify("template-head.mjs", [
    'console.log(`[4] 模板回归组`);  // 回归 test-alpha.mjs',
  ]);
  const missing = run({ name: "template-missing", items: [
    mutation({}), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, fp);
  missing.code !== 0 && /\[4\]/.test(missing.out) && /没有任何变异认领/.test(missing.out)
    ? ok("模板组头被 [48] 看见并要求认领")
    : bad(`模板组头仍逃出 [48]：${missing.out.trim()}`);
  const covered = run({ name: "template-covered", items: [
    mutation({ groups: [1, 4] }), mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, fp);
  covered.code === 0 ? ok("认领后模板组正常通过") : bad(`模板组认领后仍红：${covered.out.trim()}`);
}

console.log("[15] 变异测试参数必须是字符串数组，防止模式被拼成对象或 NUL");
{
  const r = run({ name: "bad-args", items: [
    mutation({ args: "--synthetic-only" }),
    mutation({ id: "M-y", test: "test-beta.mjs", groups: [2] }),
  ] }, GOOD);
  r.code !== 0 && /args 必须是字符串数组/.test(r.out)
    ? ok("非法 args 被明确拒绝")
    : bad(`非法 args 未被抓：${r.out.trim()}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
