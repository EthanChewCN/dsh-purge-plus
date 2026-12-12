#!/usr/bin/env node
// [dsh-purge-plus] 构建输入的**唯一定义处**（R26）
//
// 为什么要有这个文件：在这之前，同一份「构建到底读哪些 scripts/ 文件」的清单
// 存在**两份**——build.mjs 里的 `helpers`（决定拷什么进包）和 check-tracked.mjs
// 里的 `shippedHelpers`（决定枚举什么算输入）。R25 就踩过一次：断言基线那两个
// 脚本加进了 build 的 helpers，check-tracked 没跟上，「克隆能重建出包」的枚举
// 少算了三个输入，而它照样全绿 —— **因为它就是那个枚举**。
//
// 当时的补法是让 verify [49] 读 build.mjs 现算一遍做交叉核对。那只能发现漂移，
// 治不了根：两份清单仍然存在，谁都可以再手抄一份。所以现在把定义搬到这里，
// 两个调用方都 import，verify [49] 改成断言「没有任何一方再内联字面量清单」。
//
// 三个集合的职责边界（别混）：
//   SHIPPED_HELPERS  随包分发的辅助脚本 —— build.mjs 逐个拷进 PKG/scripts/
//   SHIPPED_DATA     同样随包，但是数据文件 / 独立构建器，拷贝位置各自不同
//   BUILD_INPUTS     构建要**读**的全部 scripts/ 输入 = 上面两者的并集 + 构建器本身
//
// 新增一个「构建会读」的文件时，唯一要做的事就是往对应数组里加一行；
// 忘了提交它，check-tracked 的反向层（overlay/ 与 scripts/ 下不许有未跟踪文件）
// 会红 —— 那一条不依赖枚举是否完备。

/** 随包分发的辅助脚本（build.mjs 逐个拷进 PKG/scripts/）。 */
export const SHIPPED_HELPERS = [
  "verify.mjs",
  "check-op-contract.mjs",
  "check-proof-classes.mjs",
  "check-mutation-coverage.mjs",
  "check-assertion-intent.mjs",
  "check-vendor-drift.mjs",
  "check-tracked.mjs",
  "check-scope.mjs",
  "check-assertion-baseline.mjs",
  "check-edit-effect.mjs",
  "check-single-source.mjs",
  "verify-groups.mjs",
  "syntax-gate.mjs",
  /* R37 P0-1：verify 与 build 共用同一份内容摘要/完成凭据实现。
     必须随包分发 —— 装好的包里跑 verify 时它 import 的就是这一个。 */
  "build-manifest.mjs",
  /* 审计 P1：build 与 test-r37-p0 共用同一份「tar 支持哪些 xattr 开关」的探测。
     必须随包 —— 包内跑 test-r37-p0 时 import 的就是这一个。 */
  "tar-flags.mjs",
  "content-digest.mjs",
  "mutate-check.mjs",
  "mutations.json",
  /* 自己也要随包：check-tracked.mjs 在包内 import 它，不带上的话
     装好的包里那个脚本一加载就 ERR_MODULE_NOT_FOUND。 */
  "build-inputs.mjs",
];

/** 同样随包，但不是「辅助脚本」：数据基线 + 独立的 CVE 底库构建器。
    它们各自在 build.mjs 里有自己的拷贝逻辑（位置与提示语不同），所以单列。 */
export const SHIPPED_DATA = [
  "anchor-idempotent-baseline.json",
  "assertion-baseline.json",
  "assertion-intent-baseline.json",
  "group-assertions-baseline.json",
  "edit-replay-baseline.json",
  "build-cve-db.mjs",
];

/** 包内 scripts/ 下由本仓库提供的全部文件。 */
export const SHIPPED_SCRIPTS = [...SHIPPED_HELPERS, ...SHIPPED_DATA];

/** 构建要读的全部 scripts/ 输入。build.mjs 本身不在包内，但它是输入。 */
export const BUILD_INPUTS = [...SHIPPED_SCRIPTS, "build.mjs"];

/** scripts/ 下**不参与构建**的文件。列在这里等于显式声明「它不影响产物」——
 *  新增一个脚本时必须二选一：进 BUILD_INPUTS（构建会读），或进这里（不会读）。
 *  两处都不进，verify [49] 会红。这不是形式主义：R25 的漏算就是「新文件悄悄出现、
 *  没有任何人问过它算不算输入」。 */
export const NON_BUILD_FILES = [
  /* 仓库侧的重建一致性检查：要整棵仓库 + 干净工作树，构建不读它。 */
  "check-rebuild.mjs",
  /* 文档数字同步：读 overlay/edits.mjs 的条数改写 README/build 注释，构建不读它。 */
  "sync-doc-counts.mjs",
  /* 一次性生成 retained.mjs 的辅助脚本（退役补丁从上游 1.7.23 抓出来那次用的）。 */
  "gen-retained.mjs",
  /* 换 vendor 用的 shell：构建只读 vendor，从不跑它。 */
  "sync-upstream.sh",
  /* 上游 pin 表：sync-upstream.sh 与 verify [49] 读，build.mjs 不读。 */
  "upstream-pins.json",
];
