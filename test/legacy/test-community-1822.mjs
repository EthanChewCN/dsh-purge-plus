#!/usr/bin/env node
// Community 1.8.22 回归：pnpm 10 截短包槽、Windows 换包协议、共享 C# 事务与 doctor 错误隔离（随基座 1.8.28 复跑）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "..", "dist", "build", "package")
  : path.join(HERE, "..", "..");
let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("✓", label); return; }
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 500));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "..", "overlay", "repo.json"), "utf8")).version;

section("[1] 基座版本与新版 Windows 换包助手字节");
eq(pkg.plus?.base?.version, "1.9.18", "plus.base 指向 Community 1.9.18");
eq(pkg.version, repoVersion, `正式产物版本为 ${repoVersion}`);
{
  const dir = path.join(PKG, "lib");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "official-installer.json"), "utf8"));
  const bytes = fs.readFileSync(path.join(dir, "official-installer.exe"));
  const expected = "4b484b77ffa4dc9835c6909126ed8eb420c9b17f9ce1f44955dfb93b57a081db";
  eq(bytes.length, 31232, "换包助手为 1.9.18 的 31232 B");
  eq(sha256(bytes), expected, "换包助手实字节摘要与官方 1.9.18 一致");
  eq(manifest.sha256, expected, "清单 SHA-256 与实字节一致");
  eq(manifest.handoff, 1, "清单声明换包协议 handoff=1");
  eq(Object.keys(manifest).sort().join(","), "handoff,sha256", "清单字段只有 sha256 与 handoff");
  const client = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  ok(!client.includes(".dshpp-page .dshpp-btn.dshpp-btn-apply"), "不再保留透明主题下会盖掉主按钮的 Apply 覆写");
  ok(/kind:\s*"primary",\s*className:\s*"dshpp-btn-apply"/.test(client), "应用按钮使用已有 primary 实心主样式");
}

section("[2] official-installer：普通交接与换包交接的协议门");
{
  const installer = await import(path.join(PKG, "lib", "official-installer.mjs"));
  const helperDir = path.join(PKG, "lib");
  const normal = installer.installerWorker(helperDir);
  eq(normal.command, path.join(helperDir, "official-installer.exe"), "普通官方安装器交接仍取打包 exe");
  const handoff = installer.installerWorker(helperDir, { handoff: true });
  eq(handoff.command, path.join(helperDir, "official-installer.exe"), "换包交接在 protocol=1 时取同一 exe");
  eq(handoff.args.length, 0, "换包交接不携带旧 PowerShell 入口参数");
  const dir = tmp("plus-1822-installer-");
  try {
    fs.copyFileSync(path.join(helperDir, "official-installer.exe"), path.join(dir, "official-installer.exe"));
    fs.writeFileSync(path.join(dir, "official-installer.json"), JSON.stringify({ sha256: sha256(fs.readFileSync(path.join(helperDir, "official-installer.exe"))), handoff: 2 }));
    let rejected = false;
    try { installer.installerWorker(dir, { handoff: true }); } catch (error) { rejected = /版本不匹配/.test(String(error?.message || error)); }
    ok(rejected, "换包交接拒绝 handoff 协议不匹配的完整助手");
    const ordinary = installer.installerWorker(dir);
    eq(ordinary.command, path.join(dir, "official-installer.exe"), "普通官方安装器路径不被换包协议门波及");
    fs.writeFileSync(path.join(dir, "official-installer.json"), JSON.stringify({ sha256: null }));
    fs.writeFileSync(path.join(dir, "official-installer.source"), "unbuilt-source\n");
    fs.writeFileSync(path.join(dir, "official-installer-launch.jsw"), "// fixture\n");
    fs.writeFileSync(path.join(dir, "official-installer.ps1"), "# fixture\n");
    fs.rmSync(path.join(dir, "official-installer.exe"));
    const oldRoot = process.env.SystemRoot;
    process.env.SystemRoot = "C:\\Windows";
    let legacy, sourceHandoff;
    try {
      legacy = installer.installerWorker(dir);
      sourceHandoff = installer.installerWorker(dir, { handoff: true });
    } finally {
      if (oldRoot === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = oldRoot;
    }
    ok(/wscript\.exe$/i.test(legacy.command) && String(legacy.env.DSH_UPDATE_WORKER).endsWith("official-installer.ps1"), "显式未构建源码标记仍只走旧官方安装器脚本");
    eq(sourceHandoff, null, "显式未构建源码的换包请求交回调用方走源码脚本");
  } finally { rm(dir); }
}

section("[3] pnpm 10 截短包槽的备份还原身份校验");
{
  const { pnpmMigrationPackage } = await import(path.join(PKG, "lib", "retired-permissions.mjs"));
  const depName = "dsh-sandbox-local";
  const makeStore = (slotName, manifestName = "@deepseek-ai/" + depName) => {
    const base = tmp("plus-1822-pnpm-");
    const store = path.join(base, ".pnpm");
    const cliSlot = path.join(store, "@deepseek-ai+dsh@0.3.0-rc.4");
    const scope = path.join(cliSlot, "node_modules", "@deepseek-ai");
    const cli = path.join(scope, "dsh");
    fs.mkdirSync(cli, { recursive: true });
    fs.writeFileSync(path.join(cli, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.3.0-rc.4" }));
    const depDir = path.join(store, slotName, "node_modules", "@deepseek-ai", depName);
    fs.mkdirSync(depDir, { recursive: true });
    fs.writeFileSync(path.join(depDir, "package.json"), JSON.stringify({ name: manifestName }));
    const alias = path.join(scope, depName);
    fs.symlinkSync(depDir, alias);
    return { base, scope, alias, depDir };
  };
  const goodSlot = "@deepseek-ai+dsh-sandbox-loc_" + "a".repeat(32);
  const good = makeStore(goodSlot);
  const badHex = makeStore("@deepseek-ai+dsh-sandbox-loc_" + "a".repeat(31) + "g");
  const wrongName = makeStore("@deepseek-ai+dsh-other_" + "b".repeat(32));
  const badManifest = makeStore(goodSlot, "@deepseek-ai/totally-unrelated");
  const versioned = makeStore("@deepseek-ai+dsh-sandbox-local@0.2.2");
  try {
    eq(pnpmMigrationPackage(good.scope, good.alias, depName), fs.realpathSync(good.depDir), "截短前缀+32位十六进制后缀的包槽解析到依赖正身");
    eq(pnpmMigrationPackage(badHex.scope, badHex.alias, depName), undefined, "后缀不是 32 位小写十六进制时拒绝");
    eq(pnpmMigrationPackage(wrongName.scope, wrongName.alias, depName), undefined, "截短前缀不属于目标包名时拒绝");
    eq(pnpmMigrationPackage(badManifest.scope, badManifest.alias, depName), undefined, "槽名匹配但 package.json 身份不符仍拒绝");
    eq(pnpmMigrationPackage(versioned.scope, versioned.alias, depName), fs.realpathSync(versioned.depDir), "原有带版本号的 pnpm 包槽仍可解析");
  } finally { for (const item of [good, badHex, wrongName, badManifest, versioned]) rm(item.base); }
}

section("[4] Windows 换包：源码入口与打包助手共享同一份 C# 事务");
{
  const handoff = await import(path.join(PKG, "lib", "windows-asar-handoff.js"));
  const core = fs.readFileSync(path.join(PKG, "lib", "windows-asar-handoff.cs"), "utf8");
  const script = handoff.sourceHandoffScript();
  ok(script.includes(core), "未构建源码的 PowerShell 包装嵌入完整 windows-asar-handoff.cs");
  ok(script.includes("[Purge.ArchiveHandoff]::new") && script.includes("$Expires"), "源码入口构造 ArchiveHandoff 并传递过期时间");
  eq("WINDOWS_ASAR_HANDOFF_PS1" in handoff, false, "旧 PowerShell 单实现导出已移除");
  ok(script.includes("GetShortPathName") && script.includes("MoveFileEx"), "生成的源码入口保留短路径识别与安全替换原语");
  const box = tmp("plus-1822-handoff-");
  try {
    const asar = path.join(box, "app.asar");
    fs.writeFileSync(asar, "archive-fixture");
    let spawned = null;
    const child = new EventEmitter();
    child.unref = () => {};
    const res = handoff.scheduleWindowsAsarHandoff({ exe: "C:\\Apps\\DSH.exe", asar, appDir: "", sourceHash: "" }, {
      selectWorker: () => ({ command: "C:\\verified\\official-installer.exe", args: [], files: [], env: {} }),
      spawn: (command, args, options) => { spawned = { command, args, options }; return child; },
    });
    eq(res.pending, true, "打包换包助手启动后仍标为等待确认，不伪报已调度完成");
    eq(res.scheduled, false, "启动请求阶段 scheduled=false");
    eq(spawned.command, "C:\\verified\\official-installer.exe", "打包换包走已校验的独立 exe");
    eq(spawned.args.length, 9, "打包换包参数为 --archive token exe asar 四校验项 expiries");
    eq(spawned.args[0], "--archive", "换包助手第一参数为 --archive");
    eq(spawned.args[3], asar, "换包助手收到待替换归档路径");
    ok(Number.isFinite(Date.parse(spawned.args.at(-1))) && Date.parse(spawned.args.at(-1)) > Date.now(), "换包请求附带未来过期时间");
    const state = JSON.parse(fs.readFileSync(asar + ".purge-handoff.json", "utf8"));
    eq(state.phase, "starting", "状态文件初始 phase=starting");
    eq(state.token, spawned.args[1], "状态文件 token 与助手请求一致");
  } finally { rm(box); }
}

section("[5] doctor：不确定项、真实损坏与不可读配置分开报告");
{
  const harness = tmp("plus-1822-doctor-");
  const stub = path.join(harness, "selfcheck-stub.mjs");
  const hooks = path.join(harness, "hooks.mjs");
  const register = path.join(harness, "register.mjs");
  fs.writeFileSync(stub, "export async function selfCheck(){ return JSON.parse(process.env.FAKE_SELFCHECK_REPORT); }\n");
  fs.writeFileSync(hooks, [
    "export async function resolve(specifier, context, nextResolve) {",
    "  if (specifier === \"../lib/selfcheck.js\" && context.parentURL && context.parentURL.endsWith(\"/bin/community.js\"))",
    "    return { url: process.env.FAKE_SELFCHECK_URL, shortCircuit: true };",
    "  return nextResolve(specifier, context);",
    "}",
  ].join("\n"));
  fs.writeFileSync(register, "import { register } from \"node:module\";\nregister(\"./hooks.mjs\", import.meta.url);\n");
  const runDoctor = (report, tuningText) => {
    const home = fs.mkdtempSync(path.join(harness, "home-"));
    fs.mkdirSync(path.join(home, "dsh-purge"), { recursive: true });
    fs.writeFileSync(path.join(home, "dsh-purge", "tuning.json"), tuningText);
    const run = spawnSync(process.execPath, ["--import", pathToFileURL(register).href, path.join(PKG, "bin", "community.js"), "doctor"], {
      encoding: "utf8", timeout: 15000,
      env: { ...process.env, DSH_HOME: home, PURGE_PROFILE_DIR: path.join(home, "missing-profile"), FAKE_SELFCHECK_URL: pathToFileURL(stub).href, FAKE_SELFCHECK_REPORT: JSON.stringify(report) },
    });
    let json = null; try { json = JSON.parse(run.stdout); } catch {}
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, json };
  };
  const goodTuning = JSON.stringify({ refusalRetry: true, refusalRetryEffort: "off" });
  try {
    const uncertainReport = { state: "unknown", host: "/fixture/dsh", support_note: "只取得推导证据", needsApply: true, patch: { applied: 2, total: 3 }, layers: [{ title: "推导层", state: "inferred" }, { title: "未知层", state: "unknown" }] };
    const u = runDoctor(uncertainReport, goodTuning);
    ok(u.json !== null, "doctor 对未知状态仍返回可解析 JSON", { stdout: u.stdout.slice(0, 300), stderr: u.stderr.slice(0, 300) });
    eq(u.json?.selfcheck?.uncertain?.join(","), "推导层,未知层", "inferred/unknown 进入 uncertain");
    eq(u.json?.selfcheck?.broken?.length, 0, "不确定项不计入 broken");
    eq(u.json?.verdict, "证据不足，暂时无法确认是否生效", "无法确认时不宣称尚未生效");
    eq(u.json?.effective, false, "未知状态不宣称 effective=true");
    ok(u.json?.reasons?.includes("只取得推导证据") && u.json?.actions?.some(x => x.includes("purge-community selfcheck")), "不确定项给出 selfcheck 复核动作");
    const brokenReport = { state: "broken", host: "/fixture/dsh", needsApply: true, patch: { applied: 1, total: 3 }, layers: [{ title: "真正损坏", state: "broken" }, { title: "推导层", state: "inferred" }, { title: "待应用层", state: "pending" }] };
    const b = runDoctor(brokenReport, goodTuning);
    eq(b.json?.selfcheck?.broken?.join(","), "真正损坏", "broken 只收真正损坏层");
    eq(b.json?.selfcheck?.uncertain?.join(","), "推导层", "同一报告的不确定层仍单列");
    ok(b.json?.reasons?.includes("运行补丁或自检项损坏") && b.json?.actions?.includes("运行 purge-community diagnose 查看损坏项"), "真实损坏给出 diagnose 动作");
    ok(b.json?.reasons?.some(x => x.includes("尚未完整加载")) && b.json?.actions?.some(x => x.includes("点「应用」")), "pending 单独保留并给应用动作");
    const goodReport = { state: "ok", host: "/fixture/dsh", layers: [], patch: { applied: 3, total: 3 } };
    const g = runDoctor(goodReport, goodTuning);
    eq(g.json?.ok, true, "自检 ok 且配置可读时 doctor ok=true");
    eq(g.json?.verdict, "已生效，自动恢复已开启", "可读配置维持原已生效判定");
    eq(g.json?.runtimeSettings?.refusalRetry, true, "可读配置保留 refusalRetry=true");
    const bad = runDoctor(goodReport, "{ not-json");
    eq(bad.status, 1, "运行配置不可读时 doctor 退出码为 1");
    eq(bad.json?.ok, false, "配置不可读使医生总判定 ok=false");
    eq(bad.json?.effective, true, "配置不可读仍保留 selfcheck 本身的 effective=true");
    eq(bad.json?.verdict, "自检通过，运行配置读取失败", "总判定区分自检通过与配置读取失败");
    eq(bad.json?.selfcheck?.state, "ok", "配置不可读时仍保留 selfcheck 的结果");
    eq(bad.json?.selfcheck?.applied, 3, "配置不可读时仍保留补丁计数");
    eq(bad.json?.runtimeSettings?.refusalRetry, null, "配置不可读时 refusalRetry 为 null 而非伪造 false");
    eq(bad.json?.runtimeSettings?.rescueEffort, null, "配置不可读时 rescueEffort 为 null");
    ok(String(bad.json?.runtimeSettings?.error).includes("JSON 格式错误") && bad.json?.reasons?.some(x => x.includes("JSON 格式错误")), "错误详情进入 runtimeSettings.error 与 reasons");
  } finally { rm(harness); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
