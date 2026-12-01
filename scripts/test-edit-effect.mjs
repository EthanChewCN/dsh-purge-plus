#!/usr/bin/env node
// [dsh-purge-plus] 「编辑进产物」门禁自己的回归（R27）
//
// scripts/check-edit-effect.mjs 判的是「overlay/edits.mjs 里的每条锚点编辑，
// 在产物里到底有没有效果」。判定器自己不判的话，验收会显示「345 条全落进产物」
// 而实际没人核对 —— 和它要防的东西同形。
//
// 全程用合成夹具，不碰真仓库的 345 条：真仓库的用例放在 [7]（跑一次真判定器）。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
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
  r.code === 0 && /345|编辑进产物：0 条/.test(r.out) ? ok("空集不崩") : bad(`空集处理不对：${r.out.trim()}`);
}

console.log("[7] 真仓库：345 条编辑必须全部落进产物");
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

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
