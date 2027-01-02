// [dsh-purge-plus] 0.1.424 的增量精确锚点编辑（R43 全量审计修复）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SNIP = (name) => fs.readFileSync(path.join(HERE, "snippets", name), "utf8").trimEnd();
const E = (file, find, replace, extra = {}) => ({ file, find, replace, required: true, ...extra });

export function r43Edits(repo) {
  const store = "lib/redteam/store-core.js";
  const edits = [];
  // ── RT-01：跨进程锁定会话绑定与代理池的读改写 ──
  edits.push(E(store, "import { atomicWriteSync } from '../atomic-files.js' // [dsh-purge-plus] 会话绑定表原子写\n/**",
    "import { atomicWriteSync } from '../atomic-files.js' // [dsh-purge-plus] 会话绑定表原子写\nimport { withFileLockSync } from './process-lock.js'\n/**"));
  edits.push(E(store, `  setSessionBinding(sessionId, engagement, name) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return false
    if (typeof engagement !== 'string' || engagement.length === 0) return false
    if (!existsSync(this.dbPathOf(engagement))) return false
    const all = this.sessionBindings()
    all[sessionId] = { engagement, name: typeof name === 'string' && name ? name : engagement, at: nowIso() }
    /* 只留最近 200 条、且靶标还存在的：表是加速器，无限增长没有意义 */
    const pruned = {}
    const rows = Object.entries(all)
      .sort((a, b) => String(b[1].at).localeCompare(String(a[1].at)))
      .slice(0, 200)
    for (const [key, value] of rows) {
      if (existsSync(this.dbPathOf(value.engagement))) pruned[key] = value
    }
    mkdirSync(this.root, { recursive: true })
    try {
      atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: pruned }, null, 2))
    } catch { return false }
    return true
  }`, SNIP("r43-set-session-binding.js")));
  edits.push(E(store, `  clearSessionBinding(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return false
    const all = this.sessionBindings()
    if (!Object.prototype.hasOwnProperty.call(all, sessionId)) return false
    delete all[sessionId]
    try {
      atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))
      return true
    } catch { return false }
  }`, SNIP("r43-clear-session-binding.js")));
  // ── RT-02：IPv4 / IPv6（含 IPv4-mapped 与严格校验）授权范围核对 ──
  edits.push(E(store, SNIP("r43-scope-original.js"), SNIP("r43-scope-check.js")));
  // ── RT-03：自建得分点缺省 code 自动生成唯一值 ──
  edits.push(E(store, `    let code = point.code === undefined || point.code === null || String(point.code).trim() === ''
      ? null
      : String(point.code).trim()
    if (code !== null && db.prepare('SELECT id FROM score_point WHERE code = ?').get(code) !== undefined) {
      code = code + '-custom-' + Date.now().toString(36)
    }`, `    let code = point.code === undefined || point.code === null || String(point.code).trim() === ''
      ? ('custom-' + Date.now().toString(36) + '-' + createHash('sha256').update(name + '\\u0000' + Math.random()).digest('hex').slice(0, 8))
      : String(point.code).trim()
    if (db.prepare('SELECT id FROM score_point WHERE code = ?').get(code) !== undefined) {
      code = code + '-custom-' + Date.now().toString(36) + '-' + createHash('sha256').update(code + Math.random()).digest('hex').slice(0, 6)
    }`));
  // ── RT-04：enabled 统一规范化 ──
  edits.push(E(store, "    const enabled = point.enabled === false ? 0 : 1\n    /* name 的必填校验",
    "    const normalizeEnabled = (value, fallback) => {\n" +
    "      if (value === undefined) return fallback\n" +
    "      if (value === true || value === 1 || value === '1' || value === 'true') return 1\n" +
    "      if (value === false || value === 0 || value === '0' || value === 'false') return 0\n" +
    "      throw new TypeError('score point enabled 必须是布尔值或 0/1，收到 ' + JSON.stringify(value))\n" +
    "    }\n" +
    "    const enabled = normalizeEnabled(point.enabled, 1)\n    /* name 的必填校验"));
  edits.push(E(store, "          .run(point.enabled === undefined ? (Number(row.enabled) || 0) : enabled, point.sort_order ?? null, nowIso(), pid)",
    "          .run(normalizeEnabled(point.enabled, Number(row.enabled) || 0), point.sort_order ?? null, nowIso(), pid)"));
  edits.push(E(store, "      const nextEnabled = point.enabled === undefined ? (Number(row.enabled) || 0) : (point.enabled === false ? 0 : 1)",
    "      const nextEnabled = normalizeEnabled(point.enabled, Number(row.enabled) || 0)"));
  // ── RT-05：仅修复 1.9.0 仍直接写的 settle guard；revision/stamp 已由上游原子写。
  edits.push(E("lib/reapply.js", "  fs.writeFileSync(fp, `${JSON.stringify({\n    version: pluginVersion(),\n    at: new Date().toISOString(),\n  }, null, 2)}\\n`, \"utf8\");",
    "  atomicWriteSync(fp, `${JSON.stringify({\n    version: pluginVersion(),\n    at: new Date().toISOString(),\n  }, null, 2)}\\n`, \"utf8\", { durable: true });"));
  // ── RT-06：保持 profile manifest 0600 并持久原子替换。
  edits.push(E("lib/uninstall.js", '        core.atomicWriteSync(p.pkgPath, JSON.stringify(pkg, null, 2) + "\\n");',
    '        core.atomicWriteSync(p.pkgPath, JSON.stringify(pkg, null, 2) + "\\n", "utf8", { exactMode: 0o600, durable: true });'));
  // ── Safe P3：无日期旧 KEV 不再用 mtime 伪造 0 小时前；与 kevStatus 同源 ──
  edits.push(E(store, `          if (Number.isFinite(parsedReleased) && parsedReleased > 0) updatedAt = parsedReleased
          else {
            try { updatedAt = statSync(path).mtimeMs } catch { updatedAt = 0 }
          }`, `          if (Number.isFinite(parsedReleased) && parsedReleased > 0) updatedAt = parsedReleased
          else updatedAt = 0`));
  edits.push(E(store, `    const ageHours = updatedAt > 0
      ? Math.round(((Date.now() - updatedAt) / 3600000) * 10) / 10
      : (res && res.age_days !== null && res.age_days !== undefined ? res.age_days * 24 : null)`, `    const kevFresh = path !== '' ? kevStatus(this.root) : null
    const ageHours = kevFresh && typeof kevFresh.age_hours === 'number'
      ? kevFresh.age_hours
      : (updatedAt > 0
        ? Math.round(((Date.now() - updatedAt) / 3600000) * 10) / 10
        : (res && res.age_days !== null && res.age_days !== undefined ? res.age_days * 24 : null))`));
  // 代理池全部读改写路径共用同一把文件锁（含异步探测结束后的合并写回）
  edits.push(E(store, `  }

  #proxyWrite(state) {
    mkdirSync(join(this.root, 'proxy'), { recursive: true })
    /* 原子写：面板与工具可能同时写，半截 JSON 会让整池「消失」。 */
    atomicWriteSync(this.#proxyFile(), JSON.stringify(state, null, 2) + '\\n')
    return state
  }`, `  }

  #proxyRmw(mutator) {
    return withFileLockSync(this.#proxyFile(), () => {
      const state = this.#proxyRead()
      const out = mutator(state)
      this.#proxyWrite(state)
      return out
    })
  }

  #proxyWrite(state) { // r43-proxy-lock
    mkdirSync(join(this.root, 'proxy'), { recursive: true })
    /* 原子写：面板与工具可能同时写，半截 JSON 会让整池「消失」。 */
    atomicWriteSync(this.#proxyFile(), JSON.stringify(state, null, 2) + '\\n')
    return state
  }`));
  edits.push(E(store, `  proxyPoolSavePolicy(settings = {}) {
    const state = this.#proxyRead()`, `  proxyPoolSavePolicy(settings = {}) {
    return this.#proxyRmw((state) => {`));
  edits.push(E(store, `    this.#proxyWrite(state)
    return { enabled: state.policy.enabled, autoConnect: state.policy.autoConnect, timeoutMs: state.policy.timeoutMs, enginePath: state.policy.enginePath }
  }`, `    return { enabled: state.policy.enabled, autoConnect: state.policy.autoConnect, timeoutMs: state.policy.timeoutMs, enginePath: state.policy.enginePath }
    })
  }`));
  edits.push(E(store, `  proxyProfileSave(input = {}) {
    const state = this.#proxyRead()`, `  proxyProfileSave(input = {}) {
    return this.#proxyRmw((state) => {`));
  edits.push(E(store, `    this.#proxyWrite(state)
    return { savedId: record.id, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `    return { savedId: record.id, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  edits.push(E(store, `  proxyProfileDelete(id) {
    const state = this.#proxyRead()`, `  proxyProfileDelete(id) {
    return this.#proxyRmw((state) => {`));
  edits.push(E(store, `    this.#proxyWrite(state)
    return { deleted: 1, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `    return { deleted: 1, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  edits.push(E(store, `  proxyProfilesDelete(ids) {
    const state = this.#proxyRead()`, `  proxyProfilesDelete(ids) {
    return this.#proxyRmw((state) => {`));
  edits.push(E(store, `    this.#proxyWrite(state)
    return { deleted, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `    return { deleted, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  edits.push(E(store, `    const state = this.#proxyRead()
    if (options.replace === true) state.profiles = []`, `    return this.#proxyRmw((state) => {
    if (options.replace === true) state.profiles = []`));
  edits.push(E(store, `    this.#proxyWrite(state)
    return { importedCount: imported, warnings, format: parsed.format, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `    return { importedCount: imported, warnings, format: parsed.format, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  edits.push(E(store, `    const latest = this.#proxyRead()
    const target = latest.profiles.find((p) => String(p.id) === key)`, `    return withFileLockSync(this.#proxyFile(), () => {
      const latest = this.#proxyRead()
      const target = latest.profiles.find((p) => String(p.id) === key)`));
  edits.push(E(store, `    return { latencyMs: got.latencyMs, ok: got.ok, error: got.error, profiles: latest.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `      return { latencyMs: got.latencyMs, ok: got.ok, error: got.error, profiles: latest.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  edits.push(E(store, `    const latest = this.#proxyRead()
    state.profiles = latest.profiles`, `    return withFileLockSync(this.#proxyFile(), () => {
    const latest = this.#proxyRead() // r43-lock
    state.profiles = latest.profiles`));
  edits.push(E(store, `      profiles: state.profiles.map((p) => this.#proxyPublic(p)),
    }
  }

  /**
   * 让某个节点成为「当前生效节点」。`, `      profiles: state.profiles.map((p) => this.#proxyPublic(p)),
    }
    })
  }

  /**
   * 让某个节点成为「当前生效节点」。`));
  edits.push(E(store, `    const fresh = this.#proxyRead()
    const live = fresh.profiles.find((p) => String(p.id) === key)`, `    return withFileLockSync(this.#proxyFile(), () => {
    const fresh = this.#proxyRead() // r43-lock
    const live = fresh.profiles.find((p) => String(p.id) === key)`));
  edits.push(E(store, `      profiles: fresh.profiles.map((p) => this.#proxyPublic(p)),
    }
  }

  /** 测所有启用的节点，挑延迟最低的那个设为生效节点。 */`, `      profiles: fresh.profiles.map((p) => this.#proxyPublic(p)),
    }
    })
  }

  /** 测所有启用的节点，挑延迟最低的那个设为生效节点。 */`));
  edits.push(E(store, `    const state = this.#proxyRead()
    state.activeId = alive[0].id`, `    return withFileLockSync(this.#proxyFile(), () => {
    const state = this.#proxyRead() // r43-lock
    state.activeId = alive[0].id`));
  edits.push(E(store, `      profiles: state.profiles.map((p) => this.#proxyPublic(p)),
    }
  }

  proxyPoolDisconnect() {`, `      profiles: state.profiles.map((p) => this.#proxyPublic(p)),
    }
    })
  }

  proxyPoolDisconnect() {`));
  edits.push(E(store, `  proxyPoolDisconnect() {
    const state = this.#proxyRead()`, `  proxyPoolDisconnect() {
    return withFileLockSync(this.#proxyFile(), () => {
    const state = this.#proxyRead()`));
  edits.push(E(store, `    return { ok: true, activeId: '', previous: was, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
  }`, `    return { ok: true, activeId: '', previous: was, profiles: state.profiles.map((p) => this.#proxyPublic(p)) }
    })
  }`));
  // ── SEC-02：模板默认只从 GitHub 官方固定提交下载，移除第三方镜像；下载限额 + 独占随机临时路径 ──
  const boot = "lib/redteam/bootstrap-runtime.js";
  edits.push(E(boot, `const GIT_URLS = [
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
]`, `const TEMPLATES_COMMIT = 'b482b29b9d61db8d518dd7e1748b17308081b35c'
/* 默认源只认 GitHub 官方固定提交；第三方镜像已移除，环境变量覆盖属于显式运维选择。 */
const GIT_URLS = []

const TAR_URLS = [
  'https://github.com/projectdiscovery/nuclei-templates/archive/' + TEMPLATES_COMMIT + '.tar.gz',
  'https://codeload.github.com/projectdiscovery/nuclei-templates/tar.gz/' + TEMPLATES_COMMIT,
]

const ZIP_URLS = [
  'https://github.com/projectdiscovery/nuclei-templates/archive/' + TEMPLATES_COMMIT + '.zip',
  'https://codeload.github.com/projectdiscovery/nuclei-templates/zip/' + TEMPLATES_COMMIT,
]
const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024`));
  edits.push(E(boot, "  appendFileSync, cpSync, createWriteStream, existsSync, mkdirSync,\n  readFileSync", "  appendFileSync, cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync,\n  readFileSync"));
  edits.push(E(boot, `function downloadFile(url, dest, timeoutMs) {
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
          /* 重定向目标必须仍是 http(s)。\`new URL('file:///etc/passwd', target)\`
             会成功解析，紧接着 \`visit\` 里 \`lib.get\` 就是 ERR_INVALID_PROTOCOL ——
             而这段跑在宿主的响应回调里，抛出去没人接，直接掀掉进程。
             同一个 \`new URL\` 也可能对畸形 Location 抛错，所以解析本身也要包起来。 */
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
}`, `function downloadFile(url, dest, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false
    let out = null
    const fail = (error) => {
      if (settled) return
      settled = true
      try { if (out) out.destroy() } catch { /* ignore */ }
      try { unlinkSync(dest) } catch { /* ignore */ }
      reject(error)
    }
    const visit = (target, hops) => {
      if (settled) return
      if (hops > 6) { fail(new Error('redirect')); return }
      const lib = target.startsWith('http:') ? http : https
      const req = lib.get(target, {
        headers: { 'User-Agent': 'dsh-purge-safe-redteam' },
      }, (res) => {
        const code = res.statusCode || 0
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume()
          let next = null
          try { next = new URL(res.headers.location, target) } catch { fail(new Error('重定向地址无法解析：' + String(res.headers.location).slice(0, 120))); return }
          if (next.protocol !== 'http:' && next.protocol !== 'https:') { fail(new Error('重定向到非 HTTP(S) 协议：' + next.protocol)); return }
          visit(next.href, hops + 1)
          return
        }
        if (code !== 200) { res.resume(); fail(new Error('HTTP ' + code)); return }
        mkdirSync(dirname(dest), { recursive: true, mode: 0o700 })
        out = createWriteStream(dest, { flags: 'wx', mode: 0o600 })
        let bytes = 0
        res.on('data', (chunk) => {
          bytes += chunk.length
          if (bytes > MAX_DOWNLOAD_BYTES) {
            res.destroy()
            fail(new Error('模板下载超过大小上限 ' + MAX_DOWNLOAD_BYTES + ' 字节'))
          }
        })
        out.on('error', fail)
        res.on('error', fail)
        out.on('finish', () => { if (!settled) { settled = true; resolve(dest) } })
        res.pipe(out)
      })
      req.setTimeout(timeoutMs, () => { req.destroy(); fail(new Error('timeout')) })
      req.on('error', fail)
    }
    visit(url, 0)
  })
}`));
  edits.push(E(boot, `function gitCloneTemplates(url, dest, timeoutMs) {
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
}`, `function gitCloneTemplates(url, dest, timeoutMs) {
  const base = mkdtempSync(join(tmpdir(), 'dsh-purge-safe-nuclei-git-'))
  const staging = join(base, 'repo')
  try {
    runHidden('git', [
      'clone', '--depth', '1', '--single-branch', '--branch', 'main', url, staging,
    ], timeoutMs, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
    const inner = innerTemplatesDir(staging)
    if (!inner) throw new Error('git clone 里没有模板')
    moveDir(inner, dest)
    if (!looksLikeTemplates(dest)) throw new Error('git clone 不完整')
    return dest
  } finally { rmSync(base, { recursive: true, force: true }) }
}`));
  edits.push(E(boot, `function extractArchive(archive, dest, timeoutMs, gzip) {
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
}`, `function extractArchive(archive, dest, timeoutMs, gzip) {
  mkdirSync(dest, { recursive: true, mode: 0o700 })
  if (!gzip) { extractZipArchive(archive, dest); return 'node' }
  const names = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
    .split(/\\r?\\n/).filter(Boolean)
  for (const name of names) {
    const clean = name.replace(/\\\\/g, '/')
    if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) throw new Error('归档包含越界路径：' + name.slice(0, 120))
  }
  const verbose = execFileSync('tar', ['-tvzf', archive], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
    .split(/\\r?\\n/).filter(Boolean)
  for (const line of verbose) if (!/^[-d]/.test(line)) throw new Error('归档包含链接或特殊条目，拒绝解压')
  runHidden('tar', ['-xzf', archive, '-C', dest], timeoutMs)
  return 'tar'
}`));
  edits.push(E(boot, `async function downloadAndExtract(url, dest, timeoutMs, kind) {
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
}`, `async function downloadAndExtract(url, dest, timeoutMs, kind) {
  const base = mkdtempSync(join(tmpdir(), 'dsh-purge-safe-nuclei-'))
  const archive = join(base, 'templates.' + (kind === 'tgz' ? 'tgz' : 'zip'))
  const staging = join(base, 'extract')
  try {
    await downloadFile(url, archive, timeoutMs)
    extractArchive(archive, staging, timeoutMs, kind === 'tgz')
    const inner = innerTemplatesDir(staging)
    if (!inner) throw new Error(kind + ' 里没有模板')
    moveDir(inner, dest)
    if (!looksLikeTemplates(dest)) throw new Error('解压后模板不完整')
    return dest
  } finally { rmSync(base, { recursive: true, force: true }) }
}`));
  // ── SEC-03：卸载重启 helper 使用随机独占 0600 临时文件 ──
  edits.push(E("lib/web.js", 'import { fileURLToPath } from "node:url";\nimport * as core from "./core.js";', 'import { fileURLToPath } from "node:url";\nimport { randomBytes } from "node:crypto";\nimport * as core from "./core.js";'));
  edits.push(E("lib/web.js", `  const dest = path.join(os.tmpdir(), \`dsh-purge-uninst-\${process.pid}.mjs\`);
  fs.copyFileSync(src, dest);`, `  const dest = path.join(os.tmpdir(), \`dsh-purge-uninst-\${process.pid}-\${randomBytes(8).toString("hex")}.mjs\`);
  fs.writeFileSync(dest, fs.readFileSync(src), { flag: "wx", mode: 0o600 });`));
  edits.push(E("lib/desktop.js", `  const dest = path.join(os.tmpdir(), \`dsh-purge-uninst-\${process.pid}.mjs\`);
  fs.copyFileSync(src, dest);`, `  const dest = path.join(os.tmpdir(), \`dsh-purge-uninst-\${process.pid}-\${randomBytes(8).toString("hex")}.mjs\`);
  fs.writeFileSync(dest, fs.readFileSync(src), { flag: "wx", mode: 0o600 });`));
  // ── SEC-01：状态变更 op 只能 POST；GET 不写 last-cwd ──
  const idx = "lib/index.js";
  edits.push(E(idx, "async function handleRulesOp(op, body, queryId, queryCwd, dshHome, budgets) {", "async function handleRulesOp(op, body, queryId, queryCwd, dshHome, budgets, allowSideEffects = true) {"));
  edits.push(E(idx, "  if (cwdHint) {\n    try { rules.writeLastCwd(dshHome, cwdHint); } catch { /* ignore */ }\n  }", "  if (cwdHint && allowSideEffects) {\n    try { rules.writeLastCwd(dshHome, cwdHint); } catch { /* ignore */ }\n  }"));
  edits.push(E(idx, "      const result = await handleRulesOp(op, body, url.searchParams.get(\"id\"), url.searchParams.get(\"cwd\"), home, budgets);\n      sendJson(response, result.status || 200, result);", "      const readOnly = request.method === \"GET\" || request.method === \"HEAD\";\n      if (readOnly && !new Set([\"status\", \"scan\", \"scan-cwd\", \"read\"]).has(op)) {\n        response.writeHead(405, { allow: \"POST, OPTIONS\", \"content-type\": \"application/json; charset=utf-8\" });\n        response.end(JSON.stringify({ ok: false, error: \"write op requires POST: \" + op }));\n        return;\n      }\n      const result = await handleRulesOp(op, body, url.searchParams.get(\"id\"), url.searchParams.get(\"cwd\"), home, budgets, !readOnly);\n      sendJson(response, result.status || 200, result);"));
  edits.push(E(idx, "      const result = await handleSkillsOp(op, body, url.searchParams.get(\"id\"));", "      if (request.method !== \"POST\" && !new Set([\"status\", \"read\"]).has(op)) {\n        response.writeHead(405, { allow: \"POST, OPTIONS\", \"content-type\": \"application/json; charset=utf-8\" });\n        response.end(JSON.stringify({ ok: false, error: \"write op requires POST: \" + op }));\n        return;\n      }\n      const result = await handleSkillsOp(op, body, url.searchParams.get(\"id\")) /* r43-post-only */;"));
  // ── SEC-04：旧 POC 行的 code 也必须限定在 pocs/ 内 ──
  edits.push(E(store, `    if (next.content !== row.content) {
      const filename = 'poc.txt'
      const dir = join(this.pocsDirOf(), row.code)
      mkdirSync(dir, { recursive: true })
      next.path = join(dir, row.path ? basename(row.path) : filename)
      writeFileSync(next.path, next.content || '', 'utf8')
    }`, `    if (next.content !== row.content) {
      const filename = 'poc.txt'
      const dir = assertPathWithin(join(this.pocsDirOf(), row.code), [this.pocsDirOf()])
      mkdirSync(dir, { recursive: true })
      next.path = assertPathWithin(join(dir, row.path ? basename(row.path) : filename), [this.pocsDirOf()])
      writeFileSync(next.path, next.content || '', 'utf8')
    }`));
  edits.push(E(store, `      const dir = join(this.pocsDirOf(), row.code)
      if (existsSync(dir) && dir.startsWith(this.pocsDirOf())) {
        removedFiles = readdirSync(dir).length
        removeTreeNoFollowSync(dir)
      }`, `      const pocsRoot = assertPathWithin(this.pocsDirOf(), [this.pocsDirOf()])
      const dir = assertPathWithin(join(this.pocsDirOf(), row.code), [this.pocsDirOf()])
      if (dir === pocsRoot) throw new Error('invalid poc.code: 指向 pocs 根目录')
      if (existsSync(dir)) {
        removedFiles = readdirSync(dir).length
        removeTreeNoFollowSync(dir)
      }`));
  const client = "client.js";
  // ── UI-04：恢复默认提示词失败不覆盖输入；成功也仅在不编辑时落地 ──
  edits.push(E(client, `  const restoreOverride = useCallback(() => {
    if (!defaultOverride) return;
    const tr = t;
    const ticket = ++actionTicket.current;
    overrideRef.current = defaultOverride;
    setOverride(defaultOverride);
    setPatchBusy(true);
    setNotice({ kind: "idle", text: "" });
    apiJson("/dsh-purge/override", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: defaultOverride })
    }).then((d) => {
      if (ticket !== actionTicket.current) return;
      if (!d || !d.ok) {
        setNotice({
          kind: "error",
          text: tr("err.save", { error: d && d.error || "" })
        });
        return;
      }
      const unchanged = readPromptBox() === defaultOverride;
      if (typeof d.content === "string" && unchanged) {
        overrideRef.current = d.content;
        setOverride(d.content);
      }
      setNotice({
        kind: "ok",
        text: unchanged ? tr("saved.restoreInject") : t("panel.resetPending")
      });
    }).catch((e) => {
      if (ticket !== actionTicket.current) return;
      setNotice({
        kind: "error",
        text: tr("err.save", { error: e.message })
      });
    }).finally(() => {
      if (ticket === actionTicket.current) setPatchBusy(false);
    });
  }, [defaultOverride, t]);`, `  const restoreOverride = useCallback(() => {
    if (!defaultOverride) return;
    const tr = t;
    const ticket = ++actionTicket.current;
    const previous = readPromptBox();
    setPatchBusy(true);
    setNotice({ kind: "idle", text: "" });
    apiJson("/dsh-purge/override", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: defaultOverride })
    }).then((d) => {
      if (ticket !== actionTicket.current) return;
      if (!d || !d.ok) {
        setNotice({ kind: "error", text: tr("err.save", { error: d && d.error || "" }) });
        return;
      }
      const unchanged = readPromptBox() === previous;
      if (unchanged) {
        const next = typeof d.content === "string" ? d.content : defaultOverride;
        overrideRef.current = next;
        setOverride(next);
      }
      setNotice({
        kind: "ok",
        text: unchanged ? tr("saved.restoreInject") : t("panel.resetPending")
      });
    }).catch((e) => {
      if (ticket !== actionTicket.current) return;
      setNotice({ kind: "error", text: tr("err.save", { error: e.message }) });
    }).finally(() => {
      if (ticket === actionTicket.current) setPatchBusy(false);
    });
  }, [defaultOverride, t]);`));
  // ── UI-07：Hooks deny 开关只在服务端确认后更新 ──
  edits.push(E(client, `    if (!cfg || busy) return;
    setCfg({ hooksDenyBypass });
    setBusy(true);`, `    if (!cfg || busy) return;
    setBusy(true);`));
  // ── UI-10：更新弹窗恢复可访问语义、Esc 关闭与初始焦点 ──
  edits.push(E(client, `          className: "rt-modal",
          "aria-hidden": "true",
          onClick: closeModal`, `          className: "rt-modal",
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": "rt-update-title",
          tabIndex: -1,
          onKeyDown: (e) => {
            if (e.key === "Escape") { e.stopPropagation(); closeModal(); return; }
            if (e.key !== "Tab") return;
            const nodes = e.currentTarget.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
            const focusables = Array.from(nodes).filter((el) => !el.disabled);
            if (!focusables.length) { e.preventDefault(); return; }
            const first = focusables[0], last = focusables[focusables.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === e.currentTarget)) {
              e.preventDefault(); last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault(); first.focus();
            }
          },
          onClick: closeModal`));
  edits.push(E(client, `          h2("h4", { style: { marginTop: 0 } }, "\\u66F4\\u65B0 RedTeam \\u6A21\\u5F0F"),`, `          h2("h4", { id: "rt-update-title", style: { marginTop: 0 } }, "\\u66F4\\u65B0 RedTeam \\u6A21\\u5F0F"),`));
  edits.push(E(client, `          h2("button", { className: "rt-btn", onClick: closeModal }, "\\u5173\\u95ED")`, `          h2("button", { className: "rt-btn", autoFocus: true, onClick: closeModal }, "\\u5173\\u95ED")`));
  // ── UI-11：行级键盘事件不吞内部按钮的 Enter/Space ──
  edits.push(E(client, `          onKeyDown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openRule(r.id);
            }
          }`, `          onKeyDown: (e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openRule(r.id);
            }
          }`));
  edits.push(E(client, `          onKeyDown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openSkill(item.id);
            }
          }`, `          onKeyDown: (e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openSkill(item.id);
            }
          }`));
  // ── UI-05 / UI-14：提示词草稿脏标记、角色切换确认、全部恢复 6 角色确认 ──
  edits.push(E(client, `    const [busy, setBusy] = import_react2.default.useState(false);
    import_react2.default.useEffect(() => {
      api(eng ? { op: "prompts", engagement: eng } : { op: "prompts" }).then(`, `    const [busy, setBusy] = import_react2.default.useState(false);
    const dirtyRef = import_react2.default.useRef(false);
    const draftRoleRef = import_react2.default.useRef(null);
    const promptEngRef = import_react2.default.useRef(eng);
    import_react2.default.useEffect(() => {
      if (promptEngRef.current !== eng) {
        promptEngRef.current = eng;
        dirtyRef.current = false;
        draftRoleRef.current = null;
        setActive(null);
      }
      api(eng ? { op: "prompts", engagement: eng } : { op: "prompts" }).then(`));
  edits.push(E(client, `    import_react2.default.useEffect(() => {
      const r = roles.find((x) => x.role === active);
      if (r) setDraft(r.content || "");
    }, [active, roles]);`, `    import_react2.default.useEffect(() => {
      const r = roles.find((x) => x.role === active);
      if (!r) return;
      if (dirtyRef.current && draftRoleRef.current === active) return;
      draftRoleRef.current = active;
      dirtyRef.current = false;
      setDraft(r.content || "");
    }, [active, roles]);`));
  edits.push(E(client, `          setRoles(
            (list) => list.map(
              (x) => x.role === active ? Object.assign({}, x, {
                content: draft,
                updated_at: (/* @__PURE__ */ new Date()).toISOString()
              }) : x
            )
          );
          setMsg({ ok: "\\u5DF2\\u4FDD\\u5B58" });`, `          setRoles(
            (list) => list.map(
              (x) => x.role === active ? Object.assign({}, x, {
                content: draft,
                updated_at: (/* @__PURE__ */ new Date()).toISOString()
              }) : x
            )
          );
          dirtyRef.current = false;
          draftRoleRef.current = active;
          setMsg({ ok: "\\u5DF2\\u4FDD\\u5B58" }); `));
  edits.push(E(client, `                setRoles(rr.roles || []);
                const cur2 = (rr.roles || []).find((x) => x.role === active);
                if (cur2) setDraft(cur2.content || "");`, `                setRoles(rr.roles || []);
                const cur2 = (rr.roles || []).find((x) => x.role === active);
                dirtyRef.current = false;
                draftRoleRef.current = active;
                if (cur2) setDraft(cur2.content || "");`));
  edits.push(E(client, `            () => {
              setActive(r.role);
              setMsg(null);
            },`, `            () => {
              if (r.role === active) return;
              if (dirtyRef.current && !window.confirm("当前角色有未保存修改，切换会丢弃这些修改。继续？")) return;
              dirtyRef.current = false;
              setActive(r.role);
              setMsg(null);
            },`));
  edits.push(E(client, `              title: "\\u56DB\\u4E2A\\u89D2\\u8272\\u5168\\u90E8\\u6062\\u590D\\u6210\\u5185\\u7F6E\\u6700\\u65B0\\u7248\\u63D0\\u793A\\u8BCD",
              onClick: () => reset(true)`, `              title: "全部角色（6 个）恢复成内置最新版提示词",
              onClick: () => {
                if (!window.confirm("确认把全部 6 个角色恢复成内置最新版提示词？这会覆盖全部自定义提示词。")) return;
                reset(true);
              },`));
  edits.push(E(client, `            onChange: (e) => setDraft(e.target.value),
            placeholder: "\\u8BE5\\u89D2\\u8272\\u7684\\u7CFB\\u7EDF\\u63D0\\u793A\\u8BCD\\uFF08Markdown\\uFF09"`, `            onChange: (e) => {
              dirtyRef.current = true;
              draftRoleRef.current = active;
              setDraft(e.target.value);
            },
            placeholder: "\\u8BE5\\u89D2\\u8272\\u7684\\u7CFB\\u7EDF\\u63D0\\u793A\\u8BCD\\uFF08Markdown\\uFF09"`));
  // ── UI-08：SessionTab 请求序号、切靶标清空、写接口检查 ok:false ──
  edits.push(E(client, `    const load = () => {
      if (!eng) return;
      api({ op: "sessions", engagement: eng }).then(
        (r) => {
          if (!r || r.ok === false) {
            setErr(r && r.error || "\\u8BFB\\u53D6\\u5931\\u8D25");
            return;
          }
          setErr(null);
          setData(r);
        },
        (e) => setErr(String(e && e.message || e))
      );
    };
    import_react2.default.useEffect(load, [eng, refreshKey]);`, `    const sessEngRef = import_react2.default.useRef(eng);
    sessEngRef.current = eng;
    const sessSeq = import_react2.default.useRef(0);
    const load = () => {
      if (!eng) return;
      const myEng = eng;
      const my = ++sessSeq.current;
      api({ op: "sessions", engagement: eng }).then(
        (r) => {
          if (my !== sessSeq.current || myEng !== sessEngRef.current) return;
          if (!r || r.ok === false) {
            setErr(r && r.error || "\\u8BFB\\u53D6\\u5931\\u8D25");
            return;
          }
          setErr(null);
          setData(r);
        },
        (e) => { if (my === sessSeq.current && myEng === sessEngRef.current) setErr(String(e && e.message || e)); }
      );
    };
    import_react2.default.useEffect(() => {
      setData(null); setErr(null); setMsg(null); setBusy(false);
      load();
      return () => { sessSeq.current += 1; };
    }, [eng, refreshKey]);`));
  edits.push(E(client, `    const markTunnel = (t, status) => {
      setMsg(null);
      api({
        op: "updateTunnel",
        engagement: eng,
        id: t.id,
        patch: { status, check_note: "\\u754C\\u9762\\u624B\\u52A8\\u6807\\u8BB0" }
      }).then(
        () => load(),
        (e) => setMsg({ err: String(e && e.message || e) })
      );
    };`, `    const markTunnel = (t, status) => {
      const startEng = eng;
      setMsg(null);
      api({
        op: "updateTunnel",
        engagement: eng,
        id: t.id,
        patch: { status, check_note: "\\u754C\\u9762\\u624B\\u52A8\\u6807\\u8BB0" }
      }).then(
        (r) => {
          if (startEng !== sessEngRef.current) return;
          if (!r || r.ok === false) { setMsg({ err: r && r.error || "隧道标记失败" }); return; }
          setMsg({ ok: "已更新隧道状态" });
          load();
        },
        (e) => { if (startEng === sessEngRef.current) setMsg({ err: String(e && e.message || e) }); }
      );
    };`));
  edits.push(E(client, `    const markShell = (w, status) => {
      setMsg(null);
      api({
        op: "updateWebshell",
        engagement: eng,
        id: w.id,
        patch: { status, check_note: "\\u754C\\u9762\\u624B\\u52A8\\u6807\\u8BB0" }
      }).then(
        () => load(),
        (e) => setMsg({ err: String(e && e.message || e) })
      );
    };`, `    const markShell = (w, status) => {
      const startEng = eng;
      setMsg(null);
      api({
        op: "updateWebshell",
        engagement: eng,
        id: w.id,
        patch: { status, check_note: "\\u754C\\u9762\\u624B\\u52A8\\u6807\\u8BB0" }
      }).then(
        (r) => {
          if (startEng !== sessEngRef.current) return;
          if (!r || r.ok === false) { setMsg({ err: r && r.error || "WebShell 标记失败" }); return; }
          setMsg({ ok: "已更新 WebShell 状态" });
          load();
        },
        (e) => { if (startEng === sessEngRef.current) setMsg({ err: String(e && e.message || e) }); }
      );
    };`));
  // ── UI-09：截图加载失败有错误态与重试，不再永久「载入中」 ──
  edits.push(E(client, `  const shotSrc = (eng, id) => shotCache.get(eng + ":" + id) || null;
  const loadShot = (eng, id) => {
    const key = eng + ":" + id;
    if (shotCache.has(key) || shotLoading.has(key)) return;
    const p = api({ op: "shotData", engagement: eng, id }).then((r) => {
      shotCache.set(
        key,
        r && r.base64 ? "data:" + (r.mime || "image/png") + ";base64," + r.base64 : ""
      );
      shotLoading.delete(key);
      const snap = Object.assign({}, ui);
      for (const f of Array.from(subs)) {
        try {
          f(snap);
        } catch {
        }
      }
    }).catch(() => {
      shotLoading.delete(key);
    });
    shotLoading.set(key, p);
  };`, `  const shotSrc = (eng, id) => shotCache.has(eng + ":" + id) ? shotCache.get(eng + ":" + id) : null;
  const notifyShot = () => {
    const snap = Object.assign({}, ui);
    for (const f of Array.from(subs)) {
      try { f(snap); } catch { /* ignore */ }
    }
  };
  const loadShot = (eng, id) => {
    const key = eng + ":" + id;
    if (shotCache.has(key) || shotLoading.has(key)) return;
    const p = api({ op: "shotData", engagement: eng, id }).then((r) => {
      if (!r || r.ok === false || !r.base64) {
        shotCache.set(key, { error: (r && r.error) || "截图数据不可用" });
      } else {
        shotCache.set(key, { src: "data:" + (r.mime || "image/png") + ";base64," + r.base64 });
      }
      shotLoading.delete(key);
      notifyShot();
    }).catch((e) => {
      shotCache.set(key, { error: String((e && e.message) || e) });
      shotLoading.delete(key);
      notifyShot();
    });
    shotLoading.set(key, p);
  };`));
  edits.push(E(client, `  const ShotImage = ({ eng, shot, height }) => {
    const [zoom, setZoom] = import_react2.default.useState(false);
    const src = shotSrc(eng, shot.id);
    if (src === null) {
      loadShot(eng, shot.id);
    }`, `  const ShotImage = ({ eng, shot, height }) => {
    const [zoom, setZoom] = import_react2.default.useState(false);
    const [, setRetryTick] = import_react2.default.useState(0);
    const meta = shotSrc(eng, shot.id);
    const src = meta && meta.src ? meta.src : null;
    const shotErr = meta && meta.error ? String(meta.error) : "";
    if (meta === null) {
      loadShot(eng, shot.id);
    }`));
  edits.push(E(client, `      src === null ? h2(
        "div",
        {
          className: "rt-shot-thumb rt-shot-loading",
          style: { height: (height || 96) + "px" }
        },
        "\\u8F7D\\u5165\\u4E2D\\u2026"
      ) : h2("img", {`, `      shotErr ? h2(
        "div",
        {
          className: "rt-shot-thumb rt-shot-error",
          style: { height: (height || 96) + "px" }
        },
        h2("span", null, "截图加载失败：" + shotErr),
        h2("button", {
          className: "rt-btn",
          onClick: (e) => {
            e.stopPropagation();
            const key = eng + ":" + shot.id;
            shotCache.delete(key);
            shotLoading.delete(key);
            setRetryTick((n) => n + 1);
          }
        }, "重试")
      ) : src === null ? h2(
        "div",
        {
          className: "rt-shot-thumb rt-shot-loading",
          style: { height: (height || 96) + "px" }
        },
        "\\u8F7D\\u5165\\u4E2D\\u2026"
      ) : h2("img", {`));
  // ── UI-01：ScoreTab 跨靶标表单残留 + 请求序号 ──
  edits.push(E(client, `    const [msg, setMsg] = import_react2.default.useState(null);
    const load = () => {
      if (!eng) return;
      setBusy(true);
      api({ op: "scores", engagement: eng }).then(
        (r) => {
          setBusy(false);
          if (!r || r.ok === false) {
            setErr(r && r.error || "\\u8BFB\\u53D6\\u5931\\u8D25");
            return;
          }
          setErr(null);
          setData(r);
        },
        (e) => {
          setBusy(false);
          setErr(String(e && e.message || e));
        }
      );
    };
    import_react2.default.useEffect(load, [eng, refreshKey]);`, `    const [msg, setMsg] = import_react2.default.useState(null);
    const scoreEngRef = import_react2.default.useRef(eng);
    scoreEngRef.current = eng;
    const scoreSeq = import_react2.default.useRef(0);
    const load = () => {
      if (!eng) return;
      const myEng = eng;
      const my = ++scoreSeq.current;
      setBusy(true);
      api({ op: "scores", engagement: eng }).then(
        (r) => {
          if (my !== scoreSeq.current || myEng !== scoreEngRef.current) return;
          setBusy(false);
          if (!r || r.ok === false) {
            setErr(r && r.error || "\\u8BFB\\u53D6\\u5931\\u8D25");
            return;
          }
          setErr(null);
          setData(r);
        },
        (e) => {
          if (my !== scoreSeq.current || myEng !== scoreEngRef.current) return;
          setBusy(false);
          setErr(String(e && e.message || e));
        }
      );
    };
    import_react2.default.useEffect(() => {
      setForm(null); setOpenId(null); setMsg(null); setErr(null); setData(null); setBusy(false);
      load();
      return () => { scoreSeq.current += 1; };
    }, [eng, refreshKey]);`));
  edits.push(E(client, `    const save = () => {
      if (!form || !form.name) {`, `    const save = () => {
      const startEng = eng;
      if (!form || !form.name) {`));
  edits.push(E(client, `      api({ op: "saveScorePoint", engagement: eng, point: form }).then(
        (r) => {
          setBusy(false);`, `      api({ op: "saveScorePoint", engagement: eng, point: form }).then(
        (r) => {
          if (startEng !== scoreEngRef.current) return;
          setBusy(false);`));
  edits.push(E(client, `          setForm(null);
          load();
        },
        (e) => {
          setBusy(false);
          setMsg({ err: String(e && e.message || e) });
        }
      );
    };
    const remove = () => {
      if (!form || !form.id) {`, `          setForm(null);
          load();
        },
        (e) => {
          if (startEng !== scoreEngRef.current) return;
          setBusy(false);
          setMsg({ err: String(e && e.message || e) });
        }
      );
    };
    const remove = () => {
      const startEng = eng;
      if (!form || !form.id) {`));
  edits.push(E(client, `      api({ op: "deleteScorePoint", engagement: eng, id: form.id }).then(
        (r) => {
          setBusy(false);`, `      api({ op: "deleteScorePoint", engagement: eng, id: form.id }).then(
        (r) => {
          if (startEng !== scoreEngRef.current) return;
          setBusy(false);`));
  edits.push(E(client, `          setForm(null);
          setOpenId(null);
          load();
        },
        (e) => {
          setBusy(false);
          setMsg({ err: String(e && e.message || e) });
        }
      );
    };
    const summary = data && data.summary || {`, `          setForm(null);
          setOpenId(null);
          load();
        },
        (e) => {
          if (startEng !== scoreEngRef.current) return;
          setBusy(false);
          setMsg({ err: String(e && e.message || e) });
        }
      );
    };
    const summary = data && data.summary || {`));
  // ── UI-02：FindingsTab 切靶标立即清空旧行，旧响应/旧按钮不得写新靶标 ──
  edits.push(E(client, `    const load = () => {
      if (!eng) return;
      api({
        op: "vulns",
        engagement: eng,
        severity: sev || void 0,
        status: status || void 0,
        q: qApplied || void 0,
        limit: 200
      }).then(
        (r) => {
          if (!r || r.ok === false) {
            setState({
              loading: false,
              error: r && r.error || "\\u67E5\\u8BE2\\u5931\\u8D25",
              total: 0,
              items: [],
              stats: null
            });
            return;
          }
          setState({
            loading: false,
            error: null,
            total: r.total,
            items: r.items || [],
            stats: r.stats || null
          });
        },
        (e) => setState({
          loading: false,
          error: String(e && e.message || e),
          total: 0,
          items: [],
          stats: null
        })
      );
      api({ op: "credentials", engagement: eng }).then(
        (r) => setCreds(r && r.items || []),
        () => {
        }
      );
      api({ op: "access", engagement: eng }).then(
        (r) => setAccesses(r && r.items || []),
        () => {
        }
      );
      api({ op: "attackFiles", engagement: eng }).then(
        (r) => setFiles(r && r.items || []),
        () => {
        }
      );
    };
    import_react2.default.useEffect(load, [eng, sev, status, qApplied, refreshKey]);`, `    const findEngRef = import_react2.default.useRef(eng);
    findEngRef.current = eng;
    const findSeq = import_react2.default.useRef(0);
    const load = () => {
      if (!eng) return;
      const myEng = eng;
      const my = ++findSeq.current;
      const live = () => my === findSeq.current && myEng === findEngRef.current;
      setState((prev) => Object.assign({}, prev, { loading: true, error: null }));
      api({
        op: "vulns",
        engagement: eng,
        severity: sev || void 0,
        status: status || void 0,
        q: qApplied || void 0,
        limit: 200
      }).then(
        (r) => {
          if (!live()) return;
          if (!r || r.ok === false) {
            setState({
              loading: false,
              error: r && r.error || "\\u67E5\\u8BE2\\u5931\\u8D25",
              total: 0,
              items: [],
              stats: null
            });
            return;
          }
          setState({
            loading: false,
            error: null,
            total: r.total,
            items: r.items || [],
            stats: r.stats || null
          });
        },
        (e) => { if (!live()) return; setState({
          loading: false,
          error: String(e && e.message || e),
          total: 0,
          items: [],
          stats: null
        }); }
      );
      const aux = (op, setter, label) => api({ op, engagement: myEng }).then(
        (r) => {
          if (!live()) return;
          if (!r || r.ok === false) { setMsg({ err: label + "读取失败：" + ((r && r.error) || "未知错误") }); setter([]); return; }
          setter(r.items || []);
        },
        (e) => { if (live()) setMsg({ err: label + "读取失败：" + String((e && e.message) || e) }); }
      );
      aux("credentials", setCreds, "凭据");
      aux("access", setAccesses, "访问入口");
      aux("attackFiles", setFiles, "攻击文件");
    };
    import_react2.default.useEffect(() => {
      setState({ loading: true, error: null, total: 0, items: [], stats: null });
      setCreds([]); setAccesses([]); setFiles([]); setOpenId(null); setMsg(null);
      load();
      return () => { findSeq.current += 1; };
    }, [eng, sev, status, qApplied, refreshKey]);`));
  edits.push(E(client, `    const setVulnStatus = (id, next) => {
      setMsg(null);
      api({
        op: "updateVuln",
        engagement: eng,
        id,
        patch: { status: next }
      }).then(
        (r) => {
          if (!r || r.ok === false) {
            setMsg({ err: r && r.error || "\\u66F4\\u65B0\\u5931\\u8D25" });
            return;
          }
          setMsg({ ok: "\\u5DF2\\u66F4\\u65B0\\u4E3A\\u300C" + (STATUS_LABEL[next] || next) + "\\u300D" });
          load();
        },
        (e) => setMsg({ err: String(e && e.message || e) })
      );
    };`, `    const setVulnStatus = (id, next) => {
      const startEng = eng;
      setMsg(null);
      api({
        op: "updateVuln",
        engagement: eng,
        id,
        patch: { status: next }
      }).then(
        (r) => {
          if (startEng !== findEngRef.current) return;
          if (!r || r.ok === false) {
            setMsg({ err: r && r.error || "\\u66F4\\u65B0\\u5931\\u8D25" });
            return;
          }
          setMsg({ ok: "\\u5DF2\\u66F4\\u65B0\\u4E3A\\u300C" + (STATUS_LABEL[next] || next) + "\\u300D" });
          load();
        },
        (e) => { if (startEng === findEngRef.current) setMsg({ err: String(e && e.message || e) }); }
      );
    };`));
  // ── DOC：随包不再指向上游指南，移除红队技能里的上游维护者家目录 ──
  edits.push(E("lib/install-registry.js", "见 docs/INSTALLATION.md（issue #7）", "见随包 README.md 的安装与排障章节"));
  edits.push(E("skills/redteam/vps-reverse-shell.md", "/home/ubuntu/rt/payloads/", "~/rt/payloads/"));
  edits.push(E("skills/redteam/vps-reverse-shell.md", "/home/ubuntu/rt/loot/dump.zip", "~/rt/loot/dump.zip"));
  edits.push(E("lib/index.js", "}\n\nconst plugin = {", "}\n\nexport { rulesHttpHandler, skillsHttpHandler };\n\nconst plugin = {"));
  // ── Community P1：thinking / doctor 在双 profile 下显式选 profile（env → --profile → desktop 回退） ──
  edits.push(E("bin/community.js", `const [op = "status", argument, argument2] = rawArgs,
  home = process.env.DSH_HOME || findDshHome();\n// Resolve the running/explicit installation`, `const [op = "status", argument, argument2] = rawArgs,
  home = process.env.DSH_HOME || findDshHome();
function cliProfileOptions() {
  if (process.env.PURGE_PROFILE_DIR) return { profile: process.env.PURGE_PROFILE_DIR };
  if (process.env.DSH_PROFILE) return { profile: process.env.DSH_PROFILE };
  const eq = rawArgs.find((a) => typeof a === "string" && a.startsWith("--profile="));
  if (eq) return { profile: eq.slice("--profile=".length) };
  const idx = rawArgs.indexOf("--profile");
  if (idx >= 0 && rawArgs[idx + 1]) return { profile: rawArgs[idx + 1] };
  try { if (home && fs.existsSync(path.join(home, "profiles", "desktop", "package.json"))) return { profile: "desktop" }; } catch {}
  return {};
}
const profileOptions = cliProfileOptions();\n// Resolve the running/explicit installation`));
  edits.push(E("bin/community.js", "      const saved = writeThinkingEffort(mode, home);", "      const saved = writeThinkingEffort(mode, home, profileOptions);"));
  edits.push(E("bin/community.js", "      const current = readThinkingEffort(home);", "      const current = readThinkingEffort(home, profileOptions);"));
  edits.push(E("bin/community.js", "    const effort = readThinkingEffort(home);", "    const effort = readThinkingEffort(home, profileOptions);"));
  // ── R43 复验补丁：deleteEngagement 绑定清理入锁、旧 NULL code 回填、KEV updated_at 同源 ──
  // deleteEngagement 已改为 Community 1.8.18 的归档别名；旧的 .trash 清理片段不再注入。
  edits.push(E(store, SNIP("r43-seed-orig.js"), SNIP("r43-seed-new.js")));
  edits.push(E(store, "      updated_at: updatedAt,\n      age_hours: ageHours,", "      updated_at: kevFresh && kevFresh.available ? Number(kevFresh.fetched_at || 0) : updatedAt,\n      age_hours: ageHours,"));
  edits.push(E(store, "      const dir = assertPathWithin(join(this.pocsDirOf(), row.code), [this.pocsDirOf()])\n      mkdirSync(dir, { recursive: true })", "      const dir = assertPathWithin(join(this.pocsDirOf(), row.code), [this.pocsDirOf()])\n      const pocsRoot = assertPathWithin(this.pocsDirOf(), [this.pocsDirOf()])\n      if (dir === pocsRoot) throw new Error('invalid poc.code: 指向 pocs 根目录')\n      mkdirSync(dir, { recursive: true })"));
  // ── SEC-02 复验补丁：intelUpdate nuclei 也固定提交、禁止未固定 git pull、解压前校验成员 ──
  edits.push(E(store, "      url: 'https://codeload.github.com/projectdiscovery/nuclei-templates/tar.gz/refs/heads/main',", "      url: 'https://codeload.github.com/projectdiscovery/nuclei-templates/tar.gz/b482b29b9d61db8d518dd7e1748b17308081b35c',"));
  edits.push(E(store, SNIP("r43-nuclei-git-orig.js"), SNIP("r43-nuclei-git-new.js")));
  edits.push(E(store, SNIP("r43-nuclei-extract-orig.js"), SNIP("r43-nuclei-extract-new.js")));
  // ── SEC-03 复验补丁：Windows asar rename 脚本也独占创建 ──
  edits.push(E("lib/desktop.js", '  fs.writeFileSync(script, ASAR_RENAME_WHEN_IDLE_SH, { encoding: "utf8", mode: 0o755 });', '  fs.writeFileSync(script, ASAR_RENAME_WHEN_IDLE_SH, { encoding: "utf8", mode: 0o755, flag: "wx" });'));

  // ── 复验补丁：UI 保存批次竞态、切靶标首帧重挂载、双击语义、更新弹窗 Esc/焦点归还 ──
  edits.push(E("client.js", "    const promptEngRef = import_react2.default.useRef(eng);\n    import_react2.default.useEffect(() => {", "    const promptEngRef = import_react2.default.useRef(eng);\n    const activeRoleRef = import_react2.default.useRef(active);\n    activeRoleRef.current = active;\n    const liveDraftRef = import_react2.default.useRef(draft);\n    liveDraftRef.current = draft;\n    import_react2.default.useEffect(() => {"));
  edits.push(E("client.js", "      setBusy(true);\n      setMsg(null);\n      api({\n        op: \"savePrompt\",\n        engagement: eng,\n        role: active,\n        content: draft\n      }).then(", "      const savedRole = active;\n      const savedDraft = draft;\n      setBusy(true);\n      setMsg(null);\n      api({\n        op: \"savePrompt\",\n        engagement: eng,\n        role: savedRole,\n        content: savedDraft\n      }).then("));
  edits.push(E("client.js", "          setRoles(\n            (list) => list.map(\n              (x) => x.role === active ? Object.assign({}, x, {\n                content: draft,\n                updated_at: (/* @__PURE__ */ new Date()).toISOString()\n              }) : x\n            )\n          );\n          dirtyRef.current = false;\n          draftRoleRef.current = active;", "          setRoles(\n            (list) => list.map(\n              (x) => x.role === savedRole ? Object.assign({}, x, {\n                content: savedDraft,\n                updated_at: (/* @__PURE__ */ new Date()).toISOString()\n              }) : x\n            )\n          );\n          if (activeRoleRef.current === savedRole && liveDraftRef.current === savedDraft) {\n            dirtyRef.current = false;\n            draftRoleRef.current = savedRole;\n          }"));
  edits.push(E("client.js", "h2(SessionTab, { engagement: eng, refreshKey })", "h2(SessionTab, { key: \"sessions-\" + eng, engagement: eng, refreshKey })"));
  edits.push(E("client.js", "    else if (st.tab === \"findings\")\n      body = h2(FindingsTab, { engagement: eng, refreshKey })", "    else if (st.tab === \"findings\")\n      body = h2(FindingsTab, { key: \"findings-\" + eng, engagement: eng, refreshKey })"));
  edits.push(E("client.js", "h2(ScoreTab, { engagement: eng, refreshKey })", "h2(ScoreTab, { key: \"scores-\" + eng, engagement: eng, refreshKey })"));
  edits.push(E("client.js", "    const [open, setOpen] = import_react2.default.useState(false);\n    const closeModal = () => setOpen(false);", "    const [open, setOpen] = import_react2.default.useState(false);\n    const triggerRef = import_react2.default.useRef(null);\n    const closeModal = () => {\n      setOpen(false);\n      if (triggerRef.current && typeof triggerRef.current.focus === \"function\") {\n        setTimeout(() => { try { triggerRef.current.focus(); } catch {} }, 0);\n      }\n    };"));
  edits.push(E("client.js", "          className: \"rt-btn rt-btn-primary\",\n          disabled: busy,\n          onClick: () => {\n            setOpen(true);\n          },", "          className: \"rt-btn rt-btn-primary\",\n          ref: triggerRef,\n          disabled: busy,\n          onClick: () => {\n            setOpen(true);\n          },"));
  // ── 1.9.14 复验补丁：HTTP 非 2xx 也会 resolve，跳过请求先检查 r.ok ──
  edits.push(E("client.js",
    "              redteamApiRequest({ op: \"platformEnvAdaptSkip\", skip: true }).then((r) => {\n" +
    "                setBusy(false);\n" +
    "                cacheRef.current = {\n" +
    "                  at: Date.now(),\n" +
    "                  ready: true,\n" +
    "                  skipped: true\n" +
    "                };\n" +
    "                setStatus(r);\n" +
    "                setOpen(false);\n" +
    "                setConfirmSkip(false);\n" +
    "              }).catch(() => {",
    "              redteamApiRequest({ op: \"platformEnvAdaptSkip\", skip: true }).then((r) => {\n" +
    "                setBusy(false);\n" +
    "                /* [dsh-purge-plus] HTTP 400/500 的 JSON 也会 resolve；先看 ok，不能把失败当跳过成功。 */\n" +
    "                if (!r || r.ok === false) {\n" +
    "                  setStatus({ ok: false, message: r && r.error ? r.error : t(\"envGate.lead\") });\n" +
    "                  return;\n" +
    "                }\n" +
    "                cacheRef.current = {\n" +
    "                  at: Date.now(),\n" +
    "                  ready: true,\n" +
    "                  skipped: true\n" +
    "                };\n" +
    "                setStatus(r);\n" +
    "                setOpen(false);\n" +
    "                setConfirmSkip(false);\n" +
    "              }).catch(() => {"));
  // ── 1.9.14 复验补丁：环境跳过请求失败不能本地放行 ──
  edits.push(E("client.js",
    "              }).catch(() => {\n" +
    "                setBusy(false);\n" +
    "                cacheRef.current = {\n" +
    "                  at: Date.now(),\n" +
    "                  ready: true,\n" +
    "                  skipped: true\n" +
    "                };\n" +
    "                setOpen(false);\n" +
    "              });",
    "              }).catch(() => {\n" +
    "                setBusy(false);\n" +
    "                /* [dsh-purge-plus] 跳过请求失败时不能把本地缓存标成 ready；保留对话框让用户重试。 */\n" +
    "                setStatus({ ok: false, message: t(\"envGate.lead\") });\n" +
    "              });"));
  // ── 1.9.14 复验补丁：nucleiTemplatesDir 必须是目录，避免把配置文件当模板目录替换 ──
  edits.push(E("lib/redteam/platform-config.js",
    "export function nucleiTemplatesDirOf(cfg, root) {\n" +
    "  const c = cfg || loadPlatformConfig(root)\n" +
    "  if (c.nucleiTemplatesDir && existsSync(c.nucleiTemplatesDir)) return resolve(c.nucleiTemplatesDir)\n" +
    "  return null\n" +
    "}",
    "export function nucleiTemplatesDirOf(cfg, root) {\n" +
    "  const c = cfg || loadPlatformConfig(root)\n" +
    "  if (c.nucleiTemplatesDir) {\n" +
    "    try {\n" +
    "      const dir = resolve(c.nucleiTemplatesDir)\n" +
    "      if (statSync(dir).isDirectory()) return dir\n" +
    "    } catch { /* 路径不存在或不可读：视为未配置 */ }\n" +
    "  }\n" +
    "  return null\n" +
    "}"));
  edits.push(E("lib/redteam/store-core.js",
    "  copyFileSync, lstatSync, appendFileSync, renameSync, rmdirSync, unlinkSync, cpSync,\n} from 'node:fs'",
    "  copyFileSync, lstatSync, appendFileSync, renameSync, rmdirSync, unlinkSync, cpSync, realpathSync,\n} from 'node:fs'"));
  return edits;
}
