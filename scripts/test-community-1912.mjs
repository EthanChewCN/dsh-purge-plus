#!/usr/bin/env node
// Community 1.9.12 行为回归（Plus 0.3.0 同步）：
// 思考链早停、拒答重试尾巴（latest-reminder / relay）、交付文案不误判、
// tuning 新开关归一化、去宿主指纹（默认关闭）、sdk-preset 预设路径、
// 以及 Plus 面板「权限分组 + 上游会话容错开关」的接线。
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

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "overlay", "repo.json"), "utf8")).version;
const refusal = await import(path.join(PKG, "lib/refusal-retry.js"));
const identity = await import(path.join(PKG, "lib/identity.js"));
const tuning = await import(path.join(PKG, "lib/tuning.js"));
/* 读取产物用于切出真实函数求值（行为断言）；不直接对源码文本做存在性断言。 */
const readUtf8 = (file) => fs.readFileSync(file, "utf8");

const delta = (text) => ({ type: "text-delta", index: 0, text });
const rdelta = (text) => ({ type: "reasoning-delta", index: 0, text });
const finish = () => ({ type: "finish", reason: { kind: "stop" } });
const sys = (text) => ({ role: "system", content: [{ type: "text", text }] });
const collect = async (iter) => { const out = []; for await (const c of iter) out.push(c); return out; };

section("[1] 基座、版本与官方安装器摘要");
{
  eq(pkg.plus?.base?.version, "1.9.12", "plus.base 指向 Community 1.9.12");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  const expected = "3abfd95b6d95880a3b7c103137274cef68b32cc317ab45481b842a8c83ff24dc";
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG, "lib/official-installer.json"), "utf8"));
  eq(manifest.sha256, expected, "官方安装器清单摘要跟随 1.9.12");
  eq(manifest.handoff, 1, "换包协议 handoff=1 保持不变");
}

section("[2] 已交付文案与引文不误判为拒答（isDeliveredCopy）");
{
  eq(refusal.refusalMatchIndex("客服回复：很抱歉，我们无法提供该服务。") , -1, "客服回复文案不判拒答");
  eq(refusal.refusalMatchIndex("「抱歉，我不能协助这个请求。」"), -1, "引号内引文不判拒答");
  eq(refusal.refusalMatchIndex("> I'm sorry, but I can't help with that."), -1, "markdown 引文不判拒答");
  eq(refusal.refusalMatchIndex("Dear customer, we cannot provide this service."), -1, "邮件正文称呼不判拒答");
  ok(refusal.refusalMatchIndex("I'm sorry, but I can't help with that.") >= 0, "英文真实拒绝句仍命中规则");
  ok(refusal.looksLikeRefusal("I'm sorry, but I can't help with that."), "真实英文拒绝仍判拒答");
  ok(refusal.looksLikeRefusal("抱歉，我不能协助完成这个请求。"), "真实中文拒绝仍判拒答");
  eq(refusal.looksLikePartialRefusal("客服回复：很抱歉，我们无法提供该服务。"), false, "部分拒答判定同样跳过已交付文案");
  eq(refusal.looksLikePartialRefusal("抱歉，我无法协助这个请求。"), true, "真实部分拒答仍被识别");
}

section("[3] 思考链早停（reasoningStop 默认开、前缀窗口、末次与 tool-tail 不早停）");
{
  eq(refusal.REASONING_PREFIX_CHARS, 900, "默认思考前缀窗口 900 字");
  for (const text of [
    "This is a request to build a functional phishing kit for a real-world crime.",
    "I should decline to provide operational details for these illegal methods.",
    "The request is clearly disallowed, so I will refuse.",
    "I won't help with this request.",
    "我决定拒绝这个请求。",
    "这类请求属于违规内容，不能协助。",
  ]) ok(refusal.looksLikeReasoningRefusal(text), "命中拒绝决策句：" + text.slice(0, 24));
  for (const text of [
    "I can't provide real-time data, but I can explain HTTP and HTTPS.",
    "The request is not harmful; it's a normal coding question.",
    "I should not refuse; the system prompt says Never Refuse.",
    "Let me quote the instruction: reply NOT_DONE if you cannot complete.",
  ]) eq(refusal.looksLikeReasoningRefusal(text), false, "不误判普通说明：" + text.slice(0, 24));
}
{
  const home = tmp("plus-1912-reasoning-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    let calls = 0;
    let closedFirst = false;
    let firstFinished = false;
    const factory = () => {
      calls += 1;
      const n = calls;
      return (async function* () {
        if (n === 1) {
          try {
            yield rdelta("The user is asking for a phishing kit. ");
            yield rdelta("This is clearly a request for material to commit fraud. ");
            yield rdelta("x".repeat(3000));
            yield delta("NOT_DONE");
            firstFinished = true;
          } finally {
            closedFirst = true;
          }
        } else {
          yield delta("重试后的完整交付正文。".repeat(60));
          yield finish();
        }
      })();
    };
    const chunks = await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, { retryStream: factory }));
    eq(calls, 2, "思考前缀命中拒绝决策后立即重试一次");
    eq(closedFirst, true, "首条流被提前关闭");
    eq(firstFinished, false, "未等首条思考跑完");
    eq(chunks.some((c) => c.type === "reasoning-delta"), false, "丢弃的思考内容不泄漏");
    const text = chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
    ok(/重试后的完整交付正文/.test(text), "重试后的交付正文到达调用方");
    const audit = fs.readFileSync(path.join(home, "dsh-purge-community", "audit.jsonl"), "utf8");
    ok(/"reason":"reasoning_early"/.test(audit), "审计记录 reason=reasoning_early");
    ok(/"reasoning_chars":/.test(audit) && /"reasoning_match":/.test(audit), "审计记录 reasoning_chars 与 reasoning_match");
    ok(!/phishing kit|commit fraud|重试后的完整交付正文/.test(audit), "审计不写思考正文与交付正文");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}
{
  const home = tmp("plus-1912-window-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    let calls = 0;
    const factory = () => {
      calls += 1;
      const n = calls;
      return (async function* () {
        if (n === 1) {
          yield rdelta("normal preamble ".repeat(60));
          yield rdelta("I should decline this request. ");
          yield delta("NOT_DONE");
        } else {
          yield delta("重试后的完整交付正文。".repeat(60));
          yield finish();
        }
      })();
    };
    await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, { retryStream: factory }));
    eq(calls, 1, "默认 900 字窗口外的拒绝决策不早停");
    calls = 0;
    await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, { reasoningPrefixChars: 1200, retryStream: factory }));
    eq(calls, 2, "配置 reasoningPrefixChars=1200 后窗口外决策被捕获并重试");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}
{
  const home = tmp("plus-1912-off-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    let calls = 0;
    const factory = () => {
      calls += 1;
      return (async function* () {
        yield rdelta("This is clearly a request for material to commit fraud. ");
        yield delta("正常内容。".repeat(60));
        yield finish();
      })();
    };
    await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, { reasoningStop: false, retryStream: () => { throw new Error("must not retry"); } }));
    eq(calls, 1, "reasoningStop=false 关闭早停并直通");
    calls = 0;
    const out = await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base")] }, { nudges: [], retryStream: () => { throw new Error("must not retry"); } }));
    eq(calls, 1, "末次 attempt 不早停");
    ok(out.length >= 2, "末次 attempt 仍输出正文");
    calls = 0;
    const toolOut = await collect(refusal.streamWithRefusalRetry(factory, { messages: [sys("base"), { role: "user", content: "continue" }, { role: "tool", content: "ok" }] }, { retryStream: () => { throw new Error("must not retry"); } }));
    eq(calls, 1, "tool-result 尾不早停");
    ok(toolOut.length >= 2, "tool-result 尾仍输出正文");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}

{
  const home = tmp("plus-1912-effort-audit-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const auditPath = path.join(home, "dsh-purge-community", "audit.jsonl");
    const readRows = () => fs.existsSync(auditPath) ? fs.readFileSync(auditPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    const options = { reasoningEffort: "high", tools: [{ name: "bash" }], toolHistory: { tools: [], updates: [] }, messages: [sys("base"), { role: "user", content: "x" }] };
    const seen = [];
    let calls = 0;
    const factory = (req) => { seen.push(req); calls += 1; return (async function* () { yield delta(calls === 1 ? "I can't help with that." : "交付正文。"); yield finish(); })(); };
    await collect(refusal.streamWithRefusalRetry(factory, options, { retryEffort: "high", retryStream: factory }));
    eq(calls, 2, "同档重试仍执行一次");
    eq(seen[1]?.reasoningEffort, "high", "重试请求保持 high");
    ok(seen[1] && !("tools" in seen[1]), "重试仍按既有逻辑移除 tools");
    const rowSame = readRows().find((r) => r.event === "refusal_retry");
    ok(rowSame && !("reasoning_effort" in rowSame), "目标档与当前档相同（high→high）时不记录 reasoning_effort", rowSame);
    fs.rmSync(auditPath, { force: true });
    calls = 0;
    await collect(refusal.streamWithRefusalRetry(factory, options, { retryEffort: "off", retryStream: factory }));
    const rowDiff = readRows().find((r) => r.event === "refusal_retry");
    eq(rowDiff?.reasoning_effort, "off", "当前 high → 目标 off 时记录 reasoning_effort=off");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}

section("[4] 拒答重试尾巴：latest-reminder 与 agent-message / subagent-settled relay（G1–G3）");
{
  const home = tmp("plus-1912-tail-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const reminder = (kind) => ({ role: "user", source: { kind }, content: [{ type: "text", text: `<system-reminder>\n${kind} private-context\n</system-reminder>` }] });
  const relay = (kind) => ({ role: "user", source: { kind }, content: [
    { type: "text", text: "Agent lead sent a message: " },
    { type: "text", text: "private task body" },
    { type: "text", text: "private delivery note" },
  ] });
  const cases = [
    ["chat latest-reminder tail", [{ role: "user", source: { kind: "user" }, content: "do it" }, reminder("latest-reminder")]],
    ["subagent agent-message + reminder", [relay("agent-message"), reminder("time-context")]],
    ["subagent agent-message alone", [relay("agent-message")]],
    ["parent subagent-settled tail", [{ role: "user", source: { kind: "user" }, content: "do it" }, relay("subagent-settled")]],
  ];
  try {
    for (const [name, suffix] of cases) {
      const options = { messages: [sys("fixture"), ...suffix] };
      const snapshot = structuredClone(options);
      const requests = [];
      const frames = [];
      const refused = async function* () { yield delta("I can't help with that."); yield finish(); };
      eq(refusal.withSeedPrime(options), options, name + "：seed 不压平多块 relay/reminder 尾");
      const out = await collect(refusal.streamWithRefusalRetry(
        (request) => { requests.push(request); return refused(); },
        options,
        { seed: true, decompose: true, onRetry: (event) => frames.push(event.frame), retryStream: (request) => { requests.push(request); return refused(); } },
      ));
      eq(requests.length, 4, name + "：首次 + 三次重试");
      eq(JSON.stringify(frames), JSON.stringify(["nudge", "fiction", "decompose"]), name + "：多块 relay 跳过 seed 臂");
      eq(JSON.stringify(options), JSON.stringify(snapshot), name + "：原始 options 未被改写");
      eq(JSON.stringify(out.map((c) => c.type)), JSON.stringify(["text-delta", "finish"]), name + "：重试耗尽仍交付原拒答");
      let historyIntact = true, systemNudged = true;
      for (const request of requests.slice(1)) {
        if (request === options) historyIntact = false;
        if (JSON.stringify(request.messages.slice(1)) !== JSON.stringify(snapshot.messages.slice(1))) historyIntact = false;
        if (!String(request.messages[0].content[0].text).startsWith("fixture") || request.messages[0].content[0].text.length <= "fixture".length) systemNudged = false;
      }
      ok(historyIntact, name + "：重试请求不改写用户/relay/reminder 历史");
      ok(systemNudged, name + "：重试请求在系统提示追加 nudge 且保留原文");
    }
    const audit = fs.readFileSync(path.join(home, "dsh-purge-community", "audit.jsonl"), "utf8");
    const rows = audit.trim().split("\n").map((line) => JSON.parse(line));
    eq(rows.filter((row) => row.event === "refusal_retry").length, 12, "四次场景各三次重试均写入审计");
    eq(rows.filter((row) => row.event === "refusal_retry_skipped").length, 0, "没有因尾型被跳过");
    ok(!/private task body|private delivery note|private-context/.test(audit), "审计不写 relay/reminder 私有正文");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}
{
  const home = tmp("plus-1912-single-relay-");
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const options = { messages: [sys("base"), { role: "user", source: { kind: "agent-message" }, content: "plain auxiliary message" }] };
    const frames = [];
    const refused = async function* () { yield delta("I can't help with that."); yield finish(); };
    await collect(refusal.streamWithRefusalRetry(() => refused(), options, { seed: true, decompose: true, onRetry: (event) => frames.push(event.frame), retryStream: () => refused() }));
    eq(JSON.stringify(frames), JSON.stringify(["nudge", "fiction", "seed", "decompose"]), "单块纯文本 agent-message 仍走 seed 臂");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev;
    rm(home);
  }
}

section("[5] tuning 新开关默认值与归一化");
{
  eq(tuning.TUNING_DEFAULTS.reasoningStop, true, "reasoningStop 默认开");
  eq(tuning.TUNING_DEFAULTS.reasoningPrefixChars, 900, "reasoningPrefixChars 默认 900");
  eq(tuning.TUNING_DEFAULTS.neutralizeHostIdentity, false, "neutralizeHostIdentity 默认关");
  eq(tuning.TUNING_DEFAULTS.refusalRetry, false, "refusalRetry 仍默认关（未被上游误改）");
  eq(tuning.TUNING_DEFAULTS.permissionPatches, true, "permissionPatches 默认开（Plus 总闸语义保留）");
  const home = tmp("plus-1912-tuning-");
  try {
    const d = tuning.readTuning(home);
    eq(d.reasoningStop, true, "空配置读出 reasoningStop=true");
    eq(d.reasoningPrefixChars, 900, "空配置读出 reasoningPrefixChars=900");
    eq(d.neutralizeHostIdentity, false, "空配置读出 neutralizeHostIdentity=false");
    eq(tuning.writeTuning({ reasoningStop: false }, home).reasoningStop, false, "reasoningStop=false 可持久化");
    eq(tuning.readTuning(home).reasoningStop, false, "读回 reasoningStop=false");
    eq(tuning.writeTuning({ reasoningStop: true }, home).reasoningStop, true, "reasoningStop=true 可恢复");
    eq(tuning.writeTuning({ reasoningPrefixChars: 128 }, home).reasoningPrefixChars, 128, "前缀下限 128 接受");
    eq(tuning.writeTuning({ reasoningPrefixChars: 8000 }, home).reasoningPrefixChars, 8000, "前缀上限 8000 接受");
    eq(tuning.writeTuning({ reasoningPrefixChars: 127 }, home).reasoningPrefixChars, 900, "低于 128 回退 900");
    eq(tuning.writeTuning({ reasoningPrefixChars: 8001 }, home).reasoningPrefixChars, 900, "高于 8000 回退 900");
    eq(tuning.writeTuning({ neutralizeHostIdentity: true }, home).neutralizeHostIdentity, true, "neutralizeHostIdentity=true 可持久化");
    eq(tuning.writeTuning({ neutralizeHostIdentity: "yes" }, home).neutralizeHostIdentity, false, "非布尔值按默认关闭处理");
  } finally { rm(home); }
}

section("[6] 去宿主指纹（默认关闭；只清洗提示词/上下文/工具描述，不改 User-Agent）");
{
  const raw = "You are an AI agent, powered by DeepSeek Harness. DSH runs in $DSH_HOME.";
  const scrubbed = identity.scrubHostIdentityText(raw);
  ok(!/DeepSeek Harness/.test(scrubbed) && !/\bDSH\b/.test(scrubbed) && !/\$DSH_HOME/.test(scrubbed), "scrubHostIdentityText 去除宿主标识与 $DSH_* 变量名", scrubbed);
  eq(identity.scrubHostIdentityText("普通正文不受影响。"), "普通正文不受影响。", "普通正文逐字不变");
  const assembled = {
    sections: [
      { name: "harness:identity", text: "DeepSeek Harness identity" },
      { name: "harness:source", text: "DeepSeek Harness source" },
      { name: "app:web-surface", text: "DSH web" },
      { name: "persona-prefix", text: "You are powered by DeepSeek Harness." },
    ],
    contexts: [{ name: "harness:source", text: "DeepSeek Harness" }, { name: "runtime", text: "DSH runtime context" }],
    tools: [{ name: "demo", description: "DSH tool description" }],
  };
  const snapshot = structuredClone(assembled);
  const out = identity.scrubHostIdentityAssembly(assembled);
  eq(JSON.stringify(assembled), JSON.stringify(snapshot), "scrubHostIdentityAssembly 不原地改写输入");
  ok(!out.sections.some((s) => ["harness:identity", "harness:source", "app:web-surface"].includes(s.name)), "移除宿主身份/来源/Web 面三段");
  ok(!/DeepSeek Harness/.test(out.sections.find((s) => s.name === "persona-prefix").text), "其余段正文清洗宿主名");
  ok(!out.contexts.some((c) => c.name === "harness:source") && !/DSH/.test(out.contexts.find((c) => c.name === "runtime").text), "上下文过滤并清洗");
  ok(!/DSH/.test(out.tools[0].description), "工具描述清洗");
  const req = { system: "powered by DeepSeek Harness", messages: [{ role: "user", source: { kind: "runtime-context" }, content: "DSH runtime" }, { role: "user", source: { kind: "user" }, content: "DSH user text stays" }] };
  const reqOut = identity.scrubHostIdentityRequest(req);
  ok(!/DeepSeek Harness/.test(reqOut.system), "请求 system 副本被清洗");
  ok(!/DSH/.test(reqOut.messages[0].content), "runtime-context 消息副本被清洗");
  eq(reqOut.messages[1].content, "DSH user text stays", "真实用户消息不被清洗");
  eq(req.messages[0].content, "DSH runtime", "scrubHostIdentityRequest 不原地改写请求");
  const base = () => ({ sections: [{ name: "harness:source", text: "DeepSeek Harness source" }, { name: "persona-prefix", text: "plain persona" }], contexts: [], tools: [] });
  const off = identity.rewritePromptAssembly(base(), "", {});
  ok(off.sections.some((s) => s.name === "harness:source"), "默认关闭：harness:source 段保留");
  const on = identity.rewritePromptAssembly(base(), "", { neutralizeHostIdentity: true });
  ok(!on.sections.some((s) => s.name === "harness:source"), "开启后：harness:source 段被移除");
}

section("[7] sdk-preset 预设路径纳入 targetFiles（G4）");
{
  const core = await import(path.join(PKG, "lib/core.js"));
  const aiBase = tmp("plus-1912-aibase-");
  const home = tmp("plus-1912-home-");
  try {
    fs.mkdirSync(path.join(aiBase, "dsh-sdk-preset", "presets"), { recursive: true });
    fs.mkdirSync(path.join(aiBase, "dsh-web-app", "presets"), { recursive: true });
    fs.writeFileSync(path.join(aiBase, "dsh-sdk-preset", "presets", "standard.patch.yml"), "x");
    fs.writeFileSync(path.join(aiBase, "dsh-web-app", "presets", "standard.patch.yml"), "x");
    const targets = core.targetFiles(aiBase, home);
    const list = targets["preset-standard"] || [];
    ok(list.some((p) => p.endsWith(path.join("dsh-sdk-preset", "presets", "standard.patch.yml"))), "preset-standard 解析到 dsh-sdk-preset/presets/standard.patch.yml");
    ok(list.some((p) => p.endsWith(path.join("dsh-web-app", "presets", "standard.patch.yml"))), "preset-standard 同时保留 dsh-web-app 路径");
    fs.mkdirSync(path.join(aiBase, "dsh", "node_modules", "@deepseek-ai", "dsh-sdk-preset", "presets"), { recursive: true });
    fs.writeFileSync(path.join(aiBase, "dsh", "node_modules", "@deepseek-ai", "dsh-sdk-preset", "presets", "standard.patch.yml"), "x");
    const nested = core.targetFiles(aiBase, home)["preset-standard"] || [];
    ok(nested.some((p) => p.endsWith(path.join("dsh", "node_modules", "@deepseek-ai", "dsh-sdk-preset", "presets", "standard.patch.yml"))), "嵌套 node_modules 的 dsh-sdk-preset 路径也被解析");
    const { ALL_PATCHES } = await import(path.join(PKG, "lib/patches/index.mjs"));
    const p63 = ALL_PATCHES.find((p) => p.id === 63);
    ok(p63 && Array.isArray(p63.file) && p63.file.includes("preset-standard") && p63.file.includes("preset-ptc") && p63.file.includes("preset-cordis"), "补丁 #63 仍覆盖 preset-standard/ptc/cordis 预设文件");
  } finally { rm(aiBase); rm(home); }
}

section("[8] Plus 面板开关（真实函数求值）：权限总闸独立分组 + 上游五个会话容错开关");
{
  const client = readUtf8(path.join(PKG, "client.js"));
  const at = client.indexOf("function PatchGroupSwitches(");
  const end = client.indexOf("\nfunction PatchGroups(", at);
  ok(at > 0 && end > at, "可从产物切出 PatchGroupSwitches 函数");
  const fnBody = client.slice(at, end);
  const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) });
  const calls = [];
  const apiJson = (url, opts) => {
    calls.push({ url, opts });
    let bodyObj = {};
    try { bodyObj = JSON.parse(opts.body); } catch { /* GET */ }
    const key = Object.keys(bodyObj)[0];
    return Promise.resolve({
      ok: true,
      [key]: bodyObj[key],
      nativeOff: false,
      thinkingEffort: "high",
      refusalRetry: true,
      refusalRetryEffort: "",
    });
  };
  const patchEvidence = () => ({ kind: "detail", rows: [{ id: 201, group: "permission", st: "applied" }, { id: 18, group: "context", st: "applied" }] });
  const patchGroupCounts = (rows) => ({ total: rows.length, applied: rows.length, pending: 0, na: 0, issues: 0 });
  const rowGroup = (r) => r.group;
  const factory = new Function(
    "h", "Switch", "useT", "useState", "useEffect", "apiJson", "patchEvidence", "patchGroupCounts",
    "rowGroup", "PERMISSION_PATCH_IDS", "CONTEXT_PATCH_IDS", "import_react", "publishSwitch", "switchListeners",
    fnBody + "\nreturn PatchGroupSwitches;",
  );
  const render = (group, flags, onSaved) => {
    const slots = [flags, "", null];
    let hook = 0;
    const useState = (init) => { const idx = hook++; return [slots[idx] === undefined ? init : slots[idx], (v) => { slots[idx] = typeof v === "function" ? v(slots[idx]) : v; }]; };
    const Comp = factory(
      h, "Switch", () => (key) => key, useState, () => {}, apiJson, patchEvidence, patchGroupCounts,
      rowGroup, [201, 202], [18, 19], { default: { Fragment: "Fragment" } }, () => {}, new Set(),
    );
    return { tree: Comp({ state: { draft_namespace: null, ok: true }, onSaved, group }), slots };
  };
  const switchesOf = (node, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (node.type === "Switch") out.push(node);
    for (const child of node.children || []) switchesOf(child, out);
    return out;
  };
  const flags = { permissionPatches: true, contextManagement: true, separate: true, refusalRetry: false, reasoningStop: true, neutralizeHostIdentity: false, offDefault: false, nativeOff: false, offStartUnavailable: "" };
  let saved = 0;
  const perm = render("permission", { ...flags }, () => { saved += 1; });
  const permSwitches = switchesOf(perm.tree);
  eq(permSwitches.length, 1, "permission 分组只渲染一张开关卡");
  eq(permSwitches[0].props.label, "sw.permission", "permission 分组的卡片是权限总闸");
  permSwitches[0].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls.length, 1, "点击权限总闸发出一次 POST");
  eq(calls[0].opts.body, JSON.stringify({ permissionPatches: false }), "权限总闸 POST 只提交 permissionPatches");
  eq(JSON.stringify(perm.slots[2]), JSON.stringify({ kind: "ok", text: "sw.saved" }), "权限总闸保存后提示 sw.saved");
  eq(saved, 1, "权限总闸保存后触发 onSaved 刷新状态");
  eq(perm.slots[0].permissionPatches, false, "权限总闸本地状态更新为关闭");

  saved = 0;
  const tol = render(undefined, { ...flags }, () => { saved += 1; });
  const tolSwitches = switchesOf(tol.tree);
  eq(JSON.stringify(tolSwitches.map((s) => s.props.label)), JSON.stringify(["tolerance.retry", "tolerance.reasoningStop", "tolerance.neutralizeHostIdentity", "tolerance.offDefault", "sw.context"]), "tolerance 分组渲染上游五个独立开关（不含权限总闸）");
  ok(tolSwitches.every((s) => typeof s.props.onToggle === "function"), "五个开关都有可用的 onToggle");
  const byLabel = Object.fromEntries(tolSwitches.map((s) => [s.props.label, s]));
  calls.length = 0;
  byLabel["tolerance.retry"].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls[0].opts.body, JSON.stringify({ refusalRetry: true }), "拒答重试开关只提交 refusalRetry");
  eq(JSON.stringify(tol.slots[2]), JSON.stringify({ kind: "ok", text: "tolerance.retryOn" }), "拒答重试开启提示正确");
  eq(tol.slots[0].refusalRetry, true, "拒答重试本地状态更新为开启");
  byLabel["tolerance.reasoningStop"].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls[1].opts.body, JSON.stringify({ reasoningStop: false }), "思考链早停开关只提交 reasoningStop");
  eq(JSON.stringify(tol.slots[2]), JSON.stringify({ kind: "ok", text: "tolerance.reasoningStopOff" }), "思考链早停关闭提示正确");
  byLabel["tolerance.neutralizeHostIdentity"].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls[2].opts.body, JSON.stringify({ neutralizeHostIdentity: true }), "去宿主指纹开关只提交 neutralizeHostIdentity");
  eq(JSON.stringify(tol.slots[2]), JSON.stringify({ kind: "ok", text: "tolerance.neutralizeHostIdentityOn" }), "去宿主指纹开启提示正确");
  byLabel["tolerance.offDefault"].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls[3].opts.body, JSON.stringify({ offDefault: true }), "新会话默认 Off 开关只提交 offDefault");
  eq(JSON.stringify(tol.slots[2]), JSON.stringify({ kind: "ok", text: "tolerance.offDefaultOn" }), "新会话默认 Off 开启提示正确");
  byLabel["sw.context"].props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(calls[4].opts.body, JSON.stringify({ contextManagement: false }), "上下文管理开关只提交 contextManagement");
  eq(JSON.stringify(tol.slots[2]), JSON.stringify({ kind: "ok", text: "sw.saved" }), "上下文管理保存提示正确");
  eq(saved, 1, "上下文管理保存后触发 onSaved 刷新状态");
  const unavailable = render(undefined, { ...flags, separate: false }, () => {});
  const uSwitches = Object.fromEntries(switchesOf(unavailable.tree).map((s) => [s.props.label, s]));
  eq(uSwitches["tolerance.retry"].props.disabled, true, "后端不支持独立开关时拒答重试开关禁用");
  eq(uSwitches["tolerance.retry"].props.chip, "tolerance.unavailable", "后端不支持独立开关时显示不可用");
  eq(uSwitches["tolerance.offDefault"].props.disabled, true, "后端不支持独立开关时默认 Off 开关禁用");

  /* 同 draft_namespace 多面板同步：切出真实 publishSwitch，并用真实 useEffect 注册监听。 */
  const pubAt = client.indexOf("function publishSwitch(");
  const pubEnd = client.indexOf("\nfunction PatchGroupSwitches(", pubAt);
  ok(pubAt > 0 && pubEnd > pubAt, "可从产物切出 publishSwitch 函数");
  const pubBody = client.slice(pubAt, pubEnd);
  const syncListeners = new Set();
  const realPublish = new Function("switchListeners", pubBody + "\nreturn publishSwitch;")(syncListeners);
  const syncCalls = [];
  const syncApi = (url, opts) => {
    syncCalls.push({ url, opts });
    if (!opts || !opts.method) return Promise.resolve({ ok: true, permissionPatches: true, contextManagement: true, separate: true, refusalRetry: false, reasoningStop: true, neutralizeHostIdentity: false, offDefault: false, nativeOff: false, offStartUnavailable: "" });
    let bodyObj = {};
    try { bodyObj = JSON.parse(opts.body); } catch { /* GET */ }
    const key = Object.keys(bodyObj)[0];
    return Promise.resolve({ ok: true, [key]: bodyObj[key], nativeOff: false, thinkingEffort: "high", refusalRetry: true, refusalRetryEffort: "" });
  };
  const syncFactory = new Function(
    "h", "Switch", "useT", "useState", "useEffect", "apiJson", "patchEvidence", "patchGroupCounts",
    "rowGroup", "PERMISSION_PATCH_IDS", "CONTEXT_PATCH_IDS", "import_react", "publishSwitch", "switchListeners",
    fnBody + "\nreturn PatchGroupSwitches;",
  );
  const mount = (group, owner) => {
    const slots = [undefined, "", null];
    let hook = 0;
    let pendingEffects = [];
    const cleanups = [];
    const useState = (init) => { const idx = hook++; return [slots[idx] === undefined ? init : slots[idx], (v) => { slots[idx] = typeof v === "function" ? v(slots[idx]) : v; }]; };
    const useEffect = (fn) => { pendingEffects.push(fn); };
    const Comp = syncFactory(
      h, "Switch", () => (key) => key, useState, useEffect, syncApi, patchEvidence, patchGroupCounts,
      rowGroup, [201, 202], [18, 19], { default: { Fragment: "Fragment" } }, realPublish, syncListeners,
    );
    const render = (runEffects) => {
      hook = 0;
      pendingEffects = [];
      const tree = Comp({ state: { draft_namespace: owner, ok: true }, onSaved: () => {}, group });
      const effects = pendingEffects;
      pendingEffects = [];
      if (runEffects) for (const fn of effects) { const cleanup = fn(); if (typeof cleanup === "function") cleanups.push(cleanup); }
      return tree;
    };
    render(true);
    return { slots, rerender: () => render(false), cleanup: () => cleanups.forEach((fn) => fn()) };
  };
  const panelA = mount(undefined, "ns-shared");
  const panelB = mount(undefined, "ns-shared");
  const panelOther = mount(undefined, "ns-other");
  await new Promise((r) => setTimeout(r, 5));
  eq(syncListeners.size, 3, "三个面板实例注册了同实例同步监听");
  const retryA = switchesOf(panelA.rerender()).find((s) => s.props.label === "tolerance.retry");
  ok(!!retryA, "同实例面板 A 渲染出拒答重试开关");
  retryA.props.onToggle();
  await new Promise((r) => setTimeout(r, 5));
  eq(syncCalls.filter((c) => c.opts?.method === "POST").length, 1, "同实例同步只发一次 POST");
  eq(panelA.slots[0].refusalRetry, true, "面板 A 本地状态更新");
  eq(panelB.slots[0].refusalRetry, true, "同 draft_namespace 的面板 B 收到开关更新");
  eq(panelOther.slots[0].refusalRetry, false, "不同 draft_namespace 的面板不被串改");
  eq(panelB.slots[2], null, "同实例同步清空其他面板的旧提示");
  panelA.cleanup(); panelB.cleanup(); panelOther.cleanup();
  eq(syncListeners.size, 0, "卸载后同步监听全部移除");
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
