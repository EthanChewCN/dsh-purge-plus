#!/usr/bin/env node
// [dsh-purge-plus] 文档数字同步（R41 gates F6 重写）。
//
// 旧版只同步锚点编辑数，五元组里的 97/73/14/10 全部写死 —— 14/10 还是错的
//（retained 13 / ours 11），README 的 13/11 反而匹配不上，漂移就这么来的。
// 现在所有数字现场推导：
//   · 锚点编辑数        buildEdits()
//   · 补丁四元组        与 build.mjs §5 同一个 probe（对 dist/build/package）
//   · op 计数           check-op-contract.mjs --json
//   · 工具数            产物 tools.js 里 ctx.tools.register 出现次数
//   · verify 组数       parseVerifyGroups(verify.mjs)
//   · 回归脚本数        listTestScripts(scripts)
//   · 断言基线合计      assertion-baseline.json 逐项求和
//   · 变异条数          mutations.json 长度
// 前置：必须先构建（补丁/op/工具都要读产物）。未构建直接失败并提示。

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildEdits, resolveRepo } from "../overlay/edits.mjs";
import { listTestScripts } from "./testlist.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const PKG = path.join(ROOT, "dist", "build", "package");
const die = (s) => { console.error("✗ " + s); process.exit(1); };

if (!fs.existsSync(path.join(PKG, "lib", "patches", "index.mjs"))) {
  die("产物未构建（dist/build/package 缺失）—— 补丁/op/工具数都要读产物，先 node scripts/build.mjs");
}

// 本脚本是本机维护工具，依赖不进公开仓库。公开 clone 缺件时给边界说明，不抛模块解析栈。
const LOCAL_DEPS = ["scripts/verify-groups.mjs", "scripts/check-op-contract.mjs", "scripts/verify.mjs", "scripts/assertion-baseline.json", "scripts/mutations.json"];
const missing = LOCAL_DEPS.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
if (missing.length) die("本机维护工具链不完整，缺少 " + missing.join("、") + "；sync-doc-counts 只用于完整开发树，公开 clone 不含测试/验收工具链，不影响构建。");
const { parseVerifyGroups } = await import("./verify-groups.mjs");

// ── 现场推导 ─────────────────────────────────────────────────
const edits = buildEdits(resolveRepo());
const N = edits.length;
const REQ = edits.filter((e) => e.required).length;
const OPT = N - REQ;

const probe = `
import { ALL_PATCHES } from "./lib/patches/index.mjs";
import { RETAINED_PATCHES } from "./lib/patches/retained.mjs";
const ids = ALL_PATCHES.map(p => p.id);
const retained = new Set(RETAINED_PATCHES.map(p => p.id));
const upstream = ids.filter(id => id < 201 && !retained.has(id));
const ours = ids.filter(id => id >= 201);
console.log(JSON.stringify({ total: ids.length, upstream: upstream.length, retained: retained.size, ours: ours.length }));
`;
const P = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probe], { cwd: PKG, encoding: "utf8" }).trim());

const opOut = execFileSync(process.execPath, [path.join(ROOT, "scripts", "check-op-contract.mjs"), "--json"], { cwd: ROOT, encoding: "utf8" });
const OP = JSON.parse(opOut);

const toolsSrc = fs.readFileSync(path.join(PKG, "lib", "redteam", "tools.js"), "utf8");
const TOOLS = (toolsSrc.match(/ctx\.tools\.register\(/g) || []).length;

const verifySrc = fs.readFileSync(path.join(ROOT, "scripts", "verify.mjs"), "utf8");
const GROUPS = parseVerifyGroups(verifySrc).length;
const TESTS = listTestScripts(path.join(ROOT, "scripts")).length;
const ASSERT = Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "assertion-baseline.json"), "utf8")).scripts)
  .reduce((a, b) => a + Number(b), 0);
const MUT = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "mutations.json"), "utf8")).length;

console.log(JSON.stringify({ edits: N, required: REQ, optional: OPT, patches: P, union: OP.union, built: OP.built, tools: TOOLS, groups: GROUPS, tests: TESTS, assertions: ASSERT, mutations: MUT }, null, 2));

// ── 替换表：每条都是「上下文锚 + 数字」，不做全文档盲替 ──────
const zh = [
  [/（\d{3} \/ \d+ \/ \d+ \/ \d+ \/ \d+）/g, `（${N} / ${P.total} / ${P.upstream} / ${P.retained} / ${P.ours}）`],
  [/(\*\*)\d{2,3}( 条\*\* = community 的 \*\*)\d{2,3}( 条\*\* \+ 本仓库保留的退役 \*\*)\d{2,3}( 条\*\* \+ 自有 \*\*)\d{2,3}( 条\*\*)/,
   `$1${P.total}$2${P.upstream}$3${P.retained}$4${P.ours}$5`],
  [/(补丁-)\d+(-3B82F6)/, `$1${P.total}$2`],
  [/后端 \*\*\d+ 个 op\*\*/, `后端 **${OP.built} 个 op**`],
  [/\*\*\d+ 个\*\* `redteam_\*` 工具/, `**${TOOLS} 个** \`redteam_*\` 工具`],
  [/\*\*\d+ 组只读验收\*\*/g, `**${GROUPS} 组只读验收**`],
  [/\*\*\d+ 组验收\*\*/g, `**${GROUPS} 组验收**`],
  [/\d+( 个(?:行为回归|回归与门禁自测)脚本)/g, `${TESTS}$1`],
  [/\*\*\d+ 条\*\*(?=变异故障注入)/g, `**${MUT} 条**`],
  [/断言基线合计 \*\*\d+ 条\*\*/g, `断言基线合计 **${ASSERT} 条**`],
  [/\d+( 组验收的)/g, `${GROUPS}$1`],
  [/\| 验收 \| \d+ 组只读检查/, `| 验收 | ${GROUPS} 组只读检查`],
  [/(scripts\/verify\.mjs\s+)\d+( 组只读验收)/, `$1${GROUPS}$2`],
  [/(变异故障注入（)\d+( 条变异)/g, `$1${MUT}$2`],
  [/全部 \d+ 组都写在 `scripts\/verify\.mjs`/, `全部 ${GROUPS} 组都写在 \`scripts/verify.mjs\``],
  [/`required` \d{3} \/ `required:false` \d+/g, `\`required\` ${REQ} / \`required:false\` ${OPT}`],
  [/\*\*\d{3} 条锚点编辑\*\*/g, `**${N} 条锚点编辑**`],
  [/(overlay\/edits\.mjs\s+)\d{3}( 条锚点编辑清单)/, `$1${N}$2`],
  [/\| 重放 overlay \| \d{3} 条锚点编辑逐条插入/, `| 重放 overlay | ${N} 条锚点编辑逐条插入`],
  [/\| 33 \| 回归测试汇总（\d+ 个/, `| 33 | 回归测试汇总（${TESTS} 个`],
  [/\| 62 \| 编辑进产物（\d{3} 条锚点编辑逐条核对/, `| 62 | 编辑进产物（${N} 条锚点编辑逐条核对`],
  [/\| 26 \| 文档数字 vs 代码复算（\d{3} \/ \d+ \/ \d+ \/ \d+ \/ \d+）/, `| 26 | 文档数字 vs 代码复算（${N} / ${P.total} / ${P.upstream} / ${P.retained} / ${P.ours}）`],
  [/\| 28 \| op 契约（两家上游并集 \d+ vs 产物 \d+）/, `| 28 | op 契约（两家上游并集 ${OP.union} vs 产物 ${OP.built}）`],
];
const en = [
  [/(host%20patches-)\d+(-3B82F6)/, `$1${P.total}$2`],
  [/(\*\*)\d{2,3}(\*\* = \*\*)\d{2,3}(\*\* community patches \+ \*\*)\d{2,3}(\*\* retired patches retained here \+ \*\*)\d{2,3}(\*\* own patches)/,
   `$1${P.total}$2${P.upstream}$3${P.retained}$4${P.ours}$5`],
  [/exposes \*\*\d+ ops\*\*/, `exposes **${OP.built} ops**`],
  [/\*\*\d+\*\* `redteam_\*` tools/, `**${TOOLS}** \`redteam_*\` tools`],
  [/\*\*\d+ read-only checks\*\*/g, `**${GROUPS} read-only checks**`],
  [/\*\*\d+ verification groups\*\*/g, `**${GROUPS} verification groups**`],
  [/\d+( (?:behavioral test|regression and gate self-test) scripts)/g, `${TESTS}$1`],
  [/\*\*\d+\*\*(?= fault-injection mutations)/g, `**${MUT}**`],
  [/((?:the|The) assertion baseline totals \*\*)\d+(\*\*)/g, `$1${ASSERT}$2`],
  [/(the full )\d+(-check rerun)/g, `$1${GROUPS}$2`],
  [/\| Verify \| \d+ read-only checks/, `| Verify | ${GROUPS} read-only checks`],
  [/All \d+ groups live in `scripts\/verify\.mjs`/, `All ${GROUPS} groups live in \`scripts/verify.mjs\``],
  [/(scripts\/verify\.mjs\s+)\d+( read-only checks)/, `$1${GROUPS}$2`],
  [/(Fault-injection mutations \()\d+( mutations)/g, `$1${MUT}$2`],
  [/`required` \d{3} \/ `required:false` \d+/g, `\`required\` ${REQ} / \`required:false\` ${OPT}`],
  [/\*\*\d{3} anchor edits\*\*/g, `**${N} anchor edits**`],
  [/(overlay\/edits\.mjs\s+)\d{3}( anchor edits)/, `$1${N}$2`],
  [/apply \d{3} anchor edits one by one/, `apply ${N} anchor edits one by one`],
  [/\| 33 \| Regression roll-up \(all \d+/, `| 33 | Regression roll-up (all ${TESTS}`],
  [/\| 62 \| Edits reach the product \(all \d{3}/, `| 62 | Edits reach the product (all ${N}`],
  [/\| 26 \| Doc numbers vs recomputed code counts \(\d{3} \/ \d+ \/ \d+ \/ \d+ \/ \d+\)/, `| 26 | Doc numbers vs recomputed code counts (${N} / ${P.total} / ${P.upstream} / ${P.retained} / ${P.ours})`],
  [/\| 28 \| Op contract \(upstream union \d+ vs product \d+\)/, `| 28 | Op contract (upstream union ${OP.union} vs product ${OP.built})`],
  [/(\*\*\d+\*\* = \*\*\d+\*\* community)/, `**${P.total}** = **${P.upstream}** community`],
];

for (const [f, rules] of [["README.md", zh], ["README.en.md", en]]) {
  const fp = path.join(ROOT, f);
  let s = fs.readFileSync(fp, "utf8");
  const before = s;
  for (const [re, to] of rules) s = s.replace(re, to);
  if (s !== before) { fs.writeFileSync(fp, s); console.log("updated", f); }
  else console.log("unchanged", f);
}

// build.mjs 头部的编辑计数注释
{
  const fp = path.join(ROOT, "scripts", "build.mjs");
  let b = fs.readFileSync(fp, "utf8");
  b = b.replace(/(锚点编辑：overlay\/edits\.mjs \*\*)\d{3}( 条\*\*（required )\d+( \/ required:false )\d+(）)/, `$1${N}$2${REQ}$3${OPT}$4`);
  fs.writeFileSync(fp, b);
  console.log("build.mjs synced");
}

// docs/RELEASE.md 的验收组数（本机文档，不在公开仓库）
{
  const fp = path.join(ROOT, "docs", "RELEASE.md");
  if (fs.existsSync(fp)) {
    let s = fs.readFileSync(fp, "utf8");
    const before = s;
    s = s.replace(/验收（\d+ 组/, `验收（${GROUPS} 组`);
    if (s !== before) { fs.writeFileSync(fp, s); console.log("updated docs/RELEASE.md"); }
  }
}
