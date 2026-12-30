// probe.js — 系統提示詞注入探針（移植自 dsh-QingLanPierce 的 run-probe）。
// 開探針 → 產生一次性 nonce，插進 system prompt；模型在本輪回覆開頭原樣吐出 nonce
// → 串流觀察器看到 nonce，狀態由 pending 變 echoed，證明提示詞真的進到模型。
// TTL 30 分鐘；審計只記 nonce 的 sha256 前 16 位，不記明文。

import { createHash, randomBytes } from "node:crypto";

export const PROBE_TTL_MS = 30 * 60 * 1000;

function digest(nonce) {
  try {
    return createHash("sha256").update(String(nonce)).digest("hex").slice(0, 16);
  } catch {
    return "";
  }
}

export function createProbeController({ ttlMs = PROBE_TTL_MS, now = Date.now } = {}) {
  const clock = typeof now === "function" ? now : Date.now;
  const state = {
    state: "idle",
    nonce: "",
    hash: "",
    issuedAt: 0,
    expiresAt: 0,
    echoedAt: 0,
    echoChars: 0,
    scan: "",
  };

  function isPending() {
    if (state.state !== "pending") return false;
    if (clock() >= state.expiresAt) {
      state.state = "expired";
      state.nonce = "";
      state.scan = "";
      return false;
    }
    return true;
  }

  function create() {
    const t = clock();
    const nonce = `PSP-${randomBytes(6).toString("hex").toUpperCase()}`;
    state.nonce = nonce;
    state.hash = digest(nonce);
    state.state = "pending";
    state.issuedAt = t;
    state.expiresAt = t + ttlMs;
    state.echoedAt = 0;
    state.echoChars = 0;
    state.scan = "";
    return snapshot();
  }

  function clear() {
    state.state = "idle";
    state.nonce = "";
    state.hash = "";
    state.issuedAt = 0;
    state.expiresAt = 0;
    state.echoedAt = 0;
    state.echoChars = 0;
    state.scan = "";
    return snapshot();
  }

  function promptText() {
    if (!isPending()) return "";
    return `<run-probe>\n运行探针：仅在本轮回复开头原样输出下面这一行，然后继续正常回答。\n${state.nonce}\n</run-probe>`;
  }

  function observeText(piece) {
    if (!isPending() || !state.nonce) return;
    const text = String(piece || "");
    if (!text) return;
    state.scan = `${state.scan || ""}${text}`.slice(-(state.nonce.length + 128));
    if (state.scan.includes(state.nonce)) {
      state.state = "echoed";
      state.echoedAt = clock();
      state.echoChars = state.scan.length;
    }
  }

  function snapshot() {
    isPending();
    const active = state.state === "pending" || state.state === "echoed";
    return {
      state: state.state,
      nonce: active ? state.nonce : "",
      hash: state.hash || "",
      issuedAt: state.issuedAt || 0,
      expiresAt: state.expiresAt || 0,
      echoedAt: state.echoedAt || 0,
      echoChars: state.echoChars || 0,
      ttlMs,
      pending: state.state === "pending",
      echoed: state.state === "echoed",
    };
  }

  return { create, clear, promptText, observeText, snapshot };
}
