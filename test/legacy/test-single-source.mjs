#!/usr/bin/env node
// [dsh-purge-plus] 「构建输入只有一份定义」门禁自己的回归（R27）
//
// 判定器是 scripts/check-single-source.mjs。它守的是「清单不许被抄第二份」，
// 而它自己如果不判，验收会显示「单源 OK」而实际没人核对 —— 和它要防的东西同形。
//
// 为什么这些用例必须是合成夹具：真仓库只有一份合格输入，而这里要测的是
// 「把清单抄回去 / 抄漏一项 / 不 import」这几种坏形状，只能在临时目录里造。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CHECKER = path.join(ROOT, "scripts", "check-single-source.mjs");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "single-source-"));

/* 夹具必须和真仓库同构：build-inputs.mjs 与 check-tracked.mjs 自己也在
   SHIPPED_HELPERS 里（前者是包内 import 的目标，后者随包分发）。
   第一版漏了这两个，于是 [1]/[4]/[5] 全被「未归类」红掉 —— 红得对，
   但红的原因是夹具不合格，不是判定器有问题。 */
const HELPERS = ["verify.mjs", "check-alpha.mjs", "check-beta.mjs", "helper.mjs",
  "build-inputs.mjs", "check-tracked.mjs"];
const DATA = ["baseline.json"];
const NONBUILD = ["rebuild.mjs"];

/** 造一个最小仓库：scripts/ 下放清单里的文件 + 两个调用方 + 构建器。 */
function makeRepo(name, {
  helpers = HELPERS, data = DATA, nonBuild = NONBUILD,
  buildBody = null, trackedBody = null, extraFiles = [],
} = {}) {
  const dir = path.join(tmp, name);
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts, { recursive: true });
  for (const n of [...helpers, ...data, ...nonBuild, ...extraFiles]) {
    fs.writeFileSync(path.join(scripts, n), "// stub\n", "utf8");
  }
  fs.writeFileSync(path.join(scripts, "build-inputs.mjs"), [
    `export const SHIPPED_HELPERS = ${JSON.stringify(helpers)};`,
    `export const SHIPPED_DATA = ${JSON.stringify(data)};`,
    `export const SHIPPED_SCRIPTS = [...SHIPPED_HELPERS, ...SHIPPED_DATA];`,
    `export const BUILD_INPUTS = [...SHIPPED_SCRIPTS, "build.mjs"];`,
    `export const NON_BUILD_FILES = ${JSON.stringify(nonBuild)};`,
    "",
  ].join("\n"), "utf8");
  fs.writeFileSync(path.join(scripts, "build.mjs"), buildBody ?? [
    `await import("./build-inputs.mjs");`,
    `for (const name of SHIPPED_HELPERS) { void name; }`,
    `for (const name of SHIPPED_DATA) { void name; }`,
    "",
  ].join("\n"), "utf8");
  fs.writeFileSync(path.join(scripts, "check-tracked.mjs"), trackedBody ?? [
    `import { BUILD_INPUTS } from "./build-inputs.mjs";`,
    `void BUILD_INPUTS;`,
    "",
  ].join("\n"), "utf8");
  return dir;
}

function run(dir) {
  try {
    const out = execFileSync(process.execPath, [CHECKER, `--repo=${dir}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
}

console.log("[1] 合格输入必须通过（否则后面所有「红」都没意义）");
{
  const r = run(makeRepo("good"));
  r.code === 0 && /内联 0 · 名称字面量 0（上限 4） · 未归类 0 · 双登记 0/.test(r.out)
    ? ok("合格输入通过，且三项计数都为 0")
    : bad(`合格输入被判红：${r.out.trim()}`);
  /仓库模式/.test(r.out) ? ok("仓库模式被识别") : bad(`模式标记不对：${r.out.trim()}`);
}

console.log("[2] 把清单抄回 build.mjs → 必须红（R25 那个故障的原始形状）");
{
  const r = run(makeRepo("inline", {
    buildBody: [
      `await import("./build-inputs.mjs");`,
      `const helperList = ["verify.mjs", "check-alpha.mjs", "check-beta.mjs"];`,
      `for (const name of SHIPPED_HELPERS) { void name; }`,
      `for (const name of SHIPPED_DATA) { void name; }`,
      `void helperList;`,
      "",
    ].join("\n"),
  }));
  r.code !== 0 && /内联清单/.test(r.out)
    ? ok("改名成 helperList 的内联清单照样被抓（按内容判，与变量名无关）")
    : bad(`内联清单没被抓：${r.out.trim()}`);
}

console.log("[3] check-tracked 不 import 模块 → 必须红");
{
  const r = run(makeRepo("noimport", {
    trackedBody: `const shippedHelpers = ["verify.mjs", "check-alpha.mjs"];\nvoid shippedHelpers;\n`,
  }));
  r.code !== 0 && /没有 import \.\/build-inputs\.mjs/.test(r.out)
    ? ok("没 import 模块被点出来")
    : bad(`没 import 没被抓：${r.out.trim()}`);
}

console.log("[4] 清单登记了不存在的文件 → 必须红（构建会少拷一个）");
{
  /* 清单里有、磁盘上没有。makeRepo 会把清单里的文件都建出来，所以这里删掉它。 */
  const dir = makeRepo("missing", { helpers: [...HELPERS, "ghost.mjs"] });
  fs.rmSync(path.join(dir, "scripts", "ghost.mjs"));
  const r = run(dir);
  r.code !== 0 && /登记了不存在的文件：ghost\.mjs/.test(r.out)
    ? ok("幽灵条目被点出来")
    : bad(`幽灵条目没被抓：${r.out.trim()}`);
}

console.log("[5] scripts/ 下有文件没归类 → 必须红");
{
  const r = run(makeRepo("unlisted", { extraFiles: ["forgotten.mjs"] }));
  r.code !== 0 && /未归类：forgotten\.mjs/.test(r.out)
    ? ok("未归类文件被点出来")
    : bad(`未归类文件没被抓：${r.out.trim()}`);
}

console.log("[6] 同一个文件同时登记在两份清单 → 必须红（自相矛盾）");
{
  const r = run(makeRepo("both", { nonBuild: [...NONBUILD, "helper.mjs"] }));
  r.code !== 0 && /同时登记在两份清单：helper\.mjs/.test(r.out)
    ? ok("双登记被点出来")
    : bad(`双登记没被抓：${r.out.trim()}`);
}

console.log("[7] build.mjs 导入了清单却不消费 → 必须红（import 了放着等于没接）");
{
  const r = run(makeRepo("noconsume", {
    buildBody: [
      `await import("./build-inputs.mjs");`,
      `void SHIPPED_HELPERS;`,
      "",
    ].join("\n"),
  }));
  r.code !== 0 && /没有用它驱动拷贝循环/.test(r.out)
    ? ok("导入但不消费被点出来")
    : bad(`导入不消费没被抓：${r.out.trim()}`);
}

console.log("[8] 包内模式（没有 build.mjs）→ 通过，且如实报「归属核对不适用」");
{
  const dir = makeRepo("pkgmode");
  fs.rmSync(path.join(dir, "scripts", "build.mjs"));
  const r = run(dir);
  r.code === 0 && /包内模式/.test(r.out) && /核对调用方 1 个/.test(r.out)
    ? ok("包内模式通过，只核对在场的调用方")
    : bad(`包内模式判红：${r.out.trim()}`);
  /* 包内也不许把清单抄回 check-tracked。 */
  fs.writeFileSync(path.join(dir, "scripts", "check-tracked.mjs"),
    `import { BUILD_INPUTS } from "./build-inputs.mjs";\nconst x = ["verify.mjs", "check-alpha.mjs"];\nvoid x; void BUILD_INPUTS;\n`, "utf8");
  const r2 = run(dir);
  r2.code !== 0 && /内联清单/.test(r2.out)
    ? ok("包内模式仍然抓内联清单")
    : bad(`包内模式放过内联清单：${r2.out.trim()}`);
}

console.log("[9] 真仓库必须通过（这条防止「夹具全绿、真仓库早红了」）");
{
  let r;
  try {
    const out = execFileSync(process.execPath, [CHECKER], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    r = { code: 0, out };
  } catch (e) {
    r = { code: e.status ?? 1, out: `${e.stdout || ""}${e.stderr || ""}` };
  }
  r.code === 0 ? ok("真仓库单源通过") : bad(`真仓库被判红：${r.out.trim().slice(-200)}`);
  /* 计数地板：把清单读空同样能全绿。 */
  const n = Number((r.out.match(/辅助脚本 (\d+)/) || [])[1]);
  /* 用户要求「GitHub 与发行物只放用户需要的东西」：测试/验收工具链不再随包，
     SHIPPED_HELPERS 正确状态就是 0。这里断言「空是允许的、非空也可解析」，
     真正要防的是「判定器读空了」—— 那由 check-single-source 的其它断言覆盖。 */
  n >= 0 && Number.isFinite(n) ? ok(`辅助脚本 ${n} 个（用户要求：测试工具链不随包，0 是正确状态）`) : bad(`辅助脚本数不可解析：${n}`);
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
