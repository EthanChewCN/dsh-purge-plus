#!/usr/bin/env node
// [dsh-purge-plus] 行为归属门禁自己的回归（审计 B-3 的元测试）
//
// scripts/check-proof-classes.mjs 是「验收组必须声明 结构/回归/行为」的判定器。
// 判定器本身如果不判，验收会显示「归属完整」而实际没人管 —— 和它要防的东西同形。
// 所以这里用合成输入逐个把判定器弄坏，断言它必须红。
//
// R24（门禁审计 D）补的四条用例，对应审计里被实测绕过的三个形状：
//   P1 把 ok(/bad( 全换成 void( → 断言全废仍判绿   → [9]
//   P2 行尾写 `// 行为`（词表外）→ 该组永久隐形     → [10]
//   P3 `[2b]` 这类子检查不被组号正则解析           → [11]
//   以及「内联行为」这个新类别不能变成绕过变异认领的口子 → [12]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseVerifyGroups, scanVerifyGroupIds } from "./verify-groups.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHECKER = path.join(ROOT, "scripts", "check-proof-classes.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proof-cls-"));
/* 假包：只有这两个测试文件「在包里」 */
const PKG = path.join(tmp, "pkg");
fs.mkdirSync(path.join(PKG, "scripts"), { recursive: true });
for (const n of ["test-alpha.mjs", "test-beta.mjs"]) {
  fs.writeFileSync(path.join(PKG, "scripts", n), "// stub\n", "utf8");
}

/* 判定器里的三个阈值从**判定器源码**读，不在这里抄一份。
   抄一份的后果已经发生过两次：下限提到 26/24 之后，这里的 22/26 立刻变成
   「合格输入被判红」—— 元测试红得对，但红的原因是它自己过期了，不是判定器坏了。 */
const checkerSrc = fs.readFileSync(CHECKER, "utf8");
const MIN_REG = Number((checkerSrc.match(/MIN_REGRESSION = (\d+)/) || [])[1]);
const MIN_STR = Number((checkerSrc.match(/MIN_STRUCTURAL = (\d+)/) || [])[1]);
const MAX_INL = Number((checkerSrc.match(/MAX_INLINE = (\d+)/) || [])[1]);

/** 造一份「验收文件」：reg 组标 回归、str 组标 结构，extra 是附加行。
    每个组体里都放一句 ok(...)：R24 起「组体没有任何判定」本身就要红，
    合成用例必须先满足这条，否则测的就不是它想测的东西。 */
function makeFile(name, { reg = MIN_REG, str = MIN_STR, testName = "test-alpha.mjs", extra = [] } = {}) {
  const lines = [];
  let id = 0;
  for (let i = 0; i < reg; i += 1) {
    id += 1;
    lines.push(`console.log("[${id}] 回归组 ${id}");  // 回归 ${testName}`);
    lines.push(`ok("组 ${id} 断言");`);
  }
  for (let i = 0; i < str; i += 1) {
    id += 1;
    lines.push(`console.log("[${id}] 结构组 ${id}");  // 结构`);
    lines.push(`ok("组 ${id} 断言");`);
  }
  lines.push(...extra);
  const fp = path.join(tmp, name);
  fs.writeFileSync(fp, lines.join("\n") + "\n", "utf8");
  return fp;
}

function run(file, extraArgs = []) {
  try {
    const out = execFileSync(process.execPath, [
      /* extraArgs 放在默认口子**前面**：判定器用 argv.find 取第一个匹配，
         放后面的话 --min-assertions=0 会盖掉用例自己传的下限。 */
      CHECKER, `--file=${file}`, `--pkg=${PKG}`, ...extraArgs, "--min-assertions=0",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

console.log("[1] 合格输入必须通过（否则后面所有「红」都没意义）");
{
  /* 阈值本身也要有地板：把 MIN_REGRESSION 改成 1 能让这一组永远绿。 */
  MIN_REG >= 33 && MIN_STR >= 27 && MAX_INL <= 2
    ? ok(`判定器阈值 结构≥${MIN_STR} / 回归≥${MIN_REG} / 内联≤${MAX_INL}（地板 27 / 33 / 2）`)
    : bad(`判定器阈值被调松：${MIN_STR} / ${MIN_REG} / ${MAX_INL}`);
  const r = run(makeFile("good.mjs"));
  r.code === 0 ? ok(`${MIN_REG} 回归 + ${MIN_STR} 结构 → 通过`) : bad(`合格输入被判红：${r.out.trim()}`);
  new RegExp(`回归 ${MIN_REG}`).test(r.out) ? ok("计数如实输出") : bad(`计数不对：${r.out.trim()}`);
}

console.log("[2] 少一个声明 → 必须红，并点出组号");
{
  const fp = makeFile("unmarked.mjs", {
    extra: ['console.log("[99] 忘了声明");', 'ok("组 99 断言");'],
  });
  const r = run(fp);
  r.code !== 0 && /没有声明 结构\/回归\/行为：99/.test(r.out)
    ? ok("未声明组被点出来")
    : bad(`未声明组没被抓：${r.out.trim()}`);
}

console.log("[3] 声明的脚本不在包里 → 必须红");
{
  const r = run(makeFile("ghost.mjs", { testName: "test-ghost.mjs" }));
  r.code !== 0 && /test-ghost\.mjs（包内没有）/.test(r.out)
    ? ok("包内缺失的脚本被点出来")
    : bad(`幽灵脚本没被抓：${r.out.trim()}`);
}

console.log("[4] 全标结构 → 必须红（这是绕过本门禁最省事的办法）");
{
  const r = run(makeFile("allstruct.mjs", { reg: 0, str: MIN_REG + MIN_STR }));
  r.code !== 0 && /回归组只有 0 个/.test(r.out)
    ? ok("全标结构被拒")
    : bad(`全标结构通过了：${r.out.trim()}`);
}

console.log("[5] 组号重复 → 必须红");
{
  const fp = makeFile("dup.mjs", { extra: ['console.log("[1] 重号");  // 结构', 'ok("重号断言");'] });
  const r = run(fp);
  r.code !== 0 && /组号重复：1/.test(r.out) ? ok("重号被点出来") : bad(`重号没被抓：${r.out.trim()}`);
}

console.log("[6] 测试名格式不对 → 必须红（防止写成路径穿越或任意文件）");
{
  const fp = makeFile("badname.mjs", { extra: [] });
  fs.writeFileSync(fp, fs.readFileSync(fp, "utf8").replace("// 回归 test-alpha.mjs", "// 回归 ../../etc/passwd"), "utf8");
  const r = run(fp);
  r.code !== 0 ? ok("非法名字被拒") : bad("非法名字通过了");
}

console.log("[7] 一个组都没有 → 必须红（脚本被清空时的兜底）");
{
  const fp = path.join(tmp, "empty.mjs");
  fs.writeFileSync(fp, "// nothing\n", "utf8");
  const r = run(fp);
  r.code !== 0 && /没有解析到任何验收组/.test(r.out) ? ok("空文件被拒") : bad(`空文件通过了：${r.out.trim()}`);
}

console.log("[8] 真实 verify.mjs 必须通过（用它自己的包路径，不是上面的假包）");
{
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--file=${path.join(ROOT, "scripts", "verify.mjs")}`], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  r.code === 0 ? ok(`真实验收文件归属完整（${(r.out.match(/回归 (\d+)/) || [])[1]} 个回归组）`) : bad(`真实验收文件被判红：${r.out.trim()}`);
  /* 真实文件不许走元测试口子：走了就说明断言下限没在守。 */
  !/下限覆盖/.test(r.out) ? ok("真实验收没走 --min-assertions 口子") : bad("真实验收走了断言下限口子");
  let challenge;
  try {
    const out = execFileSync(process.execPath, [CHECKER,
      `--file=${path.join(ROOT, "scripts", "verify.mjs")}`, "--self-challenge=1",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    challenge = { code: 0, out };
  } catch (e) {
    challenge = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  challenge.code !== 0 && /没有声明 结构\/回归\/行为：1/.test(challenge.out)
    ? ok("同一生产路径的内存自挑战被判红")
    : bad(`生产路径内存自挑战仍绿：${challenge.out.trim()}`);
}

console.log("[9] P1：把组体里的 ok(/bad( 全换成 void( → 必须红（断言全废）");
{
  /* 审计里的原始实验：整份 verify.mjs 的 ok(/bad( 换成 void( 之后，
     旧判定器仍输出「59 组 · OK」。现在两条锁都要响：组体无判定 + 断言数掉到 0。 */
  const fp = makeFile("voided.mjs");
  const src = fs.readFileSync(fp, "utf8").replace(/\b(ok|bad)\(/g, "void(");
  fs.writeFileSync(fp, src, "utf8");
  const r = run(fp, ["--min-assertions=700"]);   // 用真实下限，模拟验收路径
  r.code !== 0 && /组体里没有任何判定/.test(r.out) && /断言只有 0 处/.test(r.out)
    ? ok("断言被 void 化后两条锁同时响")
    : bad(`断言全废仍判绿：${r.out.trim()}`);
}

console.log("[10] P2：行尾写 `// 行为` 必须被当作合法声明（词表里要有它）");
{
  const fp = makeFile("inline.mjs");
  fs.appendFileSync(fp, 'console.log("[98] 内联行为组");  // 行为\nok("内联断言");\n', "utf8");
  const r = run(fp);
  r.code === 0 && /内联 1/.test(r.out)
    ? ok("`// 行为` 被识别为内联行为组")
    : bad(`\`// 行为\` 仍被当成未声明：${r.out.trim()}`);
}

console.log("[11] P3：子检查组 `[2b]` 必须被解析，且要有数字基组");
{
  const fp = makeFile("suffix.mjs");
  fs.appendFileSync(fp, 'console.log("[2b] 子检查");  // 结构\nok("子检查断言");\n', "utf8");
  const r = run(fp);
  new RegExp(`行为归属：${MIN_REG + MIN_STR + 1} 组`).test(r.out)
    ? ok("子检查组进入了统计")
    : bad(`子检查组没被解析：${r.out.trim()}`);
  /* 没有基组的子检查要红（[99z] 这种凭空多出来的组；用 99 是因为 [9] 本来就存在）。 */
  const fp2 = makeFile("orphan-suffix.mjs");
  fs.appendFileSync(fp2, 'console.log("[99z] 无基组子检查");  // 结构\nok("x");\n', "utf8");
  const r2 = run(fp2);
  r2.code !== 0 && /没有对应的数字基组：99z/.test(r2.out)
    ? ok("无基组的子检查被拒")
    : bad(`无基组子检查通过了：${r2.out.trim()}`);
}

console.log("[12] 内联行为组超过上限 → 必须红（不能拿「行为」绕过变异认领）");
{
  const fp = makeFile("inline-over.mjs");
  for (let i = 0; i < MAX_INL + 1; i += 1) {
    fs.appendFileSync(fp, `console.log("[8${i}] 内联 ${i}");  // 行为\nok("内联断言 ${i}");\n`, "utf8");
  }
  const r = run(fp);
  r.code !== 0 && /内联行为组 \d+ 个，上限/.test(r.out)
    ? ok("内联行为组超上限被拒")
    : bad(`内联上限没守住：${r.out.trim()}`);
}

console.log("[13] 逐组断言下限：某一组掉一条 → 必须红（R27）");
{
  /* 全局下限兜不住「某一组从 N 条掉到 N-1 条」：总量还够，那一组已经虚了。
     这里给合成文件配一份自己的基线，再把其中一组少写一条。 */
  const good = makeFile("group-base.mjs");
  const baselinePath = path.join(tmp, "group-baseline.json");
  const out0 = (() => {
    try {
      return execFileSync(process.execPath, [CHECKER, `--file=${good}`, `--pkg=${PKG}`,
        `--group-baseline=${baselinePath}`, "--update-groups", "--min-assertions=0"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) { return `${e.stdout || ""}${e.stderr || ""}`; }
  })();
  const wrote = fs.existsSync(baselinePath)
    ? JSON.parse(fs.readFileSync(baselinePath, "utf8")).groups || {}
    : null;
  wrote && Object.keys(wrote).length === MIN_REG + MIN_STR
    ? ok(`基线写入 ${Object.keys(wrote).length} 组`)
    : bad(`基线没写出来：${out0.trim().slice(-160)}`);

  /* 基线建好之后原文件必须继续通过 —— 否则后面的红说明不了任何事。 */
  const r0 = run(good, [`--group-baseline=${baselinePath}`]);
  r0.code === 0 ? ok("基线内的合格文件通过") : bad(`合格文件被判红：${r0.out.trim()}`);

  /* 把第 1 组的一条 ok( 去掉。全局下限压到 0，只有逐组棘轮会响。 */
  const dropped = makeFile("group-drop.mjs");
  fs.writeFileSync(dropped, fs.readFileSync(dropped, "utf8")
    .replace('console.log("[1] 回归组 1");  // 回归 test-alpha.mjs\nok("组 1 断言");\n',
      'console.log("[1] 回归组 1");  // 回归 test-alpha.mjs\n'), "utf8");
  const r1 = run(dropped, [`--group-baseline=${baselinePath}`]);
  r1.code !== 0 && /\[1\] 组体断言(?: 1 → 0|低于独立地板 1 → 0)/.test(r1.out)
    ? ok("某一组掉一条被点出来")
    : bad(`逐组棘轮没响：${r1.out.trim()}`);

  /* 组消失也要红：删掉最后一组，基线里留着它的账。 */
  const gone = makeFile("group-gone.mjs", { str: MIN_STR - 1 });
  const r2 = run(gone, [`--group-baseline=${baselinePath}`]);
  r2.code !== 0 && /组消失了/.test(r2.out)
    ? ok("组消失被点出来")
    : bad(`组消失没被抓：${r2.out.trim()}`);

  /* groups 单项与代码同步下调也不能洗白：floors 是独立缩减地板。 */
  const rich = makeFile("group-rich.mjs");
  fs.writeFileSync(rich, fs.readFileSync(rich, "utf8").replace('ok("组 1 断言");', 'ok("组 1 断言");\nok("组 1 第二条");'), "utf8");
  run(rich, [`--group-baseline=${baselinePath}`, "--update-groups"]);
  const loweredDoc = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  loweredDoc.groups["1"] = 1;
  fs.writeFileSync(baselinePath, JSON.stringify(loweredDoc, null, 2) + "\n", "utf8");
  const lowered = makeFile("group-lowered.mjs");
  const r4 = run(lowered, [`--group-baseline=${baselinePath}`]);
  r4.code !== 0 && /\[1\] 组体断言低于独立地板 2 → 1/.test(r4.out)
    ? ok("groups 单项随源码下调时，独立 floors 仍判红")
    : bad(`下调基线单项洗白了删断言：${r4.out.trim()}`);

  /* 反方向：基线文件不存在时必须红，不能「没基线 = 全放行」。 */
  const r3 = run(good, [`--group-baseline=${path.join(tmp, "no-such-baseline.json")}`]);
  r3.code !== 0 && /缺少逐组断言基线/.test(r3.out)
    ? ok("基线缺失被判红（不是默认放行）")
    : bad(`基线缺失被放行：${r3.out.trim()}`);
}

console.log("[14] 共用组解析：模板组头可见，畸形组头仍由宽松/严格差分抓住（R28）");
{
  const fp = makeFile("template.mjs", {
    extra: ['console.log(`[99] 模板回归组`);  // 回归 test-alpha.mjs', 'ok("模板组断言");'],
  });
  const r = run(fp);
  r.code === 0 && new RegExp(`行为归属：${MIN_REG + MIN_STR + 1} 组`).test(r.out)
    ? ok("模板字面量组头进入 [47] 统计")
    : bad(`模板组头没被 [47] 看见：${r.out.trim()}`);
  const malformed = 'console.log("[1] 没有闭括号\\n';
  const loose = scanVerifyGroupIds(malformed);
  const strict = parseVerifyGroups(malformed);
  loose.length === 1 && strict.length === 0
    ? ok("宽松可见、严格不可见的畸形组头仍会产生差分")
    : bad(`共用解析丢掉了宽松/严格差分：${JSON.stringify({ loose, strict })}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
