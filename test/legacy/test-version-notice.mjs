#!/usr/bin/env node
// 回归：[10] 界面版本一致性 —— **真求值**，不是查字符串
//
// 这一组原来只有「`js.includes("Plus " + version)`」这类断言：版本号写对了没有
// 判据，但**版本不一致时会不会提示**没有。而那条提示是升级后最常见的故障现场
// （面板还是旧包、宿主已经换了新包，设置页看起来「不生效」）。
//
// 做法：从产物里切出 `function VersionNotice({ info })`，喂四种 info 求值，
// 断言它返回 null 还是返回一条带 role="status" 的告警。
//
// 判据的关键一条：**版本相同必须返回 null**。把 `===` 改成 `!==` 会立刻红。

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

let pass = 0;
const fails = [];
const ok = (cond, name) => { if (cond) { pass += 1; } else { fails.push(name); } };
const eq = (a, b, name) => ok(a === b, `${name}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);

const VERSION = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8")).version;
const src = fs.readFileSync(path.join(PKG, "client.js"), "utf8");

function sliceFn(text, name) {
  const at = text.indexOf(`function ${name}(`);
  if (at < 0) return null;
  const brace = text.indexOf("{", text.indexOf(")", at));
  let depth = 0;
  for (let i = brace; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") { depth -= 1; if (depth === 0) return text.slice(at, i + 1); }
  }
  return null;
}
const h = (type, props, ...kids) => ({ type, props: props || {}, children: kids.flat(Infinity).filter((x) => x != null) });
const textOf = (n) => (n == null ? "" : typeof n === "string" ? n
  : Array.isArray(n) ? n.map(textOf).join("") : (n.children || []).map(textOf).join(""));

const fnSrc = sliceFn(src, "VersionNotice");
ok(Boolean(fnSrc), "从产物里切出 VersionNotice");
if (!fnSrc) {
  console.log(`\n0 通过 / 1 失败`);
  process.exit(1);
}

let VersionNotice;
try {
  const translate = (key, params = {}) => ({
    "page.error": "状态读取失败：{error}。当前宿主与补丁状态未知，请点「刷新」重试；持续失败时请提供操作系统、DSH/插件版本和此错误。",
    "page.unavailable": "接口不可用",
    "page.mismatch": "官方版本 {backend}；界面 {panel}。两者不一致时设置可能不生效，请更新到同一版本后重启 DSH。",
  }[key] || key).replace(/\{(\w+)\}/g, (_, name) => params[name] ?? "");
  VersionNotice = new Function("h", "useT", `${fnSrc}; return VersionNotice;`)(h, () => translate);
  ok(typeof VersionNotice === "function", "VersionNotice 可求值");
} catch (e) {
  ok(false, `VersionNotice 求值失败：${e.message}`);
  console.log(`\n${pass} 通过 / ${fails.length} 失败`);
  process.exit(1);
}

/* 1) 版本相同 → 什么都不显示（否则每次打开设置页都挂一条假告警） */
eq(VersionNotice({ info: { ok: true, plugin_version: VERSION } }), null, `版本一致（${VERSION}）时不提示`);

/* 2) 版本不同 → 两个版本号都要出现，人才知道该升哪一边 */
{
  const tree = VersionNotice({ info: { ok: true, plugin_version: "9.9.9" } });
  const t = textOf(tree);
  ok(tree && tree.props && tree.props.role === "status", "版本不一致时给出 role=status 的告警");
  ok(t.includes("9.9.9") && t.includes(VERSION), `告警里同时写出两个版本（9.9.9 / ${VERSION}）`);
  ok(/[Ww]arn/.test(String(tree && tree.props && tree.props.className)), "告警用 warn 样式");
}

/* 3) 读不到版本（info 为空 / 没有 plugin_version）→ 不提示，不是报错 */
eq(VersionNotice({ info: null }), null, "info 为 null 时不提示");
eq(VersionNotice({ info: {} }), null, "没有 plugin_version 时不提示");
eq(VersionNotice({}), null, "没有 info 参数时不提示");

/* 4) 状态接口失败 → 必须明说「未知」，不能静默 */
{
  const tree = VersionNotice({ info: { ok: false, error: "ECONNREFUSED" } });
  const t = textOf(tree);
  ok(tree && tree.props && tree.props.role === "status", "状态读取失败时给出 role=status 的告警");
  ok(t.includes("ECONNREFUSED"), "告警里带上原始错误");
  ok(t.includes("未知"), "告警里说明「状态未知」，而不是假装正常");
  /* 失败分支的文案要指出下一步（刷新重试），否则人只会来问「怎么办」 */
  ok(t.includes("刷新"), "失败分支给出下一步（刷新重试）");
  /* 失败分支不带版本号 —— 拿不到版本，写一个出来就是编 */
  ok(!t.includes(VERSION), "失败分支不编造版本号");
}
{
  const t = textOf(VersionNotice({ info: { ok: false } }));
  ok(t.includes("接口不可用"), "失败但无 error 字段时给出兜底文案");
}

/* 5) 两份产物（面板 / 全屏）都要有，且行为一致 —— 只修一份是这一页的老毛病 */
{
  /* R39：lib/redteam/client.js 是上游源占位文件（运行时从不加载），构建已裁掉它。
     「两份必须一致」原本守的是一份没人看见的副本。哪天占位文件回到产物里，
     这条断言就红 —— 届时要么再裁掉，要么把删掉的一致性检查恢复。 */
  const rtPath = path.join(PKG, "lib", "redteam", "client.js");
  ok(!fs.existsSync(rtPath), "全屏占位文件已裁出产物");
}

/* 6) 换包提示（1.9.15）：已确认从解包目录启动且换包完成/本就未封包时，不再显示旧指引与详情 */
{
  const layoutSrc = sliceFn(src, "LayoutNotice");
  ok(Boolean(layoutSrc), "从产物里切出 LayoutNotice");
  let LayoutNotice = null;
  if (layoutSrc) {
    const tr = (key, params = {}) => ({
      "page.archiveUnknown": "ARCHIVE_UNKNOWN",
      "page.unpacked": "UNPACKED_SUMMARY",
      "page.complete": "ACTION_COMPLETE",
      "page.unsealed": "ACTION_UNSEALED",
      "page.waiting": "ACTION_WAITING",
      "page.failed": "ACTION_FAILED",
      "page.handoff": "HANDOFF[{action}]",
      "page.detail": "DETAIL:",
      "page.windowsError": "WINERR[{code}]",
      "page.onDisk": "ON_DISK",
      "page.checkHost": "CHECK_HOST",
      "page.retry": "RETRY",
      "page.web": "WEB_LAYOUT",
      "page.webDetail": "WEB_DETAIL:",
      "page.unknownTarget": "ACTION_UNKNOWN_TARGET",
      "page.stillArchive": "STILL_ARCHIVE",
      "page.unconfirmed": "UNCONFIRMED",
    }[key] || key).replace(/\{(\w+)\}/g, (_, name) => params[name] ?? "");
    const makeLayoutNotice = (plainWeb) => new Function("h", "useT", "diagnosticText", "plainWebLayout", layoutSrc + "; return LayoutNotice;")(
      h, () => tr, (x) => (typeof x === "string" ? x : ""), () => plainWeb);
    LayoutNotice = makeLayoutNotice(false);
    LayoutNotice.plainWeb = makeLayoutNotice(true);
  }
  const confirmed = (phase, extra = {}) => ({
    host_layout: { state: "unpacked_entry", process: { matches_target: true }, disk: { archive_exists: false }, note: "NOTE_OK" },
    asar_handoff: { phase, detail: "detail-payload", ...extra },
  });
  if (LayoutNotice) {
    for (const phase of ["complete", "already_unsealed"]) {
      const tree = LayoutNotice({ info: confirmed(phase) });
      const text = textOf(tree);
      eq(tree && tree.type, "details", phase + "：已确认解包启动时收进 details");
      ok(text.includes("NOTE_OK"), phase + "：保留布局说明");
      ok(!text.includes("HANDOFF") && !text.includes("detail-payload"), phase + "：不再显示旧换包指引与详情");
    }
    {
      const tree = LayoutNotice({ info: confirmed("complete", { error: { win32_code: 5 } }) });
      const text = textOf(tree);
      ok(tree && tree.type === "details" && text.includes("HANDOFF[ACTION_COMPLETE]") && text.includes("detail-payload") && text.includes("WINERR[5]"), "完成但带错误对象时保留指引、详情与 Windows 错误码");
    }
    {
      const tree = LayoutNotice({ info: confirmed("waiting_for_quit") });
      const text = textOf(tree);
      ok(tree && tree.type === "details" && text.includes("HANDOFF[ACTION_WAITING]"), "等待退出时仍显示换包指引");
    }
    {
      const tree = LayoutNotice({ info: confirmed("failed", { error: { message: "boom" } }) });
      ok(tree && tree.type === "p" && tree.props.role === "status" && textOf(tree).includes("HANDOFF[ACTION_FAILED]"), "失败阶段仍显示告警");
    }
    {
      const tree = LayoutNotice({ info: { ...confirmed("complete"), asar_still_sealed: true } });
      const text = textOf(tree);
      ok(tree && tree.type === "p" && tree.props.role === "status" && /dshpp-warn/.test(String(tree.props.className)), "归档仍未解封时即使换包完成也显示告警");
      ok(text.includes("HANDOFF[ACTION_COMPLETE]") && text.includes("NOTE_OK") && text.includes("detail-payload"), "sealed 告警保留换包指引、说明与详情");
    }
    {
      const tree = LayoutNotice.plainWeb({ info: { host_layout: { state: "unknown_runtime", note: "NOTE_WEB" }, asar_handoff: { phase: "unknown_target" } } });
      const text = textOf(tree);
      eq(tree && tree.type, "details", "纯 Web 布局的 unknown_target 收进 details");
      ok(text.includes("WEB_LAYOUT") && text.includes("WEB_DETAIL:") && text.includes("unknown_runtime") && text.includes("unknown_target"), "纯 Web 布局展示 Web 说明、布局状态与阶段");
      ok(!text.includes("HANDOFF["), "纯 Web 布局不再显示桌面换包指引");
    }
  }
}

for (const f of fails) console.log(`✗ ${f}`);
console.log(`${fails.length ? "✗" : "✓"} test-version-notice：${pass} 通过 / ${fails.length} 失败`);
process.exit(fails.length === 0 ? 0 : 1);
