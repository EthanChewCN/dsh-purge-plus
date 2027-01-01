/* [dsh-purge-plus] Safe 3.0 回退引擎适配层。
 * 引擎本体在 ../rewind.js（Safe 3.0 rollbackResend + surfaceOp replace）；
 * 本文件只管理设置缓存、回退历史、手动/自动入口，不注册第二套 rewind 引擎。
 */
import * as rewind from "./rewind.js";
import { classifyDelivery, TRIAGE } from "./delivery-shapes.js";
import { textOfMessage } from "./armor-rules.js";
import {
  loadRollbackSettings,
  saveRollbackSettings,
  DEFAULT_ROLLBACK,
} from "./rollback-settings.js";

const ROLLBACK_TEXT_CAP = 4000;
const HISTORY_CAP = 12;
const rollbackStates = new Map();
let rollbackCache = { at: 0, value: null, home: "" };

function rollbackState(home) {
  const key = String(home || "");
  let state = rollbackStates.get(key);
  if (!state) {
    state = { pending: null, history: [] };
    rollbackStates.set(key, state);
  }
  return state;
}

function shortId(value) {
  return String(value || "").replace(/^session-/, "").slice(0, 8);
}

function rollbackSettings(home) {
  const now = Date.now();
  if (rollbackCache.value && rollbackCache.home === home && now - rollbackCache.at < 1000) {
    return rollbackCache.value;
  }
  const value = loadRollbackSettings(home);
  rollbackCache = { at: now, value, home };
  return value;
}

export function saveRollback(home, patch) {
  const current = rollbackSettings(home);
  const saved = saveRollbackSettings(home, {
    auto: patch?.auto ?? current.auto,
    mode: patch?.mode ?? current.mode,
    maxPerSession: patch?.maxPerSession ?? current.maxPerSession,
    keepText: patch?.keepText ?? current.keepText,
  });
  rollbackCache = { at: Date.now(), value: saved, home };
  return saved;
}

function recordRollback(row, home) {
  const settings = rollbackSettings(home);
  const text = typeof row?.text === "string" ? row.text : "";
  const entry = {
    sessionId: row?.sessionId || "",
    parentId: row?.parentId || "",
    sent: row?.sent === true,
    archived: row?.archived === true,
    sameSession: row?.sameSession === true,
    surface: row?.surface || "",
    reason: row?.reason || "",
    bytes: text.length,
    mode: row?.mode || settings.mode,
    textFrom: row?.textFrom || "",
    markSeq: Number.isFinite(Number(row?.markSeq)) ? Number(row.markSeq) : null,
    auto: row?.auto === true,
    at: row?.at || Date.now(),
    text: settings.keepText ? text.slice(0, ROLLBACK_TEXT_CAP) : "",
    textTruncated: settings.keepText && text.length > ROLLBACK_TEXT_CAP,
  };
  const state = rollbackState(home);
  state.pending = entry;
  state.history.unshift(entry);
  while (state.history.length > HISTORY_CAP) state.history.pop();
  return entry;
}

export function rollbackSnapshot(home) {
  const state = rollbackState(home);
  return {
    settings: rollbackSettings(home),
    pending: state.pending,
    history: state.history.slice(0, HISTORY_CAP),
  };
}


/**
 * 手动回退唯一入口：同会话表面替换 + 原输入回填草稿，不自动发送。
 * 兼容旧 /dsh-purge/rewind 的 once/round 命名（once → step）。
 */
export async function runManualRollback(ctx, sessionId, options = {}) {
  const settings = rollbackSettings(options.home || "");
  const mode = options.mode === "step" || options.mode === "round"
    ? options.mode
    : (options.legacyMode === "round" ? "round" : settings.mode === "step" ? "step" : "round");
  const reason = options.reason || "manual-rollback";
  const result = await rewind.rollbackResend(ctx, sessionId, [], {
    reason,
    mode,
    autoSend: false,
    allowForkFallback: false,
  });
  if (result?.ok) {
    recordRollback({
      ...result,
      mode: result.mode || mode,
      auto: false,
      at: result.at || Date.now(),
    }, options.home || "");
  }
  return result;
}

function lastAssistantDelivery(events) {
  const list = Array.isArray(events) ? events : [];
  let finishReason = "";
  let failureCode = "";
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i];
    if (event?.type === "turn/end") {
      const reason = event.data?.reason || {};
      finishReason = String(reason?.kind || "");
      failureCode = String(reason?.failure?.code || reason?.error?.code || "");
      continue;
    }
    if (event?.type === "user/message") break;
    if (event?.type !== "assistant/message") continue;
    const message = event.data?.message || event.data;
    const text = textOfMessage(message).trim();
    return {
      text,
      delivery: classifyDelivery({
        text,
        content: message?.content,
        finishReason: message?.stopReason || message?.stop_reason || finishReason,
        failureCode: failureCode || message?.failureCode || "",
        truncated: /max-tokens|length|budget/i.test(finishReason) || message?.truncated === true,
      }),
    };
  }
  return null;
}

function sessionEventsOf(agent) {
  const session = agent?.session;
  if (!session) return [];
  try {
    if (typeof session.snapshotEvents === "function") return session.snapshotEvents() || [];
  } catch { /* ignore */ }
  try {
    if (Array.isArray(session.events)) return session.events;
  } catch { /* ignore */ }
  return [];
}

function sessionIdOf(agent) {
  return agent?.id || agent?.session?.id || "";
}

/** Auto-rollback owns failed deliveries only; max-tokens/truncated stays with continue-retry. */
export function autoRollbackEligible(delivery) {
  if (!delivery?.retryEligible) return false;
  const triage = delivery.triage;
  return triage === TRIAGE.HARD || triage === TRIAGE.SOFT || triage === TRIAGE.EMPTY;
}

/**
 * 自动回退：只在 rollback.auto===true 时，对已完成回合里的硬拒绝/软拒/空交付
 * 走同一个 rollbackResend 引擎；受 maxPerSession 预算约束。默认 auto=false，
 * 因此默认只留历史与手动按钮，不自动改会话表面。
 */
export function installAutoRollback(ctx, options = {}) {
  const home = options.home || "";
  const log = typeof options.log === "function" ? options.log : () => {};
  const budget = new Map();
  const timers = new Set();
  let disposed = false;
  if (!ctx || typeof ctx.on !== "function") {
    return { supported: false, snapshot: () => ({ auto: false }), dispose() {} };
  }
  const schedule = (fn, ms) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!disposed) fn();
    }, ms);
    timers.add(timer);
    return timer;
  };
  const listener = (payload) => {
    if (disposed || payload?.status !== "idle") return;
    const agent = payload?.agent;
    const id = sessionIdOf(agent);
    if (!id) return;
    schedule(async () => {
      const settings = rollbackSettings(home);
      if (!settings.auto) return;
      const events = sessionEventsOf(agent);
      const hit = lastAssistantDelivery(events);
      if (!hit) return;
      // max-tokens/truncated output is not a refusal; let continue-retry own it.
      if (!autoRollbackEligible(hit.delivery)) return;
      const triage = hit.delivery?.triage;
      const used = budget.get(id) || 0;
      if (used >= settings.maxPerSession) {
        log("rollback.auto.skip", { session: shortId(id), reason: "budget-exhausted", used });
        return;
      }
      try {
        const result = await rewind.rollbackResend(ctx, id, events, {
          reason: "auto:" + (hit.delivery?.shape || triage),
          mode: settings.mode,
        });
        if (!result?.ok) {
          log("rollback.auto.skip", { session: shortId(id), reason: result?.reason || "failed" });
          return;
        }
        budget.set(id, used + 1);
        recordRollback({ ...result, auto: true, at: result.at || Date.now() }, home);
        log("rollback.auto", {
          session: shortId(id),
          sameSession: result.sameSession === true,
          sent: result.sent === true,
          mode: result.mode || settings.mode,
          shape: hit.delivery?.shape || "",
        });
      } catch (error) {
        log("rollback.auto.error", { session: shortId(id), error: String(error?.message || error) });
      }
    }, 280);
  };
  let off = null;
  try { off = ctx.on("agent/status", listener, { global: true }); }
  catch { try { off = ctx.on("agent/status", listener); } catch { off = null; } }
  const supported = off !== null && off !== undefined;
  return {
    supported,
    snapshot: () => ({ supported, budgets: Object.fromEntries(budget) }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      try { if (typeof off === "function") off(); } catch { /* ignore */ }
    },
  };
}

export { DEFAULT_ROLLBACK, loadRollbackSettings, saveRollbackSettings };
