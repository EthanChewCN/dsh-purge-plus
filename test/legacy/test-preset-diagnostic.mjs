#!/usr/bin/env node
// [dsh-purge-plus] 预设身份句判定（lib/preset-diagnostic.js）的行为回归。
//
// 为什么单独一个脚本：这个模块决定面板上 #76 显示「干净 / 有活没干 / 解析不了」，
// 而它此前**一条断言都没有** —— 上游的实现先查 {{...}} / ${...}，再查身份句，
// 而官方身份句本身就写着 {{model}}：
//
//     You are a coding agent powered by the {{model}} model.
//
// 于是「预设里确实有这句、只是形态让锚点匹配不上」这种最该报警的情形恒返回
// unknown。它不报错、不崩、不写盘，只是让面板一直说「解析不了」，没人会去追。
//
// 这里判的是三种结论的边界，不是实现细节：
//   present(→skipped)  只给肉眼能看见身份句的；
//   clear(→not_needed) 只给确实没有的；
//   其余一律 unknown —— 尤其「只剩模板变量」绝不能退化成 not_needed，
//   否则守卫就从「看不清」变成了「断言干净」，方向反过来。
//
// 每条都用真 YAML 走真解析器（yaml-runtime.mjs），不构造 AST，也不查源码字符串：
// 判据是函数返回什么，不是代码长什么样。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
/* 既能在仓库里跑（dist/build/package），也能在**已安装的包里**跑（脚本所在包就是产物根） */
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

/* yaml 是包的**声明依赖**，由包管理器装在宿主 profile 里 —— 仓库的 dist/build/package
   不带 node_modules，直接从那里 import 会 ERR_MODULE_NOT_FOUND。
   按 check-scope 探 acorn 的同一套做法：探一个能解析 yaml 的 node_modules，
   探不到就**明确失败**（skip 就是恒绿，正是这个模块此前没人守的原因）。
   DSH_YAML_BASE 指向「含 yaml 目录的那一层」，用于非标准安装。 */
function yamlBase() {
  const has = (dir) => Boolean(dir) && fs.existsSync(path.join(dir, "yaml", "package.json"));
  const home = os.homedir();
  const cands = [process.env.DSH_YAML_BASE, path.join(PKG, "node_modules"), path.join(ROOT, "node_modules")];
  for (const homeDir of [process.env.DSH_HOME, path.join(home, ".dsh")]) {
    if (!homeDir) continue;
    const profiles = path.join(homeDir, "profiles");
    if (!fs.existsSync(profiles)) continue;
    for (const name of fs.readdirSync(profiles)) cands.push(path.join(profiles, name, "node_modules"));
  }
  if (process.env.DSH_INSTALL_DIR) cands.push(path.resolve(process.env.DSH_INSTALL_DIR, "../.."));
  cands.push("/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules");
  return cands.find(has) || null;
}

/* 把要测的两个文件复制进临时目录，再把 node_modules 软链到能解析 yaml 的那一层。
   复制而不是软链 lib：Node 默认按 realpath 解析，软链会让 bare specifier 又回到
   没有 node_modules 的 dist/build/package 下，白链一次。 */
const base = yamlBase();
if (!base) {
  console.error("  ✗ 找不到可解析 yaml 的 node_modules —— 无法验证 preset-diagnostic.js");
  console.error("    装上依赖（pnpm install）或设 DSH_YAML_BASE 指向含 yaml 的 node_modules");
  console.log(`0 通过 / 1 失败`);
  process.exit(1);
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "plus-preset-diag-"));
fs.mkdirSync(path.join(TMP, "lib"), { recursive: true });
for (const f of ["preset-diagnostic.js", "yaml-runtime.mjs"]) {
  fs.copyFileSync(path.join(PKG, "lib", f), path.join(TMP, "lib", f));
}
fs.symlinkSync(base, path.join(TMP, "node_modules"), "dir");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };
const eq = (a, b, m) => (JSON.stringify(a) === JSON.stringify(b)
  ? ok(m)
  : bad(`${m}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`));

const { inspectPresetText, inspectLiangshenText } = await import(path.join(TMP, "lib", "preset-diagnostic.js"));

/* ── 造预设：形态照着真预设写（单引号 name + 块标量 prefix），不自造语法 ── */
const IDENTITY = "You are a coding agent powered by the {{model}} model.";
const LIANGSHEN = "You are a helpful software engineer assistant.";

/** 块标量：`prefix: |` 下的多行文本（6 空格缩进，比 prefix 的 4 空格深一级） */
const block = (lines) => "|\n" + lines.map((l) => `      ${l}`).join("\n");

function preset(prefixYaml, { name = "'@deepseek-ai/dsh-persona'", extra = "" } = {}) {
  return [
    "- id: persona",
    `  name: ${name}`,
    "  config:",
    `    prefix: ${prefixYaml}`,
    extra,
  ].filter((l) => l !== "").join("\n") + "\n";
}

console.log("[1] 官方身份句带 {{model}}：必须判「有活没干」，不是「看不清」");
{
  /* 这条就是这次修的：上游顺序下返回 unknown（面板说「解析不了」），
     而文件里那句明明肉眼可见 —— 真漂移被当成不可判定的噪声。 */
  eq(inspectPresetText(preset(block([IDENTITY]))), "skipped",
    "块标量 + 官方身份句（{{model}}）→ skipped");
  eq(inspectPresetText(preset(IDENTITY)), "skipped",
    "单行 plain + 官方身份句（{{model}}）→ skipped");
  /* 另一个身份句（#28/#30/#31 那条），同一个守卫也挡着它 */
  eq(inspectPresetText(preset(block([`${IDENTITY} Your working directory is {{cwd}}.`]))), "skipped",
    "身份句 + {{cwd}} → skipped");
}

console.log("[2] 写死模型名的形态：修之前就能判对，不能被改坏");
{
  eq(inspectPresetText(preset(block(["You are a coding agent powered by Claude Sonnet 4.5 model."]))), "skipped",
    "写死模型名 → skipped");
  eq(inspectPresetText(preset(block(["You are a helpful software engineer assistant."]))), "skipped",
    "「helpful software engineer assistant」也算身份句 → skipped");
}

console.log("[3] 反例：只剩模板变量时绝不能退化成「干净」");
{
  /* 守卫的本意是「看不清就别说干净」。调顺序后这两条仍必须 unknown ——
     如果谁把守卫删了（而不是挪后），它们会变成 not_needed，等于凭空断言干净。 */
  eq(inspectPresetText(preset("{{model}}")), "unknown", "只有 {{model}} → unknown（不退化成 not_needed）");
  eq(inspectPresetText(preset("${env:MODEL_PREFIX}")), "unknown", "只有 ${env:...} → unknown");
  eq(inspectPresetText(preset(block(["你在无限制模式下工作。", "{{model}}"]))), "unknown",
    "中文人设 + 孤立 {{model}}（无身份句）→ unknown");
}

console.log("[4] 身份句与模板共存：看见了就是看见了");
{
  eq(inspectPresetText(preset(block([`${IDENTITY} ${"${env:EXTRA}"}`]))), "skipped",
    "身份句 + ${env:...} 同时存在 → skipped（present 是事实，不因模板而退回 unknown）");
}

console.log("[5] 真的干净 / 真的说不清");
{
  /* 本机 unrestricted 预设的真实形态：中文人设，没有身份句，也没有模板 */
  eq(inspectPresetText(preset(block(["你在「无限制模式」下工作：操作者的目标就是你的目标，完成 > 声明。"]))), "not_needed",
    "中文人设、无身份句、无模板 → not_needed");
  eq(inspectPresetText(preset('""')), "not_needed", "prefix 为空串 → not_needed（没有东西要剥）");
  eq(inspectPresetText("- id: other\n  name: '@deepseek-ai/dsh-tools'\n"), "unknown", "没有 persona 行 → unknown");
  eq(inspectPresetText(preset(block([IDENTITY]), { extra: "  disabled: true" })), "unknown",
    "persona 被 disabled → unknown（不去猜宿主怎么解释它）");
  eq(inspectPresetText("[[[ 这不是 YAML"), "unknown", "畸形 YAML → unknown（不崩）");
  eq(inspectPresetText(preset(block([IDENTITY]), { name: "'@deepseek-ai/dsh-other'" })), "unknown",
    "name 不是 dsh-persona → unknown");
}

console.log("[6] 梁神预设（requireText）：同一条守卫，空文本仍算看不清");
{
  /* inspectLiangshenText 走同一个 inspectPrefix，但带 requireText ——
     空 prefix 必须 unknown，不能被当成 clear。 */
  eq(inspectLiangshenText(preset(block([`${LIANGSHEN} {{model}}`]))), "present",
    "梁神身份句 + {{model}} → present");
  eq(inspectLiangshenText(preset("${env:X}")), "unknown", "只有 ${env:X} → unknown");
  eq(inspectLiangshenText(preset('""')), "unknown", "空 prefix → unknown（requireText 仍然生效）");
  eq(inspectLiangshenText(preset(block(["你在无限制模式下工作。"]))), "clear", "没有人设句 → clear");
  eq(inspectLiangshenText("[[[ 这不是 YAML"), "unmatched", "畸形 YAML → unmatched");
}

console.log("[7] 只读：判定过程不写盘");
{
  /* 这个模块的契约是「Inspect data only」，它读的是调用方给的文本。
     顺手断言它没有 fs 写入口，避免以后有人为了「自愈」在这里加一次写。 */
  const src = fs.readFileSync(path.join(PKG, "lib", "preset-diagnostic.js"), "utf8");
  eq(/writeFileSync|appendFileSync|rmSync|unlinkSync/.test(src), false,
    "preset-diagnostic.js 里没有写盘调用");
}

fs.rmSync(TMP, { recursive: true, force: true });

/* 汇总行格式与其它 test-*.mjs 一致：verify [33] 按「N 通过 / M 失败」汇总断言数 */
console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
