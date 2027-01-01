#!/usr/bin/env node
// [dsh-purge-plus] R23 回归：上游 1.7.26 六处移植。
//
// 为什么这六条每条都要行为断言而不是「那行在不在」：
//   这轮移植的原型就是上游为了让「行为」正确而写的，不是为了让字符串出现。
//   上一轮已经吃过一次亏——写域告警恒空、门禁只断言「那一行在」，全绿。
//   所以这里每一条都真跑：真喂 chunk、真造 pnpm 目录树、真调 patchAppliesHere。
//
// 六块：
//   [1] requireResponseOutput —— 只有推理、没有正文和工具调用时，必须把 finish 改写成
//       EMPTY_RESPONSE；有正文/有工具调用/用户主动中止时一律原样透传。
//   [2] llm/stream 挂载 —— agent 请求（带 sessionId）被包一层，辅助调用（无 sessionId）
//       直通；dispose 要能把钩子撤干净，否则插件重载会叠加多层。
//   [3] patchAppliesHere 家族过滤 —— officialShellOnly 在 next 家族不适用，
//       但绝不能连带排除普通补丁；两参调用要保持向后兼容。
//   [4] hostFamilyOf 导出 + cli_version —— 导出是 (3) 的前提；cli_version 要能与
//       host_version 分开报，组件式安装（无 CLI manifest）回落 "unknown" 不抛错。
//   [5] 四条 desktop-shell 补丁的 officialShellOnly 标记 —— 按 id 精确点名，
//       不是数一数有几个。
//   [6] pnpmMigrationTarget —— 别名校验的真伪：正规别名放行，manifest 身份不符必须拒绝。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("  ✓ " + label); return }
  fail += 1;
  console.log("  ✗ " + label + (extra === undefined ? "" : "  ← " + JSON.stringify(extra)));
};
const section = (s) => console.log("\n" + s);

if (!fs.existsSync(path.join(PKG, "lib/continue-retry.js"))) {
  console.error("✗ 找不到构建产物，先跑 node scripts/build.mjs");
  process.exit(1);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "r23-port-"));
process.on("exit", () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

/* ── [1] requireResponseOutput ─────────────────────────────────────────── */
section("[1] requireResponseOutput：只思考不算交付");

const { requireResponseOutput, installContinueRetry } = await import(
  path.join(PKG, "lib", "continue-retry.js")
);

async function* feed(chunks) {
  for (const c of chunks) yield c;
}
async function run(chunks, aborted = false) {
  const out = [];
  const signal = { aborted };
  for await (const c of requireResponseOutput(feed(chunks), signal)) out.push(c);
  return out;
}
const lastFinish = (out) => [...out].reverse().find((c) => c.type === "finish");

{
  const out = await run([
    { type: "reasoning-delta", text: "我想了很多，然后决定结束" },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  const f = lastFinish(out);
  ok(f?.reason?.kind === "error", "只有推理 → finish.kind 改写为 error", f?.reason);
  ok(f?.reason?.failure?.code === "EMPTY_RESPONSE", "failure.code = EMPTY_RESPONSE", f?.reason?.failure);
  ok(typeof f?.reason?.failure?.message === "string" && f.reason.failure.message.length > 0,
    "failure.message 非空（前端要直接显示）", f?.reason?.failure?.message);
}

{
  const out = await run([
    { type: "text-delta", text: "这是答案" },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  ok(lastFinish(out)?.reason?.kind === "stop", "有正文 → finish 原样保留");
}

{
  // 空白正文是常见陷阱：模型吐了换行和空格，trim 之后什么都没有。
  const out = await run([
    { type: "text-delta", text: "  \n\t " },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  ok(lastFinish(out)?.reason?.kind === "error", "纯空白正文 → 仍判为空响应");
}

{
  const out = await run([
    { type: "block-end", block: { type: "text", text: "来自 block 的正文" } },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  ok(lastFinish(out)?.reason?.kind === "stop", "正文经 block-end 交付 → 不误判");
}

{
  const out = await run([
    { type: "tool-call", name: "redteam_engagement" },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  ok(lastFinish(out)?.reason?.kind === "stop", "只有工具调用 → 不误判（工具调用也是交付）");
}

{
  const out = await run([
    { type: "block-end", block: { type: "tool-call", id: "t1" } },
    { type: "finish", reason: { kind: "stop" } },
  ]);
  ok(lastFinish(out)?.reason?.kind === "stop", "工具调用经 block-end 交付 → 不误判");
}

{
  // 用户自己按了停止，不该被改写成「空响应」再触发一次重试。
  const out = await run([{ type: "finish", reason: { kind: "stop" } }], true);
  ok(lastFinish(out)?.reason?.kind === "stop", "signal.aborted → 不改写（用户主动中止不重试）");
}

{
  const chunks = [
    { type: "reasoning-delta", text: "a" },
    { type: "reasoning-delta", text: "b" },
    { type: "finish", reason: { kind: "stop" } },
  ];
  const out = await run(chunks);
  ok(out.length === chunks.length, "chunk 数量不变（增量流不能吞帧）", { got: out.length, want: chunks.length });
  ok(out[0] === chunks[0] && out[1] === chunks[1], "非 finish 帧逐字透传（同一个对象，不是副本）");
}

{
  // usage / diagnostics 之类挂在 finish 上的字段不能被改写吃掉。
  const out = await run([
    { type: "reasoning-delta", text: "x" },
    { type: "finish", reason: { kind: "stop" }, usage: { inputTokens: 11, outputTokens: 22 }, diagnostics: { n: 1 } },
  ]);
  const f = lastFinish(out);
  ok(f.usage?.inputTokens === 11 && f.usage?.outputTokens === 22, "改写时保留 usage");
  ok(f.diagnostics?.n === 1, "改写时保留 diagnostics");
}

{
  // 非 stop 的 finish（比如 max-tokens / tool-calls）不该被碰。
  const out = await run([{ type: "finish", reason: { kind: "length" } }]);
  ok(lastFinish(out)?.reason?.kind === "length", "非 stop 的 finish 不参与改写");
}

/* ── [2] llm/stream 挂载 ──────────────────────────────────────────────── */
section("[2] llm/stream 挂载：只包 agent 请求，dispose 撤干净");

{
  const hooks = {};
  const ctx = {
    on(event, fn) {
      (hooks[event] ??= []).push(fn);
      return () => { hooks[event] = hooks[event].filter((f) => f !== fn); };
    },
    effect(fn) { try { fn(); } catch { /* ignore */ } },
    get() { return undefined; },
    logger: { warn() {}, info() {}, error() {} },
  };
  const rt = installContinueRetry(ctx, { getConfig: () => ({ autoRetry: false, autoContinue: false }) });
  ok((hooks["llm/stream"] ?? []).length === 1, "注册了一条 llm/stream 钩子", (hooks["llm/stream"] ?? []).length);

  const hook = hooks["llm/stream"][0];
  if (hook) {
    const raw = { __raw: true };
    const wrapped = hook({ sessionId: "s-1", signal: { aborted: false } }, () => raw);
    ok(wrapped !== raw, "带 sessionId 的请求被包一层", wrapped === raw);
    const direct = hook({}, () => raw);
    ok(direct === raw, "无 sessionId 的辅助调用直通（不能改写标题/摘要这类子请求）");
  }

  rt?.dispose?.();
  ok((hooks["llm/stream"] ?? []).length === 0, "dispose 之后钩子被撤掉（插件重载不叠加）", (hooks["llm/stream"] ?? []).length);

  // 钩子确实把流接过 requireResponseOutput：真喂一段只有推理的流。
  const hooks2 = {};
  const ctx2 = {
    on(event, fn) { (hooks2[event] ??= []).push(fn); return () => { hooks2[event] = hooks2[event].filter((f) => f !== fn); }; },
    effect(fn) { try { fn(); } catch { /* ignore */ } },
    get() { return undefined; },
    logger: { warn() {}, info() {}, error() {} },
  };
  const rt2 = installContinueRetry(ctx2, { getConfig: () => ({ autoRetry: false, autoContinue: false }) });
  const h2 = hooks2["llm/stream"]?.[0];
  if (h2) {
    const src = feed([
      { type: "reasoning-delta", text: "只思考" },
      { type: "finish", reason: { kind: "stop" } },
    ]);
    const streamed = h2({ sessionId: "s-2", signal: { aborted: false } }, () => src);
    const collected = [];
    for await (const c of streamed) collected.push(c);
    const f = [...collected].reverse().find((c) => c.type === "finish");
    ok(f?.reason?.failure?.code === "EMPTY_RESPONSE", "钩子产出的流真的改写了只有推理的 finish", f?.reason);
  } else {
    ok(false, "钩子产出的流真的改写了只有推理的 finish", "钩子没注册");
  }
  rt2?.dispose?.();
}

/* ── [3] patchAppliesHere 家族过滤 ────────────────────────────────────── */
section("[3] patchAppliesHere：next 家族排除官方桌面壳补丁");

const verifyMod = await import(path.join(PKG, "lib", "core", "verify.mjs"));
{
  const { patchAppliesHere } = verifyMod;
  const shellPatch = { id: 45, officialShellOnly: true };
  const plain = { id: 1 };
  const surfaced = { id: 2, surfaces: ["desktop"] };

  ok(patchAppliesHere(shellPatch, "desktop", "next") === false, "officialShellOnly + next → 不适用");
  ok(patchAppliesHere(shellPatch, "desktop", "") === true, "officialShellOnly + 默认家族 → 仍适用");
  ok(patchAppliesHere(shellPatch, "desktop") === true, "officialShellOnly + 两参调用（向后兼容）→ 仍适用");
  ok(patchAppliesHere(plain, "desktop", "next") === true, "普通补丁 + next → 不能被连带排除");
  ok(patchAppliesHere(surfaced, "desktop", "next") === true, "带 surfaces 的普通补丁 + next → 仍按 surfaces 判");
  ok(patchAppliesHere({ id: 3, officialShellOnly: false }, "desktop", "next") === true,
    "officialShellOnly:false 显式关闭 → 不排除");
}

/* ── [4] hostFamilyOf 导出 + cli_version ──────────────────────────────── */
section("[4] hostFamilyOf 导出 + cli_version");

const communityMod = await import(path.join(PKG, "lib", "community.js"));
{
  ok(typeof communityMod.hostFamilyOf === "function", "hostFamilyOf 已导出（(3) 的前提）");

  // 组件式安装：没有 CLI manifest。cli_version 必须回落 "unknown" 且不抛。
  let compat;
  try {
    compat = communityMod.compatibility(TMP);
    ok(true, "compatibility() 在空目录下不抛错");
  } catch (error) {
    ok(false, "compatibility() 在空目录下不抛错", error.message);
  }
  if (compat) {
    ok("cli_version" in compat, "返回体含 cli_version 键");
    ok(compat.cli_version === "unknown", "无 CLI manifest → cli_version='unknown'", compat.cli_version);
    ok(typeof compat.host_version === "string", "host_version 仍正常返回", compat.host_version);
  }

  // 造一个真的 CLI manifest，确认能读出来。
  const fakeBase = path.join(TMP, "base-with-cli");
  fs.mkdirSync(path.join(fakeBase, "dsh"), { recursive: true });
  fs.writeFileSync(
    path.join(fakeBase, "dsh", "package.json"),
    JSON.stringify({ name: "@deepseek-ai/dsh", version: "9.9.9-probe" }),
  );
  const c2 = communityMod.compatibility(fakeBase);
  ok(c2.cli_version === "9.9.9-probe", "从 <aiBase>/dsh/package.json 读到 CLI 版本", c2.cli_version);

  // name 不是 @deepseek-ai/dsh 的不能算 CLI。
  fs.writeFileSync(
    path.join(fakeBase, "dsh", "package.json"),
    JSON.stringify({ name: "some-other-pkg", version: "1.2.3" }),
  );
  const c3 = communityMod.compatibility(fakeBase);
  ok(c3.cli_version === "unknown", "包名不符 → 不认作 CLI", c3.cli_version);
}

/* ── [5] 四条 desktop-shell 补丁的 officialShellOnly ──────────────────── */
section("[5] #45/#46/#83 的 officialShellOnly 标记（#84 已被上游 1.7.28 并入 #83）");

{
  const patchMod = await import(path.join(PKG, "lib", "patches", "new-tools.mjs"));
  const all = patchMod.NEW_TOOL_PATCHES ?? [];
  ok(all.length > 0, "NEW_TOOL_PATCHES 非空", all.length);

  const wanted = [45, 46, 83];
  for (const id of wanted) {
    const p = all.find((x) => x.id === id);
    if (!p) { ok(false, `#${id} 存在`, id); continue }
    ok(p.officialShellOnly === true, `#${id} ${p.name} 带 officialShellOnly`, p.officialShellOnly);
  }

  // 反向：不能所有 desktop-shell 补丁都被标上，那等于把整层关掉。
  const shell = all.filter((p) => p.file === "desktop-shell");
  const marked = shell.filter((p) => p.officialShellOnly === true);
  ok(marked.length === 3, "desktop-shell 层里恰好 3 条被标记（不是整层关闭）", {
    shell: shell.length, marked: marked.length,
  });

  // 其他层的补丁一条都不能被误标。
  const others = all.filter((p) => p.file !== "desktop-shell" && p.officialShellOnly === true);
  ok(others.length === 0, "非 desktop-shell 层无误标", others.map((p) => p.id));
}

/* ── [6] pnpmMigrationTarget ──────────────────────────────────────────── */
section("[6] pnpm 依赖别名的迁移校验");

{
  // 从产物里把 migrationTarget 抠出来单独跑：它依赖 within / assertWithinRoots（path-boundary）
  // 与 readRegular（同文件）。抠真身而不是重写等价逻辑 —— 重写就只能证明「我写的和我想的一样」。
  const src = fs.readFileSync(path.join(PKG, "lib", "retired-permissions.mjs"), "utf8");
  const lines = src.split("\n");
  const grab = (prefix) => {
    const i = lines.findIndex((l) => l.startsWith(prefix));
    if (i < 0) throw new Error("找不到函数：" + prefix);
    let depth = 0, started = false;
    const out = [];
    for (let j = i; j < lines.length; j += 1) {
      const l = lines[j];
      for (const ch of l) { if (ch === "{") { depth += 1; started = true; } else if (ch === "}") depth -= 1; }
      out.push(l);
      if (started && depth === 0) break;
    }
    return out.join("\n");
  };

  const modSrc = [
    'import fs from "node:fs";',
    'import path from "node:path";',
    `import { assertWithinRoots, resolveWithinRoots, within } from ${JSON.stringify(path.join(PKG, "lib", "path-boundary.js"))};`,
    grab("function readRegular"),
    grab("function pinnedMigrationFile"),
    grab("function matchesPackageSlot"),
    grab("function pnpmLayout"),
    grab("function owningCli"),
    grab("function slotPackage"),
    grab("export function pnpmMigrationPackage"),
    grab("function migrationPackage"),
    grab("function migrationTarget"),
    "export { migrationTarget };",
  ].join("\n");
  const mtFile = path.join(TMP, "mt.mjs");
  fs.writeFileSync(mtFile, modSrc);

  let migrationTarget = null;
  try {
    ({ migrationTarget } = await import(mtFile));
    ok(typeof migrationTarget === "function", "migrationTarget 可从产物里独立求值");
  } catch (error) {
    ok(false, "migrationTarget 可从产物里独立求值", error.message);
  }

  if (migrationTarget) {
    // 造一棵真的 pnpm 虚拟 store：
    //   .pnpm/@deepseek-ai+dsh@X/node_modules/@deepseek-ai/dsh           ← CLI 正身
    //   .pnpm/@deepseek-ai+dsh@X/node_modules/@deepseek-ai/<dep>         ← 别名软链 → 依赖正身
    //   .pnpm/@deepseek-ai+<dep>@Y/node_modules/@deepseek-ai/<dep>       ← 依赖正身
    const store = path.join(TMP, "store", ".pnpm");
    const depName = "dsh-sandbox-local";
    const cliSlot = path.join(store, "@deepseek-ai+dsh@0.2.2-rc.5");
    const depSlot = path.join(store, `@deepseek-ai+${depName}@0.2.2`);
    const scopeDir = path.join(cliSlot, "node_modules", "@deepseek-ai");
    const depDir = path.join(depSlot, "node_modules", "@deepseek-ai", depName);

    fs.mkdirSync(path.join(scopeDir, "dsh"), { recursive: true });
    fs.mkdirSync(path.join(depDir, "lib"), { recursive: true });
    fs.writeFileSync(path.join(scopeDir, "dsh", "package.json"),
      JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.2-rc.5" }));
    fs.writeFileSync(path.join(depDir, "package.json"), JSON.stringify({ name: `@deepseek-ai/${depName}` }));
    fs.writeFileSync(path.join(depDir, "lib", "index.js"), "const legacy = 1;\n");
    fs.symlinkSync(depDir, path.join(scopeDir, depName));

    const realScope = fs.realpathSync(scopeDir);
    const probe = path.join(realScope, depName, "lib", "index.js");

    let resolved = null;
    try {
      resolved = migrationTarget(probe, [realScope, undefined], new Map());
      ok(true, "正规别名：解析成功");
    } catch (error) {
      ok(false, "正规别名：解析成功", error.message);
    }
    const want = fs.realpathSync(path.join(depDir, "lib", "index.js"));
    ok(resolved === want, "解析到「依赖正身」而不是别名本身", { got: resolved, want });

    // 反例 1：依赖正身的 manifest 名不对 —— 必须拒绝，否则会把文件写到别的包上。
    fs.writeFileSync(path.join(depDir, "package.json"), JSON.stringify({ name: "totally-unrelated" }));
    let rejected = false;
    try { migrationTarget(probe, [realScope, undefined], new Map()); } catch { rejected = true }
    ok(rejected, "manifest 身份不符 → 拒绝");
    fs.writeFileSync(path.join(depDir, "package.json"), JSON.stringify({ name: `@deepseek-ai/${depName}` }));

    // 反例 2：作用域不在 .pnpm 虚拟 store 里（比如普通 node_modules）—— 不能让别名规则放行。
    const flat = path.join(TMP, "flat", "node_modules", "@deepseek-ai");
    const flatDep = path.join(TMP, "flat", "elsewhere", depName);
    fs.mkdirSync(path.join(flat, "dsh"), { recursive: true });
    fs.mkdirSync(path.join(flatDep, "lib"), { recursive: true });
    fs.writeFileSync(path.join(flat, "dsh", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh" }));
    fs.writeFileSync(path.join(flatDep, "package.json"), JSON.stringify({ name: `@deepseek-ai/${depName}` }));
    fs.writeFileSync(path.join(flatDep, "lib", "index.js"), "const x = 1;\n");
    fs.symlinkSync(flatDep, path.join(flat, depName));
    let flatRejected = false;
    try { migrationTarget(path.join(flat, depName, "lib", "index.js"), [fs.realpathSync(flat), undefined], new Map()); }
    catch { flatRejected = true }
    ok(flatRejected, "非 .pnpm 虚拟 store 的别名 → 不走别名规则（回落原约束）");
  }
}

/* ── 汇总 ─────────────────────────────────────────────────────────────── */
console.log(`\nR23 移植回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
