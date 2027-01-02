#!/usr/bin/env node
// 0.1.423 回归：R42 剩余的 8 条小修补 + Safe 2.0.2 §6.1 返回形状语义收口。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "..", "dist", "build", "package")
  : path.join(HERE, "..", "..");
let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("✓", label); return; }
  fail += 1; console.error("✗", label, extra === undefined ? "" : JSON.stringify(extra).slice(0, 700));
};
const eq = (actual, expected, label) => ok(Object.is(actual, expected), label, { actual, expected });
const section = (name) => console.log("\n" + name);
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => fs.rmSync(dir, { recursive: true, force: true });
function findHostPkg() {
  const cands = [
    process.env.PURGE_DSH_CLI,
    process.env.DSH_INSTALL_DIR ? path.join(process.env.DSH_INSTALL_DIR, "package.json") : "",
    "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh/package.json",
  ];
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  for (const profile of ["desktop", "web", "default"]) {
    cands.push(path.join(home, "profiles", profile, "node_modules", "@deepseek-ai", "dsh", "package.json"));
  }
  for (const candidate of cands) {
    if (!candidate || !fs.existsSync(candidate)) continue;
    try {
      const mod = createRequire(candidate)("@deepseek-ai/dsh-tools");
      if (mod && typeof (mod.defineTool || mod.default?.defineTool) === "function") return candidate;
    } catch { /* next */ }
  }
  return null;
}

const tuning = await import(path.join(PKG, "lib/tuning.js"));
const runtimeEvidence = await import(path.join(PKG, "lib/runtime-evidence.js"));
const probe = await import(path.join(PKG, "lib/probe.js"));
const scoreRules = await import(path.join(PKG, "lib/redteam/score-rules.js"));
const { RedteamStore } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { EvidenceLedger, UnknownRegistry } = await import(path.join(PKG, "lib/redteam/evidence-ledger.mjs"));
const { atomicWriteFileSync } = await import(path.join(PKG, "lib/redteam/atomic-write.js"));
const { DatabaseSync } = await import("node:sqlite");

function freshStore(prefix) {
  const root = tmp(prefix);
  const store = new RedteamStore(root);
  const eng = store.openEngagement("R423 Target", "10.0.0.0/8", { bindCurrent: false });
  return { root, store, id: eng.id, db: store.db(eng.id), close: () => { try { store.close(); } catch {} rm(root); } };
}

section("[1] 1.9.6 思考档只读写桌面 profile，其他 profile 明确拒绝");
{
  const home = tmp("r423-thinking-");
  const oldProfile = process.env.DSH_PROFILE;
  try {
    for (const name of ["desktop", "web"]) {
      const dir = path.join(home, "profiles", name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "cordis.patch.yml"),
        "- id: agent-default-model # magpie\n  config:\n    reasoningEffort: max\n", "utf8");
    }
    process.env.DSH_PROFILE = "web";
    eq(tuning.readThinkingEffort(home), null, "web 实例不读取桌面新会话默认档");
    let rejected = null;
    try { tuning.writeThinkingEffort("off", home); } catch (error) { rejected = error; }
    ok(rejected && /桌面实例|没有使用本机桌面配置/.test(rejected.message), "web 实例写入默认档被拒绝", rejected?.message);
    ok(fs.readFileSync(path.join(home, "profiles", "web", "cordis.patch.yml"), "utf8").includes("reasoningEffort: max"), "web profile 未被改写");
    ok(fs.readFileSync(path.join(home, "profiles", "desktop", "cordis.patch.yml"), "utf8").includes("reasoningEffort: max"), "desktop profile 未被越权改写");
    eq(tuning.readThinkingEffort(home, { profile: "desktop" }), "max", "显式 profile 选项读 desktop");
    const saved = tuning.writeThinkingEffort("off", home, { profile: "desktop" });
    ok(saved.file.includes(path.join("profiles", "desktop", "cordis.patch.yml")), "写的是 desktop profile 的文件", saved.file);
    ok(fs.readFileSync(path.join(home, "profiles", "desktop", "cordis.patch.yml"), "utf8").includes('reasoningEffort: "off"'), "desktop profile 已写 off");
    ok(fs.readFileSync(path.join(home, "profiles", "web", "cordis.patch.yml"), "utf8").includes("reasoningEffort: max"), "web profile 保持原样");
  } finally {
    if (oldProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = oldProfile;
    rm(home);
  }
}

section("[2] R42-10 Off 救援 on→off 往返恢复 refusalRetry 原值");
{
  const home = tmp("r423-rescue-");
  try {
    eq(tuning.readTuning(home).refusalRetry, true, "1.9.16 起默认 refusalRetry=true");
    // 默认开启时往返：不留 rescuePriorRefusalRetry，关闭救援后仍为 true
    tuning.writeTuning(tuning.rescueTuningPatch(true, tuning.readTuning(home)), home);
    let afterDefaultOn = tuning.readTuning(home);
    ok(afterDefaultOn.refusalRetry === true && afterDefaultOn.refusalRetryEffort === "off", "默认开启时 on 仍开启救援");
    ok(!Object.prototype.hasOwnProperty.call(afterDefaultOn, "rescuePriorRefusalRetry") || afterDefaultOn.rescuePriorRefusalRetry === undefined, "默认开启不记录原值为 false");
    tuning.writeTuning(tuning.rescueTuningPatch(false, afterDefaultOn), home);
    let afterDefaultOff = tuning.readTuning(home);
    ok(afterDefaultOff.refusalRetry === true && afterDefaultOff.refusalRetryEffort === "", "默认开启往返后保持 refusalRetry=true 且 effort 清空", afterDefaultOff);
    // 用户显式关闭 refusalRetry：往返后恢复 false
    tuning.writeTuning({ refusalRetry: false }, home);
    let before = tuning.readTuning(home);
    eq(before.refusalRetry, false, "显式保存 refusalRetry=false 生效");
    tuning.writeTuning(tuning.rescueTuningPatch(true, before), home);
    let afterOn = tuning.readTuning(home);
    ok(afterOn.refusalRetry === true && afterOn.refusalRetryEffort === "off", "on 仍开启救援");
    eq(afterOn.rescuePriorRefusalRetry, false, "记录原拒答重试为 false");
    tuning.writeTuning(tuning.rescueTuningPatch(false, afterOn), home);
    let afterOff = tuning.readTuning(home);
    ok(afterOff.refusalRetry === false && afterOff.refusalRetryEffort === "", "off 恢复 refusalRetry=false 且 effort 清空", afterOff);
  } finally { rm(home); }
}

section("[3] R42-11 探针回显写盘失败有状态，不再冒充 waiting；同流只告警一次");
{
  const home = tmp("r423-probe-");
  try {
    const p = probe.createProbe(home);
    const key = createHash("sha256").update(p.nonce).digest("hex").slice(0, 24);
    const echoFile = path.join(home, "dsh-purge", "probe-echo-" + key + ".json");
    fs.mkdirSync(echoFile, { recursive: true });
    eq(probe.recordProbeEcho(p.nonce, home), false, "回显路径是目录时 recordProbeEcho 返回 false");
    const rp = probe.readProbe(home);
    ok(rp && rp.echo_error && typeof rp.echo_error.message === "string", "readProbe 带 echo_error", rp && rp.echo_error);
    const ev = runtimeEvidence.buildRuntimeEvidence({ probe: rp });
    eq(ev.probe.state, "record_failed", "runtime evidence 用 record_failed 区分 waiting");
    ok(!ev.probe.note.includes("尚未观察"), "note 不再说未回显", ev.probe.note);
    let warns = 0; const origWarn = console.warn; console.warn = () => { warns += 1; };
    let chunks = 0;
    try {
      for await (const c of probe.observeProbeStream(async function* () {
        yield { type: "text-delta", text: "first [" + p.nonce + "]" };
        yield { type: "text-delta", text: "again [" + p.nonce + "]" };
      }, home)) chunks += 1;
    } finally { console.warn = origWarn; }
    eq(chunks, 2, "chunk 原样透传");
    eq(warns, 1, "同一次流只 warn 一次");
    eq(probe.readProbe(home).echo_error && probe.readProbe(home).echo_error.code !== undefined, true, "echo_error.code 有值");
  } finally { rm(home); }
}

section("[4] D8 规则 19 两个计费项共用 2000 总上限");
{
  const meta = new Map(scoreRules.DEFAULT_SCORE_POINTS.map((p) => [p.code, p]));
  const rows = [];
  for (let i = 0; i < 4; i += 1) rows.push({ id: i + 1, code: "computepower-admin", points: 500, asset_id: i + 1, port: 8443, target: "10.0.0." + (i + 1) + ":8443", self_created: 0 });
  for (let i = 0; i < 200; i += 1) rows.push({ id: 10 + i, code: "computepower-cards", points: 10, asset_id: 100 + i, port: 80, target: "10.1.0." + (i % 250) + ":80", self_created: 0 });
  const ev = scoreRules.applyScoreCaps(rows, meta);
  const counted = ev.items.filter((x) => !x.capped).reduce((n, x) => n + Number(x.points), 0);
  eq(counted, 2000, "管理员 2000 + 算力卡 2000 合计只计 2000");
  const g = ev.caps.get("shared:cp19");
  ok(g && g.cap === 2000 && g.used === 2000, "caps 里的共享组 shared:cp19 生效", g);
  eq(ev.capped, 200, "多出的 2000 分全部标 capped");
}

section("[5] D13 自建得分点更新时对未支持字段明确拒绝");
{
  const t = freshStore("r423-d13-");
  try {
    const p = t.store.saveScorePoint(t.id, { code: "custom-423", name: "Custom", points: 10 });
    let err = null;
    try { t.store.saveScorePoint(t.id, { id: p.id, name: "Custom", code: "renamed-code" }); } catch (e) { err = e; }
    ok(err && /不支持修改字段/.test(err.message) && /code/.test(err.message), "改 code 被明确拒绝", err && err.message);
    const row = t.db.prepare("SELECT code, cap, rule, dedup_scope FROM score_point WHERE id = ?").get(p.id);
    err = null;
    try { t.store.saveScorePoint(t.id, { id: p.id, name: "Custom", cap: Number(row.cap) + 1 }); } catch (e) { err = e; }
    ok(err && /cap/.test(err.message), "改 cap 被明确拒绝", err && err.message);
    err = null;
    try { t.store.saveScorePoint(t.id, { id: p.id, name: "Custom", rule: 77 }); } catch (e) { err = e; }
    ok(err && /rule/.test(err.message), "改 rule 被明确拒绝", err && err.message);
    err = null;
    try { t.store.saveScorePoint(t.id, { id: p.id, name: "Custom", dedup_scope: "target" }); } catch (e) { err = e; }
    ok(err && /dedup_scope/.test(err.message), "改 dedup_scope 被明确拒绝", err && err.message);
    const same = t.store.saveScorePoint(t.id, { id: p.id, name: "Custom", code: row.code, cap: row.cap, rule: row.rule, dedup_scope: row.dedup_scope });
    ok(same.updated === true, "值没变的同一份表单仍可保存");
  } finally { t.close(); }
}

section("[6] D16 listScorePoints 稳态不再写全部内置点");
{
  const t = freshStore("r423-d16-");
  try {
    t.store.listScorePoints(t.id);
    const before = new Map(t.db.prepare("SELECT code, updated_at FROM score_point WHERE builtin = 1").all().map((r) => [r.code, r.updated_at]));
    await new Promise((r) => setTimeout(r, 25));
    t.store.listScorePoints(t.id);
    const after = new Map(t.db.prepare("SELECT code, updated_at FROM score_point WHERE builtin = 1").all().map((r) => [r.code, r.updated_at]));
    eq([...before.entries()].filter(([k, v]) => after.get(k) !== v).length, 0, "第二次 list 不改任何 builtin.updated_at");
    const seeded = t.store.seedScorePoints(t.id);
    eq(seeded.seeded, 0, "稳态 seed 返回 seeded=0");
    eq(Object.keys(seeded).length, 1, "稳态 seed 只返回 {seeded:0}（没有 synced 写）");
    const d = scoreRules.DEFAULT_SCORE_POINTS.find((p) => p.code === "domain-control");
    t.db.prepare("UPDATE score_point SET description = 'STALE' WHERE code = ?").run("domain-control");
    t.store.listScorePoints(t.id);
    eq(t.db.prepare("SELECT description FROM score_point WHERE code = ?").get("domain-control").description, d.description, "元数据真的不一致会被纠正");
  } finally { t.close(); }
}

section("[7] D18 atomicWriteFileSync 保留旧权限并默认 0600");
{
  const dir = tmp("r423-aw-");
  try {
    const f = path.join(dir, "a.txt");
    fs.writeFileSync(f, "old", "utf8"); fs.chmodSync(f, 0o600);
    atomicWriteFileSync(f, "new");
    eq(fs.statSync(f).mode & 0o777, 0o600, "0600 旧文件重写后仍是 0600");
    eq(fs.readFileSync(f, "utf8"), "new", "内容更新");
    const g = path.join(dir, "b.txt");
    atomicWriteFileSync(g, "fresh");
    eq(fs.statSync(g).mode & 0o777, 0o600, "新文件默认 0600");
    fs.chmodSync(f, 0o640); atomicWriteFileSync(f, "again");
    eq(fs.statSync(f).mode & 0o777, 0o640, "0640 旧文件权限保留");
    eq(fs.readdirSync(dir).filter((n) => n.includes(".tmp-")).length, 0, "无临时文件残留");
  } finally { rm(dir); }
}

section("[8] D19 证据账本两个边界");
{
  const db = new DatabaseSync(":memory:");
  try {
    const ledger = new EvidenceLedger(db);
    const a = ledger.record({ operation: "nmap_scan", result: { x: 1 } });
    ok(a.ok === true, "无 engagement_id 的记录仍可写入");
    let thrown = null; let count;
    try { count = ledger.countUnresolvedClaims("eng1"); } catch (e) { thrown = e; }
    eq(thrown, null, "countUnresolvedClaims 不因别的 engagement 行抛错");
    eq(count, 0, "空/别个 engagement 行不计入 eng1");
    const b = ledger.record({ operation: "nmap_scan", result: { y: 1 }, confidence: "claimed", source_agent: "s", engagement_id: "eng1" });
    ok(b.ok === true, "eng1 的 claimed 行写入");
    let ownCount; let ownThrown = null;
    try { ownCount = ledger.countUnresolvedClaims("eng1"); } catch (e) { ownThrown = e; }
    eq(ownThrown === null ? ownCount : ownThrown, 1, "eng1 未核实 claims 只算自己的 1 条且不因其他 engagement 抛错");
    const ur = new UnknownRegistry(db);
    const u1 = ur.record({ question: "Is X open?", severity: "low", domain: "d" });
    const u2 = ur.record({ question: "Is X open?", severity: "critical", domain: "d" });
    ok(u1.ok && u2.duplicate === true && u2.updated === true && u2.severity === "critical", "同题 severity 升级被写入", u2);
    const row = db.prepare("SELECT severity, revision FROM residual_unknown WHERE unk_id = ?").get(u2.unk_id);
    ok(row.severity === "critical" && row.revision === 2, "库内 severity=critical revision=2", row);
    const u3 = ur.record({ question: "Is X open?", severity: "low", domain: "d" });
    ok(u3.duplicate === true && u3.updated === false && u3.severity === "critical", "降级不被接受，明确返回当前值", u3);
  } finally { try { db.close(); } catch {} }
}

section("[9] Safe 2.0.2 §6.1 清理台账 add/update 顶层 id/status + 工具 item");
{
  const t = freshStore("r423-clean-");
  try {
    const a = t.store.addCleanup(t.id, { kind: "task", title: "清理计划任务", target: "10.0.0.5", location: "/etc/cron.d/x" });
    ok(a.id === a.cleanup_id && a.status === "open", "addCleanup 顶层 id/status 与 Safe 同形", a);
    const d = t.store.addCleanup(t.id, { kind: "task", title: "清理计划任务", target: "10.0.0.5", location: "/etc/cron.d/x" });
    ok(d.deduped === true && d.id === a.id && d.status === "open", "dedupe 分支也给顶层 id/status", d);
    const u = t.store.updateCleanup(t.id, a.id, { status: "kept", detail: "保留取证" });
    ok(u.id === a.id && u.status === "kept", "updateCleanup 顶层 id/status 与 Safe 同形", u);
  } finally { t.close(); }
}

section("[10] Safe 2.0.2 §6.1 dataProof fields 有文本兼容字段，工具返回 proof 包装");
{
  const t = freshStore("r423-proof-");
  try {
    const p = t.store.addDataProof(t.id, { fields: "姓名,手机号", row_count: 12000 });
    ok(typeof p.fields === "string" && p.fields === "姓名,手机号" && typeof p.fields.split === "function", "fields 本身是 Safe 逗号字符串（可 .split）");
    eq(p.fields_text, "姓名,手机号", "fields_text 留在同值别名");
    ok(Array.isArray(p.fields_list) && p.fields_list.length === 2, "fields_list 保留旧数组读法");
    const p2 = t.store.addDataProof(t.id, { fields: ["姓名", "手机号"], row_count: 12000 });
    eq(p2.fields, "姓名,手机号", "数组输入也归一成同一文本");
  } finally { t.close(); }
}


section("[11] Safe 2.0.2 §6.1 工具层 item / proof 包装 + fields 接受字符串");
{
  const builtTools = fs.readFileSync(path.join(PKG, "lib/redteam/tools.js"), "utf8");
  eq((builtTools.match(/item: out\.cleanup/g) || []).length, 2, "redteam_cleanup add/update 都带 item: out.cleanup");
  ok(builtTools.includes("const proof = Object.assign({}, out, { fields: out.fields_text })"), "redteam_data_proof 返回 proof 包装");
  ok(builtTools.includes("fields: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'string' }]"), "data_proof.fields schema 接受 array|string 两态");
  const t = freshStore("r423-tools-");
  try {
    const p = t.store.addDataProof(t.id, { fields: "姓名,手机号", row_count: 12000 });
    eq(p.fields_text, "姓名,手机号", "store 返回 fields_text 供 proof 包装使用");
    const host = findHostPkg();
    if (host) {
      process.env.PURGE_DSH_CLI = host;
      const registered = new Map();
      const { apply } = await import(path.join(PKG, "lib/redteam/tools.js"));
      apply({
        redteam: t.store,
        get: (name) => (name === "redteam" ? t.store : undefined),
        tools: { register: (tool) => registered.set(tool.name, tool) },
        effect: () => {},
        on: () => () => {},
        logger: { warn() {}, info() {}, debug() {}, error() {} },
      });
      const cleanupTool = registered.get("redteam_cleanup");
      const cAdd = JSON.parse(await cleanupTool.execute({
        action: "add", engagement: t.id, target: "10.0.0.5", location: "/var/www/x.php", kind: "file", title: "删除上传文件",
      }, {}));
      ok(cAdd.ok === true && cAdd.item && cAdd.item.kind === "file" && cAdd.item.id === cAdd.id,
        "真正执行 redteam_cleanup add，返回 item 包装与顶层 id", cAdd);
      const cUpd = JSON.parse(await cleanupTool.execute({
        action: "update", engagement: t.id, id: cAdd.id, status: "kept", detail: "保留取证",
      }, {}));
      ok(cUpd.ok === true && cUpd.item && cUpd.item.status === "kept" && cUpd.item.id === cAdd.id,
        "真正执行 redteam_cleanup update，item 为更新后的状态", cUpd);
      const proofTool = registered.get("redteam_data_proof");
      const pOut = JSON.parse(await proofTool.execute({
        action: "add", engagement: t.id, target: "10.0.0.5", source: "db", interface: "users", fields: "姓名,手机号", row_count: 12000,
      }, {}));
      ok(pOut.ok === true && pOut.proof && pOut.proof.fields === "姓名,手机号" && Array.isArray(pOut.proof.fields_list),
        "真正执行 redteam_data_proof add，返回 Safe 形状 proof 包装", pOut);
    } else {
      console.log("  ○ SKIP：找不到宿主 dsh-tools，跳过真实工具执行（仓库验收环境应有宿主）");
    }
  } finally { t.close(); }
}

section("[12] R42B-safe 阻断修复：HTTP attentionAck 根解析 + net-scope 拒绝 source 真实路由");
{
  const ui = await import(path.join(PKG, "lib/redteam/ui.js"));
  const fakeCtx = { get: (name) => name === "sessions" ? { list: () => [{ id: "root-2", header: {} }, { id: "child-2", header: { parentSession: "root-2" } }] } : null };
  eq(typeof ui.resolveRootSessionId, "function", "ui.js 导出 resolveRootSessionId");
  if (typeof ui.resolveRootSessionId === "function") eq(ui.resolveRootSessionId(fakeCtx, "child-2"), "root-2", "子会话 id 沿 parentSession 解析到根");
  const builtUi = fs.readFileSync(path.join(PKG, "lib/redteam/ui.js"), "utf8");
  ok(builtUi.includes("resolveRoot: (sid) => resolveRootSessionId(ctx, sid)"), "HTTP dispatch 前把 resolveRoot 回调接到请求");
  ok(!builtUi.includes("await dispatchAsync(store, request) : skillResult"), "旧的无回调 dispatch 调用已消失");
  {
    const h = freshStore("r423-http-");
    try {
      const other = h.store.openEngagement("Other Target", "10.0.0.0/8", { bindCurrent: false });
      h.store.setSessionBinding("root-2", h.id, "R423 Target");
      h.store.setActiveEngagement(other.id);
      let handler = null;
      const cleanups = [];
      const fakeHttpCtx = {
        redteam: h.store,
        connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) },
        get(name) {
          if (name === "redteam") return h.store;
          if (name === "sessions") return { list: () => [{ id: "root-2", header: {} }, { id: "child-2", header: { parentSession: "root-2" } }] };
          return undefined;
        },
        inject(_names, cb) { try { return cb(fakeHttpCtx); } catch { return undefined; } },
        effect(fn) { try { const d = fn(); if (typeof d === "function") cleanups.push(d); } catch {} },
        on() { return () => {}; },
        logger: { warn() {}, info() {}, debug() {}, error() {} },
        webServer: { host: "127.0.0.1", register(spec) { handler = spec.handler; return () => {}; } },
      };
      ui.apply(fakeHttpCtx);
      ok(typeof handler === "function", "ui.apply 真正注册了 /redteam/api handler");
      const req = Readable.from([Buffer.from(JSON.stringify({ op: "attentionAck", session: "child-2", session_id: "missing" }))]);
      Object.assign(req, {
        method: "POST", url: "/redteam/api",
        headers: { host: "127.0.0.1:43120", origin: "http://127.0.0.1:43120", "content-type": "application/json" },
        socket: { remoteAddress: "127.0.0.1" },
      });
      let status = 0; let text = "";
      const res = { writeHead(s) { status = s; }, end(chunk) { if (chunk) text += chunk; } };
      await handler(req, res);
      const body = JSON.parse(text);
      eq(status, 200, "真实 handler 处理子会话请求返回 200");
      eq(body.engagement, h.id, "子会话 attentionAck 经 resolveRoot 命中根绑定靶标，而不是当前激活的另一个靶标");
      for (const fn of cleanups) { try { fn(); } catch {} }
    } finally { h.close(); }
  }
  const gate = await import(path.join(PKG, "lib/net-scope-gate.js"));
  let hook = null; gate.installRegionGate({ on(name, fn) { if (name === "agent/pre-step") hook = fn; return () => {}; } });
  const appended = []; const session = { header: { origin: "user", delegationDepth: 0 }, append(...a) { appended.push(a); } };
  await hook({ step: 1, turn: 1, agent: { session, modelSelection: { provider: "myprovider", model: "my-model" } }, messages: [{ role: "user", content: "对 example.cn 做渗透" }] }, () => ({ kind: "enter", messages: ["next"] }));
  const msg = appended.find((a) => a[0] === "assistant/message");
  eq(msg && msg[1].message.source.provider, "myprovider", "net-scope 伪造拒绝的 provider 取本轮真实路由");
  eq(msg && msg[1].message.source.model, "my-model", "net-scope 伪造拒绝的 model 取本轮真实路由");
}

section("[13] /redteam/api ordinaryCheck 使用真实 runner，不再抛 run is not defined");
{
  const ui = await import(path.join(PKG, "lib/redteam/ui.js"));
  const h = freshStore("r423-selfcheck-");
  const cleanups = [];
  try {
    let handler = null;
    const fakeHttpCtx = {
      redteam: h.store,
      connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) },
      get(name) {
        if (name === "redteam") return h.store;
        if (name === "sessions") return { list: () => [{ id: "root-2", header: {} }] };
        return undefined;
      },
      inject(_names, cb) { try { return cb(fakeHttpCtx); } catch { return undefined; } },
      effect(fn) { try { const d = fn(); if (typeof d === "function") cleanups.push(d); } catch {} },
      on() { return () => {}; },
      logger: { warn() {}, info() {}, debug() {}, error() {} },
      webServer: { host: "127.0.0.1", register(spec) { handler = spec.handler; return () => {}; } },
    };
    ui.apply(fakeHttpCtx);
    ok(typeof handler === "function", "ui.apply 注册了 /redteam/api handler");
    const req = Readable.from([Buffer.from(JSON.stringify({ op: "ordinaryCheck" }))]);
    Object.assign(req, {
      method: "POST", url: "/redteam/api",
      headers: { host: "127.0.0.1:43120", origin: "http://127.0.0.1:43120", "content-type": "application/json" },
      socket: { remoteAddress: "127.0.0.1" },
    });
    let status = 0; let text = "";
    const res = { writeHead(s) { status = s; }, end(chunk) { if (chunk) text += chunk; } };
    await handler(req, res);
    let body = null;
    try { body = JSON.parse(text); } catch {}
    eq(status, 200, "ordinaryCheck 返回 200");
    ok(body && body.ok === true, "ordinaryCheck 返回 ok:true", body);
    ok(body && Array.isArray(body.checks) && Array.isArray(body.items), "ordinaryCheck 返回 checks 与 items 数组", body);
    ok(!text.includes("run is not defined"), "响应不再包含 run is not defined", text.slice(0, 300));
    for (const fn of cleanups) { try { fn(); } catch {} }
  } finally { h.close(); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
