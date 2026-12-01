#!/usr/bin/env node
// 验收组解析的唯一定义处（R28）。verify [31]/[47]/[48] 与计数门禁共用，
// 不再各自维护一套组号正则、归属正则和组体边界。
import fs from "node:fs";
import path from "node:path";

/** 回归脚本/测试文件的统一枚举口径。大小写也收进来：test-Weak.mjs
 *  不能只被断言形态门禁看见，却被运行时断言基线漏掉。 */
export const TEST_SCRIPT_RE = /^test-.*\.mjs$/;
export const isTestScript = (name) => TEST_SCRIPT_RE.test(name);
export function listTestScripts(dir) {
  return fs.readdirSync(dir).filter(isTestScript).sort();
}

/** 行尾的 结构 / 行为 / 回归 test-a.mjs,test-b.mjs 声明。 */
export function parseProofClass(tail) {
  const m = String(tail || "").match(/\/\/\s*(结构|行为|回归\s+(.+))$/);
  if (!m) return { kind: "unmarked", tests: [] };
  if (m[1] === "结构") return { kind: "structural", tests: [] };
  if (m[1] === "行为") return { kind: "inline", tests: [] };
  return {
    kind: "regression",
    tests: String(m[2] || "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

/** 严格组头：用于归属、覆盖和逐组断言。允许 "..."、`...` 与开头的 \\n。 */
export function parseVerifyGroups(src) {
  const re = /console\.log\(\s*[`"](?:\\n)?\[(\d+[a-z]?)\][^`"]*[`"]\s*\)(.*)$/gm;
  return [...src.matchAll(re)].map((m) => {
    const proof = parseProofClass(m[2]);
    return {
      id: m[1], index: m.index, raw: m[0], tail: m[2] || "",
      kind: proof.kind, tests: proof.tests,
    };
  });
}

/** 宽松扫描：只用于 [31] 与严格解析对账。 malformed 组头必须在两套集合里
 *  露出差异，不能因为全部切到严格解析就重新获得「整组隐形」的绕过。 */
export function scanVerifyGroupIds(src) {
  return [...src.matchAll(/console\.log\(\s*[`"](?:\\n)?\[(\d+[a-z]?)\]/g)].map((m) => m[1]);
}

/** 把注释与字符串/模板串内容换成等长空格，保留下标与换行。 */
export function maskNonCode(text) {
  const out = text.split("");
  const blank = (a, b) => { for (let k = a; k < b; k += 1) if (out[k] !== "\n") out[k] = " "; };
  const REGEX_KEYWORD = /\b(return|typeof|case|in|of|yield|delete|void|instanceof|do|else|await|throw|new)\s*$/;
  let prev = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (c === "/" && n === "/") {
      const end = text.indexOf("\n", i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop); i = stop; continue;
    }
    if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      blank(i, stop); i = stop; continue;
    }
    if (c === "/" && (!/[)\]}\w$]/.test(prev || "")
      || REGEX_KEYWORD.test(text.slice(Math.max(0, i - 14), i)))) {
      let j = i + 1;
      let inClass = false;
      while (j < text.length) {
        const cj = text[j];
        if (cj === "\\") { j += 2; continue; }
        if (cj === "[") inClass = true;
        else if (cj === "]") inClass = false;
        else if (cj === "/" && !inClass) break;
        else if (cj === "\n") break;
        j += 1;
      }
      i = j + 1; prev = "/"; continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === c) break;
        j += 1;
      }
      blank(i + 1, Math.min(j, text.length)); i = j + 1; prev = c; continue;
    }
    if (!/\s/.test(c)) prev = c;
    i += 1;
  }
  return out.join("");
}

/** 本组组头之后到下一组之前；末组在收尾空行处截止，不把 helpers 算进去。 */
export function groupBodyRange(src, groups, group) {
  const from = group.index + group.raw.length;
  const next = groups.find((g) => g.index > group.index);
  const tailAt = src.search(/\nconsole\.log\(""\);/);
  const to = next ? next.index : (tailAt > from ? tailAt : src.length);
  return [from, to];
}

export function perGroupAssertionCounts(src, groups = parseVerifyGroups(src)) {
  const masked = maskNonCode(src);
  const out = new Map();
  for (const group of groups) {
    const [from, to] = groupBodyRange(src, groups, group);
    out.set(group.id, (masked.slice(from, to).match(/\b(ok|bad)\s*\(/g) || []).length);
  }
  return out;
}
