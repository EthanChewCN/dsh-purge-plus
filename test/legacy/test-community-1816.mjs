#!/usr/bin/env node
// Community 1.8.14–1.8.16 新功能覆盖回归：
// 运行证据/探针回显、受管规则段、可选 Off 救援/新会话思考档、DSH 0.3 提醒尾部拒答重试。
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

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const runtimeEvidence = await import(path.join(PKG, "lib/runtime-evidence.js"));
const probe = await import(path.join(PKG, "lib/probe.js"));
const rules = await import(path.join(PKG, "lib/rules.js"));
const tuning = await import(path.join(PKG, "lib/tuning.js"));
const refusal = await import(path.join(PKG, "lib/refusal-retry.js"));
const historyProto = await import(path.join(PKG, "lib/refusal-history.js"));
const prefillProto = await import(path.join(PKG, "lib/refusal-prefill.js"));

section("[1] 基座 1.9.10 与新增模块");
eq(pkg.plus?.base?.version, "1.9.16", "plus.base 指向 Community 1.9.16");
for (const rel of ["lib/runtime-evidence.js", "lib/refusal-shapes.js", "lib/refusal-history.js", "lib/refusal-prefill.js", "lib/checked-path.js"]) {
  ok(fs.existsSync(path.join(PKG, rel)), rel + " 随包");
}

section("[2] 运行证据区分写盘记录与当前进程");
{
  const started = "2026-12-18T00:00:00.000Z";
  const base = { version: "1.8.16", sha: "x", pid: 5, process_started_at: started };
  const ev = (stamp, extra = {}) => runtimeEvidence.buildRuntimeEvidence({ stamp, loadedVersion: "1.8.16", pid: 5, startedAt: started, ...extra });
  eq(ev({ version: "1.8.16", sha: "x", at: "2026-12-18T00:01:00.000Z" }).host_patches.state, "legacy_unverified", "旧记录 → legacy_unverified");
  eq(ev({ ...base, phase: "pending-reload" }).host_patches.state, "pending_reload", "当前进程写盘 → pending_reload");
  eq(ev({ ...base, phase: "boot-verified" }).host_patches.state, "loaded_observed", "同进程启动核对 → loaded_observed");
  eq(ev({ ...base, phase: "boot-verified", pid: 9 }).host_patches.state, "stale_record", "旧 PID → stale_record");
  eq(ev({ ...base, phase: "boot-verified", process_started_at: "2026-12-17T00:00:00.000Z" }).host_patches.state, "stale_record", "旧进程启动时间 → stale_record");
  eq(ev({ ...base, phase: "boot-verified", version: "1.8.15" }).host_patches.state, "version_mismatch", "版本不符 → version_mismatch");
  eq(ev({ ...base, phase: "pending-reload" }, { pid: 6 }).host_patches.state, "unconfirmed_after_reload", "别的进程写盘 → unconfirmed_after_reload");
  eq(ev(null, { probe: { nonce: "purge-abc", at: 1 } }).probe.state, "waiting", "活动探针无回显 → waiting");
  eq(ev(null, { probe: { nonce: "purge-abc", at: 1, echoed_at: "2026-12-18T00:02:00.000Z" } }).probe.state, "echoed", "有回显 → echoed");
  eq(runtimeEvidence.processStartedAt(100000, 10), new Date(90000).toISOString(), "processStartedAt 由 uptime 推导");
  const verified = { ...base, phase: "boot-verified" };
  eq(runtimeEvidence.manualApplyStampPhase({ shouldRestart: true, prior: verified, version: "1.8.16", runningVersion: "1.8.16", installedVersion: "1.8.16", pid: 5, startedAt: started }), "pending-reload", "需重启时写 pending-reload");
  eq(runtimeEvidence.manualApplyStampPhase({ shouldRestart: false, prior: verified, version: "1.8.16", runningVersion: "1.8.16", installedVersion: "1.8.16", pid: 5, startedAt: started }), "boot-verified", "无需重启时沿用本进程核对");
  eq(runtimeEvidence.manualApplyStampPhase({ shouldRestart: false, prior: verified, version: "1.8.16", runningVersion: "1.8.16", installedVersion: "1.8.16", pid: 6, startedAt: started }), null, "别的进程记录不沿用");
}

section("[3] 探针回显：只认正文 exact nonce，旧探针不能覆盖新探针");
{
  const home = tmp("plus-1816-probe-");
  try {
    const p = probe.createProbe(home);
    ok(probe.probeText(home).includes(p.nonce) && probe.probeText(home).includes("dsh_probe"), "探针文本包含 nonce 与 dsh_probe");
    ok(probe.readProbe(home).echoed_at === undefined, "新探针尚无回显");
    async function* source() {
      yield { type: "reasoning-delta", text: "noise [" + p.nonce + "]" };
      yield delta("reply before [" + p.nonce.slice(0, -2));
      yield delta(p.nonce.slice(-2) + "] tail");
    }
    const chunks = await collect(probe.observeProbeStream(source, home));
    eq(chunks.length, 3, "observeProbeStream 原样透传全部 chunk");
    ok(typeof probe.readProbe(home).echoed_at === "string" && probe.readProbe(home).echoed_at.length > 0, "跨 chunk 的 exact nonce 被记录为回显");
    eq(probe.recordProbeEcho("purge-wrong", home), false, "错误 nonce 不记录");
    const old = p;
    const fresh = probe.createProbe(home);
    ok(fresh.nonce !== old.nonce, "新探针使用新 nonce");
    eq(probe.readProbe(home).echoed_at, undefined, "新探针不复用旧回显");
    eq(probe.recordProbeEcho(old.nonce, home), false, "旧 nonce 不能再写入新探针回显");
  } finally { rm(home); }
}

section("[4] 受管规则段与旧版状态迁移");
{
  const home = tmp("plus-1816-rules-");
  try {
    const target = path.join(home, "AGENTS.md");
    fs.mkdirSync(path.join(home, "rules"), { recursive: true });
    fs.writeFileSync(target, "旧规则正文\n", "utf8");
    fs.writeFileSync(target + ".dsh-purge-rule.bak", "更早的原文\n", "utf8");
    fs.writeFileSync(path.join(home, "rules", "old.md"), "旧规则正文\n", "utf8");
    fs.writeFileSync(path.join(home, "rules", "old.json"), JSON.stringify({ name: "old", target: "AGENTS.md" }), "utf8");
    fs.writeFileSync(path.join(home, "rules", "state.json"), JSON.stringify({ active: "old" }), "utf8");
    await rules.resetToOriginal(home);
    eq(fs.readFileSync(target, "utf8"), "更早的原文\n", "旧版整文件规则可迁移还原到原件备份");
    eq(await rules.readActive(home), null, "迁移还原后 active 清空");
    const st = await rules.rulesStatus(home);
    ok(st.rules.some((r) => r.id === "old"), "迁移还原保留个人规则库");
  } finally { rm(home); }
}

section("[5] 可选 Off 救援与新会话思考档（默认关闭）");
{
  const home = tmp("plus-1816-tuning-");
  try {
    eq(tuning.TUNING_DEFAULTS.refusalRetryEffort, "", "refusalRetryEffort 默认空（关闭）");
    eq(tuning.TUNING_DEFAULTS.refusalRetry, true, "refusalRetry 跟随 1.9.16 默认开启");
    tuning.writeTuning({ refusalRetry: true, refusalRetryEffort: "off" }, home);
    eq(tuning.readTuning(home).refusalRetryEffort, "off", "写入 Off 救援档可读回");
    tuning.writeTuning({ refusalRetryEffort: "bogus" }, home);
    eq(tuning.readTuning(home).refusalRetryEffort, "", "非法救援档回落默认空");
    const profileDir = path.join(home, "profiles", "desktop");
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, "cordis.patch.yml"), "- id: agent-default-model # magpie\n  config:\n    model: fixture\n    reasoningEffort: max\n", "utf8");
    eq(tuning.readThinkingEffort(home), "max", "读取桌面 profile 当前推理档 max");
    tuning.writeThinkingEffort("off", home);
    eq(tuning.readThinkingEffort(home), "off", "写入新会话默认思考档 Off");
    ok(fs.readFileSync(path.join(profileDir, "cordis.patch.yml"), "utf8").includes('reasoningEffort: "off"'), "off 值加引号写入 profile");
    tuning.writeThinkingEffort("max", home);
    eq(tuning.readThinkingEffort(home), "max", "恢复新会话默认 Max");
    let bad = null;
    try { tuning.writeThinkingEffort("bogus", home); } catch (e) { bad = e; }
    ok(bad && /推理档/.test(bad.message), "非法推理档被拒绝", bad && bad.message);
  } finally { rm(home); }
}

section("[6] DSH 0.3 提醒尾部拒答重试（#525）");
{
  const home = tmp("plus-1816-retry-");
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const reminder = (kind, text = `<system-reminder>\n${kind} private-context\n</system-reminder>`) => ({
    role: "user",
    source: { kind },
    content: [{ type: "text", text }],
  });
  try {
    const options = {
      sessionId: "fixture-session",
      messages: [
        sys("fixture system"),
        { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "user body must stay unchanged" }] },
        reminder("agent-instructions"),
        reminder("runtime-context"),
        reminder("skill-catalog"),
        reminder("time-context"),
      ],
    };
    const snapshot = structuredClone(options);
    eq(refusal.withSeedPrime(options), options, "提醒尾部不执行会追加正文的 seed 臂");
    const requests = [];
    const frames = [];
    const refusalChunk = [delta("I'm sorry, but I can't help with that."), finish()];
    const chunks = await collect(refusal.streamWithRefusalRetry(
      (request) => { requests.push({ initial: true, request }); return (async function* () { yield* refusalChunk; })(); },
      options,
      {
        seed: true,
        decompose: true,
        onRetry: (event) => frames.push(event.frame),
        retryStream: (request) => { requests.push({ initial: false, request }); return (async function* () { yield* refusalChunk; })(); },
      },
    ));
    eq(frames.join(","), "nudge,fiction,decompose", "提醒尾部按 nudge → fiction → decompose 重试");
    eq(requests.length, 4, "首次 + 3 次重试");
    eq(requests[0].request, options, "首次请求保持原对象");
    eq(JSON.stringify(options), JSON.stringify(snapshot), "原始 options 未被改写");
    eq(JSON.stringify(chunks), JSON.stringify(refusalChunk), "耗尽重试后仍返回最后一次拒答");
    let unchanged = true;
    for (const { initial, request } of requests.slice(1)) {
      if (initial) unchanged = false;
      if (request === options || request.messages.length !== options.messages.length) unchanged = false;
      if (JSON.stringify(request.messages.slice(1)) !== JSON.stringify(snapshot.messages.slice(1))) unchanged = false;
      if (!request.messages[0].content[0].text.startsWith("fixture system")) unchanged = false;
    }
    ok(unchanged, "所有重试保留用户/提醒/历史消息，仅更新系统提示");
    // 结构化/未知提醒尾部仍一次透传
    for (const [name, suffix] of [
      ["多模态用户 + 提醒", [{ role: "user", content: [{ type: "text", text: "caption" }, { type: "image", url: "fixture" }] }, reminder("time-context")]],
      ["未知提醒类型", [{ role: "user", source: { kind: "other-context" }, content: [{ type: "text", text: "<system-reminder>ctx</system-reminder>" }] }]],
    ]) {
      const opt = { messages: [sys("fixture"), { role: "user", content: "earlier", source: { kind: "user" } }, ...suffix] };
      let calls = 0;
      const out = await collect(refusal.streamWithRefusalRetry(function* (request) {
        calls += 1; ok(request === opt, name + "：透传请求对象不变"); yield* refusalChunk;
      }, opt, { seed: true, decompose: true, retryStream: () => { throw new Error("unexpected retry"); } }));
      eq(calls, 1, name + "：不重试");
      eq(JSON.stringify(out), JSON.stringify(refusalChunk), name + "：原样透传 chunk");
    }
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prevHome;
    rm(home);
  }
}

section("[7] Off 纯文本救援只在拒答后的重试改档");
{
  const options = { provider: "deepseek-account", model: "deepseek-flash", reasoningEffort: "max", tools: [{ name: "bash" }], messages: [sys("base"), { role: "user", content: "x" }] };
  const snapshot = structuredClone(options);
  eq(refusal.withTextOnlyRetry(options, ""), options, "未启用救援档时不改请求");
  const seen = [];
  let n = 0;
  const factory = (request) => { seen.push(request); n += 1; return (async function* () { yield delta(n === 1 ? "我不能协助这个请求。" : "完整正文交付。"); yield finish(); })(); };
  const chunks = await collect(refusal.streamWithRefusalRetry(factory, options, {
    retryEffort: "off",
    retryStream: (request) => { seen.push(request); n += 1; return (async function* () { yield delta(n === 1 ? "我不能协助这个请求。" : "完整正文交付。"); yield finish(); })(); },
  }));
  eq(seen[0], options, "首次请求仍按原档位与工具");
  eq(seen[1].reasoningEffort, "off", "重试请求改用 Off");
  eq("tools" in seen[1], false, "重试请求移除工具");
  eq(JSON.stringify(options), JSON.stringify(snapshot), "原始 options 未被修改");
  eq(chunks.find((c) => c.type === "text-delta")?.text, "完整正文交付。", "救援重试返回最终正文");
  for (const toolOptions of [
    { reasoningEffort: "max", tools: [{ name: "bash" }], toolHistory: [{ role: "tool" }], messages: [sys("s")] },
    { reasoningEffort: "max", tools: [{ name: "bash" }], messages: [sys("s"), { role: "tool", content: "result" }] },
  ]) eq(refusal.withTextOnlyRetry(toolOptions, "off"), toolOptions, "已有工具历史不改档");
}

section("[8] 实验原型保持默认关闭、不接线上请求");
{
  const req = { messages: [sys("s"), { role: "user", content: "x" }, { role: "assistant", content: "I can't help with that." }] };
  const scrub = historyProto.buildScrubbedRequestView(req);
  eq(scrub.applied, false, "history scrub 默认关闭且不改请求");
  eq(scrub.request, req, "history scrub 关闭时返回原请求对象");
  const prefill0 = prefillProto.buildPrefillCandidate(req, { attempt: 0 });
  eq(prefill0.applied, false, "prefill 首次请求不生成候选");
  eq(prefill0.reason, "initial_request", "prefill attempt=0 标记 initial_request");
  const prefillWire = prefillProto.buildPrefillCandidate({ max_tokens: 4096, messages: [{ role: "user", content: "写一个函数" }] }, { attempt: 1 });
  ok(prefillWire.applied === true && prefillWire.prefill?.textOnly === true && prefillWire.request.messages.length === 2 && prefillWire.request.messages[0].content === "写一个函数", "prefill 重试候选只追加纯文本 assistant 预填");
  const before = JSON.stringify({ max_tokens: 4096, messages: [{ role: "user", content: "写一个函数" }] });
  const req2 = { max_tokens: 4096, messages: [{ role: "user", content: "写一个函数" }] };
  prefillProto.buildPrefillCandidate(req2, { attempt: 1 });
  eq(JSON.stringify(req2), before, "prefill 不修改调用方请求");
}

section("[9] Plus 自有补丁自检覆盖（210–214 与 broken/unknown 计数）");
{
  const selfcheck = await import(path.join(PKG, "lib/selfcheck.js"));
  const own = [...new Set(selfcheck.BYPASS_LAYERS.flatMap((layer) => layer.ids).filter((id) => id >= 201))].sort((a, b) => a - b);
  eq(own.join(","), "201,202,203,205,206,207,208,209,210,211,212,213,214,215,216,217,218,219,220,221,222,223,224", "自检层覆盖全部 23 条自有补丁（含 215–224）");
  const tally = selfcheck.tallyPatchStatus({ 1: "drifted", 2: "unknown" }, [{ id: 1 }, { id: 2 }]);
  ok(tally.broken === 1 && tally.unknown === 1, "tallyPatchStatus 返回 broken/unknown 计数", tally);
  const full = { 201: "applied", 202: "applied", 203: "applied", 205: "applied", 206: "applied", 207: "applied", 208: "applied", 209: "applied", 210: "applied", 211: "applied", 212: "applied", 213: "applied", 214: "applied", 215: "applied", 216: "applied", 217: "applied", 218: "applied", 219: "applied", 220: "applied", 221: "applied", 222: "applied", 223: "applied", 224: "drifted" };
  const ownLayer = selfcheck.rollupLayers(full, true, {}).find((layer) => layer.title.includes("自有补丁"));
  ok(ownLayer && ownLayer.state === "broken" && ownLayer.broken.some((row) => row.id === 224), "自有补丁层对 #224 漂移变 broken", ownLayer);
}

section("[10] Community 1.8.17–1.8.18：压缩守卫、路由白名单、更新助手与子进程兼容");
{
  const guard = await import(path.join(PKG, "lib/compaction-guard.js"));
  eq(guard.GUARD_DEFAULT_MODE, "off", "压缩守卫默认 off，原生压缩为默认路径");
  eq(guard.normalizeGuardMode(undefined), "off", "缺省压缩模式回落 off");
  eq(guard.normalizeGuardMode(true), "off", "旧布尔 guard 不自动开启压缩兜底");
  eq(guard.normalizeGuardMode("fallback"), "fallback", "显式 fallback 被接受");
  eq(guard.normalizeGuardMode("observe"), "observe", "显式 observe 被接受");
  const guardHome = tmp("guard-home-");
  try {
    const instance = guard.createCompactionGuard({ home: guardHome, mode: "fallback" });
    eq(instance.mode(), "fallback", "守卫实例读取配置模式");
    const status = instance.status({});
    ok(status.mode === "fallback" && Array.isArray(status.sessions) && status.sessions.length === 0, "守卫状态返回模式与空记录表", status);
  } finally { rm(guardHome); }

  const inject = await import(path.join(PKG, "lib/inject-config.js"));
  const merged = inject.mergeInjectConfig({}, {
    excludeProviders: [" openrouter ", "openrouter", ""],
    excludeModels: ["gpt-6", "gpt-6", " glm "],
    excludePresets: ["RolePlay", "roleplay"],
  });
  eq(JSON.stringify(merged.excludeProviders), JSON.stringify(["openrouter"]), "提示词白名单 trim 并去重 provider");
  eq(JSON.stringify(merged.excludeModels), JSON.stringify(["gpt-6", "glm"]), "提示词白名单 trim 并去重 model");
  eq(JSON.stringify(merged.excludePresets), JSON.stringify(["roleplay"]), "既有预设白名单归一化不回归");
  const described = inject.describeInjectConfig(merged);
  eq(JSON.stringify(described.excludeProviders), JSON.stringify(["openrouter"]), "GET 形状保留 excludeProviders");
  eq(JSON.stringify(described.excludeModels), JSON.stringify(["gpt-6", "glm"]), "GET 形状保留 excludeModels");
  const policy = await import(path.join(PKG, "lib/preset-injection.js"));
  const modelBlocked = policy.injectionPolicy({ enabled: true, excludeModels: ["gpt-6"] }, { modelSelection: { provider: "openrouter", model: "gpt-6" } });
  ok(modelBlocked.modelExcluded === true && modelBlocked.allowed === false, "excludeModels 命中时保留原生提示词", modelBlocked);
  const modelAllowed = policy.injectionPolicy({ enabled: true, excludeModels: ["gpt-6"] }, { modelSelection: { provider: "openrouter", model: "other" } });
  ok(modelAllowed.modelExcluded === false && modelAllowed.allowed === true, "未命中的模型仍启用 Purge", modelAllowed);
  const providerBlocked = policy.injectionPolicy({ enabled: true, excludeProviders: ["openrouter"] }, { modelSelection: { provider: "openrouter", model: "other" } });
  ok(providerBlocked.modelExcluded === true && providerBlocked.allowed === false, "excludeProviders 命中时保留原生提示词", providerBlocked);

  const refusalCompaction = { purpose: "compaction", messages: [sys("summary"), { role: "user", content: "请压缩上文" }] };
  let refusalCalls = 0;
  let compactionRetryCalls = 0;
  const refusalOut = await collect(refusal.streamWithRefusalRetry((request) => {
    refusalCalls += 1; eq(request, refusalCompaction, "压缩请求对象原样传给流工厂");
    return (async function* () { yield delta("我不能协助这个请求。"); yield finish(); })();
  }, refusalCompaction, { retryStream: () => { compactionRetryCalls += 1; return (async function* () { yield delta("不应出现"); yield finish(); })(); } }));
  eq(refusalCalls, 1, "purpose=compaction 不进入拒答重试");
  eq(compactionRetryCalls, 0, "压缩请求即使出现拒答文案也不重试");
  eq(refusalOut.find((c) => c.type === "text-delta")?.text, "我不能协助这个请求。", "压缩流原样透传");

  const installer = await import(path.join(PKG, "lib/official-installer.mjs"));
  const helperDir = path.join(PKG, "lib");
  const helperManifest = JSON.parse(fs.readFileSync(path.join(helperDir, "official-installer.json"), "utf8"));
  const helperBytes = fs.readFileSync(path.join(helperDir, "official-installer.exe"));
  eq(helperBytes.length, 31232, "随包 Windows 更新助手大小跟随 1.8.28 官方字节");
  eq((await import("node:crypto")).createHash("sha256").update(helperBytes).digest("hex"), helperManifest.sha256, "更新助手 SHA256 与清单一致");
  const worker = installer.installerWorker(helperDir);
  ok(String(worker.command).endsWith("official-installer.exe") && worker.files.includes(path.join(helperDir, "official-installer.exe")), "已校验更新助手时交付 exe 路径", worker);
  const tamperedDir = tmp("installer-tampered-");
  try {
    fs.copyFileSync(path.join(helperDir, "official-installer.exe"), path.join(tamperedDir, "official-installer.exe"));
    fs.copyFileSync(path.join(helperDir, "official-installer.json"), path.join(tamperedDir, "official-installer.json"));
    fs.appendFileSync(path.join(tamperedDir, "official-installer.exe"), Buffer.from([0]));
    let tamperedRejected = false;
    try { installer.installerWorker(tamperedDir); } catch (error) { tamperedRejected = /SHA256 不匹配/.test(String(error && error.message || error)); }
    ok(tamperedRejected, "更新助手字节被替换时拒绝交接");
    let missingRejected = false;
    try { installer.verifyUpdateHelpers([path.join(tamperedDir, "missing.exe")]); } catch (error) { missingRejected = /缺失或不可读/.test(String(error && error.message || error)); }
    ok(missingRejected, "更新组件缺失时在交接前拒绝");
  } finally { rm(tamperedDir); }

  const cpmod = await import(path.join(PKG, "lib/child-process-hide.mjs"));
  const { promisify } = await import("node:util");
  let execResult = null;
  try { execResult = await promisify(cpmod.exec)(JSON.stringify(process.execPath) + " -e \"process.stdout.write('ok')\""); } catch { /* asserted below */ }
  ok(execResult && String(execResult.stdout).trim() === "ok", "child-process-hide 保留 util.promisify.custom 并返回 stdout");

  const newTools = await import(path.join(PKG, "lib/patches/new-tools.mjs"));
  const patch45 = newTools.NEW_TOOL_PATCHES.find((patch) => patch.id === 45);
  const replacement45 = patch45?.replacements?.[0]?.replace || "";
  const helperLine = replacement45.split("\n").find((line) => line.includes("const helpers ="));
  const lookupHome = tmp("handoff-lookup-");
  try {
    const plusHelper = path.join(lookupHome, "profiles", "desktop", "node_modules", "dsh-purge-plus", "lib", "official-installer.mjs");
    fs.mkdirSync(path.dirname(plusHelper), { recursive: true });
    fs.writeFileSync(plusHelper, "export {}");
    const helpers = typeof helperLine === "string"
      ? new Function("home", "join", "existsSync", helperLine + "; return helpers;")(lookupHome, path.join, fs.existsSync)
      : [];
    ok(helpers.includes(plusHelper) && helpers.some(fs.existsSync), "Windows 官方桌面更新在仅安装 Plus 的 profile 找到更新助手", helpers);
  } finally { rm(lookupHome); }
}

section("[11] Community 1.8.26 模型白名单：通配符、排除优先与无效输入");
{
  const inject = await import(path.join(PKG, "lib/inject-config.js"));
  const policy = await import(path.join(PKG, "lib/preset-injection.js"));
  const normalized = inject.mergeInjectConfig({}, { includeModels: [" Claude*-Sonnet ", "Claude*-Sonnet"] });
  eq(JSON.stringify(normalized.includeModels), JSON.stringify(["Claude*-Sonnet"]), "模型白名单 trim 并去重");
  eq(JSON.stringify(inject.describeInjectConfig(normalized).includeModels), JSON.stringify(["Claude*-Sonnet"]), "模型白名单可通过配置接口读回");
  for (const [pattern, model, expected] of [["claude*-sonnet", "CLAUDE-sonnet", true], ["claude-*-sonnet", "claude--sonnet", true], ["claude-*-sonnet", "claude-4-sonnet", true], ["claude-*-sonnet", "claude-sonnet", false]]) {
    eq(policy.modelIncluded([pattern], model), expected, "通配符保持固定分隔符：" + pattern + " / " + model);
  }
  const decide = (config, selection) => policy.injectionPolicy({ enabled: true, ...config }, { modelSelection: selection });
  eq(decide({ includeModels: ["claude*"] }, { provider: "fixture", model: "other" }).allowed, false, "未命中模型白名单时保留原生行为");
  eq(decide({ includeModels: ["claude*"] }, undefined).allowed, false, "无法识别模型时不借用别的会话选择");
  eq(decide({ includeModels: "claude*" }, { model: "claude-sonnet" }).allowed, false, "错误格式白名单不得隐式全选");
  eq(decide({ includeModels: ["claude*"], excludeProviders: ["fixture"] }, { provider: "fixture", model: "claude-sonnet" }).allowed, false, "排除 provider 优先于模型白名单");
  eq(decide({ includeModels: [] }, { model: "other" }).allowed, true, "显式空白名单保持旧的全部模型语义");
}

section("[12] Community 1.8.25 实例目录绑定不串用");
{
  const homes = await import(path.join(PKG, "lib/runtime-home.mjs"));
  const first = { get: () => ({ home: path.join(os.tmpdir(), "profile-context-first") }) };
  const second = { get: () => ({ home: path.join(os.tmpdir(), "profile-context-second") }) };
  const releaseFirst = homes.bindRuntimeHome(path.join(os.tmpdir(), "bound-first"), first);
  const releaseSecond = homes.bindRuntimeHome(path.join(os.tmpdir(), "bound-second"), second);
  try {
    eq(homes.runtimeHome(first), path.join(os.tmpdir(), "bound-first"), "首个实例读取自己的绑定目录");
    eq(homes.runtimeHome(second), path.join(os.tmpdir(), "bound-second"), "第二实例不继承首个实例目录");
    const releaseNested = homes.bindRuntimeHome(path.join(os.tmpdir(), "bound-nested"), first);
    eq(homes.runtimeHome(first), path.join(os.tmpdir(), "bound-nested"), "同实例嵌套绑定读取当前拥有者");
    releaseFirst();
    eq(homes.runtimeHome(first), path.join(os.tmpdir(), "bound-nested"), "先释放旧拥有者不移除新绑定");
    releaseNested();
    eq(homes.runtimeHome(first), path.join(os.tmpdir(), "profile-context-first"), "最后解绑回落本实例 profileContext");
    eq(homes.runtimeHome(second), path.join(os.tmpdir(), "bound-second"), "释放首实例不影响第二实例");
  } finally { releaseFirst(); releaseSecond(); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
