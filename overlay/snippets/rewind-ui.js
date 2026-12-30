/* [dsh-purge-plus] 回退按钮与菜单（输入框右侧）。
 * 来源：dsh-purge-safe v2.0.2 client.js 的 RewindSafe / RewindButton / rewindMenuNode。
 * 改动：类名 dshp-* → dshpp-*；API 改走 /dsh-purge/rewind；复用本包已有的
 *       RewindDraftSync 负责草稿回填，本组件不再重复做 takeArmedFill/scheduleEchoClear。
 */
const REWIND_UI_CSS = `
.dshpp-rewind-wrap{position:relative;display:inline-flex;align-items:center}
.dshpp-rewind{appearance:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);font:12px/1 var(--ds-font-sans,system-ui,sans-serif);cursor:pointer}
.dshpp-rewind:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,currentColor)}
.dshpp-rewind:disabled{opacity:.4;cursor:default}
.dshpp-rewind svg{display:block}
.dshpp-rewind-menu{position:fixed;z-index:2147483000;box-sizing:border-box;min-width:220px;padding:4px;border:0;border-radius:12px;background:var(--dsw-specific-menu,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.16));transform:translateY(-100%)}
body[data-ds-dark-theme] .dshpp-rewind-menu{background:var(--dsw-specific-menu,#32312d);color:var(--dsw-alias-label-primary,#e6e2db);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,#3f3d38);box-shadow:var(--dsw-elevation-prominent,0 10px 28px rgba(0,0,0,.45))}
.dshpp-rewind-item{display:flex;flex-direction:column;gap:2px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer;font:12px/1.3 var(--ds-font-sans,system-ui,sans-serif)}
.dshpp-rewind-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}
.dshpp-rewind-item b{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,inherit)}
.dshpp-rewind-item span{color:var(--dsw-alias-label-tertiary,#9a958c);font-size:11px}
body[data-ds-dark-theme] .dshpp-rewind-item span{color:var(--dsw-alias-label-tertiary,#a8a39a)}
`;
function rewindUiText(t, key, fallback) {
  try {
    if (typeof t === "function") {
      const value = t(key);
      if (value && value !== key) return value;
    }
  } catch { /* ignore */ }
  try {
    if (typeof __dshppTextT === "function") {
      const value = __dshppTextT(fallback);
      if (value && value !== fallback) return value;
    }
  } catch { /* ignore */ }
  return fallback;
}
function rewindUiDraftsReady(drafts) {
  return !!drafts && ["bindRewindHost", "hostSessions", "currentSessionId", "hostSetDraft", "noteRewindAt", "isPluginDraft", "armComposerFill", "openRewoundSession", "scheduleComposerFill"].every((key) => typeof drafts[key] === "function");
}
function rewindUiActive(runtime, ready) {
  if (runtime === undefined) return true;
  try { return !!(ready && typeof runtime.active === "function" && runtime.active()); } catch { return false; }
}
function rewindUiAllowed(runtime, drafts, ready, sessionId) {
  if (!sessionId) return false;
  if (runtime === undefined) return ready;
  try { return !!(ready && typeof runtime.allowed === "function" && rewindUiActive(runtime, ready) && runtime.allowed(sessionId)); } catch { return false; }
}
function rewindUiSession(props, drafts, ready) {
  try {
    const sessions = ready && drafts ? drafts.hostSessions() : null;
    const sessionId = ready ? props.sessionId || drafts && drafts.currentSessionId(sessions) || "" : "";
    return { sessions, sessionId };
  } catch { return { sessions: null, sessionId: "" }; }
}
function rewindUiMenuNode(t, menuPos, menuRef, runRewind) {
  const menu = h("div", {
    className: "dshpp-rewind-menu",
    role: "menu",
    ref: menuRef,
    style: menuPos ? { left: menuPos.left + "px", top: menuPos.top + "px" } : { left: "8px", bottom: "48px", transform: "none" },
  },
    h("button", {
      type: "button", className: "dshpp-rewind-item", role: "menuitem",
      onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); },
      onClick: (e) => { e.preventDefault(); e.stopPropagation(); runRewind("once"); },
    },
      h("b", null, rewindUiText(t, "rewind.once", "回退上一步")),
      h("span", null, rewindUiText(t, "rewind.once.hint", "撤回最后一步并在当前会话重发原始请求（同会话表面回退，不再 fork 新会话）")),
    ),
    h("button", {
      type: "button", className: "dshpp-rewind-item", role: "menuitem",
      onMouseDown: (e) => { e.preventDefault(); e.stopPropagation(); },
      onClick: (e) => { e.preventDefault(); e.stopPropagation(); runRewind("round"); },
    },
      h("b", null, rewindUiText(t, "rewind.round", "回退上一轮")),
      h("span", null, rewindUiText(t, "rewind.round.hint", "撤回上一整轮并在当前会话重发原始请求（同会话表面回退，不再 fork 新会话）")),
    ),
  );
  try {
    const rd = require("react-dom");
    if (rd && typeof rd.createPortal === "function" && typeof document !== "undefined" && document.body) {
      return rd.createPortal(menu, document.body);
    }
  } catch { /* 没有 portal 时菜单仍挂在按钮旁 */ }
  return menu;
}
class RewindUiFallback extends Component {
  constructor(p) {
    super(p);
    this.state = { menu: false, busy: false, notice: "", menuPos: null };
    this.wrap = null;
    this.menuEl = null;
    this.onDoc = (event) => {
      if (this.wrap && this.wrap.contains(event.target)) return;
      if (this.menuEl && this.menuEl.contains(event.target)) return;
      this.setState({ menu: false });
    };
  }
  componentDidMount() {
    document.addEventListener("mousedown", this.onDoc);
    const runtime = this.props.runtime;
    const changed = () => this.setState((state) => ({ runtimeRevision: (state.runtimeRevision || 0) + 1 }));
    if (runtime && typeof runtime.onActiveChange === "function") this.activeUnsubscribe = runtime.onActiveChange(changed);
    if (runtime && typeof runtime.onRevisionChange === "function") this.revisionUnsubscribe = runtime.onRevisionChange(changed);
  }
  componentWillUnmount() { document.removeEventListener("mousedown", this.onDoc); this.activeUnsubscribe?.(); this.revisionUnsubscribe?.(); }
  run(mode) {
    const runtime = this.props.runtime;
    const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
    const ready = runtime === undefined || rewindUiDraftsReady(drafts) && typeof runtime.active === "function" && typeof runtime.allowed === "function" && typeof runtime.onRevisionChange === "function" && typeof runtime.onActiveChange === "function";
    const { sessions, sessionId } = rewindUiSession(this.props, drafts, ready);
    if (!sessionId || this.state.busy || !rewindUiAllowed(runtime, drafts, ready, sessionId)) return;
    this.setState({ busy: true, menu: false, notice: "" });
    apiJson("/dsh-purge/rewind", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, mode }),
    }).then(async (data) => {
      if (!data || !data.ok || !data.sessionId || data.cleared === false) {
        throw new Error((data && data.error) || "没有清掉之前发送的内容");
      }
      if (!rewindUiAllowed(runtime, drafts, ready, data.sessionId)) return;
      if (data.at) drafts.noteRewindAt(data.at);
      const text = drafts.isPluginDraft(data.text) ? "" : (data.text || "");
      drafts.armComposerFill(data.sessionId, text);
      await drafts.openRewoundSession(sessions, data.sessionId);
      if (!rewindUiAllowed(runtime, drafts, ready, data.sessionId)) return;
      drafts.scheduleComposerFill(data.sessionId, text);
    }).catch((e) => {
      this.setState({ notice: "回退失败: " + String((e && e.message) || e) });
    }).finally(() => { this.setState({ busy: false }); });
  }
  openMenu() {
    const rect = this.wrap && this.wrap.getBoundingClientRect ? this.wrap.getBoundingClientRect() : null;
    this.setState({
      menu: !this.state.menu,
      notice: "",
      menuPos: rect ? { left: Math.max(8, rect.right - 228), top: Math.max(8, rect.top - 8) } : null,
    });
  }
  render() {
    const runtime = this.props.runtime;
    const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
    const runtimeReady = runtime === undefined || rewindUiDraftsReady(drafts) && typeof runtime.allowed === "function" && typeof runtime.active === "function" && typeof runtime.onRevisionChange === "function" && typeof runtime.onActiveChange === "function";
    const { sessions, sessionId } = rewindUiSession(this.props, drafts, runtimeReady);
    const t = this.props.t || translate;
    const label = this.state.busy ? "回退中…" : (this.state.notice ? this.state.notice.slice(0, 18) : "回退");
    return h("div", { className: "dshpp-rewind-wrap", ref: (node) => { this.wrap = node; } },
      h("style", null, REWIND_UI_CSS),
      h("button", {
        type: "button", className: "dshpp-rewind",
        disabled: this.state.busy || !runtimeReady || !sessionId || !rewindUiAllowed(runtime, drafts, runtimeReady, sessionId),
        onMouseDown: (e) => e.preventDefault(),
        onClick: (e) => { e.preventDefault(); this.openMenu(); },
      }, label),
      this.state.menu ? rewindUiMenuNode(t, this.state.menuPos, (node) => { this.menuEl = node; }, (mode) => this.run(mode)) : null,
    );
  }
}
function RewindUiButton(props) {
  const runtime = props.runtime;
  const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
  const runtimeReady = runtime === undefined || rewindUiDraftsReady(drafts) && typeof runtime.allowed === "function" && typeof runtime.active === "function" && typeof runtime.onActiveChange === "function" && typeof runtime.onRevisionChange === "function";
  const t = props.t || translate;
  const { sessions, sessionId } = rewindUiSession(props, drafts, runtimeReady);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const [runtimeActive, setRuntimeActive] = useState(rewindUiActive(runtime, runtimeReady));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState(false);
  const [menuPos, setMenuPos] = useState(null);
  useEffect(() => {
    if (!menu) return;
    const onDoc = (event) => {
      if (wrapRef.current && wrapRef.current.contains(event.target)) return;
      if (menuRef.current && menuRef.current.contains(event.target)) return;
      setMenu(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [menu]);
  useEffect(() => {
    if (runtime === undefined || !runtimeReady) return;
    return runtime.onActiveChange(setRuntimeActive);
  }, [runtime, runtimeReady]);
  const [, setRuntimeRevision] = useState(0);
  useEffect(() => {
    if (runtime === undefined || !runtimeReady) return;
    return runtime.onRevisionChange(() => setRuntimeRevision((value) => value + 1));
  }, [runtime, runtimeReady]);
  const runRewind = async (mode) => {
    if (!sessionId || busy || !runtimeReady || runtime !== undefined && (!runtimeActive || !rewindUiAllowed(runtime, drafts, runtimeReady, sessionId))) return;
    setBusy(true);
    setMenu(false);
    setNotice("");
    try {
      const data = await apiJson("/dsh-purge/rewind", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, mode }),
      });
      if (!data || !data.ok || !data.sessionId || data.cleared === false) {
        throw new Error((data && data.error) || "没有清掉之前发送的内容");
      }
      if (!rewindUiAllowed(runtime, drafts, runtimeReady, data.sessionId)) return;
      if (data.at) drafts.noteRewindAt(data.at);
      const text = drafts.isPluginDraft(data.text) ? "" : (data.text || "");
      drafts.armComposerFill(data.sessionId, text);
      await drafts.openRewoundSession(sessions, data.sessionId);
      if (!rewindUiAllowed(runtime, drafts, runtimeReady, data.sessionId)) return;
      drafts.scheduleComposerFill(data.sessionId, text);
    } catch (e) {
      const message = rewindUiText(t, "rewind.fail", "回退失败: {error}").replace("{error}", String((e && e.message) || e));
      setNotice(message);
    } finally {
      setBusy(false);
    }
  };
  const onClick = (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (!sessionId || busy || !rewindUiAllowed(runtime, drafts, runtimeReady, sessionId)) return;
    if (menu) { setMenu(false); return; }
    const rect = wrapRef.current?.getBoundingClientRect?.();
    if (rect) setMenuPos({ left: Math.max(8, rect.right - 228), top: Math.max(8, rect.top - 8) });
    setNotice("");
    setMenu(true);
  };
  const failLabel = notice ? (notice.length > 18 ? notice.slice(0, 18) + "…" : notice) : "";
  const label = busy ? "回退中…" : (failLabel || "回退");
  const title = notice || "回退";
  return h("div", { className: "dshpp-rewind-wrap", ref: wrapRef },
    h("style", null, REWIND_UI_CSS),
    h("button", {
      type: "button",
      className: "dshpp-rewind",
      title,
      "aria-label": "回退",
      "aria-expanded": menu ? "true" : "false",
      disabled: busy || !runtimeReady || !sessionId || runtime !== undefined && (!runtimeActive || !rewindUiAllowed(runtime, drafts, runtimeReady, sessionId)),
      onMouseDown: (e) => e.preventDefault(),
      onClick,
    },
      h("svg", { viewBox: "0 0 16 16", width: "14", height: "14", "aria-hidden": true },
        h("path", { fill: "currentColor", d: "M7.2 3.2 3.4 7l3.8 3.8V8.6c2.8 0 4.7.7 5.9 2.3-.2-2.8-1.9-5.2-5.9-5.6V3.2z" }),
      ),
      label,
    ),
    menu ? rewindUiMenuNode(t, menuPos, menuRef, runRewind) : null,
  );
}
class RewindUiSafe extends Component {
  constructor(p) { super(p); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { try { console.error("[dsh-purge-plus] rewind slot:", error); } catch { /* ignore */ } }
  render() {
    if (this.state.failed) return h(RewindUiFallback, this.props);
    return h(RewindUiButton, this.props);
  }
}
function installRewindUi(ctx, runtime) {
  const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;
  if (!rewindUiDraftsReady(drafts) || runtime !== undefined && (typeof runtime.active !== "function" || typeof runtime.allowed !== "function" || typeof runtime.onActiveChange !== "function" || typeof runtime.onRevisionChange !== "function")) { try { __purgeRecordError("rewind ui runtime", new Error("runtime drafts unavailable")); } catch { /* keep UI isolated */ } return; }
  drafts.bindRewindHost(ctx);
  ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
    name: "conversation.input.right",
    id: "dsh-purge-plus-rewind",
    order: 21,
    inject: (sessionId) => ({ sessionId, t: ctx.locale.bind(NS), runtime }),
  }, RewindUiSafe));
}
