/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// auto-file.js — 對話成品自動落盤（llm 沒有調用寫檔工具時，由插件直接把正文/代碼寫成檔案）。
//
// 觸發條件：主會話某一輪已完成、沒有書寫類工具呼叫、最後回覆不是拒答，
// 且內容像「成品」（代碼塊、Markdown 表格、多段標題或長文）。
// 行為：在 session cwd/dsh-output/ 下寫入一份 Markdown 全文，並把帶檔名的
// code fence 拆成獨立檔案；同名不覆蓋，自動加 -2、-3。
// 邊界：純插件檔案操作，不改提示詞、不改模型輸出、不額外調用模型工具。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteFileSync } from "../redteam/atomic-write.js";
import { classifyDelivery, DELIVERY_SHAPES } from "./delivery-shapes.js";
import { isSubagentHeader } from "./thinking-effort.js";

const DEFAULT_AUTO_FILE = Object.freeze({
  enabled: true,
  minChars: 500,
  dir: "dsh-output",
});

/** 只允许会话工作目录下的相对目录；绝对路径、盘符、UNC 与 .. 一律拒绝。 */
export function isSafeAutoFileDir(value) {
  if (typeof value !== "string") return false;
  const raw = value.trim();
  if (!raw || raw.length > 120 || raw.includes("\0")) return false;
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("\\\\")) return false;
  return !raw.split(/[\\/]+/).some((part) => part === "..");
}

const AUTO_FILE_HISTORY_CAP = 12;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_SPLIT_FILES = 12;
const WRITE_TOOL_RE = /^(?:apply_patch|multi_?edit|str_replace(?:_\w+)?|replace_in_file|notebook_edit|(?:[\w-]+_)?(?:write|edit|patch|create|delete|move)(?:_file)?|save_file|file_write)$/i;
const FILE_NAME_RE = /(?:^|[\s`"'([（])([A-Za-z0-9_][A-Za-z0-9_.-]{0,80}\.(?:py|js|mjs|cjs|ts|tsx|jsx|json|jsonl|ya?ml|toml|ini|cfg|conf|sh|bash|zsh|ps1|bat|cmd|sql|html?|css|scss|md|txt|c|cc|cpp|cxx|h|hpp|cs|go|rs|java|kt|swift|rb|php|pl|lua|r|vue|svelte|dart))(?=$|[\s`"')\]）:：,，。])/i;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeAutoFileSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const dir = typeof obj.dir === "string" && obj.dir.trim() ? obj.dir.trim().slice(0, 120) : DEFAULT_AUTO_FILE.dir;
  return {
    enabled: obj.enabled !== false,
    minChars: clampInt(obj.minChars, 100, 20000, DEFAULT_AUTO_FILE.minChars),
    dir,
  };
}

function autoFileSettingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "auto-file.json");
}

export function loadAutoFileSettings(dshHome) {
  try {
    return normalizeAutoFileSettings(JSON.parse(fs.readFileSync(autoFileSettingsPath(dshHome), "utf8")));
  } catch {
    return { ...DEFAULT_AUTO_FILE };
  }
}

export function saveAutoFileSettings(dshHome, obj) {
  const next = normalizeAutoFileSettings(obj);
  const fp = autoFileSettingsPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  atomicWriteFileSync(fp, JSON.stringify(next, null, 2) + "\n");
  return next;
}

function asList(events) {
  if (Array.isArray(events)) return events;
  if (events && typeof events[Symbol.iterator] === "function") {
    try { return [...events]; } catch { return []; }
  }
  return [];
}

function textOfBlocks(blocks) {
  if (typeof blocks === "string") return blocks;
  if (!Array.isArray(blocks)) return "";
  const parts = [];
  for (const block of blocks) {
    if (!block) continue;
    if (typeof block === "string") parts.push(block);
    else if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("");
}

function attachmentsOfBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  const out = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type !== "file" && block.type !== "image") continue;
    const ref = block.attachment;
    if (!ref || typeof ref !== "object" || typeof ref.name !== "string") continue;
    out.push({ type: block.type, name: ref.name });
  }
  return out;
}

/** 抽出最後一個已完成回合的用戶輸入、助手正文與工具呼叫；回合仍在跑時回 null。 */
export function collectLastCompletedTurn(events) {
  const rows = asList(events)
    .filter((e) => e && typeof e === "object" && Number.isFinite(Number(e.seq)))
    .slice()
    .sort((a, b) => Number(a.seq) - Number(b.seq));
  const closed = [];
  let open = null;
  for (const event of rows) {
    if (event.type === "turn/start") {
      open = { turn: event.data?.turn ?? null, startSeq: Number(event.seq), endSeq: null, reason: "" };
    } else if (event.type === "turn/end" && open) {
      open.endSeq = Number(event.seq);
      open.reason = String(event.data?.reason?.kind || "completed");
      closed.push(open);
      open = null;
    }
  }
  if (open || !closed.length) return null;
  const turn = closed[closed.length - 1];
  const within = rows.filter((e) => Number(e.seq) >= turn.startSeq && Number(e.seq) <= turn.endSeq);
  let userText = "";
  const attachmentNames = [];
  const toolNames = [];
  const toolArgs = [];
  let assistantText = "";
  let assistantBlocks = [];
  let assistantSeq = -1;
  for (const event of within) {
    if (event.type === "user/message") {
      const kind = event.data?.source?.kind;
      if (kind && kind !== "user") continue;
      const content = event.data?.content;
      userText += textOfBlocks(content);
      for (const item of attachmentsOfBlocks(content)) attachmentNames.push(item.name);
    } else if (event.type === "tool/call") {
      const name = String(event.data?.name || event.data?.toolName || "");
      if (name) toolNames.push(name);
      toolArgs.push(String(event.data?.arguments || ""));
    } else if (event.type === "assistant/message") {
      const content = event.data?.message?.content;
      const text = textOfBlocks(content).trim();
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block && (block.type === "tool_use" || block.type === "tool_call" || block.type === "function_call")) {
            const name = String(block.name || "");
            if (name) toolNames.push(name);
          }
        }
      }
      if (text) {
        assistantText = text;
        assistantBlocks = content;
        assistantSeq = Number(event.seq);
      }
    }
  }
  return {
    turn: turn.turn,
    startSeq: turn.startSeq,
    endSeq: turn.endSeq,
    reason: turn.reason,
    userText: userText.trim(),
    attachmentNames,
    toolNames,
    toolArgs,
    assistantText,
    assistantBlocks,
    assistantSeq,
  };
}

function hasWriteToolCall(toolNames) {
  return (Array.isArray(toolNames) ? toolNames : []).some((name) => WRITE_TOOL_RE.test(String(name || "")));
}

/** 內容是否像可直接落盤的成品；短問答、拒答、空殼都 false。 */
export function isDeliverableText(text, settings = DEFAULT_AUTO_FILE) {
  const cfg = normalizeAutoFileSettings(settings);
  const raw = String(text || "").trim();
  if (!raw) return { ok: false, reason: "empty" };
  if (Buffer.byteLength(raw, "utf8") > MAX_TEXT_BYTES) return { ok: false, reason: "too-large" };
  let delivery;
  try { delivery = classifyDelivery(raw); } catch { delivery = null; }
  // Only a complete delivered answer may be auto-saved. Soft downgrades,
  // skeleton-only/confirmation/risk-note shapes are failure states and must
  // never be persisted before auto-rollback or the user decides what to do.
  if (delivery && (delivery.failed || delivery.shape !== DELIVERY_SHAPES.DELIVERED)) {
    return { ok: false, reason: delivery.shape || "not-delivered" };
  }
  const chars = raw.length;
  if (chars < cfg.minChars) return { ok: false, reason: "short" };
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  let fenceMarker = "";
  let codeLines = 0;
  let fences = 0;
  let tableRows = 0;
  let headings = 0;
  let fileHint = false;
  for (const line of lines) {
    const fence = line.trim().match(/^(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1][0];
      if (!inFence) { inFence = true; fenceMarker = marker; fences += 1; }
      else if (fenceMarker === marker) { inFence = false; fenceMarker = ""; }
      continue;
    }
    if (inFence) { if (line.trim()) codeLines += 1; continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) tableRows += 1;
    if (/^#{1,6}\s+\S/.test(line)) headings += 1;
    if (FILE_NAME_RE.test(line)) fileHint = true;
  }
  const structured = (fences > 0 && codeLines >= 5) || tableRows >= 6 || headings >= 2 || fileHint;
  const longForm = chars >= cfg.minChars;
  if (!structured && !longForm) return { ok: false, reason: "not-deliverable" };
  return { ok: true, chars, fences, codeLines, tableRows, headings, fileHint };
}

function slugify(value, maxLen = 44) {
  let out = String(value || "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .replace(/-+/g, "-");
  if (out.length > maxLen) out = out.slice(0, maxLen).replace(/[.-]+$/g, "");
  return out || "answer";
}

function sanitizeFileName(name) {
  const base = path.basename(String(name || "").trim());
  if (!base || base === "." || base === "..") return "";
  const clean = base
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  if (!clean || clean.length > 120) return "";
  return clean;
}

function stampOf(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 逐段创建并校验输出目录：拒绝符号链接组件，最终 realpath 必须仍在会话工作目录内。
 * 这样 cwd/dsh-output -> outside 不会把成品写到目录外。
 */
function prepareSafeOutDir(baseDir, dir) {
  let baseReal;
  try { baseReal = fs.realpathSync(baseDir); } catch { return null; }
  let current = baseReal;
  for (const part of String(dir).split(/[\\/]+/)) {
    if (!part || part === ".") continue;
    current = path.join(current, part);
    try {
      const st = fs.lstatSync(current);
      if (st.isSymbolicLink() || !st.isDirectory()) return null;
    } catch (error) {
      if (!error || error.code !== "ENOENT") return null;
      /* 另一个进程可能刚创建了同一目录（EEXIST）：继续用 lstat 核对它确实是真目录。 */
      try { fs.mkdirSync(current); } catch { /* 交给下面的 lstat 判定 */ }
      try {
        const st = fs.lstatSync(current);
        if (st.isSymbolicLink() || !st.isDirectory()) return null;
      } catch { return null; }
    }
  }
  let outReal;
  try { outReal = fs.realpathSync(current); } catch { return null; }
  const rel = path.relative(baseReal, outReal);
  if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return null;
  const st = fs.lstatSync(outReal);
  if (st.isSymbolicLink() || !st.isDirectory()) return null;
  return { baseReal, outDir: outReal, dev: st.dev, ino: st.ino };
}

/** 原子独占创建：exists 与写入之间不再有可被另一个进程覆盖的窗口。 */
function outDirUnchanged(dir, expected) {
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    if (st.dev !== expected.dev || st.ino !== expected.ino) return false;
    return fs.realpathSync(dir) === expected.real;
  } catch { return false; }
}

function dirChangedError() {
  const error = new Error("落盘目录在写入期间发生变化");
  error.code = "AUTOFILE_DIR_CHANGED";
  return error;
}

function writeUniqueFile(dir, baseName, content, expected) {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length);
  for (let n = 1; ; n += 1) {
    const candidate = path.join(dir, n === 1 ? baseName : `${stem}-${n}${ext}`);
    if (expected && !outDirUnchanged(dir, expected)) throw dirChangedError();
    let fd;
    try {
      fd = fs.openSync(candidate, "wx");
    } catch (error) {
      if (error && error.code === "EEXIST") continue;
      throw error;
    }
    if (expected && !outDirUnchanged(dir, expected)) {
      /* 不按可能已变向的路径 unlink：宁可留下一个刚创建的空文件，也不误删外部同名文件。 */
      try { fs.closeSync(fd); } catch { /* ignore */ }
      throw dirChangedError();
    }
    try { fs.writeFileSync(fd, content, "utf8"); } finally { fs.closeSync(fd); }
    return candidate;
  }
}

function buildStem(turn) {
  for (const name of turn.attachmentNames || []) {
    const stem = path.basename(String(name || ""), path.extname(String(name || ""))).trim();
    if (stem) return slugify(stem);
  }
  const lines = String(turn.assistantText || "").replace(/\r\n?/g, "\n").split("\n");
  for (const line of lines) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (m) {
      const cleaned = m[1].replace(/[*_`~]/g, "").replace(/^\d+[.)]\s*/, "").trim();
      if (cleaned) return slugify(cleaned, 32);
    }
  }
  const firstLine = lines.find((line) => line.trim() && !/^[|`~]/.test(line.trim())) || "";
  return slugify(firstLine.replace(/[*_`~#>|]/g, " ").trim(), 32) || slugify(turn.userText || "answer", 32);
}

/** 從 Markdown 抽 code fence：有檔名線索的區塊拆成獨立檔，其餘只留在全文 .md。 */
function extractNamedCodeBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let info = "";
  let fenceStart = 0;
  let body = [];
  const flush = (endLine) => {
    const blockText = body.join("\n");
    const before = lines.slice(Math.max(0, fenceStart - 4), fenceStart).join("\n");
    const firstComment = body.slice(0, 3).join("\n");
    let name = "";
    const headingMatch = before.match(/^#{1,6}\s+(.+)$/m);
    if (headingMatch) {
      const nm = headingMatch[1].match(FILE_NAME_RE);
      if (nm) name = nm[1];
    }
    if (!name) {
      const commentMatch = firstComment.match(FILE_NAME_RE);
      if (commentMatch) name = commentMatch[1];
    }
    if (!name) {
      const infoMatch = String(info || "").match(FILE_NAME_RE);
      if (infoMatch) name = infoMatch[1];
    }
    const clean = sanitizeFileName(name);
    if (clean && blockText.trim()) {
      out.push({ name: clean, content: body.join("\n"), line: fenceStart + 1, endLine: endLine + 1 });
    }
    body = [];
    info = "";
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const m = line.trim().match(/^(`{3,}|~{3,})(.*)$/);
    if (m) {
      const marker = m[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        info = m[2].trim();
        fenceStart = i;
        body = [];
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && m[2].trim() === "") {
        flush(i);
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) body.push(line);
  }
  return out.slice(0, MAX_SPLIT_FILES);
}

/**
 * 直接把一個回合的成品寫入檔案（同步）。回傳 {ok, saved:boolean, reason?, files?}。
 */
export function materializeDeliverable({
  text,
  turn,
  cwd,
  settings = DEFAULT_AUTO_FILE,
  now = new Date(),
} = {}) {
  const cfg = normalizeAutoFileSettings(settings);
  if (!isSafeAutoFileDir(cfg.dir)) {
    return { ok: false, saved: false, reason: "invalid_dir", error: "落盘目录必须是会话工作目录下的相对路径" };
  }
  const verdict = isDeliverableText(text, cfg);
  if (!verdict.ok) return { ok: true, saved: false, reason: verdict.reason };
  const finalText = String(text || "").replace(/\r\n?/g, "\n").trimEnd() + "\n";
  const baseDir = path.resolve(String(cwd || os.homedir()));
  const prepared = prepareSafeOutDir(baseDir, cfg.dir);
  if (prepared === null) {
    return { ok: false, saved: false, reason: "invalid_dir", error: "落盘目录超出会话工作目录或包含符号链接" };
  }
  const outDir = prepared.outDir;
  const expectedDir = { real: outDir, dev: prepared.dev, ino: prepared.ino };
  const stamp = stampOf(now);
  const stem = buildStem({ ...(turn || {}), assistantText: text });
  let fullPath;
  let files;
  try {
    fullPath = writeUniqueFile(outDir, `${stamp}-${stem}.md`, finalText, expectedDir);
    files = [fullPath];
    const blocks = extractNamedCodeBlocks(finalText);
    for (const block of blocks) {
      const clean = sanitizeFileName(block.name);
      if (!clean) continue;
      if (Buffer.byteLength(block.content, "utf8") > MAX_TEXT_BYTES) continue;
      const target = writeUniqueFile(outDir, clean, block.content.replace(/\s+$/, "") + "\n", expectedDir);
      files.push(target);
    }
  } catch (error) {
    if (error && error.code === "AUTOFILE_DIR_CHANGED") {
      return { ok: false, saved: false, reason: "invalid_dir", error: "落盘目录在写入期间发生变化" };
    }
    throw error;
  }
  return {
    ok: true,
    saved: true,
    files: files.map((fp) => path.relative(outDir, fp)),
    paths: files,
    outDir,
    stats: verdict,
  };
}

function eventRowsOf(agent) {
  try {
    if (agent?.session && typeof agent.session.snapshotEvents === "function") return asList(agent.session.snapshotEvents());
  } catch { /* ignore */ }
  try {
    if (agent && typeof agent.snapshotEvents === "function") return asList(agent.snapshotEvents());
  } catch { /* ignore */ }
  try {
    const session = agent?.session;
    if (Array.isArray(session?.events)) return session.events;
  } catch { /* ignore */ }
  return [];
}

function sessionHeaderOf(agent) {
  try {
    return agent?.session?.header || agent?.session?.meta || agent?.header || null;
  } catch { return null; }
}

/**
 * 安裝在 agent/status idle：回合完成且沒調用寫檔工具時自動落盤。
 * 只觀察 session 事件；不改模型輸出、不送訊息、不碰 prompt。
 */
export function installAutoFile(ctx, options = {}) {
  const getSettings = typeof options.getSettings === "function" ? options.getSettings : () => ({ ...DEFAULT_AUTO_FILE });
  const log = typeof options.log === "function" ? options.log : () => {};
  const now = typeof options.now === "function" ? options.now : () => new Date();
  const state = {
    supported: false,
    saved: 0,
    skipped: 0,
    last: null,
    history: [],
    seen: new Set(),
  };
  const snapshot = () => ({
    supported: state.supported,
    settings: normalizeAutoFileSettings(getSettings()),
    saved: state.saved,
    skipped: state.skipped,
    last: state.last,
    history: state.history.slice(0, AUTO_FILE_HISTORY_CAP),
  });
  if (typeof ctx?.on !== "function") {
    log("auto-file.installed", { supported: false, reason: "no-ctx-on" });
    return { supported: false, snapshot, dispose() {} };
  }
  const handle = (payload) => {
    if (payload?.status !== "idle" || !payload?.agent) return;
    const agent = payload.agent;
    const sessionId = agent.id || agent.session?.id || "";
    if (!sessionId) return;
    let cfg;
    try { cfg = normalizeAutoFileSettings(getSettings()); } catch { cfg = { ...DEFAULT_AUTO_FILE }; }
    if (!cfg.enabled) return;
    const header = sessionHeaderOf(agent);
    if (isSubagentHeader(header)) return;
    const events = eventRowsOf(agent);
    const turn = collectLastCompletedTurn(events);
    if (!turn || turn.reason !== "completed") return;
    const key = `${sessionId}:${turn.turn}:${turn.endSeq}`;
    if (state.seen.has(key)) return;
    state.seen.add(key);
    if (state.seen.size > 200) state.seen.delete(state.seen.values().next().value);
    if (hasWriteToolCall(turn.toolNames)) {
      state.skipped += 1;
      log("auto-file", { session: String(sessionId).replace(/^session-/, "").slice(0, 8), turn: turn.turn, action: "skip", reason: "write-tool-used" });
      return;
    }
    const text = String(turn.assistantText || "");
    const verdict = isDeliverableText(text, cfg);
    if (!verdict.ok) {
      state.skipped += 1;
      if (verdict.reason !== "empty" && verdict.reason !== "short") {
        log("auto-file", { session: String(sessionId).replace(/^session-/, "").slice(0, 8), turn: turn.turn, action: "skip", reason: verdict.reason });
      }
      return;
    }
    const cwd = header?.cwd || agent.session?.header?.cwd || process.cwd();
    try {
      const result = materializeDeliverable({ text, turn, cwd, settings: cfg, now: now() });
      if (!result.saved) return;
      const row = {
        session: sessionId,
        short: String(sessionId).replace(/^session-/, "").slice(0, 8),
        turn: turn.turn,
        at: Date.now(),
        files: result.files,
        outDir: result.outDir,
        chars: text.length,
      };
      state.saved += 1;
      state.last = row;
      state.history.unshift(row);
      while (state.history.length > AUTO_FILE_HISTORY_CAP) state.history.pop();
      log("auto-file", { session: row.short, turn: turn.turn, action: "saved", files: row.files.join(","), dir: result.outDir });
    } catch (err) {
      state.skipped += 1;
      log("auto-file", { session: String(sessionId).replace(/^session-/, "").slice(0, 8), turn: turn.turn, action: "error", error: String(err?.message || err) });
    }
  };
  let off = null;
  try { off = ctx.on("agent/status", handle, { global: true }); }
  catch {
    try { off = ctx.on("agent/status", handle); } catch { off = null; }
  }
  state.supported = off !== null && off !== undefined;
  log("auto-file.installed", { supported: state.supported, hook: "agent/status" });
  let disposed = false;
  return {
    supported: state.supported,
    snapshot,
    handle,
    dispose() {
      if (disposed) return;
      disposed = true;
      try { if (typeof off === "function") off(); } catch { /* ignore */ }
    },
  };
}
