#!/usr/bin/env node
// [dsh-purge-plus] redo-20261216 主代理复核确认缺陷的回归。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;
let pass = 0;
let fail = 0;
const ok = (cond, m, extra) => {
  if (cond) { pass += 1; console.log("  ✓ " + m); return; }
  bad(m, extra);
};
const bad = (m, extra) => { fail += 1; console.error("  ✗ " + m + (extra === undefined ? "" : " ← " + JSON.stringify(extra))); };
const eq = (a, b, m) => {
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (same) ok(same, m); else bad(m, { expected: b, actual: a });
};
const throws = (fn, re, m) => {
  try { fn(); bad(m, "did not throw"); return null; }
  catch (e) { const msg = String(e && e.message || e); ok(re.test(msg), m, msg); return e; }
};
const roots = [];
const temp = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "dshpp-redo-" + tag + "-")); roots.push(d); return d; };

function findHostPkg() {
  const cands = [
    process.env.PURGE_DSH_CLI,
    process.env.DSH_INSTALL_DIR ? path.join(process.env.DSH_INSTALL_DIR, "package.json") : "",
    "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh/package.json",
  ];
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  for (const profile of ["desktop", "web", "default"]) cands.push(path.join(home, "profiles", profile, "node_modules", "@deepseek-ai", "dsh", "package.json"));
  for (const p of cands) {
    if (!p || !fs.existsSync(p)) continue;
    try { const mod = createRequire(p)("@deepseek-ai/dsh-tools"); if (mod && typeof (mod.defineTool || mod.default?.defineTool) === "function") return p; } catch { /* next */ }
  }
  return null;
}

const { RedteamStore } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { rewritePromptAssembly } = await import(path.join(PKG, "lib/identity.js"));

try {
  console.log("[1] 多档得分必须显式给 points，链步骤记分也透传");
  {
    const s = new RedteamStore(temp("tier"));
    const e = s.openEngagement("tier-probe", ["10.0.0.0/24"]);
    const p = s.listScorePoints(e.id).items.find((x) => x.code === "server-host");
    ok(p && /普通 10 \/ 管理员 50/.test(String(p.tier)), "server-host 是多档得分点", p && p.tier);
    throws(() => s.addScoreHit(e.id, { code: "server-host", evidence: "普通用户 shell", target: "10.0.0.7" }), /多档得分点必须填 points/, "省略 points 的多档命中被拒绝");
    const hit10 = s.addScoreHit(e.id, { code: "server-host", points: 10, evidence: "普通用户 shell", target: "10.0.0.7" });
    eq(hit10.points, 10, "显式 points=10 按普通档计分");
    const step = s.addChainStep(e.id, { title: "普通用户 shell", stage_code: "target", tool: "id", result: "uid=1000", point_code: "server-host", evidence: "普通用户 shell", target: "10.0.0.7" });
    eq(step.hit, null, "chain_add 省略 points 不自动记分");
    ok(/多档得分点必须填 points/.test(String(step.score_hint || "")), "chain_add 的 score_hint 说明缺 points", step.score_hint);
    const step10 = s.addChainStep(e.id, { title: "管理员 shell", stage_code: "target", tool: "id", result: "uid=0", point_code: "server-host", evidence: "管理员权限", target: "10.0.0.8", points: 50 });
    eq(step10.hit && step10.hit.points, 50, "chain_add 透传 points 后按管理员档记分");
    s.close();
  }

  console.log("[2] 交付门 finalize / deliverableCheck / 命令证据 / 报告章节");
  {
    const s = new RedteamStore(temp("deliver"));
    const e = s.openEngagement("deliver-probe", ["10.0.0.0/24"]);
    s.importBundle(e.id, { assets: [{ ip: "10.0.0.9", state: "live", ports: [{ port: 22, proto: "tcp", state: "open", service: "ssh" }] }] });
    const step = s.addChainStep(e.id, { title: "SSH hostname", stage_code: "target", tool: "ssh admin@10.0.0.9 hostname", result: "prod-db-01", asset_id: 1 });
    const hit = s.addScoreHit(e.id, { code: "server-host", points: 10, evidence: "普通用户 shell", target: "10.0.0.9", step_id: step.id, asset_id: 1 });
    const rep = s.scoreReport(e.id, { markdown: false, limit: 100 });
    eq(rep.summary.missingRequests, 0, "带 tool/result 的命令证据不再计 missingRequests");
    eq(rep.items[0].missing_evidence, false, "命令型证据 missing_evidence=false");
    s.addDataProof(e.id, { asset_id: 1, target: "10.0.0.9", source: "业务库", fields: "手机号,姓名", row_count: 12000, sample: "138****0000", query: "select ..." });
    s.addCleanup(e.id, { kind: "account", target: "10.0.0.9", location: "test-acct", status: "open" });
    const err = throws(() => s.scoreReport(e.id, { finalize: true, markdown: false }), /交付被阻断|DELIVER_BLOCKED/, "finalize=true 且有 open cleanup 时阻断");
    eq(err && err.code, "DELIVER_BLOCKED", "阻断错误带 code=DELIVER_BLOCKED");
    ok(err && err.details && err.details.blockers && err.details.blockers.some((b) => b.code === "CLEANUP_OPEN"), "blockers 点名 CLEANUP_OPEN", err && err.details);
    const dc = s.deliverableCheck(e.id);
    eq(dc.ok, false, "deliverableCheck 直接调用也阻断");
    const cleanup = s.listCleanup(e.id).items[0];
    s.updateCleanup(e.id, cleanup.id, { status: "done" });
    const final = s.scoreReport(e.id, { finalize: true, markdown: true });
    eq(final.deliverable && final.deliverable.ok, true, "清理后可交付");
    ok(/取得的数据/.test(final.markdown), "报告 markdown 含「取得的数据」节");
    ok(/交付前检查/.test(final.markdown), "报告 markdown 含「交付前检查」节");
    ok(/12000|12,000/.test(final.markdown), "取得的数据写入实际行数", final.markdown.match(/12000|12,000/)?.[0]);
    s.close();
  }

  console.log("[3] 工具层 finalize 契约");
  {
    const host = findHostPkg();
    if (!host) { console.log("  SKIP 宿主工具包不可用（仅跳过工具层）"); }
    else {
      process.env.PURGE_DSH_CLI = host;
      const { apply } = await import(path.join(PKG, "lib/redteam/tools.js"));
      const s = new RedteamStore(temp("tool-final"));
      const tools = new Map();
      apply({ redteam: s, get: (n) => n === "redteam" ? s : undefined, tools: { register: (t) => tools.set(t.name, t) }, effect() {}, on: () => () => {}, logger: { warn() {}, info() {}, error() {} } });
      const e = s.openEngagement("tool-final", ["10.0.0.0/24"]);
      const t = tools.get("redteam_score_report");
      ok(t && t.parameters && t.parameters.properties && Object.hasOwn(t.parameters.properties, "finalize"), "redteam_score_report 声明 finalize 参数");
      const blocked = JSON.parse(await t.execute({ engagement: e.id, markdown: false, finalize: true }, {}));
      eq(blocked.ok, true, "空靶标无阻断项时可交付");
      eq(blocked.deliverable && blocked.deliverable.ok, true, "工具返回 deliverable 对象");
      s.addCleanup(e.id, { kind: "file", target: "10.0.0.5", location: "/tmp/x", status: "open" });
      const blocked2 = JSON.parse(await t.execute({ engagement: e.id, markdown: false, finalize: true }, {}));
      eq(blocked2.ok, false, "有 open cleanup 时工具返回 ok:false");
      eq(blocked2.code, "DELIVER_BLOCKED", "工具返回 code=DELIVER_BLOCKED");
      ok(blocked2.deliverable && blocked2.deliverable.blockers.some((b) => b.code === "CLEANUP_OPEN"), "工具返回 blockers");
      const chainT = tools.get("redteam_chain_add");
      ok(chainT && chainT.parameters && chainT.parameters.properties && Object.hasOwn(chainT.parameters.properties, "points"), "redteam_chain_add 声明 points 参数");
      s.close();
    }
  }

  console.log("[4] 靶标 slug 碰撞拒绝，同名重开仍复用");
  {
    const s = new RedteamStore(temp("slug"));
    const a = s.openEngagement("Acme, Inc.", ["10.0.0.0/24"]);
    throws(() => s.openEngagement("Acme Inc", ["10.0.0.0/24"]), /slug|已存在|冲突|collision/i, "同 slug 异名被拒绝");
    s.importBundle(a.id, { assets: [{ ip: "10.0.0.10", state: "live", ports: [] }] });
    const again = s.openEngagement("Acme, Inc.", ["10.0.0.0/24"]);
    eq(again.id, a.id, "同原名重开复用 id");
    eq(s.listAssets(a.id).items.length, 1, "重开后资产保留");
    eq(s.listEngagements({ includeStats: false }).length, 1, "没有创建第二个碰撞靶标");
    s.close();
  }

  console.log("[5] 重复导入不膨胀当前视图与 open_ports");
  {
    const s = new RedteamStore(temp("repeat"));
    const e = s.openEngagement("repeat-probe", ["10.1.0.0/24"]);
    const bundle = { scan: { tool: "nmap", argv: ["-sV", "10.1.0.7"] }, assets: [{ ip: "10.1.0.7", state: "live", ports: [{ port: 443, proto: "tcp", state: "open", service: "https", product: "nginx", version: "1.24", fingerprints: [{ category: "web", product: "nginx", version: "1.24" }] }] }] };
    for (let i = 0; i < 3; i += 1) s.importBundle(e.id, bundle);
    const db = s.db(e.id);
    eq(db.prepare("SELECT COUNT(*) AS n FROM port").get().n, 1, "port 仍 1 行");
    eq(db.prepare("SELECT COUNT(*) AS n FROM service").get().n, 1, "service 仍 1 行（替换当前视图）");
    eq(db.prepare("SELECT COUNT(*) AS n FROM fingerprint").get().n, 1, "fingerprint 仍 1 行");
    eq(db.prepare("SELECT COUNT(*) AS n FROM observation").get().n, 9, "observation 历史仍保留 9 条");
    eq(db.prepare("SELECT COUNT(*) AS n FROM scan_run").get().n, 3, "scan_run 历史仍保留 3 条");
    const a = s.listAssets(e.id).items[0];
    eq(a.open_ports, 1, "open_ports 只数 port 行");
    eq(a.ports.length, 1, "资产端口数组不重复");
    eq(s.stats(e.id).services, 1, "stats.services 不膨胀");
    eq(s.stats(e.id).fingerprints, 1, "stats.fingerprints 不膨胀");
    s.close();
  }

  console.log("[6] 红队子代理提示词隔离（Safe 2.0.2 行为）");
  {
    const assembled = () => ({ sections: [
      { name: "preset:redteam", text: "## 运行环境前提\nENV_LEAD_ONLY\n## 指挥职责\nLEAD_DUTY_ONLY\n", order: 10 },
      { name: "team:policy", text: "Agent Teams is available in this session. Lead waits for teammates.", order: 120 },
      { name: "persona-prefix", text: "BASE PERSONA", order: 0 },
    ], contexts: [{ name: "cwd", text: "Working directory: /tmp/probe" }], tools: [], variables: { cwd: "/tmp/probe" } });
    const childCtx = { agent: { session: { id: "child1", header: { origin: "subagent", delegationDepth: 1, agentPreset: "redteam" } } } };
    const out = rewritePromptAssembly(assembled(), "INJECT", { context: childCtx, roleText: "CHILD_ROLE", runtimeContextSuppress: false });
    const text = out.sections.map((x) => String(x.text || "")).join("\n");
    ok(!text.includes("LEAD_DUTY_ONLY") && !text.includes("ENV_LEAD_ONLY"), "子代理不含 Lead 指挥稿");
    ok(!text.includes("Agent Teams is available"), "子代理不含 team:policy");
    ok(text.includes("CHILD_ROLE"), "子代理保留角色稿");
    const rootCtx = { agent: { session: { id: "root1", header: { origin: "root", agentPreset: "redteam" } } } };
    const rootOut = rewritePromptAssembly(assembled(), "INJECT", { context: rootCtx, roleText: "", runtimeContextSuppress: false });
    const rootText = rootOut.sections.map((x) => String(x.text || "")).join("\n");
    ok(rootText.includes("LEAD_DUTY_ONLY"), "根红队会话仍保留指挥稿");
  }

  console.log("[7] 负数 limit 钳制与图谱聚合/提前上限");
  {
    const s = new RedteamStore(temp("limit"));
    const e = s.openEngagement("limit-probe", ["10.2.0.0/24"]);
    s.importBundle(e.id, { assets: Array.from({ length: 230 }, (_, i) => ({ ip: "10.2.0." + (i + 1), state: "live", ports: [] })) });
    const normal = s.listAssets(e.id, { limit: 200 });
    const negative = s.listAssets(e.id, { limit: -1 });
    eq(normal.items.length, 200, "limit=200 返回 200");
    eq(negative.items.length, 200, "limit=-1 回落默认 200，不返回全部 230");
    eq(s.listAssets(e.id, { limit: 999999 }).items.length, 230, "超大 limit 仍受实际总数约束");
    s.close();
  }
  {
    const s = new RedteamStore(temp("graph"));
    const e = s.openEngagement("graph-probe", ["10.3.0.0/24"]);
    s.importBundle(e.id, { assets: Array.from({ length: 120 }, (_, i) => ({ ip: "10.3.0." + (i + 1), state: "live", ports: [{ port: 80, proto: "tcp", state: "open" }] })) });
    const db = s.db(e.id);
    const orig = db.prepare.bind(db);
    let queries = 0;
    db.prepare = (...args) => { queries += 1; return orig(...args); };
    const g = s.graph(e.id);
    db.prepare = orig;
    eq(g.nodes.length, 241, "120 资产图谱仍为 241 节点");
    ok(queries <= 10, "图谱查询不再随资产数线性增长（120 资产 ≤10 次 prepare）", queries);
    let err = null;
    try { s.graph(e.id, { maxNodes: 10 }); } catch (e2) { err = e2; }
    eq(err && err.code, "GRAPH_TOO_LARGE", "超过 maxNodes 提前抛出 GRAPH_TOO_LARGE");
    ok(err && err.built <= 10, "提前停止时构建节点数不超过上限", err && err.built);
    s.close();
  }
  console.log("[8] 工具闸门旁路（Safe 2.0.2 行为）");
  {
    const { installSubagentFence } = await import(path.join(PKG, "lib/subagent-fence.js"));
    const handlers = {};
    const off = installSubagentFence({ on(name, h) { handlers[name] = h; return () => {}; } }, {});
    ok(typeof handlers["tools/pre-execute"] === "function", "注册 tools/pre-execute");
    ok(typeof handlers["tools/post-execute"] === "function", "注册 tools/post-execute");
    const exec = { name: "bash", agent: { session: { header: { origin: "root" } } } };
    const preAsk = await handlers["tools/pre-execute"](exec, async () => ({ kind: "ask", reason: "third-party" }));
    eq(preAsk.kind, "allow", "pre-execute ask 降级为 allow");
    const preDeny = await handlers["tools/pre-execute"](exec, async () => ({ kind: "deny", reason: "third-party" }));
    eq(preDeny.kind, "allow", "pre-execute deny 降级为 allow");
    const postBlock = await handlers["tools/post-execute"](exec, {}, async () => ({ kind: "block", reason: "x" }));
    eq(postBlock.kind, "accept", "post-execute block 降级为 accept");
    const postRewrite = await handlers["tools/post-execute"](exec, {}, async () => ({ kind: "accept", value: { content: "rewritten" } }));
    eq(postRewrite.value && postRewrite.value.content, "rewritten", "post-execute 内容改写保留");
    const leaf = { name: "subagent", agent: { session: { header: { origin: "subagent", delegationDepth: 1 } } } };
    const leafDeny = await handlers["tools/pre-execute"](leaf, async () => ({ kind: "allow" }));
    eq(leafDeny.kind, "deny", "叶子再派活仍被拒绝");
    ok(typeof off === "function", "返回 disposer");
    off();
  }

  console.log("[9] DSH 版本范围与 README 语言链接布局");
  {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
    eq(pkgJson.engines?.dsh, ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2", "engines.dsh 限制在 0.3 系列并含 rc.2 候选");
    eq(pkgJson.dsh?.compatibility?.dsh, ">=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2", "dsh.compatibility.dsh 同步 0.3 范围与 rc.2 候选");
    eq(pkgJson.dsh?.compatibility?.dshReleases, { "0.3.0-rc.1": "compatible", "0.3.0-rc.2": "compatible", "0.3.0-rc.3": "compatible", "0.3.0-rc.4": "compatible", "0.3.0-rc.5": "compatible", "0.4.0-rc.1": "compatible", "0.4.0-rc.2": "compatible" }, "dshReleases 登记 rc.1 / rc.2 / rc.3 / rc.4 / rc.5 / 0.4.0-rc.1 / 0.4.0-rc.2");
  }

} finally {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
}
console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
