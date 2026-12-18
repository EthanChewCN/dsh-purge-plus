/* [dsh-purge-plus] 取自 dsh-purge-safe v2.0.2（Apache-2.0）原样移植；仅加本行来源标注。
 * 上游许可与 NOTICE 见包内 LICENSE-SAFE-APACHE-2.0.txt / NOTICE-SAFE.txt；移植清单见 NOTICE-PLUS.md §8。
 *
 * 本包的接线方式（与上游不同的一处）：
 *   上游在 apply 里 `ensureRedteamRuntime({ download: true, background: true })` ——
 *   启动就可能在后台拉 100MB+ 的 nuclei 模板，并顺手刷新 CISA KEV。
 *   本包没有 background 这个开关：那条按龄自动刷新链在本地永不可达（三个调用方都不传），
 *   已整条删掉，只留 `stale` 报告。
 *   本包启动只做**本地那半**（知识库 DDL、pocs/toolkit 目录、平台配置），
 *   下载必须显式触发：op `runtimeEnsure` 带 download:true，或工具
 *   `redteam_intel action=runtime download=true`。
 *   理由与本包其余设计一致：启动不该有不可见的出口动作。
 */
/**
 * 点「应用」/宿主启动时把红队数据目录铺好：知识库、工具箱路径、nuclei 模板。
 * Windows 不能跑 setup.sh，所以这里用 Node 做同等的本机适配。
 */
import { execFileSync } from 'node:child_process'
import {
  appendFileSync, cpSync, createWriteStream, existsSync, mkdirSync,
  readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { extractZipArchive } from '../zip-extract.js'
import { HAS_FTS5, KNOWLEDGE_DDL, POC_FTS_DDL, migrateKnowledge } from './schema.js'
import {
  loadPlatformConfig, redteamRoot, resolveAllTools, savePlatformConfig, scanFolderForTools,
} from './platform-config.js'
/* 公告层（CISA KEV）与模板刷新同一个节奏：都是「情报保鲜」，失败一律静默 */
import { kevStatus } from './kev.js'

const GIT_URLS = [
  'https://github.com/projectdiscovery/nuclei-templates.git',
  'https://ghproxy.net/https://github.com/projectdiscovery/nuclei-templates.git',
]

const TAR_URLS = [
  'https://github.com/projectdiscovery/nuclei-templates/archive/refs/heads/main.tar.gz',
  'https://codeload.github.com/projectdiscovery/nuclei-templates/tar.gz/refs/heads/main',
  'https://ghproxy.net/https://github.com/projectdiscovery/nuclei-templates/archive/refs/heads/main.tar.gz',
]

const ZIP_URLS = [
  'https://github.com/projectdiscovery/nuclei-templates/archive/refs/heads/main.zip',
  'https://ghproxy.net/https://github.com/projectdiscovery/nuclei-templates/archive/refs/heads/main.zip',
  'https://mirror.ghproxy.com/https://github.com/projectdiscovery/nuclei-templates/archive/refs/heads/main.zip',
]

function templateSourceUrls(kind) {
  const key = kind === 'git' ? 'REDTEAM_TEMPLATES_GIT_URL' : kind === 'tgz' ? 'REDTEAM_TEMPLATES_TAR_URL' : 'REDTEAM_TEMPLATES_ZIP_URL'
  if (process.env[key] !== undefined) return String(process.env[key]).trim() ? [String(process.env[key]).trim()] : []
  return kind === 'git' ? GIT_URLS : kind === 'tgz' ? TAR_URLS : ZIP_URLS
}

function collectHomes() {
  const homes = []
  const push = (home) => {
    const dir = String(home || '').trim()
    if (!dir || homes.includes(dir)) return
    homes.push(dir)
  }
  push(process.env.DSH_HOME)
  if (process.platform === 'darwin') {
    push(join(homedir(), 'Library', 'Application Support', 'DeepSeek Harness', 'dsh-home'))
  }
  const fallback = join(homedir(), '.dsh')
  if (existsSync(fallback) || !homes.length) push(fallback)
  return homes.filter((home, i) => i === 0 || existsSync(home))
}

function logLine(root, msg) {
  try {
    mkdirSync(root, { recursive: true })
    appendFileSync(join(root, 'bootstrap.log'), new Date().toISOString() + ' ' + msg + '\n', 'utf8')
  } catch { /* 日志失败不挡应用 */ }
}

function countYaml(dir, cap = 80) {
  if (!dir || !existsSync(dir)) return 0
  let n = 0
  const walk = (base, depth) => {
    if (n >= cap || depth > 6) return
    let entries = []
    try { entries = readdirSync(base, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (n >= cap) return
      const next = join(base, entry.name)
      if (entry.isDirectory()) walk(next, depth + 1)
      else if (/\.ya?ml$/i.test(entry.name)) n += 1
    }
  }
  walk(dir, 0)
  return n
}

function looksLikeTemplates(dir) {
  if (!dir || !existsSync(dir)) return false
  try {
    if (existsSync(join(dir, 'http')) || existsSync(join(dir, 'ssl')) || existsSync(join(dir, 'dns'))) return true
  } catch { /* ignore */ }
  return countYaml(dir, 20) >= 20
}

function discoverTemplates(homes, extraRoots = []) {
  const extra = [
    join(homedir(), '.local', 'nuclei-templates'),
    join(homedir(), 'nuclei-templates'),
    join(homedir(), 'AppData', 'Local', 'nuclei-templates'),
    '/usr/share/nuclei-templates',
    '/opt/nuclei-templates',
  ]
  const cands = []
  const roots = [...extraRoots, ...homes.map((home) => join(home, 'redteam'))]
  for (const root of roots) {
    cands.push(join(root, 'toolkit', 'nuclei-templates'))
    try {
      const cfg = loadPlatformConfig(root)
      if (cfg.nucleiTemplatesDir) cands.push(cfg.nucleiTemplatesDir)
    } catch { /* ignore */ }
  }
  for (const dir of [...cands, ...extra]) {
    if (looksLikeTemplates(dir)) return dir
  }
  return ''
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function moveDir(src, dest) {
  if (looksLikeTemplates(dest)) return
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(join(dest, '..'), { recursive: true })
  try {
    renameSync(src, dest)
  } catch {
    cpSync(src, dest, { recursive: true })
    rmSync(src, { recursive: true, force: true })
  }
}

/** 只刷新"自己那份"模板库：用户在 ~/.local/nuclei-templates 或系统目录自己维护的，不碰。 */
function ownsTemplatesDir(dir, root) {
  if (!dir) return false
  const norm = (x) => String(x).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return norm(dir).startsWith(norm(join(root, 'toolkit')) + '/')
}

/** 模板保鲜窗口（小时）。REDTEAM_TEMPLATE_REFRESH_HOURS=0 关闭自动刷新。 */
function templateRefreshHours(env = process.env) {
  const raw = Number(env.REDTEAM_TEMPLATE_REFRESH_HOURS)
  if (Number.isFinite(raw) && raw >= 0) return raw
  return 72
}

/** 当前模板库的"年龄"（小时）；没有记录返回 null。 */
function templatesAgeHours(cfg) {
  const at = Number(cfg && cfg.templatesRefreshedAt) || 0
  if (at <= 0) return null
  return (Date.now() - at) / 3600000
}

/** 模板库状态：给 preflight / poc_search / 面板共用的一份口径。 */
export function templatesStatus(root = redteamRoot()) {
  const cfg = loadPlatformConfig(root)
  const dir = (cfg.nucleiTemplatesDir && looksLikeTemplates(cfg.nucleiTemplatesDir))
    ? cfg.nucleiTemplatesDir
    : (looksLikeTemplates(join(root, 'toolkit', 'nuclei-templates')) ? join(root, 'toolkit', 'nuclei-templates') : '')
  const age = templatesAgeHours(cfg)
  const limit = templateRefreshHours()
  /* config 里的 count 只有"刷新过"才有；老机器（装完没刷过）会是 0，
     这时按磁盘实count一次，否则 preflight 会把 1.4 万个模板报成 0 个。 */
  const stored = Number(cfg.templatesCount) || 0
  const count = stored > 0 ? stored : (dir ? countYaml(dir, 20000) : 0)
  return {
    dir: dir || null,
    count,
    refreshed_at: Number(cfg.templatesRefreshedAt) || 0,
    age_hours: age === null ? null : Math.round(age * 10) / 10,
    /* 有库但从没刷新过 = 也是过期（老机器装完就没动过）；没有库不谈过期。
       过期只报告，不自动修：没有后台刷新，刷新要显式调 intelUpdate。 */
    stale: age === null ? (dir !== '') : (limit > 0 && age >= limit),
    auto_refresh_hours: limit,
    owned: ownsTemplatesDir(dir, root),
    last_error: String(cfg.templatesLastError || ''),
  }
}
function innerTemplatesDir(extracted) {
  if (looksLikeTemplates(extracted)) return extracted
  let entries = []
  try { entries = readdirSync(extracted, { withFileTypes: true }) } catch { return '' }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const next = join(extracted, entry.name)
    if (looksLikeTemplates(next)) return next
  }
  return ''
}

function tryLock(lockPath) {
  mkdirSync(dirname(lockPath), { recursive: true })
  try {
    if (existsSync(lockPath)) {
      const raw = JSON.parse(readFileSync(lockPath, 'utf8'))
      if (Date.now() - Number(raw.at || 0) < 10 * 60 * 1000) return false
      unlinkSync(lockPath)
    }
  } catch {
    try { unlinkSync(lockPath) } catch { /* ignore */ }
  }
  try {
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' })
    return true
  } catch {
    return false
  }
}

function releaseLock(lockPath) {
  try { unlinkSync(lockPath) } catch { /* ignore */ }
}

function downloadFile(url, dest, timeoutMs) {
  return new Promise((resolve, reject) => {
    const visit = (target, hops) => {
      if (hops > 6) {
        reject(new Error('redirect'))
        return
      }
      const lib = target.startsWith('http:') ? http : https
      const req = lib.get(target, {
        headers: { 'User-Agent': 'dsh-purge-safe-redteam' },
      }, (res) => {
        const code = res.statusCode || 0
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume()
          /* 重定向目标必须仍是 http(s)。`new URL('file:///etc/passwd', target)`
             会成功解析，紧接着 `visit` 里 `lib.get` 就是 ERR_INVALID_PROTOCOL ——
             而这段跑在宿主的响应回调里，抛出去没人接，直接掀掉进程。
             同一个 `new URL` 也可能对畸形 Location 抛错，所以解析本身也要包起来。 */
          let next = null
          try {
            next = new URL(res.headers.location, target)
          } catch {
            reject(new Error('重定向地址无法解析：' + String(res.headers.location).slice(0, 120)))
            return
          }
          if (next.protocol !== 'http:' && next.protocol !== 'https:') {
            reject(new Error('重定向到非 HTTP(S) 协议：' + next.protocol))
            return
          }
          visit(next.href, hops + 1)
          return
        }
        if (code !== 200) {
          res.resume()
          reject(new Error('HTTP ' + code))
          return
        }
        const out = createWriteStream(dest)
        res.pipe(out)
        out.on('finish', () => resolve(dest))
        out.on('error', reject)
        res.on('error', reject)
      })
      req.setTimeout(timeoutMs, () => {
        req.destroy()
        reject(new Error('timeout'))
      })
      req.on('error', reject)
    }
    visit(url, 0)
  })
}

function runHidden(file, args, timeoutMs, extra = {}) {
  execFileSync(file, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    timeout: timeoutMs,
    ...extra,
  })
}

function gitCloneTemplates(url, dest, timeoutMs) {
  const staging = join(tmpdir(), 'dsh-purge-safe-nuclei-git-' + process.pid)
  rmSync(staging, { recursive: true, force: true })
  runHidden('git', [
    'clone', '--depth', '1', '--single-branch', '--branch', 'main', url, staging,
  ], timeoutMs, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  const inner = innerTemplatesDir(staging)
  if (!inner) throw new Error('git clone 里没有模板')
  moveDir(inner, dest)
  if (inner !== staging) rmSync(staging, { recursive: true, force: true })
  if (!looksLikeTemplates(dest)) throw new Error('git clone 不完整')
  return dest
}

function extractArchive(archive, dest, timeoutMs, gzip) {
  mkdirSync(dest, { recursive: true })
  try {
    runHidden('tar', gzip ? ['-xzf', archive, '-C', dest] : ['-xf', archive, '-C', dest], timeoutMs)
    return 'tar'
  } catch {
    if (!gzip) {
      try {
        runHidden(
          'powershell',
          ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:DSH_UPD_ZIP -DestinationPath $env:DSH_UPD_DIR -Force'],
          timeoutMs,
          { env: { ...process.env, DSH_UPD_ZIP: archive, DSH_UPD_DIR: dest } },
        )
        return 'powershell'
      } catch { /* fallback below */ }
      extractZipArchive(archive, dest)
      return 'node'
    }
    throw new Error('tar 解压失败')
  }
}

async function downloadAndExtract(url, dest, timeoutMs, kind) {
  const archive = join(tmpdir(), 'dsh-purge-safe-nuclei-templates.' + (kind === 'tgz' ? 'tgz' : 'zip'))
  const staging = join(tmpdir(), 'dsh-purge-safe-nuclei-' + kind + '-' + process.pid)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  await downloadFile(url, archive, timeoutMs)
  extractArchive(archive, staging, timeoutMs, kind === 'tgz')
  const inner = innerTemplatesDir(staging)
  if (!inner) throw new Error(kind + ' 里没有模板')
  moveDir(inner, dest)
  if (inner !== staging) rmSync(staging, { recursive: true, force: true })
  try { unlinkSync(archive) } catch { /* ignore */ }
  if (!looksLikeTemplates(dest)) throw new Error('解压后模板不完整')
  return dest
}

async function pullTemplates(dest, timeoutMs, root) {
  if (looksLikeTemplates(dest)) return dest
  mkdirSync(join(dest, '..'), { recursive: true })
  const started = Date.now()
  const left = () => Math.max(0, timeoutMs - (Date.now() - started))
  let last = ''
  const slice = () => Math.min(90000, left())
  for (const url of templateSourceUrls('git')) {
    if (left() < 12000) break
    try {
      logLine(root, 'git clone ' + url)
      return gitCloneTemplates(url, dest, slice())
    } catch (error) {
      last = String(error && error.message ? error.message : error)
      logLine(root, 'git fail: ' + last)
    }
  }
  for (const url of templateSourceUrls('tgz')) {
    if (left() < 12000) break
    try {
      logLine(root, 'tgz ' + url)
      return await downloadAndExtract(url, dest, slice(), 'tgz')
    } catch (error) {
      last = String(error && error.message ? error.message : error)
      logLine(root, 'tgz fail: ' + last)
    }
  }
  for (const url of templateSourceUrls('zip')) {
    if (left() < 12000) break
    try {
      logLine(root, 'zip ' + url)
      return await downloadAndExtract(url, dest, slice(), 'zip')
    } catch (error) {
      last = String(error && error.message ? error.message : error)
      logLine(root, 'zip fail: ' + last)
    }
  }
  throw new Error(last || '模板下载失败')
}

function swapDir(src, dest) {
  const backup = dest + '.old-' + process.pid
  rmSync(backup, { recursive: true, force: true })
  const had = existsSync(dest)
  if (had) {
    try { renameSync(dest, backup) } catch { cpSync(dest, backup, { recursive: true }) }
  }
  mkdirSync(dirname(dest), { recursive: true })
  try {
    try { renameSync(src, dest) } catch {
      rmSync(dest, { recursive: true, force: true })
      cpSync(src, dest, { recursive: true })
    }
  } catch (error) {
    try {
      rmSync(dest, { recursive: true, force: true })
      if (had) renameSync(backup, dest)
    } catch { /* 保留备份，避免刷新失败丢失旧模板 */ }
    throw error
  }
  rmSync(backup, { recursive: true, force: true })
  rmSync(src, { recursive: true, force: true })
}

async function fetchTemplates(dest, timeoutMs, root) {
  const had = looksLikeTemplates(dest)
  const staging = join(dirname(dest), '.nuclei-staging-' + process.pid + '-' + Date.now())
  rmSync(staging, { recursive: true, force: true })
  try {
    const got = await pullTemplates(staging, timeoutMs, root)
    if (!looksLikeTemplates(got)) throw new Error('下载结果里没有模板')
    const before = had ? countYaml(dest, 100000) : 0
    const count = countYaml(got, 100000)
    if (had && before > 0 && count < before * 0.9) {
      throw new Error('刷新结果异常（' + count + ' < ' + before + '×0.9），保留旧库')
    }
    swapDir(got, dest)
    return { dir: dest, action: had ? 'refreshed' : 'installed', count }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

export async function refreshTemplateLibrary(options = {}) {
  const root = options.root || redteamRoot()
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 180000
  const before = templatesStatus(root)
  if (!before.dir) return { action: 'skipped', reason: 'no-templates', status: before }
  if (!before.owned) return { action: 'skipped', reason: 'not-owned', status: before }
  if (options.force !== true) {
    const hours = templateRefreshHours()
    if (hours === 0) return { action: 'skipped', reason: 'disabled', status: before }
    const age = templatesAgeHours(loadPlatformConfig(root))
    if (age !== null && age < hours) {
      return { action: 'skipped', reason: 'fresh', age_hours: Math.round(age * 10) / 10, status: before }
    }
  }
  const lockPath = join(root, 'toolkit', '.nuclei-templates.lock')
  if (!tryLock(lockPath)) return { action: 'skipped', reason: 'locked', status: before }
  try {
    const out = await fetchTemplates(before.dir, timeoutMs, root)
    savePlatformConfig({
      templatesRefreshedAt: Date.now(),
      templatesCount: out.count,
      templatesCommit: gitHeadOf(out.dir),
      templatesLastError: '',
    }, root)
    try { unlinkSync(join(root, 'pocs', '.nuclei-index.json')) } catch { /* ignore */ }
    return Object.assign({ action: out.action }, out, { status: templatesStatus(root) })
  } catch (error) {
    const msg = String(error && error.message ? error.message : error)
    try { savePlatformConfig({ templatesLastError: msg }, root) } catch { /* ignore */ }
    return { action: 'failed', error: msg, status: templatesStatus(root) }
  } finally {
    releaseLock(lockPath)
  }
}

/** git 分支的 HEAD（没有 git / 不是 git 库就返回空串，只作溯源展示）。 */
function gitHeadOf(dir) {
  try {
    return String(execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], {
      timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }) || '').trim()
  } catch { return '' }
}
async function waitForTemplates(dest, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (looksLikeTemplates(dest)) return dest
    await sleep(1500)
  }
  throw new Error('等待模板超时')
}

function seedKnowledge(root) {
  mkdirSync(root, { recursive: true })
  mkdirSync(join(root, 'pocs'), { recursive: true })
  mkdirSync(join(root, 'toolkit'), { recursive: true })
  const db = new DatabaseSync(join(root, 'knowledge.db'))
  try {
    db.exec(HAS_FTS5 ? KNOWLEDGE_DDL + POC_FTS_DDL : KNOWLEDGE_DDL)
    migrateKnowledge(db)
    return Number(db.prepare('SELECT COUNT(*) AS n FROM poc').get()?.n ?? 0)
  } finally {
    db.close()
  }
}

function writeConfig(root, templatesDir) {
  const prev = loadPlatformConfig(root)
  const toolkit = prev.toolkitDir && existsSync(prev.toolkitDir) ? prev.toolkitDir : join(root, 'toolkit')
  mkdirSync(toolkit, { recursive: true })
  const tools = Object.assign({}, prev.tools || {})
  for (const [id, path] of Object.entries(tools)) {
    if (path && !existsSync(path)) tools[id] = ''
  }
  let assigned = {}
  try {
    assigned = scanFolderForTools(toolkit).assigned || {}
  } catch { assigned = {} }
  for (const [id, path] of Object.entries(assigned)) {
    if (path && existsSync(path) && !tools[id]) tools[id] = path
  }
  try {
    for (const item of resolveAllTools({ root, config: Object.assign({}, prev, { toolkitDir: toolkit, tools }) })) {
      if (item.path && existsSync(item.path) && !tools[item.id]) tools[item.id] = item.path
    }
  } catch { /* PATH 扫描失败不挡 */ }
  const keptNuclei = looksLikeTemplates(prev.nucleiTemplatesDir) ? prev.nucleiTemplatesDir : ''
  const nuclei = keptNuclei
    || (looksLikeTemplates(templatesDir) ? templatesDir : (prev.nucleiTemplatesDir || ''))
  const foundAny = Object.values(tools).some((path) => path && existsSync(path))
  savePlatformConfig({
    toolkitDir: toolkit,
    nucleiTemplatesDir: nuclei,
    tools,
    envAdaptConfigured: true,
    envAdaptSkip: prev.envAdaptSkip || !foundAny,
  }, root)
  if (keptNuclei) return
  try { unlinkSync(join(root, 'pocs', '.nuclei-index.json')) } catch { /* 下次检索重建 */ }
}

/**
 * @param options {{ download?: boolean, timeoutMs?: number }}
 */
export async function ensureRedteamRuntime(options = {}) {
  const download = options.download !== false
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 180000
  const explicitRoot = typeof options.root === 'string' && options.root.trim() ? options.root.trim() : (String(process.env.REDTEAM_HOME || '').trim() || '')
  const homes = explicitRoot ? [] : collectHomes()
  const roots = explicitRoot ? [explicitRoot] : homes.map((home) => join(home, 'redteam'))
  const primaryRoot = roots[0]
  mkdirSync(primaryRoot, { recursive: true })
  logLine(primaryRoot, 'ensure start download=' + download)

  let pocs = 0
  try { pocs = seedKnowledge(primaryRoot) } catch (error) {
    logLine(primaryRoot, 'kb fail: ' + String(error && error.message ? error.message : error))
  }

  let templatesDir = discoverTemplates(homes, explicitRoot ? [explicitRoot] : [])
  let templatesDownloaded = false
  let templatesError = ''
  const dest = templatesDir || join(primaryRoot, 'toolkit', 'nuclei-templates')
  const lockPath = join(primaryRoot, 'toolkit', '.nuclei-templates.lock')

  if (!looksLikeTemplates(dest) && download) {
    const runPull = async () => {
      const got = await pullTemplates(dest, timeoutMs, primaryRoot)
      logLine(primaryRoot, 'templates ready ' + got)
      return got
    }
    if (!tryLock(lockPath)) {
      try {
        templatesDir = await waitForTemplates(dest, timeoutMs)
      } catch (error) {
        templatesError = String(error && error.message ? error.message : error)
        templatesDir = dest
      }
    } else {
      try {
        templatesDir = await runPull()
        templatesDownloaded = looksLikeTemplates(templatesDir)
      } catch (error) {
        templatesError = String(error && error.message ? error.message : error)
        templatesDir = dest
        logLine(primaryRoot, 'pull fail: ' + templatesError)
      } finally {
        releaseLock(lockPath)
      }
    }
  }

  for (const root of roots) {
    mkdirSync(root, { recursive: true })
    mkdirSync(join(root, 'toolkit'), { recursive: true })
    mkdirSync(join(root, 'pocs'), { recursive: true })
    if (root !== primaryRoot) {
      try { seedKnowledge(root) } catch { /* ignore */ }
    }
    try { writeConfig(root, templatesDir) } catch (error) {
      logLine(primaryRoot, 'config fail ' + root + ': ' + String(error && error.message ? error.message : error))
    }
  }

  /* 首次装好就记一次时间戳，否则 stale 判断会永远是「没有记录」 */
  if (looksLikeTemplates(templatesDir)) {
    const cfgNow = loadPlatformConfig(primaryRoot)
    if (!Number(cfgNow.templatesRefreshedAt)) {
      try {
        savePlatformConfig({
          templatesRefreshedAt: Date.now(),
          templatesCount: countYaml(templatesDir, 100000),
          templatesCommit: gitHeadOf(templatesDir),
        }, primaryRoot)
      } catch { /* 写不进去不挡 */ }
    }
  }

  /* 这里没有「按龄自动刷新」：README 没承诺过，工具说明也写着「update 才会真下载」，
     过期只在 templatesStatus().stale 里报告，由人决定什么时候刷。 */
  const tplStatus = templatesStatus(primaryRoot)
  const report = {
    root: primaryRoot,
    knowledgePath: join(primaryRoot, 'knowledge.db'),
    pocs,
    templatesDir,
    /* [dsh-purge-plus] 两处必须同源。旧实现这里用 countYaml(dir, 500)，而
       templatesStatus.count 用 20000 上限 —— 同一份磁盘，启动日志写「模板 500 个」，
       面板写「14445 个」。500 是上限不是数量，看日志的人会以为模板丢了 97%。
       现在两边都取 templatesStatus 的结果：它本来就要走一遍目录，没有额外开销。 */
    templates: tplStatus.count,
    templatesDownloaded,
    templatesError,
    templatesStatus: tplStatus,
    kev: kevStatus(primaryRoot),
  }
  logLine(primaryRoot, 'ensure done templates=' + report.templates + ' err=' + (templatesError || 'none'))
  return report
}
