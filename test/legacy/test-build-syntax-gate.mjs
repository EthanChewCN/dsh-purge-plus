// [dsh-purge-plus] 产物语法闸门的回归：闸门本身能不能失败。
//
// 为什么单独测：R34 的故障是「编辑合法、产物不可解析」，而构建当时没有任何一步
// 解析产物 JS。加了闸门之后必须证明它真的会红 —— 否则就是又一条「存在性断言」：
// 构建里写着 findSyntaxErrors(...)，但把坏文件喂进去照样通过。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSyntaxErrors, formatSyntaxErrors } from "../../scripts/syntax-gate.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "syntax-gate-"));
let passed = 0;
let failed = 0;
const check = (condition, label, actual) => {
  if (condition) { passed += 1; console.log("✓", label); }
  else { failed += 1; console.error("✗", label, actual === undefined ? "" : JSON.stringify(actual).slice(0, 300)); }
};

const write = (rel, text) => {
  const abs = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return rel;
};

// ── [1] 合法文件不误报 ───────────────────────────────────────────
{
  const good = write("good.mjs", "export const a = 1;\n");
  const goodJs = write("plain/ok.js", "const b = 2;\n");
  const bad = findSyntaxErrors([good, goodJs], tmp);
  check(bad.length === 0, "合法 ESM 与 CJS 都不误报", bad);
}

// ── [2] 坏 ESM 必须被点出来，且带上文件名与原因 ─────────────────
{
  const broken = write("broken.mjs", "export const a = ;\n");
  const bad = findSyntaxErrors([broken], tmp);
  check(bad.length === 1 && bad[0].rel === broken, "坏 ESM 被检出且指出文件", bad);
  check(typeof bad[0].error === "string" && bad[0].error.length > 0, "错误里带解析器给的原因", bad[0]);
}

// ── [3] 坏 CJS 同样被检出（不是只认 ESM）────────────────────────
{
  const brokenJs = write("plain/broken.js", "function f( {\n");
  const bad = findSyntaxErrors([brokenJs], tmp);
  check(bad.length === 1 && bad[0].rel === brokenJs, "坏 CJS 被检出", bad);
}

// ── [4] 顶层 await 是合法 ESM，不能被误判 ───────────────────────
{
  const tla = write("tla.mjs", "const x = await Promise.resolve(1);\nexport default x;\n");
  const bad = findSyntaxErrors([tla], tmp);
  check(bad.length === 0, "顶层 await 不误报", bad);
}

// ── [5] 不存在 / 非 JS 文件按设计跳过 ───────────────────────────
{
  const bad = findSyntaxErrors(["missing.mjs", "notes.txt"], tmp);
  check(bad.length === 0, "缺文件与非 JS 文件跳过（由锚点门禁负责）", bad);
}

// ── [6] 同一文件重复传入只检查一次 ──────────────────────────────
{
  const broken = write("dup.mjs", "const a = ;\n");
  const bad = findSyntaxErrors([broken, broken, broken], tmp);
  check(bad.length === 1, "重复路径去重后只报一次", bad);
}

// ── [7] 失败说明能落到构建日志里 ────────────────────────────────
{
  const broken = write("report.mjs", "const a = ;\n");
  const text = formatSyntaxErrors(findSyntaxErrors([broken], tmp));
  check(text.includes("report.mjs") && text.includes("无法被 JS 解析"), "失败说明包含文件名与结论", text.slice(0, 200));
}

// ── [9] 真实文件：闸门对仓库/包内都存在的脚本必须全绿 ────────────
/* 用这两个文件而不是 dist/build/package 里的产物：本脚本既在仓库里跑，
   也在「构建产物副本」里跑（故障注入就是拷 package 再跑）。若这里按目录存在
   与否决定跑不跑，断言数会随环境变化，基线棘轮就会在副本里误报。 */
{
  const real = ["scripts/build.mjs", "scripts/syntax-gate.mjs"];
  const bad = findSyntaxErrors(real, root);
  check(bad.length === 0, "仓库与包内都存在的脚本可被解析", bad);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passed} 通过 / ${failed} 失败`);
process.exitCode = failed ? 1 : 0;
