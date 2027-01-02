#!/usr/bin/env node
// [dsh-purge-plus] FE-6 full localization regression.
// Loads the built client, checks the text dictionary and render wrappers, and
// verifies that every visible Chinese literal is covered by a static key or a
// dynamic pattern.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;
const CLIENT = path.join(PKG, "client.js");

let pass = 0;
let fail = 0;
const ok = (s) => { console.log("  ✓ " + s); pass++; };
const bad = (s) => { console.error("  ✗ " + s); fail++; };

const src = fs.readFileSync(CLIENT, "utf8");
const start = src.indexOf("var __dshppZhText =");
const end = src.indexOf("var __dshppRawCreate = h;");
if (start < 0 || end < 0) {
  bad("client.js 缺少本地化词表或包装器");
  console.log("\n" + pass + " 通过 / " + fail + " 失败");
  process.exit(1);
}
const helper = new Function("h",
  src.slice(start, end) + "\n" +
  "return { zh: __dshppZhText, en: __dshppEnText, pats: __dshppPatterns, set: __dshppSetTextTranslator, tr: __dshppTrText, html: __dshppTrHtml, props: __dshppTrProps, wrap: __dshppWrapCreate };"
)(function () {});
const { zh, en, pats } = helper;
helper.set((key) => (key in en ? en[key] : key));

const zhKeys = Object.keys(zh).sort();
const enKeys = Object.keys(en).sort();
JSON.stringify(zhKeys) === JSON.stringify(enKeys)
  ? ok("zh/en 词表键集完全一致（" + zhKeys.length + " 个）")
  : bad("zh/en 词表键集不一致");

const zhWrongLanguage = zhKeys.filter((key) => !key.startsWith("@") && zh[key] !== key);
zhWrongLanguage.length === 0
  ? ok("中文词表非模式条目保持中文原文")
  : bad("中文词表误填英文：" + zhWrongLanguage.slice(0, 8).join("、"));

let empty = [];
let badPh = [];
for (const key of zhKeys) {
  if (key === "@legal.html") continue;
  if (en[key] === "") {
    if (zh[key] !== " 个") empty.push(key);
  }
  const want = [...String(zh[key]).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
  const got = [...String(en[key]).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");
  if (want !== got) badPh.push(key);
}
empty.length === 0 ? ok("没有意外空翻译") : bad("空翻译：" + empty.slice(0, 5).join("、"));
badPh.length === 0 ? ok("所有动态占位符在翻译中保留") : bad("占位符不一致：" + badPh.slice(0, 5).join("、"));

let patFail = 0;
for (const p of pats) {
  const sample = zh[p.key].replace(/\{(\d+)\}/g, (_, n) => "X" + n);
  const want = en[p.key].replace(/\{(\d+)\}/g, (_, n) => "X" + n);
  if (helper.tr(sample) !== want) patFail++;
}
patFail === 0 ? ok("全部 " + pats.length + " 条动态句式在英文下正确匹配") : bad(patFail + " 条动态句式匹配失败");

helper.tr("保存") === "Save" && helper.tr("未知平台") === "Unknown platform"
  && helper.tr("已观察到回显但记录失败：未知错误") === "Observed echo but failed to record: Unknown error"
  && helper.tr("已观察到回显但记录失败：EACCES") === "Observed echo but failed to record: EACCES"
  ? ok("静态中文文案与失败回显（固定/动态）均按英文词表翻译")
  : bad("静态中文文案或失败回显未按英文词表翻译");
const dyn = helper.tr("证据 42");
dyn === "Evidence 42" ? ok("动态拼接句式保留变量并翻译固定文案") : bad("动态拼接句式翻译错误：" + dyn);
const diagnostic = helper.tr("DSH 0.3.0-rc.5 内核版本已逐条回归；但 Tauri Desktop 宿主家族的整体安装与换包路径尚未验证，不作为已回归版本报告。仍可应用，写入前备份，结果以逐条诊断为准。");
const expectedDiagnostic = "The DSH 0.3.0-rc.5 core passed per-patch regression tests. The overall installation and package-replacement path for the Tauri Desktop host family has not been verified, so it is not reported as a regression-tested version. You can still apply; a backup is made first. Check each diagnostic result.";
const untested = helper.tr("DSH 0.3.0-rc.5 未在已验证清单内：仍可应用，写入前备份，应用后请看逐条诊断确认锚点是否漂移。");
const expectedUntested = "DSH 0.3.0-rc.5 is not on the verified list. You can still apply; a backup is made first. After applying, check each diagnostic to confirm whether patch anchors have drifted.";
diagnostic === expectedDiagnostic && untested === expectedUntested
  ? ok("新诊断动态句式准确翻译并保留版本与宿主家族")
  : bad("新诊断动态句式翻译错误：" + diagnostic + " / " + untested);
const internal = helper.tr("（另 3 个内部子预设）");
const internalBullet = helper.tr(" · 另 4 个内部子预设");
internal === "(3 more internal sub-presets)" && internalBullet === " · 4 more internal sub-presets"
  ? ok("内部子预设动态计数可执行翻译")
  : bad("内部子预设动态计数翻译错误：" + internal + " / " + internalBullet);
helper.tr("梁神模式（实验，独立外部预设）") === "Liangshen mode (experimental, standalone external preset)"
  ? ok("实验预设标题按词表翻译")
  : bad("实验预设标题翻译错误");
helper.tr("状态：已安装，待完整重开 · 需要完整退出重开") === "Status: Installed; fully quit and reopen required"
  ? ok("实验预设组合状态按英文呈现")
  : bad("实验预设组合状态翻译错误");

const translatedProps = helper.props({ title: "删除靶标", placeholder: "搜索", className: "x" });
translatedProps.title === "Delete target" && translatedProps.placeholder === "Search" && translatedProps.className === "x"
  ? ok("title / placeholder 属性翻译，className 保持原样")
  : bad("属性翻译错误：" + JSON.stringify(translatedProps));

const create = helper.wrap((type, p, ...children) => ({ type, p, children }));
const el = create("button", { title: "删除靶标" }, "保存", 3);
el.p.title === "Delete target" && el.children[0] === "Save" && el.children[1] === 3
  ? ok("h 包装器翻译文本子节点和属性，数字原样透传")
  : bad("h 包装器未正确翻译：" + JSON.stringify(el));

const html = helper.html("<h3>中文</h3>");
html.includes("Solemn Legal Disclaimer") ? ok("授权声明的英文 HTML 可切换") : bad("授权声明未切换为英文");

/ctx\.locale\.register\("dsh-purge-text"/.test(src) && /__dshppSetTextTranslator/.test(src)
  ? ok("apply() 注册文本词典并接入 Client locale service")
  : bad("apply() 未接入文本词典");
const seatCount = (src.match(/inject: \(\) => \(\{[^}]*\bt\s*(?=[:,}])/g) || []).length;
seatCount >= 5 ? ok("五个 slot 入口注入翻译函数（" + seatCount + " 处）") : bad("翻译函数注入入口不足：" + seatCount);

let acorn = null;
for (const base of [ROOT, process.env.DSH_ACORN_BASE, process.env.DSH_INSTALL_DIR ? path.resolve(process.env.DSH_INSTALL_DIR, "../../..") : null, process.env.DSH_INSTALL_DIR ? path.dirname(path.dirname(process.env.DSH_INSTALL_DIR)) : null, "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh"].filter(Boolean)) {
  try { acorn = createRequire(path.join(base, "probe.js"))("acorn"); break; } catch {}
}
if (acorn) {
  const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module", locations: true });
  const snipStart = src.slice(0, start).split("\n").length;
  const snipEnd = src.slice(0, end).split("\n").length;
  // 1.8.19 上游自带 panelZh/panelEn；第二层 l10n 只负责 Plus 注入与旧硬编码中文。
  const zhStart = src.slice(0, src.indexOf("var panelZh = {")).split("\n").length;
  const enStart = src.slice(0, src.indexOf("var en = {")).split("\n").length;
  // Community 1.9.10 moved the drill locale table into a later bundled
  // `drill-en.js` module. Those literals already have an upstream translator
  // (`createDrillH(..., isEnglish)`); they are not Plus-owned untranslated UI.
  const sourceLines = src.split("\n");
  const lineFor = (marker) => {
    const index = sourceLines.findIndex((line) => line.startsWith(marker));
    return index < 0 ? -1 : index + 1;
  };
  const drillStartLine = lineFor("// src/shared/drill-en.js");
  const drillEndLine = lineFor("// src/vendor/drill.js");
  const diagnosticFieldsStartLine = lineFor("var diagnosticFields = {");
  const diagnosticFieldsEndIndex = sourceLines.findIndex((line, index) =>
    index >= diagnosticFieldsStartLine - 1 && line.trim() === "};");
  const ranges = [
    [drillStartLine, drillEndLine],
    [diagnosticFieldsStartLine, diagnosticFieldsEndIndex < 0 ? -1 : diagnosticFieldsEndIndex + 1],
  ].filter(([a, b]) => a > 0 && b >= a);
  const inUpstreamLocale = (line) => ranges.some(([a, b]) => line >= a && line <= b);
  const keys = new Set(zhKeys);
  const cssLike = (v) => v.includes(".rt-") || v.includes(".dshpp-") || v.includes("@media") || v.includes("@container") || v.includes("--dsw-");
  const missing = [];
  const walk = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "Literal" && typeof n.value === "string" && /[\u4e00-\u9fff]/.test(n.value)) {
      const line = n.loc.start.line;
        if (!(line >= snipStart && line < snipEnd) && !(line >= zhStart && line < enStart)
          && !inUpstreamLocale(line) && !cssLike(n.value) && n.value.length <= 1500 && !keys.has(n.value)) {
        missing.push(line + ":" + n.value);
      }
    }
    if (n.type === "TemplateLiteral") {
      const q = n.quasis.map((x) => x.value.cooked).join("{}");
      if (/[\u4e00-\u9fff]/.test(q)) {
        const line = n.loc.start.line;
        if (!(line >= snipStart && line < snipEnd) && !inUpstreamLocale(line) && !cssLike(q)) {
          const sample = q.replace(/\{\}/g, "X");
          if (!pats.some((p) => p.re.test(sample))) missing.push(line + ":TPL:" + q.slice(0, 40));
        }
      }
    }
    for (const k of Object.keys(n)) {
      if (k === "loc" || k === "start" || k === "end") continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === "string") walk(v);
    }
  };
  walk(ast);
  missing.length === 0
    ? ok("全部可见中文固定文案都被静态词表或动态句式覆盖")
    : bad("未覆盖的中文文案：" + missing.join(" · "));
} else {
  bad("缺少 acorn，无法做文案覆盖扫描");
}

/* WorkspaceBudget（Community 1.9.18）：panelZh/panelEn 新词典与真实组件求值。 */
{
  const sliceObject = (name) => {
    const at = src.indexOf("var " + name + " = {");
    if (at < 0) return null;
    const brace = src.indexOf("{", at);
    let depth = 0;
    for (let i = brace; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") { depth -= 1; if (depth === 0) return src.slice(brace, i + 1); }
    }
    return null;
  };
  const sliceFunction = (header) => {
    const at = src.indexOf(header);
    if (at < 0) return null;
    const brace = src.indexOf("{", src.indexOf(")", at));
    let depth = 0;
    for (let i = brace; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
    }
    return null;
  };
  const zhObjText = sliceObject("panelZh");
  const enObjText = sliceObject("panelEn");
  const budgetFnText = sliceFunction("function WorkspaceBudget({ budget, files, busy, save }) {");
  let panelZh = null;
  let panelEn = null;
  try {
    if (zhObjText) panelZh = new Function("return " + zhObjText)();
    if (enObjText) panelEn = new Function("return " + enObjText)();
  } catch { /* 下方统一报错 */ }
  const budgetKeys = ["budget.title", "budget.preset", "budget.inherit", "budget.usage", "budget.near", "budget.over", "budget.inactive", "budget.hint"];
  const hasBudgetDict = Boolean(panelZh && panelEn && budgetKeys.every((key) => typeof panelZh[key] === "string" && panelZh[key] && typeof panelEn[key] === "string" && panelEn[key]));
  hasBudgetDict ? ok("panelZh/panelEn 均包含 8 个 budget.* 文案") : bad("panelZh/panelEn 缺少 budget.* 文案");
  const placeholderSet = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
  const badBudgetPlaceholders = hasBudgetDict ? budgetKeys.filter((key) => placeholderSet(panelZh[key]) !== placeholderSet(panelEn[key])) : budgetKeys;
  badBudgetPlaceholders.length === 0 ? ok("budget.* 中英文命名占位符一致") : bad("budget.* 命名占位符不一致：" + badBudgetPlaceholders.join("、"));
  if (hasBudgetDict && budgetFnText) {
    const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((x) => x != null) });
    const textOf = (node) => node == null ? "" : typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : (node.children || []).map(textOf).join("");
    const findAll = (node, pred, out = []) => {
      if (!node || typeof node !== "object") return out;
      if (pred(node)) out.push(node);
      for (const child of node.children || []) findAll(child, pred, out);
      return out;
    };
    const renderBudget = (lang, budget, files, busy, save) => {
      const dict = lang === "en" ? panelEn : panelZh;
      let state = "";
      const setState = (value) => { state = typeof value === "function" ? value(state) : value; };
      const useT = () => (key, params = {}) => String(dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => params[name] ?? "");
      const useState = (initial) => [state || initial, setState];
      const WorkspaceBudget = new Function("h", "useT", "useState", budgetFnText + "; return WorkspaceBudget;")(h, useT, useState);
      return WorkspaceBudget({ budget, files, busy, save });
    };
    const budget = { instance: "inst-1", choices: [65536, 131072, 262144], presets: [{ id: "standard", name: "Standard", isDefault: true, native: 65536, selected: 0, effective: 65536 }] };
    const saved = [];
    const tree = renderBudget("zh", budget, [{ size: 1000 }, { size: 2000 }], true, (...args) => saved.push(args));
    const selects = findAll(tree, (node) => node.type === "select");
    const optionValues = selects[1] ? selects[1].children.map((option) => option.props.value) : [];
    optionValues.join(",") === "0,65536,131072,262144" ? ok("WorkspaceBudget 提供跟随预设与 64/128/256 KiB 四档") : bad("WorkspaceBudget 档位错误：" + optionValues.join(","));
    const totalLabel = (3000).toLocaleString();
    textOf(tree).includes(totalLabel) && textOf(tree).includes("64 KiB") ? ok("WorkspaceBudget 合计候选文件字节并显示当前上限") : bad("WorkspaceBudget 合计或上限显示错误");
    selects.length === 2 && selects.every((select) => select.props.disabled === true) ? ok("WorkspaceBudget busy 时两个选择框均禁用") : bad("WorkspaceBudget busy 未禁用选择框");
    if (selects[1]?.props.onChange) selects[1].props.onChange({ target: { value: "131072" } });
    const payload = saved[0];
    payload && payload[0] === "set-budget" && payload[1].instance === "inst-1" && payload[1].id === "standard" && payload[1].native === 65536 && payload[1].previous === 0 && payload[1].bytes === 131072
      ? ok("WorkspaceBudget 选择容量时提交完整 set-budget payload")
      : bad("WorkspaceBudget 保存 payload 错误：" + JSON.stringify(payload));
    const warningText = (total, overrides = {}) => textOf(renderBudget("zh", { ...budget, presets: [{ ...budget.presets[0], ...overrides }] }, [{ size: total }], false, () => {}));
    !warningText(62259).includes(panelZh["budget.near"]) && warningText(62260).includes(panelZh["budget.near"])
      ? ok("WorkspaceBudget 95% 阈值边界：62,259 B 不告警，62,260 B 提示接近上限")
      : bad("WorkspaceBudget 95% 阈值边界错误");
    warningText(65536).includes(panelZh["budget.over"]) ? ok("WorkspaceBudget 达到上限时提示已满") : bad("WorkspaceBudget 达到上限未提示");
    const inactiveText = textOf(renderBudget("zh", { ...budget, presets: [{ ...budget.presets[0], selected: 131072, effective: 65536 }] }, [{ size: 100 }], false, () => {}));
    inactiveText.includes(panelZh["budget.inactive"]) ? ok("WorkspaceBudget 所选值与生效值不一致时提示尚未生效") : bad("WorkspaceBudget 未提示容量尚未生效");
    const enNear = textOf(renderBudget("en", budget, [{ size: 62260 }], false, () => {}));
    enNear.includes(panelEn["budget.near"]) && !enNear.includes(panelZh["budget.near"])
      ? ok("WorkspaceBudget 英文界面实际使用 panelEn.budget.near")
      : bad("WorkspaceBudget 英文界面未使用英文文案");
  } else {
    bad("无法求值 WorkspaceBudget 或读取 panelZh/panelEn");
  }
}

console.log("\n" + pass + " 通过 / " + fail + " 失败");
process.exit(fail ? 1 : 0);
