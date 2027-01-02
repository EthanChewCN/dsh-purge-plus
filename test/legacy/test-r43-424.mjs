#!/usr/bin/env node
// 0.1.424 回归：R43 全量审计修复的行为验证（运行时锁/范围/计分/HTTP/POC/文档/构建）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package")) ? path.join(ROOT, "dist", "build", "package") : ROOT;
let pass = 0, fail = 0;
const ok = (cond, label, extra) => { if (cond) { pass++; console.log("  ✓ " + label); } else { fail++; console.error("  ✗ " + label + (extra === undefined ? "" : "  ← " + JSON.stringify(extra).slice(0, 500))); } };
const eq = (a, b, label) => ok(Object.is(a, b), label, { actual: a, expected: b });
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const { RedteamStore, dispatch, dispatchAsync } = await import(pathToFileURL(path.join(PKG, "lib/redteam/store-core.js")).href);
const { kevStatus } = await import(pathToFileURL(path.join(PKG, "lib/redteam/kev.js")).href);

console.log("[1] RT-01 跨进程会话绑定与代理池并发写");
{
  const root = tmp("r43-race-");
  try {
    const seed = new RedteamStore(root); seed.openEngagement("E", "10.0.0.0/8"); seed.close();
    const child = (code, args) => new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ["--input-type=module", "-e", code, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      let err = ""; p.stderr.on("data", (d) => { err += d; }); p.on("close", (c) => c === 0 ? resolve() : reject(new Error(err || ("exit " + c))));
    });
    const url = pathToFileURL(path.join(PKG, "lib/redteam/store-core.js")).href;
    const sessWorker = `import {RedteamStore} from ${JSON.stringify(url)}; const [root,prefix]=process.argv.slice(1); const s=new RedteamStore(root); for(let i=0;i<40;i++) s.setSessionBinding(prefix+"-"+i,"e","E"); s.close();`;
    await Promise.all([child(sessWorker, [root, "a"]), child(sessWorker, [root, "b"])]);
    const check = new RedteamStore(root); const bindings = check.sessionBindings(); check.close();
    const names = Object.keys(bindings);
    eq(names.length, 80, "两进程各写 40 条会话绑定全部保留");
    eq(names.filter((n) => n.startsWith("a-")).length, 40, "进程 A 绑定 40 条未丢");
    eq(names.filter((n) => n.startsWith("b-")).length, 40, "进程 B 绑定 40 条未丢");
    const proxyWorker = `import {RedteamStore} from ${JSON.stringify(url)}; const [root,prefix]=process.argv.slice(1); const s=new RedteamStore(root); for(let i=0;i<30;i++) s.proxyProfileSave({name:prefix+"-"+i,host:"10.9."+(prefix==="pa"?1:2)+"."+(i+1),port:1080,protocol:"socks5"}); s.close();`;
    await Promise.all([child(proxyWorker, [root, "pa"]), child(proxyWorker, [root, "pb"])]);
    const check2 = new RedteamStore(root); const snap = check2.proxyPoolSnapshot(); check2.close();
    eq(snap.total, 60, "两进程各写 30 个代理节点全部保留");
    eq(snap.profiles.filter((p) => p.name.startsWith("pa-")).length, 30, "代理节点 A 30 个未丢");
    eq(snap.profiles.filter((p) => p.name.startsWith("pb-")).length, 30, "代理节点 B 30 个未丢");
    /* deleteEngagement 清理绑定也必须入同一把锁，不能覆盖并发新绑定。 */
    const seed2 = new RedteamStore(root);
    seed2.openEngagement("keep", "10.0.0.0/8");
    for (let i = 0; i < 24; i += 1) seed2.openEngagement("del-" + i, "10.0.0.0/8", { bindCurrent: false });
    seed2.close();
    const delWorker = `import {RedteamStore} from ${JSON.stringify(url)}; const [root]=process.argv.slice(1); const s=new RedteamStore(root); for(let i=0;i<24;i++) s.deleteEngagement("del-"+i); s.close();`;
    const bindWorker = `import {RedteamStore} from ${JSON.stringify(url)}; const [root]=process.argv.slice(1); const s=new RedteamStore(root); for(let i=0;i<60;i++) s.setSessionBinding("kk-"+i,"keep","keep"); s.close();`;
    await Promise.all([child(delWorker, [root]), child(bindWorker, [root])]);
    const check3 = new RedteamStore(root); const b3 = Object.keys(check3.sessionBindings()); check3.close();
    eq(b3.filter((k) => k.startsWith("kk-")).length, 60, "deleteEngagement 清理其它靶标时未吞掉并发写入的 60 条绑定");
  } finally { rm(root); }
}

console.log("[2] RT-02/03/04 IPv6 范围、自建得分点 code、enabled 归一");
{
  const root = tmp("r43-runtime-");
  try {
    const store = new RedteamStore(root);
    const eng = store.openEngagement("v6", ["2001:db8::/32", "10.0.0.0/8"], { bindCurrent: false });
    eq(store.scopeCheckTarget(eng.id, "2001:db8::5").status, "in", "IPv6 字面量命中 IPv6 CIDR");
    eq(store.scopeCheckTarget(eng.id, "http://[2001:db8::5]:8080/x").status, "in", "IPv6 URL 命中 IPv6 CIDR");
    eq(store.scopeCheckTarget(eng.id, "2001:db9::5").status, "out", "IPv6 范围外判 out");
    eq(store.scopeCheckTarget(eng.id, "portal.example.com").status, "unresolved", "域名仍判 unresolved，不做 DNS 解析");
    const mapped = store.openEngagement("mapped", ["::ffff:0:0/96"], { bindCurrent: false });
    eq(store.scopeCheckTarget(mapped.id, "::ffff:192.0.2.1").status, "in", "IPv4-mapped 点分形式命中 /96");
    eq(store.scopeCheckTarget(mapped.id, "::ffff:c000:201").status, "in", "同一 IPv4-mapped 十六进制形式同样命中");
    const broad6 = store.openEngagement("broad6", ["::/0"], { bindCurrent: false });
    eq(store.scopeCheckTarget(broad6.id, ":::").status, "unresolved", "非法 IPv6 ::: 判 unresolved");
    eq(store.scopeCheckTarget(broad6.id, "1:2:3:4:5:6:7:8:9").status, "unresolved", "9 组非法 IPv6 判 unresolved");
    const point = dispatch(store, { op: "saveScorePoint", engagement: eng.id, point: { name: "自定义无 code", points: 20 } });
    ok(point.ok === true && typeof point.code === "string" && point.code.length > 0 && point.code !== "null", "自建得分点缺省自动生成非空 code", point);
    ok(store.listScorePoints(eng.id).items.some((p) => p.id === point.id && p.code === point.code), "生成的 code 可从得分点列表读回");
    const hit = (i) => dispatch(store, { op: "addScoreHit", engagement: eng.id, hit: { point_id: point.id, target: "10.0.0.5:80", port: 80, evidence: "证明 " + i } });
    const h1 = hit(1), h2 = hit(2);
    ok(h1.counted === true && h2.counted === false && h2.capped_by_service === true, "自建点同资产同端口第二次命中按 service 封顶", { h1, h2 });
    const dis = dispatch(store, { op: "saveScorePoint", engagement: eng.id, point: { id: point.id, enabled: 0 } });
    const afterDis = store.listScorePoints(eng.id).items.find((p) => p.id === point.id);
    ok(dis.ok === true && afterDis && afterDis.enabled === false, "enabled:0 真正停用自建点", { dis, afterDis });
    const bad = dispatch(store, { op: "saveScorePoint", engagement: eng.id, point: { id: point.id, enabled: "banana" } });
    eq(bad.ok, false, "enabled 非法值被明确拒绝");
    /* 旧版已落库的 code=NULL 行必须回填唯一 code。 */
    const legacy = dispatch(store, { op: "saveScorePoint", engagement: eng.id, point: { name: "旧版 NULL code", points: 15 } });
    store.db(eng.id).prepare("UPDATE score_point SET code = NULL WHERE id = ?").run(legacy.id);
    const backfilled = store.listScorePoints(eng.id).items.find((p) => p.id === legacy.id);
    ok(backfilled && typeof backfilled.code === "string" && backfilled.code.length > 0, "旧版 code=NULL 自建点读取时自动回填 code", backfilled && backfilled.code);
    const lh1 = dispatch(store, { op: "addScoreHit", engagement: eng.id, hit: { point_id: legacy.id, target: "10.0.0.6:80", port: 80, evidence: "旧1" } });
    const lh2 = dispatch(store, { op: "addScoreHit", engagement: eng.id, hit: { point_id: legacy.id, target: "10.0.0.6:80", port: 80, evidence: "旧2" } });
    ok(lh1.counted === true && lh2.counted === false && lh2.capped_by_service === true, "回填后的旧点同端口命中恢复封顶");
    store.close();
  } finally { rm(root); }
}

console.log("[3] RT-05/06 状态文件原子写与 Safe KEV 口径");
{
  const reapply = fs.readFileSync(path.join(PKG, "lib/reapply.js"), "utf8");
  ok((reapply.match(/atomicWriteSync\(/g) || []).length >= 3 && !/fs\.writeFileSync\(fp,/.test(reapply), "reapply 三处状态写均走 atomicWriteSync");
  const uninstall = fs.readFileSync(path.join(PKG, "lib/uninstall.js"), "utf8");
  ok(/core\.atomicWriteSync\(p\.pkgPath,[\s\S]{0,160}exactMode: 0o600, durable: true/.test(uninstall), "uninstall profile manifest uses durable exact-0600 atomic write");
  const root = tmp("r43-kev-");
  try {
    fs.mkdirSync(path.join(root, "kb"), { recursive: true });
    fs.writeFileSync(path.join(root, "kb/cve-kev.json"), JSON.stringify({ vulnerabilities: [{ cveID: "CVE-2024-0002", vendorProject: "x", product: "y", vulnerabilityName: "z", dateAdded: "2024-01-01" }] }));
    const store = new RedteamStore(root); const st = dispatch(store, { op: "intelStatus" }); store.close();
    const ks = kevStatus(root);
    eq(st.kev.updated_at, 0, "无 fetched_at 的旧 KEV 不再用 mtime 冒充更新时间");
    ok(Math.abs(st.kev.age_hours - ks.age_hours) < 1.5, "intelStatus 与 kevStatus 的 age_hours 同量级", { intel: st.kev.age_hours, kev: ks.age_hours });
    eq(st.kev.updated_at, ks.fetched_at || 0, "intelStatus.updated_at 与 kevStatus.fetched_at 同源");
    eq(st.kev.stale, ks.stale, "过期判断一致");
  } finally { rm(root); }
}

console.log("[4] SEC-01/04 GET 写操作拒绝与旧 POC 行路径边界");
{
  const home = tmp("r43-home-");
  const oldHome = process.env.DSH_HOME; process.env.DSH_HOME = home;
  try {
    const idx = await import(pathToFileURL(path.join(PKG, "lib/index.js")).href);
    const rules = await import(pathToFileURL(path.join(PKG, "lib/rules.js")).href);
    const skills = await import(pathToFileURL(path.join(PKG, "lib/skills.js")).href);
    const mockRes = () => { let status = 200, body = ""; return { writeHead(s) { status = s; }, end(b) { if (b) body += b; }, get status() { return status; }, get body() { return body; } }; };
    await rules.saveRule(home, "csrf-demo", "SENTINEL", { name: "csrf", target: "AGENTS.md" }); await rules.activateRule(home, "csrf-demo");
    const res1 = mockRes(); await idx.rulesHttpHandler("")({ method: "GET", url: "/dsh-purge/rules/reset", headers: {} }, res1);
    eq(res1.status, 405, "GET rules/reset 返回 405");
    const agents = path.join(home, "AGENTS.md"); ok(fs.existsSync(agents) && fs.readFileSync(agents, "utf8").includes("SENTINEL"), "GET reset 未修改规则文件");
    const res2 = mockRes(); await idx.rulesHttpHandler("")({ method: "GET", url: "/dsh-purge/rules/delete?id=csrf-demo", headers: {} }, res2);
    eq(res2.status, 405, "GET rules/delete 返回 405");
    const skill = await skills.saveSkill(home, "csrf-skill", "---\nname: csrf-skill\ndescription: demo\n---\n\nbody", "demo");
    const res3 = mockRes(); await idx.skillsHttpHandler("")({ method: "GET", url: "/dsh-purge/skills/delete?id=csrf-skill", headers: {} }, res3);
    eq(res3.status, 405, "GET skills/delete 返回 405"); ok(fs.existsSync(skill.path), "GET delete 未删除技能");
    const { Readable } = await import("node:stream");
    const read = async (h, url) => { let status = 0, text = ""; const res = { writeHead(s) { status = s; }, end(b) { if (b) text += b; } }; const req = Readable.from([]); Object.assign(req, { method: "GET", url, headers: { host: "127.0.0.1:43120" }, socket: { remoteAddress: "127.0.0.1" } }); await h("")(req, res); return { status, json: text ? JSON.parse(text) : null }; };
    const getStatus = await read(idx.rulesHttpHandler, "/dsh-purge/rules/status"); eq(getStatus.status, 200, "GET rules/status 仍可读");
    {
      const res = mockRes();
      await idx.rulesHttpHandler(home)({ method: "GET", url: "/dsh-purge/rules/status?cwd=" + encodeURIComponent(home), headers: {} }, res);
      eq(res.status, 200, "GET rules/status?cwd 仍可读");
      ok(!fs.existsSync(path.join(home, "dsh-purge", "last-cwd.txt")), "GET rules/status 不写 last-cwd.txt");
    }
    const getSkill = await read(idx.skillsHttpHandler, "/dsh-purge/skills/read?id=csrf-skill"); eq(getSkill.status, 200, "GET skills/read 仍可读");
  } finally { if (oldHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldHome; rm(home); }
  const root = tmp("r43-poc-");
  try {
    const store = new RedteamStore(root);
    const p = store.savePoc({ title: "legacy", code: "safe", content: "orig" });
    store.kb().prepare("UPDATE poc SET code = ? WHERE id = ?").run("../../escaped-poc", p.poc.id);
    let threw = null; try { store.updatePoc(p.poc.id, { content: "PWNED" }); } catch (e) { threw = e; }
    ok(Boolean(threw), "旧库 ../ code 的 updatePoc 被路径边界拒绝", threw && threw.message);
    ok(!fs.existsSync(path.join(root, "..", "escaped-poc")), "未写出 pocs 目录");
    store.kb().prepare("UPDATE poc SET code = ? WHERE id = ?").run("../pocs-backup", p.poc.id);
    fs.mkdirSync(path.join(root, "pocs-backup"), { recursive: true }); fs.writeFileSync(path.join(root, "pocs-backup", "keep.txt"), "keep");
    const del = store.deletePoc(p.poc.id); ok(Boolean(del.removed_error), "deletePoc 拒绝删 pocs 兄弟目录", del); ok(fs.existsSync(path.join(root, "pocs-backup", "keep.txt")), "兄弟目录文件仍在");
    const p2 = store.savePoc({ title: "legacy-dot", code: "safe2", content: "orig" });
    store.kb().prepare("UPDATE poc SET code = ? WHERE id = ?").run(".", p2.poc.id);
    let dotThrow = null; try { store.updatePoc(p2.poc.id, { content: "SHOULD_NOT_WRITE" }); } catch (e) { dotThrow = e; }
    ok(Boolean(dotThrow), "旧 code='.' 不能写 pocs 根目录");
    store.close();
  } finally { rm(root); }
}

console.log("[5] SEC-02/03 模板供应链与临时文件");
{
  const boot = fs.readFileSync(path.join(PKG, "lib/redteam/bootstrap-runtime.js"), "utf8");
  ok(!/ghproxy\.net|mirror\.ghproxy\.com/.test(boot), "模板默认源不再包含第三方 ghproxy 镜像");
  ok(/TEMPLATES_COMMIT = '[0-9a-f]{40}'/.test(boot) && /MAX_DOWNLOAD_BYTES/.test(boot), "模板固定提交号并设置下载上限");
  ok(/flags: 'wx'/.test(boot) && /mkdtempSync/.test(boot), "模板下载/解压使用随机独占临时路径");
  const storeSrc = fs.readFileSync(path.join(PKG, "lib/redteam/store-core.js"), "utf8");
  ok(storeSrc.includes("codeload.github.com/projectdiscovery/nuclei-templates/tar.gz/b482b29b9d61db8d518dd7e1748b17308081b35c"), "intelUpdate nuclei 固定到官方提交而非 main");
  ok(!storeSrc.includes("'pull', '--ff-only'") && storeSrc.includes("模板归档包含越界路径") && storeSrc.includes("模板归档包含链接或特殊条目"), "intelUpdate nuclei 不再 git pull 未固定分支，解压前校验归档成员");
  const deskSrcForAsar = fs.readFileSync(path.join(PKG, "lib/desktop.js"), "utf8");
  ok(/ASAR_RENAME_WHEN_IDLE_SH, \{ encoding: "utf8", mode: 0o755, flag: "wx" \}/.test(deskSrcForAsar), "asar rename 脚本独占创建");
  const web = fs.readFileSync(path.join(PKG, "lib/web.js"), "utf8"); const desk = fs.readFileSync(path.join(PKG, "lib/desktop.js"), "utf8");
  ok(/dsh-purge-uninst-[^\n]*randomBytes\(8\)/.test(web) && /flag: "wx", mode: 0o600/.test(web), "web 卸载 helper 随机名 + wx 0600");
  ok(/dsh-purge-uninst-[^\n]*randomBytes\(8\)/.test(desk) && /flag: "wx", mode: 0o600/.test(desk), "desktop 卸载 helper 随机名 + wx 0600");
}

console.log("[6] F1 tar 归一归属与 F8/F9/DOC 产物约束");
{
  const { archiveTgz, tarOwnerFlags } = await import(pathToFileURL(path.join(ROOT, "scripts/tar-flags.mjs")).href);
  ok(tarOwnerFlags().length > 0, "tarOwnerFlags 探测到归属归一参数");
  const base = tmp("r43-tar-");
  try {
    const mk = (name) => { const d = path.join(base, name); fs.mkdirSync(path.join(d, "package/sub"), { recursive: true }); fs.writeFileSync(path.join(d, "package/a.txt"), "same"); fs.writeFileSync(path.join(d, "package/sub/b.txt"), "same2"); const t = new Date("2020-01-01T00:00:00Z"); for (const p of [path.join(d, "package"), path.join(d, "package/sub"), path.join(d, "package/a.txt"), path.join(d, "package/sub/b.txt")]) fs.utimesSync(p, t, t); const tgz = path.join(base, name + ".tgz"); archiveTgz(tgz, d, { stdio: "ignore" }); return fs.readFileSync(tgz); };
    const one = mk("one"), two = mk("two"); ok(one.equals(two), "不同父目录/归属元数据打出的 tgz 字节一致");
    const list = execFileSync("tar", ["-tvzf", path.join(base, "one.tgz")], { encoding: "utf8" }); ok(!/\b(wheming|staff|wheel)\b/.test(list) && / 0\s+0\s/.test(list), "tar 头不泄露本机用户名/组名", list.split("\n")[0]);
  } finally { rm(base); }
  ok(!fs.existsSync(path.join(PKG, "docs/INSTALLATION.md")), "发行包不再携带上游 Community 安装指南");
  ok(fs.readFileSync(path.join(PKG, "NOTICE"), "utf8").includes("LICENSE-PLUS.txt"), "NOTICE 正确映射 Plus 与上游许可文件");
  eq(JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8")).license, "MIT AND Apache-2.0", "package.json 声明混合许可 SPDX 表达式");
  const skill = fs.readFileSync(path.join(PKG, "skills/redteam/vps-reverse-shell.md"), "utf8"); ok(!skill.includes("/home/ubuntu/"), "随包技能不再硬编码上游维护者家目录");
  const readme = fs.readFileSync(path.join(PKG, "README.md"), "utf8"); ok(!/pnpm (add|remove) dsh-purge-plus|pnpm remove dsh-purge-/.test(readme), "README 安装/卸载不再指导裸 pnpm");
}

console.log("[7] Community P1 多 profile CLI 读取思考档");
{
  const home = tmp("r43-cli-home-");
  try {
    for (const name of ["desktop", "web"]) { const d = path.join(home, "profiles", name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "profile-" + name, private: true })); fs.writeFileSync(path.join(d, "cordis.patch.yml"), "- id: agent-default-model\n  config:\n    reasoningEffort: max\n"); }
    const env = { ...process.env, DSH_HOME: home }; delete env.DSH_PROFILE; delete env.PURGE_PROFILE_DIR;
    const out = execFileSync(process.execPath, [path.join(PKG, "bin/community.js"), "thinking", "status"], { encoding: "utf8", env, timeout: 20000 });
    ok(/reasoningEffort"?\s*:\s*"max"/.test(out), "双 profile 无 DSH_PROFILE 时 thinking status 读出 max", out.trim());
  } catch (e) { ok(false, "thinking status 命令在双 profile 下成功退出", String((e.stdout || "") + (e.stderr || e.message)).slice(0, 500)); } finally { rm(home); }
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
