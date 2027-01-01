#!/usr/bin/env node
// [dsh-purge-plus] op 契约门禁的自检：检测器本身必须能看见失败。
//
// 背景（R41 gates F7）：旧扫描器有两类失真——
//   1. `typeof req.op === 'string'` 被当成叫 string 的 op（分母 71→72）；
//   2. 注释/字符串里的 `op === "ghost"` 能冒充 handler，UI 引用一个根本不存在
//      的 op 也判绿（phantom: []）。
// 本测试用合成夹具（DSH_PURGE_PKG 指向 mkdtemp 目录）证明：
//   · 注释里的假 handler 骗不了人（ghostComment 进 phantom）；
//   · 字符串里的假 handler 骗不了人（ghostString 进 phantom）；
//   · 真 handler 不被误报（ghostHandled 不进 phantom）；
//   · typeof 类型判断不产生伪 op（built 里没有 "string"）。
//
// 只读：夹具全在 mkdtemp 里，不碰 dist/ 与 vendor/。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CHECK = path.join(ROOT, "scripts", "check-op-contract.mjs");

let pass = 0, failCount = 0;
const ok = (m) => { pass++; console.log(`  ✓ ${m}`); };
const bad = (m) => { failCount++; console.log(`  ✗ ${m}`); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "op-contract-"));
process.on("exit", () => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

/* 夹具：一个最小产物。store-core 里只有 probeOp（外加一个 typeof 类型判断），
   lib 里有一个真 handler、一个注释假 handler、一个字符串假 handler；
   ui-refs.js 引用四个 op。union 的 87 条在夹具里大面积缺失是预期噪音，
   断言只看 phantom / built 两个字段。 */
const PKG = path.join(TMP, "package");
fs.mkdirSync(path.join(PKG, "lib", "redteam"), { recursive: true });
fs.writeFileSync(path.join(PKG, "lib", "redteam", "store-core.js"),
  "export function dispatch(req) {\n" +
  "  const op = req.op;\n" +
  "  if (typeof req.op === 'string') return null;\n" +
  "  // if (op === \"ghostStoreComment\") return null;\n" +
  "  const sample = `if (op === \"ghostStoreTemplate\")`;\n" +
  "  if (op === 'probeOp') return { ok: true };\n" +
  "  return { ok: false };\n" +
  "}\n" +
  "export async function dispatchAsync(req) {\n" +
  "  // if (op === \"ghostAsyncComment\") return null;\n" +
  "  const sample = `if (op === \"ghostAsyncTemplate\")`;\n" +
  "  return null;\n" +
  "}\n");
fs.writeFileSync(path.join(PKG, "lib", "real-handler.js"),
  "export function f(op) { return op === 'ghostHandled' ? 1 : 0; }\n");
fs.writeFileSync(path.join(PKG, "lib", "fake-comment.js"),
  "// if (op === \"ghostComment\") { handle(); }\n/* op !== 'ghostComment2' */\n");
fs.writeFileSync(path.join(PKG, "lib", "fake-string.js"),
  "export const sample = \"if (op === 'ghostString') {}\";\n");
fs.writeFileSync(path.join(PKG, "lib", "ui-refs.js"),
  "export const a = { op: \"ghostComment\" };\n" +
  "export const b = { op: \"ghostString\" };\n" +
  "export const c = { op: \"ghostHandled\" };\n" +
  "export const d = { op: \"probeOp\" };\n" +
  "export const e = { op: \"ghostStoreComment\" };\n" +
  "export const f = { op: \"ghostStoreTemplate\" };\n" +
  "export const g = { op: \"ghostAsyncComment\" };\n" +
  "export const h = { op: \"ghostAsyncTemplate\" };\n");

function run() {
  try {
    const out = execFileSync(process.execPath, [CHECK, "--json"], {
      cwd: ROOT, encoding: "utf8",
      env: { ...process.env, DSH_PURGE_PKG: PKG },
      stdio: ["ignore", "pipe", "pipe"], // 夹具的 union 缺失 FAIL 是预期噪音，不外泄
    });
    return { code: 0, json: JSON.parse(out) };
  } catch (e) {
    return { code: e.status ?? 1, json: JSON.parse(`${e.stdout || ""}`.trim() || "{}") };
  }
}

console.log("[1] ghost 夹具：注释/字符串不能冒充 handler");
{
  const r = run();
  const phantom = r.json.phantom || [];
  r.code === 1
    ? ok("夹具检出失败（exit 1，union 缺失 + phantom）")
    : bad(`夹具应 exit 1（真 op 在夹具里缺失），实际 exit ${r.code}`);
  phantom.includes("ghostComment")
    ? ok("注释里的假 handler 被判 phantom")
    : bad(`注释假 handler 漏网：phantom=${JSON.stringify(phantom)}`);
  phantom.includes("ghostString")
    ? ok("字符串里的假 handler 被判 phantom")
    : bad(`字符串假 handler 漏网：phantom=${JSON.stringify(phantom)}`);
  !phantom.includes("ghostHandled")
    ? ok("真 handler 不被误报")
    : bad("真 handler 被误判 phantom");
  !phantom.includes("probeOp")
    ? ok("store 里的真 op 不被误报")
    : bad("store 真 op 被误判 phantom");
  const storeGhosts = ["ghostStoreComment", "ghostStoreTemplate", "ghostAsyncComment", "ghostAsyncTemplate"];
  storeGhosts.every((op) => phantom.includes(op))
    ? ok("store dispatch/dispatchAsync 的注释和模板串 op 被判 phantom")
    : bad(`store 假 op 漏网：${storeGhosts.filter((op) => !phantom.includes(op)).join(", ")}`);
  storeGhosts.every((op) => !(r.json.ours || []).includes(op))
    ? ok("store dispatch/dispatchAsync 的注释和模板串 op 未污染 built 分母")
    : bad(`store 假 op 污染分母：${storeGhosts.filter((op) => (r.json.ours || []).includes(op)).join(", ")}`);
}

console.log("[2] typeof 类型判断不产生伪 op");
{
  const r = run();
  const built = r.json.built;
  built === 1
    ? ok("夹具 store 只识别出 probeOp 一条 op（string 未混入）")
    : bad(`夹具 built 应为 1（只有 probeOp），实际 ${built}：typeof 的 string 可能被计入`);
}

console.log("[3] 真仓分母口径（71/82/83，修过 typeof 之后）");
{
  let out = "";
  let code = 0;
  try {
    out = execFileSync(process.execPath, [CHECK], { cwd: ROOT, encoding: "utf8" });
  } catch (e) {
    out = `${e.stdout || ""}${e.stderr || ""}`;
    code = e.status ?? 1;
  }
  code === 0 ? ok("真仓 op 契约通过") : bad(`真仓 op 契约失败：${out.trim()}`);
  /community 71 · safe 82 · union 83/.test(out)
    ? ok("分母 71/82/83（typeof 伪 op 已排除）")
    : bad(`分母口径漂移，期望 71/82/83：${out.split("\n")[0]}`);
}

console.log(`op 契约自检：${pass} 通过 / ${failCount} 失败`);
process.exit(failCount ? 1 : 0);
