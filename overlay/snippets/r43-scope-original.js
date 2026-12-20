  scopeCheckTarget(id, target) {
    const scope = this.engagementScope(id)
    const raw = String(target || '').trim()
    if (scope.length === 0) return { status: 'unscoped', scope, ip: null }
    /* 从 URL / host:port 里取 IP */
    let ip = null
    const bare = raw.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '').replace(/^\[/, '')
    const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})/.exec(bare)
    if (v4 !== null) ip = v4[1]
    if (ip === null) {
      const v6 = /^([0-9a-fA-F:]{2,})/.exec(bare)
      if (v6 !== null && isIpv6(v6[1])) ip = v6[1]
    }
    if (ip === null) return { status: 'unresolved', scope, ip: null, target: raw }
    const ipInt = ipToInt(ip)
    if (ipInt === null) return { status: 'unresolved', scope, ip, target: raw }
    for (const cidr of scope) {
      const [base, bitsRaw] = String(cidr).split('/')
      const baseInt = ipToInt(base)
      if (baseInt === null) continue
      const bits = bitsRaw === undefined ? 32 : Number(bitsRaw)
      if (!Number.isFinite(bits) || bits < 0 || bits > 32) continue
      /* 掩码用无符号右移算：>>> 0 保证 32 位全 1 时不变成负数 */
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
      if ((ipInt & mask) >>> 0 === (baseInt & mask) >>> 0) return { status: 'in', scope, ip, cidr }
    }
    return { status: 'out', scope, ip, target: raw }
  }
