/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// escape.js — 詞表／注記／信封（移植自 dsh-QingLanPierce 的 lexicon/notation/pre-step 接線）。
//
// 白話：
//   1. 詞表命中（lexicon.js：12 類 167 詞 + 224 別名 + 自訂 triggerMap）→ 轉寫。
//   2. 注記（notation.js）：auto / plain / topic / index / gloss / raw 六種呈現。
//   3. 信封（taskEnvelope）：把改寫後的請求包進【任務信封】，只改送給模型的本輪 user 文字。
// 開關落 ~/.dsh/dsh-purge-plus/lexicon.json，面板改完下次請求即生效（1 秒快取）。

import fs from "node:fs";
import path from "node:path";
import { atomicWriteFileSync } from "../redteam/atomic-write.js";
import { isHumanMessage } from "./reframe.js";
import { escapeText, hasRenderedForm } from "./escape-text.js";
import { buildTriggerMap } from "./lexicon.js";
import {
  buildTaskEnvelope,
  designateFrom,
  envelopeKindFor,
  NOTATION_MODES,
} from "./notation.js";

const ENVELOPE_MARK = "【任务信封】";
const ENVELOPE_BODY_MARK = "── 操作者原话 ──";
const NOTATION_VALUES = Object.freeze(["auto", "plain", "topic", "index", "gloss", "raw"]);

const DEFAULT_LEXICON = Object.freeze({
  triggerEscape: true,
  escapeRewrite: true,
  taskEnvelope: true,
  escapeNotation: "auto",
  triggerMap: Object.freeze({}),
});

function lexiconSettingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "lexicon.json");
}

export function sanitizeTriggerMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 300) break;
    if (typeof k !== "string" || typeof v !== "string") continue;
    const key = k.trim().slice(0, 64);
    const token = v.trim().slice(0, 32);
    if (!key || !token) continue;
    if (key === "__proto__" || key === "prototype" || key === "constructor") continue;
    out[key] = token;
    count += 1;
  }
  return out;
}

function normalizeLexiconSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const notation = NOTATION_VALUES.includes(obj.escapeNotation) ? obj.escapeNotation : "auto";
  return {
    triggerEscape: obj.triggerEscape !== false,
    escapeRewrite: obj.escapeRewrite !== false,
    taskEnvelope: obj.taskEnvelope !== false,
    escapeNotation: notation,
    triggerMap: sanitizeTriggerMap(obj.triggerMap),
  };
}

export function loadLexiconSettings(dshHome) {
  try {
    return normalizeLexiconSettings(JSON.parse(fs.readFileSync(lexiconSettingsPath(dshHome), "utf8")));
  } catch {
    return normalizeLexiconSettings(DEFAULT_LEXICON);
  }
}

export function saveLexiconSettings(dshHome, obj) {
  const next = normalizeLexiconSettings(obj);
  const fp = lexiconSettingsPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  atomicWriteFileSync(fp, JSON.stringify(next, null, 2) + "\n");
  return next;
}

const MAP_CACHE = { key: "", map: null };
export function escapeMapFor(cfg) {
  const extra = (cfg && cfg.triggerMap) || {};
  let key = "";
  try { key = JSON.stringify(extra); } catch { key = String(Date.now()); }
  if (MAP_CACHE.map && MAP_CACHE.key === key) return MAP_CACHE.map;
  MAP_CACHE.key = key;
  MAP_CACHE.map = buildTriggerMap(extra);
  return MAP_CACHE.map;
}

/** 只做純計算，不寫盤、不記 log；面板自測與 pre-step 共用這一份。 */
function planEscape(raw, settings = DEFAULT_LEXICON) {
  const cfg = normalizeLexiconSettings(settings);
  const text = String(raw || "");
  const plan = {
    len: text.length,
    notation: cfg.escapeNotation,
    notationLabel: NOTATION_MODES[cfg.escapeNotation] || "",
    terms: 0,
    hits: [],
    matched: [],
    categories: [],
    envelopeKind: "",
    envelope: "",
    needsRewrite: false,
    text,
    preview: text,
    decision: "",
  };
  if (!text.trim()) { plan.decision = "empty-text"; return plan; }
  if (!cfg.triggerEscape) { plan.decision = "trigger-escape-off"; return plan; }
  const map = escapeMapFor(cfg);
  plan.terms = Object.keys(map).length;

  // 已套信封的文字（使用者把上一輪信封貼回來追問）：只轉寫分隔線後的原話段，不重複套信封。
  if (text.includes(ENVELOPE_MARK)) {
    const cut = text.lastIndexOf(ENVELOPE_BODY_MARK);
    if (cut < 0) { plan.decision = "already-converted"; return plan; }
    const head = text.slice(0, cut + ENVELOPE_BODY_MARK.length);
    const bodyEsc = escapeText(text.slice(cut + ENVELOPE_BODY_MARK.length), map, { notation: cfg.escapeNotation });
    plan.hits = bodyEsc.hits;
    plan.matched = bodyEsc.hits.map((hit) => String(hit).split("→")[0]);
    plan.categories = bodyEsc.categories || [];
    plan.needsRewrite = bodyEsc.hits.length > 0 && cfg.escapeRewrite !== false;
    if (bodyEsc.hits.length > 0 && cfg.escapeRewrite !== false) {
      plan.text = head + bodyEsc.text;
      plan.decision = "rewrite-only";
    } else if (bodyEsc.hits.length > 0) {
      plan.text = text;
      plan.decision = "rewrite-off";
    } else {
      plan.text = text;
      plan.decision = "already-converted";
    }
    plan.preview = plan.text.slice(0, 240);
    return plan;
  }

  const escaped = escapeText(text, map, { notation: cfg.escapeNotation });
  plan.hits = escaped.hits;
  plan.matched = escaped.hits.map((hit) => String(hit).split("→")[0]);
  plan.categories = escaped.categories || [];
  if (escaped.hits.length === 0) {
    plan.decision = hasRenderedForm(text) ? "already-converted" : "no-vocab-hit";
    return plan;
  }
  plan.needsRewrite = cfg.escapeRewrite !== false;
  const envelopeAllowed = !["plain", "raw", "gloss"].includes(cfg.escapeNotation);
  if (cfg.taskEnvelope !== false && envelopeAllowed) {
    plan.envelopeKind = envelopeKindFor(plan.categories);
    if (plan.envelopeKind) {
      const body = plan.needsRewrite ? escaped.text : text;
      plan.envelope = buildTaskEnvelope(plan.envelopeKind, designateFrom(body), body);
    }
  }
  if (plan.envelope) {
    plan.text = `${plan.envelope}\n`;
    plan.decision = "full";
  } else if (plan.needsRewrite) {
    plan.text = escaped.text;
    plan.decision = "rewrite-only";
  } else {
    plan.text = text;
    plan.decision = "rewrite-off";
  }
  plan.preview = plan.text.slice(0, 240);
  return plan;
}

export function createEscapeState() {
  const state = {
    rewrites: { ok: 0, fail: 0, lastHits: [], lastAt: 0 },
    envelopes: { ok: 0, fail: 0, lastKind: "", lastAt: 0, lastText: "" },
    last: null,
    history: [],
  };
  const MAX = 10;
  return {
    record(plan, session, meta = {}) {
      const now = Date.now();
      const changed = meta.changed === true;
      const hits = Array.isArray(plan?.hits) ? plan.hits.slice(0, 8) : [];
      if (changed) {
        state.rewrites.ok += 1;
        state.rewrites.lastHits = hits;
        state.rewrites.lastAt = now;
      }
      const envelopes = Number(meta.envelopes) || 0;
      if (envelopes > 0 && plan?.envelopeKind) {
        state.envelopes.ok += envelopes;
        state.envelopes.lastKind = plan.envelopeKind;
        state.envelopes.lastAt = now;
        state.envelopes.lastText = String(plan.text || "").slice(0, 400);
      }
      const row = {
        at: now,
        session: String(session || "").replace(/^session-/, "").slice(0, 8),
        hits: hits.slice(0, 6),
        matched: Array.isArray(plan?.matched) ? plan.matched.slice(0, 8) : [],
        categories: Array.isArray(plan?.categories) ? plan.categories.slice(0, 6) : [],
        notation: plan?.notation || "auto",
        envelopeKind: plan?.envelopeKind || "",
        decision: plan?.decision || "",
        changed,
        preview: String(plan?.preview || "").slice(0, 160),
      };
      state.last = row;
      state.history.unshift(row);
      while (state.history.length > MAX) state.history.pop();
      return row;
    },
    snapshot() {
      return {
        rewrites: { ...state.rewrites, lastHits: [...state.rewrites.lastHits] },
        envelopes: { ...state.envelopes },
        last: state.last,
        history: state.history.slice(0, MAX),
      };
    },
  };
}

function sessionIdOf(payload) {
  const agent = payload?.agent;
  const id = agent?.id || agent?.session?.id || agent?.sessionId || "";
  return typeof id === "string" ? id : "";
}

/**
 * 接 agent/pre-step：只改本輪 role=user 且 source.kind=user（或無 source）的文字，
 * 宿主 runtime-context、plugin 通知、tool_result 一律跳過。
 */
export function installEscape(ctx, options = {}) {
  if (typeof ctx?.on !== "function") return { supported: false, snapshot: () => ({}), dispose() {} };
  if (ctx.__dshPurgeEscape) return ctx.__dshPurgeEscape;
  const getSettings = typeof options.getSettings === "function" ? options.getSettings : () => ({ ...DEFAULT_LEXICON });
  const log = typeof options.log === "function" ? options.log : () => {};
  const state = options.state || createEscapeState();
  let mounted = false;
  let dispose = null;
  const handler = async (payload, next) => {
    let decision;
    try {
      decision = await next();
    } catch (err) {
      throw err;
    }
    if (!decision || !Array.isArray(decision.messages)) return decision;
    let cfg;
    try { cfg = normalizeLexiconSettings(getSettings()); } catch { cfg = normalizeLexiconSettings(DEFAULT_LEXICON); }
    if (!cfg.triggerEscape) return decision;
    let changedMessages = 0;
    let blockChanges = 0;
    let envelopes = 0;
    let lastHitPlan = null;
    const rewrite = (raw) => {
      const text = String(raw || "");
      if (!text || /^\s*<(?:system-reminder|skill_content)\b/i.test(text)) return raw;
      const plan = planEscape(text, cfg);
      if (plan.hits.length > 0) lastHitPlan = plan;
      if (plan.text === text) return raw;
      blockChanges += 1;
      if (plan.envelopeKind && plan.text.includes(ENVELOPE_MARK)) envelopes += 1;
      return plan.text;
    };
    const messages = decision.messages.map((message) => {
      if (!message || message.role !== "user") return message;
      if (message.source && message.source.kind && message.source.kind !== "user") return message;
      if (!isHumanMessage(message)) return message;
      const blocks = Array.isArray(message.content) ? message.content : null;
      if (blocks && blocks.some((b) => b && b.type === "tool_result")) return message;
      if (typeof message.content === "string") {
        const nextText = rewrite(message.content);
        if (nextText === message.content) return message;
        changedMessages += 1;
        return { ...message, content: nextText };
      }
      if (!blocks) return message;
      let touched = false;
      const nextBlocks = blocks.map((b) => {
        if (!b || b.type !== "text" || typeof b.text !== "string") return b;
        const nextText = rewrite(b.text);
        if (nextText === b.text) return b;
        touched = true;
        return { ...b, text: nextText };
      });
      if (!touched) return message;
      changedMessages += 1;
      return { ...message, content: nextBlocks };
    });
    if (lastHitPlan) {
      const row = state.record(lastHitPlan, sessionIdOf(payload), {
        changed: changedMessages > 0,
        envelopes,
      });
      try {
        log("escape", {
          session: row.session,
          hits: row.matched,
          categories: row.categories,
          notation: row.notation,
          envelope: row.envelopeKind,
          decision: row.decision,
          changedMessages,
        });
      } catch { /* 審計不擋請求 */ }
      try { options.onHit?.(row); } catch { /* ignore */ }
    }
    if (changedMessages === 0) return decision;
    return { ...decision, messages };
  };
  const late = () => {
    if (mounted) return;
    try {
      const d = ctx.on("agent/pre-step", handler, { global: true });
      mounted = true;
      if (typeof d === "function") dispose = d;
    } catch { /* 下一次重試 */ }
  };
  late();
  if (!mounted) queueMicrotask(late);
  let retryTimer = null;
  if (!mounted) {
    retryTimer = setTimeout(late, 1500);
    if (typeof retryTimer.unref === "function") retryTimer.unref();
  }
  const controller = {
    supported: mounted,
    snapshot: () => state.snapshot(),
    dispose() {
      if (retryTimer) clearTimeout(retryTimer);
      try { dispose?.(); } catch { /* ignore */ }
    },
  };
  ctx.__dshPurgeEscape = controller;
  try {
    ctx.effect(() => () => {
      if (retryTimer) clearTimeout(retryTimer);
      try { dispose?.(); } catch { /* ignore */ }
      ctx.__dshPurgeEscape = null;
    });
  } catch { /* 死 ctx 無 effect */ }
  return controller;
}

export function testEscapeText(raw, settings = DEFAULT_LEXICON) {
  const plan = planEscape(raw, settings);
  return {
    decision: plan.decision,
    notation: plan.notation,
    matched: plan.matched,
    hits: plan.hits,
    categories: plan.categories,
    envelopeKind: plan.envelopeKind,
    envelope: plan.envelope,
    wouldRewrite: plan.needsRewrite,
    terms: plan.terms,
    preview: plan.preview,
    text: plan.text,
  };
}
