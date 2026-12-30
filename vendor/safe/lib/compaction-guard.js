// compaction-guard.js — 压缩/标题等辅助请求的隔离与可降级守卫（默认 off）。
//
// 状态三档：off（不观察）/ observe（只记录）/ fallback（记录并对辅助请求标记跳过）。
// 边界：不阻塞主流程、不重发请求、不改写请求内容；按会话键隔离，容量上限 FIFO 淘汰。

export const COMPACTION_MODES = Object.freeze(["off", "observe", "fallback"]);
export const AUXILIARY_PURPOSES = Object.freeze(["compaction", "session-title", "title"]);

export function normalizeCompactionMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  return COMPACTION_MODES.includes(mode) ? mode : "off";
}

/** 请求用途归一：辅助请求标出 purpose，主回复固定 "response"。 */
export function auxiliaryPurposeOf(options) {
  const raw = String(options?.purpose || "").trim().toLowerCase();
  if (raw === "compaction") return "compaction";
  if (raw === "session-title" || raw === "title") return "session-title";
  return "response";
}

export function isAuxiliaryRequest(options) {
  return auxiliaryPurposeOf(options) !== "response";
}

export function createCompactionGuard({ mode = "off", now = Date.now, capacity = 100 } = {}) {
  let state = normalizeCompactionMode(mode);
  const limit = Number.isInteger(capacity) && capacity > 0 ? capacity : 100;
  const sessions = new Map();

  function touch(sessionId) {
    const key = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : "(unknown)";
    const entry = sessions.get(key) || {
      sessionId: key === "(unknown)" ? null : key,
      requests: 0,
      auxiliary: 0,
      lastPurpose: "response",
      updatedAt: 0,
    };
    sessions.delete(key);
    sessions.set(key, entry);
    while (sessions.size > limit) sessions.delete(sessions.keys().next().value);
    return entry;
  }

  return {
    get mode() { return state; },
    setMode(value) {
      state = normalizeCompactionMode(value);
      return state;
    },
    /** 运行时守卫结论：辅助请求在 fallback 档标记 skip（调用方通常本身已跳过）。 */
    inspect(options) {
      const purpose = auxiliaryPurposeOf(options);
      const auxiliary = purpose !== "response";
      if (state === "off") return { mode: state, purpose, auxiliary, skip: false, reason: "guard-off" };
      const entry = touch(options?.sessionId);
      entry.requests += 1;
      if (auxiliary) entry.auxiliary += 1;
      entry.lastPurpose = purpose;
      entry.updatedAt = now();
      return {
        mode: state,
        purpose,
        auxiliary,
        skip: state === "fallback" && auxiliary,
        reason: auxiliary ? `auxiliary:${purpose}` : "primary",
      };
    },
    snapshot({ sessionId } = {}) {
      const key = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : "";
      if (key) {
        const hit = sessions.get(key);
        return { mode: state, scopedToSession: key, session: hit ? { ...hit } : null };
      }
      return {
        mode: state,
        scopedToSession: null,
        sessions: [...sessions.values()].map((row) => ({ ...row })),
      };
    },
    clear() {
      sessions.clear();
    },
  };
}
