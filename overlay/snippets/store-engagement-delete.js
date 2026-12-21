  /**
   * [dsh-purge-plus] 旧 `deleteEngagement` 的兼容入口。
   *
   * 正常靶标统一走 Community 1.8.18 的 manageEngagements(archive)：维护锁、SQLite 排他、
   * 活动任务/工具绑定检查与 archived-engagements 可恢复归档。损坏或半成品目录（旧版本
   * 可能无法建档）保留 0.1.424 的兜底：仅隔离到旧 .trash，不删除数据，也不影响新归档。
   */
  deleteEngagement(id) {
    const raw = String(id === undefined || id === null ? '' : id).trim()
    if (!raw) return { ok: false, error: 'deleteEngagement 需要靶标 id' }
    const lid = slugify(raw)
    if (!lid) return { ok: false, error: 'deleteEngagement 需要靶标 id' }
    const dir = this.dirOf(lid)
    if (!existsSync(dir)) return { ok: false, error: 'engagement not found: ' + lid }
    const quarantine = () => {
      /* 句柄先关：Windows 上打开中的文件不能 rename。 */
      try {
        const handle = this.handles && typeof this.handles.get === 'function' ? this.handles.get(lid) : null
        if (handle) {
          try { handle.close() } catch { /* 已经关了 */ }
          this.handles.delete(lid)
        }
      } catch { /* handles 不是 Map 时忽略 */ }
      const trashRoot = join(this.root, '.trash')
      mkdirSync(trashRoot, { recursive: true })
      const stamp = nowIso().replace(/[:.]/g, '-')
      const dest = join(trashRoot, lid + '-' + stamp)
      try { renameSync(dir, dest) }
      catch (error) { return { ok: false, error: '移到回收目录失败：' + String((error && error.message) || error) } }
      let unbound = 0
      try {
        unbound = withFileLockSync(this.sessionBindingsPath(), () => {
          const all = this.sessionBindings()
          let count = 0
          for (const [key, value] of Object.entries(all)) {
            if (value && value.engagement === lid) { delete all[key]; count += 1 }
          }
          if (count > 0) atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))
          return count
        })
      } catch { /* 绑定表坏了不影响隔离 */ }
      let currentCleared = false
      try {
        if (readFileSync(this.currentPath(), 'utf8').trim() === lid) {
          rmSync(this.currentPath(), { force: true })
          currentCleared = true
        }
      } catch { /* 没有指针时忽略 */ }
      return {
        ok: true, id: lid, archived: false, trashed: dest, unbound,
        current_cleared: currentCleared, recover: 'mv "' + dest + '" "' + dir + '"',
      }
    }
    const meta = this.listEngagements({ includeStats: false }).find((item) => item.id === lid)
    const healthy = !!meta && !!meta.created_at && existsSync(join(dir, 'assets.db'))
    if (!healthy) return quarantine()
    let wasCurrent = false
    try { wasCurrent = readFileSync(this.currentPath(), 'utf8').trim() === lid } catch { /* 没有指针 */ }
    try {
      const state = this.manageEngagements({ action: 'archive', id: lid, created_at: meta.created_at })
      const warnings = Array.isArray(state.warnings) ? state.warnings : []
      return {
        ok: true, id: lid, archived: true,
        unbound: Number.isInteger(state.unbound) ? state.unbound : 0,
        current_cleared: wasCurrent && !existsSync(this.currentPath()),
        archived_list: state.archived || [], warnings,
      }
    } catch (error) {
      const message = String((error && error.message) || error)
      if (/缺少靶标名称或创建时间|靶标文件异常|no such table: scan_run|file is not a database|database disk image is malformed|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(message)) return quarantine()
      return { ok: false, error: message }
    }
  }
