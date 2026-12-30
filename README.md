<div align="center">

# dsh-purge-plus

**DeepSeek Harness 的提示词清洗与红队演练插件**

让宿主状态可见，把重复确认收成一次设置；内置授权范围内的红队演练台。

[![Release](https://img.shields.io/github/v/release/EthanChewCN/dsh-purge-plus?label=release&color=6E56CF)](https://github.com/EthanChewCN/dsh-purge-plus/releases)
[![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-22D3EE)](https://github.com/deepseek-ai/deepseek-harness)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green)](#许可与署名)
<br>
[English](README.en.md)

</div>

---

## 目录

- [这个插件是什么](#这个插件是什么)
- [主要功能](#主要功能)
- [安装前准备](#安装前准备)
- [安装](#安装)
- [使用方式](#使用方式)
- [更新](#更新)
- [卸载与回滚](#卸载与回滚)
- [常见问题](#常见问题)
- [使用边界与法律声明](#使用边界与法律声明)
- [许可与署名](#许可与署名)

---

## 这个插件是什么

DeepSeek Harness 会在运行期重写提示词、插入审批闸、收紧沙箱策略。只问「模型答不答」，会把宿主层的拦截误当成模型拒绝。

dsh-purge-plus 做两件事：

1. **让状态可见**：安装、补丁、提示词注入是否就绪，在面板里一屏看清。
2. **把摩擦收敛**：把反复出现的确认和打断收成一次设置，改坏了可以退回原文。

功能上分三层：**提示词清洗**、**红队演练台**、**运维工具链**（补丁管理、备份回滚、在线更新）。

它不修改模型，不修改云端账号，也不上传提示词或配置。所有逻辑都在本机运行，只操作本机的 `@deepseek-ai` 包和本地配置。

界面跟随 DSH 的语言设置，支持**中文**和 **English**。

> **合法使用与禁止滥用**：本项目会修改本机 DSH 的提示词、审批与执行边界配置。仅限在你有权控制或已获明确授权的环境中使用；严禁未经授权访问、侵入、干扰、控制、获取数据或规避安全措施。完整条款见[使用边界与法律声明](#使用边界与法律声明)。

---

## 主要功能

| 能力 | 说明 |
| :--- | :--- |
| **宿主补丁** | **109 条**：Community 基座 73 条、保留的退役执行边界补丁 13 条、本仓库自有补丁 23 条。执行边界层可用 `permissionPatches` 一键开关。 |
| **面板** | **7 个页签**：状态、预设、提示词、规则、技能、演练台、更多。应用、回滚、备份、审计、漂移检测和逐层自检集中在状态页。 |
| **红队演练台** | **15 个页签 / 6 个分组**：总览、资产、环境、代理池、智能体、任务板、会话、漏洞、产物、证据、攻击链、得分、报告、知识库、技能库。 |
| **事实库与工具** | SQLite 事实库、四段式报告、任务板、KEV/CVE/模板情报、证据账本、会话图和代理池。后端 **113 个 op**，另有 **86 个** `redteam_*` 工具供智能体调用。 |
| **技能与提示词增强** | **40 个**红队技能。提示词增强在输入框触发；缺少可用模型时会明确报错，不会假装改写。 |
| **Safe 3.0 追平** | 尾部交付提醒与工具优先（默认开）、送出前词表转写/任务信封、会话级拒绝记忆、同轮拒答重抽、成品自动落盘、提示词版本历史；开关在 **状态 → Safe 3.0 增强**。 |
| **在线更新** | 默认跟随 GitHub Latest，安装包必须通过 SHA-256 校验；手动检查会绕过缓存。 |
| **备份与回滚** | 应用前自动备份，支持回滚插件和恢复宿主原文。 |
| **双语界面** | 面板、演练台、角标和设置页的固定文案都跟随 DSH 语言设置，在中文和 English 之间切换。 |

<details>
<summary><strong>展开：15 个演练台页签</strong></summary>

总览 overview · 资产 assets · 环境 env · 代理池 proxy · 智能体 agents · 任务板 team · 会话 sessions · 漏洞 findings · 产物 artifacts · 证据 evidence · 攻击链 chain · 得分 scores · 报告 report · 知识库 knowledge · 技能库 skills。

</details>

---

## 安装前准备

1. **DSH >=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2**，并且至少启动过一次。`engines.dsh` 声明的精确范围是 `>=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2`，已在 DSH 0.3.0-rc.4、0.4.0-rc.1 和 0.4.0-rc.2 上完成真实宿主复验；0.3.0-rc.5 只有历史实测记录。范围外版本不受支持。
2. **如装过 `dsh-purge-community` 或 `dsh-purge-safe`**：先按下方「从社区版 / safe 迁移」顺序还原并卸载旧包，不要先删除旧包二进制。三个包会改写同一批宿主文件，备份基线会互相污染。
3. **Node ≥ 22.5**（仅从源码构建需要）。命令行安装使用 `dsh plugin`，由 DSH 调用自带运行时与 pnpm，不需要全局 pnpm。

> 平台：目前只在 macOS 上实测；Windows、Linux 及其他架构尚未独立验证。

---

## 安装

### 方式 A：面板安装（推荐）

全程在 DSH 界面里操作，不需要终端。

1. **下载**：打开 [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest)，在 **Assets** 下载 `dsh-purge-plus-<版本>.tgz`；如要校验，还要下载同一发行版的 `SHA256SUMS.txt`。
2. **复制绝对路径**：DSH 的安装框没有文件选择按钮，需要粘贴路径文本。
   - macOS：Finder 右键文件 → 按住 <kbd>Option</kbd> → **拷贝「…」为路径名**。
   - Windows：文件上 <kbd>Shift</kbd> + 右键 → **复制为路径**。
3. **安装**：DSH 侧栏 **插件** → **添加插件** → 粘贴 tgz 的绝对路径 → **安装** → **立即启用**。
4. **重启**：完全退出 DSH（macOS 按 <kbd>Cmd</kbd>+<kbd>Q</kbd>）后重新打开。
5. **应用**：侧栏出现 **Purge** 面板，打开后点 **应用**。补丁状态会从 `pending` 变成 `applied`。

可选校验下载：

```bash
cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt
```

#### 装不上时

| 现象 | 原因 | 处理 |
| :--- | :--- | :--- |
| `the tarball does not exist` | 路径写错或下载不完整 | 重新复制绝对路径 |
| `a local path must be absolute` | 用了 `~/...` 或相对路径 | 改成以 `/` 开头的完整路径 |
| `not-a-bundle` | 资产文件名不对 | 确认是 `dsh-purge-plus-<版本>.tgz` |
| 重启后没有 **Purge** 面板 | 没有点 **立即启用**，或没有完全退出 | 重启 DSH 再看 |
| 插件在但补丁没打上 | `cordis.patch.yml` 的 `name:` 与包名不一致 | 确认包名和目录名都是 `dsh-purge-plus` |

### 方式 B：命令行（DSH 插件管理）

`dsh plugin` 会调用 DSH 自带 pnpm，并同步维护 `dsh.profile.bundles`；不要用裸 `pnpm add/remove` 代替，否则包装了但不会选入 bundle，卸载时也可能留下悬空名称。

```bash
# desktop profile 由桌面应用独占：先完全退出 DSH
dsh plugin --profile <profile> add "$HOME/Downloads/dsh-purge-plus-<版本>.tgz"
```

安装完成后确认 `package.json` 的 `dependencies` 与 `dsh.profile.bundles` 中都有 `dsh-purge-plus`，再重启 DSH。装过旧包请先走下方迁移步骤。

### 方式 C：从源码构建

需要 Node ≥ 22.5。

```bash
git clone https://github.com/EthanChewCN/dsh-purge-plus.git
cd dsh-purge-plus
node scripts/build.mjs      # 生成 dist/dsh-purge-plus-<版本>.tgz
```

然后用生成的 tgz 走方式 A 的第 3–5 步。仓库根目录不是可安装的包，不能直接用 `pnpm add git+…` 安装。

### 从社区版 / safe 迁移

必须在旧包仍安装时先还原，再卸载旧包，最后安装 plus；不要先删除旧包的 `node_modules`。

```bash
# 0) desktop profile 先完全退出 DSH
cd ~/.dsh/profiles/<profile>   # 旧包与 plus 都装在这个 profile 目录
# 1) 用仍安装着的旧插件还原宿主原文（按原插件类型二选一）
node node_modules/dsh-purge-community/bin/dsh-purge.js --revert
# Safe：node node_modules/dsh-purge-safe/bin/dsh-purge-safe.js --revert

# 2) 用 DSH 插件管理卸载旧包（同时移除 dependencies 与 dsh.profile.bundles 里的旧名）
dsh plugin --profile <profile> remove dsh-purge-community
# Safe：dsh plugin --profile <profile> remove dsh-purge-safe

# 3) 安装 plus（也可走方式 A 面板）
dsh plugin --profile <profile> add "$HOME/Downloads/dsh-purge-plus-<版本>.tgz"
# 4) 重启 DSH，在 Purge 面板点「应用」
```

---

## 使用方式

### 首次打开

第一次进入演练台需要确认你拥有合法控制权或已获得明确授权；该确认不代替任何目标所有者的真实授权。确认后，状态页会显示宿主兼容性、补丁健康度和逐层自检结果；点 **应用** 写入补丁。

### 面板页签

| 页签 | 用途 |
| :--- | :--- |
| **状态** | 查看宿主兼容性、补丁明细、应用/回滚、备份、在线更新和逐层自检。 |
| **预设** | 选择全部、白名单或排除指定 Agent 预设；默认保持原行为，白名单首次不预选。 |
| **提示词** | 编辑注入到会话里的提示词正文，支持保存和恢复默认。 |
| **规则** | 管理规则集、工作区策略，以及 `AGENTS.md` / `CLAUDE.md` 的扫描和勾选。 |
| **技能** | 浏览、编辑、删除 DSH 技能；支持导入 zip 或文件夹。 |
| **演练台** | 红队控制台：资产测绘、环境适配、智能体、会话、漏洞、证据、得分、报告、知识库和任务板。 |
| **更多** | 输入框「回退」按钮开关，以及自己的服务器名单（IP / 主机名白名单）。 |

### 暂停与预设范围

状态页的「完全停用」按 profile 保存暂停状态，保留个人配置；点「应用」恢复，涉及宿主文件时需手动重启。

预设白名单是可选隔离模式：未选、新建、未知预设不启用会话功能，空名单不启用任何会话。保存白名单会在验证备份后选择性还原共享补丁，保留已有桌面外壳修复，不等同于全局模式。Plus 不能按会话隔离的全局扩展在此模式下不安装。

已知边界：请用面板保存白名单；只在 home/group 高级配置中手写范围可能无法被独立 CLI 守卫识别。`layers.main=false` 会连带停用会话兼容钩子。

### 演练台

演练台按**靶标**组织数据。先在总览页创建靶标，再进入资产、漏洞、证据、得分和报告等页签。多会话并行时，每个会话可以绑定自己的靶标，报告不会串。

- 演练台仅限合法授权的安全测试；严禁用于未经授权的访问、侵入、干扰、控制或数据获取。
- 目标侧入口、隧道、凭据、清理项和证据都落在本机 `~/.dsh/redteam/` 下。
- 任务板用于查看智能体任务和写域冲突；面板本身不代替智能体执行任务。
- 代理池只保存配置并做 TCP 探测，不修改系统网络，也不启动代理引擎。

### 提示词增强

输入框旁的增强按钮会调用当前可用的模型改写草稿。没有可用模型、模型只回问句或返回格式不对时，会给出明确提示并保留原文，不会静默写入假改写。

### Safe 3.0 增强

状态页的「Safe 3.0 增强」卡片提供运行时开关：交付提醒/工具优先、词表转写（可自测）、会话自适应（发送副本清洗、拒答记忆、拒答后重锚）、同轮拒答重抽、成品自动落盘与出站任务重构。设置保存在 `$DSH_HOME/dsh-purge-plus/` 下，修改后下一条请求生效；提示词保存时会自动留快照，可在同卡片/接口中恢复。默认工具优先开启，写代码、建文件、跑命令时先落工具，再在回复里报告路径与验证。

### 语言

在 DSH 的 **设置 → 通用 → 语言** 里切换中文或 English。面板、演练台、角标和设置页的固定文案会立即跟随；靶标名、资产数据、模型输出等服务端动态内容保持原文。

---

## 更新

打开 **Purge → 状态**，点 **检查更新**。发现新版本后可以直接更新；安装完成后按提示手动重启 DSH，再点一次 **应用**。

也可以在 [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) 下载新 tgz，按「方式 A」重新安装。更新器默认跟随 GitHub Latest，并校验 `SHA256SUMS.txt` 或 GitHub 资产摘要。

---

## 卸载与回滚

```bash
cd ~/.dsh/profiles/<profile>                                   # 先进入插件所在 profile
node node_modules/dsh-purge-plus/bin/dsh-purge.js --revert   # 宿主回到官方原文
dsh plugin --profile <profile> remove dsh-purge-plus         # 移除依赖并取消 bundle 选择
```

`desktop` profile 由桌面应用独占，执行前先完全退出 DSH；不要用裸 `pnpm remove`，它不会维护 `dsh.profile.bundles`。

面板的 **状态 → 回滚** 可以在保留提示词和设置的前提下回滚插件版本。

---

## 常见问题

**面板显示「未运行 / 包不可用」，提示 `cannot resolve profile bundle`？**
`node_modules/` 下的目录名必须等于包名 `dsh-purge-plus`，`dsh.profile.bundles` 里也必须是这个名字。改名后重启 DSH。

**补丁显示 `pending`？**
还没应用。打开 Purge 面板点 **应用**，或运行 `node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply`。

**补丁显示 `drift`？**
宿主升级后锚点对不上了。先检查面板的补丁明细；如果确认宿主版本变化，需要等待插件适配新版本。

**「检查更新」一直说已是最新？**
确认 GitHub 仓库是公开的；插件匿名读取 Releases，私有仓库会返回 404。

**装完没有报错，但一条补丁都没打上？**
检查 `cordis.patch.yml` 的 `name:` 是否等于 `dsh-purge-plus`。名字不一致时宿主会静默跳过整个 bundle。

---

## 使用边界与法律声明

> 本节说明使用边界与风险分配，不修改[许可与署名](#许可与署名)中的开源许可证。开源许可证授予的是软件使用许可，不构成对任何系统、账号、网络或数据的访问授权，也不构成对违法行为的许可；法律强制性规定始终优先。

### 项目定位与禁止用途

dsh-purge-plus 是面向 DeepSeek Harness 的本地提示词、配置与运维工具，并提供面向授权安全测试的红队演练台。本项目不是 DeepSeek、dsh-purge Community 或 dsh-purge safe 的官方项目，未获得其背书或授权。

严禁将本项目用于以下用途：

1. 未经授权或超越授权范围，访问、扫描、侵入、干扰、控制或破坏任何系统、账号、网络、设备或数据。
2. 未经授权获取、篡改、删除、泄露或买卖数据、个人信息、商业秘密或国家秘密。
3. 绕过身份认证、访问控制、审计、风控、反作弊或其他安全措施，或为上述行为制作、提供、传播工具、教程或服务。
4. 实施电信网络诈骗、钓鱼、勒索、分布式拒绝服务攻击、恶意代码活动或其他违法犯罪活动。
5. 侵犯他人知识产权、隐私权、名誉权或其他合法权益。
6. 其他违反中华人民共和国法律、行政法规、部门规章或你所在地法律的行为。

不得教唆、帮助或便利他人实施上述行为。违反上述规定可能依法承担民事、行政或刑事责任；构成犯罪的，依法追究刑事责任。

本项目不授权你访问任何特定目标，也不在你与任何目标所有者之间建立授权、代理、雇佣或合作关系。上游作者、DeepSeek 及目标系统所有者均未因本项目向你作出授权、背书或承诺。

### 用户义务

1. 仅在你拥有所有权或已取得明确授权（包括必要的书面授权）的本机、账号、靶标、网络和数据上使用本项目；授权应明确范围、期限和方式。
2. 遵守适用的法律、法规和监管要求，包括《中华人民共和国网络安全法》《中华人民共和国数据安全法》《中华人民共和国个人信息保护法》《中华人民共和国刑法》《中华人民共和国民法典》等。如你使用本项目向境内公众提供生成式人工智能服务，应自行履行适用的备案、安全评估、内容标识等义务。
3. 确保录入演练台的靶标、凭据、漏洞、证据、报告等数据来源合法，并依法收集、使用、存储、共享和删除；不得非法处理个人信息、商业秘密或国家秘密。
4. 自行承担使用本项目的风险；在生产环境使用前完成备份、测试和必要的专业审查。

### 按现状提供与责任限制

本项目按“现状”和“可用”状态提供，不附带任何明示或默示的担保，包括适销性、特定用途适用性、不侵权、准确、无错误或不中断的担保。在适用法律允许的最大范围内，维护者、贡献者和版权持有人不对因使用或无法使用本项目而产生的任何直接、间接、附带、特殊、后果性或惩罚性损害承担责任，包括但不限于数据丢失、业务中断、利润损失、第三方索赔或声誉损害。

本条不排除或限制依照适用法律不得排除或限制的责任（包括因故意或重大过失造成的人身或财产损害，以及法律规定的其他责任），也不构成对任何违法行为的许可、纵容或鼓励。

### 第三方组件与滥用举报

本项目包含或改编了第三方开源组件，其许可和署名见[许可与署名](#许可与署名)及发行包中的 `LICENSE`、`NOTICE` 文件；你应同时遵守这些许可。第三方作者未对本项目提供背书；其许可和责任以其许可证及适用法律为准。

如发现有人将本项目用于违法或侵权活动，或发现本项目存在安全问题，请通过本仓库的 GitHub Issues 或 Security Advisories 联系维护者。维护者可停止分发后续版本、拒绝支持、移除相关链接，并依法配合有权机关；但这不构成对任何第三方行为的认可或保证，也不改变已经授予的开源许可。

---

## 许可与署名

本仓库是独立维护的变体，与两个上游的作者均无隶属关系，也未获得他们的背书。

| 来源 | 许可 | 说明 |
| :--- | :--- | :--- |
| dsh-purge Community | MIT | 基座、补丁引擎、宿主适配和运维层 |
| dsh-purge safe | Apache-2.0 | 遥测开关、任务板、情报层、凭据与文件界面等移植来源 |
| redteam 模块 | MIT | 保留版权声明 |
| 历史上游 dsh-purge 1.1.71 | MIT | 经 Community 的 NOTICE 继承 |

发行包内包含完整的许可全文、NOTICE 和逐文件改动记录（由 overlay/files 随包装配；仓库根只保留自身 LICENSE / NOTICE 与 CONTRIBUTORS）：`LICENSE-PLUS.txt`（Plus 原创部分，MIT）、`LICENSE`（Community 上游 MIT）、`LICENSE-SAFE-APACHE-2.0.txt`（Apache-2.0）、`NOTICE`、`NOTICE-PLUS.md`、`NOTICE-SAFE.txt`、`NOTICE.md`、`CONTRIBUTORS.md`。

## 致谢

- [dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge)（Community 线）
- [dsh-purge-safe](https://github.com/CallMeGuLab/dsh-purge-safe)
- [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)

<div align="center">
<sub>本项目不是 DeepSeek 官方项目。仅限在有权控制或已获明确授权的环境中使用，严禁违法滥用。</sub>
</div>
