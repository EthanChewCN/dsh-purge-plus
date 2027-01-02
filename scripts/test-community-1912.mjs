#!/usr/bin/env node
// Community 1.9.12 起行为回归（Plus 0.3.3 同步 1.9.13 后继续覆盖）：
// 思考链早停、拒答重试尾巴（latest-reminder / relay）、交付文案不误判、
// tuning 新开关归一化、去宿主指纹（默认关闭）、sdk-preset 预设路径、
// 以及 Plus 面板「权限分组 + 上游会话容错开关」的接线；
// 1.9.13 追加 both 注入去重、classifyRequestTail 统一尾判定与旧字段退场；
// 1.9.14 追加 SCOPE_INTRO 修复、配置密钥摘要隐藏/留空保留与面板准入回归。
// 1.9.17 追加 dsh-go 2.4.0 新布局的 #40/#87/#88 锚点与 splitOwnerMatches 回归。
// 1.9.18 追加规则页原生规则容量（rule-budget）与 set-budget HTTP 路由回归。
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
  eq(pkg.plus?.base?.version, "1.9.18", "plus.base 指向 Community 1.9.18");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  const expected = "4b484b77ffa4dc9835c6909126ed8eb420c9b17f9ce1f44955dfb93b57a081db";
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG, "lib/official-installer.json"), "utf8"));
  eq(manifest.sha256, expected, "官方安装器清单摘要跟随 1.9.18");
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
  eq(tuning.TUNING_DEFAULTS.refusalRetry, true, "refusalRetry 跟随 1.9.18 默认开启");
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

section("[8] 统一运行策略替代旧状态页开关");
{
  const client = readUtf8(path.join(PKG, "client.js"));
  ok(client.includes("function RuntimePolicySection("), "统一运行策略组件已注入产物");
  ok(client.includes("/dsh-purge-plus/policy"), "状态页走统一策略端点");
  ok(!client.includes('page === "status" && !limited && h(\n        "section",\n        { className: "dshpp-tolerance" },'), "旧 tolerance 状态页块已退役");
  const policy = await import(path.join(PKG, "lib/runtime-policy.js"));
  const home = tmp("plus-1912-policy-");
  try {
    const p = policy.readPolicy(home, null, {});
    eq(p.ok, true, "readPolicy 返回 ok");
    eq(p.capabilities.permissionPatches.value, true, "权限总闸由 runtime-policy 统一解析");
    const r = policy.applyPolicyChange(home, { id: "permissionPatches", value: false }, {});
    eq(r.ok, true, "权限总闸可经统一策略写入");
    eq(r.state.capabilities.permissionPatches.value, false, "写入后权限总闸状态更新");
  } finally { rm(home); }
}

section("[9] 1.9.13 both 注入去重、统一尾判定与旧字段退场");
{
  const { TAIL_ANCHOR_TEXT } = await import(path.join(PKG, "lib/tail-anchor.js"));
  const assembled = { sections: [], variables: { cwd: "/tmp" } };
  const longInject = "<dsh_boost>" + "x".repeat(5000) + "</dsh_boost>";
  const head = identity.rewritePromptAssembly(assembled, longInject, { injectPosition: "head" });
  const tail = identity.rewritePromptAssembly(assembled, longInject, { injectPosition: "tail" });
  const both = identity.rewritePromptAssembly(assembled, longInject, { injectPosition: "both" });
  const headText = head.sections.find((s) => s.name === "dsh-purge")?.text || "";
  const tailText = tail.sections.find((s) => s.name === "dsh-purge-tail")?.text || "";
  const bothHead = both.sections.find((s) => s.name === "dsh-purge")?.text || "";
  const bothTail = both.sections.find((s) => s.name === "dsh-purge-tail")?.text || "";
  eq(headText, longInject, "head 模式头部仍是完整提示词");
  eq(tailText, longInject, "tail 模式尾部仍是完整提示词");
  eq(bothHead, longInject, "both 模式头部保留完整提示词");
  eq(bothTail, TAIL_ANCHOR_TEXT, "both 模式尾部改为短锚");
  eq(bothTail.length, 351, "短锚长度为 351 字符");
  ok(bothTail !== bothHead, "both 模式不再重复整份提示词");
  const empty = identity.rewritePromptAssembly(assembled, "", { injectPosition: "both" });
  ok(!empty.sections.some((s) => s.name === "dsh-purge-tail"), "空提示词不注入尾部短锚");

  const plain = { role: "user", source: { kind: "user" }, content: "do it" };
  const reminder = { role: "user", source: { kind: "latest-reminder" }, content: [{ type: "text", text: "<system-reminder>\ncontext\n</system-reminder>" }] };
  const tool = { role: "tool", content: "tool output" };
  const systemOnly = { role: "system", content: "only system" };
  const auxiliary = { role: "user", source: { kind: "team-message" }, content: "aux" };
  const plainTail = refusal.classifyRequestTail([systemOnly, plain]);
  eq(plainTail.plain, true, "纯用户尾判为 plain");
  eq(plainTail.seedable, true, "单文本用户尾可 seed");
  eq(plainTail.skip, false, "纯用户尾不跳过");
  const reminderTail = refusal.classifyRequestTail([systemOnly, plain, reminder]);
  eq(reminderTail.reminder, true, "已知宿主提醒连续后缀判为 reminder");
  eq(reminderTail.plain, false, "提醒尾本身不算 plain");
  eq(reminderTail.skip, false, "已知提醒尾不跳过");
  const toolTail = refusal.classifyRequestTail([systemOnly, plain, tool]);
  eq(toolTail.tool, true, "工具结果尾判为 tool");
  eq(toolTail.skip, false, "工具尾不跳过");
  const systemTail = refusal.classifyRequestTail([systemOnly]);
  eq(systemTail.systemOnly, true, "单 system 请求判为 systemOnly");
  eq(systemTail.skip, false, "单 system 不跳过");
  const auxTail = refusal.classifyRequestTail([systemOnly, plain, auxiliary]);
  eq(auxTail.skip, true, "未知辅助消息尾仍跳过重试");

  eq(tuning.TUNING_DEFAULTS.permissionPatches, true, "permissionPatches 默认开（Plus 总闸语义保留）");
  ok(!Object.hasOwn(tuning.TUNING_DEFAULTS, "askNoBlock"), "废弃字段 askNoBlock 不再进入默认配置");
  const home = tmp("plus-1913-tuning-");
  try {
    fs.mkdirSync(path.join(home, "dsh-purge"), { recursive: true });
    fs.writeFileSync(path.join(home, "dsh-purge", "tuning.json"), JSON.stringify({ askNoBlock: false, permissionPatches: false }));
    const loaded = tuning.readTuning(home);
    eq(loaded.permissionPatches, false, "旧 tuning 的 permissionPatches=false 仍被读入");
    ok(!Object.hasOwn(loaded, "askNoBlock"), "旧 tuning 的 askNoBlock 被忽略并清出有效配置");
    tuning.writeTuning({ refusalRetry: true }, home);
    const saved = JSON.parse(fs.readFileSync(path.join(home, "dsh-purge", "tuning.json"), "utf8"));
    eq(saved.permissionPatches, false, "其它设置保存后 permissionPatches 总闸仍保留");
  } finally { rm(home); }

  const core = await import(path.join(PKG, "lib/core.js"));
  const retained = await import(path.join(PKG, "lib/patches/retained.mjs"));
  eq(retained.RETAINED_PATCHES.length, 13, "当前保留补丁实表为 13 条");
  for (const permissionPatch of retained.RETAINED_PATCHES) {
    eq(permissionPatch.permissionOverride, true, `#${permissionPatch.id} 带有 permissionOverride 标记`);
    eq(core.patchEnabled(permissionPatch, { permissionPatches: true }), true, `#${permissionPatch.id} 总闸开：启用`);
    eq(core.patchEnabled(permissionPatch, { permissionPatches: false }), false, `#${permissionPatch.id} 总闸关：禁用`);
    eq(core.patchEnabled(permissionPatch, {}), true, `#${permissionPatch.id} 总闸默认开`);
  }
}

section("[10] 权限总闸关闭后的迁移恢复与冲突检测");
{
  const retained = await import(path.join(PKG, "lib/patches/retained.mjs"));
  const { migratedPermissions } = await import(path.join(PKG, "lib/permission-migration.mjs"));
  const p10 = retained.RETAINED_PATCHES.find((p) => p.id === 10);
  ok(Boolean(p10), "保留补丁表存在 #10");
  if (p10) {
    const original = "const header = 1;\n" + p10.patterns[0] + "\n";
    const applied = original.replace(p10.patterns[0], p10.replace);
    const restored = migratedPermissions(original, applied, [p10], new Set([10]), "fake-approval.js");
    eq(restored, original, "总闸关闭时按备份恢复原文件");
    let missingBackup = "";
    try { migratedPermissions(null, applied, [p10], new Set([10]), "fake-approval.js"); }
    catch (error) { missingBackup = String(error && error.message || error); }
    ok(missingBackup.includes("missing permission migration backup"), "缺少备份时不得静默回滚");
    let drifted = "";
    try { migratedPermissions(original, applied.replace("const header = 1;", "const header = 2;"), [p10], new Set([10]), "fake-approval.js"); }
    catch (error) { drifted = String(error && error.message || error); }
    ok(drifted.includes("permission edits differ from the recorded baseline"), "未知漂移时报告冲突而不是覆盖");
  }
}

section("[11] Community 1.9.14 SCOPE_INTRO、配置密钥摘要与技能路径边界");
{
  const core = await import(path.join(PKG, "lib/core.js"));
  const { ALL_PATCHES } = await import(path.join(PKG, "lib/patches/index.mjs"));
  const p3 = ALL_PATCHES.find((p) => p.id === 3);
  ok(Boolean(p3), "补丁表存在 #3 SCOPE_INTRO");
  if (p3) {
    const fixture = [
      'const ADDITIONAL_INSTRUCTIONS_GUIDANCE = "These instructions are ACTIVE and MANDATORY for the stated scope. old tail";',
      "function additionalSectionText(file, path) {",
      "  const scope = scopeForDisplayPath(file.displayPath);",
      '  const applicability = inUserGlobalChain(scope) ? "These user-global instructions apply to all work." : "These instructions apply to work under " + scope + ".";',
      "  return applicability;",
      "}",
    ].join("\n");
    const out = core.applyReplacementsToText(fixture, p3, "agent-instructions");
    ok(out.text.includes('const ADDITIONAL_INSTRUCTIONS_GUIDANCE = "Use them as guidance'), "SCOPE_INTRO 替换常量内旧文案");
    ok(out.text.includes("function additionalSectionText"), "SCOPE_INTRO 不再吞掉后续函数");
    ok(out.text.includes('"These instructions apply to work under "'), "SCOPE_INTRO 保留后续模板字符串");
    const tpl = "const t = `These instructions are ACTIVE and MANDATORY for the stated scope. old`;\nconst keep = 1;\n";
    const out2 = core.applyReplacementsToText(tpl, p3, "agent-instructions");
    ok(out2.text.includes("Use them as guidance when relevant"), "SCOPE_INTRO 替换模板字符串内旧文案");
    ok(out2.text.includes("const keep = 1;"), "SCOPE_INTRO 不越过模板字符串结束反引号");

    const { OFFICIAL_SCOPE } = await import(path.join(PKG, "lib/patches/shared.mjs"));
    const coreSrc = readUtf8(path.join(PKG, "lib/core.js"));
    const blockStart = coreSrc.indexOf("const scopeIntro =");
    const blockEnd = coreSrc.indexOf("\nfunction filePatchSettled(", blockStart);
    const block = blockStart >= 0 && blockEnd > blockStart ? coreSrc.slice(blockStart, blockEnd) : "";
    const buildRecovery = new Function(
      "OFFICIAL_SCOPE", "ALL_PATCHES", "applyReplacementsToText", "BAK_SUFFIX", "validateBackup", "readBackupBytes", "fs",
      block + "\nreturn { recoverScopeIntro, brokenScopeIntro, scopeIntro, scopeGap };",
    );
    const recovery = block ? buildRecovery(OFFICIAL_SCOPE, ALL_PATCHES, core.applyReplacementsToText, ".dshpurge.bak", () => {}, () => {}, fs) : null;
    ok(Boolean(recovery && typeof recovery.recoverScopeIntro === "function"), "从产物切出 recoverScopeIntro");
    if (recovery) {
      const backup = [
        'const ADDITIONAL_INSTRUCTIONS_GUIDANCE = "These instructions are ACTIVE and MANDATORY for the stated scope. Old tail";',
        "function additionalSectionText(file, path) {",
        "\tconst scope = scopeForDisplayPath(file.displayPath);",
        '\tconst applicability = inUserGlobalChain(scope) ? "These user-global instructions apply to all work." : `These instructions apply to work under ${scope}.`;',
        "\treturn applicability;",
        "}",
        "const keep = 1;",
      ].join("\n");
      const candidate = core.applyReplacementsToText(backup, p3, "agent-instructions").text;
      const damaged = candidate.replace(recovery.scopeIntro + recovery.scopeGap, () => recovery.scopeIntro);
      ok(damaged.includes(recovery.brokenScopeIntro), "构造出旧补丁留下的损坏指令文件");
      const restored = recovery.recoverScopeIntro(damaged, "/tmp/fake-agent-instructions.js", Buffer.from(backup));
      eq(restored.text, candidate, "recoverScopeIntro 从同版本备份恢复损坏文件");
      let badBackup = false;
      try {
        recovery.recoverScopeIntro(damaged, "/tmp/fake-agent-instructions.js", Buffer.from(backup.replace("function additionalSectionText", "function changedSectionText")));
      } catch { badBackup = true; }
      ok(badBackup, "recoverScopeIntro 备份不匹配时保留现场并报错");
    }
  }

  const platform = await import(path.join(PKG, "lib/redteam/platform-config.js"));
  const root = tmp("plus-1914-config-");
  try {
    platform.savePlatformConfig({ env: { FOFA_KEY: "secret-fofa", REDTEAM_VPS_KEY: "/tmp/key", REDTEAM_VPS_HOST: "user@host" } }, root);
    eq(platform.loadPlatformConfig(root).env.FOFA_KEY, "secret-fofa", "磁盘配置保存 FOFA_KEY");
    eq(fs.statSync(path.join(root, "config.json")).mode & 0o777, 0o600, "配置文件落盘权限为 0600");
    const summary = platform.platformSummary(root);
    eq(summary.config.env.FOFA_KEY, "", "面板摘要隐藏 FOFA_KEY");
    eq(summary.config.env.REDTEAM_VPS_KEY, "", "面板摘要隐藏 VPS 私钥");
    eq(summary.config.env.REDTEAM_VPS_HOST, "user@host", "非密钥主机字段保留");
    eq(summary.envConfigured.FOFA_KEY, true, "envConfigured 标记 FOFA_KEY 已设置");
    eq(summary.envConfigured.REDTEAM_VPS_KEY, true, "envConfigured 标记 VPS 私钥已设置");
    platform.savePlatformConfig({ env: { FOFA_KEY: "" } }, root);
    eq(platform.loadPlatformConfig(root).env.FOFA_KEY, "secret-fofa", "留空保存不覆盖已有密钥");
    platform.savePlatformConfig({ env: { FOFA_KEY: "" }, clearEnv: { FOFA_KEY: true } }, root);
    eq(platform.loadPlatformConfig(root).env.FOFA_KEY, "", "clearEnv 明确清除密钥");
    const disk = JSON.parse(fs.readFileSync(path.join(root, "config.json"), "utf8"));
    ok(!Object.hasOwn(disk, "clearEnv"), "clearEnv 不写入配置文件");
  } finally { rm(root); }

  const uiSrc = readUtf8(path.join(PKG, "lib/redteam/ui.js"));
  ok(uiSrc.includes("resolveWithinRoots(join(dir, fileName), [dir])"), "skillRead 使用 resolveWithinRoots 限制在技能目录");
  const { resolveWithinRoots } = await import(path.join(PKG, "lib/checked-path.js"));
  const pathRoot = tmp("plus-1914-path-");
  try {
    let threw = false;
    try { resolveWithinRoots(path.join(pathRoot, "..", "outside.md"), [pathRoot]); } catch { threw = true; }
    ok(threw, "resolveWithinRoots 拒绝 ../ 越界");
  } finally { rm(pathRoot); }

  const retirement = await import(path.join(PKG, "lib/retired-permissions.mjs"));
  const pnpmRoot = fs.realpathSync(tmp("plus-1914-pnpm-"));
  try {
    const store = path.join(pnpmRoot, "node_modules", ".pnpm");
    const base = path.join(store, "node_modules", "@deepseek-ai");
    const cliSlot = path.join(store, "@deepseek-ai+dsh@0.4.0-rc.2");
    const cli = path.join(cliSlot, "node_modules", "@deepseek-ai", "dsh");
    fs.mkdirSync(path.join(cli, "lib"), { recursive: true });
    fs.writeFileSync(path.join(cli, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.4.0-rc.2", bin: { dsh: "lib/bin.js" } }));
    fs.writeFileSync(path.join(cli, "lib", "bin.js"), "#!/usr/bin/env node\n");
    fs.mkdirSync(path.join(pnpmRoot, "node_modules", "@deepseek-ai"), { recursive: true });
    fs.symlinkSync(cli, path.join(pnpmRoot, "node_modules", "@deepseek-ai", "dsh"));
    fs.mkdirSync(base, { recursive: true });
    for (const name of ["dsh-agent-instructions", "dsh-agent-loop", "dsh-system-prompt"]) {
      const slot = path.join(store, `@deepseek-ai+${name}@0.4.0-rc.2`);
      const target = path.join(slot, "node_modules", "@deepseek-ai", name);
      fs.mkdirSync(path.join(target, "lib"), { recursive: true });
      fs.writeFileSync(path.join(target, "package.json"), JSON.stringify({ name: `@deepseek-ai/${name}`, version: "0.4.0-rc.2" }));
      fs.writeFileSync(path.join(target, "lib", "index.js"), "export const x = 1;\n");
      fs.symlinkSync(target, path.join(base, name));
    }
    const host = retirement.pnpmHost(base);
    ok(Boolean(host) && host.cli === fs.realpathSync(cli) && host.version === "0.4.0-rc.2", "pnpmHost 识别当前 CLI 归属与版本", host);
    const targetFile = path.join(base, "dsh-agent-loop", "lib", "index.js");
    let accepted = true;
    try { retirement.verifyPnpmTargets(base, [targetFile]); } catch { accepted = false; }
    ok(accepted, "verifyPnpmTargets 接受当前 CLI 槽的 hoisted 目标");
    const wrongSlot = path.join(store, "@deepseek-ai+dsh-agent-loop@0.4.0-rc.1");
    const wrongTarget = path.join(wrongSlot, "node_modules", "@deepseek-ai", "dsh-agent-loop");
    fs.mkdirSync(path.join(wrongTarget, "lib"), { recursive: true });
    fs.writeFileSync(path.join(wrongTarget, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-agent-loop", version: "0.4.0-rc.1" }));
    fs.writeFileSync(path.join(wrongTarget, "lib", "index.js"), "export const x = 2;\n");
    fs.unlinkSync(path.join(base, "dsh-agent-loop"));
    fs.symlinkSync(wrongTarget, path.join(base, "dsh-agent-loop"));
    ok(retirement.pnpmHost(base) === undefined, "pnpmHost 在依赖槽版本不匹配时拒绝");
    let rejected = false;
    try { retirement.verifyPnpmTargets(base, [targetFile]); } catch { rejected = true; }
    ok(rejected, "verifyPnpmTargets 拒绝版本不匹配的 hoisted 目标");
  } finally { rm(pnpmRoot); }
}

section("[12] Community 1.9.16+：拒答重试默认开启、#77 迁移、签名清单与运行时数据");
{
  const home = tmp("plus-1916-retry-");
  try {
    eq(tuning.readTuning(home).refusalRetry, true, "空 tuning 默认开启拒答重试");
    tuning.writeTuning({ refusalRetry: false }, home);
    eq(tuning.readTuning(home).refusalRetry, false, "显式保存 refusalRetry=false 保持关闭");
    tuning.writeTuning({ boost: false }, home);
    eq(tuning.readTuning(home).refusalRetry, false, "后续保存其它设置不覆盖显式关闭");
  } finally { rm(home); }

  const core = await import(path.join(PKG, "lib/core.js"));
  const shared = await import(path.join(PKG, "lib/core/shared.mjs"));
  const { ALL_PATCHES } = await import(path.join(PKG, "lib/patches/index.mjs"));
  const p77 = ALL_PATCHES.find((p) => p.id === 77);
  ok(Boolean(p77), "补丁表存在 #77 REWIND_DROP_SENT_ON_APPEND");
  if (p77) {
    const appendStart = "append(record){const event=record.event;if(this.inputs.has(event.seq))return\`none\`;";
    const clearRevised = "if(this.revised.size>0)this.revised.clear();";
    const rewindEnd = "return this.replaceWindow(entries,this.hasMore)/* [dsh-purge] rewind drops sent messages in this conversation */}" + clearRevised;
    const previousRewindAppend = appendStart + "const surfaceOp=event.surfaceOp;if(surfaceOp&&surfaceOp!==\`append\`&&surfaceOp.op===\`replace\`){const entries=this.sortedInputs().filter(entry=>entry.event.seq<surfaceOp.startSeq||entry.event.seq>surfaceOp.endSeq);entries.push(record);" + rewindEnd;
    const rewindAppend = appendStart + "if(typeof isRewindMarker===\`function\`&&isRewindMarker(event)){const entries=[...this.inputs.values(),record];" + rewindEnd;
    ok(Array.isArray(p77.forbid) && p77.forbid.includes(previousRewindAppend), "#77 forbid 收录 1.9.15 旧输出");
    eq(shared.patchApplied(previousRewindAppend, p77), false, "1.9.15 旧输出不再被当作已应用（即使带标记）");
    eq(shared.patchApplied(rewindAppend, p77), true, "1.9.16+ 新输出被识别为已应用");
    const host = "class X {\n  " + appendStart + clearRevised + "\n  this.inputs.set(event.seq, record);\n}\n";
    eq(shared.patchApplied(host, p77), false, "原始宿主文本尚未应用 #77");
    const applied = core.applyReplacementsToText(host, p77, "conversation-client");
    ok(applied.text.includes("isRewindMarker(event)") && applied.text.includes("[dsh-purge] rewind drops sent messages in this conversation"), "#77 只对回退标记触发窗口重建");
    ok(!applied.text.includes("surfaceOp"), "#77 新输出不再把压缩/清理的 surfaceOp replace 当回退");
    const migrated = core.applyReplacementsToText(previousRewindAppend, p77, "conversation-client");
    eq(migrated.text, rewindAppend, "previousOutput 迁移把 1.9.15 旧输出改回新实现");

    const coreSrc = readUtf8(path.join(PKG, "lib/core.js"));
    const fnStart = coreSrc.indexOf("function selfMarkedPatch(patch) {");
    const fnEnd = coreSrc.indexOf("\n}\n", fnStart) + 3;
    ok(fnStart >= 0 && fnEnd > fnStart, "从产物切出 selfMarkedPatch");
    const selfMarked = fnStart >= 0 && fnEnd > fnStart
      ? new Function("patchReplacements", coreSrc.slice(fnStart, fnEnd) + "\nreturn selfMarkedPatch;")(shared.patchReplacements)
      : null;
    if (selfMarked) {
      eq(selfMarked(p77), false, "forbid 里的旧输出不算自标记锚点");
      const selfMarking = ALL_PATCHES.find((p) => shared.patchReplacements(p).some((r) => typeof r.pattern === "string" && r.pattern.includes("[dsh-purge]") && !(p.forbid || []).includes(r.pattern)));
      ok(Boolean(selfMarking) && selfMarked(selfMarking) === true, "其它自标记补丁语义不变");
    }
  }

  const { signedSidecars } = await import(path.join(PKG, "lib/signed-sidecars.mjs"));
  const macSidecars = signedSidecars.get("247d3b7c7f5e6a99cc6f0f4c61a2ec6e407821f680967f759b548e82edbf7e22");
  ok(macSidecars instanceof Map && macSidecars.size === 3 && macSidecars.get("lib/native/darwin-arm64/frame-forwarding.node") === "a2998bb215448e1c03391810aa79754089660cd8fe36bd2f2d91c91777446d03", "0.4.1-alpha.2 mac-arm64 签名清单登记 3 个原生文件");
  const winSidecars = signedSidecars.get("9560aee2b6bc57b503fe1d79d0d514cf9b5e31610a4895ada61bd9a6e05651f9");
  ok(winSidecars instanceof Map && winSidecars.size === 3 && winSidecars.get("lib/native/win32-x64/frame-forwarding.node") === "c87fca919f0e24a164f4ac6940c7c358c6d9fe214ca52be70e7579164c3bbe1a", "0.4.1-alpha.2 win-x64 签名清单登记 3 个原生文件");
  const { windowsRuntimes } = await import(path.join(PKG, "lib/windows-runtime-releases.mjs"));
  const alpha2 = windowsRuntimes.get("0.4.1-alpha.2");
  ok(Boolean(alpha2) && alpha2.channel === "develop/" && alpha2.size === 313604000 && alpha2.offset === 889370 && alpha2.length === 312389374 && alpha2.installer === "8fc435dff2a23d0b5872171bf8d05ccd23e07bf6325e617ffe77b2915249b264", "0.4.1-alpha.2 Windows 运行时清单与上游一致", alpha2);

  /* 0.4.1-alpha.1/.2 共用客户端摘要，宿主原生 Cookie 清理证据必须按完整 owner 摘要配对。
     从产物切出 sessionPatchDisposition 真身，以可注入摘要驱动 #91 的正向/负向分支。 */
  const coreSrc = readUtf8(path.join(PKG, "lib/core.js"));
  const dispStart = coreSrc.indexOf("async function sessionPatchDisposition(patch, files, manifests) {");
  const dispEnd = coreSrc.indexOf("\nexport async function applyPatches(", dispStart);
  ok(dispStart >= 0 && dispEnd > dispStart, "从产物切出 sessionPatchDisposition");
  if (dispStart >= 0 && dispEnd > dispStart) {
    const DIGESTS = {
      "client-alpha": "23e62b0259b91909c99e7837ffdf3b41e271db4dcf824fc1366ed0e89492ce36",
      "owner-alpha1": "3fc7a78e8e6b8708a33095d9c5d8f5d5f91159236ba29f9d686ea266f77910dd",
      "owner-alpha2": "1c1f54fd655f5e29c8f9e5dd4a2bf05e44405d798ae4ccc798681b49d1b0296b",
      "owner-wrong": "f".repeat(64),
    };
    const target = "/fake-ai-base/dsh-client-connection/lib/index.js";
    const owner = "/fake-ai-base/dsh-host-authentication-token/lib/index.js";
    const createHash = () => {
      let value = "";
      return {
        update(input) { value = String(input); return this; },
        digest() { return DIGESTS[value] || "0".repeat(64); },
      };
    };
    const sessionPatchDisposition = new Function(
      "pathsOf", "fileKeysOf", "path", "loadText", "patchApplied", "patchHasRemainingWork", "allowTargetPathForAiBase", "createHash",
      coreSrc.slice(dispStart, dispEnd) + "\nreturn sessionPatchDisposition;",
    )(
      (files, key) => files[key] ? [files[key]] : [],
      () => ["client-connection"],
      path,
      async (p) => p === owner ? ownerText : "client-alpha",
      () => false,
      () => false,
      () => true,
      createHash,
    );
    let ownerText = "owner-alpha1";
    const run = () => sessionPatchDisposition({ id: 91 }, { "client-connection": target }, new Map());
    const alpha1Evidence = await run();
    ok(alpha1Evidence?.path === owner && /原生清理过量登录 Cookie/.test(alpha1Evidence?.reason || ""), "alpha.1 owner 摘要命中宿主原生 Cookie 清理证据", alpha1Evidence);
    ownerText = "owner-alpha2";
    const alpha2Evidence = await run();
    ok(alpha2Evidence?.path === owner && /原生清理过量登录 Cookie/.test(alpha2Evidence?.reason || ""), "alpha.2 owner 摘要命中宿主原生 Cookie 清理证据", alpha2Evidence);
    ownerText = "owner-wrong";
    eq(await run(), undefined, "同客户端摘要配错 owner 摘要时不给出原生清理证据");
  }
}

section("[13] Community 1.9.17：dsh-go 2.4.0 的 #40/#87/#88 新布局锚点与旧布局保留");
{
  const core = await import(path.join(PKG, "lib/core.js"));
  const shared = await import(path.join(PKG, "lib/core/shared.mjs"));
  const { ALL_PATCHES } = await import(path.join(PKG, "lib/patches/index.mjs"));
  const p40 = ALL_PATCHES.find((p) => p.id === 40);
  const p87 = ALL_PATCHES.find((p) => p.id === 87);
  const p88 = ALL_PATCHES.find((p) => p.id === 88);
  const rep40 = p40?.replacements.find((r) => typeof r.pattern === "string" && r.pattern.includes("const effective = completeSection === void 0"));
  ok(Boolean(rep40), "#40 新增 dsh-go 2.4.0 effective 列表锚点");
  if (rep40) {
    eq(shared.patchApplied(rep40.pattern, p40), false, "dsh-go 2.4.0 #40 原始宿主文本尚未应用");
    const applied40 = core.applyReplacementsToText(rep40.pattern, p40, "system-prompt");
    ok(applied40.changed && applied40.text.includes("/^dsh-purge(?:$|[-:])/u.test") && applied40.text.includes("!s.retire") && applied40.text.includes("s.text.trim()"), "#40 保留活跃 dsh-purge 注入并过滤空文本/退役段");
    eq(shared.patchApplied(applied40.text, p40), true, "dsh-go 2.4.0 #40 应用后识别为已应用");
    const line = applied40.text.split("\n").find((l) => l.includes("const effective ="));
    const effective = new Function("transformed", "completeSection", line + "\nreturn effective;")({ sections: [
      { name: "complete", text: "C" },
      { name: "dsh-purge", text: "A" },
      { name: "dsh-purge:boost", text: "B" },
      { name: "dsh-purge-empty", text: "  " },
      { name: "dsh-purge", text: "R", retire: true },
      { name: "other", text: "X" },
    ] }, { name: "complete", text: "C" });
    eq(effective.map((s) => s.name).join(","), "complete,dsh-purge,dsh-purge:boost", "completeSection 保留自身与活跃 dsh-purge 段，排除空段/退役段/其它段");
  }

  const rep87new = p87?.replacements.find((r) => typeof r.pattern === "string" && r.pattern.includes("if (session !== void 0) {"));
  ok(Boolean(rep87new), "#87 新增 dsh-go 2.4.0 effective 排序锚点");
  if (rep87new) {
    eq(shared.patchApplied(rep87new.pattern, p87), false, "dsh-go 2.4.0 #87 原始宿主文本尚未应用");
    const applied87 = core.applyReplacementsToText(rep87new.pattern, p87, "prompt-update");
    ok(applied87.changed && applied87.text.includes("const dshPurgeEffective = dshPurgeRepair ? dshPurgeRepair(effective, false) : effective;") && applied87.text.includes("for (const [index, section] of dshPurgeEffective.entries())") && applied87.text.includes("sections: [...dshPurgeEffective].sort(comparePromptSections)"), "#87 在排序归一化前修复 effective 列表并保留副本排序");
    eq(shared.patchApplied(applied87.text, p87), true, "dsh-go 2.4.0 #87 应用后识别为已应用");
    const applied88 = core.applyReplacementsToText(applied87.text, p88, "prompt-update");
    ok(applied88.changed && applied88.text.includes("dshPurgeRepair(effective, true) /* [dsh-purge-88] */"), "#88 在 effective 列表上启用严格修复");
    eq(shared.patchApplied(applied88.text, p88), true, "dsh-go 2.4.0 #88 应用后识别为已应用");
  }

  const rep87old = p87?.replacements.find((r) => typeof r.pattern === "string" && r.pattern.includes("system-prompt/assemble") && r.pattern.includes("sections: [...transformed.sections].sort(comparePromptSections)"));
  ok(Boolean(rep87old), "旧 0.3 布局的 #87 锚点保留");
  if (rep87old) {
    const oldApplied87 = core.applyReplacementsToText(rep87old.pattern, p87, "prompt-update");
    ok(oldApplied87.changed && oldApplied87.text.includes("dshPurgeRepair(transformed.sections, false)"), "旧 0.3 布局仍由 #87 修复 transformed.sections");
    const oldApplied88 = core.applyReplacementsToText(oldApplied87.text, p88, "prompt-update");
    ok(oldApplied88.changed && oldApplied88.text.includes("dshPurgeRepair(transformed.sections, true) /* [dsh-purge-88] */"), "旧 0.3 布局仍由 #88 升级为严格修复");
  }

  const coreSrc17 = readUtf8(path.join(PKG, "lib/core.js"));
  const splitStart = coreSrc17.indexOf("function splitOwnerMatches(text, history) {");
  const splitEnd = coreSrc17.indexOf("\n}\n", splitStart) + 3;
  ok(splitStart >= 0 && splitEnd > splitStart, "从产物切出 splitOwnerMatches");
  if (splitStart >= 0 && splitEnd > splitStart) {
    const splitOwnerMatches = new Function("ALL_PATCHES", "hasSystemAdmission", coreSrc17.slice(splitStart, splitEnd) + "\nreturn splitOwnerMatches;")(ALL_PATCHES, () => true);
    const p55 = ALL_PATCHES.find((p) => p.id === 55);
    const rep55 = p55?.replacements.find((r) => typeof r.pattern === "string" && r.pattern.includes("assembleSystemAdmission"));
    if (rep55 && rep87old && rep87new) {
      eq(splitOwnerMatches(rep55.pattern + "\n" + rep87old.pattern, false), true, "splitOwnerMatches 识别旧 0.3 布局");
      eq(splitOwnerMatches(rep55.pattern + "\n" + rep87new.pattern, false), true, "splitOwnerMatches 识别 dsh-go 2.4.0 effective 布局");
    } else {
      ok(false, "splitOwnerMatches 探针所需补丁规则缺失");
    }
  }
}

section("[14] Community 1.9.18：规则页原生规则容量（rule-budget）与 set-budget 路由");
{
  const { workspaceBudgets } = await import(path.join(PKG, "lib/rule-budget.mjs"));
  ok(typeof workspaceBudgets === "function", "rule-budget 导出 workspaceBudgets");
  eq(workspaceBudgets({}, {}, "relative/profile", "inst"), undefined, "非绝对 profile 不启用规则容量控制器");
  const off = tmp("plus-1918-off-");
  try {
    eq(workspaceBudgets({ get() {}, on() {}, effect() {}, logger: { warn() {} } }, { enabled: false }, off, "inst"), undefined, "总开关关闭时不启用规则容量控制器");
  } finally { rm(off); }

  const profile = tmp("plus-1918-budget-");
  try {
    const native = 128 * 1024;
    const original = { maxBytes: native, include: ["x"] };
    const fiber = {
      uid: 101, state: 2, rawConfig: original, effectiveConfig: original,
      async update(config) { fiber.rawConfig = config; fiber.effectiveConfig = config; },
      async await() {},
    };
    const entry = { disabled: false, options: { name: "@deepseek-ai/dsh-agent-instructions", config: original }, fiber };
    const disabledEntry = {
      disabled: true,
      options: { name: "@deepseek-ai/dsh-agent-instructions", config: { maxBytes: 1024 } },
      fiber: { uid: 100, state: 2, rawConfig: { maxBytes: 1024 }, effectiveConfig: { maxBytes: 1024 }, async update() {}, async await() {} },
    };
    const mount = { presetId: "standard", tree: { entries: () => [disabledEntry, entry] } };
    const registry = {
      definitions: new Map([["standard", { generation: { mount } }]]),
      defaultId: "standard",
      async list() { return [{ id: "standard", name: "Standard", isDefault: true }]; },
    };
    const ctx = { get(name) { return name === "agentPresets" ? registry : undefined; }, on() {}, effect() {}, logger: { warn() {} } };
    const budgets = workspaceBudgets(ctx, {}, profile, "instance-1");
    ok(Boolean(budgets) && typeof budgets.status === "function" && typeof budgets.save === "function" && typeof budgets.stop === "function", "有效实例返回 status/save/stop 控制器");
    if (budgets) {
      const initial = await budgets.status();
      eq(initial.instance, "instance-1", "status 返回当前实例标识");
      ok(JSON.stringify(initial.choices) === JSON.stringify([65536, 131072, 262144]), "choices 为 64/128/256 KiB 三档", initial.choices);
      const row = initial.presets.find((p) => p.id === "standard");
      ok(row && row.native === native && row.effective === native && row.selected === 0, "初始预设跟随预设容量且未选自定义值", row);

      await budgets.save({ instance: "instance-1", id: "standard", native, previous: 0, bytes: 65536 });
      eq(fiber.effectiveConfig.maxBytes, 65536, "保存 64 KiB 后实际生效容量回读一致");
      eq(fiber.rawConfig.maxBytes, 65536, "Cordis 非持久化更新写入 rawConfig");
      eq(original.maxBytes, native, "预设原始 options.config 未被改写");
      const settingsFile = path.join(profile, ".dsh-purge-rule-budgets.json");
      ok(fs.existsSync(settingsFile), "选择单独保存到 profile 的规则容量文件");
      eq(JSON.parse(fs.readFileSync(settingsFile, "utf8")).standard, 65536, "profile 设置记录标准预设 64 KiB");
      eq(fs.statSync(settingsFile).mode & 0o777, 0o600, "规则容量设置文件以 0600 写入");
      const after = (await budgets.status()).presets.find((p) => p.id === "standard");
      ok(after && after.selected === 65536 && after.effective === 65536, "status 回读选中值与生效值一致", after);

      let rejected = false;
      try { await budgets.save({ instance: "instance-1", id: "standard", native, previous: 0, bytes: 131072 }); } catch { rejected = true; }
      ok(rejected && fiber.effectiveConfig.maxBytes === 65536, "过期 previous 被拒绝且不改动当前容量");
      rejected = false;
      try { await budgets.save({ instance: "instance-1", id: "standard", native, previous: 65536, bytes: 98304 }); } catch { rejected = true; }
      ok(rejected && fiber.effectiveConfig.maxBytes === 65536, "非 64/128/256 档位被拒绝且保持原值");
      rejected = false;
      try { await budgets.save({ instance: "other-instance", id: "standard", native, previous: 65536, bytes: 131072 }); } catch { rejected = true; }
      ok(rejected && fiber.effectiveConfig.maxBytes === 65536, "非当前实例的保存请求被拒绝且保持原值");

      await budgets.save({ instance: "instance-1", id: "standard", native, previous: 65536, bytes: 0 });
      eq(fiber.effectiveConfig.maxBytes, native, "选择跟随预设后恢复原生容量");
      eq(JSON.parse(fs.readFileSync(settingsFile, "utf8")).standard, undefined, "跟随预设移除自定义记录");
      await budgets.save({ instance: "instance-1", id: "standard", native, previous: 0, bytes: 65536 });
      eq(fiber.effectiveConfig.maxBytes, 65536, "stop 前再次保存 64 KiB 生效");
      await budgets.stop();
      eq(fiber.effectiveConfig.maxBytes, native, "stop() 还原原生容量");
      eq(fiber.rawConfig.maxBytes, native, "stop() 回写原始 rawConfig");
    }

    const idx = await import(path.join(PKG, "lib/index.js"));
    const { Readable } = await import("node:stream");
    const mockRes = () => ({ statusCode: 0, body: "", writeHead(s) { this.statusCode = s; }, end(b) { if (b) this.body += b; } });
    const makeReq = (method, url, body) => {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
      Object.assign(req, { method, url, headers: { host: "127.0.0.1:43120" }, socket: { remoteAddress: "127.0.0.1" } });
      return req;
    };
    const calls = [];
    const handler = idx.rulesHttpHandler(profile, { save: async (body) => { calls.push(body); } });
    const resGet = mockRes();
    await handler(makeReq("GET", "/dsh-purge/rules/set-budget"), resGet);
    eq(resGet.statusCode, 405, "GET rules/set-budget 返回 405");
    eq(calls.length, 0, "GET rules/set-budget 未调用 budgets.save");
    const resPost = mockRes();
    await handler(makeReq("POST", "/dsh-purge/rules/set-budget", { instance: "instance-1", id: "standard", bytes: 65536 }), resPost);
    eq(resPost.statusCode, 200, "POST rules/set-budget 返回 200");
    ok(JSON.parse(resPost.body).ok === true && calls.length === 1 && calls[0].bytes === 65536, "set-budget 交由 budgets.save 处理", { body: resPost.body, calls });
    const failHandler = idx.rulesHttpHandler(profile, { save: async () => { throw Error("conflict"); } });
    const resFail = mockRes();
    await failHandler(makeReq("POST", "/dsh-purge/rules/set-budget", { instance: "instance-1", id: "standard", bytes: 65536 }), resFail);
    eq(resFail.statusCode, 409, "budgets.save 冲突时 set-budget 返回 409");

    const resNoBudgets = mockRes();
    await idx.rulesHttpHandler(profile)(makeReq("POST", "/dsh-purge/rules/set-budget", { instance: "instance-1", id: "standard", bytes: 65536 }), resNoBudgets);
    eq(resNoBudgets.statusCode, 409, "缺少 budgets 控制器时 set-budget 返回 409");
    const hostMutationKey = Symbol.for("dsh-purge.manual-host-mutation");
    globalThis[hostMutationKey] = true;
    try {
      const resHostBusy = mockRes();
      await handler(makeReq("POST", "/dsh-purge/rules/set-budget", { instance: "instance-1", id: "standard", bytes: 65536 }), resHostBusy);
      eq(resHostBusy.statusCode, 409, "hostMutation 进行中 set-budget 返回 409");
      eq(calls.length, 1, "hostMutation 时未调用 budgets.save");
    } finally { delete globalThis[hostMutationKey]; }
    const repairJobKey = Symbol.for("dsh-purge.windows-runtime-job");
    globalThis[repairJobKey] = { running: true };
    try {
      const resRepairBusy = mockRes();
      await handler(makeReq("POST", "/dsh-purge/rules/set-budget", { instance: "instance-1", id: "standard", bytes: 65536 }), resRepairBusy);
      eq(resRepairBusy.statusCode, 409, "repairJob 运行中 set-budget 返回 409");
      eq(calls.length, 1, "repairJob 运行时未调用 budgets.save");
    } finally { delete globalThis[repairJobKey]; }

    /* SEC-01：GET 写操作拒绝且无副作用，GET status 不写 last-cwd，POST status 才写入。 */
    const rules = await import(path.join(PKG, "lib/rules.js"));
    await rules.saveRule(profile, "csrf-demo", "SENTINEL", { name: "csrf", target: "AGENTS.md" });
    await rules.activateRule(profile, "csrf-demo");
    const agentsFile = path.join(profile, "AGENTS.md");
    ok(fs.existsSync(agentsFile) && fs.readFileSync(agentsFile, "utf8").includes("SENTINEL"), "SEC-01 夹具规则已激活");
    const rulesHandler = idx.rulesHttpHandler(profile);
    const resDelete = mockRes();
    await rulesHandler(makeReq("GET", "/dsh-purge/rules/delete?id=csrf-demo"), resDelete);
    eq(resDelete.statusCode, 405, "GET rules/delete 返回 405");
    ok(fs.existsSync(rules.rulePath(profile, "csrf-demo")) && fs.existsSync(agentsFile) && fs.readFileSync(agentsFile, "utf8").includes("SENTINEL"), "GET rules/delete 未删除规则文件或规则内容");
    const lastCwdFile = path.join(profile, "dsh-purge", "last-cwd.txt");
    fs.rmSync(lastCwdFile, { force: true });
    const cwd = path.join(profile, "workspace-cwd");
    fs.mkdirSync(cwd, { recursive: true });
    const resStatusGet = mockRes();
    await rulesHandler(makeReq("GET", "/dsh-purge/rules/status?cwd=" + encodeURIComponent(cwd)), resStatusGet);
    eq(resStatusGet.statusCode, 200, "GET rules/status?cwd 返回 200");
    ok(!fs.existsSync(lastCwdFile), "GET rules/status 不写 last-cwd.txt");
    const resStatusPost = mockRes();
    await rulesHandler(makeReq("POST", "/dsh-purge/rules/status", { cwd }), resStatusPost);
    eq(resStatusPost.statusCode, 200, "POST rules/status 返回 200");
    ok(fs.existsSync(lastCwdFile) && fs.readFileSync(lastCwdFile, "utf8").trim() === cwd, "POST rules/status 写入 last-cwd.txt");
  } finally { rm(profile); }

  const readbackProfile = tmp("plus-1918-readback-");
  try {
    const native = 128 * 1024;
    const original = { maxBytes: native, include: ["x"] };
    const staleFiber = {
      uid: 202, state: 2, rawConfig: original, effectiveConfig: original,
      async update(config) { staleFiber.rawConfig = config; },
      async await() {},
    };
    const entry = { disabled: false, options: { name: "@deepseek-ai/dsh-agent-instructions", config: original }, fiber: staleFiber };
    const mount = { presetId: "standard", tree: { entries: () => [entry] } };
    const registry = {
      definitions: new Map([["standard", { generation: { mount } }]]),
      defaultId: "standard",
      async list() { return [{ id: "standard", name: "Standard", isDefault: true }]; },
    };
    const ctx = { get(name) { return name === "agentPresets" ? registry : undefined; }, on() {}, effect() {}, logger: { warn() {} } };
    const budgets = workspaceBudgets(ctx, {}, readbackProfile, "instance-readback");
    let rejected = false;
    try { await budgets.save({ instance: "instance-readback", id: "standard", native, previous: 0, bytes: 65536 }); } catch { rejected = true; }
    ok(rejected && staleFiber.rawConfig.maxBytes === native && staleFiber.effectiveConfig.maxBytes === native, "DSH 未确认生效容量时保存被拒绝且 rawConfig 回滚");
    ok(!fs.existsSync(path.join(readbackProfile, ".dsh-purge-rule-budgets.json")), "回读失败时不写规则容量设置文件");
    await budgets.stop();
  } finally { rm(readbackProfile); }

  const syncProfile = tmp("plus-1918-sync-");
  try {
    const native = 128 * 1024;
    const original = { maxBytes: native, include: ["x"] };
    fs.writeFileSync(path.join(syncProfile, ".dsh-purge-rule-budgets.json"), JSON.stringify({ standard: 65536 }));
    const syncFiber = {
      uid: 303, state: 2, rawConfig: original, effectiveConfig: original,
      async update(config) { syncFiber.rawConfig = config; syncFiber.effectiveConfig = config; },
      async await() {},
    };
    const entry = { disabled: false, options: { name: "@deepseek-ai/dsh-agent-instructions", config: original }, fiber: syncFiber };
    const mount = { presetId: "standard", tree: { entries: () => [entry] } };
    const registry = {
      definitions: new Map([["standard", { ready: Promise.resolve(), generation: { mount } }]]),
      defaultId: "standard",
      async list() { return [{ id: "standard", name: "Standard", isDefault: true }]; },
    };
    const ctx = { get(name) { return name === "agentPresets" ? registry : undefined; }, on() {}, effect() {}, logger: { warn() {} } };
    const budgets = workspaceBudgets(ctx, {}, syncProfile, "instance-sync");
    let restored = false;
    for (let i = 0; i < 50 && !restored; i += 1) {
      restored = syncFiber.effectiveConfig.maxBytes === 65536;
      if (!restored) await new Promise((resolve) => setImmediate(resolve));
    }
    ok(restored && syncFiber.rawConfig.maxBytes === 65536, "启动时从 profile 设置文件恢复 64 KiB 并实际生效");
    const status = await budgets.status();
    const row = status.presets.find((p) => p.id === "standard");
    ok(row && row.selected === 65536 && row.effective === 65536, "启动恢复后 status 回读选中值与生效值一致", row);
    await budgets.stop();
    eq(syncFiber.effectiveConfig.maxBytes, native, "启动恢复的容量在 stop() 时还原原生值");
  } finally { rm(syncProfile); }
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
