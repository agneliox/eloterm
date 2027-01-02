// Live sessions from another device (RFC 0009 part B). When the person turns it on, the Eloterm host connects out to
// the Eloterm relay as this device. Another device of the same account can then ask to attach; the first time, the
// person approves it on this machine after comparing fingerprints. Everything after the greeting is end-to-end
// encrypted (electron/lib/e2e.cjs); the relay only passes frames on. Remote devices can list, view and type in
// sessions (one typist at a time), never in private tabs, and cannot start, end or run commands, nor read output tails.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const WebSocket = require('ws')
const paths = require('../lib/paths.cjs')
const keychain = require('../lib/keychain.cjs')
const e2e = require('../lib/e2e.cjs')
const { PhoneNotices } = require('./phone-notices.cjs')
const { AgentRelay } = require('./agent-relay.cjs')

const REMOTE_REQUESTS = new Set(['list', 'attach', 'detach', 'input', 'take', 'resize', 'stats'])
const PAIRING_MS = 5 * 60 * 1000

// What a device that scanned the pairing QR code sends to prove it: an HMAC of its own public key under the QR's
// secret. The relay never sees the secret, so it cannot make one, nor reuse it for another key (RFC 0009).
function pairProof(secret, publicKey) {
  return crypto.createHmac('sha256', Buffer.from(secret, 'base64url')).update(`orbit-pair\n${publicKey}`).digest('base64url')
}

// A short, safe stand-in for a public key in the QR code: 128 bits of its SHA-256, enough to tell it from any other.
function keyTag(publicKey) {
  return crypto.createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest().subarray(0, 16).toString('base64url')
}

function sameText(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

const identityFile = () => path.join(paths.ensure(paths.dataDir()), 'remote-identity.json')

class RemoteAccess {
  constructor(host) {
    this.host = host
    this.notices = new PhoneNotices(this)
    this.agents = new AgentRelay(this)
    this.ws = null
    this.connected = false
    this.token = null
    this.identity = null
    this.channels = new Map() // channel -> { viewer, publicKey, nonce, crypto, client, state }
    this.pending = new Map() // viewer device id -> { id, name, publicKey, fingerprint, channel }
    this.retry = null
    this.backoff = 1000
    this.error = null
    this.pairing = null // { secret, expiresAt } while a pairing QR code is shown on this machine
    this.paired = null // { id, name, at } the last device that came in with it
  }

  settings() {
    return { enabled: false, server: null, deviceId: null, approved: [], agents: false, ...(this.host.config.remote || {}) }
  }

  save(patch) {
    this.host.config = { ...this.host.config, remote: { ...this.settings(), ...patch } }
    fs.writeFileSync(paths.hostConfigFile(), JSON.stringify(this.host.config, null, 2), { mode: 0o600 })
  }

  async loadIdentity() {
    if (this.identity) return this.identity
    try {
      this.identity = await e2e.importIdentity(JSON.parse(fs.readFileSync(identityFile(), 'utf8')))
    } catch {
      const keys = await e2e.newSessionKeys()
      fs.writeFileSync(identityFile(), JSON.stringify(await e2e.exportIdentity(keys)), { mode: 0o600 })
      this.identity = keys
    }
    return this.identity
  }

  start() {
    if (this.settings().enabled) this.connect()
  }

  status() {
    const s = this.settings()
    return {
      enabled: s.enabled,
      agents: s.agents === true,
      connected: this.connected,
      hostId: s.deviceId,
      fingerprint: this.identity ? e2e.fingerprint(this.identity.publicKey) : null,
      error: this.error,
      pairing: this.pairing && this.pairing.expiresAt > Date.now() ? { expiresAt: this.pairing.expiresAt } : null,
      paired: this.paired,
      viewers: s.approved.map((v) => ({ id: v.id, name: v.name, approved: true, fingerprint: v.fingerprint, notices: Boolean(v.push), attached: [...this.channels.values()].some((c) => c.viewer.id === v.id && c.state === 'open') })),
      pending: [...this.pending.values()].map((p) => ({ id: p.id, name: p.name, fingerprint: p.fingerprint, keyChanged: Boolean(p.keyChanged) })),
    }
  }

  notify() {
    const status = this.status()
    for (const client of this.host.clients) if (client.kind === 'local') client.send({ t: 'remote', status })
  }

  async handle(message) {
    switch (message.t) {
      case 'remote:status':
        await this.loadIdentity()
        return this.status()
      case 'remote:configure': {
        if (message.token) this.token = String(message.token)
        this.save({ enabled: Boolean(message.enabled), server: message.server ?? this.settings().server, deviceId: message.deviceId ?? this.settings().deviceId })
        this.disconnect()
        if (this.settings().enabled) await this.connect()
        this.notify()
        return this.status()
      }
      case 'remote:approve': {
        const pending = this.pending.get(String(message.id))
        if (!pending) throw new Error('No device is waiting with that id.')
        this.pending.delete(pending.id)
        const approved = this.settings().approved.filter((v) => v.id !== pending.id)
        this.save({ approved: [...approved, { id: pending.id, name: pending.name, publicKey: pending.publicKey, fingerprint: pending.fingerprint }] })
        const channel = this.channels.get(pending.channel)
        if (channel) await this.welcome(pending.channel, channel)
        this.notify()
        return this.status()
      }
      case 'remote:deny': {
        const pending = this.pending.get(String(message.id))
        if (pending) {
          this.pending.delete(pending.id)
          this.sendRaw(pending.channel, JSON.stringify({ t: 'denied' }))
        }
        this.notify()
        return this.status()
      }
      case 'remote:agents':
        // whether approved devices may follow and answer agents; only the person here decides (RFC 0008)
        this.save({ agents: message.enabled === true })
        this.agents.tell()
        this.notify()
        return this.status()
      case 'remote:revoke': {
        const id = String(message.id)
        this.save({ approved: this.settings().approved.filter((v) => v.id !== id) })
        for (const [channelId, channel] of this.channels) if (channel.viewer.id === id) this.closeChannel(channelId, true)
        this.notify()
        return this.status()
      }
      // A QR code another device scans to come in without the Allow step (RFC 0009). One at a time, one use, five minutes.
      case 'remote:pair-start': {
        await this.loadIdentity()
        if (!this.settings().enabled) throw new Error('Turn on sharing first.')
        this.pairing = { secret: crypto.randomBytes(16).toString('base64url'), expiresAt: Date.now() + PAIRING_MS }
        this.paired = null
        this.notify()
        return { secret: this.pairing.secret, expiresAt: this.pairing.expiresAt, hostId: this.settings().deviceId, publicKey: this.identity.publicKey, keyTag: keyTag(this.identity.publicKey) }
      }
      case 'remote:pair-cancel':
        this.pairing = null
        this.notify()
        return this.status()
      case 'remote:disconnect-all':
        for (const id of [...this.channels.keys()]) this.closeChannel(id, true)
        this.notify()
        return this.status()
      default:
        throw new Error(`Unknown request: ${message.t}`)
    }
  }

  async connect() {
    const s = this.settings()
    clearTimeout(this.retry)
    if (!s.enabled || !s.server) return
    await this.loadIdentity()
    const token = this.token || this.host.memoryToken || (await keychain.getSecret('account.token'))
    if (!token) {
      this.error = 'Sign in to share sessions with your other devices.'
      this.notify()
      return
    }
    const url = `${s.server.replace(/^http/, 'ws').replace(/\/$/, '')}/relay`
    const ws = new WebSocket(url)
    this.ws = ws
    ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token, role: 'host' })))
    ws.on('message', (raw) => this.onRelay(raw).catch(() => {}))
    ws.on('close', (code, reason) => {
      if (this.ws !== ws) return
      this.connected = false
      this.ws = null
      for (const id of [...this.channels.keys()]) this.closeChannel(id, false)
      if (code === 4001) {
        this.error = String(reason) || 'Sign in again.'
      } else if (this.settings().enabled) {
        this.error = this.error || 'The relay is not reachable; trying again.'
        this.retry = setTimeout(() => this.connect(), this.backoff)
        this.retry.unref()
        this.backoff = Math.min(this.backoff * 2, 60000)
      }
      this.notify()
    })
    ws.on('error', () => {})
  }

  disconnect() {
    clearTimeout(this.retry)
    const ws = this.ws
    this.ws = null
    this.connected = false
    for (const id of [...this.channels.keys()]) this.closeChannel(id, false)
    ws?.close()
  }

  sendRaw(channel, payload) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'data', channel, payload }))
  }

  async onRelay(raw) {
    const message = JSON.parse(raw)
    if (message.t === 'ready') {
      this.connected = true
      this.error = null
      this.backoff = 1000
      this.save({ deviceId: message.deviceId })
      this.notify()
    } else if (message.t === 'open') {
      this.channels.set(message.channel, { viewer: message.viewer, state: 'hello' })
    } else if (message.t === 'close') {
      this.closeChannel(message.channel, false)
    } else if (message.t === 'data') {
      await this.onData(message.channel, message.payload)
    }
  }

  async onData(channelId, payload) {
    const channel = this.channels.get(channelId)
    if (!channel) return
    if (channel.state === 'hello') {
      const hello = JSON.parse(payload)
      if (hello.t !== 'hello' || typeof hello.publicKey !== 'string' || typeof hello.nonce !== 'string') return
      channel.publicKey = hello.publicKey
      channel.viewerNonce = hello.nonce
      channel.state = 'waiting'
      const fingerprint = e2e.fingerprint(hello.publicKey)
      const approved = this.settings().approved.find((v) => v.id === channel.viewer.id)
      if (approved && approved.publicKey === hello.publicKey) {
        await this.welcome(channelId, channel)
        return
      }
      // it scanned the QR code shown here: the proof stands for the person's Allow, once
      const pairing = this.pairing
      if (pairing && pairing.expiresAt > Date.now() && typeof hello.pair === 'string' && sameText(hello.pair, pairProof(pairing.secret, hello.publicKey))) {
        this.pairing = null
        const others = this.settings().approved.filter((v) => v.id !== channel.viewer.id)
        this.save({ approved: [...others, { id: channel.viewer.id, name: channel.viewer.name, publicKey: hello.publicKey, fingerprint }] })
        this.paired = { id: channel.viewer.id, name: channel.viewer.name, at: Date.now() }
        await this.welcome(channelId, channel)
        return
      }
      // first time, or the device's key changed: the person decides on this machine
      this.pending.set(channel.viewer.id, { id: channel.viewer.id, name: channel.viewer.name, publicKey: hello.publicKey, fingerprint, channel: channelId, keyChanged: Boolean(approved) })
      this.sendRaw(channelId, JSON.stringify({ t: 'waiting', publicKey: this.identity.publicKey, fingerprint: e2e.fingerprint(this.identity.publicKey) }))
      this.notify()
      return
    }
    if (channel.state !== 'open' || typeof payload !== 'string' || !payload.startsWith('e:')) return
    let request
    try {
      request = JSON.parse(await channel.crypto.decrypt(payload.slice(2)))
    } catch {
      this.closeChannel(channelId, true)
      return
    }
    let reply
    try {
      let result
      if (String(request.t).startsWith('push:')) result = await this.notices.handle(channel.viewer.id, request)
      else if (String(request.t).startsWith('control:')) result = await this.agents.ask(channel, request)
      else if (REMOTE_REQUESTS.has(request.t)) result = await this.host.handle(channel.client, request)
      else throw new Error('Not allowed from another device.')
      reply = { t: 'reply', rid: request.rid, ok: true, result }
    } catch (error) {
      reply = { t: 'reply', rid: request.rid, ok: false, error: error.message }
    }
    channel.client.send(reply)
  }

  async welcome(channelId, channel) {
    const hostNonce = e2e.nonce()
    channel.crypto = await e2e.sessionChannel({ privateKey: this.identity.privateKey, theirPublicKey: channel.publicKey, hostNonce, viewerNonce: channel.viewerNonce, role: 'host' })
    channel.state = 'open'
    channel.client = {
      id: `remote-${channelId}`,
      kind: 'remote',
      name: channel.viewer.name,
      send: (message) => {
        channel.crypto.encrypt(JSON.stringify(message)).then((frame) => this.sendRaw(channelId, `e:${frame}`)).catch(() => {})
      },
    }
    this.sendRaw(channelId, JSON.stringify({ t: 'welcome', publicKey: this.identity.publicKey, nonce: hostNonce, fingerprint: e2e.fingerprint(this.identity.publicKey) }))
    this.host.addClient(channel.client)
    this.notify()
  }

  closeChannel(channelId, tellViewer) {
    const channel = this.channels.get(channelId)
    if (!channel) return
    this.channels.delete(channelId)
    if (channel.client) this.host.removeClient(channel.client)
    for (const [id, p] of this.pending) if (p.channel === channelId) this.pending.delete(id)
    if (tellViewer) this.sendRaw(channelId, JSON.stringify({ t: 'denied' }))
  }
}

module.exports = { RemoteAccess, REMOTE_REQUESTS, pairProof, keyTag }
