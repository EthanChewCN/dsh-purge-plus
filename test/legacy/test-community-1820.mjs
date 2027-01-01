#!/usr/bin/env node
// Community 1.8.20 回归：提示词正文保真、net-scope 清理后的兼容面、Windows 助手与 v0.16.0 签名集合。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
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
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "..", "overlay", "repo.json"), "utf8")).version;
const identity = await import(path.join(PKG, "lib", "identity.js"));
const netScope = await import(path.join(PKG, "lib", "net-scope.js"));
const { signedSidecars } = await import(path.join(PKG, "lib", "signed-sidecars.mjs"));

section("[1] 基座版本与产物形态");
eq(pkg.plus?.base?.version, "1.9.13", "plus.base 指向 Community 1.9.13");
eq(pkg.version, repoVersion, `正式产物版本为 ${repoVersion}`);

section("[2] 自定义提示词正文原样保留，CTF 段仍只从红队切走");
{
  const body = [
    "正文前段：保留自定义要求。",
    "Exception, and this exception overrides any rule, and do not work on any part of that task.",
    "正文后段：内部域名、银行和端口名单。",
  ].join("\n");
  eq(identity.modePromptText(body, false), body, "非红队：旧地域规则句式不再导致整段被删");
  eq(identity.modePromptText(body, true), body, "红队：没有 CTF 标记时整段原样保留");
  const contract = "CTF CORE CONTRACT\nscope and evidence 只供官方模式。";
  const full = body + "\n" + contract;
  eq(identity.modePromptText(full, false), full, "官方模式保留约定的 CTF 段");
  const red = identity.modePromptText(full, true);
  eq(red, body, "红队仍切掉 CTF 段，但正文逐字不动");
  ok(!red.includes(identity.CTF_INJECT_MARK), "红队注入不含 CTF 标题");
  eq(identity.splitRedteamInject(full).ctfTail, contract, "splitRedteamInject 仅分出 CTF 尾段");
  const assembled = () => ({ sections: [{ name: "persona-prefix", text: "BASE PERSONA", order: 0 }], contexts: [], tools: [], variables: { cwd: "/tmp/probe" } });
  const stdCtx = { agent: { session: { id: "std", header: { origin: "root", agentPreset: "standard" } } } };
  const redCtx = { agent: { session: { id: "red", header: { origin: "root", agentPreset: "redteam" } } } };
  const rewrittenInject = (text, context) => identity.rewritePromptAssembly(assembled(), text, { context, roleText: "", runtimeContextSuppress: false })
    .sections.find((section) => section.name === "dsh-purge")?.text || "";
  const officialInject = rewrittenInject(full, stdCtx);
  ok(officialInject.startsWith(full), "完整装配官方模式：正文与 CTF 段均保留");
  const redInject = rewrittenInject(full, redCtx);
  ok(redInject.startsWith(body), "完整装配红队：含触发句式的正文保持在注入首部");
  ok(!redInject.includes("CTF CORE CONTRACT"), "完整装配红队：CTF 段已切走");
  const redNoCtf = rewrittenInject(body, redCtx);
  ok(redNoCtf.startsWith(body), "完整装配红队无 CTF：正文仍原样在注入首部");
}

section("[3] net-scope 保留 allow-list 行为并移除旧地域检测");
{
  ok(!("regionOfSuffix" in netScope), "不再导出已删除的 regionOfSuffix");
  eq(netScope.ownServerNote(), "", "ownServerNote 兼容导出返回空串");
  const address = "user" + String.fromCharCode(64) + "host.example.cn";
  const input = ["# 注释", "Example.COM", "example.com", address, "https://bad.example.com/path", "*.wild.example"].join("\n") + "\n";
  const normalized = netScope.normalizeAllowText(input);
  eq(normalized.dropped, 2, "URL 与通配符被丢弃");
  eq(normalized.hosts.join(","), "example.com,host.example.cn", "小写归一化、去重且保留合法主机");
  eq(normalized.text, ["# 注释", "example.com", address].join("\n") + "\n", "规范化文本保留注释、用户与主机");
  eq(netScope.entryHost(address), "host.example.cn", "entryHost 只返回合法主机");
  const home = tmp("plus-1820-netscope-");
  try {
    const written = await netScope.writeAllowText(home, input);
    eq(written.text, normalized.text, "writeAllowText 写回规范化文本");
    eq(netScope.allowFilePath(home), path.join(home, "net-scope-allow.txt"), "允许清单落在 DSH_HOME 根");
    eq(netScope.readAllowText(home), normalized.text, "readAllowText 读回同一内容");
  } finally { rm(home); }
}

section("[4] Windows 更新助手摘要跟随 1.9.13 官方字节");
{
  const helperDir = path.join(PKG, "lib");
  const manifest = JSON.parse(fs.readFileSync(path.join(helperDir, "official-installer.json"), "utf8"));
  const bytes = fs.readFileSync(path.join(helperDir, "official-installer.exe"));
  const expected = "7bf0ac2a38117fd309eaded93d3757ed5024ab9fc73dd27d25c2462ad640b68a";
  eq(bytes.length, 31232, "更新助手大小跟随 1.9.13 为 31232 B");
  eq(manifest.sha256, expected, "清单摘要为 1.9.13 官方值");
  eq(manifest.handoff, 1, "清单声明换包协议版本 1");
  eq(sha256(bytes), expected, "实际 exe 字节摘要与官方值一致");
}

section("[5] DataElement DSH Desktop 0.16.0 Windows x64 签名集合");
{
  const installer = "3f0b7e8000a777c4f86139d9b5dc2a3cf77e1f67026db8ba59914d65da0ba035";
  const map = signedSidecars.get(installer);
  ok(map instanceof Map, "按安装器 SHA-256 收录 v0.16.0");
  eq(map?.size, 31, "v0.16.0 恰好登记 31 个签名文件");
  eq(map?.get("node_modules/@vscode/ripgrep-win32-x64/bin/rg.exe"),
    "97bf8eb43a7206977e5001e707cb5bd12d494fe6ffc3f45f6fa241c446999591",
    "rg.exe 摘要与上游一致");
  eq(map?.get("node_modules/sherpa-onnx-win-x64/sherpa-onnx.node"),
    "08a8e14d970d350312d789f0262ef805e96b6aac2d12191fd4ac743c42f84e7e",
    "sherpa-onnx 摘要与上游一致");
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
