#!/usr/bin/env node
// [dsh-purge-plus] 0.1.425 回归：靶标归档兼容别名、持久绑定清理与资源徽章点名。
// 旧 deleteEngagement 统一委托 Community 1.8.18 的 manageEngagements(archive)，
// 不再产生新的 .trash 条目；归档结果可在「管理靶标」中恢复或确认后永久删除。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "..", "dist", "build", "package")
  : path.join(HERE, "..", "..");

const MOD = path.join(PKG, "lib", "redteam", "store-core.js");
if (!fs.existsSync(MOD)) {
  console.error("dist/build/package 不存在，先跑 node scripts/build.mjs");
  process.exit(1);
}
const { RedteamStore, dispatch } = await import(pathToFileURL(MOD).href);

let pass = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass += 1; return; }
  fails.push(name + (extra === undefined ? "" : " → " + JSON.stringify(extra)));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "engdel-"));
const store = new RedteamStore(tmp);

/* ── 1. 删除别名 = 归档到 archived-engagements，不是 rm ───────── */
const a = store.openEngagement("靶标甲", ["10.0.0.0/24"]).id
const b = store.openEngagement("靶标乙", ["10.1.0.0/24"]).id
ok(fs.existsSync(path.join(tmp, "engagements", b)), "归档前靶标乙目录存在")
const del = store.deleteEngagement(b)
ok(del.ok === true && del.archived === true, "deleteEngagement 委托归档成功", del)
ok(!fs.existsSync(path.join(tmp, "engagements", b)), "活动目录已移入归档")
ok(fs.existsSync(path.join(tmp, ".trash")) === false, "不再写入旧 .trash")
const archiveRoot = path.join(tmp, "archived-engagements")
const archivedDirs = fs.readdirSync(archiveRoot)
ok(archivedDirs.length === 1, "archived-engagements 有一条归档", archivedDirs)
ok(archivedDirs.some((token) => fs.existsSync(path.join(archiveRoot, token, b, "assets.db"))), "归档保留 assets.db")
const listedArchive = store.manageEngagements({ action: "list" })
ok(listedArchive.archived.length === 1 && listedArchive.archived[0].id === b, "manageEngagements list 可见归档", listedArchive.archived)
ok(store.listEngagements().map((e) => e.id).join(",") === a, "活动清单只剩靶标甲", store.listEngagements().map((e) => e.id))

/* ── 2. 恢复：正式 restore 接口恢复，名称不丢 ─────────────────── */
const c = store.openEngagement("靶标丙", []).id
const delC = store.deleteEngagement(c)
ok(delC.ok === true, "靶标丙归档")
const cEntry = store.manageEngagements({ action: "list" }).archived.find((x) => x.id === c)
ok(!!cEntry && cEntry.token, "归档列表返回可恢复 token")
store.manageEngagements({ action: "restore", id: c, token: cEntry.token, created_at: cEntry.created_at })
const back = store.listEngagements().find((e) => e.id === c)
ok(!!back, "restore 后回到活动清单")
ok(back && back.name === "靶标丙", "恢复后名字没丢", back && back.name)
ok(fs.existsSync(path.join(tmp, "engagements", c, "assets.db")), "恢复后数据库回到活动目录")
ok(store.manageEngagements({ action: "list" }).archived.every((x) => x.id !== c), "恢复后归档列表不再含该项")

/* ── 3. 持久会话绑定被清掉 ────────────────────────────────── */
const d = store.openEngagement("靶标丁", []).id
ok(store.setSessionBinding("sess-1", d, "靶标丁") === true, "先绑上")
ok(store.setSessionBinding("sess-2", a, "靶标甲") === true, "另一条绑到活靶标")
ok(store.sessionBinding("sess-1") === d, "绑定读得回来")
const delD = store.deleteEngagement(d)
ok(delD.unbound === 1, "报告解绑 1 条", delD)
ok(store.sessionBinding("sess-1") === undefined, "绑定已清（不会指向已归档靶标）")
ok(store.sessionBinding("sess-2") === a, "无关绑定不受影响")

/* ── 4. 当前指针被清掉 ────────────────────────────────────── */
const e = store.openEngagement("靶标戊", []).id
store.setActiveEngagement(e)
ok(store.activeEngagementId() === e, "指针指向靶标戊")
const delE = store.deleteEngagement(e)
ok(delE.ok === true && delE.current_cleared === true, "报告清了指针", delE)
ok(!fs.existsSync(path.join(tmp, "current")), "current 文件已删")
const nowActive = store.activeEngagementId()
ok(nowActive !== e && !!nowActive, "指针回退到还存在的靶标", nowActive)

/* ── 5. 使用中拒绝归档，不移动数据 ─────────────────────────── */
const h = store.openEngagement("靶标庚", []).id
const prevInUse = store.engagementInUse
store.engagementInUse = (id) => id === h
const busy = store.deleteEngagement(h)
ok(busy.ok === false && /绑定|任务/.test(busy.error), "使用中拒绝归档并保留目录", busy)
ok(fs.existsSync(path.join(tmp, "engagements", h, "assets.db")), "拒绝后数据库仍在原处")
store.engagementInUse = prevInUse

/* ── 6. 不存在的靶标：明确报错，不静默成功 ──────────────────── */
const missing = store.deleteEngagement("根本没有这个靶标")
ok(missing.ok === false && /not found/.test(missing.error), "不存在时报 not found", missing)
const again = store.deleteEngagement(b)
ok(again.ok === false && /not found/.test(again.error), "重复删除报 not found", again)
const empty = store.deleteEngagement("")
ok(empty.ok === false && /需要靶标 id/.test(empty.error), "空 id 被拒", empty)

/* ── 7. op 层：没有 confirm 不许删；确认后走归档 ───────────── */
const g = store.openEngagement("靶标己", []).id
const noConfirm = dispatch(store, { op: "deleteEngagement", engagement: g })
ok(noConfirm.ok === false && /confirm/.test(noConfirm.error), "缺 confirm 被拒", noConfirm)
ok(fs.existsSync(path.join(tmp, "engagements", g)), "被拒时目录没动")
const withConfirm = dispatch(store, { op: "deleteEngagement", engagement: g, confirm: true })
ok(withConfirm.ok === true && withConfirm.archived === true, "带 confirm 才归档", withConfirm)
const noId = dispatch(store, { op: "deleteEngagement" })
ok(noId.ok === false && /需要 engagement/.test(noId.error), "缺 engagement 被拒", noId)

/* ── 8. 彻底删除：确认名称必须完全一致 ───────────────────── */
const f = store.openEngagement("靶标辛", []).id
const archivedF = store.deleteEngagement(f)
ok(archivedF.ok === true, "靶标辛归档")
const fEntry = store.manageEngagements({ action: "list" }).archived.find((x) => x.id === f)
let wrongRejected = false
try {
  store.manageEngagements({ action: "delete", id: f, token: fEntry.token, created_at: fEntry.created_at, confirmName: "错误名称" })
} catch (error) {
  wrongRejected = /确认名称/.test(String(error && error.message || error))
}
ok(wrongRejected, "彻底删除拒绝不一致的确认名称")
ok(fs.existsSync(path.join(archiveRoot, fEntry.token, f, "assets.db")), "拒绝后归档数据仍在")
store.manageEngagements({ action: "delete", id: f, token: fEntry.token, created_at: fEntry.created_at, confirmName: fEntry.name })
ok(store.manageEngagements({ action: "list" }).archived.every((x) => x.id !== f), "确认后归档从列表移除")
ok(!fs.existsSync(path.join(archiveRoot, fEntry.token)), "确认后归档容器目录被清理")

/* ── 9. 损坏/半成品目录保留旧 .trash 隔离兜底 ───────────────── */
const brokenRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engbroken-"))
const brokenStore = new RedteamStore(brokenRoot)
fs.mkdirSync(path.join(brokenRoot, "engagements", "broken"), { recursive: true })
fs.writeFileSync(path.join(brokenRoot, "engagements", "broken", "engagement.yaml"), "not: [valid")
const broken = brokenStore.deleteEngagement("broken")
ok(broken.ok === true && broken.archived === false, "损坏目录走兼容隔离兜底", broken)
ok(typeof broken.trashed === "string" && broken.trashed.includes(path.join(brokenRoot, ".trash")), "损坏目录移入旧 .trash")
ok(fs.existsSync(path.join(broken.trashed, "engagement.yaml")), "隔离后原始文件仍在")
ok(!fs.existsSync(path.join(brokenRoot, "engagements", "broken")), "隔离后活动目录已移走")

/* ── 10. 绑定清理失败必须如实报告 unbound=0 与 warning ─────── */
const failRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engcleanup-"))
const failStore = new RedteamStore(failRoot)
const x = failStore.openEngagement("清理失败靶标", []).id
ok(failStore.setSessionBinding("sess-fail", x, "清理失败靶标") === true, "清理失败场景：先写入绑定")
const lockPath = failStore.sessionBindingsPath() + ".lockdb"
fs.rmSync(lockPath, { force: true })
fs.mkdirSync(lockPath)
const failDel = failStore.deleteEngagement(x)
ok(failDel.ok === true && failDel.archived === true, "清理失败不改变已完成的归档", failDel)
ok(failDel.unbound === 0, "清理失败时 unbound 不谎报", failDel.unbound)
ok(Array.isArray(failDel.warnings) && failDel.warnings.some((w) => String(w).includes("会话绑定清理失败")), "清理失败进入 warnings", failDel.warnings)
ok(failStore.sessionBinding("sess-fail") === x, "清理失败后磁盘绑定仍在（未假装成功）")

/* ── 11. 损坏/空 assets.db 也走兼容隔离，但不能绕过 busy/in-use ── */
for (const [label, content] of [["empty", Buffer.alloc(0)], ["garbage", Buffer.from("not a sqlite database")]]) {
  const badRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engbaddb-"))
  const badStore = new RedteamStore(badRoot)
  const badId = badStore.openEngagement("坏库-" + label, []).id
  badStore.close()
  fs.writeFileSync(path.join(badRoot, "engagements", badId, "assets.db"), content)
  const result = badStore.deleteEngagement(badId)
  ok(result.ok === true && result.archived === false, label + " assets.db 损坏走隔离兜底", result)
  ok(typeof result.trashed === "string" && fs.existsSync(path.join(result.trashed, "assets.db")) && !fs.existsSync(path.join(badRoot, "engagements", badId)), label + " 坏库原样移入 .trash", result)
}

/* ── 12. 资源徽章：缺失必须点名 ────────────────────────────── */
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
const savedHome = process.env.HOME;
process.env.HOME = fakeHome;
try {
  const s2 = new RedteamStore(fs.mkdtempSync(path.join(os.tmpdir(), "intel-")))
  const all = s2.intelStatus()
  ok(all.missing_count === 3, "三样都缺", all.missing_count)
  ok(Array.isArray(all.missing_labels) && all.missing_labels.length === 3, "missing_labels 有 3 项", all.missing_labels)
  ok(all.badge.includes("KEV") && all.badge.includes("nuclei") && all.badge.includes("字典库"),
    "徽章点名三个资源", all.badge)
  fs.mkdirSync(path.join(s2.root, "wordlists"), { recursive: true })
  const partial = s2.intelStatus()
  ok(partial.missing_count === 2, "补上字典库后缺 2 项", partial.missing_count)
  ok(!partial.badge.includes("字典库"), "徽章不再提字典库", partial.badge)
  ok(partial.badge.includes("、"), "多项之间用顿号连接", partial.badge)
} finally {
  process.env.HOME = savedHome;
}

/* ── 13. 旧靶标缺 target_name：归档/恢复按目录 id 兜底，不再误报损坏 ── */
{
  const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "englegacy-"));
  const legacy = new RedteamStore(legacyRoot);
  const lid = legacy.openEngagement("旧记录靶标", []).id;
  const metaPath = path.join(legacyRoot, "engagements", lid, "engagement.yaml");
  const raw = fs.readFileSync(metaPath, "utf8");
  const noName = raw.split("\n").filter((line) => !line.startsWith("target_name:")).join("\n");
  fs.writeFileSync(metaPath, noName);
  const createdAt = String((/^created_at:\s*(.+)$/m.exec(noName) || [])[1] || "").replace(/^"|"$/g, "");
  ok(!noName.includes("target_name") && !!createdAt, "前提：旧 engagement.yaml 没有 target_name", { createdAt });
  let archivedState = null;
  let archiveError = "";
  try { archivedState = legacy.manageEngagements({ action: "archive", id: lid, created_at: createdAt }); } catch (e) { archiveError = String(e && e.message || e); }
  const legacyEntry = archivedState && (archivedState.archived || []).find((x) => x.id === lid);
  ok(archiveError === "" && !!legacyEntry && legacyEntry.name === lid, "缺 target_name 的旧靶标可归档，显示名回退为目录 id", { archiveError, legacyEntry });
  let restoredName = "";
  try {
    legacy.manageEngagements({ action: "restore", id: lid, token: legacyEntry.token, created_at: legacyEntry.created_at });
    restoredName = (legacy.listEngagements().find((x) => x.id === lid) || {}).name || "";
  } catch (e) { restoredName = "ERR:" + (e.message || e); }
  ok(restoredName === lid && fs.existsSync(path.join(legacyRoot, "engagements", lid, "assets.db")), "旧靶标归档后可恢复，数据库回到活动目录", restoredName);
}

/* ── 14. 漏洞「拿到权限」筛选：后端按 gained 过滤，前端按钮接线 ── */
{
  const fstore = new RedteamStore(fs.mkdtempSync(path.join(os.tmpdir(), "gained-")));
  const fid = fstore.openEngagement("筛选靶标", []).id;
  fstore.addVuln(fid, { title: "有权限", severity: "high", status: "confirmed", gained: "服务器权限" });
  fstore.addVuln(fid, { title: "无权限", severity: "low", status: "candidate" });
  const all = dispatch(fstore, { op: "vulns", engagement: fid, limit: 200 });
  const only = dispatch(fstore, { op: "vulns", engagement: fid, gained: true, limit: 200 });
  ok(all.ok === true && all.total === 2, "未筛选时两条漏洞都在", { total: all.total });
  ok(only.ok === true && only.total === 1 && only.items[0].title === "有权限", "gained 筛选只返回写明权限的漏洞", { total: only.total, items: (only.items || []).map((v) => v.title) });
  ok(only.stats && only.stats.withGained === 1, "筛选响应仍带 withGained 统计", only.stats && only.stats.withGained);
}

console.log(`${fails.length ? "✗" : "✓"} test-engagement-delete：${pass} 通过 / ${fails.length} 失败`);
if (fails.length) {
  for (const f of fails) console.log("  ✗ " + f);
  process.exit(1);
}
