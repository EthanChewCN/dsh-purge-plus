#!/usr/bin/env node
/**
 * P26 待办角标 + 「排队四项」同在性回归。
 *
 * 为什么单独一个脚本：角标是**跨页常驻**组件，它挂错位置（挂到页签内部）在功能测试里
 * 看不出来 —— 打开演练台照样能看见，只有「人在别的页面」时才暴露。所以这里断言的是
 * 挂载点本身（shell.overlay 的 PanelOverlays），而不是「组件存在」。
 *
 * 另外三条（态势首页 / 分组导航 / 站内全屏）是前几轮就落地的，这里只做**同在性守卫**：
 * 它们分散在两份产物里，任何一次上游合并都可能悄悄丢掉一条，丢掉时界面上只会「少个东西」，
 * 不会报错。守卫比事后回忆便宜。
 *
 * 不是查字符串：`attnPromptText` 是从产物里**切出来**的真函数，喂假数据跑真值。
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { buildEdits } from "../../overlay/edits.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RUNTIME_SOURCE_ONLY = process.argv.includes("--runtime-source");
/* 既能在仓库里跑（dist/build/package），也能在**已安装的包里**跑（脚本所在包的根）——
   发布包现在带 test-*.mjs，验收可以对已安装产物复跑（审计 B-5）。 */
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;
const PANEL = path.join(PKG, "client.js");
const RT = path.join(PKG, "client.js");

let pass = 0;
const fails = [];
const ok = (cond, name) => { if (cond) { pass += 1; } else { fails.push(name); } };
const read = (p) => fs.readFileSync(p, "utf8");
function createSourceRuntime(initial) {
  let source = read(path.join(ROOT, "vendor/community/client.js"));
  for (const edit of buildEdits().filter((item) => item.file === "client.js")) {
    const count = edit.regex ? (source.match(new RegExp(edit.find, "g")) || []).length : source.split(edit.find).length - 1;
    if (count !== (edit.count || 1)) throw Error("runtime source anchor mismatch: " + count + " / " + edit.find);
    source = edit.regex ? source.replace(new RegExp(edit.find, "g"), () => edit.replace) : edit.count ? source.split(edit.find).join(edit.replace) : source.replace(edit.find, () => edit.replace);
  }
  const start = source.indexOf("function createRuntime(initial = {}) {");
  const end = source.indexOf("\n// src/components/rewind.js", start);
  if (start < 0 || end <= start) throw Error("runtime source boundary missing");
  const createRuntime = vm.runInNewContext(source.slice(start, end) + "\ncreateRuntime;", {
    createRewindDraft: () => ({ hostSessions: () => ({ list: { getSnapshot: () => ({ byId: { "session-A": {} } }) } }), currentSessionId: () => "session-A", hostSetDraft: () => true }),
    readSessionAgentPreset: () => "picked",
  });
  return createRuntime(initial);
}

async function attentionRuntimeRegressions() {
  console.log("[8R] AttentionBadge 源码：会话竞态、乱序响应和 scope-only revision");
  const check = (value, label) => { ok(value, label); if (RUNTIME_SOURCE_ONLY) console.log("  " + (value ? "✓ " : "✗ ") + label); };
  const snippet = read(path.join(ROOT, "overlay/snippets/attention-badge.js"));
  const nodes = (tree) => Array.isArray(tree) ? tree.flatMap(nodes) : !tree || typeof tree !== "object" ? [] : [tree, ...(tree.kids || []).flatMap(nodes)];
  const labels = (tree) => nodes(tree).filter((node) => node.props?.className === "dshpp-attn-who").map((node) => node.kids.join("")).join(",");
  const setup = (incomplete = false, suppliedRuntime) => {
    let current = "session-A"; let permitted = true; let serial = 0; let cursor = 0; let dirty = true; let effects = []; let tree;
    const cells = []; const timers = new Map(); const listeners = new Map(); const active = new Set(); const revisions = new Set(); const requests = [];
    const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
    const React = { Fragment: "Fragment",
      useState(initial) { const i = cursor++; const cell = cells[i] || (cells[i] = { value: typeof initial === "function" ? initial() : initial }); return [cell.value, (next) => { const value = typeof next === "function" ? next(cell.value) : next; if (!Object.is(value, cell.value)) { cell.value = value; dirty = true; } }]; },
      useRef(initial) { const i = cursor++; return cells[i] || (cells[i] = { current: initial }); },
      useEffect(effect, deps) { const i = cursor++; const previous = cells[i]; if (!previous || !same(previous.deps, deps)) { const cell = cells[i] = { deps }; effects.push(() => { previous?.cleanup?.(); cell.cleanup = effect(); }); } },
    };
    const runtime = suppliedRuntime || { active: () => true, allowed: () => permitted, onActiveChange(fn) { active.add(fn); return () => active.delete(fn); }, onRevisionChange(fn) { revisions.add(fn); return () => revisions.delete(fn); }, drafts: { hostSessions: () => ({}), currentSessionId: () => current, hostSetDraft: () => true } };
    if (incomplete) delete runtime.onRevisionChange;
    const document = { hidden: false, addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); }, removeEventListener(name, fn) { listeners.get(name)?.delete(fn); } };
    const window = { localStorage: { getItem: () => null }, setInterval(fn) { const id = ++serial; timers.set(id, fn); return id; }, clearInterval(id) { timers.delete(id); }, innerWidth: 1200, innerHeight: 800 };
    const h = (tag, props, ...kids) => ({ tag, props: props || {}, kids: kids.flat(9).filter((item) => item !== null && item !== undefined && item !== false) });
    const request = (args) => new Promise((resolve) => requests.push({ args, resolve }));
    const Badge = new Function("React", "h", "redteamApiRequest", "window", "document", snippet + "\nreturn AttentionBadge;")(React, h, request, window, document);
    const props = { runtime, t: (key) => key };
    const render = () => { let turns = 0; while (dirty) { if (++turns > 20) throw Error("attention fixture render loop"); dirty = false; cursor = 0; effects = []; tree = Badge(props); for (const effect of effects) effect(); } return tree; };
    render();
    return { runtime, requests, timers, active, revisions, render, session(value) { current = value; }, scope(value) { permitted = value; for (const fn of [...revisions]) fn(); render(); }, tick() { const poll = timers.values().next().value; if (!poll) throw Error("attention poll missing"); poll(); }, async reply(index, label) { const item = requests[index]; if (!item) throw Error("attention request missing: " + index); item.resolve({ ok: true, total: 1, items: [{ session_id: item.args.session, label, status: "waiting", reason: "", needs: [] }], pending_coverage: 0 }); await new Promise(setImmediate); return render(); }, open() { nodes(render()).find((node) => node.props?.className?.startsWith("dshpp-attn-pill"))?.props.onKeyDown({ key: "Enter", preventDefault() {} }); return render(); }, dispose() { for (const cell of cells) cell.cleanup?.(); return timers.size === 0 && active.size === 0 && revisions.size === 0 && [...listeners.values()].every((set) => set.size === 0); } };
  };
  {
    const view = setup(); check(view.requests[0]?.args.session === "session-A", "角标首请求绑定 session A");
    view.session("session-B"); await view.reply(0, "late-A");
    check(view.render() === null, "当前已切到仍 allowed 的 B 时，迟到 A 响应不显示");
    view.tick(); check(view.requests[1]?.args.session === "session-B", "后续轮询读取当前 B，而非闭包中的 A");
    await view.reply(1, "current-B"); check(labels(view.open()) === "current-B", "B 的有效响应仍正常显示");
    check(view.dispose(), "跨会话用例卸载清理 listener 与 timer");
  }
  {
    const view = setup(); view.tick(); await view.reply(1, "fresh-A"); view.open(); await view.reply(0, "old-A");
    check(labels(view.render()) === "fresh-A", "同会话旧请求迟到不能覆盖较新响应"); check(view.dispose(), "乱序用例卸载清理 listener 与 timer");
  }
  {
    const view = setup(); await view.reply(0, "old-scope"); check(labels(view.open()) === "old-scope", "scope 回归先显示旧范围数据");
    view.tick(); view.scope(false);
    check(view.render() === null && view.requests.length === 2 && view.timers.size === 0, "scope-only 撤销立即清空旧数据并停止轮询");
    await view.reply(1, "late-old-scope"); check(view.render() === null, "撤销前 pending 响应失效");
    view.scope(true); check(view.requests.length === 3 && view.timers.size === 2, "scope-only 恢复立即重新请求且不重复轮询");
    await view.reply(2, "fresh-scope"); check(labels(view.render()) === "fresh-scope", "恢复后显示新范围数据");
    view.scope(true); check(view.render() === null && view.requests.length === 4 && view.timers.size === 2, "allowed 未变的 revision 同样清旧数据并 refetch");
    await view.reply(3, "still-allowed-fresh"); check(labels(view.render()) === "still-allowed-fresh", "allowed 未变时的新响应可显示");
    check(view.dispose(), "scope 回归卸载清理 active/revision/DOM listener 与 timer");
  }
  { const view = setup(true); check(view.requests.length === 0 && view.timers.size === 0 && view.render() === null, "runtime 缺 revision API 时保持 fail-closed"); check(view.dispose(), "不完整 runtime 卸载无残留"); }
  {
    const initial = { draft_namespace: "attention-scope", preset_mode: "allowlist", include_presets: ["picked", "other"] };
    const runtime = createSourceRuntime(initial); const view = setup(false, runtime);
    await view.reply(0, "cached"); check(labels(view.open()) === "cached", "真实 runtime no-op 用例先渲染缓存数据");
    const before = runtime.revision();
    runtime.update({ ...initial, include_presets: ["other", "picked"] }); view.render();
    check(runtime.revision() === before + 1 && view.requests.length === 1 && labels(view.render()) === "cached" && view.timers.size === 2, "同内容新数组 no-op update 不清数据、不重置轮询、不 refetch");
    const beforeScope = view.requests.length;
    runtime.update({ ...initial, include_presets: ["picked"] }); view.render();
    check(view.requests.length === beforeScope + 1 && view.render() === null && view.timers.size === 2, "真实 scope change 只 refetch 一次且清除旧 badge");
    await view.reply(view.requests.length - 1, "new-scope");
    const beforeActive = view.requests.length;
    runtime.update({ ...initial, enabled: false, include_presets: ["other"] }); view.render();
    check(!runtime.active() && view.render() === null && view.requests.length === beforeActive && view.timers.size === 0, "active-off 加排除 scope 后清空旧 badge 且不触发 revision refetch");
    runtime.update({ ...initial, enabled: true, include_presets: ["other"] }); view.render();
    check(runtime.active() && !runtime.allowed("session-A") && view.render() === null && view.requests.length === beforeActive && view.timers.size === 0, "active-on 保持排除 scope 时不复活缓存、不重启轮询或请求");
    check(view.dispose(), "真实 runtime no-op/edge 用例卸载停止 timer");
  }
}
if (RUNTIME_SOURCE_ONLY) {
  await attentionRuntimeRegressions();
  console.log("Attention runtime 源码回归：" + pass + " 通过 / " + fails.length + " 失败");
  process.exit(fails.length ? 1 : 0);
}

const panel = read(PANEL);
const rt = read(RT);
// 1.8.19 起词表以 ...panelZh 展开；测试只消费 Plus 注入的 rt.* 键。
const zhDictionary = new Function("panelZh", rt.match(/var zh = \{[\s\S]*?\n\};/)[0] + "\nreturn zh;")({});
const enDictionary = new Function("panelEn", rt.match(/var en = \{[\s\S]*?\n\};/)[0] + "\nreturn en;")({});
const testTranslate = (key, params = {}) => (zhDictionary[key] || key)
  .replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match);
const attentionKeys = [
  "rt.attention.status.waiting", "rt.attention.status.ready", "rt.attention.status.blocked",
  "rt.attention.status.failed", "rt.attention.status.progress", "rt.attention.prompt.intro",
  "rt.attention.prompt.item", "rt.attention.prompt.reason", "rt.attention.prompt.needs",
  "rt.attention.list.separator",
  "rt.attention.prompt.pending", "rt.attention.dialog.title", "rt.attention.count",
  "rt.attention.pending.note", "rt.attention.action.agents", "rt.attention.action.fill",
  "rt.attention.snooze.urgent", "rt.attention.snooze.normal", "rt.attention.feedback.filled",
  "rt.attention.feedback.copied", "rt.attention.feedback.copyFailed", "rt.attention.pill.waiting",
  "rt.attention.pill.pending", "rt.attention.title.snoozed", "rt.attention.title.open",
];
const translateAttention = (locale) => {
  const dictionary = locale === "en" ? enDictionary : zhDictionary;
  return (key, params = {}) => (dictionary[key] || key)
    .replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match);
};
ok(JSON.stringify(Object.keys(zhDictionary).filter((key) => key.startsWith("rt.attention.")).sort()) === JSON.stringify(attentionKeys.slice().sort())
  && JSON.stringify(Object.keys(enDictionary).filter((key) => key.startsWith("rt.attention.")).sort()) === JSON.stringify(attentionKeys.slice().sort()),
"zh/en 字典为常驻 AttentionBadge 提供相同的双语文案键");

/** 从源码里切出 `const NAME = (...) => { ... }` 的函数体（花括号配对，不重写）。 */
function sliceArrow(src, name) {
  const at = src.indexOf("const " + name + " = ");
  if (at < 0) return null;
  const bodyStart = src.indexOf("=>", at);
  const braceAt = src.indexOf("{", bodyStart);
  if (bodyStart < 0 || braceAt < 0) return null;
  let depth = 0;
  for (let i = braceAt; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(at, i + 1) + ";";
    }
  }
  return null;
}

/** 切出 `function NAME(...) { ... }`。 */
function sliceFunction(src, name) {
  const at = src.indexOf("function " + name + "(");
  if (at < 0) return null;
  const braceAt = src.indexOf("{", at);
  let depth = 0;
  for (let i = braceAt; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  return null;
}

// ── 1. 角标存在且挂在 shell.overlay 上 ──────────────────────────────
const badgeFn = sliceFunction(panel, "AttentionBadge");
ok(badgeFn !== null, "面板产物里有 AttentionBadge 组件");

const overlays = sliceFunction(panel, "PanelOverlays");
ok(overlays !== null && overlays.includes("h(AttentionBadge"), "角标挂在 PanelOverlays 里（不是某个页签内部）");
ok(overlays !== null && overlays.includes("h(EnvAdaptSendGate, { runtime })"), "PanelOverlays 保留 EnvAdaptSendGate 并传入 runtime");
if (overlays) {
  const h = (tag, props, ...kids) => ({ tag, props: props || {}, kids });
  const Attention = () => null;
  const EnvAdapt = () => null;
  const CompactionNotice = () => null;
  const Overlay = new Function("h", "import_react", "useDock", "useCompactNotice", "base_default", "PURGE_CSS", "useT",
    "WelcomeNotice", "EnvAdaptSendGate", "AuthGate", "AttentionBadge", "CompactionGuardNotice", overlays + "; return PanelOverlays;")(
    h, { default: { Fragment: "Fragment" } }, () => ({ authOpen: false }), () => true, "", "", () => "t", () => null, EnvAdapt, () => null, Attention, CompactionNotice,
  );
  const localeSeat = (key) => key;
  const overlayRuntime = { sentinel: "runtime-seat" };
  const overlayTree = Overlay({ t: localeSeat, runtime: overlayRuntime });
  const badgeNode = overlayTree.kids.find((node) => node?.tag === Attention);
  const gateNode = overlayTree.kids.find((node) => node?.tag === EnvAdapt);
  ok(badgeNode?.props.t === localeSeat, "shell.overlay 的 locale seat 传到 AttentionBadge");
  ok(badgeNode?.props.runtime === overlayRuntime, "shell.overlay 将同一 runtime 传到 AttentionBadge");
  ok(gateNode?.props.runtime === overlayRuntime, "shell.overlay 将同一 runtime 传到 EnvAdaptSendGate");
}
ok(/id: \"dsh-purge-panel-overlays\",\s*order: 60,\s*locale: NS/.test(panel),
  "shell.overlay 插槽声明 locale namespace，切换时重渲染 t seat");

// shell.overlay 的注册必须还在 —— 挂载点消失等于角标永不渲染
ok(panel.includes('name: "shell.overlay"') && panel.includes("id: \"dsh-purge-panel-overlays\""),
  "shell.overlay 注册仍在（角标的宿主插槽）");

// ── 2. 角标的行为约束 ───────────────────────────────────────────────
if (badgeFn) {
  ok(badgeFn.includes('op: "attention"'), "角标读的是 attention op");
  ok(badgeFn.includes("const session = readSession()") && badgeFn.includes('attnApi({ op: "attention", session, limit: 5 })'), "带 session：按本会话绑定的靶标算，不落到全局指针");
  ok(badgeFn.includes("limit: 5"), "只取前 5 条：角标是提示，不是队列全量");
  ok(!badgeFn.includes("attentionAck"), "角标不自动收口（收口必须由人决定）");
  ok(badgeFn.includes("document.hidden"), "后台标签页不轮询");
  ok(badgeFn.includes("visibilitychange"), "切回前台立刻补一次");
  ok(panel.includes("ATTN_POLL_MS = 30000"), "轮询间隔 30 秒");
  ok(panel.includes("ATTN_SNOOZE_URGENT_MS = 3 * 60 * 1000"), "受阻/失败时「稍后」只压 3 分钟");
  ok(panel.includes("ATTN_SNOOZE_MS = 10 * 60 * 1000"), "普通「稍后」压 10 分钟");
  ok(badgeFn.includes("if (!r || r.ok === false) return"), "读取失败保留旧队列，不清空成「没人等」");
  ok(badgeFn.includes("hostSetDraft"), "「填入输入框」走宿主草稿入口");
  ok(badgeFn.includes("clipboard"), "拿不到草稿入口时退到剪贴板");
  ok(badgeFn.includes("setDock({ open: true, tab: \"drill\" })"), "「去智能体页」先打开演练台");
  ok(badgeFn.includes("CustomEvent(ATTN_GOTO_EVENT"), "再发一次跳页事件");
  ok(badgeFn.includes("setTimeout(fire, 160)"), "演练台可能还没挂载：补一枪");
  ok(badgeFn.includes("Math.abs(dx) < 4"), "拖拽有 4px 死区，点一下不会被判成拖");
  ok(badgeFn.includes("setPointerCapture"), "拖拽用 pointerCapture");
  ok(badgeFn.includes("attnWritePrefs({ pos: posRef.current })"), "位置只在抬手时落盘");
  ok(badgeFn.includes('ev.key === "Escape"'), "Esc 收起");
  // 早退必须在所有 hook 之后，否则 react 的 hook 顺序会随数据变化
  const hookIdx = badgeFn.lastIndexOf("useEffect");
  const earlyIdx = badgeFn.indexOf("if (!total && !pending) return null");
  ok(hookIdx >= 0 && earlyIdx > hookIdx, "空队列早退在全部 hook 之后（hook 顺序稳定）");
}

// ── 3. 跳页事件两端都在 ─────────────────────────────────────────────
ok(rt.includes("addEventListener('dsh-purge-plus:goto-tab'"), "演练台（独立窗口）监听跳页事件");
ok(panel.includes("addEventListener('dsh-purge-plus:goto-tab'"), "演练台（面板内嵌）监听跳页事件");

// ── 4. attnPromptText 真值 ─────────────────────────────────────────
const promptAt = panel.indexOf("const attnPromptText = ");
const helperAt = panel.lastIndexOf("const attnStatus = ", promptAt);
const promptSrc = promptAt >= 0 && helperAt >= 0 ? panel.slice(helperAt, promptAt) + sliceArrow(panel, "attnPromptText") : null;
ok(promptSrc !== null, "能从产物里切出 needs helper 与 attnPromptText");
if (promptSrc) {
  const ATTN_STATUS = { waiting: "等解答", ready: "等验收", blocked: "受阻", failed: "失败", progress: "在跑" };
  const attnName = (it) => it.label || it.role || String(it.session_id || "");
  const fn = new Function("ATTN_STATUS", "testTranslate", promptSrc + " return attnPromptText;")(ATTN_STATUS, testTranslate);

  const text = fn([
    { session_id: "s-1", label: "外网扫描", status: "waiting", reason: "缺 VPN 凭证", needs: ["vpn", "账号"] },
    { session_id: "s-2", role: "host-agent", status: "blocked", reason: "", needs: [] },
  ], 3, testTranslate);

  ok(text.startsWith("以下子智能体在等我的答复"), "开头是给人看的一句交代");
  ok(text.includes("1. [等解答] 外网扫描：缺 VPN 凭证；需要：vpn、账号"), "逐条：序号 + 状态 + 名称 + 原因 + 需要");
  ok(text.includes("2. [受阻] host-agent"), "没有 reason/needs 时不留下空括号");
  ok(!text.includes("null") && !text.includes("undefined"), "缺字段不会漏成 null/undefined");
  ok(text.includes("另有 3 个覆盖度缺口待派单"), "缺口单独一行，不与「在等」混为一谈");

  const empty = fn([], 0, testTranslate);
  ok(empty.split("\n").length === 1, "队列与缺口都为空时只留一句开头，不堆空行");
}

// ── 5. 四项同在性守卫 ──────────────────────────────────────────────
// ② 态势首页：每一路取数都必须自带降级，任何一路挂掉不能让首页整块红掉
const overview = sliceFunction(rt, "OverviewTab");
ok(overview !== null, "演练台有 OverviewTab");
if (overview) {
  /* R38：降级方式从「.catch → null」改成「失败也留标记」。
     旧写法让「查询失败」和「真的是 0」渲染成同一个样子 —— attention 一挂，
     首页就写「没有人等，也没有缺口：这一轮打完了」。现在断言的是新契约：
     六路都走 grab()，且失败标记必须被渲染出来。 */
  const grabs = (overview.match(/grab\(\{ op:/g) || []).length;
  ok(grabs === 6, "态势首页六路取数都走统一失败标记（实测 " + grabs + " 处）");
  ok(overview.includes("{ __dshFailed: name }"), "失败一路留下可识别标记，不与空数据混同");
  ok(overview.includes("failed.attention"), "「在等谁」查不出来时明说，不写成「打完了」");
  ok(overview.includes("failed.snapshot"), "规模统计查不出来时不渲染成 0");
  ok(overview.includes("if (!engagement)"), "没有靶标时给出去建靶标的提示，不是空白页");
  ok(overview.includes("coverage_available === false"), "覆盖度引擎不可用时明说，不把「看不到」说成「没有」");
}
ok(panel.includes("OverviewTab"), "面板产物也有态势首页");
const buildSrc = read(path.join(ROOT, "scripts", "build.mjs"));
const overviewDispatchAt = buildSrc.indexOf('what: "态势首页分发（面板内嵌版）"');
const overviewDispatchEnd = buildSrc.indexOf("\n  },", overviewDispatchAt);
ok(overviewDispatchAt >= 0 && overviewDispatchEnd > overviewDispatchAt
  && buildSrc.slice(overviewDispatchAt, overviewDispatchEnd).includes("onRefresh: () => setRefreshKey((k) => k + 1)"),
"Panel 将首页刷新键接到总览页，情报更新后触发六路重读");
const builtOverviewAt = panel.indexOf("body = h2(OverviewTab, {");
const builtOverviewEnd = panel.indexOf("});", builtOverviewAt);
ok(builtOverviewAt >= 0 && builtOverviewEnd > builtOverviewAt
  && panel.slice(builtOverviewAt, builtOverviewEnd).includes("onRefresh: () => setRefreshKey((k) => k + 1)"),
"构建产物总览分发保留局部刷新回调");

// ③ 分组导航：6 组 + 二级页签 + 键盘漫游 + 组级红点
for (const [key, zh, en] of [
  ["rt.group.overview", "工作总览", "Overview"],
  ["rt.group.assets", "资产台账", "Assets"],
  ["rt.group.collaboration", "协同进度", "Collaboration"],
  ["rt.group.results", "成果与报告", "Results & reports"],
  ["rt.group.resources", "资源中心", "Resources"],
  ["rt.group.settings", "环境与设置", "Environment & settings"],
]) {
  ok(zhDictionary[key] === zh && enDictionary[key] === en, "分组导航含中英文文案：" + key);
}
ok(rt.includes("navigateGroupKey"), "分组支持方向键/Home/End");
ok(rt.includes("groupHasUnread"), "组级红点按组内未读算");
ok(rt.includes("aria-selected"), "分组按钮带 aria-selected");
ok(panel.includes("TAB_GROUPS"), "面板产物也有分组导航");

// ④ 站内全屏：钩子 + Esc + CSS 铺满兜底
ok(rt.includes("useWorkbenchFullscreen"), "站内全屏钩子在位");
ok(rt.includes("FULL_REQUEST_EVENT"), "全屏请求事件在位");
ok(rt.includes("requestFullscreen"), "接原生 Fullscreen API");
ok(panel.includes("useWorkbenchFullscreen"), "面板产物也有站内全屏");

// ── 6. 不许出现的东西 ──────────────────────────────────────────────
ok(!panel.includes("__dshPurgeAttentionGo"), "没有退回全局函数式跳页（两个 dock 实例会互相覆盖）");
ok(!/op: "attentionAck"[^}]*\}\s*\)\s*\.then\(\(\)\s*=>\s*\{\}\)/.test(panel), "没有「读了就收口」的自动确认");


// ── 7. 真渲染冒烟：把角标从产物里整段切出来跑一遍 ──────────────────
// 前面那些断言都还是「源码里有这句话」。这一段是把 `const ATTN_* ... function AttentionBadge`
// 整块从产物里切出来，配上假的 React / api / DOM 真跑一次 render，检查输出树里
// 到底有没有那几个字。挂载点对了、文案错了，用户看到的仍然是个坏角标。
{
  const start = panel.indexOf("const ATTN_LS_KEY");
  const end = panel.indexOf("function PanelOverlays(");
  ok(start > 0 && end > start, "能从产物里切出角标整段（常量 + 组件）");

  if (start > 0 && end > start) {
    const block = panel.slice(start, end);
    const sourceSnippet = read(path.join(ROOT, "overlay", "snippets", "attention-badge.js"));
    const makeReact = (states, options = {}) => {
      let i = 0;
      return {
        Fragment: "Fragment",
        useState: (init) => {
          const index = i++;
          const v = index < states.length ? states[index] : (typeof init === "function" ? init() : init);
          return [v, (next) => {
            states[index] = typeof next === "function" ? next(states[index]) : next;
          }];
        },
        useEffect: (effect) => { if (options.runEffects) { const cleanup = effect(); if (typeof cleanup === "function") options.cleanups?.push(cleanup); } },
        useRef: (v) => ({ current: v }),
      };
    };
    const render = (states, options = {}, componentSource = block) => {
      const R = makeReact(states, options);
      const h2 = (tag, props, ...kids) => ({ tag, props: props || {}, kids: kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false) });
      const store = new Map();
      const win = {
        localStorage: {
          getItem: (k) => (store.has(k) ? store.get(k) : null),
          setItem: (k, v) => { store.set(k, String(v)); },
        },
        innerWidth: 1200, innerHeight: 800,
        setInterval: () => 0, clearInterval: () => {},
        setTimeout: options.setTimeout || (() => 0), clearTimeout: options.clearTimeout || (() => {}),
        setInterval: options.setInterval || (() => 0), clearInterval: options.clearInterval || (() => {}),
        dispatchEvent: () => true,
      };
      const doc = options.document || { hidden: false, addEventListener: () => {}, removeEventListener: () => {} };
      const factory = new Function(
        /* 两套方言都给：片段插在演练台 IIFE 里用 import_react2/h2/api，
           插在面板顶层用 import_react/h/apiUrl。夹具给全，才测的是行为而不是位置。 */
        "React", "import_react", "import_react2", "h", "h2", "apiUrl", "api",
        "currentSessionId", "host2", "hostSetDraft", "setDock", "legacyDrafts", "redteamApiRequest",
        "window", "document", "navigator", "CustomEvent", "fetch", "setTimeout",
        componentSource + "\nreturn AttentionBadge;",
      );
      const Badge = factory(
        R, { default: R }, { default: R }, h2, h2,
        () => Promise.resolve(null), () => Promise.resolve(null),
        () => "sess-1", {}, () => options.draftWritable === true, () => {}, options.legacyDrafts || { hostSessions: () => ({}), currentSessionId: () => "sess-1", hostSetDraft: () => options.draftWritable === true }, options.redteamApiRequest || (() => Promise.resolve(null)),
        win, doc, options.navigator || { clipboard: { writeText: options.writeClipboard || (() => {}) } },
        function CustomEvent() {}, () => Promise.resolve({ json: () => Promise.resolve(null) }), win.setTimeout,
      );
       return Badge({ t: options.t || translateAttention(options.locale || "zh"), runtime: options.runtime });
    };
    const texts = (node, acc = []) => {
      if (node === null || node === undefined) return acc;
      if (typeof node === "string" || typeof node === "number") { acc.push(String(node)); return acc; }
      if (Array.isArray(node)) { node.forEach((n) => texts(n, acc)); return acc; }
      if (node.kids) node.kids.forEach((n) => texts(n, acc));
      return acc;
    };
    const flat = (node) => texts(node).join("|");
    const firstNode = (node, predicate) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) { for (const child of node) { const hit = firstNode(child, predicate); if (hit) return hit; } return null; }
      if (predicate(node)) return node;
      for (const child of node.kids || []) { const hit = firstNode(child, predicate); if (hit) return hit; }
      return null;
    };

    const items = [
      { session_id: "s-1", label: "外网扫描", status: "waiting", reason: "缺 VPN 凭证", needs: ["vpn"] },
      { session_id: "s-2", role: "host-agent", status: "blocked", reason: "", needs: [] },
    ];
    const data = { ok: true, total: 2, items, pending_coverage: 1, note: "按「最需要人」排序" };

    /* 收起态：只有胶囊 */
    const closed = render([data, false, 0, null, "", Date.now()]);
    ok(closed !== null, "有队列时渲染出节点（不是 null）");
    const closedText = flat(closed);
    ok(closedText.includes("2") && closedText.includes("人在等"), "收起态显示「2 人在等」");
    ok(!closedText.includes("现在在等谁"), "收起态不展开卡片");

    /* 展开态：卡片 + 三条动作 */
    const opened = render([data, true, 0, null, "", Date.now()]);
    const openText = flat(opened);
    ok(openText.includes("现在在等谁"), "展开态出现卡片标题");
    ok(openText.includes("外网扫描") && openText.includes("host-agent"), "展开态逐条列出在等的会话");
    ok(openText.includes("缺 VPN 凭证"), "展开态显示卡住的原因");
    ok(openText.includes("去智能体页") && openText.includes("填入输入框"), "展开态有两条动作按钮");
    ok(openText.includes("稍后 3 分钟"), "有受阻项时「稍后」是 3 分钟（不是 10 分钟）");
    ok(openText.includes("另有 1 个覆盖度缺口"), "缺口单独提示");
    const englishOpen = render([data, true, 0, null, "", Date.now()], { locale: "en" });
    const englishOpenText = flat(englishOpen);
    const englishDialog = firstNode(englishOpen, (node) => node.props?.role === "dialog");
    const englishPill = firstNode(englishOpen, (node) => node.props?.className?.includes("dshpp-attn-pill"));
    ok(englishDialog?.props["aria-label"] === "Who is waiting now" && englishOpenText.includes("2 items"),
      "英文展开态本地化 dialog aria-label 与队列计数");
    ok(englishOpenText.includes("Waiting for an answer") && englishOpenText.includes("Blocked"),
      "英文状态标签跟随 locale");
    ok(englishOpenText.includes("There are 1 additional coverage gaps; an empty queue does not mean all checks are complete."),
      "英文覆盖度缺口说明跟随 locale");
    ok(englishOpenText.includes("Open agents") && englishOpenText.includes("Fill input") && englishOpenText.includes("Snooze 3 minutes"),
      "英文动作与稍后时长跟随 locale");
    ok(englishPill?.props.title === "Open to see who is waiting; drag to move" && englishOpenText.includes("waiting"),
      "英文胶囊 tooltip 与等待后缀跟随 locale");
    ok(englishOpenText.includes("按「最需要人」排序"), "API 返回的动态 note 保持原文");

    /* 只有缺口、没有人在等：角标仍然出现，但不假装「有人在等」 */
    const gapOnly = render([{ ok: true, total: 0, items: [], pending_coverage: 3, note: "" }, false, 0, null, "", Date.now()]);
    const gapText = flat(gapOnly);
    ok(gapText.includes("缺口待派"), "只有缺口时提示「缺口待派」");
    ok(!gapText.includes("人在等"), "只有缺口时不说「人在等」");
    const englishGap = flat(render([{ ok: true, total: 0, items: [], pending_coverage: 3, note: "" }, false, 0, null, "", Date.now()], { locale: "en" }));
    ok(englishGap.includes("gaps to assign") && !englishGap.includes("waiting"), "英文仅缺口状态使用本地化标签");

    /* 全空：不渲染任何东西（不能在屏幕上留一个 0） */
    const empty = render([{ ok: true, total: 0, items: [], pending_coverage: 0, note: "" }, false, 0, null, "", Date.now()]);
    ok(empty === null, "队列与缺口都空时返回 null，不占屏幕");

    /* 数据还没到时也不能崩 */
    const noData = render([null, false, 0, null, "", Date.now()]);
    ok(noData === null, "首次取数未回时返回 null（不渲染 0）");

    // 本节直接跑 overlay 原片段；上面的产物回归不变，不代表 dist 已重建。
    const findAction = (node, label) => {
      if (!node || typeof node !== "object") return null;
      if (node.tag === "button" && flat(node) === label) return node;
      for (const child of node.kids || []) {
        const found = findAction(child, label);
        if (found) return found;
      }
      return null;
    };
    const clickFill = (options) => {
      const states = [data, true, 0, null, "", Date.now()];
      const tree = render(states, options, sourceSnippet);
      const action = findAction(tree, translateAttention(options.locale || "zh")("rt.attention.action.fill"));
      ok(action && typeof action.props.onClick === "function", "源码用例通过可见「填入输入框」动作触发");
      return { states, result: action?.props.onClick() };
    };
    const feedback = (states, options = {}) => {
      const tree = render(states, options, sourceSnippet);
      const msg = tree.kids.flatMap((n) => n.kids || []).find((n) => n.props?.role === "dialog")
        ?.kids.find((n) => n.props?.className === "dshpp-attn-msg");
      return msg ? flat(msg) : "";
    };

    console.log("[8] FE-1 源码行为：剪贴板拒绝时不报告复制成功");
    {
      const unhandled = [];
      let state;
      const onUnhandled = (error) => unhandled.push(error);
      process.on("unhandledRejection", onUnhandled);
      try {
        const clicked = clickFill({
          writeClipboard: () => Promise.reject(new Error("clipboard permission denied")),
        });
        state = clicked.states;
        await Promise.resolve(clicked.result).catch((error) => unhandled.push(error));
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.removeListener("unhandledRejection", onUnhandled);
      }
      ok(feedback(state) === "当前会话不可写，也没拿到剪贴板权限", "剪贴板 Promise 拒绝后显示失败反馈");
      ok(unhandled.length === 0, "剪贴板 Promise 拒绝被处理，没有未处理 rejection");
    }

    {
      let finish;
      let copied = "";
      const clicked = clickFill({ writeClipboard: (text) => {
        copied = text;
        return new Promise((resolve) => { finish = resolve; });
      } });
      ok(feedback(clicked.states) === "", "剪贴板 Promise 未完成时不抢报成功");
      finish();
      await clicked.result;
      ok(feedback(clicked.states) === "当前会话不可写，已复制到剪贴板", "剪贴板写入成功后才显示复制成功");
      ok(copied.includes("1. [等解答] 外网扫描：缺 VPN 凭证；需要：vpn") && copied.includes("另有 1 个覆盖度缺口待派单。"),
        "剪贴板得到真实待答复条目和覆盖度缺口");
    }

    for (const [name, options] of [
      ["同步抛错", { writeClipboard: () => { throw new Error("clipboard unavailable"); } }],
      ["API 缺失", { navigator: {} }],
    ]) {
      const clicked = clickFill(options);
      await clicked.result;
      ok(feedback(clicked.states) === "当前会话不可写，也没拿到剪贴板权限", name + "时显示原有失败反馈");
    }

    {
      let copied = false;
      const clicked = clickFill({ draftWritable: true, writeClipboard: () => { copied = true; } });
      await clicked.result;
      ok(feedback(clicked.states) === "已填入输入框（没有发出去）", "草稿入口成功仍显示填入提示");
      ok(copied === false, "草稿入口成功不触碰剪贴板");
    }
    {
      let copied = "";
      const clicked = clickFill({ locale: "en", writeClipboard: (text) => { copied = text; } });
      await clicked.result;
      ok(copied.includes("The following subagents are waiting for my reply.")
        && copied.includes("1. [Waiting for an answer] 外网扫描: 缺 VPN 凭证; needs: vpn")
        && copied.includes("More coverage gaps to assign: 1."), "英文草稿提示翻译固定框架并保留动态会话值");
      ok(feedback(clicked.states, { locale: "en" }) === "Current session is not writable; copied to clipboard",
        "英文剪贴板成功反馈跟随 locale");
    }
    {
      const clicked = clickFill({ locale: "en", draftWritable: true });
      await clicked.result;
      ok(feedback(clicked.states, { locale: "en" }) === "Added to input (not sent)", "英文草稿填入反馈跟随 locale");
    }
    {
      let active = false;
      const activeListeners = new Set();
      const requestArgs = [];
      const writes = [];
      const timers = new Map();
      const docListeners = new Map();
      const cleanups = [];
      let timerId = 0;
      const runtime = {
        active: () => active,
        allowed: (sessionId) => active && sessionId === "runtime-session",
        onActiveChange(listener) { activeListeners.add(listener); return () => activeListeners.delete(listener); },
        onRevisionChange() { return () => {}; },
        drafts: {
          hostSessions: () => ({ runtime: true }),
          currentSessionId: () => "runtime-session",
          hostSetDraft(sessionId, text) { writes.push({ sessionId, text }); return true; },
        },
      };
      const data = { ok: true, total: 1, items: [{ session_id: "runtime-session", label: "runtime target", status: "waiting", reason: "", needs: [] }], pending_coverage: 0, note: "" };
      const doc = { hidden: false, addEventListener(name, fn) { (docListeners.get(name) || docListeners.set(name, new Set()).get(name)).add(fn); }, removeEventListener(name, fn) { docListeners.get(name)?.delete(fn); } };
      const tree = render([data, true, 0, null, "", Date.now()], {
        runtime, runEffects: true, cleanups, document: doc,
        setInterval: (fn) => { const id = ++timerId; timers.set(id, fn); return id; },
        clearInterval: (id) => timers.delete(id),
        redteamApiRequest: (req) => { requestArgs.push(req); return Promise.resolve({ ok: true, total: 1, items: data.items, pending_coverage: 0, note: "" }); },
      }, sourceSnippet);
      const fill = findAction(tree, translateAttention("zh")("rt.attention.action.fill"));
      ok(fill && timers.size === 0 && requestArgs.length === 0, "inactive runtime 不发角标请求、不创建轮询");
      active = true; for (const listener of activeListeners) listener(true);
      await Promise.resolve();
      ok(requestArgs.length === 1 && requestArgs[0].session === "runtime-session" && timers.size === 2, "runtime resume 用本实例 session 请求并启动两条 30s timer", { requestArgs, timers: timers.size });
      await fill?.props.onClick?.();
      ok(writes.length === 1 && writes[0].sessionId === "runtime-session", "runtime active/allowed 时只向本实例草稿写入", writes);
      active = false; for (const listener of activeListeners) listener(false);
      await fill?.props.onClick?.();
      ok(writes.length === 1 && timers.size === 0, "runtime paused 后停止轮询并拒绝草稿写入", { writes: writes.length, timers: timers.size });
      active = true; for (const listener of activeListeners) listener(true);
      await Promise.resolve();
      ok(requestArgs.length === 2 && timers.size === 2, "runtime resume cleanup 后重新启动轮询", { requests: requestArgs.length, timers: timers.size });
      for (const cleanup of cleanups) cleanup();
      ok(activeListeners.size === 0 && timers.size === 0 && [...docListeners.values()].every((set) => set.size === 0), "卸载 cleanup 移除 runtime listener、timer 与 document listener");
    }
    {
      let writes = 0; let copied = 0; let requests = 0;
      const badRuntime = { active: () => true, allowed: () => true, onActiveChange: () => () => {}, drafts: null };
      const legacyDrafts = { hostSessions: () => { throw new Error("legacy host must not be read"); }, currentSessionId: () => { throw new Error("legacy session must not be read"); }, hostSetDraft: () => { writes++; return true; } };
      const states = [data, true, 0, null, "", Date.now()];
      const tree = render(states, { runtime: badRuntime, legacyDrafts, writeClipboard: () => { copied++; }, redteamApiRequest: () => { requests++; return Promise.resolve({ ok: true }); } }, sourceSnippet);
      const fill = findAction(tree, translateAttention("zh")("rt.attention.action.fill"));
      await fill?.props.onClick?.();
      ok(writes === 0 && copied === 0 && requests === 0, "runtime 存在但 drafts 丢失时不回落 singleton、不请求、不写草稿/剪贴板", { writes, copied, requests });
    }

    console.log("[9] FE-3 Panel 渲染：snapshot 失败后知识库/环境/技能页仍可访问");
    const panelSource = sliceFunction(rt, "Panel");
    ok(panelSource !== null, "从构建产物切出真实 Panel 函数");
    if (panelSource) {
      // 从 Panel 入口观察状态/effect/导航；资产竞态用例连接完整真实 AssetsTab，其余子页为标记桩。
      // fake React 仅模拟本用例所需挂卸载，不代表浏览器、DOM、CSS 或子页完整验收。
      const renderPanel = async (tab, snapshotMode, options = {}) => {
        const panelHooks = [];
        let hooks = panelHooks;
        let assetHooks = null;
        let assetsRendered = false;
        let uiState = { open: true, tab };
        let hookIndex = 0;
        let effects = [];
        let dirty = false;
        const React = {
          useState(init) {
            const i = hookIndex++;
            if (!hooks[i]) hooks[i] = { kind: "state", value: typeof init === "function" ? init() : init };
            const ownHooks = hooks;
            const set = (next) => {
              const value = typeof next === "function" ? next(ownHooks[i].value) : next;
              if (!Object.is(value, ownHooks[i].value)) { ownHooks[i].value = value; dirty = true; }
            };
            return [hooks[i].value, set];
          },
          useRef(init) {
            const i = hookIndex++;
            if (!hooks[i]) hooks[i] = { kind: "ref", value: { current: init } };
            return hooks[i].value;
          },
          useEffect(fn, deps) {
            const i = hookIndex++;
            const prev = hooks[i];
            const changed = !prev || !deps || deps.length !== prev.deps.length || deps.some((v, n) => v !== prev.deps[n]);
            if (changed) {
              const effect = { kind: "effect", deps: deps ? [...deps] : [], cleanup: prev && prev.cleanup };
              hooks[i] = effect;
              effects.push(() => {
                if (typeof effect.cleanup === "function") effect.cleanup();
                effect.cleanup = fn();
              });
            }
          },
          useCallback(fn) { hookIndex++; return fn; },
        };
        const h = (tag, props, ...kids) => {
          const children = kids.flat(10).filter((x) => x !== null && x !== undefined && x !== false);
          return { tag, props: Object.assign({}, props || {}, children.length ? { children: children.length === 1 ? children[0] : children } : {}), kids: children };
        };
        const requests = [];
        const api = (req) => {
          requests.push(req);
          const overridden = options.reply?.(req);
          if (overridden !== undefined) return Promise.resolve(overridden);
          if (req.op === "bootstrap" && snapshotMode === "bootstrap-error") return Promise.resolve({ ok: false, error: "fixture bootstrap failed" });
          if (req.op === "bootstrap") return Promise.resolve({ ok: true, current: "fixture-target", engagements: [{ id: "fixture-target", name: "fixture" }, { id: "fixture-next", name: "fixture-next" }] });
          if (req.op === "snapshot") return snapshotMode === "reject" ? Promise.reject(new Error("fixture snapshot rejected")) : Promise.resolve({ ok: false, error: "fixture snapshot failed" });
          if (req.op === "consoleDigest") return Promise.resolve({ ok: true, sections: {} });
          return Promise.resolve({ ok: true });
        };
        const listeners = new Map();
        const win = {
          localStorage: { getItem: () => null, setItem: () => {} },
          innerWidth: 1200, innerHeight: 800,
          setInterval: () => 1, clearInterval: () => {},
          addEventListener: (name, fn) => listeners.set(name, fn),
          removeEventListener: (name) => listeners.delete(name),
          dispatchEvent: () => true,
        };
        const page = (name) => () => h("div", { "data-panel-page": name }, name + " page");
        const bindings = {
          import_react2: { default: React }, h2: h, api, useUI: () => uiState, useT: () => testTranslate,
          setUI: (next) => { uiState = { ...uiState, ...next }; dirty = true; }, loadRtGeom: () => ({ x: 0, y: 0, w: 480, h: 640 }),
          clampRtGeom: (g) => g, RT_GEOM_KEY: "fixture-geom",
          useWorkbenchFullscreen: () => ({ expanded: false, enter: () => Promise.resolve(), exit: () => Promise.resolve() }),
          isFullWindow: () => false, FULL_REQUEST_EVENT: "fixture-fullscreen",
          currentSessionId: () => "", host2: null, window: win,
          loadUnread: () => ({}), saveUnread: () => {}, digestHasNew: () => false,
          clickable: (onClick, extra) => Object.assign({ onClick }, extra || {}),
          KnowledgeTab: page("knowledge"), EnvTab: page("env"), SkillsTab: page("skills"),
          AssetsTab: page("assets"), SessionTab: page("sessions"), VersionBar: page("version"),
          RtBoundary: ({ children }) => h("div", { "data-rt-boundary": true }, children),
          __dshppTrText: (s) => s,
        };
        const panelRuntime = options.runtime || {
          active: () => true,
          allowed: () => true,
          onActiveChange: () => () => {},
          onRevisionChange: () => () => {},
          drafts: { hostSessions: () => ({}), currentSessionId: () => options.sessionId || "", hostSetDraft: () => true },
        };
        if (options.realAssets) {
          const collapseSource = rt.slice(rt.indexOf('  const COLLAPSE_KEY = '), rt.indexOf('  function Section('));
          bindings.AssetsTab = new Function("import_react2", "h2", "api", "clickable", "window",
            collapseSource + sliceFunction(rt, "AssetsTab") + "; return AssetsTab;")(bindings.import_react2, h, api, bindings.clickable, win);
        }
        const Panel = new Function(...Object.keys(bindings), panelSource + "; return Panel;")(...Object.values(bindings));
        const renderNode = (node) => {
          if (node === null || node === undefined || node === false) return null;
          if (typeof node === "string" || typeof node === "number") return String(node);
          if (Array.isArray(node)) return node.map(renderNode).filter((x) => x !== null);
          if (node && typeof node.tag === "function") {
            if (options.realAssets && node.tag === bindings.AssetsTab) {
              assetsRendered = true;
              const parentHooks = hooks;
              const parentIndex = hookIndex;
              hooks = assetHooks || (assetHooks = []); hookIndex = 0;
              try { return renderNode(node.tag(node.props || {})); }
              finally { hooks = parentHooks; hookIndex = parentIndex; }
            }
            return renderNode(node.tag(node.props || {}));
          }
          return { tag: node.tag, props: node.props || {}, kids: (node.kids || []).map(renderNode).filter((x) => x !== null) };
        };
        let nodes = [];
        const visit = (node) => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) { node.forEach(visit); return; }
          nodes.push(node);
          (node.kids || []).forEach(visit);
        };
        const render = async () => {
          for (let round = 0; round < 12; round += 1) {
            hooks = panelHooks; hookIndex = 0; effects = []; dirty = false; assetsRendered = false;
            const tree = renderNode(h(Panel, { embedded: options.embedded !== false, ...(options.sessionId ? { sessionId: options.sessionId } : {}), runtime: panelRuntime }));
            if (!assetsRendered && assetHooks) { disposeHooks(assetHooks); assetHooks = null; }
            nodes = []; visit(tree);
            for (const run of effects) run();
            await new Promise((resolve) => setImmediate(resolve));
            if (!dirty) return;
          }
          throw new Error("Panel harness 12 轮后未稳定");
        };
        const disposeHooks = (frame) => frame?.forEach((hook) => { if (typeof hook?.cleanup === "function") hook.cleanup(); });
        const dispose = () => { disposeHooks(assetHooks); disposeHooks(panelHooks); };
        await render();
        return { get nodes() { return nodes; }, requests, render, dispose };
      };

      for (const tab of ["knowledge", "env", "skills"]) {
        for (const mode of ["response-error", "reject"]) {
          const result = await renderPanel(tab, mode);
          ok(result.requests.some((req) => req.op === "snapshot" && req.engagement === "fixture-target"), tab + " / " + mode + "：Panel 发出真实靶标 snapshot 请求");
          const body = result.nodes.find((node) => node.props?.className === "rt-body");
          const boundary = body?.kids.find((node) => node.props?.["data-rt-boundary"]);
          const expectedError = mode === "reject" ? "fixture snapshot rejected" : "fixture snapshot failed";
          ok(boundary?.kids.some((node) => node.props?.["data-panel-page"] === tab), tab + " / " + mode + "：snapshot 失败后 Panel 仍渲染该页");
          ok(body?.kids.some((node) => node.props?.className === "rt-err" && node.kids?.includes(expectedError)), tab + " / " + mode + "：错误作为页签内容旁的局部提示保留");
          result.dispose();
        }
      }
      const bootstrapFailure = await renderPanel("knowledge", "bootstrap-error");
      const bootstrapBody = bootstrapFailure.nodes.find((node) => node.props?.className === "rt-body");
      ok(bootstrapBody?.kids.some((node) => node.props?.["data-rt-boundary"] && node.kids?.some((child) => child.props?.className === "rt-err" && child.kids?.includes("fixture bootstrap failed"))),
        "bootstrap 错误仍通过全局错误门闩显示");
      ok(!bootstrapFailure.requests.some((req) => req.op === "snapshot"), "bootstrap 失败时不触发靶标 snapshot");
      bootstrapFailure.dispose();

      {
        const result = await renderPanel("assets", "response-error");
        for (const label of ["资源中心", "知识库", "技能库", "环境与设置"]) {
          const tab = result.nodes.find((node) => node.props?.role === "tab" && flat(node) === label);
          ok(typeof tab?.props.onClick === "function", "快照失败后保留可点击导航：" + label);
          tab?.props.onClick();
          await result.render();
        }
        ok(result.nodes.some((node) => node.props?.["data-panel-page"] === "env"), "从失败资产页点击导航后可到环境页");
        result.dispose();
      }
      {
        let attempts = 0;
        const result = await renderPanel("knowledge", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "snapshot" && ++attempts > 1) return { ok: true, engagement: { name: "recovered-target" }, stats: { assets: 3 } };
        } });
        result.nodes.find((node) => node.tag === "button" && flat(node) === "刷新")?.props.onClick();
        await result.render();
        ok(attempts === 2, "点 Panel 刷新按钮重试 snapshot");
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "snapshot 重试成功后局部错误消失");
        ok(result.nodes.some((node) => node.props?.className === "rt-foot" && flat(node).includes("recovered-target")), "snapshot 重试成功后页脚显示新快照");
        result.dispose();
      }
      {
        let attempts = 0;
        const result = await renderPanel("knowledge", "response-error", { reply: (req) => {
          if (req.op === "snapshot" && ++attempts > 1) return { ok: true, engagement: { name: "embedded-recovered-target" }, stats: { assets: 4 } };
        } });
        const retry = result.nodes.find((node) => node.tag === "button" && flat(node) === "重试快照");
        ok(typeof retry?.props.onClick === "function", "嵌入式 Panel 在快照错误旁提供可点击重试");
        retry?.props.onClick();
        await result.render();
        ok(attempts === 2, "嵌入式重试实际重新请求 snapshot");
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "嵌入式重试成功后局部错误消失");
        ok(result.nodes.some((node) => node.props?.className === "rt-foot" && flat(node).includes("embedded-recovered-target")), "嵌入式重试成功后页脚显示新快照");
        result.dispose();
      }
      {
        const result = await renderPanel("knowledge", "response-error", { reply: (req) => {
          if (req.op === "snapshot" && req.engagement === "fixture-target") return { ok: true, engagement: { name: "old-target" }, stats: { assets: 17 } };
          if (req.op === "snapshot" && req.engagement === "fixture-next") return { ok: false, error: "fixture next snapshot failed" };
        } });
        const beforeFoot = result.nodes.find((node) => node.props?.className === "rt-foot");
        ok(beforeFoot && flat(beforeFoot).includes("old-target") && flat(beforeFoot).includes("资产 17"), "旧靶标快照成功后页脚出现旧靶标统计");
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "切换成功后当前靶标仍为新靶标");
        const body = result.nodes.find((node) => node.props?.className === "rt-body");
        const boundary = body?.kids.find((node) => node.props?.["data-rt-boundary"]);
        ok(body?.kids.some((node) => node.props?.className === "rt-err" && node.kids?.includes("fixture next snapshot failed")), "新靶标快照失败显示局部错误");
        ok(boundary?.kids.some((node) => node.props?.["data-panel-page"] === "knowledge"), "新靶标快照失败后知识页仍显示");
        const afterFoot = result.nodes.find((node) => node.props?.className === "rt-foot");
        ok(!flat(afterFoot).includes("old-target") && !flat(afterFoot).includes("资产 17"), "新靶标快照失败不显示旧靶标统计");
        result.dispose();
      }
      {
        let finishAssets;
        const pendingAssets = new Promise((resolve) => { finishAssets = resolve; });
        const result = await renderPanel("assets", "response-error", { realAssets: true, reply: (req) => {
          if (req.op === "assets") return pendingAssets;
          if (req.op === "snapshot" && req.engagement === "fixture-target") return { ok: true, engagement: { name: "old-target" }, stats: { assets: 17 } };
          if (req.op === "snapshot" && req.engagement === "fixture-next") return { ok: false, error: "fixture next snapshot failed" };
        } });
        ok(result.requests.some((req) => req.op === "assets" && req.engagement === "fixture-target"), "Panel 挂载真实 AssetsTab 并发起旧靶标资产请求");
        for (const label of ["资源中心", "知识库"]) {
          result.nodes.find((node) => node.props?.role === "tab" && flat(node) === label)?.props.onClick();
          await result.render();
        }
        ok(result.nodes.some((node) => node.props?.["data-panel-page"] === "knowledge"), "通过 Panel 导航卸载资产页并到达知识库");
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        ok(result.nodes.some((node) => node.props?.className === "rt-err" && flat(node).includes("fixture next snapshot failed")), "资产回包前保留新靶标快照失败");
        const snapshotsAtSwitch = result.requests.filter((req) => req.op === "snapshot").length;
        finishAssets({ ok: true, total: 0, items: [] });
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "卸载后旧资产回包不改变新靶标选择");
        ok(result.nodes.some((node) => node.props?.className === "rt-err" && flat(node).includes("fixture next snapshot failed")), "卸载后旧资产回包不清除新靶标错误");
        const foot = result.nodes.find((node) => node.props?.className === "rt-foot");
        ok(!flat(foot).includes("old-target") && !flat(foot).includes("资产 17"), "卸载后旧资产回包不回流旧靶标统计");
        ok(result.requests.filter((req) => req.op === "snapshot").length === snapshotsAtSwitch, "卸载后旧资产回包不再触发 snapshot");
        result.dispose();
      }
      {
        let finishAssets;
        const pendingAssets = new Promise((resolve) => { finishAssets = resolve; });
        let snapshots = 0;
        const result = await renderPanel("assets", "response-error", { realAssets: true, reply: (req) => {
          if (req.op === "assets") return pendingAssets;
          if (req.op === "snapshot") return { ok: true, engagement: { name: "mounted-target" }, stats: { assets: ++snapshots === 1 ? 17 : 18 } };
        } });
        finishAssets({ ok: true, total: 0, items: [] });
        await result.render();
        ok(snapshots === 2, "仍挂载的资产页成功回包照常刷新 Panel snapshot");
        ok(result.nodes.some((node) => node.props?.className === "rt-foot" && flat(node).includes("资产 18")), "仍挂载的资产页成功回包更新页脚统计");
        result.dispose();
      }
      for (const oldRefreshResult of ["resolve", "reject"]) {
        let bootstrapCount = 0;
        let resolveRefresh;
        let rejectRefresh;
        const pendingRefresh = new Promise((resolve, reject) => { resolveRefresh = resolve; rejectRefresh = reject; });
        const fixtureList = { ok: true, current: "fixture-target", engagements: [{ id: "fixture-target", name: "old-target" }, { id: "fixture-next", name: "new-target" }] };
        const result = await renderPanel("knowledge", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return ++bootstrapCount === 1 ? fixtureList : pendingRefresh;
          if (req.op === "snapshot" && req.engagement === "fixture-target") return { ok: true, engagement: { name: "old-target" }, stats: { assets: 17 } };
          if (req.op === "snapshot" && req.engagement === "fixture-next") return { ok: false, error: "fixture next snapshot failed" };
        } });
        result.nodes.find((node) => node.tag === "button" && flat(node) === "刷新")?.props.onClick();
        await result.render();
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        const snapshotsAtSwitch = result.requests.filter((req) => req.op === "snapshot").length;
        if (oldRefreshResult === "resolve") resolveRefresh(fixtureList);
        else rejectRefresh(new Error("fixture old refresh rejected"));
        await result.render();
        const after = result.nodes.find((node) => node.props?.className === "rt-foot");
        const body = result.nodes.find((node) => node.props?.className === "rt-body");
        const postSwitchSnapshots = result.requests.filter((req) => req.op === "snapshot").slice(snapshotsAtSwitch);
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", oldRefreshResult + " 延迟刷新不改变当前靶标");
        ok(body?.kids.some((node) => node.props?.className === "rt-err" && node.kids?.includes("fixture next snapshot failed")), oldRefreshResult + " 延迟刷新不清除新靶标错误");
        ok(!flat(after).includes("old-target") && !flat(after).includes("资产 17"), oldRefreshResult + " 延迟刷新不回流旧靶标统计");
        ok(!postSwitchSnapshots.some((req) => req.engagement === "fixture-target"), oldRefreshResult + " 延迟刷新不重新请求旧靶标快照");
        result.dispose();
      }
      {
        let finish;
        const pending = new Promise((resolve) => { finish = resolve; });
        const result = await renderPanel("knowledge", "response-error", { reply: (req) => {
          if (req.op === "snapshot") return pending;
          if (req.op === "activateEngagement") return { ok: false, error: "fixture activation failed" };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        finish({ ok: true, engagement: { name: "late-snapshot" }, stats: {} });
        await result.render();
        ok(result.nodes.some((node) => node.props?.className === "rt-err" && flat(node).includes("fixture activation failed")), "延迟 snapshot 成功不清除靶标切换失败");
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-target", "切换失败仍保留原靶标");
        result.dispose();
      }
      {
        let rejectOld;
        const pending = new Promise((_, reject) => { rejectOld = reject; });
        const result = await renderPanel("knowledge", "response-error", { reply: (req) => {
          if (req.op === "snapshot") return req.engagement === "fixture-target" ? pending : { ok: true, engagement: { name: "next-target" }, stats: {} };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        rejectOld(new Error("stale snapshot rejected"));
        await result.render();
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "旧靶标延迟 reject 被 generation 守卫丢弃");
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "旧靶标失败不影响新选择");
        result.dispose();
      }
      {
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        let archived = false;
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return archived
            ? { ok: true, current: null, engagements: [{ id: "fixture-next", name: "next-target" }] }
            : { ok: true, current: "fixture-target", engagements: [{ id: "fixture-target", name: "old-target" }, { id: "fixture-next", name: "next-target" }] };
          if (req.op === "snapshot" && req.engagement === "fixture-target") return { ok: true, engagement: { name: "old-target" }, stats: { assets: 17 } };
          if (req.op === "snapshot" && req.engagement === "fixture-next") return { ok: true, engagement: { name: "next-target" }, stats: { assets: 18 } };
          if (req.op === "manageEngagements" && req.action === "list") return {
            ok: true, current: "fixture-target",
            engagements: [{ id: "fixture-target", name: "old-target", created_at: fixtureCreated }, { id: "fixture-next", name: "next-target", created_at: fixtureCreated }],
            archived: [], warnings: []
          };
          if (req.op === "manageEngagements" && req.action === "archive") {
            archived = true;
            return { ok: true, current: null, engagements: [{ id: "fixture-next", name: "next-target", created_at: fixtureCreated }],
              archived: [{ token: "tok-1", id: "fixture-target", name: "old-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }], warnings: [] };
          }
          return { ok: true };
        } });
        const open = result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标");
        ok(typeof open?.props.onClick === "function", "Panel 渲染可点击的管理靶标按钮");
        open?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        const listReq = result.requests.find((req) => req.op === "manageEngagements" && req.action === "list");
        ok(!!listReq, "打开管理面板向后端请求归档列表");
        const archiveBtn = result.nodes.find((node) => node.tag === "button" && flat(node) === "归档");
        ok(typeof archiveBtn?.props.onClick === "function", "管理面板渲染归档按钮");
        archiveBtn?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        const archiveIndex = result.requests.findIndex((req) => req.op === "manageEngagements" && req.action === "archive");
        ok(archiveIndex >= 0 && result.requests[archiveIndex].id === "fixture-target" && result.requests[archiveIndex].created_at === fixtureCreated,
          "归档请求带目标 id 与创建时间");
        ok(result.nodes.some((node) => node.tag === "button" && flat(node) === "恢复") && result.nodes.some((node) => node.tag === "button" && flat(node) === "彻底删除"),
          "归档后管理面板提供恢复与彻底删除");
        const snapshotsAfterArchive = result.requests.slice(archiveIndex + 1).filter((req) => req.op === "snapshot");
        ok(snapshotsAfterArchive.length === 1 && snapshotsAfterArchive[0].engagement === "fixture-next", "归档当前靶标后只为回退靶标加载快照", snapshotsAfterArchive);
        ok(!result.requests.slice(archiveIndex + 1).some((req) => req.op === "bootstrap"), "归档响应已带名册，不额外刷新 bootstrap");
        const optionValues = result.nodes.filter((node) => node.tag === "option").map((node) => node.props?.value);
        ok(optionValues.includes("fixture-next") && !optionValues.includes("fixture-target"), "归档后的下拉选项不再含已归档靶标", optionValues);
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "归档成功后不显示旧靶标的快照错误");
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "归档当前靶标后切换到回退靶标");
        const foot = result.nodes.find((node) => node.props?.className === "rt-foot");
        ok(foot && flat(foot).includes("next-target") && flat(foot).includes("资产 18") && !flat(foot).includes("old-target"), "归档后页脚显示回退靶标快照", foot && flat(foot));
        result.dispose();
      }
      {
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        let archived = false;
        let resolveActivation = null;
        const targets = (list) => list.map((id) => ({ id, name: id.replace("fixture-", "") + "-target", created_at: fixtureCreated }));
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return archived
            ? { ok: true, current: null, engagements: targets(["fixture-next", "fixture-other"]) }
            : { ok: true, current: "fixture-target", engagements: targets(["fixture-target", "fixture-next", "fixture-other"]) };
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement.replace("fixture-", "") + "-target" }, stats: { assets: req.engagement === "fixture-target" ? 17 : req.engagement === "fixture-next" ? 18 : 19 } };
          if (req.op === "activateEngagement") return new Promise((resolve) => { resolveActivation = resolve; });
          if (req.op === "manageEngagements" && req.action === "list") return archived
            ? { ok: true, current: null, engagements: targets(["fixture-next", "fixture-other"]), archived: [], warnings: [] }
            : { ok: true, current: "fixture-target", engagements: targets(["fixture-target", "fixture-next", "fixture-other"]), archived: [], warnings: [] };
          if (req.op === "manageEngagements" && req.action === "archive") {
            archived = true;
            return { ok: true, current: null, engagements: targets(["fixture-next", "fixture-other"]),
              archived: [{ token: "tok-race", id: "fixture-target", name: "target-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }], warnings: [] };
          }
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-other" } });
        await result.render();
        ok(typeof resolveActivation === "function", "切换靶标的 activateEngagement 请求保持挂起");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.requests.some((req) => req.op === "manageEngagements" && req.action === "list"), "挂起激活期间仍可打开管理面板");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "归档")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        const archiveIndex = result.requests.findIndex((req) => req.op === "manageEngagements" && req.action === "archive");
        ok(archiveIndex >= 0, "挂起激活期间仍可归档当前靶标");
        resolveActivation?.({ ok: true });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-other", "归档后迟到的激活成功与服务器最终选择一致");
        const after = result.requests.slice(archiveIndex + 1).filter((req) => req.op === "snapshot");
        ok(after.some((req) => req.engagement === "fixture-other") && after.every((req) => req.engagement !== "fixture-target"), "迟到激活只为有效新靶标加载快照，不请求已归档靶标", after);
        result.dispose();
      }
      {
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        let archived = false;
        let rejectStale = null;
        const pendingSnapshot = new Promise((_, reject) => { rejectStale = reject; });
        const targets = (list) => list.map((id) => ({ id, name: id.replace("fixture-", "") + "-target", created_at: fixtureCreated }));
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return archived
            ? { ok: true, current: null, engagements: targets(["fixture-next"]) }
            : { ok: true, current: "fixture-target", engagements: targets(["fixture-target", "fixture-next"]) };
          if (req.op === "snapshot" && req.engagement === "fixture-target") return pendingSnapshot;
          if (req.op === "snapshot" && req.engagement === "fixture-next") return { ok: true, engagement: { name: "next-target" }, stats: { assets: 18 } };
          if (req.op === "manageEngagements" && req.action === "list") return archived
            ? { ok: true, current: null, engagements: targets(["fixture-next"]), archived: [], warnings: [] }
            : { ok: true, current: "fixture-target", engagements: targets(["fixture-target", "fixture-next"]), archived: [], warnings: [] };
          if (req.op === "manageEngagements" && req.action === "archive") {
            archived = true;
            return { ok: true, current: null, engagements: targets(["fixture-next"]),
              archived: [{ token: "tok-stale", id: "fixture-target", name: "target-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }], warnings: [] };
          }
          return { ok: true };
        } });
        ok(typeof rejectStale === "function", "归档前发出的 snapshot 请求保持挂起");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        result.nodes.find((node) => node.tag === "button" && flat(node) === "归档")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        rejectStale?.(new Error("stale snapshot after archive"));
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "归档后迟到的旧快照拒绝不再显示错误");
        const foot = result.nodes.find((node) => node.props?.className === "rt-foot");
        ok(foot && flat(foot).includes("next-target") && !flat(foot).includes("old-target"), "归档后迟到的旧快照拒绝不回写旧靶标页脚", foot && flat(foot));
        result.dispose();
      }
      {
        let resolveActivation = null;
        let resolveManageList = null;
        const list = [
          { id: "fixture-target", name: "old-target", created_at: "2026-01-01T00:00:00.000Z" },
          { id: "fixture-next", name: "next-target", created_at: "2026-01-01T00:00:00.000Z" }
        ];
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current: "fixture-target", engagements: list };
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-next" ? 2 : 1 } };
          if (req.op === "activateEngagement") return new Promise((resolve) => { resolveActivation = resolve; });
          if (req.op === "manageEngagements" && req.action === "list") return new Promise((resolve) => { resolveManageList = resolve; });
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        ok(typeof resolveActivation === "function", "激活请求挂起时打开管理面板：请求已发出");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(typeof resolveManageList === "function" && result.requests.some((req) => req.op === "manageEngagements" && req.action === "list"), "只读管理列表请求已发出且等待响应");
        resolveActivation?.({ ok: true });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "激活回包先到后 UI 切到新靶标");
        const snapshotsBeforeList = result.requests.filter((req) => req.op === "snapshot").length;
        resolveManageList?.({ ok: true, current: "fixture-target", engagements: list, archived: [], warnings: [] });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "迟到的旧管理列表响应不把 UI 拉回旧靶标（与服务端最终选择一致）");
        ok(result.nodes.some((node) => node.props?.className === "rt-foot" && flat(node).includes("fixture-next")), "激活成功后保持新靶标快照页脚");
        ok(result.requests.filter((req) => req.op === "snapshot").length === snapshotsBeforeList, "旧管理列表响应不重复请求或清空新靶标快照");
        result.dispose();
      }
      {
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        let archived = false;
        let bound = "fixture-target";
        const active = () => archived ? [{ id: "fixture-next", name: "next-target", created_at: fixtureCreated }] : [{ id: "fixture-target", name: "old-target", created_at: fixtureCreated }, { id: "fixture-next", name: "next-target", created_at: fixtureCreated }];
        const result = await renderPanel("env", "response-error", { embedded: false, sessionId: "fixture-session", reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current: "fixture-target", engagements: active() };
          if (req.op === "sessionBinding") return { ok: true, bound };
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-target" ? 10 : 20 } };
          if (req.op === "manageEngagements" && req.action === "list") return { ok: true, current: archived ? null : "fixture-target", engagements: active(), archived: archived ? [{ token: "tok-bound", id: "fixture-target", name: "old-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }] : [], warnings: [] };
          if (req.op === "manageEngagements" && req.action === "archive") { archived = true; bound = null; return { ok: true, current: null, engagements: active(), archived: [{ token: "tok-bound", id: "fixture-target", name: "old-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }], warnings: [] }; }
          if (req.op === "manageEngagements" && req.action === "restore") { archived = false; return { ok: true, current: null, engagements: active(), archived: [], warnings: [] }; }
          return { ok: true };
        } });
        ok(result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "已绑定会话初始显示跟随徽章");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        result.nodes.find((node) => node.tag === "button" && flat(node) === "归档")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(!result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "归档已绑定靶标后清除跟随徽章状态");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "恢复")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next" && !result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "恢复同名靶标后不复活虚假的跟随徽章");
        result.dispose();
      }
      {
        let bound = "fixture-target";
        const result = await renderPanel("env", "response-error", { embedded: false, sessionId: "fixture-session", reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current: "fixture-next", engagements: [{ id: "fixture-target", name: "old-target" }, { id: "fixture-next", name: "next-target" }] };
          if (req.op === "sessionBinding") return { ok: true, bound };
          if (req.op === "bindSessionEngagement" && req.session === "fixture-session" && req.engagement === "") { bound = null; return { ok: true, bound: null }; }
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-next" ? 22 : 11 } };
          return { ok: true };
        } });
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-target", "会话绑定优先于全局当前靶标");
        const unbind = result.nodes.find((node) => node.tag === "button" && flat(node) === "跟随本会话");
        ok(typeof unbind?.props.onClick === "function", "跟随徽章提供可点击解绑动作");
        await unbind?.props.onClick();
        await result.render();
        const clearIndex = result.requests.findIndex((req) => req.op === "bindSessionEngagement" && req.engagement === "");
        ok(clearIndex >= 0, "点击跟随徽章真正发送解绑请求");
        ok(result.requests[clearIndex]?.session === "fixture-session", "解绑请求限定到当前会话");
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "解绑后回到全局当前靶标");
        ok(!result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "解绑成功后跟随徽章消失");
        ok(result.requests.slice(clearIndex + 1).some((req) => req.op === "bootstrap"), "解绑后重新读取权威名册与当前指针");
        result.dispose();
      }
      {
        let resolveActivation = null;
        let resolveRefresh = null;
        let bootstrapCalls = 0;
        const list = [{ id: "fixture-target", name: "old-target" }, { id: "fixture-next", name: "next-target" }];
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return ++bootstrapCalls === 1 ? { ok: true, current: "fixture-target", engagements: list } : new Promise((resolve) => { resolveRefresh = resolve; });
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-next" ? 22 : 11 } };
          if (req.op === "activateEngagement") return new Promise((resolve) => { resolveActivation = resolve; });
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        ok(typeof resolveActivation === "function", "刷新竞态：激活请求已挂起");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "刷新")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(typeof resolveRefresh === "function", "刷新竞态：bootstrap 请求已挂起");
        resolveActivation?.({ ok: true });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "刷新竞态：激活先完成后 UI 为 next");
        resolveRefresh?.({ ok: true, current: "fixture-target", engagements: list });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "激活成功后迟到的旧刷新列表不把 UI 拉回旧靶标");
        ok(result.nodes.some((node) => node.props?.className === "rt-foot" && flat(node).includes("资产 22") && !flat(node).includes("资产 11")), "激活成功后旧刷新不回流旧靶标快照");
        result.dispose();
      }
      {
        let resolveActivation = null;
        let archived = false;
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        const active = () => archived ? [{ id: "fixture-target", name: "target-target", created_at: fixtureCreated }] : [{ id: "fixture-other", name: "other-target", created_at: fixtureCreated }, { id: "fixture-target", name: "target-target", created_at: fixtureCreated }];
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current: "fixture-target", engagements: active() };
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-other" ? 33 : 11 } };
          if (req.op === "activateEngagement") return new Promise((resolve) => { resolveActivation = resolve; });
          if (req.op === "manageEngagements" && req.action === "list") return { ok: true, current: "fixture-target", engagements: active(), archived: [], warnings: [] };
          if (req.op === "manageEngagements" && req.action === "archive") { archived = true; return { ok: true, current: "fixture-target", engagements: active(), archived: [{ token: "tok-late", id: "fixture-other", name: "other-target", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" }], warnings: [] }; }
          if (req.op === "manageEngagements" && req.action === "restore") { archived = false; return { ok: true, current: "fixture-target", engagements: active(), archived: [], warnings: [] }; }
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-other" } });
        await result.render();
        ok(typeof resolveActivation === "function", "归档激活目标：激活请求已挂起");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        result.nodes.find((node) => node.tag === "button" && flat(node) === "归档")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.requests.some((req) => req.op === "manageEngagements" && req.action === "archive" && req.id === "fixture-other"), "归档正在激活的目标已成功");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "恢复")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.requests.some((req) => req.op === "manageEngagements" && req.action === "restore" && req.id === "fixture-other"), "重新归档目标可被恢复");
        const snapshotCount = result.requests.filter((req) => req.op === "snapshot").length;
        resolveActivation?.({ ok: true });
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-target", "归档再恢复后迟到的激活成功仍不回写");
        ok(!result.requests.slice(snapshotCount).some((req) => req.op === "snapshot" && req.engagement === "fixture-other"), "归档再恢复后迟到的激活不请求该目标快照");
        ok(!result.nodes.some((node) => node.props?.className === "rt-err" && flat(node).includes("engagement not found")), "不显示已归档目标的快照错误");
        result.dispose();
      }
      {
        let bound = "fixture-target";
        let current = "fixture-target";
        let resolveActivation = null;
        const result = await renderPanel("env", "response-error", { embedded: false, sessionId: "fixture-session", reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current, engagements: [{ id: "fixture-target", name: "target-target" }, { id: "fixture-other", name: "other-target" }] };
          if (req.op === "sessionBinding") return { ok: true, bound };
          if (req.op === "activateEngagement") return new Promise((resolve) => { resolveActivation = (value) => { current = "fixture-other"; bound = "fixture-other"; resolve(value); }; });
          if (req.op === "bindSessionEngagement" && req.engagement === "") return { ok: false, error: "disk denied" };
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-other" ? 33 : 11 } };
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-other" } });
        await result.render();
        ok(typeof resolveActivation === "function", "解绑失败场景：激活请求已挂起");
        const unbind = result.nodes.find((node) => node.tag === "button" && flat(node) === "跟随本会话");
        const unbindDone = unbind?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.requests.every((req) => req.op !== "bindSessionEngagement"), "解绑会等待在途激活请求结算后再发送");
        resolveActivation?.({ ok: true });
        await unbindDone;
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-other", "解绑请求失败时保留已成功的激活目标");
        ok(result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "解绑失败时保留与服务端一致的跟随徽章");
        ok(result.nodes.some((node) => node.props?.className === "rt-err" && flat(node).includes("解除会话绑定失败：disk denied")), "解绑失败向用户显示原因");
        result.dispose();
      }
      {
        let current = "fixture-target";
        let bound = "fixture-target";
        let resolveB = null;
        const result = await renderPanel("env", "response-error", { embedded: false, sessionId: "fixture-session", reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current, engagements: [{ id: "fixture-target", name: "target-target" }, { id: "fixture-next", name: "next-target" }, { id: "fixture-other", name: "other-target" }] };
          if (req.op === "sessionBinding") return { ok: true, bound };
          if (req.op === "activateEngagement" && req.engagement === "fixture-next") return new Promise((resolve) => { resolveB = (value) => { current = "fixture-next"; bound = "fixture-next"; resolve(value); }; });
          if (req.op === "bindSessionEngagement" && req.engagement === "") { bound = null; return { ok: true, bound: null }; }
          if (req.op === "snapshot") return { ok: true, engagement: { name: req.engagement }, stats: { assets: req.engagement === "fixture-next" ? 22 : req.engagement === "fixture-other" ? 33 : 11 } };
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-next" } });
        await result.render();
        ok(typeof resolveB === "function", "解绑锁：激活 B 请求已挂起");
        const unbind = result.nodes.find((node) => node.tag === "button" && flat(node) === "跟随本会话");
        const unbindDone = unbind?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.disabled === true, "解绑等待期间下拉被禁用");
        result.nodes.find((node) => node.tag === "select")?.props.onChange({ target: { value: "fixture-other" } });
        await result.render();
        ok(result.requests.every((req) => !(req.op === "activateEngagement" && req.engagement === "fixture-other")), "解绑等待期间新的切换请求被锁定");
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        ok(result.requests.every((req) => req.op !== "manageEngagements"), "解绑等待期间管理操作被锁定");
        resolveB?.({ ok: true });
        await unbindDone;
        await result.render();
        ok(result.nodes.find((node) => node.tag === "select")?.props.value === "fixture-next", "解绑完成后 UI 与全局当前靶标一致");
        ok(!result.nodes.some((node) => node.tag === "button" && flat(node) === "跟随本会话"), "解绑等待期间未产生可复活徽章的新激活");
        ok(!result.nodes.some((node) => node.props?.className === "rt-err"), "解绑锁场景无错误");
        result.dispose();
      }
      {
        const fixtureCreated = "2026-01-01T00:00:00.000Z";
        const archivedItem = { token: "tok-delete", id: "archived-one", name: "归档同名", created_at: fixtureCreated, archived_at: "2026-02-02T00:00:00.000Z" };
        const result = await renderPanel("env", "response-error", { embedded: false, reply: (req) => {
          if (req.op === "bootstrap") return { ok: true, current: "fixture-target", engagements: [{ id: "fixture-target", name: "target-target" }] };
          if (req.op === "snapshot") return { ok: true, engagement: { name: "target-target" }, stats: { assets: 1 } };
          if (req.op === "manageEngagements" && req.action === "list") return {
            ok: true, current: "fixture-target",
            engagements: [{ id: "fixture-target", name: "target-target", created_at: fixtureCreated }],
            archived: [archivedItem], warnings: []
          };
          if (req.op === "manageEngagements" && req.action === "delete") return {
            ok: true, current: "fixture-target", engagements: [{ id: "fixture-target", name: "target-target", created_at: fixtureCreated }], archived: [], warnings: []
          };
          return { ok: true };
        } });
        result.nodes.find((node) => node.tag === "button" && flat(node) === "管理靶标")?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        result.nodes.find((node) => node.tag === "button" && flat(node) === "彻底删除")?.props.onClick();
        await result.render();
        const input = result.nodes.find((node) => node.tag === "input" && node.props?.["aria-label"] === "确认靶标名称");
        ok(!!input, "彻底删除要求输入完整归档名称");
        input?.props.onChange({ target: { value: archivedItem.name } });
        await result.render();
        const confirmBtn = result.nodes.find((node) => node.tag === "button" && flat(node) === "确认永久删除");
        ok(confirmBtn && confirmBtn.props.disabled === false, "名称完全匹配后才启用永久删除");
        confirmBtn?.props.onClick();
        await new Promise((resolve) => setImmediate(resolve));
        await result.render();
        const delReq = result.requests.find((req) => req.op === "manageEngagements" && req.action === "delete");
        ok(delReq && delReq.token === archivedItem.token && delReq.id === archivedItem.id && delReq.confirmName === archivedItem.name,
          "彻底删除请求携带归档 token、id 与确认名称", delReq);
        result.dispose();
      }
    }
  }
}

// ── 10. FE-4 自有服务器初载失败可见并可重试 ───────────────────────────
{
  const sectionStart = rt.indexOf("function PurgifySection({");
  const sectionEnd = rt.indexOf("\n// src/components/rules.js", sectionStart);
  const sectionSource = sectionStart >= 0 && sectionEnd > sectionStart ? rt.slice(sectionStart, sectionEnd) : null;
  const btnSource = sliceFunction(rt, "Btn");
  const noticeSource = sliceFunction(rt, "noticeNode");
  ok(sectionSource !== null, "从构建产物提取真实 PurgifySection 函数");
  ok(btnSource !== null && noticeSource !== null, "沿用构建产物的真实按钮和 notice primitive");
  /* 1.8.13：refreshStatus 改为读取顶层 handoff 状态常量。夹具只切了组件体，
     必须把这些真实常量一并从产物里取出来，否则正常状态响应也会抛 ReferenceError，
     被 catch 误记成 err.status。 */
  const handoffSource = rt.match(/var activeHandoffs = \[[\s\S]*?\];\nvar stoppedHandoffs = \[[\s\S]*?\];/);
  if (!handoffSource) throw new Error("无法从构建产物提取 handoff 状态常量");
  const handoffState = new Function(handoffSource[0] + "\nreturn { activeHandoffs, stoppedHandoffs };" )();
  if (sectionSource && btnSource && noticeSource) {
    // 只观察组件行为；HTTP 和 React 为夹具，不覆盖真实 DOM/CSS。
    const renderPurgify = async (ownReply, options = {}) => {
      const hooks = [];
      let hookIndex = 0;
      let effects = [];
      let dirty = false;
      let nodes = [];
      let ownReads = 0;
      const requests = [];
      const h = (tag, props, ...kids) => {
        const children = kids.flat(10).filter((x) => x !== null && x !== undefined && x !== false);
        return { tag, props: Object.assign({}, props || {}, children.length ? { children: children.length === 1 ? children[0] : children } : {}), kids: children };
      };
      const useState = (initial) => {
        const i = hookIndex++;
        if (!hooks[i]) hooks[i] = { kind: "state", value: typeof initial === "function" ? initial() : initial };
        const slot = hooks[i];
        return [slot.value, (next) => {
          const value = typeof next === "function" ? next(slot.value) : next;
          if (!Object.is(value, slot.value)) { slot.value = value; dirty = true; }
        }];
      };
      const useRef = (initial) => {
        const i = hookIndex++;
        if (!hooks[i]) hooks[i] = { kind: "ref", value: { current: initial } };
        return hooks[i].value;
      };
      const sameDeps = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
      const useEffect = (fn, deps) => {
        const i = hookIndex++;
        const prev = hooks[i];
        if (!prev || !deps || !sameDeps(prev.deps, deps)) {
          const effect = { kind: "effect", deps: deps ? [...deps] : undefined, cleanup: prev && prev.cleanup };
          hooks[i] = effect;
          effects.push(() => { if (typeof effect.cleanup === "function") effect.cleanup(); effect.cleanup = fn(); });
        }
      };
      const useCallback = (fn, deps) => {
        const i = hookIndex++;
        const prev = hooks[i];
        if (!prev || !deps || !sameDeps(prev.deps, deps)) hooks[i] = { kind: "callback", deps: deps ? [...deps] : undefined, value: fn };
        return hooks[i].value;
      };
      const localeMap = (start, end) => {
        const text = rt.slice(start, end);
        const dict = {};
        for (const match of text.matchAll(/^\s*"own\.(loadError|retry|loading)": ("(?:\\.|[^"\\])*")\,?$/gm)) dict["own." + match[1]] = JSON.parse(match[2]);
        return dict;
      };
      const zhStart = rt.indexOf("var zh = {");
      const enStart = rt.indexOf("var en = {", zhStart);
      const enEnd = rt.indexOf("\n};", enStart);
      const zhLocale = localeMap(zhStart, enStart);
      const enLocale = localeMap(enStart, enEnd);
      const panelZh = new Function(rt.match(/var panelZh = \{[\s\S]*?\n\};/)[0] + "\nreturn panelZh;")();
      const panelEn = new Function(rt.match(/var panelEn = \{[\s\S]*?\n\};/)[0] + "\nreturn panelEn;")();
      const translate = (key, args) => (options.locale === "en" ? { ...panelEn, ...enLocale } : { ...panelZh, ...zhLocale })[key]?.replace(/\{([^{}]+)\}/g, (_, name) => String(args?.[name] ?? "")) ?? key;
      const apiJson = (url, init) => {
        requests.push({ url, method: init && init.method || "GET", body: init && init.body });
        if (url === "/dsh-purge/own-servers" && init?.method === "POST") return Promise.resolve(options.saveReply?.(JSON.parse(init.body)) || { ok: true });
        if (url === "/dsh-purge/own-servers") { ownReads += 1; return Promise.resolve(ownReply(ownReads)); }
        if (url === "/dsh-purge/status") return Promise.resolve({ ok: true, ai_base: "fixture-host", plugin_version: "0.1.371" });
        if (url === "/dsh-purge/update") return Promise.resolve({ ok: true, channel: "stable", versions: [], localVersion: "0.1.371" });
        if (url === "/dsh-purge/override") return Promise.resolve({ ok: true, content: "fixture prompt", defaultContent: "fixture prompt" });
        return Promise.resolve({ ok: true });
      };
      const window = { confirm: () => false, alert: () => {}, localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, location: { reload: () => {} }, addEventListener: () => {}, removeEventListener: () => {} };
      const Btn = new Function("h", btnSource + "\nreturn Btn;")(h);
      const noticeNode = new Function("h", noticeSource + "\nreturn noticeNode;")(h);
      const empty = () => null;
      const bindings = {
        useT: () => translate, useState, useRef, useEffect, useCallback, h, apiJson, window,
        setTimeout: () => 1, setInterval: () => 1, clearInterval: () => {}, fetch: () => Promise.resolve({ ok: true }), apiUrl: () => "/",
        hostSurfaceOf: () => "fixture", clientGuessSurface: () => "fixture", patchEvidence: () => ({ kind: "detail", rows: [] }), patchGroupCounts: () => ({ applied: 0, denom: 0, pending: 0 }),
        listedCeiling: () => null, keepListedVersion: () => true, preferListed: () => null, promptBoxEmpty: () => false, hostText: (t, key) => t(key),
        Btn, noticeNode, StatusHeadline: empty, PatchHealth: empty, PatchGroupSwitches: empty, PatchGroups: empty, PatchApplySteps: empty, HooksDenySection: empty, RestartAsk: empty,
        detectHostTheme: () => "light", restartDsh: () => {}, unavailableStatus: () => ({ ok: false }),
        activeHandoffs: handoffState.activeHandoffs, stoppedHandoffs: handoffState.stoppedHandoffs,
      };
      const PurgifySection = new Function(...Object.keys(bindings), sectionSource + "\nreturn PurgifySection;")(...Object.values(bindings));
      const renderNode = (node) => {
        if (node === null || node === undefined || node === false) return null;
        if (typeof node === "string" || typeof node === "number") return String(node);
        if (Array.isArray(node)) return node.map(renderNode).filter((x) => x !== null);
        if (node && typeof node.tag === "function") return renderNode(node.tag(node.props || {}));
        if (node.props?.hidden) return null;
        return { tag: node.tag, props: node.props || {}, kids: (node.kids || []).map(renderNode).filter((x) => x !== null) };
      };
      const visit = (node) => { if (!node || typeof node !== "object") return; if (Array.isArray(node)) { node.forEach(visit); return; } nodes.push(node); (node.kids || []).forEach(visit); };
      const render = async () => {
        for (let round = 0; round < 20; round += 1) {
          hookIndex = 0; effects = []; dirty = false; nodes = [];
          visit(renderNode(h(PurgifySection, { page: "more" })));
          for (const run of effects) run();
          await new Promise((resolve) => setImmediate(resolve));
          if (!dirty) return;
        }
        throw new Error("PurgifySection harness 20 轮后未稳定");
      };
      await render();
      return { get nodes() { return nodes; }, requests, render, get ownReads() { return ownReads; }, dispose: () => hooks.forEach((hook) => { if (typeof hook?.cleanup === "function") hook.cleanup(); }) };
    };
    const result = await renderPurgify(() => ({ ok: false, error: "fixture offline" }));
    const ownArea = result.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    const save = result.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "own.save");
    const retry = result.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "重试读取");
    const nodeText = (node) => !node ? "" : Array.isArray(node) ? node.map(nodeText).join("") : typeof node === "object" ? (node.kids || []).map(nodeText).join("") : String(node);
    ok(ownArea?.props.disabled === true && save?.props.disabled === true, "初载失败期间仍禁用名单编辑和保存");
    ok(result.nodes.some((node) => node.props?.className === "dshpp-notice is-bad" && nodeText(node).includes("读取自己的服务器失败：fixture offline")), "own-servers 返回 ok:false 时用中文 locale 显示错误原因");
    ok(typeof retry?.props.onClick === "function" && retry.props.disabled !== true, "初载失败后提供可用重试按钮");
    ok(result.ownReads === 1, "初载失败只发出一次 own-servers 读取");
    await save?.props.onClick?.();
    ok(!result.requests.some((req) => req.url === "/dsh-purge/own-servers" && req.method === "POST"), "加载失败时即使触发保存回调也不提交空名单");
    result.dispose();

    const recovered = await renderPurgify((attempt) => attempt < 3 ? { ok: false, error: "fixture offline " + attempt } : { ok: true, content: "recovered.example" });
    const retryLoad = recovered.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "重试读取");
    await retryLoad?.props.onClick?.();
    await recovered.render();
    const retryAgain = recovered.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "重试读取");
    ok(recovered.ownReads === 2 && typeof retryAgain?.props.onClick === "function", "重试再次失败后仍保留可用重试入口");
    await retryAgain?.props.onClick?.();
    await recovered.render();
    const recoveredArea = recovered.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    ok(recovered.ownReads === 3, "两次失败后的再次重试重新请求 own-servers");
    ok(recoveredArea?.props.disabled === false && recoveredArea.props.value === "recovered.example", "重试成功后填入服务器名单并解禁编辑");
    ok(!recovered.nodes.some((node) => node.props?.className === "dshpp-notice is-bad"), "重试成功后清除局部错误");
    recovered.dispose();

    let finishBusy;
    const busy = await renderPurgify((attempt) => attempt === 1 ? { ok: false, error: "fixture offline" } : new Promise((resolve) => { finishBusy = resolve; }));
    const firstBusyRetry = busy.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "重试读取");
    const pendingRetry = firstBusyRetry?.props.onClick?.();
    await busy.render();
    const retryWhileBusy = busy.nodes.find((node) => node.tag === "button" && nodeText(node) === "正在读取…");
    ok(typeof finishBusy === "function", "重试请求保持挂起供并发保护测试");
    ok(retryWhileBusy?.props.disabled === true, "重试请求进行中按钮显示加载状态并禁用");
    await retryWhileBusy?.props.onClick?.();
    ok(busy.ownReads === 2, "重试进行中再次触发回调不会并发发出第二个请求");
    if (finishBusy) {
      finishBusy({ ok: true, content: "busy-success.example" });
      await pendingRetry;
      await busy.render();
      const busyArea = busy.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
      ok(busyArea?.props.value === "busy-success.example" && busyArea.props.disabled === false, "挂起重试完成后名单读取成功");
    }
    busy.dispose();

    let finishSave;
    const saving = await renderPurgify(() => ({ ok: true, content: "loaded.example" }), { saveReply: () => new Promise((resolve) => { finishSave = resolve; }) });
    const saveArea = saving.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    saveArea?.props.onChange({ target: { value: "submitted.example" } });
    await saving.render();
    const saveButton = saving.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "own.save");
    const savePending = saveButton?.props.onClick?.();
    await saving.render();
    const busySave = saving.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "own.save");
    ok(busySave?.props.disabled === true && typeof finishSave === "function", "保存进行中禁用保存按钮");
    await busySave?.props.onClick?.();
    ok(saving.requests.filter((req) => req.url === "/dsh-purge/own-servers" && req.method === "POST").length === 1, "保存进行中重复触发回调只提交一次");
    const duringSave = saving.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    duringSave?.props.onChange({ target: { value: "edited while saving.example" } });
    await saving.render();
    finishSave?.({ ok: true, content: "server-normalized.example" });
    await savePending;
    await saving.render();
    const afterSave = saving.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    const posted = saving.requests.find((req) => req.url === "/dsh-purge/own-servers" && req.method === "POST");
    ok(JSON.parse(posted?.body || "{}").content === "submitted.example", "保存请求提交开始保存时捕获的名单");
    ok(afterSave?.props.value === "edited while saving.example", "保存进行中继续编辑的文本不被迟到响应覆盖");
    ok(saving.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "own.save")?.props.disabled === false, "保存完成后重新启用保存按钮");
    saving.dispose();

    const englishFailure = await renderPurgify(() => Promise.reject(new Error("fixture timeout")), { locale: "en" });
    const englishRetry = englishFailure.nodes.find((node) => node.tag === "button" && nodeText(node) === "Retry loading");
    ok(englishFailure.nodes.some((node) => node.props?.className === "dshpp-notice is-bad" && nodeText(node).includes("Could not load own servers: fixture timeout")), "初载 reject 时用英文 locale 显示错误原因");
    ok(typeof englishRetry?.props.onClick === "function", "英文 locale 的重试按钮可点击");
    englishFailure.dispose();

    let finishInitial;
    const initialPending = await renderPurgify(() => new Promise((resolve) => { finishInitial = resolve; }));
    const pendingArea = initialPending.nodes.find((node) => node.tag === "textarea" && node.props["aria-label"] === "服务器名单");
    const pendingSave = initialPending.nodes.find((node) => node.tag === "button" && node.kids?.join("") === "own.save");
    ok(initialPending.ownReads === 1 && typeof finishInitial === "function", "初载请求保持挂起");
    ok(pendingArea?.props.disabled === true && pendingSave?.props.disabled === true, "初载未完成时仍禁用编辑与保存");
    finishInitial?.({ ok: true, content: "initially-loaded.example" });
    await initialPending.render();
    initialPending.dispose();

    const rejected = await renderPurgify(() => Promise.reject(new Error("fixture timeout")));
    ok(rejected.nodes.some((node) => node.props?.className === "dshpp-notice is-bad" && nodeText(node).includes("fixture timeout")), "初载请求 reject 时显示具体错误");
    ok(rejected.nodes.some((node) => node.tag === "button" && node.kids?.join("") === "重试读取"), "初载 reject 后同样保留重试入口");
    rejected.dispose();
    ok(rt.includes("\"own.loadError\": \"读取自己的服务器失败：{error}\"") && rt.includes("\"own.retry\": \"重试读取\"") && rt.includes("\"own.loadError\": \"Could not load own servers: {error}\"") && rt.includes("\"own.retry\": \"Retry loading\""), "失败与重试文案同时存在于中英 locale");
  }
}

// ── 重新输出（第 7 节可能新增失败）────────────────────────────────
await attentionRuntimeRegressions();
if (fails.length) {
  console.error("✗ test-attention-badge：" + pass + " 通过 / " + fails.length + " 失败");
  for (const f of fails) console.error("  ✗ " + f);
  process.exit(1);
}
console.log("✓ test-attention-badge：" + pass + " 通过 / 0 失败");
