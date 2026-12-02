#!/usr/bin/env node
/**
 * 开关卡片 chip 的算术闭合回归。
 *
 * 故障现场（用户截图）：权限组 14 条，chip 显示「14 条 · 已写入 13 · 待写 0」——
 * 13 + 0 ≠ 14。第 14 条的真实状态是 skipped（settleWhenAbsent，本机没有这个锚点），
 * 而 chip 用 `r.st === "na"` 去数它，永远数不到。
 *
 * 判据不该有两套：组头与健康度用的是 patchGroupCounts → summarizePatchRows →
 * patchStateCategory，chip 也必须走同一条。这个测试因此**切出产物里的真函数**跑，
 * 不重写一份判据（重写就等于测自己）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "dist", "build", "package")
  : path.join(HERE, "..");
const CLIENT = path.join(PKG, "client.js");
const src = fs.readFileSync(CLIENT, "utf8");

let pass = 0;
const fails = [];
const ok = (cond, name, detail) => {
  if (cond) pass += 1;
  else fails.push(name + (detail === undefined ? "" : " :: " + JSON.stringify(detail).slice(0, 200)));
};

/** 从产物里切出一个顶层函数（到下一个顶层 function 为止）。 */
function sliceFn(name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const next = src.indexOf("\nfunction ", at + 10);
  return src.slice(at, next < 0 ? undefined : next);
}

const parts = ["patchNotApplicable", "patchStateCategory", "summarizePatchRows", "patchGroupCounts"].map(sliceFn);
ok(parts.every((p) => p.length > 0), "四个判据函数都能从产物里切出来");

let api = null;
if (parts.every((p) => p.length > 0)) {
  try {
    api = new Function(parts.join("\n") + "\nreturn { patchNotApplicable, patchStateCategory, summarizePatchRows, patchGroupCounts };")();
  } catch (e) {
    api = null;
    fails.push("切出的函数无法求值 :: " + String(e).slice(0, 160));
  }
}

if (api) {
  const { patchGroupCounts, summarizePatchRows, patchStateCategory } = api;

  /* 现场复现：13 条 applied + 1 条 skipped(settleWhenAbsent) = 14 */
  const live = [
    ...Array.from({ length: 13 }, () => ({ st: "applied" })),
    { st: "skipped", settleWhenAbsent: true },
  ];
  const c = patchGroupCounts(live);
  ok(c.applied === 13, "13 条 applied 计入已写入", c);
  ok(c.na === 1, "skipped+settleWhenAbsent 计入不适用（旧实现数成 0）", c);
  ok(c.pending === 0, "不适用不应被算成待写", c);
  ok(c.applied + c.pending + c.na === live.length, "chip 三个数之和等于组内条数（算术闭合）", c);

  /* 未落地仍然要算待写：pending / broken / unknown */
  ok(patchGroupCounts([{ st: "pending" }]).pending === 1, "pending 计入待写");
  ok(patchGroupCounts([{ st: "drifted" }]).pending === 1, "drifted 计入待写");
  ok(patchGroupCounts([{ st: "unknown" }]).pending === 1, "unknown 计入待写");

  /* 关掉的补丁既不进不适用也不进待写（它们由总闸统一解释） */
  const off = patchGroupCounts([{ st: "disabled" }, { st: "off" }]);
  ok(off.na === 0 && off.applied === 0, "disabled/off 不混进不适用", off);

  /* optional + missing_file 也是不适用（宿主没有这个文件） */
  const opt = patchGroupCounts([{ st: "missing_file", optional: true }]);
  ok(opt.na === 1 && opt.pending === 0, "optional+missing_file 计入不适用", opt);

  /* 非 optional 的 missing_file 是真故障，必须留在待写 */
  const badFile = patchGroupCounts([{ st: "missing_file", optional: false }]);
  ok(badFile.pending === 1, "非 optional 的 missing_file 计入待写", badFile);

  ok(summarizePatchRows(live).not_applicable === 1, "summarizePatchRows 与 patchGroupCounts 同源", summarizePatchRows(live));
  ok(patchStateCategory({ st: "skipped", settleWhenAbsent: true }, "skipped") === "inactive", "skipped+settle 的类别是 inactive");
}

/* 接线：chip 真的走这条判据，而不是又写回 `r.st === "na"` */
const chipAt = src.indexOf("const permCounts = patchGroupCounts(permRows)");
ok(chipAt > 0, "开关卡片用 patchGroupCounts 取数");
const switchAt = src.indexOf("function PatchGroupSwitches(");
const switchBody = switchAt < 0 ? "" : src.slice(switchAt, switchAt + 4000);
ok(/permNa\s*=\s*permCounts\.na/.test(switchBody), "permNa 取自 permCounts.na");
ok(/ctxNa\s*=\s*ctxCounts\.na/.test(switchBody), "ctxNa 取自 ctxCounts.na");
ok(!/r\.st === "na"/.test(switchBody), "不再用 `r.st === \"na\"` 数不适用");
ok(/permNa \? " \\u00b7 " \+ t\("sw\.chip\.na"/.test(switchBody), "权限 chip 在不适用时追加后缀");
ok(/ctxNa \? " \\u00b7 " \+ t\("sw\.chip\.na"/.test(switchBody), "上下文 chip 同样追加后缀");

if (fails.length) {
  console.error(`✗ test-switch-chips：${pass} 通过 / ${fails.length} 失败\n  ` + fails.join("\n  "));
  process.exit(1);
}
console.log(`✓ test-switch-chips：${pass} 通过 / 0 失败`);
