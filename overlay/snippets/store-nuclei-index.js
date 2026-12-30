  #nucleiIndex(force = false) {
    const dir = this.nucleiTemplatesDir()
    const emptyCategories = () => POC_CATEGORIES.map((c) => ({ code: c.code, name: c.name, n: 0 }))
    if (dir === undefined) {
      this.#nucleiMemo = null
      return { dir: null, items: [], cve: 0, cve_ids: 0, byCategory: emptyCategories() }
    }
    const cachePath = this.#nucleiIndexPath()
    const maxAgeMs = 7 * 24 * 3600 * 1000
    /* 缓存文件可被旧版本、半截写入或人工修改：只验外层数组不够，
       items:[null] 会让快路径在解构时抛 TypeError。形状不合格就按坏缓存重建。 */
    const validItem = (entry) => Array.isArray(entry) && entry.length === 6
      && entry.every((value) => typeof value === 'string')
    const validCategory = (entry) => entry !== null && typeof entry === 'object'
      && typeof entry.code === 'string' && typeof entry.name === 'string' && Number.isInteger(entry.n)
    if (force !== true) {
      let cacheStat = null
      try { cacheStat = statSync(cachePath) } catch { cacheStat = null }
      const memo = this.#nucleiMemo
      if (
        memo && memo.dir === dir && memo.cachePath === cachePath
        && (Date.now() - memo.built_at < maxAgeMs)
        && ((cacheStat && memo.mtimeMs === cacheStat.mtimeMs && memo.size === cacheStat.size)
          || (!cacheStat && memo.mtimeMs === null))
      ) {
        return { dir, items: memo.items, cve: memo.cve, cve_ids: memo.cve_ids, byCategory: memo.byCategory, cached: true }
      }
      if (cacheStat) {
        try {
          const cached = JSON.parse(readFileSync(cachePath, 'utf8'))
          /* 目录没变、版本匹配且缓存不超过 7 天就直接用；旧版缓存会自动重建 */
          const fresh = cached && Number(cached.v || 0) === RedteamStore.NUCLEI_INDEX_VERSION && cached.dir === dir
            && Array.isArray(cached.items) && cached.items.every(validItem)
            && Array.isArray(cached.byCategory) && cached.byCategory.every(validCategory)
            && Number.isInteger(cached.cve) && Number.isInteger(cached.cve_ids)
            && (Date.now() - Number(cached.built_at || 0) < maxAgeMs)
          if (fresh) {
            this.#nucleiMemo = {
              dir, cachePath, mtimeMs: cacheStat.mtimeMs, size: cacheStat.size,
              built_at: Number(cached.built_at || 0),
              items: cached.items, cve: cached.cve, cve_ids: cached.cve_ids, byCategory: cached.byCategory,
            }
            return { dir, items: cached.items, cve: cached.cve, cve_ids: cached.cve_ids, byCategory: cached.byCategory, cached: true }
          }
        } catch { /* 缓存坏了就重建 */ }
      }
    }
    const items = []
    const catCounts = new Map()
    let cve = 0
    const cveIdSet = new Set()
    const walk = (base, rel) => {
      let entries = []
      try { entries = readdirSync(join(base, rel), { withFileTypes: true }) } catch { return }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const e of entries) {
        /* 跳过隐藏文件/目录（.git、.github、.pre-commit-config.yml 等）与顶层非模板目录 */
        if (e.name.startsWith('.')) continue
        if (e.isDirectory() && rel === '' && (e.name === 'profiles' || e.name === 'helpers')) continue
        const next = rel === '' ? e.name : rel + '/' + e.name
        if (e.isDirectory()) { walk(base, next); continue }
        if (!/\.ya?ml$/i.test(e.name)) continue
        /* 整份读：只看前 2000 字节会丢掉 info 块后半段的 metadata，
           也会漏掉只在 examples/description 里出现的 CVE 编号（safe 2.0.2 同口径）。 */
        let full = ''
        try { full = readFileSync(join(base, next), 'utf8') } catch { continue }
        /* 只认顶层 id:（缩进的 workflow step id 不算） */
        if (!/^id:\s*\S+/m.test(full)) continue
        const infoStart = /^info:\s*\n/m.exec(full)
        let head = ''
        if (infoStart) {
          const rest = full.slice(infoStart.index + infoStart[0].length)
          const nextTop = rest.search(/^\S/m)
          head = nextTop >= 0 ? rest.slice(0, nextTop) : rest
        } else {
          head = full
        }
        const pick = (re) => {
          const m = re.exec(head) || re.exec(full)
          return m === null ? '' : String(m[1]).trim().replace(/^["']|["']$/g, '')
        }
        const name = pick(/^\s*name:\s*(.+)$/m)
        const severity = pick(/^\s*severity:\s*(.+)$/m)
        const tags = pick(/^\s*tags:\s*(.+)$/m)
        /* CVE 编号：文件名 + 整份正文都扫，大写归一。这是「按 CVE 找模板」的唯一依据。 */
        const cves = new Set()
        for (const cveId of (e.name + '\n' + full).match(/CVE-\d{4}-\d{4,7}/gi) || []) cves.add(cveId.toUpperCase())
        const cveList = [...cves].join(' ')
        if (cveList !== '') cve += 1
        for (const cveId of cves) cveIdSet.add(cveId)
        const category = guessPocCategory(`${next} ${name} ${tags}`)
        catCounts.set(category, (catCounts.get(category) || 0) + 1)
        items.push([next, name, severity, tags, cveList, category])
      }
    }
    walk(dir, '')
    const byCategory = POC_CATEGORIES.map((c) => ({ code: c.code, name: c.name, n: catCounts.get(c.code) || 0 }))
    const built_at = Date.now()
    let mtimeMs = null
    let size = 0
    try {
      mkdirSync(this.pocsDirOf(), { recursive: true })
      atomicWriteSync(cachePath, JSON.stringify({ v: RedteamStore.NUCLEI_INDEX_VERSION, built_at, dir, cve, cve_ids: cveIdSet.size, byCategory, items }), 'utf8')
      const st = statSync(cachePath)
      mtimeMs = st.mtimeMs
      size = st.size
    } catch { /* 缓存写不进去不影响检索 */ }
    this.#nucleiMemo = { dir, cachePath, mtimeMs, size, built_at, items, cve, cve_ids: cveIdSet.size, byCategory }
    return { dir, items, cve, cve_ids: cveIdSet.size, byCategory, cached: false }
  }

  /** 模板库概览（界面与智能体"先查现成的"都能用）。 */
  templateStats() {
    const { dir, items, cve, cve_ids, byCategory } = this.#nucleiIndex()
    return { dir: dir || null, total: items.length, cve, cve_ids, byCategory }
  }

  /**
   * 在本机 nuclei 模板库里检索：支持空关键字分页浏览、按归类筛选（逗号多值）与关键字过滤。
   * 返回 total（总模板数）、matched（当前条件命中数）、offset、items 与全库 byCategory 统计。
   */
  searchTemplates(q, limit = 40, offset = 0, category = '') {
    const { dir, items, byCategory } = this.#nucleiIndex()
    const lim = Math.min(Math.max(1, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 40), 200)
    const off = Math.max(0, Number.isFinite(Number(offset)) ? Math.floor(Number(offset)) : 0)
    if (dir === null) return { dir: null, total: 0, matched: 0, offset: off, items: [], byCategory }
    const needle = String(q || '').trim().toLowerCase()
    const catList = String(category || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    const cats = catList.length > 0 ? new Set(catList) : null
    if (needle === '' && cats === null) {
      const out = items.slice(off, off + lim).map(([path, name, severity, tags, cves, cat]) => ({
        path, name, severity, tags, cves: String(cves || ''), category: cat || 'other',
      }))
      return { dir, total: items.length, matched: items.length, offset: off, items: out, byCategory }
    }
    const out = []
    let matched = 0
    for (const [path, name, severity, tags, cves, cat] of items) {
      const resolvedCat = cat || 'other'
      if (cats !== null && !cats.has(resolvedCat)) continue
      if (needle !== '') {
        const hay = (path + ' ' + name + ' ' + tags + ' ' + String(cves || '')).toLowerCase()
        if (!hay.includes(needle)) continue
      }
      if (matched >= off && out.length < lim) {
        out.push({ path, name, severity, tags, cves: String(cves || ''), category: resolvedCat })
      }
      matched += 1
    }
    return { dir, total: items.length, matched, offset: off, items: out, byCategory }
  }
