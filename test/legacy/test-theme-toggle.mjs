#!/usr/bin/env node
// [dsh-purge-plus] 演练台主题：完全镜像宿主（没有自己的开关）。
//
// 这块最容易出的错不是"不变色"，而是**跟错了源**或**越界写**：
//   · 跟 prefers-color-scheme 而不是宿主的解析结果 → 宿主深色 + 系统浅色时分叉；
//   · 把 data-theme 写到 <html>/<body> → 替宿主做全局明暗决定；
//   · 自己建按钮 / 写 localStorage → 又变回"第二套控制面"。
//
// 这里全部用行为断言：最小 window/document 替身把真实片段跑起来，只断言
// 「读到什么 → 写到哪 → 写了几个」。产物接线由 verify [44] 负责，不在这里查源码。

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
/* 既能在仓库里跑（dist/build/package），也能在**已安装的包里**跑。 */
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };
const eq = (a, b, m) => (JSON.stringify(a) === JSON.stringify(b) ? ok(m) : bad(`${m}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`));

const snippetPath = [
  path.join(ROOT, "overlay", "snippets", "theme-toggle.js"),
  path.join(ROOT, "scripts", "fixtures", "theme-toggle.js"),
].find((p) => fs.existsSync(p));
if (!snippetPath) {
  console.error("✗ 找不到 theme-toggle.js（overlay 与 fixtures 都没有）");
  process.exit(1);
}
const snippet = fs.readFileSync(snippetPath, "utf8");

/* ── 最小 DOM 替身 ─────────────────────────────────────────────── */
function makeAttrs() {
  return {
    attrs: {},
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
    getAttribute(k) { return this.hasAttribute(k) ? this.attrs[k] : undefined; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
  };
}

function makeDoc({ containers = 1, readyState = "complete", failIndex = -1 } = {}) {
  const nodes = [];
  for (let i = 0; i < containers; i += 1) {
    const el = makeAttrs();
    el.tag = "div";
    if (i === failIndex) {
      el.setAttribute = () => { throw new Error("readonly"); };
    }
    nodes.push(el);
  }
  const created = [];
  const doc = Object.assign(makeAttrs(), {
    readyState,
    body: makeAttrs(),
    documentElement: makeAttrs(),
    listeners: {},
    querySelectorAll(sel) { return sel === ".rt-dock,.rt-full" ? nodes.slice() : []; },
    getElementById() { return null; },
    createElement(tag) { created.push(tag); return Object.assign(makeAttrs(), { tag }); },
    addEventListener(type, fn) { (doc.listeners[type] = doc.listeners[type] || []).push(fn); },
  });
  doc.__nodes = nodes;
  doc.__created = created;
  return doc;
}

function makeWindow({ light = false, storageThrows = true, observer = true } = {}) {
  const win = {
    matchMedia(q) {
      return {
        matches: /light/.test(q) ? light : !light,
        addEventListener() {},
        addListener() {},
      };
    },
  };
  if (observer) {
    win.MutationObserver = class {
      constructor(cb) { this.cb = cb; win.__mo = this; }
      observe(target, options) { win.__moTarget = target; win.__moOptions = options; }
      disconnect() {}
    };
  }
  /* 存储一律设成"取值就抛"：片段只要碰它就会炸，测试会立刻红。 */
  Object.defineProperty(win, "localStorage", {
    get() { if (storageThrows) throw new Error("SecurityError"); return undefined; },
  });
  return win;
}

/** 把片段跑起来：window / document 作为形参注入，内部引用就解析到替身。 */
function run(win, doc) {
  const fn = new Function("window", "document", snippet);
  fn(win, doc);
  return win.__dshPurgeTheme;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("[1] 宿主深色 → 容器 dusk，且不越界");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 2 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  doc.documentElement.setAttribute("data-ds-theme-source", "dark");
  const theme = run(win, doc);
  eq(Boolean(theme), true, "挂出 window.__dshPurgeTheme");
  eq(theme.mode(), "dusk", "宿主深色 → mode=dusk");
  eq(theme.hostDark(), true, "hostDark() 读的是宿主标记");
  eq(doc.__nodes.map((n) => n.getAttribute("data-theme")), ["dusk", "dusk"], "两个容器都写了 data-theme=dusk");
  eq(theme.count(), 2, "count() 数的是容器个数");
  eq(doc.documentElement.getAttribute("data-theme"), undefined, "**没有**写到 <html> 上");
  eq(doc.body.getAttribute("data-theme"), undefined, "**没有**写到 <body> 上");
  eq(doc.body.getAttribute("data-ds-dark-theme"), "", "宿主的标记原样保留（只读不写）");
  eq(doc.documentElement.getAttribute("data-ds-theme-source"), "dark", "宿主的 source 标记也原样保留");
}

console.log("[2] 宿主浅色 → 容器 white（不跟系统）");
{
  /* 系统是深色，但宿主已初始化且没打深色标记 = 浅色。跟错源就会写成 dusk。 */
  const win = makeWindow({ light: false });
  const doc = makeDoc({ containers: 1 });
  doc.documentElement.setAttribute("data-ds-theme-source", "light");
  const theme = run(win, doc);
  eq(theme.mode(), "white", "宿主浅色时**不**跟系统（系统是深色）");
  eq(theme.hostDark(), false, "hostDark() 为 false");
  eq(doc.__nodes[0].getAttribute("data-theme"), "white", "容器写 white");
}

console.log("[3] 宿主选 system：跟它的解析结果，不自己问系统");
{
  /* 宿主 preference=system 时，source 是 'system'，明暗由 body 属性给出。
     这里系统是浅色、宿主解析成深色 —— 跟错源会写成 white。 */
  const win = makeWindow({ light: true });
  const doc = makeDoc({ containers: 1 });
  doc.documentElement.setAttribute("data-ds-theme-source", "system");
  doc.body.setAttribute("data-ds-dark-theme", "");
  const theme = run(win, doc);
  eq(theme.mode(), "dusk", "宿主解析成深色 → dusk（系统浅色不影响）");
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "容器写 dusk");
}

console.log("[4] 宿主未初始化 → 先跟系统偏好");
{
  const lightWin = makeWindow({ light: true });
  const lightDoc = makeDoc({ containers: 1 });
  run(lightWin, lightDoc);
  eq(lightDoc.__nodes[0].getAttribute("data-theme"), "white", "系统亮色时兜底 white");

  const darkWin = makeWindow({ light: false });
  const darkDoc = makeDoc({ containers: 1 });
  run(darkWin, darkDoc);
  eq(darkDoc.__nodes[0].getAttribute("data-theme"), "dusk", "系统暗色时兜底 dusk");

  /* 没有 matchMedia 时按深色兜底（与历史默认一致），不能抛。 */
  const bareWin = makeWindow();
  delete bareWin.matchMedia;
  const bareDoc = makeDoc({ containers: 1 });
  let threw = false;
  try { run(bareWin, bareDoc); } catch { threw = true; }
  eq(threw, false, "没有 matchMedia 时不抛");
  eq(bareDoc.__nodes[0].getAttribute("data-theme"), "dusk", "没有 matchMedia 时兜底 dusk");
}

console.log("[5] 观察器：只盯宿主那两个标记");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 1 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  run(win, doc);
  eq(Boolean(win.__mo), true, "注册了 MutationObserver");
  eq(win.__moTarget === doc.documentElement, true, "观察根节点（body 的祖先）");
  eq(win.__moOptions.attributes, true, "观察属性变化");
  eq(win.__moOptions.attributeFilter, ["data-ds-dark-theme", "data-ds-theme-source"], "只观察宿主那两个标记");
  eq(win.__moOptions.childList, true, "同时观察容器挂载");
  eq(win.__moOptions.subtree, true, "观察整棵子树");
}

console.log("[6] 宿主切主题：观察器把变化带过来");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 1 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  doc.documentElement.setAttribute("data-ds-theme-source", "dark");
  run(win, doc);
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "起点 dusk");

  doc.body.removeAttribute("data-ds-dark-theme");
  doc.documentElement.setAttribute("data-ds-theme-source", "light");
  win.__mo.cb();
  await sleep(160);
  eq(doc.__nodes[0].getAttribute("data-theme"), "white", "观察器回调后容器变 white");

  /* 再切回深色：同一个观察器要能反复用。 */
  doc.body.setAttribute("data-ds-dark-theme", "");
  doc.documentElement.setAttribute("data-ds-theme-source", "dark");
  win.__mo.cb();
  await sleep(160);
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "切回深色也能跟上");
}

console.log("[7] 容器后挂载：观察器补写");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 0 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  const theme = run(win, doc);
  eq(theme.count(), 0, "此刻没有容器");
  eq(doc.__nodes.length, 0, "没有凭空造出容器");
  doc.__nodes.push(Object.assign(makeAttrs(), { tag: "div" }));
  win.__mo.cb();
  await sleep(160);
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "容器出现后补写 dusk");
  eq(theme.count(), 1, "count() 跟着变成 1");
}

console.log("[8] 幂等：重复 apply 不重复写");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 2 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  const theme = run(win, doc);
  const again = theme.apply();
  eq(again.wrote, 0, "已经是对的档 → 不重写");
  eq(again.theme, "dusk", "apply() 返回当前主题");
  eq(again.containers, 2, "apply() 返回容器数");

  doc.body.removeAttribute("data-ds-dark-theme");
  doc.documentElement.setAttribute("data-ds-theme-source", "light");
  const changed = theme.apply();
  eq(changed.wrote, 2, "档变了 → 两个容器各写一次");
  eq(changed.theme, "white", "返回值跟着变 white");
}

console.log("[9] 零副作用：不建节点、不注入样式、不碰存储");
{
  const win = makeWindow();  // localStorage 取值即抛
  const doc = makeDoc({ containers: 1 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  let threw = false;
  let theme = null;
  try { theme = run(win, doc); } catch { threw = true; }
  eq(threw, false, "localStorage 取值抛异常时不冒泡");
  eq(Boolean(theme), true, "API 仍然可用");
  eq(doc.__created, [], "没有创建任何 DOM 节点（没有按钮、没有 style）");
  eq(doc.body.getAttribute("data-theme"), undefined, "body 未被写 data-theme");
  eq(doc.documentElement.getAttribute("data-theme"), undefined, "html 未被写 data-theme");
  eq(theme.apply().theme, "dusk", "apply() 仍然正常");
}

console.log("[10] 单个容器写失败不影响其它");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 2, failIndex: 0 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  let threw = false;
  let theme = null;
  try { theme = run(win, doc); } catch { threw = true; }
  eq(threw, false, "容器 setAttribute 抛异常时不冒泡");
  eq(doc.__nodes[0].getAttribute("data-theme"), undefined, "坏容器保持原样");
  eq(doc.__nodes[1].getAttribute("data-theme"), "dusk", "好容器照常写入");
  eq(Boolean(theme), true, "API 仍然可用");
}

console.log("[11] 没有 MutationObserver 时只在启动应用一次");
{
  const win = makeWindow({ observer: false });
  const doc = makeDoc({ containers: 1 });
  doc.body.setAttribute("data-ds-dark-theme", "");
  let threw = false;
  try { run(win, doc); } catch { threw = true; }
  eq(threw, false, "没有 MutationObserver 时不抛");
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "启动时仍然应用了一次");
}

console.log("[12] readyState=loading 时等 DOMContentLoaded");
{
  const win = makeWindow();
  const doc = makeDoc({ containers: 1, readyState: "loading" });
  doc.body.setAttribute("data-ds-dark-theme", "");
  const theme = run(win, doc);
  eq(Boolean(theme), true, "API 先挂出来");
  eq(doc.__nodes[0].getAttribute("data-theme"), undefined, "文档还在加载 → 先不写");
  eq((doc.listeners.DOMContentLoaded || []).length, 1, "挂了 DOMContentLoaded");
  for (const fn of doc.listeners.DOMContentLoaded) fn({});
  eq(doc.__nodes[0].getAttribute("data-theme"), "dusk", "加载完成后写入 dusk");
}

console.log("[13] 原生全屏根必须铺当前主题底色（不能透出黑色 ::backdrop）");
{
  const cssPath = path.join(ROOT, "overlay", "snippets", "rt-skin.css");
  const css = fs.readFileSync(cssPath, "utf8");
  eq(/\.rt-dock\.rt-embedded:fullscreen/.test(css), true, "嵌入形态 :fullscreen 规则优先于透明嵌入样式");
  eq(/\.rt-dock\.rt-embedded:-webkit-full-screen/.test(css), true, "嵌入形态覆盖 WebKit 兼容伪类");
  eq(/\.rt-full:fullscreen/.test(css) && /\.rt-full:-webkit-full-screen/.test(css), true, "独立全屏形态同样铺主题底色");
  eq(/\.rt-dock\.rt-embedded:fullscreen,[\s\S]*?background:\s*var\(--rt-bg-base\)\s*!important/.test(css), true, "全屏根使用当前主题 --rt-bg-base 且覆盖透明嵌入规则");
}

console.log("[14] 提示词页开关与状态页开关同一视觉，且进入常驻主样式");
{
  const cssPath = path.join(ROOT, "overlay", "snippets", "prompt-switch.css");
  const css = fs.readFileSync(cssPath, "utf8");
  const rule = (selector) => {
    const hit = new RegExp(selector + "\\s*\\{([^{}]*)\\}").exec(css);
    return hit ? hit[1] : "";
  };
  const scope = '\\.dshpp-page \\.dshpp-composer-settings \\.dshpp-setting-row';
  const base = rule(scope + ' input\\[role="switch"\\]');
  const checked = rule(scope + ' input\\[role="switch"\\]:checked');
  const knob = rule(scope + ' input\\[role="switch"\\]::before');
  const knobOn = rule(scope + ' input\\[role="switch"\\]:checked::before');
  const row = rule(scope);
  eq(/appearance:\s*none;/.test(base) && /width:\s*42px;/.test(base) && /height:\s*24px;/.test(base) && /border-radius:\s*99px;/.test(base) && /background:\s*var\(--dshpp-bg-2\);/.test(base) && /background:\s*var\(--pg-accent\);/.test(checked) && /border-color:\s*var\(--pg-accent\);/.test(checked), true, "轨道 42×24、离态底色与选中 --pg-accent 蓝同状态页");
  eq(/content:\s*"";/.test(knob) && /display:\s*block;/.test(knob) && /width:\s*18px;/.test(knob) && /height:\s*18px;/.test(knob) && /background:\s*#fff;/.test(knob) && /box-shadow:\s*0 1px 3px rgba\(0,\s*0,\s*0,\s*\.25\);/.test(knob) && /transform:\s*translateX\(18px\);/.test(knobOn), true, "18px 白色滑块、投影与 18px 位移同状态页");
  eq(/padding-inline:\s*37px;/.test(row), true, "行左右缩进 37px，与状态页开关卡片内的文字和轨道对齐");
  eq(/max-width: 520px\) \{[\s\S]*?padding-inline:\s*31px;/.test(css) && /max-width: 400px\) \{[\s\S]*?padding-inline:\s*26px;/.test(css), true, "窄屏行缩进随状态页卡片内边距收紧（31px / 26px）");
  eq(/@container purge-page \(max-width: 640px\) \{[\s\S]*?\.dshpp-page \.dshpp-composer-settings \.dshpp-setting-row input\[role="switch"\] \{\s*width:\s*46px;\s*height:\s*26px;[\s\S]*?input\[role="switch"\]::before \{\s*width:\s*20px;\s*height:\s*20px;[\s\S]*?checked::before \{\s*transform:\s*translateX\(20px\);/.test(css), true, "窄容器下与状态页同步放大（46×26、20px 滑块、位移 20px）");
}

/* 汇总行格式与其它 test-*.mjs 一致：verify [33] 按「N 通过 / M 失败」汇总断言数 */
console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);