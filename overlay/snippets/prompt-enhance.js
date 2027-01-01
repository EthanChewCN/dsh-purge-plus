/* [dsh-purge-plus] 提示词增强按钮（草稿 → 六维提示词）。
 *
 * 来源：dsh-purge-safe（Apache License 2.0, Copyright 2026 CallMeGuLab）
 *       main 分支 client.js 的 PromptEnhanceButton / PromptEnhanceSafe。
 * 改动：类名 dshp-* → dshpp-*；文案改中文直出（本包不用 safe 的 i18n 命名空间）；
 *       探测与调用走本包自己的 apiUrl/apiJson 体系；插槽 id 换成本包前缀。
 *
 * 四条设计约束（与 safe 一致，逐条都有理由）：
 *   1. **降级而不是消失**：宿主没有 llm 服务时后端回 503，按钮仍可用，
 *      改写退化为本地模板。用户点了没反应比改得粗糙更糟。
 *   2. **一次探测，永久缓存**：404 说明插件不在（被停用/卸载），
 *      之后不再反复打网络，直接本地模式。
 *   3. **撤销只在没被改动时有效**：用户一旦编辑草稿，撤销态立即失效 ——
 *      否则点撤销会把用户自己写的东西一起吞掉。
 *   4. **绝不把标签词当正文**：模型只回 "ENHANCED" / "UNCHANGED" 时按「无需改写」处理。
 */

const PE_PATH = "/dsh-purge-plus/prompt-enhance";
const PE_TIMEOUT_MS = 90000;
const PE_PROBE_TIMEOUT_MS = 5000;

const PE_CSS = `
.dshpp-pe-wrap { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.dshpp-pe {
  appearance: none; position: relative; display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; padding: 0; border: 1px solid var(--dsw-alias-border-l1, #d6d3cc);
  border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary, #6b6b6b);
  cursor: pointer; flex: 0 0 auto; transition: border-color .15s ease, color .15s ease, background .15s ease;
}
.dshpp-pe:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary, #4775ed);
  color: var(--dsw-alias-brand-primary, #4775ed);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, #4775ed) 10%, transparent);
}
.dshpp-pe:disabled { opacity: .45; cursor: default; }
.dshpp-pe[data-state="busy"] { color: var(--dsw-alias-brand-primary, #4775ed); border-color: currentColor; }
.dshpp-pe[data-state="undo"] { color: var(--dsw-alias-brand-primary, #4775ed); border-color: currentColor; }
.dshpp-pe[data-state="error"] { color: #c0392b; border-color: currentColor; }
.dshpp-pe-dot {
  position: absolute; top: 4px; right: 4px; width: 5px; height: 5px; border-radius: 50%;
  background: var(--dsw-alias-brand-primary, #4775ed);
}
.dshpp-pe-note {
  font-size: 11.5px; line-height: 1.4; max-width: 180px; color: var(--dsw-alias-label-secondary, #6b6b6b);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dshpp-pe-note[data-tone="error"] { color: #c0392b; }
.dshpp-pe-i { display: block; width: 22px; height: 22px; }
.dshpp-pe-i .b1, .dshpp-pe-i .b2, .dshpp-pe-i .b3 { opacity: .45; }
.dshpp-pe[data-state="busy"] .dshpp-pe-i .b1 { animation: dshpp-pe-pop 1.1s ease-in-out infinite; }
.dshpp-pe[data-state="busy"] .dshpp-pe-i .b2 { animation: dshpp-pe-pop 1.1s ease-in-out .18s infinite; }
.dshpp-pe[data-state="busy"] .dshpp-pe-i .b3 { animation: dshpp-pe-pop 1.1s ease-in-out .36s infinite; }
@keyframes dshpp-pe-pop { 0%, 62%, 100% { opacity: .45; } 26% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .dshpp-pe-i .b1, .dshpp-pe-i .b2, .dshpp-pe-i .b3 { animation: none !important; opacity: 1; }
}
`;

const PE_ICON_IDLE =
  '<svg class="dshpp-pe-i" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M8 1.8 9.5 6 13.7 7.5 9.5 9 8 13.2 6.5 9 2.3 7.5 6.5 6z"/>' +
  '<path d="M12.6 11.4 13.2 13l1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" opacity=".6"/>' +
  "</svg>";

const PE_ICON_THINK =
  '<svg class="dshpp-pe-i" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">' +
  '<circle class="b1" cx="4" cy="8" r="1.5"/><circle class="b2" cx="8" cy="8" r="1.5"/><circle class="b3" cx="12" cy="8" r="1.5"/>' +
  "</svg>";

const PE_ICON_UNDO =
  '<svg class="dshpp-pe-i" viewBox="0 0 14 14" aria-hidden="true" fill="currentColor">' +
  '<path d="M7 3.2a5.2 5.2 0 1 1-4.9 6.9h1.7A3.6 3.6 0 1 0 7 4.8v2.2L3.6 3.7 7 .9v2.3z"/>' +
  "</svg>";

const PE_ICON_ERROR =
  '<svg class="dshpp-pe-i" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">' +
  '<circle cx="8" cy="8" r="6.4" opacity=".18"/>' +
  '<rect x="7.2" y="4.2" width="1.6" height="4.6" rx=".8"/>' +
  '<circle cx="8" cy="11.2" r=".95"/>' +
  "</svg>";

/* 路由探测：一次 404 → 永久降级本地假改写，不再反复探测。 */
let peRemoteMode = null;
let peProbePromise = null;

function peDraft(sessionId, inputActions, runtime) {
  const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
  try { return drafts && typeof drafts.liveDraft === "function" ? String(drafts.liveDraft(sessionId, inputActions) || "") : ""; } catch { return ""; }
}

/** 本地假改写：宿主没有 llm 服务（或旧版插件）时的降级实现。 */
function peFakeEnhance(draft) {
  const text = String(draft || "").trim();
  if (!text) return "";
  if (/[?？]\s*$/.test(text)) return text;
  return [
    "目标：" + text,
    "",
    "要求：",
    "1. 先确认目标范围与成功标准，再动手。",
    "2. 保留上面原文里的命令、路径、URL、版本号，逐字不改。",
    "3. 输出可直接执行的步骤，每步说明验证方式。",
  ].join("\n");
}

function peIsAbort(err) {
  const msg = String((err && err.message) || err || "");
  return Boolean(err && err.name === "AbortError") || /aborted|abort/i.test(msg);
}

async function peProbeRemote(signal) {
  if (peRemoteMode !== null) return peRemoteMode;
  if (peProbePromise) return peProbePromise;
  peProbePromise = (async () => {
   try {
    let probeSignal = null;
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) probeSignal = AbortSignal.timeout(PE_PROBE_TIMEOUT_MS);
    if (signal && probeSignal && AbortSignal.any) probeSignal = AbortSignal.any([signal, probeSignal]);
    else if (signal) probeSignal = signal;
    const r = await fetch(apiUrl(PE_PATH), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ draft: " " }),
      signal: probeSignal || undefined,
    });
    // 路由在：空草稿也是 400（JSON 错误码），不是 404。
    peRemoteMode = r.status !== 404;
  } catch {
    /* 探测抛异常 = 离线 / 超时 / 宿主还没起来，**不等于路由不存在**。
       以前这里写 `peRemoteMode = false` 并缓存，一次网络抖动就让整个页面
       生命周期退回模板输出，且没有任何提示。现在不缓存、按「可能存在」返回，
       真调用时若仍失败，由 peRemoteEnhance 的错误路径逐次降级。 */
    return true;
   }
   return peRemoteMode;
  })().finally(() => { peProbePromise = null; });
  return peProbePromise;
}

/** 当前 UI 模式，随请求上报。后端只拿它做「提升到红队」，不能降级。 */
function peModeHint(drafts = legacyDrafts) {
  try {
    return isRedteamModeActive(drafts) ? "redteam" : "official";
  } catch {
    return "";
  }
}

async function peRemoteEnhance(sessionId, draft, signal, drafts = legacyDrafts) {
  const timeout = typeof AbortSignal !== "undefined" && AbortSignal.timeout
    ? AbortSignal.timeout(PE_TIMEOUT_MS)
    : null;
  let combined = signal || timeout;
  if (signal && timeout && AbortSignal.any) combined = AbortSignal.any([signal, timeout]);
  const r = await fetch(apiUrl(PE_PATH), {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId, draft, modeHint: peModeHint(drafts) }),
    signal: combined || undefined,
  });
  if (r.status === 404) {
    peRemoteMode = false;
    throw new Error("LOCAL_FALLBACK");
  }
  let data = null;
  try {
    data = await r.json();
  } catch {
    data = null;
  }
  if (!r.ok || !data || data.ok !== true) {
    throw new Error((data && (data.message || data.error)) || r.status + " " + r.statusText);
  }
  return data;
}

function PromptEnhanceButton(props) {
  const runtime = props.runtime;
  const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
  const runtimeReady = runtime === undefined || !!(drafts && typeof drafts.hostSessions === "function" && typeof drafts.currentSessionId === "function" && typeof drafts.liveDraft === "function" && typeof drafts.hostSetDraft === "function" && typeof runtime.allowed === "function" && typeof runtime.active === "function" && typeof runtime.onActiveChange === "function" && typeof runtime.onRevisionChange === "function");
  let currentSession = "";
  try { currentSession = runtimeReady && drafts ? drafts.currentSessionId(drafts.hostSessions()) || "" : ""; } catch { currentSession = ""; }
  const sessionId = props.sessionId || currentSession;
  const inputActions = props.inputActions;
  const [state, setState] = React.useState("idle"); // idle | busy | undo | error
  const [restore, setRestore] = React.useState(null); // { origin, produced, mode }
  const [note, setNote] = React.useState("");
  const [runtimeActive, setRuntimeActive] = React.useState(() => { try { return runtime === undefined || runtimeReady && runtime.active(); } catch { return false; } });
  const aliveRef = React.useRef(true);
  const abortRef = React.useRef(null);
  const inFlightRef = React.useRef(false);
  const busyAtRef = React.useRef(0);
  const busy = state === "busy";

  React.useEffect(() => () => {
    aliveRef.current = false;
    if (abortRef.current) {
      try { abortRef.current.abort(); } catch { /* ignore */ }
    }
  }, []);
  React.useEffect(() => {
    if (runtime === undefined || !runtimeReady) return;
    return runtime.onActiveChange(setRuntimeActive);
  }, [runtime, runtimeReady]);
  const [runtimeRevision, setRuntimeRevision] = React.useState(0);
  React.useEffect(() => {
    if (runtime === undefined || !runtimeReady) return;
    return runtime.onRevisionChange(() => setRuntimeRevision((value) => value + 1));
  }, [runtime, runtimeReady]);
  React.useEffect(() => {
    if (runtime !== undefined && !runtimeActive && abortRef.current) {
      try { abortRef.current.abort(); } catch { /* ignore */ }
    }
  }, [runtime, runtimeActive]);

  // 草稿一变（用户编辑），撤销态立即失效。
  React.useEffect(() => {
    if (state !== "undo" || !restore || runtime !== undefined && !runtimeActive) return;
    const timer = window.setInterval(() => {
      const now = peDraft(sessionId, inputActions, runtime);
      if (now !== restore.produced) {
        setState("idle");
        setRestore(null);
        setNote("");
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [state, restore, sessionId, inputActions, runtime, runtimeActive, runtimeRevision]);

  const draft = peDraft(sessionId, inputActions, runtime);
  const allowed = () => { try { return runtime === undefined || runtimeReady && runtime.active() && runtime.allowed(sessionId); } catch { return false; } };
  const hasDraft = Boolean(String(draft || "").trim());
  const visible = hasDraft || busy || state === "undo" || state === "error";

  React.useEffect(() => {
    if (!visible && state !== "idle") {
      setState("idle");
      setNote("");
    }
  }, [visible, state, runtimeRevision]);

  const apply = (text) => {
    if (!allowed()) return false;
    try { if (!drafts.hostSetDraft(sessionId, text)) return false; } catch { return false; }
    fillComposer(inputActions, text);
    return true;
  };

  const run = async () => {
    if (!sessionId || !allowed()) return;
    const origin = peDraft(sessionId, inputActions, runtime);
    if (!String(origin || "").trim()) return;
    if (inFlightRef.current) return;
    if (busy) {
      if (abortRef.current) {
        try { abortRef.current.abort(); } catch { /* ignore */ }
      }
      return;
    }
    inFlightRef.current = true;
    busyAtRef.current = Date.now();
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    abortRef.current = ctrl;
    setState("busy");
    setNote("");
    try {
      const remote = await peProbeRemote(ctrl ? ctrl.signal : null);
      if (!aliveRef.current || !allowed()) return;
      let produced = "";
      let enhancedMode = "";
      if (remote) {
        const data = await peRemoteEnhance(sessionId, origin, ctrl ? ctrl.signal : null, drafts);
        if (!aliveRef.current || !allowed()) return;
        if (data.kind === "unchanged") {
          setState("idle");
          setNote("无需改写");
          return;
        }
        produced = String(data.text || "");
        enhancedMode = data.mode || "";
        if (Array.isArray(data.warnings) && data.warnings.length > 0) setNote("已增强（有校验提醒）");
        else setNote("");
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        if (!aliveRef.current || !allowed()) return;
        produced = peFakeEnhance(origin);
        setNote("");
      }
      // 兜底：模型只回了个标签词，绝不当正文写进草稿。
      if (!produced || produced === origin || /^(ENHANCED|UNCHANGED)\s*$/i.test(String(produced).trim())) {
        setState("idle");
        setNote("无需改写");
        return;
      }
      if (!apply(produced)) return;
      setRestore({ origin, produced, mode: enhancedMode });
      setState("undo");
    } catch (err) {
      if (!aliveRef.current) return;
      const msg = String((err && err.message) || err);
      if (msg === "LOCAL_FALLBACK") {
        const produced = peFakeEnhance(origin);
        if (!produced || produced === origin) {
          setState("idle");
          setNote("无需改写");
          return;
        }
        if (!apply(produced)) return;
        setRestore({ origin, produced, mode: "" });
        setState("undo");
        return;
      }
      if (peIsAbort(err)) {
        setState("idle");
        setNote("");
        return;
      }
      setState("error");
      setNote(msg.slice(0, 40));
    } finally {
      inFlightRef.current = false;
      abortRef.current = null;
    }
  };

  const undo = () => {
    if (!restore || !apply(restore.origin)) return;
    setState("idle");
    setRestore(null);
    setNote("");
  };

  const onClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy) {
      /* 真实双击会先触发重渲染后的 busy handler；至少可见 300ms 后才允许点击取消。 */
      if (Date.now() - busyAtRef.current > 300 && abortRef.current) {
        try { abortRef.current.abort(); } catch { /* ignore */ }
      }
      return;
    }
    if (state === "undo") undo();
    else run();
  };

  const suffix = restore && restore.mode === "redteam" ? "（红队）" : restore && restore.mode === "official" ? "（官方）" : "";
  const titleMap = {
    idle: "增强提示词",
    busy: "正在增强…（再点取消）",
    undo: "撤销增强" + suffix,
    error: note || "增强失败，点此重试",
  };
  const icon = state === "undo"
    ? h("span", { className: "dshpp-pe-i", dangerouslySetInnerHTML: { __html: PE_ICON_UNDO } })
    : state === "error"
      ? h("span", { className: "dshpp-pe-i", dangerouslySetInnerHTML: { __html: PE_ICON_ERROR } })
      : h("span", { className: "dshpp-pe-i", dangerouslySetInnerHTML: { __html: busy ? PE_ICON_THINK : PE_ICON_IDLE } });

  if (!visible) return null;

  return h(
    "div",
    { className: "dshpp-pe-wrap" },
    h("style", null, PE_CSS),
    h(
      "button",
      {
        type: "button",
        className: "dshpp-pe",
        "data-state": state,
        title: titleMap[state],
        "aria-label": titleMap[state],
        disabled: !sessionId || !runtimeReady || runtime !== undefined && (!runtimeActive || !allowed()) || (state === "idle" && !hasDraft),
        onMouseDown: (e) => e.preventDefault(),
        onClick,
      },
      icon,
      state === "idle" && hasDraft ? h("span", { className: "dshpp-pe-dot" }) : null,
    ),
    note ? h("span", { className: "dshpp-pe-note", "data-tone": state === "error" ? "error" : "info" }, note) : null,
  );
}

/* 坏了就整块不渲染 —— 这不是必需品，别在工具栏留死按钮。 */
class PromptEnhanceSafe extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    try {
      console.error("[dsh-purge-plus] prompt-enhance slot:", error);
    } catch { /* ignore */ }
  }
  render() {
    if (this.state.failed) return null;
    return h(PromptEnhanceButton, this.props);
  }
}

function installPromptEnhance(ctx, runtime) {
  const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
  if (!drafts || runtime !== undefined && (typeof drafts.bindRewindHost !== "function" || typeof runtime.active !== "function" || typeof runtime.allowed !== "function" || typeof runtime.onActiveChange !== "function" || typeof runtime.onRevisionChange !== "function")) { try { __purgeRecordError("prompt enhance runtime", new Error("runtime drafts unavailable")); } catch { /* keep UI isolated */ } return; }
  if (runtime !== undefined) drafts.bindRewindHost(ctx);
  // order 30：排在「回退草稿同步」（20）之后，不与它抢同一个位置。
  ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
    name: "conversation.input.right",
    id: "dsh-purge-plus-prompt-enhance",
    order: 30,
    inject: (sessionId) => ({ sessionId, runtime }),
  }, PromptEnhanceSafe));
}
