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
import { listTestScripts } from "./verify-groups.mjs";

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
/* 只收「一看就是布尔」的名字。R26 审计实测：把 `value`/`val` 算进来会让
   `expect(value, expected)` / `check(value, pattern)` 这类「值+期望」签名的辅助函数
   被误判成参数倒置 —— 误报比漏报更致命，没人会为天天假红的门禁改代码。 */
const BOOL_PARAM = /^(cond|conds|condition|ok|okay|c|v|pass|passed)$/i;
/** 断言辅助函数的名字。只认这几个 —— 放宽会把普通函数调用卷进来。 */
const HELPER_NAMES = ["ok", "eq", "assert", "check", "expect"];

/** 「注册器」判定（R27）：`const check = (name, fn) => tests.push({ name, fn })`。
 *  这种函数把用例登记进数组，**本身不是断言** —— 它的第一条实参是一句说明，
 *  第二条是一个待跑的函数。R26 把它们当断言调用点数了进去（test-coverage /
 *   test-cleanup 合计约 62 个），于是「1713 个调用点」里有 62 个根本不是断言。
 *  判据要两边同时成立才认：形参名是回调语义，且实参确实是函数字面量。
 *  只认形参名会把 `check(value, pattern)` 这类「值+期望」误判。 */
const REGISTRAR_LAST_PARAM = /^(fn|cb|callback|test|body|run)$/i;
const FUNC_LITERAL = /^(?:async\s*)?(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/;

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
    /* `return /re/.test(x)` 里 `/` 前面那个有意义字符是 `n`（单词字符），旧判据把它
       当除号 —— 于是 `[` 加深括号、`"` 开一个跑到下一个引号的字符串，**文件后半截
       全被抹白**（R26 §2.1 记录过的灾难，R27 审计实测仍可复现）。关键字之后一律按
       正则处理。 */
    if (ch === "/" && (!/[)\]}\w$]/.test(prevSignificant || "")
      || /\b(return|typeof|case|in|of|yield|delete|void|instanceof|do|else|await|throw|new)\s*$/.test(src.slice(Math.max(0, i - 14), i)))) {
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
    /* 正则字面量的判定要靠「前一个有意义字符」：`/` 前面不可能是值的结尾时才是正则，
       否则是除号。splitArgs 一开始就有这个分支，codeOnly 漏了 —— 后果是**灾难性**的：
       `test-p20.mjs` 里一个 `/op: ["']sessionGraph["']/` 被当成字符串开头，
       文件后半截全被抹白，60 个真实调用点凭空消失，而门禁照样全绿。
       R26 审计（R26-intent.md §2.1）实测：全树被藏 100 个调用点、14 条源文本断言。 */
    let prevSignificant = "";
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
        i = j + 1; prevSignificant = "`"; continue;
      }
      /* `return /re/.test(x)` 里 `/` 前面那个有意义字符是 `n`（单词字符），旧判据把它
       当除号 —— 于是 `[` 加深括号、`"` 开一个跑到下一个引号的字符串，**文件后半截
       全被抹白**（R26 §2.1 记录过的灾难，R27 审计实测仍可复现）。关键字之后一律按
       正则处理。 */
    if (ch === "/" && (!/[)\]}\w$]/.test(prevSignificant || "")
      || /\b(return|typeof|case|in|of|yield|delete|void|instanceof|do|else|await|throw|new)\s*$/.test(src.slice(Math.max(0, i - 14), i)))) {
        /* 正则字面量：整体保留（它是代码），但要跳过它，免得里面的引号/括号
           被后面的分支当成字符串或配平。 */
        let j = i + 1;
        let inClass = false;
        while (j < to) {
          const cj = src[j];
          if (cj === "\\") { j += 2; continue; }
          if (cj === "[") inClass = true;
          else if (cj === "]") inClass = false;
          else if (cj === "/" && !inClass) break;
          else if (cj === "\n") break;
          j += 1;
        }
        j += 1;
        while (j < to && /[a-z]/.test(src[j])) j += 1;
        i = j; prevSignificant = "/"; continue;
      }
      if (!/\s/.test(ch)) prevSignificant = ch;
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
    /* 模板串的 `${…}`：跳过（括号配平），它仍然是**一个字符串值**，不是布尔表达式。
       R26 审计 §3.2 把「带插值的模板串首实参」列为最可能的真实漏报形态 ——
       `ok(`说明 ${x}`, cond)` 这种写法以前直接放过去了。 */
    if (q === "`" && s[i] === "$" && s[i + 1] === "{") {
      let depth = 1;
      let k = i + 2;
      while (k < s.length && depth > 0) {
        const ck = s[k];
        if (ck === "\\") { k += 2; continue; }
        if (ck === "{") depth += 1;
        else if (ck === "}") depth -= 1;
        k += 1;
      }
      i = k;
      continue;
    }
    if (s[i] === q) return i === s.length - 1;
    i += 1;
  }
  return false;
}

/** 找出文件里自定义的断言辅助函数：名字 → 形参名数组。
 *  必须在**只剩代码**的副本上扫：夹具字符串里写的 `const ok = (m) => …` 不是真定义，
 *  让它们参与签名推断会让同一文件里的真实调用全部误判（R26 审计 §3.1 实测过）。 */
function helperSignatures(code) {
  const out = new Map();
  const names = HELPER_NAMES.join("|");
  /* 形参去掉默认值：`(cond = true, label = "")` 里第一个形参名是 `cond`，
     不剥的话整条倒置判据都失效（R26 审计 §3.2 漏报第 6 条）。 */
  const parse = (raw) => raw.split(",").map((s) => s.split("=")[0].trim()).filter(Boolean);
  const shapes = [
    /* const ok = (a, b) => … / const ok = a => … / const ok = function (a, b) { */
    new RegExp(`(?:const|let|var)\\s+(${names})\\s*=\\s*(?:(?:async\\s*)?function\\s*\\(([^)]*)\\)|\\(([^)]*)\\)\\s*=>|([A-Za-z_$][\\w$]*)\\s*=>)`, "g"),
    /* function ok(a, b) { */
    new RegExp(`function\\s+(${names})\\s*\\(([^)]*)\\)`, "g"),
    /* 对象方法简写 / 裸赋值：ok: (a, b) => … 或 ok = (a, b) => … */
    new RegExp(`(?:^|[^.\\w$])(${names})\\s*[:=]\\s*\\(([^)]*)\\)\\s*=>`, "gm"),
  ];
  for (const re of shapes) {
    for (const m of code.matchAll(re)) {
      const raw = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4] || "");
      if (!out.has(m[1])) out.set(m[1], parse(raw));
    }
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
      /* `const lines = src.split("\n")` 之后 `lines.includes(x)` 是**数组成员判断**，
         不是「这行字还在文件里」。遇到产出数组的方法就停止传播（R27 审计）。 */
      if (/\.(split|map|filter|concat|slice|match|matchAll)\s*\(|Array\.from\s*\(/.test(rhs)) continue;
      for (const n of names) {
        if (new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\b`).test(rhs)) { names.add(name); changed = true; break; }
      }
    }
    if (!changed) break;
  }
  return names;
}

// ── 主流程 ────────────────────────────────────────────────────────
const files = listTestScripts(DIR);
const findings = [];                 // 硬失败
const perFile = {};                  // { calls, srcText, weak }
const noCallSites = [];              // 一个断言调用点都没有的脚本（恒绿的空壳）
const throwsOnly = [];               // 只靠 throw 断言的脚本（合法，但要看得见）
let totalAssertions = 0;
let totalRegistrars = 0;

for (const file of files) {
  const src = fs.readFileSync(path.join(DIR, file), "utf8");
  /* 判定在**只剩代码**的副本上扫；取实参仍用原文（偏移一致）。
     注释里举的例子、以及夹具字符串里的代码，都不是真实调用。 */
  const masked = codeOnly(src);
  /* 必须是 masked 不是 src：注释/夹具字符串里写一句 `const ok = (说明, 条件) => …`
     就能把签名钉成诱饵那份，整份文件的「参数倒置」硬判据随之失效（R27 审计实测）。 */
  const sigs = helperSignatures(masked);
  const srcNames = sourceTextNames(src);

  let srcText = 0;
  for (const n of srcNames) {
    const re = new RegExp(`\\b${n.replace(/\$/g, "\\$")}\\s*\\.\\s*(includes|indexOf|match|search)\\s*\\(`, "g");
    /* 同样只在**代码**上数：夹具字符串里写的 `src.includes(…)` 不是一次真实断言。 */
    srcText += (masked.match(re) || []).length;
  }

  /* 第三种失败路径：直接 `throw new Error(...)`。
     test-intel-net.mjs 全程用它断言（14 个用例、零个 ok()），R27 之前靠
     「14 个 check( 也算调用点」蒙混过关；注册器被正确排除之后它就露出来了。
     那不是空壳，所以「空壳」的判据要把它算进去 —— 否则门禁会逼人把
     throw 改写成 ok()，那只是换个写法，不是加强。 */
  /* 失败路径不止 `throw new X(`。R27 审计实测：`throw err` / `assert.throws(…)` /
     `t.throws()` / `process.exitCode = 1` 全被漏掉 —— 换一种写法就能把路径从账本上抹掉。 */
  const throws = (masked.match(/\bthrow\s+(?:new\s+)?[A-Za-z_$][\w$]*/g) || []).length
    + (masked.match(/\.throws\s*\(/g) || []).length
    + (masked.match(/\bprocess\s*\.\s*exitCode\s*=/g) || []).length;

  let weak = 0;
  let calls = 0;
  let registrars = 0;
  for (const name of HELPER_NAMES) {
    const re = new RegExp(`(?<![\\w$.])${name}\\s*\\(`, "g");
    let m;
    while ((m = re.exec(masked)) !== null) {
      const before = masked.slice(Math.max(0, m.index - 12), m.index);
      if (/(const|let|var|function)\s+$/.test(before)) continue;   // 定义处，不是调用
      const { args } = splitArgs(src, m.index + m[0].length - 1);
      if (args.length === 0) continue;
      const sig = sigs.get(name);

      /* 注册器：登记用例，不是断言。不计入调用点，也不参与倒置/弱断言判定
         —— 它的第一条实参本来就是一句说明，按断言形状去判只会假红。 */
      if (sig && sig.length >= 2
        && REGISTRAR_LAST_PARAM.test(sig[sig.length - 1])
        && FUNC_LITERAL.test(args[args.length - 1].trim())) {
        registrars += 1;
        continue;
      }

      calls += 1;
      const line = src.slice(0, m.index).split("\n").length;

      /* 弱断言：条件写成 true。`ok(false, …)` 是失败上报，不可能静默通过，不计。 */
      /* 先剥注释与包裹括号：条件写成 true 但中间夹一段注释、或外面多包一层括号，
         都还是弱断言。旧判据是「trim 之后恰好等于 true」，多打六个字符就绕过去了
         （R27 审计实测）。 */
      const condText = args[0]
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "")
        .trim()
        .replace(/^\(+\s*|\s*\)+$/g, "");
      if (condText === "true") weak += 1;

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
  totalRegistrars += registrars;
  if (calls > 0 || srcText > 0 || weak > 0 || throws > 0) perFile[file] = { calls, srcText, weak, throws, registrars };
  if (calls === 0 && throws > 0) throwsOnly.push(`${file}（${throws} 处 throw）`);
  if (calls === 0 && throws === 0) noCallSites.push(file);
}

const baseline = fs.existsSync(BASELINE)
  ? JSON.parse(fs.readFileSync(BASELINE, "utf8"))
  : { files: {} };
const baseFiles = baseline.files || {};
const baseFloors = baseline.callFloors || null;
const realBaseline = BASELINE === path.join(ROOT, "scripts", "assertion-intent-baseline.json")
  && DIR === path.join(ROOT, "scripts");
const sum = (k) => Object.values(baseFiles).reduce((a, b) => a + (Number(b[k]) || 0), 0);
const curSum = (k) => Object.values(perFile).reduce((a, b) => a + (Number(b[k]) || 0), 0);

/* 棘轮。三个指标，方向不同：
     calls    只许**增** —— 它同时是「扫描器还看得见代码」的探针。
              少了就说明要么有人删了断言，要么判定器自己被改瞎了。
              这一条是 R26 审计 §2.2 的正面回答：旧版只比 srcText/weak，
              把 sourceTextNames 改成恒返回空集，计数归零、grew 恒空、
              `[61]` 全绿 —— 计数器的失效没有任何东西能发现。
     srcText  只许**减**（源文本断言是弱证据，多了等于没测）
     weak     只许**减**（ok(true, …) 同上）
   新出现的文件同样算增加（否则新建一个脚本就能绕过）。 */
const grew = [];
const shrank = [];
const allFiles = new Set([...Object.keys(baseFiles), ...Object.keys(perFile)]);
for (const file of allFiles) {
  const b = baseFiles[file] || { calls: 0, srcText: 0, weak: 0, throws: 0 };
  const cur = perFile[file] || { calls: 0, srcText: 0, weak: 0, throws: 0 };
  /* 棘轮锁的是 **calls + throws 的总数**，不是两个分开的账。
     分开锁会惩罚「加强」：把 `throw new Error(...)` 改写成 `ok(cond, …)` 是等价甚至更好
     的写法，却会让 throws 掉一条而红（R27 审计实测）。合起来之后 throw→ok 是等量替换，
     删断言才是缩减。 */
  const wasTotal = (Number(b.calls) || 0) + (Number(b.throws) || 0);
  const nowTotal = (Number(cur.calls) || 0) + (Number(cur.throws) || 0);
  const floor = Number(baseFloors?.[file]);
  if (Number.isFinite(floor) && nowTotal < floor) {
    shrank.push(`${file}：断言低于独立地板 ${floor} → ${nowTotal}（下调基线单项也不能缩减）`);
  } else if (nowTotal < wasTotal) {
    shrank.push(`${file}：断言 ${wasTotal} → ${nowTotal}（扫描口径被改坏，或断言被删）`);
  }
  for (const k of ["srcText", "weak"]) {
    const was = Number(b[k]) || 0;
    const now = Number(cur[k]) || 0;
    if (now > was) grew.push(`${file}：${k === "srcText" ? "源文本断言" : "弱断言"} ${was} → ${now}`);
  }
}

const problems = [];
/* 基线完整性（R27 审计）：磁盘上每个 test-*.mjs 都必须在基线里。缺一个就等于
   把那个文件的棘轮归零 —— `baseFiles[file] || {calls:0}` 把「没有条目」当成
   「基线是 0」，删条目之后 calls 基线同步下降，`[61]` 打印的「基线 N」也一起降，
   全绿。R27 实测：这样能无声删掉最多 79 个调用点（当前 1679 与地板 1600 的差）。 */
/* 空基线（`{files:{}}`）是「还没建过」的状态，元测试的合成夹具就长这样 ——
   对它不做完整性判定。但「把条目全删光」也不能因此免检，所以另有一条地板：
   基线覆盖的文件数 ≥ 40（打印在汇总行里，verify [61] 读它）。 */
const baseFileCount = Object.keys(baseFiles).length;
const absentFromBaseline = baseFileCount === 0 ? [] : files.filter((f) => !(f in baseFiles));
if (absentFromBaseline.length > 0) {
  problems.push(`基线里没有这些脚本（删条目 = 把棘轮归零）：${absentFromBaseline.join("、")}`);
}
if (realBaseline && baseFileCount > 0 && (!baseFloors || typeof baseFloors !== "object")) {
  problems.push("真实基线缺少 callFloors（独立缩减地板被删掉了）");
}
if (baseFloors && typeof baseFloors === "object") {
  for (const file of Object.keys(baseFiles)) {
    if (!(Number(baseFloors[file]) > 0)) problems.push(`${file}：callFloors 缺失或非正数，独立缩减地板失效`);
  }
}
/* throw 型脚本白名单：calls === 0、靠 throw 断言的脚本必须显式登记。
   否则「在一个永不执行的函数里写一行 throw new Error」就能把空壳脚本洗白 ——
   静态数 throw 数不出可达性（R27 审计实测：空壳脚本 + 一行死 throw 三关全绿）。 */
const allowedThrowsOnly = new Set(baseline.throwsOnly || []);
const rogueThrowsOnly = throwsOnly.map((x) => x.replace(/（.*$/, ""))
  .filter((n) => !allowedThrowsOnly.has(n));
if (rogueThrowsOnly.length > 0) {
  problems.push(`这些脚本只靠 throw 断言，但不在基线白名单里：${rogueThrowsOnly.join("、")}`);
}
if (files.length === 0) problems.push(`没有找到任何 test-*.mjs：${DIR}`);
for (const f of findings) {
  const tag = { inverted: "参数倒置", extra: "多余实参" }[f.kind];
  problems.push(`${f.file}:${f.line} ${tag} —— ${f.detail}`);
}
if (grew.length > 0) problems.push(`断言强度变弱（只许减不许增）：${grew.join("；")}`);
if (shrank.length > 0) problems.push(`断言调用点变少（只许增不许减，也说明扫描器可能被改瞎）：${shrank.join("；")}`);
if (noCallSites.length > 0) problems.push(`这些脚本一个断言调用点都没有（打印「1 通过 / 0 失败」就能骗过验收）：${noCallSites.join("、")}`);

/* ── --update：只接受「不掩盖任何东西」的重写（R27）────────────────
   旧版在**判定之前**无条件写盘：红着的树、被掏空的脚本、空目录，全都照写，
   而且写出来的账就是当前（被掏空的）值 —— 一次「跑一下 --update 让它绿」
   就把当轮的缩减固化成新基线。现在要求：
     · 没有硬失败（倒置 / 多余实参）
     · 没有空壳脚本
     · 不是空目录
     · 任何缩减必须显式 --allow-shrink，并逐条打印 */
if (UPDATE) {
  const fatal = [];
  if (files.length === 0) fatal.push(`没有找到任何 test-*.mjs：${DIR}`);
  for (const f of findings) fatal.push(`${f.file}:${f.line} ${{ inverted: "参数倒置", extra: "多余实参" }[f.kind]}`);
  if (noCallSites.length > 0) fatal.push(`空壳脚本：${noCallSites.join("、")}`);
  if (fatal.length > 0) {
    console.error("拒绝更新基线（先把这些修掉）：");
    for (const f of fatal) console.error(`  FAIL ${f}`);
    process.exit(1);
  }
  const shrink = [];
  for (const file of new Set([...Object.keys(baseFiles), ...Object.keys(perFile)])) {
    const b = baseFiles[file] || { calls: 0, srcText: 0, weak: 0, throws: 0 };
    const c = perFile[file] || { calls: 0, srcText: 0, weak: 0, throws: 0 };
    const oldTotal = (Number(b.calls) || 0) + (Number(b.throws) || 0);
    const floor = Number(baseFloors?.[file]) || 0;
    const protectedTotal = Math.max(oldTotal, floor);
    if ((Number(c.calls) || 0) + (Number(c.throws) || 0) < protectedTotal) {
      shrink.push(`${file}：断言 ${protectedTotal} → ${(Number(c.calls) || 0) + (Number(c.throws) || 0)}`);
    }
  }
  if (shrink.length > 0 && !argv.includes("--allow-shrink")) {
    console.error("拒绝更新基线：这次比上次少了断言（确认无误后加 --allow-shrink）：");
    for (const x of shrink) console.error(`  FAIL ${x}`);
    process.exit(1);
  }
  const next = {
    generatedAt: new Date().toISOString(),
    throwsOnly: throwsOnly.map((x) => x.replace(/（.*$/, "")),
    files: perFile,
    callFloors: Object.fromEntries(Object.entries(perFile).map(([name, row]) => [
      name, (Number(row.calls) || 0) + (Number(row.throws) || 0),
    ])),
  };
  fs.writeFileSync(BASELINE, JSON.stringify(next, null, 2) + "\n", "utf8");
  for (const x of shrink) console.log(`  已接受缩减：${x}`);
  console.log(`断言形态基线已更新：${Object.keys(perFile).length} 个文件`
    + ` · 调用点 ${curSum("calls")} · throw 型 ${curSum("throws")}`
    + ` · 源文本断言 ${curSum("srcText")} · 弱断言 ${curSum("weak")}`);
  process.exit(0);
}

const result = {
  dir: DIR,
  files: files.length,
  assertions: totalAssertions,
  registrars: totalRegistrars,
  baseFileCount,
  throwsOnly,
  throws: { current: curSum("throws"), baseline: sum("throws") },
  findings,
  calls: { current: curSum("calls"), baseline: sum("calls") },
  sourceText: { current: curSum("srcText"), baseline: sum("srcText"), byFile: perFile },
  weak: { current: curSum("weak"), baseline: sum("weak") },
  grew,
  shrank,
  problems,
  ok: problems.length === 0,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else if (result.ok) {
  console.log(`断言形态：${files.length} 个脚本 · ${totalAssertions} 个调用点（基线 ${result.calls.baseline}）`
    + ` · 注册器 ${totalRegistrars} 个（不计入） · 基线覆盖 ${baseFileCount} 个文件`
    + ` · 倒置 0 / 多余实参 0`
    + ` · 源文本断言 ${result.sourceText.current}（基线 ${result.sourceText.baseline}）`
    + ` · 弱断言 ${result.weak.current}（基线 ${result.weak.baseline}）· OK`);
} else {
  console.log(`断言形态：${files.length} 个脚本 · ${totalAssertions} 个调用点 · 注册器 ${totalRegistrars} 个`
    + ` · 源文本断言 ${result.sourceText.current}（基线 ${result.sourceText.baseline}）`
    + ` · 弱断言 ${result.weak.current}（基线 ${result.weak.baseline}）`);
  for (const p of problems) console.error(`  FAIL ${p}`);
}
process.exit(result.ok ? 0 : 1);
