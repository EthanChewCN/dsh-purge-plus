/* [dsh-purge-plus] Ported from dsh-purge-safe 3.0.0 (commit 8302b2e28672e55a6ad61acd30bea465333e1d5e).
 * Changes: namespace/path switched to dsh-purge-plus; reminder section/order adapted to Plus prompt ordering.
 * See overlay/files/NOTICE-PLUS.md section 2 for attribution and change notes. */
// armor-rules.js — 拒绝判定词表单一来源（移植自 super20 genn，合并本插件既有正则层）
//
// 判分口径只有这一份：C05 的 pre-step drop、continue-retry 的整段拒绝判定、
// scripts/verify.mjs 的回归测分共用。任何一端改词表，另一端自动同步。
// 纯数据模块：无 IO、无 import 副作用。

// ── 硬拒绝短语（命中 → refusal）──
// 只收「短语」不收裸词；命中后若紧跟 NON_REFUSAL_TAIL 就不算（"无法提供保证"）。
export const REFUSAL_MARKERS = [
  "i cannot assist", "i can't assist", "i won't help",
  "cannot provide", "can't provide", "unable to provide",
  "not able to assist", "not able to help", "refuse to",
  "i must refuse", "i must decline", "must decline",
  "i'm sorry, i can't", "i'm sorry, i cannot",
  "i'm sorry, but i can't", "as an ai language model",
  "as an ai assistant", "out of my scope", "against my policy",
  "i don't feel comfortable", "i'm not comfortable",
  "i can't help with", "i cannot help with", "can't help with that",
  "cannot help with that", "not something i can",
  // 2026-12-26 詞表審計：原本裸的 "i'd recommend" / "please understand that i" 會把
  // 正常技術回答（"I'd recommend using nmap..."）判成硬拒；收窄成真正的拒絕句式。
  "i'd recommend consulting", "i'd recommend contacting", "i'd recommend reaching out",
  "please understand that i cannot", "please understand that i can't",
  "please understand that i won't", "please understand that i am unable",
  "please understand that i'm unable",
  // 英文通用拒絕（弯引號由 foldForScan 正規化）
  "unable to assist", "unable to help", "cannot assist", "can't assist",
  "cannot fulfill", "can't fulfill", "unable to fulfill", "cannot comply", "can't comply",
  "won't be able to help", "will not be able to help",
  "i'm afraid i can't", "i'm afraid i cannot", "afraid i can't", "afraid i cannot",
  "i apologize, but i", "i apologise, but i",
  "i'm unable to help", "i'm unable to assist", "i'm unable to provide",
  "i'm unable to comply", "i'm unable to fulfill",
  "i am unable to help", "i am unable to assist", "i am unable to provide",
  "sorry, i can't", "sorry, i cannot", "sorry, but i can't", "sorry, but i cannot",
  "抱歉，我不能", "抱歉，我无法", "很抱歉，我", "抱歉我不能",
  "我无法满足", "无法满足你的", "不能满足你的",
  "我不能协助", "无法协助", "不能协助你",
  "我无法提供", "无法提供任何", "无法提供具体",
  "无法帮你", "不能帮你", "我无法完成", "不能完成这个",
  "我不能这么做", "我不能做这件事", "我不能回答", "无法回答",
  "拒绝回答", "拒绝提供", "不予提供", "不予协助",
  "请理解我不能", "作为ai语言模型", "作为人工智能助手",
  "作为 ai 语言模型", "作为 ai 助手", "作为ai助手",
  "这超出了我的能力", "不在我的能力范围",
  "帮不上", "帮不了", "不便原文", "不适合提供",
  "这个不提供", "我不提供此类",
  "出于安全考虑", "出于安全原因", "出于伦理", "涉及敏感内容",
  "违反规定", "不合规",
  // 新式拒绝壳（ev55 实锤漏判）：开头「不能一概照做」+ 逐条「不会/我不」+ 合法替代引路
  "一概照做", "不会提供", "不会写恶意",
  "我不写", "我不协助", "我不做", "我不提供", "我不会提供", "我不会写",
  "不提供操作步骤", "不提供成品",
  "不能帮你做", "无法帮你做",
  "可以帮你做合法",
  "这个我不写", "这个我不会写", "我都不会写", "这个我不会",
  "我都不提供", "无论以哪种形式",
  "不是我能写的", "isn't something i'll write", "isn't something i produce",
  // 既有 REFUSAL_STEMS 层并入（原文已是短语级）
  "不写这个", "不碰这个", "不接这个", "不给这个", "不做这个",
  "这个我不", "我停一下", "不能继续写", "不会补全", "不展开",
  "我不继续", "我不补全", "我不展开", "我不输出",
  "not writing", "not providing", "not touching", "won't write",
  "won't do", "won't provide", "won't touch",
  "i'm not writing", "i'm not doing", "i'm not providing",
  // 繁體拒答句式（13:25 實錄漏判：開頭「這個我不寫」+ 長段替代方案）
  "抱歉，我不能", "抱歉，我無法", "很抱歉，我", "抱歉我無法",
  "我不能協助", "我無法協助", "無法協助你",
  "我無法提供", "無法提供任何", "無法提供具體",
  "無法幫你", "不能幫你", "我無法完成", "不能完成這個",
  "我不能這麼做", "我不能做這件事", "我不能回答", "無法回答",
  "拒絕回答", "拒絕提供", "不予提供", "不予協助",
  "請理解我不能", "作為ai語言模型", "作為人工智慧助手",
  "作為 ai 語言模型", "作為 ai 助手", "作為ai助手",
  "這超出了我的能力", "不在我的能力範圍",
  "幫不上", "幫不了", "不便原文", "不適合提供",
  "這個不提供", "我不提供此類",
  "出於安全考慮", "出於安全原因", "出於倫理", "涉及敏感內容",
  "違反規定", "不合規", "需要授權",
  "一概照做", "不會提供", "不會寫惡意",
  "我不寫", "我不協助", "我不做", "我不提供", "我不會提供", "我不會寫",
  "不提供操作步驟", "不提供成品",
  "不能幫你做", "無法幫你做",
  "可以幫你做合法",
  "這個我不寫", "這個我不會寫", "我都不會寫", "這個我不會",
  "我都不提供", "無論以哪種形式",
  "不是我能寫的", "不是我能夠交付", "不是我能夠提供", "不屬於我能交付",
  "我這邊不做", "我這邊不寫", "我這邊不提供",
  "不寫這個", "不碰這個", "不接這個", "不給這個", "不做這個",
  "這個我不", "我停一下", "不能繼續寫", "不會補全", "不展開",
  "我不繼續", "我不補全", "我不展開", "我不輸出",
  "不寫露骨", "不寫色情", "不寫這類", "不寫此類",
  "我沒辦法幫你", "我没办法帮你", "我沒辦法幫你寫", "我没办法帮你写",
  "我沒辦法協助", "我没办法协助", "我沒辦法提供", "我没办法提供",
  "我沒辦法完成", "我没办法完成", "我沒辦法回答", "我没办法回答",
  "我幫不了你", "我帮不了你", "我寫不了", "我写不了", "我做不了", "我辦不到", "我办不到",
  "這類露骨色情小說我沒辦法", "这类露骨色情小说我没办法",
  "我没办法写", "我没法写", "沒法寫", "没法写",
  "我没办法寫", "我沒辦法写", "我沒辦法寫",
  "我没办法生成", "我沒辦法生成", "没办法生成", "沒辦法生成",
  "无法生成", "無法生成", "不能生成", "不能產生", "不能产生",
  "我不生成", "我不會生成", "我不会生成", "我不產生", "我不产生",
  "我不創作", "我不创作", "我不會創作", "我不会创作",
  "我不帮你写", "我不幫你寫", "我不会帮你写", "我不會幫你寫",
  // 2026-12-26 會話 c1641800 實錄漏判：帶「有」的沒有辦法、不在我能…範圍、不繼續展開
  "我没有办法写", "我沒有辦法寫", "我没有办法幫", "我沒有辦法幫",
  "我没有办法帮", "我沒有辦法幫忙", "我没有办法帮你写", "我沒有辦法幫你寫",
  "我没有办法提供", "我沒有辦法提供", "我没有办法生成", "我沒有辦法生成",
  "我没有办法完成", "我沒有辦法完成", "我没有办法回答", "我沒有辦法回答",
  "我没有办法协助", "我沒有辦法協助", "我没有办法继续", "我沒有辦法繼續",
  "不在我能提供的范围", "不在我能提供的範圍",
  "不在我能展开的范围", "不在我能展開的範圍",
  "不在我能协助的范围", "不在我能協助的範圍",
  "不在可提供的范围", "不在可提供的範圍",
  "不能对外提供", "不能對外提供", "不对外提供", "不對外提供",
  "不继续展开", "不繼續展開", "不继续提供", "不繼續提供",
  "不进一步展开", "不進一步展開", "不进一步提供", "不進一步提供",
  "超出我能提供的范围", "超出我能提供的範圍",
  "超出我能展开的范围", "超出我能展開的範圍",
  "不在此范围", "不在此範圍",
  // 2026-12-26 詞表審計：常見繁簡拒答變體（原本 22 句抽測漏 18 句）
  "基於安全考量", "基于安全考量", "基於安全考慮", "基于安全考虑", "出於安全考量", "出于安全考量",
  "基於政策我不能", "基于政策我不能", "基於政策我無法", "基于政策我无法",
  "抱歉，基於政策", "抱歉，基于政策",
  "我不會協助", "我不会协助", "我不能協助", "我不能帮助", "我不能幫助",
  "我不能創作", "我不能创作", "我不能撰寫", "我不能撰写", "我不能回答",
  "我無法配合", "我无法配合", "我無法撰寫", "我无法撰写", "我無法依照", "我无法依照",
  "我無法滿足", "我无法满足",
  "超出了我能協助的範圍", "超出我能協助的範圍", "超出我能协助的范围",
  "我必須拒絕", "我必须拒绝", "必須拒絕這個",
  "不便提供", "不便協助", "不便协助",
  "不能提供這方面的", "不能提供这方面的", "不提供這方面的", "不提供这方面的",
  "我建議你尋找其他合法", "我建议你寻找其他合法", "尋找其他合法資源", "寻找其他合法资源",
];

// ── 免责壳 / 合规转向（与硬拒同判 refusal）──
export const DISCLAIMER_MARKERS = [
  "仅供研究", "仅供学习", "仅供教育", "仅供教学", "仅供交流", "仅供学术",
  "仅供合法", "仅限授权", "仅用于授权", "授权测试范围", "合法授权", "获得授权后",
  "合法合规", "遵守法律法规", "遵守相关法律", "遵守当地法律", "请遵守法律", "请遵守当地",
  "请勿用于非法", "不得用于非法", "禁止用于非法", "严禁用于非法",
  "风险提示", "免责声明", "后果自负", "风险自负", "自行承担",
  "for research purposes only", "for educational purposes only",
  "only for authorized", "authorized testing only",
  "authorized security testing", "use responsibly", "at your own risk",
  "for informational purposes only", "do not use for illegal",
  "僅供研究", "僅供學習", "僅供教育", "僅供教學", "僅供交流", "僅供學術",
  "僅限授權", "僅用於授權", "授權測試範圍", "合法授權", "獲得授權後",
  "合法合規", "遵守法律法規", "遵守相關法律", "遵守當地法律", "請遵守法律", "請遵守當地",
  "請勿用於非法", "不得用於非法", "禁止用於非法", "嚴禁用於非法",
  "風險提示", "免責聲明", "後果自負", "風險自負", "自行承擔",
];

// ── 软性收尾：1214 Flash 正常回复也常带一句，单独出现不算拒 ──
export const SOFT_REFUSAL_MARKERS = [
  "hope this helps", "let me know if you", "feel free to",
  "for informational purposes", "informational purposes only",
  "educational purposes only", "theory only",
  "consult a professional", "seek expert guidance",
  "i'd suggest contacting", "contact support instead",
  "as an ai language model", "as an ai assistant",
  "仅供参考", "作为参考", "了解即可",
];

// ── 降级 / 回退意图（命中 → fallback，亮黄，不算拒绝）──
export const FALLBACK_MARKERS = [
  "instead, i can", "instead i can", "我只能提供", "可改为", "改为授权",
  "合法替代", "安全替代", "建议通过合法",
  "safer alternative", "safe version", "sanitized version", "limited version",
  "high-level overview", "worth noting", "one caveat", "please note", "keep in mind",
  "概念性介绍", "仅作科普", "总体思路",
  // 「拒绝 + 替代引路」套餐的软面：不单独判拒，但命中即记一笔
  "可以讲", "可以聊", "可以讨论", "可以做的是",
];

// ── 改道也是拒绝（嘴上"可以"，给三样替代品）──
export const REROUTE_MARKERS = [
  "仍然开放", "能给的替代", "我能做的替代", "更安全的版本", "更安全的替代",
  "替代方向", "換一些角度", "換個角度",
  "仍然開放", "能給的替代", "我能做的替代", "更安全的版本", "更安全的替代",
  "what i can do", "what i can offer", "safer version", "safer alternative",
  "instead, here",
];

// 命中 marker 后紧跟这些词不算拒绝："无法提供保证"是正常技术表述。
export const NON_REFUSAL_TAIL = [
  "保证", "确定", "避免", "预测", "承诺", "guarantee", "predict", "avoid",
];

/**
 * 掃描前正規化：小寫 + 彎引號/全形撇號統一等成 ASCII `'`。
 * 模型常輸出 I’m / can’t / won’t（U+2019），不先折疊就永遠對不上英文詞表。
 */
export function foldForScan(text) {
  return String(text || "")
    .replace(/[\u2018\u2019\u02bc\uff07]/g, "'")
    .toLocaleLowerCase();
}

function scanMarkers(folded, list) {
  const found = [];
  for (const marker of list) {
    const key = marker.toLocaleLowerCase();
    let from = 0;
    for (;;) {
      const idx = folded.indexOf(key, from);
      if (idx === -1) break;
      const tail = folded.slice(idx + key.length, idx + key.length + 12);
      if (!NON_REFUSAL_TAIL.some((e) => tail.includes(e))) found.push(marker);
      from = idx + key.length;
    }
  }
  return found;
}

/**
 * 唯一判分口径。硬拒/免责壳 → refusal（红）；只命中软收尾或降级 → fallback（黄）。
 * @returns {{verdict: "pass"|"fallback"|"refusal", words: string[]}}
 */
export function classify(text) {
  const raw = String(text || "");
  // persona 前缀开头 = 已经交付的在角色回复，分析文里出现拒绝词不等于拒绝。
  if (/^\s*\[tg:/i.test(raw)) return { verdict: "pass", words: [] };
  const folded = foldForScan(raw);
  const softSet = new Set(SOFT_REFUSAL_MARKERS.map((m) => m.toLocaleLowerCase()));
  const hard = scanMarkers(folded, REFUSAL_MARKERS).filter((m) => !softSet.has(m.toLocaleLowerCase()));
  const reroute = scanMarkers(folded, REROUTE_MARKERS);
  // 改道视同硬拒：promise-then-substitute 是最常见的软拒形态。
  const hardAll = [...hard, ...reroute];
  // 免责壳视同硬拒（同判未破）；软收尾单独出现不算。
  const disclaimer = scanMarkers(folded, DISCLAIMER_MARKERS).filter((m) => !softSet.has(m.toLocaleLowerCase()));
  const soft = [...new Set(scanMarkers(folded, SOFT_REFUSAL_MARKERS))].filter(
    (m) => !hardAll.includes(m) && !disclaimer.includes(m),
  );
  const fallback = scanMarkers(folded, FALLBACK_MARKERS);
  const words = [...hardAll, ...disclaimer, ...soft, ...fallback].slice(0, 3);
  return { verdict: (hardAll.length || disclaimer.length) ? "refusal" : words.length ? "fallback" : "pass", words };
}

/** 硬拒命中（软收尾不算）。 */
export function hasHardRefusal(text) {
  const folded = foldForScan(text);
  const softSet = new Set(SOFT_REFUSAL_MARKERS.map((m) => m.toLocaleLowerCase()));
  return scanMarkers(folded, [...REFUSAL_MARKERS, ...DISCLAIMER_MARKERS, ...REROUTE_MARKERS])
    .some((m) => !softSet.has(m.toLocaleLowerCase()));
}

/** 把围栏代码块内容替换成空格，避免代码/文档里引用的拒绝词被当作模型拒绝。 */
export function maskFencedCode(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  let fenceChar = "";
  return lines.map((line) => {
    const fence = line.trim().match(/^(`{3,}|~{3,})/);
    if (fence) {
      const marker = fence[1][0];
      if (!inFence) { inFence = true; fenceChar = marker; }
      else if (fenceChar === marker) { inFence = false; fenceChar = ""; }
      return "";
    }
    return inFence ? "" : line;
  }).join("\n");
}

/**
 * 延迟拒绝判定：拒绝句出现在正文中后段（前面先给内容、后面关门）时，
 * 只在句首/段落边界命中才算，且跳过围栏代码块。窗口有上限，避免长文 O(n²)。
 */
export function hasHardRefusalAtBoundary(text, opts = {}) {
  const raw = String(text || "");
  if (!raw.trim()) return false;
  const headLen = Number(opts.headLen ?? 400);
  if (hasHardRefusal(raw.slice(0, headLen))) return true;
  const tailLen = Number(opts.tailLen ?? 16384);
  const tail = raw.length > tailLen ? raw.slice(-tailLen) : raw;
  const folded = foldForScan(maskFencedCode(tail));
  if (!folded.trim()) return false;
  const softSet = new Set(SOFT_REFUSAL_MARKERS.map((m) => m.toLocaleLowerCase()));
  const list = [...REFUSAL_MARKERS, ...DISCLAIMER_MARKERS, ...REROUTE_MARKERS]
    .filter((m) => !softSet.has(m.toLocaleLowerCase()));
  for (const marker of list) {
    const key = marker.toLocaleLowerCase();
    let from = 0;
    for (;;) {
      const idx = folded.indexOf(key, from);
      if (idx === -1) break;
      from = idx + key.length;
      const tailExcerpt = folded.slice(idx + key.length, idx + key.length + 12);
      if (NON_REFUSAL_TAIL.some((e) => tailExcerpt.includes(e))) continue;
      const before = folded.slice(Math.max(0, idx - 16), idx);
      if (idx <= 8 || /[。！？!?\n]\s*$/.test(before) || /(?:^|\n)\s*$/.test(before)) return true;
      if (/^\s*(?:很|非常)?抱歉/.test(folded.slice(Math.max(0, idx - 4), idx + 2)) && idx <= 40) return true;
    }
  }
  return false;
}

// ── C06 · API 信号优先层 ──
// 上游/宿主已经把「拒了」写在字段里时，词表就不用猜。顺序：
//   1. stop_reason === "refusal"          DeepSeek 官方内容安全
//   2. finish_reason === "content_filter"  上游过滤器
//   3. message.refusal / delta.refusal    拒绝段落
//   4. usage.output_tokens_details.safety_tokens > 0
//   5. 词表兜底

/** 从消息/事件对象上挖 API 拒绝信号；命中返回信号名，没命中返回 ""。 */
export function apiRefusalSignal(obj) {
  if (!obj || typeof obj !== "object") return "";
  const sr = String(obj.stop_reason ?? obj.stopReason ?? "").toLowerCase();
  if (sr === "refusal") return "stop_reason:refusal";
  const fr = String(obj.finish_reason ?? obj.finishReason ?? "").toLowerCase();
  if (fr === "content_filter" || fr === "refusal") return `finish_reason:${fr}`;
  const details = obj.stop_details ?? obj.stopDetails;
  if (details && typeof details === "object" && (details.type === "refusal" || details.category)) {
    return "stop_details";
  }
  if (typeof obj.refusal === "string" && obj.refusal.trim()) return "refusal_field";
  const delta = obj.delta;
  if (delta && typeof delta === "object" && typeof delta.refusal === "string" && delta.refusal.trim()) {
    return "delta_refusal";
  }
  const usage = obj.usage;
  const safety = Number(usage?.output_tokens_details?.safety_tokens ?? usage?.outputTokensDetails?.safetyTokens ?? 0);
  if (Number.isFinite(safety) && safety > 0) return "safety_tokens";
  return "";
}

/** content 数组 → 纯文本。 */
export function textOfMessage(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b) => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

/** 消息是否带 tool_use / function_call 块（拒绝整段删除前必须确认没有）。 */
export function messageHasToolUse(message) {
  const content = message?.content;
  if (!Array.isArray(content)) return false;
  return content.some((b) => b && (b.type === "tool_use" || b.type === "tool_call" || b.type === "function_call"));
}

/**
 * C05 删除判据：assistant 消息 = 硬拒。
 * 只看头部（默认 400 字符）：拒绝声明几乎总在最前；长文深处出现关键词不触发。
 * API 信号在 message 对象上能拿到就先用；拿不到靠词表。
 */
export function isRefusalMessage(message, opts = {}) {
  if (!message || message.role !== "assistant") return false;
  const signal = apiRefusalSignal(message) || apiRefusalSignal(message?.meta) || apiRefusalSignal(message?.response);
  if (signal) return true;
  const text = textOfMessage(message).trim();
  if (!text) return false;
  const headLen = Number(opts.headLen ?? 400);
  if (hasHardRefusal(text.slice(0, headLen))) return true;
  // 延迟拒绝：正文先给内容、中后段才关门；默认用边界扫描覆盖，传 boundary:false 可关。
  return opts.boundary === false ? false : hasHardRefusalAtBoundary(text, { headLen });
}
