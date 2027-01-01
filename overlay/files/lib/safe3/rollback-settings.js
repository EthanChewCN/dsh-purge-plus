// [dsh-purge-plus] Safe 3.0 rollback-settings.js（路径改为 $DSH_HOME/dsh-purge-plus/）。
// rollback-settings.js — 回退重发的运行期设置（面板可调，不用重启宿主）。
//
// 四件事，全在这个文件里：
//   ① auto        自动还是只手动。默认 false：用户默认自己手动点「回退这一轮并重发」。
//                关掉时失败只留证据，不动会话历史；打开后才自动回退。
//   ② mode        整轮（round）还是单步（step）。
//   ③ maxPerSession  每会话自动回退预算，防 fork 死循环。
//   ④ keepText    原请求全文要不要存进 rollback_history（点开就能看当时重发了什么）。
//
// 开关落在 ~/.dsh/dsh-purge-plus/rollback.json；每次请求现读现判（1 秒缓存）。

import fs from "node:fs";
import path from "node:path";
import { atomicWriteFileSync } from "../redteam/atomic-write.js";

export const DEFAULT_ROLLBACK = {
  auto: false,
  mode: "round",
  maxPerSession: 2,
  keepText: true,
};

export const ROLLBACK_MODES = ["round", "step"];

export function rollbackSettingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge-plus", "rollback.json");
}

function normalize(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const mode = ROLLBACK_MODES.includes(obj.mode) ? obj.mode : DEFAULT_ROLLBACK.mode;
  let max = Number(obj.maxPerSession);
  if (!Number.isFinite(max)) max = DEFAULT_ROLLBACK.maxPerSession;
  max = Math.max(0, Math.min(10, Math.floor(max)));
  return {
    auto: obj.auto === true,
    mode,
    maxPerSession: max,
    keepText: obj.keepText !== false,
  };
}

export function loadRollbackSettings(dshHome) {
  try {
    return normalize(JSON.parse(fs.readFileSync(rollbackSettingsPath(dshHome), "utf8")));
  } catch {
    return { ...DEFAULT_ROLLBACK };
  }
}

export function saveRollbackSettings(dshHome, obj) {
  const next = normalize(obj);
  const fp = rollbackSettingsPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  atomicWriteFileSync(fp, JSON.stringify(next, null, 2) + "\n");
  return next;
}
