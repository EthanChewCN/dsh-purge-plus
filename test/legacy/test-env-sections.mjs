// [dsh-purge-plus] 环境适配页三段式（R35）的回归。
//
// 背景：safe 的环境页分「运行概况 / 配置 / 高级诊断」，我们过去是一整片平铺，
// 而且**没有把配置文件路径显示出来**——出问题时用户不知道该改哪个文件。
// 这一组盯三件事：三个分区标题真的在、诊断段是可折叠的、路径取自
// platformConfigGet().config.path 而不是写死的默认值。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let passed = 0;
let failed = 0;
const check = (cond, label, actual) => {
  if (cond) { passed += 1; console.log("✓", label); }
  else { failed += 1; console.error("✗", label, actual === undefined ? "" : JSON.stringify(actual).slice(0, 300)); }
};

// 仓库里读构建产物，包内直接读根目录的 client.js
const candidates = [path.join(root, "client.js"), path.join(root, "dist", "build", "package", "client.js")];
const clientPath = candidates.find((p) => fs.existsSync(p));
check(Boolean(clientPath), "找到 client.js", candidates);

const src = clientPath ? fs.readFileSync(clientPath, "utf8") : "";
const start = src.indexOf("function EnvTab(props) {");
const nextFn = start >= 0 ? src.indexOf("\n  function ", start + 10) : -1;
const env = start >= 0 && nextFn > start ? src.slice(start, nextFn) : "";
check(env.length > 1000, "切出 EnvTab 组件体", { start, nextFn, len: env.length });

// ── 三个分区标题，按页面顺序 ─────────────────────────────────────
const marks = ["运行概况", "诊断（只读）", "配置与工具"].map((label) => env.indexOf(`className: "rt-section" }, "${label}"`));
check(marks.every((i) => i >= 0), "三个分区标题都在", marks);
check(marks[0] >= 0 && marks[0] < marks[1] && marks[1] < marks[2], "分区顺序为 运行概况 → 诊断 → 配置与工具", marks);

// ── 诊断段：可折叠，且默认收起 ───────────────────────────────────
check(/"details"/.test(env), "诊断段用 details 渲染");
check(/"summary"/.test(env) && env.includes("配置文件与出网"), "有 summary 标题「配置文件与出网」");
check(!/open: true/.test(env), "details 默认收起（没有 open: true）");

// ── 配置文件路径：来自接口，不是写死的默认路径 ───────────────────
check(env.includes("data.config.path"), "路径取自 data.config.path");
check(env.includes("配置文件位置"), "有「配置文件位置」小标题");
check(env.includes("data.config.exists === false"), "区分「文件还不存在」与「已存在」");
check(/break-all" \} \}, data\.config\.path\)/.test(env), "路径行直接渲染 data.config.path（不是写死的默认路径）");

// ── 原有能力没被这次改动挤掉 ─────────────────────────────────────
check(env.includes('api({ op: "platformAssignToolkit"'), "自动分配工具仍接线");
check(env.includes('api({ op: "platformConfigSave"'), "保存仍接线");
check(env.includes("data.egress.http_proxy"), "出网四变量仍在诊断段里");
check(env.includes("h2(EnvironmentCheck)"), "环境页仍渲染上游 EnvironmentCheck");
const environmentStart = src.indexOf("function EnvironmentCheck() {");
const environmentEnd = environmentStart >= 0 ? src.indexOf("\n  function EnvTab(", environmentStart) : -1;
const environment = environmentStart >= 0 && environmentEnd > environmentStart ? src.slice(environmentStart, environmentEnd) : "";
check(environment.includes('op: "ordinaryCheck"') && environment.includes('op: "ordinaryInstall"'), "EnvironmentCheck 同时接线只读自检与确认安装");

console.log(`${passed} 通过 / ${failed} 失败`);
process.exitCode = failed ? 1 : 0;
