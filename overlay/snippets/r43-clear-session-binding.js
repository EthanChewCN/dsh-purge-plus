  clearSessionBinding(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return false
    try {
      return withFileLockSync(this.sessionBindingsPath(), () => {
        const all = this.sessionBindings()
        if (!Object.prototype.hasOwnProperty.call(all, sessionId)) return false
        delete all[sessionId]
        atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))
        return true
      })
    } catch { return false }
  }
