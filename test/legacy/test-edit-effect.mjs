#!/usr/bin/env node
// [dsh-purge-plus] 「编辑进产物」门禁自己的回归（R27）
//
// scripts/check-edit-effect.mjs 判的是「overlay/edits.mjs 里的每条锚点编辑，
// 在产物里到底有没有效果」。判定器自己不判的话，验收会显示「全部编辑落进产物」
// 而实际没人核对 —— 和它要防的东西同形。
//
// 全程用合成夹具，不碰真仓库的全部编辑：真仓库的用例放在 [7]（跑一次真判定器）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CHECKER = path.join(ROOT, "scripts", "check-edit-effect.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edit-effect-"));
const PKG = path.join(tmp, "pkg");
/* 合成基线树：判「锚点在基线里存不存在」用。真仓库那条用默认的 vendor/community。 */
const VEN = path.join(tmp, "vendor");
fs.mkdirSync(path.join(PKG, "lib"), { recursive: true });

/** 造一份 edits 模块：edits 是 `[{id, file, find, replace, required}]`。 */
function writeEdits(name, edits) {
  const fp = path.join(tmp, `${name}.mjs`);
  fs.writeFileSync(fp, `export function resolveRepo() { return { owner: "o", repo: "r" }; }\n`
    + `export function buildEdits() { return ${JSON.stringify(edits, null, 2)}; }\n`, "utf8");
  return fp;
}
function writeProduct(rel, text) {
  const fp = path.join(PKG, rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, text, "utf8");
  return fp;
}
function writeVendor(rel, text) {
  const fp = path.join(VEN, rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, text, "utf8");
}
function run(editsPath) {
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--pkg=${PKG}`, `--vendor=${VEN}`, `--edits=${editsPath}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

const FIND = "function oldName() {\n  return 1;\n}";
const REPLACE = "function newName() { // [dsh-purge-plus] 改名\n  return 2;\n}";

console.log("[1] 效果在产物里 → 通过");
{
  writeProduct("lib/a.js", REPLACE + "\n");
  const r = run(writeEdits("applied", [{ id: 201, file: "lib/a.js", required: true, find: FIND, replace: REPLACE }]));
  r.code === 0 && /效果在 1/.test(r.out) ? ok("效果命中被判通过") : bad(`效果命中被判红：${r.out.trim()}`);
}

console.log("[2] 锚点还在、效果不在 → 必须红（这就是「加了编辑没进产物」）");
{
  writeProduct("lib/b.js", FIND + "\n");
  const r = run(writeEdits("notapplied", [{ id: 202, file: "lib/b.js", required: true, find: FIND, replace: REPLACE }]));
  r.code !== 0 && /#202 .*锚点还在、效果不在/.test(r.out)
    ? ok("没落进产物的编辑被点出来")
    : bad(`没落进产物仍判绿：${r.out.trim()}`);
}

console.log("[3] 锚点已被吃掉（find 不在、效果也不在）→ 通过");
{
  /* 后序编辑把这一段整个换掉了：find 找不到，说明它确实被消费过。 */
  writeProduct("lib/c.js", "// 整段被后序编辑替换\n");
  writeVendor("lib/c.js", FIND + "\n");
  const r = run(writeEdits("consumed", [{ id: 203, file: "lib/c.js", required: true, find: FIND, replace: REPLACE }]));
  r.code === 0 && /锚点已吃 1/.test(r.out) ? ok("锚点被吃掉的编辑被判通过") : bad(`被吃掉的编辑被判红：${r.out.trim()}`);
}

console.log("[4] 目标文件不在产物里 → 必须红");
{
  const r = run(writeEdits("ghost", [{ id: 204, file: "lib/ghost.js", required: true, find: FIND, replace: REPLACE }]));
  r.code !== 0 && /#204 .*目标文件不在产物里/.test(r.out)
    ? ok("目标文件缺失被点出来")
    : bad(`目标文件缺失仍判绿：${r.out.trim()}`);
}

console.log("[5] 后序编辑覆盖了前序编辑 → 不能假红（R23 实测 28 条这类形状）");
{
  /* 前一条编辑的产物被后一条又改了一遍：它的新增行已经不在，但 find 也不在。 */
  writeProduct("lib/d.js", "function newer() {\n  return 3;\n}\n");
  writeVendor("lib/d.js", FIND + "\n");
  const r = run(writeEdits("chained", [
    { id: 205, file: "lib/d.js", required: true, find: FIND, replace: REPLACE },
    { id: 206, file: "lib/d.js", required: true, find: "function newName", replace: "function newer" },
  ]));
  r.code === 0 ? ok("链式编辑不被判红") : bad(`链式编辑被判红：${r.out.trim()}`);
}

console.log("[6] 空编辑集 → 通过但计数为 0（不能因为「没东西可判」就崩）");
{
  const r = run(writeEdits("empty", []));
  r.code === 0 && /391|编辑进产物：0 条/.test(r.out) ? ok("空集不崩") : bad(`空集处理不对：${r.out.trim()}`);
}

console.log("[15] 多处编辑的三阶段传递链 OLD→NEW→MID→FINAL 应判合法");
{
  writeProduct("lib/chain3.js", "FINAL\nFINAL\n");
  writeVendor("lib/chain3.js", "OLD\nOLD\n");
  const r = run(writeEdits("chain3", [
    { id: 501, file: "lib/chain3.js", required: true, find: "OLD", replace: "NEW", count: 2 },
    { id: 502, file: "lib/chain3.js", required: true, find: "NEW", replace: "MID", count: 2 },
    { id: 503, file: "lib/chain3.js", required: true, find: "MID", replace: "FINAL", count: 2 },
  ]));
  r.code === 0 && /编辑进产物：3 条/.test(r.out)
    ? ok("最终产物只留 FINAL 时，整条传递链仍可逐笔证明")
    : bad(`合法三阶段链被误报：${r.out.trim()}`);
}

console.log("[16] 前序编辑消费掉 vendor 预存替换后，后序新增仍是有效证据");
{
  writeProduct("lib/preconsumed.js", "NEW\nNEW\nGONE\nGONE\n");
  writeVendor("lib/preconsumed.js", "OLD\nOLD\nNEW\nNEW\n");
  const r = run(writeEdits("preconsumed", [
    { id: 504, file: "lib/preconsumed.js", required: true, find: "NEW", replace: "GONE", count: 2 },
    { id: 505, file: "lib/preconsumed.js", required: true, find: "OLD", replace: "NEW", count: 2 },
  ]));
  r.code === 0 && /编辑进产物：2 条/.test(r.out)
    ? ok("vendor 的旧 NEW 已被 GONE 消费，不再抵消后一笔 OLD→NEW 的证据")
    : bad(`前序消费预存替换被误报：${r.out.trim()}`);
}

console.log("[13] 多处编辑的半成品 NEW+FINAL 不能被后续旧锚点替换洗绿");
{
  writeProduct("lib/partial.js", "NEW\nFINAL\n");
  writeVendor("lib/partial.js", "OLD\nOLD\n");
  const r = run(writeEdits("partial-chain", [
    { id: 506, file: "lib/partial.js", required: true, find: "OLD", replace: "NEW", count: 2 },
    { id: 507, file: "lib/partial.js", required: true, find: "OLD", replace: "FINAL", count: 1 },
  ]));
  r.code !== 0 && /顺序重放与产物不一致/.test(r.out)
    ? ok("首笔只替换一处时，即使第二笔吃掉剩余 OLD 也判红")
    : bad(`NEW+FINAL 半成品仍绿：${r.out.trim()}`);
}

console.log("[14] 产物新增数必须扣除 vendor 里本来就有的替换文本");
{
  writeProduct("lib/preexisting.js", "OLD\nOLD\nNEW\nNEW\n");
  writeVendor("lib/preexisting.js", "OLD\nOLD\nNEW\nNEW\n");
  const r = run(writeEdits("preexisting", [
    { id: 508, file: "lib/preexisting.js", required: true, find: "OLD", replace: "NEW", count: 2 },
  ]));
  r.code !== 0 && /顺序重放与产物不一致/.test(r.out)
    ? ok("vendor 已含两份 NEW 时，两处 OLD 完全没应用也不会被直接命中洗绿")
    : bad(`预存替换文本造成假绿：${r.out.trim()}`);
}

console.log("[7] 真仓库：全部编辑必须全部落进产物");
{
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  const n = Number((r.out.match(/编辑进产物：(\d+) 条/) || [])[1]);
  r.code === 0 ? ok(`真实编辑集 ${n} 条全部落进产物`) : bad(`真实编辑集被判红：${r.out.trim().slice(-200)}`);
  /* 条数地板：把 edits 清空同样能全绿。 */
  n >= 300 ? ok(`编辑条数 ${n}（下限 300）`) : bad(`编辑只有 ${n} 条，下限 300 —— 判定器可能读空了`);
}

console.log("[8] 锚点在基线里从来不存在 → 必须红（R27：旧判据把它当成「锚点已吃」放过去）");
{
  /* 这是本轮审计抓出来的真洞：一条 find 是随口编的假编辑，在
     「产物里找不到 find 就算通过」的旧判据下**照样判绿**。
     现在要求 find 要么在 vendor 里真实存在过，要么是前序编辑造出来的。 */
  writeProduct("lib/e.js", "function newer() {\n  return 3;\n}\n");
  const r = run(writeEdits("phantom-anchor", [
    { id: 207, file: "lib/e.js", required: true, find: "这段文本在基线里不存在", replace: "这段效果文本也不存在 QWERTY" },
  ]));
  r.code !== 0 && /#207 .*锚点在基线里从来不存在/.test(r.out)
    ? ok("凭空编的锚点被点出来")
    : bad(`凭空编的锚点被判绿：${r.out.trim()}`);
}

console.log("[9] 链式编辑：find 由前序编辑造出来 → 通过（不能把正常写法判红）");
{
  /* 前一条编辑的 replace 里造出 "function newer"，后一条就拿它当锚点。 */
  writeProduct("lib/f.js", "function newest() {\n  return 4;\n}\n");
  writeVendor("lib/f.js", FIND + "\n");
  const r = run(writeEdits("chain-made", [
    { id: 208, file: "lib/f.js", required: true, find: FIND, replace: "function newer() {\n  return 3;\n}" },
    { id: 209, file: "lib/f.js", required: true, find: "function newer() {", replace: "function newest() {" },
  ]));
  r.code === 0 ? ok("前序编辑造出来的锚点被认可") : bad(`链式锚点被判红：${r.out.trim()}`);
}

console.log("[10] count=2 两处完整替换 → 通过；NEW + OLD 半成品 → 红");
{
  const edit = { id: 210, file: "lib/g.js", required: true, count: 2, find: "OLD", replace: "NEW" };
  writeVendor("lib/g.js", "OLD\nOLD\n");
  writeProduct("lib/g.js", "NEW\nNEW\n");
  const full = run(writeEdits("count-full", [edit]));
  full.code === 0 ? ok("多处编辑全部替换后通过") : bad(`多处完整替换被误报：${full.out.trim()}`);
  writeProduct("lib/g.js", "NEW\nOLD\n");
  const partial = run(writeEdits("count-partial", [edit]));
  partial.code !== 0 && /#210 .*顺序重放与产物不一致/.test(partial.out)
    ? ok("只替换一处的半成品被点出来")
    : bad(`多处半成品仍判绿：${partial.out.trim()}`);
}

console.log("[11] 多处替换含 $ 占位也不能从 noCriterion 溜走");
{
  const edit = { id: 211, file: "lib/h.js", required: true, count: 2, find: "OLD-$x", replace: "NEW-$x" };
  writeVendor("lib/h.js", "OLD-$x\nOLD-$x\n");
  writeProduct("lib/h.js", "NEW-$x\nOLD-$x\n");
  const r = run(writeEdits("count-dollar", [edit]));
  r.code !== 0 && /#211 .*顺序重放与产物不一致/.test(r.out)
    ? ok("含 $ 的多处半成品仍被判红")
    : bad(`含 $ 的多处半成品被放行：${r.out.trim()}`);
}

console.log("[12] 多处效果被后序编辑覆盖、find 已消失 → 保持链式通过");
{
  writeVendor("lib/i.js", "OLD\nOLD\n");
  writeProduct("lib/i.js", "FINAL\nFINAL\n");
  const r = run(writeEdits("count-chained", [
    { id: 212, file: "lib/i.js", required: true, count: 2, find: "OLD", replace: "NEW" },
    { id: 213, file: "lib/i.js", required: true, count: 2, find: "NEW", replace: "FINAL" },
  ]));
  r.code === 0 ? ok("多处链式覆盖不误报") : bad(`多处链式覆盖被误报：${r.out.trim()}`);
}

console.log("[13] 完整替换数足够时，后序重新引入旧锚点也不误报");
{
  writeVendor("lib/j.js", "OLD\nOLD\nX\n");
  writeProduct("lib/j.js", "NEW\nNEW\nOLD\n");
  const r = run(writeEdits("count-reintroduced", [
    { id: 214, file: "lib/j.js", required: true, count: 2, find: "OLD", replace: "NEW" },
    { id: 216, file: "lib/j.js", required: true, find: "X", replace: "OLD" },
  ]));
  r.code === 0 ? ok("两处完整 NEW 足以证明 count=2，额外 OLD 不推翻") : bad(`完整多处替换被误报：${r.out.trim()}`);
}

console.log("[14] find===replace 空操作 → 必须红");
{
  writeVendor("lib/k.js", "SAME\n");
  writeProduct("lib/k.js", "SAME\n");
  const r = run(writeEdits("noop-edit", [
    { id: 215, file: "lib/k.js", required: true, find: "SAME", replace: "SAME" },
  ]));
  r.code !== 0 && /#215 .*编辑为空操作/.test(r.out)
    ? ok("空操作编辑被点出来")
    : bad(`空操作编辑仍判绿：${r.out.trim()}`);
}

console.log("[17] 真实编辑集共用 replace 时，缺一条 count=4 也必须被重放抓住");
{
  const inRepo = fs.existsSync(path.join(ROOT, "vendor", "community"))
    && fs.existsSync(path.join(ROOT, "dist", "build", "package"));
  const realPkg = path.join(tmp, "real-missing-pkg");
  fs.cpSync(inRepo ? path.join(ROOT, "dist", "build", "package") : ROOT,
    realPkg, { recursive: true, verbatimSymlinks: true });
  const { buildEdits, resolveRepo } = await import(path.join(ROOT, "overlay", "edits.mjs"));
  const edits = buildEdits(resolveRepo());
  const target = edits.find((e) => e.count === 4 && e.replace === "      if (!t.id) return noTarget()\n");
  const fp = path.join(realPkg, target.file);
  let text = fs.readFileSync(fp, "utf8");
  for (let i = 0; i < target.count; i += 1) text = text.replace(target.replace, () => target.find);
  fs.writeFileSync(fp, text, "utf8");
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--pkg=${realPkg}`,
      `--edits=${path.join(ROOT, "overlay", "edits.mjs")}`,
      `--vendor=${inRepo ? path.join(ROOT, "vendor", "community") : path.join(tmp, "vendor-absent")}`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  r.code !== 0 && /顺序重放与产物不一致|包内多处编辑重放哈希不匹配/.test(r.out)
    ? ok("真实共享 noTarget 编辑缺一条时，仓库重放/包内哈希都拒绝")
    : bad(`真实共享 replace 缺失仍判绿：${r.out.trim()}`);
  let packaged;
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--pkg=${realPkg}`,
      `--edits=${path.join(ROOT, "overlay", "edits.mjs")}`,
      `--vendor=${path.join(tmp, "vendor-absent")}`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    packaged = { code: 0, out };
  } catch (e) {
    packaged = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  packaged.code !== 0 && /包内多处编辑重放哈希不匹配/.test(packaged.out)
    ? ok("包内无 vendor 时，同一真实故障由随包重放哈希判红")
    : bad(`包内共享 replace 缺失仍判绿：${packaged.out.trim()}`);
}

console.log("[18] 正确包 + vendor 不在场：随包重放基线必须判绿");
{
  const inRepo = fs.existsSync(path.join(ROOT, "vendor", "community"))
    && fs.existsSync(path.join(ROOT, "dist", "build", "package"));
  const realPkg = path.join(tmp, "real-ok-pkg");
  fs.cpSync(inRepo ? path.join(ROOT, "dist", "build", "package") : ROOT,
    realPkg, { recursive: true, verbatimSymlinks: true });
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--pkg=${realPkg}`,
      `--edits=${path.join(ROOT, "overlay", "edits.mjs")}`,
      `--vendor=${path.join(tmp, "vendor-absent")}`, "--json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  let parsed = null;
  try { parsed = JSON.parse(r.out); } catch { /* 保持 null */ }
  r.code === 0 && parsed?.ok === true && parsed?.vendorAvailable === false
    ? ok("正确包在没有 vendor 时用随包重放哈希通过")
    : bad(`正确包无 vendor 仍误报：${r.out.trim()}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
