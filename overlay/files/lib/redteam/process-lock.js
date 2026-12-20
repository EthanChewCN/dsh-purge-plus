// [dsh-purge-plus] 0.1.424：跨进程互斥，保护 JSON 状态文件的读-改-写（R43-RT-01）。
// 用 SQLite BEGIN IMMEDIATE 持有写事务作为锁：进程崩溃由内核关闭连接并自动回滚，
// 不存在锁文件陈旧回收/ABA 竞态，也不需要猜持有者是否暂停。
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
export function withFileLockSync(target, fn, options = {}) {
  const timeoutMs = Math.max(100, Number(options.timeoutMs) || 15000)
  const lockDbPath = String(target) + '.lockdb'
  mkdirSync(dirname(lockDbPath), { recursive: true })
  const db = new DatabaseSync(lockDbPath)
  let begun = false
  try {
    db.exec('PRAGMA busy_timeout = ' + Math.round(timeoutMs))
    db.exec('CREATE TABLE IF NOT EXISTS lock_state (id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL)')
    try { db.exec('BEGIN IMMEDIATE'); begun = true } catch (error) {
      throw new Error('状态文件锁等待超时：' + lockDbPath + '（' + String((error && error.message) || error) + '）')
    }
    const token = process.pid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    db.prepare('INSERT OR REPLACE INTO lock_state (id, owner) VALUES (1, ?)').run(token)
    return fn()
  } finally {
    if (begun) { try { db.exec('COMMIT') } catch { /* 连接/事务异常时由 close 回滚 */ } }
    try { db.close() } catch { /* ignore */ }
  }
}
