/* [dsh-purge-plus] Safe 3.0 执行角色预设（redteam-worker 系列）。 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const WORKER_PRESETS = [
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

const WORKER_LABEL_MARK = '{{WORKER_LABEL}}'
const WORKER_PROFILE_MARK = '{{WORKER_PROFILE_BLOCK}}'

export function workerPresetDir(root) {
  return join(root, 'presets', 'redteam', 'workers')
}

export function renderWorkerPreset(role, templateText) {
  const profile = String(role.profile ?? '').trim()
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
      if (!profile) continue
      const indent = /^(\s*)/.exec(line)[1]
      rows.push(indent + 'config:', indent + '  profile: ' + profile)
      continue
    }
    rows.push(line)
  }
  return {
    agent: rows.join('\n'),
    preset: 'name: ' + role.title + '\ndescription: ' + role.desc + '\norder: ' + role.order + '\n',
  }
}

function userPresetRoot() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, '.agent-presets')
}

export function installWorkerPresets(log = () => {}) {
  // 通过 import.meta.url 定位包根，避免依赖 cwd。
  const root = new URL('../../', import.meta.url).pathname
  const realTemplate = join(root, 'presets', 'redteam', 'workers', '_template', 'agent.cordis.yml')
  const fp = realTemplate
  if (!existsSync(fp)) return { action: 'missing', written: 0 }
  const template = readFileSync(fp, 'utf8')
  const outRoot = userPresetRoot()
  let written = 0
  for (const preset of WORKER_PRESETS) {
    const { agent, preset: meta } = renderWorkerPreset(preset, template)
    const target = join(outRoot, preset.id)
    mkdirSync(target, { recursive: true })
    for (const [file, text] of [['agent.cordis.yml', agent], ['preset.yml', meta]]) {
      const rendered = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      const dest = join(target, file)
      let same = false
      try { same = readFileSync(dest, 'utf8') === rendered } catch { same = false }
      if (same) continue
      writeFileSync(dest, rendered, 'utf8')
      written += 1
    }
  }
  if (written > 0) log(`执行角色预设已安装（${WORKER_PRESETS.length} 个）`)
  return { action: written > 0 ? 'updated' : 'kept', written }
}
