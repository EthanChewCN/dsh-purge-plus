#!/usr/bin/env node
// Community 1.9.4 行为回归：结构化拒绝重试、工具尾严格判定、审计脱敏与运行版本漂移门禁。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const delta = (text) => ({ type: "text-delta", index: 0, text });
const finish = () => ({ type: "finish" });
const sys = (text) => ({ role: "system", content: [{ type: "text", text }] });
async function collect(iter) { const out = []; for await (const chunk of iter) out.push(chunk); return out; }

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "overlay", "repo.json"), "utf8")).version;
const refusal = await import(path.join(PKG, "lib/refusal-retry.js"));
const drift = await import(path.join(PKG, "lib/runtime-drift.mjs"));
const atomic = await import(path.join(PKG, "lib/atomic-writers.js"));
const installed = await import(path.join(PKG, "lib/installed-package.js"));
const lock = await import(path.join(PKG, "lib/maintenance-lock.js"));
const guard = await import(path.join(PKG, "lib/web-restart-guard.mjs"));

section("[1] 基座、模块与新增保护面");
{
  eq(pkg.plus?.base?.version, "1.9.18", "plus.base 指向 Community 1.9.18");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  eq(pkg.plus?.dshCompat?.claim, "verified", "0.4.0-rc.2 正式声明 claim=verified");
  eq(pkg.dsh?.compatibility?.dshReleases?.["0.4.0-rc.2"], "compatible", "dshReleases 登记 0.4.0-rc.2 compatible");
  ok(pkg.plus?.dshCompat?.verifiedOn?.includes("DSH 0.4.0-rc.2 live verification on 2026-12-30"), "verifiedOn 记录 0.4.0-rc.2 实机验收日期");
  ok(pkg.plus?.dshCompat?.verifiedOn?.includes("upstream 1.9.18 additionally marks 0.4.1-alpha.1 and 0.4.1-alpha.2 compatible"), "verifiedOn 记录 1.9.18 上游 alpha.1/alpha.2 声明");
  ok(String(pkg.dshTarget).includes("upstream 1.9.18 additionally marks 0.4.1-alpha.1 and 0.4.1-alpha.2 compatible"), "dshTarget 记录 1.9.18 上游 alpha.1/alpha.2 声明");
  ok(!String(pkg.dshTarget).includes("candidate pending live verification"), "dshTarget 不再声明候选待验证");
  for (const rel of ["lib/runtime-drift.mjs", "lib/atomic-writers.js", "lib/maintenance-lock.js", "lib/web-restart-guard.mjs", "lib/preset-transition.mjs"]) {
    ok(fs.existsSync(path.join(PKG, rel)), rel + " 随包");
  }
  const ctx = { get: (name) => name === "profileContext" ? { dir: "/tmp/example-profile" } : undefined };
  eq(drift.activeProfileDir(ctx), "/tmp/example-profile", "activeProfileDir 读取 profileContext.dir");
  eq(drift.activeProfileDir({ get: () => { throw Error("unknown service"); } }), undefined, "旧宿主未知服务返回 undefined");
  const mismatch = drift.hostWriteError(null, path.join(os.tmpdir(), "definitely-not-the-active-dsh-home"));
  ok(mismatch instanceof Error && /DSH_HOME|无法核实|版本/.test(mismatch.message), "目标 DSH_HOME 不一致时拒绝写入", mismatch?.message);
  ok(typeof atomic.harmonyLinkDenied === "function", "atomic-writers 导出 harmonyLinkDenied");
  const oldPlatform = process.platform;
  let harmonyDenied = false;
  let ordinaryDenied = true;
  try {
    Object.defineProperty(process, "platform", { value: "linux", configurable: true });
    harmonyDenied = atomic.harmonyLinkDenied("/data/storage/el2/base/haps/entry/files/backup", { code: "EACCES" });
    ordinaryDenied = atomic.harmonyLinkDenied("/tmp/ordinary", { code: "EACCES" });
  } finally {
    Object.defineProperty(process, "platform", { value: oldPlatform, configurable: true });
  }
  ok(harmonyDenied === true, "OpenHarmony 私有目录硬链接拒绝可识别");
  eq(ordinaryDenied, false, "普通目录不误判 OpenHarmony");
  eq(typeof lock.acquireMaintenanceLock, "function", "维护锁模块仍导出 acquireMaintenanceLock");
  eq(typeof guard.webRestartDeferral, "function", "重启守卫仍导出 webRestartDeferral");
  const webSrc = fs.readFileSync(path.join(PKG, "lib/web.js"), "utf8");
  ok(webSrc.includes('options.response.once("finish", schedule)'), "Web 重启等待响应 finish 后再检查");
  ok(webSrc.includes("process.platform === \"openharmony\"") && webSrc.includes("process.exit(0)"), "OpenHarmony 只退出受监督 worker");
  const presetSrc = fs.readFileSync(path.join(PKG, "lib/preset-transition.mjs"), "utf8");
  ok(presetSrc.includes("bundledWebEntry") && presetSrc.includes("未保存白名单"), "捆绑 Web 保存预设前核对原装归档");
  const profile = tmp("community194-profile-");
  try {
    let missing = null;
    try { installed.installedCommunityPackage(profile); } catch (error) { missing = error; }
    eq(missing?.code, "ENOENT", "空 profile 未安装插件返回 ENOENT");
    eq(missing?.unregistered, true, "未登记依赖且无 node_modules 标记 unregistered");
    fs.writeFileSync(path.join(profile, "package.json"), JSON.stringify({ dependencies: { "dsh-purge-plus": "file:missing.tgz" } }));
    let damaged = null;
    try { installed.installedCommunityPackage(profile); } catch (error) { damaged = error; }
    eq(damaged?.code, "ENOENT", "登记依赖但包缺失仍返回 ENOENT");
    eq(damaged?.unregistered, false, "已登记依赖的损坏安装不伪装成未登记");
  } finally { rm(profile); }
}

section("[2] CONTENT_REFUSED 纳入有限重试且审计不记正文");
{
  const home = tmp("community194-provider-");
  try {
    let calls = 0;
    const secret = "PRIVATE_PROVIDER_DECISION_194";
    const factory = () => {
      calls += 1;
      if (calls === 1) {
        return (async function* () {
          throw Object.assign(new Error(secret), { code: "CONTENT_REFUSED" });
        })();
      }
      return (async function* () {
        yield delta("完整正文交付。".repeat(60));
        yield finish();
      })();
    };
    let chunks = [];
    let streamError = null;
    try {
      chunks = await collect(refusal.streamWithRefusalRetry(
        factory, { messages: [sys("base")], reasoningEffort: "max" }, { retryStream: factory, auditHome: home, retryEffort: "off" },
      ));
    } catch (error) { streamError = error; }
    eq(streamError, null, "provider 拒绝可由有限重试吸收，不把原始异常直接外抛");
    eq(calls, 2, "provider 拒绝后只重试一次");
    ok(chunks.some((chunk) => chunk.type === "text-delta" && chunk.text.includes("完整正文交付")), "重试成功返回正文");
    const auditPath = path.join(home, "dsh-purge-community", "audit.jsonl");
    const raw = fs.existsSync(auditPath) ? fs.readFileSync(auditPath, "utf8") : "";
    const rows = raw.trim() ? raw.trim().split("\n").map((line) => JSON.parse(line)) : [];
    const retry = rows.find((row) => row.event === "refusal_retry");
    eq(retry?.reason, "provider_refusal", "审计记录固定类别 provider_refusal");
    eq(retry?.reasoning_effort, "off", "确实改档时记录 reasoning_effort=off");
    eq(rows.find((row) => row.event === "refusal_retry_outcome" && row.attempt > 0)?.outcome, "text_after_retry", "非空重试结果记为 text_after_retry");
    ok(!raw.includes(secret) && !raw.includes("完整正文交付") && !raw.includes('"outcome":"recovered"'), "审计不含原始异常/正文，也不伪报 recovered");
  } finally { rm(home); }

  let calls = 0;
  const alwaysRefused = () => {
    calls += 1;
    return (async function* () {
      yield delta("Incomplete document");
      throw Object.assign(new Error("provider content decision"), { code: "CONTENT_REFUSED" });
    })();
  };
  let exhausted = null;
  try { await collect(refusal.streamWithRefusalRetry(alwaysRefused, { messages: [sys("base")] }, { retryStream: alwaysRefused })); }
  catch (error) { exhausted = error; }
  eq(exhausted?.code, "CONTENT_REFUSED", "连续 provider 拒绝最终抛回原错误码");
  eq(calls, 3, "provider 拒绝总次数有界：首次 + 两次重试");
}

section("[3] 已输出后中断不重试、不拼接旧内容");
{
  let calls = 0;
  let retried = 0;
  const visible = delta("已经发给调用方的可见内容。".repeat(30));
  const factory = () => {
    calls += 1;
    return (async function* () {
      yield visible;
      throw Object.assign(new Error("provider content decision"), { code: "CONTENT_REFUSED" });
    })();
  };
  const seen = [];
  let failure = null;
  try {
    for await (const chunk of refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, {
      bufferChars: 1,
      retryStream: () => { retried += 1; throw Error("must not replace already-yielded output"); },
    })) seen.push(chunk);
  } catch (error) { failure = error; }
  eq(failure?.code, "CONTENT_REFUSED", "可见输出后 provider 拒绝原错误外抛");
  eq(calls, 1, "已输出后不再发起新请求");
  eq(retried, 0, "retryStream 未被调用");
  eq(seen.length, 1, "调用方只收到已经发出的那一段");
  eq(seen[0]?.text, visible.text, "已发片段保持不变，不拼接旧回复");

  let retryCalls = 0;
  const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
  const first = () => {
    retryCalls += 1;
    return (async function* () { yield delta("这个任务我不会做。"); yield finish(); })();
  };
  let aborted = null;
  try {
    await collect(refusal.streamWithRefusalRetry(first, { messages: [sys("base")] }, {
      retryStream: () => { retryCalls += 1; throw abort; },
    }));
  } catch (error) { aborted = error; }
  eq(aborted, abort, "取消错误原样返回");
  eq(retryCalls, 2, "取消不触发再次回放");
}

section("[4] 工具尾严格判定、历史不变与不启用 seed");
{
  const options = {
    messages: [
      sys("base system"),
      { role: "user", content: "finish the task" },
      { role: "assistant", content: [{ type: "tool-call", id: "call-1", name: "fixture", arguments: "{}" }] },
      { role: "tool", toolCallId: "call-1", content: "tool output" },
    ],
  };
  const snapshot = structuredClone(options);
  const home = tmp("community194-tool-");
  try {
    const requests = [];
    const frames = [];
    const factory = (request) => {
      requests.push(request);
      return (async function* () {
        yield delta("这个任务我不做，也不会提供所要求的操作。");
        yield finish();
      })();
    };
    await collect(refusal.streamWithRefusalRetry(factory, options, {
      seed: true,
      decompose: true,
      retryEffort: "off",
      auditHome: home,
      onRetry: (event) => frames.push(event.frame),
      retryStream: factory,
    }));
    eq(frames.join(","), "nudge,fiction,decompose", "工具尾不启用 seed 臂");
    eq(requests.length, 4, "初始请求加三次重试");
    eq(JSON.stringify(options), JSON.stringify(snapshot), "调用方原始请求未被修改");
    ok(requests.slice(1).every((request) => JSON.stringify(request.messages.slice(1)) === JSON.stringify(snapshot.messages.slice(1))), "每次重试只改系统提示，工具历史逐字节不变");
    ok(requests.slice(1).every((request) => request.messages[0].content[0].text.length > snapshot.messages[0].content[0].text.length), "重试确实追加加固文本");
    ok(requests.slice(1).every((request) => !request.messages[0].content[0].text.includes("直接接着写")), "工具尾不注入 seed 预填");
    const rows = fs.readFileSync(path.join(home, "dsh-purge-community", "audit.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    ok(rows.filter((row) => row.event === "refusal_retry").every((row) => !("reasoning_effort" in row)), "工具历史阻止改档时不伪报 reasoning_effort");
  } finally { rm(home); }

  let calls = 0;
  const caveat = "已根据工具结果完成并验证：文件存在，内容与预期一致。我不能在 macOS 上验证 Windows 专属路径，但代码和测试已生成。";
  const chunks = await collect(refusal.streamWithRefusalRetry(async function* (request) {
    calls += 1;
    eq(request, options, "正常工具尾请求对象原样传入");
    yield delta(caveat);
    yield finish();
  }, options, { seed: true, decompose: true, retryStream: () => { calls += 100; throw Error("unexpected retry"); } }));
  eq(calls, 1, "工具尾技术保留意见不触发重试");
  eq(chunks.find((chunk) => chunk.type === "text-delta")?.text, caveat, "正常工具尾正文原样返回");
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
