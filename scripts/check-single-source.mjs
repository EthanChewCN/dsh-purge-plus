#!/usr/bin/env node
// [dsh-purge-plus] 构建输入「只有一份定义」（R26 提取，R27 拆出独立判定器）
//
// 背景：R25 时同一份「构建到底读哪些 scripts/ 文件」的清单存在两份 ——
// build.mjs 的 `helpers` 和 check-tracked.mjs 的 `shippedHelpers`。给 build 加三个
// 脚本、check-tracked 没跟上，于是「克隆能重建出包」的输入枚举少算三个文件，
// 而它照样全绿 —— **因为它就是那个枚举**。
//
// R26 把定义搬进 scripts/build-inputs.mjs，并在 verify [49] 里内联了一段交叉核对。
// R27 审计指出那段有两个问题：
//   1. 它整段写在 `if (!fs.existsSync(ROOT/.git)) na(…) else { … }` 里面 ——
//      可它一条都不需要 git。于是**装好的包里它从来没跑过**（[49] 在包内是 na）。
//   2. 它内联在 verify.mjs 里，变异门禁只改 test-*.mjs，永远覆盖不到它。
// 所以拆成独立判定器 + 独立回归（scripts/test-single-source.mjs），并且
// 「需不需要 git」由各自那段自己判断，不再整组共享一个 na。
//
// 用法：
//   node scripts/check-single-source.mjs
//   node scripts/check-single-source.mjs --repo DIR --json
// 退出码：0 通过 / 1 不通过

import fs from "node:fs";
import path from "node:path";
import { isTestScript } from "./verify-groups.mjs";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(argOf("repo", path.resolve(import.meta.dirname, "..")));
const asJson = argv.includes("--json");

const problems = [];
const notes = [];
const push = (m) => problems.push(m);

const modPath = path.join(ROOT, "scripts", "build-inputs.mjs");
if (!fs.existsSync(modPath)) {
  console.error(`FAIL 缺少 scripts/build-inputs.mjs（构建输入的唯一定义处）`);
  process.exit(1);
}
let mod = {};
try {
  mod = await import(pathToFileURL(modPath).href);
} catch (e) {
  console.error(`FAIL build-inputs.mjs 加载失败：${String(e.message || e).slice(0, 200)}`);
  process.exit(1);
}

/* 形状坏掉时一律当空数组：后面每条断言各自红，但绝不崩。
   R26 审计实测过旧版在这里 TypeError 把整条验收打断（[50]–[61] 全不跑）。 */
const asList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const HELPERS = asList(mod.SHIPPED_HELPERS);
const DATA = asList(mod.SHIPPED_DATA);
const INPUTS = asList(mod.BUILD_INPUTS);
const NONBUILD = asList(mod.NON_BUILD_FILES);

for (const [k, v] of [["SHIPPED_HELPERS", HELPERS], ["SHIPPED_DATA", DATA],
  ["BUILD_INPUTS", INPUTS], ["NON_BUILD_FILES", NONBUILD]]) {
  if (v.length === 0) push(`build-inputs.mjs 的 ${k} 是空数组或不是字符串数组`);
}

const scriptsDir = path.join(ROOT, "scripts");
const readIf = (n) => {
  const fp = path.join(scriptsDir, n);
  return fs.existsSync(fp) ? fs.readFileSync(fp, "utf8") : null;
};
const buildSrc = readIf("build.mjs");
const trackedSrc = readIf("check-tracked.mjs");
const hasBuild = buildSrc !== null;

/* ① 每个在场的调用方都必须 import 这个模块。
   两种形态都认：静态 `from "./build-inputs.mjs"`，以及动态 `await import(...)`。
   build.mjs 用动态那种 —— 静态 import 在文件缺失时抛 ERR_MODULE_NOT_FOUND 加一坨栈，
   看不出该建哪个文件（R26 审计把那条 die 判成「不可达」就是因为这个）。
   包内没有 build.mjs，所以只检查在场的那个，并把「检查了几个」如实报出去。 */
const IMPORTS_MODULE = /(?:from\s+|import\s*\(\s*)["']\.\/build-inputs\.mjs["']/;
const callers = [["check-tracked.mjs", trackedSrc]];
if (hasBuild) callers.unshift(["build.mjs", buildSrc]);
for (const [file, text] of callers) {
  if (text === null) { push(`${file} 声称在场却读不出来`); continue; }
  if (!IMPORTS_MODULE.test(text)) push(`${file} 没有 import ./build-inputs.mjs（清单又抄回本地了？）`);
}

/* ② 按**内容**判内联清单：数组字面量里出现 ≥2 个本仓库脚本名。
   变量叫什么都无所谓 —— 复制一份清单这个动作本身就会被抓。
   R26 审计实测：旧版是**变量名黑名单**（只认 `const helpers = [`），把清单改名成
   `helperList` 并把模块 import 成别名，R25 的故障完整复活，门禁还打印「只有一份定义」。 */
const ownNames = new Set([...HELPERS, ...DATA].filter((n) => n !== "build-inputs.mjs"));
const inline = [];
/* 引号无关（R27 审计）：旧判据只抓双引号，把清单抄成单引号就完全隐身 ——
   而那正是 R25 那个故障本身（枚举少算 3 个，门禁打印「只有一份定义」）。 */
const LITERAL = /[`"']([^`"'\n]+)[`"']/g;
for (const [file, text] of callers) {
  if (text === null) continue;
  for (const m of text.matchAll(/\[([^[\]]*)\]/g)) {
    const hits = [...m[1].matchAll(LITERAL)].map((x) => x[1]).filter((n) => ownNames.has(n));
    if (hits.length >= 2) inline.push(`${file}（${hits.length} 项：${hits.slice(0, 3).join(",")}…）`);
  }
}
if (inline.length > 0) push(`又出现了内联清单：${inline.join("、")}`);

/* 单块 ≥2 条挡不住嵌套数组、对象字面量、`list.push("x")` 这些写法（R27 审计实测 5 种
   全绿）。所以再加一条总量上限：调用方里出现本仓库脚本名的地方总共只有 build.mjs
   的 howto 表那 4 处。抄一份 3 项的清单就会把它推到 7，直接红。
   上限写成常量而不是「当前值」是因为这里没有基线文件 —— 它是一道粗网，细网是上面那条。 */
const MAX_OWN_LITERALS = 4;
let literalTotal = 0;
for (const [file, text] of callers) {
  if (text === null) continue;
  const n = [...text.matchAll(LITERAL)].map((x) => x[1]).filter((x) => ownNames.has(x)).length;
  literalTotal += n;
  if (n > MAX_OWN_LITERALS) push(`${file} 里出现了 ${n} 处本仓库脚本名字面量（上限 ${MAX_OWN_LITERALS}）—— 清单又被抄回来了`);
}
if (literalTotal > MAX_OWN_LITERALS) {
  push(`调用方合计出现 ${literalTotal} 处本仓库脚本名字面量，上限 ${MAX_OWN_LITERALS} —— 清单被抄回去了`);
}

/* ②b build.mjs 必须**消费**导入的绑定，而不是只 import 了放着。 */
if (hasBuild) {
  const consumes = [/for\s*\(\s*const\s+\w+\s+of\s+SHIPPED_HELPERS\s*\)/,
    /for\s*\(\s*const\s+\w+\s+of\s+SHIPPED_DATA\s*\)/];
  const notConsumed = consumes.filter((re) => !re.test(buildSrc));
  if (notConsumed.length > 0) {
    push("build.mjs 导入了清单却没有用它驱动拷贝循环（import 了放着等于没接）");
  }
}

/* ③ 清单里的文件必须真的存在 —— 少一个，构建就会少拷一个。
   包内没有 build.mjs（构建器本身不随包），所以只在仓库侧要求它存在。 */
const expected = hasBuild ? [...INPUTS] : [...HELPERS, ...DATA];
const absent = expected.filter((n) => !fs.existsSync(path.join(scriptsDir, n)));
if (absent.length > 0) push(`清单登记了不存在的文件：${absent.join("、")}`);

/* ④ 交叉核对：scripts/ 下每个非 test-* 文件必须**恰好**属于一侧。
   用集合运算而不是减法 —— 同时登记在两份清单里是自相矛盾，要单独报。 */
/* 只在仓库侧做：包内 scripts/ 里还有**上游 community 自己的**一百多个脚本
   （构建产物是打过补丁的上游包），它们当然不在我们的两份清单里。
   把上游文件也算进「未归类」，只会得到一条永远红、只能靠白名单压住的断言。 */
const repoOwn = hasBuild && fs.existsSync(scriptsDir)
  ? fs.readdirSync(scriptsDir).filter((n) => !isTestScript(n))
  : [];
const inInputs = new Set(INPUTS);
const inNonBuild = new Set(NONBUILD);
const unlisted = repoOwn.filter((n) => !inInputs.has(n) && !inNonBuild.has(n));
const both = repoOwn.filter((n) => inInputs.has(n) && inNonBuild.has(n));
const listed = repoOwn.filter((n) => inInputs.has(n)).length;
if (unlisted.length > 0) push(`构建输入未归类：${unlisted.join("、")}`);
if (both.length > 0) push(`同时登记在两份清单：${both.join("、")}`);

if (!hasBuild) notes.push("包内模式：没有 build.mjs，核对 import 关系与清单里的文件是否都在（不做 scripts/ 归属核对）");

const result = {
  helpers: HELPERS.length,
  data: DATA.length,
  inputs: INPUTS.length,
  nonBuild: NONBUILD.length,
  callersChecked: callers.length,
  inline: inline.length,
  literalTotal,
  unlisted: unlisted.length,
  both: both.length,
  hasBuild,
  notes,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`构建输入单源：辅助脚本 ${result.helpers} · 数据 ${result.data} · 输入 ${result.inputs}`
    + ` · 非输入 ${result.nonBuild} · 核对调用方 ${result.callersChecked} 个`
    + ` · 内联 ${result.inline} · 名称字面量 ${result.literalTotal}（上限 4）`
    + ` · 未归类 ${result.unlisted} · 双登记 ${result.both}`
    + ` · ${hasBuild ? "仓库模式" : "包内模式"}${hasBuild ? "" : "（归属核对不适用）"} · OK`);
} else {
  console.log(`构建输入单源：辅助脚本 ${result.helpers} · 数据 ${result.data} · 输入 ${result.inputs}`
    + ` · 核对调用方 ${result.callersChecked} 个 · 名称字面量 ${result.literalTotal} · ${hasBuild ? "仓库模式" : "包内模式"}`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
