#!/usr/bin/env node
// Community 1.8.13–1.8.16 功能覆盖回归：按真实行为验证 rc.4、后续版本探测、环境自检、账本与设置修复。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const throws = (fn, re, label) => {
  let error = null;
  try { fn(); } catch (e) { error = e; }
  ok(Boolean(error) && re.test(String(error.message || error)), label, error ? error.message : "did not throw");
};
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const { compatibility, ALL_PATCHES, targetFiles, patchStatusDetail, backupAll } = await import(path.join(PKG, "lib/community.js")).then(async (c) => ({ ...c, ...(await import(path.join(PKG, "lib/core.js"))) }));
const { signedSidecars } = await import(path.join(PKG, "lib/signed-sidecars.mjs"));
const { windowsRuntimes } = await import(path.join(PKG, "lib/windows-runtime-releases.mjs"));
const { environmentRequest, runCommand } = await import(path.join(PKG, "lib/environment.mjs"));
const { configPathOf } = await import(path.join(PKG, "lib/redteam/platform-config.js"));
const updatePolicy = await import(path.join(PKG, "lib/update-policy.js"));
const { RedteamStore } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { EvidenceLedger } = await import(path.join(PKG, "lib/redteam/evidence-ledger.mjs"));
const { readDesktopHandoff } = await import(path.join(PKG, "lib/desktop-handoff.js"));
const { fixesForIssue } = await import(path.join(PKG, "lib/redteam/skill-fixes.js"));

section("[1] 基座与兼容声明");
eq(pkg.plus?.base?.version, "1.9.18", "plus.base 指向 Community 1.9.18");
eq(pkg.dsh?.compatibility?.dshReleases?.["0.3.0-rc.4"], "compatible", "dshReleases 登记 rc.4 兼容");
eq(pkg.dsh?.compatibility?.dshReleases?.["0.3.0-rc.5"], "compatible", "dshReleases 登记 rc.5 兼容");
eq(pkg.dsh?.compatibility?.dshReleases?.["0.4.0-rc.2"], "compatible", "dshReleases 登记 rc.2 兼容");
eq(pkg.dsh?.compatibility?.dsh, ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2", "Plus 的 DSH 范围包含 rc.2");
eq(pkg.engines?.dsh, ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2", "engines.dsh 与兼容声明一致");
eq(pkg.plus?.dshCompat?.host, "0.4.0-rc.2", "plus.dshCompat 记录本包 rc.2 已验证宿主");
eq(pkg.plus?.dshCompat?.claim, "verified", "plus.dshCompat 标记已验证状态");
{
  const clientInject = pkg.dsh?.client?.inject || [];
  ok(clientInject.includes("@deepseek-ai/dsh-client-ui-react"), "client.inject 含 0.4 的 ui-react provider");
  ok(!clientInject.includes("@deepseek-ai/dsh-client-runtime"), "client.inject 不再含旧 runtime 名");
}
ok(fs.existsSync(path.join(PKG, "lib/environment.mjs")), "环境自检模块随包");
ok(!fs.existsSync(path.join(PKG, "scripts/redteam-setup.sh")), "上游已移除的可选旧安装脚本未随包");
ok(fs.existsSync(path.join(PKG, "scripts/export-engagement-report.mjs")), "导出报告脚本仍随包");

section("[2] rc.2–rc.5 资格判定");
{
  const base = tmp("plus-1813-compat-");
  try {
    fs.mkdirSync(path.join(base, "dsh-agent-instructions", "lib"), { recursive: true });
    for (const version of ["0.3.0-rc.2", "0.3.0-rc.3", "0.3.0-rc.4", "0.3.0-rc.5"]) {
      for (const name of ["dsh-agent-loop", "dsh-system-prompt", "dsh"]) {
        fs.mkdirSync(path.join(base, name), { recursive: true });
        fs.writeFileSync(path.join(base, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version }));
        if (name === "dsh-system-prompt") ok(compatibility(base).qualified === false, version + "：缺件或混装版本时未放行");
      }
      const c = compatibility(base);
      eq(c.host_version, version, version + "：识别宿主版本");
      ok(c.qualified === true, version + "：资格判定符合已验证范围", c);
    }
    for (const name of ["dsh-agent-loop", "dsh-system-prompt", "dsh"]) {
      fs.mkdirSync(path.join(base, name), { recursive: true });
      fs.writeFileSync(path.join(base, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version: "0.4.0-rc.1" }));
    }
    const c4 = compatibility(base);
    eq(c4.host_version, "0.4.0-rc.1", "0.4.0-rc.1：识别宿主版本");
    ok(c4.qualified === true, "0.4.0-rc.1：实机验证后 qualified", c4);
    ok(String(c4.message).includes("逐条补丁锚点已回归验证"), "0.4.0-rc.1：提示为逐条回归验证", c4.message);
    eq(c4.compatibility_claim, "verified", "正式包的包级 claim 为 verified");
    for (const name of ["dsh-agent-loop", "dsh-system-prompt", "dsh"]) {
      fs.writeFileSync(path.join(base, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version: "0.4.0-rc.2" }));
    }
    const c2 = compatibility(base);
    eq(c2.host_version, "0.4.0-rc.2", "0.4.0-rc.2：识别宿主版本");
    ok(c2.qualified === true, "0.4.0-rc.2：实机验证后 qualified", c2);
    ok(String(c2.message).includes("逐条补丁锚点已回归验证"), "0.4.0-rc.2：提示为逐条回归验证", c2.message);
    eq(c2.compatibility_claim, "verified", "0.4.0-rc.2：兼容声明为 verified");
  } finally { rm(base); }
}

section("[3] rc.4 路由到拆分模块，rc.5 / 0.3.1 未知实现停止写入");
{
  const home = tmp("plus-1813-route-");
  try {
    const base = path.join(home, "node_modules", "@deepseek-ai");
    const entry = (name) => path.join(base, name, "lib", "index.js");
    const names = ["dsh-agent-loop", "dsh-system-prompt", "dsh-session", "dsh-session-store"];
    for (const name of names) { fs.mkdirSync(path.dirname(entry(name)), { recursive: true }); fs.writeFileSync(entry(name), "// sample"); }
    const patch55 = ALL_PATCHES.find((p) => p.id === 55);
    for (const version of ["0.3.0-rc.4", "0.3.0-rc.5", "0.3.1"]) {
      for (const name of names) fs.writeFileSync(path.join(base, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version }));
      const files = targetFiles(base, home);
      const promptDir = path.basename(path.dirname(path.dirname(files["prompt-update"][0])));
      const sessionDir = path.basename(path.dirname(path.dirname(files["derived-session"][0])));
      if (version === "0.3.0-rc.4") {
        eq(promptDir, "dsh-system-prompt", "rc.4：prompt-update 路由到 dsh-system-prompt");
        eq(sessionDir, "dsh-session-store", "rc.4：derived-session 路由到 dsh-session-store");
      } else {
        eq(promptDir, "dsh-agent-loop", version + "：未知实现不重定向到拆分模块（prompt）");
        eq(sessionDir, "dsh-session", version + "：未知实现不重定向到拆分模块（session）");
      }
      const status = await patchStatusDetail(base, [patch55], { dshHome: home, surface: "desktop" });
      if (version === "0.3.0-rc.4") {
        eq(status.files[55][0].path, entry("dsh-system-prompt"), "rc.4：补丁状态检查指向 dsh-system-prompt");
      } else {
        eq(status.status[55], "unmatched", version + "：未知布局返回 unmatched");
        ok(String(status.files[55][0].error || "").includes("无法确认会话入口布局"), version + "：明确报告无法确认布局", status.files[55][0]);
      }
    }
    for (const name of names) fs.writeFileSync(path.join(base, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version: "0.3.0-rc.4" }));
    fs.writeFileSync(path.join(base, "dsh-system-prompt", "package.json"), JSON.stringify({ name: "@deepseek-ai/unrelated", version: "0.3.0-rc.4" }));
    const badName = await patchStatusDetail(base, [patch55], { dshHome: home, surface: "desktop" });
    eq(badName.status[55], "unmatched", "rc.4：包名不匹配时拒绝按拆分布局写入");
    ok(String(badName.files[55][0].error || "").includes("会话模块不匹配"), "rc.4：包名不匹配报告具体原因", badName.files[55][0]);
    ok(String(badName.files[55][0].path || "").endsWith("dsh-system-prompt/package.json"), "rc.4：包名不匹配定位到清单文件", badName.files[55][0]);
  } finally { rm(home); }
}

section("[4] rc.4 签名 sidecar 与 Windows 运行时登记");
{
  const expected = [
    ["83aa079f1297dc910f9297f5a9912855f0561683f05866c81204e53402d01e90", { "lib/native/darwin-arm64/frame-forwarding.node": "f12e45c7eba49ae0ce45a54bd168702026f8a914dcd333510f098d5cf642bf96", "lib/native/darwin-arm64/shared-texture-hop.node": "1c603d313415299fe6a02ff5d71ff69ef2f0772a1603cf2a3348f77e35dbe2f0", "lib/native/darwin-arm64/shared-texture-ingress.node": "3bcf7ebbdd9b750cc7409b4f58a396c84ea92b81356104815e44c62ce6816f12" }],
    ["4e02333787d29b69c8c53cf631bb1ef79ec77ca86945971d1c97ab491c532ac7", { "lib/native/darwin-arm64/frame-forwarding.node": "96ff1b7d0d6f81fdb59262997aaff18816b30978303a9a8cc11153725bdd1c9b", "lib/native/darwin-arm64/shared-texture-hop.node": "8d8734753c2c43189127fe4f97fbf8ee1cc3845d0bab22c768fca14c5d84c6a2", "lib/native/darwin-arm64/shared-texture-ingress.node": "89fb13a0895d6e8f7cd314653840ee5ea5d014b708203ca0fabc1835af352265" }],
    ["500035c8506ae07a8ab07832f8a200f9726707cd41928e821332f510cd3b838f", { "lib/native/win32-x64/frame-forwarding.node": "e5857b7e44c73e45e554b45c0beb0e0e2d5afa437a93f01fd83e62dc7ca49979", "lib/native/win32-x64/shared-texture-hop.node": "ac8c2703051fa22edd507ced01ec21e0fc5480813524a29325a121388ff43e36", "lib/native/win32-x64/shared-texture-ingress.node": "4235c59ff07bf9e1f30767ce1e48b074f3fea68d23e49d6156cd0d2a17f9cfca" }],
    ["20bc10cdeec9b4d3de47dd25b38fe35ad9abd1120d46bb417fb61100ee96a8d7", { "lib/native/win32-x64/frame-forwarding.node": "fc14d064168ed4b111ece5ae2f5bb04373c5984b94279a1484f0496205a6c07b", "lib/native/win32-x64/shared-texture-hop.node": "b1849401183354492a521f149c23b7415b3e47fd69897d4679bd9bf784ae3019", "lib/native/win32-x64/shared-texture-ingress.node": "c53c1eadc8eef56a314239e696c4bd8bc75c09d281602ff64432eef44067c96b" }],
  ];
  for (const [key, files] of expected) {
    const actual = signedSidecars.get(key);
    ok(actual instanceof Map && actual.size === 3, "rc.4 签名归档 " + key.slice(0, 8) + " 登记 3 个原生模块");
    eq(JSON.stringify([...(actual || new Map()).entries()].sort()), JSON.stringify(Object.entries(files).sort()), "rc.4 签名摘要精确匹配 " + key.slice(0, 8));
  }
  const rt = windowsRuntimes.get("0.3.0-rc.4");
  ok(Boolean(rt), "Windows rc.4 运行时已登记");
  eq(rt?.metadata, "3613f7eeeab24a25ebc4849639e5227a625d7b911cbc17d73405ebdec51e1d84", "Windows rc.4 runtime.json 摘要匹配");
  eq(rt?.tree, "abbf4f8fc2fe108924992e6784da11c402e1b04240798f42d371b3701ba75a07", "Windows rc.4 运行时树摘要匹配");
  eq(rt?.size, 312770288, "Windows rc.4 主安装包大小匹配");
  eq(rt?.offset, 889411, "Windows rc.4 主安装包偏移匹配");
  eq(rt?.length, 311555659, "Windows rc.4 主安装包载荷长度匹配");
  eq(rt?.installer, "3fecf421897df50603e2a559ca900212b5274d629ab2621dba8c64478a5d2e0f", "Windows rc.4 主安装包摘要匹配");
  eq(rt?.alternateInstallers?.[0]?.installer, "71941dd603e11efc927ddab04c3fd0221c76df6cd823f207bd99bbfd7b7f1ab4", "Windows rc.4 备用安装包摘要匹配");
}

section("[5] 环境只读自检与普通依赖安装边界");
{
  const root = tmp("plus-1813-env-");
  const cfg = configPathOf(root);
  const calls = [];
  const run = async (...args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; };
  try {
    const report = environmentRequest(root, { op: "ordinaryCheck" }, run);
    ok(report.ok === true, "ordinaryCheck 返回 ok");
    eq(report.platform, process.platform, "ordinaryCheck 报告当前平台");
    eq(report.items.map((x) => x.id).join(","), process.platform === "win32" ? "git,python3,curl,tar" : "git,python3,curl,tar,unzip", "基础依赖清单固定且完整");
    for (const label of ["Node.js", "SQLite", "YAML", "环境配置", "随包技能"]) ok(report.checks.some((x) => x.label === label), "ordinaryCheck 包含检查项：" + label);
    eq(calls.length, 0, "只读自检不启动任何包管理器");
    ok(!fs.existsSync(cfg), "只读自检不创建配置文件");
    const invalid = [
      { op: "ordinaryInstall", confirmed: true, ids: ["not-a-real-tool"] },
      { op: "ordinaryInstall", confirmed: true, ids: ["git"], package: "evil" },
      { op: "ordinaryInstall", confirmed: false, ids: ["git"] },
      { op: "ordinaryInstall", confirmed: true, ids: ["git", "git"] },
      { op: "ordinaryInstall", confirmed: true, ids: [] },
    ];
    for (const req of invalid) throws(() => environmentRequest(root, req, run), /安装项未确认、已存在或环境已变化/, "拒绝非法安装请求 " + JSON.stringify(req));
    eq(calls.length, 0, "被拒绝的安装请求不调用 run");
    fs.writeFileSync(cfg, "{bad");
    const blocked = environmentRequest(root, { op: "ordinaryCheck" }, run);
    ok(blocked.ok === true && blocked.checks.find((x) => x.label === "环境配置")?.issue === true, "损坏的环境配置在自检中如实标错");
    ok(String(blocked.blocked || "").includes("无法核实已配置的目录"), "配置不可核实会暂停安装", blocked.blocked);
    eq(fs.readFileSync(cfg, "utf8"), "{bad", "自检不覆盖损坏的配置文件");
    throws(() => environmentRequest(root, { op: "ordinaryInstall", confirmed: true, ids: ["git"] }, run), /安装项未确认、已存在或环境已变化/, "配置损坏时拒绝安装");
    const okRun = await runCommand(process.execPath, ["-e", "process.stdout.write('runner-ok')"], { timeoutMs: 5000 });
    eq(okRun.code, 0, "runCommand 成功命令返回 0");
    eq(okRun.stdout, "runner-ok", "runCommand 捕获 stdout");
    const missing = await runCommand("/definitely/missing/command", [], { timeoutMs: 5000 });
    ok(missing.code !== 0 && typeof missing.stderr === "string" && missing.stderr.length > 0, "runCommand 缺失命令返回非零与 stderr，不抛错", missing);
    const defaultCheck = environmentRequest(root, { op: "ordinaryCheck" });
    ok(defaultCheck.ok === true && Array.isArray(defaultCheck.checks) && Array.isArray(defaultCheck.items), "environmentRequest 省略 run 时使用默认运行器", defaultCheck);
    eq(environmentRequest.length, 2, "environmentRequest 声明默认 run 参数");
    const ignored = await runCommand(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setTimeout(() => process.exit(0), 4000)"], { timeoutMs: 1000 });
    ok(ignored.timedOut === true && ignored.code === -1, "runCommand 超时忽略 SIGTERM 仍返回 timedOut 与非零", ignored);
    const marker = path.join(root, "grandchild-alive");
    const grandchild = `setTimeout(() => { require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'alive'); process.exit(0); }, 1500)`;
    const parent = `const { spawn } = require('node:child_process'); spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); process.on('SIGTERM', () => {}); setTimeout(() => process.exit(0), 4000);`;
    const treeRun = await runCommand(process.execPath, ["-e", parent], { timeoutMs: 1000 });
    ok(treeRun.timedOut === true && treeRun.code === -1, "runCommand 超时终止父进程", treeRun);
    await new Promise((resolve) => setTimeout(resolve, 1800));
    ok(!fs.existsSync(marker), "runCommand 超时后孙进程不再写标记");
    const outOver = await runCommand(process.execPath, ["-e", "process.stdout.write('x'.repeat(1048577))"], { timeoutMs: 5000 });
    ok(outOver.oversize === "stdout" && outOver.code === -1, "runCommand stdout 超 1 MiB 标记 stdout", outOver);
    const errOver = await runCommand(process.execPath, ["-e", "process.stderr.write('x'.repeat(1048577))"], { timeoutMs: 5000 });
    ok(errOver.oversize === "stderr" && errOver.code === -1, "runCommand stderr 超 1 MiB 标记 stderr", errOver);
    const splitEuro = await runCommand(process.execPath, ["-e", "const b=Buffer.from('€'.repeat(1000)); process.stdout.write(b.subarray(0,1)); setTimeout(()=>process.stdout.write(b.subarray(1)),10)"], { timeoutMs: 5000 });
    eq(splitEuro.code, 0, "runCommand 跨 chunk 多字节输出成功");
    eq(splitEuro.stdout, "€".repeat(1000), "runCommand 跨 chunk 多字节输出保真");
    const euroOver = await runCommand(process.execPath, ["-e", "process.stdout.write('€'.repeat(400000))"], { timeoutMs: 5000 });
    ok(euroOver.oversize === "stdout" && euroOver.code === -1, "runCommand 多字节 stdout 按字节触发超限", euroOver);
    const euroErrOver = await runCommand(process.execPath, ["-e", "process.stderr.write('€'.repeat(400000))"], { timeoutMs: 5000 });
    ok(euroErrOver.oversize === "stderr" && euroErrOver.code === -1, "runCommand 多字节 stderr 按字节触发超限", euroErrOver);
  } finally { rm(root); }
}

section("[6] 更新设置空白处理");
{
  const home = tmp("plus-1813-update-");
  try {
    const token = "fixture_token_1234567890";
    const saved = updatePolicy.savePreferences(home, { proxyUrl: "  http://127.0.0.1:7890  ", githubToken: token });
    eq(saved.proxyUrl, "http://127.0.0.1:7890", "保存代理地址时去除首尾空白");
    eq(updatePolicy.preferences(home).proxyUrl, "http://127.0.0.1:7890", "重新读取代理地址仍为修剪后的值");
    const visible = updatePolicy.publicPreferences(updatePolicy.preferences(home));
    eq(visible.proxyUrl, "http://127.0.0.1:7890", "公开偏好不回传带空白的代理地址");
    eq(visible.githubToken, "", "公开偏好不回显 GitHub 密钥");
    eq(visible.hasGithubToken, true, "公开偏好标记密钥已保存");
    updatePolicy.savePreferences(home, { proxyUrl: "  socks5://127.0.0.1:1080  ", githubToken: "   " });
    eq(updatePolicy.preferences(home).githubToken, token, "纯空白密钥视为保持原值");
    eq(updatePolicy.preferences(home).proxyUrl, "socks5://127.0.0.1:1080", "更新代理地址仍会修剪空白");
    updatePolicy.savePreferences(home, { clearGithubToken: true });
    eq(updatePolicy.preferences(home).githubToken, "", "显式 clearGithubToken 可以清除密钥");
  } finally { rm(home); }
}

section("[7] 证据账本哈希前清洗不可 JSON 值");
{
  const root = tmp("plus-1813-ledger-");
  const store = new RedteamStore(root);
  try {
    const eng = store.openEngagement("1.8.13 账本夹具");
    const ledger = new EvidenceLedger(store.db(eng.id));
    const rec = ledger.record({ operation: "probe", parameters: { ok: 1, missing: undefined, big: 12345678901234567890n, fn: () => 1, sym: Symbol("x") }, result: { n: 2n }, confidence: "observed", authority: "tool-output" });
    eq(rec.ok, true, "含 undefined/BigInt/函数/symbol 的记录可落库");
    const got = ledger.get(rec.ev_id);
    ok(got && got.ev_id === rec.ev_id, "落库记录可按 ev_id 读回且哈希自洽");
    eq(got?.parameters?.missing, null, "undefined 清洗为 null");
    eq(got?.parameters?.big, "12345678901234567890", "BigInt 清洗为字符串");
    eq(got?.parameters?.fn, "[function]", "函数清洗为占位符");
    eq(got?.parameters?.sym, "[symbol]", "symbol 清洗为占位符");
    eq(got?.result?.n, "2", "结果中的 BigInt 同样清洗");
    ok(Array.isArray(ledger.list()) && ledger.list().some((x) => x.ev_id === rec.ev_id), "账本列表读取不触发 integrity mismatch");
    const optional = { limitations: [undefined, () => 1, Symbol("l"), 9n], supporting_ev_ids: [undefined, 7n] };
    const rec2 = ledger.record({ operation: "probe2", parameters: {}, result: { ok: true }, confidence: "observed", authority: "tool-output", ...optional });
    eq(rec2.ok, true, "limitations/supporting_ev_ids 含不可 JSON 值也可落库");
    const got2 = ledger.get(rec2.ev_id);
    ok(got2 && got2.ev_id === rec2.ev_id, "可选数组清洗后仍可按 ev_id 读回");
    eq(got2?.limitations?.[0], null, "limitations 中 undefined 清洗为 null");
    eq(got2?.limitations?.[1], "[function]", "limitations 中函数清洗为占位符");
    eq(got2?.limitations?.[2], "[symbol]", "limitations 中 symbol 清洗为占位符");
    eq(got2?.limitations?.[3], "9", "limitations 中 BigInt 清洗为字符串");
    eq(got2?.supporting_ev_ids?.[0], null, "supporting_ev_ids 中 undefined 清洗为 null");
    eq(got2?.supporting_ev_ids?.[1], "7", "supporting_ev_ids 中 BigInt 清洗为字符串");
    const verified = ledger.verify({ operation: "probe2", parameters: {}, result: { ok: true }, confidence: "observed", authority: "tool-output", ...optional });
    eq(verified.matched, true, "verify() 对含不可 JSON 值的原始输入复算同一 ev_id");
  } finally { try { store.close?.(); } catch {} rm(root); }
}

section("[8] 不可读 Windows 换包记录与基座清单快照");
{
  const dir = tmp("plus-1813-handoff-");
  try {
    const asar = path.join(dir, "app.asar");
    fs.writeFileSync(asar, "x");
    fs.writeFileSync(asar + ".purge-handoff.json", "{bad");
    let result = null;
    try { result = readDesktopHandoff(asar, "win32"); } catch (e) { result = { threw: e.message }; }
    eq(result?.phase, "unreadable", "损坏的 Windows 换包记录降级为 unreadable");
    ok(typeof result?.detail === "string" && result.detail.length > 0 && !result.threw, "unreadable 记录附带原因且不抛异常", result);
  } finally { rm(dir); }
}
{
  const root = tmp("plus-1813-backup-");
  const ai = path.join(root, "host");
  const home = path.join(root, "home");
  try {
    fs.mkdirSync(path.join(ai, "dsh-agent-instructions", "lib"), { recursive: true });
    for (const name of ["dsh-agent-loop", "dsh-system-prompt", "dsh-base", "dsh-session", "dsh-session-store", "dsh-subagent"]) {
      fs.mkdirSync(path.join(ai, name, "lib"), { recursive: true });
      fs.writeFileSync(path.join(ai, name, "package.json"), JSON.stringify({ name: "@deepseek-ai/" + name, version: "0.3.0-rc.4" }));
      fs.writeFileSync(path.join(ai, name, "lib", "index.js"), "// sample\n");
    }
    fs.mkdirSync(home, { recursive: true });
    const files = targetFiles(ai, home);
    ok(!("base-package" in files), "base-package 不再作为活动补丁目标");
    const backup = await backupAll(ai, { dshHome: home });
    const baseBak = path.join(ai, "dsh-base", "package.json.dshpurge.bak");
    ok(backup.made.some((p) => p === baseBak), "backupAll 快照宿主基座清单 base-package");
    ok(fs.existsSync(baseBak), "基座清单备份文件真实落盘");
  } finally { rm(root); }
}

section("[9] 缺失旧 setup.sh 时的修复建议");
{
  const oldHome = process.env.HOME;
  const oldUserProfile = process.env.USERPROFILE;
  const oldDsh = process.env.DSH_HOME;
  const root = tmp("plus-1813-fixes-");
  try {
    const fakeHome = path.join(root, "home");
    const fakeDsh = path.join(root, "dsh");
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.mkdirSync(fakeDsh, { recursive: true });
    process.env.HOME = fakeHome;
    process.env.USERPROFILE = fakeHome;
    process.env.DSH_HOME = fakeDsh;
    const missing = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/fscan/fscan"] });
    ok(!missing.includes("setup.sh --yes"), "无本地脚本时不再建议执行 setup.sh --yes", missing);
    ok(missing.includes("环境适配"), "无本地脚本时修复建议改走环境适配页", missing);
    ok(!missing.includes("幂等：缺的下载") && !missing.includes("脚本会引导") && !missing.includes("脚本仍补不上"), "无脚本建议不含旧脚本的下载/校验承诺", missing);
    const gogo = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/gogo/gogo"] });
    ok(!gogo.includes("setup.sh --yes") && !gogo.includes("跑 `setup.sh") && gogo.includes("环境适配") && gogo.includes("gogo"), "gogo 缺失时给出完整的手动获取指引", gogo);
    const envFix = fixesForIssue({ kind: "env-missing", env: ["FOFA_KEY", "REDTEAM_VPS_HOST"] });
    ok(!envFix.includes("setup.sh") && !envFix.includes("脚本会") && envFix.includes("$DSH_HOME/redteam/config.json") && envFix.includes("$DSH_HOME/.env"), "缺环境变量时区分 config.json 与 .env", envFix);
    const placeholder = fixesForIssue({ kind: "placeholder", placeholder: "<VPS_IP>", skill: "vps-reverse-shell" });
    ok(!placeholder.includes("setup.sh") && placeholder.includes("$DSH_HOME/.env") && placeholder.includes("config.json") && placeholder.includes("$DSH_HOME/redteam/skills/vps-reverse-shell.md"), "占位符修复建议不依赖缺失脚本且指向 redteam/skills", placeholder);
    const pdFix = fixesForIssue({ kind: "path-missing", paths: ["~/.local/bin/pd-httpx"] });
    ok(pdFix.includes("包装/启动脚本") && !pdFix.includes("获取对应平台二进制"), "脚本类工具不被误导为下载平台二进制", pdFix);
    const templatesFix = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/nuclei-templates/"] });
    ok(templatesFix.includes("nuclei -update-templates") && templatesFix.includes("无需 `chmod +x`"), "模板库建议使用更新命令而不是 chmod", templatesFix);
    const oneforallFix = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/oneforall/OneForAll-0.4.5/"] });
    ok(oneforallFix.includes("OneForAll 源码") && oneforallFix.includes("`.venv`") && oneforallFix.includes("目录无需 `chmod +x`"), "源码类工具建议获取源码并建虚拟环境", oneforallFix);
    const guiFix = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/Behinder/"] });
    ok(guiFix.includes("客户端/jar/Loader") && guiFix.includes("无需 `chmod +x`"), "GUI 工具建议获取客户端文件而不是 chmod", guiFix);
    fs.mkdirSync(path.join(fakeDsh, "redteam"), { recursive: true });
    fs.writeFileSync(path.join(fakeDsh, "redteam", "setup.sh"), "#!/bin/sh\n");
    const present = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/fscan/fscan"] });
    ok(present.includes("bash $DSH_HOME/redteam/setup.sh --yes"), "已有本地脚本时保留原脚本建议", present);
    const otherDsh = path.join(root, "other-dsh");
    fs.mkdirSync(otherDsh);
    fs.mkdirSync(path.join(fakeHome, ".dsh", "redteam"), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, ".dsh", "redteam", "setup.sh"), "#!/bin/sh\n");
    process.env.DSH_HOME = otherDsh;
    const divergent = fixesForIssue({ kind: "path-missing", paths: ["$DSH_HOME/redteam/toolkit/fscan/fscan"] });
    ok(!divergent.includes("setup.sh --yes") && divergent.includes("环境适配"), "DSH_HOME 指向无脚本目录时不因 ~/.dsh 旧脚本误判可用", divergent);
    process.env.DSH_HOME = fakeDsh;
  } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldUserProfile;
    if (oldDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldDsh;
    rm(root);
  }
}

section("[10] 随包文档与实际存储路径一致");
{
  for (const name of ["chisel-tunnel.md", "frp-tunnel.md", "shell-handler.md"]) {
    const doc = fs.readFileSync(path.join(PKG, "skills/redteam", name), "utf8");
    ok(doc.includes("$DSH_HOME/redteam/config.json") && doc.includes("$DSH_HOME/.env") && !doc.includes("配置并写入 `$DSH_HOME/.env`"), name + " 区分环境页 config.json 与命令行 .env");
  }
  const setupDoc = fs.readFileSync(path.join(PKG, "skills/redteam/redteam-setup.md"), "utf8");
  ok(!setupDoc.includes("（脚本会代写）") && !setupDoc.includes("（脚本已 `chmod 600`）") && setupDoc.includes("有本地 `setup.sh`"), "首次使用技能不再无条件声称脚本会代写或改权限");
  ok(!fs.existsSync(path.join(PKG, "docs/INSTALLATION.md")), "上游 Community 安装指南不再随包分发");
  const registry = fs.readFileSync(path.join(PKG, "lib/install-registry.js"), "utf8");
  ok(registry.includes("README.md 的安装与排障章节") && !registry.includes("docs/INSTALLATION.md"), "安装失败指引指向 Plus README 而非已移除的上游指南");
  const instanceSrc = fs.readFileSync(path.join(PKG, "lib/instance.js"), "utf8");
  eq((instanceSrc.match(/Packaged Desktop puts runtime flags before its entry\./g) || []).length, 1, "instance.js 只保留一处打包 Desktop argv 处理");
}

section("[11] rc.4 PTC 包映射与 #60 中性化");
{
  const { applyReplacementsToText } = await import(path.join(PKG, "lib/core/verify.mjs"));
  const aiRoot = tmp("plus-1813-ptc-");
  const aiBase = path.join(aiRoot, "ai-base");
  const pkgDir = path.join(aiBase, "dsh-tool-registry-ptc", "lib");
  fs.mkdirSync(path.join(pkgDir, "types"), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "index.js"), "// fixture\n");
  fs.writeFileSync(path.join(pkgDir, "types", "ptc.js"), "// fixture\n");
  try {
    const targets = targetFiles(aiBase)["ptc-tool"] || [];
    eq(targets.some((p) => p.includes("dsh-tool-registry-ptc") && p.endsWith("lib/index.js")), true, "ptc-tool 映射到 rc.4 的 registry 包（index.js）");
    eq(targets.some((p) => p.includes("dsh-tool-registry-ptc") && p.endsWith("types/ptc.js")), true, "ptc-tool 映射到 rc.4 的 registry 类型文件");
    const patch = ALL_PATCHES.find((p) => p.id === 60);
    const fixture = patch.replacements.map((r) => r.pattern).join("\n");
    const out = applyReplacementsToText(fixture, patch, "lib/index.js");
    eq(patch.forbid.every((s) => !out.text.includes(s)), true, "#60 的审批措辞在 rc.4 文本上全部被替换");
  } finally {
    rm(aiRoot);
  }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
