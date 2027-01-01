# 0.3.2 真实宿主验收记录

- 日期：2027-01-01
- 当前候选包：`dist/dsh-purge-plus-0.3.2.tgz`（**2,125,075 B**；revision 485；SHA-256 `b389f1ac4b58a9c2bcfc11a161b3321234b5421e72c52e78d7e235239f9aa028`）
- 本机 DSH：`0.4.0-rc.2`
- 隔离环境：`DSH_HOME=/tmp/dsh-purge-032-smoke`，profile `smoke` 从 shipped `web` 模板创建，`dsh plugin --profile smoke add file:.../dist/dsh-purge-plus-0.3.2.tgz`
- 启动：`dsh --profile smoke --no-open --port 0` → `http://127.0.0.1:61194/`
- 结论：**Web 真实宿主通过；Desktop rev480 实机复验发现压缩诊断误报并修复为 rev481；rev481 重启后实测版本/47 项/97 补丁/压缩诊断均通过；多轮独立复审共发现 2 Must / 8 Should，已修复并重建 rev485（107/107，`verify --full` EXIT=0）并通过原班复审；rev485 已安装到 Desktop profile，用户完全退出重开后最终实机复验通过；已发布 v0.3.2。**

## 页面证据

- 页面显示 `已安装并加载 0.3.2`，DSH `0.4.0-rc.2`，磁盘写入 `95/95 · 12 条本机不适用`，`本次启动已核对，磁盘写入完整`。
- 运行策略四张卡与顶部 5 个状态胶囊均出现；`.dshpp-policy-root` 1 个、`.dshpp-policy-pill` 5 个；旧 `.dshpp-tolerance` 卡 0 个；页面文本不含「Safe 3.0 增强」，含「运行策略」。
- 状态胶囊圆点为深蓝色（`#2563eb`），宽屏下策略项为多列网格；截图证据随会话记录。
- 点击「Community 版单次重试」后摘要切换为 Community，依赖原因出现「拒答重试引擎需选择：Safe 版同轮重抽」；点击「Safe 版同轮重抽」后恢复默认摘要「拒答重试：Safe 版同轮重抽（4 次）」。

## 接口证据（页面内 fetch）

| 请求 | 状态 | 结果 |
|---|---:|---|
| `GET /dsh-purge-plus/policy` | 200 | `ok:true`，`refusal.engine=safe3`，`compactionGuard=off` |
| `GET /dsh-purge-plus/safe3` | 200 | `ok:true`，含 `prompt_history` 与 `rollback` 只读快照 |
| `POST /dsh-purge-plus/safe3` | 410 | `旧设置写入口已退役，请使用 /dsh-purge-plus/policy` |
| `POST /dsh-purge-plus/safe3/lexicon-test` | 200 | `decision:"full"`（保留词表自测能力） |
| `GET /dsh-purge-plus/safe3/prompt-history` | 200 | `items:[]`（保留提示词历史能力） |

> 页面控制台记录一条 `410 Gone` 资源错误，来自上面刻意验证旧写入口退役的 POST 请求；不是 UI 运行错误。

## 收尾

- 临时 Web 宿主已停止，端口 `61194` 已关闭。
- `/tmp/dsh-purge-032-smoke` 已删除。
- 本节记录的是 Desktop 安装前状态；后续安装结果见下方“Desktop 安装”一节。

## 最终包复验（构建 11）

- revision 480 最终包 `dist/dsh-purge-plus-0.3.2.tgz` 2,124,745 B 安装到新的隔离 profile，`dsh-purge-plus` 版本实测 `0.3.2`。
- 端口 `62890` 的最终宿主：`GET /dsh-purge-plus/policy` 200、`GET /dsh-purge-plus/safe3` 200、`GET /dsh-purge-plus/safe3/prompt-history` 200、`POST /dsh-purge-plus/safe3/lexicon-test` 200（`decision:"full"`）、`POST /dsh-purge-plus/safe3` 410（旧设置写入口退役）。
- 最终包相对完整 UI 交互时的候选仅差 `safe3/rewind.js` 文件尾空行；完整 UI 点击证据仍见上文端口 `61194`。
- 最终临时宿主已停止，`/tmp/dsh-purge-032-smoke` 与 `/tmp/dsh-032-final.cookies` 已清理。

## 审计整改后最终复验（端口 57144 / 58406）

- 完整 UI 点击证据来自审计整改候选 `2,124,635 B`（端口 57144）：页面显示 `已安装并加载 0.3.2`、DSH `0.4.0-rc.2`、`95/95 · 12 条本机不适用`；运行策略四组、5 个摘要胶囊、47 项能力均出现；旧设置 UI 不再渲染。
- 该候选中页面内实测 `GET /dsh-purge-plus/policy` 200（`ok:true`，47 项）、`GET /dsh-purge-plus/safe3` 200、`POST /dsh-purge-plus/safe3` **410**、`POST /dsh-purge-plus/safe3/lexicon-test` 200（`decision:"full"`）、`GET /dsh-purge-plus/safe3/prompt-history` 200（`items:[]`）。
- 页面 UI 点击「去宿主指纹」开关：POST 后页面提示「已保存（立即生效）」、`GET /policy` 值变为 `true`；再次点击恢复为 `false`，无残留；打开「压缩诊断」只读折叠区显示 `模式：off · 本地兜底：不可用`、`暂无压缩失败记录`、刷新按钮。
- revision 480 最终包 `dist/dsh-purge-plus-0.3.2.tgz`（**2,124,745 B**，SHA-256 `82e80e73…e2dcd`）再次安装到全新隔离 `DSH_HOME=/tmp/dsh-purge-032-final2`（端口 58406），版本实测 `0.3.2`；`GET /dsh-purge-plus/policy` 200 且 47 项、`includePolicy` 描述为修正后的能力/信息不足类文案；`GET /safe3` 200、`GET /safe3/prompt-history` 200、`POST /safe3` 410、`POST /safe3/lexicon-test` 200（`decision:"full"`）。
- 最终包与完整 UI 点击候选仅差 `includePolicy` 描述文案、JSON 空输入处理与 `build-cve-db` 脚本；页面控制台唯一错误来自刻意请求旧 `POST /safe3` 的 `410 Gone`。
- 两个临时 Web 宿主均已停止，隔离 profile 已删除；当时 Desktop 0.3.2 尚未安装。

## Desktop 首次安装（revision 480）

- 执行：`dsh plugin --profile desktop add file:/Users/wheming/Documents/dsh-purge-plus/dist/dsh-purge-plus-0.3.2.tgz`，`INSTALL_EXIT=0`。
- `~/.dsh/profiles/desktop/package.json` 的 `dependencies.dsh-purge-plus` 已指向 `file:.../dist/dsh-purge-plus-0.3.2.tgz`；`node_modules/dsh-purge-plus/package.json` 版本实测 `0.3.2`；`dsh.profile.bundles` 仍含 `dsh-purge-plus`（共 21 个 bundle）。
- 已安装目录与 `dist/build/package` 对比：**284/284 文件，0 missing / 0 extra / 0 diff**；`cordis.patch.yml` 与安装前备份逐字节一致。
- 安装前 `package.json`、`pnpm-lock.yaml`、`cordis.patch.yml` 已备份到 `/tmp/dsh-desktop-0.3.2-backup/`。
- `dsh --profile desktop --dump-config` 返回 `profile "desktop" is managed exclusively by the Electron application`，因此未用 CLI 做 compose 验证；Desktop 进程仍在运行，需用户完全退出（⌘Q）并重新打开后才会加载 0.3.2。

## Desktop 首次实机复验（revision 480）

- 用户完全退出并重开后，Desktop 主进程 PID 3149 / Host PID 3164 加载 `dsh-purge-plus@0.3.2`（revision 480），状态页实际显示：DSH `0.4.0-rc.2`、兼容级别「已回归验证」、磁盘写入计数 `97/97 · 12 条本机不适用`、已安装并加载 `0.3.2`、宿主补丁已加载、「本次启动已核对，磁盘写入完整」；已应用 97 / 待应用 0 / 异常 0 / 未启用 0。
- 展开「执行与上下文」高级 19 项、「失败恢复」高级 12 项、「交付与记录」高级 2 项后，运行策略容器内 `AXStrongStyleGroup` 策略项实测 **47 项**；四组标题、5 个摘要胶囊均出现，圆点为深蓝色。
- 旧设置 UI 检查：页面文本不含「Safe 3.0 增强」「安全增强」「容忍模式」「旧设置」；仅保留新「运行策略」与只读「压缩诊断」。
- 开关写回：点击「去宿主指纹」`关 → 开`，页面提示「已保存（立即生效）」，`/Users/wheming/.dsh/dsh-purge/tuning.json` 回读 `neutralizeHostIdentity=true`；再次点击 `开 → 关`，提示相同，回读 `false`，其余基线 `boost=true / refusalRetry=false / contextManagement=true / compactionGuard=fallback` 未变。
- 页签只读核对：`预设`（生效范围/7 个预设/梁神模式未启用）、`提示词`（正文与注入分层控件）、`规则`（规则集/工作区策略/当前目录）、`技能`（技能列表与导入入口）、`演练台`（靶标/功能区域/代理池）、`更多`（服务器名单）均正常渲染，无渲染错误；未触发应用、停用、卸载、恢复默认、启用梁神模式等破坏性按钮。
- 压缩诊断首次展开：`模式：fallback · 本地兜底：不可用`、`暂无压缩失败记录`，点击「刷新」无错误；折叠区内仅有文本与「刷新」按钮，无编辑控件。

### 发现并修复：预设引擎存在时压缩诊断误报不可用

- 通过本机 Host Inspector（`http://127.0.0.1:9230` 的 `dsh://host` 目标）只读核对：根上下文 `ctx.get("compaction") === undefined`；`ctx.get("agentPresets").serviceFor(currentAgent,"compaction")` 返回 `BasicCompactionEngine`，`nativeSummarizer` 判定为真（`hasOwnSummarize=false`、`extensible=true`、原型 `BasicCompactionEngine`），即 `fallbackPerPreset=true`。当前会话尚无 `compaction/start`，因此预设引擎尚未挂上本地 `summarize` 覆写，属正常按需接入状态。
- 根因：`overlay/snippets/runtime-policy-panel.js` 的压缩诊断行只读 `guard.fallbackAvailable`，未计入上游 `status()` 已返回的 `guard.fallbackPerPreset`；在 DSH 0.4.0-rc.2 将压缩服务挂在预设内的场景下误报「不可用」，与摘要「压缩保护：自动兜底」矛盾。
- 修复：诊断行改为 `(guard.fallbackAvailable || guard.fallbackPerPreset) ? "可用" : "不可用"`；`test/contract/runtime-policy-ui.test.mjs` 新增正反断言（`fallbackPerPreset:true` → 可用，`false` → 不可用）。
- 重建：revision 480 → 481；`node test/verify.mjs --full` **EXIT=0**，`node:test` **97/97**（contract 25 + integration 72），`test-safe3-parity` 121/121，`test-community-1912` 117/117。

## Desktop 重装（revision 481）

- 最终包：`dist/dsh-purge-plus-0.3.2.tgz` **2,124,750 B**，SHA-256 `03428a73c5d1d332ed5dc0b93f46f18abe3178cf48e61ff6f6bab26d4f40583b`，内容摘要 `eadb2ca4fbd1a9075d39597d81d0d105eb086cea7b7351fa8a06878fe909179e`；`dist/SHA256SUMS.txt` 已同步；旧 rev480 包备份于 `/tmp/dsh-032-rev480-backup/`。
- 同版本 `dsh plugin --profile desktop add file:.../0.3.2.tgz` 首次被 pnpm 复用已解包的 rev480 旧副本（`overlayRevision=480`，`client.js` 无修复行）；已按备份后 `remove` + `add` 强制重新解包。
- 重装后实测：Desktop profile 依赖仍为 `file:.../dist/dsh-purge-plus-0.3.2.tgz`，`node_modules/dsh-purge-plus/package.json` 版本 `0.3.2`、`plus.overlayRevision=481`，`client.js` 含 `guard.fallbackAvailable || guard.fallbackPerPreset`；与 `dist/build/package` 对比 **284/284 文件，0 missing / 0 extra / 0 diff**；`dsh.profile.bundles` 仍含 `dsh-purge-plus`（21 个）。
- 同版本 `dsh plugin add` 首次被 pnpm 复用旧解包副本；`remove` + `add` 后磁盘安装态已为 rev481。

## Desktop rev481 重启复验（通过）

- 用户完全退出并重开后，Desktop 于 2027-01-01 11:05:31 启动；`applied.json` 记录 `version=0.3.2`、`phase=boot-verified`、Host PID 11460。
- 实机状态页：DSH `0.4.0-rc.2`、兼容级别「已回归验证」、磁盘写入 `97/97 · 12 条本机不适用`、已安装并加载 `0.3.2`、宿主补丁已加载、「本次启动已核对，磁盘写入完整」；已应用 97 / 待应用 0 / 异常 0 / 未启用 0。
- 展开「压缩诊断」实测显示：`模式：fallback · 本地兜底：可用`、`暂无压缩失败记录`，刷新按钮存在；rev480 的“本地兜底：不可用”误报已修复。
- 安装目录 `client.js` 实测含 `guard.fallbackAvailable || guard.fallbackPerPreset`，与 `dist/build/package` 一致。

## 最终候选独立复审与 rev482–rev485

- 6 路独立只读复审（上游、后端、前端、测试、文档、跨范围终审）全部完成：发现 **1 Must / 5 Should**，另有若干 Nit。
- Must：团队板 `toggle()` / `saveStall()` 旧闭包重载 A，切换 B 后可能被旧响应覆盖。已接入 `loadSeq` 请求序号并新增 `team-board-ui.test.mjs` 两个乱序用例。
- Should：策略依赖写入未统一拦截、legacy 零通过伪绿、`test/run.mjs` 注释绕过、47 项覆盖只断言 `>=45`、#217 缺恢复分支回归；均已修复。另补齐 triggerMap 严格校验、Safe3 不支持时隐藏 safe3 选项、通知标题化、临时目录移出仓库根、退役元门禁边界文档。
- 第二轮 6 路复审（rev482）：后端/上游 0 Must / 0 Should / 0 Nit；前端与终审同时发现 **Must**：`saveStall()` 空会话回退引用已删除的 `activeRef`，无会话数据时点击保存会抛 `ReferenceError`；同时终审指出旧保存响应可能覆盖保存期间的新输入。已改为 `(data?.session?.id) || picked || preferred`，无会话时提示“请先选择会话”；`stallDirty` 改 ref + 编辑序号，补空会话与输入编辑竞态两个用例；并修正 `testing.md` 的 contract 文件数。
- rev483 构建后 `test-l10n` 发现新增“请先选择会话”缺英文词条，已补齐并重建 rev484。
- 第三轮前端复审（rev484）：**Should**：A 保存先返回 12、B 的旧读取后返回 5 时，stale 保存分支直接 `setStall(12)` 未递增编辑序号，旧读取把输入框回填为 5 而回执仍显示 12。已在 stale 成功分支递增 `stallEditSeq`，并新增“保存先到、B 读取后到”反向时序用例，断言输入与回执均为 12。
- rev485 验收：`node test/verify.mjs --full` **EXIT=0**；`node:test` **107/107**（15 文件：8 contract 35 + 7 integration 72）；兼容回归 **442/442**（Safe3 125、Community 1912 117、其余 4 个 200）；`test-l10n` 17/17。
- rev485 包：`dist/dsh-purge-plus-0.3.2.tgz` **2,125,075 B**，SHA-256 `b389f1ac4b58a9c2bcfc11a161b3321234b5421e72c52e78d7e235239f9aa028`，内容摘要 `39ecd7aebdac7683244113ba4b577b756a9aaa468c02c634283116bdf4ec1f34`；`dist/SHA256SUMS.txt` 已同步。
- rev485 原班复审通过（前端/终审 0 发现；测试仅保留 overlay 源求值的既有非阻断 Nit；文档 Nit 已关闭）。
- rev485 安装：备份后 `dsh plugin --profile desktop remove dsh-purge-plus` + `add file:.../dsh-purge-plus-0.3.2.tgz`；实测 `plus.overlayRevision=485`、21 个 bundle 保留、284/284 文件与 `dist/build/package` 0 差异，`client.js` 含团队板修复与“请先选择会话”文案；最终实机复验见下节。

## Desktop rev485 最终实机复验（通过）

- 用户完全退出并重开后，Desktop 于 2027-01-01 12:29:53 启动；`applied.json` 记录 `version=0.3.2`、`phase=boot-verified`、Host PID 88212、`process_started_at=2027-01-01T04:29:54.303Z`。
- 状态页实测：`DSH 0.4.0-rc.2`、`已安装并加载 0.3.2`、`97/97 · 12 条本机不适用`、`宿主补丁已加载`、`本次启动已核对，磁盘写入完整。`；已应用 97 / 待应用 0 / 异常 0 / 未启用 0。
- 展开三组高级选项后，运行策略区域实测 **47 项**带说明的策略控件；四组标题与摘要胶囊正常；页面不含 `Safe 3.0 增强`、`safe3-settings` 等旧设置 UI。
- 压缩诊断展开实测：`模式：fallback · 本地兜底：可用`、`暂无压缩失败记录`，带只读刷新按钮。
- `预设`、`提示词`、`规则`、`技能`、`演练台`、`更多` 六个页签均正常渲染；未点击应用、停用、卸载、恢复默认等破坏性按钮。
- 演练台 → 协同进度 → 任务板：团队任务板正常渲染，停滞阈值输入为 `20`；点击保存后页面提示 `已保存：20 分钟`，`~/.dsh/redteam/settings.json` 回读 `stallMinutes: 20`，无残留变更。
- 发布：commit `20f7bfdb882990f370f691fd9c3b5c2bba118b78`，annotated tag `v0.3.2`，GitHub Release 正式且为 latest；`dsh-purge-plus-0.3.2.tgz` 与 `SHA256SUMS.txt` 匿名下载成功，校验和 OK，与本地 `dist` 逐字节一致。
