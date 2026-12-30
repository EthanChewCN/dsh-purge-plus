/**
 * dsh-purge-safe 演练台自举（host 半侧）
 *
 * 资产库、工具、预设、技能都在本插件目录内。本文件负责：
 *   1. 首次把 `presets/redteam` 落到 `$DSH_HOME/.agent-presets/redteam/`
 *   2. 随包技能落到 `$DSH_HOME/redteam/skills`，预设用 `dshHomePath` 指向它
 *   3. 已有用户预设时只修失效路径 / 旧包名，不整份覆盖
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readPresetDefinition } from './preset-composition.js'
import { installTeamMode } from './team-mode.js'
import { clearOwnedSelectedDefault } from '../preset-default.js'

/** Cordis 插件名。 */
export const name = 'dsh-purge-safe-redteam'

/** 与梁神一致：不硬依赖 agentPresets，就绪后软取并声明。 */
export const inject = []

/** 模式下拉里的预设 id（目录名 / registry id）。 */
const REDTEAM_PRESET_ID = 'redteam'

/**
 * 执行角色的预设（`redteam-worker` 系列）。
 *
 * 为什么是独立预设：DSH 0.2.1 起 `dsh-tool-subagent` 不再接受 `persona` /
 * `toolFilter`（写了会在 apply() 直接抛错），子会话的人设与工具集必须由一个
 * 独立 Agent Preset 提供，再用主预设的 `tool-subagent.agentPreset` 选中。
 *
 * `id` 是注册进 registry 的 id，`profile` 是传给 `dsh-purge-safe/redteam/tools`
 * 的裁剪开关（见 tools.js 的 PROFILE_EXCLUDES）。`profile: ''` = 不裁剪（全工具）。
 *
 * 顺序即 registry 里的注册顺序，也决定模式下拉里的展示顺序。
 *
 * `label` / `profile` 与 `desc` 是**权威副本**：`_tools/gen-workers.mjs` 的 `ROLES`
 * 表也各持一份（那份是「提取上游时」用的）。两张表必须一致 —— 由
 * `test/redteam-core.mjs` 断言渲染结果守住漂移，不靠 import 互相耦合
 * （本模块刻意不引 `store-core.js`：那会经 `tools.js` 把 `node:sqlite` 拉进加载链）。
 *
 * `label` 的取值规则是 `ROLE_TITLES[profile] + '执行角色'`（基座特例为「执行角色」），
 * 权威源是 `lib/redteam/store-core.js` 的 `ROLE_TITLES`。
 */
/* 执行角色预设表 —— 运行期的**唯一权威源**。
   `order` 必须在这里：它被 `renderWorkerPreset` 写进 `preset.yml`，而
   `preset-composition.js:376` 对 `order` 有硬校验（非 number 直接抛
   `CompositionError`），所以缺字段会让整份预设注册失败。
   顺序 90–96 与上游 `cordis.patch.yml` 的 7 个 `preset-*` 块一致；
   `_tools/gen-workers.mjs` 的 ROLES 表是它的开发期对照副本，漂移由
   test/redteam-core.mjs 守住。 */
const WORKER_PRESETS = [
  { id: 'redteam-worker', dir: 'worker', title: '红队执行角色', label: '执行角色', profile: '', order: 90,
    desc: '红队主会话派活时自动选用的执行角色预设（信息收集 / 资产梳理 / 漏洞发现 / 漏洞利用 / 内网信息收集 / 内网渗透）。不含任何委派工具，请不要手动选择。' },
  { id: 'redteam-worker-recon', dir: 'worker-recon', title: '红队执行角色 · 信息收集', label: '信息收集执行角色', profile: 'recon', order: 91,
    desc: '红队主会话派活时自动选用的信息收集执行预设（按角色裁剪工具），请不要手动选择。' },
  { id: 'redteam-worker-assess', dir: 'worker-assess', title: '红队执行角色 · 资产梳理', label: '资产梳理执行角色', profile: 'assess', order: 92,
    desc: '红队主会话派活时自动选用的资产梳理执行预设（按角色裁剪工具），请不要手动选择。' },
  { id: 'redteam-worker-vuln-scan', dir: 'worker-vuln-scan', title: '红队执行角色 · 漏洞发现', label: '漏洞发现执行角色', profile: 'vuln-scan', order: 93,
    desc: '红队主会话派活时自动选用的漏洞发现执行预设（按角色裁剪工具），请不要手动选择。' },
  { id: 'redteam-worker-exploit', dir: 'worker-exploit', title: '红队执行角色 · 漏洞利用', label: '漏洞利用执行角色', profile: 'exploit', order: 94,
    desc: '红队主会话派活时自动选用的漏洞利用执行预设（按角色裁剪工具），请不要手动选择。' },
  { id: 'redteam-worker-internal-recon', dir: 'worker-internal-recon', title: '红队执行角色 · 内网信息收集', label: '内网信息收集执行角色', profile: 'internal-recon', order: 95,
    desc: '红队主会话派活时自动选用的内网信息收集执行预设（按角色裁剪工具），请不要手动选择。' },
  { id: 'redteam-worker-internal', dir: 'worker-internal', title: '红队执行角色 · 内网渗透', label: '内网渗透执行角色', profile: 'internal', order: 96,
    desc: '红队主会话派活时自动选用的内网渗透执行预设（按角色裁剪工具），请不要手动选择。' },
]

/* 模板里的整行占位标记（`presets/redteam/workers/_template/agent.cordis.yml`）。 */
const WORKER_LABEL_MARK = '{{WORKER_LABEL}}'
const WORKER_PROFILE_MARK = '{{WORKER_PROFILE_BLOCK}}'

/* 导出给回归测试用：测试直接遍历运行期那张表，避免在测试里再抄一份。
   表被改动而渲染逻辑没跟上时，测试会立刻报出。 */
export { WORKER_PRESETS }

/** 插件根目录（lib/redteam → 上两级）。 */
export function packagePaths() {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  return {
    root,
    presets: join(root, 'presets'),
    presetDir: join(root, 'presets', 'redteam'),
    /* 执行角色预设源目录（每个子目录一份 agent.cordis.yml + preset.yml）。 */
    workerPresetDir: join(root, 'presets', 'redteam', 'workers'),
    skills: join(root, 'skills', 'redteam'),
    setupScript: join(root, 'scripts', 'redteam-setup.sh'),
  }
}

/** `$DSH_HOME` 可能是插件 env，也可能是 `homedir()/.dsh`。两边都在就都修。 */
function dshHomeCandidates() {
  const out = []
  const push = (p) => {
    if (!p) return
    const n = String(p).replace(/[\\/]+$/, '')
    if (!n || !existsSync(n)) return
    const key = n.replace(/\\/g, '/').toLowerCase()
    if (out.some((x) => x.replace(/\\/g, '/').toLowerCase() === key)) return
    out.push(n)
  }
  push(process.env.DSH_HOME)
  push(join(homedir(), '.dsh'))
  return out
}

/** 环境数据目录（与 store/tools 用的同一份约定）。 */
export function redteamDataDir() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'redteam')
}

/**
 * 把随包分发的环境安装脚本落到 `$DSH_HOME/redteam/setup.sh`。
 *
 * 市场包用户装完只有 node_modules，仓库不在盘上；预检若只说"从仓库取脚本"，
 * 用户拿不到脚本、首次引导就断了。所以脚本随包走，启动时落一份可执行的副本。
 * 语义：目标不存在 → 装；已存在但内容不同 → 覆盖（脚本无用户可改状态）；
 *       内容相同 → 不动（避免每次启动都写盘）。
 *
 * @returns `{ action: 'installed'|'updated'|'kept'|'missing', path }`
 */
export function installSetupScript() {
  const paths = packagePaths()
  const primary = join(redteamDataDir(), 'setup.sh')
  if (!existsSync(paths.setupScript)) return { action: 'missing', path: primary }
  let wanted
  try {
    wanted = readFileSync(paths.setupScript, 'utf8')
  } catch {
    return { action: 'missing', path: primary }
  }
  const writeOne = (target) => {
    mkdirSync(dirname(target), { recursive: true })
    if (existsSync(target)) {
      let current
      try { current = readFileSync(target, 'utf8') } catch { current = '' }
      if (current === wanted) {
        try { chmodSync(target, 0o755) } catch { /* 忽略 */ }
        return 'kept'
      }
      writeFileSync(target, wanted, { encoding: 'utf8', mode: 0o755 })
      return 'updated'
    }
    writeFileSync(target, wanted, { encoding: 'utf8', mode: 0o755 })
    return 'installed'
  }
  try {
    const homes = dshHomeCandidates()
    const targets = homes.length
      ? homes.map((home) => join(home, 'redteam', 'setup.sh'))
      : [primary]
    let action = 'kept'
    for (const target of targets) {
      const one = writeOne(target)
      if (one === 'installed' && action === 'kept') action = 'installed'
      if (one === 'updated') action = 'updated'
    }
    return { action, path: primary }
  } catch (error) {
    return { action: 'missing', path: primary, error: error && error.message ? error.message : String(error) }
  }
}

/** 用户 preset 根（与 dsh-agent-presets 的 USER_PRESET_DIR 保持一致）。 */
export function userPresetRoot() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, '.agent-presets')
}

/**
 * 预设模板里技能目录的占位符（build.mjs 写进打包预设，落地时才替换）。
 * 扩展名等都不允许写成别的形式，否则替换会漏。
 */
const SKILLS_PLACEHOLDER = '{{REDTEAM_SKILLS_DIR}}'

/** customSkillDirs 里"像本包 skills/ 目录"的那一行（老的绝对路径 / 占位符都算）。 */
function isSkillsDirLine(line) {
  const text = line.trim().replace(/^-\s*/, '')
  if (text === SKILLS_PLACEHOLDER) return true
  return /[/\\](dsh-redteam-mode|redteam-bundle)[/\\]skills\/?$/.test(text)
    || /[/\\]vendor[/\\]redteam[/\\]skills\/?$/.test(text)
    || /[/\\]skills[/\\]redteam\/?$/.test(text)
}

/** 预设里随包技能那一行。加载时按当前 DSH_HOME 解析，不写本机绝对路径。 */
const BUNDLED_SKILLS_EXPR = "!!js dshHomePath('redteam/skills')"

/**
 * 把占位符或写死的本机路径改成 `dshHomePath('redteam/skills')`。
 *
 * 占位符留在 YAML 里会被解析成对象，整个预设挂不上。写死
 * `profiles/desktop/node_modules/...` 又只在这一台桌面安装上成立，
 * Web、另一台机器、换过安装位置都会指空。技能文件由 installBundledSkills
 * 放到 `$DSH_HOME/redteam/skills`。
 */
function renderSkillsDir(text) {
  if (text.includes(SKILLS_PLACEHOLDER)) {
    return { text: text.split(SKILLS_PLACEHOLDER).join(BUNDLED_SKILLS_EXPR), changed: true, reason: 'placeholder' }
  }
  let changed = false
  const out = text.split('\n').map((line) => {
    if (!isSkillsDirLine(line)) return line
    const indent = /^(\s*)/.exec(line)[1]
    const wanted = indent + '- ' + BUNDLED_SKILLS_EXPR
    if (line === wanted) return line
    changed = true
    return wanted
  }).join('\n')
  return { text: out, changed, reason: changed ? 'stale-path' : 'none' }
}

/**
 * 技能同步目标目录（第一个是主目标，其余是"顺手补一份"）。
 *
 * `$DSH_HOME` 有两个可能来源：插件进程的 `process.env.DSH_HOME || homedir()/.dsh`，
 * 与宿主 `dshHomePath()` 解析出的 home。换盘 / 换 profile / `HOME` 为空的机器上两者
 * 会分叉 —— 技能只落到一边，预设指向另一边时就是"装了却列不出来 / 显示不可用"。
 * 所以：主目标必写，另外那个候选 home 只要在本机真实存在就补一份（不凭空造 home）。
 */
function skillSyncTargets() {
  const primary = join(redteamDataDir(), 'skills')
  const dirs = [primary]
  for (const home of dshHomeCandidates()) {
    const dir = join(home, 'redteam', 'skills')
    if (!dirs.includes(dir)) dirs.push(dir)
  }
  return dirs
}

function existingRedteamPresetFiles() {
  return dshHomeCandidates()
    .map((home) => join(home, '.agent-presets', 'redteam', 'agent.cordis.yml'))
    .filter((fp) => existsSync(fp))
}

/**
 * 把包内 `skills/redteam/*.md` 同步到 `$DSH_HOME/redteam/skills`（分叉时两个 home 都放一份）。
 * 同名文件按包内内容覆盖。用户自己的副本在 `$DSH_HOME/skills`，不在这里改。
 */
export function installBundledSkills() {
  const paths = packagePaths()
  const targets = skillSyncTargets()
  if (!existsSync(paths.skills)) return { action: 'missing', path: targets[0], copied: 0 }
  const files = readdirSync(paths.skills).filter((f) => f.endsWith('.md'))
  let copied = 0
  for (const target of targets) {
    mkdirSync(target, { recursive: true })
    for (const file of files) {
      const wanted = readFileSync(join(paths.skills, file))
      const dest = join(target, file)
      let same = false
      try { same = readFileSync(dest).equals(wanted) } catch { same = false }
      if (same) continue
      writeFileSync(dest, wanted)
      if (target === targets[0]) copied += 1
    }
  }
  return { action: copied > 0 ? 'updated' : 'kept', path: targets[0], copied, targets }
}

/** 从独立红队包迁进 dsh-purge-safe 后，预设里的工具行包名要跟着改。 */
function renderToolsPackage(text) {
  const src = String(text || '')
  // 旧包名要全部归一成当前包名。只认 dsh-redteam-mode 时，早期用户副本里的
  // `dsh-purge/redteam/tools` / `dsh-purgee/redteam/tools` 永远解析不到 →
  // redteam-tools 恒 never started → 整份预设 registered-broken →
  // 模式下拉里根本看不到「红队模式」。
  let next = src
  for (const pattern of [
    /dsh-redteam-mode\/tools/g,
    /dsh-purgee\/redteam\/tools/g,
    /dsh-purge\/redteam\/tools/g,
    /dsh-purge\/tools/g,
  ]) {
    next = next.replace(pattern, 'dsh-purge-safe/redteam/tools')
  }
  if (next === src) return { text: src, changed: false }
  return { text: next, changed: true }
}

/**
 * 0.2.2+ 把 `list_agents` 合进 dsh-tool-subagent-control 主入口，
 * `@deepseek-ai/dsh-tool-subagent-control/list-agents` 子路径已不再导出。
 * 老预设留着这一行会让 registry 恒报 never started（list_agents 工具由主包
 * 照常注册，功能不丢），于是整份预设 registered-broken。宿主仍有该子路径时保持原样。
 */
function disableUnavailableListAgents(text) {
  const id = 'tool-subagent-list-agents'
  if (!text.includes(id)) return { text, changed: false }
  let available = false
  try {
    available = hostHasPackage('@deepseek-ai/dsh-tool-subagent-control/list-agents')
  } catch {
    available = false
  }
  if (available) return { text, changed: false }
  return setRowDisabled(text, id, true)
}

/**
 * 0.2.1 `dsh-tool-subagent` 看见 config.toolFilter 就抛错，整份预设 registered-broken。
 * 只剥这个键及其嵌套 allow/deny，其余预设正文不动。
 */
function stripDeprecatedToolFilter(text) {
  const src = String(text || "")
  const nl = src.includes("\r\n") ? "\r\n" : "\n"
  const lines = src.split(/\r?\n/)
  const out = []
  let skipping = -1
  let changed = false
  for (const line of lines) {
    if (skipping >= 0) {
      if (!line.trim()) continue
      const indent = line.match(/^([ \t]*)/)[1].length
      if (indent > skipping) continue
      skipping = -1
    }
    const key = line.match(/^([ \t]*)toolFilter:[ \t]*(?:#.*)?$/)
    if (key) {
      changed = true
      skipping = key[1].length
      continue
    }
    if (/^[ \t]*toolFilter:[ \t]+[^#\s]/.test(line)) {
      changed = true
      continue
    }
    out.push(line)
  }
  if (!changed) return { text: src, changed: false }
  return { text: out.join(nl), changed: true }
}

/** 0.2 子会话一旦另选 Claude，官方身份在原生槽、注入算越狱。只锁 spawn 叶子，不动 fork。 */
function disableSubagentModelSelection(text) {
  const src = String(text || "")
  const idLine = "- id: tool-subagent"
  let next = src
  let changed = false
  let from = 0
  while (from < next.length) {
    const at = next.indexOf(idLine, from)
    if (at < 0) break
    const endId = at + idLine.length
    const ch = next[endId] || "\n"
    if (ch !== "\n" && ch !== "\r" && ch !== " " && ch !== "\t") {
      from = endId
      continue
    }
    const rest = next.slice(endId)
    const endRel = rest.search(/\n[ \t]*- id: /)
    const block = endRel < 0 ? rest : rest.slice(0, endRel)
    if (!/toolName:\s*(?:subagent\b|['"]subagent['"])/.test(block)) {
      from = endId + block.length
      continue
    }
    let patched = block
    if (/modelSelectionSettings:\s*(?:true\b|['"]true['"])/.test(patched)) {
      patched = patched.replace(/modelSelectionSettings:\s*(?:true\b|['"]true['"])/, "modelSelectionSettings: false")
    } else if (!/modelSelectionSettings\s*:/.test(patched)) {
      patched = patched.replace(
        /^([ \t]+)toolName:\s*(?:subagent\b|['"]subagent['"])[^\n]*/m,
        (line, indent) => `${line}\n${indent}modelSelectionSettings: false`,
      )
    }
    if (patched !== block) {
      next = next.slice(0, endId) + patched + next.slice(endId + block.length)
      changed = true
      from = endId + patched.length
      continue
    }
    from = endId + block.length
  }
  return { text: next, changed }
}

/**
 * 红队指挥提示词里"团队任务板 / 等待"这两段。它们跟 Team 开关和 tool-schedule
 * 成对出现：没有共享任务板就别让模型去找 `team_task_*`（工具缺席会踩空），
 * 没有 `wait_agent` 就别叫它阻塞。
 *
 * 按标记补，不整段覆盖：用户在中间插了自己的话也保留。
 */
const TEAM_BOARD_MARK = "## 共享任务板（Agent Teams"
const WAIT_MARK = "## 等待与轮询（不要空转）"
/* 现版本的指纹句。这个字段是 rc.1 才有的 `noProgress`，老文案里一个字都没有，
   所以拿它当"已是新版"的判据最稳。换文案时记得一起换。 */
const WAIT_FRESH_MARK = "noProgress"
const WAIT_SECTION_BLOCK = [
  "      ## 等待与轮询（不要空转）",
  "      只有在**还有子智能体在跑**的时候才等：派完活、手上没有可并行推进的事情，调 `wait_agent`（`timeout_ms` 300000）阻塞等。**没有子智能体在跑就不要等**，直接把结论交给用户。",
  "      判断有没有新输入看 `timedOut`：只有 `timedOut: false` **并且没有 `noProgress` 字段**才是真有新输入。老版本宿主会在没有活跃同伴时立刻返回 `timedOut: false` + `noProgress` —— 那不是消息，是告诉你没人可等，看见它就直接收工，别当成被唤醒。",
  "      它等的只有**进入当前回合**的输入：子智能体消息、子智能体完成通报、以及用户用 steer（打断当前回合）发来的话。**用户普通回车发来的消息是排队到下一回合的，不会打断这个等待** —— 用户按回车之后你还在这里干等，他就只能干看着。",
  "      不要用 `sleep`、不要反复 `list_agents` 轮询、不要自己编一段文字发给用户当作\"进度\"。",
  "      **最多等 2 次**（合计不超过约 10 分钟）：第二次仍然没等到就收工写清\"当前卡在哪、等什么资源、下一步打算\"，把控制权交回用户。",
].join("\n")
const TEAM_BOARD_BLOCK = [
  "",
  "      ## 共享任务板（Agent Teams，红队默认开启）",
  "      本会话的团队协作已经开启，你可以用 `team_task_create` / `team_task_list` / `team_task_get` / `team_task_update` 维护一张共享任务板。",
  "      **建卡不等于派活**：任务板只是协调台账，`team_task_create` 建出来的卡没人会自动开工；真要干活必须另调 `subagent` 派下去。**顺序固定：先建卡 → 再 `subagent` 派活 → 打开时用 `team_task_update` 标 in_progress → 子智能体回报核对后标 completed。**",
  "      用途限定为\"让自己不丢活\"，不要把它当代替派活的手段：",
  "      - 开工前把用户给的目标拆成 3–8 张卡（subject 写\"做什么\"，description 写范围 + 验收标准 + 允许的资产层级）。",
  "      - `write_scopes` 只是给协作者的提示，**不是锁**；红队同一时刻至多 3 个执行体，真冲突由你用 `redteam_agent_slot` 的顺序挡。",
  "      - **任务 id 由宿主生成，形如 `task-1`、`task-2`**（不是纯数字 `1`）。`blocked_by` / `team_task_update` 的 `task_id` 都必须原样用建卡返回的 id；传 `\"1\"` 会被宿主拒绝并报 `blocker task \"1\" not found`。",
  "      - 卡的状态必须与真实进度一致：子智能体没回报就别标 completed，被阻塞就写 `blocked_by`。",
  "      - 一次只推进一两张卡，不要一次建 30 张然后挨个点完成。",
  "",
  WAIT_SECTION_BLOCK,
].join("\n")
/* 插在角色索引之前：用户预设可能是老版本正文，所以留多个锚点按顺序试。 */
const TEAM_BOARD_ANCHORS = [
  "## 六个角色",
  "## 按用户输入决定怎么开工",
  "## 并发硬约束",
  "## 指挥职责",
]

function insertTeamBoardGuidance(text) {
  const src = String(text || "")
  if (src.includes(TEAM_BOARD_MARK)) return { text: src, changed: false }
  for (const anchor of TEAM_BOARD_ANCHORS) {
    const at = src.indexOf(anchor)
    if (at < 0) continue
    /* 锚点所在行的缩进就是段落缩进，块内统一用它。 */
    const lineStart = src.lastIndexOf("\n", at - 1) + 1
    const indent = src.slice(lineStart, at)
    const block = indent ? TEAM_BOARD_BLOCK.split("\n      ").join("\n" + indent) : TEAM_BOARD_BLOCK
    /* 锚点前面本来可能已经有一个空行；再拼 "\n\n" 就成了三连空行。
       所以先把前面的空行剥光，再统一补两行。 */
    const head = src.slice(0, lineStart).replace(/(?:\r?\n[ \t]*)+$/, "")
    const body = block.replace(/^\n+/, "").trimEnd()
    return { text: head + "\n\n" + body + "\n\n" + src.slice(lineStart), changed: true }
  }
  return { text: src, changed: false }
}

/**
 * 修之前写错的"等待"段。
 *
 * 早期版本在提示词里说 `wait_agent` 会等"用户发话"——错的。宿主 0.2.2-rc.5 的
 * waitForInput 只看 `agent.inbox.nextStep`；用户普通回车走 prompt(mode:"queue")
 * → followup → `next-turn`，根本不进 nextStep。只有子智能体消息、完成通报、
 * 和用户主动 steer 才会唤醒它。模型照着错的写就会以为用户会把自己叫醒，
 * 于是无限等下去。所以按段落指纹重写，只换这一段，别的不动。
 */
function fixStaleWaitGuidance(text) {
  const src = String(text || "")
  if (!src.includes(WAIT_MARK)) return { text: src, changed: false }
  if (src.includes(WAIT_FRESH_MARK)) return { text: src, changed: false }
  const at = src.indexOf(WAIT_MARK)
  const lineStart = src.lastIndexOf("\n", at - 1) + 1
  const indent = src.slice(lineStart, at)
  /* 段落边界：下一行空行，或者下一个同级标题。 */
  const lines = src.slice(lineStart).split("\n")
  let end = lines.length
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.trim()) { end = i; break }
    if (line.trimStart().startsWith("## ")) { end = i; break }
  }
  const block = indent ? WAIT_SECTION_BLOCK.split("\n      ").join("\n" + indent) : WAIT_SECTION_BLOCK
  const tail = src.slice(lineStart + lines.slice(0, end).join("\n").length)
  return { text: src.slice(0, lineStart) + block + tail, changed: true }
}

/**
 * 自愈：指挥职责标题 + 在 Agent Teams profile 下强制重新启用 classic subagent。
 * 顺手剥掉 0.2.1 已废弃的 toolFilter。不整份覆盖用户预设。
 */
function repairDelegation(text) {
  let next = String(text || "")
  let delegationChanged = false
  if (next.includes("## 你是谁、你不做什么")) {
    next = next.split("## 你是谁、你不做什么").join("## 指挥职责（硬约束）")
    delegationChanged = true
  }
  const mark = "**必须用原生 `subagent` 工具派活**"
  if (next.includes("## 指挥职责") && !next.includes(mark)) {
    const needle = "`redteam_session_info`。"
    const at = next.indexOf(needle)
    if (at >= 0) {
      next =
        next.slice(0, at + needle.length) +
        "\n      " + mark +
        "；不要改用 Agent Teams 的 `spawn_teammate`（红队角色稿 / 并发闸门 / 叶子约束都挂在 `subagent` 路径上）。" +
        next.slice(at + needle.length)
      delegationChanged = true
    }
  }
  /*
   * 这四行必须启着（红队派活挂在 tool-subagent 路径上）。
   * `tool-subagent-list-agents` 例外：它的去留由 disableUnavailableListAgents 按
   * 宿主是否导出该子路径决定。放在这里强制启、再被下一段强制关，会让
   * delegationChanged 每次启动都为 true —— 文件内容虽然一样，但每轮都要重写一次盘
   * 并打一条 "repaired" 日志，看起来像一直在修东西。
   */
  for (const id of [
    "tool-subagent-control",
    "tool-subagent",
    "tool-subagent-fork",
  ]) {
    const idLine = `- id: ${id}`
    let from = 0
    while (from < next.length) {
      const at = next.indexOf(idLine, from)
      if (at < 0) break
      const endId = at + idLine.length
      const ch = next[endId] || "\n"
      // 避免 tool-subagent 误匹配 tool-subagent-control / fork / codex
      if (ch !== "\n" && ch !== "\r" && ch !== " " && ch !== "\t") {
        from = endId
        continue
      }
      const after = endId
      const rest = next.slice(after)
      const endRel = rest.search(/\n[ \t]*- id: /)
      const block = endRel < 0 ? rest : rest.slice(0, endRel)
      if (/disabled:\s*false/.test(block)) break
      if (/disabled:\s*true/.test(block)) {
        const patched = block.replace(/disabled:\s*true/, "disabled: false")
        next = next.slice(0, after) + patched + next.slice(after + block.length)
        delegationChanged = true
        break
      }
      const indentMatch = /\n([ \t]+)name:/.exec(block)
      const indent = indentMatch ? indentMatch[1] : "      "
      next = next.slice(0, after) + `\n${indent}disabled: false` + next.slice(after)
      delegationChanged = true
      break
    }
  }
  const stripped = stripDeprecatedToolFilter(next)
  if (stripped.changed) next = stripped.text
  const locked = disableSubagentModelSelection(next)
  if (locked.changed) next = locked.text
  const composition = repairComposition(next)
  if (composition.changed) next = composition.text
  const listAgents = disableUnavailableListAgents(next)
  if (listAgents.changed) next = listAgents.text
  const teamBoard = insertTeamBoardGuidance(next)
  if (teamBoard.changed) next = teamBoard.text
  /* 已部署的预设里已有任务板那段，insertTeamBoardGuidance 会直接跳过；
     里面的等待段还可能是错的旧文案，单独再修一次。 */
  const staleWait = fixStaleWaitGuidance(next)
  if (staleWait.changed) next = staleWait.text
  return {
    text: next,
    changed: delegationChanged || stripped.changed || locked.changed || composition.changed
      || listAgents.changed || teamBoard.changed || staleWait.changed,
    delegationChanged,
    strippedToolFilter: stripped.changed,
    lockedModelSelection: locked.changed,
    compositionChanged: composition.workflowChanged,
    scheduleInserted: composition.scheduleInserted,
    teamBoardInserted: teamBoard.changed,
    waitGuidanceFixed: staleWait.changed,
    listAgentsDisabled: listAgents.changed,
  }
}

function addRequireCandidate(list, pkg) {
  if (!pkg) return
  const norm = String(pkg).replace(/\\/g, '/')
  if (!list.includes(norm)) list.push(norm)
}

function hostRequireCandidates() {
  const list = []
  try {
    considerBinRequire(list, process.argv[1])
  } catch { /* ignore */ }
  for (const home of dshHomeCandidates()) {
    addRequireCandidate(list, join(home, 'package.json'))
    for (const profile of ['web', 'desktop', 'default', 'headless']) {
      addRequireCandidate(list, join(home, 'profiles', profile, 'package.json'))
      addRequireCandidate(list, join(home, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
    }
  }
  addRequireCandidate(list, join('D:', 'DeepSeek Harness', 'npm-global', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  addRequireCandidate(list, join('D:', 'DeepseekHarnessDesktop', 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  return list
}

function considerBinRequire(list, bin) {
  if (!bin) return
  let text = String(bin).replace(/\\/g, '/')
  try { text = realpathSync(bin).replace(/\\/g, '/') } catch { /* 解析不了就用原路径 */ }
  const needle = '/node_modules/@deepseek-ai/dsh/'
  const at = text.lastIndexOf(needle)
  if (at >= 0) addRequireCandidate(list, `${text.slice(0, at + needle.length - 1)}/package.json`)
  const nm = text.lastIndexOf('/node_modules/')
  if (nm >= 0) addRequireCandidate(list, join(text.slice(0, nm), 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  const dir = dirname(text)
  addRequireCandidate(list, join(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  addRequireCandidate(list, join(dir, '..', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
}

function hostHasPackage(id) {
  for (const pkg of hostRequireCandidates()) {
    try {
      if (!pkg || !existsSync(pkg)) continue
      createRequire(pkg).resolve(id)
      return true
    } catch { /* try next */ }
  }
  try {
    createRequire(import.meta.url).resolve(id)
    return true
  } catch {
    return false
  }
}

let workflowCapCtx = null

/**
 * 红队组合里的 workflow 行一旦缺包 / 缺 ptcRuntime，Cordis 会一直 pending。
 * 宿主 registry.list() 会等每一个预设的 mount，于是标准/PTC/极简也会从下拉里消失。
 */
function detectWorkflowCaps() {
  const ptc = hostHasPackage('@deepseek-ai/dsh-workflow-ptc')
  const runtimePkg = hostHasPackage('@deepseek-ai/dsh-ptc-runtime-node')
    || hostHasPackage('@deepseek-ai/dsh-ptc-runtime')
  const worker = hostHasPackage('@deepseek-ai/dsh-workflow-worker-thread')
  const tool = hostHasPackage('@deepseek-ai/dsh-tool-workflow')
  let runtimeLive = null
  const ctx = workflowCapCtx
  if (ctx && typeof ctx.get === 'function') {
    try { runtimeLive = ctx.get('ptcRuntime') != null } catch { runtimeLive = false }
  }
  const ptcOk = ptc && (runtimeLive === true || (runtimeLive === null && runtimePkg))
  const engine = ptcOk ? 'ptc' : worker ? 'worker' : 'none'
  return {
    ptc: engine === 'ptc',
    worker: engine === 'worker',
    tool: engine !== 'none' && tool,
  }
}

function rowBlockBounds(text, id, from = 0) {
  const idLine = `- id: ${id}`
  const at = text.indexOf(idLine, from)
  if (at < 0) return null
  const endId = at + idLine.length
  const ch = text[endId] || '\n'
  if (ch !== '\n' && ch !== '\r' && ch !== ' ' && ch !== '\t') {
    return rowBlockBounds(text, id, endId)
  }
  const rest = text.slice(endId)
  const endRel = rest.search(/\n[ \t]*- id: /)
  const block = endRel < 0 ? rest : rest.slice(0, endRel)
  return { at, endId, block }
}

function setRowDisabled(text, id, disabled) {
  const hit = rowBlockBounds(text, id)
  if (!hit) return { text, changed: false }
  const want = disabled ? 'true' : 'false'
  if (new RegExp(`disabled:\\s*${want}\\b`).test(hit.block)) return { text, changed: false }
  let patched = hit.block
  if (/disabled:\s*(true|false)/.test(patched)) {
    patched = patched.replace(/disabled:\s*(true|false)/, `disabled: ${want}`)
  } else {
    const indentMatch = /\n([ \t]+)name:/.exec(patched)
    const indent = indentMatch ? indentMatch[1] : '      '
    if (/name:/.test(patched)) {
      patched = patched.replace(
        /(name:\s*'[^']+'[^\n]*)/,
        `$1\n${indent}disabled: ${want}`,
      )
    } else {
      patched = `\n${indent}disabled: ${want}` + patched
    }
  }
  if (patched === hit.block) return { text, changed: false }
  return {
    text: text.slice(0, hit.endId) + patched + text.slice(hit.endId + hit.block.length),
    changed: true,
  }
}

function readWorkflowPtcFromTemplate() {
  let template = ''
  try {
    template = readFileSync(join(packagePaths().presetDir, 'agent.cordis.yml'), 'utf8')
  } catch {
    return ''
  }
  const start = template.indexOf('    - id: workflow-ptc')
  if (start < 0) return ''
  const rest = template.slice(start)
  const next = rest.slice(1).search(/\n    - id: /)
  return (next < 0 ? rest : rest.slice(0, next + 1)).trimEnd()
}

function insertWorkflowPtcInGroup(text) {
  if (/\bid:\s*workflow-ptc\b/.test(text)) return { text, changed: false }
  const block = readWorkflowPtcFromTemplate()
  if (!block) return { text, changed: false }
  const needle = '- id: tool-workflow'
  const at = text.indexOf(needle)
  if (at < 0) return { text, changed: false }
  const lineStart = text.lastIndexOf('\n', at - 1) + 1
  const rendered = block.endsWith('\n') ? block : `${block}\n`
  return {
    text: `${text.slice(0, lineStart)}${rendered}\n${text.slice(lineStart)}`,
    changed: true,
  }
}

/** 清理旧版误写进 preset.yml 的 Cordis 工具行。preset.yml 只允许显示元数据。 */
export function sanitizePresetMetadata(text) {
  const src = String(text || '')
  const lines = src.split(/\r?\n/)
  const out = []
  let changed = false
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*- id: tool-schedule\s*$/.test(lines[i])) {
      out.push(lines[i])
      continue
    }
    changed = true
    while (out.length > 0 && (/^\s*$/.test(out.at(-1)) || /^\s*#.*(?:定时提醒|子会话调用)/.test(out.at(-1)))) out.pop()
    while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) i += 1
  }
  return { text: out.join('\n').replace(/\s+$/, '') + '\n', changed }
}

/**
 * 红队要排程工具。宿主 web 层常驻 dsh-schedule 服务，模型侧四个工具行由预设挂载；
 * 官方 standard / cordis / ptc 预设都有，红队原来没有 —— 结果是"官方能排程、红队不能"。
 *
 * 这里只在**缺行时补一行**，不覆盖用户已有配置（用户可能自己调过顺序或加了 config）。
 * 放的位置：`tool-ask-user` 之前，和模型面工具归在一起。找不到锚点就 append 到末尾，
 * 反正 cordis 的 row 顺序不带加载语义。
 */
const SCHEDULE_ROW_MARK = '- id: tool-schedule'
const SCHEDULE_ROW_BLOCK = [
  '',
  '# 定时提醒（官方 dsh-tool-schedule）：schedule_create / list / view / edit。',
  '# 子会话调用会被宿主拒绝（只有指挥根会话能排程），符合红队分工。',
  '- id: tool-schedule',
  "  name: '@deepseek-ai/dsh-tool-schedule'",
].join('\n')

function insertScheduleRow(text) {
  const src = String(text || '')
  if (new RegExp(`^[ \\t]*- id: tool-schedule\\b`, 'm').test(src)) return { text: src, changed: false }
  const anchor = '\n- id: tool-ask-user'
  const at = src.indexOf(anchor)
  if (at >= 0) {
    return { text: src.slice(0, at) + '\n' + SCHEDULE_ROW_BLOCK + src.slice(at), changed: true }
  }
  const tail = src.endsWith('\n') ? '' : '\n'
  return { text: src + tail + SCHEDULE_ROW_BLOCK + '\n', changed: true }
}

function repairComposition(text) {
  let next = String(text || '')
  let changed = false
  const caps = detectWorkflowCaps()
  if (caps.ptc) {
    const inserted = insertWorkflowPtcInGroup(next)
    if (inserted.changed) {
      next = inserted.text
      changed = true
    }
  }
  const rows = [
    ['workflow-ptc', !caps.ptc],
    ['workflow-worker-thread', !caps.worker],
    ['tool-workflow', !caps.tool],
    ['tool-ralph', true],
  ]
  for (const [id, disabled] of rows) {
    const patched = setRowDisabled(next, id, disabled)
    if (patched.changed) {
      next = patched.text
      changed = true
    }
  }
  const schedule = insertScheduleRow(next)
  if (schedule.changed) next = schedule.text
  return { text: next, changed: changed || schedule.changed, workflowChanged: changed, scheduleInserted: schedule.changed }
}

/** 包内锚点门相对预设模板的标记，用来给已有用户预设补一行，不整份覆盖。 */
const ANCHOR_ROW_MARK = '- id: anchor-gate'
const ANCHOR_BLOCK_START = '# 锚点门'
const REDTEAM_TOOLS_MARK = '- id: redteam-tools'

function anchorBlockBounds(ymlText) {
  const start = ymlText.indexOf(ANCHOR_BLOCK_START)
  const end = ymlText.indexOf(REDTEAM_TOOLS_MARK)
  if (start === -1 || end === -1 || start >= end) return null
  return { start, end }
}

function readAnchorBlockFromTemplate() {
  let template = ''
  try {
    template = readFileSync(join(packagePaths().presetDir, 'agent.cordis.yml'), 'utf8')
  } catch {
    return null
  }
  const bounds = anchorBlockBounds(template)
  if (!bounds) return null
  return template.slice(bounds.start, bounds.end).trim()
}

/**
 * 锚点门脚本每次用包内副本覆盖（没有用户可改状态）。
 * YAML 里锚点配置块与包内模板不一致时也会替换（bootstrapMaxTokens 等），其余 preset 正文保留。
 * @returns {'inserted'|'updated'|'config-updated'|'kept'|'missing'}
 */
function syncAnchorGate(targetDir) {
  const src = join(packagePaths().presetDir, 'anchor-gate.mjs')
  const dest = join(targetDir, 'anchor-gate.mjs')
  if (!existsSync(src)) return 'missing'
  mkdirSync(targetDir, { recursive: true })
  const wanted = readFileSync(src, 'utf8')
  let current = ''
  try { current = readFileSync(dest, 'utf8') } catch { current = '' }
  let script = 'kept'
  if (current !== wanted) {
    writeFileSync(dest, wanted, 'utf8')
    script = 'updated'
  }
  const presetFile = join(targetDir, 'agent.cordis.yml')
  if (!existsSync(presetFile)) return script
  let text
  try { text = readFileSync(presetFile, 'utf8') } catch { return script }
  const templateBlock = readAnchorBlockFromTemplate()
  if (!templateBlock) return script
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const rendered = templateBlock.replace(/\r\n/g, '\n').replace(/\n/g, nl)

  if (text.includes(ANCHOR_ROW_MARK)) {
    const bounds = anchorBlockBounds(text)
    if (!bounds) return script
    const currentBlock = text.slice(bounds.start, bounds.end).trim()
    if (currentBlock === rendered.trim()) return script
    const next = text.slice(0, bounds.start) + rendered + nl + nl + text.slice(bounds.end)
    writeFileSync(presetFile, next, 'utf8')
    return script === 'updated' ? 'updated' : 'config-updated'
  }

  const at = text.indexOf(REDTEAM_TOOLS_MARK)
  const next = at === -1
    ? text.replace(/\s*$/, '') + nl + nl + rendered + nl
    : text.slice(0, at) + rendered + nl + nl + text.slice(at)
  writeFileSync(presetFile, next, 'utf8')
  return 'inserted'
}

function samePath(a, b) {
  return String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase()
}

function repairPresetMetadataFile(presetDir, log) {
  const fp = join(presetDir, 'preset.yml')
  let text
  try { text = readFileSync(fp, 'utf8') } catch { return false }
  const repaired = sanitizePresetMetadata(text)
  if (!repaired.changed) return false
  writeFileSync(fp, repaired.text, 'utf8')
  log(`${fp}：已移除误写进元数据文件的 tool-schedule 行`)
  return true
}

function repairExistingPresetFile(presetFile, log) {
  let text
  try {
    text = readFileSync(presetFile, 'utf8')
  } catch (error) {
    log(`读取 ${presetFile} 失败：${error && error.message ? error.message : String(error)}`)
    return { action: 'kept', repaired: [] }
  }
  const rendered = renderSkillsDir(text)
  const tools = renderToolsPackage(rendered.text)
  const delegation = repairDelegation(tools.text)
  const notes = []
  if (rendered.changed || tools.changed || delegation.changed) {
    writeFileSync(presetFile, delegation.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n'), 'utf8')
    if (rendered.changed) {
      notes.push(rendered.reason === 'placeholder'
        ? '预设里还留着 ' + SKILLS_PLACEHOLDER + '（会导致整个预设挂载失败），已改为 dshHomePath(\'redteam/skills\')'
        : '预设里的技能目录写成了本机绝对路径，已改为 dshHomePath(\'redteam/skills\')')
    }
    if (tools.changed) notes.push('工具包名已改为 dsh-purge-safe/redteam/tools')
    if (delegation.strippedToolFilter) notes.push('已移除 0.2.1 已废弃的 toolFilter')
    if (delegation.lockedModelSelection) notes.push('子代理已锁成父模型')
    if (delegation.compositionChanged) notes.push('已按本机宿主开关 workflow 引擎（缺包就关掉，避免模式下拉被抽空）')
    if (delegation.scheduleInserted) notes.push('已补上官方定时提醒工具行 tool-schedule（红队原来缺这一行）')
    if (delegation.teamBoardInserted) notes.push('已补上共享任务板 / wait_agent 等待纪律（配合 Team 默认开启）')
    if (delegation.waitGuidanceFixed) notes.push('已修正 wait_agent 等待说明（旧版误称会等用户普通发话；实际只等 next-step 输入）')
    if (delegation.listAgentsDisabled) notes.push('宿主没有 list-agents 子路径，已关掉那行（list_agents 由主包注册，功能不丢）')
    if (delegation.delegationChanged) notes.push('已修复指挥派活约束 / 重新启用 subagent')
    if (notes.length) log(`${presetFile}：${notes.join('；')}`)
  }
  const targetDir = dirname(presetFile)
  const metadata = repairPresetMetadataFile(targetDir, log)
  const anchor = syncAnchorGate(targetDir)
  if (anchor === 'inserted') log(`已把锚点门补进现有预设 ${targetDir}（其余内容保留）`)
  else if (anchor === 'updated') log(`已更新锚点门脚本 ${targetDir}`)
  else if (anchor === 'config-updated') log(`已同步锚点门配置 ${targetDir}`)
  const repaired = [
    rendered.changed ? rendered.reason : null,
    tools.changed ? 'tools-package' : null,
    delegation.strippedToolFilter ? 'toolFilter' : null,
    delegation.lockedModelSelection ? 'model-lock' : null,
    delegation.compositionChanged ? 'composition' : null,
    delegation.scheduleInserted ? 'tool-schedule' : null,
    delegation.teamBoardInserted ? 'team-board-guidance' : null,
    delegation.waitGuidanceFixed ? 'wait-guidance' : null,
    delegation.listAgentsDisabled ? 'list-agents' : null,
    delegation.delegationChanged ? 'delegation' : null,
    metadata ? 'preset-metadata' : null,
    anchor === 'inserted' ? 'anchor-gate' : null,
    anchor === 'updated' ? 'anchor-script' : null,
    anchor === 'config-updated' ? 'anchor-config' : null,
  ].filter(Boolean)
  return { action: repaired.length > 0 ? 'repaired' : 'kept', repaired }
}

function writePresetTemplate(target, log, skillCount, bundledPath) {
  const paths = packagePaths()
  mkdirSync(target, { recursive: true })
  for (const file of readdirSync(paths.presetDir)) {
    if (file === 'workers') continue /* 子目录：执行角色预设，单独落地 */
    const text = readFileSync(join(paths.presetDir, file), 'utf8')
    let rendered = renderToolsPackage(renderSkillsDir(text).text).text
    if (file === 'agent.cordis.yml') rendered = repairDelegation(rendered).text
    if (file === 'preset.yml') rendered = sanitizePresetMetadata(rendered).text
    rendered = rendered.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    writeFileSync(join(target, file), rendered, 'utf8')
  }
  syncAnchorGate(target)
  writeWorkerPresetTemplates(log, skillCount, bundledPath)
  log(`预设已安装到 ${target}（随包技能 ${skillCount} 个，目录 ${bundledPath}）`)
}

/**
 * 由「唯一正文模板 + 角色表」渲染出一份执行角色预设。
 *
 * 7 个执行角色预设的正文**逐字相同**（实测两两真 diff 恰好 1 行：人设首行的角色标签；
 * 除基座外的 6 份另带 `config:/profile:` 两行）。所以源目录只留一份模板
 * （`workers/_template/agent.cordis.yml`），落盘时按角色注入这两处差异。
 *
 * 纯函数：不读不写 `$DSH_HOME`。这样测试可以直接渲染并与黄金参照逐字节比对，
 * 不必真的落盘 —— FR-010 的「语义等价」因此可以用**字节相等**证明。
 *
 * @param role - `WORKER_PRESETS` 里的一项（用 `label` / `title` / `desc` / `profile` / `order`）。
 * @param templateText - 模板原文。
 * @returns `{ agent, preset }` 两份文件的内容。
 */
export function renderWorkerPreset(role, templateText) {
  const profile = String(role.profile ?? '').trim()
  /* `order` 缺了就产出字面量 `order: undefined`，而 preset-composition.js:376
     对 `order` 有硬校验（非 number 抛 CompositionError）—— 整份预设会注册失败。
     所以这里**拒绝**渲染，把缺陷停在源头而不是写进用户目录。 */
  if (!Number.isFinite(role.order)) {
    throw new Error(`worker preset ${role.id ?? role.dir}: order 必须是有限数字，收到 ${String(role.order)}`)
  }
  const rows = []
  for (const line of templateText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    if (line.includes(WORKER_LABEL_MARK)) {
      rows.push(line.split(WORKER_LABEL_MARK).join(role.label))
      continue
    }
    if (line.trim() === WORKER_PROFILE_MARK) {
      /* 空 profile = 基座，不裁剪：整块**移除**，不能留 `profile: ` 空值
         （空串会被当成一个叫空名的档，与「缺省 all」语义不同）。 */
      if (!profile) continue
      const indent = /^(\s*)/.exec(line)[1]
      rows.push(indent + 'config:', indent + '  profile: ' + profile)
      continue
    }
    rows.push(line)
  }
  const agent = rows.join('\n')
  const preset = 'name: ' + role.title + '\ndescription: ' + role.desc + '\norder: ' + role.order + '\n'
  return { agent, preset }
}

/**
 * 落地执行角色预设（`redteam-worker` 系列）。
 *
 * 每个预设一个独立目录：`$DSH_HOME/.agent-presets/<id>/`，里面有
 * `agent.cordis.yml` + `preset.yml`。宿主按目录发现，插件再按 id 注册进 registry。
 *
 * 与主预设一样，只做渲染（技能目录 / 工具包名），不整份覆盖用户已改的副本：
 * 已存在且内容一致 → 不动；内容不同 → 只在「源模板比副本新」时覆盖。
 * 但 worker 预设是插件的内部件（用户不该手改），所以这里采取「源为准」：
 * 只要和源渲染结果不同就覆盖，保证随包升级后角色工具集跟着更新。
 *
 * 缺 `workers/` 源目录时不报错也不阻塞 —— 老包 / 打包裁剪过的包可能没有它，
 * 那就只是没有按角色裁剪的预设，主预设仍能跑（子会话继承父预设）。
 */
function writeWorkerPresetTemplates(log, skillCount, bundledPath) {
  const paths = packagePaths()
  const templatePath = join(paths.workerPresetDir, '_template', 'agent.cordis.yml')
  if (!existsSync(templatePath)) return { action: 'missing', written: 0 }
  const template = readFileSync(templatePath, 'utf8')
  const root = userPresetRoot()
  let written = 0
  for (const preset of WORKER_PRESETS) {
    const { agent, preset: meta } = renderWorkerPreset(preset, template)
    const target = join(root, preset.id)
    mkdirSync(target, { recursive: true })
    for (const [file, text] of [['agent.cordis.yml', agent], ['preset.yml', meta]]) {
      const rendered = renderToolsPackage(renderSkillsDir(text).text).text
        .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      const dest = join(target, file)
      let same = false
      try { same = readFileSync(dest, 'utf8') === rendered } catch { same = false }
      if (same) continue
      writeFileSync(dest, rendered, 'utf8')
      written += 1
    }
  }
  if (written > 0) log(`执行角色预设已安装（${WORKER_PRESETS.length} 个，技能 ${skillCount} 个，目录 ${bundledPath}）`)
  return { action: written > 0 ? 'updated' : 'kept', written }
}

/**
 * 把包内预设落地到用户 preset 根。
 *
 * `$DSH_HOME` 与 `homedir()/.dsh` 会分叉。只修一边，另一边的 toolFilter /
 * modelSelectionSettings 会在下次启动原样复发。已有副本全部就地自愈，
 * 只把完整模板写到当前进程的主 home。
 *
 * @param options - `{ force?: boolean, log?: (msg: string) => void }`
 * @returns `{ action: 'installed'|'kept'|'repaired', dir, skillsDir, skills, repaired? }`
 */
export function installPreset(options = {}) {
  const prevCapCtx = workflowCapCtx
  if (Object.prototype.hasOwnProperty.call(options, 'ctx')) workflowCapCtx = options.ctx || null
  try {
    return installPresetBody(options)
  } finally {
    workflowCapCtx = prevCapCtx
  }
}

function installPresetBody(options = {}) {
  const paths = packagePaths()
  const bundled = installBundledSkills()
  const log = options.log ?? (() => {})
  const skillCount = existsSync(paths.skills)
    ? readdirSync(paths.skills).filter((f) => f.endsWith('.md')).length
    : 0
  const primaryDir = join(userPresetRoot(), 'redteam')
  const primaryFile = join(primaryDir, 'agent.cordis.yml')
  const existing = existingRedteamPresetFiles()
  const uniqueTags = (rows) => [...new Set(rows.flatMap((row) => row.repaired))]

  if (options.force === true) {
    writePresetTemplate(primaryDir, log, skillCount, bundled.path)
    const others = existing
      .filter((fp) => !samePath(fp, primaryFile))
      .map((fp) => repairExistingPresetFile(fp, log))
    const repaired = uniqueTags(others)
    return {
      action: 'installed',
      dir: primaryDir,
      skillsDir: bundled.path,
      skills: skillCount,
      ...(repaired.length ? { repaired: repaired.join('+') } : {}),
    }
  }

  if (existing.length > 0) {
    const rows = existing.map((fp) => repairExistingPresetFile(fp, log))
    if (!existsSync(primaryFile)) {
      writePresetTemplate(primaryDir, log, skillCount, bundled.path)
      const repaired = uniqueTags(rows)
      return {
        action: 'installed',
        dir: primaryDir,
        skillsDir: bundled.path,
        skills: skillCount,
        ...(repaired.length ? { repaired: repaired.join('+') } : {}),
      }
    }
    const repaired = uniqueTags(rows)
    if (repaired.length > 0) {
      return {
        action: 'repaired',
        dir: primaryDir,
        skillsDir: bundled.path,
        skills: skillCount,
        repaired: repaired.join('+'),
      }
    }
    log(`已存在用户自己的预设 ${primaryDir}，保留不动（要覆盖：REDTEAM_PRESET_REFRESH=1 启动一次）`)
    /* 主预设保留用户副本，但执行角色预设是插件内部件（用户不该手改），
       每轮都要落地，否则随包升级后角色工具集会停在旧版。 */
    writeWorkerPresetTemplates(log, skillCount, bundled.path)
    return { action: 'kept', dir: primaryDir, skillsDir: bundled.path, skills: skillCount }
  }

  writePresetTemplate(primaryDir, log, skillCount, bundled.path)
  return { action: 'installed', dir: primaryDir, skillsDir: bundled.path, skills: skillCount }
}

/**
 * @param ctx - 插件上下文。
 */
export function apply(ctx) {
  const paths = packagePaths()
  let result
  try {
    result = installPreset({
      force: process.env.REDTEAM_PRESET_REFRESH === '1',
      log: (msg) => ctx.logger?.info?.('redteam-mode: ' + msg),
      ctx,
    })
  } catch (error) {
    ctx.logger?.error?.('redteam-mode: 预设安装失败：%s', error && error.message ? error.message : String(error))
    result = { action: 'failed', dir: join(userPresetRoot(), 'redteam'), skillsDir: join(redteamDataDir(), 'skills'), skills: 0 }
  }
  let setupResult
  try {
    setupResult = installSetupScript()
  } catch (error) {
    setupResult = { action: 'missing', error: error && error.message ? error.message : String(error) }
  }
  if (setupResult.action === 'installed' || setupResult.action === 'updated') {
    ctx.logger?.info?.('redteam-mode: 环境安装脚本已就位 %s（%s）', setupResult.path, setupResult.action)
  }
  void import('./bootstrap-runtime.js').then((mod) => (
    mod.ensureRedteamRuntime({ download: true, background: true })
  )).then((rt) => {
    ctx.logger?.info?.('redteam-mode: 运行时知识库 %s，nuclei 模板 %s', rt.knowledgePath, rt.templates)
  }).catch((error) => {
    ctx.logger?.warn?.('redteam-mode: 运行时适配失败：%s', error && error.message ? error.message : String(error))
  })

  /*
   * Web 0.1.7+ 模式下拉只认 agent-preset registry.register()，
   * 扫磁盘 .agent-presets 不会出现在下拉里（梁神同款）。
   */
  const statusFile = join(redteamDataDir(), 'preset-declare.json')
  const writeStatus = (patch) => {
    try {
      mkdirSync(redteamDataDir(), { recursive: true })
      let prev = {}
      try { prev = JSON.parse(readFileSync(statusFile, 'utf8')) } catch { /* first */ }
      writeFileSync(statusFile, JSON.stringify({ ...prev, ...patch, at: new Date().toISOString() }, null, 2), 'utf8')
    } catch { /* ignore */ }
  }
  writeStatus({ ok: false, phase: 'apply-start', skillsDir: result.skillsDir, presetDir: result.dir })

  let releaseDeclared
  /** 执行角色预设的 dispose 句柄（与主预设分开存，便于单独清理）。 */
  const workerDeclared = []
  let closed = false
  const softRegistry = () => {
    try {
      if (ctx.agentPresets && typeof ctx.agentPresets.register === 'function') return ctx.agentPresets
    } catch { /* without inject */ }
    try {
      const reg = ctx.get('agentPresets')
      if (reg && typeof reg.register === 'function') return reg
    } catch { /* missing */ }
    return null
  }
  const undeclare = async () => {
    const dispose = releaseDeclared
    releaseDeclared = undefined
    /* 执行角色预设一并撤下：先撤 worker 再撤主预设，避免主预设还引用着已注销的 id。 */
    while (workerDeclared.length > 0) {
      const one = workerDeclared.pop()
      try { await one() } catch (error) {
        ctx.logger?.warn?.('redteam-mode: undeclare worker preset failed: %s', error?.message || String(error))
      }
    }
    if (!dispose) return
    try { await dispose() } catch (error) {
      ctx.logger?.warn?.('redteam-mode: undeclare failed: %s', error?.message || String(error))
    }
  }
  const buildDefinition = () => {
    const fromDisk = join(userPresetRoot(), 'redteam')
    if (!existsSync(join(fromDisk, 'agent.cordis.yml'))) {
      installPreset({ force: false, log: () => {}, ctx })
    }
    const readyDir = existsSync(join(userPresetRoot(), 'redteam', 'agent.cordis.yml'))
      ? join(userPresetRoot(), 'redteam')
      : paths.presetDir
    return readPresetDefinition(REDTEAM_PRESET_ID, readyDir)
  }
  /**
   * 执行角色预设的声明。主预设 `tool-subagent.agentPreset` 会引用它们，
   * 没注册就等于 `mount()` 抛 `agent-preset/not-found`，子智能体一个都派不出去。
   * 读不到源目录时返回 null —— 缺预设只影响「按角色裁剪工具」，不挡主预设。
   */
  const buildWorkerDefinition = (preset) => {
    const fromDisk = join(userPresetRoot(), preset.id)
    const readyDir = existsSync(join(fromDisk, 'agent.cordis.yml')) ? fromDisk : null
    if (readyDir === null) return null
    return readPresetDefinition(preset.id, readyDir)
  }
  const registerOnce = (registry) => {
    let definition
    try {
      definition = buildDefinition()
    } catch (error) {
      writeStatus({ ok: false, phase: 'read-failed', error: error?.message || String(error) })
      ctx.logger?.warn?.('redteam-mode: read preset failed: %s', error?.message || String(error))
      return
    }
    writeStatus({
      ok: false,
      phase: 'registering',
      id: definition.id,
      name: definition.name,
      plugins: Array.isArray(definition.plugins) ? definition.plugins.length : -1,
    })
    Promise.resolve()
      .then(async () => {
        let broken = null
        let current = definition
        for (let round = 0; round < 2; round += 1) {
          if (round === 1) {
            try { installPreset({ force: false, log: () => {}, ctx }) } catch { /* 再自愈一次 */ }
            current = buildDefinition()
          }
          await undeclare()
          releaseDeclared = await registry.register(current)
          broken = null
          try {
            const row = (await registry.list()).find((p) => p.id === REDTEAM_PRESET_ID)
            broken = row?.broken || null
          } catch { /* ignore */ }
          if (!broken) break
        }
        writeStatus({
          ok: !broken,
          phase: broken ? 'registered-broken' : 'registered',
          id: current.id,
          name: current.name,
          plugins: Array.isArray(current.plugins) ? current.plugins.length : -1,
          broken,
        })
        if (broken) ctx.logger?.warn?.('redteam-mode: declared but broken: %s', broken)
        else ctx.logger?.info?.('redteam-mode: declared for mode dropdown: %s', current.name || REDTEAM_PRESET_ID)
        /* 主预设注册完再注册执行角色预设。worker 出问题不该把主预设一起拖垮：
           单独 try/catch，缺一个就少一个裁剪档，主预设照常可用。 */
        const workerBroken = []
        for (const preset of WORKER_PRESETS) {
          let def = null
          try {
            def = buildWorkerDefinition(preset)
          } catch (error) {
            workerBroken.push(`${preset.id}: read ${error?.message || String(error)}`)
            continue
          }
          if (def === null) continue
          try {
            const dispose = await registry.register(def)
            workerDeclared.push(dispose)
          } catch (error) {
            workerBroken.push(`${preset.id}: ${error?.message || String(error)}`)
          }
        }
        writeStatus({
          workerPresets: WORKER_PRESETS.length,
          workerRegistered: workerDeclared.length,
          ...(workerBroken.length ? { workerBroken: workerBroken.join(' / ') } : {}),
        })
        if (workerBroken.length) {
          ctx.logger?.warn?.('redteam-mode: 执行角色预设未全部注册：%s', workerBroken.join(' / '))
        }
      })
      .catch((error) => {
        writeStatus({ ok: false, phase: 'register-failed', error: error?.message || String(error) })
        ctx.logger?.warn?.('redteam-mode: register failed: %s', error?.message || String(error))
      })
  }

  ctx.effect(() => {
    let tries = 0
    const tick = () => {
      if (closed) return true
      tries += 1
      const registry = softRegistry()
      if (!registry) {
        writeStatus({ ok: false, phase: 'waiting-registry', tries })
        return false
      }
      registerOnce(registry)
      return true
    }
    let timer
    let stop
    if (!tick()) {
      timer = setInterval(() => {
        if (tick()) {
          clearInterval(timer)
          timer = undefined
          if (stop) clearTimeout(stop)
        }
      }, 400)
      if (typeof timer.unref === 'function') timer.unref()
      stop = setTimeout(() => {
        if (timer) {
          clearInterval(timer)
          timer = undefined
          writeStatus({ ok: false, phase: 'timeout-waiting-registry', tries })
        }
      }, 45000)
      try { stop.unref?.() } catch { /* ignore */ }
    }
    return () => {
      closed = true
      if (timer) clearInterval(timer)
      if (stop) clearTimeout(stop)
      void undeclare()
      try { clearOwnedSelectedDefault({ ctx }) } catch { /* 清默认失败不挡停用 */ }
    }
  }, 'dsh-purge-safe-redteam: declare agent preset')

  /*
   * 红队会话默认开官方 Agent Teams 任务板。
   * 官方 defaultEnabled:false，靠 `when` 条件让四个 team_task_* 工具缺席；
   * 红队需要它们在场，所以对红队**根**会话补一条 `team/mode`。
   * 详见 team-mode.js 顶部的三条边界。
   */
  try {
    const off = installTeamMode(ctx)
    if (typeof off === 'function') ctx.effect(() => off, 'dsh-purge-safe-redteam: team mode default')
  } catch (error) {
    ctx.logger?.warn?.('redteam-mode: team mode install failed: %s', error?.message || String(error))
  }

  ctx.provide('redteamMode', Object.freeze({ paths, preset: result, setup: setupResult }))
  ctx.logger?.info?.(
    'redteam-mode: 就绪（数据目录默认 $DSH_HOME/redteam；预设 %s；技能目录 %s）',
    result.dir, result.skillsDir,
  )
}

export default { name, inject, apply }
