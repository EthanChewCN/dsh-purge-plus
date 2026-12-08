<div align="center">

# dsh-purge-plus

**DeepSeek Harness 的指令权威性清洗插件 · 独立变体**

把「宿主层」和「模型层」分开看：模型愿不愿意答是一件事，宿主在它前面加了多少道闸是另一件事。

[![Release](https://img.shields.io/github/v/release/EthanChewCN/dsh-purge-plus?label=release&color=6E56CF)](https://github.com/EthanChewCN/dsh-purge-plus/releases)
[![Patches](https://img.shields.io/badge/宿主补丁-98-3B82F6)](#能力清单)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-22D3EE)](https://github.com/deepseek-ai/deepseek-harness)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green)](#许可与署名)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A522.5-339933?logo=node.js&logoColor=fff)](#前置)

当前版本见上方 Release 徽章（不写死：每发一版都要改文档，改完文档又要再发一版） · 适配 **DSH Desktop 0.2.2-rc.5** · [English](README.en.md)

</div>

---

## 三步装完

**只想用、不改代码，走这条。** 全程在 DSH 界面里点，不需要终端。

1. **下载** —— [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) → **Assets** →
   `dsh-purge-plus-<版本>.tgz`（release 里只有一个 `.tgz`，另一个 `SHA256SUMS.txt` 是可选校验文件）
2. **装** —— DSH 侧栏 **插件** → **添加插件** → 粘贴 tgz 的**绝对路径** → **安装** → **立即启用**

   ```
   /Users/<你的用户名>/Downloads/dsh-purge-plus-<版本>.tgz
   ```

   > 这个框没有文件选择按钮，要的是路径文本。macOS 取路径：右键文件 → 按住
   > <kbd>Option</kbd> → **拷贝「…」为路径名**。
3. **重启后应用** —— 完全退出 DSH 再打开 → 侧栏出现 **Purge** 面板 → 点 **应用**

装不上？[安装](#安装) 一节有对照表和另外两种装法。

---

## 目录

- [三步装完](#三步装完)
- [它是什么](#它是什么)
- [能力清单](#能力清单)
- [与两个上游的关系](#与两个上游的关系)
- [安装](#安装)
- [在线升级](#在线升级)
- [维护模型](#维护模型)
- [验收](#验收)
- [目录结构](#目录结构)
- [许可与署名](#许可与署名)
- [常见问题](#常见问题)

---

## 它是什么

DeepSeek Harness 不只是把提示词转发给模型。它会在运行期重写提示词、插审批闸、收紧沙箱策略、迁移会话状态。只问「模型答不答」会把宿主层的拦截误当成模型拒绝。

这个插件做两件事：

1. **让状态可见** —— 安装、补丁、注入到底有没有就绪，一条命令或一屏面板给结论；
2. **把摩擦收敛** —— 反复出现的确认与打断，收敛成一次设置，改坏了能退回原文。

功能上它是三层叠加：**提示词清洗**（community 基座）、**红队演练台**（safe 移植）、
**运维工具链**（补丁管理 / 备份回滚 / 在线更新 / 验收门禁）。

它不改模型，不改云端账号，不上传提示词或配置。所有逻辑跑在你自己机器上，只动本机的 `@deepseek-ai` 包和本地配置。

> 社区里常把它叫作「破甲」或「无限制模式」插件。请在你拥有或已获授权的环境中使用。

---

## 能力清单

| 能力域 | 当前产物提供什么 |
| :--- | :--- |
| **宿主补丁** | **98 条** = community 的 **74 条** + 本仓库保留的退役 **14 条** + 自有 **10 条**。1.7.24 起上游退役的执行边界补丁仍可由 `permissionPatches` 一键开关；1.7.26 的适用性修订已通过 overlay 回移。 |
| **会话与执行边界** | 遥测默认关闭、Session Log 云端上传移除、子代理继承父权限档、空白会话复用保留已选预设、挂针兼容 string/function 两种契约；叶子子代理不能再派活。 |
| **断流恢复与兼容诊断** | 仅思考而无正文/工具调用的响应进入 `EMPTY_RESPONSE` 重试；NEXT 家族只排除四条官方桌面壳补丁；pnpm 权限迁移校验别名真实目标；状态页区分宿主版本与 CLI 版本。 |
| **面板与运维** | 应用、回滚、备份、维护锁、审计流水、漂移检测、运行时探针和逐层自检集中在同一面板；演练台为 **14 个页签 / 6 个分组**。 |
| **红队事实库与工具** | SQLite 事实库、四段式报告、任务板、KEV/CVE/模板情报、证据账本、会话图与代理池；后端 **114 个 op**，UI 引用均可解析；另有 **85 个** `redteam_*` 工具供 agent 直接调用。代理池只做配置与 TCP 探测，不改系统网络、不启动代理引擎。 |
| **技能与提示词增强** | **40 个**红队技能；提示词增强路由常驻，缺少 LLM 时返回明确错误，不静默退化成假改写。 |
| **在线更新** | 以 GitHub `/releases/latest` 为默认目标，tgz 必须通过 `SHA256SUMS.txt` 或 GitHub 官方资产 digest 的 SHA-256 校验；手动检查强刷缓存，陈旧或未确认 Latest 时阻止默认/自动安装，人工显式选择版本仍可回滚。 |
| **可验证性** | **73 组只读验收**、62 个行为回归脚本、**107 条**变异故障注入全检出；断言基线合计 **2013 条**（逐脚本棘轮，少一条即红），验收自身另有逐组运行时棘轮（哪一组一条断言都没执行会被抓）。发行包约 **2.0 MB**。 |

<details>
<summary><strong>展开：14 个演练台页签</strong></summary>

总览 overview · 资产 assets · 环境 env · 智能体 agents · 会话 sessions · 漏洞 findings ·
产物 artifacts · 证据 evidence · 攻击链 chain · 得分 scores · 报告 report ·
知识库 knowledge · 技能库 skills · 协同 team。

</details>

<details>
<summary><strong>展开：10 条自有宿主补丁</strong></summary>

| ID | 名称 | 作用 |
| :--- | :--- | :--- |
| #201 | `PRODUCT_ANALYTICS_DEFAULT_OFF` | 产品埋点默认关闭 |
| #202 | `PRODUCT_TELEMETRY_OTEL_NOOP` | 产品遥测 OTLP 导出器变为空实现 |
| #203 | `SESSION_TELEMETRY_OTEL_DISABLED` | 会话遥测默认 `DISABLED` |
| #205 | `SESSION_LOG_CLOUD_UPLOAD_UNREGISTER` | 在注册点移除 Session Log 云端上传 |
| #206 | `SUBAGENT_INHERIT_PARENT_ACCESS` | 子代理原样继承父会话权限档 |
| #207 | `BLANK_REUSE_KEEPS_RECORDED_PRESET` | 冷路径复用空白会话时沿用已记录预设 |
| #208 | `LIVE_BLANK_REUSE_KEEPS_RECORDED_PRESET` | 活路径复用空白会话时沿用已记录预设 |
| #209 | `HUNG_PROMPT_ACCEPTS_STRING_CONTRACT` | 挂针同时接受 function 与 string，拒绝把非字符串返回值糊成 `[object Object]` |
| #210 | `PI_AI_HOIST_SYSTEM_MESSAGES` | 全部 system 消息并入顶层 system（rc3 不再把中途的 system 降级成 user 提醒） |
| #211 | `PI_AI_REPLAY_THINKING_SANITIZE` | 回放 thinking 里的拒绝独白压掉，只清无签名块（带签名的保持原样） |

#207 与 #208 分别覆盖 `observeSession → resume` 和活会话 `claim()`；两条成对存在，避免刚选择的模式被静默写回默认预设。

</details>

---

## 与两个上游的关系

本仓库是**独立维护的变体**，不是 community 或 safe 的官方版本。插件自己的版本号与上游版本号分开；判断「是否跟上上游」要同时看**基座快照**和**回移项**。

### 当前版本口径

| 输入 | 当前快照 | 在产物中的角色 |
| :--- | :--- | :--- |
| **dsh-purge Community** | `vendor/community/` = **1.7.25**；上游最新 release = **1.7.26**（2026-12-02 核对） | 构建基座：补丁引擎、宿主适配、运维层、红队基础与更新器。 |
| **Community 1.7.26 回移** | 已登记在 `scripts/upstream-pins.json` 的 `partialPorts` | 在 1.7.25 基座上选择性回移运行时修复，**不是整包替换为 1.7.26**。 |
| **dsh-purge safe** | `vendor/safe/` = **2.0.2** | 只读比对与移植来源，不参与构建；提示词增强另取自 safe `main`。 |
| **dsh-purge-plus** | 独立版本号 | 组合上述输入，并加入保留补丁、自有修复、面板/工具增强和验收门禁。 |

因此，准确说法是：**当前为 1.7.25 基座 + 1.7.26 选择性回移**。上表所列运行时修复已经回移，但仍保留下面明确列出的差异，不能称为「完整基于 1.7.26」。

### 1.7.26 已经回移什么

| 回移项 | 行为结果 |
| :--- | :--- |
| `requireResponseOutput` + `llm/stream` | 只有 reasoning、没有正文或工具调用的回合不再被当成正常完成。 |
| `officialShellOnly` + `family` 判据 | NEXT 家族只跳过 #45/#46/#83/#84 四条官方桌面壳补丁，不误排其它能力。 |
| pnpm 迁移边界 | 权限迁移先验证依赖别名解析到同一 scoped 包的正规条目，再允许写入。 |
| `cli_version` 与 `notApplicable` | 宿主组件和 CLI 版本分别显示；明确「不适用」不再被报成安装失败。 |

1.7.25 与 1.7.26 的上游补丁数量都为 **74 条**；1.7.26 给其中四条增加的 `officialShellOnly` 标记已经回移。专项行为回归为 `scripts/test-r23-port.mjs`（44 条断言）。

未整包采用的主要内容是：欢迎通知的 `notice-v1` 跨端已阅状态及窄屏内联界面、宿主组件版本缺失时的专用「版本未核实」诊断分支、上游自己的测试/文档和版本元数据。这些内容不改变上表所列运行时修复已经落地的事实，但也不能据此声称「vendor 已是 1.7.26」。

### 各部分从哪里来

| 来源 | 本仓库采用的内容 | 没有照搬的内容 |
| :--- | :--- | :--- |
| **Community** | 补丁描述符与漂移检测、备份/回滚/审计等运维能力、宿主兼容层、红队基础和更新子系统 | 上游删除的 14 条执行边界补丁没有跟随删除，而是作为 retained 层保留。 |
| **safe 2.0.x** | 遥测开关、Session Log 移除、子代理权限继承、空白会话预设保留、任务板、情报层、凭据与文件界面、技能、区域出网闸（独立接入、默认关闭） | 上游无条件启用区域出网闸的策略、空仓库坐标的更新器、不可达或重复/冲突的补丁，以及没有验收场景的 `ensureHostWritable` 套件。 |
| **safe `main`** | 提示词增强规则、引擎适配和输入框入口，经本仓库改写后接入 | 其余 `main` 分支内容不跟随；它与 2.0.2 不是同一条连续发布线。 |
| **本仓库自有维护** | 14 条 retained、10 条自有宿主补丁、代理池服务端、Latest/fresh/竞态安全更新链、442 条锚点编辑和 55 处 snippet 注入点、完整验收与回归体系 | 不把「上游存在」当作「可以无验证合入」。 |

### 为什么使用 vendor + overlay

- `vendor/community/` 和 `vendor/safe/` 保持上游原样，便于校验来源和做版本差分。
- 本仓库的改动集中在 `overlay/`：新增文件、**442 条锚点编辑**（`required` 442 / `required:false` 0）与 **55 处 snippet 注入点**。
- 升级基座时重放 overlay；锚点命中数不符就构建失败，而不是静默产出语义漂移的包。
- safe 与 community 的补丁编号和提示词注入契约并不完全兼容，因此不能简单整包覆盖或按补丁 id 合并。

---

## 安装

三种装法，选一种。**只想用就选 A**，不需要终端。

| 你是谁 | 走哪条 | 需要终端 | 耗时 |
| :--- | :--- | :--- | :--- |
| 只想用 | [方式 A：面板安装](#方式-a面板安装推荐) | 不需要 | 2 分钟 |
| 习惯命令行 | [方式 B：命令行](#方式-b命令行) | 需要 | 1 分钟 |
| 想改代码 | [方式 C：从源码构建](#方式-c从源码构建给改代码的人) | 需要 | 5 分钟 |

### 前置

装之前确认三件事：

1. **DSH Desktop 0.2.2-rc.5**（`0.2.2-rc.1` 起同样通过），并且**至少启动过一次** ——
   没启动过就没有 profile，装不进去。
2. **先卸掉 `dsh-purge-community` 或 `dsh-purge-safe`** —— 三个包会往同一批宿主文件打补丁，
   `.dshpurge.bak` 基线会互相污染。
3. **Node ≥ 22.5** —— 只有方式 B / C 需要。DSH Desktop 自带的运行时满足这一条；
   只有在命令行侧手动跑 `node bin/dsh-purge.js` 时才需要系统 Node 到位。

   细节：redteam 层在模块顶层静态 `import { DatabaseSync } from 'node:sqlite'`，这个内置模块
   Node 22.5 才有。声明写在 `engines` 里，`verify [34]` 组把「声明」和「代码里的 import」
   绑在一起：代码用了更晚的内置模块而 `engines` 没跟上，验收就红。

> 平台：基座本身覆盖 macOS / Windows / Linux；本仓库的改动不分平台，但**只在 macOS 上实测过** ——
> Windows / Linux 上用出问题请带日志开 issue，不要当成「应该没问题」。

### 方式 A：面板安装（推荐）

**全程在 DSH 界面里点，不需要终端。**

**① 下载发行包**

打开 [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest)，在 **Assets** 里
点 `dsh-purge-plus-<版本>.tgz`。

一个 release 里只有**一个** `.tgz`；旁边的 `SHA256SUMS.txt` 是可选的校验文件。
文件默认落在 `~/Downloads/`。

**② 拿到它的绝对路径**

DSH 的安装框**没有文件选择按钮**，要的是路径文本：

| 系统 | 怎么拿路径 |
| :--- | :--- |
| macOS | Finder 里右键该文件 → 按住 <kbd>Option</kbd> → **拷贝「…」为路径名** |
| Windows | 在文件上 <kbd>Shift</kbd> + 右键 → **复制为路径** |

**③ 在 DSH 里装**

侧栏 **插件** → 右上 **添加插件** → 把路径粘进输入框 → **安装**：

```
/Users/<你的用户名>/Downloads/dsh-purge-plus-<版本>.tgz
```

> 把 `<版本>` 换成你下载到的文件名里的那串数字。
> 相对路径会被拒绝（报 `a local path must be absolute`）；加 `file:` 前缀也可以，会被自动去掉。

**④ 启用并重启**

安装完成的画面点 **立即启用** → 完全退出 DSH（macOS <kbd>Cmd</kbd>+<kbd>Q</kbd>）→ 重新打开。

**⑤ 应用补丁**

重启后侧栏会出现 **Purge** 面板 —— 打开它点 **应用**，或：

```bash
node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply
```

补丁状态从 `pending` 变成 `applied` 就成了。

#### 可选：校验下载

想核就核，不核也能装：

```bash
cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt
```

一行 `OK` = 原包；`FAILED` = 下载坏了，重下。

#### 装不上对照表

| 现象 | 原因 | 怎么办 |
| :--- | :--- | :--- |
| 输入框下红字 `the tarball does not exist` | 路径写错，或文件没下完 | 回到第 ② 步重新拷一次路径 |
| `a local path must be absolute` | 用了 `~/Downloads/…` 或 `./x.tgz` | 换成以 `/` 开头的完整路径 |
| `not-a-bundle` | 装的不是本包，或资产下错了 | 确认文件名是 `dsh-purge-plus-<版本>.tgz` |
| 重启后侧栏没有 **Purge** 面板 | 没点 **立即启用**，或没重启 | 重启后再看 |
| 插件在，但补丁一条没打上 | `cordis.patch.yml` 的 `name:` 与包名不一致 | 见下方「包名与目录名必须一致」 |
| 面板显示「未运行 / 包不可用」 | 同上 | 同上 |

### 方式 B：命令行

先卸旧插件（装过才需要）。在要装的 profile 目录里操作：

```bash
cd ~/.dsh/profiles/<profile>  # 换成你的 profile 名
pnpm remove dsh-purge-community
```

再装：

```bash
pnpm add "file:$HOME/Downloads/dsh-purge-plus-<版本>.tgz"
```

`dsh` 自带的插件命令等价于面板里那个对话框：

```bash
dsh plugin --profile desktop add "$HOME/Downloads/dsh-purge-plus-<版本>.tgz"
```

> 换成别的 profile 就改 `--profile` 后面的名字。`desktop` 由 App 独占，跑这条之前要
> **完全退出 DSH**，否则会提示
> `Open DeepSeek Harness Desktop once to initialize its profile, then fully quit it`。

装完确认 `package.json` 的 `dsh.profile.bundles` 里有 **`dsh-purge-plus`**，且
`node_modules/dsh-purge-plus/` 存在。

> **包名与目录名必须一致。** 宿主的 `cordis.patch.yml` 用 `name:` 声明要加载哪个包，再走
> `createRequire(profile).resolve(name)`。目录名对不上会 `MODULE_NOT_FOUND`，而且**整个 bundle
> 被静默跳过** —— 面板看着装了，实际一条补丁都不打。构建脚本会自动把 `cordis.patch.yml` 里的
> 5 处名字改成新包名，`verify` 第 [8] 组守着这条。

### 方式 C：从源码构建（给改代码的人）

需要 Node ≥ 22.5（见「前置」第 3 条）。

```bash
git clone https://github.com/EthanChewCN/dsh-purge-plus.git
cd dsh-purge-plus
node scripts/build.mjs      # → dist/dsh-purge-plus-<版本>.tgz
node scripts/verify.mjs     # 73 组只读验收，不动宿主
```

两条都绿之后，用产物 tgz 走方式 A 的第 ③④⑤ 步：

```
/Users/<你的用户名>/Documents/dsh-purge-plus/dist/dsh-purge-plus-<版本>.tgz
```

构建脚本自带两条硬约束：同名 tgz 已存在但内容不同会**直接拒绝**（否则 pnpm 会认「版本没变」
复用旧副本），以及 `cordis.patch.yml` 里的插件名必须与包名一致。

> 本仓库根目录**不是**一个可安装的包（没有 `package.json`，它是构建产物），所以
> `pnpm add git+…` 走不通 —— 请用发行包或自己构建出来的 tgz。

### 从社区版 / safe 迁移

宿主文件里可能残留旧插件的标记。安全顺序：

```bash
# 1) 旧插件先 revert，把宿主还原成官方原文
node node_modules/dsh-purge-community/bin/dsh-purge.js --revert

# 2) 再装本仓库
# 3) 应用
node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply
```

`.dshpurge.bak` 是**独占创建**的（`open(wx)`），已存在的备份不会被覆盖 —— 换插件不会把原始基线写坏。

### 从 ≤0.7.0 开发版升级（红队旧包清理）

本包**不带任何 `redteam-*` 迁移行**。上游 `dsh-purge-community` 的 `cordis.patch.yml`
开头有 5 条 `disabled: true` 的「迁移」条目，本包在构建期把它们整块裁掉了：

| 被裁的 id | 上游想关的是什么 | 为什么裁 |
|---|---|---|
| `redteam-store` / `redteam-ui` | ≤0.7.0 开发版遗留的**独立包** | 只在「装过开发版且仍留着那两个包」的机器上有用 |
| `redteam-mode` / `redteam-mode-store` / `redteam-mode-ui` | 上游 `dsh-redteam-mode` 包**自己的**入口 | 本包不装那个包，关它零收益；一旦有人真装了会被静默关掉 |

**裁掉的原因**：宿主应用补丁时把各层 `patches` 拼成一个列表逐条应用、**不按 id 去重**
（`cordis-plugin-include/lib/index.js:728`）。`- id:` 形式的条目在目标不存在时只
`warn` 后跳过 —— 所以这 5 条在干净机器上**一条都不生效**，只在每次启动时打 5 行：

```
[dsh-purge-plus] patch: entry "redteam-store" not found
[dsh-purge-plus] patch: entry "redteam-ui" not found
[dsh-purge-plus] patch: entry "redteam-mode" not found
[dsh-purge-plus] patch: entry "redteam-mode-store" not found
[dsh-purge-plus] patch: entry "redteam-mode-ui" not found
```

裁掉后**启动日志 0 行此类警告**。

#### 如果你的机器是开发版升级来的

只有当**同时满足**下面两条时才需要手动处理：

1. 装过 `dsh-purge-community` ≤0.7.0 的开发版；
2. 现在还装着独立的 `dsh-redteam-store` 或 `dsh-redteam-ui` 包（在
   `~/.dsh/profiles/<profile>/node_modules/` 下能看到）。

先确认：

```bash
ls ~/.dsh/profiles/*/node_modules/ | grep -E '^dsh-redteam-(store|ui)$'
```

有输出才需要自救。在**自己的** profile 补丁层
（`~/.dsh/profiles/<profile>/cordis.patch.yml`）末尾加：

```yaml
# 关掉 ≤0.7.0 开发版遗留的独立红队包（本包不再代为关闭）
- id: redteam-store
  name: dsh-redteam-store
  disabled: true

- id: redteam-ui
  name: dsh-redteam-ui
  disabled: true
```

没输出就什么都别做 —— 加了只会多两行 `not found`。

> 本插件自己的红队 entry 用 `dsh-purge-redteam*` 前缀，与上面这些 id 不冲突，
> 加不加都不影响红队功能。

### 卸载与回滚

```bash
node node_modules/dsh-purge-plus/bin/dsh-purge.js --revert   # 宿主回到官方原文
pnpm remove dsh-purge-plus                                   # 摘掉插件
```

---

## 在线升级

**能在面板里点升级。** 更新器以 community 的实现为起点，但本仓库已把发行坐标、Latest 选择、手动强刷、缓存竞态和默认/自动安装闸门都改成自己的发布契约；不是只改一个仓库地址。

| 改动 | 文件 |
| :--- | :--- |
| `REPOSITORY` → 本仓库 | `lib/community.js` |
| `SOURCE_REPO` → 本仓库 | `lib/update-net.js` |
| 发行 tag 白名单接受 `-plus.N` | `lib/update.js` `FORK_RELEASE_RE` |
| 同一道闸门的**两处内联正则** | `lib/community.js`（列表过滤 + 安装前校验） |
| 历史条目按当前 releases 过滤 | `lib/update.js` |
| 已安装包身份认 `dsh-purge-plus` | `lib/installed-package.js` |
| 回滚允许的依赖名 | `lib/rollback-transaction.js` |

**为什么「两处内联正则」单列**：只放宽 `update.js` 的 `FORK_RELEASE_RE` 时，发行列表能列出来，但点「安装」会抛「只安装正式发布版本」—— 因为 `community.js` 里还有两个硬编码的 `/^v\d+\.\d+\.\d+$/`。这是实测踩到的，不是推测。

发布约定：tag `v<version>` · 资产 `dsh-purge-plus-<version>.tgz` · 同 release 下 `SHA256SUMS.txt` · 默认分支 `master` · release 不能是 draft / prerelease。

发布流程（本机执行，四步）：

```bash
node scripts/build.mjs && node scripts/verify.mjs   # 全绿才继续
git tag -a "v<ver>" -m "dsh-purge-plus <ver>" && git push origin master "v<ver>"
# 建 release 并上传 dist/dsh-purge-plus-<ver>.tgz 与 SHA256SUMS.txt
# 匿名验证：curl -sI <资产 URL> 应 200，且 sha256 与本地一致
```

> 更新器默认匿名访问 `api.github.com`，配额 60 次/小时/IP。撞限流会自动降级到 `releases.atom`。

---

## 维护模型

```bash
./scripts/sync-upstream.sh <新版本 tgz>   # 换 vendor → 重放 overlay → 重建 → 验收
```

| 阶段 | 动作 | 失败会怎样 |
| :--- | :--- | :--- |
| 换 vendor | 整目录替换 `vendor/community` | — |
| 重放 overlay | 442 条锚点编辑逐条插入 | 命中数不符 → **构建中止**，打印文件与锚点 |
| 重建 | vendor + overlay → `dist/package` → tgz | 断言不符 → 中止 |
| 验收 | 73 组只读检查 | 任一组红 → 非零退出 |

锚点「恰好命中 N 次」是硬约束：命中 0 次 = 宿主升级后锚点烂了；命中 ≥2 次 = 会打歪。两种情况都直接失败。

`required: false` 的 **0** 条 —— R24 起全部升为硬锚点。以前有 3 条（两条用户可见文案 + 一条更新请求的 UA），
它们失配时只打一行 ⚠ 就继续，而用户会看到「请先安装社区版」这种把人引到错包上的提示。
构建现在对 `warned > 0` 直接失败，所以这个类别暂时是空的。

> 2026-12 做过一轮去冗余重构（删死代码、发行包从 3.16 MB 瘦到约 2.0 MB、验证体系去掉
> 与汇总层逐字重复的重跑层），行为契约（补丁 / op / 工具 / 页签）逐项对账未变。
> 过程留痕不进公开仓库，见 Git 历史。

---

## 验收

```bash
node scripts/verify.mjs
```

全部 73 组都写在 `scripts/verify.mjs` 里，下面只是**节选**（挑读者最可能踩的几条）。

**没有 DSH 的机器**（第三方复核、CI、别的操作系统）加 `--no-host`：

```bash
node scripts/verify.mjs --no-host
```

宿主相关的 4 组（[3] 宿主定位 / [4] 补丁状态 / [5] 锚点预演 / [6] 入口加载）会明确报
「不适用（--no-host）」并**单独计数**，不占「不适用」的总额度；其余组照跑 ——
产物完整性、契约、补丁表、文档对账都不依赖宿主。

| # | 检查 | 失败意味着 |
| :--- | :--- | :--- |
| 1 | 补丁表 / 围栏 / 入口可 import | 包结构坏了 |
| 2 | 98 条、自有 10 条、id 无重复 | 补丁表被改坏 |
| 3 | 真实宿主 `--status` 能定位 `@deepseek-ai` 根 | 宿主路径变了 |
| 4 | 自有 10 条出现在状态里 | 补丁没接进汇总入口 |
| 5 | 每条自有补丁的锚点在宿主上恰好命中 1 次 | 宿主升级后锚点失效 |
| 6 | 插件入口在 DSH 解析上下文下加载成功 | 导出形状变了 |
| 7 | 在线更新通道（tag 白名单 / 版本比较 / 资产名 / 坐标残留） | 面板升级会失效 |
| 8 | `cordis.patch.yml` 插件名与包名一致 | bundle 会被静默跳过 |
| 26 | 文档数字 vs 代码复算（442 / 98 / 74 / 14 / 10） | 文档开始说谎 |
| 28 | op 契约（两家上游并集 88 vs 产物 114） | 上游能力面漏移植或 UI 写错 op 名 |
| 32 | 文档与产物一致性（页签数 / 分组数 / 自有补丁清单 / 悬空文件引用） | README 描述的东西产物里没有 |
| 33 | 回归测试汇总（62 个 `test-*.mjs` 一起跑） | 行为坏了而验收照样绿 |
| 34 | `engines.node` 与代码里 `node:sqlite` 的 import 对齐 | 声明支持的 Node 版本装下去会直接崩 |
| 46 | 变异故障注入（107 条变异全部被检出） | 回归脚本被改坏都没人发现，验收空转 |
| 47 | 行为归属 + **逐组断言下限** | 某组断言被掏空但总量还够、或用注释把计数凑齐 |
| 48 | 变异认领覆盖（每个行为组、每条回归脚本都有变异守护） | 某条修复实际上没有任何验收组认领 |
| 49 | 构建输入单源（`build-inputs.mjs` 只有一份清单） | 清单被抄第二份（单/双引号/拼接都算） |
| 60 | 每脚本断言数棘轮 | 某个测试的断言被删 |
| 61 | 断言形态（倒置 / 多余实参 / 弱断言 / 源文本 / 空壳 / throw 白名单） | 写了断言但它不测任何东西 |
| 62 | 编辑进产物（442 条锚点编辑逐条核对） | 加了编辑、构建却没应用 |
| 63 | 在线更新跟随 GitHub Latest，手动检查强刷 | 列表旧缓存或最大 semver 冒充最新版 |

**[33] 存在的原因**：在 [33] 之前，验收只查结构，没有一组会跑 `test-*.mjs`。于是「verify 全绿」和「行为没坏」是两件事 —— 有人把 `dispatch` 改坏，只要不碰验收断言就照样绿。全量跑一遍只要几分钟，没有理由不跑。

全部只读，不写宿主、不改状态。

**三层断言棘轮的关系**（各管一件事，谁也不能替代谁）：

| 层 | 管什么 | 基线文件 |
| --- | --- | --- |
| [60] 断言基线 | 每个回归脚本跑出了多少条断言 | `assertion-baseline.json` |
| [61] 断言形态 | 源码里的断言是不是真在测东西 | `assertion-intent-baseline.json` |
| [47] 逐组棘轮 | `verify.mjs` 自己的每一组有多少断言 | `group-assertions-baseline.json` |

三份基线的缩减出口都是 `--update --allow-shrink`（[60]/[61]）或 `--update-groups --allow-shrink`（[47]），
且**只在其它判定全绿时才落盘** —— 红着跑一次 `--update` 不会把当轮的缩减固化成新基线。

---

## 目录结构

```
vendor/community/          上游基座，原样副本，构建时只读
vendor/safe/               移植来源，原样副本，只用于比对
overlay/files/             新增文件（覆盖进产物）
  ├─ lib/patches/overlay.mjs   自有补丁表 #201–#211
  ├─ lib/subagent-fence.js     叶子节点围栏
  ├─ lib/redteam/              team-board-views.js 等移植模块
  ├─ skills/redteam/           技能库（40 个 .md）
  └─ NOTICE-PLUS.md            署名与逐文件改动记录
overlay/snippets/          注入产物的长段代码（页签、图表、报告渲染…）
overlay/edits.mjs          442 条锚点编辑清单
overlay/repo.json          仓库坐标 + 本仓库修订号
scripts/build.mjs          vendor + overlay → dist → tgz
scripts/verify.mjs         73 组只读验收
scripts/check-rebuild.mjs  克隆重建一致性（发布前跑一次）
scripts/test-*.mjs         62 个行为回归（被 verify [33] 汇总执行）
scripts/build-cve-db.mjs   NVD + KEV + EPSS → 本机 CVE 底库
scripts/sync-upstream.sh   上游升级：换 vendor → 重放 → 重建 → 验收
```

`docs/` 是开发期维护文档（移植判定、宿主兼容报告、发布手册、许可与署名合规清单），
**只在本机保留**：不进公开仓库，也不随发行物分发（见 `.gitignore` 的 `/docs/`）。
因此 README 里不引用任何 `docs/` 内的文件名 —— 那对读者是死链。

---

## 许可与署名

本仓库是**独立变体**，与两个上游的作者均无隶属关系，也未获得他们的背书。

| 来源 | 许可 | 义务 |
| :--- | :--- | :--- |
| `vendor/community/` · dsh-purge Community（当前 vendor 快照） | MIT | 保留版权 + 许可全文 + NOTICE |
| `vendor/safe/` · dsh-purge safe（当前 vendor 快照） | Apache-2.0 | 保留许可 + NOTICE + **逐文件标注改动** + 不暗示背书 |
| redteam 模块 | MIT | 保留版权声明 |
| 历史上游 `dsh-purge` 1.1.71 | MIT | 经 community 的 NOTICE 继承 |

Apache-2.0 §4(b) 的**逐文件改动记录**在包内 `NOTICE-PLUS.md` 第 2 节（随发行物分发）；绝不能删的文件清单与每次升级后要复查的五项，在开发期维护文档中留档，不随仓库发布。

---

## 常见问题

**装完面板显示「未运行 / 包不可用」，提示 `cannot resolve profile bundle`？**
`node_modules/` 里的目录名必须等于包名 `dsh-purge-plus`，且 `dsh.profile.bundles` 里也必须是这个名字。改名后重启 DSH。

**补丁显示 `pending`？**
没应用过，不是锚点问题。打开插件面板点 **应用**，或 `node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply`。

**补丁显示 `drift`？**
宿主升级后锚点对不上了。跑 `node scripts/verify.mjs`，第 [5] 组会指出是哪一条、哪个文件。

**面板「检查更新」说已是最新？**
确认仓库是**公开**的 —— 插件是匿名拉 GitHub API 的，私有仓库一律 404。

**装完没有任何报错，但补丁一条都没打上？**
先看 `cordis.patch.yml` 的 `name:` 是否等于 `dsh-purge-plus`。名字对不上时宿主会**静默跳过整个 bundle**，面板只会显示「未运行」。

---

## 致谢

- **[dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge)**（community 线）—— 提供了本项目的基座、补丁引擎与运维层
- **[dsh-purge-safe](https://github.com/CallMeGuLab/dsh-purge-safe)** —— 提供了遥测关闭、Session Log 移除、子代理权限继承、任务板与情报层的原始设计与实现
- **[deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)** —— 宿主本身

<div align="center">
<sub>本仓库不是官方项目。使用前请确认你拥有或已获得授权。</sub>
</div>
