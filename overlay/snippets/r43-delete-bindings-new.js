    /* ① 清会话绑定（与其它写者共用同一把跨进程锁） */
    let unbound = 0
    try {
      unbound = withFileLockSync(this.sessionBindingsPath(), () => {
        const all = this.sessionBindings()
        let changed = false
        let count = 0
        for (const [key, value] of Object.entries(all)) {
          if (value && value.engagement === lid) { delete all[key]; changed = true; count += 1 }
        }
        if (changed) {
          atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))
        }
        return count
      })
    } catch { /* 绑定表坏了不影响删除本身：读取侧本来就把它当加速器 */ }
