#!/usr/bin/env node
// [dsh-purge-plus] 锚点幂等性闸门：同一份 vendor 上把 EDITS 应用两次，字节必须不变。
//
// 为什么需要这条：
//   构建每次都从干净的 vendor 拷贝开始（build.mjs 先 rmSync 再 cpSync），
//   所以「锚点在 find 前插入内容、却把 find 原样保留」这种写法在正常构建里看不出来。
//   但只要有任何增量应用路径（重放、修补、局部重建），它就会把同一段代码插第二遍。
//   实测过一次：community.js 里会出现两个 `let cliVersion`，产物直接 SyntaxError。
//
// 判据不是「二次应用有没有报错」，而是「二次应用之后文件字节有没有变」：
//   - 二次命中 → 又插一遍 → 内容变了 → 红（这正是要拦的）
//   - 二次未命中 → 内容不变 → 绿（锚点自己把自己消耗掉了，是幂等的）
//   - 二次未命中且 required:true → 内容不变，但要在报告里点出来：
//     它不是幂等的，只是靠「找不到就不动」侥幸过关，上游措辞一变就会变成静默漏改。
//
// 只读：全程在 mkdtemp 的临时目录里跑，不碰 dist/ 与已装产物。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { buildEdits } from "../../overlay/edits.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const VENDOR = path.join(ROOT, "vendor", "community");

const countOcc = (hay, needle) => {
  if (typeof needle !== "string" || needle.length === 0) return 0;
  let n = 0;
  let i = 0;
  while ((i = hay.indexOf(needle, i)) !== -1) { n += 1; i += needle.length }
  return n;
};
const countOcc2 = (s, n) => s.split(n).length - 1;
/* 生产与金丝雀共用同一处 isolated 计算：金丝雀把 regex 分支改回字面量会直接变红。 */
const isolatedHits = (afterFirst, e) => {
  if (!afterFirst) return 0;
  return e.regex ? (afterFirst.match(new RegExp(e.find, "g")) || []).length : countOcc2(afterFirst, e.find);
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "anchor-idem-"));
process.on("exit", () => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

/* ── 金丝雀：检测器本身能不能失败 ──────────────────────────────────────────
   装好的包里没有 vendor/community（那是构建输入，不随包分发），所以真实锚点这一半
   只能在仓库里跑。但「检测器还有没有在检测」这件事必须到处都能证明 ——
   否则一个永远返回「幂等」的空壳也能让闸门常绿，而没人会发现。

   做法：造一份最小文件树 + 一组合成锚点，其中一条是已知非幂等的（find 前插内容、
   保留 find）。检测逻辑必须把它标出来；同时另一条真幂等的锚点不能被误标。
   金丝雀跑的是与真实锚点完全相同的代码路径，不是另写一套判定。 */
function canary() {
  const dir = path.join(TMP, "canary");
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, "fixture.js");
  fs.writeFileSync(target, "const a = 1;\nconst b = 2;\n");

  /* 非幂等：插入 probe 但保留原行 → 二次应用会插第二个 probe。 */
  const badAnchor = {
    file: "fixture.js",
    find: "const b = 2;\n",
    replace: "const probe = 0;\nconst b = 2;\n",
  };
  /* 幂等：find 把上一行一起纳入并吐回 → 二次应用命中 0 次。 */
  const goodAnchor = {
    file: "fixture.js",
    find: "const a = 1;\nconst b = 2;\n",
    replace: "const a = 1;\nconst marker = 1;\nconst b = 2;\n",
  };

  const runAnchor = (anchor) => {
    const fp = path.join(dir, anchor.file);
    const src = fs.readFileSync(fp, "utf8");
    const hits = countOcc(src, anchor.find);
    if (hits !== 1) return false;
    fs.writeFileSync(fp, src.replace(anchor.find, () => anchor.replace));
    return true;
  };

  /* 非幂等锚点：应用两次，文件应当变化 —— 检测器要能看见这个变化。 */
  fs.writeFileSync(target, "const a = 1;\nconst b = 2;\n");
  runAnchor(badAnchor);
  const afterOne = fs.readFileSync(target);
  const secondHit = runAnchor(badAnchor);
  const afterTwo = fs.readFileSync(target);
  const detectedNonIdempotent = secondHit && !afterOne.equals(afterTwo);

  /* 幂等锚点：应用两次，第二次必须不命中、文件不变。 */
  fs.writeFileSync(target, "const a = 1;\nconst b = 2;\n");
  runAnchor(goodAnchor);
  const goodAfterOne = fs.readFileSync(target);
  const goodSecondHit = runAnchor(goodAnchor);
  const goodAfterTwo = fs.readFileSync(target);
  const detectedIdempotent = !goodSecondHit && goodAfterOne.equals(goodAfterTwo);

  /* regex 新锚点：isolated 必须按正则重算，不能用字面量 find 查（R43-F2）。 */
  fs.writeFileSync(target, "const a = 1;\n");
  const badRegex = { file: "fixture.js", regex: true, find: "const (a) = 1;", replace: "/* regex marker */\nconst a = 1;" };
  const runRegex = (anchor) => {
    const src = fs.readFileSync(target, "utf8");
    const hits = (src.match(new RegExp(anchor.find, "g")) || []).length;
    if (hits !== 1) return false;
    fs.writeFileSync(target, src.replace(new RegExp(anchor.find, "g"), () => anchor.replace));
    return true;
  };
  runRegex(badRegex);
  const regexAfterOne = fs.readFileSync(target);
  const regexSecondHit = runRegex(badRegex);
  const regexAfterTwo = fs.readFileSync(target);
  const regexIsolated = isolatedHits(regexAfterOne.toString("utf8"), badRegex);
  const detectedRegexNonIdempotent = regexIsolated > 0 && regexSecondHit && !regexAfterOne.equals(regexAfterTwo);

  return {
    ok: detectedNonIdempotent && detectedIdempotent && detectedRegexNonIdempotent,
    detectedNonIdempotent,
    detectedIdempotent,
    detectedRegexNonIdempotent,
  };
}

let failed = 0;
let passed = 0;
const bad = (s) => { console.error(`  ✗ ${s}`); failed += 1 };
const ok = (s) => { passed += 1; console.log(`  ✓ ${s}`) };

console.log("[金丝雀] 检测器本身能不能失败");
{
  const c = canary();
  c.detectedNonIdempotent
    ? ok("非幂等锚点被检出（应用两次后文件变了）")
    : bad("检测器把非幂等锚点当成了幂等 —— 闸门失效");
  c.detectedIdempotent
    ? ok("幂等锚点不被误标（第二次命中 0 次、文件不变）")
    : bad("检测器把幂等锚点误标成非幂等 —— 会逼人写错修法");
  c.detectedRegexNonIdempotent
    ? ok("regex 非幂等锚点被检出（isolated 按正则重算，不再误判为 0）")
    : bad("检测器对 regex 非幂等锚点失明 —— R43-F2 回归");
  if (!c.ok) {
    console.log("\n金丝雀失败：检测器已经不能正确区分幂等与非幂等，后续真实锚点结论不可信。");
    console.log(`锚点幂等性：${passed} 通过 / ${failed} 失败`);
    process.exit(1);
  }
}

if (!fs.existsSync(VENDOR)) {
  console.log("\n[真实锚点] 跳过：本副本没有 vendor/community（构建输入不随包分发）。");
  console.log("金丝雀已通过 —— 装好的包里可以证明检测器有效，真实锚点请在仓库里跑。");
  console.log(`锚点幂等性：${passed} 通过 / ${failed} 失败`);
  process.exit(0);
}

fs.cpSync(VENDOR, TMP, { recursive: true });
// overlay/files 也要铺上：部分锚点的上下文依赖这些新增文件
const OVERLAY_FILES = path.join(ROOT, "overlay", "files");
if (fs.existsSync(OVERLAY_FILES)) fs.cpSync(OVERLAY_FILES, TMP, { recursive: true });

const EDITS = buildEdits();


/** 应用一轮，返回 { applied, missed:[{i,file,required}] }。不改判定逻辑，只复刻 build 的替换语义。 */
function applyOnce(round) {
  let applied = 0;
  const missed = [];
  for (const [i, e] of EDITS.entries()) {
    const fp = path.join(TMP, e.file);
    if (!fs.existsSync(fp)) {
      missed.push({ i, file: e.file, required: !!e.required, why: "文件不存在" });
      continue;
    }
    const src = fs.readFileSync(fp, "utf8");
    const want = e.count || 1;
    let hits;
    let next;
    if (e.regex) {
      const re = new RegExp(e.find, "g");
      hits = (src.match(re) || []).length;
      next = () => src.replace(new RegExp(e.find, "g"), () => e.replace);
    } else {
      hits = countOcc(src, e.find);
      next = () => (want === 1 ? src.replace(e.find, () => e.replace) : src.split(e.find).join(e.replace));
    }
    if (hits !== want) {
      missed.push({ i, file: e.file, required: !!e.required, why: `命中 ${hits} 次（要求 ${want}）`, round });
      continue;
    }
    fs.writeFileSync(fp, next());
    applied += 1;
  }
  return { applied, missed };
}

/** 整棵树的确定性摘要：排序路径 + 每文件 sha256。 */
function treeDigest(dir) {
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) files.push(path.relative(dir, p));
    }
  };
  walk(dir);
  files.sort();
  const h = crypto.createHash("sha256");
  for (const rel of files) {
    h.update(rel);
    h.update("\0");
    h.update(crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, rel))).digest());
    h.update("\n");
  }
  return { digest: h.digest("hex"), files };
}

const snapshot = (label) => {
  const out = {};
  for (const rel of treeDigest(TMP).files) out[rel] = fs.readFileSync(path.join(TMP, rel));
  return out;
};

console.log("\n[真实锚点] 同一份 vendor 上把 EDITS 应用两次");

const first = applyOnce(1);
const snap1 = snapshot("after-1");
const d1 = treeDigest(TMP);

const second = applyOnce(2);
const snap2 = snapshot("after-2");
const d2 = treeDigest(TMP);

/* ① 第一轮必须全部命中（否则这份 vendor 与 edits 已经不同步，幂等性结论没意义） */
const firstMiss = first.missed.filter((m) => m.required);
firstMiss.length === 0
  ? ok(`第一轮全部命中（applied=${first.applied}）`)
  : bad(`第一轮有 ${firstMiss.length} 条 required 锚点没命中，幂等性结论不可信：\n` +
      firstMiss.slice(0, 8).map((m) => `      #${m.i + 1} ${m.file} — ${m.why}`).join("\n"));

/* ② 第二轮之后整棵树必须字节不变。
      同样走棘轮：存量里 15 个文件会因重复插入而变，登记进基线；新增变化一律红。
      这一条与 ③ 互补：③ 点名到锚点，② 兜住「锚点自己没问题但组合起来出问题」的情形
      （比如某条锚点二次插入的内容被后面的锚点又改回原样，③ 看不出来但 ② 会）。 */
const BASELINE_FILE = path.join(ROOT, "scripts", "anchor-idempotent-baseline.json");
let baselineDoc = { known: [], changed_files: [] };
if (fs.existsSync(BASELINE_FILE)) {
  try { baselineDoc = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")); }
  catch (error) { bad(`基线文件读不出来（${error.message}）：${BASELINE_FILE}`); }
}
const baseline = Array.isArray(baselineDoc.known) ? baselineDoc.known : [];
const baselineKnown = new Set(baseline);
const fingerprint = (e) => crypto.createHash("sha256")
  .update(e.file).update("\0")
  .update(String(e.find)).update("\0")
  .update(String(e.replace)).digest("hex").slice(0, 16);

let changedFiles = [];
if (d1.digest === d2.digest) {
  ok(`二次应用后整树字节不变（${d2.files.length} 个文件，指纹 ${d2.digest.slice(0, 16)}…）`);
} else {
  changedFiles = d2.files.filter((rel) => {
    const a = snap1[rel];
    const b = snap2[rel];
    if (!a || !b) return true;
    return !a.equals(b);
  });
  /* 文件级白名单会被新锚点蹭用：只允许「基线内锚点自身涉及的文件」因已知重复插入而变化。 */
  const knownFiles = new Set(EDITS.filter((e) => baselineKnown.has(fingerprint(e))).map((e) => e.file));
  const freshFiles = changedFiles.filter((rel) => !knownFiles.has(rel));
  freshFiles.length === 0
    ? ok(`二次应用改动的文件全部在基线内（${changedFiles.length} 个，存量已知）`)
    : bad(`二次应用改动了 ${freshFiles.length} 个**基线外**文件：\n` +
        freshFiles.map((rel) => `      ${rel}`).join("\n"));
}

/* ③ 第二轮仍在命中的锚点 = 会重复插入的锚点。
      这一条独立于 ②：某个锚点重复插入但内容恰好相同（比如插进去又被后面的锚点覆盖），
      整树指纹可能不变，但语义上它仍然是错的。

      ——棘轮（ratchet）——
      本仓库存量里有 126 条锚点是这种写法（上游 1.7.25 一路继承下来的，不是本轮引入）。
      一次性全部改写成幂等形态风险远大于收益：每条都要重挑上下文、重跑全量门禁，
      而它们当前靠「构建总是从干净 vendor 拷贝开始」并没有实际造成故障。
      所以这里只拦**新增**：基线里登记过的放行，基线之外的必须幂等。
      要收紧就删基线里的条目 —— 只许减，不许加。 */
/* 指纹用 (file, find, replace) 三元组：同一文件里多条锚点共用同一个 find 的情况很常见
   （比如同一个 import 行被两处引用），只用 (file, find) 会让新增锚点蹭到存量指纹上。
   不用下标是因为下标会随锚点增删整体平移，基线就永远对不上。 */
/* 二次命中分两种，必须分开算：
     ① 锚点自己把 find 又吐了回去 —— 真不幂等，新加的这种要拦；
     ② 别的（存量）插入型锚点在第二轮把**整块原始代码**又插了一遍，
        于是本锚点的 find 在新副本里重新出现 —— 这不是本锚点的错。
   判别方法：拿第一轮结束后的快照，单独重放这一条。命中 0 次 = ②，锚点自身幂等。
   这比「整集重放」更接近真实构建（构建永远从干净 vendor 开始），也不会放过真问题：
   ① 在单独重放时仍然命中。 */
const hitAgain = [];
for (const [i, e] of EDITS.entries()) {
  if (second.missed.some((m) => m.i === i)) continue;
  const afterFirst = snap1[e.file] ? snap1[e.file].toString("utf8") : "";
  const isolated = isolatedHits(afterFirst, e);
  hitAgain.push({ i, file: e.file, required: !!e.required, fp: fingerprint(e), isolated });
}

const known = new Set(baseline);
const fresh = hitAgain.filter((m) => !known.has(m.fp) && m.isolated > 0);
const attributed = hitAgain.filter((m) => !known.has(m.fp) && m.isolated === 0);
if (attributed.length > 0) {
  console.log(`\n  说明：${attributed.length} 条新锚点在整集重放里二次命中，但单独重放命中 0 次 ——` +
    `\n  是存量插入型锚点（#139/#266 一类，replace 末尾原样吐回段落标记）把整块原始代码又插了一遍，` +
    `\n  不是这些锚点自身不幂等：`);
  console.log(attributed.map((m) => `      #${m.i + 1} ${m.file}  fp=${m.fp}`).join("\n"));
}

if (process.argv.includes("--write-baseline")) {
  /* R37 P0-1：`--write-baseline` 以前会把**当前全部**二次命中重写成基线，
     于是「新增 N 条违规 + 跑一次 --write-baseline」就能把它们洗成「存量」，
     而 verify 只看条数上限 200 —— 只要没超过就永远绿。
     现在默认只允许**缩减**：新增条目必须显式再加 --allow-new，
     并且把增删明细打出来，让它在评审里看得见。 */
  /* 只把**真的会重复插入**的锚点（单独重放仍命中，isolated > 0）写进基线。
     以前写的是 hitAgain 全量，里面混着 isolated === 0 的「被别人带出来」的锚点 ——
     它们本身是幂等的，登记进基线只会让条数虚高、让棘轮越来越钝。 */
  const duplicating = hitAgain.filter((m) => m.isolated > 0);
  const added = duplicating.filter((m) => !known.has(m.fp));
  const removed = baseline.filter((fp) => !duplicating.some((m) => m.fp === fp));
  const allowNew = process.argv.includes("--allow-new");
  console.log(`\n  基线变更：+${added.length} / -${removed.length}`);
  if (added.length > 0) {
    console.log(added.slice(0, 20).map((m) => `      + #${m.i + 1} ${m.file}  fp=${m.fp}`).join("\n"));
    if (added.length > 20) console.log(`      … 另有 ${added.length - 20} 条`);
  }
  if (removed.length > 0) {
    console.log(removed.slice(0, 20).map((fp) => `      - ${fp}`).join("\n"));
  }
  if (added.length > 0 && !allowNew) {
    bad(`--write-baseline 会让基线新增 ${added.length} 条（棘轮只许减不许加）。` +
      `\n      先把这些锚点改成幂等形态；确实要放宽，显式加 --allow-new 并在提交信息里说明原因。`);
  } else {
    fs.writeFileSync(BASELINE_FILE, JSON.stringify({
      _about: "锚点幂等性基线：这些锚点在二次应用时会再次命中（会重复插入）。只许减不许加。",
      _why: "存量继承自上游 1.7.25，当前靠「构建从干净 vendor 拷贝开始」兜住，未造成实际故障。",
      count: duplicating.length,
      known: duplicating.map((m) => m.fp).sort(),
      changed_files: changedFiles.slice().sort(),
    }, null, 2) + "\n");
    console.log(`\n  已写入基线：${duplicating.length} 条（另 ${hitAgain.length - duplicating.length} 条二次命中但不重复插入，不入基线）→ ${path.relative(ROOT, BASELINE_FILE)}`);
  }
}

fresh.length === 0
  ? ok(`新增锚点全部幂等（存量基线 ${known.size} 条，本次再次命中 ${hitAgain.length} 条）`)
  : bad(`有 ${fresh.length} 条**新增**锚点不幂等，会把同一段内容插第二遍：\n` +
      fresh.map((m) => `      #${m.i + 1} ${m.file}  fp=${m.fp}`).join("\n") +
      `\n      修法：把 find 的上文一行一起纳入并原样吐回，让二次应用命中 0 次。`);

/* 基线里已经不需要的条目（锚点被删或已改成幂等）要点出来，否则基线会越长越松。 */
const stale = baseline.filter((fp) => !hitAgain.some((m) => m.fp === fp));
if (stale.length > 0) {
  console.log(`\n  说明：基线里有 ${stale.length} 条已不再命中（锚点被删或已改成幂等），可以删掉。`);
}

/* ④ 报告里点出「靠找不到侥幸过关」的 required 锚点：
      它们不重复插入，但也不是设计上幂等——上游措辞一变就变成静默漏改。 */
const requiredButMissed = second.missed.filter((m) => m.required);
if (requiredButMissed.length > 0) {
  console.log(`\n  说明：${requiredButMissed.length} 条 required 锚点在第二轮未命中（内容已被自己消耗）。`);
  console.log("  这些锚点不会重复插入，但也不是「设计上幂等」——上游改了周边文字会静默漏改。");
}

console.log(`\n锚点幂等性：${passed} 通过 / ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
