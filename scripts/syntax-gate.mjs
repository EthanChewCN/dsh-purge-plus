// [dsh-purge-plus] 产物语法闸门：构建结束前，把本轮改动过的文件逐个交给 `node --check`。
//
// 为什么需要它（R34 的真实故障）：
//   一次把工具块插进对象字面量的编辑，插完仍是「合法锚点、合法替换」，
//   构建从头到尾没有任何一步会解析产物 JS —— 直到验收的作用域闸门才发现
//   `lib/redteam/tools.js` 已经不能被解析。构建自己应该当场失败，而不是
//   打出一个装不上的包，再等下游门禁来兜。
//
// 为什么只查「本轮改动过的文件」而不是整包：
//   vendor 的其余文件是上游发布物，语法由上游保证；逐文件起一个 node 进程
//   在整包（400+ 文件）上要几十秒，而风险全部集中在被我们写过的那几十个文件上。
//
// 为什么用子进程而不是 `new Function` / `vm.Script`：
//   `new Function` 不接受 import/export，`vm.Script` 也按 CJS 解析。
//   只有 `node --check` 对 ESM 与 CJS 都给出与真实加载一致的结论（含顶层 await）。

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const CHECKABLE = /\.(?:mjs|cjs|js)$/;

/**
 * @param {Iterable<string>} files 相对 root 的路径集合
 * @param {string} root 产物根目录
 * @returns {{rel: string, error: string}[]} 语法错误的文件（空数组 = 全通过）
 */
export function findSyntaxErrors(files, root) {
  const bad = [];
  const seen = new Set();
  for (const rel of [...files].sort()) {
    if (typeof rel !== "string" || !CHECKABLE.test(rel) || seen.has(rel)) continue;
    seen.add(rel);
    const abs = path.join(root, rel);
    // 只检查真实存在的产物文件：编辑可能指向被 required:false 跳过的目标，
    // 那种情况由锚点门禁负责报错，不是语法闸门的职责。
    if (!fs.existsSync(abs)) continue;
    const out = spawnSync(process.execPath, ["--check", abs], { encoding: "utf8" });
    if (out.status === 0) continue;
    const detail = String(out.stderr || "")
      .trim()
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(" | ");
    bad.push({ rel, error: detail || `node --check 退出码 ${out.status}` });
  }
  return bad;
}

/** 把错误列表渲染成构建失败时的多行说明。 */
export function formatSyntaxErrors(bad) {
  return (
    `产物里有 ${bad.length} 个文件无法被 JS 解析（构建必须当场失败，不能打出装不上的包）：\n` +
    bad.map((b) => `    ${b.rel}\n      ${b.error}`).join("\n")
  );
}
