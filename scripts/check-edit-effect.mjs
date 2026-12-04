#!/usr/bin/env node
// [dsh-purge-plus] 编辑进产物（R23 审计 §5 → R27 落地）
//
// 为什么需要这一层：`overlay/edits.mjs` 里写着 391 条锚点编辑，构建器把它们
// 一条条打上去，然后打印 `applied=391 warned=0`。**没有任何东西核对过产物。**
//
// 于是这一类故障永远静默：
//   · 加了一条编辑，但它 `file` 指的路径不在产物里（打在了别处）
//   · 加了一条编辑，但它改的那段随后被 `overlay/files` 整文件覆盖（白打）
//   · 加了一条编辑，`find` 在产物里根本不出现（锚点写错了，构建器"没命中"却
//     因为 `required:false` 只 warn 不 die —— R24 起 warn 会 die，但那是另一条）
//
// 判据（R23 审计 §5 提议、R27 实测校准）：
//   对每条编辑，在**产物**里二选一成立即可 ——
//     ① 效果在：`replace` 里有、`find` 里没有的那些行，至少一行逐字出现在产物里
//     ② 锚点被吃掉：`find` 在产物里已经找不到（说明这条编辑落过，或被后序编辑覆盖）
//
// 为什么不能要求「全部新增行都在」：后序编辑会合法地改写前序编辑的产物。
// R27 实测该口径有 28 条假红（`coveragePending(id) {` 这类被后面的编辑又改了一遍）。
// 为什么不能只要求「find 在产物里找不到」：R23 实测 98/391 条编辑打完之后
// `find` 仍在产物里（`replace` 里含 `find` 的子串，或同一段文本出现多次只打了一处）。
//
// 两条合起来（`effect || consumed`）在 R27 的实测里：335 条可判、0 条失败。
//
// **「find 在产物里找不到」不能单独算通过**（R27 审计抓到的洞）：
// 它有两种来源 —— (a) 这条编辑真的打上去了；(b) 这条 find 从来就不存在于基线里
// （锚点写错 / 目标文件选错 / 产物是旧的）。实测：一条 find 是随口编的假编辑，
// 在只看 (a) 的判据下照样判绿。所以 consumed 还要求 find 有出处：
//   要么在 `vendor/community` 里真实存在过，要么是**前面某条编辑的 replace 造出来的**
// （链式编辑）。两条都不成立 → 这条编辑没有对象可打，判红。
//
// 用法：
//   node scripts/check-edit-effect.mjs
//   node scripts/check-edit-effect.mjs --pkg DIR --json
// 退出码：0 通过 / 1 有编辑没有落进产物

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const REPLAY_BASELINE = path.join(import.meta.dirname, "edit-replay-baseline.json");
const PKG = path.resolve(argOf("pkg",
  fs.existsSync(path.join(ROOT, "dist", "build", "package"))
    ? path.join(ROOT, "dist", "build", "package")
    : ROOT));
const asJson = argv.includes("--json");

/* --edits= 是给回归用的：合成夹具需要自己那份 edits 模块，不能拿真仓库的 391 条。 */
const editsPath = path.resolve(argOf("edits", path.join(ROOT, "overlay", "edits.mjs")));
/* 基线：构建前的上游树。用来回答「这条锚点在被打之前到底存不存在」。 */
const VENDOR = path.resolve(argOf("vendor", path.join(ROOT, "vendor", "community")));
/* 发布包里没有 vendor/community（那是构建输入，不进产物）。所以「锚点在基线里存不存在」
   这一层只能在仓库侧判；包内如实报「无基线可核对 N 条」，不假装核过了。
   包内仍然能判「锚点还在、效果不在」和「目标文件不在产物里」这两类。 */
const VENDOR_OK = fs.existsSync(VENDOR);
if (!fs.existsSync(editsPath)) {
  console.error(`FAIL 找不到 ${editsPath}（编辑定义处）`);
  process.exit(1);
}
const { buildEdits, resolveRepo } = await import(pathToFileURL(editsPath).href);
const EDITS = buildEdits(resolveRepo());

/** 产物里的文件内容缓存：391 条编辑反复读同几个文件。 */
const cache = new Map();
const read = (fp) => {
  if (!cache.has(fp)) {
    let text = null;
    try { text = fs.readFileSync(fp, "utf8"); } catch { text = null; }
    cache.set(fp, text);
  }
  return cache.get(fp);
};

/** replace 里「新写进去的行」：出现在 replace、不在 find、且不含替换占位。
 *  含 `$1` / `$&` 这类占位的行无法逐字比对（产物里是捕获到的原文），跳过。
 *  **但普通美元符号不算占位** —— 以前写的是 `l.includes("$")`，于是
 *  `const cost = "$5";` 或 `\$HOME` 这类新行被整行丢弃，等于没校验。 */
const PLACEHOLDER = /\$(?:\d|&|`|'|\$)/;
function newLines(find, replace) {
  return String(replace).split("\n").map((l) => l.trim())
    .filter((l) => l && !PLACEHOLDER.test(l) && !find.includes(l));
}
function countOcc(text, needle) {
  if (typeof needle !== "string" || needle.length === 0) return 0;
  let n = 0;
  let at = 0;
  while ((at = text.indexOf(needle, at)) !== -1) { n += 1; at += needle.length; }
  return n;
}

const failures = [];
const noCriterion = [];
/* 基线里这条 find 真实存在过吗？（构建前的上游树） */
const vendorCache = new Map();
const readVendor = (fp) => {
  if (!vendorCache.has(fp)) {
    let t = null;
    try { t = fs.readFileSync(fp, "utf8"); } catch { t = null; }
    vendorCache.set(fp, t);
  }
  return vendorCache.get(fp);
};
function vendorHas(files, find) {
  return files.map((f) => path.join(VENDOR, f)).some((fp) => {
    const t = readVendor(fp);
    return t !== null && t.includes(find);
  });
}

/* 这条 find 是不是**前面某条编辑**造出来的（链式编辑）。
   同一条链上，前序编辑的 replace 里出现了这段文本，就说明它本来就不该在基线里。 */
function predecessorMade(idx, files, find) {
  for (let k = 0; k < idx; k += 1) {
    const p = EDITS[k];
    const pf = Array.isArray(p.file) ? p.file : [p.file];
    if (!pf.some((f) => files.includes(f))) continue;
    if (String(p.replace || "").includes(find)) return true;
  }
  return false;
}

function replayProduct(file) {
  if (!VENDOR_OK) return null;
  const original = readVendor(path.join(VENDOR, file));
  if (original === null) return null;
  let text = original;
  for (const p of EDITS) {
    if (p.file !== file) continue;
    const want = Number.isInteger(p.count) && p.count > 0 ? p.count : 1;
    const hits = p.regex
      ? (text.match(new RegExp(p.find, "g")) || []).length
      : countOcc(text, p.find);
    if (hits !== want) {
      if (p.required) return { ok: false, text: "", failed: p.id ?? "?" };
      continue;
    }
    text = p.regex
      ? text.replace(new RegExp(p.find, "g"), () => p.replace)
      : (want === 1 ? text.replace(p.find, () => p.replace) : text.split(p.find).join(p.replace));
  }
  return { ok: true, text, failed: "" };
}

if (argv.includes("--write-replay")) {
  const files = [...new Set(EDITS.filter((e) => !e.regex && (e.count || 1) > 1).map((e) => e.file))];
  const doc = { note: "多处编辑从 vendor 顺序重放后的 SHA256；随包分发，包内无需 vendor 也能核对。", files: {} };
  for (const file of files) {
    const replay = replayProduct(file);
    if (!replay?.ok) {
      console.error(`✗ 无法重放 ${file}：#${replay?.failed || "无 vendor"}`);
      process.exit(1);
    }
    doc.files[file] = createHash("sha256").update(replay.text).digest("hex");
  }
  fs.writeFileSync(REPLAY_BASELINE, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`✓ 多处编辑重放基线：${files.length} 个文件 → ${REPLAY_BASELINE}`);
  process.exit(0);
}
const replayDoc = fs.existsSync(REPLAY_BASELINE)
  ? JSON.parse(fs.readFileSync(REPLAY_BASELINE, "utf8")) : { files: {} };

let unprovenanced = 0;
let effect = 0;
let consumed = 0;

for (const [it, e] of EDITS.entries()) {
  const files = Array.isArray(e.file) ? e.file : [e.file];
  const find = typeof e.find === "string" ? e.find : "";
  const replace = typeof e.replace === "string" ? e.replace : "";
  const shipped = files.map((f) => path.join(PKG, f)).filter((fp) => read(fp) !== null);
  const id = e.id ?? it + 1;

  /* 目标文件不在产物里：这条编辑不可能有效果。regex 型编辑的 find 是正则源串，
     拿去做字面量查找没有意义，所以只判「文件在不在」。 */
  /* 多文件编辑里**每一个**都必须在产物里（R27 审计）：旧判据只要求「至少一个在」，
     于是 `file: ["a.js", "b.js"]` 里 b.js 不存在、或 b.js 根本没被改到，都算通过。 */
  if (shipped.length !== files.length) {
    const missing = files.filter((f) => read(path.join(PKG, f)) === null);
    failures.push(`#${id} 编辑的目标文件不在产物里：${missing.join(",")}`);
    continue;
  }

  const lines = newLines(find, replace);
  const texts = shipped.map(read);
  const want = Number.isInteger(e.count) && e.count > 0 ? e.count : 1;
  const stillThere = !e.regex && find !== "" && texts.some((t) => t.includes(find));
  if (!e.regex && find === replace) {
    failures.push(`#${id} ${files[0]} —— find 与 replace 相同，编辑为空操作`);
    continue;
  }
  /* 效果行还必须在基线里不存在，避免 /** 这类通用行让编辑无条件通过。 */
  const hasEffect = lines.some((l) => texts.some((t) => t.includes(l))
    && (!VENDOR_OK || !files.map((f) => path.join(VENDOR, f)).some((fp) => {
      const vt = readVendor(fp);
      return vt !== null && vt.includes(l);
    })));
  /* count>1 必须证明全部 occurrence，不接受「NEW + OLD」这种只打了一处的半成品。
     完整 replace 数达到 count 时通过；find 全消失则交给下方 consumed 检查，
     保留「后序编辑覆盖前序效果」的合法链式形态。此判据先于 newLines/noCriterion，
     所以含 $ 占位的效果行也不能成为多处编辑的逃生口。 */
  if (!e.regex && want > 1) {
    /* 仓库侧最可靠的证据是**从 vendor 按 EDITS 顺序完整重放**。最终文本里的
       replace 计数没有生产者身份：两条编辑共用 noTarget 时，后一条的 5 处可以把
       前一条缺失的 4 处也洗绿。重放把每个 find 的命中数与最终字节一起锁住。 */
    if (files.length === 1) {
      const replay = replayProduct(files[0]);
      if (replay !== null) {
        if (replay.ok && replay.text === texts[0]) { effect += 1; continue; }
        failures.push(`#${id} ${files[0]} —— 多处编辑顺序重放与产物不一致${replay.failed ? `（重放在 #${replay.failed} 失配）` : ""}`);
        continue;
      }
      /* 包内没有 vendor：使用随包发布的重放哈希，同一故障不能在安装后失去判据。 */
      const expected = replayDoc.files?.[files[0]];
      const actual = createHash("sha256").update(texts[0]).digest("hex");
      if (expected && actual === expected) { effect += 1; continue; }
      failures.push(`#${id} ${files[0]} —— 包内多处编辑重放哈希${expected ? "不匹配" : "缺失"}`);
      continue;
    }
    const sameFiles = (p) => {
      const pf = Array.isArray(p.file) ? p.file : [p.file];
      return pf.length === files.length && pf.every((f) => files.includes(f));
    };
    /* 替换文本的「净值」要扣除 vendor 预存，也要加回已经被前序编辑消费掉的预存。
       例如 vendor=OLD OLD NEW NEW、①NEW→GONE×2、②OLD→NEW×2，最终 NEW×2
       全是第②笔的新证据，不能被 vendor 的旧 NEW 抵成零。递归只向前看，必然终止。 */
    const netHitsOf = (replacement, before) => texts.map((t, i) => {
      if (!replacement) return 0;
      const vendorText = VENDOR_OK ? readVendor(path.join(VENDOR, files[i])) : null;
      let preexisting = vendorText === null ? 0 : countOcc(vendorText, replacement);
      for (let k = 0; k < before; k += 1) {
        const p = EDITS[k];
        if (p.regex || p.find !== replacement || !sameFiles(p)) continue;
        const pw = Number.isInteger(p.count) && p.count > 0 ? p.count : 1;
        if (netHitsOf(String(p.replace || ""), k)[i] >= pw) {
          preexisting = Math.max(0, preexisting - pw);
        }
      }
      return Math.max(0, countOcc(t, replacement) - preexisting);
    });
    const directHits = netHitsOf(replace, it);
    if (directHits.every((n) => n >= want)) { effect += 1; continue; }
    if (stillThere) {
      failures.push(`#${id} ${files[0]} —— 多处锚点仅部分应用（要求 ${want} 处，新增完整替换 ${directHits.join("/")}，旧锚点仍在）`);
      continue;
    }
    /* find 全灭也不够：另一处编辑可能把剩余 OLD 改成 FINAL，留下 NEW+FINAL
       这种「第一笔只打了一处」的半成品。只有后序编辑消费的是本笔的 **replace**，
       且自己的替换产物也达到同一 count，才承认这条链。 */
    const successorProves = (fromReplacement, start, seen = new Set()) => {
      if (seen.has(fromReplacement)) return false;
      seen.add(fromReplacement);
      for (let k = start + 1; k < EDITS.length; k += 1) {
        const p = EDITS[k];
        if (p.regex || p.find !== fromReplacement || !sameFiles(p)) continue;
        const pw = Number.isInteger(p.count) && p.count > 0 ? p.count : 1;
        if (pw < want) continue;
        const nextReplacement = String(p.replace || "");
        if (netHitsOf(nextReplacement, k).every((n) => n >= want)) return true;
        if (nextReplacement && successorProves(nextReplacement, k, new Set(seen))) return true;
      }
      return false;
    };
    if (successorProves(replace, it)) { consumed += 1; continue; }
    failures.push(`#${id} ${files[0]} —— 多处编辑缺少 ${want} 处独立产物证据（不能用锚点全灭冒充全部应用）`);
    continue;
  } else if (hasEffect) { effect += 1; continue; }

  /* regex 型：find 是匹配器不是字面量，`consumed` 判不了 —— 只看效果。 */
  if (e.regex) {
    if (lines.length === 0) { noCriterion.push(`#${e.id ?? "?"}`); continue; }
    failures.push(`#${id} ${files[0]} —— regex 锚点还在、效果不在（这条编辑没落进产物）`);
    continue;
  }

  if (!stillThere) {
    /* 「产物里找不到 find」不能单独算通过 —— 它有两种完全不同的来源：
         (a) 这条编辑真的打上去了，find 被 replace 吃掉；
         (b) 这条 find 从来就不存在于基线里（锚点写错 / 目标文件选错 / 产物是旧的）。
       R27 实测：一个 find 是随口编的假编辑，在旧版判据下**照样判绿**（走 (b) 却被当成 (a)）。
       所以这里要回头问基线：find 要么在 vendor 里真实存在过，要么是**前面某条编辑的
       replace 造出来的**（链式编辑）。两条都不成立 → 这条编辑没有对象可打。 */
    const made = predecessorMade(it, files, find);
    if (!VENDOR_OK && !made) { unprovenanced += 1; consumed += 1; continue; }
    if (made || vendorHas(files, find)) { consumed += 1; continue; }
    failures.push(`#${id} ${files[0]} —— 锚点在基线里从来不存在（vendor 里没有，也没有前序编辑造出它）`);
    continue;
  }
  if (lines.length === 0) { noCriterion.push(`#${id}`); continue; }
  failures.push(`#${id} ${files[0]} —— 锚点还在、效果不在（这条编辑没落进产物）`);
}

const result = {
  edits: EDITS.length,
  /* 「可判」不能把「包内无基线可核对」的那些算进去（R27 审计：包内 judged 是虚的）。 */
  judged: effect + consumed - unprovenanced,
  effect,
  consumed,
  noCriterion: noCriterion.length,
  unprovenanced,
  vendorAvailable: VENDOR_OK,
  failures,
  ok: failures.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`编辑进产物：${result.edits} 条 · 可判 ${result.judged} 条`
    + `（效果在 ${result.effect} / 锚点已吃 ${result.consumed}）`
    + ` · 无字节判据 ${result.noCriterion} 条 · 无基线可核对 ${result.unprovenanced} 条`
    + `（${result.vendorAvailable ? "仓库侧，基线在场" : "包内，vendor 不在"}） · OK`);
} else {
  console.log(`编辑进产物：${result.edits} 条 · 可判 ${result.judged} 条 · 未落进产物 ${failures.length} 条`
    + ` · 无基线可核对 ${result.unprovenanced} 条`);
  for (const f of failures) console.error(`  FAIL ${f}`);
}
process.exit(result.ok ? 0 : 1);
