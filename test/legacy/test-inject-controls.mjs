#!/usr/bin/env node
// 注入设置的实际写回路：UI → POST → configEditor → merge → GET 形状。
// 全程使用内存配置与假 loader，不碰真实 profile。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package") : ROOT;
const mod = await import(path.join(PKG, "lib", "inject-config.js"));
const { mergeInjectConfig, describeInjectConfig, findPluginEntry, writeInjectConfig } = mod;
let pass = 0;
let fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass += 1; console.log(`  ✓ ${name}`); }
  catch (error) { fail += 1; console.error(`  ✗ ${name}：${error.message}`); }
};

console.log("[1] 总开关 enabled 的合并与回读");
await check("false 真正写入，不再被 merge 丢弃", () => {
  assert.equal(mergeInjectConfig({ enabled: true }, { enabled: false }).enabled, false);
});
await check("true 能重新打开，且其它字段原样保留", () => {
  const got = mergeInjectConfig({ enabled: false, excludePresets: ["roleplay"] }, { enabled: true });
  assert.equal(got.enabled, true);
  assert.deepEqual(got.excludePresets, ["roleplay"]);
});
await check("没传 enabled 时保留旧值；非布尔值不污染配置", () => {
  assert.equal(mergeInjectConfig({ enabled: false }, {}).enabled, false);
  assert.equal(mergeInjectConfig({ enabled: false }, { enabled: "false" }).enabled, false);
});
await check("关闭总开关后 GET 的 enabled 与 layersActive 都是 false", () => {
  const got = describeInjectConfig({ enabled: false, layers: { main: true, boost: true, protocol: false } });
  assert.equal(got.enabled, false);
  assert.deepEqual(got.layersActive, { main: false, boost: false, protocol: false });
});
await check("分层关闭与总开关同时生效", () => {
  const got = describeInjectConfig(mergeInjectConfig({}, { layers: { main: false } }));
  assert.deepEqual(got.layersActive, { main: false, boost: true, protocol: true });
});

console.log("[2] Plus 自己的 loader entry 能被 configEditor 定位");
await check("现代 owner + options.name=dsh-purge-plus 不再查无此插件", () => {
  const entry = { options: { name: "dsh-purge-plus" }, disabled: false };
  const ctx = { loader: { entries: () => [entry] }, fiber: { entry } };
  assert.equal(findPluginEntry(ctx), entry);
});
await check("旧宿主没有 owner 时，唯一 Plus entry 也可定位", () => {
  const entry = { options: { name: "dsh-purge-plus" }, disabled: false };
  assert.equal(findPluginEntry({ loader: { entries: () => [entry] } }), entry);
});

console.log("[3] configEditor 写回路（内存夹具）");
await check("writeInjectConfig 保存 false，再保存分层 false，读回二者", async () => {
  let current = { enabled: true };
  const entry = { options: { name: "dsh-purge-plus" }, disabled: false };
  const ctx = {
    fiber: { entry },
    loader: { entries: () => [entry] },
    configEditor: {
      entries: () => [entry],
      edit: async (_entry, edit) => { current = edit(current); },
    },
  };
  const off = await writeInjectConfig(ctx, { enabled: false });
  assert.equal(off.ok, true);
  assert.equal(current.enabled, false);
  assert.equal(off.config.enabled, false);
  const layered = await writeInjectConfig(ctx, { layers: { boost: false } });
  assert.equal(current.layers.boost, false);
  assert.deepEqual(layered.config.layersActive, { main: false, boost: false, protocol: false });
});
// 上面异步 check 已经执行完才允许脚本结束；check 的同步形态由这里汇总。
console.log("[4] 停用态救援路由：关掉总开关还能改回来");
{
  /* lib/index.js 依赖宿主侧的 yaml 包，在仓库/产物里不能直接 import。
     所以这里做**顺序断言**：救援路由必须定义，且注册调用必须出现在
     enabled 停用分支的 return 之前 —— 位置错了，这条断言就红。 */
 const src = fs.readFileSync(path.join(PKG, "lib", "index.js"), "utf8");
 assert.ok(src.includes("export function installWebServer"), "完整 Web 路由安装函数必须存在");
  assert.ok(/const enabled = Boolean\(cfg\.enabled\);[\s\S]*?if \(!enabled\) \{/.test(src), "enabled 必须来自真实配置总开关，且闸门在其后");
  const gateAt = src.indexOf("if (!enabled) {");
 assert.ok(gateAt > 0, "闸门必须存在");
  /* 调用要落在「停用分支」里、且在 return 之前：写在闸门之后等于永远不执行，
     写在 return 之后等于死代码 —— 两种都等于关掉开关就再也打不开。 */
  const gateBody = src.slice(gateAt, src.indexOf("\n  }", gateAt) + 1);
  const callAt = gateBody.indexOf("installWebServer(ctx, cfg");
  const returnAt = gateBody.indexOf("return;");
  assert.ok(callAt > 0, "停用分支里必须调用救援路由");
  assert.ok(returnAt > 0 && callAt < returnAt, "救援路由必须在 return 之前注册");
  const defAt = src.indexOf("export function installWebServer");
  assert.ok(defAt > 0, "救援路由函数必须定义在文件里");
  const body = src.slice(defAt);
  assert.ok(body.includes('path: "/dsh-purge/inject-config"'), "救援路由要能读写注入配置");
  assert.ok(body.includes('path: "/dsh-purge/status"'), "救援路由要给状态");
  pass += 1;
  console.log("  ✓ 停用态仍注册读写入口，且位置在 return 之前");
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
