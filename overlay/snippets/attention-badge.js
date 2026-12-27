  /* [dsh-purge-plus] P26 待办角标（右下角常驻胶囊 + 展开卡）。
   *
   * 为什么不再只做「智能体页的一张卡」：那张卡要「打开演练台 → 切到智能体页」才看得见，
   * 而「有人在等我」恰恰是最不该需要主动去找的信息。safe 的做法是悬浮胶囊，但它挂在
   * 插件主面板里，面板没打开就看不见；这里挂到 shell.overlay —— 只要宿主外壳在，
   * 无论当前在哪一页、哪个会话，都看得见。
   *
   * 刻意不做的三件事：
   *   1. 不自动弹窗、不抢焦点：角标只提示，打断是另一回事（用户可能正在打字）。
   *   2. 不自动收口（不自动 attentionAck）：「这条处理完没有」只有人能判，
   *      自动收口会把「我还没答」变成「已处理」，比不提示更坏。
   *   3. document.hidden 时不轮询：后台标签页每 30 秒打一次本地 HTTP 是白烧电，
   *      切回来时立刻补一次。
   *
   * 本文件用 2 空格缩进：面板产物的适配器会整体减 2 空格，正好落到顶层（列 0），
   * 与 PanelOverlays 同级。不要给它加更多缩进。
   */
  /* 红队请求共用 deadline；角标调用方单独处理失败，不影响宿主外壳。 */
  const attnApi = (req) => redteamApiRequest(req)
  const ATTN_LS_KEY = "dsh-purge-plus:attention-badge"
  const ATTN_GOTO_EVENT = "dsh-purge-plus:goto-tab"
  const ATTN_POLL_MS = 30000
  const ATTN_SNOOZE_MS = 10 * 60 * 1000
  const ATTN_SNOOZE_URGENT_MS = 3 * 60 * 1000
  const ATTN_STATUS = { waiting: true, ready: true, blocked: true, failed: true, progress: true }
  const attnStatus = (status, t) => ATTN_STATUS[status] ? t("rt.attention.status." + status) : status
  const ATTN_CSS = ".dshpp-attn-wrap{position:fixed;z-index:12040;font:inherit;font-size:12px;" +
    "line-height:1.5;color:var(--dsw-alias-label-primary,#171717);pointer-events:auto}" +
    ".dshpp-attn-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;" +
    "cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:none;" +
    "border:1px solid var(--dsw-alias-border-l1,#ddd);background:var(--dsw-alias-bg-layer-1,#fff);" +
    "box-shadow:0 6px 18px rgb(0 0 0 / 18%);font:inherit;color:inherit}" +
    ".dshpp-attn-pill:hover{border-color:var(--dsw-alias-border-l2,#bbb)}" +
    ".dshpp-attn-pill:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4775ed);outline-offset:2px}" +
    ".dshpp-attn-pill.urgent{color:var(--dsw-alias-state-error-primary,#d33)}" +
    ".dshpp-attn-pill.idle{opacity:.72}" +
    ".dshpp-attn-dot{width:7px;height:7px;border-radius:999px;background:currentColor;flex:none}" +
    ".dshpp-attn-num{font-variant-numeric:tabular-nums;font-weight:600}" +
    ".dshpp-attn-card{position:absolute;bottom:calc(100% + 8px);right:0;width:min(340px,calc(100vw - 24px));" +
    "max-height:min(60vh,420px);overflow:auto;box-sizing:border-box;padding:12px;border-radius:12px;" +
    "border:1px solid var(--dsw-alias-border-l1,#ddd);background:var(--dsw-alias-bg-layer-1,#fff);" +
    "box-shadow:0 16px 44px rgb(0 0 0 / 26%);cursor:default;text-align:left}" +
    ".dshpp-attn-card.left{right:auto;left:0}" +
    ".dshpp-attn-head{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-weight:600}" +
    ".dshpp-attn-note{margin:0 0 8px;font-size:11.5px;color:var(--dsw-alias-label-secondary,#666)}" +
    ".dshpp-attn-row{display:flex;gap:6px;align-items:baseline;padding:5px 0;font-size:11.5px;" +
    "border-top:1px solid var(--dsw-alias-border-l1,#eee)}" +
    ".dshpp-attn-row:first-of-type{border-top:0}" +
    ".dshpp-attn-tag{flex:none;font-size:10.5px;padding:0 5px;border-radius:999px;" +
    "border:1px solid var(--dsw-alias-border-l1,#ddd);color:var(--dsw-alias-label-secondary,#666)}" +
    ".dshpp-attn-tag.bad{color:var(--dsw-alias-state-error-primary,#d33);" +
    "border-color:var(--dsw-alias-state-error-primary,#d33)}" +
    ".dshpp-attn-who{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".dshpp-attn-why{color:var(--dsw-alias-label-secondary,#666);word-break:break-word}" +
    ".dshpp-attn-ops{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}" +
    ".dshpp-attn-btn{font:inherit;font-size:11.5px;min-height:26px;padding:3px 9px;border-radius:7px;" +
    "cursor:pointer;border:1px solid var(--dsw-alias-border-l1,#ddd);background:transparent;color:inherit}" +
    ".dshpp-attn-btn:hover{border-color:var(--dsw-alias-border-l2,#bbb)}" +
    ".dshpp-attn-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4775ed);outline-offset:2px}" +
    ".dshpp-attn-msg{margin-top:8px;font-size:11px;color:var(--dsw-alias-label-secondary,#666)}"
  const attnReadPrefs = () => {
    try {
      const raw = window.localStorage.getItem(ATTN_LS_KEY)
      const obj = raw ? JSON.parse(raw) : null
      return obj && typeof obj === "object" ? obj : {}
    } catch { return {} }
  }
  const attnWritePrefs = (patch) => {
    try {
      window.localStorage.setItem(ATTN_LS_KEY, JSON.stringify(Object.assign(attnReadPrefs(), patch)))
    } catch { /* 隐私模式 / 配额满会抛：角标退化成「不记忆」，功能本身不受影响 */ }
  }
  const attnShort = (s) => {
    const t = String(s || "")
    return t.length > 14 ? t.slice(0, 8) + "…" + t.slice(-4) : t
  }
  /* React 不接受对象作为子节点：label/role 万一不是字符串，
     整个 overlay 子树会抛「Objects are not valid as a React child」。统一转字符串。 */
  const attnText = (v) => {
    if (v === undefined || v === null) return ""
    if (typeof v === "string") return v.trim()
    if (typeof v === "number" || typeof v === "boolean") return String(v)
    if (typeof v === "object") {
      try { return JSON.stringify(v) } catch { return "" }
    }
    return ""
  }
  const attnName = (it) => attnText(it.label) || attnText(it.role) || attnShort(it.session_id)
  const attnNeedText = (need) => {
    if (typeof need === "string") return need.trim()
    if (need && typeof need === "object") {
      /* detail 本身可能是对象（结构化凭据/问题描述），不能再套 String()。 */
      return attnText(need.detail) || attnText(need.text) || attnText(need.question) || attnText(need.kind)
    }
    return attnText(need)
  }
  const attnNeedsText = (items, separator) => (Array.isArray(items) ? items : []).map(attnNeedText).filter(Boolean).join(separator)
  /* 整理成一段能直接发给主会话的话：只说事实（谁、什么状态、缺什么），
     不替人写结论 —— 「该怎么答」是人的判断，不是角标该替他想的事。 */
  const attnPromptText = (items, pending, t) => {
    const lines = [t("rt.attention.prompt.intro")]
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]
      const reason = it.reason ? t("rt.attention.prompt.reason", { reason: it.reason }) : ""
      const needs = Array.isArray(it.needs) && it.needs.length ? t("rt.attention.prompt.needs", { needs: attnNeedsText(it.needs, t("rt.attention.list.separator")) }) : ""
      lines.push(t("rt.attention.prompt.item", { index: i + 1, status: attnStatus(it.status, t), name: attnName(it), reason, needs }))
    }
    if (pending > 0) lines.push(t("rt.attention.prompt.pending", { pending }))
    return lines.join("\n")
  }

  function AttentionBadge(props) {
    const t = props && typeof props.t === "function" ? props.t : useT()
    const runtime = props && props.runtime
    const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts
    const runtimeReady = runtime === undefined || !!(drafts && typeof drafts.hostSessions === "function" && typeof drafts.currentSessionId === "function" && typeof drafts.hostSetDraft === "function" && typeof runtime.allowed === "function" && typeof runtime.active === "function" && typeof runtime.onActiveChange === "function" && typeof runtime.onRevisionChange === "function")
    const allowed = (sid) => { try { return runtime === undefined || runtimeReady && runtime.active() && runtime.allowed(sid) } catch { return false } }
    const [data, setData] = React.useState(null)
    const [open, setOpen] = React.useState(false)
    const [snoozeUntil, setSnoozeUntil] = React.useState(() => Number(attnReadPrefs().snoozeUntil) || 0)
    const [pos, setPos] = React.useState(() => {
      const p = attnReadPrefs().pos
      return p && typeof p.x === "number" && typeof p.y === "number" ? p : null
    })
    const [msg, setMsg] = React.useState("")
    const [nowMs, setNowMs] = React.useState(() => Date.now())
    const [runtimeRevision, setRuntimeRevision] = React.useState(0)
    const dragRef = React.useRef(null)
    const posRef = React.useRef(pos)
    const boxRef = React.useRef(null)

    React.useEffect(() => {
      let alive = true
      let generation = 0
      let timer = null
      let beat = null
      if (!runtimeReady) {
        try { __purgeRecordError("attention runtime", new Error("runtime drafts unavailable")) } catch { /* keep overlay isolated */ }
      }
      const readSession = () => {
        try { return drafts && drafts.currentSessionId(drafts.hostSessions()) || "" } catch { return "" }
      }
      const tick = () => {
        if (typeof document !== "undefined" && document.hidden) return
        const session = readSession()
        if (!allowed(session)) return
        const requestId = ++generation
        /* 带 session：多会话并行时「我在等谁」按本会话绑定的靶标算，
           不带就会退到全局指针，把别人的等待算到自己头上。 */
        attnApi({ op: "attention", session, limit: 5 }).then((r) => {
          if (!alive || requestId !== generation || readSession() !== session || !allowed(session)) return
          /* 读取失败保留上一次结果：宁可显示一份旧队列，也不假装「没人等」。 */
          if (!r || r.ok === false) return
          setData(r)
        }, () => { /* 网络异常：等下一轮 */ })
      }
      const stop = () => {
        if (timer !== null) window.clearInterval(timer)
        if (beat !== null) window.clearInterval(beat)
        timer = null
        beat = null
        generation++
      }
      const start = () => {
        if (!alive || !runtimeReady || !allowed(readSession()) || document.hidden || timer !== null) return
        tick()
        timer = window.setInterval(tick, ATTN_POLL_MS)
        if (beat === null) beat = window.setInterval(() => setNowMs(Date.now()), ATTN_POLL_MS)
      }
      const onVisible = () => { if (document.hidden) stop(); else start() }
      const unsubscribe = runtime !== undefined && runtimeReady ? runtime.onActiveChange((active) => { if (active) start(); else { setData(null); stop() } }) : null
      const unsubscribeRevision = runtime !== undefined && runtimeReady ? runtime.onRevisionChange(() => { setData(null); setRuntimeRevision((value) => value + 1); stop(); start() }) : null
      start()
      document.addEventListener("visibilitychange", onVisible)
      return () => {
        alive = false
        stop()
        unsubscribe && unsubscribe()
        unsubscribeRevision && unsubscribeRevision()
        document.removeEventListener("visibilitychange", onVisible)
      }
    }, [runtime, runtimeReady, drafts])

    /* 点外面收起。用捕获阶段：面板内部大量 stopPropagation，冒泡阶段会收不到。 */
    React.useEffect(() => {
      if (!open) return undefined
      const onDown = (ev) => {
        const box = boxRef.current
        if (box && ev.target && box.contains(ev.target)) return
        setOpen(false)
      }
      document.addEventListener("pointerdown", onDown, true)
      return () => document.removeEventListener("pointerdown", onDown, true)
    }, [open])

    const items = (data && data.items) || []
    const total = data ? Number(data.total || 0) : 0
    const pending = data ? Number(data.pending_coverage || 0) : 0
    const urgent = items.some((it) => it.status === "blocked" || it.status === "failed")
    const snoozed = snoozeUntil > nowMs
    /* 焦点进到卡片里的按钮后，胶囊的 onKeyDown 收不到 Esc；挂到 document 才关得掉。 */
    React.useEffect(() => {
      if (!open) return undefined
      const onDocKey = (ev) => { if (ev.key === "Escape") setOpen(false) }
      document.addEventListener("keydown", onDocKey)
      return () => document.removeEventListener("keydown", onDocKey)
    }, [open])
    if (!total && !pending) return null

    const goAgents = () => {
      try { setDock({ open: true, tab: "drill" }) } catch { /* 面板没挂 dock 时忽略 */ }
      const fire = () => {
        try { window.dispatchEvent(new CustomEvent(ATTN_GOTO_EVENT, { detail: "agents" })) } catch { /* 老 webview 没有 CustomEvent 构造器 */ }
      }
      fire()
      /* 演练台可能还没挂载：挂载后再补一枪。两枪都空也无害（没监听就没人接）。 */
      window.setTimeout(fire, 160)
      setOpen(false)
    }
    const fillInput = async () => {
      const text = attnPromptText(items, pending, t)
      let sid = ""
      try { sid = drafts && drafts.currentSessionId(drafts.hostSessions()) || "" } catch { sid = "" }
      if (!runtimeReady || !allowed(sid)) { setMsg(t("rt.attention.feedback.copyFailed")); return }
      let ok = false
      try { ok = drafts.hostSetDraft(sid, text) } catch { ok = false }
      if (ok) {
        /* 提示只在卡片内部渲染，立刻 setOpen(false) 等于让用户永远看不到它。
           留 1.2s 再收起；期间点别处仍可手动关。 */
        setMsg(t("rt.attention.feedback.filled"))
        setTimeout(() => { try { setOpen(false) } catch { /* 组件已卸载 */ } }, 1200)
        return
      }
      /* 拿不到会话写入口时退到剪贴板 —— 不是「失败」，是换一条路把同一段话交到人手上。 */
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text)
          setMsg(t("rt.attention.feedback.copied"))
          return
        }
      } catch { /* 无剪贴板权限 */ }
      setMsg(t("rt.attention.feedback.copyFailed"))
    }
    const snooze = () => {
      const until = Date.now() + (urgent ? ATTN_SNOOZE_URGENT_MS : ATTN_SNOOZE_MS)
      setSnoozeUntil(until)
      setNowMs(Date.now())
      attnWritePrefs({ snoozeUntil: until })
      setOpen(false)
    }

    const onPointerDown = (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return
      const box = boxRef.current
      const rect = box && box.getBoundingClientRect ? box.getBoundingClientRect() : null
      dragRef.current = {
        startX: ev.clientX, startY: ev.clientY,
        left: rect ? rect.left : 0, top: rect ? rect.top : 0,
        moved: false,
      }
      try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch { /* 部分 webview 不支持 */ }
    }
    const onPointerMove = (ev) => {
      const d = dragRef.current
      if (!d) return
      const dx = ev.clientX - d.startX
      const dy = ev.clientY - d.startY
      /* 4px 死区：手指/触控板在按下时的微小抖动不该把「点一下」变成「拖一下」。 */
      if (!d.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return
      d.moved = true
      const box = boxRef.current
      const w = box ? box.offsetWidth : 120
      const hgt = box ? box.offsetHeight : 32
      const nx = Math.min(Math.max(4, d.left + dx), Math.max(4, window.innerWidth - w - 4))
      const ny = Math.min(Math.max(4, d.top + dy), Math.max(4, window.innerHeight - hgt - 4))
      posRef.current = { x: nx, y: ny }
      setPos(posRef.current)
    }
    const onPointerUp = (ev) => {
      const d = dragRef.current
      dragRef.current = null
      try { ev.currentTarget.releasePointerCapture(ev.pointerId) } catch { /* 同上 */ }
      if (!d) return
      if (d.moved) {
        /* 只在抬手时落盘：move 里每帧写 localStorage 会把拖拽拖成卡顿。 */
        attnWritePrefs({ pos: posRef.current })
        return
      }
      setOpen((v) => !v)
    }
    const onKeyDown = (ev) => {
      if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
        ev.preventDefault()
        setOpen((v) => !v)
      } else if (ev.key === "Escape") {
        setOpen(false)
      }
    }

    const clampPos = (p) => {
      if (!p) return null
      try {
        const w = (typeof window !== "undefined" && window.innerWidth) || 0
        const hgt = (typeof window !== "undefined" && window.innerHeight) || 0
        const x = Math.min(Math.max(4, Number(p.x) || 0), Math.max(4, w - 56))
        const y = Math.min(Math.max(4, Number(p.y) || 0), Math.max(4, hgt - 56))
        return { x, y }
      } catch { return p }
    }
    const safePos = clampPos(pos)
    const anchor = safePos ? { left: safePos.x + "px", top: safePos.y + "px" } : { right: 16, bottom: 16 }

    return h(React.Fragment, null,
      h("style", null, ATTN_CSS),
      h("div", { ref: boxRef, className: "dshpp-attn-wrap", style: anchor },
        open ? h("div", { className: "dshpp-attn-card" + (pos ? " left" : ""), role: "dialog", "aria-label": t("rt.attention.dialog.title") },
          h("div", { className: "dshpp-attn-head" },
            h("span", null, t("rt.attention.dialog.title")),
            h("span", { style: { marginLeft: "auto", fontSize: 11, fontWeight: 400, color: "var(--dsw-alias-label-secondary,#666)" } },
              t("rt.attention.count", { count: total }))),
          h("p", { className: "dshpp-attn-note" }, (data && data.note) || ""),
          items.map((it) => h("div", { className: "dshpp-attn-row", key: String(it.session_id) + ":" + String(it.at || "") },
            h("span", { className: "dshpp-attn-tag" + (it.status === "blocked" || it.status === "failed" ? " bad" : "") },
              attnStatus(it.status, t)),
            h("span", { className: "dshpp-attn-who" }, attnName(it)),
            (attnText(it.reason) || attnNeedsText(it.needs))
              ? h("span", { className: "dshpp-attn-why" }, attnText(it.reason) || attnNeedsText(it.needs, t("rt.attention.list.separator")))
              : null)),
          pending > 0
            ? h("p", { className: "dshpp-attn-note", style: { marginTop: 8 } },
              t("rt.attention.pending.note", { pending }))
            : null,
          h("div", { className: "dshpp-attn-ops" },
            h("button", { type: "button", className: "dshpp-attn-btn", onClick: goAgents }, t("rt.attention.action.agents")),
            h("button", { type: "button", className: "dshpp-attn-btn", onClick: fillInput }, t("rt.attention.action.fill")),
            h("button", { type: "button", className: "dshpp-attn-btn", onClick: snooze },
              urgent ? t("rt.attention.snooze.urgent") : t("rt.attention.snooze.normal"))),
          msg ? h("div", { className: "dshpp-attn-msg" }, msg) : null)
          : null,
        h("button", {
          type: "button",
          className: "dshpp-attn-pill" + (urgent ? " urgent" : "") + (snoozed ? " idle" : ""),
          title: snoozed ? t("rt.attention.title.snoozed") : t("rt.attention.title.open"),
          "aria-expanded": open ? "true" : "false",
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onPointerCancel: onPointerUp,
          onKeyDown,
        },
          h("span", { className: "dshpp-attn-dot" }),
          h("span", { className: "dshpp-attn-num" }, String(total > 0 ? total : pending)),
          snoozed && total > 0 ? null : h("span", null, total > 0 ? t("rt.attention.pill.waiting") : t("rt.attention.pill.pending")))))
  }
