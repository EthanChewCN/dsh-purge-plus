import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/* 包内也要能跑：随包分发时没有 dist/build/package，产物根就是 ROOT 本身。
   （mutation 门禁会把包复制到临时目录再跑这个脚本，写死 dist 路径会直接 exit 1。） */
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;
const { RedteamStore, dispatch, dispatchAsync } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { savePlatformConfig } = await import(path.join(PKG, "lib/redteam/platform-config.js"));
let passed = 0;
let failed = 0;
const roots = [];
const root = (tag) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dshpp-r29-${tag}-`));
  roots.push(dir);
  return dir;
};
const check = (condition, label, actual) => {
  if (condition) { passed += 1; console.log("✓", label); }
  else { failed += 1; console.error("✗", label, actual === undefined ? "" : JSON.stringify(actual)); }
};

try {
  {
    const dir = root("vuln");
    const store = new RedteamStore(dir);
    const engagement = store.openEngagement("fixture", []);
    dispatch(store, { op: "addVuln", engagement: engagement.id, vuln: { title: "fixture", cve: "CVE-2026-0001", severity: "high", status: "confirmed", target: "https://fixture.test/" } });
    const again = dispatch(store, { op: "addVuln", engagement: engagement.id, vuln: { title: "fixture", cve: "CVE-2026-0001", status: "confirmed", target: "https://fixture.test/" } });
    const row = dispatch(store, { op: "vulns", engagement: engagement.id }).items[0];
    check(again.ok && row.severity === "high" && store.report(engagement.id).stats.results === 1, "漏洞部分 upsert 保留 high 且仍进入交付报告", { again, row });
    const invalid = dispatch(store, { op: "addVuln", engagement: engagement.id, vuln: { title: "fixture", cve: "CVE-2026-0001", severity: "not-a-severity" } });
    check(invalid.ok === false && /severity/.test(invalid.error), "非法漏洞等级显式报错而非静默降级", invalid);
    store.close();
  }

  {
    const dir = root("report");
    const store = new RedteamStore(dir);
    const engagement = store.openEngagement("fixture", []);
    store.db(engagement.id).exec("ALTER TABLE cleanup_item RENAME TO cleanup_item_broken");
    const summary = store.cleanupSummary(engagement.id);
    const report = store.reportV2(engagement.id);
    check(summary.cleared === null && report.cleanup.cleared === null, "reportV2 保留清理状态未知三态", { summary: summary.cleared, report: report.cleanup.cleared });
    check(Boolean(report.cleanup.query_error), "reportV2 把清理查询错误带到交付结构", report.cleanup);
    store.close();
  }

  {
    const dir = root("nuclei");
    const templates = path.join(dir, "templates");
    fs.mkdirSync(templates);
    fs.writeFileSync(path.join(templates, "fixture.yaml"), "id: fixture\ninfo:\n  name: Fixture\n  severity: high\n  classification:\n    cve-id: CVE-2026-0001\n");
    savePlatformConfig({ nucleiTemplatesDir: templates }, dir);
    const store = new RedteamStore(dir);
    check(store.searchTemplates("CVE-2026-0001").matched === 1, "模板首次检索命中");
    const index = path.join(dir, "pocs", ".nuclei-index.json");
    const first = JSON.parse(fs.readFileSync(index, "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    check(store.searchTemplates("CVE-2026-0001").matched === 1, "模板第二次检索仍命中");
    const second = JSON.parse(fs.readFileSync(index, "utf8"));
    check(first.v === 4 && first.built_at === second.built_at, "写出的 nuclei 索引可被读取侧复用", { first: first.built_at, second: second.built_at, version: first.v });
    store.close();
  }

  {
    const dir = root("binding");
    const store = new RedteamStore(dir);
    const first = store.openEngagement("first", []);
    const second = store.openEngagement("second", []);
    store.setActiveEngagement(first.id);
    fs.writeFileSync(path.join(dir, "sessions.json"), "{}");
    fs.rmSync(path.join(dir, "sessions.json"));
    fs.mkdirSync(path.join(dir, "sessions.json"));
    const out = dispatch(store, { op: "activateEngagement", engagement: second.id, session: "root-fixture" });
    check(out.ok === false && out.binding_ok === false && /绑定/.test(out.error), "激活时绑定写失败进入显式失败回执", out);
    check(store.activeEngagementId() === first.id && store.sessionBinding("root-fixture") === undefined, "绑定失败回滚当前靶标且不伪造会话绑定", { current: store.activeEngagementId(), binding: store.sessionBinding("root-fixture") });
    store.close();
  }

  {
    const dir = root("proxy");
    const store = new RedteamStore(dir);
    const server = net.createServer((socket) => socket.end());
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const first = dispatch(store, { op: "proxyProfileSave", profile: { name: "first", protocol: "socks5", host: "127.0.0.1", port } });
    const pending = dispatchAsync(store, { op: "proxyPoolTest", ids: [first.savedId], timeout_ms: 1000 });
    const added = dispatch(store, { op: "proxyProfileSave", profile: { name: "added-during-test", protocol: "socks5", host: "127.0.0.1", port } });
    const tested = await pending;
    const disk = JSON.parse(fs.readFileSync(path.join(dir, "proxy", "pool.json"), "utf8"));
    check(disk.profiles.some((profile) => profile.id === added.savedId), "代理测试写回不覆盖等待期间新增的节点", { added: added.savedId, disk: disk.profiles.map((profile) => profile.id) });
    check(tested.profiles.some((profile) => profile.id === added.savedId), "代理测试返回值也使用最新节点集合", tested.profiles);
    await new Promise((resolve) => server.close(resolve));
    store.close();
  }

  {
    const panel = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
    const promptAt = panel.indexOf("const attnPromptText = ");
    /* 切片起点必须带上 attnText（attnNeedText 依赖它），否则探针里 ReferenceError。 */
    const helperAt = panel.lastIndexOf("const attnText = ", promptAt);
    const arrowAt = panel.indexOf("=>", promptAt);
    const braceAt = panel.indexOf("{", arrowAt);
    let depth = 0;
    let end = -1;
    for (let i = braceAt; i < panel.length; i += 1) {
      if (panel[i] === "{") depth += 1;
      else if (panel[i] === "}" && --depth === 0) { end = i; break; }
    }
    const source = panel.slice(helperAt, promptAt) + panel.slice(promptAt, end + 1) + ";";
    /* attnText / attnName 现在都在切片里定义，不能再当参数注入（会重复声明）。
       attnShort 在切片之外，用参数补上。 */
    const fn = new Function("ATTN_STATUS", "attnShort", source + " return attnPromptText;")({ waiting: "等解答", blocked: "受阻" }, (v) => String(v || ""));
    const text = fn([{ session_id: "s1", label: "worker", status: "waiting", reason: "missing", needs: [{ kind: "credential", detail: "VPN credential" }] }], 0);
    check(text.includes("VPN credential") && !text.includes("[object Object]"), "待办动作把结构化 needs 渲染成可读文本", text);
  }

  {
    const dir = root("import");
    const store = new RedteamStore(dir);
    const engagement = store.openEngagement("fixture", []);
    const out = dispatch(store, { op: "import", engagement: engagement.id, bundle: { scan: { tool: "fixture-tool" }, assets: [null] } });
    const rows = store.db(engagement.id).prepare("SELECT tool,status FROM scan_run").all();
    check(out.ok === false && rows.length === 0, "失败导入不留下 completed 的 scan_run", { out, rows });
    const valid = dispatch(store, { op: "import", engagement: engagement.id, bundle: { scan: { tool: "fixture-tool" }, assets: [{ ip: "192.0.2.10" }] } });
    const completed = store.db(engagement.id).prepare("SELECT tool,status FROM scan_run").all();
    check(valid.ok === true && completed.length === 1 && completed[0].status === "completed", "成功导入仍在同一事务留下 completed scan_run", { valid, completed });
    /* 序列化失败发生在 BEGIN 之后、try 之外时，连接会被卡在事务里：
       下一次 import 报 "cannot start a transaction within a transaction"。 */
    const poisoned = dispatch(store, { op: "import", engagement: engagement.id, bundle: { scan: { tool: "x", argv: [1n] }, assets: [{ ip: "192.0.2.12" }] } });
    check(poisoned.ok === false && /BigInt/.test(String(poisoned.error || "")), "不可序列化的 argv 让导入显式失败", poisoned);
    const afterPoison = dispatch(store, { op: "import", engagement: engagement.id, bundle: { scan: { tool: "y" }, assets: [{ ip: "192.0.2.13" }] } });
    check(afterPoison.ok === true, "失败导入不把连接卡在事务里（后续导入仍成功）", afterPoison);
    store.close();
  }
  {
    /* [R30] 观察时钟阈值：safe 有面板入口（orchestratorSettings），我们此前只能手改 settings.json。 */
    const dir = root("orch");
    const store = new RedteamStore(dir);
    const settingsFile = path.join(dir, "settings.json");
    const read0 = await dispatchAsync(store, { op: "orchestratorSettings" });
    /* 默认 20 分钟（orchestrator-clock.js 的 DEFAULT_STALL_MINUTES），不是 0：
       0 只表示「用户显式关掉」，两者必须能区分，否则面板分不清默认与关闭。 */
    check(read0.ok === true && read0.clockMinutes === 20 && read0.enabled === true,
      "观察时钟默认 20 分钟且可读", read0);

    const set15 = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: 15 });
    check(set15.ok === true && set15.clockMinutes === 15 && set15.enabled === true,
      "阈值 15 分钟写入后回读一致", set15);
    const persisted = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    /* 断言落盘值而不是只断言回读值：clockConfig 自己也会夹紧，
       只测回读的话「写入侧夹紧」被改坏（240→999）测试照样绿。 */
    check(Number(persisted.stallMinutes) === 15, "阈值落进 settings.json 的 stallMinutes", persisted);

    const clamped = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: 999 });
    const clampedFile = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    check(clamped.ok === true && clamped.clockMinutes === 240 && Number(clampedFile.stallMinutes) === 240,
      "超过 240 在写入侧就夹到 240（不是靠读侧兜）", { clamped, clampedFile });

    const off = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: 0 });
    check(off.ok === true && off.clockMinutes === 0 && off.enabled === false, "阈值 0 表示关闭", off);

    const missing = await dispatchAsync(store, { op: "setOrchestratorSettings" });
    check(missing.ok === false && /stallMinutes/.test(missing.error),
      "漏传 stallMinutes 报错而不是静默关闭观察时钟", missing);

    const notNumber = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: "abc" });
    check(notNumber.ok === false && /数字/.test(notNumber.error), "非数字阈值显式报错", notNumber);

    /* '' / null / false / [] 都不是「关闭」的意思：Number('') === 0 会把它们静默当成 0。 */
    for (const bad of ["", null, false, [], true]) {
      const r = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: bad });
      check(r.ok === false && /必须是数字/.test(r.error), `非法阈值 ${JSON.stringify(bad)} 被拒绝而不是当成 0`, r);
    }
    const numericString = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: "20" });
    check(numericString.ok === true && numericString.clockMinutes === 20, "数字字符串 20 正常写入", numericString);

    /* 坏文件不能被整份覆盖：writeSettings 是读-改-写，覆盖会把 maxAgents 一起清掉。 */
    fs.writeFileSync(settingsFile, "{ 这不是 JSON", "utf8");
    const corrupt = await dispatchAsync(store, { op: "setOrchestratorSettings", stallMinutes: 30 });
    const corruptAfter = fs.readFileSync(settingsFile, "utf8");
    check(corrupt.ok === false && corruptAfter === "{ 这不是 JSON",
      "settings.json 坏掉时拒绝写入且原文件不变", { corrupt, corruptAfter });
    store.close();
  }
  {
    /* [R34] 作战计划与攻击假设：safe main 的 redteam_plan。
       补它的直接理由：pe-rules 已经在教智能体调 redteam_plan，而工具/表都不存在，
       指令指向一个调不到的工具。这里测的是存储层真行为，不是字符串。 */
    const dir = root("plan");
    const store = new RedteamStore(dir);
    const engagement = store.openEngagement("fixture", []);
    const id = engagement.id;

    const empty = store.getPlan(id);
    check(empty.plan === null && empty.hypotheses.length === 0 && empty.counts.total === 0,
      "新靶标的计划为空且计数为 0", empty);

    store.savePlan(id, { goal: "拿到边界主机", timebox: "48h", noise_budget: "禁爆破" }, "tester");
    const afterSet = store.getPlan(id);
    check(afterSet.plan.goal === "拿到边界主机" && afterSet.plan.timebox === "48h",
      "op=set 写入目标与时间盒", afterSet.plan);

    /* 只改 deadline 不能把 goal/timebox 清空：工具层会把所有参数键都带上（没传的是 undefined）。 */
    store.savePlan(id, { deadline: "2026-12-31T00:00:00Z", goal: undefined });
    const afterPartial = store.getPlan(id);
    check(afterPartial.plan.goal === "拿到边界主机" && afterPartial.plan.timebox === "48h"
      && afterPartial.plan.deadline === "2026-12-31T00:00:00Z",
      "部分更新保留未传字段（undefined = 保持原值）", afterPartial.plan);

    let badDeadline = null;
    try { store.savePlan(id, { deadline: "下周三" }); } catch (e) { badDeadline = String(e.message || e); }
    check(badDeadline !== null && /deadline/.test(badDeadline), "非法 deadline 被拒绝（解析不了等于没写）", badDeadline);

    let noTitle = null;
    try { store.addHypothesis(id, { entry: "10.0.0.1:443" }); } catch (e) { noTitle = String(e.message || e); }
    check(noTitle !== null && /title/.test(noTitle), "假设缺 title 被拒绝", noTitle);

    const h1 = store.addHypothesis(id, { title: "VPN 口令喷洒", entry: "vpn.example.com", expected_evidence: "有效会话" });
    const afterAdd = store.getPlan(id);
    check(Number.isFinite(h1.id) && afterAdd.counts.total === 1 && afterAdd.counts.open === 1,
      "op=hypothesis 落库并计入 open", { h1, counts: afterAdd.counts });

    store.updateHypothesis(id, h1.id, { status: "confirmed", note: "拿到会话" });
    const afterUpdate = store.getPlan(id);
    check(afterUpdate.counts.open === 0 && afterUpdate.counts.confirmed === 1
      && afterUpdate.hypotheses[0].note === "拿到会话",
      "op=hypothesis_update 改状态后计数同步", afterUpdate.counts);

    let missingHyp = null;
    try { store.updateHypothesis(id, 999999, { status: "refuted" }); } catch (e) { missingHyp = String(e.message || e); }
    check(missingHyp !== null && /not found/.test(missingHyp), "更新不存在的假设显式报错", missingHyp);

    /* 死指令闸门：pe-rules 里点名的每个 redteam_* 工具都必须在 tools.js 里真的注册。
       用集合比对而不是 includes()——前者是「名字集合是否被覆盖」，后者只是查字符串。 */
    const toolsSrc = fs.readFileSync(path.join(PKG, "lib/redteam/tools.js"), "utf8");
    const rulesSrc = fs.readFileSync(path.join(PKG, "lib/pe-rules.mjs"), "utf8");
    const registered = new Set([...toolsSrc.matchAll(/name: '(redteam_[a-z_]+)'/g)].map((m) => m[1]));
    const referenced = new Set([...rulesSrc.matchAll(/\b(redteam_[a-z_]+)\b/g)].map((m) => m[1]));
    const dead = [...referenced].filter((n) => !registered.has(n));
    check(registered.has("redteam_plan"), "redteam_plan 工具已注册", [...registered].filter((n) => n === "redteam_plan"));
    check(dead.length === 0, "pe-rules 提到的工具全部真实存在（无死指令）", dead);
    store.close();
  }
} finally {
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${passed} 通过 / ${failed} 失败`);
process.exitCode = failed ? 1 : 0;
