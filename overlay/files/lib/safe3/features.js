/* [dsh-purge-plus] Safe 3.0 feature wiring.
 * 只做接线：把 Safe 3.0.0 的 reminder / 会话自适应 / 出站转写 / 拒答重抽 /
 * 自动落盘模块挂到 Plus 的 ctx 上；设置文件统一落到 $DSH_HOME/dsh-purge-plus/。
 * 所有子项独立 try/catch：一项挂不上不影响其它项，也不影响插件启动。
 */
import { findDshHome } from "../core.js";
import {
  installSessionAdaptation,
  loadAdaptationSettings,
  saveAdaptationSettings,
} from "./session-adaptation.js";
import {
  installEscape,
  createEscapeState,
  loadLexiconSettings,
  saveLexiconSettings,
} from "./escape.js";
import {
  installRefusalResample,
  loadRefusalResampleSettings,
  saveRefusalResampleSettings,
} from "./refusal-resample.js";
import { installAutoFile, loadAutoFileSettings, saveAutoFileSettings } from "./auto-file.js";
import { createOutboundState, loadOutbound, saveOutbound } from "./outbound.js";
import { installNormalize } from "./normalize.js";
import { installReframe } from "./reframe.js";
import {
  loadReminderSettings,
  saveReminderSettings,
  renderReminderText,
} from "./reminder.js";
import * as promptHistory from "./prompt-history.js";
import * as rewind from "./rewind.js";
import {
  installAutoRollback,
  rollbackSnapshot,
  loadRollbackSettings,
  saveRollbackSettings,
  saveRollback,
} from "./rollback.js";
import { createRuntimeDiagnostics, installRuntimeDiagnostics } from "./runtime-diagnostics.js";
import { createAssemblyDiagnostics } from "./assembly-diagnostics.js";
import {
  createThinkingEffortController,
  installThinkingEffort,
  loadThinkingEffortSettings,
  saveThinkingEffortSettings,
} from "./thinking-effort.js";
import {
  installHistoryScrub,
  loadHistoryScrubSettings,
  saveHistoryScrubSettings,
} from "./history-scrub.js";
import { installPreheat, loadPreheatSettings, savePreheatSettings } from "./preheat.js";

export const SAFE3_STATE_KEY = "__dshPurgePlusSafe3";

export function safe3Home() {
  try {
    return findDshHome() || "";
  } catch {
    return "";
  }
}

export function safe3State(ctx) {
  return ctx && typeof ctx === "object" ? ctx[SAFE3_STATE_KEY] || null : null;
}

export function safe3Log(ctx, name, data) {
  try {
    if (ctx?.logger?.info) ctx.logger.info("[dsh-purge-plus] safe3 %s %s", name, JSON.stringify(data || {}));
  } catch { /* 日志失败不挡请求 */ }
}

/**
 * Safe3 同轮拒答重抽是否正在接管 llm/stream。
 * 旧版 Community refusal-retry 在它为 true 时必须让位，避免两个包装器叠加重试。
 */
export function safe3RefusalResampleActive(ctx, home) {
  const controller = safe3State(ctx)?.controllers?.["refusal-resample"];
  if (!controller || controller.supported === false) return false;
  const settings = loadRefusalResampleSettings(home || safe3Home());
  return settings.enabled !== false && settings.resampleMax > 0;
}

export function installSafe3Features(ctx, cfg = {}) {
  if (!ctx || typeof ctx !== "object") return null;
  const existing = safe3State(ctx);
  if (existing) return existing;
  if (cfg.enabled === false) return null;

  const state = {
    installed: [],
    failed: [],
    controllers: {},
    outbound: createOutboundState(),
    runtimeDiagnostics: createRuntimeDiagnostics(),
    assemblyDiagnostics: createAssemblyDiagnostics(),
    thinkingController: null,
  };
  const attempt = (name, fn) => {
    try {
      const controller = fn();
      state.controllers[name] = controller || null;
      state.installed.push(name);
      return controller;
    } catch (error) {
      state.failed.push({ name, error: String(error?.message || error) });
      return null;
    }
  };

  attempt("normalize", () => installNormalize(ctx, {
    ...cfg,
    isEnabled: () => loadOutbound(safe3Home()).normalize === true,
    onHit: (info) => state.outbound.record("normalize", {
      hits: info?.hits || 0,
      targets: info?.targets || 0,
      session: String(info?.session || "").slice(0, 8),
    }),
  }));


  attempt("reframe", () => installReframe(ctx, {
    ...cfg,
    isEnabled: () => loadOutbound(safe3Home()).reframe !== false,
  }, (name, data) => {
    safe3Log(ctx, name, data);
    state.outbound.record("reframe", {
      rule: data?.rule || "",
      before: data?.before || "",
      after: data?.after || "",
    });
  }));

  attempt("escape", () => installEscape(ctx, {
    getSettings: () => loadLexiconSettings(safe3Home()),
    state: createEscapeState(),
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("session-adaptation", () => installSessionAdaptation(ctx, {
    getSettings: () => loadAdaptationSettings(safe3Home()),
    log: (name, data) => safe3Log(ctx, name, data),
  }));


  attempt("refusal-resample", () => installRefusalResample(ctx, {
    getSettings: () => loadRefusalResampleSettings(safe3Home()),
    getAdaptationSettings: () => loadAdaptationSettings(safe3Home()),
    getSessionHeader: (sessionId) => {
      if (!sessionId) return null;
      try { return ctx.get?.("sessions")?.get?.(sessionId)?.header || null; } catch { return null; }
    },
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("auto-file", () => installAutoFile(ctx, {
    getSettings: () => loadAutoFileSettings(safe3Home()),
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("thinking-effort", () => {
    const controller = createThinkingEffortController({
      getSettings: () => loadThinkingEffortSettings(safe3Home()),
      getSession: (sessionId) => {
        if (!sessionId) return null;
        try {
          const live = ctx.get?.("sessions")?.get?.(sessionId);
          if (!live) return null;
          return {
            events: typeof live.snapshotEvents === "function" ? live.snapshotEvents() : [],
            header: live.header || null,
          };
        } catch { return null; }
      },
      log: (name, data) => safe3Log(ctx, name, data),
    });
    state.thinkingController = controller;
    return installThinkingEffort(ctx, { controller, log: (name, data) => safe3Log(ctx, name, data) });
  });

  attempt("history-scrub", () => installHistoryScrub(ctx, {
    getSettings: () => loadHistoryScrubSettings(safe3Home()),
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("preheat", () => installPreheat(ctx, {
    getSettings: () => {
      const saved = loadPreheatSettings(safe3Home());
      return cfg.preheat === true ? { enabled: true } : saved;
    },
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("surface-flush", () => {
    const off = rewind.installSurfaceFlush(ctx, { log: (name, data) => safe3Log(ctx, name, data) });
    return { supported: typeof off === "function", dispose: off };
  });

  attempt("auto-rollback", () => installAutoRollback(ctx, {
    home: safe3Home(),
    log: (name, data) => safe3Log(ctx, name, data),
  }));

  attempt("runtime-diagnostics", () => installRuntimeDiagnostics(ctx, state.runtimeDiagnostics));
  attempt("assembly-diagnostics", () => {
    if (typeof ctx.on !== "function") return { supported: false, dispose() {} };
    let off = null;
    const listener = async (...args) => {
      const [assembly, context] = args;
      const next = args.length >= 3 ? args[args.length - 1] : null;
      let out = assembly;
      if (typeof next === "function") out = await next();
      try {
        const sections = Array.isArray(out?.sections) ? out.sections : [];
        const own = sections.filter((section) => /dsh-purge|dshpg|dsh-purge-plus/.test(String(section?.name || "")));
        const injectionText = own.map((section) => String(section?.text || "")).join("\n");
        const sessionId = context?.session?.id || context?.agent?.session?.id || "";
        state.assemblyDiagnostics.observe(out, { enabled: own.length > 0, injectionText, sessionId });
      } catch { /* 只读观测失败不挡装配 */ }
      return out;
    };
    try { off = ctx.on("system-prompt/assemble", listener, { global: true }); }
    catch { try { off = ctx.on("system-prompt/assemble", listener); } catch { off = null; } }
    return { supported: off !== null && off !== undefined, dispose() { try { if (typeof off === "function") off(); } catch { /* ignore */ } } };
  });

  ctx[SAFE3_STATE_KEY] = state;
  try {
    ctx.effect?.(() => () => {
      for (const controller of Object.values(state.controllers)) {
        try { controller?.dispose?.(); } catch { /* ignore */ }
      }
      if (ctx[SAFE3_STATE_KEY] === state) ctx[SAFE3_STATE_KEY] = null;
    });
  } catch { /* 无 effect 时靠 scope 回收 */ }
  try {
    ctx.logger?.info?.(
      "[dsh-purge-plus] safe3 能力接线：已装 %s%s",
      state.installed.length ? state.installed.join(",") : "(无)",
      state.failed.length ? `；失败 ${state.failed.map((f) => f.name).join(",")}` : "",
    );
  } catch { /* 没有 logger 就算了 */ }
  return state;
}

export function safe3Snapshot(ctx, home) {
  const dir = home || safe3Home();
  const state = safe3State(ctx);
  const c = state?.controllers || {};
  const reminder = loadReminderSettings(dir);
  return {
    ok: true,
    reminder: {
      settings: reminder,
      chars: renderReminderText(reminder).length,
      text: renderReminderText(reminder),
    },
    lexicon: {
      settings: loadLexiconSettings(dir),
      ...(c.escape?.snapshot?.() || {}),
    },
    adaptation: {
      settings: loadAdaptationSettings(dir),
      ...(c["session-adaptation"]?.snapshot?.() || {}),
    },
    refusal_resample: {
      settings: loadRefusalResampleSettings(dir),
      ...(c["refusal-resample"]?.snapshot?.() || {}),
    },
    auto_file: {
      settings: loadAutoFileSettings(dir),
      ...(c["auto-file"]?.snapshot?.() || {}),
    },
    outbound: {
      settings: loadOutbound(dir),
      ...(state?.outbound?.snapshot?.() || {}),
    },
    prompt_history: promptHistory.listSnapshots(dir),
    rollback: rollbackSnapshot(dir),
    runtime_diagnostics: {
      supported: c["runtime-diagnostics"]?.supported === true,
      toolResultsSupported: c["runtime-diagnostics"]?.toolResultsSupported === true,
      ...state?.runtimeDiagnostics?.snapshot?.() || {},
    },
    assembly_diagnostics: state?.assemblyDiagnostics?.snapshot?.() || { status: "not-observed" },
    thinking_effort: {
      settings: loadThinkingEffortSettings(dir),
      ...(state?.thinkingController?.snapshot?.() || {}),
    },
    history_scrub: {
      settings: loadHistoryScrubSettings(dir),
      ...(c["history-scrub"]?.snapshot?.() || {}),
    },
    preheat: {
      settings: loadPreheatSettings(dir),
      ...(c.preheat?.snapshot?.() || {}),
    },
    installed: state?.installed || [],
    failed: state?.failed || [],
  };
}

export {
  loadAdaptationSettings,
  saveAdaptationSettings,
  loadLexiconSettings,
  saveLexiconSettings,
  loadRefusalResampleSettings,
  saveRefusalResampleSettings,
  loadAutoFileSettings,
  saveAutoFileSettings,
  loadOutbound,
  saveOutbound,
  loadReminderSettings,
  saveReminderSettings,
  loadRollbackSettings,
  saveRollbackSettings,
  saveRollback,
  loadThinkingEffortSettings,
  saveThinkingEffortSettings,
  loadHistoryScrubSettings,
  saveHistoryScrubSettings,
  loadPreheatSettings,
  savePreheatSettings,
  promptHistory,
};
