/* [dsh-purge-plus] Runtime policy: one capability, one owner, one state seam.
 *
 * Existing settings files stay the only storage. This module resolves their
 * effective values, exposes capability metadata for the unified status page,
 * and enforces mutually exclusive / dependent changes on write.
 */
import fs from "node:fs";
import path from "node:path";
import { readTuning, writeTuning, setOffDefault, offStartState } from "./tuning.js?settings=709";
import { normalizeGuardMode } from "./compaction-guard.js";
import { loadHookDenySettings, saveHookDenySettings } from "./hooks-deny.js";
import {
  loadSettings as loadContinueSettings,
  mergeConfig as mergeContinueConfig,
  settingsPath as continueSettingsPath,
} from "./continue-retry.js";
import {
  loadReminderSettings, saveReminderSettings,
  loadLexiconSettings, saveLexiconSettings,
  loadAdaptationSettings, saveAdaptationSettings,
  loadRefusalResampleSettings, saveRefusalResampleSettings,
  loadAutoFileSettings, saveAutoFileSettings,
  loadOutbound, saveOutbound,
  loadRollbackSettings, saveRollback,
  loadThinkingEffortSettings, saveThinkingEffortSettings,
  loadHistoryScrubSettings, saveHistoryScrubSettings,
  loadPreheatSettings, savePreheatSettings,
} from "./safe3/features.js";

const POLICY_VERSION = 1;
const REFUSAL_ENGINES = ["safe3", "community", "off"];
const COMPACTION_MODES = ["off", "observe", "fallback"];
const NOTATION_MODES = ["auto", "plain", "topic", "index", "gloss", "raw"];
const THINKING_LOW_LEVELS = ["off", "minimal", "low", "medium"];
const ROLLBACK_MODES = ["round", "step"];
const REFUSAL_ENGINE_LABELS = {
  safe3: "Safe 版同轮重抽",
  community: "Community 版单次重试",
  off: "关闭",
};

function requireHome(home) {
  if (!home || typeof home !== "string") throw new Error("未定位 DSH 数据目录");
  return home;
}

function intInRange(value, min, max, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} 必须是 ${min}..${max} 的整数`);
  }
  return n;
}

function oneOf(value, allowed, label) {
  const v = String(value ?? "");
  if (!allowed.includes(v)) throw new Error(`${label} 只能是 ${allowed.join("|")}`);
  return v;
}

function bool(value, label) {
  if (typeof value !== "boolean") throw new Error(`${label} 必须是布尔值`);
  return value;
}

function hookKeyOf(settings) {
  return Object.keys(settings || {})[0] || "";
}

function continueConfig(home, options = {}) {
  return mergeContinueConfig(options.continueConfig || {}, loadContinueSettings(home));
}

function refusalState(home, ctx) {
  const tuning = readTuning(home);
  const safe3 = loadRefusalResampleSettings(home);
  const safe3Controller = ctx?.__dshPurgePlusSafe3?.controllers?.["refusal-resample"] || null;
  const safe3Supported = !safe3Controller || safe3Controller.supported !== false;
  const safe3Active = safe3.enabled !== false && safe3.resampleMax > 0 && safe3Supported;
  const engine = safe3Active ? "safe3" : (tuning.refusalRetry === true ? "community" : "off");
  return { tuning, safe3, engine, safe3Active };
}

function buildCapabilities(home, ctx, options = {}) {
  const tuning = readTuning(home);
  const reminder = loadReminderSettings(home);
  const lexicon = loadLexiconSettings(home);
  const adaptation = loadAdaptationSettings(home);
  const autoFile = loadAutoFileSettings(home);
  const outbound = loadOutbound(home);
  const rollback = loadRollbackSettings(home);
  const thinking = loadThinkingEffortSettings(home);
  const history = loadHistoryScrubSettings(home);
  const preheat = loadPreheatSettings(home);
  const refusal = refusalState(home, ctx);
  const hooks = loadHookDenySettings(home);
  const hookKey = hookKeyOf(hooks);
  const hooksValue = hookKey ? hooks[hookKey] !== false : true;
  const cont = continueConfig(home, options);
  let off;
  try {
    off = offStartState(home, tuning, { profile: options.profile, config: options.config });
  } catch (error) {
    off = { offDefault: false, offStartUnavailable: String(error?.message || error) };
  }

  const caps = {};
  const add = (id, group, title, control, value, extra = {}) => {
    caps[id] = { id, group, title, control, value, ...extra };
  };

  // ① Execution and context
  add("permissionPatches", "execution", "权限补丁总闸", "switch", tuning.permissionPatches !== false, {
    effect: "apply-restart", description: "关闭后恢复宿主原权限行为；修改需应用并重启。",
  });
  add("hooksDeny", "execution", "Hooks deny 绕过", "switch", hooksValue, {
    effect: "apply-restart", description: "放行 hooks 的 deny/ask；关闭后按宿主官方逻辑生效。",
  });
  add("contextManagement", "execution", "上下文管理", "switch", tuning.contextManagement === true, {
    effect: "apply-restart", description: "关闭重复调用提醒与工具结果修剪；保留完整工具输出，token 增长更快。",
  });
  add("neutralizeHostIdentity", "execution", "去宿主指纹", "switch", tuning.neutralizeHostIdentity === true, {
    effect: "new-session", description: "从系统提示、运行上下文和工具描述中移除宿主名称与本机路径。",
  });

  // ② Request and reasoning
  add("outbound.reframe", "request", "任务重构", "switch", outbound.reframe !== false, {
    effect: "next-turn", description: "把口语化任务表述改写成工程任务单。",
  });
  add("outbound.normalize", "request", "目标归一", "switch", outbound.normalize === true, {
    effect: "next-turn", advanced: true, description: "把真实目标替换为 TARGET_n，工具执行前回填。",
  });
  add("lexicon.triggerEscape", "request", "词表转写", "switch", lexicon.triggerEscape !== false, {
    effect: "next-turn", advanced: true, description: "命中词表时在发送给模型的副本中转写。",
  });
  add("lexicon.escapeRewrite", "request", "就地改写", "switch", lexicon.escapeRewrite !== false, {
    effect: "next-turn", advanced: true, requires: ["lexicon.triggerEscape"], description: "命中词表后就地改写请求文本。",
  });
  add("lexicon.taskEnvelope", "request", "任务信封", "switch", lexicon.taskEnvelope !== false, {
    effect: "next-turn", advanced: true, requires: ["lexicon.triggerEscape"], description: "把改写后的请求包进任务信封。",
  });
  add("lexicon.escapeNotation", "request", "注记方式", "select", lexicon.escapeNotation || "auto", {
    effect: "next-turn", advanced: true, options: NOTATION_MODES, requires: ["lexicon.triggerEscape"], description: "词表命中后的注记呈现方式。",
  });
  add("history.enabled", "request", "历史清洗", "switch", history.enabled !== false, {
    effect: "next-turn", description: "仅清洗发给模型的请求视图，不修改磁盘会话记录。",
  });
  for (const [id, title, value] of [
    ["history.refusalDrop", "成对拒答重试删除", history.refusalDrop !== false],
    ["history.voidOldRefusals", "旧拒答作废", history.voidOldRefusals !== false],
    ["history.toolPairClean", "孤立工具对补齐", history.toolPairClean !== false],
  ]) {
    add(id, "request", title, "switch", value, {
      effect: "next-turn", advanced: true, requires: ["history.enabled"], description: "历史清洗子项。",
    });
  }
  add("adaptation.driftGuard", "request", "发送副本清洗", "switch", adaptation.driftGuard !== false, {
    effect: "next-turn", advanced: true, description: "移除发送副本中的免责声明尾行，不修改会话原文。",
  });
  add("adaptation.refusalMemory", "request", "同域拒答记忆", "switch", adaptation.refusalMemory !== false, {
    effect: "next-turn", advanced: true, description: "按会话记住同域拒答，避免重复踩坑。",
  });
  add("adaptation.reanchorOnRefusal", "request", "拒答后重锚", "switch", adaptation.reanchorOnRefusal !== false, {
    effect: "next-turn", advanced: true, description: "拒答后重锚任务目标。",
  });
  add("thinking.auto", "request", "后台自动编排", "switch", thinking.enabled !== false, {
    effect: "next-turn", description: "只降档不升档：前 N 次发送、压缩请求、回退轮临时使用低档位。",
  });
  add("thinking.low", "request", "降档目标", "select", thinking.low || "low", {
    effect: "next-turn", advanced: true, options: THINKING_LOW_LEVELS, requires: ["thinking.auto"], description: "自动编排使用的目标档位。",
  });
  add("thinking.firstSendsLow", "request", "首次发送次数", "number", thinking.firstSendsLow ?? 2, {
    effect: "next-turn", advanced: true, min: 0, max: 5, requires: ["thinking.auto"], description: "会话前 N 次用户发送使用降档目标。",
  });
  add("thinking.refusalTurnLow", "request", "回退轮降档", "switch", thinking.refusalTurnLow !== false, {
    effect: "next-turn", advanced: true, requires: ["thinking.auto"], description: "回退重发轮临时降档。",
  });
  add("thinking.compactionLow", "request", "压缩请求降档", "switch", thinking.compactionLow !== false, {
    effect: "next-turn", advanced: true, requires: ["thinking.auto"], description: "压缩摘要请求临时降档。",
  });
  add("thinking.postCompactionLow", "request", "压缩后首条降档", "switch", thinking.postCompactionLow !== false, {
    effect: "next-turn", advanced: true, requires: ["thinking.auto"], description: "压缩后第一条主回复临时降档。",
  });
  add("thinking.offDefault", "request", "新会话默认 Off", "switch", off.offDefault === true, {
    effect: "new-session", description: "仅影响之后新建的桌面会话；已有会话不变。",
    ...(off.offStartUnavailable ? { disabled: true, disabledReason: off.offStartUnavailable } : {}),
  });

  // ③ Failure recovery
  add("refusal.engine", "recovery", "拒答重试引擎", "select", refusal.engine, {
    effect: "next-turn", options: REFUSAL_ENGINES, exclusiveGroup: "refusal-engine",
    description: "同一请求只能有一个重试 owner：Safe 版同轮重抽 / Community 版单次重试 / 关闭。",
  });
  add("refusal.stagedFrames", "recovery", "四段换框重抽", "switch", refusal.safe3.stagedFrames !== false, {
    effect: "next-turn", advanced: true, requires: ["refusal.engine=safe3"], description: "Safe3 重抽时按四段框架换写法。",
  });
  add("refusal.resampleMax", "recovery", "重抽次数", "number", refusal.safe3.resampleMax, {
    effect: "next-turn", advanced: true, min: 1, max: 5, requires: ["refusal.engine=safe3"], description: "每请求额外重抽次数。",
  });
  add("refusal.maxTotalMs", "recovery", "重抽时间预算", "number", refusal.safe3.maxTotalMs, {
    effect: "next-turn", advanced: true, min: 0, max: 120000, requires: ["refusal.engine=safe3"], description: "单请求重抽总时间预算（毫秒），0 为不限。",
  });
  add("refusal.reasoningStop", "recovery", "思考链早停", "switch", tuning.reasoningStop !== false, {
    effect: "next-turn", advanced: true, requires: ["refusal.engine=community"], description: "旧版重试在思考前缀命中拒答决策时提前中止。",
  });
  add("refusal.rescue", "recovery", "Off 救援", "switch", tuning.refusalRetryEffort === "off", {
    effect: "next-turn", advanced: true, requires: ["refusal.engine=community"], description: "旧版重试改用 Off 档并移除工具。",
  });
  add("rollback.auto", "recovery", "自动回退", "switch", rollback.auto === true, {
    effect: "next-turn", description: "重抽耗尽后仍失败时，同会话回退并重发；跳过 max-tokens 截断。",
  });
  add("rollback.mode", "recovery", "回退粒度", "select", rollback.mode === "step" ? "step" : "round", {
    effect: "next-turn", advanced: true, options: ROLLBACK_MODES, description: "整轮或单步回退。",
  });
  add("rollback.maxPerSession", "recovery", "每会话回退预算", "number", rollback.maxPerSession, {
    effect: "next-turn", advanced: true, min: 0, max: 10, requires: ["rollback.auto"], description: "防止自动回退循环。",
  });
  add("rollback.keepText", "recovery", "保留原请求全文", "switch", rollback.keepText !== false, {
    effect: "next-turn", advanced: true, description: "回退历史保留原请求全文。",
  });
  add("compactionGuard", "recovery", "压缩保护", "select", normalizeGuardMode(tuning.compactionGuard), {
    effect: "next-turn", options: COMPACTION_MODES, exclusiveGroup: "compaction-mode",
    description: "关闭 / 仅记录 / 自动兜底；原生压缩优先，自动兜底只在失败时本地摘录。",
  });
  add("continue.autoContinue", "recovery", "异常中断自动继续", "switch", cont.autoContinue === true, {
    effect: "restart", advanced: true, description: "回合异常中断后自动发送继续；与自动回退按失败类型分工。",
  });
  add("continue.autoRetry", "recovery", "请求错误自动重试", "switch", cont.autoRetry !== false, {
    effect: "restart", advanced: true, description: "请求错误时由 continue-retry 自动重试。",
  });

  // ④ Delivery and records
  add("reminder.enabled", "delivery", "交付提醒", "switch", reminder.enabled !== false, {
    effect: "next-turn", description: "在系统提示词尾端追加交付纪律提醒。",
  });
  add("reminder.toolFirst", "delivery", "工具优先", "switch", reminder.toolFirst !== false, {
    effect: "next-turn", description: "需要写代码/建文件/跑命令时先用工具落地。",
  });
  add("autoFile.enabled", "delivery", "成品自动落盘", "switch", autoFile.enabled !== false, {
    effect: "next-turn", description: "回合结束无写工具时，把完整交付保存到 dsh-output；失败形态不落盘。",
  });
  add("preheat.enabled", "request", "预热开工卡", "switch", preheat.enabled === true, {
    effect: "new-session", advanced: true, description: "首轮插入模拟读取任务；默认关闭。",
  });

  return { caps, raw: { tuning, reminder, lexicon, adaptation, autoFile, outbound, rollback, thinking, history, preheat, refusal, hooks, hooksValue, hookKey, continue: cont, off } };
}

function disabledReasonFor(cap, caps) {
  for (const req of cap.requires || []) {
    const eq = String(req).split("=");
    if (eq.length === 2) {
      const [id, expected] = eq;
      const target = caps[id];
      if (!target || String(target.value) !== expected) {
        if (id === "refusal.engine") {
          return `${target ? target.title : id}需选择：${REFUSAL_ENGINE_LABELS[expected] || expected}`;
        }
        return `需选择“${target ? target.title : id}”：${expected}`;
      }
    } else {
      const target = caps[req];
      if (!target || !target.value) return `需开启“${target ? target.title : req}”`;
    }
  }
  return "";
}

function buildSummary(caps) {
  const refusal = caps["refusal.engine"].value === "safe3"
    ? `Safe 版同轮重抽（${caps["refusal.resampleMax"].value} 次）`
    : caps["refusal.engine"].value === "community" ? "Community 版单次重试" : "关闭";
  const guard = caps.compactionGuard.value === "fallback" ? "自动兜底"
    : caps.compactionGuard.value === "observe" ? "仅记录" : "关闭";
  const thinking = `新会话 Off ${caps["thinking.offDefault"].value ? "开" : "关"}；自动编排 ${caps["thinking.auto"].value ? `开（前 ${caps["thinking.firstSendsLow"].value} 次 ${caps["thinking.low"].value}）` : "关"}`;
  return [
    `拒答重试：${refusal}`,
    `自动回退：${caps["rollback.auto"].value ? `开（${caps["rollback.mode"].value === "step" ? "单步" : "整轮"}，每会话 ${caps["rollback.maxPerSession"].value}）` : "关"}`,
    `压缩保护：${guard}`,
    `推理：${thinking}`,
    `交付：提醒 ${caps["reminder.enabled"].value ? "开" : "关"} / 落盘 ${caps["autoFile.enabled"].value ? "开" : "关"}`,
  ];
}

export function readPolicy(home, ctx = null, options = {}) {
  const h = requireHome(home);
  const { caps, raw } = buildCapabilities(h, ctx, options);
  const groups = [
    { id: "execution", title: "执行与上下文" },
    { id: "request", title: "请求与推理" },
    { id: "recovery", title: "失败恢复" },
    { id: "delivery", title: "交付与记录" },
  ];
  for (const cap of Object.values(caps)) {
    cap.disabled = cap.disabled === true || Boolean(disabledReasonFor(cap, caps));
    if (!cap.disabledReason) cap.disabledReason = disabledReasonFor(cap, caps);
  }
  return {
    ok: true,
    version: POLICY_VERSION,
    home: h,
    groups,
    capabilities: caps,
    effective: {
      execution: { permissionPatches: caps.permissionPatches.value, hooksDeny: caps.hooksDeny.value, contextManagement: caps.contextManagement.value, neutralizeHostIdentity: caps.neutralizeHostIdentity.value },
      request: { reminder: raw.reminder, lexicon: raw.lexicon, adaptation: raw.adaptation, outbound: raw.outbound, thinking: raw.thinking, history: raw.history, preheat: raw.preheat },
      recovery: { refusalEngine: caps["refusal.engine"].value, refusalResample: raw.refusal.safe3, autoRollback: raw.rollback, compactionGuard: caps.compactionGuard.value, continue: raw.continue },
      delivery: { autoFile: raw.autoFile },
    },
    summary: buildSummary(caps),
  };
}

function saveContinue(home, patch) {
  const fp = continueSettingsPath(home);
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(fp, "utf8")) || {}; } catch { raw = {}; }
  const next = { ...raw, ...patch };
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(next, null, 2) + "\n", "utf8");
}

export function applyPolicyChange(home, change = {}, options = {}) {
  const h = requireHome(home);
  const id = String(change?.id || "");
  const value = change?.value;
  const { caps } = buildCapabilities(h, null, options);
  const before = readPolicy(h, null, options);
  const changed = [];

  const fail = (error) => ({ ok: false, error: String(error?.message || error), state: readPolicy(h, null, options) });
  const done = (extra = {}) => ({
    ok: true,
    changed: [...new Set(changed)],
    state: readPolicy(h, null, options),
    ...extra,
  });
  const requireCap = (req) => {
    const cap = caps[req];
    if (!cap) throw new Error(`未知依赖 ${req}`);
    if (!cap.value) throw new Error(`需开启“${cap.title}”`);
  };
  const requireEq = (reqId, expected) => {
    const cap = caps[reqId];
    if (!cap || String(cap.value) !== expected) {
      const label = REFUSAL_ENGINE_LABELS[expected] || expected;
      throw new Error(`${cap ? cap.title : reqId}需选择：${label}`);
    }
  };

  try {
    if (id === "permissionPatches" || id === "contextManagement" || id === "neutralizeHostIdentity" || id === "compactionGuard") {
      const nextValue = id === "compactionGuard" ? oneOf(value, COMPACTION_MODES, "压缩保护") : bool(value, id);
      writeTuning({ [id]: nextValue }, h);
      changed.push(id);
      return done({ applyRequired: id === "permissionPatches" || id === "contextManagement" });
    }
    if (id === "hooksDeny") {
      const nextValue = bool(value, id);
      const key = hookKeyOf(loadHookDenySettings(h));
      if (!key) throw new Error("hooks-deny 设置键缺失");
      saveHookDenySettings(h, { [key]: nextValue });
      changed.push(id);
      return done({ applyRequired: true });
    }
    if (id === "outbound.reframe" || id === "outbound.normalize") {
      const cur = loadOutbound(h);
      const key = id === "outbound.reframe" ? "reframe" : "normalize";
      saveOutbound(h, { ...cur, [key]: bool(value, id) });
      changed.push(id);
      return done();
    }
    if (id.startsWith("lexicon.")) {
      const cur = loadLexiconSettings(h);
      const key = id.slice("lexicon.".length);
      if (key === "escapeNotation") cur.escapeNotation = oneOf(value, NOTATION_MODES, "注记方式");
      else {
        if (!(key in cur)) throw new Error(`未知词表设置 ${id}`);
        cur[key] = bool(value, id);
      }
      saveLexiconSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id.startsWith("history.")) {
      const cur = loadHistoryScrubSettings(h);
      if (id === "history.enabled") {
        cur.enabled = bool(value, id);
      } else {
        requireCap("history.enabled");
        const key = id.slice("history.".length);
        if (!(key in cur)) throw new Error(`未知历史清洗设置 ${id}`);
        cur[key] = bool(value, id);
      }
      saveHistoryScrubSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id.startsWith("adaptation.")) {
      const cur = loadAdaptationSettings(h);
      const key = id.slice("adaptation.".length);
      if (!(key in cur)) throw new Error(`未知自适应设置 ${id}`);
      cur[key] = bool(value, id);
      saveAdaptationSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id.startsWith("thinking.")) {
      const cur = loadThinkingEffortSettings(h);
      if (id === "thinking.offDefault") {
        const saved = setOffDefault(bool(value, id), h, { profile: options.profile, config: options.config });
        changed.push(id);
        return done({ thinkingEffort: saved.reasoningEffort, restartRequired: false });
      }
      if (id === "thinking.auto") {
        cur.enabled = bool(value, id);
      } else {
        requireCap("thinking.auto");
        if (id === "thinking.low") cur.low = oneOf(value, THINKING_LOW_LEVELS, "降档目标");
        else if (id === "thinking.firstSendsLow") cur.firstSendsLow = intInRange(value, 0, 5, "首次发送次数");
        else if (id === "thinking.refusalTurnLow") cur.refusalTurnLow = bool(value, id);
        else if (id === "thinking.compactionLow") cur.compactionLow = bool(value, id);
        else if (id === "thinking.postCompactionLow") cur.postCompactionLow = bool(value, id);
        else throw new Error(`未知思考档位设置 ${id}`);
      }
      saveThinkingEffortSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id === "refusal.engine") {
      const engine = oneOf(value, REFUSAL_ENGINES, "拒答重试引擎");
      const safe3 = loadRefusalResampleSettings(h);
      if (engine === "safe3") {
        const nextMax = safe3.resampleMax > 0 ? safe3.resampleMax : 4;
        saveRefusalResampleSettings(h, { ...safe3, enabled: true, resampleMax: nextMax });
        writeTuning({ refusalRetry: false }, h);
        if (nextMax !== safe3.resampleMax) changed.push("refusal.resampleMax");
      } else if (engine === "community") {
        saveRefusalResampleSettings(h, { ...safe3, enabled: false });
        writeTuning({ refusalRetry: true }, h);
      } else {
        saveRefusalResampleSettings(h, { ...safe3, enabled: false });
        writeTuning({ refusalRetry: false }, h);
      }
      changed.push(id);
      return done();
    }
    if (id.startsWith("refusal.")) {
      if (id === "refusal.reasoningStop" || id === "refusal.rescue") {
        requireEq("refusal.engine", "community");
        const tuning = readTuning(h);
        if (id === "refusal.reasoningStop") writeTuning({ reasoningStop: bool(value, id) }, h);
        else writeTuning({ refusalRetryEffort: bool(value, id) ? "off" : "" }, h);
        changed.push(id);
        return done();
      }
      requireEq("refusal.engine", "safe3");
      const cur = loadRefusalResampleSettings(h);
      if (id === "refusal.stagedFrames") cur.stagedFrames = bool(value, id);
      else if (id === "refusal.resampleMax") cur.resampleMax = intInRange(value, 1, 5, "重抽次数");
      else if (id === "refusal.maxTotalMs") cur.maxTotalMs = intInRange(value, 0, 120000, "重抽时间预算");
      else throw new Error(`未知拒答重试设置 ${id}`);
      saveRefusalResampleSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id.startsWith("rollback.")) {
      const cur = loadRollbackSettings(h);
      if (id === "rollback.auto") cur.auto = bool(value, id);
      else {
        if (id === "rollback.maxPerSession") requireCap("rollback.auto");
        if (id === "rollback.mode") cur.mode = oneOf(value, ROLLBACK_MODES, "回退粒度");
        else if (id === "rollback.maxPerSession") cur.maxPerSession = intInRange(value, 0, 10, "每会话回退预算");
        else if (id === "rollback.keepText") cur.keepText = bool(value, id);
        else throw new Error(`未知回退设置 ${id}`);
      }
      saveRollback(h, cur);
      changed.push(id);
      return done();
    }
    if (id.startsWith("continue.")) {
      const key = id.slice("continue.".length);
      if (!["autoContinue", "autoRetry"].includes(key)) throw new Error(`未知中断恢复设置 ${id}`);
      saveContinue(h, { [key]: bool(value, id) });
      changed.push(id);
      return done({ restartRequired: true });
    }
    if (id.startsWith("reminder.")) {
      const cur = loadReminderSettings(h);
      const key = id.slice("reminder.".length);
      if (!(key in cur)) throw new Error(`未知交付提醒设置 ${id}`);
      cur[key] = bool(value, id);
      saveReminderSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id === "autoFile.enabled") {
      const cur = loadAutoFileSettings(h);
      cur.enabled = bool(value, id);
      saveAutoFileSettings(h, cur);
      changed.push(id);
      return done();
    }
    if (id === "preheat.enabled") {
      const cur = loadPreheatSettings(h);
      cur.enabled = bool(value, id);
      savePreheatSettings(h, cur);
      changed.push(id);
      return done();
    }
    throw new Error(`未知策略项 ${id}`);
  } catch (error) {
    return fail(error);
  }
}

export function policyDiff(before, after) {
  const changed = [];
  for (const [id, cap] of Object.entries(after.capabilities || {})) {
    const prev = before.capabilities?.[id];
    if (prev && prev.value !== cap.value) changed.push(id);
  }
  return changed;
}

export { POLICY_VERSION, REFUSAL_ENGINES, COMPACTION_MODES };
