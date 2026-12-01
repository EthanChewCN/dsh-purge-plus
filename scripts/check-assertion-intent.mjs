#!/usr/bin/env node
// [dsh-purge-plus] 断言形态审计（R26）
//
// 为什么还需要这一层：[60] 只锁「每个脚本有多少条断言」，变异门禁只证明「改坏一处
// 至少有一条断言会响」。两者之间有一整类东西它们都看不见 —— **写了断言，但那条断言
// 不测任何东西**。R11 的 18 条缺陷就是在「44/45 组全绿」下活着的，当时的问题正是
// 「断言只证明这行字符串还在文件里」。
//
// 这一层查四种形状。前两种是**硬失败**（语法级、零歧义的真错），后两种是**棘轮**
// （形状合法但会稀释断言强度，只许减不许增）：
//
//   硬失败 1. 参数倒置 —— 断言辅助函数的**第一个形参**是布尔语义（cond / v / ok …），
//            但调用处第一个实参是**纯字符串字面量**。说明有人按 `ok(说明, 条件)` 的
//            顺序在调一个 `(cond, label)` 签名的函数：条件被当成说明丢掉，断言恒真。
//
//   硬失败 2. 多余实参 —— 辅助函数只声明 1 个形参，调用处却给了 2 个以上。
//            多出来的被 JS 静默丢弃：本该显示的那句话不会出现在任何输出里。
//            （R26 实测命中 test-tracked.mjs:154 `ok(true, "包内模式：…")` ——
//             那句说明从来没打印过，输出里只有一行「✓ true」。）
//
//   棘轮 3. 弱断言 —— `ok(true, …)` 的条数。它不是断言，是「走到这里没抛异常」的
//            标记。合法，但**多了就等于没测**。`ok(false, …)` 不计：那是失败上报，
//            它不可能静默通过。
//
//   棘轮 4. 源文本断言 —— `<来自 readFileSync 的变量>.includes(…)` 这类断言的条数。
//            它们证明的是「这行字还在文件里」，不是「代码做对了事」。不是禁止
//            （有些地方确实只有字符串可查），而是新写的回归要尽量落在行为上。
//
// 反例判据（为什么 4 不是「见到 .includes 就算」）：`text.includes("凭据 0")` 里的
// `text` 是**渲染结果**，那是行为断言。所以判定要求变量能溯源到 `fs.readFileSync`。
//
// 用法：
//   node scripts/check-assertion-intent.mjs                    # 查 scripts/test-*.mjs
//   node scripts/check-assertion-intent.mjs --dir=DIR
//   node scripts/check-assertion-intent.mjs --update            # 人工确认后重写基线
//   node scripts/check-assertion-intent.mjs --json
// 退出码：0 通过 / 1 不通过

import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const argOf = (k, d) => {
  const hit = argv.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : d;
};
const ROOT = path.resolve(import.meta.dirname, "..");
const DIR = path.resolve(argOf("dir", path.join(ROOT, "scripts")));
const BASELINE = path.resolve(argOf("baseline", path.join(ROOT, "scripts", "assertion-intent-baseline.json")));
const asJson = argv.includes("--json");
const UPDATE = argv.includes("--update");

/** 布尔语义的形参名。命中即认为这个位置应该是条件。 */
const BOOL_PARAM = /^(cond|conds|condition|ok|okay|c|v|val|value|pass|passed|good|hit|yes)$/i;
/** 断言辅助函数的名字。只认这几个 —— 放宽会把普通函数调用卷进来。 */
const HELPER_NAMES = ["ok", "eq", "assert", "check", "expect"];

// ── 极简 JS 词法器：只为「把实参切开」，不建 AST ──────────────────
/* 需要处理的嵌套：字符串转义、模板串里的 ${…}、正则字面量里的括号、
   注释里的括号。任何一处漏掉都会让括号配平错位，进而把实参切错。
   R26 踩过一次：起始下标取成 "(" 本身 → depth 立刻变 1 → 顶层逗号永远切不开，
   整个后续代码被当成一个实参。所以这里从 openIdx + 1 开始扫。 */
function splitArgs(src, openIdx) {
  const args = [];
  let depth = 0;
  let cur = "";
  let i = openIdx + 1;
  let prevSignificant = "";
  const push = () => { args.push(cur.trim()); cur = ""; };

  for (; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === "/" && next === "/") {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      cur += src.slice(i, end);
      i = end - 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      cur += src.slice(i, stop);
      i = stop - 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === ch) break;
        j += 1;
      }
      cur += src.slice(i, j + 1);
      i = j;
      prevSignificant = ch;
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      let brace = 0;
      while (j < src.length) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "$" && src[j + 1] === "{") { brace += 1; j += 2; continue; }
        if (brace > 0 && src[j] === "}") { brace -= 1; j += 1; continue; }
        if (brace === 0 && src[j] === "`") break;
        j += 1;
      }
      cur += src.slice(i, j + 1);
      i = j;
      prevSignificant = "`";
      continue;
    }
    /* 正则字面量：只有在前一个有意义字符不可能是「值的结尾」时才当正则。 */
    if (ch === "/" && !/[)\]}\w$]/.test(prevSignificant || "")) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length) {
        const cj = src[j];
        if (cj === "\\") { j += 2; continue; }
        if (cj === "[") inClass = true;
        else if (cj === "]") inClass = false;
        else if (cj === "/" && !inClass) break;
        else if (cj === "\n") break;
        j += 1;
      }
      j += 1;
      while (j < src.length && /[a-z]/.test(src[j])) j += 1;
      cur += src.slice(i, j);
      i = j - 1;
      prevSignificant = "/";
      continue;
    }

    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0 && ch === ")") { push(); return { args, end: i }; }
      depth -= 1;
    }
    if (ch === "," && depth === 0) { push(); prevSignificant = ","; continue; }

    cur += ch;
    if (!/\s/.test(ch)) prevSignificant = ch;
  }
  push();
  return { args, end: src.length };
}

/** 只保留「代码」：注释与字符串字面量的内容替换成等长空白（保留换行），偏移量不变。
    为什么需要：
      · R26 第一版直接在原文上扫 `ok(`，注释里写的 `` `ok(true, "…")` `` 被当成真实
        调用报了「多余实参」；
      · 第二版只去注释，元测试文件里**当夹具用的代码字符串**（`const CLEAN = \`…\``）
        又被当成真实调用，一口气报了 7 条。
    判定只能看代码。模板串里的 `${…}` 是代码，保留（那里可以有真实调用）。 */
function codeOnly(src) {
  const out = src.split("");
  const blank = (a, b) => { for (let k = Math.max(0, a); k < Math.min(b, src.length); k += 1) if (out[k] !== "\n") out[k] = " "; };

  const walk = (from, to) => {
    let i = from;
    while (i < to) {
      const ch = src[i];
      const next = src[i + 1];
      if (ch === "/" && next === "/") {
        const nl = src.indexOf("\n", i);
        const stop = nl < 0 || nl > to ? to : nl;
        blank(i, stop); i = stop; continue;
      }
      if (ch === "/" && next === "*") {
        const close = src.indexOf("*/", i + 2);
        const stop = close < 0 || close + 2 > to ? to : close + 2;
        blank(i, stop); i = stop; continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < to) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === ch) break;
          j += 1;
        }
        blank(i + 1, j);      // 保留两侧引号，中间抹掉
        i = j + 1; continue;
      }
      if (ch === "`") {
        let j = i + 1;
        let segStart = j;
        while (j < to) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "$" && src[j + 1] === "{") {
            blank(segStart, j);
            /* 跳过 ${…}：括号配平（内部的字符串/模板先跳过，免得 } 被误计）。 */
            let depth = 1;
            let k = j + 2;
            while (k < to && depth > 0) {
              const ck = src[k];
              if (ck === '"' || ck === "'" || ck === "`") {
                const q = ck;
                k += 1;
                while (k < to) {
                  if (src[k] === "\\") { k += 2; continue; }
                  if (src[k] === q) break;
                  k += 1;
                }
              } else if (ck === "{") depth += 1;
              else if (ck === "}") depth -= 1;
              k += 1;
            }
            /* ${…} 内部是代码：递归处理（去注释、去内层字符串）。 */
            walk(j + 2, k - 1);
            j = k;
            segStart = j;
            continue;
          }
          if (src[j] === "`") break;
          j += 1;
        }
        blank(segStart, j);
        i = j + 1; continue;
      }
      i += 1;
    }
  };

  walk(0, src.length);
  return out.join("");
}

/** 整段实参是不是**一个**字符串字面量（含模板串）。
    只判「以引号开头」是不够的：`"cli_version" in compat` 也以引号开头，但它是
    表达式。R26 第一版就是这么误报的，所以这里要求引号闭合正好落在末尾。 */
function isPureStringLiteral(raw) {
  const s = raw.trim();
  if (!s) return false;
  const q = s[0];
  if (q !== '"' && q !== "'" && q !== "`") return false;
  let i = 1;
  while (i < s.length) {
    if (s[i] === "\\") { i += 2; continue; }
    if (q === "`" && s[i] === "$" && s[i + 1] === "{") return false;   // 带插值的模板串算表达式
    if (s[i] === q) return i === s.length - 1;
    i += 1;
  }
  return false;
}

/** 找出文件里自定义的断言辅助函数：名字 → 形参名数组。 */
function helperSignatures(src) {
  const out = new Map();
  const names = HELPER_NAMES.join("|");
  for (const m of src.matchAll(new RegExp(`(?:const|let|var)\\s+(${names})\\s*=\\s*(?:\\(([^)]*)\\)|([A-Za-z_$][\\w$]*))\\s*=>`, "g"))) {
    const params = (m[2] !== undefined ? m[2] : m[3] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!out.has(m[1])) out.set(m[1], params);
  }
  for (const m of src.matchAll(new RegExp(`function\\s+(${names})\\s*\\(([^)]*)\\)`, "g"))) {
    const params = m[2].split(",").map((s) => s.trim()).filter(Boolean);
    if (!out.has(m[1])) out.set(m[1], params);
  }
  return out;
}

/** 收集「来自磁盘源码」的变量名（含派生），用于识别源文本断言。 */
function sourceTextNames(src) {
  const names = new Set();
  for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*fs\.readFileSync\(/g)) names.add(m[1]);
  for (let round = 0; round < 6; round += 1) {
    let changed = false;
    for (const m of src.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^;\n]+)/g)) {
      const [, name, rhs] = m;
      if (names.has(name)) continue;
      for (const n of names) {
        if (new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`).test(rhs)) { names.add(name); changed = true; break; }
      }
    }
    if (!changed) break;
  }
  return names;
}

// ── 主流程 ────────────────────────────────────────────────────────
const files = fs.readdirSync(DIR).filter((n) => /^test-.*\.mjs$/.test(n)).sort();
const findings = [];                 // 硬失败
const perFile = {};                  // { srcText, weak }
let totalAssertions = 0;

for (const file of files) {
  const src = fs.readFileSync(path.join(DIR, file), "utf8");
  /* 判定在**只剩代码**的副本上扫；取实参仍用原文（偏移一致）。
     注释里举的例子、以及夹具字符串里的代码，都不是真实调用。 */
  const masked = codeOnly(src);
  const sigs = helperSignatures(src);
  const srcNames = sourceTextNames(src);

  let srcText = 0;
  for (const n of srcNames) {
    const re = new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\s*\\.\\s*(includes|indexOf|match|search)\\s*\\(`, "g");
    /* 同样只在**代码**上数：夹具字符串里写的 `src.includes(…)` 不是一次真实断言。 */
    srcText += (masked.match(re) || []).length;
  }

  let weak = 0;
  let calls = 0;
  for (const name of HELPER_NAMES) {
    const re = new RegExp(`(?<![\\w$.])${name}\\s*\\(`, "g");
    let m;
    while ((m = re.exec(masked)) !== null) {
      const before = masked.slice(Math.max(0, m.index - 12), m.index);
      if (/(const|let|var|function)\s+$/.test(before)) continue;   // 定义处，不是调用
      const { args } = splitArgs(src, m.index + m[0].length - 1);
      if (args.length === 0) continue;
      calls += 1;
      const line = src.slice(0, m.index).split("\n").length;
      const sig = sigs.get(name);

      /* 弱断言：条件写成 true。`ok(false, …)` 是失败上报，不可能静默通过，不计。 */
      if (args[0].trim() === "true") weak += 1;

      if (!sig) continue;
      if (sig.length >= 1 && BOOL_PARAM.test(sig[0]) && isPureStringLiteral(args[0]) && args.length >= 2) {
        findings.push({
          file, line, kind: "inverted", call: name,
          detail: `${name}(${sig.join(", ")}) 的第一个形参是条件，调用却先给了一句说明`,
        });
      }
      if (sig.length === 1 && args.length >= 2) {
        findings.push({
          file, line, kind: "extra", call: name,
          detail: `${name}(${sig[0]}) 只接收 1 个实参，多给的 ${args.length - 1} 个被静默丢弃`,
        });
      }
    }
  }
  totalAssertions += calls;
  if (srcText > 0 || weak > 0) perFile[file] = { srcText, weak };
}

const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, "utf8"))
  : { files: {} };
const baseFiles = baseline.files || {};
const sum = (k) => Object.values(baseFiles).reduce((a, b) => a + (Number(b[k]) || 0), 0);
const curSum = (k) => Object.values(perFile).reduce((a, b) => a + (Number(b[k]) || 0), 0);

if (UPDATE) {
  const next = { generatedAt: new Date().toISOString(), files: perFile };
  fs.writeFileSync(BASELINE, JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(`断言形态基线已更新：${Object.keys(perFile).length} 个文件`
    + ` · 源文本断言 ${curSum("srcText")} · 弱断言 ${curSum("weak")}`);
  process.exit(0);
}

/* 棘轮：两个方向都只许减。新出现的文件同样算增加（否则新建脚本就能绕过）。 */
const grew = [];
for (const [file, cur] of Object.entries(perFile)) {
  const b = baseFiles[file] || { srcText: 0, weak: 0 };
  for (const k of ["srcText", "weak"]) {
    const was = Number(b[k]) || 0;
    const now = Number(cur[k]) || 0;
    if (now > was) grew.push(`${file}：${k === "srcText" ? "源文本断言" : "弱断言"} ${was} → ${now}`);
  }
}

const problems = [];
if (files.length === 0) problems.push(`没有找到任何 test-*.mjs：${DIR}`);
for (const f of findings) {
  const tag = { inverted: "参数倒置", extra: "多余实参" }[f.kind];
  problems.push(`${f.file}:${f.line} ${tag} —— ${f.detail}`);
}
if (grew.length > 0) problems.push(`断言强度变弱（只许减不许增）：${grew.join("；")}`);

const result = {
  dir: DIR,
  files: files.length,
  assertions: totalAssertions,
  findings,
  sourceText: { current: curSum("srcText"), baseline: sum("srcText"), byFile: perFile },
  weak: { current: curSum("weak"), baseline: sum("weak") },
  grew,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`断言形态：${files.length} 个脚本 · ${totalAssertions} 个调用点`
    + ` · 倒置 0 / 多余实参 0`
    + ` · 源文本断言 ${result.sourceText.current}（基线 ${result.sourceText.baseline}）`
    + ` · 弱断言 ${result.weak.current}（基线 ${result.weak.baseline}）· OK`);
} else {
  console.log(`断言形态：${files.length} 个脚本 · ${totalAssertions} 个调用点`
    + ` · 源文本断言 ${result.sourceText.current}（基线 ${result.sourceText.baseline}）`
    + ` · 弱断言 ${result.weak.current}（基线 ${result.weak.baseline}）`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
