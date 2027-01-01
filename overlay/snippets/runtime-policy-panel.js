/* [dsh-purge-plus] 0.3.0 unified runtime policy panel.
 * Reads/writes /dsh-purge-plus/policy only; legacy settings routes remain as
 * compatibility adapters. Capability metadata comes from runtime-policy.js.
 */
const RUNTIME_POLICY_CSS = `
.dshpp-page .dshpp-policy-root { margin-top: 12px; }
.dshpp-page .dshpp-policy-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 8px;
  margin: 4px 0 12px;
}
.dshpp-page .dshpp-policy-pill.dshpp-pill {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 8px 11px;
  border-radius: 10px;
  background: var(--dshpp-bg-2);
  border-color: var(--dshpp-line);
  color: var(--dshpp-fg);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.45;
  white-space: normal;
  text-align: left;
}
.dshpp-page .dshpp-policy-pill.dshpp-pill::before {
  content: "";
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  margin-top: 4px;
  border-radius: 50%;
  background: #2563eb;
  box-shadow: 0 0 0 2px color-mix(in srgb, #2563eb 28%, transparent);
}
.dshpp-page .dshpp-policy-group {
  margin-top: 10px;
  padding: 14px 16px 16px;
  border: 1px solid var(--dshpp-line);
  border-radius: 14px;
  background: var(--dshpp-bg-2);
}
.dshpp-page .dshpp-policy-group > .dshpp-sub { margin: 0 0 10px; }
.dshpp-page .dshpp-policy-group > .dshpp-sub h4 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.dshpp-page .dshpp-policy-caps {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 8px;
  align-items: start;
}
.dshpp-page .dshpp-policy-cap.dshpp-cr-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--dshpp-line);
  border-radius: 10px;
  background: var(--dshpp-bg);
  font-size: 13px;
}
.dshpp-page .dshpp-policy-cap.is-disabled {
  background: color-mix(in srgb, var(--dshpp-bg) 72%, transparent);
}
.dshpp-page .dshpp-policy-cap.is-disabled .dshpp-policy-cap-title { color: var(--dshpp-mute); }
.dshpp-page .dshpp-policy-cap-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.dshpp-page .dshpp-policy-cap-title {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.dshpp-page .dshpp-policy-cap-effect {
  flex: none;
  color: var(--dshpp-mute);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}
.dshpp-page .dshpp-policy-cap-body {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.dshpp-page .dshpp-policy-cap-body > label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dshpp-page .dshpp-policy-cap-reason {
  flex-basis: 100%;
  color: var(--dshpp-warn);
  font-size: 11.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.dshpp-page .dshpp-policy-cap input[type="number"] {
  width: 76px;
  min-height: 30px;
  padding: 3px 8px;
}
.dshpp-page .dshpp-policy-cap select {
  min-height: 30px;
  padding: 3px 8px;
}
.dshpp-page .dshpp-policy-cap .dshpp-btn-tiny { min-height: 30px; }
.dshpp-page .dshpp-policy-advanced {
  margin-top: 10px;
  border-top: 1px dashed var(--dshpp-line);
  padding-top: 0;
}
.dshpp-page .dshpp-policy-advanced > summary {
  display: inline-flex;
  margin-top: 10px;
  padding: 5px 10px;
  border: 1px solid var(--dshpp-line);
  border-radius: 8px;
  color: var(--dshpp-mute);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}
.dshpp-page .dshpp-policy-advanced > summary:hover {
  background: var(--dshpp-fill);
  color: var(--dshpp-ink);
}
.dshpp-page .dshpp-policy-advanced[open] > summary {
  margin-bottom: 8px;
  color: var(--dshpp-ink);
  border-color: color-mix(in srgb, var(--dshpp-accent) 45%, var(--dshpp-line));
}
@media (max-width: 640px) {
  .dshpp-page .dshpp-policy-group { padding: 12px; }
  .dshpp-page .dshpp-policy-caps { grid-template-columns: 1fr; }
  .dshpp-page .dshpp-policy-summary { grid-template-columns: 1fr; }
}
`;

const RUNTIME_POLICY_LISTENERS = new Set();
function publishRuntimePolicyState(state) {
  if (!state) return;
  for (const listener of RUNTIME_POLICY_LISTENERS) {
    try { listener(state); } catch { /* 单个实例异常不影响其它入口 */ }
  }
}

function RuntimePolicySection({ onSaved } = {}) {
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState({ kind: "idle", text: "" });
  const [busy, setBusy] = useState("");
  const [showAdvanced, setShowAdvanced] = useState({});
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [guard, setGuard] = useState(null);
  const [guardErr, setGuardErr] = useState("");
  const [guardBusy, setGuardBusy] = useState(false);

  const loadGuard = () => {
    setGuardBusy(true);
    apiJson("/dsh-purge/compaction-guard").then((d) => {
      if (!d || d.ok === false) throw new Error((d && d.error) || "读取压缩诊断失败");
      setGuard(d);
      setGuardErr("");
    }).catch((e) => setGuardErr(String((e && e.message) || e)))
      .finally(() => setGuardBusy(false));
  };
  const resetGuard = (key) => {
    setGuardBusy(true);
    apiJson("/dsh-purge/compaction-guard", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "reset", key }),
    }).then((d) => {
      if (!d || d.ok === false) throw new Error((d && d.error) || "清除压缩诊断失败");
      setGuardErr("");
      loadGuard();
    }).catch((e) => { setGuardErr(String((e && e.message) || e)); setGuardBusy(false); });
  };

  const load = () => {
    setLoading(true);
    apiJson("/dsh-purge-plus/policy").then((d) => {
      if (!d || !d.ok) throw new Error((d && d.error) || "读取运行策略失败");
      setData(d);
      setNotice({ kind: "idle", text: "" });
      loadGuard();
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const listener = (state) => { if (state) setData(state); };
    RUNTIME_POLICY_LISTENERS.add(listener);
    return () => { RUNTIME_POLICY_LISTENERS.delete(listener); };
  }, []);

  const clearDraft = (id) => setDrafts((cur) => {
    if (!Object.prototype.hasOwnProperty.call(cur, id)) return cur;
    const next = { ...cur };
    delete next[id];
    return next;
  });

  const save = (id, value) => {
    if (busy) return;
    setBusy(id);
    apiJson("/dsh-purge-plus/policy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, value }),
    }).then((d) => {
      if (!d || !d.ok) throw new Error((d && d.error) || "保存失败");
      setData(d.state);
      publishRuntimePolicyState(d.state);
      clearDraft(id);
      const extra = (d.changed || []).filter((x) => x !== id);
      const extraLabels = extra.map((x) => (d.state && d.state.capabilities && d.state.capabilities[x] && d.state.capabilities[x].title) || x);
      const effect = d.applyRequired ? "需点「应用」并重启后生效" : d.restartRequired ? "重启后生效" : "已保存（立即生效）";
      setNotice({ kind: "ok", text: extraLabels.length ? `已保存；已自动调整：${extraLabels.join("、")}（${effect}）` : effect });
      if (typeof onSaved === "function") onSaved();
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }))
      .finally(() => setBusy(""));
  };

  if (!data) {
    return h("section", { className: "dshpp-cr dshpp-policy-root" },
      h("style", null, RUNTIME_POLICY_CSS),
      h("div", { className: "dshpp-sub" }, h("h4", null, "运行策略"), noticeNode(notice)),
      loading
        ? h("div", { className: "dshpp-empty" }, "加载中…")
        : h("button", { type: "button", className: "dshpp-btn", onClick: load }, "重试"));
  }
  const effectLabel = (e) => e === "apply-restart" ? "需应用并重启" : e === "restart" ? "重启后生效" : e === "new-session" ? "新会话生效" : e === "next-turn" ? "下一轮生效" : "生效时机未知";
  const optionLabel = (id, v) => {
    if (id === "refusal.engine") return v === "safe3" ? "Safe 版同轮重抽" : v === "community" ? "Community 版单次重试" : "关闭";
    if (id === "compactionGuard") return v === "off" ? "关闭" : v === "observe" ? "仅记录" : "自动兜底";
    return v;
  };
  const capById = data.capabilities || {};
  const draftValue = (cap) => Object.prototype.hasOwnProperty.call(drafts, cap.id)
    ? drafts[cap.id]
    : cap.control === "json" ? JSON.stringify(cap.value ?? {}, null, 2) : String(cap.value ?? "");
  const setDraft = (id, value) => setDrafts((cur) => ({ ...cur, [id]: value }));
  const commitDraft = (cap, raw) => {
    const text = String(raw ?? "").trim();
    if (cap.control === "number") {
      if (!text) { clearDraft(cap.id); return; }
      const n = Number(text);
      if (!Number.isFinite(n) || !Number.isInteger(n)) {
        setNotice({ kind: "error", text: "请输入整数" });
        return;
      }
      save(cap.id, n);
      return;
    }
    if (cap.control === "text") {
      if (!text) { clearDraft(cap.id); return; }
      save(cap.id, text);
      return;
    }
    if (cap.control === "json") {
      if (!text) { clearDraft(cap.id); return; }
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("必须是 JSON 对象");
        save(cap.id, parsed);
      } catch (e) {
        setNotice({ kind: "error", text: "自定义词表 JSON 无效：" + String((e && e.message) || e) });
      }
    }
  };
  const renderControl = (cap) => {
    const disabled = !!busy || cap.disabled === true;
    if (cap.exclusiveGroup && Array.isArray(cap.options)) {
      return h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
        cap.options.map((opt) => h("button", {
          key: opt,
          type: "button",
          className: "dshpp-btn dshpp-btn-tiny" + (cap.value === opt ? " dshpp-btn-primary" : ""),
          disabled,
          "aria-pressed": cap.value === opt,
          onClick: () => save(cap.id, opt),
        }, optionLabel(cap.id, opt))));
    }
    if (cap.control === "switch") {
      return h("label", { style: { display: "inline-flex", alignItems: "center", gap: 6 } },
        h("input", { type: "checkbox", checked: !!cap.value, disabled, onChange: (e) => save(cap.id, e.target.checked) }),
        cap.value ? "开" : "关");
    }
    if (cap.control === "select") {
      return h("select", { value: cap.value, disabled, onChange: (e) => save(cap.id, e.target.value) },
        (cap.options || []).map((opt) => h("option", { key: opt, value: opt }, optionLabel(cap.id, opt))));
    }
    if (cap.control === "number") {
      return h("input", {
        type: "number", value: draftValue(cap), min: cap.min, max: cap.max, disabled,
        style: { width: 76 },
        onChange: (e) => setDraft(cap.id, e.target.value),
        onBlur: (e) => commitDraft(cap, e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } },
      });
    }
    if (cap.control === "text") {
      return h("input", {
        type: "text", value: draftValue(cap), disabled,
        style: { width: 180 },
        onChange: (e) => setDraft(cap.id, e.target.value),
        onBlur: (e) => commitDraft(cap, e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } },
      });
    }
    if (cap.control === "json") {
      return h("textarea", {
        rows: 3, value: draftValue(cap), disabled,
        style: { width: "100%", minHeight: 72, fontFamily: "monospace" },
        onChange: (e) => setDraft(cap.id, e.target.value),
        onBlur: (e) => commitDraft(cap, e.target.value),
        onKeyDown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commitDraft(cap, e.target.value); } },
      });
    }
    if (cap.control === "action") {
      return h("button", {
        type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled,
        onClick: () => save(cap.id, true),
      }, cap.actionLabel || "执行");
    }
    return h("span", null, String(cap.value));
  };
  const renderCap = (cap) => h("div", {
    key: cap.id,
    className: "dshpp-cr-row dshpp-policy-cap" + (cap.disabled ? " is-disabled" : ""),
    title: cap.description || "",
  },
    h("div", { className: "dshpp-policy-cap-head" },
      h("strong", { className: "dshpp-policy-cap-title" }, cap.title),
      h("span", { className: "dshpp-policy-cap-effect" }, effectLabel(cap.effect))),
    h("div", { className: "dshpp-policy-cap-body" },
      renderControl(cap),
      cap.disabledReason ? h("span", { className: "dshpp-policy-cap-reason" }, cap.disabledReason) : null));

  const renderGroup = (group) => {
    const caps = Object.values(capById).filter((c) => c.group === group.id);
    const basic = caps.filter((c) => !c.advanced);
    const advanced = caps.filter((c) => c.advanced);
    return h("section", {
      key: group.id,
      className: "dshpp-cr dshpp-policy-group",
    },
      h("div", { className: "dshpp-sub" }, h("h4", null, group.title)),
      h("div", { className: "dshpp-policy-caps" }, basic.map(renderCap)),
      advanced.length ? h("details", {
        className: "dshpp-fold-inline dshpp-policy-advanced",
        open: !!showAdvanced[group.id],
        onToggle: (e) => {
          const open = e.currentTarget.open;
          setShowAdvanced((cur) => ({ ...cur, [group.id]: open }));
        },
      },
        h("summary", null, `高级选项（${advanced.length}）`),
        h("div", { className: "dshpp-policy-caps" }, advanced.map(renderCap))) : null);
  };
  const renderGuardDiagnostics = () => h("details", { className: "dshpp-policy-advanced" },
    h("summary", null, "压缩诊断"),
    h("div", { style: { marginTop: 8, fontSize: 12, lineHeight: 1.6 } },
      guardErr ? h("div", { className: "dshpp-policy-cap-reason" }, guardErr) : null,
      guard ? h("div", null,
        h("div", null,
          h("span", null, "模式："), String(guard.mode || "off"),
          " · ", h("span", null, "本地兜底："), (guard.fallbackAvailable || guard.fallbackPerPreset) ? "可用" : "不可用"),
        guard.warning ? h("div", { className: "dshpp-policy-cap-reason" }, guard.warning) : null,
        (guard.sessions || []).length
          ? (guard.sessions || []).map((s) => h("div", { key: s.key, style: { display: "flex", alignItems: "center", gap: 8, marginTop: 4 } },
            h("span", null, String(s.key || "").slice(0, 12) + " · " + (s.failed_compactions || 0) + " 次 · " + (s.failure_class || "unknown")),
            h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: guardBusy, onClick: () => resetGuard(s.key) }, "清除")))
          : h("div", null, "暂无压缩失败记录"))
        : h("div", null, guardBusy ? "加载中…" : "暂无数据"),
      h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: guardBusy, onClick: loadGuard, style: { marginTop: 6 } }, "刷新")));

  return h("section", { className: "dshpp-cr dshpp-policy-root" },
    h("style", null, RUNTIME_POLICY_CSS),
    h("div", { className: "dshpp-sub" }, h("h4", null, "运行策略"), noticeNode(notice)),
    h("div", { className: "dshpp-policy-summary" },
      (data.summary || []).map((line, i) => h("span", { key: i, className: "dshpp-pill dshpp-policy-pill" }, line))),
    (data.groups || []).map(renderGroup),
    renderGuardDiagnostics());
}
