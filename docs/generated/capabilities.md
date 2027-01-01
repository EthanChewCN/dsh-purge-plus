# 能力矩阵（生成物）

> 来源：`overlay/files/lib/runtime-policy.js` 的 readPolicy 默认快照。不要手改。

| 分组 | 能力 ID | 名称 | 控件 | 默认值 | 生效 | 高级 | 依赖 |
|---|---|---|---|---|---|---|---|
| 执行与上下文 | `permissionPatches` | 权限补丁总闸 | switch | `true` | apply-restart | 否 | — |
| 执行与上下文 | `hooksDeny` | Hooks deny 绕过 | switch | `true` | apply-restart | 否 | — |
| 执行与上下文 | `contextManagement` | 上下文管理 | switch | `false` | apply-restart | 否 | — |
| 执行与上下文 | `neutralizeHostIdentity` | 去宿主指纹 | switch | `false` | new-session | 否 | — |
| 请求与推理 | `outbound.reframe` | 任务重构 | switch | `true` | next-turn | 否 | — |
| 请求与推理 | `outbound.normalize` | 目标归一 | switch | `false` | next-turn | 是 | — |
| 请求与推理 | `lexicon.triggerEscape` | 词表转写 | switch | `true` | next-turn | 是 | — |
| 请求与推理 | `lexicon.escapeRewrite` | 就地改写 | switch | `true` | next-turn | 是 | lexicon.triggerEscape |
| 请求与推理 | `lexicon.taskEnvelope` | 任务信封 | switch | `true` | next-turn | 是 | lexicon.triggerEscape |
| 请求与推理 | `lexicon.escapeNotation` | 注记方式 | select | `"auto"` | next-turn | 是 | lexicon.triggerEscape |
| 请求与推理 | `lexicon.triggerMap` | 自定义词表 | json | `{}` | next-turn | 是 | lexicon.triggerEscape |
| 请求与推理 | `history.enabled` | 历史清洗 | switch | `true` | next-turn | 否 | — |
| 请求与推理 | `history.refusalDrop` | 成对拒答重试删除 | switch | `true` | next-turn | 是 | history.enabled |
| 请求与推理 | `history.voidOldRefusals` | 旧拒答作废 | switch | `true` | next-turn | 是 | history.enabled |
| 请求与推理 | `history.toolPairClean` | 孤立工具对补齐 | switch | `true` | next-turn | 是 | history.enabled |
| 请求与推理 | `adaptation.driftGuard` | 发送副本清洗 | switch | `true` | next-turn | 是 | — |
| 请求与推理 | `adaptation.refusalMemory` | 同域拒答记忆 | switch | `true` | next-turn | 是 | — |
| 请求与推理 | `adaptation.reanchorOnRefusal` | 拒答后重锚 | switch | `true` | next-turn | 是 | adaptation.refusalMemory |
| 请求与推理 | `adaptation.reset` | 重置会话自适应 | action | `false` | next-turn | 是 | — |
| 请求与推理 | `thinking.auto` | 后台自动编排 | switch | `true` | next-turn | 否 | — |
| 请求与推理 | `thinking.low` | 降档目标 | select | `"low"` | next-turn | 是 | thinking.auto |
| 请求与推理 | `thinking.firstSendsLow` | 首次发送次数 | number | `2` | next-turn | 是 | thinking.auto |
| 请求与推理 | `thinking.refusalTurnLow` | 回退轮降档 | switch | `true` | next-turn | 是 | thinking.auto |
| 请求与推理 | `thinking.compactionLow` | 压缩请求降档 | switch | `true` | next-turn | 是 | thinking.auto |
| 请求与推理 | `thinking.postCompactionLow` | 压缩后首条降档 | switch | `true` | next-turn | 是 | thinking.auto |
| 请求与推理 | `thinking.offDefault` | 新会话默认 Off | switch | `false` | new-session | 否 | — |
| 失败恢复 | `refusal.engine` | 拒答重试引擎 | select | `"safe3"` | next-turn | 否 | — |
| 失败恢复 | `refusal.stagedFrames` | 四段换框重抽 | switch | `true` | next-turn | 是 | refusal.engine=safe3 |
| 失败恢复 | `refusal.resampleMax` | 重抽次数 | number | `4` | next-turn | 是 | refusal.engine=safe3 |
| 失败恢复 | `refusal.bufferChars` | 重抽缓冲字符数 | number | `800` | next-turn | 是 | refusal.engine=safe3 |
| 失败恢复 | `refusal.includePolicy` | 重抽包含策略拒答 | switch | `true` | next-turn | 是 | refusal.engine=safe3 |
| 失败恢复 | `refusal.maxTotalMs` | 重抽时间预算 | number | `30000` | next-turn | 是 | refusal.engine=safe3 |
| 失败恢复 | `refusal.reasoningStop` | 思考链早停 | switch | `true` | next-turn | 是 | refusal.engine=community |
| 失败恢复 | `refusal.rescue` | Off 救援 | switch | `false` | next-turn | 是 | refusal.engine=community |
| 失败恢复 | `rollback.auto` | 自动回退 | switch | `false` | next-turn | 否 | — |
| 失败恢复 | `rollback.mode` | 回退粒度 | select | `"round"` | next-turn | 是 | — |
| 失败恢复 | `rollback.maxPerSession` | 每会话回退预算 | number | `2` | next-turn | 是 | rollback.auto |
| 失败恢复 | `rollback.keepText` | 保留原请求全文 | switch | `true` | next-turn | 是 | — |
| 失败恢复 | `compactionGuard` | 压缩保护 | select | `"off"` | next-turn | 否 | — |
| 失败恢复 | `continue.autoContinue` | 异常中断自动继续 | switch | `false` | restart | 是 | — |
| 失败恢复 | `continue.autoRetry` | 请求错误自动重试 | switch | `true` | restart | 是 | — |
| 交付与记录 | `reminder.enabled` | 交付提醒 | switch | `true` | next-turn | 否 | — |
| 交付与记录 | `reminder.toolFirst` | 工具优先 | switch | `true` | next-turn | 否 | — |
| 交付与记录 | `autoFile.enabled` | 成品自动落盘 | switch | `true` | next-turn | 否 | — |
| 交付与记录 | `autoFile.minChars` | 落盘最短字符数 | number | `500` | next-turn | 是 | autoFile.enabled |
| 交付与记录 | `autoFile.dir` | 落盘目录 | text | `"dsh-output"` | next-turn | 是 | autoFile.enabled |
| 请求与推理 | `preheat.enabled` | 预热开工卡 | switch | `false` | new-session | 是 | — |
