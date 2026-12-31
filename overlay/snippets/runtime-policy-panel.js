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

function RuntimePolicySection({ onSaved } = {}) {
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState({ kind: "idle", text: "" });
  const [busy, setBusy] = useState("");
  const [showAdvanced, setShowAdvanced] = useState({});

  const load = () => {
    apiJson("/dsh-purge-plus/policy").then((d) => {
      if (d && d.ok) setData(d);
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }));
  };
  useEffect(() => { load(); }, []);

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
      const extra = (d.changed || []).filter((x) => x !== id);
      const effect = d.applyRequired ? "需点「应用」并重启后生效" : d.restartRequired ? "重启后生效" : "已保存（立即生效）";
      setNotice({ kind: "ok", text: extra.length ? `已保存；已自动调整：${extra.join("、")}（${effect}）` : effect });
      if (typeof onSaved === "function") onSaved();
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }))
      .finally(() => setBusy(""));
  };

  if (!data) return null;
  const effectLabel = (e) => e === "apply-restart" ? "需应用并重启" : e === "restart" ? "重启后生效" : e === "new-session" ? "新会话生效" : "立即生效";
  const optionLabel = (id, v) => {
    if (id === "refusal.engine") return v === "safe3" ? "Safe 版同轮重抽" : v === "community" ? "Community 版单次重试" : "关闭";
    if (id === "compactionGuard") return v === "off" ? "关闭" : v === "observe" ? "仅记录" : "自动兜底";
    return v;
  };
  const capById = data.capabilities || {};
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
        type: "number", value: cap.value, min: cap.min, max: cap.max, disabled,
        style: { width: 76 },
        onChange: (e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) save(cap.id, n);
        },
      });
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

  return h("section", { className: "dshpp-cr dshpp-policy-root" },
    h("style", null, RUNTIME_POLICY_CSS),
    h("div", { className: "dshpp-sub" }, h("h4", null, "运行策略"), noticeNode(notice)),
    h("div", { className: "dshpp-policy-summary" },
      (data.summary || []).map((line, i) => h("span", { key: i, className: "dshpp-pill dshpp-policy-pill" }, line))),
    (data.groups || []).map(renderGroup));
}
