#!/usr/bin/env node
// Community 1.9.10 行为回归：稳定版查新走官方 SHA256SUMS、无 API 配额依赖；
// digest 回退；模板分类/分页/byCategory；Plus 包名校验清单。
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

const pkg = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8"));
const repoVersion = JSON.parse(fs.readFileSync(path.join(HERE, "..", "overlay", "repo.json"), "utf8")).version;
const upd = await import(path.join(PKG, "lib/update.js"));
const { parseReleaseChecksums } = await import(path.join(PKG, "lib/update-download.js"));
const { RedteamStore } = await import(path.join(PKG, "lib/redteam/store-core.js"));
const { savePlatformConfig } = await import(path.join(PKG, "lib/redteam/platform-config.js"));
const skills = await import(path.join(PKG, "lib/skills.js"));

section("[1] 基座与 1.9.10 新增保护面");
{
  eq(pkg.plus?.base?.version, "1.9.12", "plus.base 指向 Community 1.9.12");
  eq(pkg.version, repoVersion, `正式版本为 ${repoVersion}`);
  const expected = "3abfd95b6d95880a3b7c103137274cef68b32cc317ab45481b842a8c83ff24dc";
  const manifest = JSON.parse(fs.readFileSync(path.join(PKG, "lib/official-installer.json"), "utf8"));
  eq(manifest.sha256, expected, "官方安装器清单摘要跟随 1.9.12");
}

section("[2] 校验清单解析接受 Plus 版本名与别名");
{
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  const parseOrError = (text, version) => {
    try { return parseReleaseChecksums(text, version); }
    catch (error) { return { error: error.message }; }
  };
  const parsed = parseOrError(`${a}  dsh-purge-plus-0.1.466.tgz\n${a}  dsh-purge-plus.tgz\n`, "0.1.466");
  eq(parsed.version, "0.1.466", "解析版本名");
  eq(parsed.sha256, a, "解析 SHA-256");
  const aliasOnly = parseOrError(`${b}  dsh-purge-plus-0.1.466.tgz\n${b}  dsh-purge-plus.tgz\n`, "0.1.466");
  eq(aliasOnly.version, "0.1.466", "别名与版本名一致时通过");
  let mismatch = "";
  try { parseReleaseChecksums(`${a}  dsh-purge-plus-0.1.466.tgz\n${b}  dsh-purge-plus.tgz\n`, "0.1.466"); }
  catch (error) { mismatch = error.message; }
  ok(/alias mismatch/.test(mismatch), "别名哈希不一致被拒绝", mismatch);
  let community = "";
  try { parseReleaseChecksums(`${a}  dsh-purge-community-0.1.466.tgz\n`, "0.1.466"); }
  catch (error) { community = error.message; }
  ok(/Invalid SHA256SUMS/.test(community), "仍拒绝社区版包名，不把上游清单当本包清单", community);
}

section("[3] 稳定版查新优先走 SHA256SUMS，fresh 强刷、普通读复用");
{
  const sha = "c".repeat(64);
  const sums = `${sha}  dsh-purge-plus-0.1.466.tgz\n`;
  const calls = [];
  const fakeFetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u === "https://github.com/EthanChewCN/dsh-purge-plus/releases/latest/download/SHA256SUMS.txt") {
      return new Response(null, { status: 302, headers: { location: "https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v0.1.466/SHA256SUMS.txt" } });
    }
    if (u === "https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v0.1.466/SHA256SUMS.txt") {
      return new Response(sums, { status: 200, headers: { "content-type": "text/plain" } });
    }
    throw new Error("unexpected URL " + u);
  };
  const services = { request: fakeFetch };
  const listOrError = async (options) => {
    try { return await upd.listRemoteVersions(options); }
    catch (error) { return { versions: [], releases: [], error: String(error?.message || error) }; }
  };
  const first = await listOrError({ stableOnly: true, fresh: true, services });
  eq(first.error, "", "SHA256SUMS 路径无错误");
  eq(first.releases.length, 1, "只返回一个 Latest 行");
  const row = first.releases[0];
  eq(row?.ref, "v0.1.466", "版本来自重定向后的标签");
  eq(row?.latest, true, "Latest 行带 latest 标记");
  eq(row?.manifestSha256, sha, "保留清单 SHA-256 供安装前复核");
  eq(row?.asset, "https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v0.1.466/dsh-purge-plus-0.1.466.tgz", "安装资产指向 Plus 包");
  eq(row?.sums, "https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v0.1.466/SHA256SUMS.txt", "校验文件指向官方清单");
  ok(calls.every((u) => !u.includes("api.github.com")), "正常路径零 API 调用", calls);
  const callsAfterFirst = calls.length;
  const cached = await listOrError({ stableOnly: true, fresh: false, services });
  eq(cached.releases[0]?.version, "0.1.466", "普通读复用 Latest 缓存");
  eq(calls.length, callsAfterFirst, "普通读不产生新请求");
  const refreshed = await listOrError({ stableOnly: true, fresh: true, services });
  eq(refreshed.releases[0]?.version, "0.1.466", "fresh 强制重读仍正确");
  ok(calls.length > callsAfterFirst, "fresh 绕过缓存重新请求");
}

section("[4] SHA256SUMS 传输失败时可回退 GitHub API digest");
{
  const sha = "d".repeat(64);
  const release = {
    draft: false, prerelease: false, tag_name: "v0.1.466",
    html_url: "https://github.com/EthanChewCN/dsh-purge-plus/releases/tag/v0.1.466",
    assets: [{
      name: "dsh-purge-plus-0.1.466.tgz",
      browser_download_url: "https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v0.1.466/dsh-purge-plus-0.1.466.tgz",
      digest: "sha256:" + sha,
    }],
  };
  let apiCalls = 0;
  const fakeFetch = async (url) => {
    const u = String(url);
    if (u.includes("/releases/latest/download/SHA256SUMS.txt")) return new Response("x", { status: 500 });
    if (u === "https://api.github.com/repos/EthanChewCN/dsh-purge-plus/releases/latest") {
      apiCalls += 1;
      return new Response(JSON.stringify(release), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error("unexpected URL " + u);
  };
  let listed;
  try { listed = await upd.listRemoteVersions({ stableOnly: true, fresh: true, services: { request: fakeFetch } }); }
  catch (error) { listed = { versions: [], releases: [], error: String(error?.message || error) }; }
  eq(listed.error, "", "回退路径无错误");
  eq(listed.releases[0]?.version, "0.1.466", "回退得到 GitHub 最新正式版");
  eq(listed.releases[0]?.sums, "", "仅 digest 的发行不伪造 SHA256SUMS 地址");
  eq(listed.releases[0]?.manifestSha256, sha, "保留 GitHub digest 作为安装前校验值");
  ok(apiCalls === 1, "仅回退时访问一次 API", apiCalls);
}

section("[5] 模板分类筛选、分页与 byCategory 元信息");
{
  const root = tmp("community198-templates-");
  try {
    const dir = path.join(root, "templates");
    fs.mkdirSync(path.join(dir, "http"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(path.join(dir, "http", "rce-a.yaml"), "id: rce-a\ninfo:\n  name: RCE A\n  severity: critical\n  tags: rce\n  description: CVE-2026-1111\n");
    fs.writeFileSync(path.join(dir, "http", "rce-b.yaml"), "id: rce-b\ninfo:\n  name: RCE B\n  severity: high\n  tags: rce\n");
    fs.writeFileSync(path.join(dir, "http", "info.yaml"), "id: info\ninfo:\n  name: Info Leak\n  severity: low\n  tags: info-leak\n");
    fs.writeFileSync(path.join(dir, ".github", "workflows", "ci.yml"), "name: CI\nid: ci\n");
    savePlatformConfig({ nucleiTemplatesDir: dir }, root);
    const store = new RedteamStore(root);
    const stats = store.templateStats();
    eq(stats.total, 3, "只统计 3 个真模板，隐藏 CI 目录不计");
    eq(stats.cve, 1, "cve 按有 CVE 编号的模板数计");
    eq(stats.cve_ids, 1, "cve_ids 为去重编号数");
    ok(Array.isArray(stats.byCategory) && stats.byCategory.some((c) => c.code === "rce" && c.n === 2),
      "byCategory 带 rce 分类计数", stats.byCategory);
    const page = store.searchTemplates("", 1, 0, "rce");
    eq(page.total, 3, "total 是全库总数");
    eq(page.matched, 2, "matched 是分类过滤后的总数");
    eq(page.items.length, 1, "limit=1 只返回一页");
    eq(page.items[0]?.category, "rce", "返回项带 category");
    eq(page.offset, 0, "返回 offset");
    const second = store.searchTemplates("", 1, 1, "rce");
    eq(second.items.length, 1, "第二页仍有 1 条");
    ok(second.items[0]?.path !== page.items[0]?.path, "两页不重复");
    const byCve = store.searchTemplates("CVE-2026-1111");
    eq(byCve.matched, 1, "正文里的 CVE 编号可命中");
    eq(byCve.items[0]?.cves, "CVE-2026-1111", "命中项带 cves 字段");
    const index = JSON.parse(fs.readFileSync(path.join(root, "pocs", ".nuclei-index.json"), "utf8"));
    eq(index.v, 4, "索引缓存版本为 4");
    ok(Array.isArray(index.byCategory) && Array.isArray(index.items) && index.items[0]?.length === 6,
      "缓存写入 byCategory 与 6 元组 items");
    store.close();
  } finally { rm(root); }
}

section("[6] 技能保存保留多文件技能包（issue #679）");
{
  const home = tmp("community198-skills-");
  try {
    const dir = path.join(home, "skills", "pdf-helper");
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(dir, "references"), { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: pdf-helper\ndescription: v1\n---\n\nold\n");
    fs.writeFileSync(path.join(dir, "scripts", "extract.py"), "print('keep')\n");
    fs.writeFileSync(path.join(dir, "references", "spec.md"), "spec\n");
    const saved = await skills.saveSkill(home, "pdf-helper", "---\nname: pdf-helper\ndescription: v2\n---\n\nnew\n", "v2");
    eq(saved.description, "v2", "保存返回新描述");
    ok(fs.existsSync(path.join(dir, "scripts", "extract.py")), "保存后 scripts/extract.py 保留");
    eq(fs.readFileSync(path.join(dir, "scripts", "extract.py"), "utf8"), "print('keep')\n", "脚本内容不变");
    ok(fs.existsSync(path.join(dir, "references", "spec.md")), "保存后 references/spec.md 保留");
    ok(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8").includes("description: v2"), "SKILL.md 原位更新");

    fs.writeFileSync(path.join(home, "skills", "flat-skill.md"), "---\nname: flat-skill\ndescription: old\n---\n\nbody\n");
    await skills.saveSkill(home, "flat-skill", "---\nname: flat-skill\ndescription: new\n---\n\nbody2\n", "new");
    ok(fs.existsSync(path.join(home, "skills", "flat-skill", "SKILL.md")), "扁平技能迁移到规范目录");
    ok(!fs.existsSync(path.join(home, "skills", "flat-skill.md")), "迁移后清理旧扁平文件");

    const legacyDir = path.join(home, "skills", "legacy-dir");
    fs.mkdirSync(path.join(legacyDir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "SKILL.md"), "---\nname: alias-skill\ndescription: old\n---\n\nbody\n");
    fs.writeFileSync(path.join(legacyDir, "scripts", "keep.py"), "keep\n");
    await skills.saveSkill(home, "alias-skill", "---\nname: alias-skill\ndescription: new\n---\n\nbody2\n", "new");
    ok(fs.existsSync(path.join(home, "skills", "alias-skill", "SKILL.md")), "异名目录迁移到规范目录");
    ok(fs.existsSync(path.join(home, "skills", "alias-skill", "scripts", "keep.py")), "异名目录附属脚本保留");
    ok(!fs.existsSync(legacyDir), "异名源目录已搬迁");

    const outside = path.join(home, "outside.md");
    fs.writeFileSync(outside, "---\nname: link-skill\ndescription: outside\n---\n\nOUTSIDE\n");
    const linkDir = path.join(home, "skills", "link-skill");
    fs.mkdirSync(linkDir, { recursive: true });
    fs.symlinkSync(outside, path.join(linkDir, "SKILL.md"));
    let linkError = "";
    try { await skills.saveSkill(home, "link-skill", "---\nname: link-skill\ndescription: new\n---\n\nNEW\n", "new"); }
    catch (error) { linkError = String(error.message || error); }
    ok(/符号链接|symlinked skill path/.test(linkError), "SKILL.md 为符号链接时拒绝保存", linkError);
    eq(fs.readFileSync(outside, "utf8").includes("OUTSIDE"), true, "拒绝后外部文件未被改写");

    const conflictCanon = path.join(home, "skills", "conflict-skill");
    const conflictAlias = path.join(home, "skills", "other-dir");
    fs.mkdirSync(conflictCanon, { recursive: true });
    fs.writeFileSync(path.join(conflictCanon, "marker.txt"), "canon\n");
    fs.mkdirSync(conflictAlias, { recursive: true });
    fs.writeFileSync(path.join(conflictAlias, "SKILL.md"), "---\nname: conflict-skill\ndescription: old\n---\n\nbody\n");
    let conflictError = "";
    try { await skills.saveSkill(home, "conflict-skill", "---\nname: conflict-skill\ndescription: new\n---\n\nNEW\n", "new"); }
    catch (error) { conflictError = String(error.message || error); }
    ok(/同时存在异名目录|target skill directory already exists/.test(conflictError), "异名目录与规范目录同时存在时拒绝保存", conflictError);
    ok(fs.existsSync(path.join(conflictCanon, "marker.txt")) && fs.existsSync(path.join(conflictAlias, "SKILL.md")), "冲突时两边文件都保留");
  } finally { rm(home); }
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
