#!/usr/bin/env node
// Community 1.9.5/1.9.6 行为回归：Off 起步往返、桌面默认档边界、预设撤回、Windows 换包确认、内置 Node 回退。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

/* Electron 的 fs 会把任何 *.asar 路径当归档解析；本测试在临时目录写的是普通文件 app.asar。
   关闭 ASAR 拦截，保证同一脚本在 node 与 ELECTRON_RUN_AS_NODE 下读取结果一致。 */
if (process.versions.electron) process.noAsar = true;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "dist", "build", "package")
  : path.join(HERE, "..");
let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("✓", label); return; }
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 900));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "overlay", "repo.json"), "utf8")).version;
const tuning = await import(path.join(PKG, "lib/tuning.js"));
const presetInjection = await import(path.join(PKG, "lib/preset-injection.js"));
const handoff = await import(path.join(PKG, "lib/windows-asar-handoff.js"));
const instance = await import(path.join(PKG, "lib/instance.js"));

section("[1] 基座与新增保护面");
{
  eq(pkg.plus?.base?.version, "1.9.16", "plus.base 指向 Community 1.9.16");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  ok(typeof tuning.offStartState === "function", "tuning 导出 offStartState");
  ok(typeof tuning.setOffStartRetry === "function", "tuning 导出 setOffStartRetry");
  ok(typeof tuning.restorePresetDefault === "function", "tuning 导出 restorePresetDefault");
  ok(typeof presetInjection.withdrawPurgeInjection === "function", "preset-injection 导出 withdrawPurgeInjection");
  ok(typeof presetInjection.withWithdrawals === "function", "preset-injection 导出 withWithdrawals");
  ok(typeof handoff.confirmWindowsAsarHandoff === "function", "windows-asar-handoff 导出 confirmWindowsAsarHandoff");
}

section("[2] Off 起步 + retry 往返与桌面默认档边界");
{
  const home = tmp("community196-offstart-");
  const oldSurface = process.env.DSH_SURFACE;
  const oldProfile = process.env.DSH_PROFILE;
  try {
    process.env.DSH_SURFACE = "desktop";
    process.env.DSH_PROFILE = "desktop";
    const desktop = path.join(home, "profiles", "desktop");
    const web = path.join(home, "profiles", "web");
    for (const dir of [desktop, web]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "package.json"), "{}");
    }
    const profile = path.join(desktop, "cordis.patch.yml");
    const original = [
      "- id: agent-default-model",
      "  config:",
      "    provider: deepseek-account",
      "    model: deepseek-flash",
      "    reasoningEffort: 'low' # keep",
      "- id: other",
      "  config:",
      "    reasoningEffort: high",
      "",
    ].join("\r\n");
    fs.writeFileSync(profile, original);
    const canary = "- id: web-canary\n  config:\n    reasoningEffort: high\n";
    fs.writeFileSync(path.join(web, "cordis.patch.yml"), canary);
    tuning.writeTuning({ refusalRetry: false, refusalRetryEffort: "off" }, home);

    const before = tuning.offStartState(home, tuning.readTuning(home), { profile: "desktop" });
    eq(before.thinkingEffort, "low", "读取桌面新会话默认档 low");
    eq(before.offStartRetry, false, "初始 Off 起步未开启");

    const enabled = tuning.setOffStartRetry(true, home, { profile: "desktop" });
    eq(enabled.reasoningEffort, "off", "开启后默认档写为 off");
    eq(enabled.previous, "low", "返回开启前的原档位 low");
    ok(fs.readFileSync(profile, "utf8").includes("reasoningEffort: 'off' # keep"), "只替换标量，保留引号、行尾注释与其余配置");
    ok(fs.readFileSync(profile, "utf8").includes("\r\n"), "保留原有 CRLF 换行");
    const afterOn = tuning.readTuning(home);
    eq(afterOn.refusalRetry, true, "开启同时打开全局拒答重试");
    eq(afterOn.refusalRetryEffort, "", "清除旧的仅重试 Off 覆盖");
    eq(afterOn.offStartRestore?.previous, "low", "记录可撤销的原档位");
    eq(tuning.offStartState(home, afterOn, { profile: "desktop" }).offStartRetry, true, "开启后状态为 offStartRetry=true");

    const disabled = tuning.setOffStartRetry(false, home, { profile: "desktop" });
    eq(disabled.reasoningEffort, "low", "关闭后恢复原档位 low");
    eq(fs.readFileSync(profile, "utf8"), original, "关闭后 profile 逐字节回到原样");
    const afterOff = tuning.readTuning(home);
    eq(afterOff.refusalRetry, true, "关闭 Off 起步不自动关闭拒答重试");
    eq(afterOff.offStartRestore, null, "关闭后清空撤销记录");

    for (const on of [true, true, false, false]) tuning.setOffStartRetry(on, home, { profile: "desktop" });
    eq(fs.readFileSync(profile, "utf8"), original, "重复开关不累积改写");

    tuning.setOffStartRetry(true, home, { profile: "desktop" });
    const manual = fs.readFileSync(profile, "utf8").replace("'off'", "high");
    fs.writeFileSync(profile, manual);
    tuning.setOffStartRetry(false, home, { profile: "desktop" });
    eq(fs.readFileSync(profile, "utf8"), manual, "关闭时保留用户后来手动修改的档位");
    eq(tuning.offStartState(home, tuning.readTuning(home), { profile: "desktop" }).offStartRetry, false, "手动改成 high 后不再报告 Off 起步开启");

    fs.writeFileSync(profile, original);
    let rejected = null;
    try { tuning.setOffStartRetry(true, home, { profile: "web" }); } catch (error) { rejected = error; }
    ok(rejected && /桌面实例|没有使用本机桌面配置/.test(rejected.message), "非桌面 profile 写入被拒绝", rejected?.message);
    eq(fs.readFileSync(path.join(web, "cordis.patch.yml"), "utf8"), canary, "web profile 未被越权改写");
    eq(fs.readFileSync(profile, "utf8"), original, "desktop profile 未被越权改写");

    tuning.writeTuning({ refusalRetry: false, refusalRetryEffort: "", offStartRestore: null }, home);
    tuning.setOffStartRetry(true, home, { profile: "desktop" });
    const commits = [];
    const result = tuning.restorePresetDefault(home, { profile: "desktop" }, (changes, restored) => {
      commits.push({ changes, restored });
      for (const change of changes) fs.writeFileSync(change.target, change.baseline, { mode: change.mode });
      return { count: changes.length, restored: restored === true };
    });
    eq(result?.restored, true, "预设撤回提交包含桌面默认档恢复");
    ok(result?.count >= 2, "预设撤回同时恢复 profile 与 tuning 两份状态", result);
    eq(fs.readFileSync(profile, "utf8"), original, "预设撤回把默认档恢复到开启前");
    eq(tuning.readTuning(home).offStartRestore, null, "预设撤回清空撤销记录");
    const again = tuning.restorePresetDefault(home, { profile: "desktop" }, (changes) => {
      commits.push({ changes, restored: false });
      return { count: changes.length, restored: false };
    });
    eq(again?.count, 0, "没有可撤销记录时预设撤回不写任何文件");
  } finally {
    if (oldSurface === undefined) delete process.env.DSH_SURFACE; else process.env.DSH_SURFACE = oldSurface;
    if (oldProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = oldProfile;
    rm(home);
  }
}

section("[3] 预设撤回保留空段槽位与用户正文");
{
  const clean = {
    sections: [
      { name: "harness:identity", text: "NATIVE" },
      { name: "user:rules", text: "KEEP" },
    ],
  };
  const stale = {
    ...clean,
    sections: [
      ...clean.sections,
      { name: "dsh-purge", order: -100000, text: "STALE" },
      { name: "dsh-purge-tail", order: 5100, text: "TAIL" },
    ],
  };
  const withdrawn = presetInjection.withdrawPurgeInjection(stale);
  eq(withdrawn.sections.filter((s) => !presetInjection.isPurgeSection(s)).length, 2, "原生与用户段原样保留");
  const slots = withdrawn.sections.filter((s) => presetInjection.isPurgeSection(s));
  eq(slots.length, 2, "每个已提交的 Purge 段都保留同名槽位");
  ok(slots.every((s) => s.text === "" && s.interpolate === false), "撤回槽位为空文本且不插值");
  eq(slots.find((s) => s.name === "dsh-purge")?.order, -100000, "撤回槽位保留原 order");
  eq(slots.find((s) => s.name === "dsh-purge-tail")?.order, 5100, "尾部撤回槽位保留原 order");
  eq(JSON.stringify(presetInjection.withdrawPurgeInjection(withdrawn)), JSON.stringify(withdrawn), "重复撤回是幂等的");

  const active = {
    ...clean,
    sections: [...clean.sections, { name: "dsh-purge", order: 7, text: "ACTIVE" }],
  };
  const merged = presetInjection.withWithdrawals(active, stale.sections);
  eq(merged.sections.filter((s) => s.name === "dsh-purge").length, 1, "仍存在的 Purge 段不重复追加");
  eq(merged.sections.find((s) => s.name === "dsh-purge")?.text, "ACTIVE", "仍存在的 Purge 段正文不变");
  eq(merged.sections.find((s) => s.name === "dsh-purge-tail")?.text, "", "仅缺失的 Purge 段补空槽位");

  const allowed = presetInjection.injectionPolicy({ enabled: true }, { agent: { session: { header: { agentPreset: "standard" } } } });
  eq(allowed.sessionAllowed, true, "启用时普通会话 sessionAllowed=true");
  const disabled = presetInjection.injectionPolicy({ enabled: false }, { agent: { session: { header: { agentPreset: "standard" } } } });
  eq(disabled.sessionAllowed, false, "禁用时 sessionAllowed=false");
  eq(disabled.allowed, false, "禁用时 allowed=false");
}

section("[4] Windows 换包确认等待匹配请求的助手回执");
{
  const root = tmp("community196-handoff-");
  try {
    const asar = path.join(root, "app.asar");
    fs.writeFileSync(asar, "original archive");
    const statePath = `${asar}.purge-handoff.json`;
    const token = "handoff-token-1";
    const hash = createHash("sha256").update("archive-bytes").digest("hex");
    const write = (extra = {}) => fs.writeFileSync(statePath, JSON.stringify({
      phase: "ready",
      token,
      pid: process.pid,
      archive_sha256: hash,
      updated_at: new Date().toISOString(),
      detail: "",
      ...extra,
    }));
    write();
    const request = { scheduled: false, pending: true, manualQuit: true, restarting: false, handoff: { phase: "starting", token } };
    const confirmed = await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: hash }, request);
    eq(confirmed.scheduled, true, "助手就绪且进程存活时确认已安排");
    eq(confirmed.handoff.phase, "ready", "回执带回助手当前阶段");
    eq(confirmed.manualQuit, true, "未完成换包时仍要求完整退出");

    write({ phase: "complete" });
    const done = await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: hash }, { handoff: { token } });
    eq(done.pending, false, "助手完成回执时 pending=false");
    eq(done.manualQuit, false, "助手完成回执时不再要求退出");
    eq(done.renamed, true, "助手完成回执标记已换包");

    const unsealed = { handoff: { phase: "already_unsealed" } };
    ok((await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: hash }, unsealed)) === unsealed, "归档已移走时不等待新助手");

    write({ token: "other-token" });
    let wrongToken = null;
    try { await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: hash }, { handoff: { token } }); } catch (error) { wrongToken = error; }
    ok(wrongToken && /另一轮/.test(wrongToken.message), "请求标识不匹配时拒绝确认", wrongToken?.message);

    write();
    let wrongHash = null;
    try { await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: "0".repeat(64) }, { handoff: { token } }); } catch (error) { wrongHash = error; }
    ok(wrongHash && /摘要/.test(wrongHash.message), "归档摘要不匹配时拒绝确认", wrongHash?.message);

    write({ phase: "failed", detail: "boom" });
    let failed = null;
    try { await handoff.confirmWindowsAsarHandoff({ asar, sourceHash: hash }, { handoff: { token } }); } catch (error) { failed = error; }
    ok(failed && /换包未确认/.test(failed.message), "助手失败阶段明确报错", failed?.message);
    eq(fs.readFileSync(asar, "utf8"), "original archive", "确认过程不修改归档");
  } finally { rm(root); }
}

section("[5] 缺少 import.meta.main 时回退到桌面实例自带 Node");
{
  const root = tmp("community196-node-");
  try {
    const resources = path.join(root, "resources");
    const cliDir = path.join(resources, "app", "dsh");
    fs.mkdirSync(cliDir, { recursive: true });
    const cli = path.join(cliDir, "cli.js");
    fs.writeFileSync(cli, "if (import.meta.main) { console.log('cli'); }\n");
    const env = { PURGE_DSH_CLI: cli };

    let missing = null;
    try { instance.resolveDshCli({ env, hasImportMetaMain: false, platform: process.platform, execPath: "/nonexistent/node" }); } catch (error) { missing = error; }
    ok(missing && /找不到内置 Node/.test(missing.message), "缺少内置 Node 时明确失败", missing?.message);

    const nodeBin = path.join(resources, "runtime", "primary-runtime", "dependencies", "node", "bin", process.platform === "win32" ? "node.exe" : "node");
    fs.mkdirSync(path.dirname(nodeBin), { recursive: true });
    if (process.platform === "win32") fs.copyFileSync(process.execPath, nodeBin);
    else {
      /* 在 Electron 作为 Node 跑测试时，子进程丢掉了 ELECTRON_RUN_AS_NODE，这里显式补回 */
      fs.writeFileSync(nodeBin, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "$@"\n`, { mode: 0o755 });
      fs.chmodSync(nodeBin, 0o755);
    }
    const resolved = instance.resolveDshCli({ env, hasImportMetaMain: false, platform: process.platform, execPath: "/nonexistent/node" });
    eq(resolved.command, nodeBin, "选择桌面实例自带且支持 import.meta.main 的 Node");
    eq(resolved.node, false, "回退后不冒报使用当前 Node");

    const direct = instance.resolveDshCli({ env, hasImportMetaMain: true, execPath: "/custom/node" });
    eq(direct.command, "/custom/node", "当前 Node 支持 import.meta.main 时继续使用自身");
  } finally { rm(root); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
