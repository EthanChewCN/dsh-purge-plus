  seedScorePoints(id) { // r43-legacy-code-backfill
    const db = this.db(id)
    /* 0.1.423 自建点未填 code 会落 NULL；旧行补唯一 code，否则同端口命中永远不封顶。 */
    try {
      const legacyRows = db.prepare("SELECT id FROM score_point WHERE code IS NULL OR TRIM(code) = '' ORDER BY id").all()
      for (const row of legacyRows) {
        let code = 'custom-legacy-' + row.id
        let n = 1
        while (db.prepare('SELECT id FROM score_point WHERE code = ?').get(code) !== undefined) code = 'custom-legacy-' + row.id + '-' + (n++)
        db.prepare('UPDATE score_point SET code = ?, updated_at = ? WHERE id = ?').run(code, nowIso(), row.id)
      }
    } catch { /* 老库结构异常时保持原状 */ }
    const insert = (point, order) => db.prepare(`INSERT INTO score_point
