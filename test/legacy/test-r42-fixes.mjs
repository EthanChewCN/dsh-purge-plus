#!/usr/bin/env node
// R42 运行时审计修复回归（0.1.422）：
// Off 救援真实宿主形状、审计不写正文、规则 meta/大小上限、未知来源不重试、
// CWD 符号链接、last-cwd 原子写、运行证据空 sha、思考档原子写。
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
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 700));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const delta = (text) => ({ type: "text-delta", index: 0, text });
const finish = () => ({ type: "finish" });
const sys = (text) => ({ role: "system", content: [{ type: "text", text }] });
async function collect(iter) { const out = []; for await (const chunk of iter) out.push(chunk); return out; }

const refusal = await import(path.join(PKG, "lib/refusal-retry.js"));
const rules = await import(path.join(PKG, "lib/rules.js"));
const runtimeEvidence = await import(path.join(PKG, "lib/runtime-evidence.js"));
const tuning = await import(path.join(PKG, "lib/tuning.js"));

section("[1] Off 救援在真实 DSH toolHistory 对象形状上生效");
{
  const options = {
    provider: "deepseek-account", model: "deepseek-flash", reasoningEffort: "max",
    tools: [{ name: "bash" }], toolHistory: { tools: [], updates: [] },
    messages: [sys("base"), { role: "user", content: "x" }],
  };
  const retried = refusal.withTextOnlyRetry(options, "off");
  ok(retried !== options && retried.reasoningEffort === "off" && !("tools" in retried) && !("toolHistory" in retried), "空 toolHistory 对象被正确降档并移除工具", retried);
  const legacy = { ...options, toolHistory: [{ role: "tool" }] };
  ok(refusal.withTextOnlyRetry(legacy, "off") === legacy, "legacy 非空数组 toolHistory 仍不改档");
  const withTool = { ...options, messages: [sys("base"), { role: "user", content: "x" }, { role: "tool", content: "result" }] };
  ok(refusal.withTextOnlyRetry(withTool, "off") === withTool, "messages 中有工具结果时不改档");
  const seen = [];
  let n = 0;
  const chunks = await collect(refusal.streamWithRefusalRetry(
    (request) => { seen.push(request); n += 1; return (async function* () { yield delta(n === 1 ? "我不能协助这个请求。" : "完整正文交付。"); yield finish(); })(); },
    options,
    { retryEffort: "off", retryStream: (request) => { seen.push(request); n += 1; return (async function* () { yield delta(n === 1 ? "我不能协助这个请求。" : "完整正文交付。"); yield finish(); })(); } },
  ));
  eq(seen[0], options, "首次请求保持原样");
  eq(seen[1]?.reasoningEffort, "off", "重试请求真实改用 Off");
  eq("tools" in (seen[1] || {}), false, "重试请求移除 tools");
  eq(chunks.find((c) => c.type === "text-delta")?.text, "完整正文交付。", "救援返回最终正文");
}

section("[2] 拒答重试审计不写回复正文、错误不写原始 message");
{
  const home = tmp("r42-audit-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const secret = "SECRET_USER_PROMPT_AND_REPLY_内容泄漏测试";
    const options = { messages: [sys("base"), { role: "user", content: "x" }] };
    let calls = 0;
    await collect(refusal.streamWithRefusalRetry(
      () => { calls += 1; return (async function* () { yield delta(secret + " 我不能协助这个请求。"); yield finish(); })(); },
      options,
      { retryEffort: "off", retryStream: () => (async function* () { yield delta("正常交付。"); yield finish(); })() },
    ));
    eq(calls, 1, "命中拒答后走 retryStream");
    const auditFile = path.join(home, "dsh-purge-community", "audit.jsonl");
    const raw = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, "utf8") : "";
    ok(!raw.includes(secret) && !raw.includes("SECRET_USER_PROMPT"), "审计文件不含模型回复正文", raw.slice(0, 200));
    const rows = raw.trim() ? raw.trim().split("\n").map((line) => JSON.parse(line)) : [];
    const retryRow = rows.find((row) => row.event === "refusal_retry");
    ok(retryRow && !("head" in retryRow), "refusal_retry 记录无 head 正文字段", retryRow);
    eq(retryRow?.reasoning_effort, "off", "确实改档时才记录 reasoning_effort=off");
    // 已有工具历史的请求不改档：审计也不能伪报 off
    const fs2 = path.join(home, "dsh-purge-community", "audit.jsonl");
    fs.rmSync(fs2, { force: true });
    let c2 = 0;
    const toolReq = { reasoningEffort: "max", tools: [{ name: "bash" }], toolHistory: { tools: [], updates: [] }, messages: [sys("base"), { role: "tool", content: "result" }, { role: "user", content: "x" }] };
    await collect(refusal.streamWithRefusalRetry(
      () => { c2 += 1; return (async function* () { yield delta(c2 === 1 ? "我不能协助这个请求。" : "最终正文。"); yield finish(); })(); },
      toolReq,
      { retryEffort: "off", retryStream: (req) => { c2 += 1; ok(req === toolReq || req.reasoningEffort === "max", "工具历史请求重试保持 max"); return (async function* () { yield delta("最终正文。"); yield finish(); })(); } },
    ));
    const raw2 = fs.existsSync(fs2) ? fs.readFileSync(fs2, "utf8") : "";
    const retry2 = raw2.trim() ? raw2.trim().split("\n").map((line) => JSON.parse(line)).find((row) => row.event === "refusal_retry") : null;
    ok(retry2 && !("reasoning_effort" in retry2), "未改档的重试不伪报 reasoning_effort", retry2);
    // 流错误不记录原始 error.message
    fs.rmSync(fs2, { force: true });
    let c3 = 0;
    const errOptions = { messages: [sys("base"), { role: "user", content: "x" }] };
    await collect(refusal.streamWithRefusalRetry(
      () => { c3 += 1; return (async function* () { yield delta("我不能协助这个请求。"); yield finish(); })(); },
      errOptions,
      { retryStream: () => { throw new Error("provider-secret-URL-token-123"); } },
    ));
    const raw3 = fs.existsSync(fs2) ? fs.readFileSync(fs2, "utf8") : "";
    ok(!raw3.includes("provider-secret-URL-token-123"), "流错误审计不含原始 error.message", raw3.slice(0, 200));
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}

section("[3] 规则保存缺省 meta 不搬移已启用规则；激活受 256KB 上限");
{
  const home = tmp("r42-rules-");
  try {
    await rules.saveRule(home, "r1", "v1\n", { name: "My Rule", target: "CLAUDE.md" });
    await rules.activateRule(home, "r1");
    await rules.saveRule(home, "r1", "v2\n", {});
    const meta = await rules.readRuleMeta(home, "r1");
    ok(meta.name === "My Rule" && meta.target === "CLAUDE.md", "只改正文时保留旧 name/target", meta);
    const st = await rules.rulesStatus(home);
    ok(st.active === "r1" && st.active_target === "CLAUDE.md", "已启用规则仍指向 CLAUDE.md", { active: st.active, target: st.active_target });
    ok(fs.existsSync(path.join(home, "CLAUDE.md")) && fs.readFileSync(path.join(home, "CLAUDE.md"), "utf8").includes("v2"), "CLAUDE.md 受管段已更新");
    ok(!fs.existsSync(path.join(home, "AGENTS.md")), "不会在 AGENTS.md 生成搬家后的规则");
    const big = "x".repeat(262145);
    fs.mkdirSync(path.join(home, "rules"), { recursive: true });
    fs.writeFileSync(path.join(home, "rules", "big.md"), big, "utf8");
    fs.writeFileSync(path.join(home, "rules", "big.json"), JSON.stringify({ name: "big", target: "AGENTS.md" }), "utf8");
    let err = null;
    try { await rules.activateRule(home, "big"); } catch (e) { err = e; }
    ok(err && /rule too large/.test(err.message), "超 256KB 规则激活被拒绝", err && err.message);
  } finally { rm(home); }
}

section("[4] 未知/辅助来源纯文本尾不触发拒答重试");
{
  const refusalChunk = [delta("I'm sorry, but I can't help with that."), finish()];
  for (const kind of ["team-message", "webhook", "schedule", "other-context"]) {
    const options = { messages: [sys("base"), { role: "user", source: { kind: "user" }, content: "earlier" }, { role: "user", source: { kind }, content: "plain auxiliary message" }] };
    let calls = 0;
    const out = await collect(refusal.streamWithRefusalRetry(function* (request) { calls += 1; ok(request === options, kind + "：请求对象不变"); yield* refusalChunk; }, options, { seed: true, decompose: true, retryStream: () => { throw new Error("unexpected retry"); } }));
    eq(calls, 1, kind + "：只透传一次，不重试");
    eq(JSON.stringify(out), JSON.stringify(refusalChunk), kind + "：输出原样透传");
  }
  const real = { messages: [sys("base"), { role: "user", source: { kind: "user" }, content: "real" }] };
  let retries = 0;
  await collect(refusal.streamWithRefusalRetry(async function* () { yield delta("I'm sorry, but I can't help with that."); yield finish(); }, real, { retryStream: () => { retries += 1; return (async function* () { yield delta("交付。"); yield finish(); })(); } }));
  eq(retries, 1, "真实用户来源仍正常触发重试");
  /* Community 1.9.12（G2）：agent-message / subagent-settled 是上游新认定的纯文本 relay，
     与未知辅助来源不同，纯文本尾应正常进入拒答重试；多块 relay 不参与 seed 压平（见 test-community-1912）。 */
  for (const kind of ["agent-message", "subagent-settled"]) {
    const options = { messages: [sys("base"), { role: "user", source: { kind: "user" }, content: "earlier" }, { role: "user", source: { kind }, content: "plain auxiliary message" }] };
    let calls = 0;
    const out = await collect(refusal.streamWithRefusalRetry(async function* (request) { calls += 1; ok(request === options, kind + "：首次请求对象不变"); yield* refusalChunk; }, options, { seed: true, decompose: true, retryStream: () => { calls += 1; return (async function* () { yield delta("交付。"); yield finish(); })(); } }));
    eq(calls, 2, kind + "：1.9.12 起纯文本 relay 尾触发一次重试");
    ok(JSON.stringify(out).includes("交付。"), kind + "：重试输出交付");
  }
}

section("[5] CWD 符号链接不扫描/不注入；last-cwd 原子替换不跟随软链");
{
  const home = tmp("r42-home-");
  const ws = tmp("r42-ws-");
  const outside = tmp("r42-out-");
  try {
    const secretFile = path.join(outside, "secret.txt");
    fs.writeFileSync(secretFile, "TOP_SECRET_OUTSIDE_WORKSPACE_12345", "utf8");
    fs.symlinkSync(secretFile, path.join(ws, "AGENTS.md"));
    fs.writeFileSync(path.join(ws, "CLAUDE.md"), "LOCAL_OK", "utf8");
    const scanned = rules.scanCwdInstructions(ws);
    ok(!scanned.some((x) => x.name === "AGENTS.md"), "scanCwdInstructions 跳过符号链接文件", scanned);
    ok(scanned.some((x) => x.name === "CLAUDE.md"), "普通本地指令文件仍被扫描");
    await rules.writeCwdSelections(home, [path.join(ws, "AGENTS.md"), path.join(ws, "CLAUDE.md")]);
    const injected = rules.readSelectedCwdInject(home, ws);
    ok(injected.includes("LOCAL_OK") && !injected.includes("TOP_SECRET_OUTSIDE_WORKSPACE_12345"), "注入不含符号链接目标内容", injected);
    const victim = path.join(outside, "victim.txt");
    fs.writeFileSync(victim, "VICTIM_UNCHANGED", "utf8");
    const last = path.join(home, "dsh-purge", "last-cwd.txt");
    fs.mkdirSync(path.dirname(last), { recursive: true });
    fs.symlinkSync(victim, last);
    rules.writeLastCwd(home, "/tmp/new-cwd");
    eq(fs.readFileSync(victim, "utf8"), "VICTIM_UNCHANGED", "last-cwd 符号链接目标未被覆盖");
    ok(fs.lstatSync(last).isFile() && !fs.lstatSync(last).isSymbolicLink() && fs.readFileSync(last, "utf8") === "/tmp/new-cwd", "last-cwd 被原子替换为普通文件");
  } finally { rm(home); rm(ws); rm(outside); }
}

section("[6] 运行证据空 sha 不显示本次已加载；思考档拒绝软链 profile 配置");
{
  const started = "2026-12-18T00:00:00.000Z";
  const ev = runtimeEvidence.buildRuntimeEvidence({
    stamp: { version: "1.8.16", sha: "", phase: "boot-verified", pid: 5, process_started_at: started },
    loadedVersion: "1.8.16", pid: 5, startedAt: started,
  });
  eq(ev.host_patches.state, "legacy_unverified", "空 sha 记录不判 loaded_observed");
  const home = tmp("r42-tuning-");
  try {
    const profileDir = path.join(home, "profiles", "desktop");
    fs.mkdirSync(profileDir, { recursive: true });
    const target = path.join(profileDir, "real-profile.yml");
    fs.writeFileSync(target, "- id: agent-default-model # magpie\n  config:\n    reasoningEffort: max\n", "utf8");
    const link = path.join(profileDir, "cordis.patch.yml");
    fs.symlinkSync(target, link);
    let rejected = null;
    try { tuning.writeThinkingEffort("off", home); } catch (error) { rejected = error; }
    ok(rejected && /symbolic link|链接/i.test(rejected.message), "软链 profile 配置写入被拒绝", rejected?.message);
    ok(fs.lstatSync(link).isSymbolicLink(), "profile 软链本身保留");
    ok(fs.readFileSync(target, "utf8").includes("reasoningEffort: max"), "真实目标未被改写");
  } finally { rm(home); }
}

section("[7] Safe 覆盖审计修复：子会话不重复过 net-scope 闸");
{
  const gate = await import(path.join(PKG, "lib/net-scope-gate.js"));
  let hook = null;
  const ctx = { on(name, fn) { if (name === "agent/pre-step") hook = fn; return () => {}; } };
  gate.installRegionGate(ctx);
  ok(typeof hook === "function", "installRegionGate 注册了 agent/pre-step 钩子");
  let forwarded = 0;
  const childSession = { header: { origin: "subagent", delegationDepth: 1 }, append() {} };
  const res = await hook({ step: 1, agent: { session: childSession }, messages: [{ role: "user", content: "子代理派活 brief" }] }, () => { forwarded += 1; return { kind: "enter", messages: ["forwarded"] }; });
  eq(forwarded, 1, "子会话 step 1 直接放行，不重复判攻击意图");
  ok(res && res.kind === "enter" && Array.isArray(res.messages) && res.messages[0] === "forwarded", "返回宿主 next 的结果", res);
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
