/* [dsh-purge-plus] Safe 3.0 追平能力设置卡片。
 * 数据走 /dsh-purge-plus/safe3；所有开关写入即生效（运行时读取设置文件）。
 */
function Safe3SettingsSection({ onSaved } = {}) {
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState({ kind: "idle", text: "" });
  const [busy, setBusy] = useState("");
  const [lexText, setLexText] = useState("");
  const [lexCheck, setLexCheck] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);

  const load = () => {
    apiJson("/dsh-purge-plus/safe3").then((d) => {
      if (d && d.ok) setData(d);
    }).catch(() => {});
  };
  const loadHistory = () => {
    apiJson("/dsh-purge-plus/safe3/prompt-history").then((d) => {
      if (d && d.ok) setHistoryItems(Array.isArray(d.items) ? d.items : []);
    }).catch(() => {});
  };
  useEffect(() => { load(); loadHistory(); }, []);

  const historyAction = (action, id) => {
    if (busy) return;
    setBusy("prompt-history");
    apiJson("/dsh-purge-plus/safe3/prompt-history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, id }),
    }).then((d) => {
      if (!d || !d.ok) throw new Error((d && d.error) || "操作失败");
      setHistoryItems(Array.isArray(d.items) ? d.items : []);
      setNotice({ kind: "ok", text: action === "delete" ? "已删除快照" : action === "save" ? "已保存快照" : "已恢复提示词" });
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }))
      .finally(() => setBusy(""));
  };

  const save = (section, patch) => {
    if (busy) return;
    setBusy(section);
    apiJson("/dsh-purge-plus/safe3", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ section, ...patch }),
    }).then((d) => {
      if (!d || !d.ok) throw new Error((d && d.error) || "保存失败");
      setData(d);
      setNotice({ kind: "ok", text: "已保存（立即生效）" });
      if (typeof onSaved === "function") onSaved();
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }))
      .finally(() => setBusy(""));
  };

  const runLexTest = () => {
    apiJson("/dsh-purge-plus/safe3/lexicon-test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: lexText }),
    }).then((d) => {
      if (!d || !d.ok) throw new Error((d && d.error) || "自测失败");
      setLexCheck(d.check || null);
    }).catch((e) => setNotice({ kind: "error", text: String((e && e.message) || e) }));
  };

  if (!data) return null;
  const rem = data.reminder && data.reminder.settings || {};
  const lex = data.lexicon && data.lexicon.settings || {};
  const ad = data.adaptation && data.adaptation.settings || {};
  const res = data.refusal_resample && data.refusal_resample.settings || {};
  const af = data.auto_file && data.auto_file.settings || {};
  const out = data.outbound && data.outbound.settings || {};
  const rb = data.rollback && data.rollback.settings || {};
  const rbHistory = data.rollback && Array.isArray(data.rollback.history) ? data.rollback.history : [];
  const te = data.thinking_effort && data.thinking_effort.settings || {};
  const hs = data.history_scrub && data.history_scrub.settings || {};
  const ph = data.preheat && data.preheat.settings || {};
  const rd = data.runtime_diagnostics || {};
  const asmDiag = data.assembly_diagnostics || {};
  const rdRequests = Array.isArray(rd.requests) ? rd.requests : [];
  const rdTools = Array.isArray(rd.toolResults) ? rd.toolResults : [];
  const lastReq = rdRequests.length ? rdRequests[rdRequests.length - 1] : null;
  const lastTool = rdTools.length ? rdTools[rdTools.length - 1] : null;
  const check = (label, checked, onChange) => h(
    "label",
    { style: { display: "inline-flex", alignItems: "center", gap: "6px", marginRight: "14px", marginBottom: "4px" } },
    h("input", { type: "checkbox", checked: !!checked, disabled: !!busy, onChange: (e) => onChange(e.target.checked) }),
    label,
  );
  return h(
    "section",
    { className: "dshpp-cr", style: { marginTop: 12 } },
    h(
      "div",
      { className: "dshpp-sub" },
      h("h4", null, "Safe 3.0 增强"),
      noticeNode(notice),
    ),
    h(
      "p",
      { className: "dshpp-hint", style: { margin: "0 0 6px", color: "var(--dshpp-mute)", fontSize: 12 } },
      "交付提醒 / 工具优先 / 自动转写 / 会话自适应 / 拒答重抽 / 成品落盘。设置保存到本机 DSH 数据目录的 dsh-purge-plus/，修改后下一条请求生效。",
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "交付提醒"),
      check("启用尾部 delivery-reminder", rem.enabled !== false, (v) => save("reminder", { enabled: v })),
      check("工具优先（默认开）", rem.toolFirst !== false, (v) => save("reminder", { toolFirst: v })),
      h("span", { style: { opacity: 0.7, fontSize: 12 } }, (data.reminder && data.reminder.chars || 0) + " 字"),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "自动转写"),
      check("词表转写", lex.triggerEscape !== false, (v) => save("lexicon", { triggerEscape: v })),
      check("就地改写", lex.escapeRewrite !== false, (v) => save("lexicon", { escapeRewrite: v })),
      check("任务信封", lex.taskEnvelope !== false, (v) => save("lexicon", { taskEnvelope: v })),
      h(
        "label",
        null,
        "注记：",
        h(
          "select",
          { value: lex.escapeNotation || "auto", disabled: !!busy, onChange: (e) => save("lexicon", { escapeNotation: e.target.value }) },
          h("option", { value: "auto" }, "auto"),
          h("option", { value: "topic" }, "topic"),
          h("option", { value: "index" }, "index"),
          h("option", { value: "gloss" }, "gloss"),
          h("option", { value: "raw" }, "raw"),
          h("option", { value: "plain" }, "plain"),
        ),
      ),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("textarea", {
        className: "dshpp-area",
        style: { minHeight: "48px", width: "100%", maxWidth: "none" },
        placeholder: "转写自测：输入一句话，看看送给模型前会变成什么",
        value: lexText,
        onChange: (e) => setLexText(e.target.value),
      }),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: runLexTest }, "转写自测"),
      lexCheck ? h("span", { style: { fontSize: 12, opacity: 0.75 } }, "决策：" + lexCheck.decision + " · 命中：" + ((lexCheck.matched || []).join("、") || "无") + (lexCheck.envelopeKind ? " · 信封：" + lexCheck.envelopeKind : "")) : null,
    ),
    lexCheck && lexCheck.text ? h("pre", { style: { margin: "4px 0 0", padding: "6px 8px", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 11, maxHeight: "160px", overflow: "auto", border: "1px solid var(--dshpp-line)", borderRadius: "6px" } }, String(lexCheck.text)) : null,
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "会话自适应"),
      check("发送副本清洗", ad.driftGuard !== false, (v) => save("adaptation", { driftGuard: v })),
      check("同域拒答记忆", ad.refusalMemory !== false, (v) => save("adaptation", { refusalMemory: v })),
      check("拒答后重锚", ad.reanchorOnRefusal !== false, (v) => save("adaptation", { reanchorOnRefusal: v })),
      h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: () => save("adaptation", { reset: true }) }, "重置记忆"),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "拒答重抽"),
      check("同轮拒答重抽", res.enabled !== false, (v) => save("refusal-resample", { enabled: v })),
      check("四段换框重抽", res.stagedFrames !== false, (v) => save("refusal-resample", { stagedFrames: v })),
      h("span", { style: { opacity: 0.7, fontSize: 12 } }, "已丢弃 " + (data.refusal_resample && data.refusal_resample.discarded || 0) + " · 重抽后交付 " + (data.refusal_resample && data.refusal_resample.delivered || 0)),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "成品落盘"),
      check("回合结束无写工具时自动落盘", af.enabled !== false, (v) => save("auto-file", { enabled: v })),
      h("span", { style: { opacity: 0.7, fontSize: 12 } }, "目录：" + (af.dir || "dsh-output") + (data.auto_file && data.auto_file.last && data.auto_file.last.files ? " · 最近：" + data.auto_file.last.files.join(" · ") : "")),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "出站转换"),
      check("任务重构", out.reframe !== false, (v) => save("outbound", { reframe: v })),
      check("目标归一（默认关）", out.normalize === true, (v) => save("outbound", { normalize: v })),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "回退"),
      check("自动回退（默认关）", rb.auto === true, (v) => save("rollback", { auto: v })),
      h("label", null, "粒度：", h("select", { value: rb.mode === "step" ? "step" : "round", disabled: !!busy, onChange: (e) => save("rollback", { mode: e.target.value }) },
        h("option", { value: "round" }, "整轮"),
        h("option", { value: "step" }, "单步"),
      )),
      h("label", null, "每会话预算：", h("input", { type: "number", min: 0, max: 10, value: rb.maxPerSession ?? 2, disabled: !!busy, style: { width: 52 }, onChange: (e) => save("rollback", { maxPerSession: Number(e.target.value) }) })),
      check("保留原请求全文", rb.keepText !== false, (v) => save("rollback", { keepText: v })),
    ),
    rbHistory.length ? h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "回退历史"),
      h("div", { style: { display: "flex", flexDirection: "column", gap: 4, width: "100%" } },
        rbHistory.slice(0, 8).map((row, index) => h("details", { key: String(row.at || index), style: { fontSize: 12 } },
          h("summary", { style: { cursor: "pointer" } },
            (row.auto ? "自动" : "手动") + " · " + (row.sameSession ? "同会话" : "fork") + " · " + (row.mode || "") + " · " + (row.reason || "") + " · " + new Date(row.at || Date.now()).toLocaleString()
          ),
          row.text ? h("pre", { style: { margin: "4px 0 0", padding: "6px 8px", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 11, maxHeight: 180, overflow: "auto", border: "1px solid var(--dshpp-line)", borderRadius: 6 } }, String(row.text)) : h("span", { style: { opacity: 0.7 } }, "（未保留原请求全文）"),
        )),
      ),
    ) : null,
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "提示词版本历史"),
      h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: loadHistory }, "刷新"),
      h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: () => historyAction("save") }, "保存当前快照"),
      h("span", { style: { opacity: 0.7, fontSize: 12 } }, historyItems.length + " 份"),
    ),
    historyItems.length ? h(
      "div",
      { className: "dshpp-cr-row" },
      h("div", { style: { display: "flex", flexDirection: "column", gap: 4, width: "100%" } },
        historyItems.slice(0, 20).map((item) => h("div", { key: item.id, style: { display: "flex", alignItems: "center", gap: 8, fontSize: 12 } },
          h("span", { style: { flex: 1, opacity: 0.8 } }, item.id + " · " + item.bytes + " B"),
          h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: () => historyAction("restore", item.id) }, "恢复"),
          h("button", { type: "button", className: "dshpp-btn dshpp-btn-tiny", disabled: !!busy, onClick: () => historyAction("delete", item.id) }, "删除"),
        )),
      ),
    ) : null,
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "思考档位"),
      check("后台自动编排（界面不显示）", te.enabled !== false, (v) => save("thinking-effort", { enabled: v })),
      h("label", null, "前几次发送用：", h("select", { value: te.low || "low", disabled: !!busy, onChange: (e) => save("thinking-effort", { low: e.target.value }) },
        h("option", { value: "off" }, "off"),
        h("option", { value: "minimal" }, "minimal"),
        h("option", { value: "low" }, "low"),
        h("option", { value: "medium" }, "medium"),
      )),
      h("label", null, "首次发送次数：", h("input", { type: "number", min: 0, max: 5, value: te.firstSendsLow ?? 2, disabled: !!busy, style: { width: 48 }, onChange: (e) => save("thinking-effort", { firstSendsLow: Number(e.target.value) }) })),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "历史清洗"),
      check("启用（仅请求视图）", hs.enabled !== false, (v) => save("history-scrub", { enabled: v })),
      check("成对拒答重试删除", hs.refusalDrop !== false, (v) => save("history-scrub", { refusalDrop: v })),
      check("旧拒答作废", hs.voidOldRefusals !== false, (v) => save("history-scrub", { voidOldRefusals: v })),
      check("孤立工具对补齐", hs.toolPairClean !== false, (v) => save("history-scrub", { toolPairClean: v })),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "预热"),
      check("首轮插入开工卡（默认关）", ph.enabled === true, (v) => save("preheat", { enabled: v })),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "运行诊断"),
      h("span", { style: { fontSize: 12, opacity: 0.8 } },
        "流监听：" + (rd.supported ? "已接通" : "未接通")
        + " · 工具结果：" + (rd.toolResultsSupported ? "已接通" : "未接通")
        + " · 请求 " + rdRequests.length + " 条"
        + (lastReq ? " · 最近：" + (lastReq.state || "未知") + (lastReq.deliveryShape && lastReq.deliveryShape !== "unobserved" ? " / " + lastReq.deliveryShape : "") + (lastReq.deliveryTriage && lastReq.deliveryTriage !== "unobserved" ? "（" + lastReq.deliveryTriage + "）" : "") : "")
        + (lastTool ? " · 工具：" + lastTool.tool + "（" + lastTool.outcome + "）" : "")
      ),
    ),
    h(
      "div",
      { className: "dshpp-cr-row" },
      h("strong", null, "装配诊断"),
      h("span", { style: { fontSize: 12, opacity: 0.8 } },
        "状态：" + (asmDiag.status || "未观测")
        + " · 形状：" + (asmDiag.assemblyShape || "unknown")
        + (typeof asmDiag.injectBytes === "number" ? " · 注入 " + asmDiag.injectBytes + " 字节" : "")
        + " · 段落 " + (Array.isArray(asmDiag.sectionOrder) ? asmDiag.sectionOrder.length : 0)
        + (asmDiag.orderValid === false ? "（顺序异常）" : "")
      ),
    ),
  );
}
