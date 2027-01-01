import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLIENT = path.join(ROOT, "dist", "build", "package", "client.js");

function loadL10n() {
  const src = fs.readFileSync(CLIENT, "utf8");
  const start = src.indexOf("var __dshppZhText =");
  const end = src.indexOf("var __dshppRawCreate = h;");
  assert.ok(start >= 0 && end > start, "client.js missing localization tables");
  return new Function("h",
    src.slice(start, end) + "\n" +
    "return { zh: __dshppZhText, en: __dshppEnText, pats: __dshppPatterns, set: __dshppSetTextTranslator, tr: __dshppTrText };"
  )(function () {});
}

test("l10n maps have no duplicate keys and keep zh/en key parity", () => {
  const src = fs.readFileSync(CLIENT, "utf8");
  const zhStart = src.indexOf("var __dshppZhText = {");
  const zhEnd = src.indexOf("\n};\nvar __dshppEnText = {");
  const enEnd = src.indexOf("\n};\nvar __dshppPatterns = [");
  assert.ok(zhStart >= 0 && zhEnd > zhStart && enEnd > zhEnd);
  for (const [name, block] of [["zh", src.slice(zhStart, zhEnd)], ["en", src.slice(zhEnd, enEnd)]]) {
    const seen = new Set();
    for (const m of block.matchAll(/^  "((?:\\.|[^"\\])*)"\s*:/gm)) {
      const key = JSON.parse('"' + m[1] + '"');
      assert.ok(!seen.has(key), `${name} duplicate key: ${key}`);
      seen.add(key);
    }
  }
  const { zh, en } = loadL10n();
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
});

test("runtime policy server strings translate in English", () => {
  const helper = loadL10n();
  helper.set((key) => (key in helper.en ? helper.en[key] : key));
  assert.equal(helper.tr("执行与上下文"), "Execution and context");
  assert.equal(helper.tr("请求与推理"), "Request and reasoning");
  assert.equal(helper.tr("失败恢复"), "Failure recovery");
  assert.equal(helper.tr("交付与记录"), "Delivery and records");
  assert.equal(helper.tr("权限补丁总闸"), "Permission patch master switch");
  assert.equal(helper.tr("拒答重试引擎需选择：Safe 版同轮重抽"), "Refusal retry engine requires: Safe same-turn resample");
  assert.equal(helper.tr("需开启“自动回退”"), "Enable “Auto rollback”");
  assert.equal(helper.tr("拒答重试：Safe 版同轮重抽（4 次）"), "Refusal retry: Safe same-turn resample (4x)");
  assert.equal(helper.tr("自动回退：关"), "Auto rollback: Off");
  assert.equal(helper.tr("压缩保护：自动兜底"), "Compaction guard: Automatic fallback");
  assert.equal(helper.tr("推理：新会话 Off 关；自动编排 开（前 2 次 low）"), "Reasoning: New sessions Off Off; auto orchestration On (first 2 sends: low)");
  assert.equal(helper.tr("交付：提醒 开 / 落盘 开"), "Delivery: reminder On / auto-file On");
  assert.equal(helper.tr("已保存；已自动调整：refusal.resampleMax（已保存（立即生效））"), "Saved; adjusted automatically: refusal.resampleMax (Saved (takes effect immediately))");
});
