// The Eloterm service's database (RFC 0005, RFC 0009): accounts, linked sign-in providers, signed-in devices, pending
// sign-ins, and encrypted sync items. Device tokens are stored only as SHA-256 hashes. Sync items are blobs encrypted
// on the devices; the server cannot read them (RFC 0010).
const { DatabaseSync } = require('node:sqlite')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex')
const now = () => Date.now()

class Store {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, name TEXT, email TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        name TEXT, email TEXT, linked_at INTEGER NOT NULL, PRIMARY KEY (provider, subject));
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pending (
        key TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_items (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL, id TEXT NOT NULL,
        blob TEXT, deleted INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        device_id TEXT, PRIMARY KEY (account_id, kind, id));
      CREATE INDEX IF NOT EXISTS sync_version ON sync_items (account_id, version);
      CREATE TABLE IF NOT EXISTS sync_meta (account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_usage (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL, requests INTEGER NOT NULL,
        PRIMARY KEY (account_id, day));
      CREATE TABLE IF NOT EXISTS passkeys (
        credential_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        public_key TEXT NOT NULL, alg INTEGER NOT NULL, sign_count INTEGER NOT NULL, created_at INTEGER NOT NULL);
    `)
  }

  // ---- pending sign-ins, link tickets, device codes, pairing blobs (short-lived) ----
  putPending(key, kind, data, ttlMs) {
    this.db.prepare('DELETE FROM pending WHERE expires_at < ?').run(now())
    this.db.prepare('INSERT OR REPLACE INTO pending (key, kind, data, expires_at) VALUES (?, ?, ?, ?)').run(key, kind, JSON.stringify(data), now() + ttlMs)
  }

  getPending(key, kind) {
    const row = this.db.prepare('SELECT data, expires_at FROM pending WHERE key = ? AND kind = ?').get(key, kind)
    if (!row || row.expires_at < now()) return null
    return JSON.parse(row.data)
  }

  updatePending(key, kind, data) {
    this.db.prepare('UPDATE pending SET data = ? WHERE key = ? AND kind = ?').run(JSON.stringify(data), key, kind)
  }

  takePending(key, kind) {
    const data = this.getPending(key, kind)
    this.db.prepare('DELETE FROM pending WHERE key = ? AND kind = ?').run(key, kind)
    return data
  }

  // ---- accounts and identities ----
  // Finds the account for a provider identity, or creates one. With linkTo, adds the identity to that account.
  // identity.also: other subjects of the same person at the same provider (Microsoft's object ID, RFC 0012), found and
  // linked along with the main one, so either way of signing in reaches one account
  signInIdentity(identity, linkTo = null) {
    const find = (subject) => this.db.prepare('SELECT account_id FROM identities WHERE provider = ? AND subject = ?').get(identity.provider, subject)
    const also = identity.also ?? []
    const accountId = this.signInSubject(identity, linkTo || (find(identity.subject) ? null : also.map(find).find(Boolean)?.account_id ?? null))
    for (const subject of also) {
      if (!find(subject)) {
        this.db.prepare('INSERT INTO identities (provider, subject, account_id, name, email, linked_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(identity.provider, subject, accountId, identity.name ?? null, identity.email ?? null, now())
      }
    }
    return accountId
  }

  signInSubject(identity, linkTo) {
    const existing = this.db.prepare('SELECT account_id FROM identities WHERE provider = ? AND subject = ?').get(identity.provider, identity.subject)
    if (linkTo) {
      if (existing && existing.account_id !== linkTo) throw new Error('This sign-in already belongs to another Eloterm account.')
      if (!existing) {
        this.db.prepare('INSERT INTO identities (provider, subject, account_id, name, email, linked_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(identity.provider, identity.subject, linkTo, identity.name ?? null, identity.email ?? null, now())
      }
      return linkTo
    }
    if (existing) return existing.account_id
    const id = crypto.randomUUID()
    this.db.prepare('INSERT INTO accounts (id, name, email, created_at) VALUES (?, ?, ?, ?)').run(id, identity.name ?? null, identity.email ?? null, now())
    this.db.prepare('INSERT INTO identities (provider, subject, account_id, name, email, linked_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(identity.provider, identity.subject, id, identity.name ?? null, identity.email ?? null, now())
    return id
  }

  account(id) {
    const row = this.db.prepare('SELECT id, name, email, created_at FROM accounts WHERE id = ?').get(id)
    if (!row) return null
    // several passkeys show as one "passkey" way to sign in
    const providers = [...new Set(this.db.prepare('SELECT provider FROM identities WHERE account_id = ? ORDER BY linked_at').all(id).map((r) => r.provider))]
    return { id: row.id, name: row.name, email: row.email, createdAt: row.created_at, providers }
  }

  unlink(accountId, provider) {
    const count = this.db.prepare('SELECT COUNT(*) AS n FROM identities WHERE account_id = ?').get(accountId).n
    const has = this.db.prepare('SELECT COUNT(*) AS n FROM identities WHERE account_id = ? AND provider = ?').get(accountId, provider).n
    if (!has) throw new Error('That provider is not linked.')
    if (count - has < 1) throw new Error('This is the only way to sign in to the account. Link another provider first.')
    this.db.prepare('DELETE FROM identities WHERE account_id = ? AND provider = ?').run(accountId, provider)
    if (provider === 'passkey') this.db.prepare('DELETE FROM passkeys WHERE account_id = ?').run(accountId)
  }

  // ---- passkeys (RFC 0005): public keys only ----
  addPasskey(accountId, { credentialId, publicKey, alg, signCount }) {
    this.db.prepare('INSERT INTO passkeys (credential_id, account_id, public_key, alg, sign_count, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(credentialId, accountId, JSON.stringify(publicKey), alg, signCount, now())
  }

  // A passkey that is still linked to its account as a way to sign in.
  passkey(credentialId) {
    const row = this.db.prepare(`SELECT p.credential_id, p.account_id, p.public_key, p.alg, p.sign_count FROM passkeys p
      JOIN identities i ON i.provider = 'passkey' AND i.subject = p.credential_id AND i.account_id = p.account_id WHERE p.credential_id = ?`).get(credentialId)
    return row ? { credentialId: row.credential_id, accountId: row.account_id, publicKey: JSON.parse(row.public_key), alg: row.alg, signCount: row.sign_count } : null
  }

  passkeyUsed(credentialId, signCount) {
    this.db.prepare('UPDATE passkeys SET sign_count = ? WHERE credential_id = ?').run(signCount, credentialId)
  }

  // ---- Eloterm AI: a count of requests per account and day, nothing else (RFC 0008) ----
  aiUsage(accountId, day) {
    return this.db.prepare('SELECT requests FROM ai_usage WHERE account_id = ? AND day = ?').get(accountId, day)?.requests ?? 0
  }

  countAiRequest(accountId, day) {
    this.db.prepare('DELETE FROM ai_usage WHERE day < ?').run(new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10))
    this.db.prepare('INSERT INTO ai_usage (account_id, day, requests) VALUES (?, ?, 1) ON CONFLICT (account_id, day) DO UPDATE SET requests = requests + 1').run(accountId, day)
  }

  deleteAccount(accountId) {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId)
  }

  // ---- devices ----
  createDevice(accountId, name) {
    const id = crypto.randomUUID()
    const token = `orb_${crypto.randomBytes(32).toString('base64url')}`
    this.db.prepare('INSERT INTO devices (id, account_id, name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, accountId, String(name || 'Device').slice(0, 80), hash(token), now(), now())
    return { id, token }
  }

  deviceByToken(token) {
    if (!token) return null
    const row = this.db.prepare('SELECT id, account_id, name, last_seen_at FROM devices WHERE token_hash = ?').get(hash(token))
    if (!row) return null
    if (now() - row.last_seen_at > 60000) this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now(), row.id)
    return { id: row.id, accountId: row.account_id, name: row.name }
  }

  devices(accountId) {
    return this.db.prepare('SELECT id, name, created_at, last_seen_at FROM devices WHERE account_id = ? ORDER BY created_at')
      .all(accountId).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeenAt: r.last_seen_at }))
  }

  revokeDevice(accountId, id) {
    return this.db.prepare('DELETE FROM devices WHERE id = ? AND account_id = ?').run(id, accountId).changes > 0
  }

  // ---- sync (RFC 0009): opaque encrypted items, versioned per account ----
  pushItems(accountId, deviceId, items) {
    const current = this.db.prepare('SELECT version FROM sync_meta WHERE account_id = ?').get(accountId)?.version ?? 0
    let version = current
    const upsert = this.db.prepare(`INSERT INTO sync_items (account_id, kind, id, blob, deleted, version, updated_at, device_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id, kind, id) DO UPDATE SET blob = excluded.blob, deleted = excluded.deleted,
        version = excluded.version, updated_at = excluded.updated_at, device_id = excluded.device_id`)
    this.db.exec('BEGIN')
    try {
      for (const item of items) {
        version += 1
        upsert.run(accountId, String(item.kind), String(item.id), item.deleted ? null : String(item.blob ?? ''), item.deleted ? 1 : 0, version, now(), deviceId)
      }
      this.db.prepare('INSERT INTO sync_meta (account_id, version) VALUES (?, ?) ON CONFLICT (account_id) DO UPDATE SET version = excluded.version').run(accountId, version)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    return version
  }

  pullItems(accountId, since, limit = 1000) {
    const items = this.db.prepare('SELECT kind, id, blob, deleted, version, updated_at, device_id FROM sync_items WHERE account_id = ? AND version > ? ORDER BY version LIMIT ?')
      .all(accountId, Number(since) || 0, limit)
      .map((r) => ({ kind: r.kind, id: r.id, blob: r.blob, deleted: Boolean(r.deleted), version: r.version, updatedAt: r.updated_at, deviceId: r.device_id }))
    const version = this.db.prepare('SELECT version FROM sync_meta WHERE account_id = ?').get(accountId)?.version ?? 0
    return { items, version, more: items.length === limit }
  }

  close() {
    this.db.close()
  }
}

module.exports = { Store, hash }
