/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// thinking-effort.js — 思考档位的后台自动编排（对界面不可见）。
//
// 图 A（每次请求怎么定档）：
//   ① 会话里前 N 次「用户发送」（默认 2）→ low
//   ② 拒答回退重发后的那一轮 → low（这一轮结束即恢复用户选择）
//   ③ 压缩之后的第一条主回复 → low（只用一次，然后恢复用户选择）
//   ④ 其余 → 用户自己选的档位（不改）
//   压缩请求本身（purpose=compaction）→ low。
//
// 隐藏覆盖落点在宿主 dsh-llm 的适配器边界（patch LLM_HIDDEN_REASONING_EFFORT）：
// 只替换实际发往适配器的 reasoningEffort；request/header、model/selection、
// 会话事件一律不动，界面/面板/日志仍显示用户选的档位。
//
// 压缩污染（图 C）：只观察。摘要里出现拒答词 → 记证据，不自动回退；
// 只有压缩后第一次主回复真的拒答，才由 continue-retry 走「自动回退」闸门，
// 闸门（auto / 预算 / 粒度）不过就只留证据。

import fs from "node:fs";
import path from "node:path";
import { classify } from "./armor-rules.js";

export const DEFAULT_THINKING_EFFORT = Object.freeze({
  enabled: true,
  low: "low",
  firstSendsLow: 2,
  refusalTurnLow: true,
  compactionLow: true,
  postCompactionLow: true,
});

export const EFFORT_LEVELS = Object.freeze(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** Auto-orchestration only lowers an explicit user level; never raises it. */
function canLower(requested, target) {
  if (requested === null || requested === undefined) return true;
  const from = EFFORT_LEVELS.indexOf(String(requested).toLowerCase());
  const to = EFFORT_LEVELS.indexOf(String(target || "").toLowerCase());
  if (from < 0 || to < 0) return false;
  return to < from;
}

const REFUSAL_TURN_TTL_MS = 10 * 60 * 1000;
const SESSION_STATE_CAP = 200;
const DECISION_HISTORY_CAP = 24;

export function thinkingEffortSettingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "thinking-effort.json");
}

/** 收敛设置：档位只收已知值；firstSendsLow 0..5 的整数；布尔默认开。 */
export function normalizeThinkingEffortSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const lowRaw = String(obj.low || "").trim().toLowerCase();
  const low = EFFORT_LEVELS.includes(lowRaw) ? lowRaw : DEFAULT_THINKING_EFFORT.low;
  let first = Number(obj.firstSendsLow);
  if (!Number.isFinite(first)) first = DEFAULT_THINKING_EFFORT.firstSendsLow;
  first = Math.max(0, Math.min(5, Math.floor(first)));
  return {
    enabled: obj.enabled !== false,
    low,
    firstSendsLow: first,
    refusalTurnLow: obj.refusalTurnLow !== false,
    compactionLow: obj.compactionLow !== false,
    postCompactionLow: obj.postCompactionLow !== false,
  };
}

export function loadThinkingEffortSettings(dshHome) {
  try {
    return normalizeThinkingEffortSettings(JSON.parse(fs.readFileSync(thinkingEffortSettingsPath(dshHome), "utf8")));
  } catch {
    return { ...DEFAULT_THINKING_EFFORT };
  }
}

export function saveThinkingEffortSettings(dshHome, obj) {
  const next = normalizeThinkingEffortSettings(obj);
  const fp = thinkingEffortSettingsPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

function asList(events) {
  if (Array.isArray(events)) return events;
  if (events && typeof events[Symbol.iterator] === "function") {
    try {
      return [...events];
    } catch {
      return [];
    }
  }
  return [];
}

function sourceOfData(data) {
  if (!data || typeof data !== "object") return null;
  if (data.source && typeof data.source === "object") return data.source;
  const msg = data.message;
  if (msg && typeof msg === "object" && msg.source && typeof msg.source === "object") return msg.source;
  return null;
}

function textOfContentBlocks(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (typeof block === "string") {
      parts.push(block);
      continue;
    }
    if (block && typeof block.text === "string" && (block.type === undefined || block.type === "text")) {
      parts.push(block.text);
    }
  }
  return parts.join("").trim();
}

export function userMessageText(event) {
  const data = event?.data;
  const content = data?.content ?? data?.message?.content;
  return textOfContentBlocks(content);
}

/** 真正的「用户发送」：user 来源、不是插件触发件、不是回退标记、不是插件代发记忆。 */
export function isHumanSendEvent(event) {
  if (event?.type !== "user/message") return false;
  const data = event.data || {};
  const source = sourceOfData(data) || {};
  const kind = source.kind;
  if (kind === "plugin" || kind === "dsh-purge-plus") return false;
  if (kind && kind !== "user") return false;
  if (source.form === "notice" && source.summary !== "rollback-resend") return false;
  const id = data.id ?? data.message?.id;
  if (typeof id === "string" && id.startsWith("rewind-")) return false;
  const text = userMessageText(event);
  if (!text) return false;
  if (/^\[MNEMON\]/i.test(text) || /MNEMON RUNTIME MEMORY SNAPSHOT/i.test(text)) return false;
  return true;
}

export function countHumanSends(events) {
  let count = 0;
  for (const event of asList(events)) {
    if (isHumanSendEvent(event)) count += 1;
  }
  return count;
}

export function compactionSummaryText(event) {
  const data = event?.data || {};
  return textOfContentBlocks(data.summary ?? data.message?.content);
}

export function isCompactionSummary(event) {
  return event?.type === "compaction/summary";
}

export function isCompactionEnd(event) {
  return event?.type === "compaction/end";
}

/** 摘要里的残留拒答词（只做观察证据，不触发任何回退）。 */
export function residualRefusalOfSummary(event) {
  const text = compactionSummaryText(event);
  if (!text) return { detected: false, verdict: "empty", words: [] };
  try {
    const res = classify(text);
    return {
      detected: res.verdict === "refusal",
      verdict: res.verdict,
      words: Array.isArray(res.words) ? res.words.slice(0, 3) : [],
    };
  } catch {
    return { detected: false, verdict: "unclassified", words: [] };
  }
}

export function lastCompactionSummary(events) {
  let last = null;
  for (const event of asList(events)) {
    if (isCompactionSummary(event)) last = event;
  }
  return last;
}

function isRoundPromptLike(event) {
  if (event?.type !== "user/message") return false;
  const source = sourceOfData(event.data) || {};
  const kind = source.kind;
  if (kind === "plugin" || kind === "dsh-purge-plus") return false;
  if (source.form === "notice") return false;
  if (kind === "user" || kind === undefined) return true;
  if (kind === "goal") return Number.isFinite(Number(source.round)) && Number(source.round) >= 0;
  return false;
}

export function lastHumanPromptSeq(events) {
  let seq = -1;
  for (const event of asList(events)) {
    if (!isRoundPromptLike(event)) continue;
    const n = Number(event?.seq);
    if (Number.isFinite(n) && n > seq) seq = n;
  }
  return seq;
}

/**
 * 压缩污染上下文：最后一次压缩摘要是否发生在最后一条真实用户提问之后，
 * 以及摘要文本里有没有残留拒答词。
 */
export function compactionContext(events) {
  const list = asList(events);
  const summary = lastCompactionSummary(list);
  if (!summary) {
    return {
      contaminated: false,
      summarySeq: -1,
      promptSeq: lastHumanPromptSeq(list),
      compactionId: "",
      residual: { detected: false, verdict: "empty", words: [] },
    };
  }
  const summarySeq = Number(summary.seq);
  const promptSeq = lastHumanPromptSeq(list);
  return {
    contaminated: Number.isFinite(summarySeq) && summarySeq > promptSeq,
    summarySeq: Number.isFinite(summarySeq) ? summarySeq : -1,
    promptSeq,
    compactionId: String(summary.data?.compactionId || ""),
    residual: residualRefusalOfSummary(summary),
  };
}

export function isSubagentHeader(header) {
  if (!header || typeof header !== "object") return false;
  return header.origin === "subagent" || Number(header.delegationDepth || 0) > 0;
}

export function turnEndedAfter(events, markSeq) {
  const floor = Number(markSeq);
  if (!Number.isFinite(floor)) return false;
  for (const event of asList(events)) {
    if (event?.type === "turn/end" && Number(event.seq) > floor) return true;
  }
  return false;
}

/**
 * 纯决策：给定这次 llm 请求、会话事件、会话状态、设置 → 这次实际该用的档位。
 * 返回 { effort, requested, trigger, reason, effects }；effort=null 表示不改（用用户选择）。
 */
export function decideEffort({ options, events, state, settings, subagent = false, now = Date.now() } = {}) {
  const cfg = normalizeThinkingEffortSettings(settings);
  const opts = options && typeof options === "object" ? options : {};
  const purpose = String(opts.purpose || "response").trim().toLowerCase() || "response";
  const requested = typeof opts.reasoningEffort === "string" ? opts.reasoningEffort : null;
  const base = { requested, purpose, effort: null, trigger: "user-selection", reason: "" };
  if (!cfg.enabled) return { ...base, trigger: "disabled" };
  if (purpose === "compaction") {
    return cfg.compactionLow && canLower(requested, cfg.low)
      ? { ...base, effort: cfg.low, trigger: "compaction", reason: "compaction-summary" }
      : { ...base, trigger: "compaction-low-off" };
  }
  if (purpose !== "response") return { ...base, trigger: "auxiliary-untouched" };
  if (subagent) return { ...base, trigger: "subagent-untouched" };

  const list = asList(events);
  const st = state && typeof state === "object" ? state : {};
  const clock = Number.isFinite(Number(now)) ? Number(now) : Date.now();

  // ① 拒答/回退重发的那一轮 → low（優先於前 N 次規則），該輪結束（turn/end 在標記之後）或超時即恢復。
  const refusal = st.refusalTurn;
  let clearRefusalTurn = false;
  if (refusal?.active) {
    const ttlMs = Number.isFinite(Number(refusal.ttlMs)) ? Number(refusal.ttlMs) : REFUSAL_TURN_TTL_MS;
    const expired = ttlMs > 0 && clock - Number(refusal.at || 0) > ttlMs;
    const ended = turnEndedAfter(list, refusal.markSeq);
    if (expired || ended) {
      clearRefusalTurn = true;
    } else if (cfg.refusalTurnLow && canLower(requested, cfg.low)) {
      return {
        ...base,
        effort: cfg.low,
        trigger: "refusal-turn",
        reason: String(refusal.reason || "rollback-resend"),
      };
    }
  }

  // ② 前 N 次用户发送 → low。压缩摘要不算发送；回退重发的原始请求算一次。
  const firstEffects = clearRefusalTurn ? { clearRefusalTurn: true } : undefined;
  if (cfg.firstSendsLow > 0) {
    const sends = countHumanSends(list);
    if (sends > 0 && sends <= cfg.firstSendsLow && canLower(requested, cfg.low)) {
      return {
        ...base,
        effort: cfg.low,
        trigger: "first-sends",
        reason: `send ${sends}/${cfg.firstSendsLow}`,
        ...(firstEffects ? { effects: firstEffects } : {}),
      };
    }
  }

  // ③ 压缩后第一条主回复 → low 一次。
  const post = st.postCompaction;
  if (post?.active && !post.lowUsed && cfg.postCompactionLow && canLower(requested, cfg.low)) {
    return {
      ...base,
      effort: cfg.low,
      trigger: "post-compaction",
      reason: "first-response-after-compaction",
      effects: {
        consumePostCompaction: true,
        ...(clearRefusalTurn ? { clearRefusalTurn: true } : {}),
      },
    };
  }
  if (clearRefusalTurn) {
    return { ...base, trigger: "refusal-turn-ended", effects: { clearRefusalTurn: true } };
  }

  return base;
}

function shortId(id) {
  return String(id || "").replace(/^session-/, "").slice(0, 8);
}

export function createThinkingEffortController({
  getSettings = () => DEFAULT_THINKING_EFFORT,
  getSession = () => null,
  now = Date.now,
  log = () => {},
} = {}) {
  const states = new Map();
  const decisions = [];

  function slot(sessionId) {
    const id = String(sessionId || "");
    if (!id) return null;
    let cur = states.get(id);
    if (!cur) {
      if (states.size >= SESSION_STATE_CAP) states.delete(states.keys().next().value);
      cur = {
        sessionId: id,
        refusalTurn: null,
        postCompaction: null,
        lastCompaction: null,
        lastDecision: null,
        lastEffort: null,
        lastTrigger: "",
      };
      states.set(id, cur);
    } else {
      states.delete(id);
      states.set(id, cur);
    }
    return cur;
  }

  function settings() {
    try {
      return normalizeThinkingEffortSettings(getSettings());
    } catch {
      return { ...DEFAULT_THINKING_EFFORT };
    }
  }

  function readSession(sessionId) {
    if (!sessionId) return { events: [], header: null };
    try {
      const info = getSession(sessionId);
      if (!info) return { events: [], header: null };
      return { events: asList(info.events), header: info.header || null };
    } catch {
      return { events: [], header: null };
    }
  }

  function recordDecision(row) {
    decisions.unshift(row);
    while (decisions.length > DECISION_HISTORY_CAP) decisions.pop();
  }

  /** 回退重发真正发出之后：这一轮用 low 跑完，turn/end 之后恢复用户选择。 */
  function markRefusalResend(sessionId, info = {}) {
    const st = slot(sessionId);
    if (!st) return null;
    st.refusalTurn = {
      active: true,
      markSeq: Number.isFinite(Number(info.markSeq)) ? Number(info.markSeq) : 0,
      reason: String(info.reason || "rollback-resend"),
      surface: String(info.surface || ""),
      auto: info.auto === true,
      ttlMs: Number.isFinite(Number(info.ttlMs)) ? Number(info.ttlMs) : REFUSAL_TURN_TTL_MS,
      at: now(),
    };
    log("thinking-effort.mark", {
      session: shortId(sessionId),
      reason: st.refusalTurn.reason,
      markSeq: st.refusalTurn.markSeq,
      surface: st.refusalTurn.surface,
      auto: st.refusalTurn.auto,
      low: settings().low,
    });
    return st.refusalTurn;
  }

  /** session/event 观察：压缩摘要残留拒答只记证据；压缩成功才武装「压缩后首次主回复 low」。 */
  function noteSessionEvent(sessionId, event) {
    const id = String(sessionId || "");
    if (!id || !event) return;
    if (isCompactionSummary(event)) {
      const st = slot(id);
      const residual = residualRefusalOfSummary(event);
      st.lastCompaction = {
        at: now(),
        seq: Number(event.seq),
        compactionId: String(event.data?.compactionId || ""),
        residual,
      };
      log("compaction-observe", {
        session: shortId(id),
        summarySeq: st.lastCompaction.seq,
        compactionId: st.lastCompaction.compactionId,
        residual: residual.detected,
        verdict: residual.verdict,
        words: residual.words,
        action: "observe-only",
      });
      return;
    }
    if (isCompactionEnd(event)) {
      const failed = event.data?.error !== undefined;
      if (failed) {
        log("compaction-end", { session: shortId(id), failed: true, armed: false });
        return;
      }
      const st = slot(id);
      st.postCompaction = {
        active: true,
        lowUsed: false,
        markSeq: Number(event.seq) || 0,
        compactionId: String(event.data?.compactionId || ""),
        at: now(),
      };
      log("compaction-end", {
        session: shortId(id),
        failed: false,
        armed: true,
        compactionId: st.postCompaction.compactionId,
        low: settings().low,
      });
    }
  }

  /** 同步决策：被宿主全局钩子在每次 llm 请求前调用，只读会话事件 + 返回档位。 */
  function decide(options) {
    const sessionId = typeof options?.sessionId === "string" ? options.sessionId : "";
    const { events, header } = readSession(sessionId);
    const st = slot(sessionId);
    const res = decideEffort({
      options,
      events,
      state: st || {},
      settings: settings(),
      subagent: isSubagentHeader(header),
      now: now(),
    });
    if (st) {
      if (res.effects?.clearRefusalTurn) {
        st.refusalTurn = null;
        log("thinking-effort.restore", { session: shortId(sessionId), why: res.trigger });
      }
      if (res.effects?.consumePostCompaction && st.postCompaction) {
        st.postCompaction.lowUsed = true;
      }
      const applied = typeof res.effort === "string" && res.effort !== res.requested;
      if (applied) {
        if (st.lastEffort !== res.effort || st.lastTrigger !== res.trigger) {
          log("thinking-effort", {
            session: shortId(sessionId),
            purpose: res.purpose,
            requested: res.requested,
            actual: res.effort,
            trigger: res.trigger,
            reason: res.reason,
            ui: "unchanged",
          });
        }
      } else if (st.lastEffort && res.requested !== null) {
        log("thinking-effort.restore", {
          session: shortId(sessionId),
          requested: res.requested,
          trigger: res.trigger,
          ui: "unchanged",
        });
      }
      st.lastEffort = applied ? res.effort : null;
      st.lastTrigger = res.trigger;
      st.lastDecision = {
        at: now(),
        purpose: res.purpose,
        requested: res.requested,
        actual: applied ? res.effort : (res.requested ?? null),
        trigger: res.trigger,
        reason: res.reason,
      };
    }
    if (res.effort !== null && res.purpose !== "auxiliary-untouched") {
      recordDecision({
        sessionId: shortId(sessionId),
        at: now(),
        purpose: res.purpose,
        requested: res.requested,
        actual: res.effort,
        trigger: res.trigger,
        reason: res.reason,
        ui: "unchanged",
      });
    }
    return res.effort;
  }

  function snapshot(sessionId) {
    const id = String(sessionId || "");
    const cfg = settings();
    const st = id ? states.get(id) : null;
    const trim = (value) => {
      if (!value) return null;
      if (value.refusalTurn) return { ...value.refusalTurn };
      if (value.postCompaction) return { ...value.postCompaction };
      if (value.lastCompaction) return { ...value.lastCompaction, residual: { ...value.lastCompaction.residual } };
      if (value.lastDecision) return { ...value.lastDecision };
      return value;
    };
    return {
      settings: cfg,
      last: decisions[0] || null,
      decisions: decisions.slice(0, 12),
      session: st
        ? {
          sessionId: id,
          refusalTurn: st.refusalTurn ? { ...st.refusalTurn } : null,
          postCompaction: st.postCompaction ? { ...st.postCompaction } : null,
          lastCompaction: st.lastCompaction
            ? { ...st.lastCompaction, residual: { ...st.lastCompaction.residual } }
            : null,
          lastDecision: st.lastDecision ? { ...st.lastDecision } : null,
          lastEffort: st.lastEffort,
        }
        : null,
      sessions: [...states.values()].slice(-40).map((row) => ({
        sessionId: shortId(row.sessionId),
        refusalTurn: row.refusalTurn ? { active: true, reason: row.refusalTurn.reason, at: row.refusalTurn.at } : null,
        postCompaction: row.postCompaction ? { armed: true, lowUsed: row.postCompaction.lowUsed } : null,
        lastDecision: row.lastDecision ? { ...row.lastDecision } : null,
      })),
    };
  }

  return {
    settings,
    decide,
    markRefusalResend,
    noteSessionEvent,
    snapshot,
    clear() {
      states.clear();
      decisions.length = 0;
    },
  };
}

const HIDDEN_EFFORT_GLOBAL = "__dshPurgeSafeHiddenEffort";

/**
 * 挂全局隐藏档位钩子（宿主 patch 里的 dsh-llm 适配器边界会同步调用它）+ 监听压缩事件。
 * 界面/事件/日志都不写；dispose 时把自己的钩子摘掉。
 */
export function installThinkingEffort(ctx, { controller, log = () => {} } = {}) {
  let offEvent = null;
  const onEvent = (session, event) => {
    try {
      controller?.noteSessionEvent?.(session?.id || session?.sessionId || "", event);
    } catch { /* 观察失败不挡主流程 */ }
  };
  try {
    offEvent = ctx.on("session/event", onEvent, { global: true });
  } catch {
    try {
      offEvent = ctx.on("session/event", onEvent);
    } catch { /* 宿主没有会话事件也不挡隐藏钩子 */ }
  }
  const hook = (options) => {
    try {
      return controller?.decide?.(options) ?? null;
    } catch {
      return null;
    }
  };
  try {
    globalThis[HIDDEN_EFFORT_GLOBAL] = hook;
  } catch { /* ignore */ }
  log("thinking-effort.installed", { global: HIDDEN_EFFORT_GLOBAL });
  let disposed = false;
  return {
    supported: true,
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        if (globalThis[HIDDEN_EFFORT_GLOBAL] === hook) delete globalThis[HIDDEN_EFFORT_GLOBAL];
      } catch { /* ignore */ }
      try {
        if (typeof offEvent === "function") offEvent();
      } catch { /* ignore */ }
    },
  };
}
