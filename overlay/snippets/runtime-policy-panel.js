/* [dsh-purge-plus] 0.3.0 unified runtime policy panel.
 * Reads/writes /dsh-purge-plus/policy only; legacy settings routes remain as
 * compatibility adapters. Capability metadata comes from runtime-policy.js.
 */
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
    if (id === "refusal.engine") return v === "safe3" ? "Safe3 同轮重抽" : v === "community" ? "旧版单次重试" : "关闭";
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
        style: { width: 72 },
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
    className: "dshpp-cr-row",
    style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "4px 0" },
    title: cap.description || "",
  },
    h("strong", { style: { minWidth: 110 } }, cap.title),
    renderControl(cap),
    h("span", { style: { opacity: 0.65, fontSize: 12 } }, effectLabel(cap.effect)),
    cap.disabledReason ? h("span", { style: { color: "var(--dshpp-warn)", fontSize: 12 } }, cap.disabledReason) : null);

  const renderGroup = (group) => {
    const caps = Object.values(capById).filter((c) => c.group === group.id);
    const basic = caps.filter((c) => !c.advanced);
    const advanced = caps.filter((c) => c.advanced);
    return h("section", {
      key: group.id,
      className: "dshpp-cr",
      style: { marginTop: 12, padding: "12px 14px", border: "1px solid var(--dshpp-line)", borderRadius: 12 },
    },
      h("div", { className: "dshpp-sub" }, h("h4", null, group.title)),
      basic.map(renderCap),
      advanced.length ? h("details", {
        className: "dshpp-fold-inline",
        open: !!showAdvanced[group.id],
        onToggle: (e) => {
          const open = e.currentTarget.open;
          setShowAdvanced((cur) => ({ ...cur, [group.id]: open }));
        },
      },
        h("summary", null, `高级选项（${advanced.length}）`),
        advanced.map(renderCap)) : null);
  };

  return h("section", { className: "dshpp-cr", style: { marginTop: 12 } },
    h("div", { className: "dshpp-sub" }, h("h4", null, "运行策略"), noticeNode(notice)),
    h("div", { style: { display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0 8px" } },
      (data.summary || []).map((line, i) => h("span", { key: i, className: "dshpp-pill" }, line))),
    (data.groups || []).map(renderGroup));
}
