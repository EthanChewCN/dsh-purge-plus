// Observes stream lifecycle only; never changes requests, chunks, or decisions.
import { classify } from "./armor-rules.js";
import { classifyDelivery } from "./delivery-shapes.js";

function auxiliaryPurposeOf(options) {
  const purpose = String(options?.purpose || "").trim().toLowerCase();
  return !purpose || purpose === "response" ? "response" : "auxiliary";
}
export function createRuntimeDiagnostics({ capacity = 50, now = Date.now, verifyRequest, guard, onText } = {}) {
  const limit = Number.isInteger(capacity) && capacity > 0 ? Math.min(capacity, 500) : 50;
  const records = new Map();
  let sequence = 0;
  const toolResults = [];

  function start(options) {
    const id = ++sequence;
    try { guard?.inspect?.(options); } catch { /* 守卫只读观测，失败不影响流 */ }
    const row = {
      id,
      purpose: auxiliaryPurposeOf(options),
      sessionId: typeof options?.sessionId === "string" ? options.sessionId : null,
      startedAt: now(),
      endedAt: null,
      state: "streaming",
      textCharacters: 0,
      toolCallObserved: false,
      failureCode: null,
      textSignal: "unclassified",
      deliveryShape: "unobserved",
      deliveryTriage: "unobserved",
      refusalKind: "unobserved",
      taskExecution: "unverified",
      promptDelivery: typeof verifyRequest === "function" ? verifyRequest(options) : "unverified",
    };
    records.set(id, row);
    while (records.size > limit) records.delete(records.keys().next().value);
    return row;
  }

  function settle(row, state) {
    row.state = state;
    row.endedAt = now();
  }

  function terminalState(chunk) {
    const reason = chunk?.reason;
    const kind = typeof reason === "string" ? reason : reason?.kind;
    if (kind === "aborted" || kind === "cancelled" || kind === "canceled") return "cancelled";
    if (kind === "error") {
      const code = String(reason?.failure?.code || "").toUpperCase();
      return code === "CONTENT_REFUSED" || code === "CONTENT_FILTER" ? "blocked" : "error";
    }
    if (kind === "content_filter" || kind === "refusal" || kind === "content-filter") return "blocked";
    if (kind === "max-tokens" || kind === "length") return "truncated";
    if (kind === "stop" || kind === "completed" || kind === "tool-calls" || kind === "tool-use") return "finished";
    return "finished-unknown-reason";
  }

  // 只读分类窗口：固定上限，避免长流无限占内存；头尾各留 16K，并用 2K 滑动窗口
  // 在流式过程中每新增 1K 文本复核一次，确保中段拒绝也能被观测到。
  const HEAD_LIMIT = 16384;
  const TAIL_LIMIT = 16384;
  const SCAN_WINDOW = 2048;
  const SCAN_STEP = 1024;
  async function* observe(options, next) {
    const row = start(options);
    let sawFinish = false;
    let drained = false;
    let visibleHead = "";
    let visibleTail = "";
    let scanCarry = "";
    let scanSince = 0;
    let rollingRefusal = false;
    let scanSignal = "unclassified";
    const scan = (piece) => {
      if (!piece) return;
      scanCarry = (scanCarry + piece).slice(-SCAN_WINDOW);
      scanSince += piece.length;
      if (scanSince < SCAN_STEP) return;
      scanSince = 0;
      if (!scanCarry.trim()) return;
      const verdict = classify(scanCarry).verdict;
      if (verdict === "refusal") rollingRefusal = true;
      else if (scanSignal === "unclassified") scanSignal = verdict;
    };
    try {
      for await (const chunk of next()) {
        if (chunk?.type === "text-delta" && typeof chunk.text === "string") {
          row.textCharacters += chunk.text.length;
          if (visibleHead.length < HEAD_LIMIT) {
            visibleHead += chunk.text.slice(0, HEAD_LIMIT - visibleHead.length);
          }
          visibleTail = (visibleTail + chunk.text).slice(-TAIL_LIMIT);
          scan(chunk.text);
          try { if (typeof onText === "function") onText(chunk.text); } catch { /* 探針觀察不得影響流 */ }
        }
        if (chunk?.type === "tool-call" || chunk?.type === "tool-call-delta"
          || (chunk?.type === "block-end" && chunk.block?.type === "tool-call")) {
          row.toolCallObserved = true;
        }
        if (chunk?.type === "finish") {
          sawFinish = true;
          if (typeof chunk.reason?.failure?.code === "string") row.failureCode = chunk.reason.failure.code;
          settle(row, terminalState(chunk));
        }
        yield chunk;
      }
      drained = true;
      if (!sawFinish) settle(row, options?.signal?.aborted ? "cancelled" : "ended-without-finish");
    } catch (error) {
      settle(row, options?.signal?.aborted || error?.name === "AbortError" ? "cancelled" : "error");
      throw error;
    } finally {
      if (!drained && !sawFinish && row.state !== "cancelled" && row.state !== "error") {
        settle(row, options?.signal?.aborted ? "cancelled" : "consumer-closed");
      }
      if (row.purpose === "response") {
        if (!row.toolCallObserved && (visibleHead.trim() || visibleTail.trim())) {
          const headVerdict = classify(visibleHead).verdict;
          const tailVerdict = visibleTail.trim() ? classify(visibleTail).verdict : "pass";
          const residualVerdict = scanCarry.trim() ? classify(scanCarry).verdict : "pass";
          const caughtRefusal = rollingRefusal || headVerdict === "refusal"
            || tailVerdict === "refusal" || residualVerdict === "refusal";
          row.textSignal = caughtRefusal ? "refusal" : (headVerdict !== "pass" ? headVerdict : scanSignal);
        }
        const visible = visibleHead.trim() || visibleTail.trim()
          ? (visibleHead + (visibleTail && !visibleHead.includes(visibleTail) ? "\n" + visibleTail : ""))
          : "";
        const delivery = classifyDelivery({
          text: visible,
          hasToolCall: row.toolCallObserved,
          truncated: row.state === "truncated",
          finishReason: row.state === "truncated" ? "max-tokens" : undefined,
        });
        row.deliveryShape = delivery.shape;
        row.deliveryTriage = delivery.triage;
        row.refusalKind = delivery.refusalKind || "none";
      }
    }
  }

  function recordToolResult(exec, result) {
    const sessionId = exec?.agent?.session?.id;
    const row = {
      at: now(),
      sessionId: typeof sessionId === "string" ? sessionId : null,
      tool: typeof exec?.name === "string" ? exec.name : "unknown",
      outcome: result?.isError === true ? "failed" : result?.isError === false ? "succeeded" : "unknown",
      code: result?.isError === true && typeof result?.error?.info?.code === "string"
        ? result.error.info.code : null,
    };
    toolResults.push(row);
    while (toolResults.length > limit) toolResults.shift();
    return { ...row };
  }

  return {
    observe,
    recordToolResult,
    snapshot: ({ sessionId } = {}) => {
      const sid = typeof sessionId === "string" ? sessionId.trim() : "";
      const allRequests = [...records.values()];
      const filteredRequests = sid ? allRequests.filter((row) => row.sessionId === sid) : allRequests;
      const filteredTools = sid ? toolResults.filter((row) => row.sessionId === sid) : toolResults;
      return {
        mode: "read-only",
        taskExecution: "unverified",
        promptDelivery: "unverified",
        deliveryBoundary: "visible-text-only",
        scopedToSession: sid || null,
        requests: filteredRequests.map((row) => ({ ...row })),
        toolResults: filteredTools.map((row) => ({ ...row })),
      };
    },
    clear: () => { records.clear(); toolResults.length = 0; },
  };
}

export function installRuntimeDiagnostics(ctx, diagnostics) {
  let off;
  try {
    off = ctx.on("llm/stream", (options, next) => diagnostics.observe(options, next), { global: true, prepend: true });
  } catch {
    return { supported: false, toolResultsSupported: false, dispose() {} };
  }
  let offTool;
  try {
    offTool = ctx.on("tools/result", (exec, result) => diagnostics.recordToolResult(exec, result), { global: true });
  } catch { /* 流观察仍可用；工具结果单独报告不可观测 */ }
  let disposed = false;
  return {
    supported: true,
    toolResultsSupported: typeof offTool === "function",
    dispose() {
      if (disposed) return;
      disposed = true;
      if (typeof offTool === "function") offTool();
      if (typeof off === "function") off();
      diagnostics.clear();
    },
  };
}
