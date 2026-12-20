    /* ① 清会话绑定 */
    let unbound = 0
    try {
      const all = this.sessionBindings()
      let changed = false
      for (const [key, value] of Object.entries(all)) {
        if (value && value.engagement === lid) { delete all[key]; changed = true; unbound += 1 }
      }
      if (changed) {
        atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))
      }
    } catch { /* 绑定表坏了不影响删除本身：读取侧本来就把它当加速器 */ }
