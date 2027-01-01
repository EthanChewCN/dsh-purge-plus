#!/usr/bin/env node
// [dsh-purge-plus] R15：工具层的两条契约。
//
// 1. 并发闸门 `redteam_agent_slot` 的回报口径。
//    safe 2.0.2 的枚举只有 progress/ready/blocked/waiting，子智能体想报 failed/dropped
//    会被参数校验直接拒掉 —— 「失败了」这件事根本传不回来。而且 action 必填、
//    又有一个同名 status 参数，调用方无法判断 action=status 到底是「查看」还是「回报」。
//
// 2. 无靶标时工具层的回执。
//    16 处 `ok:true, note:'还没有靶标'` 是死分支（解析器先抛），但口径与 op 层
//    （ok:false + no_target:true）不一致；解析器将来一旦返回空串，失败会静默。
//
// 这个脚本要 import 真正的 tools.js，而它依赖宿主包 `@deepseek-ai/dsh-tools`。
// 找不到宿主就**跳过**（打印 SKIP），不把环境缺失算成失败。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const HERE = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(HERE, "dist", "build", "package"))
  ? path.join(HERE, "dist", "build", "package")
  : HERE;

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };
const eq = (a, b, m) => (JSON.stringify(a) === JSON.stringify(b) ? ok(m) : bad(`${m}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`));

/** 找一个能 require('@deepseek-ai/dsh-tools') 的宿主包，返回它的 package.json 路径。 */
function findHostPkg() {
  const cands = [
    process.env.PURGE_DSH_CLI,
    process.env.DSH_INSTALL_DIR ? path.join(process.env.DSH_INSTALL_DIR, "package.json") : "",
    "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh/package.json",
  ];
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  for (const profile of ["desktop", "web", "default"]) {
    cands.push(path.join(home, "profiles", profile, "node_modules", "@deepseek-ai", "dsh", "package.json"));
  }
  for (const p of cands) {
    if (!p || !fs.existsSync(p)) continue;
    try {
      const mod = createRequire(p)("@deepseek-ai/dsh-tools");
      if (mod && typeof (mod.defineTool || mod.default?.defineTool) === "function") return p;
    } catch { /* 下一个 */ }
  }
  return null;
}

const host = findHostPkg();
if (host === null) {
  console.log("SKIP：本机找不到宿主包 @deepseek-ai/dsh（工具层契约需要它才能加载）");
  console.log("0 通过 / 0 失败");
  process.exit(0);
}
process.env.PURGE_DSH_CLI = host;

const { RedteamStore, dispatch } = await import(path.join(PKG, "lib", "redteam", "store-core.js"));
const { apply } = await import(path.join(PKG, "lib", "redteam", "tools.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plus-r15-tools-"));
const store = new RedteamStore(path.join(tmp, "redteam"));
const tools = [];
const ctx = {
  tools: { register: (t) => tools.push(t) },
  get: (n) => (n === "redteam" ? store : undefined),
  redteam: store,
  effect: () => {}, on: () => () => {},
  logger: { warn() {}, info() {}, error() {} },
  subagents: { listChildren: async () => ({ children: [] }) },
};
apply(ctx);

const slot = tools.find((t) => t.name === "redteam_agent_slot");
const main = { agent: { session: { id: "MAIN" } } };
const child = { agent: { session: { id: "CHILD1", header: { parentSession: "MAIN" } } } };
const call = async (args, exec) => JSON.parse(await slot.execute(args, exec));

console.log("[1] 并发闸门：回报状态");
{
  const a = await call({ action: "acquire", label: "样本" }, main);
  eq(a.ok, true, "主会话能占名额");

  const blocked = await call({ report: "blocked" }, child);
  eq(blocked.ok, true, "report=blocked 不必再传 action（旧代码要求 action 必填）");
  eq(blocked.reported, "blocked", "回执带 reported");
  eq(blocked.parked, true, "blocked 时 parked=true（让出名额）");

  for (const st of ["failed", "dropped"]) {
    const r = await call({ report: st }, child);
    eq(r.ok, true, `report=${st} 被接受（safe 的枚举里没有这两个值，旧代码直接参数报错）`);
    eq(r.parked, false, `${st} 不占名额`);
  }

  const legacy = await call({ action: "status", status: "blocked" }, child);
  eq(legacy.ok, true, "旧写法 action=status + status=blocked 仍可用");
  eq(legacy.reported, "blocked", "旧写法照常回报");
  eq(typeof legacy.deprecated, "string", "旧写法回执里标了 deprecated");

  const asMain = await call({ report: "blocked" }, main);
  eq(asMain.ok, false, "主会话填 report 被拒");

  /* 子会话无 key 的 release 只能释放自己的预留，不能把主会话在途名额当成「最早一条」放掉。 */
  const beforeRelease = await call({ action: "status" }, main);
  const second = await call({ action: "acquire", label: "第二个主会话预留" }, main);
  eq(second.ok, true, "主会话可占第二个名额");
  const childRelease = await call({ action: "release" }, child);
  eq(childRelease.released, true, "子会话无 key 只释放自己的挂起标记");
  const afterRelease = await call({ action: "status" }, main);
  eq(afterRelease.reservations.length, beforeRelease.reservations.length + 1, "释放后主会话预留数量未减少");
  const dropOne = await call({ action: "release", key: second.slot }, main);
  eq(dropOne.released, true, "主会话按 key 可正常释放");
}

console.log("[2] 无靶标：目标相关工具必须是 ok:false");
{
  const rows = [];
  for (const t of tools) {
    let j;
    try { j = JSON.parse(await t.execute({}, main)); } catch { j = { ok: undefined }; }
    rows.push([t.name, j]);
  }
  /* 这些工具与靶标无关，ok:true 是对的 */
  const INDEPENDENT = new Set([
    "redteam_session_info", "redteam_roles", "redteam_agent_slot",
    "redteam_intel", "redteam_template_refresh", "redteam_proxy_pool",
    "redteam_poc_search", "redteam_poc_list", "redteam_cve",
  ]);
  const leaking = rows.filter(([name, j]) => j.ok === true && !INDEPENDENT.has(name));
  eq(leaking.map(([n]) => n), [], "没有任何目标相关工具在无靶标时返回 ok:true");

  const attentionTool = tools.find((t) => t.name === "redteam_attention");
  eq(Boolean(attentionTool?.parameters?.properties?.action), true, "attention 暴露 action（list/ack）");
  eq(Boolean(attentionTool?.parameters?.properties?.session_id), true, "attention 暴露 session_id");
  eq(Boolean(attentionTool?.parameters?.properties?.ids), true, "attention 暴露 ids");
  eq(Boolean(attentionTool?.parameters?.properties?.all), true, "attention 暴露 all");
  const attention = rows.find(([n]) => n === "redteam_attention")[1];
  eq(attention.ok, false, "attention 无靶标时 ok:false");
  eq(attention.no_target === true || attention.reason === "engagement_ambiguous", true, "并且说清是「没靶标」而不是空数据");
}

console.log("[3] 平台配置工具：写入走共享 dispatch");
const platformTool = tools.find((t) => t.name === "redteam_platform_config");
eq(platformTool?.name, "redteam_platform_config", "平台配置写工具已注册");
if (platformTool) {
  const platformCall = async (args) => JSON.parse(await platformTool.execute(args, main));
  const saved = await platformCall({ action: "save", config: { platform: "linux" } });
  eq(saved.ok, true, "save 返回共享 dispatch 成功结果");
  eq(saved.config.platform, "linux", "save 结果带更新后的平台配置");
  eq(dispatch(store, { op: "platformConfigGet" }).config.platform, "linux", "save 可由共享读取 op 读回");

  const invalidConfig = await platformCall({ action: "save", config: [] });
  eq([invalidConfig.ok, invalidConfig.error_kind], [false, "bad_input"], "数组配置由工具 schema 拒绝");
  eq(invalidConfig.error.includes("config"), true, "数组配置错误指出 config 字段");
  const missingConfig = await platformCall({ action: "save" });
  eq([missingConfig.ok, missingConfig.code], [false, "invalid_config"], "save 缺 config 时显式失败");
  eq(dispatch(store, { op: "platformConfigGet" }).config.platform, "linux", "无效配置没有改变既有配置");

  const invalidDir = await platformCall({ action: "assign", dir: "  " });
  eq([invalidDir.ok, invalidDir.code], [false, "invalid_dir"], "空目录被拒且有结构化错误码");
  const invalidAction = await platformCall({ action: "download" });
  eq([invalidAction.ok, invalidAction.error_kind], [false, "bad_input"], "未知 action 由工具 schema 拒绝");
  eq(invalidAction.error.includes("action"), true, "未知 action 错误指出 action 字段");

  const toolkit = path.join(tmp, "toolkit");
  fs.mkdirSync(toolkit);
  fs.writeFileSync(path.join(toolkit, "nmap"), "fixture");
  const assigned = await platformCall({ action: "assign", dir: ` ${toolkit} ` });
  eq(assigned.ok, true, "assign 返回共享 dispatch 成功结果");
  eq(assigned.config.toolkitDir, toolkit, "assign 对目录做 trim 且配置可读回");
  eq(assigned.assigned.nmap, path.join(toolkit, "nmap"), "assign 返回目录内识别到的工具路径");
  eq(dispatch(store, { op: "platformConfigGet" }).config.toolkitDir, toolkit, "assign 可由共享读取 op 读回");
  const missingDir = await platformCall({ action: "assign" });
  eq([missingDir.ok, missingDir.code], [false, "invalid_dir"], "assign 缺 dir 时显式失败");
  const absent = path.join(tmp, "absent");
  const rejected = await platformCall({ action: "assign", dir: absent });
  eq([rejected.ok, rejected.error], [false, "目录不存在：" + absent], "assign 保留共享 dispatch 失败原文");
  eq(dispatch(store, { op: "platformConfigGet" }).config.toolkitDir, toolkit, "分配不存在目录后原配置保留");
}

const fallbackHome = path.join(tmp, "fallback-home");
const previousHome = process.env.DSH_HOME;
process.env.DSH_HOME = fallbackHome;
try {
  const noStoreTools = [];
  apply({
    tools: { register: (t) => noStoreTools.push(t) },
    get: () => undefined,
    effect: () => {}, on: () => () => {},
    logger: { warn() {}, info() {}, error() {} },
  });
  const noStoreTool = noStoreTools.find((t) => t.name === "redteam_platform_config");
  eq(noStoreTool?.name, "redteam_platform_config", "缺 store 时工具仍注册");
  if (noStoreTool) {
    const noStore = JSON.parse(await noStoreTool.execute({ action: "save", config: {} }, main));
    eq([noStore.ok, noStore.code], [false, "store_missing"], "缺真实 store 时返回 store_missing");
  }

  const noRootTools = [];
  const noRootStore = { root: "" };
  apply({
    tools: { register: (t) => noRootTools.push(t) },
    get: (name) => name === "redteam" ? noRootStore : undefined,
    redteam: noRootStore,
    effect: () => {}, on: () => () => {},
    logger: { warn() {}, info() {}, error() {} },
  });
  const noRootTool = noRootTools.find((t) => t.name === "redteam_platform_config");
  eq(noRootTool?.name, "redteam_platform_config", "缺 root 时工具仍注册");
  if (noRootTool) {
    const noRoot = JSON.parse(await noRootTool.execute({ action: "save", config: {} }, main));
    eq([noRoot.ok, noRoot.code], [false, "store_missing"], "缺 root 时返回 store_missing");
  }
  eq(fs.existsSync(path.join(fallbackHome, "redteam", "config.json")), false, "缺 store/root 不回退到 DSH_HOME 写配置");
} finally {
  if (previousHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = previousHome;
}

{
  const tr = tools.find((t) => t.name === "redteam_template_refresh");
  ok("redteam_template_refresh 工具已注册");
  const unknown = JSON.parse(await tr.execute({ action: "nonsense" }, main));
  eq([unknown.ok, String(unknown.error || "").includes("未知 action")], [false, true], "未知 action 不落空且有说明");
  const origIntelUpdate = store.intelUpdate;
  let called = 0;
  store.intelUpdate = async (...a) => { called += 1; return { results: [{ action: "ok" }] }; };
  try {
    const out = JSON.parse(await tr.execute({ action: "update", target: "all", dry_run: true }, main));
    eq([out.ok, called], [true, 1], "update 分支仍会调用 store.intelUpdate");
  } finally { store.intelUpdate = origIntelUpdate; }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);