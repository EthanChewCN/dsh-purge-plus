// tool-pair-clean.js — 清理历史视图里孤立的 tool_use（移植 maodie sanitizeToolPairs 思路）。
//
// 问题：上游要求 assistant.tool_use 后面必须紧跟对应 tool_result；清洗/删除旧拒绝
// 消息后若 tool_use 留下但 tool_result 被删，下一次请求直接 INVALID_REQUEST
// "tool_use ids were found without tool_result blocks"。
//
// 边界：纯函数，不原地修改入参、不写回会话/磁盘，只返回请求视图副本。
// 默认策略：缺 tool_result 的 id 在紧随其后的 user 消息里补占位（与 maodie 一致）。

export const DEFAULT_TOOL_FILLER = "(interrupted by client)";

function toolUseIdsOf(message) {
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content
    .filter((block) => block && (block.type === "tool_use" || block.type === "tool_call") && block.id)
    .map((block) => block.id);
}

function toolResultIdsOf(message) {
  if (!message || message.role !== "user" || !Array.isArray(message.content)) return new Set();
  return new Set(message.content
    .filter((block) => block && block.type === "tool_result" && block.tool_use_id)
    .map((block) => block.tool_use_id));
}

/**
 * @param {Array} messages 请求视图消息数组
 * @param {{filler?: string}} [options]
 * @returns {{messages: Array, fixed: number, added: number}} fixed = 补齐的 tool_use 数
 */
export function sanitizeToolPairs(messages, options = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const filler = typeof options.filler === "string" ? options.filler : DEFAULT_TOOL_FILLER;
  if (!list.length) return { messages: list, fixed: 0, added: 0 };
  const out = [];
  let fixed = 0;
  let added = 0;

  for (let i = 0; i < list.length; i += 1) {
    const message = list[i];
    out.push(message);
    const ids = toolUseIdsOf(message);
    if (!ids.length) continue;
    const next = list[i + 1];
    const have = toolResultIdsOf(next);
    const missing = ids.filter((id) => !have.has(id));
    if (!missing.length) continue;
    const fillers = missing.map((id) => ({
      type: "tool_result",
      tool_use_id: id,
      content: filler,
      is_error: true,
    }));
    if (next && next.role === "user") {
      const base = Array.isArray(next.content)
        ? next.content
        : typeof next.content === "string"
          ? [{ type: "text", text: next.content }]
          : [];
      // 压入 next 的浅拷贝（不修改原对象）。
      out.push({ ...next, content: [...fillers, ...base] });
      i += 1;
    } else {
      out.push({ role: "user", content: fillers });
    }
    fixed += missing.length;
    added += 1;
  }

  return { messages: out, fixed, added };
}
