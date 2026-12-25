// Command history store (RFC 0006): a local SQLite database. The host writes entries as commands
// finish; the main process searches, deletes and syncs them. Secret filtering happens before add().
const { DatabaseSync } = require('node:sqlite')
const crypto = require('node:crypto')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  cwd TEXT,
  started_at INTEGER NOT NULL,
  duration_ms INTEGER,
  exit_code INTEGER,
  session_id TEXT,
  tab_title TEXT,
  device TEXT,
  host TEXT,
  branch TEXT,
  output_tail TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS entries_started ON entries(started_at);
CREATE INDEX IF NOT EXISTS entries_synced ON entries(synced);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`

const COLUMNS = ['id', 'command', 'cwd', 'started_at', 'duration_ms', 'exit_code', 'session_id', 'tab_title', 'device', 'host', 'branch', 'output_tail', 'deleted', 'updated_at']

function toEntry(row) {
  return {
    id: row.id,
    command: row.command,
    cwd: row.cwd,
    startedAt: row.started_at,
    durationMs: row.duration_ms,
    exitCode: row.exit_code,
    sessionId: row.session_id,
    tabTitle: row.tab_title,
    device: row.device,
    host: row.host,
    branch: row.branch,
    outputTail: row.output_tail,
    deleted: Boolean(row.deleted),
    updatedAt: row.updated_at,
  }
}

class HistoryStore {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;')
    this.db.exec(SCHEMA)
  }

  add(entry) {
    const now = Date.now()
    const row = {
      id: entry.id || crypto.randomUUID(),
      command: entry.command,
      cwd: entry.cwd ?? null,
      started_at: entry.startedAt ?? now,
      duration_ms: entry.durationMs ?? null,
      exit_code: entry.exitCode ?? null,
      session_id: entry.sessionId ?? null,
      tab_title: entry.tabTitle ?? null,
      device: entry.device ?? null,
      host: entry.host ?? null,
      branch: entry.branch ?? null,
      output_tail: entry.outputTail ?? null,
      deleted: 0,
      updated_at: now,
    }
    this.db.prepare(`INSERT INTO entries (${COLUMNS.join(',')}) VALUES (${COLUMNS.map(() => '?').join(',')})`)
      .run(...COLUMNS.map((c) => row[c]))
    return toEntry(row)
  }

  // Filters: text (substring), cwd (exact folder), sessionId (this tab), failedOnly, since/until (ms), limit.
  search(filters = {}) {
    const where = ['deleted = 0']
    const params = []
    if (filters.text) {
      where.push("command LIKE ? ESCAPE '\\'")
      params.push(`%${filters.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
    }
    if (filters.cwd) {
      where.push('cwd = ?')
      params.push(filters.cwd)
    }
    if (filters.sessionId) {
      where.push('session_id = ?')
      params.push(filters.sessionId)
    }
    if (filters.failedOnly) where.push('exit_code IS NOT NULL AND exit_code != 0')
    if (filters.since) {
      where.push('started_at >= ?')
      params.push(filters.since)
    }
    if (filters.until) {
      where.push('started_at <= ?')
      params.push(filters.until)
    }
    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 5000)
    const rows = this.db.prepare(`SELECT * FROM entries WHERE ${where.join(' AND ')} ORDER BY started_at DESC LIMIT ${limit}`).all(...params)
    return rows.map(toEntry)
  }

  get(id) {
    const row = this.db.prepare('SELECT * FROM entries WHERE id = ?').get(id)
    return row ? toEntry(row) : null
  }

  // Deleting keeps a tombstone so the deletion can sync to other devices.
  delete(id) {
    this.db.prepare("UPDATE entries SET deleted = 1, command = '', output_tail = NULL, cwd = NULL, updated_at = ?, synced = 0 WHERE id = ?")
      .run(Date.now(), id)
  }

  clear() {
    this.db.prepare("UPDATE entries SET deleted = 1, command = '', output_tail = NULL, cwd = NULL, updated_at = ?, synced = 0 WHERE deleted = 0")
      .run(Date.now())
  }

  // Sync support (RFC 0009): entries changed since the last push, and applying remote changes.
  unsynced(limit = 500) {
    return this.db.prepare('SELECT * FROM entries WHERE synced = 0 ORDER BY updated_at LIMIT ?').all(limit).map(toEntry)
  }

  markSynced(ids) {
    const stmt = this.db.prepare('UPDATE entries SET synced = 1 WHERE id = ?')
    for (const id of ids) stmt.run(id)
  }

  // Last writer wins, by updated_at; a tombstone always wins over a live entry.
  applyRemote(entry) {
    const existing = this.db.prepare('SELECT updated_at, deleted FROM entries WHERE id = ?').get(entry.id)
    if (existing && (existing.deleted || existing.updated_at >= entry.updatedAt) && !entry.deleted) return false
    if (existing && existing.deleted && entry.deleted) return false
    const row = {
      id: entry.id,
      command: entry.deleted ? '' : entry.command,
      cwd: entry.deleted ? null : entry.cwd ?? null,
      started_at: entry.startedAt,
      duration_ms: entry.durationMs ?? null,
      exit_code: entry.exitCode ?? null,
      session_id: entry.sessionId ?? null,
      tab_title: entry.tabTitle ?? null,
      device: entry.device ?? null,
      host: entry.host ?? null,
      branch: entry.branch ?? null,
      output_tail: entry.deleted ? null : entry.outputTail ?? null,
      deleted: entry.deleted ? 1 : 0,
      updated_at: entry.updatedAt,
    }
    this.db.prepare(`INSERT OR REPLACE INTO entries (${COLUMNS.join(',')}, synced) VALUES (${COLUMNS.map(() => '?').join(',')}, 1)`)
      .run(...COLUMNS.map((c) => row[c]))
    return true
  }

  // Retention (RFC 0006): entries older than the limit are removed for good on this device. Each device applies the
  // same synced setting, so nothing needs to travel; deletion markers older than the limit go too.
  prune(before) {
    return Number(this.db.prepare('DELETE FROM entries WHERE started_at < ? OR (deleted = 1 AND updated_at < ?)').run(before, before).changes)
  }

  // Imports commands from the shell's own history; the same command at the same time is never added twice.
  importEntries(entries, { device = null } = {}) {
    const exists = this.db.prepare('SELECT 1 FROM entries WHERE command = ? AND started_at = ?')
    let added = 0
    this.db.exec('BEGIN')
    try {
      for (const e of entries) {
        if (exists.get(e.command, e.startedAt)) continue
        this.add({ command: e.command, startedAt: e.startedAt, device, tabTitle: 'imported' })
        added += 1
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    return added
  }

  getMeta(key) {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key)
    return row ? row.value : null
  }

  setMeta(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value))
  }

  close() {
    this.db.close()
  }
}

module.exports = { HistoryStore }
