  setSessionBinding(sessionId, engagement, name) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return false
    if (typeof engagement !== 'string' || engagement.length === 0) return false
    try {
      return withFileLockSync(this.sessionBindingsPath(), () => {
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
        atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: pruned }, null, 2))
        return true
      })
    } catch { return false }
  }
