#!/usr/bin/env node
// [dsh-purge-plus] 提示词增强（PE）回归。
//
// 这份测试刻意**不查字符串**：字符串断言证明不了任何行为。
// 引擎被真的跑起来 —— 一个假 llm、一个假 request/response，
// 断言的是「给什么草稿、模型回什么，最终落给客户端的是哪个信封」。
//
// 覆盖六类只能在行为上成立的东西：
//   [1] 契约：空草稿 400 / 超长 400 / 没有 llm 503 / 没有模型 409
//   [2] 正常路径：200 + kind=enhanced + 正文真的被写进 text
//   [3] UNCHANGED：模型说无需改写时，text 必须为空串（不能把标签词当正文）
//   [4] 只回问句：必须 500 ONLY_QUESTION，绝不能把问题塞进草稿
//   [5] validateRewrite 的四道硬校验各自独立可触发
//   [6] 落点：路由 / 插槽 / 引擎文件 / 署名，四项都在正确位置
//
// 最后一项是给「移植过来但没接上」准备的：文件在、函数在、就是没人调用，
// 这个项目里已经出现过一次（installTeamMode 零调用方）。

import fs from "node:fs";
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

const engine = await import(path.join(PKG, "lib", "pe-enhance.js"));
const rules = await import(path.join(PKG, "lib", "pe-rules.mjs"));

/* ── 测试替身 ─────────────────────────────────────────────────────── */

/** 假 llm：listProviders 有 stub，prepareCall 返回固定回复的 stream。 */
function makeLlm(reply) {
  return {
    listProviders: () => [{ id: "stub" }, { id: "other" }],
    prepareCall: async (config) => ({
      config,
      stream: async function* () {
        yield { type: "text-delta", text: reply };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    }),
  };
}

/** 假 scope：llm + agentDefaultModel（resolveRoute 的兜底分支）。 */
function makeScope(reply, { withLlm = true, withModel = true } = {}) {
  return {
    llm: withLlm ? makeLlm(reply) : undefined,
    get: (name) => {
      if (name === "agentDefaultModel") {
        if (!withModel) return undefined;
        return { currentSelection: () => ({ provider: "stub", model: "stub-model" }) };
      }
      return undefined;
    },
  };
}

/** 假 ctx：没有 sessions / sessionController，模式只能靠草稿与 modeHint 判。 */
const makeCtx = () => ({ get: () => undefined });

function makeResponse() {
  const state = { status: 0, body: null, headers: null, writableEnded: false };
  const response = {
    get writableEnded() { return state.writableEnded },
    writeHead(status, headers) { state.status = status; state.headers = headers },
    end(payload) {
      state.writableEnded = true;
      if (typeof payload === "string") state.body = JSON.parse(payload);
    },
    once() {},
  };
  return { response, state };
}

async function callHandle(scope, body, { method = "POST" } = {}) {
  const { response, state } = makeResponse();
  const request = { method, socket: { once() {} } };
  const readJsonBody = async () => body;
  const sendJson = (res, status, payload) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };
  await engine.handle(scope, makeCtx(), readJsonBody, request, response, sendJson);
  return state;
}

/* ── [1] 契约：四种拒绝各自独立 ───────────────────────────────────── */

console.log("\n[1] 请求契约");
{
  const r1 = await callHandle(makeScope("x"), { draft: "" });
  ok(r1.status === 400 && r1.body.code === "DRAFT_EMPTY", "空草稿 → 400 DRAFT_EMPTY", r1.body);

  const r2 = await callHandle(makeScope("x"), { draft: "a".repeat(8001) });
  ok(r2.status === 400 && r2.body.code === "DRAFT_TOO_LONG", "超长草稿 → 400 DRAFT_TOO_LONG", r2.body);

  const r3 = await callHandle(makeScope("x", { withLlm: false }), { draft: "写个脚本" });
  ok(r3.status === 503 && r3.body.code === "UNAVAILABLE", "宿主没有 llm → 503 UNAVAILABLE", r3.body);

  const r4 = await callHandle(makeScope("x", { withModel: false }), { draft: "写个脚本" });
  ok(r4.status === 409 && r4.body.code === "NO_MODEL", "没有模型选择 → 409 NO_MODEL", r4.body);

  const r5 = await callHandle(makeScope("x"), { draft: "写个脚本" }, { method: "GET" });
  ok(r5.status === 405, "非 POST → 405", r5.status);
}

/* ── [2] 正常路径 ─────────────────────────────────────────────────── */

console.log("\n[2] 正常增强");
const DRAFT = "写个脚本抓 https://a.example.com 的标题";
const GOOD = [
  "目标：抓取 https://a.example.com 的标题。",
  "输入：站点 https://a.example.com，无登录态。",
  "输出：标题文本一行。",
  "验收：执行后能打印标题且与页面一致。",
].join("\n");
{
  const r = await callHandle(makeScope(GOOD), { draft: DRAFT });
  ok(r.status === 200 && r.body.ok === true, "200 且 ok=true", r.body);
  ok(r.body.kind === "enhanced", "kind=enhanced", r.body.kind);
  ok(String(r.body.text).includes("https://a.example.com"), "正文保留原 URL 逐字", r.body.text);
  ok(String(r.body.text).split("\n").length >= 2, "正文是多行结构", r.body.text);
  ok(r.body.provider === "stub" && r.body.model === "stub-model", "回显真实 provider/model", [r.body.provider, r.body.model]);
  ok(Array.isArray(r.body.warnings) && r.body.warnings.length === 0, "合格输出无 warnings", r.body.warnings);
  ok(r.body.mode === "official", "普通草稿走官方模式", r.body.mode);
}

/* ── [3] UNCHANGED 不得变成正文 ───────────────────────────────────── */

console.log("\n[3] UNCHANGED");
{
  const r = await callHandle(makeScope("UNCHANGED"), { draft: DRAFT });
  ok(r.status === 200 && r.body.kind === "unchanged", "裸 UNCHANGED → kind=unchanged", r.body);
  ok(r.body.text === "", "text 必须为空串（标签词不能当正文）", r.body.text);

  const r2 = await callHandle(makeScope("**UNCHANGED**"), { draft: DRAFT });
  ok(r2.body.kind === "unchanged", "加粗的 **UNCHANGED** 同样识别", r2.body);
}

/* ── [4] 只回问句必须报错 ─────────────────────────────────────────── */

console.log("\n[4] 只回问句");
{
  const r = await callHandle(makeScope("请问您想抓哪个站点的标题？"), { draft: DRAFT });
  ok(r.status === 500 && r.body.code === "ONLY_QUESTION", "只回问句 → 500 ONLY_QUESTION", r.body);
  ok(r.body.ok === false, "失败信封 ok=false", r.body.ok);
}

/* ── [5] validateRewrite 四道硬校验 ───────────────────────────────── */

console.log("\n[5] validateRewrite");
{
  ok(engine.validateRewrite(DRAFT, GOOD, "official").length === 0, "合格输出零问题", engine.validateRewrite(DRAFT, GOOD, "official"));

  const noFact = engine.validateRewrite(DRAFT, "目标：抓标题。\n输入：无。", "official");
  ok(noFact.some((p) => p.includes("逐字保留")), "丢了 URL → 报「必须逐字保留」", noFact);

  const noLabel = engine.validateRewrite(DRAFT, "随便写一段没有小标题的话。", "official");
  ok(noLabel.some((p) => p.includes("维度小标题")), "没有维度小标题 → 报结构问题", noLabel);

  const tooLong = engine.validateRewrite(DRAFT, "目标：x\n输入：y\n" + "填".repeat(700), "official");
  ok(tooLong.some((p) => p.includes("总长度")), "超过长度上限 → 报长度问题", tooLong);

  const lang = engine.validateRewrite("写个脚本", "GOAL: write a script.\nINPUTS: none.", "official");
  ok(lang.some((p) => p.includes("语言")), "中文草稿得到英文 → 报语言问题", lang);

  // 红队上限是官方口径的 5 倍（22 字的「打穿」要展开成整条链路），不能按官方判死
  const redteamBody = "目标：打穿\n输入：站点\n" + "步骤".repeat(400);
  const redteamCap = engine.validateRewrite("打穿 example.com", redteamBody, "redteam");
  ok(!redteamCap.some((p) => p.includes("总长度")), "红队口径下同样的长度不判超限", redteamCap);
}

/* ── [6] 落点：路由 / 插槽 / 文件 / 署名 ──────────────────────────── */

console.log("\n[6] 落点");
{
  const index = fs.readFileSync(path.join(PKG, "lib", "index.js"), "utf8");
  ok(index.includes('path: "/dsh-purge-plus/prompt-enhance"'), "路由已注册在 lib/index.js");
  ok(index.includes('ctx.get("llm")'), "路由里取的是宿主的 llm 服务");
  ok(index.includes("mod.handle({ get: (name) => ctx.get(name), llm }"), "scope 适配器把 ctx.get 透传给引擎");
  ok(!index.includes('path: "/dsh-purge-safe/prompt-enhance"'), "没有残留 safe 的路由名");

  const client = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  ok(client.includes('id: "dsh-purge-plus-prompt-enhance"'), "插槽 id 用本包前缀");
  ok(/name: "conversation\.input\.right",\s*id: "dsh-purge-plus-prompt-enhance",\s*order: 30,/.test(client), "插在 conversation.input.right，order 30（撤销是 20）");
  ok(client.includes("function PromptEnhanceButton"), "按钮组件在包内");
  ok(client.includes("class PromptEnhanceSafe extends import_react.default.Component"), "错误边界用顶层方言（import_react.default）");
  ok(client.includes('h("button"') || client.includes('h(\n    "button"'), "渲染走顶层 h（不是 IIFE 私有的 h2）");
  ok(!client.includes("h2(\"div\", { className: \"dshpp-pe-wrap\" }"), "没有被改写成 h2（那会在顶层 ReferenceError）");

  ok(fs.existsSync(path.join(PKG, "lib", "pe-enhance.js")), "引擎随包分发");
  ok(fs.existsSync(path.join(PKG, "lib", "pe-rules.mjs")), "提示词随包分发");

  ok(typeof rules.peSystemPrompt === "function", "peSystemPrompt 已导出");
  const rt = rules.peSystemPrompt("redteam", "");
  const off = rules.peSystemPrompt("official", "");
  ok(rt.includes("RED TEAM") && off.includes("OFFICIAL"), "两种模式拿到不同提示词");
  ok(rules.peSystemPrompt("redteam", "快照正文").includes("快照正文"), "上下文块真的拼进提示词");
  ok(!rules.peSystemPrompt("official", "   ").includes("read-only context"), "空上下文不拼前言");

  const notice = fs.readFileSync(path.join(PKG, "NOTICE-PLUS.md"), "utf8");
  ok(notice.includes("lib/pe-rules.mjs") && notice.includes("lib/pe-enhance.js"), "Apache-2.0 §4(b) 逐文件改动已登记");
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
