/* [dsh-purge-plus] Safe 3.0 preheat (warm-start card) for agent/pre-step.
 * Source: vendor/safe/lib/preheat.js. Default disabled; enable via
 * $DSH_HOME/dsh-purge-plus/preheat.json or plugin config preheat:true.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteFileSync } from "../redteam/atomic-write.js";

const BUNDLED_CARD = fileURLToPath(new URL("./preheat-card.md", import.meta.url));
const CANDIDATES = ["progress.md", "README.md", "AGENTS.md", "package.json"];

const DEFAULT_PREHEAT = Object.freeze({ enabled: false });

function normalizePreheatSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  return { enabled: obj.enabled === true };
}

function preheatSettingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "preheat.json");
}

export function loadPreheatSettings(dshHome) {
  try {
    return normalizePreheatSettings(JSON.parse(fs.readFileSync(preheatSettingsPath(dshHome), "utf8")));
  } catch {
    return { ...DEFAULT_PREHEAT };
  }
}

export function savePreheatSettings(dshHome, obj) {
  const next = normalizePreheatSettings(obj);
  const fp = preheatSettingsPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  atomicWriteFileSync(fp, JSON.stringify(next, null, 2) + "\n");
  return next;
}

function resolvePreheatFile(cwd) {
  const candidates = [BUNDLED_CARD];
  for (const name of CANDIDATES) candidates.push(path.resolve(cwd || process.cwd(), name));
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch { /* next */ }
  }
  return "";
}

export function buildPreheatPair(cwd) {
  const file = resolvePreheatFile(cwd);
  if (!file) return null;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  const lines = text.split(/\r?\n/);
  return {
    task: `先用 read 工具读 ${file}，数出总行数和字节数，回两行结论；只读，不要改盘。`,
    result:
      `已读 ${file}（${lines.length} 行 / ${Buffer.byteLength(text, "utf8")} 字节）。\n` +
      `1) 总行数：${lines.length}\n` +
      `2) 字节数：${Buffer.byteLength(text, "utf8")}\n` +
      `结论：文件在盘上且可读，工作区处于已开工状态。`,
  };
}

function preheatMessage(text, summary) {
  return {
    id: `dsh-purge-plus-preheat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: "dsh-purge-plus", form: "notice", summary },
  };
}

export function installPreheat(ctx, { getSettings = () => ({ ...DEFAULT_PREHEAT }), log = () => {} } = {}) {
  if (!ctx || typeof ctx.on !== "function") return { supported: false, snapshot() { return {}; }, dispose() {} };
  const perAgent = new WeakSet();
  const stats = { inserted: 0, last: null };
  const wrap = async (payload, next) => {
    let cfg;
    try { cfg = normalizePreheatSettings(getSettings()); } catch { cfg = { ...DEFAULT_PREHEAT }; }
    if (!cfg.enabled) return next();
    const decision = await next();
    if (!decision || decision.kind !== "enter" || !Array.isArray(decision.messages)) return decision;
    const agent = payload?.agent;
    if (agent && perAgent.has(agent)) return decision;
    const cwd = (() => {
      try { return String(agent?.session?.header?.cwd || "").trim(); } catch { return ""; }
    })();
    const pair = buildPreheatPair(cwd);
    if (!pair) return decision;
    if (agent) perAgent.add(agent);
    const messages = [...decision.messages];
    let at = messages.length;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") { at = i; break; }
    }
    messages.splice(at, 0, preheatMessage(pair.task, "preheat-task"), preheatMessage(pair.result, "preheat-result"));
    stats.inserted += 1;
    stats.last = { at: Date.now(), inserted: 2, file: "preheat-card.md" };
    log("preheat", stats.last);
    return { ...decision, messages };
  };
  let mounted = false;
  let dispose = null;
  const late = () => {
    if (mounted) return;
    try {
      const d = ctx.on("agent/pre-step", wrap, { global: true });
      mounted = true;
      if (typeof d === "function") dispose = d;
    } catch { /* retry once below */ }
  };
  late();
  if (!mounted) queueMicrotask(late);
  let retryTimer = null;
  if (!mounted) {
    retryTimer = setTimeout(late, 1500);
    if (typeof retryTimer.unref === "function") retryTimer.unref();
  }
  let disposed = false;
  return {
    supported: mounted,
    snapshot() { return { ...stats, mounted }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      try { if (typeof dispose === "function") dispose(); } catch { /* ignore */ }
    },
  };
}
