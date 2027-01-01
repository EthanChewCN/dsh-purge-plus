#!/usr/bin/env node
// [dsh-purge-plus] R23 审计修复回归：五条「没做到，但返回体说做到了」。
//
// 为什么这五条必须用行为断言而不是「那行在不在」：
//   它们的共同形态就是「静默」——不抛错、返回 ok:true、字段看起来正常。
//   grep 只能证明我写了某行，不能证明那行改变了结果。所以这里全部真跑：
//   真建靶标、真写库、真造目录树、真放软链。
//
//   [1] cleanup 分发层按 action 分流（过去 add/update 被当成 list 吞掉，还回 cleared:true）
//   [2] 自建得分点缺省字段保持原值（过去一次「只改名」就把分值清零）
//   [3] 当前靶标指针存在但目标库不在 → 返回 undefined，不静默换成别的靶标
//   [4] 模板索引跳过点目录（.github/workflows 的 CI 文件不该被当 nuclei 模板）
//   [5] 软链形态的技能在红队分支也要被认出来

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

if (!fs.existsSync(path.join(PKG, "lib/redteam/store-core.js"))) {
  console.error("✗ 找不到构建产物，先跑 node scripts/build.mjs");
  process.exit(1);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "r23-audit-"));
const prevHome = process.env.DSH_HOME;
process.env.DSH_HOME = TMP;
process.on("exit", () => {
  if (prevHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = prevHome;
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

const { dispatch, RedteamStore } = await import(path.join(PKG, "lib/redteam", "store-core.js"));

const newStore = (name) => {
  const root = path.join(TMP, name);
  fs.mkdirSync(root, { recursive: true });
  return new RedteamStore(root);
};
const openEng = (store, name) => {
  const r = store.openEngagement(name, name);
  return r.engagement_id ?? r.id;
};

/* ── [1] cleanup 分发层按 action 分流 ─────────────────────────────────── */
section("[1] cleanup：action=add/update 必须真的写，不能退化成 list");

{
  const store = newStore("cleanup");
  const id = openEng(store, "alpha");

  /* 空表时 list 会说 cleared:true —— 这本身是对的（没东西要清）。
     问题在于过去 action=add 也走这一支：什么都没写，却回了 cleared:true。 */
  const before = dispatch(store, { op: "cleanup", engagement: id });
  ok(before.cleared === true && before.total === 0, "空表 list：cleared=true、total=0（基线）");

  const added = dispatch(store, {
    op: "cleanup", engagement: id, action: "add",
    kind: "file", title: "删掉 /tmp/probe", target: "10.0.0.1", location: "/tmp/probe",
  });
  ok(added.ok === true, "action=add 返回 ok", added.ok);
  ok(typeof added.cleanup_id === "number" && added.cleanup_id > 0, "action=add 返回 cleanup_id", added.cleanup_id);
  ok(added.cleared === undefined, "action=add 的响应里没有 cleared 字段（不是 list 的形状）", added.cleared);

  const listed = dispatch(store, { op: "cleanup", engagement: id });
  ok(listed.total === 1, "add 之后 list 真的能数到 1 条", listed.total);
  ok(listed.cleared === false, "add 之后 cleared=false（有 open 项）", listed.cleared);
  ok(listed.items?.[0]?.title === "删掉 /tmp/probe", "落库的 title 正确", listed.items?.[0]?.title);

  const upd = dispatch(store, {
    op: "cleanup", engagement: id, action: "update", id: added.cleanup_id, status: "done",
  });
  ok(upd.ok === true && upd.cleanup?.status === "done", "action=update 改到 done", upd.cleanup?.status);
  /* 关键：只改 status 时其余字段不能被写成 NULL —— 这是 R19 修过、这里再守一次。 */
  ok(upd.cleanup?.title === "删掉 /tmp/probe", "update 只改 status 时 title 保持原值", upd.cleanup?.title);
  ok(upd.cleanup?.target === "10.0.0.1", "update 只改 status 时 target 保持原值", upd.cleanup?.target);

  const noId = dispatch(store, { op: "cleanup", engagement: id, action: "update" });
  ok(noId.ok === false && /id/.test(String(noId.error)), "action=update 缺 id 明确报错", noId.error);

  const bogus = dispatch(store, { op: "cleanup", engagement: id, action: "remove" });
  ok(bogus.ok === false && /list\/add\/update/.test(String(bogus.error)),
    "未知 action 明确报错，不静默当 list", bogus.error);
}

/* ── [2] 自建得分点：缺省字段保持原值 ─────────────────────────────────── */
section("[2] saveScorePoint：没给的字段不能被写成 0 / NULL / 启用");

{
  const store = newStore("score");
  const id = openEng(store, "beta");

  const made = store.saveScorePoint(id, {
    name: "自建点", category: "漏洞", points: 40, description: "说明", enabled: true,
  });
  const pid = made.id;
  ok(typeof pid === "number", "建出得分点", pid);

  /* 只改名字：points / category / description / enabled 都不给。 */
  const renamed = store.saveScorePoint(id, { id: pid, name: "自建点改名" });
  ok(renamed.points === 40, "只改名字后分值仍是 40（不是 0）", renamed.points);

  const row = store.db(id)
    .prepare("SELECT name, category, points, description, enabled FROM score_point WHERE id = ?")
    .get(pid);
  ok(row.name === "自建点改名", "名字被改了", row.name);
  ok(row.category === "漏洞", "category 保持原值", row.category);
  ok(Number(row.points) === 40, "points 保持原值", row.points);
  ok(row.description === "说明", "description 保持原值", row.description);
  ok(Number(row.enabled) === 1, "enabled 保持原值（1）", row.enabled);

  /* 只切启用：其余同样不能动。 */
  const disabled = store.saveScorePoint(id, { id: pid, name: "自建点改名", enabled: false });
  ok(disabled.points === 40, "只切启用后分值仍是 40", disabled.points);
  const row2 = store.db(id).prepare("SELECT enabled, category FROM score_point WHERE id = ?").get(pid);
  ok(Number(row2.enabled) === 0, "enabled 被切成 0", row2.enabled);
  ok(row2.category === "漏洞", "切启用不影响 category", row2.category);

  /* 停用之后只改名：必须仍然是停用状态。
     没有这一条，「缺省 enabled 强制成 1」的回归就测不出来 —— 上面那个点初始是启用的，
     强制成 1 和保留原值的结果一样。 */
  const renamed2 = store.saveScorePoint(id, { id: pid, name: "自建点再改名" });
  ok(renamed2.points === 40, "停用后改名：分值仍 40", renamed2.points);
  const row3 = store.db(id).prepare("SELECT enabled FROM score_point WHERE id = ?").get(pid);
  ok(Number(row3.enabled) === 0, "停用后改名：enabled 仍是 0（不被强制回 1）", row3.enabled);

  /* 显式给 0 分是合法操作，不能被「保留原值」吞掉。 */
  const zero = store.saveScorePoint(id, { id: pid, name: "自建点改名", points: 0 });
  ok(zero.points === 0, "显式传 points:0 生效（0 是有效值，不是「没给」）", zero.points);

  /* 非数字仍要拒绝（R19-15 的契约不能被这条修法弄丢）。 */
  let threw = false;
  try { store.saveScorePoint(id, { id: pid, name: "自建点改名", points: "abc" }) } catch { threw = true }
  ok(threw, "points 非数字仍抛错");
}

/* ── [3] 当前靶标：指针存在就只认指针 ─────────────────────────────────── */
section("[3] activeEngagementId：目标库不在时不静默漂移");

{
  const store = newStore("active");
  const aid = openEng(store, "alpha");
  const bid = openEng(store, "beta");
  ok(aid !== bid, "两个靶标 id 不同", { aid, bid });

  store.setActiveEngagement(aid);
  ok(store.activeEngagementId() === aid, "指针正常时返回 alpha", store.activeEngagementId());

  /* 把 alpha 的库删掉，指针仍指向它。 */
  fs.rmSync(store.dbPathOf(aid), { force: true });
  const drifted = store.activeEngagementId();
  ok(drifted === undefined, "指针目标缺失 → undefined（不换成 beta）", drifted);
  ok(drifted !== bid, "没有静默漂移到 beta");

  /* 指针文件本身不存在时才允许回退。 */
  fs.rmSync(store.currentPath(), { force: true });
  const fallback = store.activeEngagementId();
  ok(fallback === bid, "无指针文件 → 回退到现存靶标", fallback);
}

/* ── [4] 模板索引跳过点目录 ───────────────────────────────────────────── */
section("[4] nuclei 模板索引：.github 之类的点目录不进索引");

{
  const store = newStore("templates");
  const tdir = path.join(store.root, "toolkit", "nuclei-templates");
  fs.mkdirSync(path.join(tdir, ".github", "workflows"), { recursive: true });
  fs.mkdirSync(path.join(tdir, "http"), { recursive: true });
  /* CI 文件自带顶层 id: 行 —— 旧实现只按 ^id: 判，于是把它当模板。 */
  fs.writeFileSync(path.join(tdir, ".github", "workflows", "ci.yml"),
    "name: CI\nid: template-sign\non: push\n");
  fs.writeFileSync(path.join(tdir, "http", "real.yaml"),
    "id: real-template\ninfo:\n  name: Real Template\n  severity: high\n");

  ok(store.nucleiTemplatesDir() === tdir, "模板目录解析到临时树", store.nucleiTemplatesDir());

  const all = store.searchTemplates("", 50);
  ok(all.total === 1, "索引里只有 1 条真模板", all.total);
  ok(!all.items.some((i) => String(i.path).startsWith(".")),
    "索引里没有点目录条目", all.items.map((i) => i.path));

  const ci = store.searchTemplates("template-sign", 50);
  ok(ci.matched === 0, "按 CI 文件名搜不到（不再污染决策）", ci.matched);
}

/* ── [5] 软链技能 ─────────────────────────────────────────────────────── */
section("[5] 软链形态的技能在红队分支也要被认出来");

{
  const home = path.join(TMP, "skills-home");
  const real = path.join(TMP, "skills-real");
  fs.mkdirSync(path.join(home, "redteam", "skills"), { recursive: true });
  fs.mkdirSync(path.join(real, "linked-skill"), { recursive: true });
  fs.writeFileSync(path.join(real, "linked-skill", "SKILL.md"), "# 软链技能\n\n正文\n");
  fs.symlinkSync(path.join(real, "linked-skill"), path.join(home, "redteam", "skills", "linked-skill"));

  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const mod = await import(path.join(PKG, "lib/redteam", "skill-availability.js"));
  const summaries = mod.bundledSkillSummaries();
  if (prev === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = prev;

  const names = summaries.map((s) => s.name);
  ok(names.includes("linked-skill"), "软链目录形态的技能被列出", names.filter((n) => n.includes("linked")));
  const hit = summaries.find((s) => s.name === "linked-skill");
  /* 摘要里标题落在 description（不是 title），照实际结构断言。 */
  ok(hit?.description === "软链技能", "读到 SKILL.md 的标题", hit?.description);

  /* 死链不能让它抛错，也不能算成技能。 */
  const home2 = path.join(TMP, "skills-dead");
  fs.mkdirSync(path.join(home2, "redteam", "skills"), { recursive: true });
  fs.symlinkSync(path.join(TMP, "does-not-exist"), path.join(home2, "redteam", "skills", "dead-skill"));
  const prev2 = process.env.DSH_HOME;
  process.env.DSH_HOME = home2;
  let threw = false;
  let deadNames = [];
  try { deadNames = mod.bundledSkillSummaries().map((s) => s.name) } catch { threw = true }
  if (prev2 === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = prev2;
  ok(!threw, "死链不抛错");
  ok(!deadNames.includes("dead-skill"), "死链不算技能", deadNames.filter((n) => n.includes("dead")));
}

console.log(`\nR23 审计修复回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
