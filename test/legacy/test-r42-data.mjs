#!/usr/bin/env node
// R42 数据层审计修复回归（0.1.422）：D1–D7 高危 + D9–D13/D15/D17 可复现项。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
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
const { RedteamStore, dispatchAsync } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { fillTemplate } = await import(path.join(PKG, "lib/redteam/report-replay.js"));
const { ipToInt, scopeOfIp } = await import(path.join(PKG, "lib/redteam/ip-utils.js"));
const { createHash } = await import("node:crypto");

function freshStore(prefix) {
  const root = tmp(prefix);
  const store = new RedteamStore(root);
  const eng = store.openEngagement("R42 Data Target", "10.0.0.0/8", { bindCurrent: false });
  const id = eng.id;
  const db = store.db(id);
  const ar = db.prepare("INSERT INTO asset(segment_cidr, ip, ip_int, first_seen, last_seen, discovered_at, scope) VALUES(?,?,?,?,?,?,?)")
    .run("10.0.0.0/24", "10.0.0.5", null, "2026-01-01", "2026-01-01", "2026-01-01", "internal");
  return { root, store, id, db, assetId: Number(ar.lastInsertRowid), close: () => { try { store.close(); } catch {} rm(root); } };
}

section("[1] D1 scoreReport 不再默认 LIMIT 500 截断总分");
{
  const t = freshStore("r42-d1-");
  try {
    const cp = t.store.saveScorePoint(t.id, { code: "bulk-point", name: "Bulk", points: 10 });
    for (let i = 0; i < 520; i += 1) {
      t.db.prepare("INSERT INTO score_hit(point_id, asset_id, target, evidence, self_created, port, recorded_at, points, multiplier) VALUES(?,?,?,?,?,?,?,?,?)")
        .run(cp.id, t.assetId, "10.0.0." + (i % 250) + ":" + (1000 + i), "bulk " + i, 0, 1000 + i, "2026-01-01T00:00:" + String(i).padStart(2, "0") + ".000Z", 10, 1);
    }
    const board = t.store.listScorePoints(t.id);
    const rep = t.store.scoreReport(t.id);
    eq(board.summary.achievedPoints, 5200, "面板总分 5200");
    eq(rep.summary.points, 5200, "报告总分不再截断为 5000");
    eq(rep.summary.count, 520, "报告计入全部 520 条命中");
  } finally { t.close(); }
}

section("[2] D2 addShot 同名不覆盖已登记证据");
{
  const t = freshStore("r42-d2-");
  try {
    const png1 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("FIRST")]);
    const png2 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("SECOND-DIFFERENT")]);
    const s1 = t.store.addShot(t.id, { data_base64: png1.toString("base64"), file: "evidence.png", label: "first", asset_id: t.assetId });
    let err = null;
    try { t.store.addShot(t.id, { data_base64: png2.toString("base64"), file: "evidence.png", label: "second", asset_id: t.assetId }); } catch (e) { err = e; }
    ok(err && /already exists/.test(err.message), "同名证据第二次登记被拒绝", err && err.message);
    const row = t.db.prepare("SELECT file, bytes, sha256 FROM shot WHERE id = ?").get(s1.id);
    const disk = fs.readFileSync(path.join(t.store.shotsDirOf(t.id), "evidence.png"));
    eq(disk.toString("base64"), png1.toString("base64"), "磁盘证据仍为第一次登记的字节");
    eq(createHash("sha256").update(disk).digest("hex"), row.sha256, "库内 sha256 与磁盘一致");
  } finally { t.close(); }
}

section("[3] D3 savePoc path 不得越出 pocs 根");
{
  const t = freshStore("r42-d3-");
  try {
    const outside = path.join(t.root, "OUTSIDE-SECRET.txt");
    fs.writeFileSync(outside, "TOP-SECRET-OUTSIDE-POCS\n", "utf8");
    for (const p of ["../../OUTSIDE-SECRET.txt", outside]) {
      let err = null;
      try { t.store.savePoc({ title: "Path probe", code: "path-probe", path: p }); } catch (e) { err = e; }
      ok(err && /outside allowed roots|path outside/.test(err.message), "越界 path 被拒绝：" + (p === outside ? "绝对路径" : "相对路径"), err && err.message);
    }
    ok(!t.store.getPoc("path-probe"), "越界读取不会写入知识库");
  } finally { t.close(); }
}

section("[4] D4 旧得分存档失败时不删除命中/得分点");
{
  const t = freshStore("r42-d4-");
  try {
    const lp = t.store.saveScorePoint(t.id, { code: "old-webshell", name: "Old WebShell", points: 50 });
    t.store.addScoreHit(t.id, { code: "old-webshell", points: 50, evidence: "legacy hit", target: "10.0.0.9:80", asset_id: t.assetId });
    t.db.prepare("UPDATE score_point SET legacy=1, builtin=1 WHERE id=?").run(lp.id);
    const runs = path.join(t.store.dirOf(t.id), "runs");
    fs.rmSync(runs, { recursive: true, force: true });
    fs.writeFileSync(runs, "not a directory");
    const before = t.db.prepare("SELECT COUNT(*) n FROM score_hit WHERE point_id=?").get(lp.id).n;
    const seeded = t.store.seedScorePoints(t.id);
    const after = t.db.prepare("SELECT COUNT(*) n FROM score_hit WHERE point_id=?").get(lp.id).n;
    const point = t.db.prepare("SELECT COUNT(*) n FROM score_point WHERE id=?").get(lp.id).n;
    eq(seeded.archiveFailed, true, "存档失败如实标记 archiveFailed");
    eq(seeded.purged, false, "存档失败时不报告已清理");
    ok(before === 1 && after === 1 && point === 1, "命中与得分点均保留", { before, after, point, seeded });
  } finally { t.close(); }
}

section("[5] D5 多进程并发 updateAssetTest 不丢更新");
{
  const t = freshStore("r42-d5-");
  try {
    const worker = path.join(t.root, "worker.mjs");
    fs.writeFileSync(worker, [
      "import { RedteamStore } from " + JSON.stringify(path.join(PKG, "lib/redteam/store-core.js")) + ";",
      "const [root, id, assetId, tag, n] = process.argv.slice(2);",
      "const store = new RedteamStore(root);",
      "for (let i = 0; i < Number(n); i += 1) store.updateAssetTest(id, { asset_id: Number(assetId), test: tag + '-' + i, blocked: true });",
      "store.close();",
    ].join("\n"), "utf8");
    const runWorker = (tag) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [worker, t.root, t.id, String(t.assetId), tag, "60"], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => { err += d; });
      child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(tag + " exit " + code + ": " + err)));
    });
    await Promise.all([runWorker("A"), runWorker("B")]);
    const row = t.db.prepare("SELECT test_notes, blocked_count FROM asset WHERE id=?").get(t.assetId);
    const lines = String(row.test_notes || "").split("\n").filter(Boolean);
    eq(lines.length, 120, "120 条测试记录全部保留");
    eq(Number(row.blocked_count), 120, "blocked_count 累加到 120");
  } finally { t.close(); }
}

section("[6] D6/D7 不存在或停用得分点不得假计分/参与封顶");
{
  const t = freshStore("r42-d67-");
  try {
    let err = null;
    try { t.store.addScoreHit(t.id, { point_id: 999999, evidence: "ghost point", asset_id: t.assetId, target: "10.0.0.1:80" }); } catch (e) { err = e; }
    ok(err && /score point not found/.test(err.message), "不存在 point_id 明确报错", err && err.message);
    const a = t.store.saveScorePoint(t.id, { code: "custom-a", name: "A", points: 100 });
    const b = t.store.saveScorePoint(t.id, { code: "custom-b", name: "B", points: 10 });
    t.db.prepare("UPDATE score_point SET rule=99, cap=0, dedup_scope='service' WHERE id IN (?,?)").run(a.id, b.id);
    t.store.saveScorePoint(t.id, { id: a.id, enabled: false });
    const h1 = t.store.addScoreHit(t.id, { code: "custom-a", points: 100, evidence: "A hit", target: "10.0.0.77:8080", asset_id: t.assetId });
    const h2 = t.store.addScoreHit(t.id, { code: "custom-b", points: 10, evidence: "B hit", target: "10.0.0.77:8080", asset_id: t.assetId });
    eq(h1.counted, false, "对停用点记分 counted=false");
    eq(h2.counted, true, "启用点仍计分");
    const board = t.store.listScorePoints(t.id);
    const report = t.store.scoreReport(t.id, { limit: 2000 });
    eq(board.summary.achievedPoints, 10, "停用点不压掉启用点的 10 分（面板）");
    eq(report.summary.points, 10, "停用点不压掉启用点的 10 分（报告）");
  } finally { t.close(); }
}

section("[7] D10/D11/D12/D13/D15/D17 中低危修复");
{
  const t = freshStore("r42-misc-");
  try {
    const ws1 = t.store.addWebshell(t.id, { url: "http://10.0.0.5/s.aspx", pass_key: "k", status: "offline" });
    const ws2 = t.store.addWebshell(t.id, { url: "http://10.0.0.5/s.aspx", pass_key: "k", note: "recheck" });
    eq(ws2.updated, true, "重复 WebShell 更新成功");
    eq(t.db.prepare("SELECT status FROM webshell WHERE id=?").get(ws1.id).status, "offline", "不带 status 时保留 offline");
    const v = t.store.addVuln(t.id, { asset_id: t.assetId, title: "V", status: "candidate" });
    let e1 = null;
    try { t.store.addVuln(t.id, { asset_id: t.assetId, title: "V", status: "pwned" }); } catch (e) { e1 = e; }
    ok(e1 && /status 非法/.test(e1.message), "addVuln 更新路径拒绝非法 status", e1 && e1.message);
    let e2 = null;
    try { t.store.updateVuln(t.id, v.id, { status: "pwned" }); } catch (e) { e2 = e; }
    ok(e2 && /status 非法/.test(e2.message), "updateVuln 拒绝非法 status", e2 && e2.message);
    const sp = t.store.saveScorePoint(t.id, { code: "toggle-me", name: "Toggle Me", points: 5 });
    const sp2 = t.store.saveScorePoint(t.id, { id: sp.id, enabled: false });
    eq(sp2.points, 5, "自建点只切启用保留原分值");
    const builtin = t.db.prepare("SELECT id FROM score_point WHERE builtin=1 LIMIT 1").get();
    if (builtin) {
      t.db.prepare("UPDATE score_point SET enabled=0 WHERE id=?").run(builtin.id);
      t.store.saveScorePoint(t.id, { id: builtin.id, sort_order: 7 });
      eq(t.db.prepare("SELECT enabled FROM score_point WHERE id=?").get(builtin.id).enabled, 0, "内置点只改 sort_order 不重新启用");
    }
    let e3 = null;
    try { t.store.saveScorePoint(t.id, { code: "neg", name: "Neg", points: -500 }); } catch (e) { e3 = e; }
    ok(e3 && /不能为负数/.test(e3.message), "自建得分点拒绝负分", e3 && e3.message);
    const filled = fillTemplate("mysql -u <user> -p<pass>", { user: "root", pass: "p$&x$$y$'z" });
    eq(filled.cmd, "mysql -u root -pp$&x$$y$'z", "密码中的 $&/$$/$' 原样保留");
    eq(filled.remaining.length, 0, "占位符全部替换");
    eq(scopeOfIp("::1"), "internal", "::1 判为内网");
    eq(scopeOfIp("10.999.1.1"), "external", "非法 IPv4 八位组不判内网");
    eq(ipToInt("999.999.999.999"), null, "非法 IPv4 不生成整数排序键");
  } finally { t.close(); }
}

section("[8] Safe 覆盖审计修复：KEV 摘要同源 / attentionAck 子会话解析");
{
  const root = tmp("r42-kev-");
  try {
    const store = new RedteamStore(root);
    fs.mkdirSync(path.join(root, "intel"), { recursive: true });
    fs.writeFileSync(path.join(root, "intel", "kev.json"), JSON.stringify({ fetched_at: new Date().toISOString(), count: 1, items: [{ cve: "CVE-2024-0001" }] }), "utf8");
    const st = store.intelStatus();
    ok(st.kev.available === true && st.kev.count === 1, "intelStatus 认 items[] 形状的 intel/kev.json", st.kev);
    fs.rmSync(path.join(root, "intel"), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, "kb"), { recursive: true });
    fs.writeFileSync(path.join(root, "kb", "cve-kev.json"), JSON.stringify({ vulnerabilities: [{ cveID: "CVE-2024-0002" }] }), "utf8");
    const st2 = store.intelStatus();
    ok(st2.kev.available === true && st2.kev.count === 1, "intelStatus 认旧路径 kb/cve-kev.json", st2.kev);
    store.close();
  } finally { rm(root); }
}
{
  const t = freshStore("r42-ack-");
  try {
    const b = t.store.openEngagement("B 单位", "10.0.0.0/8", { bindCurrent: false });
    t.store.setSessionBinding("root-2", b.id, "B");
    t.store.recordAgentReport(b.id, { session_id: "child-of-root-2", role: "recon", status: "blocked", blocked_reason: "等凭据" });
    const before = t.store.attentionQueue(b.id);
    ok(before.items.length === 1, "子会话报告进入 B 的等待队列", before);
    const ack = await dispatchAsync(t.store, { op: "attentionAck", session: "child-of-root-2", session_id: "child-of-root-2", resolveRoot: (s) => s === "child-of-root-2" ? "root-2" : s });
    ok(ack.ok === true && ack.engagement === b.id && ack.acknowledged === 1, "attentionAck 通过子会话解析到根绑定并确认", ack);
    eq(t.store.attentionQueue(b.id).items.length, 0, "B 的等待队列已清空");
  } finally { t.close(); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
