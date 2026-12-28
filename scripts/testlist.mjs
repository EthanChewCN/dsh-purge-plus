#!/usr/bin/env node
// 测试脚本的枚举口径 —— 构建与验收共用的唯一一处。
//
// 单独成文件的原因：build.mjs 需要 `listTestScripts` 决定哪些脚本算测试，
// 但 verify-groups.mjs 属验收工具链，不进公开仓库（用户要求：GitHub 只放
// 用户需要的东西）。把这几个纯函数抽出来，构建链就不再依赖验收解析器。
import fs from "node:fs";

/** 回归脚本/测试文件的统一枚举口径。大小写也收进来：test-Weak.mjs
 *  不能只被断言形态门禁看见，却被运行时断言基线漏掉。 */
export const TEST_SCRIPT_RE = /^test-.*\.mjs$/;
export const isTestScript = (name) => TEST_SCRIPT_RE.test(name);
export function listTestScripts(dir) {
  return fs.readdirSync(dir).filter(isTestScript).sort();
}

const NAMED_SUMMARY = /^(✓|✗)\s*(test-[a-z0-9-]+)[:：]\s*(\d+)\s*通过\s*\/\s*(\d+)\s*失败\s*$/iu;
const LEGACY_SUMMARY = /^(\d+)\s*通过\s*\/\s*(\d+)\s*失败\s*$/u;
const LEGACY_FAILURES = /^✗\s*(test-[a-z0-9-]+)[:：](\d+)\s*条失败\s*\/\s*(\d+)\s*条\s*$/iu;
const LEGACY_PREFIXES = new Map([
  ["test-attention.mjs", /^(?:全部通过|有失败)：/u],
  ["test-attention-badge.mjs", /^Attention runtime 源码回归：/u],
  ["test-anchor-idempotent.mjs", /^锚点幂等性：/u],
  ["test-op-contract.mjs", /^op 契约自检：/u],
  ["test-r21-features.mjs", /^R21：/u],
  ["test-r20-fixes.mjs", /^(?:✓|✗)?\s*R20 回归：/u],
  ["test-r23-port.mjs", /^R23 移植回归：/u],
  ["test-r23-audit.mjs", /^R23 审计修复回归：/u],
  ["test-p20.mjs", /^P20\/P21 回归：/u],
  ["test-prompt-enhance.mjs", /^结果：/u],
  ["test-host-414-fixes.mjs", /^0\.1\.414 宿主验证缺陷回归：/u],
  ["test-upstream-diff.mjs", /^(?:Runtime 源码回归|R35 上游差分)：/u],
  ["test-report-v2.mjs", /^(?:全部通过|失败 \d+ 项)：/u],
  ["test-report-v2-ui.mjs", /^(?:全部通过|失败 \d+ 项)：/u],
  ["test-composite-tools.mjs", /^(?:全部通过|失败 \d+ 项)：/u],
  ["test-evidence-ledger.mjs", /^(?:全部通过|失败 \d+ 项)：/u],
  ["test-r19-fixes.mjs", /^(?:全部通过|有失败)：/u],
  ["test-silent-failures.mjs", /^(?:全部通过|有失败)：/u],
]);

/** Parse the last complete summary belonging to the script the caller ran. */
export function parseTestSummary(output, expectedScript) {
  if (typeof expectedScript !== "string" || !/^test-[a-z0-9-]+\.mjs$/i.test(expectedScript)) return null;
  let found = null;
  for (const [index, raw] of String(output ?? "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    const named = NAMED_SUMMARY.exec(line);
    if (named) {
      if (named[2].toLowerCase() !== expectedScript.slice(0, -4).toLowerCase()) continue;
      const passed = Number(named[3]), failed = Number(named[4]);
      if ((failed === 0) !== (named[1] === "✓")) { found = null; continue; }
      found = { script: expectedScript, passed, failed, total: passed + failed, line: index + 1 };
      continue;
    }
    const failures = LEGACY_FAILURES.exec(line);
    if (failures) {
      if (failures[1].toLowerCase() !== expectedScript.slice(0, -4).toLowerCase()) continue;
      const failed = Number(failures[2]), total = Number(failures[3]);
      if (failed < 1 || total < failed) { found = null; continue; }
      found = { script: expectedScript, passed: total - failed, failed, total, line: index + 1 };
      continue;
    }
    const prefix = LEGACY_PREFIXES.get(expectedScript);
    // Exact bare summaries are legacy output; their identity comes from the child script
    // the caller launched, never from another arbitrary line or prefix in its output.
    const prefixMatch = prefix?.exec(line);
    const body = prefix ? (prefixMatch ? line.slice(prefixMatch[0].length) : null) : line;
    const legacy = body === null ? null : LEGACY_SUMMARY.exec(body);
    if (legacy) {
      const passed = Number(legacy[1]), failed = Number(legacy[2]);
      const status = prefixMatch?.[0] || "";
      if ((["test-attention.mjs", "test-r19-fixes.mjs", "test-silent-failures.mjs"].includes(expectedScript)
          && status.startsWith("有失败") !== (failed > 0))
        || (expectedScript === "test-r20-fixes.mjs"
          && ((status.startsWith("✓") && failed !== 0) || (status.startsWith("✗") && failed === 0)))
        || (["test-report-v2.mjs", "test-report-v2-ui.mjs", "test-composite-tools.mjs", "test-evidence-ledger.mjs"].includes(expectedScript)
          && (status.startsWith("全部通过") ? failed !== 0 : Number(/^失败 (\d+) 项/u.exec(status)?.[1]) !== failed || failed === 0))) {
        found = null;
        continue;
      }
      found = { script: expectedScript, passed, failed, total: passed + failed, line: index + 1 };
    }
  }
  return found;
}

export const hasAssertionFailure = (output, expectedScript) => {
  const summary = parseTestSummary(output, expectedScript);
  return summary !== null && summary.failed > 0;
};
