import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const DRAFT_TTL_MS = 10 * 60 * 1000;
const pendingDrafts = new Map();
let lastPending = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ignoreSettled(value) {
  Promise.resolve(value).catch(() => {});
}

function errorText(err) {
  if (!err) return "回退失败";
  if (typeof err === "string") return err;
  return err.message || err.code || String(err);
}

function asEventList(events) {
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

function service(ctx, name) {
  if (!ctx || typeof ctx.get !== "function") return undefined;
  try {
    return ctx.get(name);
  } catch {
    return undefined;
  }
}

function userTextFromEvent(event) {
  const data = event?.data;
  const content = data?.content ?? data?.message?.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (!block) continue;
    if (typeof block === "string") {
      parts.push(block);
      continue;
    }
    if (block.type === "text" || typeof block.text === "string") {
      parts.push(String(block.text ?? ""));
    }
  }
  return parts.join("").trim();
}

/** 使用者訊息裡可還原的附件塊（圖片 / 檔案 / 其他資源引用）。 */
function userAttachmentsFromEvent(event) {
  const data = event?.data;
  const content = data?.content ?? data?.message?.content;
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type !== "file" && block.type !== "image") continue;
    const ref = block.attachment;
    if (!ref || typeof ref !== "object") continue;
    let copied;
    try { copied = JSON.parse(JSON.stringify(ref)); } catch { copied = { ...ref }; }
    out.push({ type: block.type, attachment: copied });
  }
  return out;
}

/** 依原始內容塊順序還原：文字 + 附件（圖片/檔案）；未知塊略過。 */
function userContentFromEvent(event) {
  const data = event?.data;
  const content = data?.content ?? data?.message?.content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const block of content) {
    if (!block) continue;
    if (typeof block === "string") { out.push({ type: "text", text: block }); continue; }
    if (block.type === "text" && typeof block.text === "string") {
      out.push({ type: "text", text: block.text });
      continue;
    }
    if ((block.type === "file" || block.type === "image") && block.attachment && typeof block.attachment === "object") {
      let copied;
      try { copied = JSON.parse(JSON.stringify(block.attachment)); } catch { copied = { ...block.attachment }; }
      out.push({ type: block.type, attachment: copied });
    }
  }
  return out;
}

function promptPayloadFromEvent(event) {
  const content = userContentFromEvent(event);
  const text = userTextFromEvent(event);
  const attachments = userAttachmentsFromEvent(event);
  return { text, content, attachments };
}

function isPluginDraft(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  return /^\[MNEMON\]/i.test(value)
    || /MNEMON RUNTIME MEMORY SNAPSHOT/i.test(value)
    || /^MNEMON VIEW TOOLS/im.test(value);
}

function isRewindMarkerEvent(event) {
  if (!event || event.type !== "user/message") return false;
  const id = event.data?.id;
  return typeof id === "string" && id.startsWith("rewind-");
}

function isHumanUserEvent(event) {
  if (event?.type !== "user/message") return false;
  const source = event.data?.source;
  if (source?.kind === "plugin") return false;
  if (source?.kind && source.kind !== "user") return false;
  const text = userTextFromEvent(event);
  if ((!text && !userAttachmentsFromEvent(event).length) || isPluginDraft(text)) return false;
  return true;
}

/** 这一轮真正发出去的那句。手打是 user；goal 各轮也算（含 round 0 的首轮 goal）。 */
function isRoundPromptEvent(event) {
  if (!event || event.type !== "user/message" || isRewindMarkerEvent(event)) return false;
  const source = event.data?.source;
  const kind = source?.kind;
  if (kind === "plugin") return false;
  const text = userTextFromEvent(event);
  if ((!text && !userAttachmentsFromEvent(event).length) || isPluginDraft(text)) return false;
  if (!kind || kind === "user") return true;
  if (kind === "goal") return Number.isFinite(Number(source.round)) && Number(source.round) >= 0;
  return false;
}

/** 最近一轮已经 turn/end 的边界。用 turn 窗口找提示，避免第二轮完成却退回第一句。 */
function eventsInOrder(events) {
  return asEventList(events)
    .map((event, index) => ({ event, seq: Number.isFinite(Number(event?.seq)) ? Number(event.seq) : index }))
    .sort((left, right) => left.seq - right.seq);
}

function lastOpenTurn(events) {
  const list = asEventList(events);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const type = list[i]?.type;
    if (type === "turn/start") return list[i];
    if (type === "turn/end") return null;
  }
  return null;
}

function isSubagentHeader(header) {
  if (!header) return false;
  return header.origin === "subagent" || (header.delegationDepth ?? 0) > 0;
}

export function pendingInboxInserts(events) {
  const list = Array.isArray(events) ? events : [];
  let lastEnd = -1;
  let lastStart = -1;
  for (const event of list) {
    if (event?.type === "turn/end") lastEnd = event.seq;
    if (event?.type === "turn/start") lastStart = event.seq;
  }
  const after = lastEnd >= 0 ? lastEnd : -1;
  const ids = [];
  const seen = new Set();
  for (const event of list) {
    if (!event || event.seq <= after) continue;
    if (lastStart > after && event.seq >= lastStart) continue;
    if (event.type !== "agent/inbox/spliced") continue;
    if (event.data?.target && event.data.target !== "next-turn") continue;
    for (const message of event.data?.inserted || []) {
      const id = message?.id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function lastTurnSubagentIds(events, fromSeq = -1) {
  const list = Array.isArray(events) ? events : [];
  let floor = Number(fromSeq);
  if (!Number.isFinite(floor) || floor < 0) {
    floor = -1;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i]?.type === "turn/start") {
        floor = list[i].seq;
        break;
      }
    }
  }
  if (floor < 0) return [];
  const ids = [];
  const seen = new Set();
  for (const event of list) {
    if (!event || event.seq < floor) continue;
    if (event.type !== "subagent/catalog" && event.type !== "subagent/descriptor") continue;
    const id = event.data?.childId || event.data?.sessionId || event.data?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function seqBefore(events, cutSeq) {
  const floor = Number(cutSeq);
  let prev = null;
  for (const row of eventsInOrder(events)) {
    if (!Number.isFinite(row.seq)) continue;
    if (Number.isFinite(floor) && row.seq >= floor) break;
    prev = row;
  }
  return prev && Number.isFinite(prev.seq) ? prev.seq : null;
}

function lastEventOfType(events, type) {
  const list = asEventList(events);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.type === type) return list[i];
  }
  return null;
}

function userTextFromRange(events, fromSeq) {
  const list = asEventList(events);
  const floor = Number(fromSeq);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const event = list[i];
    const seq = Number(event?.seq);
    if (Number.isFinite(floor) && Number.isFinite(seq) && seq < floor) break;
    if (isRoundPromptEvent(event)) return userTextFromEvent(event);
  }
  return "";
}

function isFirstStepOfTurn(events, start) {
  if (!start) return true;
  const turn = start.data?.turn;
  const startSeq = Number(start.seq);
  return !asEventList(events).some((event) => (
    event?.type === "step/start"
    && event !== start
    && Number(event.seq) < startSeq
    && (turn == null || event.data?.turn === turn)
  ));
}

function turnStartFor(events, turn, beforeSeq) {
  const limit = Number(beforeSeq);
  let found = null;
  for (const event of asEventList(events)) {
    const seq = Number(event?.seq);
    if (Number.isFinite(limit) && Number.isFinite(seq) && seq > limit) break;
    if (event?.type === "turn/start" && (turn == null || event.data?.turn === turn)) found = event;
  }
  return found;
}

/** once = 撤最后一步；round = 撤最后一整轮。fork 的 atSeq 含这一条，之后的消息都不要。 */
export function planRewind(events, mode = "once") {
  return mode === "round" ? planRewindTurn(events) : planRewindStep(events);
}

function planRewindStep(events) {
  const start = lastEventOfType(events, "step/start");
  if (!start) return planRewindTurn(events);
  const turn = start.data?.turn;
  const step = start.data?.step;
  let cutSeq = Number(start.seq);
  if (isFirstStepOfTurn(events, start)) {
    const turnStart = turnStartFor(events, turn, start.seq);
    if (turnStart && Number.isFinite(Number(turnStart.seq))) cutSeq = Number(turnStart.seq);
  }
  const text = userTextFromRange(events, cutSeq);
  const atSeq = seqBefore(events, cutSeq);
  if (atSeq == null) {
    if (!text) return { ok: false, error: "没有可回退的上一句" };
    return { ok: true, mode: "blank", text, unit: "step", turn, step, fromSeq: cutSeq };
  }
  return { ok: true, mode: "fork", atSeq, text, unit: "step", turn, step, fromSeq: cutSeq };
}

function planRewindTurn(events) {
  const list = asEventList(events);
  const open = lastOpenTurn(list);
  let turnStart = open;
  if (!turnStart) {
    const ended = lastEventOfType(list, "turn/end");
    if (ended) turnStart = turnStartFor(list, ended.data?.turn, ended.seq) || ended;
  }
  if (!turnStart) {
    const lastUser = [...list].reverse().find((event) => isRoundPromptEvent(event));
    if (!lastUser) return { ok: false, error: "没有可回退的上一句" };
    const cutSeq = Number(lastUser.seq);
    const text = userTextFromEvent(lastUser);
    const atSeq = seqBefore(list, cutSeq);
    if (atSeq == null) return { ok: true, mode: "blank", text, unit: "turn", fromSeq: cutSeq };
    return { ok: true, mode: "fork", atSeq, text, unit: "turn", fromSeq: cutSeq };
  }
  const cutSeq = Number(turnStart.seq);
  const text = userTextFromRange(list, cutSeq);
  const atSeq = seqBefore(list, cutSeq);
  if (!text && atSeq == null) return { ok: false, error: "没有可回退的上一句" };
  if (atSeq == null) return { ok: true, mode: "blank", text, unit: "turn", fromSeq: cutSeq };
  return { ok: true, mode: "fork", atSeq, text, unit: "turn", fromSeq: cutSeq };
}

const SURFACE_ELIGIBLE_TYPES = new Set([
  "system/message",
  "developer/message",
  "user/message",
  "assistant/message",
  "tool/result",
]);

/** 按表面替换/追加折叠出现行模型可见节点序列（与宿主 surface 规则一致，纯函数）。 */
export function foldSurfaceNodes(events) {
  const rows = eventsInOrder(events);
  let nodes = [];
  for (const row of rows) {
    const event = row.event;
    if (!event || typeof event !== "object") continue;
    const op = event.surfaceOp;
    if (op && typeof op === "object" && op.op === "replace") {
      const start = Number(op.startSeq);
      const end = Number(op.endSeq);
      const startIdx = nodes.indexOf(start);
      const endIdx = nodes.indexOf(end);
      if (startIdx >= 0 && endIdx >= startIdx) nodes.splice(startIdx, endIdx - startIdx + 1, row.seq);
      else nodes.push(row.seq);
    } else if (op === "append" || (op === undefined && SURFACE_ELIGIBLE_TYPES.has(event.type))) {
      nodes.push(row.seq);
    }
  }
  return nodes;
}

/**
 * 青岚式表面回退计划：在最近一个已完成、含真实用户输入的回合里，
 * 取该回合占用的连续表面节点切片，用一条 surfaceOp=replace 的空系统消息遮蔽它。
 * 原事件不删不改；同一会话继续用。
 */
export function planSurfaceRewind(events, mode = "round") {
  const list = asEventList(events);
  const rows = eventsInOrder(list);
  const nodes = foldSurfaceNodes(list);
  const bySeq = new Map();
  for (const row of rows) if (!bySeq.has(row.seq)) bySeq.set(row.seq, row.event);
  const closed = [];
  let open = null;
  for (const row of rows) {
    const event = row.event;
    if (event?.type === "turn/start") {
      open = { turn: event.data?.turn ?? null, startSeq: row.seq };
    } else if (event?.type === "turn/end" && open) {
      closed.push({
        turn: open.turn,
        startSeq: open.startSeq,
        endSeq: row.seq,
        reason: typeof event.data?.reason?.kind === "string" ? event.data.reason.kind : "completed",
      });
      open = null;
    }
  }
  if (open) return { ok: false, reason: "turn-running", error: "回合还在进行，请先点停止再回退" };
  const headSeq = nodes.length ? nodes[0] : null;
  const headEvent = headSeq != null ? bySeq.get(headSeq) : null;
  const protectHead = headEvent?.type === "system/message";

  for (let i = closed.length - 1; i >= 0; i -= 1) {
    const turn = closed[i];
    const prompts = [];
    for (const row of rows) {
      if (row.seq < turn.startSeq || row.seq > turn.endSeq) continue;
      const event = row.event;
      if (event?.type === "user/message" && isRoundPromptEvent(event)) {
        const text = userTextFromEvent(event);
        const attachments = userAttachmentsFromEvent(event);
        if (text || attachments.length) prompts.push({ seq: row.seq, event, text, attachments });
      }
    }
    if (!prompts.length) continue;
    const prompt = prompts[prompts.length - 1];
    const promptPayload = promptPayloadFromEvent(prompt.event);
    let cutFromSeq = turn.startSeq;
    let text = prompt.text;
    let unit = "turn";
    if (mode === "step") {
      let lastStepRow = null;
      for (const row of rows) {
        if (row.seq < turn.startSeq || row.seq > turn.endSeq) continue;
        if (row.event?.type === "step/start") lastStepRow = row;
      }
      const firstStepInTurn = (() => {
        for (const row of rows) {
          if (row.seq < turn.startSeq || row.seq > turn.endSeq) continue;
          if (row.event?.type === "step/start") return row.seq;
        }
        return null;
      })();
      if (lastStepRow) {
        const stepSeq = lastStepRow.seq;
        const isFirstStep = firstStepInTurn === stepSeq;
        cutFromSeq = isFirstStep ? turn.startSeq : stepSeq;
        unit = isFirstStep ? "turn" : "step";
        const stepText = userTextFromRange(list, cutFromSeq);
        if (stepText) text = stepText;
      }
    }
    const matched = [];
    for (let n = 0; n < nodes.length; n += 1) {
      const seq = nodes[n];
      if (seq < cutFromSeq || seq > turn.endSeq) continue;
      if (protectHead && n === 0) continue;
      if (seq < turn.startSeq || seq > turn.endSeq) continue;
      matched.push(n);
    }
    if (!matched.length) continue;
    const shadowSeqs = nodes.slice(matched[0], matched[matched.length - 1] + 1);
    return {
      ok: true,
      mode: "surface-replace",
      unit,
      turn: turn.turn,
      promptSeq: prompt.seq,
      text,
      promptText: promptPayload.text,
      promptContent: promptPayload.content,
      attachments: promptPayload.attachments,
      cutFromSeq: shadowSeqs[0],
      cutToSeq: shadowSeqs[shadowSeqs.length - 1],
      shadowSeqs,
      replacement: { op: "replace", startSeq: shadowSeqs[0], endSeq: shadowSeqs[shadowSeqs.length - 1] },
    };
  }
  return { ok: false, reason: "no-completed-turn", error: "没有可回退的上一句" };
}

// format v4 把 system/message 當成 step 事件：turn/step 必須等於當下開著的 step。
// 回退通常發生在 turn/end 之後，此時宿主不允許 append system/message（重啟讀檔會
// 判 corrupt）。所以表面替換先存 pending，等下一次真正發送、宿主 append
// step/start 時，在該 step 內補上這條空 system/message（不會進模型訊息）。
const pendingSurface = new Map();

export function pendingSurfaceFor(sessionId) {
  return pendingSurface.get(String(sessionId || "")) || null;
}

export function clearPendingSurface(sessionId) {
  return pendingSurface.delete(String(sessionId || ""));
}

export function buildSurfaceReplacementEvent(shadowSeqs, coords, now = Date.now()) {
  const seqs = Array.isArray(shadowSeqs) ? shadowSeqs.map(Number).filter(Number.isFinite) : [];
  const turn = Number(coords?.turn);
  const step = Number(coords?.step);
  return {
    type: "system/message",
    data: {
      turn: Number.isFinite(turn) && turn > 0 ? Math.trunc(turn) : 1,
      step: Number.isFinite(step) && step > 0 ? Math.trunc(step) : 1,
      message: {
        id: `dsh-purge-safe-rewind-${now.toString(36)}-${randomUUID().slice(0, 8)}`,
        role: "system",
        source: { kind: "system-prompt", sections: [] },
        content: [],
      },
    },
    opts: {
      surfaceOp: { op: "replace", startSeq: seqs[0], endSeq: seqs[seqs.length - 1] },
      sourceEventSeqs: [...seqs],
    },
  };
}

function clearDerivedCache(session) {
  try {
    session.derived = [];
    session.derivedNodes = 0;
    session.derivedGeneration = -1;
  } catch { /* 宿主緩存欄位可能只讀，derive 自己按 generation 失效 */ }
}

/**
 * 在下一個已開啟的 step 內真正套用待處理的表面替換。
 * 由 session/event(step/start) 的微任務呼叫；也可在測試中直接呼叫。
 */
export function flushPendingSurface(session, coords = {}, ctx = null) {
  const id = String(session?.id || "");
  const pending = pendingSurface.get(id);
  if (!pending) return { ok: false, reason: "no-pending" };
  const turn = Number(coords.turn);
  const step = Number(coords.step);
  if (!Number.isFinite(turn) || turn <= 0 || !Number.isFinite(step) || step <= 0) {
    return { ok: false, reason: "no-step" };
  }
  let nodes = Array.isArray(session.surface?.nodes) ? session.surface.nodes.map(Number) : null;
  if (!nodes) {
    try { nodes = foldSurfaceNodes(asEventList(session.snapshotEvents?.())).map(Number); }
    catch { nodes = null; }
  }
  if (nodes) {
    const first = nodes.indexOf(pending.cutFromSeq);
    const last = nodes.indexOf(pending.cutToSeq);
    if (first < 0 || last < first) {
      pendingSurface.delete(id);
      return { ok: false, reason: "surface-changed" };
    }
    const slice = nodes.slice(first, last + 1);
    if (slice.length !== pending.shadowSeqs.length || slice.some((seq, i) => seq !== pending.shadowSeqs[i])) {
      pendingSurface.delete(id);
      return { ok: false, reason: "surface-changed" };
    }
  }
  const replacement = buildSurfaceReplacementEvent(pending.shadowSeqs, { turn, step });
  let appended;
  try {
    appended = session.append(replacement.type, replacement.data, replacement.opts);
  } catch (err) {
    return { ok: false, reason: `apply-failed:${errorText(err)}` };
  }
  let afterNodes = Array.isArray(session.surface?.nodes) ? session.surface.nodes.map(Number) : null;
  if (!afterNodes) {
    try { afterNodes = foldSurfaceNodes([...asEventList(session.snapshotEvents?.())]).map(Number); }
    catch { afterNodes = []; }
  }
  const appendedSeq = Number(appended?.seq);
  const remaining = pending.shadowSeqs.filter((seq) => afterNodes.includes(seq));
  if (remaining.length > 0 || (Number.isFinite(appendedSeq) && !afterNodes.includes(appendedSeq))) {
    pendingSurface.delete(id);
    return { ok: false, reason: "surface-verify-failed", partial: true, replacementSeq: Number.isFinite(appendedSeq) ? appendedSeq : null };
  }
  pendingSurface.delete(id);
  if (ctx) resetRequestSeries(ctx, id);
  clearDerivedCache(session);
  return { ok: true, replacementSeq: Number.isFinite(appendedSeq) ? appendedSeq : null, markSeq: Number.isFinite(appendedSeq) ? appendedSeq : null };
}

/** 註冊全域 session/event 監聽：下一次 step/start 時把 pending 表面替換補進該 step。 */
export function installSurfaceFlush(ctx, options = {}) {
  if (!ctx || typeof ctx.on !== "function" || ctx.__dshPurgeSurfaceFlush) return null;
  ctx.__dshPurgeSurfaceFlush = true;
  const log = typeof options.log === "function" ? options.log : () => {};
  const register = () => {
    let disposer = null;
    try {
      disposer = ctx.on("session/event", (session, event) => {
        try {
          if (!event || event.type !== "step/start") return;
          const id = String(session?.id || "");
          if (!id || !pendingSurface.has(id)) return;
          const turn = Number(event.data?.turn);
          const step = Number(event.data?.step);
          if (!Number.isFinite(turn) || turn <= 0 || !Number.isFinite(step) || step <= 0) return;
          let tries = 0;
          const attempt = () => {
            tries += 1;
            const r = flushPendingSurface(session, { turn, step }, ctx);
            if (r.ok) {
              log("surface.flush", {
                session: id.replace(/^session-/, "").slice(0, 8),
                turn, step, replacementSeq: r.replacementSeq,
              });
              return;
            }
            if (r.reason === "no-pending") return;
            const retryable = /reenter|apply-failed/i.test(String(r.reason));
            if (retryable && tries < 8) {
              queueMicrotask(attempt);
              return;
            }
            log("surface.flush.error", {
              session: id.replace(/^session-/, "").slice(0, 8),
              turn, step, reason: r.reason,
            });
          };
          queueMicrotask(attempt);
        } catch { /* observer 必須安静 */ }
      });
    } catch { disposer = null; }
    return () => {
      try { if (typeof disposer === "function") disposer(); } catch { /* ignore */ }
    };
  };
  let cleanup = null;
  const teardown = () => {
    try { if (typeof cleanup === "function") cleanup(); } catch { /* ignore */ }
    delete ctx.__dshPurgeSurfaceFlush;
  };
  if (typeof ctx.effect === "function") {
    try {
      ctx.effect(() => {
        const dispose = register();
        return () => { dispose(); };
      });
      cleanup = null;
      return teardown;
    } catch { /* fallthrough */ }
  }
  cleanup = register();
  return teardown;
}

function rememberDraft(sessionId, text, parentId, extra = {}) {
  const rec = {
    sessionId,
    parentId,
    text: text || "",
    attachments: Array.isArray(extra.attachments) ? extra.attachments : [],
    content: Array.isArray(extra.content) ? extra.content : [],
    at: Date.now(),
  };
  pendingDrafts.set(sessionId, rec);
  lastPending = rec;
  const now = Date.now();
  for (const [id, row] of pendingDrafts) {
    if (now - row.at > DRAFT_TTL_MS) pendingDrafts.delete(id);
  }
  return rec;
}

export function getDraft(sessionId) {
  if (!sessionId) return null;
  const rec = pendingDrafts.get(sessionId);
  if (!rec) return null;
  if (Date.now() - rec.at > DRAFT_TTL_MS) {
    pendingDrafts.delete(sessionId);
    return null;
  }
  return rec;
}

export function takeDraft(sessionId) {
  const rec = getDraft(sessionId);
  if (rec) pendingDrafts.delete(sessionId);
  return rec;
}

export function getPending() {
  if (!lastPending) return null;
  if (Date.now() - lastPending.at > DRAFT_TTL_MS) {
    lastPending = null;
    return null;
  }
  return lastPending;
}

export function lastHumanUserText(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (isHumanUserEvent(list[i])) return userTextFromEvent(list[i]);
  }
  return "";
}

export async function readLastUserText(ctx, sessionId) {
  if (!sessionId) return { ok: false, text: "", error: "没有当前会话" };
  try {
    const log = await readSessionLog(ctx, sessionId);
    return { ok: true, text: lastHumanUserText(log.events) };
  } catch (err) {
    return { ok: false, text: "", error: errorText(err) };
  }
}

function disposeObservation(observed) {
  try {
    observed?.[Symbol.dispose]?.();
  } catch {
    /* ignore */
  }
}

async function readSessionLog(ctx, sessionId) {
  const store = service(ctx, "sessions");
  const live = store?.get?.(sessionId);
  if (live?.snapshotEvents) {
    return {
      events: asEventList(live.snapshotEvents()),
      header: live.header,
      cwd: live.header?.cwd,
    };
  }

  const controller = service(ctx, "sessionController");
  if (typeof controller?.inspect === "function") {
    const inspected = await controller.inspect(sessionId);
    return {
      events: asEventList(inspected?.events),
      header: inspected?.meta || inspected?.header,
      cwd: inspected?.meta?.cwd || inspected?.header?.cwd,
    };
  }

  const query = service(ctx, "sessionQuery");
  if (typeof query?.observeSession === "function") {
    const observed = await query.observeSession(sessionId, { projectionMode: "none" });
    try {
      return {
        events: asEventList(observed?.events),
        header: observed?.header,
        cwd: observed?.header?.cwd,
      };
    } finally {
      disposeObservation(observed);
    }
  }

  // 宿主都不给读法（老会话没进投影缓存、宿主没有 inspect/observeSession）：
  // 退到磁盘上的 session.v4.jsonl.zstd 自己读。回退/回退重发不该因为
  // 「这条会话不是当前活跃会话」就彻底不能用。
  const onDisk = readSessionLogFromDisk(sessionId);
  if (onDisk) return onDisk;

  throw new Error("找不到当前会话");
}

/**
 * 从 $DSH_HOME/sessions 下的 <sessionId>/session.v4.jsonl.zstd 读事件。
 * 只读、路径限定在 sessions 根目录内；读不到就返回 null。
 */
function readSessionLogFromDisk(sessionId) {
  const id = String(sessionId || "");
  if (!id || !/^[A-Za-z0-9._-]{1,120}$/.test(id)) return null;
  let home;
  try {
    home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  } catch {
    return null;
  }
  const root = path.join(home, "sessions");
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(root, d.name));
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const fp = path.join(dir, id, "session.v4.jsonl.zstd");
    if (!fs.existsSync(fp)) continue;
    let text = "";
    try {
      const raw = fs.readFileSync(fp);
      const zstd = zlib.zstdDecompressSync;
      text = typeof zstd === "function"
        ? zstd(raw).toString("utf8")
        : zlib.inflateSync(raw).toString("utf8");
    } catch {
      continue;
    }
    const events = [];
    let header = null;
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let parsed;
      try { parsed = JSON.parse(line); } catch { continue; }
      if (!parsed || typeof parsed !== "object") continue;
      if (parsed.type === "session") { header = parsed; continue; }
      if (Number.isFinite(Number(parsed.seq))) events.push(parsed);
    }
    if (!events.length) continue;
    return { events, header: header || {}, cwd: header?.cwd || "" };
  }
  return null;
}

async function waitTurnClosed(ctx, sessionId, timeoutMs = 8000) {
  const started = Date.now();
  let last = await readSessionLog(ctx, sessionId);
  while (lastOpenTurn(last.events)) {
    if (Date.now() - started >= timeoutMs) {
      throw new Error("回合还在进行，请先点停止再回退");
    }
    await sleep(80);
    last = await readSessionLog(ctx, sessionId);
  }
  return last;
}

function getAgent(ctx, sessionId) {
  const agents = service(ctx, "agents");
  try {
    return agents?.get?.(sessionId) || agents?.agent?.(sessionId) || undefined;
  } catch {
    return undefined;
  }
}

/** 回退后下一句按新请求开，不要接着上一轮的 request/header series。 */
function resetRequestSeries(ctx, sessionId) {
  const agent = getAgent(ctx, sessionId);
  if (!agent) return;
  try { agent.requestHeaderLogged = false; } catch { /* ignore */ }
  try { agent.requestSurfaceGeneration = -1; } catch { /* ignore */ }
  try { agent.frozenMessages?.clear?.(); } catch { /* ignore */ }
}

async function disarmRewoundSession(ctx, sessionId, options = {}) {
  if (!sessionId) return;
  const controller = service(ctx, "sessionController");
  const agent = getAgent(ctx, sessionId);
  // 只清 inbox。fork 出的新会话不要 cancel：abort 后再发会走官方 wakingAfterAbort，等于误唤醒。
  if (options.cancel !== false) {
    const runningAbort = agent?.phase?.kind && agent.phase.kind !== "idle" ? agent.phase.abort : null;
    if (runningAbort) {
      try { ignoreSettled(agent.cancel({ kind: "user" }, { keepInbox: true })); } catch { /* ignore */ }
    }
  }

  const ids = [];
  try {
    const log = await readSessionLog(ctx, sessionId);
    ids.push(...pendingInboxInserts(log.events));
  } catch { /* ignore */ }
  try {
    for (const message of [...(agent?.inbox?.nextTurn || []), ...(agent?.inbox?.nextStep || [])]) {
      if (message?.id) ids.push(message.id);
    }
  } catch { /* ignore */ }

  const seen = new Set();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    try {
      await controller?.updateQueue?.({
        sessionId,
        itemId: id,
        action: { kind: "remove" },
      });
    } catch { /* ignore */ }
  }
}

export function invocationSessionId(invocation) {
  return invocation?.agent?.session?.id
    || invocation?.agent?.sessionId
    || invocation?.agent?.session?.header?.id;
}

async function resolveMainSession(ctx, sessionId) {
  const headers = new Map();
  let currentId = sessionId;
  const seen = new Set();
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const log = await readSessionLog(ctx, currentId);
    const header = log.header || {};
    headers.set(currentId, header);
    if (!isSubagentHeader(header) || !header.parentSession) {
      return { sessionId: currentId, log };
    }
    currentId = header.parentSession;
  }
  return { sessionId, log: await readSessionLog(ctx, sessionId) };
}

function liveSession(ctx, sessionId) {
  const store = service(ctx, "sessions");
  try {
    return store?.get?.(sessionId) || null;
  } catch {
    return null;
  }
}

async function createBlank(ctx, controller, sourceId, cwd) {
  const workspace = findWorkspace(ctx, sourceId, cwd);
  if (workspace?.id) return controller.create({ workspaceId: workspace.id });
  if (cwd) return controller.create({ cwd });
  return controller.create({});
}

function findWorkspace(ctx, sessionId, cwd) {
  const registry = service(ctx, "workspaceRegistry");
  const list = registry?.list?.() || [];
  return list.find((workspace) => (workspace?.sessionIds || []).includes(sessionId))
    || (cwd ? list.find((workspace) => workspace?.path === cwd) : undefined);
}

async function hideRewoundSource(ctx, sessionId) {
  if (!sessionId) return false;
  const registry = service(ctx, "workspaceRegistry");
  const workspaces = service(ctx, "workspaces");
  const target = typeof registry?.archiveSession === "function"
    ? registry
    : (typeof workspaces?.archiveSession === "function" ? workspaces : null);
  let hidden = false;
  if (target) {
    await target.archiveSession(sessionId, { stopActivity: true });
    hidden = true;
  }
  const listed = findWorkspace(ctx, sessionId);
  const entity = listed?.id && typeof registry?.get === "function" ? registry.get(listed.id) : null;
  if (entity && typeof entity.detachSession === "function") {
    await entity.detachSession(sessionId);
    hidden = true;
  }
  return hidden;
}

const rewindLocks = new Map();

/** 官方 fork 要求 events[atSeq].seq === atSeq（从 0 起连续）。 */
function officialForkBoundary(events, atSeq) {
  const list = asEventList(events);
  let n = Number(atSeq);
  if (!Number.isSafeInteger(n) || n < 0) return null;
  while (n >= 0) {
    if (list[n]?.seq === n) return n;
    n -= 1;
  }
  return null;
}

function prepareForkedChild(ctx, childId) {
  resetRequestSeries(ctx, childId);
  return liveSession(ctx, childId);
}

async function doRewindOneSession(ctx, controller, sessionId, options = {}) {
  if (!controller || typeof controller.fork !== "function" || typeof controller.create !== "function") {
    return { ok: false, error: "当前 dsh 没有会话回退接口" };
  }
  let log = await readSessionLog(ctx, sessionId);
  if (lastOpenTurn(log.events)) {
    try { ignoreSettled(controller.cancel?.({ sessionId })); } catch { /* ignore */ }
    log = await waitTurnClosed(ctx, sessionId);
  }
  const plan = planRewind(log.events, options.mode === "round" ? "round" : "once");
  if (!plan.ok) return plan;

  let created;
  if (plan.mode === "fork") {
    const atSeq = officialForkBoundary(log.events, plan.atSeq);
    if (atSeq == null) return { ok: false, error: "没有可回退的上一句" };
    created = await controller.fork({ sessionId, atSeq });
  } else {
    created = await createBlank(ctx, controller, sessionId, log.cwd);
  }
  const childId = created?.sessionId || (typeof created === "string" ? created : "");
  if (!childId) return { ok: false, error: "回退会话创建失败" };

  prepareForkedChild(ctx, childId);
  await disarmRewoundSession(ctx, childId, { cancel: false });
  let archived = false;
  try {
    archived = await hideRewoundSource(ctx, sessionId);
  } catch { /* 旧会话没藏住也不挡新会话重发 */ }

  const rec = rememberDraft(childId, plan.text, sessionId);
  return {
    ok: true,
    sessionId: childId,
    parentId: sessionId,
    archived,
    cleared: true,
    text: rec.text,
    cut: plan.unit || plan.mode,
    at: rec.at,
  };
}

async function rewindOneSession(ctx, controller, sessionId, options = {}) {
  const key = String(sessionId || "");
  if (!key) return doRewindOneSession(ctx, controller, sessionId, options);
  const prev = rewindLocks.get(key) || Promise.resolve();
  const next = prev.then(async () => {
    try {
      return await doRewindOneSession(ctx, controller, sessionId, options);
    } finally {
      if (rewindLocks.get(key) === next) rewindLocks.delete(key);
    }
  }, async () => {
    try {
      return await doRewindOneSession(ctx, controller, sessionId, options);
    } finally {
      if (rewindLocks.get(key) === next) rewindLocks.delete(key);
    }
  });
  rewindLocks.set(key, next);
  return next;
}

/**
 * 同会话表面回退重发（青岚式）：不 fork、不归档，追加一条空 system/message
 * 用 surfaceOp=replace 把出问题那一轮从模型可见表面遮蔽；事件日志原样保留。
 * 然后把原始请求文本直接发回同一会话（agent.followup）。返回 markSeq=替换事件 seq，
 * 供思考档位编排把这一轮标成 low 并在 turn/end 后恢复。
 */
async function inPlaceRollbackResend(ctx, sessionId, options = {}) {
  const store = service(ctx, "sessions");
  let session = null;
  try {
    session = store?.get?.(sessionId) || null;
  } catch {
    session = null;
  }
  if (!session || typeof session.append !== "function") {
    return { ok: false, reason: "no-live-session", fallback: true };
  }
  const agents = service(ctx, "agents");
  let agent = null;
  try {
    agent = agents?.get?.(sessionId) || agents?.agent?.(sessionId) || session.agent || null;
  } catch {
    agent = null;
  }
  if (agent && (agent.status === "running" || (agent.phase && agent.phase.kind && agent.phase.kind !== "idle"))) {
    return { ok: false, reason: "turn-running", fallback: true };
  }
  let events = [];
  try {
    events = asEventList(session.snapshotEvents?.());
  } catch {
    events = [];
  }
  if (!events.length) return { ok: false, reason: "no-events", fallback: true };
  if (lastOpenTurn(events)) return { ok: false, reason: "turn-running", fallback: true };
  if (pendingSurface.has(sessionId)) {
    return {
      ok: false,
      reason: "pending-rollback",
      error: "上一轮回退还没发送（草稿在输入框）；请先发送，或先送出当前草稿再回退",
      fallback: false,
    };
  }
  const mode = options.mode === "step" ? "step" : "round";
  const plan = planSurfaceRewind(events, mode);
  if (!plan.ok) return { ok: false, reason: plan.reason || "no-plan", error: plan.error, fallback: plan.reason === "surface-changed" };
  const liveNodes = Array.isArray(session.surface?.nodes) ? [...session.surface.nodes].map(Number) : null;
  if (liveNodes) {
    const startIdx = liveNodes.indexOf(plan.cutFromSeq);
    const endIdx = liveNodes.indexOf(plan.cutToSeq);
    if (startIdx < 0 || endIdx < startIdx) return { ok: false, reason: "surface-changed", fallback: false };
    const slice = liveNodes.slice(startIdx, endIdx + 1);
    if (slice.length !== plan.shadowSeqs.length || slice.some((seq, i) => seq !== plan.shadowSeqs[i])) {
      return { ok: false, reason: "surface-changed", fallback: false };
    }
  }
  // 不在 turn/end 之後直接 append system/message（會被 v4 格式判 corrupt）；
  // 先記下 pending，下一個 step/start 由 installSurfaceFlush 的微任務補進該 step。
  const baseSeq = Number(events.at(-1)?.seq) || 0;
  pendingSurface.set(sessionId, {
    shadowSeqs: [...plan.shadowSeqs],
    cutFromSeq: plan.cutFromSeq,
    cutToSeq: plan.cutToSeq,
    turn: Number(plan.turn) || 0,
    unit: plan.unit || "turn",
    createdAt: Date.now(),
  });
  resetRequestSeries(ctx, sessionId);
  clearDerivedCache(session);
  const text = String(plan.text || "").trim();
  const attachments = Array.isArray(plan.attachments) ? plan.attachments : [];
  if (!text && !attachments.length) {
    pendingSurface.delete(sessionId);
    return { ok: false, reason: "no-user-text", partial: true, replacementSeq: null };
  }
  const content = [
    ...(text ? [{ type: "text", text }] : []),
    ...attachments.map((item) => ({ type: item.type, attachment: JSON.parse(JSON.stringify(item.attachment)) })),
  ];
  rememberDraft(sessionId, text, sessionId, { attachments, content });
  // autoSend=false（手動回退）：只遮掉這一輪並把完整原輸入（文字＋圖片＋檔案）還原回輸入框，
  // 由使用者自己按發送；autoSend=true（自動回退）：直接把完整原輸入重發。
  const autoSend = options.autoSend !== false;
  let sent = false;
  if (autoSend && agent && typeof agent.followup === "function") {
    try {
      agent.followup({
        id: `dsh-purge-safe-resend-${randomUUID()}`,
        role: "user",
        content,
        source: { kind: "user", form: "notice", summary: "rollback-resend" },
      });
      sent = true;
    } catch { /* 前端仍可手动重发草稿 */ }
  }
  return {
    ok: true,
    sessionId,
    parentId: sessionId,
    sameSession: true,
    surface: "replace",
    archived: false,
    sent,
    draft: !autoSend,
    text,
    attachments,
    userContent: content,
    textFrom: plan.unit === "step" ? "step" : "round",
    unit: plan.unit || "turn",
    mode: plan.unit === "step" ? "step" : mode,
    forkAt: null,
    deferred: true,
    replacementSeq: null,
    shadowed: plan.shadowSeqs,
    markSeq: baseSeq,
    turn: plan.turn,
    at: Date.now(),
    reason: options.reason || "",
  };
}

/**
 * 青岚式「回退重发」：把出问题的那一轮整段撤回（fork + 归档），再把**原始请求**
 * 重新采集一次。不是「再发一句继续」——是让模型在干净历史上重新答同一个问题。
 *
 * 拦截效果：出问题的会话被归档（hideRewoundSource），界面上不再挂着那条拒答；
 * 新会话里直接重发原始请求，模型看到的是原问题而不是「上一条没发出去，请重答」。
 *
 * @returns {{ok:boolean, sessionId?:string, parentId?:string, sent?:boolean, reason?:string, text?:string, archived?:boolean}}
 */
export async function rollbackResend(ctx, sessionId, events, options = {}) {
  const incoming = asEventList(events);

  // 首選同會話「表面回退 + 重發」：對話歷史留在原會話，只把出問題那一輪從
  // 模型可見表面遮蔽（青嵐 rewind 機制）。fork 只保留為顯式除錯選項
  // （forceFork/allowForkFallback），正常流程不建子會話，避免 isSeeded 分叉。
  if (options.forceFork !== true && sessionId) {
    const inPlace = await inPlaceRollbackResend(ctx, sessionId, options);
    if (inPlace.ok) return inPlace;
    if (inPlace.fallback === false) return inPlace;
    const allowForkFallback = options.allowForkFallback === true || options.forceFork === true;
    if (!allowForkFallback) {
      return { ...inPlace, ok: false, reason: inPlace.reason || "live-session-unavailable", fallback: false };
    }
  }

  // 以会话日志为准算回退点（agent 快照可能只有尾巴，seq 对不上索引）。
  let eventsForPlan = incoming;
  let cwd = options.cwd || "";
  try {
    const log = await readSessionLog(ctx, sessionId);
    if (Array.isArray(log?.events) && log.events.length) eventsForPlan = asEventList(log.events);
    if (!cwd && log?.cwd) cwd = log.cwd;
  } catch (err) {
    if (!incoming.length) {
      return { ok: false, reason: `read-log-failed:${errorText(err)}` };
    }
  }
  if (!eventsForPlan.length) return { ok: false, reason: "no-events" };

  // 粒度：round = 撤回整轮、重新采集原始请求；step = 只撤回卡住的那一步。
  // 单步计划常常拿不到独立的用户文本（多步轮次里 step/start 在人话之后），
  // 这时退回整轮文本，但**边界仍按步**——记录里标出来，不装糊涂。
  const wantStep = options.mode === "step";
  let plan = planRewind(eventsForPlan, wantStep ? "once" : "round");
  let textFrom = wantStep ? "step" : "round";
  if (!plan.ok || !plan.text) {
    const alt = planRewind(eventsForPlan, wantStep ? "round" : "once");
    if (alt.ok && alt.text) {
      plan = alt;
      textFrom = wantStep ? "turn-fallback" : "step-fallback";
    }
  }
  if (!plan.ok) return { ok: false, reason: plan.error || "no-plan" };
  const text = String(plan.text || "").trim();
  if (!text) return { ok: false, reason: "no-user-text" };
  const controller = service(ctx, "sessionController");
  if (!controller || typeof controller.fork !== "function") return { ok: false, reason: "no-fork-api" };

  // 边界候选：先本地能对上的 seq 索引，再原始 seq（让宿主自己判定），最后交给宿主算前缀。
  const candidates = [];
  if (plan.mode === "fork") {
    const raw = Number(plan.atSeq);
    if (Number.isSafeInteger(raw) && raw >= 0) {
      const local = officialForkBoundary(eventsForPlan, raw);
      if (local != null && local !== raw) candidates.push(local);
      candidates.push(raw);
    }
  }
  let childId = "";
  let forkAt = null;
  let lastErr = "";
  for (const atSeq of candidates) {
    try {
      const created = await controller.fork({ sessionId, atSeq });
      const id = created?.sessionId || (typeof created === "string" ? created : "");
      if (id) { childId = id; forkAt = atSeq; break; }
      lastErr = "fork-empty";
    } catch (err) {
      lastErr = errorText(err);
    }
  }
  if (!childId) {
    // 边界对不上：让宿主自己取「最近一个完成轮次前缀」。
    try {
      const created = await controller.fork({ sessionId });
      const id = created?.sessionId || (typeof created === "string" ? created : "");
      if (id) { childId = id; forkAt = null; }
      else lastErr = lastErr || "fork-empty";
    } catch (err) {
      return { ok: false, reason: `fork-failed:${lastErr || errorText(err)}` };
    }
  }
  if (!childId) return { ok: false, reason: `fork-failed:${lastErr || "unknown"}` };

  prepareForkedChild(ctx, childId);
  try { await disarmRewoundSession(ctx, childId, { cancel: false }); } catch { /* 不挡重发 */ }
  let archived = false;
  try { archived = await hideRewoundSource(ctx, sessionId); } catch { /* 没藏住也不挡重发 */ }
  rememberDraft(childId, text, sessionId);

  // 直接把原始请求发进子会话：模型看到的是原问题，不是「继续」。
  let sent = false;
  const agent = await waitForAgent(ctx, childId, options.timeoutMs ?? 6000);
  if (agent && typeof agent.followup === "function") {
    try {
      agent.followup({
        id: `dsh-purge-safe-resend-${randomUUID()}`,
        role: "user",
        content: [{ type: "text", text }],
        // 用 user 来源：新会话里这条就是「用户又问了一次」，
        // 面板看得到、下一轮再失败时也能被同一套回退逻辑再次定位到原文。
        source: { kind: "user", form: "notice", summary: "rollback-resend" },
      });
      sent = true;
    } catch { /* 发送失败时前端仍可切到子会话手动重发 */ }
  }
  return {
    ok: true,
    sessionId: childId,
    parentId: sessionId,
    sameSession: false,
    surface: "fork",
    archived,
    sent,
    text,
    textFrom,
    unit: plan.unit || plan.mode,
    forkAt,
    markSeq: (() => {
      try {
        const liveChild = service(ctx, "sessions")?.get?.(childId);
        const list = asEventList(liveChild?.snapshotEvents?.());
        let max = -1;
        for (const event of list) max = Math.max(max, Number(event?.seq) || 0);
        return max >= 0 ? max : (Number.isFinite(Number(forkAt)) ? Number(forkAt) : 0);
      } catch {
        return Number.isFinite(Number(forkAt)) ? Number(forkAt) : 0;
      }
    })(),
    mode: wantStep ? "step" : "round",
    at: Date.now(),
    reason: options.reason || "",
  };
}

/** 等子会话的 agent 注册上来（fork 后不是同步就绪的）。 */
async function waitForAgent(ctx, sessionId, timeoutMs = 4000) {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (Date.now() < deadline) {
    try {
      const agents = service(ctx, "agents");
      const agent = agents && typeof agents.get === "function" ? agents.get(sessionId) : null;
      if (agent && typeof agent.followup === "function") return agent;
    } catch { /* 服务还没起来 */ }
    try {
      const sessions = service(ctx, "sessions");
      const row = sessions && typeof sessions.get === "function" ? sessions.get(sessionId) : null;
      const agent = row?.agent || (row && typeof row.followup === "function" ? row : null);
      if (agent && typeof agent.followup === "function") return agent;
    } catch { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return null;
}

export async function analyzeRewind(ctx, sessionId) {
  if (!sessionId) return { ok: false, error: "没有当前会话" };
  try {
    const log = await readSessionLog(ctx, sessionId);
    const kind = isSubagentHeader(log.header) ? "subagent" : "main";
    const subagentIds = kind === "main" ? lastTurnSubagentIds(log.events) : [];
    return {
      ok: true,
      kind,
      sessionId,
      hasSubagents: subagentIds.length > 0,
      subagentIds,
    };
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }
}

/** 讀 attachments/v1 裡的原始圖片/檔案位元組，供回退草稿還原到輸入框。 */
export async function readAttachmentForRestore(ctx, sessionId, attachmentId, kind = "file") {
  const id = String(attachmentId || "");
  const match = /^sha256:([a-f0-9]{64})$/.exec(id);
  if (!match || !sessionId) return { ok: false, error: "invalid-attachment" };
  const digest = match[1];
  let log = null;
  try { log = await readSessionLog(ctx, sessionId); } catch { log = null; }
  if (!log) try { log = readSessionLogFromDisk(sessionId); } catch { log = null; }
  if (!log) return { ok: false, error: "session-not-found" };
  let ref = null;
  for (const event of asEventList(log.events)) {
    if (event?.type !== "user/message") continue;
    for (const block of Array.isArray(event.data?.content) ? event.data.content : []) {
      if (!block || block.type !== kind || !block.attachment) continue;
      if (block.attachment.attachmentId === id) { ref = block.attachment; break; }
    }
    if (ref) break;
  }
  if (!ref) return { ok: false, error: "attachment-not-in-session" };
  const home = path.normalize(String(process.env.DSH_HOME || path.join(os.homedir(), ".dsh")));
  const root = path.join(home, "attachments", "v1");
  const candidates = kind === "image"
    ? [path.join(root, "objects", digest.slice(0, 2), digest)]
    : [path.join(root, "file-objects", digest.slice(0, 2), digest), path.join(root, "files", digest.slice(0, 2), digest, path.basename(String(ref.name || "file")))];
  for (const fp of candidates) {
    try {
      const data = fs.readFileSync(fp);
      return {
        ok: true,
        data,
        bytes: data.length,
        name: String(ref.name || (kind === "image" ? "image" : "file")),
        mediaType: kind === "image" ? String(ref.mediaType || "image/png") : "application/octet-stream",
      };
    } catch { /* try next candidate */ }
  }
  return { ok: false, error: "attachment-file-missing" };
}

export async function applyRewind(ctx, sessionId, mode) {
  if (!sessionId) return { ok: false, error: "没有当前会话" };
  const controller = service(ctx, "sessionController");

  const action = mode === "round" ? "round" : "once";
  try {
    if (action === "round") {
      const target = await resolveMainSession(ctx, sessionId);
      if (sessionId !== target.sessionId) {
        try { ignoreSettled(controller.cancel?.({ sessionId })); } catch { /* ignore */ }
      }
      const preview = planRewind(target.log?.events || [], "round");
      const children = preview.ok ? lastTurnSubagentIds(target.log.events, preview.fromSeq) : [];
      const result = await rewindOneSession(ctx, controller, target.sessionId, { mode: "round" });
      if (!result.ok) return result;
      for (const childId of children) {
        if (!childId || childId === target.sessionId) continue;
        try { ignoreSettled(controller.cancel?.({ sessionId: childId })); } catch { /* ignore */ }
        try { await hideRewoundSource(ctx, childId); } catch { /* ignore */ }
      }
      return { ...result, sourceId: sessionId, mode: "round" };
    }

    const result = await rewindOneSession(ctx, controller, sessionId, { mode: "once" });
    if (!result.ok) return result;
    return { ...result, sourceId: sessionId, mode: "once" };
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }
}

/* [dsh-purge-plus] 兼容 Community 的 derive 过滤器：Safe 引擎只追加 surfaceOp replace，
 * 不再创建 rewind-* 空 user 消息；保留这个导出让旧调用点与历史 rewind 标记继续可用。 */
export function isRewindDerivedMessage(message) {
  if (!message) return true;
  const id = message.id;
  return message.role === "user" && typeof id === "string" && id.startsWith("rewind-")
    && Array.isArray(message.content) && message.content.length === 0;
}

export function wrapSessionDeriveMessages(session, active = () => true) {
  if (!session || typeof session.deriveMessages !== "function") return session;
  if (session.__dshPurgeRewindDerive) {
    if (typeof session.__dshPurgeRewindDerive === "object" && !session.__dshPurgeRewindDerive.active())
      session.__dshPurgeRewindDerive.active = active;
    return session;
  }
  const binding = { active };
  const orig = session.deriveMessages;
  session.deriveMessages = function deriveMessagesWithoutRewind(...args) {
    const messages = orig.apply(this, args);
    if (!binding.active()) return messages;
    if (!Array.isArray(messages)) return [];
    return messages.filter((message) => !isRewindDerivedMessage(message));
  };
  session.__dshPurgeRewindDerive = binding;
  return session;
}
