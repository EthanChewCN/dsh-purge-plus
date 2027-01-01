#!/usr/bin/env node
// [dsh-purge-plus] R38 P2 回归：本轮修掉的「静默出错」类缺陷的行为断言。
//
// 这一批的共同点是「错了也不报」：
//   1) 订阅里一个节点的名字带非法百分号编码 → 整批导入抛异常，返回的是崩溃不是警告；
//   2) 会话 id 只在**一个根**内唯一，两个靶标各有一个 agent-1 时任务板串场；
//   3) `team/mode` 写入失败也把会话记进 checked，于是永远不再重试；
//   4) `listHostFindings` 的 total 是「这一页的条数」，60 条发现按 limit=50 查会报 50。
// 全部用「真跑一遍、看可观察结果」的判据，不查源码里有没有某个字符串。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

let passed = 0;
let failed = 0;
const ok = (s) => { passed += 1; console.log(`  ✓ ${s}`); };
const bad = (s) => { failed += 1; console.error(`  ✗ ${s}`); };
const eq = (got, want, label) => (got === want ? ok(label) : bad(`${label}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`));

// ── [1] 订阅解析：坏名字不该让整批导入失败 ─────────────────────────
console.log("[1] 代理订阅：非法百分号编码降级为原串");
{
  const { parseProxyConfig } = await import(path.join(PKG, "lib", "redteam", "proxy-parse.js"));
  const raw = [
    "ss://YWVzLTI1Ni1nY206cGFzcw==@1.2.3.4:8388#%E6%AD%A3%E5%B8%B8%E5%90%8D",
    "ss://YWVzLTI1Ni1nY206cGFzcw==@5.6.7.8:8388#100%",
  ].join("\n");
  let out = null;
  let threw = null;
  try {
    out = parseProxyConfig(raw);
  } catch (e) {
    threw = e;
  }
  eq(threw, null, "一个节点名带非法编码时，整批导入不抛异常");
  const list = (out && out.candidates) || [];
  eq(list.length, 2, "两条都进来了（坏名字那条不是被整条丢掉）");
  const names = list.map((p) => p.name);
  ok(`名字都解出来了：${JSON.stringify(names)}`);
  names.some((n) => String(n).includes("100%"))
    ? ok("解不开的那条保留原始串（100%）")
    : bad(`解不开的名字没有保留原串：${JSON.stringify(names)}`);
}

// ── [2] 任务板：同一 ownerId 在两个根下不串场 ──────────────────────
console.log("[2] 任务板：会话 id 只在单个根内唯一");
{
  const { boardBySession } = await import(path.join(PKG, "lib", "redteam", "ticket-stage.js"));
  const mk = (id, root, ownerId, status) => ({
    id, ownerId, status, root,
    createdAt: 1, updatedAt: 1,
  });
  const tasks = [
    mk("t1", "eng-a", "agent-1", "in_progress"),
    mk("t2", "eng-b", "agent-1", "pending"),
  ];
  const conflicts = [];
  const out = boardBySession(tasks, new Map(), {
    now: 2,
    onConflict: (owner, a, b) => conflicts.push([owner, a, b]),
  });
  eq(out.size, 1, "同一个 ownerId 只输出一条（不会出现两个 agent-1 抢一个槽）");
  eq(conflicts.length, 1, "撞车被报出来（不静默丢另一个根）");

  const scoped = boardBySession(tasks, new Map(), { now: 2, root: "eng-b" });
  const entry = scoped.get("agent-1");
  eq(entry && entry.task && entry.task.id, "t2", "指定 root 时取的是该根下的任务");

  const scopedA = boardBySession(tasks, new Map(), { now: 2, root: "eng-a" });
  eq(scopedA.get("agent-1").task.id, "t1", "换一个 root 取到另一条");
}

// ── [3] team/mode：写失败不钉死，下一轮还会重试 ────────────────────
console.log("[3] team/mode：append 失败不记 checked");
{
  const { ensureRedteamTeamMode, forgetTeamModeCheck } = await import(path.join(PKG, "lib", "redteam", "team-mode.js"));
  let attempts = 0;
  let fail = true;
  const session = {
    header: { agentPreset: "redteam", delegationDepth: 0 },
    append(type) {
      attempts += 1;
      if (fail) throw new Error("磁盘满");
      this.events.push({ type });
    },
    events: [],
  };
  forgetTeamModeCheck(session);
  eq(ensureRedteamTeamMode(session, () => true), "error", "第一次写入失败 → error");
  fail = false;
  const second = ensureRedteamTeamMode(session, () => true);
  eq(second, "enabled", "第二次重试成功（失败没有把它钉成 skip-already）");
  eq(attempts, 2, "确实写了两次，不是一次就放弃");
  eq(ensureRedteamTeamMode(session, () => true), "skip-already", "成功之后才钉死");
}

// ── [4] 主机发现的 total 是总数不是页长 ────────────────────────────
console.log("[4] 覆盖度：listHostFindings 的 total");
{
  const { RedteamStore } = await import(path.join(PKG, "lib", "redteam", "store-core.js"));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "r38-cov-"));
  try {
    const store = new RedteamStore(tmp);
    const eng = store.openEngagement("r38", ["10.0.0.0/8"]);
    const id = eng.id || eng.engagement || (eng.engagement && eng.engagement.id);
    const gid = typeof id === "string" ? id : String(id);
    store.importBundle(gid, { assets: [{ ip: "10.0.0.1" }] });
    const assetRow = store.db(gid).prepare("SELECT id FROM asset LIMIT 1").get();
    const assetId = assetRow && assetRow.id;
    for (let i = 0; i < 60; i += 1) {
      store.addHostFinding(gid, {
        asset_id: assetId, kind: "file", title: `发现 ${i}`, detail: "x", created_by: "r38",
      });
    }
    const page = store.listHostFindings(gid, { limit: 50 });
    eq(page.findings.length, 50, "一页给 50 条");
    eq(page.total, 60, "total 是过滤后的总数（不是这一页的条数）");
    eq(page.truncated, true, "截断被标出来");
    const all = store.listHostFindings(gid, { limit: 200 });
    eq(all.total, 60, "放大 limit 后 total 不变");
    eq(all.truncated, false, "没截断时 truncated=false");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

console.log(`\n${passed} 通过 / ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
