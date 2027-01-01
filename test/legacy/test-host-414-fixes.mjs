#!/usr/bin/env node
// [dsh-purge-plus] 0.1.414 真实宿主验证缺陷回归（D1–D3）。
// D1 删除已启用规则必须同时清理它写入的 AGENTS.md / CLAUDE.md；
// D2 技能空态的 skills_dead 是数组，客户端必须归一为数量；
// D3 补丁状态 not_needed 必须有中英文案，不能再显示原始键名。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;
const clientPath = path.join(PKG, "client.js");
if (!fs.existsSync(clientPath)) {
  console.error("✗ 找不到构建产物，先跑 node scripts/build.mjs");
  process.exit(1);
}
const client = fs.readFileSync(clientPath, "utf8");

let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass += 1; console.log("  ✓ " + label); return; }
  fail += 1;
  console.log("  ✗ " + label + (extra === undefined ? "" : "  ← " + JSON.stringify(extra)));
};
const section = (s) => console.log("\n" + s);

const at = (text, needle) => text.indexOf(needle);
const sliceBraced = (src, start) => {
  if (start < 0) return null;
  const open = src.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    const n = src[i + 1];
    if (lineComment) { if (c === "\n") lineComment = false; continue; }
    if (blockComment) { if (c === "*" && n === "/") { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "/" && n === "/") { lineComment = true; i += 1; continue; }
    if (c === "/" && n === "*") { blockComment = true; i += 1; continue; }
    if (c === "\"" || c === "'" || c === "`") { quote = c; continue; }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "host-414-fixes-"));
process.on("exit", () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const readOutput = (file) => fs.readFileSync(file, "utf8");

/* ── D1 规则更新只改 Purge 规则段，保留其他内容 ─────────────────── */
section("[D1] 规则受管段、保留原内容与并发安全");
const rules = await import(pathToFileURL(path.join(PKG, "lib", "rules.js")).href);
const START = "<!-- dsh-purge:rule:start -->";
const END = "<!-- dsh-purge:rule:end -->";
{
  const home = path.join(TMP, "rules-active-no-origin");
  fs.mkdirSync(home, { recursive: true });
  const body = "# 414 规则\n只用于隔离回归。\n";
  await rules.saveRule(home, "qa414", body, { name: "QA 414", target: "AGENTS.md" });
  await rules.activateRule(home, "qa414");
  const target = path.join(home, "AGENTS.md");
  const text = readOutput(target);
  ok(text.includes(START) && text.includes(END) && text.includes("# 414 规则"), "激活后写入受管规则段与正文");
  const outcome = await rules.deleteRule(home, "qa414");
  ok(outcome === undefined, "deleteRule 按上游新接口无返回值", outcome);
  ok(!fs.existsSync(target), "原本不存在的 AGENTS.md 被清理，不残留规则段");
  const st = await rules.rulesStatus(home);
  ok(st.active === null && st.rules.length === 0 && st.agents_exists === false, "状态查询与磁盘一致：无激活、无规则、无目标文件", { active: st.active, rules: st.rules.length, agents_exists: st.agents_exists });
}
{
  const home = path.join(TMP, "rules-active-original");
  fs.mkdirSync(home, { recursive: true });
  const target = path.join(home, "AGENTS.md");
  fs.writeFileSync(target, "用户原有内容\n", "utf8");
  await rules.saveRule(home, "replace", "插件规则正文\n", { name: "replace", target: "AGENTS.md" });
  await rules.activateRule(home, "replace");
  const activeText = readOutput(target);
  ok(activeText.startsWith("用户原有内容\n") && activeText.includes(START) && activeText.includes("插件规则正文"), "激活保留原有全局指令并追加受管规则段");
  ok(fs.readFileSync(target + ".dsh-purge-rule.bak", "utf8") === "用户原有内容\n", "首次激活保留原件安全副本");
  await rules.deleteRule(home, "replace");
  ok(fs.readFileSync(target, "utf8") === "用户原有内容\n", "删除只移除规则段，原有内容保持原样");
  ok(fs.existsSync(target + ".dsh-purge-rule.bak"), "上游保留原件安全副本供人工恢复");
}
{
  const home = path.join(TMP, "rules-inactive");
  fs.mkdirSync(home, { recursive: true });
  await rules.saveRule(home, "keep", "仍启用的正文\n", { name: "keep", target: "AGENTS.md" });
  await rules.saveRule(home, "other", "另一条规则\n", { name: "other", target: "CLAUDE.md" });
  await rules.activateRule(home, "keep");
  const target = path.join(home, "AGENTS.md");
  const before = readOutput(target);
  const outcome = await rules.deleteRule(home, "other");
  ok(outcome === undefined, "删除未启用规则无返回值", outcome);
  ok(fs.readFileSync(target, "utf8") === before && before.includes("仍启用的正文"), "删除未启用规则不触碰仍启用目标");
  const st = await rules.rulesStatus(home);
  ok(st.active === "keep" && st.rules.some((r) => r.id === "keep") && !st.rules.some((r) => r.id === "other"), "激活状态与规则列表保持正确", { active: st.active, rules: st.rules.map((r) => r.id) });
}
{
  const home = path.join(TMP, "rules-manual-outside");
  fs.mkdirSync(home, { recursive: true });
  const target = path.join(home, "AGENTS.md");
  fs.writeFileSync(target, "用户原有内容\n", "utf8");
  await rules.saveRule(home, "edited", "插件写入的正文\n", { name: "edited", target: "AGENTS.md" });
  await rules.activateRule(home, "edited");
  fs.appendFileSync(target, "用户后来手改的内容\n", "utf8");
  await rules.deleteRule(home, "edited");
  const text = readOutput(target);
  ok(!text.includes(START) && !text.includes(END), "手改规则段外内容后删除：受管段被移除");
  ok(text.includes("用户原有内容") && text.includes("用户后来手改的内容"), "规则段之外的手改内容逐字保留", text);
  const st = await rules.rulesStatus(home);
  ok(st.active === null && st.rules.length === 0, "规则本身被删除且激活状态清空", { active: st.active, rules: st.rules.length });
}
{
  const home = path.join(TMP, "rules-manual-inside");
  fs.mkdirSync(home, { recursive: true });
  const target = path.join(home, "AGENTS.md");
  await rules.saveRule(home, "edited", "插件写入的正文\n", { name: "edited", target: "AGENTS.md" });
  await rules.activateRule(home, "edited");
  fs.writeFileSync(target, fs.readFileSync(target, "utf8").replace("插件写入的正文", "HACK"), "utf8");
  let error = null;
  try { await rules.deleteRule(home, "edited"); } catch (e) { error = e; }
  ok(error && /规则内容已变化或缺失/.test(error.message), "规则段内被手改时拒绝写入并报冲突", error && error.message);
  ok(fs.existsSync(target) && fs.readFileSync(target, "utf8").includes("HACK"), "冲突时目标文件保持原样");
  const st = await rules.rulesStatus(home);
  ok(st.active === "edited" && st.rules.some((r) => r.id === "edited"), "冲突时规则与激活状态都未被破坏", { active: st.active, rules: st.rules.map((r) => r.id) });
}
{
  const home = path.join(TMP, "rules-concurrent");
  fs.mkdirSync(home, { recursive: true });
  let lostActive = 0;
  let wrongContent = 0;
  for (let i = 0; i < 120; i += 1) {
    await rules.saveRule(home, "a", "AAA\n", { name: "a", target: "AGENTS.md" });
    await rules.saveRule(home, "b", "BBB\n", { name: "b", target: "CLAUDE.md" });
    await rules.activateRule(home, "a");
    await Promise.all([rules.deleteRule(home, "a"), rules.activateRule(home, "b")]);
    const st = await rules.rulesStatus(home);
    const bContent = fs.existsSync(path.join(home, "CLAUDE.md")) ? readOutput(path.join(home, "CLAUDE.md")) : "";
    if (st.active !== "b") lostActive += 1;
    if (!bContent.includes("BBB") || !bContent.includes(START)) wrongContent += 1;
    await rules.deleteRule(home, "b");
  }
  ok(lostActive === 0, "删除 A 与激活 B 并发 120 次：B 的激活状态不被误删", { lostActive });
  ok(wrongContent === 0, "并发期间 B 写入的目标文件保持完整", { wrongContent });
}

/* ── D2 技能空态计数归一 ─────────────────────────────────────────── */
section("[D2] 技能失效链接数组归一为数量");
{
  const marker = "    const apply2 = (d) => {";
  const decl = sliceBraced(client, at(client, marker));
  ok(decl !== null, "从构建产物切出技能状态 apply2 回调");
  if (decl) {
    let st = null;
    const notices = [];
    const fail = (e) => { st = { ok: false, error: String(e && e.message || e) }; };
    const apply2 = new Function("setSt", "setNotice", "fail", decl + "; return apply2;")( (v) => { st = v; }, (v) => notices.push(v), fail );
    apply2({ ok: true, skills: [], skills_dead: [] });
    ok(st && st.dead === 0 && !st.dead, "空数组归一为 0，空态不显示失效链接数量", st && st.dead);
    apply2({ ok: true, skills: [], skills_dead: ["dead-a", "dead-b"] });
    ok(st && st.dead === 2, "非空数组归一为元素个数", st && st.dead);
    apply2({ ok: true, skills: [], skills_dead: 3 });
    ok(st && st.dead === 3, "数值字段保持原值", st && st.dead);
    apply2({ ok: true, skills: [] });
    ok(st && st.dead === 0, "缺失字段归一为 0", st && st.dead);
    ok(notices.length === 4 && notices.every((fn) => typeof fn === "function"), "成功路径保留原有 setNotice 更新");
  }
}

/* ── D3 not_needed 中英文案 ──────────────────────────────────────── */
section("[D3] hint.not_needed 有中英文案");
{
  const zhDecl = sliceBraced(client, at(client, "var zh = {"));
  const enDecl = sliceBraced(client, at(client, "var en = {"));
  ok(zhDecl !== null && enDecl !== null, "从构建产物切出 zh / en 词典");
  if (zhDecl && enDecl) {
    const zh = new Function("panelZh", zhDecl + "; return zh;")({});
    const en = new Function("panelEn", enDecl + "; return en;")({});
    const zhText = zh["hint.not_needed"];
    const enText = en["hint.not_needed"];
    ok(typeof zhText === "string" && zhText !== "hint.not_needed" && /不需要/.test(zhText), "中文提示已翻译，不显示原始键", zhText);
    ok(typeof enText === "string" && enText !== "hint.not_needed" && /not need/i.test(enText), "英文提示已翻译，不显示原始键", enText);
  }
}

console.log(`\n0.1.414 宿主验证缺陷回归：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
