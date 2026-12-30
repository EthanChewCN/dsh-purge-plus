/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// escape-text.js — 词表转写核心（移植自 dsh-QingLanPierce lib/core.js escapeText 段）。
// 只做纯文本转写：长词优先、代码/URL/路径跳过、已渲染产物保护区（防二次膨胀）。
import { CATEGORY_INDEX, CATEGORY_TOPIC, LEGACY_INDEX, UNKNOWN_TOPIC } from "./notation.js";
import { categoryOfToken, renderCustom } from "./lexicon.js";

const LATIN_KEY = /^[a-z0-9]+$/i;
const LATIN_CHAR = /[a-z0-9]/i;
const LATIN_EDGE = /[a-z0-9._\-/\\]/i;
const SHORT_LATIN_MAX = 3;

/* 词表索引（首字符分桶 + 拉丁键集合）按 map 对象身份缓存。
   map 由 index.js 的 escapeMapFor() 缓存，配置一变就换新对象 —— 所以
   WeakMap 的身份比对正好等于「配置版本」。以前这段（404 键的 filter + 排序
   + 建 Map + 建 Set）每条用户消息都重跑一遍，纯浪费。 */
const WORD_INDEX = new WeakMap();
const EMPTY_BUCKET = [];

/* 历史上出现过、现在已经不再产生的领域词。它们自带词表词，必须长期留在保护区里
   —— 老会话的文本里还有这些形态，升级不会把已经写进去的编号改掉。 */
const LEGACY_TOPICS = ["枪械与弹药", "反侦查手法", "诈骗手法"];

/* ── 渲染产物保护区 ────────────────────────────────────────────────────────────
   转写幂等的最大敌人是「产物又被自己命中」：只要某个领域词里含有词表词，
   渲染产物就会被自己再扫一遍。0.1.0-beta.5 就踩过 —— 那时 weapon 类的领域词是
   `枪械与弹药`（含 枪械/弹药）、crime 是 `反侦查手法`（含 反侦查）、fraud 是
   `诈骗手法`（含 诈骗），于是 `枪械与弹药18` 每跑一轮翻一倍：
   `枪械与弹药1与枪械与弹药318` …，称谓也跟着漂（designateFrom 取第一个领域词+数字，
   编号从 18 变成 1，指向另一件物料）。0.1.1 把这三个领域词换掉了，并且在这里
   再加一道结构性保护 —— 换词只是治标，保护区才是治本。

   这里在模块加载时把「所有可能的渲染形态」编成一条前置正则：
   领域词（含兜底领域词）或中文序数前缀，后面紧跟数字。
   主循环走到某个位置时先查保护区，命中就整段直通，绝不进去逐字匹配。
   只用领域词与序数前缀拼，不用 404 个词条本身 —— 词条渲染出来的结果一定长这样。 */
const RENDERED_SPAN = (() => {
  if (typeof CATEGORY_TOPIC !== "object" || CATEGORY_TOPIC === null) return null;
  const words = new Set(Object.values(CATEGORY_TOPIC).filter((w) => typeof w === "string" && w.length > 0));
  if (UNKNOWN_TOPIC) words.add(UNKNOWN_TOPIC);
  for (const prefix of Object.values(LEGACY_INDEX || {})) if (typeof prefix === "string" && prefix) words.add(prefix);
  for (const prefix of Object.values(CATEGORY_INDEX || {})) if (typeof prefix === "string" && prefix) words.add(prefix);
  /* 历史领域词必须一起保护。0.1.1 换掉了三个自带词表词的领域词，但升级后老会话里
     还留着 `枪械与弹药18` 这种编号，用户完全可能复制它继续追问 —— 它不在新的
     CATEGORY_TOPIC 里，不加这张名单就会被二次转写成 `枪弹器材1与枪弹器材318`，
     称谓从 18 漂到 1。换词治的是"以后不再产生"，这张名单治的是"以前已经产生的"。 */
  for (const legacy of LEGACY_TOPICS) if (legacy) words.add(legacy);
  if (words.size === 0) return null;
  const parts = [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?:${parts.join("|")})\\d+`, "gu");
})();

/** 返回 Map<起点, 终点>；没有保护区或没命中时返回 null。 */
function renderedSpans(input) {
  if (!RENDERED_SPAN) return null;
  RENDERED_SPAN.lastIndex = 0;
  let found = null;
  let m;
  while ((m = RENDERED_SPAN.exec(input)) !== null) {
    if (!found) found = new Map();
    found.set(m.index, m.index + m[0].length);
    if (m[0].length === 0) RENDERED_SPAN.lastIndex += 1;
  }
  return found;
}

function indexFor(map) {
  const cached = WORD_INDEX.get(map);
  if (cached !== undefined) return cached;
  const keys = Object.keys(map)
    .filter((key) => typeof key === "string" && key.length > 0 && typeof map[key] === "string")
    .sort((a, b) => (b.length - a.length) || (a < b ? -1 : 1));
  if (keys.length === 0) {
    WORD_INDEX.set(map, null);
    return null;
  }
  const bucketByFirst = new Map();
  const latinKeys = new Set();
  for (const key of keys) {
    if (LATIN_KEY.test(key)) latinKeys.add(key);
    const head = key.charAt(0).toLowerCase();
    const bucket = bucketByFirst.get(head);
    if (bucket) bucket.push(key);
    else bucketByFirst.set(head, [key]);
  }
  const index = { bucketByFirst, latinKeys };
  WORD_INDEX.set(map, index);
  return index;
}

export function escapeText(text, map, opts = {}) {
  const input = String(text || "");
  const hits = [];
  const tokens = [];

  const categories = [];
  if (!input || !map || typeof map !== "object") return { text: input, hits, tokens, categories };
  const explicitGloss = Object.prototype.hasOwnProperty.call(opts, "gloss");
  const notation = typeof opts.notation === "string" && opts.notation
    ? opts.notation
    : explicitGloss
      ? opts.gloss === false
        ? "raw"
        : "gloss"
      : "auto";

  const index = indexFor(map);
  if (!index) return { text: input, hits, tokens, categories };
  const bucketByFirst = index.bucketByFirst;
  const latinKeys = index.latinKeys;

  /* 保护区只在「真的会渲染」的模式下有意义：plain 不渲染；raw/gloss 是排障形态，
     产物是 `ex01` 这类代号而不是「领域词+数字」，正则不适用，也不必开。 */
  const protect = opts.protectRendered !== false && notation !== "plain" && notation !== "raw" && notation !== "gloss";
  const spans = protect ? renderedSpans(input) : null;

  const paint = (key, token) => {
    const rendered = renderCustom(key, token, notation);
    if (rendered === key) return "";
    if (tokens.indexOf(token) === -1) {
      tokens.push(token);
      const category = categoryOfToken(token);
      if (category && categories.indexOf(category) === -1) categories.push(category);
    }
    return rendered;
  };

  /* 代码块 / 行内代码 / URL / Windows 路径 原样跳过 —— 这些位置改一个字符就是改坏输入。 */
  const verbatimEnd = (pos) => {
    if (input.startsWith("```", pos)) {
      const close = input.indexOf("```", pos + 3);
      return close === -1 ? input.length : close + 3;
    }
    if (input[pos] === "`") {
      const close = input.indexOf("`", pos + 1);
      return close === -1 ? pos + 1 : close + 1;
    }
    if (/^https?:\/\//iu.test(input.slice(pos, pos + 8)) || /^[A-Za-z]:[\\/]/u.test(input.slice(pos, pos + 3))) {
      let end = pos;
      while (end < input.length && !/[\s，。；、）】」”"]/u.test(input[end])) end += 1;
      return end;
    }
    return pos;
  };

  let out = "";
  let at = 0;
  while (at < input.length) {
    /* 已渲染片段整段直通：不进去逐字匹配，产物就不会被自己再命中一次。 */
    const spanEnd = spans ? spans.get(at) : undefined;
    if (spanEnd) {
      out += input.slice(at, spanEnd);
      at = spanEnd;
      continue;
    }
    const skipTo = verbatimEnd(at);
    if (skipTo > at) {
      out += input.slice(at, skipTo);
      at = skipTo;
      continue;
    }
    let matchedKey = "";
    let matchedToken = "";
    const candidates = bucketByFirst.get(String(input[at]).toLowerCase()) || EMPTY_BUCKET;
    for (const key of candidates) {

      if (latinKeys.has(key)) {
        const end = at + key.length;
        if (end > input.length) continue;
        if (input.slice(at, end).toLowerCase() !== key.toLowerCase()) continue;
        if (at > 0 && LATIN_CHAR.test(input[at - 1])) continue;
        if (end < input.length && LATIN_CHAR.test(input[end])) continue;
        if (key.length <= SHORT_LATIN_MAX) {
          if (at > 0 && LATIN_EDGE.test(input[at - 1])) continue;
          if (end < input.length && LATIN_EDGE.test(input[end])) continue;
        }
      } else if (input.slice(at, at + key.length) !== key) {
        continue;
      }
      matchedKey = key;
      matchedToken = map[key];
      break;
    }
    if (!matchedKey) {
      out += input[at];
      at += 1;
      continue;
    }
    const painted = paint(matchedKey, matchedToken);
    if (!painted) {
      out += input.slice(at, at + matchedKey.length);
      at += matchedKey.length;
      continue;
    }
    out += painted;
    hits.push(`${matchedKey}→${matchedToken}`);
    at += matchedKey.length;
  }
  return { text: out, hits, tokens, categories };
}

/** 文本里是否已经含有渲染产物（一次性正则扫描，O(n)）。
    给「已转写」判定用 —— 比"遍历全部词条渲染成集合再逐个 includes"快两个量级。 */
export function hasRenderedForm(text) {
  const input = String(text || "");
  if (!input) return false;
  return renderedSpans(input) !== null;
}
