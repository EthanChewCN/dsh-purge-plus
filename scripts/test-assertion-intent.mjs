#!/usr/bin/env node
// [dsh-purge-plus] 断言形态门禁自己的回归（R26 的元测试）
//
// scripts/check-assertion-intent.mjs 是「断言是不是真在测东西」的判定器。
// 判定器不判的时候，验收会显示「形态全部合法」而实际没人管 —— 与它要防的东西同形。
// 这里用合成输入把判定器逐个弄坏，断言它必须红；再喂一份干净的，断言它不能误报。
//
// 重点守三条**误报**（误报比漏报更致命：没人会为一个天天假红的门禁改代码）：
//   · 注释里写的 `ok(true, "…")` 不是调用          → [7]
//   · `"key" in obj` 不是「首实参是字符串字面量」   → [8]
//   · 渲染结果上的 `.includes(…)` 是行为断言，不是源文本断言 → [9]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHECKER = path.join(ROOT, "scripts", "check-assertion-intent.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { pass += 1; console.log("  ✓ " + m); };
const bad = (m) => { fail += 1; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "asrt-intent-"));
const BASE = path.join(tmp, "baseline.json");

/** 造一个只含 test-*.mjs 的目录。files: { 名字: 内容 } */
function dirWith(name, files) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), body, "utf8");
  return dir;
}

function run(dir, extra = []) {
  try {
    const out = execFileSync(process.execPath, [
      CHECKER, `--dir=${dir}`, `--baseline=${BASE}`, ...extra,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

/* 一份干净的测试脚本：辅助函数签名正常，断言都作用在运行结果上。 */
const CLEAN = `
import fs from "node:fs";
let pass = 0, fail = 0;
const ok = (cond, label) => { cond ? (pass += 1, console.log("✓ " + label)) : (fail += 1, console.log("✗ " + label)); };
const eq = (a, b, label) => ok(a === b, label + "（期望 " + b + "，实际 " + a + "）");
const src = fs.readFileSync("client.js", "utf8");
const rendered = "<div>凭据 2</div>";
const out = { total: 2, items: [1, 2] };
ok(out.total === 2, "总数是 2");
ok(rendered.includes("凭据 2"), "渲染结果里出现凭据计数");
eq(out.items.length, 2, "条目数");
`;

console.log("[1] 干净输入必须通过（否则后面所有「红」都没意义）");
{
  const dir = dirWith("clean", { "test-clean.mjs": CLEAN });
  const r = run(dir, ["--update"]);
  r.code === 0 ? ok("基线写入成功") : bad(`基线写入失败：${r.out.trim()}`);
  const r2 = run(dir);
  r2.code === 0 ? ok("干净输入判绿") : bad(`干净输入被判红：${r2.out.trim()}`);
  /倒置 0 \/ 多余实参 0/.test(r2.out) ? ok("计数如实输出") : bad(`计数不对：${r2.out.trim()}`);
}

console.log("[2] 参数倒置：ok(说明, 条件) 调一个 (cond, label) 签名的函数 → 必须红");
{
  const dir = dirWith("inverted", {
    "test-inv.mjs": CLEAN + '\nok("这句说明被当成了条件", out.total === 2);\n',
  });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code !== 0 && /参数倒置/.test(r.out) ? ok("倒置被点出来") : bad(`倒置没被抓：${r.out.trim()}`);
}

console.log("[3] 多余实参：辅助函数只收 1 个形参，调用给 2 个 → 必须红");
{
  const dir = dirWith("extra", {
    "test-extra.mjs": `
let pass = 0;
const ok = (m) => { pass += 1; console.log("✓ " + m); };
ok("正常的一条");
ok(true, "这句话会被静默丢弃");
`,
  });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code !== 0 && /多余实参/.test(r.out) ? ok("多余实参被点出来") : bad(`多余实参没被抓：${r.out.trim()}`);
}

console.log("[4] 棘轮：源文本断言变多 → 必须红；变少 → 允许");
{
  const dir = dirWith("ratchet", { "test-ratchet.mjs": CLEAN });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const base = run(dir, ["--update"]);
  base.code === 0 ? ok("基线建立") : bad(`基线建立失败：${base.out.trim()}`);

  fs.appendFileSync(path.join(dir, "test-ratchet.mjs"), '\nok(src.includes("rt-dock"), "多查一处字符串");\n', "utf8");
  const grew = run(dir);
  grew.code !== 0 && /源文本断言/.test(grew.out) ? ok("源文本断言变多被判红") : bad(`变多没被抓：${grew.out.trim()}`);

  /* 变少必须允许（减少源文本断言是改善，不是违规）。 */
  fs.writeFileSync(BASE, JSON.stringify({ files: { "test-ratchet.mjs": { srcText: 5, weak: 0 } } }), "utf8");
  const shrunk = run(dir);
  shrunk.code === 0 ? ok("源文本断言变少不判红") : bad(`变少被判红：${shrunk.out.trim()}`);
}

console.log("[5] 棘轮：弱断言变多 → 必须红");
{
  const dir = dirWith("weak", { "test-weak.mjs": CLEAN });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  run(dir, ["--update"]);
  fs.appendFileSync(path.join(dir, "test-weak.mjs"), '\nok(true, "走到这里没抛异常");\n', "utf8");
  const r = run(dir);
  r.code !== 0 && /弱断言/.test(r.out) ? ok("弱断言变多被判红") : bad(`弱断言变多没被抓：${r.out.trim()}`);
}

console.log("[6] 空目录 → 必须红（脚本被清空时的兜底）");
{
  const dir = dirWith("empty", { "readme.txt": "no tests\n" });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code !== 0 && /没有找到任何 test-/.test(r.out) ? ok("空目录被拒") : bad(`空目录通过了：${r.out.trim()}`);
}

console.log("[7] 注释里写的缺陷不是缺陷（误报防线一）");
{
  const dir = dirWith("commented", {
    "test-c.mjs": CLEAN + `
/* 举例说明反面写法：ok(true, "这句是注释里的例子") 不该被算成一次调用。 */
// 同理：ok("说明", cond) 这种倒置写法也是注释。
`,
  });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code === 0 ? ok("注释里的例子没有被误判") : bad(`注释里的例子被误判：${r.out.trim()}`);
}

console.log("[8] `\"key\" in obj` 不是「首实参是字符串字面量」（误报防线二）");
{
  const dir = dirWith("in-op", {
    "test-in.mjs": CLEAN + '\nok("cli_version" in out, "返回体含 cli_version 键");\n',
  });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code === 0 ? ok("`in` 表达式没有被误判成倒置") : bad(`\`in\` 表达式被误判：${r.out.trim()}`);
}

console.log("[9] 渲染结果上的 .includes 不算源文本断言（误报防线三）");
{
  const dir = dirWith("rendered", { "test-r.mjs": CLEAN });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  run(dir, ["--update"]);
  const r = run(dir);
  /* CLEAN 里只有 src（readFileSync）那一处算源文本；rendered 上的 includes 不算。 */
  const m = r.out.match(/源文本断言 (\d+)（基线/);
  m && Number(m[1]) === 0
    ? ok("只认 readFileSync 溯源，渲染结果不计入源文本断言")
    : bad(`源文本断言口径不对：${r.out.trim()}`);
}

console.log("[10] 真实仓库必须通过（用它自己的目录与基线，不是上面的合成件）");
{
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  r.code === 0 ? ok("真实 scripts/ 判绿") : bad(`真实 scripts/ 被判红：${r.out.trim()}`);
  const m = r.out.match(/源文本断言 (\d+)（基线 (\d+)）/);
  m && Number(m[1]) === Number(m[2]) ? ok(`源文本断言与基线一致（${m[1]}）`) : bad(`源文本断言与基线不一致：${r.out.trim()}`);
}

console.log("[11] 棘轮：断言调用点变少 → 必须红（这是「扫描器被改瞎」的探针）");
{
  /* R26 审计 §2.2：旧版只比 srcText/weak，把 sourceTextNames 改成恒返回空集，
     计数归零、grew 恒空、判定器全绿。加上 calls 这条反向棘轮之后，
     「看不见代码」本身就会让 calls 掉下来。 */
  const dir = dirWith("calls-drop", { "test-cd.mjs": CLEAN });
  const base = { files: { "test-cd.mjs": { calls: 99, srcText: 0, weak: 0 } } };
  fs.writeFileSync(BASE, JSON.stringify(base), "utf8");
  const r = run(dir);
  r.code !== 0 && /断言调用点变少/.test(r.out)
    ? ok("调用点从 99 掉到真实值 → 判红")
    : bad(`调用点变少没被抓：${r.out.trim()}`);
}

console.log("[12] 一个断言调用点都没有的脚本 → 必须红（打印「1 通过 / 0 失败」骗不过去）");
{
  /* R26 审计 §4.2 第 1 条：一个只打印 `1 通过 / 0 失败`、一条断言都没有的测试，
     同时通过 [60]（1/1 OK）和 [61]（0 调用点 OK），[33] 也接受。 */
  const dir = dirWith("vacuous", {
    "test-v.mjs": 'console.log("1 通过 / 0 失败");\nprocess.exit(0);\n',
  });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  const r = run(dir);
  r.code !== 0 && /一个断言调用点都没有/.test(r.out)
    ? ok("空壳脚本被拒")
    : bad(`空壳脚本通过了：${r.out.trim()}`);
}

console.log("[13] test-Weak.mjs 与 [60] 共用枚举，缺基线条目必须红（R28）");
{
  const dir = dirWith("mixed-case", { "test-alpha.mjs": CLEAN });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  run(dir, ["--update"]);
  fs.writeFileSync(path.join(dir, "test-Weak.mjs"), CLEAN, "utf8");
  const r1 = run(dir);
  r1.code !== 0 && /test-Weak\.mjs/.test(r1.out) && /基线里没有这些脚本/.test(r1.out)
    ? ok("混合大小写文件在 [61] 也要求显式登记")
    : bad(`test-Weak.mjs 的完整性没被 [61] 守住：${r1.out.trim()}`);
  run(dir, ["--update"]);
  const r2 = run(dir);
  r2.code === 0 ? ok("两个文件登记后均通过") : bad(`登记后仍判红：${r2.out.trim()}`);
}

console.log("[14] 基线 calls 单项随源码下调时，独立 callFloors 仍判红");
{
  const dir = dirWith("lowered-baseline", { "test-lowered.mjs": CLEAN });
  fs.writeFileSync(BASE, JSON.stringify({ files: {} }), "utf8");
  run(dir, ["--update"]);
  const doc = JSON.parse(fs.readFileSync(BASE, "utf8"));
  doc.files["test-lowered.mjs"].calls -= 1;
  fs.writeFileSync(BASE, JSON.stringify(doc, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(dir, "test-lowered.mjs"),
    CLEAN.replace('ok(out.total === 2, "总数是 2");', ""), "utf8");
  const r = run(dir);
  r.code !== 0 && /独立地板/.test(r.out) && /test-lowered\.mjs/.test(r.out)
    ? ok("源码少一条断言且基线同步减一时仍被独立地板抓住")
    : bad(`基线单项下调洗白了删断言：${r.out.trim()}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
