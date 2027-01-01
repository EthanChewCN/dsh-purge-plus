#!/usr/bin/env node
// Community 1.9.10 行为回归：失效预设链接不再挡住后续候选；拒答重试异常中断前保留已缓冲片段。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "dist", "build", "package")
  : path.join(HERE, "..");
let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("✓", label); return; }
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 900));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const delta = (text) => ({ type: "text-delta", index: 0, text });
const reasoning = (text) => ({ type: "reasoning-delta", index: 0, text });
const finish = () => ({ type: "finish" });
const user = (text) => ({ role: "user", content: text });
async function collect(iter) { const out = []; for await (const chunk of iter) out.push(chunk); return out; }

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "overlay", "repo.json"), "utf8")).version;
const refusal = await import(path.join(PKG, "lib/refusal-retry.js"));
const presetCompat = await import(path.join(PKG, "lib/preset-compat.js"));

function makeAnchor(root, dependencies = { "@deepseek-ai/dsh-agent-preset-registry": "0.0.0" }) {
  const anchor = path.join(root, "profile");
  const base = path.join(anchor, "node_modules", "@deepseek-ai", "dsh-base");
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(anchor, "package.json"), "{}\n");
  fs.writeFileSync(path.join(base, "package.json"), JSON.stringify({
    name: "@deepseek-ai/dsh-base",
    version: "0.0.0-fixture",
    main: "index.js",
    exports: { ".": "./index.js", "./package.json": "./package.json" },
    dependencies,
  }));
  fs.writeFileSync(path.join(base, "index.js"), "module.exports = {};\n");
  return anchor;
}

function makeProfile(root) {
  const dir = path.join(root, "profiles", "desktop");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), "{}\n");
  return dir;
}

function linkWorkflow(dir, target) {
  const scope = path.join(dir, "node_modules", "@deepseek-ai");
  fs.mkdirSync(scope, { recursive: true });
  fs.symlinkSync(target, path.join(scope, "dsh-tool-workflow"), "dir");
}

function makeValidWorkflow(root) {
  const target = path.join(root, "targets", "workflow");
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "package.json"), JSON.stringify({
    name: "@deepseek-ai/dsh-tool-workflow",
    version: "0.0.0-fixture",
    main: "index.js",
  }));
  fs.writeFileSync(path.join(target, "index.js"), "module.exports = {};\n");
  return target;
}

const workflowDefinition = () => ({
  id: "fixture-preset",
  plugins: [{ id: "tool-workflow", name: "@deepseek-ai/dsh-tool-workflow" }],
});

section("[1] 基座与 1.9.10 新增保护面");
{
  eq(pkg.plus?.base?.version, "1.9.14", "plus.base 指向 Community 1.9.14");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  const expected = "9a79d1a44a74532c0398d7fb3fc0a9779b5629149493df7ef62a955a8666d3e2";
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG, "lib/official-installer.json"), "utf8"));
  eq(manifest.sha256, expected, "官方安装器清单摘要跟随 1.9.14");
  ok(typeof presetCompat.adaptWorkflowRows === "function", "preset-compat 导出 adaptWorkflowRows");
  ok(typeof refusal.streamWithRefusalRetry === "function", "refusal-retry 导出 streamWithRefusalRetry");
}

section("[2] 失效预设组件链接：跳过并提示，不误伤有效/损坏安装");
{
{
  const root = tmp("community197-dangling-");
  try {
    const anchor = makeAnchor(root);
    const profile = makeProfile(root);
    linkWorkflow(profile, path.join(root, "missing-target"));
    const definition = workflowDefinition();
    const warnings = [];
    const result = presetCompat.adaptWorkflowRows(definition, { installAnchor: path.join(anchor, "package.json"), dir: profile }, (message) => warnings.push(message));
    eq(result.plugins[0].disabled, true, "仅存在失效链接时跳过该可选组件");
    eq(definition.plugins[0].disabled, undefined, "原定义不被就地修改");
    ok(warnings.some((message) => message.includes("链接目标不存在")), "警告明确标出链接目标不存在", warnings);
    ok(warnings.some((message) => message.includes("@deepseek-ai/dsh-tool-workflow")), "警告保留组件名");
  } finally { rm(root); }
}
{
  const root = tmp("community197-valid-later-");
  try {
    const anchor = makeAnchor(root);
    const profile = makeProfile(root);
    linkWorkflow(anchor, path.join(root, "missing-target"));
    linkWorkflow(profile, makeValidWorkflow(root));
    const definition = workflowDefinition();
    const warnings = [];
    const result = presetCompat.adaptWorkflowRows(definition, { installAnchor: path.join(anchor, "package.json"), dir: profile }, (message) => warnings.push(message));
    ok(result === definition, "前一个候选的失效链接不遮挡后续候选的有效组件");
    eq(warnings.length, 0, "后续候选有效时不产生跳过警告");
  } finally { rm(root); }
}
{
  const root = tmp("community197-valid-");
  try {
    const anchor = makeAnchor(root);
    const profile = makeProfile(root);
    linkWorkflow(profile, makeValidWorkflow(root));
    const definition = workflowDefinition();
    const warnings = [];
    const result = presetCompat.adaptWorkflowRows(definition, { installAnchor: path.join(anchor, "package.json"), dir: profile }, (message) => warnings.push(message));
    ok(result === definition, "有效目录链接保留组件");
    eq(warnings.length, 0, "有效链接不产生警告");
  } finally { rm(root); }
}
{
  const root = tmp("community197-broken-dir-");
  try {
    const anchor = makeAnchor(root);
    const profile = makeProfile(root);
    fs.mkdirSync(path.join(profile, "node_modules", "@deepseek-ai", "dsh-tool-workflow"), { recursive: true });
    const definition = workflowDefinition();
    const warnings = [];
    const result = presetCompat.adaptWorkflowRows(definition, { installAnchor: path.join(anchor, "package.json"), dir: profile }, (message) => warnings.push(message));
    ok(result === definition, "损坏的真实安装目录保持原样交给加载器诊断");
    eq(warnings.length, 0, "损坏的真实目录不被误判为失效链接");
  } finally { rm(root); }
}
{
  const root = tmp("community197-declared-");
  try {
    const anchor = makeAnchor(root, {
      "@deepseek-ai/dsh-agent-preset-registry": "0.0.0",
      "@deepseek-ai/dsh-tool-workflow": "0.0.0",
    });
    const profile = makeProfile(root);
    linkWorkflow(profile, path.join(root, "missing-target"));
    const definition = workflowDefinition();
    const warnings = [];
    const result = presetCompat.adaptWorkflowRows(definition, { installAnchor: path.join(anchor, "package.json"), dir: profile }, (message) => warnings.push(message));
    ok(result === definition, "旧宿主已声明的依赖不进入链接探测");
    eq(warnings.length, 0, "旧宿主声明依赖时不产生跳过警告");
  } finally { rm(root); }
}
}

section("[3] 原始流异常终止：先按序补发已缓冲片段，再抛原错误");
{
  const home = tmp("community197-terminal-");
  try {
    const failure = Object.assign(new Error("socket reset"), { code: "ECONNRESET" });
    const first = reasoning("先想一步");
    const second = delta("已经生成一半");
    let calls = 0;
    const factory = async function* () {
      calls += 1;
      yield first;
      yield second;
      throw failure;
    };
    const seen = [];
    let thrown = null;
    try {
      for await (const chunk of refusal.streamWithRefusalRetry(factory, { messages: [user("请继续")] }, {
        auditHome: home,
        retryStream: () => { throw Error("terminal failure must not retry"); },
      })) seen.push(chunk);
    } catch (error) { thrown = error; }
    eq(thrown, failure, "抛出原来的错误对象");
    eq(calls, 1, "终端异常不发起重试");
    eq(seen.length, 2, "缓冲中的两段全部交给调用方");
    eq(seen[0], first, "先补发 reasoning-delta");
    eq(seen[1], second, "再补发 text-delta，保持原顺序");
  } finally { rm(home); }
}

section("[4] 主动停止：补发前检查中止信号");
{
  const home = tmp("community197-abort-");
  try {
    const failure = Object.assign(new Error("transport closed"), { code: "ECONNRESET" });
    const signal = { aborted: false };
    const factory = async function* () {
      yield reasoning("不应补发的思考");
      signal.aborted = true;
      throw failure;
    };
    const seen = [];
    let thrown = null;
    try {
      for await (const chunk of refusal.streamWithRefusalRetry(factory, { messages: [user("请继续")], signal }, { auditHome: home })) seen.push(chunk);
    } catch (error) { thrown = error; }
    eq(thrown, failure, "主动停止仍抛出原传输错误");
    eq(seen.length, 0, "中止后不补发任何已缓冲片段");
  } finally { rm(home); }
}

section("[5] 重试轮的部分输出不混入原响应");
{
  const home = tmp("community197-retry-");
  try {
    let calls = 0;
    const providerFailure = Object.assign(new Error("provider refusal"), { code: "CONTENT_REFUSED" });
    const retryFailure = Object.assign(new Error("retry socket reset"), { code: "ECONNRESET" });
    const first = async function* () {
      calls += 1;
      throw providerFailure;
    };
    const retry = async function* () {
      calls += 1;
      yield delta("重试轮尚未确认的半截内容");
      throw retryFailure;
    };
    const seen = [];
    let thrown = null;
    try {
      for await (const chunk of refusal.streamWithRefusalRetry(first, { messages: [user("请继续")] }, {
        auditHome: home,
        retryStream: retry,
      })) seen.push(chunk);
    } catch (error) { thrown = error; }
    eq(thrown, retryFailure, "重试轮传输错误原样外抛");
    eq(calls, 2, "仅发生首次请求与一次重试");
    eq(seen.length, 0, "重试轮已缓冲的部分输出不追加到原响应");
  } finally { rm(home); }
}

section("[6] 并发流各自保真，Plus 的工具历史判定仍生效");
{
  const home = tmp("community197-concurrent-");
  try {
    const makeStream = (tag) => refusal.streamWithRefusalRetry(async function* () {
      yield reasoning(tag + "-r");
      yield delta(tag + "-t");
      throw new Error(tag + "-err");
    }, { messages: [user("并发")] }, { auditHome: home });
    const run = async (iter) => {
      const chunks = [];
      let error = null;
      try { for await (const chunk of iter) chunks.push(chunk); } catch (caught) { error = caught; }
      return { chunks, error };
    };
    const [a, b] = await Promise.all([run(makeStream("A")), run(makeStream("B"))]);
    eq(a.chunks.map((chunk) => chunk.text).join(","), "A-r,A-t", "流 A 保持自己的两段顺序");
    eq(b.chunks.map((chunk) => chunk.text).join(","), "B-r,B-t", "流 B 保持自己的两段顺序");
    eq(a.error?.message, "A-err", "流 A 保留自己的错误");
    eq(b.error?.message, "B-err", "流 B 保留自己的错误");
  } finally { rm(home); }

  const emptySnapshot = { tools: [], updates: [] };
  const request = { messages: [], toolHistory: emptySnapshot, tools: [{ name: "fixture" }], reasoningEffort: "high" };
  const retry = refusal.withTextOnlyRetry(request, "off");
  eq(retry.reasoningEffort, "off", "空 toolHistory 声明快照不阻止 Off 改档");
  ok(!("tools" in retry) && !("toolHistory" in retry), "Off 改档时移除工具声明与历史快照");
  const withTools = { messages: [], toolHistory: [{ role: "tool" }], tools: [{ name: "fixture" }] };
  eq(refusal.withTextOnlyRetry(withTools, "off"), withTools, "真实工具历史存在时保持原请求对象");
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
