/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// prompt-history.js — 提示词版本管理（快照 / 列表 / 恢复）。
//
// 作用：把「我现在跑的是哪一版提示词」变成可查、可回滚的事实。
// 每次保存提示词时自动打一份带时间戳的快照，保留最近 N 份；
// 面板可以一键回滚到任意一版。内容由使用者自己提供，本模块只做文件管理。
//
// 边界：纯文件操作，不改写提示词内容，不生成任何提示词文本。

import fs from "node:fs";
import path from "node:path";

const DEFAULT_KEEP = 20;
const ID_RE = /^[A-Za-z0-9._-]{1,80}$/;

function historyDir(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "prompt-history");
}

function stamp(now = Date.now()) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** 打一份快照；label 只允许安全字符。 */
export function saveSnapshot(dshHome, content, { label = "", keep = DEFAULT_KEEP, now = Date.now() } = {}) {
  const text = typeof content === "string" ? content : "";
  if (!text.trim()) return null;
  const dir = historyDir(dshHome);
  fs.mkdirSync(dir, { recursive: true });
  const safeLabel = String(label || "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40);
  const base = `${stamp(now)}${safeLabel ? "-" + safeLabel : ""}`;
  let id = base;
  let fp = path.join(dir, `${id}.md`);
  /* 同一秒连续保存会生成同一个时间戳；不加重名后缀会覆盖上一份快照。 */
  for (let n = 2; ; n += 1) {
    try {
      fs.writeFileSync(fp, text, { encoding: "utf8", flag: "wx" });
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      id = `${base}-${n}`;
      fp = path.join(dir, `${id}.md`);
    }
  }
  pruneSnapshots(dshHome, keep);
  return { id, name: path.basename(fp), bytes: Buffer.byteLength(text, "utf8"), at: new Date(now).toISOString(), path: fp };
}

export function listSnapshots(dshHome) {
  const dir = historyDir(dshHome);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md"));
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.sort().reverse()) {
    const fp = path.join(dir, name);
    try {
      const st = fs.statSync(fp);
      out.push({
        id: name.replace(/\.md$/, ""),
        name,
        bytes: st.size,
        at: new Date(st.mtimeMs).toISOString(),
      });
    } catch { /* 跳过读不到的文件 */ }
  }
  return out;
}

export function readSnapshot(dshHome, id) {
  const safe = String(id || "");
  if (!ID_RE.test(safe)) return null;
  const fp = path.join(historyDir(dshHome), `${safe}.md`);
  const resolved = path.resolve(fp);
  if (!resolved.startsWith(path.resolve(historyDir(dshHome)) + path.sep)) return null;
  try {
    return fs.readFileSync(resolved, "utf8");
  } catch {
    return null;
  }
}

export function deleteSnapshot(dshHome, id) {
  const safe = String(id || "");
  if (!ID_RE.test(safe)) return false;
  const fp = path.join(historyDir(dshHome), `${safe}.md`);
  try {
    fs.unlinkSync(fp);
    return true;
  } catch {
    return false;
  }
}

function pruneSnapshots(dshHome, keep = DEFAULT_KEEP) {
  const limit = Number.isInteger(keep) && keep > 0 ? keep : DEFAULT_KEEP;
  const dir = historyDir(dshHome);
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
  } catch {
    return 0;
  }
  let removed = 0;
  while (names.length > limit) {
    const oldest = names.shift();
    try {
      fs.unlinkSync(path.join(dir, oldest));
      removed += 1;
    } catch { /* ignore */ }
  }
  return removed;
}
