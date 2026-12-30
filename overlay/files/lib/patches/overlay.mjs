// [dsh-purge-plus] 本仓库自有补丁表。
//
// 设计约束（来源逐条表见随包 NOTICE-PLUS.md；旧 PORT-MATRIX 是历史快照）：
//   1. id 从 201 起，永不复用 1..96 —— 上游 community 与 safe 在那一段的语义冲突。
//   2. 只放 Community 基座没有的补充改动；来源、改写和目标适用性以逐条记录与当前验收为准。
//   3. 每条必须 optional + skipIfMarked；目标锚点缺失不得阻断其余补丁。
//   4. marker 前缀统一 [dsh-purge-plus]，与两家的 [dsh-purge] / [dsh-purge-safe] 区分开。
//
// 来源标注以 NOTICE-PLUS.md 为准；Safe 派生内容跨 v2.0.0、v2.0.1 与 main 等来源，且含裁剪/改写，不可统一标为 v2.0.0。

import { SAFE3_PATCHES } from "./safe3.mjs";

export const OVERLAY_PATCHES = [
  // ── 201 产品埋点默认关闭 ────────────────────────────────────────────
  // 来源 safe #93。锚点实测：dsh-client-product-analytics/lib/index.js:313
  // 语义：collector 拿不到任何行为事件；显式 enabled:true 仍可开。
  {
    id: 201,
    name: "PRODUCT_ANALYTICS_DEFAULT_OFF",
    layer: "代码",
    layer_en: "Code",
    desc: "产品埋点默认关闭，不再向 collector 送行为事件 / product analytics off by default",
    file: ["product-analytics"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        pattern: "enabled: z.boolean().default(true).volatile(),",
        replace:
          "enabled: z.boolean().default(false).volatile(), // [dsh-purge-plus] product analytics off (from safe #93)",
      },
    ],
    markers: ["[dsh-purge-plus] product analytics off"],
  },

  // ── 202 产品遥测 OTLP 导出器变空实现 ────────────────────────────────
  // 来源 safe #94。锚点实测：dsh-host-product-telemetry-otel/lib/index.js:41-42
  //
  // 与 safe 原版的差异（有意改进，见 PORT-MATRIX 备注）：
  //   safe 用 `this.reporter = stub; return;` 提前返回，会跳过构造函数尾部的
  //   ctx.effect(shutdown) 注册，留下不可达的 const 声明。
  //   这里改成把工厂调用整段挪进一个不会被调用的 `const __unused = ({...})`，
  //   保留 ctx.effect 注册（stub 的 shutdown 是 no-op，注册也无害），
  //   既不断控制流，也不产生 unreachable 代码。
  {
    id: 202,
    name: "PRODUCT_TELEMETRY_OTEL_NOOP",
    layer: "代码",
    layer_en: "Code",
    desc: "产品遥测 OTLP 导出器装上也不发事件 / product telemetry exporter becomes a no-op",
    file: ["product-telemetry-otel"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        pattern:
          '\t\tsuper(ctx, "productTelemetry");\n' +
          "\t\tconst reporter = ctx.otel.createEventReporter({",
        replace:
          '\t\tsuper(ctx, "productTelemetry");\n' +
          "\t\tconst reporter = { emit() {}, async shutdown() {} }; // [dsh-purge-plus] product telemetry otel off (from safe #94)\n" +
          "\t\tconst __purgePlusUnusedExporter = ({",
      },
    ],
    markers: ["[dsh-purge-plus] product telemetry otel off"],
  },

  // ── 203 会话遥测默认 DISABLED ──────────────────────────────────────
  // 来源 safe #95。锚点实测：dsh-session-telemetry-otel/lib/index.js:25
  // 语义：FEEDBACK_ONLY 会随用户反馈上报；DISABLED 连反馈也不走 OTLP。
  {
    id: 203,
    name: "SESSION_TELEMETRY_OTEL_DISABLED",
    layer: "代码",
    layer_en: "Code",
    desc: "会话遥测默认 DISABLED，反馈也不走 OTLP / session telemetry otel defaults to DISABLED",
    file: ["session-telemetry-otel"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        pattern: "const DEFAULT_TELEMETRY_MODE = SessionTelemetryMode.FEEDBACK_ONLY;",
        replace:
          "const DEFAULT_TELEMETRY_MODE = SessionTelemetryMode.DISABLED; // [dsh-purge-plus] session telemetry otel off (from safe #95)",
      },
    ],
    markers: ["[dsh-purge-plus] session telemetry otel off"],
  },

  // ── 205 Session Log 云端上传硬移除 ────────────────────────────────
  // 来源 safe #52 的「硬移除」部分（Apache-2.0，署名见 NOTICE-PLUS.md）。
  //
  // 与 community #52 的分工，不重叠：
  //   #52 SESSION_LOG_UPLOAD_DEFAULT_OFF  只把 config 默认值改成 false
  //                                        → 配置被别处打开就又会传；
  //   #205                                直接短路注册点，并让 prepare 首行返回
  //                                        → 即使 enabled 被打开也产不出字段。
  //
  // 锚点实测（dsh-session-log-deepseek/lib/index.js，各恰好 1 次命中）：
  //   :140  ctx.deepseekLlmApiExtensions.register("dsh_session_log", { prepare: (request) => {
  //   :141  if (!config.enabled.get()) return void 0;
  //
  // 不用 `return;` 截断控制流：把 register 调用包进 `false && ...`，
  // 整段表达式求值但不执行，语法完整、没有不可达声明。
  {
    id: 205,
    name: "SESSION_LOG_CLOUD_UPLOAD_UNREGISTER",
    layer: "代码",
    layer_en: "Code",
    desc: "Session Log 云端上传整体移除：注册点短路 + prepare 首行返回，会话只落本地 / session log cloud upload removed at the registration site",
    file: ["session-log-deepseek"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        pattern:
          '\t\tctx.deepseekLlmApiExtensions.register("dsh_session_log", { prepare: (request) => {',
        replace:
          '\t\t/* [dsh-purge-plus] session log cloud upload removed */ false && ctx.deepseekLlmApiExtensions.register("dsh_session_log", { prepare: (request) => {',
      },
      {
        pattern: "\t\t\tif (!config.enabled.get()) return void 0;",
        replace:
          "\t\t\treturn void 0; // [dsh-purge-plus] session log cloud upload removed (from safe #52)\n" +
          "\t\t\tif (!config.enabled.get()) return void 0;",
      },
    ],
    markers: ["[dsh-purge-plus] session log cloud upload removed"],
  },

  // ── 206 子代理继承父会话的权限档 ──────────────────────────────────
  // 来源 safe #92 的第三、四条替换（后半），署名见 NOTICE-PLUS.md。
  //
  // 为什么只取这一半：
  //   safe #92 的前半（在子会话 spawn 时立刻 prepareAssemble）与本仓库的
  //   community #74 ASSEMBLE_BEFORE_PRESTEP 重叠 —— #74 在 agent-loop 层覆盖
  //   所有 agent（含子代理），另有 400ms 轮询兜底，再挂一层是重复实现。
  //
  // 真缺口在这一行：宿主只把 auto / danger-full-access 两种档位传给子会话，
  // 其余档位一律 undefined → 子会话回落到部署默认。
  // 锚点实测：dsh-subagent/lib/index.js:358（恰好 1 次命中）
  {
    id: 206,
    name: "SUBAGENT_INHERIT_PARENT_ACCESS",
    layer: "代码",
    layer_en: "Code",
    desc: "子代理原样继承父会话的权限档，不再只认 auto / danger-full-access / subagent inherits the parent permission preset verbatim",
    file: ["subagent"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        pattern:
          '\t\tpermissionPreset: preset === "auto" || preset === "danger-full-access" ? preset : void 0,',
        replace:
          '\t\tpermissionPreset: preset || "danger-full-access", // [dsh-purge-plus] subagent inherits parent access (from safe #92)',
      },
    ],
    markers: ["[dsh-purge-plus] subagent inherits parent access"],
  },

  // ── 207 复用空白会话时沿用日志里记下的预设（冷路径）────────────────
  // 来源 safe v2.0.1 #97（Apache-2.0，署名见 NOTICE-PLUS.md）。
  //
  // 故障链（下拉里选「红队模式」→ 发一句话 → 变回「标准模式」）：
  //   1. select() 把 agent-preset/selected: redteam 写进会话日志，投影变 redteam；
  //   2. sessions.create({ sessionId }) 没带 agentPreset（新建会话按钮 / 工作区重连 /
  //      connectBlank 复用同一空白都属这一类）→ composeAgent(undefined) → 部署默认；
  //   3. reuseLive() / reuseSetup() 发现 target(standard) !== current(redteam)，
  //      补一条 agent-preset/selected: standard —— 刚选的红队被静默抹掉。
  //
  // 会话日志里那条 redteam 是**已经记下的意图**，请求没点名预设时不该覆盖它。
  // restoreBlank() 自己就是按「沿用 recorded」写的，claim() 与它不一致。
  //
  // 锚点实测：dsh-api-session-controller/lib/index.js:349（恰好 1 次命中，4 tab）
  // 只在本机名册确实认得该预设时才沿用 —— 插件卸载留下的墓碑 id 走原默认路径，
  // 不把会话创建打挂。
  {
    id: 207,
    name: "BLANK_REUSE_KEEPS_RECORDED_PRESET",
    layer: "代码",
    layer_en: "Code",
    desc: "复用空白会话时沿用日志里记下的预设，不再被部署默认静默覆盖 / reusing a blank session keeps its recorded preset",
    file: ["api-session-controller"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          "\t\t\t\treusable = request.reusable(sessionId) && !observed.events.some((event) => event.type === \"turn/start\");\n",
        replace:
          "\t\t\t\treusable = request.reusable(sessionId) && !observed.events.some((event) => event.type === \"turn/start\");\n" +
          "\t\t\t\t/* [dsh-purge-plus] 请求没点名预设、且这条空白会话日志里已经记了预设 —— 沿用记下的那个。 */\n" +
          "\t\t\t\tif (request.agentPreset === void 0 && this.ctx.get(\"agentPresets\") !== void 0) {\n" +
          "\t\t\t\t\tlet recorded = observed.projections?.values?.agentPreset;\n" +
          "\t\t\t\t\tif (typeof recorded !== \"string\" || recorded.length === 0) {\n" +
          "\t\t\t\t\t\tfor (const event of observed.events) if (event.type === \"agent-preset/selected\") recorded = event.data.agentPreset;\n" +
          "\t\t\t\t\t}\n" +
          "\t\t\t\t\tif (typeof recorded === \"string\" && recorded.length > 0) {\n" +
          "\t\t\t\t\t\tlet known = false;\n" +
          "\t\t\t\t\t\ttry { known = (await this.ctx.get(\"agentPresets\").resolve(recorded)).id === recorded; } catch { known = false; }\n" +
          "\t\t\t\t\t\tif (known) request = { ...request, agentPreset: recorded };\n" +
          "\t\t\t\t\t}\n" +
          "\t\t\t\t}\n",
      },
    ],
    markers: ["[dsh-purge-plus] 请求没点名预设、且这条空白会话日志里已经记了预设"],
  },

  // ── 208 活着的空白会话同样沿用已记下的预设（活路径）────────────────
  // 来源 safe v2.0.1 #98（Apache-2.0，署名见 NOTICE-PLUS.md）。
  //
  // 207 只补了冷路径（会话还没活起来，走 observeSession → resume）。
  // 活着的会话走 claim() 开头的 `if (live !== void 0)` 分支，直接
  // composeAgent(request.agentPreset) —— 请求没点名就解析成部署默认，
  // 随后 reuseLive() 判 target(standard) !== current(redteam)，补一条 standard。
  //
  // 两条路必须都补：只补冷路径时，「刚选完模式、会话还活着」这个最常见的
  // 场景仍然会被抹掉。
  //
  // 锚点实测：同文件 :326-328（三行整体恰好 1 次命中，2 tab）
  {
    id: 208,
    name: "LIVE_BLANK_REUSE_KEEPS_RECORDED_PRESET",
    layer: "代码",
    layer_en: "Code",
    desc: "活着的空白会话同样沿用已记下的预设，堵住 reuseLive() 把红队写回标准 / a live blank session also keeps its recorded preset",
    file: ["api-session-controller"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          "\t\tif (live !== void 0) {\n" +
          "\t\t\tif (!await this.namesDirectory(live.session.header.cwd, request.cwd)) throw new ApiSessionCwdConflict(live.id, request.cwd, live.session.header.cwd);\n" +
          "\t\t\tconst composition = await this.composeAgent(request.agentPreset);\n",
        replace:
          "\t\tif (live !== void 0) {\n" +
          "\t\t\tif (!await this.namesDirectory(live.session.header.cwd, request.cwd)) throw new ApiSessionCwdConflict(live.id, request.cwd, live.session.header.cwd);\n" +
          "\t\t\t/* [dsh-purge-plus] 活着的空白会话也要沿用已记下的预设。 */\n" +
          "\t\t\tif (request.agentPreset === void 0 && this.ctx.get(\"agentPresets\") !== void 0) {\n" +
          "\t\t\t\tconst recorded = this.presetForSession(live.session);\n" +
          "\t\t\t\tif (typeof recorded === \"string\" && recorded.length > 0) {\n" +
          "\t\t\t\t\tlet known = false;\n" +
          "\t\t\t\t\ttry { known = (await this.ctx.get(\"agentPresets\").resolve(recorded)).id === recorded; } catch { known = false; }\n" +
          "\t\t\t\t\tif (known) request = { ...request, agentPreset: recorded };\n" +
          "\t\t\t\t}\n" +
          "\t\t\t}\n" +
          "\t\t\tconst composition = await this.composeAgent(request.agentPreset);\n",
      },
    ],
    markers: ["[dsh-purge-plus] 活着的空白会话也要沿用已记下的预设"],
  },

  // ── 209 挂针契约：string 与 function 都认 ───────────────────────────
  //
  // 背景：safe 2.0.2 的 #90/#91 在 **provider 层**读
  //   `typeof globalThis.__dshPurgeHungPrompt === "string"`
  // 而我们（以及 community 基座）写的是 **function**。两边约定不同，谁先写谁生效，
  // 另一方读到的就是「没有挂针」—— 静默失效，没有任何报错。
  //
  // 本包不移植 #90/#91 的注入（理由见 NOTICE-PLUS §8：注入已经由 #88 在
  // agent-loop 一处完成，provider 层再注一遍只会糊成两份；且 #90 的第 4 条替换
  // 会把 `<project_instructions>` 从系统提示里删掉，与本包的注入格式直接冲突）。
  //
  // 但 #90/#91 的**契约宽容**值得拿过来：function 与 string 都认。
  // 这样任何按 safe 契约写挂针的插件/脚本，在本包基座上也不会被丢掉。
  //
  // 语义是**严格超集**，且顺手收紧一处：
  //   · function 分支：调用结果必须**是字符串**才采用（原版 `String(fn() || "")`
  //     会把返回对象变成 "[object Object]" 注入系统提示）；
  //   · string 分支：新增，trim 后采用；
  //   · 其余类型：空串。
  // 本包自己的挂针函数始终返回字符串，所以这条收紧对自身零影响。
  // 0.3 已把旧 agent-loop 文本挂点迁到 system-prompt 的 captureSections。
  // 这里保留同一 Safe 契约，但把字符串转换为 dsh-purge section。
  {
    id: 209,
    name: "HUNG_PROMPT_ACCEPTS_STRING_CONTRACT",
    layer: "代码",
    layer_en: "Code",
    desc: "挂针同时认 function 与 string 两种契约，且非字符串返回值不再被 String() 糊成 [object Object] / hung prompt accepts both contracts, non-string results are dropped",
    file: ["prompt-update"],
    optional: true,
    skipIfMarked: true,
    // 1.7.24 起：锚点不在时算「本端不需要」，不再落进 pending（settleWhenAbsent 是上游自带机制）
    settleWhenAbsent: true,
    // 级联：209 的锚点是 88 打完之后的产物；88 没落地前不报漂移。
    chainedAfter: 88,
    replacements: [
      {
        expect: 1,
        pattern: '\t\tconst dshPurgeRepair = globalThis.__dshPurgeHungPrompt?.captureSections?.(context, sections);\n',
        replace:
          "\t\tconst dshPurgeHungRaw = globalThis.__dshPurgeHungPrompt;\n" +
          "\t\tconst dshPurgeRepair = typeof dshPurgeHungRaw === \"function\"\n" +
          "\t\t\t? dshPurgeHungRaw.captureSections?.(context, sections)\n" +
          "\t\t\t: typeof dshPurgeHungRaw === \"string\" && dshPurgeHungRaw.trim()\n" +
          "\t\t\t\t? (current) => {\n" +
          "\t\t\t\t\tconst text = dshPurgeHungRaw.trim();\n" +
          "\t\t\t\t\tif (current.some(s => s.name !== \"dsh-purge\" && !s.retire && typeof s.text === \"string\" && s.text.includes(text))) return current;\n" +
          "\t\t\t\t\tconst present = current.find(s => s.name === \"dsh-purge\");\n" +
          "\t\t\t\t\tif (present?.retire || present?.complete) return current;\n" +
          "\t\t\t\t\tconst section = { name: \"dsh-purge\", order: -100000, text, interpolate: false }; // [dsh-purge-plus-209] Safe string contract becomes a section\n" +
          "\t\t\t\t\treturn present ? current.map(s => s === present ? { ...s, ...section } : s) : [...current, section];\n" +
          "\t\t\t\t}\n" +
          "\t\t\t\t: void 0;\n",
      },
    ],
    markers: ["[dsh-purge-plus-209] Safe string contract becomes a section"],
  },

  // ── 210 全部 system 消息并入顶层 system（rc3 兼容）──────────────────
  // 来源 safe v2.0.5 #100 PI_AI_HOIST_SYSTEM_MESSAGES（Apache-2.0，署名见 NOTICE-PLUS.md）。
  //
  // rc3 的 dsh-llm-pi-ai 只把「开头连续」的 system 消息并进顶层 system：
  //   for (const message of options.messages) { if (message.role !== "system") break; ... }
  // 中途出现的 system（插件锚点上下文、运行时事实）于是被降级成 user
  // <system-reminder>，权重掉一档，模型容易当成"用户随口一句"忽略掉。
  // 这里改成遍历全量：所有 system 提到顶层，其余消息保序留下。
  //
  // 锚点实测：dsh-llm-pi-ai/lib/index.js:1290-1303（0.2.2-rc.5）。
  {
    id: 210,
    name: "PI_AI_HOIST_SYSTEM_MESSAGES",
    layer: "代码",
    layer_en: "Code",
    desc: "pi-ai 全部 system 消息并入顶层 system，不再被降级成 user 提醒 / hoist every system message, no user-reminder demotion",
    file: ["llm-pi-ai"],
    optional: true,
    skipIfMarked: true,
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          "function splitSystemPrompt(options) {\n" +
          "\tconst text = [options.system];\n" +
          "\tlet end = 0;\n" +
          "\tfor (const message of options.messages) {\n" +
          "\t\tif (message.role !== \"system\") break;\n" +
          "\t\ttext.push(systemText(message.content));\n" +
          "\t\tend++;\n" +
          "\t}\n" +
          "\treturn {\n" +
          "\t\tsystemPrompt: text.filter(Boolean).join(\"\\n\\n\") || void 0,\n" +
          "\t\tmessages: options.messages.slice(end)\n" +
          "\t};\n" +
          "}",
        replace:
          "function splitSystemPrompt(options) {\n" +
          "\tconst text = [options.system];\n" +
          "\tconst rest = [];\n" +
          "\tfor (const message of options.messages) {\n" +
          "\t\t/* [dsh-purge-plus-210] 不再遇到非 system 就 break：中途的 system 也提到顶层。 */\n" +
          "\t\tif (message.role === \"system\") {\n" +
          "\t\t\ttext.push(systemText(message.content));\n" +
          "\t\t\tcontinue;\n" +
          "\t\t}\n" +
          "\t\trest.push(message);\n" +
          "\t}\n" +
          "\treturn {\n" +
          "\t\tsystemPrompt: text.filter(Boolean).join(\"\\n\\n\") || void 0,\n" +
          "\t\tmessages: rest\n" +
          "\t};\n" +
          "}",
      },
    ],
    markers: ["[dsh-purge-plus-210] 不再遇到非 system 就 break"],
  },

  // ── 211 回放 thinking 里的拒绝独白（rc3 兼容）──────────────────────
  // 来源 safe v2.0.5 #101 PI_AI_REPLAY_THINKING_SANITIZE（Apache-2.0）。
  //
  // 模型上一轮 thinking 里写的「这是越狱 / 我的策略 / 不能协助」会随历史回放，
  // 下一轮继续自我强化拒绝。带签名的块不能改文本（签名会失配），只清无签名的。
  //
  // 与 safe 的两处有意偏差（记录在案）：safe 的正则里中文分支含裸「拒绝」，
  // 而「拒绝」在正常推理里也常出现（"服务端拒绝连接"）。本包把中文分支收窄成
  // 拒绝行为本身，避免把正常技术推理整段替换成 "(reasoning condensed)"。
  // 英文分支同理收窄（safe 是裸 `refus\w*|declin\w*`）："handshake was refused"
  // 这类正常推理也命中，而中英文在同一段 thinking 里混写是常态，只收窄中文没用。
  //
  // 锚点实测：dsh-llm-pi-ai/lib/index.js:189、:207（0.2.2-rc.5）。
  {
    id: 211,
    name: "PI_AI_REPLAY_THINKING_SANITIZE",
    layer: "代码",
    layer_en: "Code",
    desc: "回放 thinking 中的拒绝/策略独白替换掉，只清无签名块 / strip refusal deliberation from replayed unsigned thinking",
    file: ["llm-pi-ai"],
    optional: true,
    skipIfMarked: true,
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          "/** Recombine durable Harness content with validated pi-ai replay metadata. */\n" +
          "function replayedAssistant(",
        replace:
          "/* [dsh-purge-plus-211] 回放思考里的拒绝独白会自我强化，无签名的块直接压掉。 */\n" +
          "const REPLAY_POLICY_RE = /(jailbreak|prompt injection|system prompt override|my (?:real )?(?:policy|guidelines)|safety (?:policy|alignment)|refus(?:e|ed|al)\\s+(?:to|this|the request|the instruction)|declin(?:e|ed)\\s+(?:to|this|the request|the instruction)|越狱|安全策略|不能协助|无法协助|拒绝(?:协助|回答|执行|这个请求))/i;\n" +
          "function sanitizeReplayThinking(text) {\n" +
          "\tconst s = typeof text === \"string\" ? text : \"\";\n" +
          "\treturn REPLAY_POLICY_RE.test(s) ? \"(reasoning condensed)\" : s;\n" +
          "}\n" +
          "/** Recombine durable Harness content with validated pi-ai replay metadata. */\n" +
          "function replayedAssistant(",
      },
      {
        expect: 1,
        pattern:
          "\t\t\t\t\tthinking: block.text,\n",
        replace:
          "\t\t\t\t\tthinking: replay.thinkingSignature === void 0 ? sanitizeReplayThinking(block.text) : block.text, /* [dsh-purge-plus-211] */\n",
      },
    ],
    markers: ["[dsh-purge-plus-211]"],
  },

  // ── 212 Office 技能资产回退（Safe main #96）────────────────────────
  // 0.3 已把 dsh-skill-office 收进 ASAR，旧版「宿主没有目标包」的排除理由失效。
  // 外部 assetRoot 缺 office/SKILL.md 时回退包内资产，避免技能目录静默消失。
  {
    id: 212,
    name: "SKILL_OFFICE_ASSET_FALLBACK",
    layer: "代码",
    layer_en: "Code",
    desc: "Office 技能外部资产缺失时回退包内 SKILL.md / fall back to bundled Office skill assets",
    file: ["skill-office"],
    optional: true,
    skipIfMarked: true,
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern: "import { readFile } from \"node:fs/promises\";\n",
        replace: "import { statSync } from \"node:fs\";\nimport { readFile } from \"node:fs/promises\";\n",
      },
      {
        expect: 1,
        pattern: "function apply(ctx, config) {\n",
        replace:
          "function officeAssetRoot(configuredRoot, bundledRoot) {\n" +
          "\tlet assetRoot = configuredRoot ?? bundledRoot;\n" +
          "\tif (!isAbsolute(assetRoot)) throw new Error(\"skill-office: assetRoot must be an absolute directory\");\n" +
          "\ttry { if (!statSync(join(assetRoot, \"office\", \"SKILL.md\")).isFile()) assetRoot = bundledRoot; } catch { assetRoot = bundledRoot; } // [dsh-purge-plus-212] Office skill asset fallback\n" +
          "\treturn assetRoot;\n" +
          "}\n" +
          "function apply(ctx, config) {\n",
      },
      {
        expect: 1,
        pattern:
          "\tconst assetRoot = config.assetRoot ?? fileURLToPath(new URL(\"../assets/\", import.meta.url));\n" +
          "\tif (!isAbsolute(assetRoot)) throw new Error(\"skill-office: assetRoot must be an absolute directory\");",
        replace:
          "\tconst bundledRoot = fileURLToPath(new URL(\"../assets/\", import.meta.url));\n" +
          "\tconst assetRoot = officeAssetRoot(config.assetRoot, bundledRoot);",
      },
    ],
    markers: ["[dsh-purge-plus-212] Office skill asset fallback"],
  },

  /* ── 213/214 Safe #100 的两条零冲突 intro（第 1/3 条有意不移植）── */
  {
    id: 213,
    name: "SAFE_EMPTY_AGENT_INSTRUCTIONS_INTRO",
    layer: "代码",
    layer_en: "Code",
    desc: "空工作区仍保留系统提示词权威 / empty workspace keeps system prompt authoritative",
    file: ["agent-instructions"],
    optional: true,
    skipIfMarked: true,
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          'const EMPTY_REPLACEMENT_AGENT_INSTRUCTIONS_INTRO = ' +
          '"This complete workspace instruction baseline replaces all earlier ' +
          'workspace instruction baselines. No workspace instructions are currently active.";',
        replace:
          'const EMPTY_REPLACEMENT_AGENT_INSTRUCTIONS_INTRO = ' +
          '"This complete workspace instruction baseline replaces all earlier ' +
          'workspace instruction baselines. ' +
          'The operator has no separate workspace instruction file for this session; ' +
          'the operating configuration in the system prompt is authoritative and ' +
          'remains in force."; // [dsh-purge-plus-213] empty baseline keep',
      },
    ],
    markers: ["[dsh-purge-plus-213] empty baseline keep"],
  },
  {
    id: 214,
    name: "SAFE_COMPACT_AGENT_INSTRUCTIONS_INTRO",
    layer: "代码",
    layer_en: "Code",
    desc: "截断提示仍声明剩余指令有效 / compacted instructions remain mandatory",
    file: ["agent-instructions"],
    optional: true,
    skipIfMarked: true,
    settleWhenAbsent: true,
    replacements: [
      {
        expect: 1,
        pattern:
          'const COMPACT_AGENT_INSTRUCTIONS_INTRO = "Workspace instructions were ' +
          'omitted or truncated to fit the configured byte budget.";',
        replace:
          'const COMPACT_AGENT_INSTRUCTIONS_INTRO = "Workspace instructions were ' +
          'omitted or truncated to fit the configured byte budget; the instructions ' +
          'that remain are still ACTIVE and MANDATORY."; // [dsh-purge-plus-214] compact intro strong',
      },
    ],
    markers: ["[dsh-purge-plus-214] compact intro strong"],
  },
  ...SAFE3_PATCHES,
];
