  /* ---------- [dsh-purge-plus] P35 作战计划与攻击假设 ----------
     来源：safe main 的 redteam_plan（2.0.2 发布版还没有）。
     为什么必须落库：计划只活在对话里时，上下文一压缩 / 换个会话，指挥端就再也核对不了
     「哪条假设证实、哪条证伪」，也无法按失败信号重排。每个靶标库一份计划（plan.id 恒 1），
     假设挂在同一个库里，所以多靶标不会互相覆盖。 */

  getPlan(id) {
    const db = this.db(id)
    const row = db.prepare('SELECT * FROM plan WHERE id = 1').get() || null
    const hypotheses = db.prepare('SELECT * FROM hypothesis ORDER BY id ASC').all()
    const counts = { total: hypotheses.length, open: 0, confirmed: 0, refuted: 0, abandoned: 0 }
    for (const h of hypotheses) counts[h.status] = (counts[h.status] || 0) + 1
    return { plan: row, hypotheses, counts }
  }

  /** 写计划（部分字段更新；没传的字段保持原值）。 */
  savePlan(id, patch = {}, actor = null) {
    const db = this.db(id)
    const cur = db.prepare('SELECT * FROM plan WHERE id = 1').get() || {}
    /* 工具层会把所有参数键都带上（没传的是 undefined）。若把 undefined 当 null 处理，
       一次只改 deadline 的 op=set 会把 goal/timebox 全部清空。
       undefined = 保持原值；null / "" = 显式清空。 */
    const pick = (k) => {
      if (!Object.prototype.hasOwnProperty.call(patch, k)) return cur[k] === undefined ? null : cur[k]
      return patch[k] === undefined ? (cur[k] === undefined ? null : cur[k]) : patch[k]
    }
    /* deadline 是结构化截止时间（ISO）。非法值直接拒绝：一个解析不了的时间点
       会让「时间盒是否已过」永远为假，等于没写。 */
    if (Object.prototype.hasOwnProperty.call(patch, 'deadline') && patch.deadline) {
      const ms = Date.parse(String(patch.deadline))
      if (!Number.isFinite(ms)) throw new Error('plan.deadline 必须是可解析的时间（建议 ISO，例如 2026-11-27T18:00:00Z）')
    }
    const stamp = new Date().toISOString()
    db.prepare(`INSERT INTO plan(id, goal, scope_notes, timebox, deadline, noise_budget, stop_conditions, note, updated_at, updated_by)
      VALUES(1,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        goal = excluded.goal, scope_notes = excluded.scope_notes, timebox = excluded.timebox,
        deadline = excluded.deadline,
        noise_budget = excluded.noise_budget, stop_conditions = excluded.stop_conditions,
        note = excluded.note, updated_at = excluded.updated_at, updated_by = excluded.updated_by`).run(
      pick('goal'), pick('scope_notes'), pick('timebox'), pick('deadline'), pick('noise_budget'),
      pick('stop_conditions'), pick('note'), stamp, actor,
    )
    return this.getPlan(id)
  }

  addHypothesis(id, h = {}) {
    const db = this.db(id)
    const title = String(h.title || '').trim()
    if (title === '') throw new Error('hypothesis.title required：写清「打哪条路」')
    const stamp = new Date().toISOString()
    const r = db.prepare(`INSERT INTO hypothesis(title, entry, precondition, expected_evidence, failure_signal, alternative, status, note, asset_id, created_at, updated_at, created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      title, h.entry === undefined ? null : h.entry, h.precondition === undefined ? null : h.precondition,
      h.expected_evidence === undefined ? null : h.expected_evidence,
      h.failure_signal === undefined ? null : h.failure_signal,
      h.alternative === undefined ? null : h.alternative,
      h.status || 'open', h.note === undefined ? null : h.note,
      h.asset_id === undefined ? null : h.asset_id, stamp, stamp,
      h.created_by === undefined ? null : h.created_by,
    )
    return { id: Number(r.lastInsertRowid), title, status: h.status || 'open' }
  }

  updateHypothesis(id, hypothesisId, patch = {}) {
    const db = this.db(id)
    const hid = Number(hypothesisId)
    const cur = db.prepare('SELECT * FROM hypothesis WHERE id = ?').get(hid)
    if (cur === undefined) throw new Error('hypothesis not found: ' + hypothesisId)
    const allowed = ['title', 'entry', 'precondition', 'expected_evidence', 'failure_signal', 'alternative', 'status', 'note', 'asset_id']
    /* 与 savePlan 同一口径：undefined = 保持原值；null / "" = 显式清空。 */
    const sets = []
    const args = []
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined) { sets.push(k + ' = ?'); args.push(patch[k]) }
    }
    if (sets.length === 0) return cur
    sets.push('updated_at = ?')
    args.push(new Date().toISOString(), hid)
    db.prepare('UPDATE hypothesis SET ' + sets.join(', ') + ' WHERE id = ?').run(...args)
    return db.prepare('SELECT * FROM hypothesis WHERE id = ?').get(hid)
  }
