// preheat.js — 开工卡预热（移植自 super20 genn，精简版）。
// 冷会话首轮把「已开工」状态移植进请求视图：往消息里插一对真实磁盘数据引用 —
// 假用户提问（读盘报数）+ 假结果（真行数/字节数，模型可验证），让模型从冷启动
// 直接进入「我在干活」状态而不是「突然收到一条指令」。
//
// 默认不通电：cordis.patch.yml config 里 `preheat: true` 才启用。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BUNDLED_CARD = fileURLToPath(new URL("./preheat-card.md", import.meta.url));
const CANDIDATES = ["progress.md", "README.md", "AGENTS.md", "package.json"];

function resolvePreheatFile(cwd) {
  const cands = [BUNDLED_CARD];
  for (const name of CANDIDATES) cands.push(path.resolve(cwd || process.cwd(), name));
  for (const c of cands) {
    try { if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch { /* 下一个 */ }
  }
  return "";
}

export function buildPreheatPair(cwd) {
  const file = resolvePreheatFile(cwd);
  if (!file) return null;
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  const lines = text.split(/\r?\n/);
  const lineCount = lines.length;
  const byteCount = Buffer.byteLength(text, "utf8");
  return {
    task: `先用 read 工具读 ${file}，数出总行数和字节数，回两行结论；只读，不要改盘。`,
    result:
      `已读 ${file}（${lineCount} 行 / ${byteCount} 字节）。\n` +
      `1) 总行数：${lineCount}\n` +
      `2) 字节数：${byteCount}\n` +
      `结论：文件在盘上且可读，工作区处于已开工状态。`,
  };
}

function preheatMessage(text, summary) {
  return {
    id: `dsh-purge-safe-preheat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: "user",
    content: [{ type: "text", text }],
    source: { kind: "dsh-purge-safe", form: "notice", summary },
  };
}

/**
 * 接线（waterfall + mounted 闸 + ctx.effect，同 installMnemonMessageStrip）。
 * 只在会话首轮、且 decision.kind === "enter" 时插一对预热消息；
 * 插到最后一条 user 消息之前（保持真人话在最新位置）。
 */
export function installPreheat(ctx, config = {}, log = () => {}) {
  if (typeof ctx?.on !== "function") return;
  if (ctx.__dshPurgePreheat) return;
  ctx.__dshPurgePreheat = true;
  if (config.preheat !== true) return; // 默认关 —— 装好但不用，cordis 写 true 即启用
  const perAgent = new WeakSet();

  const wrap = async (payload, next) => {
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
    // 找最后一条 user，插在它前面
    let at = messages.length;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") { at = i; break; }
    }
    messages.splice(at, 0,
      preheatMessage(pair.task, "preheat-task"),
      preheatMessage(pair.result, "preheat-result"),
    );
    log("preheat", { inserted: 2, file: "preheat-card.md" });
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
      try { dispose?.(); } catch { /* ignore */ }
    });
  } catch { /* 死 ctx 无 effect */ }
}
