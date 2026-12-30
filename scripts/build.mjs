#!/usr/bin/env node
// [dsh-purge-plus] 构建：vendor/community + overlay → dist/package → dist/*.tgz
//
// 不变式：
//   · vendor/ 永远不被写入（只在构建时读取），升级时整目录替换即可。
//   · overlay 的改动面（计数方法学见 docs/02）：
//       - 新增文件：overlay/files/** + overlay/snippets/**
//       - 锚点编辑：overlay/edits.mjs **881 条**（required 881 / required:false 0）
//       - snippet 注入点：§3c **61 处**（只注入 client.js；lib/redteam/client.js 是上游源占位文件，不加载）
//       - 品牌文案替换：§3b 4 条；页签修正：§3d
//     这三个数字由 verify [26] 组现场复算守卫（连这条注释里的数字一起查：
//     注释写 179 而实际 192 时，读注释的人会以为改动面比真实的小）。
//   · 任何锚点命中数 ≠ 1 立刻失败，并打印文件、锚点、实际命中次数。

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { buildEdits, resolveRepo } from "../overlay/edits.mjs";
import { findSyntaxErrors, formatSyntaxErrors } from "./syntax-gate.mjs";
import { contentDigest, writeManifest, manifestPath, copyContentTree, countContentFiles, isAppleMetadataFile, readManifest, verifyTgzReuse } from "./build-manifest.mjs";
import { archiveTgz } from "./tar-flags.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const VENDOR = path.join(ROOT, "vendor", "community");
const OVERLAY_FILES = path.join(ROOT, "overlay", "files");
const BUILD = path.join(ROOT, "dist", "build");
const PKG = path.join(BUILD, "package");

const log = (s) => console.log(s);
const die = (s) => { console.error("✗ " + s); process.exit(1); };

/* 构建输入的唯一定义处（R26）：拷什么进包、哪些算输入，都从这一处来。
   在此之前同一份清单在 build.mjs 与 check-tracked.mjs 各存一份，R25 已经因为
   两边漂开而漏算过三个输入。

   用动态 import 而不是静态的：静态 import 在文件缺失时抛的是
   `ERR_MODULE_NOT_FOUND` + 一坨栈，看不出「该建哪个文件」。R26 审计把那条
   die 判成「不可达」—— 它确实永远走不到，因为模块加载先炸了。 */
let SHIPPED_HELPERS = [];
let SHIPPED_DATA = [];
let BUILD_INPUTS = [];
let NON_BUILD_FILES = [];
try {
  const mod = await import("./build-inputs.mjs");
  SHIPPED_HELPERS = mod.SHIPPED_HELPERS || [];
  SHIPPED_DATA = mod.SHIPPED_DATA || [];
  BUILD_INPUTS = mod.BUILD_INPUTS || [];
  NON_BUILD_FILES = mod.NON_BUILD_FILES || [];
} catch (e) {
  die(`scripts/build-inputs.mjs 读不出来（构建输入的唯一定义处）：${e.message}`);
}

/* 先把「清单里的文件都在不在」查完，**再动 dist/**。
   R26 审计实测：旧顺序是先 rmSync(BUILD) 再逐个 die，失败时留下一个
   半成品 dist/build/package（125 个文件 + package.json 齐全），而 verify.mjs:44
   只查 package.json 就照跑 —— 后续验收对着半成品跑，红得莫名其妙。 */
{
  const missing = [...SHIPPED_HELPERS, ...SHIPPED_DATA]
    .filter((n) => !fs.existsSync(path.join(ROOT, "scripts", n)));
  if (missing.length > 0) {
    die(`build-inputs.mjs 登记了不存在的文件：${missing.join("、")}（还没动 dist/，可以安全重试）`);
  }
}

// ── 0. 前置检查 ────────────────────────────────────────────────────
if (!fs.existsSync(path.join(VENDOR, "package.json"))) die(`vendor/community 不完整: ${VENDOR}`);
const basePkg = JSON.parse(fs.readFileSync(path.join(VENDOR, "package.json"), "utf8"));
const baseVersion = basePkg.version;
const repo = resolveRepo();
const REPO_SLUG = `${repo.owner}/${repo.repo}`;
const plusRev = Number(process.env.PLUS_REV || repo.revision || basePkg.plus?.revision || 1);
// [dsh-purge-plus] 版本号与基座解耦：公开 SemVer（overlay/repo.json 的 version）
// 与内部 overlay revision 分开维护；0.2.0 起不再用 revision 拼公开版本。
// 旧方案 `<基座版本>-plus.N` 把上游版本写进了本包版本号里：上游升版会让本包
// 跳一个次版本（1.7.20-plus.9 → 1.7.21-plus.1），而「我们自己改了什么」反而看不出来；
// 上游版本还会跟着版本号散落到面板、徽章、页脚、发行资产名里，上游一更新全都要改。
// 基座版本仍然记进 package.json 的 plus.base 做溯源，不参与版本号。
const version = process.env.PLUS_VERSION || repo.version || `0.1.${plusRev}`;
if (!/^\d+\.\d+\.\d+$/.test(version)) die(`版本号必须形如 X.Y.Z，当前 ${version}`);

log(`上游基座  ${basePkg.name}@${baseVersion}（仅溯源，不进版本号）`);
log(`本仓库版  dsh-purge-plus@${version}`);
log(`发布坐标  ${REPO_SLUG}` + (repo.owner === "OWNER" ? "  ⚠ 仍是占位，用 GITHUB_REPO 或 overlay/repo.json 改成真实账号" : ""));

// ── 1. 重置 staging 并复制 vendor ──────────────────────────────────
const previousManifest = readManifest(BUILD);
const previousManifestPath = manifestPath(BUILD);
// Keep the last trusted marker until a replacement has been written and renamed.
const keepPreviousManifest = fs.existsSync(previousManifestPath) && fs.lstatSync(previousManifestPath).isFile();
if (fs.existsSync(BUILD)) {
  for (const name of fs.readdirSync(BUILD)) {
    const entry = path.join(BUILD, name);
    if (keepPreviousManifest && entry === previousManifestPath) continue;
    fs.rmSync(entry, { recursive: true, force: true });
  }
}
fs.mkdirSync(PKG, { recursive: true });
copyContentTree(VENDOR, PKG);
log(`✓ vendor/community → dist/build/package（${countContentFiles(PKG)} 个文件）`);

/* 本轮被写过的产物文件（相对路径）。语法闸门只查这个集合：
   风险集中在「我们改过的地方」，而逐文件起 node 进程在整包上要几十秒。 */
const touched = new Set();

// ── 2. 覆盖新增文件 ───────────────────────────────────────────────
copyContentTree(OVERLAY_FILES, PKG);
{
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (isAppleMetadataFile(entry)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
      else touched.add(rel);
    }
  };
  walk(OVERLAY_FILES, "");
}
log(`✓ overlay/files 覆盖完成`);

/* R39：社区版的 lib/redteam/client.js 是**源占位文件** —— 文件头自述不再作为独立
   浏览器模块加载，package.json 也没有导出它，271 KB、运行时零加载。
   代价是它会骗人：一条本该修线上靶标下拉框的编辑打在了它身上（#398），
   于是线上 bug 连续几版都"已修"。直接从产物里去掉，留着还会有人往里写。 */
for (const rel of ["lib/redteam/client.js"]) {
  const fp = path.join(PKG, rel);
  if (!fs.existsSync(fp)) die(`裁剪：${rel} 不存在 —— 上游改了结构，先核对再删这条`);
  fs.rmSync(fp);
  log(`✓ 裁剪不加载的源占位文件 ${rel}`);
}

/* R2 产物瘦身：vendor 快照把上游开发期内容原样带进了包 —— 59 个上游 CI/安装
   脚本、150+ 篇上游维护/发布文档、locale 目录、市场元数据，合计约 3 MB（过半 tgz）。
   保留规则只有一条：运行期有引用才留下（逐个 grep 产物 lib/bin/client.js 取证，
   清单与证据见 docs/refactor/02-r2-trim.md）：
   · scripts/ 只留 export-engagement-report.mjs（导出报告 CLI）；上游 1.8.13 已从
     npm 发行物排除可选旧脚本 redteam-setup.sh，缺失属正常 —— §2d 会把本仓验收脚本
     重新拷进来，这里先整目录清掉，不留「两份 scripts」；
   · docs/ 只留许可硬约束两件（docs/LICENSING.md §2「绝不能删」）与
     INSTALLATION.md（lib/install-registry.js 的报错文案指到它）；
   · locale/、screenshots.json、README.zh-CN.md 无任何运行期引用
     （README.zh-CN.md 是上游社区版文案，留着只会让人以为装错了包）。
   上游升级若新增了被运行期引用的文件，往对应 keep 集合里补名。 */
{
  const trimDir = (rel, keep) => {
    const dir = path.join(PKG, rel);
    for (const name of keep) {
      if (!fs.existsSync(path.join(dir, name))) die(`裁剪：${rel}/${name} 不存在 —— 上游改了结构，先核对再裁`);
    }
    let dropped = 0;
    for (const name of fs.readdirSync(dir)) {
      if (keep.includes(name)) continue;
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      dropped += 1;
    }
    log(`✓ ${rel}/ 裁剪 ${dropped} 项（保留 ${keep.length}：${keep.join("、")}）`);
  };
  trimDir("scripts", ["export-engagement-report.mjs"]);
  trimDir("docs", ["redteam-upstream-LICENSE", "redteam-upstream-DISCLOSURE"]);
  /* AGENTS.md 也裁掉（R41 gates F9）：它是上游 community 的维护者指南，
     版本/目标/包名/命令全是 community 的，随包只会误导在包目录里干活的 agent。
     要么 plus 专用、要么不带；最小选择是不带 —— 安装目录不是工作区，没有消费者。 */
  for (const rel of ["locale", "screenshots.json", "README.zh-CN.md", "AGENTS.md"]) {
    const fp = path.join(PKG, rel);
    if (!fs.existsSync(fp)) die(`裁剪：${rel} 不存在 —— 上游改了结构，先核对再删这条`);
    fs.rmSync(fp, { recursive: true });
    log(`✓ 裁剪无引用项 ${rel}`);
  }
  /* 上游 1.8.x 在 vendor 里带入了测试、面板源码、CI 与发布元数据；它们不是运行期
     依赖。这里按“存在才裁”处理，保持 1.7.33 基线构建结果不变，并为后续升级
     预先守住“发行物不含测试工具链”的边界。 */
  for (const rel of [
    "test", "packages", ".github", "market", ".gitignore", ".npmignore",
    "NATIVE-PANEL.md", "package-lock.json", "release-notes.md",
  ]) {
    const fp = path.join(PKG, rel);
    if (!fs.existsSync(fp)) continue;
    fs.rmSync(fp, { recursive: true, force: true });
    log(`✓ 裁剪上游非运行期项 ${rel}`);
  }
}

/* 随包的数据文件与独立构建器：清单同样来自 build-inputs.mjs 的 SHIPPED_DATA。
   R26 之前这里是三段手写的拷贝代码，各自一句 log —— 新增一个数据文件就得记得
   在这儿再抄一段，忘了就是「装好的包里那一组退化成全部放行」。
   R25 加断言基线时正是这么抄的，只是当时没意识到第三段也会来。 */
{
  /* SHIPPED_HELPERS 现在是空数组（用户要求：测试/验收工具链不随包），
     循环自然一次都不执行。保留它有两个理由：① check-single-source 要求
     「import 了就要消费」；② 将来真有需要随包的辅助脚本，往清单里加一行即可。 */
  for (const name of SHIPPED_HELPERS) {
    const src = path.join(ROOT, "scripts", name);
    if (!fs.existsSync(src)) die(`随包辅助脚本缺失：scripts/${name}（build-inputs.mjs 里登记了它）`);
    fs.mkdirSync(path.join(PKG, "scripts"), { recursive: true });
    fs.copyFileSync(src, path.join(PKG, "scripts", name));
    log(`✓ scripts/${name} 已随包分发`);
  }
  const howto = {
    "build-cve-db.mjs": "redteam_cve 的报错里写的就是「在插件目录跑 node scripts/build-cve-db.mjs --install」",
    "anchor-idempotent-baseline.json": "verify [58] 要读它判「新增锚点有没有违规」",
    "assertion-baseline.json": "verify [60] 要读它判「哪个脚本少了断言」",
    "assertion-intent-baseline.json": "verify [61] 要读它判「断言强度有没有变弱」",
  };
  for (const name of SHIPPED_DATA) {
    const src = path.join(ROOT, "scripts", name);
    const dst = path.join(PKG, "scripts", name);
    if (!fs.existsSync(src)) die(`随包数据文件缺失：scripts/${name}（build-inputs.mjs 里登记了它）`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    log(`✓ scripts/${name} 已随包分发（${howto[name] || "构建输入"}）`);
  }
}

/* ── 用户要求：GitHub 与发行物只放用户需要的东西 ─────────────
   测试/验收工具链（test-*.mjs、verify.mjs、check-*.mjs、基线 JSON、fixtures、
   以及只服务于「包内跑验收」的 overlay 副本）只在本机保留：
     · 不进公开仓库（.gitignore 已排除）
     · 不进 tgz（这里不再复制）
   装好的包只包含插件运行所需：lib/、client.js、package.json、cordis.patch.yml、
   README、许可证。
   代价：装完不能在包根跑 verify 自证。兼容性声明的证据留在仓库与本机
   验收日志里，不再随产物分发。 */
log("✓ 发行物不含测试/验收工具链（用户要求：GitHub 只放用户需要的东西）");

// 包内 README 用本仓库的：vendor 带的是 community 的 README，装完在面板里
// 看到的会是「dsh-purge Community」，用户会以为装的是别人的包。
fs.copyFileSync(path.join(ROOT, "README.md"), path.join(PKG, "README.md"));
/* 英文版也带上：验收里「文档组数一致」两组会读它，缺了包内跑 verify 直接 ENOENT。 */
fs.copyFileSync(path.join(ROOT, "README.en.md"), path.join(PKG, "README.en.md"));
log(`✓ README.md 用本仓库版本覆盖`);

// 本仓库的维护文档**不进发行物**（docs/ 已从仓库与包内一并移除，只在本机保留）。
// 合规义务不依赖它：Apache-2.0 §4(b) 的逐文件改动记录在 NOTICE-PLUS.md 第 2 节，
// 随包分发；docs/LICENSING.md 只是同一份记录的扩展清单。
// 这里做的是反向守卫：万一将来有人把 docs 复制回来，构建直接失败。
{
  const localDocs = path.join(ROOT, "docs");
  if (fs.existsSync(localDocs)) {
    const names = fs.readdirSync(localDocs).filter((f) => f.endsWith(".md"));
    const leaked = names.filter((f) => fs.existsSync(path.join(PKG, "docs", f)));
    if (leaked.length) die(`发行物里出现了本仓库维护文档：${leaked.join(", ")}（docs/ 只在本机保留）`);
    log(`✓ 本仓库 docs 未随包分发（本机 ${names.length} 个，包内 0 个）`);
  } else {
    log(`✓ 本仓库 docs 未随包分发（本机无 docs/，跳过）`);
  }
}

// ── 3. 应用精确锚点编辑 ───────────────────────────────────────────
const EDITS = buildEdits(repo);
let applied = 0, warned = 0;
const editTexts = new Map();
const changedFiles = new Set();
for (const [i, e] of EDITS.entries()) {
  const fp = path.join(PKG, e.file);
  const tag = `#${i + 1} ${e.file}`;
  if (!fs.existsSync(fp)) {
    if (e.required) die(`${tag}: 文件不存在`);
    log(`  ⚠ ${tag}: 文件不存在，跳过`); warned++; continue;
  }
  let src = editTexts.get(e.file);
  if (src === undefined) {
    src = fs.readFileSync(fp, "utf8");
    editTexts.set(e.file, src);
  }
  const want = e.count || 1;

  // regex: true 时 e.find 是正则源串。用于锚点本身含有「会被上游改名/混淆」的
  // 片段（例如仓库坐标）的情况——字面量锚点一旦上游改名就静默失配。
  let hits;
  let next;
  if (e.regex) {
    const re = new RegExp(e.find, "g");
    hits = (src.match(re) || []).length;
    next = () => src.replace(new RegExp(e.find, "g"), () => e.replace);
  } else {
    hits = countOccurrences(src, e.find);
    next = () => (want === 1 ? src.replace(e.find, () => e.replace) : src.split(e.find).join(e.replace));
  }

  if (hits !== want) {
    const msg = `${tag}: 锚点命中 ${hits} 次（要求恰好 ${want} 次）\n    锚点: ${JSON.stringify(e.find.slice(0, 120))}`;
    if (e.required) die(msg);
    log(`  ⚠ ${msg}`); warned++; continue;
  }
  // 用函数形式做替换：replace 字符串里可能出现 $ 序列（如正则字面量的 $/），
  // 直接传字符串会被 String.replace 当成替换模式解释。
  editTexts.set(e.file, next());
  changedFiles.add(e.file);
  touched.add(e.file);
  applied++;
  log(`  ✓ ${tag}`);
}
for (const rel of changedFiles) fs.writeFileSync(path.join(PKG, rel), editTexts.get(rel));
log(`✓ 编辑完成 applied=${applied} warned=${warned}`);
/* R24（门禁审计 D §3.2）：`warned` 以前只有这一行日志，**没有任何门禁读它** ——
   required:false 的条目失配时构建照样成功、验收全绿，而用户会看到「请先安装社区版」。
   现在 required:false 已经清零（三条用户可见文案/协议身份都升成 required），
   所以这里改成硬失败：谁再往 edits 里加 required:false，就必须同时回答
   「失配了谁来发现」——答案是没人，所以不许加。 */
if (warned > 0) die(`有 ${warned} 条 required:false 锚点失配（warned=${warned}）—— 构建不允许带着「静默没改」的编辑通过`);

// ── 3b. 用户可见文案里的上游品牌残留 ────────────────────────────────
// 这些不是注释，是面板上真会显示出来的字：兼容性提示、/dsh-purge/community 的
// name 字段、安装失败的报错。改名后还写着「dsh-purge Community / 社区版」会让人
// 以为装错了包。逐条限定命中次数，上游改文案就构建失败，不会静默漏改。
const BRAND_FIXES = [
  ["client.js", "\"dsh-purge Community {version}", "\"dsh-purge-plus {version}", 2],
  ["lib/index.js", 'name:"dsh-purge Community"', 'name:"dsh-purge-plus"', 1],
  ["lib/installed-package.js", "当前 profile 未找到社区版插件安装", "当前 profile 未找到 dsh-purge-plus 安装", 1],
  ["lib/installed-package.js", "当前 profile 有多个社区版安装，无法确定生效入口", "当前 profile 有多个 dsh-purge-plus 安装，无法确定生效入口", 1],
];
for (const [file, from, to, want] of BRAND_FIXES) {
  const fp = path.join(PKG, file);
  if (!fs.existsSync(fp)) die(`品牌残留：${file} 不存在`);
  const src = fs.readFileSync(fp, "utf8");
  const hits = src.split(from).length - 1;
  if (hits !== want) die(`品牌残留：${file} 里 ${JSON.stringify(from.slice(0, 40))} 命中 ${hits} 次（要求 ${want}）`);
  fs.writeFileSync(fp, src.split(from).join(to));
}
log(`✓ 用户可见文案去上游品牌（${BRAND_FIXES.length} 条）`);

// ── 3c. 演练台：移植 safe 的「凭据与文件」页 ────────────────────────
// 代码块放在 overlay/snippets/artifacts-tab.js（长段 JSX，不适合塞进字符串数组）。
//
// R39 起本包只有一份 UI 产物：lib/redteam/client.js（上游源占位）已在 §2b 裁掉，
// 59 条 SNIPPETS 全部注入 client.js（dialect 恒为 "panel"）。
const SNIPPET_DIR = path.join(ROOT, "overlay", "snippets");
const snippetCache = new Map();
function readSnippet(name) {
  const key = name || "artifacts-tab.js";
  if (!snippetCache.has(key)) snippetCache.set(key, fs.readFileSync(path.join(SNIPPET_DIR, key), "utf8"));
  return snippetCache.get(key);
}
/** 把 snippet 适配到某一份产物的方言。 */
/* 演练台 IIFE 的作用域边界。
 *
 * 同一个 client.js 里有两套方言，靠位置区分，不是靠片段自报：
 *   演练台 IIFE 内 —— h2 / import_react2 / api（IIFE 自己声明的）
 *   面板顶层     —— h  / import_react  / apiUrl（src/shared/react.js 第 47-48 行）
 *
 * 0.1.183 的白屏就是这套判断缺失的后果：panel 方言一律改写 h → h2，
 * 而兜底组件与角标都插在 IIFE 外面，于是 render 一进去就 ReferenceError，
 * 兜底自己把面板打死。
 *
 * 边界用「dock.js 之前那一行是 IIFE 收尾」定位：文件里成百上千对 CSS 花括号，
 * 数括号必然被字符串里的 { } 带偏。
 */
function drillSpan(text) {
  const end = text.indexOf("\n// src/state/dock.js");
  if (end < 0) return null;
  const start = text.lastIndexOf("var __dshPurgeDrill = (() => {", end);
  return start < 0 ? null : [start, end];
}

function adaptSnippet(text, scope = "drill") {
  const dedent = (s) =>
    s.split("\n").map((line) => (line.startsWith("  ") ? line.slice(2) : line)).join("\n");
  if (scope === "top") {
    // 面板顶层：h( 原样保留，React.x → import_react.default.x
    return dedent(text.replace(/\bReact\./g, "import_react.default."));
  }
  // 演练台 IIFE 内：h → h2，React.x → import_react2.default.x
  return dedent(
    text
      .replace(/\bReact\./g, "import_react2.default.")
      .replace(/(^|[^\w$.])h\(/g, "$1h2(")
  );
}

const SNIPPETS = [
  {
    file: "client.js", dialect: "panel", what: "面板崩溃兜底",
    anchor: "function DetailSettings({ view, t, runtime, subscribeRuntime } = {}) {", mode: "before",
    src: "panel-error-guard.js",
  },
  {
    file: "client.js", dialect: "panel", what: "凭据与文件组件（面板内嵌版）",
    anchor: "  function FindingsTab(props) {", mode: "before",
  },
  {
    file: "client.js", dialect: "panel", what: "页签按钮（面板内嵌版）",
    anchor: '      ["chain", "', mode: "before", text: '      ["artifacts", "\u51ED\u636E\u4E0E\u6587\u4EF6"],\n',
  },
  {
    file: "client.js", dialect: "panel", what: "body 分发（面板内嵌版）",
    anchor: '    else if (st.tab === "scores")\n', mode: "before",
    text: '    else if (st.tab === "artifacts")\n      body = h2(ArtifactsTab, { engagement: eng, refreshKey });\n',
  },
  {
    file: "client.js", dialect: "panel", what: "清理清单组件（面板内嵌版）",
    anchor: "  function FindingsTab(props) {", mode: "before", src: "cleanup-panel.js",
  },
  {
    file: "client.js", dialect: "panel", what: "会话跟随：状态与取 id 助手",
    anchor: "    const [seen, setSeen] = import_react2.default.useState(null);\n",
    mode: "after",
    text:
      "    /* [dsh-purge-plus] 本会话 → 靶标绑定：启动时问后端「我这个会话绑的是谁」，\n" +
      "       有绑定就切过去。取不到 sessionId 时退化成原来的「跟全局指针」。 */\n" +
      "    const rtSessionId = () => {\n" +
      "      try {\n" +
      "        const runtime = props.runtime;\n" +
      "        const drafts = runtime === undefined ? legacyDrafts : runtime && runtime.drafts;\n" +
      "        if (!drafts || runtime !== undefined && (!runtime || typeof runtime.allowed !== \"function\" || typeof runtime.active !== \"function\")) return \"\";\n" +
      "        const sessionId = props.sessionId || drafts.currentSessionId(drafts.hostSessions()) || \"\";\n" +
      "        return runtime === undefined || runtime.active() && runtime.allowed(sessionId) ? sessionId : \"\";\n" +
      "      } catch (e) {\n" +
      "        return \"\";\n" +
      "      }\n" +
      "    };\n" +
      "    const [boundEng, setBoundEng] = import_react2.default.useState(null);\n" +
      "    const [following, setFollowing] = import_react2.default.useState(false);\n" +
      "    const rtActivationGeneration = import_react2.default.useRef(0);\n" +
      "    const rtEngRef = import_react2.default.useRef(null);\n" +
      "    rtEngRef.current = eng;\n" +
      "    const rtBoundEngRef = import_react2.default.useRef(null);\n" +
      "    rtBoundEngRef.current = boundEng;\n" +
      "    const rtPendingActivation = import_react2.default.useRef(null);\n" +
      "    const rtPendingActivationTarget = import_react2.default.useRef(null);\n" +
      "    const [rtUnbinding, setRtUnbinding] = import_react2.default.useState(false);\n" +
      "    const rtUnbindingRef = import_react2.default.useRef(false);\n" +
      "    const rtEngagementsRef = import_react2.default.useRef([]);\n" +
      "    rtEngagementsRef.current = engagements;\n" +
      "    const rtRuntime = props.runtime;\n" +
      "    const [, setRtRuntimeRevision] = import_react2.default.useState(0);\n" +
      "    import_react2.default.useEffect(() => {\n" +
      "      if (rtRuntime === undefined || typeof rtRuntime.onActiveChange !== \"function\") return;\n" +
      "      return rtRuntime.onActiveChange(() => {\n" +
      "        rtActivationGeneration.current += 1;\n" +
      "        setRtRuntimeRevision((value) => value + 1);\n" +
      "      });\n" +
      "    }, [rtRuntime]);\n",
  },
  {
    file: "client.js", dialect: "panel", what: "会话跟随：启动时优先用绑定",
    anchor:
      "    const refreshList = async (id) => {\n" +
      "      const seq = ++listSeq.current;\n" +
      "      try {\n" +
      "        const result = await api({ op: \"bootstrap\" });\n" +
      "        if (seq === listSeq.current) syncList(result, id, true);\n" +
      "      } catch (error) {\n" +
      "        if (seq === listSeq.current) setErr(String(error.message || error));\n" +
      "      }\n" +
      "    };\n",
    mode: "replace",
    text:
      "    const refreshList = async (id, refresh = true) => {\n" +
      "      const seq = ++listSeq.current;\n" +
      "      try {\n" +
      "        const result = await api({ op: \"bootstrap\" });\n" +
      "        if (seq !== listSeq.current) return;\n" +
      "        const listed = result && Array.isArray(result.engagements) ? result.engagements : [];\n" +
      "        /* [dsh-purge-plus] 本会话绑定优先于全局「当前靶标」指针：\n" +
      "           多会话并行时指针只有一个，跟着它会把别人的靶标显示到自己面板上。 */\n" +
      "        let preferred = id;\n" +
      "        if (!preferred) {\n" +
      "          const sid0 = rtSessionId();\n" +
      "          if (sid0) {\n" +
      "            try {\n" +
      "              const b = await api({ op: \"sessionBinding\", session: sid0 });\n" +
      "              if (seq !== listSeq.current) return;\n" +
      "              if (b && b.ok === true && b.bound && listed.some((x) => x.id === b.bound)) {\n" +
      "                rtBoundEngRef.current = b.bound;\n" +
      "                setBoundEng(b.bound);\n" +
      "                setFollowing(true);\n" +
      "                preferred = b.bound;\n" +
      "              } else {\n" +
      "                rtBoundEngRef.current = null;\n" +
      "                setBoundEng(null);\n" +
      "                setFollowing(false);\n" +
      "              }\n" +
      "            } catch {\n" +
      "            }\n" +
      "          }\n" +
      "        }\n" +
      "        syncList(result, preferred, refresh);\n" +
      "      } catch (error) {\n" +
      "        if (seq === listSeq.current) setErr(String(error.message || error));\n" +
      "      }\n" +
      "    };\n",
  },
  {
    file: "client.js", dialect: "panel", what: "会话跟随：切换靶标时一并落盘",
    anchor:
      "              ++listSeq.current;\n" +
      "              api({\n" +
      "                op: \"activateEngagement\",\n" +
      "                engagement: e.target.value\n" +
      "              }).catch(() => {\n" +
      "              });\n",
    mode: "replace",
    text:
      "              /* [dsh-purge-plus] 先等后端确认再改 UI；失败保留原靶标并显示原因。 */\n" +
      "              if (rtUnbindingRef.current) return;\n" +
      "              const nextEng = e.target.value;\n" +
      "              ++listSeq.current;\n" +
      "              const sid1 = rtSessionId();\n" +
      "              const picked = (engagements.find((x) => x.id === nextEng) || {}).name;\n" +
      "              const activation = ++rtActivationGeneration.current;\n" +
      "              const activationRequest = api({\n" +
      "                op: \"activateEngagement\",\n" +
      "                engagement: nextEng,\n" +
      "                session: sid1 || void 0,\n" +
      "                name: picked\n" +
      "              });\n" +
      "              rtPendingActivation.current = activationRequest;\n" +
      "              rtPendingActivationTarget.current = nextEng;\n" +
      "              activationRequest.then((r) => {\n" +
      "                if (activation !== rtActivationGeneration.current) return;\n" +
      "                if (!r || r.ok === false) {\n" +
      "                  setErr(\"切换靶标失败：\" + ((r && r.error) || \"服务端未确认\"));\n" +
      "                  return;\n" +
      "                }\n" +
      "                if (!rtEngagementsRef.current.some((x) => x.id === nextEng)) return;\n" +
      "                ++listSeq.current;\n" +
      "                rtEngRef.current = nextEng;\n" +
      "                rtBoundEngRef.current = sid1 ? nextEng : null;\n" +
      "                setEng(nextEng);\n" +
      "                setFollowing(Boolean(sid1));\n" +
      "                setBoundEng(sid1 ? nextEng : null);\n" +
      "                setErr(null);\n" +
      "                loadSnapshot(nextEng);\n" +
      "              }, (error) => {\n" +
      "                if (activation === rtActivationGeneration.current) setErr(\"切换靶标失败：\" + String((error && error.message) || error));\n" +
      "              }).finally(() => {\n" +
      "                if (rtPendingActivation.current === activationRequest) { rtPendingActivation.current = null; rtPendingActivationTarget.current = null; }\n" +
      "              });\n",
  },
  {
    file: "client.js", dialect: "panel", what: "会话跟随：跟随徽章",
    anchor:
      "            (x) => h2(\"option\", { key: x.id, value: x.id }, x.name || x.id || \"\\u672A\\u547D\\u540D\")\n" +
      "          )\n" +
      "        ),\n",
    mode: "after",
    text:
      "        following && boundEng && engagements.some((x) => x.id === boundEng) ? h2(\n" +
      "          \"button\",\n" +
      "          {\n" +
      "            className: \"rt-btn\",\n" +
      "            title: \"\\u672C\\u9762\\u677F\\u8DDF\\u968F\\u672C\\u4F1A\\u8BDD\\u7ED1\\u5B9A\\u7684\\u9776\\u6807\\uFF1B\\u70B9\\u4E00\\u4E0B\\u89E3\\u7ED1\\uFF0C\\u6539\\u4E3A\\u8DDF\\u968F\\u5168\\u5C40\\u300C\\u5F53\\u524D\\u9776\\u6807\\u300D\",\n" +
      "            onClick: async () => {\n" +
      "              if (rtUnbindingRef.current) return;\n" +
      "              const sid2 = rtSessionId();\n" +
      "              const pending = rtPendingActivation.current;\n" +
      "              rtUnbindingRef.current = true;\n" +
      "              setRtUnbinding(true);\n" +
      "              try {\n" +
      "                if (pending) {\n" +
      "                  try { await pending; } catch { /* 原回调已经报告错误 */ }\n" +
      "                }\n" +
      "                if (sid2) {\n" +
      "                  const r2 = await api({ op: \"bindSessionEngagement\", session: sid2, engagement: \"\" });\n" +
      "                  if ((!r2 || r2.ok !== true) && !(r2 && r2.ok === false && !r2.error)) {\n" +
      "                    setErr(\"解除会话绑定失败：\" + ((r2 && r2.error) || \"服务端未确认\"));\n" +
      "                    return;\n" +
      "                  }\n" +
      "                }\n" +
      "                rtBoundEngRef.current = null;\n" +
      "                setFollowing(false);\n" +
      "                setBoundEng(null);\n" +
      "                await refreshList(null);\n" +
      "              } catch (error) {\n" +
      "                setErr(\"解除会话绑定失败：\" + String((error && error.message) || error));\n" +
      "              } finally {\n" +
      "                rtUnbindingRef.current = false;\n" +
      "                setRtUnbinding(false);\n" +
      "              }\n" +
      "            }\n" +
      "          },\n" +
      "          \"\\u8DDF\\u968F\\u672C\\u4F1A\\u8BDD\"\n" +
      "        ) : null,\n",
  },
  {
    file: "client.js", dialect: "panel", src: "session-map.js",
    what: "会话关系图组件（面板内嵌版）", anchor: "  function AgentsTab(props) {", mode: "before",
  },
  {
    file: "client.js", dialect: "panel", what: "会话关系图挂进智能体页（面板内嵌版）",
    anchor: "        h2(ConcurrencyCard, { concurrency, onSaved: load }),", mode: "before",
    text: "        h2(SessionMap, { refreshKey, sessionId: props.sessionId, onPick: props.onPick }),\n",
  },
  {
    file: "client.js", dialect: "panel", src: "session-map.css",
    what: "会话关系图样式（面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", src: "md-render.js",
    what: "markdown 渲染器（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", src: "md-render.css",
    what: "markdown 渲染样式（面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", src: "attention-card.js",
    what: "等谁卡片组件（面板内嵌版）", anchor: "  function AgentsTab(props) {", mode: "before",
  },
  {
    file: "client.js", dialect: "panel", what: "等谁卡片挂进智能体页（面板内嵌版）",
    anchor: "        h2(ConcurrencyCard, { concurrency, onSaved: load }),", mode: "before",
    text: "        h2(AttentionCard, { engagement: eng, refreshKey, sessionId: props.sessionId }),\n",
  },
  {
    file: "client.js", dialect: "panel", what: "会话关系图：点节点切靶标（面板内嵌版）",
    anchor: '      body = h2(AgentsTab, { engagement: eng, refreshKey });',
    mode: "replace",
    text:
      "      body = h2(AgentsTab, {\n" +
      "        engagement: eng,\n" +
      "        refreshKey,\n" +
      "        sessionId: (typeof rtSessionId === \"function\" ? rtSessionId() : \"\"),\n" +
      "        /* [dsh-purge-plus] 会话图上的靶标可点：点了就切过去（safe 的图只能看） */\n" +
      "        onPick: (id) => {\n" +
      "          if (!id) return;\n" +
      "          setEng(id);\n" +
      "          loadSnapshot(id);\n" +
      "        }\n" +
      "      });",
  },
  {
    file: "client.js", dialect: "panel", src: "rt-skin.css",
    what: "皮肤层（token 链，面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", src: "nav-groups.css",
    what: "导航分组样式（面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "页签表加工作总览（面板内嵌版）",
    anchor: '    const tabs = [\n      ["assets", "\\u8D44\\u4EA7\\u6D4B\\u7ED8"],\n',
    text:
      "    const tr = props.t || useT();\n" +
      "    const tabs = [\n" +
      '      ["overview", "\\u5DE5\\u4F5C\\u603B\\u89C8"],\n' +
      '      ["assets", "\\u8D44\\u4EA7\\u6D4B\\u7ED8"],\n',
  },
  {
    file: "client.js", dialect: "panel", src: "overview-tab.js",
    what: "态势首页组件（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", mode: "before",
    what: "态势首页分发（面板内嵌版）",
    anchor: "    else if (!eng) {\n",
    text:
      "    else if (st.tab === \"overview\")\n" +
      "      body = h2(OverviewTab, {\n" +
      "        engagement: eng,\n" +
      "        refreshKey,\n" +
      "        onRefresh: () => setRefreshKey((k) => k + 1),\n" +
      "        onGo: (t) => goTab(t)\n" +
      "      });\n",
  },
  {
    file: "client.js", dialect: "panel", src: "nav-groups-defs.js",
    what: "导航分组定义（面板内嵌版）", mode: "before",
    anchor: "    const full = isFullWindow();\n",
  },
  {
    file: "client.js", dialect: "panel", src: "nav-groups-row.js",
    what: "分组行 + 二级页签过滤（面板内嵌版）", mode: "replace",
    anchor: '      h2(\n        "div",\n        { className: "rt-tabs", role: "tablist" },\n        tabs.map((t) => {',
  },
  {
    file: "client.js", dialect: "panel", src: "theme-toggle.js",
    what: "主题开关（面板内嵌版）", mode: "before",
    anchor: "  function Panel(props) {",
  },
  {
    file: "client.js", dialect: "panel", src: "fullscreen-hook.js",
    what: "站内全屏钩子（面板内嵌版）", mode: "before",
    anchor: "  function Panel(props) {",
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "全屏请求事件常量（面板内嵌版）",
    anchor:
      '  const isFullWindow = () => {\n' +
      '    try {\n' +
      '      return String(window.location.hash || "") === "#redteam-full";\n' +
      '    } catch {\n' +
      '      return false;\n' +
      '    }\n' +
      '  };\n',
    text:
      '  /* [dsh-purge-plus] P5：站内全屏请求事件。 */\n' +
      '  const FULL_REQUEST_EVENT = "rt-open-full";\n' +
      '  /* 请求原地铺满，返回是否被接住（工作台挂载时会 preventDefault）。 */\n' +
      '  const requestInPlaceFull = () => {\n' +
      '    try {\n' +
      '      const ev = new Event(FULL_REQUEST_EVENT, { cancelable: true });\n' +
      '      window.dispatchEvent(ev);\n' +
      '      return Boolean(ev.defaultPrevented);\n' +
      '    } catch (e) {\n' +
      '      return false;\n' +
      '    }\n' +
      '  };\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "全屏状态与进出（面板内嵌版）",
    anchor: "    const full = isFullWindow();\n",
    text:
      "    /* [dsh-purge-plus] P5 站内全屏（面板内嵌版）：同上，只是 hooks 走 import_react2。 */\n" +
      "    const shellRef = import_react2.default.useRef(null);\n" +
      "    const fullscreen = useWorkbenchFullscreen(import_react2.default, shellRef);\n" +
      "    const full = fullscreen.expanded || isFullWindow();\n" +
      "    /* 接住别处的「铺满」请求（preventDefault = 我处理了），顺带把面板打开。 */\n" +
      "    import_react2.default.useEffect(() => {\n" +
      "      const onFull = (event) => {\n" +
      "        try { if (event && event.preventDefault) event.preventDefault(); } catch (e) { /* ignore */ }\n" +
      "        setUI({ open: true });\n" +
      "        void fullscreen.enter();\n" +
      "      };\n" +
      "      window.addEventListener(FULL_REQUEST_EVENT, onFull);\n" +
      "      return () => window.removeEventListener(FULL_REQUEST_EVENT, onFull);\n" +
      "    }, [fullscreen.enter]);\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "进入全屏（面板内嵌版）",
    anchor:
      '      try {\n' +
      '        window.open(\n' +
      '          window.location.href.split("#")[0] + "#redteam-full",\n' +
      '          "_blank",\n' +
      '          "noopener"\n' +
      '        );\n' +
      '      } catch (e) {\n' +
      '        setErr("\\u65E0\\u6CD5\\u6253\\u5F00\\u65B0\\u7A97\\u53E3\\uFF1A" + (e && e.message || e));\n' +
      '      }\n',
    text:
      "      void fullscreen.enter();\n" +
      "      /* 嵌入形态没有 CSS 兜底（宿主 layout containment 会把 fixed 关进右栏），\n" +
      "         原生全屏是唯一手段；没批就退回开新窗口，别让按钮点了没反应。 */\n" +
      "      if (!embedded) return;\n" +
      "      setTimeout(() => {\n" +
      "        try {\n" +
      "          if (document.fullscreenElement) return;\n" +
      "          void fullscreen.exit();\n" +
      '          window.open(window.location.href.split("#")[0] + "#redteam-full", "_blank", "noopener");\n' +
      "        } catch (e) { /* \u5F39\u7A97\u88AB\u62E6 */ }\n" +
      "      }, 250);\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "退出全屏（面板内嵌版）",
    anchor:
      "      try {\n" +
      "        window.close();\n" +
      "      } catch (e) {\n" +
      "      }\n" +
      "      try {\n" +
      "        if (window.location.hash) {\n" +
      '          window.location.hash = "";\n' +
      "          window.location.reload();\n" +
      "        }\n" +
      "      } catch (e) {\n" +
      "      }\n",
    text:
      "      /* [dsh-purge-plus] P5：退出走钩子，原生与 CSS 两层一起收；不再 reload 页面。 */\n" +
      "      void fullscreen.exit();\n" +
      "      if (isFullWindow()) {\n" +
      '        try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) { /* ignore */ }\n' +
      "      }\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "Escape 归钩子（面板内嵌版）",
    anchor:
      "    import_react2.default.useEffect(() => {\n" +
      "      if (!full) return void 0;\n" +
      "      const onKey = (e) => {\n" +
      '        if (e.key === "Escape") exitFull();\n' +
      "      };\n" +
      '      window.addEventListener("keydown", onKey);\n' +
      '      return () => window.removeEventListener("keydown", onKey);\n' +
      "    }, [full]);\n",
    text:
      "    /* Escape 交给钩子统一处理（会跳过嵌套浮层）。这里只补 #redteam-full 直开的情形。 */\n" +
      "    import_react2.default.useEffect(() => {\n" +
      "      if (!isFullWindow() || embedded) return void 0;\n" +
      "      const onKey = (e) => {\n" +
      '        if (e.key === "Escape") exitFull();\n' +
      "      };\n" +
      '      window.addEventListener("keydown", onKey);\n' +
      '      return () => window.removeEventListener("keydown", onKey);\n' +
      "    }, [embedded]);\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "外壳形态：嵌入时不套 .rt-full（面板内嵌版）",
    anchor:
      '    const shellProps = full ? { className: "rt-full", style: { display: "flex" } } : embedded ? {\n',
    text:
      "    /* 嵌入形态不套 .rt-full：宿主 .dshpp-native 的 layout containment 会\n" +
      "       把 position:fixed 关进右侧栏。嵌入形态改用原生全屏。 */\n" +
      '    const shellProps = full && !embedded ? { className: "rt-full", style: { display: "flex" } } : embedded ? {\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "before",
    what: "外壳 ref（面板内嵌版）",
    anchor: '    return h2(\n      "div",\n      shellProps,\n',
    text: "    shellProps.ref = shellRef;\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "全屏样式：让开桌面标题栏 + 嵌入原生全屏兜底（面板内嵌版）",
    anchor: ".rt-full{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;\n",
    text:
      ".rt-full{position:fixed;top:var(--dsh-frame-chrome-top,var(--dsh-frame-top-clearance,var(--dsh-windows-titlebar-height,0px)));right:0;bottom:0;left:0;z-index:60;display:flex;flex-direction:column;\n" +
      ".rt-dock.rt-embedded:fullscreen,.rt-dock.rt-embedded:-webkit-full-screen{position:fixed;inset:0;width:100%;height:100%;z-index:60;background:var(--dsw-alias-bg-base)}\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "退出全屏按钮文案（面板内嵌版）",
    anchor:
      "        full ? h2(\n" +
      '          "button",\n' +
      "          {\n" +
      '            className: "rt-btn",\n' +
      '            title: "\\u56DE\\u5230\\u5E26\\u4FA7\\u680F\\u7684\\u666E\\u901A\\u754C\\u9762\\uFF08\\u6216\\u6309 Esc\\uFF09",\n' +
      "            onClick: exitFull\n" +
      "          },\n" +
      '          "\\u9000\\u51FA\\u5168\\u9762\\u6D4F\\u89C8"\n' +
      "        ) : null,\n",
    text:
      "        full ? h2(\n" +
      '          "button",\n' +
      "          {\n" +
      '            className: "rt-btn",\n' +
      '            title: embedded ? "\\u9000\\u51FA\\u5168\\u5C4F\\uFF08\\u6216\\u6309 Esc\\uFF09" : "\\u56DE\\u5230\\u5E26\\u4FA7\\u680F\\u7684\\u666E\\u901A\\u754C\\u9762\\uFF08\\u6216\\u6309 Esc\\uFF09",\n' +
      "            onClick: exitFull\n" +
      "          },\n" +
      '          embedded ? "\\u9000\\u51FA\\u5168\\u5C4F" : "\\u9000\\u51FA\\u5168\\u9762\\u6D4F\\u89C8"\n' +
      "        ) : null,\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "进入全屏按钮文案（面板内嵌版）",
    anchor:
      "        full || embedded ? null : h2(\n" +
      '          "button",\n' +
      "          {\n" +
      '            className: "rt-btn",\n' +
      '            title: "\\u5728\\u65B0\\u6D4F\\u89C8\\u5668\\u7A97\\u53E3\\u6253\\u5F00\\u5B8C\\u6574\\u63A7\\u5236\\u53F0",\n' +
      "            onClick: openFull\n" +
      "          },\n" +
      '          "\\u5168\\u9762\\u6D4F\\u89C8"\n' +
      "        ),\n",
    text:
      "        full ? null : h2(\n" +
      '          "button",\n' +
      "          {\n" +
      '            className: "rt-btn",\n' +
      '            title: embedded ? "\\u7528\\u6D4F\\u89C8\\u5668\\u539F\\u751F\\u5168\\u5C4F\\u94FA\\u6EE1\\u5C4F\\u5E55\\uFF08Esc \\u9000\\u51FA\\uFF09" : "\\u94FA\\u6EE1\\u5F53\\u524D\\u7A97\\u53E3\\uFF0C\\u4E0D\\u65B0\\u5F00\\u7A97\\u53E3\\uFF08Esc \\u9000\\u51FA\\uFF09",\n' +
      "            onClick: openFull\n" +
      "          },\n" +
      '          embedded ? "\\u5168\\u5C4F" : "\\u5168\\u9762\\u6D4F\\u89C8"\n' +
      "        ),\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "全屏标题角标（面板内嵌版）",
    anchor:
      "          full ? h2(\n" +
      '            "span",\n' +
      '            { className: "rt-tag", style: { marginLeft: 6 } },\n' +
      '            "\\u72EC\\u7ACB\\u7A97\\u53E3"\n' +
      "          ) : null\n",
    text:
      "          full ? h2(\n" +
      '            "span",\n' +
      '            { className: "rt-tag", style: { marginLeft: 6 } },\n' +
      '            "\\u5168\\u5C4F"\n' +
      "          ) : null\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "侧栏全面浏览按钮（面板内嵌版）",
    anchor:
      "    const open = () => {\n" +
      "      try {\n" +
      "        window.open(\n" +
      '          window.location.href.split("#")[0] + "#redteam-full",\n' +
      '          "_blank",\n' +
      '          "noopener"\n' +
      "        );\n" +
      "      } catch {\n" +
      "      }\n" +
      "    };\n",
    text:
      "    const open = () => {\n" +
      "      /* [dsh-purge-plus] P5：先请求原地铺满；工作台没挂载才退回开新窗口。 */\n" +
      "      if (requestInPlaceFull()) return;\n" +
      "      try {\n" +
      "        window.open(\n" +
      '          window.location.href.split("#")[0] + "#redteam-full",\n' +
      '          "_blank",\n' +
      '          "noopener"\n' +
      "        );\n" +
      "      } catch {\n" +
      "      }\n" +
      "    };\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "授权后跳全面浏览",
    anchor:
      '    if (pending === "full") {\n' +
      "      try {\n" +
      "        window.open(\n" +
      '          window.location.href.split("#")[0] + "#redteam-full",\n' +
      '          "_blank",\n' +
      '          "noopener"\n' +
      "        );\n" +
      "      } catch {\n" +
      "      }\n" +
      "    }\n",
    text:
      '    if (pending === "full") {\n' +
      "      /* [dsh-purge-plus] P5：授权后跳「全面浏览」也先走原地铺满。 */\n" +
      "      if (!requestInPlaceFull()) {\n" +
      "        try {\n" +
      "          window.open(\n" +
      '            window.location.href.split("#")[0] + "#redteam-full",\n' +
      '            "_blank",\n' +
      '            "noopener"\n' +
      "          );\n" +
      "        } catch {\n" +
      "        }\n" +
      "      }\n" +
      "    }\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "授权弹窗「同意并全面浏览」",
    anchor:
      '              if (kind === "full") {\n' +
      "                try {\n" +
      "                  window.open(\n" +
      '                    window.location.href.split("#")[0] + "#redteam-full",\n' +
      '                    "_blank",\n' +
      '                    "noopener"\n' +
      "                  );\n" +
      "                } catch {\n" +
      "                }\n" +
      "              }\n",
    text:
      '              if (kind === "full") {\n' +
      "                /* [dsh-purge-plus] P5：同上，先原地铺满。 */\n" +
      "                if (!requestInPlaceFull()) {\n" +
      "                  try {\n" +
      "                    window.open(\n" +
      '                      window.location.href.split("#")[0] + "#redteam-full",\n' +
      '                      "_blank",\n' +
      '                      "noopener"\n' +
      "                    );\n" +
      "                  } catch {\n" +
      "                  }\n" +
      "                }\n" +
      "              }\n",
  },
  {
    file: "client.js", dialect: "panel", src: "report-v2.css",
    what: "四段式报告样式（面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", src: "evidence-ledger.css",
    what: "证据账本样式（面板内嵌版）", mode: "after",
    anchor: ".rt-tabs{display:flex;flex-wrap:wrap;gap:2px;padding:6px 12px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}\n",
  },
  {
    file: "client.js", dialect: "panel", src: "report-v2.js",
    what: "四段式报告组件（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", src: "evidence-ledger-tab.js",
    what: "证据账本组件（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "报告页切四段式外层（面板内嵌版）",
    anchor: "body = h2(ReportTab, { engagement: eng, refreshKey });",
    text: "body = h2(ReportTabPlus, { engagement: eng, refreshKey });",
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "页签表加证据账本（面板内嵌版）",
    anchor: '      ["artifacts", "凭据与文件"],\n',
    text: '      ["evidence", "\\u8BC1\\u636E\\u8D26\\u672C"],\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "证据账本分发（面板内嵌版）",
    anchor: '    else if (st.tab === "artifacts")\n      body = h2(ArtifactsTab, { engagement: eng, refreshKey });\n',
    text: '    else if (st.tab === "evidence")\n      body = h2(EvidenceTab, { engagement: eng, refreshKey });\n',
  },
  {
    file: "client.js", dialect: "panel", src: "attention-badge.js",
    what: "待办角标组件", mode: "before",
    anchor: "function PanelOverlays(props) {\n",
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "待办角标挂载",
    anchor: "    h(EnvAdaptSendGate, { runtime }),\n",
    text: "    h(AttentionBadge, { t, runtime }),\n",
  },
  {
    file: "client.js", dialect: "panel", src: "proxy-pool-tab.js",
    what: "代理池组件（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "页签表加代理池（面板内嵌版）",
    anchor: '      ["env", "\\u73AF\\u5883\\u9002\\u914D"],\n',
    text: '      ["proxy", "\\u4EE3\\u7406\\u6C60"],\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "代理池分发（面板内嵌版）",
    anchor: '    else if (st.tab === "env") body = h2(EnvTab, { refreshKey });\n',
    text: '    else if (st.tab === "proxy") body = h2(ProxyPoolTab, { refreshKey });\n',
  },
  {
    file: "client.js", dialect: "panel", src: "team-board-tab.js",
    what: "团队任务板组件（面板内嵌版）", mode: "before",
    anchor: "  function FindingsTab(props) {",
  },
  {
    file: "client.js", dialect: "panel", mode: "replace",
    what: "页签表加任务板（面板内嵌版）",
    anchor: '      ["skills", "\\u6280\\u80FD\\u5E93"]\n',
    text: '      ["skills", "\\u6280\\u80FD\\u5E93"],\n      ["team", "\\u4EFB\\u52A1\\u677F"]\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "after",
    what: "任务板分发（面板内嵌版）",
    anchor: '    else if (st.tab === "evidence")\n      body = h2(EvidenceTab, { engagement: eng, refreshKey });\n',
    text: '    else if (st.tab === "team")\n      body = h2(TeamBoardTab, { refreshKey, session: rtSessionId() });\n',
  },
  {
    file: "client.js", dialect: "panel", mode: "before",
    what: "顶层全屏请求器",
    anchor: "function requestDrill(kind) {",
    text:
      "/* [dsh-purge-plus] 顶层也要有一个「请求铺满」入口。\n" +
      "   演练台 IIFE 里那个是私有的，面板顶层的「全面浏览」按钮够不着它 ——\n" +
      "   少了这个，点下去就是 ReferenceError，不是「没反应」。\n" +
      "   两个同名常量分处不同作用域，IIFE 内的会遮蔽这个，互不影响。 */\n" +
      "const requestInPlaceFull = () => {\n" +
      "  try {\n" +
      "    const ev = new Event(\"rt-open-full\", { cancelable: true });\n" +
      "    window.dispatchEvent(ev);\n" +
      "    return Boolean(ev.defaultPrevented);\n" +
      "  } catch (e) {\n" +
      "    return false;\n" +
      "  }\n" +
      "};\n",
  },
  {
    file: "client.js", dialect: "panel", what: "提示词增强按钮",
    anchor: "function installRewindDraftSync(ctx, runtime) {", mode: "before",
    src: "prompt-enhance.js",
  },
  {
    file: "client.js", dialect: "panel", what: "回退按钮与菜单",
    anchor: "function installRewindDraftSync(ctx, runtime) {", mode: "before",
    src: "rewind-ui.js",
  },
  {
    file: "client.js", dialect: "panel", what: "Safe 3.0 增强设置组件",
    anchor: "function HooksDenySection({ onSaved }) {", mode: "before",
    src: "safe3-settings.js",
  },
  {
    file: "client.js", dialect: "panel", what: "Safe 3.0 增强设置入口",
    anchor: 'page === "status" && !limited && readSettings && !scoped && h(HooksDenySection, { onSaved: refreshStatus }),',
    mode: "replace",
    text:
      'page === "status" && !limited && readSettings && !scoped && h(HooksDenySection, { onSaved: refreshStatus }),\n' +
      '      page === "status" && !limited && readSettings && !scoped && h(Safe3SettingsSection, { onSaved: refreshStatus }),',
  },
  {
    file: "client.js", dialect: "panel", what: "全量 UI 本地化词表与渲染包装",
    anchor: "var h = import_react.default.createElement;\n", mode: "after",
    src: "l10n.js",
  },
];
const scopeCount = {};
for (const sn of SNIPPETS) {
  const fp = path.join(PKG, sn.file);
  const src = fs.readFileSync(fp, "utf8");
  const hits = src.split(sn.anchor).length - 1;
  if (hits !== 1) die(`演练台移植：${sn.what} 锚点命中 ${hits} 次（要求 1 次）`);
  const span = drillSpan(src);
  /* 找不到 IIFE 边界就**不能**静默当成顶层：方言不一样（React. → import_react.default.），
     注入点从 IIFE 内变成顶层，产物语法能过、运行期直接 ReferenceError。
     这一层以前是 `span && ... ? drill : top`，边界一没就全量降级。 */
  if (!span) die(`演练台移植：${sn.what} 找不到 IIFE 边界（\`var __dshPurgeDrill\` 或 \`// src/state/dock.js\`），无法判定注入方言`);
  const at = src.indexOf(sn.anchor);
  const scope = at > span[0] && at < span[1] ? "drill" : "top";
  if (sn.src && sn.dialect === "panel") scopeCount[scope] = (scopeCount[scope] || 0) + 1;
  const body = sn.text !== undefined ? sn.text : adaptSnippet(readSnippet(sn.src || "artifacts-tab.js"), scope);
  const next = sn.mode === "before" ? src.replace(sn.anchor, () => body + sn.anchor)
    : sn.mode === "replace" ? src.replace(sn.anchor, () => body)
    : src.replace(sn.anchor, () => sn.anchor + body);
  fs.writeFileSync(fp, next);
  touched.add(sn.file);
}
log(`✓ 演练台「凭据与文件」页已并入（${SNIPPETS.length} 处，只注入 client.js；方言 IIFE 内 ${scopeCount.drill || 0} / 顶层 ${scopeCount.top || 0}）`);

// ── 3d. 授权弹窗「不同意」把面板留在非法页签 ────────────────────────
// dockBus 的初始值是 tab:"clean"，而 "clean" 既不在页签表也没有 body 分支，
// 点「不同意」后整块面板是空的。落到 status 才是合法状态。
{
  const fp = path.join(PKG, "client.js");
  const src = fs.readFileSync(fp, "utf8");
  const hits = src.split('tab: "clean"').length - 1;
  if (hits !== 2) die(`tab:"clean" 命中 ${hits} 次（要求 2 次）`);
  fs.writeFileSync(fp, src.split('tab: "clean"').join('tab: "status"'));
  touched.add("client.js");
  log('✓ 非法页签 "clean" → "status"（2 处）');
}

// ── 4. 重写 package.json ──────────────────────────────────────────
const pkgPath = path.join(PKG, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
Object.assign(pkg, {
  name: "dsh-purge-plus",
  version,
  description: "基于 dsh-purge Community + dsh-purge safe 独立维护的 DSH 附加组件。",
  license: "MIT AND Apache-2.0",
  author: { name: "dsh-purge-plus contributors" },
  homepage: `https://github.com/${REPO_SLUG}#readme`,
  repository: { type: "git", url: `git+https://github.com/${REPO_SLUG}.git` },
  bugs: { url: `https://github.com/${REPO_SLUG}/issues` },
  dshTarget: ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2 (upstream 1.9.11 additionally marks 0.4.1-alpha.1 compatible; Plus verified on 0.4.0-rc.1 and 0.4.0-rc.2)",
});
// DSH 0.3.0-rc.1 起统一由 SemVer 范围放行；具体版本的健康度由锚点与自检诊断报告。
pkg.engines = { ...(pkg.engines || {}), dsh: ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2" };
pkg.dsh = pkg.dsh || {};
pkg.dsh.compatibility = pkg.dsh.compatibility || {};
pkg.dsh.compatibility.dsh = ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2";
pkg.dsh.compatibility.dshReleases = { "0.3.0-rc.1": "compatible", "0.3.0-rc.2": "compatible", "0.3.0-rc.3": "compatible", "0.3.0-rc.4": "compatible", "0.3.0-rc.5": "compatible", "0.4.0-rc.1": "compatible", "0.4.0-rc.2": "compatible" };
if (pkg.dsh.client?.inject) {
  pkg.dsh.client.inject = pkg.dsh.client.inject.map(name =>
    name === "@deepseek-ai/dsh-client-runtime" ? "@deepseek-ai/dsh-client-ui-react" : name);
}
pkg.plus = {
  base: { name: basePkg.name, version: baseVersion },
  overlayRevision: plusRev,
  /* [dsh-purge-plus] 构建时刻会让同源码两次构建的 tgz 字节不同（R39 审计 #10）。
     这个字段在产物里没有任何消费者（build-manifest 本来就把它从摘要里剔除），
     固定成常量即可让发布哈希可复现。 */
  generatedAt: "2020-01-01T00:00:00.000Z",
  dshCompat: {
    host: "0.4.0-rc.2",
    claim: "verified",
    verifiedOn: "DSH 0.3.0-rc.4 live verification on 2026-12-19; DSH 0.3.0-rc.5 live verification on 2026-12-24; DSH 0.4.0-rc.1 verification on 2026-12-27; DSH 0.4.0-rc.2 live verification on 2026-12-30; upstream 1.9.11 additionally marks 0.4.1-alpha.1 compatible",
    evidenceInRepo: false,
  },
};
// Apache-2.0 §4(a)(c)(d)：许可全文与 NOTICE 必须随发行物走。
for (const extra of ["NOTICE-PLUS.md", "NOTICE-SAFE.txt", "LICENSE-SAFE-APACHE-2.0.txt", "LICENSE-PLUS.txt", "NOTICE"]) {
  if (Array.isArray(pkg.files) && !pkg.files.includes(extra)) pkg.files.push(extra);
}
// R2：被 §2b 裁掉的条目同步移出 files，免得清单指向不存在的路径。
if (Array.isArray(pkg.files)) {
  const trimmed = new Set(["screenshots.json", "README.zh-CN.md", "locale", "AGENTS.md"]);
  pkg.files = pkg.files.filter((f) => !trimmed.has(f));
}
// [dsh-purge-plus] 剔除装配包里的死脚本。
// vendor 快照不含 test/ 与 packages/purge-panel/，但基座 package.json 的
// scripts 里 test / build:client / test:ui / check:client / test:linux /
// test:next-host 等都指向这些不存在的路径 —— 装到用户机器上点哪条炸哪条。
// 规则是通用的（脚本里引用的相对路径必须在装配目录真实存在），不逐条点名；
// 剔除后再复查一遍，仍有残留即构建失败。verify [27] 组在验收侧守同一条规则。
{
  const SCRIPT_PATH_RE = /(?<![\w/.-])((?:test|packages|scripts|bin|lib|docs|locale|presets|skills)\/[^\s"']+)/g;
  const refsOf = (cmd) => [...String(cmd).matchAll(SCRIPT_PATH_RE)].map((m) => m[1]);
  const kept = {};
  const dropped = [];
  for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
    const missing = refsOf(cmd).filter((r) => !fs.existsSync(path.join(PKG, r)));
    if (missing.length) dropped.push(`${name}（缺 ${missing.join(", ")}）`);
    else kept[name] = cmd;
  }
  pkg.scripts = kept;
  for (const [name, cmd] of Object.entries(kept)) {
    const missing = refsOf(cmd).filter((r) => !fs.existsSync(path.join(PKG, r)));
    if (missing.length) die(`package.json 脚本 ${name} 仍引用不存在的路径：${missing.join(", ")}`);
  }
  if (dropped.length) log(`✓ package.json 剔除死脚本 ${dropped.length} 条：${dropped.join("；")}`);
}
/* 运行时门槛：上游写的是 `>=18`，但本包的 redteam 层在模块顶层静态
   `import { DatabaseSync } from 'node:sqlite'` —— 那是 Node 22.5 才有的内置模块。
   在 Node 18/20 上装下去不是「功能少一点」，是 `ERR_UNKNOWN_BUILTIN_MODULE` 直接
   起不来；而 engines 写 >=18 会让包管理器放行，等于把一个必崩的组合标成支持。
   这里按代码实际依赖改写，verify [34] 组把「声明」和「代码里的 import」绑在一起。 */
pkg.engines = Object.assign({}, pkg.engines, { node: ">=22.5" });

fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
log(`✓ package.json 重写：${pkg.name}@${pkg.version}  dshTarget=${pkg.dshTarget}`);

// ── 4b. 重写 cordis.patch.yml 里的插件名 ────────────────────────────
// 宿主的 cordis.patch.yml 用 `name:` 声明要加载哪个包，然后走
// createRequire(profile).resolve(name) 去解析。上游 community 的包名是
// basePkg.name，本仓库改名后如果这里不改，宿主会 MODULE_NOT_FOUND
// 并**静默跳过整个 bundle** —— 面板上看起来装了，实际一条补丁都不打。
{
  const ymlPath = path.join(PKG, "cordis.patch.yml");
  const baseName = basePkg.name;
  if (fs.existsSync(ymlPath) && baseName && baseName !== pkg.name) {
    const yml = fs.readFileSync(ymlPath, "utf8");
    const hits = yml.split(baseName).length - 1;
    if (hits === 0) die(`cordis.patch.yml 里找不到 ${baseName}，插件名重写无法进行`);
    fs.writeFileSync(ymlPath, yml.split(baseName).join(pkg.name));
    log(`✓ cordis.patch.yml 插件名 ${baseName} → ${pkg.name}（${hits} 处）`);
  }
}

// ── 4b-1. 裁剪 cordis.patch.yml 的红队迁移块（B-1 / B-2）───────────
// 上游 dsh-purge-community 的迁移块带 **5 条** disabled 行：
//   redteam-store / redteam-ui            ← 旧的**独立包**（≤0.7.0 开发版遗留）
//   redteam-mode / -store / -ui           ← 上游 dsh-redteam-mode 包**自己的** entry
//
// 五条全裁。理由：
//
//   ① 宿主 applyPatches 把各层 patches 拼成一个列表逐条应用、**不按 id 去重**
//      （cordis-plugin-include/lib/index.js:728）。`- id:` 形式在目标不存在时
//      只 warn 后跳过 —— 于是**每一条**都会在干净机器上打一行
//      `patch: entry "xxx" not found`。5 条 = 5 行噪音，一条都不生效。
//   ② 后三条关的是 dsh-redteam-mode 包的主入口与子入口（它的 exports 里
//      ./store、./ui 都真实存在）。本包不装那个包，关它零收益；一旦有人真装了，
//      会被我们静默关掉 —— 这是**负收益**。
//   ③ 前两条虽是「真·历史遗留」，但只在「≤0.7.0 开发版装过 + 仍留着独立
//      dsh-redteam-store/-ui 包」的机器上才有意义。这类机器极罕见，且能自己
//      在 profile 补丁里加两行解决（README 有写）。用每台新装机器 2 行噪音
//      去换这个边缘兼容，不划算。
//
// **裁剪必须在构建期做**，不能改 vendor：vendor 的字节要和 upstream-pins.json
// 的 contentDigest 逐字相同（verify [49] 会核），直接改 vendor 会让
// 「审计过的快照」和「实际构建输入」变成两份。
{
  const ymlPath = path.join(PKG, "cordis.patch.yml");
  if (!fs.existsSync(ymlPath)) die("cordis.patch.yml 不存在，迁移块裁剪无法进行");
  let yml = fs.readFileSync(ymlPath, "utf8");
  const DROP = ["redteam-store", "redteam-ui", "redteam-mode", "redteam-mode-store", "redteam-mode-ui"];
  const dropped = [];
  for (const id of DROP) {
    /* 只匹配**顶层**条目：`^- id:` 顶格，且 id 后必须紧跟换行，
       否则 redteam-mode 会把 redteam-mode-store 一起吃掉。 */
    const re = new RegExp(`^- id: ${id.replace(/[-]/g, "\\-")}\\n(?:[ \\t]+[^\\n]*\\n)*\\n?`, "m");
    const n = (yml.match(re) || []).length;
    if (n !== 1) die(`迁移块里 ${id} 应恰好 1 条，实际 ${n} 条（上游结构变了，先看 diff）`);
    yml = yml.replace(re, "");
    dropped.push(id);
  }
  /* 上游注释只写了「关掉旧的独立红队包行」，没说清这些行在新装机器上
     只会产生噪音。整块删掉后补一段墓碑注释，免得下一个人以为是漏配又加回去。 */
  const OLD_NOTE = "# 关掉旧的独立红队包行（若用户以前装过 dsh-redteam-mode）";
  const NEW_NOTE = [
    "# [dsh-purge-plus] 红队迁移块已整体移除（原 5 条 disabled 行）。",
    "#",
    "# 原因：宿主不按 id 去重、目标不存在时只 warn 后跳过，所以这些行在干净",
    "# 机器上**一条都不生效**，只在启动时打 5 行 `entry \"xxx\" not found`。",
    "# 而 redteam-mode* 三条关的是上游 dsh-redteam-mode 包自己的入口，误关风险更大。",
    "#",
    "# 若你的机器是 ≤0.7.0 开发版升级来的、且仍装着独立的 dsh-redteam-store /",
    "# dsh-redteam-ui 包，请在自己 profile 的 cordis.patch.yml 里加：",
    "#",
    "#   - id: redteam-store",
    "#     name: dsh-redteam-store",
    "#     disabled: true",
    "#   - id: redteam-ui",
    "#     name: dsh-redteam-ui",
    "#     disabled: true",
    "#",
    "# 本插件自己的红队 entry 用 dsh-purge-redteam* 前缀，与上面不冲突。",
  ].join("\n");
  if (yml.includes(OLD_NOTE)) yml = yml.replace(OLD_NOTE, NEW_NOTE);
  fs.writeFileSync(ymlPath, yml);
  log(`✓ cordis.patch.yml 迁移块裁剪：去掉 ${dropped.length} 条（${dropped.join(" / ")}）`);
}

// ── 4b-2. 重写 presets/**/*.yml 里的插件名 ─────────────────────────
// 预设的 agent.cordis.yml 里有 `name: dsh-purge-community/redteam/tools`
// 这种**子路径**引用。宿主按名解析不到该包 → 子条目 `never started` →
// 整份预设被标 broken。而客户端的模式下拉只列 `broken === undefined` 的行
// （dsh-client-ui-agent-preset/lib/client.js 的 presetOptions），
// 于是整份预设从下拉里**彻底消失**——比「装了不生效」更隐蔽：
// 状态文件写着 registered，界面上什么都没有。
{
  const baseName = basePkg.name;
  if (baseName && baseName !== pkg.name) {
    const root = path.join(PKG, "presets");
    let files = 0;
    let hits = 0;
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(fp); continue; }
        if (!/\.ya?ml$/.test(entry.name)) continue;
        const text = fs.readFileSync(fp, "utf8");
        const n = text.split(baseName).length - 1;
        if (n === 0) continue;
        fs.writeFileSync(fp, text.split(baseName).join(pkg.name));
        files += 1;
        hits += n;
      }
    };
    walk(root);
    if (hits === 0) log("✓ presets 无上游包名引用");
    else log(`✓ presets 插件名 ${baseName} → ${pkg.name}（${files} 个文件 / ${hits} 处）`);
  }
}

// ── 4c. 重写 client.js 的浏览器模块 id ──────────────────────────────
// 宿主 dsh-client-modules 的规则：**manifest 的包名就是浏览器模块名**
// （dsh-client-modules/lib/index.js:150 "The manifest package name identifies
// the browser module"）。预构建的 client.js 里 `__ModuleLoader__.load({id:...})`
// 仍是上游包名时，宿主按新包名找不到模块 → 整个 UI 静默不挂载：
// 侧栏没有按钮、插件详情页没有配置项，但服务端 HTTP 接口一切正常。
// 三处都要改：模块 id、panel 名、详情页 slot key。
{
  const cliPath = path.join(PKG, "client.js");
  if (fs.existsSync(cliPath)) {
    const js = fs.readFileSync(cliPath, "utf8");
    const hits = js.split(basePkg.name).length - 1;
    if (hits === 0) die("client.js 里找不到上游包名，浏览器模块 id 无法重写");
    fs.writeFileSync(cliPath, js.split(basePkg.name).join(pkg.name));
    log(`✓ client.js 浏览器模块名 ${basePkg.name} → ${pkg.name}（${hits} 处）`);
  }
}

// ── 4c-2. 重写 client.js 里的界面版本 ───────────────────────────────
// 宿主把「服务端报告的版本」和「界面自己写的版本」对比，不一致就在面板顶部
// 挂一条黄色告警（client.js 里那段 \u5B98\u65B9\u7248\u672C … \u754C\u9762 …）。
// 上游把界面版本写死在 6 个地方（面板标题 / 一致性比对基准 / 告警文案 /
// 徽章 / 详情页标题），必须同步成本包版本，否则面板永远喊不一致。
// 注意：这里替换的是**基座版本号**（上游写死的那串），换成本包的 0.1.N。
{
  const cliPath = path.join(PKG, "client.js");
  if (fs.existsSync(cliPath)) {
    let js = fs.readFileSync(cliPath, "utf8");
    const verHits = js.split(baseVersion).length - 1;
    if (verHits === 0) die(`client.js 里找不到界面版本 ${baseVersion}`);
    js = js.split(baseVersion).join(version);
    // 基座版本号不该在界面里留任何残影：面板上出现 1.7.20 会被误读成
    // 「本插件还是社区版」或「版本没升上去」。
    if (js.includes(baseVersion)) die(`client.js 仍有基座版本 ${baseVersion} 残留`);
    // 面板徽章：upstream 1.8.19 起通过 i18n 拼接，不再内联中文字面量。
    const badgeOld = `t("page.community") + "${version}"`;
    const badgeConditional = `t("page.community") + (tab === "status" && info?.plugin_version ? "" : "${version}")`;
    const badgeOldHits = js.split(badgeOld).length - 1;
    const badgeConditionalHits = js.split(badgeConditional).length - 1;
    const badgeHits = badgeOldHits + badgeConditionalHits;
    /* 徽章是用户判断「装的是哪一版」的唯一依据。0 命中说明上游换了写法，
       静默跳过会让面板永远显示「社区版」而版本号却是 Plus —— 与 verHits 同等级，必须停。 */
    if (badgeHits !== 1) die(`client.js 里找不到唯一面板徽章「社区版 ${version}」—— 上游可能改了写法（命中 ${badgeHits}）`);
    if (badgeOldHits) js = js.split(badgeOld).join(`"Plus ${version}"`);
    // 上游 1.8.19 把可见文案迁入 locale 表；品牌与维护入口文案要同步改写，不能在 JSX 里漏网。
    const localeRewrites = [
      ["  \"page.community\": \"\\u793E\\u533A\\u7248 \",", "  \"page.community\": \"Plus \","],
      ["  \"maint.title\": \"\\u793E\\u533A\\u7248\\u7EF4\\u62A4\",", "  \"maint.title\": \"Plus 维护\","],
      ["  \"maint.check\": \"\\u68C0\\u67E5\\u793E\\u533A\\u7248\\u66F4\\u65B0\",", "  \"maint.check\": \"检查更新\","],
      ["  \"page.community\": \"Community \",", "  \"page.community\": \"Plus \","],
      ["  \"maint.title\": \"Community maintenance\",", "  \"maint.title\": \"Plus maintenance\","],
      ["  \"maint.check\": \"Check for community updates\",", "  \"maint.check\": \"Check for updates\","],
      ["  \"maint.confirmInstall\": \"\\u5C06\\u5148\\u5907\\u4EFD\\uFF0C\\u518D\\u5B89\\u88C5\\u6240\\u9009\\u793E\\u533A\\u6B63\\u5F0F\\u7248\\uFF1B\\u4E0D\\u4F1A\\u91CD\\u65B0\\u5E94\\u7528\\u5BBF\\u4E3B\\u8865\\u4E01\\u3002\\u5B89\\u88C5\\u540E\\u8BF7\\u91CD\\u542F DSH \\u8FDB\\u7A0B\\uFF1B\\u4EC5\\u5237\\u65B0\\u6D4F\\u89C8\\u5668\\u4E0D\\u4F1A\\u52A0\\u8F7D\\u65B0\\u7248\\u540E\\u7AEF\\u3002\\u7EE7\\u7EED\\uFF1F\",", "  \"maint.confirmInstall\": \"将先备份，再安装所选 Plus 正式版；不会重新应用宿主补丁。安装后请重启 DSH 进程；仅刷新浏览器不会加载新版后端。继续？\","],
      ["  \"maint.chooseRelease\": \"\\u9009\\u62E9\\u793E\\u533A\\u53D1\\u884C\\u7248\\u672C\",", "  \"maint.chooseRelease\": \"选择 Plus 发行版本\","],
      ["  \"maint.confirmInstall\": \"Back up and install the selected community release? Host patches will stay unchanged. Restart DSH afterward. Refreshing the browser is insufficient.\",", "  \"maint.confirmInstall\": \"Back up and install the selected Plus release? Host patches will stay unchanged. Restart DSH afterward. Refreshing the browser is insufficient.\","],
      ["  \"maint.chooseRelease\": \"Choose a community release\",", "  \"maint.chooseRelease\": \"Choose a Plus release\","],
    ];
    let localeHits = 0;
    for (const [from, to] of localeRewrites) {
      const n = js.split(from).length - 1;
      if (n !== 1) die(`client.js 的本地化品牌文案失配（${n} 处）：${from}`);
      js = js.split(from).join(to);
      localeHits += n;
    }
    const diagnosticsOld = `"Purge Community \\xB7 panel " + version(panel)`;
    const diagnosticsHits = js.split(diagnosticsOld).length - 1;
    if (diagnosticsHits !== 1) die(`client.js 里找不到唯一状态诊断品牌「Purge Community」—— 上游可能改了写法（命中 ${diagnosticsHits}）`);
    js = js.split(diagnosticsOld).join(`"Purge Plus \\xB7 panel " + version(panel)`);
    fs.writeFileSync(cliPath, js);
    log(`✓ client.js 界面版本 ${baseVersion} → ${version}（${verHits} 处）· 徽章 ${badgeHits} 处 · 本地化品牌 ${localeHits} 处`);
  }
}

// ── 4c-3. 页脚血缘 ──────────────────────────────────────────────────
// 页脚还写着「基于 …/dsh-purge 1.1.71」—— 上游 2025 年的版本号，而本包是
// community 为基座 + 移植 safe，留着这句等于每个页面底部都在误报血缘。
// **血缘句不写任何版本号**：两个上游都会继续更新，写死 1.7.20 / 2.0.0 只会
// 在下次同步后变成一句假话；具体版本记在 NOTICE-PLUS.md 与 package.json 的
// plus.base 里，需要溯源的人去那里看。
{
  const cliPath = path.join(PKG, "client.js");
  if (!fs.existsSync(cliPath)) die("页脚：client.js 不存在");
  let js = fs.readFileSync(cliPath, "utf8");
  const oldFoot = '"\\u57FA\\u4E8E YuJunZhiXue/dsh-purge 1.1.71 \\u72EC\\u7ACB\\u7EF4\\u62A4 \\xB7 MIT \\xB7 \\u4FDD\\u7559\\u539F\\u4F5C\\u8005\\u7F72\\u540D"';
  const hits = js.split(oldFoot).length - 1;
  if (hits !== 1) die(`页脚：上游血缘串命中 ${hits} 次（要求 1 次）`);
  js = js.split(oldFoot).join('"基于 dsh-purge Community + dsh-purge safe 独立维护 · MIT / Apache-2.0 · 上游署名见 NOTICE"');
  fs.writeFileSync(cliPath, js);
  log("✓ 页脚血缘：Community + safe（不写版本号，署名义务转 NOTICE）");
}

// ── 4d. 安装元数据指向本仓库 ────────────────────────────────────────
// dsh.install 里的 tarball / git 仍指向上游，面板的「重新安装」会把人带回
// community。改成自己的发行地址。
if (pkg.dsh?.install) {
  const rel = `https://github.com/${REPO_SLUG}`;
  pkg.dsh.install = {
    ...pkg.dsh.install,
    tarball: `${rel}/releases/download/v${version}/dsh-purge-plus-${version}.tgz`,
    git: `${rel}.git`,
  };
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  log(`✓ dsh.install 指向 ${REPO_SLUG}`);
}

// ── 5. 语法与补丁表自检 ───────────────────────────────────────────
const probe = `
import { ALL_PATCHES } from "./lib/patches/index.mjs";
import { RETAINED_PATCHES } from "./lib/patches/retained.mjs";
const ids = ALL_PATCHES.map(p => p.id);
const dup = ids.filter((v,i) => ids.indexOf(v) !== i);
const retained = new Set(RETAINED_PATCHES.map(p => p.id));
const upstream = ids.filter(id => id < 201 && !retained.has(id));
const ours = ids.filter(id => id >= 201);
console.log(JSON.stringify({ total: ids.length, ours: ours.length, retained: retained.size, upstream: upstream.length, upstreamMax: Math.max(...upstream), dup }));
`;
let probeOut;
try {
  probeOut = execFileSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: PKG, encoding: "utf8" }).trim();
} catch (err) {
  die(`补丁表无法 import：\n${err.stderr || err.message}`);
}
const r = JSON.parse(probeOut);
if (r.dup.length) die(`补丁 id 重复: ${r.dup.join(",")}`);
if (r.ours !== 23) die(`自有补丁数应为 23，实际 ${r.ours}`);
if (r.retained !== 13) die(`保留的退役补丁应为 13 条，实际 ${r.retained}`);
if (r.upstream !== 73) die(`上游补丁数应为 73（1.7.28 删除了 #84，其语义并入 #83），实际 ${r.upstream}（基座可能变了，需复核 PORT-MATRIX）`);
// 0.3 上 #13 与 #14 的最终文件字节完全一致，保留完整的 #14，移除重复 #13。
if (r.total !== 73 + 13 + 23) die(`补丁总数应为 109，实际 ${r.total}`);
if (r.upstreamMax !== 96) die(`上游补丁最大 id 应为 96，实际 ${r.upstreamMax}（基座可能变了，需复核 PORT-MATRIX）`);
log(`✓ 补丁表 ${r.total} 条（上游 ${r.upstream} + 保留退役 ${r.retained} + 自有 ${r.ours} 条 ≥201，最大 id ${r.upstreamMax}），id 无重复`);

// ── 5b. 产物语法闸门 ──────────────────────────────────────────────
/* 构建的最后一步、打包之前：把本轮写过的每个 JS 文件交给 `node --check`。
   R34 的真实故障是「编辑合法、产物不可解析」，而构建全程没有任何一步读 JS 语法，
   于是打出了装不上的包，靠下游验收才发现。这里让构建自己当场失败。
   DSH_PURGE_SYNTAX_SELFTEST=1 用于自证闸门本身有效（故意写坏一个文件）。 */
{
  if (process.env.DSH_PURGE_SYNTAX_SELFTEST === "1") {
    const victim = [...touched].filter((f) => /\.(mjs|cjs|js)$/.test(f)).sort()[0];
    if (!victim) die("语法闸门自检失败：本轮没有任何可检查的 JS 文件");
    fs.appendFileSync(path.join(PKG, victim), "\nconst __syntax_selftest = ;\n");
    log(`  ⚠ 自检：已故意写坏 ${victim}（DSH_PURGE_SYNTAX_SELFTEST=1）`);
  }
  const bad = findSyntaxErrors(touched, PKG);
  if (bad.length) die(formatSyntaxErrors(bad));
  log(`✓ 产物语法：本轮改动 ${touched.size} 个文件，全部可被 JS 解析`);
}

// ── 6. 打包 ───────────────────────────────────────────────────────
// 守卫（账本 T4/T6 的教训）：同名 tgz 已存在、内容却不同 → 拒绝覆盖。
//
// 为什么比的是「解包内容摘要」而不是 tgz 的字节：gzip 头里带 mtime，
// 同样的内容连打两次字节就不一样（实测 f07d3e… vs 50287b…），
// 拿 tgz 哈希当指纹会每次重跑都误报。摘要按「排序后的 相对路径 + 文件哈希」算，
// 与时间、压缩参数无关。
//
// 为什么必须拦：pnpm 见到同一个 specifier + 同一个版本号就直接复用已解包的副本，
// 哪怕 --force 也不重新解包。于是「同名不同内容」会静默装出旧代码——
// 版本号对得上、内容对不上，比版本号写错更难发现。
const tgz = path.join(ROOT, "dist", `dsh-purge-plus-${version}.tgz`);
const sidecar = tgz + ".content";
const digest = contentDigest(PKG);
const reuseTgz = fs.existsSync(tgz);
const stagedTgz = tgz + ".tmp";
let sidecarTouched = false;
let tgzSha256;
let size;
if (reuseTgz) {
  const reuse = verifyTgzReuse(tgz, PKG, { version, revision: plusRev, content: digest }, previousManifest);
  if (!reuse.ok) {
    die(
      `dist/${path.basename(tgz)} 不能安全复用：${reuse.error}\n` +
        `    既有归档只有通过可信旧 manifest 的 SHA-256 与 package 完整成员清单校验才会保留。\n` +
        `    改 overlay/repo.json 的 revision 后重跑，或从可信来源恢复匹配的 tgz / .content / staging manifest。`
    );
  }
  log(`✓ dist/${path.basename(tgz)} 的可信归档未变（${digest.slice(0, 16)}…），未覆盖`);
} else {
  // [dsh-purge-plus] 打包必须剥掉 macOS 的 xattr 元数据。
  // BSD tar 默认给每个成员写 LIBARCHIVE.xattr.com.apple.provenance（本机
  // provenance token），pnpm 的 hoisted 链接器解包时会把它落成 AppleDouble
  // 边车文件：一个 403 成员的包装完变成 787 个文件，连 skills/ 和 presets/
  // 里都是 `._xxx`。既是污染，也把本机标识写进了公开产物。
  //
  // 参数按 tar 实现选，不能硬编码（审计 P1）：`--no-mac-metadata` 是 bsdtar
  // 专有，GNU tar 不认，传了就 exit 2 —— 构建死在最后一步。探测放在
  // scripts/tar-flags.mjs，test-r37-p0 用 fake tar 锁定构建器真实归档调用。
  /* [dsh-purge-plus] 同源码两次构建必须得到同一个 sha256。tar 会把每个成员的
     mtime 写成构建时刻，于是内容指纹一致、tgz 哈希每次都变 —— SHA256SUMS 只能证
     「下载未被改」，证不了「这份包就是这个版本」。打包前把成员时间戳归一
     （PKG 是构建产物，改它没有副作用）。
     bsdtar 3.5.3 不认 SOURCE_DATE_EPOCH（实测两次仍不同），所以直接 utimes。 */
  const FIXED_MTIME = new Date("2020-01-01T00:00:00Z");
  const normalizeMtime = (p) => {
    const st = fs.lstatSync(p);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) normalizeMtime(path.join(p, name));
    }
    if (st.isSymbolicLink()) fs.lutimesSync(p, FIXED_MTIME, FIXED_MTIME);
    else fs.utimesSync(p, FIXED_MTIME, FIXED_MTIME);
  };
  normalizeMtime(PKG);
  try {
    archiveTgz(stagedTgz, BUILD, {
      stdio: "inherit",
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    tgzSha256 = createHash("sha256").update(fs.readFileSync(stagedTgz)).digest("hex");
    size = (fs.statSync(stagedTgz).size / 1024 / 1024).toFixed(2);
    /* .content 写入失败时还没有最终 TGZ；重试会重新写 sidecar。 */
    sidecarTouched = true;
    fs.writeFileSync(sidecar, digest + "\n");
  } catch (error) {
    fs.rmSync(stagedTgz, { force: true });
    if (sidecarTouched) fs.rmSync(sidecar, { force: true });
    throw error;
  }
}

// ── 6b. 完成凭据（原子替换）────────────────────────────────────────
/* R37 P0-1：只有走到这里，dist/build/package 才算「完整产物」。
   在此之前任何 die() 都不会留下凭据，verify 见到没有凭据的目录直接拒绝 ——
   实测过构建 exit 1 之后，半成品目录里 client.js 残留 `const __syntax_selftest = ;`，
   而回归脚本照样全绿。凭据里带内容摘要，顺手也挡住「手工改了 dist/build/package」。
   R41 gates F2：凭据以前在打包**之前**写 —— tar 中途失败也留下「完成凭据」。
    先原子发布完整 manifest，再 rename staged TGZ；最终 TGZ rename 是提交点。
    rename 抛错时恢复旧 manifest（或移除新 manifest），缺失 TGZ 的重试会重建。 */
{
  if (reuseTgz) tgzSha256 = createHash("sha256").update(fs.readFileSync(tgz)).digest("hex");
  let manifestStage = "";
  let previousManifestBackup = "";
  let manifestPublished = false;
  let manifest;
  try {
    manifestStage = fs.mkdtempSync(path.join(BUILD, ".manifest-stage-"));
    if (!reuseTgz && fs.existsSync(previousManifestPath)) {
      previousManifestBackup = path.join(manifestStage, ".previous-manifest.json");
      fs.copyFileSync(previousManifestPath, previousManifestBackup);
    }
    manifest = writeManifest(manifestStage, PKG, {
      version,
      revision: plusRev,
      files: countContentFiles(PKG),
      tgz: { name: path.basename(tgz), sha256: tgzSha256, content: digest },
    });
    fs.renameSync(manifestPath(manifestStage), previousManifestPath);
    manifestPublished = true;
    if (!reuseTgz) fs.renameSync(stagedTgz, tgz); // TGZ is the commit point; a retry rebuilds if it is absent.
  } catch (error) {
    try {
      if (manifestPublished && !reuseTgz) {
        if (previousManifestBackup) fs.renameSync(previousManifestBackup, previousManifestPath);
        else fs.rmSync(previousManifestPath, { force: true });
      }
    } finally {
      if (sidecarTouched) fs.rmSync(sidecar, { force: true });
    }
    throw error;
  } finally {
    fs.rmSync(stagedTgz, { force: true });
    if (manifestStage) fs.rmSync(manifestStage, { recursive: true, force: true });
  }
  log(`✓ 完成凭据 dist/build/${".manifest.json"}（${manifest.files} 个文件 · ${manifest.digest.slice(0, 16)}… · tgz sha256 ${tgzSha256.slice(0, 16)}…）`);
}
if (!reuseTgz) log(`✓ ${path.relative(ROOT, tgz)}  ${size} MB · 内容指纹 ${digest.slice(0, 16)}…`);
log(`\n安装：dsh 侧栏「插件」→「添加插件」→ 粘贴下面的路径 → 安装 → 立即启用 → 重启 → 应用。\n  ${tgz}\n或命令行（DSH 插件管理，自动维护 bundle 选择）：\n  dsh plugin --profile <profile> add "${tgz}"`);

/* contentDigest / stableBytes 已挪到 scripts/build-manifest.mjs（R37 P0-1）：
   verify 现在要用同一个摘要去校验 tgz 与产物目录，两份实现漂开就等于没有校验。 */

// ── helpers ──────────────────────────────────────────────────────
function countOccurrences(hay, needle) {
  if (!needle) return 0;
  let n = 0, i = 0;
  while ((i = hay.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
  return n;
}
