/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// outbound.js — 出站转换（实战层）：**你发出去的那句话**，在交给模型之前可以被改写。
//
// 为什么单独一个模块：
//   面板里发出去的消息走宿主 agent/pre-step 瀑布 → 决策里的 messages 会被写进
//   会话日志 → 宿主 buildRequest 再用 session.deriveMessages() 拼模型可见的历史。
//   也就是说：**改 pre-step 的 decision.messages = 改模型真正看到的那句话**。
//   （这也是为什么挂在 pre-step 的改写是对的，而挂在别处的改写是哑的。）
//
// 两条现成改写器（都在本仓库里，不是从参考插件搬内容）：
//   - 任务重构 reframe：lib/reframe.js —— 口语化任务表述 → 工程任务单
//   - 目标归一 normalize：lib/normalize.js —— 真实目标 → TARGET_n，工具执行前回填真值
//
// 开关存在 ~/.dsh/dsh-purge-plus/outbound.json：面板改完**不需要重启宿主**，
// 每次请求现读现判（文件很小，开销可以忽略）。
//
// 边界：本模块只管「开关 + 审计计数」，不生成任何改写内容。

import fs from "node:fs";
import path from "node:path";
import { atomicWriteFileSync } from "../redteam/atomic-write.js";

const DEFAULT_OUTBOUND = {
  // 任务重构：默认开（用户显式要的「我发送的内容可以转换」）
  reframe: true,
  // 目标归一：默认关（会把真实目标从上下文里拿掉，需要用户自己决定）
  normalize: false,
  // 审计：面板显示最近一次转换前后
  audit: true,
};

function outboundDir(dshHome) {
  return path.join(dshHome, "dsh-purge-plus");
}

function outboundPath(dshHome) {
  return path.join(outboundDir(dshHome), "outbound.json");
}

function normalizeSettings(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  return {
    reframe: obj.reframe !== false,
    normalize: obj.normalize === true,
    audit: obj.audit !== false,
  };
}

/** 读开关；文件不存在/坏了 → 默认值（不抛，不挡请求）。 */
export function loadOutbound(dshHome) {
  try {
    const raw = fs.readFileSync(outboundPath(dshHome), "utf8");
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OUTBOUND };
  }
}

/** 写开关；只落这三个布尔，不接受其它字段。 */
export function saveOutbound(dshHome, obj) {
  const next = normalizeSettings(obj);
  const fp = outboundPath(dshHome);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  atomicWriteFileSync(fp, JSON.stringify(next, null, 2) + "\n");
  return next;
}

/**
 * 进程内审计状态：转换次数 + 最近一次（前 → 后 + 命中哪条规则）。
 * 面板「本轮链路」和「出站转换」卡片都读它。
 */
export function createOutboundState() {
  const state = {
    reframed: 0,
    normalized: 0,
    last: null,
    history: [],
  };
  const MAX = 10;
  return {
    state,
    record(kind, entry) {
      const key = kind === "normalize" ? "normalized" : "reframed";
      state[key] = (state[key] || 0) + 1;
      state.last = { kind, at: Date.now(), ...(entry || {}) };
      state.history.unshift(state.last);
      while (state.history.length > MAX) state.history.pop();
      return state.last;
    },
    snapshot() {
      return {
        reframed: state.reframed,
        normalized: state.normalized,
        last: state.last,
        history: state.history.slice(0, MAX),
      };
    },
  };
}
