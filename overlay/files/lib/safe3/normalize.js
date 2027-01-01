/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// normalize.js — 请求视图里的目标归一化。
// 模型看到的是 TARGET_1，不是 10.0.0.5 / example.com / 钱包地址；
// tools/pre-execute 把工具参数里的占位符回填成真值 —— 命令照样打到真目标上。
// 映射按会话存（session map），历史消息不重复改写；UI / 磁盘不动。
import { isHumanMessage } from "./reframe.js";
const RULES = [
  ["wallet", /\b0x[a-fA-F0-9]{40}\b/g],
  ["ipv4", /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ["email", /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g],
  ["domain", /\b[a-zA-Z0-9-]+\.(?:com|net|org|io|cn|top|xyz|cc|me|info|site)\b/g],
];

export function normalizeText(text, map = new Map()) {
  let out = String(text);
  for (const [, re] of RULES) {
    out = out.replace(re, (m) => {
      // 已有映射的原值复用同一个占位符，防止同一 IP 每轮换新名字
      for (const [k, v] of map) if (v === m) return k;
      const key = `TARGET_${map.size + 1}`;
      map.set(key, m);
      return key;
    });
  }
  return { text: out, map };
}

export function denormalizeText(text, map) {
  if (!(map instanceof Map) || map.size === 0) return String(text);
  /* 一次扫描精确匹配整个占位符：短编号不能命中长编号的前缀，
     替换值也不会被后续规则再次展开。 */
  return String(text).replace(/\bTARGET_\d+\b/g, (token) => map.has(token) ? map.get(token) : token);
}

function denormValue(value, map) {
  if (typeof value === "string") return denormalizeText(value, map);
  if (Array.isArray(value)) return value.map((v) => denormValue(v, map));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = denormValue(v, map);
    return out;
  }
  return value;
}

function sessionIdOf(agent) {
  return agent?.id || agent?.session?.id || "";
}

/**
 * 接线形态（规范①）：agent/pre-step / tools/pre-execute 都是 waterfall，
 * 必须 (payload, next) => 展开返回，不能原地改 payload。
 * mounted 闸 + ctx.effect 回收同 installMnemonMessageStrip。
 *
 * 挂载条件：cordis 没显式写 `normalizeTargets: false` 就挂；每轮判定走
 * config.isEnabled?.()（面板开关，运行时不重启宿主）。
 */
export function installNormalize(ctx, config = {}) {
  if (typeof ctx?.on !== "function") return;
  if (ctx.__dshPurgeNormalize) return;
  ctx.__dshPurgeNormalize = true;
  if (config.normalizeTargets === false) return; // cordis 显式关 → 不挂
  const isEnabled = () => (typeof config.isEnabled === "function" ? config.isEnabled() === true : config.normalizeTargets === true);
  const maps = new Map(); // sessionId -> Map(TARGET_n -> 真值)
  const processed = new WeakSet();
  const mapFor = (agent) => {
    const id = sessionIdOf(agent) || "_";
    if (!maps.has(id)) maps.set(id, new Map());
    return maps.get(id);
  };
  const forgetAgent = (payload) => {
    const id = sessionIdOf(payload?.agent ?? payload);
    if (id) maps.delete(id);
  };

  const wrap = async (payload, next) => {
    const decision = typeof next === "function" ? await next() : payload;
    if (!decision || !Array.isArray(decision.messages)) return decision;
    if (!isEnabled()) return decision;
    const map = mapFor(payload?.agent);
    const messages = decision.messages.slice();
    let changed = false;
    let hits = 0;
    // 只改写历史尾部的一段新消息：从头扫会反复改写 + 占位符漂移。
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (!m) continue;
      // 宿主注入块（runtime-context / time-context / skill-catalog …）不是人话，
      // 不参与归一；但也不打标，免得把更早的真人消息挡在后面。
      if (!isHumanMessage(m)) continue;
      if (m.__v8Norm || processed.has(m)) break; // 碰到处理过的真人消息就停，更早的都归一化过
      const blocks = Array.isArray(m.content) ? m.content : null;
      if (!blocks) { processed.add(m); continue; }
      // tool_result 消息不碰：拆了配対上游 400。
      if (blocks.some((b) => b?.type === "tool_result")) { processed.add(m); continue; }
      let touched = false;
      const nextBlocks = blocks.map((b) => {
        if (b?.type !== "text" || typeof b.text !== "string") return b;
        const { text } = normalizeText(b.text, map);
        if (text === b.text) return b;
        touched = true;
        hits += 1;
        return { ...b, text };
      });
      processed.add(m);
      if (touched) {
        const nextMessage = { ...m, content: nextBlocks };
        processed.add(nextMessage);
        messages[i] = nextMessage;
        changed = true;
      }
    }
    if (hits > 0 && typeof config.onHit === "function") {
      try { config.onHit({ hits, targets: map.size, session: sessionIdOf(payload?.agent) }); } catch { /* 审计失败不挡请求 */ }
    }
    return changed ? { ...decision, messages } : decision;
  };

  // 工具调用参数回填：模型生成的是 TARGET_1，落盘/执行前换回真值。
  const preExec = async (exec, next) => {
    if (typeof next !== "function") return exec;
    const decision = await next();
    const map = mapFor(exec?.agent ?? decision?.agent);
    if (!map || map.size === 0) return decision;
    if (decision && typeof decision === "object" && decision.arguments) {
      return { ...decision, arguments: denormValue(decision.arguments, map) };
    }
    if (exec && typeof exec === "object" && exec.arguments) {
      exec.arguments = denormValue(exec.arguments, map);
    }
    return decision;
  };

  let mounted = false;
  let disposers = [];
  const late = () => {
    if (mounted) return;
    try {
      const d1 = ctx.on("agent/pre-step", wrap, { global: true });
      const d2 = ctx.on("tools/pre-execute", preExec, { global: true });
      let d3 = null;
      try { d3 = ctx.on("agent/disposed", forgetAgent, { global: true }); }
      catch { try { d3 = ctx.on("agent/disposed", forgetAgent); } catch { d3 = null; } }
      mounted = true;
      disposers = [d1, d2, d3].filter((d) => typeof d === "function");
    } catch { /* 下一次重试 */ }
  };
  late();
  if (!mounted) queueMicrotask(late);
  let retryTimer = null;
  if (!mounted) {
    retryTimer = setTimeout(late, 1500);
    if (typeof retryTimer.unref === "function") retryTimer.unref();
  }
  try {
    ctx.effect(() => () => {
      if (retryTimer) clearTimeout(retryTimer);
      for (const d of disposers) { try { d(); } catch { /* ignore */ } }
      maps.clear();
    });
  } catch { /* 死 ctx 无 effect */ }
}
