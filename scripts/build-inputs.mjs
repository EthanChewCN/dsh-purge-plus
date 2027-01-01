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

/** 随包分发的辅助脚本。
 *
 *  **空** —— 用户要求：GitHub 与发行物只放用户需要的东西。
 *  测试/验收工具链（test-*.mjs、check-*.mjs、testlist.mjs、fixtures 等）只在本机保留：
 *    · 不进公开仓库（.gitignore 已排除）
 *    · 不进 tgz（build.mjs 不再复制）
 *  代价：装好的包里不能在包根跑 verify 自证。兼容性证据留在仓库与验收日志。
 *
 *  之前这里有一份 17 个文件的清单，全是为「装完能自证」服务的。
 *  保留这个空数组而不是删掉它：BUILD_INPUTS 与 check-tracked 都从它推导，
 *  删掉会让「构建输入」这个概念失去落点。
 */
export const SHIPPED_HELPERS = [];

/** 同样随包，但不是「辅助脚本」：独立的 CVE 底库构建器。
 *  它是**用户需要**的 —— redteam_cve 的报错里就写着「在插件目录跑
 *  node scripts/build-cve-db.mjs --install」。只依赖 node 内置模块。
 *  测试基线 JSON 已全部移出（用户要求）。 */
export const SHIPPED_DATA = [
  "build-cve-db.mjs",
];

/** 包内 scripts/ 下由本仓库提供的全部文件。 */
export const SHIPPED_SCRIPTS = [...SHIPPED_HELPERS, ...SHIPPED_DATA];

/** 构建要读、但**不随包分发**的脚本。
 *
 *  用户要求「GitHub 与发行物只放用户需要的东西」后，这些从 SHIPPED_HELPERS
 *  移到这里：构建链需要它们，装好的插件不需要。
 *  和 NON_BUILD_FILES 的区别：这一组**是**构建输入（要跟踪、要存在、改坏会坏构建），
 *  只是不进 tgz。 */
export const BUILD_ONLY = [
  "build-manifest.mjs",   /* build 与 verify 共用的内容摘要/完成凭据 */
  "content-digest.mjs",   /* 同上，摘要实现 */
  "syntax-gate.mjs",      /* 构建时的产物语法检查 */
  "tar-flags.mjs",        /* 探测 tar 支持哪些 xattr 开关 */
  "build-inputs.mjs",     /* 本文件：build 读它拿三份清单 */
];

/** 构建要读的全部 scripts/ 输入。build.mjs 本身不在包内，但它是输入。 */
export const BUILD_INPUTS = [...SHIPPED_SCRIPTS, ...BUILD_ONLY, "build.mjs"];

/** scripts/ 下**不参与构建**的文件。列在这里等于显式声明「它不影响产物」——
 *  新增一个脚本时必须二选一：进 BUILD_INPUTS（构建会读），或进这里（不会读）。
 *  两处都不进，verify [49] 会红。这不是形式主义：R25 的漏算就是「新文件悄悄出现、
 *  没有任何人问过它算不算输入」。 */
export const NON_BUILD_FILES = [
  /* 仓库侧的重建一致性检查：要整棵仓库 + 干净工作树，构建不读它。 */
  "check-rebuild.mjs",
  /* 一次性生成 retained.mjs 的辅助脚本（退役补丁从上游 1.7.23 抓出来那次用的）。 */
  "gen-retained.mjs",
  /* 换 vendor 用的 shell：构建只读 vendor，从不跑它。 */
  "sync-upstream.sh",
  /* 测试脚本枚举口径：check-tracked/check-single-source 读取，构建不读。 */
  "testlist.mjs",
  /* 上游 pin 表：sync-upstream.sh 与验收入口读取，build.mjs 不读。 */
  "upstream-pins.json",
  /* 0.3.0 文档生成器：由 test/verify.mjs 调用，build.mjs 不读。 */
  "gen-docs.mjs",
  /* 0.3.0 上游锁检查器：由 test/verify.mjs 调用，build.mjs 不读。 */
  "upstream.mjs",
];
