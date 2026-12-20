  scopeCheckTarget(id, target) {
    const scope = this.engagementScope(id)
    const raw = String(target || '').trim()
    if (scope.length === 0) return { status: 'unscoped', scope, ip: null }
    const parseIpv6Big = (value) => {
      let s = String(value || '').trim().replace(/^\[|\]$/g, '')
      if (!s.includes(':') || !/^[0-9a-fA-F:.]+$/.test(s)) return null
      if (s.includes('.')) {
        const cut = s.lastIndexOf(':')
        const v4tail = s.slice(cut + 1)
        if (cut < 0 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(v4tail)) return null
        const octets = v4tail.split('.').map(Number)
        if (octets.some((n) => n > 255)) return null
        s = s.slice(0, cut + 1) + ((octets[0] << 8) | octets[1]).toString(16) + ':' + ((octets[2] << 8) | octets[3]).toString(16)
      }
      const validGroup = (g) => /^[0-9a-fA-F]{1,4}$/.test(g)
      const dbl = s.indexOf('::')
      let groups
      if (dbl !== -1) {
        if (s.indexOf('::', dbl + 2) !== -1) return null
        const left = s.slice(0, dbl) === '' ? [] : s.slice(0, dbl).split(':')
        const right = s.slice(dbl + 2) === '' ? [] : s.slice(dbl + 2).split(':')
        if (left.some((g) => !validGroup(g)) || right.some((g) => !validGroup(g))) return null
        const missing = 8 - left.length - right.length
        if (missing < 1) return null
        groups = left.concat(new Array(missing).fill('0'), right)
      } else {
        groups = s.split(':')
        if (groups.length !== 8 || groups.some((g) => !validGroup(g))) return null
      }
      return groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n)
    }
    /* 从 URL / [IPv6]:port / host:port 里取 IP；IPv4-mapped 的尾部点分包完整保留。 */
    let ip = null
    let candidate = null
    const afterScheme = raw.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
    if (afterScheme.startsWith('[')) {
      const end = afterScheme.indexOf(']')
      if (end > 1) candidate = afterScheme.slice(1, end)
    } else {
      const hostPart = afterScheme.split(/[/?#]/)[0]
      const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?=$|:)/.exec(hostPart)
      candidate = v4 !== null ? v4[1] : hostPart
    }
    if (candidate !== null && candidate !== '') {
      const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})$/.exec(candidate)
      if (v4 !== null) { if (ipToInt(candidate) !== null) ip = candidate }
      else if (parseIpv6Big(candidate) !== null) ip = candidate
    }
    if (ip === null) return { status: 'unresolved', scope, ip: null, target: raw }
    if (ip.includes(':')) {
      const ipBig = parseIpv6Big(ip)
      if (ipBig === null) return { status: 'unresolved', scope, ip, target: raw }
      const max128 = (1n << 128n) - 1n
      for (const cidr of scope) {
        const [rawBase, bitsRaw] = String(cidr).split('/')
        const base = rawBase.replace(/^\[|\]$/g, '')
        const baseBig = parseIpv6Big(base)
        if (baseBig === null) continue
        const bits = bitsRaw === undefined ? 128 : Number(bitsRaw)
        if (!Number.isInteger(bits) || bits < 0 || bits > 128) continue
        const mask = bits === 0 ? 0n : (max128 ^ ((1n << BigInt(128 - bits)) - 1n))
        if ((ipBig & mask) === (baseBig & mask)) return { status: 'in', scope, ip, cidr }
      }
      return { status: 'out', scope, ip, target: raw }
    }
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
