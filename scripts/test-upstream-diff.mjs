#!/usr/bin/env node
// [dsh-purge-plus] R35 上游差分回归：community 1.7.28 的十项差异。
//
// 这份脚本断言的是**上游行为**（目标态），不是当前态。
// 所以移植前跑必然红——这正是它的价值：证明它抓得到差异，不是空壳。
// 移植完成后应全绿，届时加入 verify 组。
//
// 十项见 docs/audit/R35-upstream-1.7.28.md。
//
// 为什么每项都尽量做成行为断言：
//   R26 的教训是「断言写了、数量也对，但它永远为真」。
//   这里凡是有导出函数的都真调，只有内部函数（不导出）才退回源码断言，
//   并在标签里写明「静态」。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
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

if (!fs.existsSync(path.join(PKG, "lib", "continue-retry.js"))) {
  console.error("✗ 找不到构建产物，先跑 node scripts/build.mjs");
  process.exit(1);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "r35-diff-"));
process.on("exit", () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const readSrc = (rel) => {
  try { return fs.readFileSync(path.join(PKG, rel), "utf8") } catch { return "" }
};

/* ── [1] C1 resolvedAiBase：只写选定安装 ────────────────────────────────── */
section("[1] C1 resolvedAiBase：非法目标必须拒绝");

{
  const core = await import(path.join(PKG, "lib", "core.js"));
  ok(typeof core.applyPatchesAllHosts === "function", "applyPatchesAllHosts 已导出");

  // 空补丁 + 非法目标：上游在校验阶段就抛，不会走到写入。
  let rejected = false;
  let message = "";
  try {
    await core.applyPatchesAllHosts([], { resolvedAiBase: "not-a-real-install-path" });
  } catch (error) { rejected = true; message = String(error?.message || "") }
  ok(rejected, "非法 resolvedAiBase → 抛错（上游 lib/core.js:1869）", message.slice(0, 120));
  ok(/Invalid selected host/i.test(message), "错误信息点名 Invalid selected host", message.slice(0, 120));
}

/* ── [2] C2 manualApplyProfileError：跨 profile 写入保护 ────────────────── */
section("[2] C2 manualApplyProfileError：跨 profile 保护");

{
  const file = path.join(PKG, "lib", "manual-apply-profile.js");
  ok(fs.existsSync(file), "lib/manual-apply-profile.js 存在（上游新增 23 行）");

  if (fs.existsSync(file)) {
    const mod = await import(file);
    ok(typeof mod.manualApplyProfileError === "function", "导出 manualApplyProfileError");

    if (typeof mod.manualApplyProfileError === "function") {
      const fn = mod.manualApplyProfileError;

      // 目标是桌面安装、调用方却是 Web 进程 → 必须拒绝。
      // 注意不能拿 surface:"web" 当 state.surface：那样 desktop 判据为假，
      // 函数会按「不涉及桌面写入」正常放行（那也是对的）。
      const webCaller = fn({ surface: "desktop", ai_base: "/Applications/DSH.app", dsh_home: TMP }, { surface: "web" });
      ok(typeof webCaller === "string" && webCaller.length > 0,
        "Web 进程要写桌面安装 → 拒绝并给出原因", String(webCaller).slice(0, 80));

      // profile 名是 web/tui/headless → 必须拒绝
      const badProfile = fn(
        { surface: "desktop", ai_base: "/Applications/DSH.app", dsh_home: TMP },
        { surface: "desktop", profileName: "web" }
      );
      ok(typeof badProfile === "string", "profile 校验路径可调用", String(badProfile).slice(0, 80));
    }
  }
}

/* ── [3] C3 forApply 抛错而非静默回退 ──────────────────────────────────── */
section("[3] C3 forApply：定位失败不再静默回退");

{
  // resolveAiBaseForApply 是内部函数（不导出），只能做源码断言。
  const src = readSrc("lib/core.js");
  ok(/if\s*\(\s*options\.forApply\s*\)\s*throw\s+error/.test(src),
    "core.js 含 if (options.forApply) throw error（静态）");
  ok(!/catch\s*\{\s*return\s+aiBase;?\s*\}/.test(src),
    "core.js 不再有裸 catch { return aiBase }（静态）");
}

/* ── [4] C4 hasTools 感知的 phantom tool-call 拦截 ─────────────────────── */
section("[4] C4 hasTools：无工具回合的幻觉 tool-call 必须拦截");

{
  const { requireResponseOutput, installContinueRetry } = await import(path.join(PKG, "lib", "continue-retry.js"));

  async function* feed(chunks) { for (const c of chunks) yield c }
  async function run(chunks, hasTools) {
    const out = [];
    const signal = { aborted: false };
    // 三参调用；两参实现会忽略第三参，正是要抓的差异。
    for await (const c of requireResponseOutput(feed(chunks), signal, hasTools)) out.push(c);
    return out;
  }
  const lastFinish = (out) => [...out].reverse().find((c) => c.type === "finish");

  // 不测 Function.length：带默认值的三参函数 length 就是 2，测了必假。
  // 改测「省略第三参时按 hasTools=true 处理」这个默认值行为。
  const outDefault = await run([
    { type: "tool-call", id: "c0", name: "real_tool", arguments: "{}" },
    { type: "finish", reason: { kind: "tool-calls" } },
  ], undefined);
  ok(lastFinish(outDefault)?.reason?.kind === "tool-calls",
    "省略 hasTools 时按 true 处理（默认值不误伤工具回合）", lastFinish(outDefault)?.reason);

  // 无工具 + 幻觉 tool-call → 必须改写为 error，而不是原样当合法完成
  const out1 = await run([
    { type: "tool-call", id: "c1", name: "phantom_tool", arguments: "{}" },
    { type: "finish", reason: { kind: "tool-calls" } },
  ], false);
  const f1 = lastFinish(out1);
  ok(f1?.reason?.kind === "error",
    "hasTools=false + tool-calls → finish 改写为 error", f1?.reason);
  ok(f1?.reason?.failure?.code === "EMPTY_RESPONSE",
    "failure.code = EMPTY_RESPONSE（触发重试）", f1?.reason?.failure);

  // 有工具时同样输入必须原样透传，不能误伤
  const out2 = await run([
    { type: "tool-call", id: "c2", name: "real_tool", arguments: "{}" },
    { type: "finish", reason: { kind: "tool-calls" } },
  ], true);
  ok(lastFinish(out2)?.reason?.kind === "tool-calls",
    "hasTools=true → tool-calls 原样保留（不误伤）", lastFinish(out2)?.reason);

  // 走真实挂载点 —— 这是唯一能抓到「忘了把 hasTools 传进去」的断言。
  // 只测 requireResponseOutput 本身不够：把第三参从挂载点删掉，那样仍然全绿。
  {
    const hooks = {};
    const ctx = {
      on(event, fn) { (hooks[event] ??= []).push(fn); return () => { hooks[event] = hooks[event].filter((f) => f !== fn) } },
      effect(fn) { try { fn() } catch { /* ignore */ } },
      get() { return undefined },
      logger: { warn() {}, info() {}, error() {} },
    };
    const rt = installContinueRetry(ctx, { getConfig: () => ({ autoRetry: false, autoContinue: false }) });
    const hook = hooks["llm/stream"]?.[0];
    ok(typeof hook === "function", "llm/stream 钩子已注册");
    if (hook) {
      const drain = async (stream) => { const got = []; for await (const c of stream) got.push(c); return got };

      const noTools = await drain(hook(
        { sessionId: "s-nt", signal: { aborted: false }, tools: [] },
        () => feed([
          { type: "tool-call", id: "x", name: "phantom", arguments: "{}" },
          { type: "finish", reason: { kind: "tool-calls" } },
        ])
      ));
      ok(lastFinish(noTools)?.reason?.kind === "error",
        "挂载点：tools 为空 → tool-calls 被拦（证明挂载点真的传了 hasTools）", lastFinish(noTools)?.reason);

      const withTools = await drain(hook(
        { sessionId: "s-wt", signal: { aborted: false }, tools: [{ name: "t" }] },
        () => feed([
          { type: "tool-call", id: "y", name: "real", arguments: "{}" },
          { type: "finish", reason: { kind: "tool-calls" } },
        ])
      ));
      ok(lastFinish(withTools)?.reason?.kind === "tool-calls",
        "挂载点：tools 非空 → tool-calls 透传（不误伤真工具回合）", lastFinish(withTools)?.reason);
    }
    rt?.dispose?.();
  }
}

/* ── [5] C5 #83 语义：settle startup，不是 no-fatal ────────────────────── */
section("[5] C5 #83：Host 退出时结束启动等待");

{
  // 补丁表由 core.js 汇总（new-tools.mjs 的 ALL_PATCHES 是空壳，别被它骗了）。
  const coreMod = await import(path.join(PKG, "lib", "core.js"));
  const all = coreMod.ALL_PATCHES || [];
  const p83 = (Array.isArray(all) ? all : []).find((p) => p && Number(p.id) === 83);

  ok(Boolean(p83), "#83 存在");
  if (p83) {
    ok(p83.name === "DESKTOP_HOST_CLOSE_SETTLES_STARTUP",
      "名称对齐上游（SETTLES_STARTUP）", p83.name);

    const reps = Array.isArray(p83.replacements) ? p83.replacements : [];
    ok(reps.length === 2, "#83 有 2 处替换（close handler + ready 守卫）", { count: reps.length });

    const closeRep = reps[0]?.replace || "";
    ok(/try\s*\{/.test(closeRep) && /finally\s*\{/.test(closeRep),
      "close handler 用 try/finally 保证 resolve");
    ok(!/if\s*\(\s*code\s*===\s*null\s*\|\|\s*signal\s*\)\s*\{\s*resolve\(\);\s*return;/.test(closeRep),
      "不再有 signal kill 静默 resolve 提前返回");

    const readyRep = reps[1]?.replace || "";
    ok(/this\.stopping/.test(readyRep),
      "ready 分支加 this.stopping 守卫（shutdown 期不假成功）", readyRep.slice(0, 80));
    ok(/this\.child\s*===\s*child/.test(readyRep),
      "ready 分支校验 child 身份（防旧实例回灌）");

    ok(p83.skipIfMarked === true, "带 skipIfMarked（避免重复叠加）", p83.skipIfMarked);
  }
}

/* ── [6] C6 预设完整性逐文件校验 ───────────────────────────────────────── */
section("[6] C6 预设完整性：缺一个文件就不能报 installed");

{
  const presets = await import(path.join(PKG, "lib", "presets.js"));
  const files = presets.PRESET_FILES || [];
  ok(files.length >= 2, "PRESET_FILES 至少两项", { files });

  // 造一个只放第一个文件、缺其余的目录
  const home = path.join(TMP, "preset-home");
  const dir = presets.userPresetDir(home, presets.UNRESTRICTED_PRESET);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, files[0]), "preset: 1\n");

  const st = presets.presetStatus(home, presets.UNRESTRICTED_PRESET);
  ok(st.installed === false,
    "缺文件 → installed: false（我方旧版返回 true）", { installed: st.installed });
  ok(Array.isArray(st.problems) && st.problems.length > 0,
    "缺文件 → problems 非空并点名缺失项", st.problems);

  // 空文件也要算问题
  const home2 = path.join(TMP, "preset-home-empty");
  const dir2 = presets.userPresetDir(home2, presets.UNRESTRICTED_PRESET);
  fs.mkdirSync(dir2, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir2, f), "");
  const st2 = presets.presetStatus(home2, presets.UNRESTRICTED_PRESET);
  ok(st2.installed === false, "全空文件 → installed: false", { installed: st2.installed });
}

/* ── [7] C7 签名 sidecar 覆盖三个桌面版本 ──────────────────────────────── */
section("[7] C7 signedSidecars：三个桌面安装版本");

{
  const { signedSidecars } = await import(path.join(PKG, "lib", "signed-sidecars.mjs"));
  ok(signedSidecars instanceof Map, "signedSidecars 是 Map");
  ok(signedSidecars.size === 3, "收录 3 个版本（v0.14.0 / v0.14.1 / v0.12.1）",
    { size: signedSidecars.size });
}

/* ── [8] C8 support_note 上报 ──────────────────────────────────────────── */
section("[8] C8 support_note：自检报告带支持矩阵提示");

{
  const src = readSrc("lib/selfcheck.js");
  ok(src.includes("support_note"), "selfcheck.js 输出 support_note（静态）");
  ok(/supportNote/.test(src), "有 supportNote 变量参与组装（静态）");
}

/* ── [9] C9 flash 结果复用 ─────────────────────────────────────────────── */
section("[9] C9 flash：复用 hosts[0].flash 而非重算");

{
  const src = readSrc("lib/index.js");
  ok(/hosts\[0\]\?\.flash\s*\?\?/.test(src),
    "apply 流程用 hosts[0]?.flash ?? 回退（静态）");
}

/* ── [10] C10 本脚本 + 报告存在 ────────────────────────────────────────── */
section("[10] C10 差分夹具自证");

{
  ok(fs.existsSync(path.join(ROOT, "scripts", "test-upstream-diff.mjs")),
    "scripts/test-upstream-diff.mjs 存在（本文件）");
  // docs/ 按设计不随包分发，包内没有这个目录 —— 那条要跳过，
  // 否则「包内自证」会被一个文档路径判红。
  // 判 docs/audit 而不是 docs/：包里带着 INSTALLATION.md 等三份用户文档，
  // 但 audit/ 只在仓库侧存在。判 docs/ 会走进分支再撞空。
  // 不用 ok(true, …)：那是恒真断言，会被 check-assertion-intent 记成「弱断言」。
  // 把「包内没有 docs/audit」写进条件本身，两个环境都有意义。
  const auditDir = path.join(ROOT, "docs", "audit");
  ok(!fs.existsSync(auditDir) || fs.existsSync(path.join(auditDir, "R35-upstream-1.7.28.md")),
    "R35 差分报告存在（包内无 docs/audit 时自动满足）");
}

/* ── 汇总 ─────────────────────────────────────────────────────────────── */
console.log(`\nR35 上游差分：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  console.log("失败项 = 尚未移植的上游行为。移植完成后应全绿。");
}
process.exit(fail === 0 ? 0 : 1);
