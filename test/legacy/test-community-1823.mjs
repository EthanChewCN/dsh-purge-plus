#!/usr/bin/env node
// Community 1.8.23 回归：rc.5 签名归档与运行时、未收录归档拒绝、设置保存冲突与上下文管理清理（随基座 1.8.28 复跑）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Electron 的 fs 会把任何 *.asar 当真实归档解析；本文件的伪造归档是普通字节。
if (process.versions?.electron) process.noAsar = true;
import vm from "node:vm";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "..", "dist", "build", "package")
  : path.join(HERE, "..", "..");
let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("✓", label); return; }
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 600));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const contains = (text, needle) => text.includes(needle);
const findIndex = (text, needle, from = 0) => text.indexOf(needle, from);

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "..", "overlay", "repo.json"), "utf8")).version;
const { signedSidecars } = await import(path.join(PKG, "lib", "signed-sidecars.mjs"));
const { windowsRuntimes } = await import(path.join(PKG, "lib", "windows-runtime-releases.mjs"));
const extract = await import(path.join(PKG, "lib", "extract-asar.js"));
const tuning = await import(path.join(PKG, "lib", "tuning.js"));
const inject = await import(path.join(PKG, "lib", "inject-config.js"));

section("[1] 基座 1.9.12、DSH 0.3.0-rc.5 签名清单与 Windows 运行时");
eq(pkg.plus?.base?.version, "1.9.12", "plus.base 指向 Community 1.9.12");
eq(pkg.version, repoVersion, `正式产物版本为 ${repoVersion}`);
eq(pkg.dsh?.compatibility?.dshReleases?.["0.3.0-rc.5"], "compatible", "dshReleases 登记 rc.5 兼容");
{
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG, "lib", "official-installer.json"), "utf8"));
  const bytes = fs.readFileSync(path.join(PKG, "lib", "official-installer.exe"));
  const expected = "3abfd95b6d95880a3b7c103137274cef68b32cc317ab45481b842a8c83ff24dc";
  eq(bytes.length, 31232, "换包助手为 1.9.12 的 31232 B");
  eq(sha256(bytes), expected, "换包助手实字节摘要与官方 1.9.12 一致");
  eq(manifest.sha256, expected, "官方助手清单摘要与 1.9.12 一致");
}
{
  const macKey = "9dea819cac00facec43bbc62ed0ec63e65923aa92bea9acdfd2f5bc2d4ad5bd5";
  const mac = signedSidecars.get(macKey);
  ok(mac instanceof Map && mac.size === 3, "rc.5 macOS arm64 签名归档登记 3 个原生模块");
  eq(mac?.get("lib/native/darwin-arm64/frame-forwarding.node"), "b63e887a8f619365f2fb1bc47470282ab214a0d4b3028630fef978b924855c7b", "rc.5 macOS frame-forwarding 摘要匹配");
  eq(mac?.get("lib/native/darwin-arm64/shared-texture-hop.node"), "37711126df3d0d2a556b09f880f17623b3f31a596352df06aa817e195013b5e3", "rc.5 macOS shared-texture-hop 摘要匹配");
  eq(mac?.get("lib/native/darwin-arm64/shared-texture-ingress.node"), "d7c41686e3774a07c0645a78ef6753bfdbf50159b02cb3bf5e852933b369b012", "rc.5 macOS shared-texture-ingress 摘要匹配");
  const winKey = "8c5d8a6068074e6a4b8a7c9f46dfd599a1ee34471c84ba6ef4938418889d4aba";
  const win = signedSidecars.get(winKey);
  ok(win instanceof Map && win.size === 3, "rc.5 Windows x64 签名归档登记 3 个原生模块");
  eq(win?.get("lib/native/win32-x64/frame-forwarding.node"), "38a2f41dcfa1820cf523a33b71ac8c34d32671a79fe26ca08c93d42ed8385a94", "rc.5 Windows frame-forwarding 摘要匹配");
  eq(win?.get("lib/native/win32-x64/shared-texture-ingress.node"), "ae9e9b8ceae1555fa90fb33236230111fa51e091b636a8846d2d59223eeffad7", "rc.5 Windows shared-texture-ingress 摘要匹配");
  const rt = windowsRuntimes.get("0.3.0-rc.5");
  ok(Boolean(rt), "Windows rc.5 运行时已登记");
  eq(rt?.metadata, "8f6b7e865db05ddc79a1a3f8245fc70b586075622ae23811b7de185315066861", "Windows rc.5 runtime.json 摘要匹配");
  eq(rt?.tree, "6fa8699e075efe9653e751cdbdfbed5cc4632f80aea19782bde7c4bc606c46a4", "Windows rc.5 运行时树摘要匹配");
  eq(rt?.installer, "1120cc9f3b0f3e115605cce5405c8786edacf31c406aa578e9baac1e51c0b83e", "Windows rc.5 主安装包摘要匹配");
  eq(rt?.size, 312752944, "Windows rc.5 主安装包大小匹配");
  eq(rt?.offset, 889418, "Windows rc.5 主安装包偏移匹配");
  eq(rt?.length, 311538341, "Windows rc.5 主安装包载荷长度匹配");
  const rc2mac = signedSidecars.get("faf5e4b431904d1259e413a731dfc103eca16901b85448b92ebff1ad3a084d83");
  ok(rc2mac instanceof Map && rc2mac.size === 3, "rc.2 macOS arm64 签名归档登记 3 个原生模块");
  eq(rc2mac?.get("lib/native/darwin-arm64/frame-forwarding.node"), "66501c03f10a14f258d63662db893ea958edf81d843c79cc213a686c350b3c6d", "rc.2 macOS frame-forwarding 摘要匹配");
  const rc2win = signedSidecars.get("4a5cb8f0e77b1783b567a69495cb7d4df5fb994fb69db7fdc2aaffd39d2e2d7f");
  ok(rc2win instanceof Map && rc2win.size === 3, "rc.2 Windows x64 签名归档登记 3 个原生模块");
  eq(rc2win?.get("lib/native/win32-x64/frame-forwarding.node"), "46f6c6b6a65b4fd2a3e35c622653e33fb9394d5a40eec20e2dcb2d0fcd73706a", "rc.2 Windows frame-forwarding 摘要匹配");
  const rc2rt = windowsRuntimes.get("0.4.0-rc.2");
  ok(Boolean(rc2rt), "Windows rc.2 运行时已登记");
  eq(rc2rt?.installer, "59ef176c0375c5527088efef75194fc6426e96b679c2b5e5ed1639406bdd9065", "Windows rc.2 主安装包摘要匹配");
  eq(rc2rt?.tree, "fbaa15926b3b1ed83a4e26336017d8d11e62557dc3631bd65728733ebd70457b", "Windows rc.2 运行时树摘要匹配");
}

section("[2] 归档验证：已收录走固定清单，未收录的异常 unpacked 必须拒绝");
function writeAsar(file, header) {
  const json = Buffer.from(JSON.stringify(header));
  const pre = Buffer.alloc(16);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(json.length + 8, 4);
  pre.writeUInt32LE(0, 8);
  pre.writeUInt32LE(json.length, 12);
  fs.writeFileSync(file, Buffer.concat([pre, json]));
}
{
  const box = tmp("plus-1823-asar-");
  const oldPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const oldArch = Object.getOwnPropertyDescriptor(process, "arch");
  try {
    Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
    Object.defineProperty(process, "arch", { value: "arm64", configurable: true });
    const asar = path.join(box, "app.asar");
    const header = { files: { "hello.txt": { size: 0, offset: "0" } } };
    writeAsar(asar, header);
    const headerSha = sha256(Buffer.from(JSON.stringify(header)));
    signedSidecars.set(headerSha, new Map());
    try {
      const verify = await extract.prepareArchiveVerification(asar);
      eq(typeof verify, "function", "已收录归档头返回校验器");
      const stage = path.join(box, "stage");
      fs.mkdirSync(stage);
      fs.writeFileSync(path.join(stage, "hello.txt"), "");
      let verified = true;
      try { verify(stage); } catch { verified = false; }
      eq(verified, true, "已收录归档的暂存目录通过完整清单校验");
    } finally { signedSidecars.delete(headerSha); }
    const plainAsar = path.join(box, "plain", "app.asar");
    fs.mkdirSync(path.dirname(plainAsar), { recursive: true });
    writeAsar(plainAsar, { files: { "hello.txt": { size: 0, offset: "0" } } });
    const plainVerify = await extract.prepareArchiveVerification(plainAsar);
    eq(typeof plainVerify, "function", "未收录但无异常 unpacked 的归档沿用原有校验路径");
    const badAsar = path.join(box, "bad", "app.asar");
    fs.mkdirSync(path.dirname(badAsar), { recursive: true });
    const nodeEntry = { size: 10, unpacked: true, integrity: { algorithm: "SHA256", hash: "0".repeat(64) } };
    const badHeader = { files: { lib: { files: { native: { files: { "darwin-arm64": { files: { "frame-forwarding.node": nodeEntry } } } } } } } };
    writeAsar(badAsar, badHeader);
    const unpackedFile = badAsar + ".unpacked/lib/native/darwin-arm64/frame-forwarding.node";
    fs.mkdirSync(path.dirname(unpackedFile), { recursive: true });
    fs.writeFileSync(unpackedFile, "x");
    let rejected = "";
    try { await extract.prepareArchiveVerification(badAsar); } catch (error) { rejected = String(error?.message || error); }
    ok(rejected.includes("无法核实新版宿主签名或文件归属"), "未收录且 unpacked 异常时拒绝并说明无法核实归属", rejected);
  } finally {
    Object.defineProperty(process, "platform", oldPlatform);
    Object.defineProperty(process, "arch", oldArch);
    rm(box);
  }
}

section("[3] 上下文管理：显式开关与旧 extraPatches 清单保持一致");
{
  const home = tmp("plus-1823-tuning-");
  try {
    let value = tuning.writeTuning({ extraPatches: [18, 19] }, home);
    eq(value.contextManagement, true, "旧清单含 #18/#19 时迁移为开启");
    eq(value.extraPatches.join(","), "18,19", "旧清单保留 #18/#19");
    value = tuning.writeTuning({ boost: false }, home);
    eq(value.contextManagement, true, "无关设置写入不清除上下文管理开关");
    eq(value.extraPatches.join(","), "18,19", "无关设置写入不清除旧清单");
    value = tuning.writeTuning({ contextManagement: false, extraPatches: [3, 18, 19] }, home);
    eq(value.contextManagement, false, "显式关闭上下文管理");
    eq(value.extraPatches.join(","), "3", "显式关闭时移除清单中的 #18/#19 并保留其它补丁");
    value = tuning.writeTuning({ extraPatches: [18, 19] }, home);
    eq(value.contextManagement, true, "旧式 CLI 重新启用 #18/#19 时同步打开开关");
    value = tuning.writeTuning({ extraPatches: [] }, home);
    eq(value.contextManagement, false, "清空清单中的 #18/#19 时同步关闭开关");
    tuning.writeTuning({ extraPatches: [18, 19] }, home);
    const cli = (args) => spawnSync(process.execPath, [path.join(PKG, "bin", "community.js"), ...args], {
      encoding: "utf8", timeout: 15000, env: { ...process.env, DSH_HOME: home },
    });
    const disabled = cli(["patches", "disable", "18,19"]);
    let disabledJson = null; try { disabledJson = JSON.parse(disabled.stdout); } catch {}
    eq(disabled.status, 0, "CLI patches disable 18,19 正常退出");
    eq(disabledJson?.extraPatches?.length, 0, "CLI 关闭后清单中不再保留 #18/#19");
    eq(tuning.readTuning(home).contextManagement, false, "CLI 关闭后 contextManagement 为 false");
    const enabled = cli(["patches", "enable", "18,19"]);
    let enabledJson = null; try { enabledJson = JSON.parse(enabled.stdout); } catch {}
    eq(enabled.status, 0, "CLI patches enable 18,19 正常退出");
    eq(enabledJson?.extraPatches?.join(","), "18,19", "CLI 开启后清单包含 #18/#19");
    eq(tuning.readTuning(home).contextManagement, true, "CLI 开启后 contextManagement 为 true");
  } finally { rm(home); }
}

section("[4] 注入设置：Plus 包名可定位、editRow 兼容与 revision 冲突拒绝");
{
  const entry = { options: { name: "dsh-purge-plus" }, disabled: false };
  let current = { enabled: true, layers: { main: true, boost: true, protocol: true }, excludeSessions: [], excludeProviders: [], excludeModels: [] };
  let edits = 0;
  const editor = {
    entries: () => [entry],
    editRow: async (target, fn) => { eq(target, entry, "editRow 收到当前插件 entry"); edits += 1; current = fn(current); },
  };
  const ctx = { get: (name) => name === "configEditor" ? editor : undefined, fiber: { entry } };
  const initial = inject.describeInjectConfig(current);
  ok(/^[0-9a-f]{64}$/.test(initial.revision), "describeInjectConfig 返回 64 位 revision");
  const saved = await inject.writeInjectConfig(ctx, { enabled: false, expectedRevision: initial.revision });
  eq(saved.ok, true, "匹配 revision 时通过 editRow 保存成功");
  eq(current.enabled, false, "保存结果写入当前配置");
  const nextRevision = saved.config.revision;
  ok(nextRevision !== initial.revision, "配置变化后 revision 随之变化");
  let conflict = null;
  try { await inject.writeInjectConfig(ctx, { enabled: true, expectedRevision: initial.revision }); } catch (error) { conflict = error; }
  eq(conflict?.code, "PURGE_SETTINGS_CONFLICT", "陈旧 revision 触发 PURGE_SETTINGS_CONFLICT");
  eq(current.enabled, false, "冲突时当前配置保持不变");
  const editsBefore = edits;
  await inject.writeInjectConfig(ctx, { excludeModels: ["gpt-6"], expectedRevision: nextRevision });
  eq(edits, editsBefore + 1, "新 revision 可再次保存");
  eq(JSON.stringify(current.excludeModels), JSON.stringify(["gpt-6"]), "新保存的模型排除项已写入");
}

section("[5] 构建后 client.js：分类计数冲突、英文诊断与 Plus 版本重写");
{
  const client = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  const start = findIndex(client, "var validCount =");
  const endMarker = "\n}\n\n// src/vendor/drill.js";
  const end = findIndex(client, endMarker, start);
  let categoryCounts = null;
  if (start >= 0 && end > start) {
    const fn = vm.runInNewContext(client.slice(start, end + 2) + "\ncategoryCounts;", {
      translate(key, params) {
        return key === "drill.counts.stored" ? `库 ${params?.n ?? ""}` : key;
      },
    });
    if (typeof fn === "function") categoryCounts = fn;
  }
  eq(typeof categoryCounts, "function", "client.js 包含可执行的 categoryCounts 逻辑");
  if (typeof categoryCounts === "function") {
    const normal = categoryCounts({ total: 5, byCategory: [{ code: "web", n: 2 }, { code: "pwn", n: 3 }] });
    eq(normal.conflict, false, "分类计数一致时不报冲突");
    eq(normal.localCount({ code: "web" }), 2, "正常分类返回本机计数");
    eq(normal.catShown({ code: "web", n: 4 }), "6", "正常分类显示库记录与本机计数之和");
    const over = categoryCounts({ total: 2, byCategory: [{ code: "web", n: 3 }] });
    eq(over.conflict, true, "分类数超过总数时 conflict 为真");
    eq(over.localCount({ code: "web" }), null, "冲突分类不推算本机计数");
    eq(over.catShown({ code: "web", n: 3 }), "库 3", "冲突分类只显示已知库记录数");
    const dup = categoryCounts({ total: 5, byCategory: [{ code: "web", n: 2 }, { code: "web", n: 1 }] });
    eq(dup.conflict, true, "duplicate category counts mark conflict");
    const empty = categoryCounts({ total: 0, byCategory: [] });
    eq(empty.localCount({ code: "missing" }), 0, "总数为 0 时缺失分类按 0 计");
  }
  ok(contains(client, "DSH {version} has not been tested."), "client.js 包含未验证宿主的英文诊断文案");
  ok(contains(client, "diagnosticText(compat.message)"), "兼容提示通过 diagnosticText 翻译");
  ok(contains(client, repoVersion) && !contains(client, "1.8.28"), `client.js 版本号已从 1.8.28 重写为 ${repoVersion}`);
}

section("[6] Windows 未收录归档的签名安装器入口与 rc.5 运行时修复资格");
{
  const repair = await import(path.join(PKG, "lib", "windows-runtime-repair.mjs"));
  const check = await import(path.join(PKG, "lib", "windows-runtime-check.mjs"));
  let badName = "";
  try { repair.signedInstallerDigests("/tmp/not-an-archive/app.asar", ["lib/native/win32-x64/../bad.node"]); } catch (error) { badName = String(error?.message || error); }
  ok(badName.length > 0, "signedInstallerDigests 拒绝非原生模块路径或无效版本");
  const box = tmp("plus-1823-win-verify-");
  try {
    const rc5 = check.inspectRuntime(box, "0.3.0-rc.5", box, "x64");
    eq(rc5?.code, "missing_primary", "rc.5 缺少运行时目录时报告 missing_primary");
    eq(rc5?.repairable, true, "rc.5 已登记官方安装包，允许按清单修复");
    const unknown = check.inspectRuntime(box, "0.3.0-rc.9", box, "x64");
    eq(unknown?.repairable, false, "未登记版本不授权运行时修复");
  } finally { rm(box); }
}

section("[7] rc.5 splitOwnerMatches 识别 #209 改写后的 #55/#87/#88 产物");
{
  const core = await import(path.join(PKG, "lib", "core.js"));
  const P = core.ALL_PATCHES;
  const byId = (id) => P.find((p) => p.id === id);
  const rule = (id, marker) => byId(id).replacements.find((r) => typeof r.pattern === "string" && r.pattern.includes(marker));
  const r55 = byId(55).replacements[0];
  const r87 = rule(87, '"system-prompt/assemble"');
  const r88 = byId(88).replacements.find((r) => r.pattern.includes("dshPurgeRepair(transformed.sections, false)"));
  const r209 = byId(209).replacements[0];
  const box = tmp("plus-1823-split-owner-");
  try {
    const aiBase = path.join(box, "node_modules", "@deepseek-ai");
    const home = path.join(box, "home");
    fs.mkdirSync(path.join(aiBase, "dsh-system-prompt", "lib"), { recursive: true });
    fs.mkdirSync(path.join(aiBase, "dsh-agent-loop", "lib"), { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(aiBase, "dsh-system-prompt", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-system-prompt", version: "0.4.0-rc.2" }));
    fs.writeFileSync(path.join(aiBase, "dsh-agent-loop", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-agent-loop", version: "0.4.0-rc.2" }));
    fs.writeFileSync(path.join(aiBase, "dsh-agent-loop", "lib", "index.js"), '// of assembly.systemUpdates(!firstAttempt)) this.session.append("system/message"\n');
    let text = [
      "// systemUpdates: (retry) => this.systemUpdates(session, renderedSections, retry)",
      "// rebuildSystemPrompt(previous, eligibleSections, complete)",
      "function prompt() {",
      r55.pattern,
      "}",
      "function assemble() {",
      r87.pattern,
      "}",
      "",
    ].join("\n");
    text = text.replace(r55.pattern, () => r55.replace);
    text = text.replace(r87.pattern, () => r87.replace);
    text = text.replace(r88.pattern, () => r88.replace);
    text = text.replace(r209.pattern, () => r209.replace);
    fs.writeFileSync(path.join(aiBase, "dsh-system-prompt", "lib", "index.js"), text);
    const report = await core.patchStatusDetail(aiBase, [55, 87, 88, 209].map(byId), { dshHome: home, surface: "desktop" });
    for (const id of [55, 87, 88, 209]) eq(report.status[id], "applied", `rc.5 已打 #209 时 #${id} 仍识别为 applied`);

    const old55 = byId(55).replacements.find((r) => r.pattern !== r55.pattern && r.pattern.includes("assembleSystemAdmission"));
    let legacy = [
      "// systemUpdates: (retry) => this.systemUpdates(session, renderedSections, retry)",
      "// rebuildSystemPrompt(previous, eligibleSections, complete)",
      "function prompt() {",
      old55.pattern,
      "}",
      "function assemble() {",
      r87.pattern,
      "}",
      "",
    ].join("\n");
    legacy = legacy.replace(r87.pattern, () => r87.replace);
    legacy = legacy.replace(r88.pattern, () => r88.replace);
    legacy = legacy.replace(r209.pattern, () => r209.replace);
    fs.writeFileSync(path.join(aiBase, "dsh-system-prompt", "lib", "index.js"), legacy);
    const legacyReport = await core.patchStatusDetail(aiBase, [55, 87, 88, 209].map(byId), { dshHome: home, surface: "desktop" });
    eq(legacyReport.status[55], "pending", "1.9.7 旧 #55 产物被识别为待原地升级");
    for (const id of [87, 88, 209]) eq(legacyReport.status[id], "applied", `旧 #55 共存时 #${id} 仍识别为 applied`);
  } finally { rm(box); }
}

section("[8] Community 1.8.28 实验预设默认关闭并保全独立安装");
{
  const optional = await import(path.join(PKG, "lib/liangshen-integration.js"));
  const home = fs.realpathSync(tmp("plus-1828-optional-"));
  let profile = path.join(home, "profiles", "fixture");
  fs.mkdirSync(profile, { recursive: true });
  profile = fs.realpathSync(profile);
  const manifestPath = path.join(profile, "package.json");
  const manifest = { dependencies: {}, dsh: { profile: { bundles: [] } } };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  let preflights = 0;
  const manager = { home, profile, profileName: "fixture", base: path.join(home, "purge"), aiBase: path.join(home, "node_modules", "@deepseek-ai"), locked: fn => fn(), preflight: () => { preflights++; throw Error("must not install"); } };
  try {
    const before = optional.liangshenIntegrationStatus(manager);
    eq(before.pinnedVersion, "0.4.35", "实验预设固定为审阅的 0.4.35");
    eq(before.state, "disabled", "新 profile 默认关闭实验集成");
    eq(before.installed, false, "读取状态不会隐式安装依赖");
    eq(before.loaded, false, "没有运行态预设时不伪报已加载");
    eq(before.restartRequired, false, "未安装且未加载不要求重启");
    const installDir = path.join(profile, "node_modules", optional.LIANGSHEN_PACKAGE);
    fs.mkdirSync(installDir, { recursive: true });
    fs.writeFileSync(path.join(installDir, "package.json"), JSON.stringify({ name: optional.LIANGSHEN_PACKAGE, version: "0.4.35" }));
    manifest.dependencies[optional.LIANGSHEN_PACKAGE] = "0.4.35";
    manifest.dsh.profile.bundles.push(optional.LIANGSHEN_PACKAGE);
    const existing = JSON.stringify(manifest);
    fs.writeFileSync(manifestPath, existing);
    const unmanaged = optional.liangshenIntegrationStatus(manager);
    eq(unmanaged.state, "unmanaged", "独立安装不冒充本集成管理的依赖");
    ok(unmanaged.blocked.length > 0, "来源不可确认时明确阻止自动停用");
    let rejected = false;
    try { await optional.setLiangshenEnabled(false, manager); } catch { rejected = true; }
    eq(rejected, true, "拒绝删除来源不可确认的安装");
    eq(preflights, 0, "拒绝分支不启动安装运行时");
    eq(fs.readFileSync(manifestPath, "utf8"), existing, "独立安装的 profile 配置保持逐字不变");
  } finally { rm(home); }
}

section("[9] hostFs：app.asar 文件本身与归档内路径的判定");
{
  const box = tmp("plus-asar-shadow-");
  try {
    const resources = path.join(box, "Resources");
    fs.mkdirSync(path.join(resources, "app"), { recursive: true });
    fs.writeFileSync(path.join(resources, "app", "package.json"), "{}");
    fs.writeFileSync(path.join(resources, "app.asar"), "fake");
    eq(extract.asarShadowsPath(path.join(resources, "app.asar")), true, "app.asar 文件本身不被判作 asar 遮蔽（走 diskFs 读原始字节）");
    eq(extract.asarShadowsPath(path.join(resources, "app.asar", "dsh", "index.js")), false, "app.asar 内路径仍走 Electron asar 虚拟层");
  } finally { rm(box); }
}

section("[10] Safe 2.0.2 行为补口：提示词与 attackfiles 分派");
{
  const storeSrc = fs.readFileSync(path.join(PKG, "lib", "redteam", "store-core.js"), "utf8");
  const presetSrc = fs.readFileSync(path.join(PKG, "presets", "redteam", "agent.cordis.yml"), "utf8");
  const clientSrc = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  ok(storeSrc.includes("redteamReport: { status: progress|waiting|ready|blocked|failed|dropped"), "COMMON_HANDOFF 有 redteamReport 机读状态");
  ok(storeSrc.includes("最后一行固定写机读状态"), "COMMON_HANDOFF 教了最后一行写机读状态");
  ok(storeSrc.includes("卡住就先让出名额"), "waiting/blocked 让出名额段已进入");
  ok(presetSrc.includes("## 目标与范围") && presetSrc.includes("## 作战优先级（高于阶段顺序）") && presetSrc.includes("## 资产准入（防止打偏靶标）") && presetSrc.includes("## 本地能力不够时"), "Safe 预设五段已进入");
  ok(storeSrc.includes("campaign-planning") && storeSrc.includes("specialist-paths"), "DEFAULT_PROMPTS.plan 有 planning/specialist 段");
  ok(/st\.tab === "attackfiles"\)\s*\n\s*body = h2\(ArtifactsTab/.test(clientSrc), "attackfiles 别名分派到 ArtifactsTab");
  ok(!/st\.tab === "attackfiles"\)\s*\n\s*body = h2\(FindingsTab/.test(clientSrc), "attackfiles 不再错误渲染 FindingsTab");
}

section("[11] Community 1.9.3 安装事务新面");
{
  ok(pkg.peerDependenciesMeta?.["@deepseek-ai/cordis"]?.optional === true, "1.9.3：@deepseek-ai/cordis 为可选 peer");
  const cm = await import(path.join(PKG, "lib", "community.js"));
  ok(typeof cm.profilePluginCli === "function", "1.9.3：profilePluginCli 导出在位");
  const cs = fs.readFileSync(path.join(PKG, "lib", "community.js"), "utf8");
  ok(cs.includes("async changeProfile(") && cs.includes("migrateProfileStore(") && cs.includes("checkReinstalledTree()"), "1.9.3：changeProfile / store migration / 重装树校验接线在位");
  const rs = fs.readFileSync(path.join(PKG, "lib", "rollback-transaction.js"), "utf8");
  ok(rs.includes("checkUnchanged({frozen = false} = {})") && rs.includes("checkPlugins(exclude)"), "1.9.3：回滚 checkpoint 的 frozen 与插件树校验在位");
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
