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
