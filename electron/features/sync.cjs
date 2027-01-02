// Sync and sessions across devices (RFC 0009). Part A: settings, command history, AI conversations and personal skills
// follow the person, end-to-end encrypted with a sync key the server never sees (electron/lib/e2e.cjs). Secrets never
// sync. Part B: the Eloterm host shares live sessions through the relay (electron/host/remote.cjs); this file turns that
// on and off and relays approvals from the window.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')
const e2e = require('../lib/e2e.cjs')
const { maskSecrets } = require('../lib/secrets.cjs')
const { WorkspaceStore } = require('./workspaces.cjs')
const { RunbookStore } = require('./runbooks.cjs')

const KEY = 'sync.key'
const KEYCHECK = 'orbit-sync-v1'

// Settings that follow the person. Machine-specific ones (the workspace, keep sessions running, the account server,
// shell integration consent) stay on each device, and secrets are never in settings at all (RFC 0010).
function syncedSettings(all) {
  const { theme, history, ai, git, extensions, guard } = all
  // extensions sync as a list to install from Open VSX on each device, with their settings (RFC 0011)
  return { theme, history, guard, ai: { ...ai, allowedFolder: undefined }, git, extensions: { registry: extensions?.registry, wanted: extensions?.wanted, settings: extensions?.settings } }
}

// Settings merge field by field (RFC 0009): each leaf (arrays count as one value) has its own change time.
function flatten(value, prefix = '', out = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out)
  } else if (value !== undefined && prefix) {
    out[prefix] = value
  }
  return out
}

function unflatten(fields) {
  const out = {}
  for (const [key, value] of Object.entries(fields)) {
    const parts = key.split('.')
    let node = out
    for (const part of parts.slice(0, -1)) node = node[part] ??= {}
    node[parts.at(-1)] = value
  }
  return out
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

class SyncEngine {
  constructor({ settings, keychain, account, getHistory, onChange = () => {}, dataDir = paths.ensure(paths.dataDir()), skillsDir = paths.skillsDir(), workspaces, runbooks }) {
    this.workspaces = workspaces ?? new WorkspaceStore(dataDir)
    this.runbooks = runbooks ?? new RunbookStore(dataDir)
    this.stateFile = path.join(dataDir, 'sync-state.json')
    this.conversationsFile = path.join(dataDir, 'ai-conversations.json')
    this.skillsDir = skillsDir
    this.settings = settings
    this.keychain = keychain
    this.account = account
    this.getHistory = getHistory
    this.onChange = onChange
    this.state = { version: 0, lastSyncAt: null, error: null, settingsChangedAt: 0, settingsPushedAt: 0, conversationsPushedAt: 0, workspacesPushedAt: 0, runbooksPushedAt: 0, skillsHash: {}, ...readJson(this.stateFile, {}) }
    this.state.settingsFields ??= {}
    if (this.state.settingsDirty === undefined) this.state.settingsDirty = this.state.settingsChangedAt > this.state.settingsPushedAt
    // what this device has never changed starts at time 0, so another device's choices win over its defaults
    for (const [field, value] of Object.entries(flatten(syncedSettings(this.settings.get())))) {
      this.state.settingsFields[field] ??= { value: JSON.stringify(value), at: 0 }
    }
    this.running = null
    this.applyingSettings = false
  }

  saveState() {
    fs.writeFileSync(this.stateFile, JSON.stringify(this.state), { mode: 0o600 })
  }

  async key() {
    const text = await this.keychain.getSecret(KEY)
    return text ? Buffer.from(text, 'base64url') : null
  }

  async status() {
    const s = this.settings.get().sync
    const history = this.getHistory()
    return {
      enabled: s.enabled,
      hasKey: Boolean(await this.key()),
      lastSyncAt: this.state.lastSyncAt,
      error: this.state.error,
      pending: s.enabled && s.kinds.history && history ? history.unsynced(10000).length : 0,
    }
  }

  // Turning sync on: a new account gets a new key (shown once as the recovery key); an account that already syncs from
  // another device needs that key, from the recovery key or a pairing code.
  async enable() {
    const signedIn = (await this.account.status()).signedIn
    if (!signedIn) throw new Error('Sign in first: sync needs an Eloterm account.')
    let key = await this.key()
    let recovery = null
    if (!key) {
      const remote = await this.account.request('GET', '/sync?since=0')
      const check = remote.items.find((i) => i.kind === 'meta' && i.id === 'keycheck')
      if (check) {
        this.settings.update({ sync: { enabled: true } })
        this.setError('This account already syncs from another device. Enter the recovery key or a pairing code.')
        return { recoveryKey: null, status: await this.status() }
      }
      key = e2e.newSyncKey()
      await this.keychain.setSecret(KEY, key.toString('base64url'))
      await this.account.request('POST', '/sync', { items: [{ kind: 'meta', id: 'keycheck', blob: await e2e.seal(key, KEYCHECK, 'meta:keycheck') }] })
      recovery = e2e.recoveryKey(key)
    }
    this.settings.update({ sync: { enabled: true } })
    this.state.settingsChangedAt = this.state.settingsChangedAt || Date.now()
    await this.now()
    return { recoveryKey: recovery, status: await this.status() }
  }

  async disable() {
    this.settings.update({ sync: { enabled: false } })
    return this.status()
  }

  async recoveryKey() {
    const key = await this.key()
    return key ? e2e.recoveryKey(key) : null
  }

  // Checks a key against the account's key check before keeping it.
  async adoptKey(key) {
    const remote = await this.account.request('GET', '/sync?since=0')
    const check = remote.items.find((i) => i.kind === 'meta' && i.id === 'keycheck')
    if (check && (await e2e.open(key, check.blob, 'meta:keycheck').catch(() => null)) !== KEYCHECK) {
      throw new Error('That key does not open this account\'s synced data.')
    }
    await this.keychain.setSecret(KEY, key.toString('base64url'))
    this.state.version = 0 // read everything again with the right key
    this.setError(null)
    this.settings.update({ sync: { enabled: true } })
    await this.now()
    return this.status()
  }

  async useRecoveryKey(text) {
    return this.adoptKey(e2e.parseRecoveryKey(text))
  }

  async createPairingCode() {
    const key = await this.key()
    if (!key) throw new Error('This device has no sync key to share yet.')
    const code = e2e.newPairingCode()
    await this.account.request('POST', '/pairing', { id: e2e.pairingId(code), blob: await e2e.wrapForPairing(code, key) })
    return code
  }

  async usePairingCode(code) {
    const data = await this.account.request('GET', `/pairing/${e2e.pairingId(code)}`)
    return this.adoptKey(await e2e.unwrapPairing(code, data.blob))
  }

  setError(message) {
    this.state.error = message
    this.saveState()
    this.onChange()
  }

  markSettingsChanged() {
    if (this.applyingSettings) return
    const at = Date.now()
    let changed = false
    for (const [field, value] of Object.entries(flatten(syncedSettings(this.settings.get())))) {
      const text = JSON.stringify(value)
      if (this.state.settingsFields[field]?.value === text) continue
      this.state.settingsFields[field] = { value: text, at }
      changed = true
    }
    if (changed) {
      this.state.settingsChangedAt = at
      this.state.settingsDirty = true // pushed at the next round, whatever arrives from other devices first
      this.saveState()
    }
  }

  // One round: pull what other devices pushed, then push what changed here. Runs one at a time.
  now() {
    if (!this.running) {
      this.running = this.round().finally(() => {
        this.running = null
      })
    }
    return this.running.then(() => this.status())
  }

  async round() {
    const s = this.settings.get().sync
    if (!s.enabled) return
    try {
      const key = await this.key()
      if (!key) throw new Error('Enter the recovery key or a pairing code to start syncing on this device.')
      if (!(await this.account.status()).signedIn) throw new Error('Sign in to sync.')
      await this.pull(key, s.kinds)
      await this.push(key, s.kinds)
      this.state.lastSyncAt = Date.now()
      this.state.error = null
    } catch (error) {
      this.state.error = error.message
    }
    this.saveState()
    this.onChange()
  }

  async pull(key, kinds) {
    for (let guard = 0; guard < 100; guard++) {
      const page = await this.account.request('GET', `/sync?since=${this.state.version}`)
      for (const item of page.items) {
        try {
          await this.apply(key, kinds, item)
        } catch (error) {
          if (item.kind === 'meta') throw error
          // one unreadable item must not stop the rest
        }
        this.state.version = Math.max(this.state.version, item.version)
      }
      if (!page.more) break
    }
  }

  async apply(key, kinds, item) {
    const aad = `${item.kind}:${item.id}`
    if (item.kind === 'meta') {
      if ((await e2e.open(key, item.blob, aad)) !== KEYCHECK) throw new Error('The sync key on this device does not match the account.')
      return
    }
    if (item.deviceId && item.deviceId === (await this.account.status()).deviceId) return // our own push
    if (item.kind === 'history' && kinds.history) {
      const history = this.getHistory()
      if (!history) return
      const entry = item.deleted ? { id: item.id, deleted: true, updatedAt: item.updatedAt, startedAt: 0 } : JSON.parse(await e2e.open(key, item.blob, aad))
      history.applyRemote(entry)
    } else if (item.kind === 'settings' && kinds.settings && !item.deleted) {
      const remote = JSON.parse(await e2e.open(key, item.blob, aad))
      // the older format carried the whole item; it is read as every field changed at that time
      const fields = remote.fields ?? Object.fromEntries(Object.entries(flatten(remote.values || {})).map(([f, v]) => [f, { value: v, at: remote.changedAt }]))
      const patch = {}
      for (const [field, { value, at }] of Object.entries(fields)) {
        const local = this.state.settingsFields[field]
        if (local && local.at >= at) continue // newer here, or the same change
        patch[field] = value
        this.state.settingsFields[field] = { value: JSON.stringify(value), at }
      }
      if (Object.keys(patch).length) {
        this.applyingSettings = true
        try {
          this.settings.update(unflatten(patch))
        } finally {
          this.applyingSettings = false
        }
      }
      this.state.settingsChangedAt = Math.max(this.state.settingsChangedAt, remote.changedAt || 0)
    } else if (item.kind === 'ai' && kinds.ai) {
      const list = readJson(this.conversationsFile, [])
      if (item.deleted) {
        fs.writeFileSync(this.conversationsFile, JSON.stringify(list.filter((c) => c.id !== item.id)), { mode: 0o600 })
        return
      }
      const remote = JSON.parse(await e2e.open(key, item.blob, aad))
      const local = list.find((c) => c.id === remote.id)
      if (!local || (local.updatedAt || 0) < remote.updatedAt) {
        const merged = [remote, ...list.filter((c) => c.id !== remote.id)].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 50)
        fs.writeFileSync(this.conversationsFile, JSON.stringify(merged), { mode: 0o600 })
      }
    } else if (item.kind === 'workspaces' && kinds.workspaces && !item.deleted) {
      this.workspaces.applyRemote(JSON.parse(await e2e.open(key, item.blob, aad)))
    } else if (item.kind === 'runbooks' && kinds.runbooks && !item.deleted) {
      this.runbooks.applyRemote(JSON.parse(await e2e.open(key, item.blob, aad)))
    } else if (item.kind === 'skills' && kinds.skills && !item.deleted) {
      const skill = JSON.parse(await e2e.open(key, item.blob, aad))
      const dir = path.join(this.skillsDir, path.basename(skill.name))
      for (const [rel, content] of Object.entries(skill.files)) {
        const target = path.resolve(dir, rel)
        if (!target.startsWith(dir + path.sep)) continue // never write outside the skill's folder
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, content)
      }
      this.state.skillsHash[skill.name] = skill.hash
    }
  }

  async push(key, kinds) {
    const items = []
    const pushedHistory = []
    const history = this.getHistory()
    if (kinds.history && history) {
      for (const entry of history.unsynced(500)) {
        pushedHistory.push(entry.id)
        if (entry.deleted) items.push({ kind: 'history', id: entry.id, deleted: true })
        else {
          // command output stays on the device that ran it (RFC 0009)
          // and secrets are masked again, whatever the store holds (RFC 0010)
          const { outputTail: _omit, ...rest } = entry
          rest.command = maskSecrets(rest.command).text
          items.push({ kind: 'history', id: entry.id, blob: await e2e.seal(key, JSON.stringify(rest), `history:${entry.id}`) })
        }
      }
    }
    // the whole field map travels, with each field's time, so the server copy always holds the merged settings
    const pushSettings = kinds.settings && this.state.settingsDirty
    if (pushSettings) {
      const fields = Object.fromEntries(Object.entries(this.state.settingsFields).map(([f, { value, at }]) => [f, { value: JSON.parse(value), at }]))
      const payload = { changedAt: this.state.settingsChangedAt, fields }
      items.push({ kind: 'settings', id: 'main', blob: await e2e.seal(key, JSON.stringify(payload), 'settings:main') })
    }
    let newestConversation = this.state.conversationsPushedAt
    if (kinds.ai) {
      for (const c of readJson(this.conversationsFile, [])) {
        if ((c.updatedAt || 0) <= this.state.conversationsPushedAt) continue
        newestConversation = Math.max(newestConversation, c.updatedAt || 0)
        items.push({ kind: 'ai', id: c.id, blob: await e2e.seal(key, JSON.stringify(c), `ai:${c.id}`) })
      }
    }
    // a deleted workspace travels as an encrypted marker, so the server cannot tell it from an edit
    let newestWorkspace = this.state.workspacesPushedAt
    if (kinds.workspaces) {
      for (const w of this.workspaces.changedSince(this.state.workspacesPushedAt)) {
        newestWorkspace = Math.max(newestWorkspace, w.updatedAt)
        items.push({ kind: 'workspaces', id: w.id, blob: await e2e.seal(key, JSON.stringify(w), `workspaces:${w.id}`) })
      }
    }
    let newestRunbook = this.state.runbooksPushedAt
    if (kinds.runbooks) {
      for (const r of this.runbooks.changedSince(this.state.runbooksPushedAt)) {
        newestRunbook = Math.max(newestRunbook, r.updatedAt)
        items.push({ kind: 'runbooks', id: r.id, blob: await e2e.seal(key, JSON.stringify(r), `runbooks:${r.id}`) })
      }
    }
    const skillHashes = {}
    if (kinds.skills) {
      for (const skill of readSkills(this.skillsDir)) {
        if (this.state.skillsHash[skill.name] === skill.hash) continue
        skillHashes[skill.name] = skill.hash
        items.push({ kind: 'skills', id: skill.name, blob: await e2e.seal(key, JSON.stringify(skill), `skills:${skill.name}`) })
      }
    }
    if (!items.length) return
    await this.account.request('POST', '/sync', { items })
    if (pushedHistory.length) history.markSynced(pushedHistory)
    if (pushSettings) {
      this.state.settingsPushedAt = this.state.settingsChangedAt
      this.state.settingsDirty = false
    }
    this.state.conversationsPushedAt = newestConversation
    this.state.workspacesPushedAt = newestWorkspace
    this.state.runbooksPushedAt = newestRunbook
    Object.assign(this.state.skillsHash, skillHashes)
  }
}

// Personal skills as text files (up to 200 KB per skill).
function readSkills(root) {
  let names = []
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) continue
    const files = {}
    let size = 0
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile()) {
          const content = fs.readFileSync(full, 'utf8')
          size += content.length
          if (size <= 200 * 1024) files[path.relative(path.join(root, name), full)] = content
        }
      }
    }
    walk(path.join(root, name))
    const hash = crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex')
    out.push({ name, files, hash })
  }
  return out
}

function notifyAsking(p, send) {
  const { Notification, BrowserWindow } = require('electron')
  if (!Notification.isSupported()) return
  const notice = new Notification({
    title: p.keyChanged ? 'A device with a changed key asks to open your terminals' : 'A device asks to open your terminals',
    body: `${String(p.name).slice(0, 80)} · fingerprint ${p.fingerprint}. Allow or deny it in Eloterm.`,
  })
  notice.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
    send('menu:action', 'account')
  })
  notice.show()
}

function register({ ipcMain, settings, keychain, host, send, features, getHistory }) {
  const account = features.account
  if (!account) return
  const engine = new SyncEngine({ settings, keychain, account, getHistory, workspaces: features.workspaces, runbooks: features.runbooks, onChange: () => engine.status().then((status) => send('sync:event', { type: 'status', status })).catch(() => {}) })
  features.sync = engine

  let timer = null
  const soon = () => {
    if (!settings.get().sync.enabled) return
    clearTimeout(timer)
    timer = setTimeout(() => engine.now().catch(() => {}), 5000)
  }
  settings.onChange(() => engine.markSettingsChanged())
  features.on('command', soon)
  features.on('history-changed', soon)
  features.on('ready', () => {
    soon()
    setInterval(() => { if (settings.get().sync.enabled) engine.now().catch(() => {}) }, 2 * 60 * 1000).unref()
    remote('remote:status').catch(() => {})
  })
  features.on('account', async (change) => {
    if (change === 'signed-out') {
      settings.update({ sync: { enabled: false } })
      await remote('remote:configure', { enabled: false }).catch(() => {})
    } else soon()
  })

  // ---- live sessions (part B), through the host ----
  const remote = (t, extra = {}) => host.request({ t, ...extra })
  // A device asking to open these terminals waits for the person (RFC 0009): say so outside the window too, so the
  // request is not missed while the Account panel is closed; clicking the notice opens the panel.
  let asking = new Set()
  host.on('event', (event) => {
    if (event.t !== 'remote') return
    send('sync:event', { type: 'remote', remote: event.status })
    const pending = event.status?.pending ?? []
    for (const p of pending.filter((x) => !asking.has(x.id))) notifyAsking(p, send)
    asking = new Set(pending.map((x) => x.id))
  })

  ipcMain.handle('sync:status', () => engine.status())
  ipcMain.handle('sync:enable', () => engine.enable())
  ipcMain.handle('sync:disable', () => engine.disable())
  ipcMain.handle('sync:now', () => engine.now())
  ipcMain.handle('sync:recovery-key', () => engine.recoveryKey())
  ipcMain.handle('sync:use-recovery-key', (_event, key) => engine.useRecoveryKey(String(key)))
  ipcMain.handle('sync:create-pairing-code', () => engine.createPairingCode())
  ipcMain.handle('sync:use-pairing-code', (_event, code) => engine.usePairingCode(String(code)))
  ipcMain.handle('sync:remote-status', () => remote('remote:status'))
  ipcMain.handle('sync:set-remote', async (_event, enabled) => {
    const status = await account.status()
    if (enabled && !status.signedIn) throw new Error('Sign in first: sharing sessions needs an Eloterm account.')
    return remote('remote:configure', { enabled: Boolean(enabled), server: account.server(), deviceId: status.deviceId, token: enabled ? await account.token() : undefined })
  })
  ipcMain.handle('sync:set-agent-control', (_event, enabled) => remote('remote:agents', { enabled: enabled === true }))
  ipcMain.handle('sync:approve-viewer', (_event, id) => remote('remote:approve', { id: String(id) }))
  ipcMain.handle('sync:deny-viewer', (_event, id) => remote('remote:deny', { id: String(id) }))
  ipcMain.handle('sync:revoke-viewer', (_event, id) => remote('remote:revoke', { id: String(id) }))

  // Pairing by QR code (RFC 0005, RFC 0009): one address that signs the scanning device in (a one-time device link from
  // the server) and lets it into this machine (a one-time secret of the host, and a hash of the host's key to check it against). Everything
  // after # stays in the phone's browser: the server sees the link code when it is traded, never the secret.
  let pairingLink = null
  ipcMain.handle('sync:pair-device', async () => {
    const status = await account.status()
    if (!status.signedIn) throw new Error('Sign in first.')
    const shared = await remote('remote:status')
    if (!shared.enabled || !shared.connected || !shared.hostId) throw new Error('Turn on sharing and wait until it says Connected.')
    if (pairingLink) await account.cancelDeviceLink(pairingLink).catch(() => {})
    const link = await account.createDeviceLink()
    pairingLink = link.code
    const qr = await remote('remote:pair-start')
    const url = `${account.server().replace(/\/$/, '')}/web/#pair=${[link.code, qr.hostId, qr.secret, qr.keyTag].join('.')}`
    return { url, expiresAt: Math.min(qr.expiresAt, Date.now() + link.expires_in * 1000) }
  })
  ipcMain.handle('sync:cancel-pairing', async () => {
    if (pairingLink) await account.cancelDeviceLink(pairingLink).catch(() => {})
    pairingLink = null
    return remote('remote:pair-cancel')
  })
}

module.exports = { register, SyncEngine, syncedSettings }
