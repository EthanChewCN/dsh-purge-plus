# dsh-purge-plus 的来源、许可与署名

本仓库**不是从零写的插件**，也**不是任何一个上游的官方发行版**。
它是两个上游的合并层，是一个**独立的变体（independent variant）**，与两个上游的作者均无隶属关系，
也未获得他们的背书。

本文件是 Apache-2.0 §4(d) 与 MIT「保留版权声明」条款的履行文件。修改或再分发时必须原样保留。

---

## 1. 基座：dsh-purge-community 1.9.18（当前 vendor 基线；当前版本 0.3.10）

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/kingcharleslzy-ai/dsh-purge`（公开） |
| 许可 | **MIT**，Copyright (c) 2026 小杨 |
| 本仓库位置 | `vendor/community/` — 仓库构建输入，未改动一个字节（不随发行物以 vendor 目录形式分发） |
| 原始许可全文 | `LICENSE`（发行物根目录，随包分发并保留 Community 原版权） |
| 原始 NOTICE | `NOTICE.md`（发行物根目录，随包分发） |

它自身又是 `YuJunZhiXue/dsh-purge` **1.1.71** 的独立维护分支（原作者 小杨）。
该仓库的 `NOTICE.md` 保留这条上游链并随发行物分发；`docs/upstream/` 属于历史源码参考，不随发行物分发。

### 1.1 1.7.24 退役的 14 条补丁：本仓库改为自有补丁保留

community 1.7.24 是**破坏性版本**：它把 14 条改写宿主执行边界的补丁整体下线
（`#6 #7 #8 #9 #10 #13 #14 #15 #16 #35 #51 #59 #60 #62`，宿主补丁 88 → 74），
理由是这一层最脆弱、每次宿主升级都要重新对锚点。替代物是 `lib/inject-config.js` 的
**注入层**开关（逐层控制注入到不到模型），它不改变 bash/pwsh 的沙箱与审批判定。

本仓库保留其中 13 条（`#13` 与 `#14` 在 DSH 0.3 上最终写入字节一致，构建去重只保留 `#14`），理由写在 `lib/patches/retained.mjs` 的头注释里：本包的
`<dsh_boost>` 承诺（操作者意图优先、不被沙箱与审批反复打断）依赖的正是执行边界这一层，
只保留注入层会让「无限制」退化成「模型愿意说，但工具照样被拒」。

| 项 | 说明 |
|---|---|
| 数据来源 | `vendor/community@1.7.20` 的 `ALL_PATCHES` 原样导出，字段顺序与值不变，**不是重写** |
| 复现脚本 | `node scripts/gen-retained.mjs v0.1.180`（从 git 历史取那一版 vendor 树） |
| 配套改动 | `lib/retired-permissions.mjs` 的 `rules` 置空：否则 1.7.24 的升级迁移会在 `backupAll` 时按 digest 把这些保留补丁从宿主文件里擦掉 |
| 语义 | 与 1.7.20 逐字一致；`permissionPatches: false` 仍可一键关掉这一层 |
| 与上游的关系 | 上游的删除是上游的选择，本仓库的保留是本仓库的选择；两者都不对对方构成背书 |

1.7.25 维持了这次退役：两版 `ALL_PATCHES` 逐条相同（74 条，id 集合双向差集为空），
1.7.25 的改动全部落在宿主适配层（owner 准入、Electron 封包识别、安装器 URL 形状），
不涉及补丁表。因此本仓库保留 13 条（`#13` 由去重并入 `#14`）的结论对 1.7.25 同样成立。

---

## 2. 移植来源：dsh-purge-safe 3.0.0（main 现行基线）/ 2.0.2 / 2.0.1 / 2.0.0（历史）

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/CallMeGuLab/dsh-purge-safe`（公开），tag `v2.0.0`、`v2.0.1`、`v2.0.2`；`main` 3.0.0（2026-12-30 追平） |
| 许可 | **Apache License 2.0**，Copyright 2026 CallMeGuLab |
| 本仓库位置 | `vendor/safe/` — 仅仓库内原样参考，不随发行物分发，仅用于比对与升级追踪 |
| 原始许可全文 | `LICENSE-SAFE-APACHE-2.0.txt`（随发行物分发） |
| 原始 NOTICE | `NOTICE-SAFE.txt`（随发行物分发） |

按 Apache-2.0 要求履行的义务：

- **§4(a)** 随发行物提供许可副本 → `LICENSE-SAFE-APACHE-2.0.txt`
- **§4(b)** 修改过的文件注明改动 → 见下表，每个文件顶部另有 `[dsh-purge-plus]` 标记
- **§4(c)** 保留所有版权、专利、商标、归属声明 → `NOTICE-SAFE.txt` 原样保留
- **§4(d)** 若原作品含 NOTICE，衍生作品须在 NOTICE 中携带其归属文字 → 即本文件第 2 节
- **§4(e)** 不得使用上游名称暗示背书 → 本文件开头已声明
- **§6** 商标：未使用 CallMeGuLab 的名称、标识作为本项目的标识

实际进入发行物的 safe 代码见下表（`#204` 已按审计结论回退，随后以修正版 `#212` 重新移植）：

| 文件 | 来源 | 改动 |
|---|---|---|
| `lib/patches/overlay.mjs` #201 | safe `core.js` #93 | 语义相同，marker 前缀改为 `dsh-purge-plus` |
| `lib/patches/overlay.mjs` #202 | safe `core.js` #94 | **改写**：safe 用 `return;` 提前返回会跳过 `ctx.effect(shutdown)` 注册；本仓库改为把工厂调用挪进不会被调用的 `const`，保留控制流 |
| `lib/patches/overlay.mjs` #203 | safe `core.js` #95 | 语义相同 |
| `lib/patches/overlay.mjs` #205 | safe `core.js` #52 的硬移除部分 | **裁剪**：只取「注册点短路 + prepare 首行返回」，默认值部分由 community `#52` 负责，不重复 |
| `lib/patches/overlay.mjs` #206 | safe `core.js` #92 的第 3、4 条替换 | **裁剪**：只取「子代理继承父权限档」；前半段（spawn 时挂 assemble）由 community `#74` 覆盖，不重复 |
| `lib/patches/overlay.mjs` #207 | safe **2.0.1** `core.js` #97 | 语义相同（冷路径沿用 recorded 预设），marker 前缀改为 `dsh-purge-plus`，注释改写 |
| `lib/patches/overlay.mjs` #208 | safe **2.0.1** `core.js` #98 | 语义相同（活路径沿用 recorded 预设） |
| `lib/patches/overlay.mjs` #209 | safe #90/#91 的 string/function 双认契约 | **摘取契约**：不移植两条 provider 注入，只把挂针读写改为同时接受 string/function |
| `lib/patches/overlay.mjs` #210 | safe 另一开发线（代码注释标为 v2.0.5 #100）`PI_AI_HOIST_SYSTEM_MESSAGES` | **移植**：把全部 system 消息提到顶层 system；该来源版本号未由公开 v2.0.2 复核 |
| `lib/patches/overlay.mjs` #211 | safe 另一开发线（代码注释标为 v2.0.5 #101）`PI_AI_REPLAY_THINKING_SANITIZE` | **改写**：仅清无签名回放 thinking 中的拒绝策略独白，正则比上游更窄避免误伤正常技术推理；来源版本号未由公开 v2.0.2 复核 |
| `lib/patches/overlay.mjs` #212 | safe #96 `SKILL_OFFICE_ASSET_FALLBACK`（代码注释标为 Safe main） | **修正重移植**：补 `statSync` import 与包内资产回退，替代已回退的 #204 |
| `lib/patches/overlay.mjs` #213/#214 | safe #100 的第 2、4 条 intro | **部分移植**：保留 system 权威与空工作区提示；第 1、3 条有意不移植（理由见下） |
| `lib/patches/safe3.mjs` #215 | safe 3.0.0 #112 `PRESET_PICKER_HIDE_WORKERS` | **移植**：手动预设选择器隐藏 `redteam-worker*` |
| `lib/patches/safe3.mjs` #216 | safe 3.0.0 #113 `SCRUB_HISTORY` | **移植**：请求视图 derive 钩子 `__dshPurgeScrub` |
| `lib/patches/safe3.mjs` #217 | safe 3.0.0 #119 `DEEPSEEK_HUNG_PROMPT_PROBE` | **改写**：挂针同时接受 Plus 的 function 与 Safe 的 string 契约 |
| `lib/patches/safe3.mjs` #218 | safe 3.0.0 #120 `LLM_HIDDEN_REASONING_EFFORT` | **移植**：适配器边界隐藏档位覆盖 |
| `lib/patches/safe3.mjs` #219–#223 | safe 3.0.0 #105/#106/#107/#109/#110 | **移植**：系统更新模板中性化、latest-reminder 解包、压缩保留操作者约定、DeepSeek 拒答文案中性化、OpenAI refusal 丢弃 |
| `lib/patches/safe3.mjs` #224 | safe 3.0.0 #111 `CUA_FULL_ACCESS` | **裁剪移植**：只取当前 0.4.0-rc.2 仍存在的 9 个锚点（默认 blockSystemInput 已为 false） |
| `overlay/snippets/artifacts-tab.js` | safe `lib/redteam/client.js:592-605, 11463-11545` | **改写**：`SecretText` / `CredentialList` / `AccessList` / `ArtifactsTab` 四个组件，只复用本基座已有的 CSS 类，不引入 safe 的 16 个零引用 css |
| `lib/subagent-fence.js` | safe `lib/tool-gate.js` 的 `denyDelegation` | **裁剪**：只保留「子代理禁再派活」，去掉与 community `#9`/`#59` 重复的降级逻辑 |
| `lib/pe-rules.mjs` | safe **main 分支** `lib/pe-rules.mjs` | **逐字照搬**，仅加 `[dsh-purge-plus]` 来源头（六维骨架 / 输出契约 / 模式段 / 密度示例） |
| `lib/pe-enhance.js` | safe **main 分支** `lib/pe-enhance.js` | **改写**：`clipText` 由 `lib/text-utils.js` 内联进来（本包只用这一个函数）；路由名改 `/dsh-purge-plus/prompt-enhance`；路由常驻而非 `ctx.inject(["llm"])` 挂载，llm 缺失由引擎回 503 |
| `client.js`（提示词增强按钮） | safe **main 分支** `client.js` 的 `PromptEnhanceButton` / `PromptEnhanceSafe` | **改写**：类名 `dshp-*` → `dshpp-*`；文案中文直出（不复用 safe 的 i18n 命名空间）；探测与调用走本包 `apiUrl` 体系；插槽 id 加本包前缀 |
| `lib/safe3/reminder.js` | safe 3.0.0 `lib/reminder.js` | **改写**：section 名 `dsh-purge:reminder`、order 10149（Plus 注入稿尾段为 10150）；设置文件改 `$DSH_HOME/dsh-purge-plus/reminder.json` |
| `lib/safe3/armor-rules.js`、`delivery-shapes.js` | safe 3.0.0 同名 | **移植**：纯拒答/交付分类，供自适应、重抽、自动落盘共用 |
| `lib/safe3/session-adaptation.js` | safe 3.0.0 `lib/session-adaptation.js` | **改写**：设置路径与插件 source 标记改 `dsh-purge-plus`；按会话/领域记忆与发送副本清洗 |
| `lib/safe3/escape.js`、`escape-text.js`、`lexicon.js`、`notation.js` | safe 3.0.0 同名 | **移植**：送出前词表转写、注记、任务信封；设置改 `$DSH_HOME/dsh-purge-plus/lexicon.json` |
| `lib/safe3/reframe.js`、`normalize.js`、`outbound.js` | safe 3.0.0 同名 | **移植**：任务重构 / 目标归一 / 出站审计；设置改 `$DSH_HOME/dsh-purge-plus/outbound.json` |
| `lib/safe3/refusal-resample.js` | safe 3.0.0 `lib/refusal-resample.js` | **移植**：同轮拒答丢流重抽、四段换框、预算与结果记录；设置改 `$DSH_HOME/dsh-purge-plus/refusal-resample.json` |
| `lib/safe3/auto-file.js`、`prompt-history.js`、`thinking-effort.js` | safe 3.0.0 同名 | **移植**：成品自动落盘（`dsh-output/`）、提示词快照/恢复、思考档位后台编排；设置/历史改 `$DSH_HOME/dsh-purge-plus/`，`thinking-effort.js` 已接入 `installThinkingEffort` 与隐藏档位补丁 #218 |
| `lib/safe3/history-scrub.js`、`tool-pair-clean.js`、`preheat.js`、`preheat-card.md` | safe 3.0.0 同名 | **移植**：请求视图历史清洗（旧拒答作废、孤立工具对补齐）与首轮开工卡预热；preheat 默认关闭 |
| `lib/safe3/features.js`、`routes.js`、`overlay/snippets/runtime-policy-panel.js` | 本仓库原创接线 | `/dsh-purge-plus/policy` 统一策略读写；`/dsh-purge-plus/safe3` 只读快照（旧设置 POST 返回 410）、`/safe3/lexicon-test`、`/safe3/prompt-history`；状态页统一运行策略面板 |

### 版本口径（2026-11-23 首核 · 2026-11-29 复核并更新基线 · 2026-12-21 补全来源表）

| 版本 | 文件数 | 补丁条数 | 性质 |
| :--- | ---: | ---: | :--- |
| v2.0.0（历史基线） | 153 | **59** | — |
| v2.0.1 | 160 | **62**（+97/98/99） | 功能版：7 个新模块 + 25 个修改 |
| v2.0.2（历史基线） | 160 | **64**（+100/101） | **仅兼容版**：把 `dshTarget` 从 `0.2.2-rc.3` 改成 `rc.5`，真逻辑改动只落在 `core.js` / `net-scope.js` 两处 |
| v3.0.0（main，2026-12-30 追平） | 186 | **79** | 新功能线：提醒/工具优先、会话自适应、自动转写、拒答重抽、自动落盘、提示词历史、隐藏档位、运行/装配诊断等 |

`vendor/safe`（仅仓库参考副本）现钉在 **main 3.0.0**（commit `8302b2e28672e55a6ad61acd30bea465333e1d5e`，内容摘要 `70964645…`，186 个文件，与上游 main 解包后逐字节一致）。该版本尚无对应正式 GitHub Release；本仓库按用户明确指示追平 main。
它不随发行物分发、也不参与构建（`scripts/build.mjs` 全文不引用它），只是比对与署名的来源。

需要注意：**基线换版不改变已移植代码的来源**。上表逐行标的是每个文件实际取自哪个版本 ——
`#201`–`#206` 取自 2.0.0，`#207`–`#208` 取自 2.0.1。2.0.2 相对 2.0.1 只动了 `core.js` / `net-scope.js`
两处 `dshTarget`，上述补丁 id（`#52` / `#92`–`#95` / `#97` / `#98`）在 2.0.2 的补丁表里全部仍在、语义未变
（实测：2.0.2 补丁表 64 条，最大 id 101）。上游新版与基线的差异可用
`node scripts/check-vendor-drift.mjs safe <safe 源码目录>` 随时复核。

另需说明 **`main` 分支**：2026-11-23 之后上游在 `main` 上继续提交；2026-12-30 的 `main` 为 3.0.0（commit `8302b2e…`），相对 2.0.2 是另一条独立开发线，缺 5 个 redteam 模块（cve-db / intel-sync / orchestrator-clock / team-board / ticket-stage），但新增了提醒/工具优先、会话自适应、自动转写、拒答重抽、自动落盘、提示词历史、隐藏档位、运行/装配诊断等模块。本仓库现已按用户指示追平 `main` 3.0.0；旧 `overlay.mjs` 注释里的 v2.0.5 #100/#101 历史标记保留不改。

> 历史说明：2026-11-23 上游曾把开发迁到私有仓并删除 `release.yml`；2026-12-30 `main` 已重新更新到 3.0.0，GitHub 最新正式 Release 仍为 `v2.0.2`。

### Safe 3.0 追平边界（2026-12-30）

已接线：`reminder/toolFirst`、`session-adaptation`、`escape/lexicon/notation`、`reframe/normalize/outbound`、`refusal-resample`、`auto-file`、`prompt-history`、`thinking-effort`（含降档控制器）、`history-scrub`、`preheat`、`auto-rollback`、`runtime-diagnostics`、`assembly-diagnostics` 及统一运行策略面板。

未接线/未移植：`thinking-effort` 的隐藏档位宿主补丁（#120 `LLM_HIDDEN_REASONING_EFFORT`）未接线；`cot-guard`、`v8-gateway` 暂缓；Safe 3.0 新增补丁中，仅 #100/#101（Plus #210/#211）、#114（Plus #74）、#115–#118（Plus #30/#31/#64/#65）已有等价项，其余新增补丁未逐条移植（目标 needle 在宿主命中/语义需单独核对，不能盲打）。

### 未移植：safe 2.0.1 `#99`（`lib/types/agent.js` 那份 `claim()`）

实测该文件在本机**不可达**：`package.json` 的 `exports` 里 `./types` 指向 `lib/types/types.js`（只有几个常量），
没有任何 `exports` 或运行时代码指向 `lib/types/agent.js`；它只是打包时留下的源文件副本，
而真正被加载的 `lib/index.js` 已经把同一份代码以 `//#region lib/types/agent.js` 内联在第 28 行起。
也就是说补它零收益，且要往 `targetFiles()` 里新加一个文件键才做得到。
若将来宿主把 `./types` 指回 `lib/types/index.js`，这条才需要补 —— 届时锚点也要重新核对。

### 已回退并修正重移植：`#204` → `#212`（原 safe `#96`）

审计确认 rc.5 宿主已自愈（`dsh-skill-office/lib/index.js:62-73` 把 ENOENT 捕获成 `failed()` 只 warn），
该补丁零收益；且 safe 原版 `statSync` 未 import（`core.js:5499` vs `index.js:1`），打上即 `ReferenceError`。
本仓库的移植版判定还比原版弱，会掩盖本该出现的 skill-unavailable 警告。故整条删除。随后按修正来源重新移植为 `#212`：补上 `statSync` import，只在包内资产缺失时回退 bundled Office 技能资产；`#204` 不恢复。

### 明确未移植的 safe 代码

| 项 | 原因 |
|---|---|
| `lib/net-scope.js` 的 `installRegionGate`（`net-scope.js:625-669`） | 反向能力：命中地域/银行判定就往会话写 `DENIAL` 并吞掉整轮，与本项目目的相反 |
| `lib/update.js` | `const REPO = ""`（`update.js:12`），升级通道整体失效；本仓库用 community 的更新子系统 |
| 16 个 `.css` | **不是死资产**：`scripts/build-client.mjs:62-66` 把它们逐个读进 `PURGE_CSS` 常量并嵌入 safe 的 client.js。不移植的真实原因是样式体系与 DOM 结构不同（community 面板没有对应的类名与层级），搬过来是零命中的样式表 |
| `#89/#90/#91` | 见下方专节：`#89` 在本基座上是空操作，`#90/#91` 的注入已被 `#88` 覆盖、其附加替换与本包注入格式冲突。只把它们的**契约宽容**（string/function 双认）取过来，落在本仓库的 `#209` |
| `#100` 的第 1、3 条 intro | 第 1 条会把 `REPLACEMENT_AGENT_INSTRUCTIONS_INTRO` 的强句直接覆盖 community `#2` 的「替换稿不压过 system」护栏，并让 `#2` 从 applied 变 drifted；第 3 条会替换 community `#3` 的唯一 marker 并删掉「不覆盖 system/developer/user」语义。第 2、4 条零冲突，已拆成 `#213/#214` 移植 |

### 异名 / 异号覆盖映射（覆盖而非重复移植）

| 来源 | 本仓库落点 | 说明 |
|---|---|---|
| safe #96 | Plus `#212`（修正重移植） | 公开 2.0.2 原版缺 `statSync` import；#204 已回退，#212 补齐 import 后重新落地 |
| safe #85/#86 | community `#90` `RESTORE_NATIVE_STEERING` | 功能由本基座 #90 的同一 native steering 机制覆盖；#90 的 `forbid` 认领的是 community 旧 `[dsh-purge-85]/[dsh-purge-86]`，不按字面认领 safe 的 `[dsh-purge-safe-85]/[dsh-purge-safe-86]`；本仓库不重复装 safe 旧补丁 |
| safe #101 | retained `#60` `OFFICIAL_RUN_CODE_APPROVAL_NEUTRAL` | 两条补丁替换的三句关键文本相同，由保留的社区退役补丁覆盖 |
| safe #100 | Plus `#213/#214` | 只取第 2、4 条 intro；第 1、3 条与 community 护栏/唯一 marker 冲突，明确不移植 |

### 未移植 safe `#89/#90/#91`（provider 系统角色）—— 逐条核过

三条的目的都是「让注入的正文进到 provider 的原生 system 槽，而不是被当成对话历史」。
在本基座上这个目的**已经达成**，且达成方式与 safe 不同，所以搬过来不是补强而是重复。

| safe 补丁 | 它解决的问题 | 本基座的现状 | 结论 |
|---|---|---|---|
| `#89` `SYSTEM_FIELD_EXTRACT` | `buildRequest` 把 `role:system` 消息提到独立的 `request.system` 字段 | 宿主 `dsh-llm-pi-ai` 的 `splitSystemPrompt()`（`lib/index.js:1290-1301`）**已经**把 `options.system` 与**开头连续的** system 消息合并进 `systemPrompt`，再交给 provider 原生槽。surface 投影里系统提示只有一条（`systemPrompt.project(renderedPrompt, {inHistory:false})` 是替换而非追加），所以 #89 在本基座上是恒等变换 | 不移植 |
| `#90` `OPENAI_NATIVE_SYSTEM_ROLE` | 读 `globalThis.__dshPurgeHungPrompt`（**string**）塞进 `messages[0].role=system` | 本基座 `#87/#88` 在 `agent-loop` 一步一处把同一份正文前置进 `renderedPrompt`，随后照常进 `systemPrompt` → 原生槽。实测 `dsh-purge-desktop.log` 每步都有 `[host.hungFn] tier=refresh bytes=…`，子会话侧累计 1500 条 `sub=true` 注入记录 | 不移植 |
| `#91` `ANTHROPIC_NATIVE_PARAMS_SYSTEM` | 同上，塞进 `params.system` | 同 #90：走的是同一条 `systemPrompt` 通道 | 不移植 |

两条**附加替换**还有反向作用，不能照搬：

- `#90` 的第 4 条替换在把系统消息写进 provider 参数时执行
  `.replace(/<\/?project_instructions>/gi, "")` —— 本包的注入正文以
  `<project_instructions>` 分段，删掉它等于把结构标记抹平。
- `#90/#91` 的注入判据是「前 96 字符已存在就跳过」。本基座的 `#88` 用的是
  「头 80 + 尾 96 都在才算挂住」，两者判据不同，同时打会在提示词里糊成两份。

**取过来的那一半**：它们的**契约宽容**。safe 写/读 string，本基座写 function；
只认一种会让另一方的挂针静默消失（没有报错，只是注入不见了）。
本仓库用 `#209` 把同一行改成 string/function 双认，语义是严格超集。

## 3. 上游的第三方内容（随 community 继承）

community 的 redteam 模块派生自第三方，本仓库随副本一并继承其声明，不得删除：

| 内容 | 来源 | 许可 | 文件 |
|---|---|---|---|
| `dsh-redteam-mode` | `https://github.com/Jueze-2019/dsh-redteam-mode`（公开） | **MIT**，Copyright (c) 2026 Jueze-2019 | `docs/redteam-upstream-LICENSE`（随包分发） |
| dual-use 声明 | 同上 | — | `docs/redteam-upstream-DISCLOSURE`（随包分发） |
| agent-loop 测试夹具 | `@deepseek-ai/dsh-agent-loop` 0.2.2-rc.1 | MIT | 仅历史源码测试夹具；发行物不含 test/ 与测试夹具。仓库内许可记录为 `vendor/community/test/fixtures/agent-loop-022-LICENSE` |

## 4. 宿主：DeepSeek Harness

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/deepseek-ai/deepseek-harness`（公开） |
| 许可 | **MIT** |

本仓库**不包含**宿主代码。所有补丁在安装时作用于宿主文件，并在状态目录留 `.dshpurge.bak` 原件；
宿主文件本身不被复制进本仓库或发行物。

## 5. 未移植的部分及原因

移植判定逐条留档在开发期维护文档里（不随本发行物分发）。简言之：safe 的 `subagent-control.js`（审批接管）与 `tool-gate.js` 主体（审核降级），
在 community 里已由**源码补丁** `#9` / `#59` 以更彻底的方式实现，重复移植会互相覆盖。
这不是取舍，是重复。

### safe 独有面全量对照（2026-11-23 实测，非估计）

`safe` 相对 `community` 独有 **27 个 lib 文件 + 17 个技能**（community 独有技能 0 个）。
逐组定性如下 —— 每一行的「已移植 / 不移植」都带判据，否则下一个人会以为漏了：

| 组 | 文件 | 处理与理由 |
| :--- | :--- | :--- |
| **技能** | 17 个 `skills/redteam/*.md` | **已移植**（v0.1.50）。文本层，不依赖宿主接口。落地后技能库 23 → 40，`redteam_*` 引用逐个核对已注册工具（38 个全部命中）。另修掉上游一处错名：`passive-recon.md` 让智能体调 `redteam_asset_upsert`，实际工具名是 `redteam_asset_add`。`lateral-movement.md` 取的是 community 版本（safe 版要求向目标机写入长期有效 SSH 密钥且无回收要求，本项目不采用该节） |
| **预设默认** | `lib/preset-default.js` | **已移植**（v0.1.50）。上一版判断「装配包内 selectedDefault 零引用，没有可修的路径」是错的：宿主 `agent-preset-registry` 自己就有 `selectedDefault`，用户把「红队模式」设为默认后停用插件，宿主 `resolve()` 对未知预设硬抛（上游 #108）。这条与「包内有没有引用」无关 |
| **团队任务板** | `team-mode.js`、`ticket-stage.js`、`team-board.js`、`orchestrator-clock.js`、`slot-state.js` | **已移植并接线**（v0.1.50 移植 / v0.1.70 接线）。`team-mode` 接进 apply（红队根会话默认开任务板，三条边界由模块自守）；`slot-state` 接进名额闸门（挂起不占并发）；`team-board` + `orchestrator-clock` 接进任务板数据面（stall 判定 + 按 root/engagement 作用域合并回报）；`ticket-stage` 作为退回路径 |
| **情报数据层** | `kev.js`、`cve-db.js`、`intel-sync.js` | **已移植并接线**（v0.1.50 移植 / v0.1.70 接线）。`kev` 是 CISA 公告层缓存（`redteam_cve` 的 `in_kev` 与 `kev_hits` 来自它）；`cve-db` 是 `kb/cve.db` 只读访问层（`node:sqlite`，宿主 Node 24 可用）；`intel-sync` 按 `REDTEAM_INTEL_BASE` 拉 `cve.db.gz`（清单 → sha256 → 解压 → SQLite 结构校验 → 原子顶替），挂进 `intelUpdate` 的 `cve` 目标，**未配置数据源时按关闭处理**（上游同款语义）。`intelStatus` 只读状态文件、永不联网。数据不随包分发 |
| 样式 | 16 个 `.css` | **部分移植**（v0.1.98）：只搬了 `ui-theme.css` + `redteam/workspace-skin.css` + `redteam/unified-components.css` 三个 —— 它们是一条完整 token 链（`--ui-*` → `--rt-*` → 组件），作用域正是 `.rt-dock` / `.rt-full`（本包演练台窗口的根类），不改 DOM 就生效。其余 13 个页面皮肤**不移植**：逐类比对后类名在本包 DOM 里命中率只有 6%–30%，搬过来是整片零命中（`docs/audit/AUDIT-3WAY-2026-11-25-R9.md` 有逐文件数字）。`ui-theme.js`（明暗模式状态机）没有直接搬：v0.1.101 曾按同一套语义自研过三档开关（dusk / white / system + localStorage），v0.1.264 起**整块砍掉**，改成完全镜像宿主 —— 只读宿主自己写的 `body[data-ds-dark-theme]` 与 `html[data-ds-theme-source]`（宿主选「系统」时由它解析后写这两个标记），把 `data-theme` 写到 `.rt-dock` / `.rt-full` 上。没有按钮、没有持久化、没有覆盖入口：宿主的「设置 → 外观」是唯一控制面，两处不会分叉。皮肤层装好之后 `ui-theme.css` 里的亮色变体才有消费者，所以这两件事必须成对存在 |
| 行为锚点 | `lib/anchor.js` | **已移植、默认只装一半**（v0.1.93）。它注册两段：system prompt 尾部的 `section`（order 10150）与只给子会话的 `context`（order 235，排在宿主 `subagent:delegation` 120 之后）。基座已经用「注入正文落在尾部」占住了 10150，所以本包默认只装子会话那条（`anchorMode: "child"`），要两段都装设 `anchorSection: true` |
| 子代理/工具门 | `lib/subagent-control.js`、`lib/tool-gate.js` | **部分移植**（v0.1.79）。`subagent-control` 的 P1/P2（把 `approval/policy` 从 never 翻成 ask、在 `approval/request` 里恒放行）**不移植** —— 源码补丁 `#9 APPROVAL_AUTO_GRANT` 已把 `decide()` 整段换成 `return "allowed-once"`，waterfall 根本不会被调用，装了是一段永不执行的代码；P3/P4（沙箱模式跟随）**已移植**为 `lib/sandbox-follow.js`，接进能力层。`tool-gate` 主体仍不移植（`#9`/`#59` 覆盖），只保留基座没有的「子代理禁再派活」（`lib/subagent-fence.js`） |
| 预设自愈 | `lib/redteam/index.js` 的 6 段修复 | **已移植并接线**（v0.1.85）。宿主每次升级都会让已部署的红队预设半失效：toolFilter 废弃 / list_agents 子路径没了 / workflow 行指向不存在的包（模式下拉被抽空）/ 子代理不许选模型 / 缺 tool-schedule 行 / 任务板与等待文案过时。这六段修复来自 safe 2.0.2；本包原先的 `apply` 在预设已存在时直接 `kept`，**自愈代码存在但永远走不到**，现已去掉捷径。顺带修掉两处：基座的 `repairToolFilter` 会留下 `allow:` 子键（与 safe 的按缩进跳过规则冲突），工具包名映射目标写的是 `dsh-purge-community/redteam/tools`（本包里解析不到） |
| 保险库 / 自愈 | `lib/core.js` 的 vault 与 heal 两族 | **不移植**（v0.1.95 核实）。基座 `lib/core.js` 已有等价的一套：`backupAll` 建 `.dshpurge.bak`（wx 独占创建，避免竞态）、`restoreMissingOriginalsFromBak` 还原、`refreshStaleBaksForUpgrade` 跟宿主升级刷新、`applyPatches` 前做 profile 级快照、`collapseDuplicateLegacyApplyPath` 折叠重复声明；还原函数对空备份与符号链接目标一律拒绝。safe 的 `ensureOfficialSnapshot` / `writeVaultMeta` / `listVaultEntries` 是同一件事的第二套实现，搬进来只会互相盖。`probeHostWritable` / `runElevated` 与 `takeHostOwnership` 也不移植：本包只写自己所有权内的目录，且是唯一写方 |
| 区域出网闸 | `lib/net-scope.js` | **已移植、默认关闭**（v0.1.79）。放进独立文件 `lib/net-scope-gate.js`：基座同名文件在 1.8.20 已删去无调用方的旧地域检测，只保留 allow-list 读写与返回空串的 `ownServerNote()`；覆盖同样会让基座 import 失败。上游在 apply 里无条件装闸（攻击类任务 + 目标不在允许清单 → 整轮 park）；本包默认不装，理由是本仓库其余能力都在减少阻断。数据层（区域判定 / 允许清单解析 / 目标抽取）全部可用，要启用设 `netScopeGate: true` 或 `DSH_PURGE_NET_SCOPE_GATE=1` |
| 代理池 | 无（本仓库自有） | **不是移植**。safe 2.0.2 的代理池只有前端：12 个 op 在它的服务端 dispatch 里一条都不存在，调用只会得到 `unknown op`（`docs/audit/AUDIT-3WAY-2026-11-25-R3.md` §1 有复现）。本包的 `store-proxy.js` 与 `proxy-parse.js` 是自有实现，不涉及 Apache-2.0 署名义务；字段名对齐 safe 前端以便将来复用其界面 |
| 运行时引导 | `bootstrap-runtime.js` | **已移植、按本包口径接线**（v0.1.89）。它铺的是红队数据目录：知识库 DDL、`pocs/`、`toolkit/`、平台配置，以及 nuclei 模板下载（git/tar/zip 三种协议 + 多镜像回退）。上游在 apply 里 `download:true, background:true`，启动就可能在后台拉 100MB+ 模板并刷 KEV；本包启动**只做本地那半**，下载必须显式触发（op `runtimeEnsure` 带 `download:true`，或 `redteam_intel action=runtime`）。**注意区分**：`intel-sync.js` 同步的是 `cve.db` 整库，与 KEV/nuclei 不重叠，也已接线 |
| 主题 / 全屏 | `ui-theme.js`、`ui-theme.css`、`ui-fullscreen.js` | **部分自研**。站内全屏在本仓库 overlay 里独立实现（`fullscreen-hook.js`），不依赖 safe 的 288 行 hook；主题是纯视觉皮肤，与基座 CSS 体系不同 |
| 设置 | `mnemon-settings.js` | **已移植并接线**（v0.1.93）。基座 `identity.js` 的 prompt 改写会**无条件**把宿主 mnemon（记忆层）那一段摘掉；safe 给了 `keepMnemon` 开关。本包把开关接进 `normalizeRewriteOptions` 的两处 `dropMnemon`，并加了 op `mnemonSettings` 读写，不用手改 JSON。设置落 `$DSH_HOME/dsh-purge-plus/mnemon.json` |
| 观察时钟 | `orchestrator-clock.js` + `settings.js` | **已移植并接线**（v0.1.250）。safe 的 `handleOrchestratorOp` 提供 `orchestratorSettings` / `setOrchestratorSettings` 两个 op，面板上有「停滞阈值」输入框。本包此前只**读** `settings.json` 的 `stallMinutes`、没有任何写入入口（阈值只能手改文件，等于界面上不存在），R31 审计把它记为真实缺口；现已在 `dispatchAsync` 加同名两个 op（0 = 关闭，1–240 夹紧，默认 20 分钟），并在任务板工具栏加输入框与保存按钮 |
| 作战计划 | `redteam_plan`（safe **main** 新增，2.0.2 发布版没有） | **已移植并接线**（v0.1.271）。`plan`（每靶标库一份，`id CHECK (id = 1)`）+ `hypothesis` 两张表与 `getPlan` / `savePlan` / `addHypothesis` / `updateHypothesis` 四个方法，外加 `redteam_plan` 工具（`op=get/set/hypothesis/hypothesis_update`）。**为什么必须补**：本包 `pe-rules.mjs` 早已在教智能体「规划用 redteam_plan」，但工具和表都不存在 —— 提示词指向一个调不到的工具。与 safe 的一处刻意不同：`savePlan` 显式区分 `undefined`（保持原值）与 `null` / `""`（显式清空） |

技能来源差异统计是历史快照（候选 `0.1.402` / Community `1.8.9` / Safe `2.0.2`），其中 17 个 Safe 独有文件、16 个字节一致文件、23 个共享文件及正文差异计数仅适用于该次对照，不外推为当前技能正文来源结论。当前版本 `0.3.10` 基于 Community `1.9.18`，Safe 参考基线为 `3.0.0`；发行目录目前清点到 40 个红队技能文件。该文件数不代表 40 个技能与任一上游完全语义等价。

## 6. 本仓库自身

- 本仓库原创部分：**MIT**，Copyright (c) 2026 dsh-purge-plus contributors。
- `vendor/` 下的内容**不适用**本仓库许可，各自适用其原始许可（见上）。
- 本仓库不是 `dsh-purge-community` 的官方续作，也不是 `dsh-purge-safe` 的官方续作。
  上游若发布新版本，本仓库的合并结论可能与上游不同。

## 7. 关于「公开分发」的合规结论

三份上游许可（MIT / Apache-2.0 / MIT）**均明确允许**复制、修改、合并、发布、分发、再许可：

- MIT：「Permission is hereby granted, free of charge, ... to deal in the Software without restriction,
  including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
  and/or sell copies」
- Apache-2.0 §2：「each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge,
  royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display,
  publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form」

因此**公开本仓库是允许的**，前提是保留上述署名与许可全文（本文件即为此而存在）。

唯一需要注意的非许可条款：community 的 `NOTICE.md` 写着「This fork is free and not offered for paid resale」。
MIT 不允许附加限制，这句在 NOTICE 里属于**请求**而非许可条件，法律上不构成约束；
本仓库尊重该请求，不做付费转售。
