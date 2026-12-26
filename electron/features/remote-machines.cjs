// Opening another machine's sessions from the desktop app (RFC 0009 part B). This device connects to the relay as a
// viewer, with the same identity key its own host uses, and speaks the same end-to-end encrypted protocol as the web
// client: the other machine's person allows it after comparing fingerprints, and its key is pinned after the first
// welcome. Remote sessions appear in the window as ordinary tabs with ids `remote:<machine>:<session>`; the main
// process sends their requests here. A remote tab can view, type (taking control, as the RFC says) and resize; closing
// it only stops viewing. Private tabs of the other machine are never offered.
const fs = require('node:fs')
const path = require('node:path')
const WebSocket = require('ws')
const paths = require('../lib/paths.cjs')
const e2e = require('../lib/e2e.cjs')

const REMOTE_REQUESTS = new Set(['attach', 'detach', 'input', 'take', 'resize', 'stats'])

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

// One encrypted connection to one machine.
class Viewer {
  constructor({ server, token, machine, identity, pins, onState, onEvent, name }) {
    Object.assign(this, { server, token, machine, identity, pins, onState, onEvent, name })
    this.pending = new Map()
    this.rid = 1
    this.channel = null
    this.ws = null
  }

  open() {
    const nonce = e2e.nonce()
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${this.server.replace(/^http/, 'ws')}/relay`)
      this.ws = ws
      let settled = false
      const fail = (message) => {
        this.onState({ phase: 'closed', message })
        if (!settled) {
          settled = true
          reject(new Error(message))
        }
      }
      ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token: this.token, role: 'viewer', host: this.machine.id })))
      ws.on('error', () => fail('Could not reach the Eloterm relay.'))
      ws.on('close', (_code, reason) => {
        for (const p of this.pending.values()) p.reject(new Error('The connection to the other machine closed.'))
        this.pending.clear()
        fail(String(reason) || 'The connection to the other machine closed.')
      })
      ws.on('message', async (raw) => {
        let message
        try {
          message = JSON.parse(raw)
        } catch {
          return
        }
        if (message.t === 'ready') {
          ws.send(JSON.stringify({ t: 'data', payload: JSON.stringify({ t: 'hello', publicKey: this.identity.publicKey, nonce, name: this.name }) }))
          return
        }
        if (message.t !== 'data' || typeof message.payload !== 'string') return
        if (message.payload.startsWith('e:')) {
          if (!this.channel) return
          let data
          try {
            data = JSON.parse(await this.channel.decrypt(message.payload.slice(2)))
          } catch {
            ws.close(4000, 'A frame did not decrypt. Stopped, to be safe.')
            return
          }
          if (data.t === 'reply') {
            const p = this.pending.get(data.rid)
            this.pending.delete(data.rid)
            if (data.ok) p?.resolve(data.result)
            else p?.reject(new Error(data.error))
          } else {
            this.onEvent(data)
          }
          return
        }
        const hello = JSON.parse(message.payload)
        if (hello.t === 'waiting') {
          this.onState({ phase: 'waiting', theirFingerprint: e2e.fingerprint(hello.publicKey), myFingerprint: e2e.fingerprint(this.identity.publicKey) })
        } else if (hello.t === 'denied') {
          settled = true
          this.onState({ phase: 'denied', message: 'The other machine did not allow this one.' })
          reject(new Error('The other machine did not allow this one.'))
          ws.close()
        } else if (hello.t === 'welcome') {
          const pinned = this.pins.get(this.machine.id)
          if (pinned && pinned !== hello.publicKey) {
            settled = true
            const text = "The other machine's key changed since last time. Stopped, to be safe: check its fingerprint on that machine."
            this.onState({ phase: 'denied', message: text, keyChanged: true })
            reject(new Error(text))
            ws.close()
            return
          }
          this.pins.set(this.machine.id, hello.publicKey)
          this.channel = await e2e.sessionChannel({ privateKey: this.identity.privateKey, theirPublicKey: hello.publicKey, hostNonce: hello.nonce, viewerNonce: nonce, role: 'viewer' })
          settled = true
          this.onState({ phase: 'open', theirFingerprint: e2e.fingerprint(hello.publicKey), myFingerprint: e2e.fingerprint(this.identity.publicKey) })
          resolve(this)
        }
      })
    })
  }

  request(message) {
    if (!this.channel || this.ws?.readyState !== 1) return Promise.reject(new Error('Not connected to the other machine.'))
    return new Promise((resolve, reject) => {
      const rid = this.rid++
      this.pending.set(rid, { resolve, reject })
      this.channel.encrypt(JSON.stringify({ ...message, rid })).then((frame) => this.ws.send(JSON.stringify({ t: 'data', payload: `e:${frame}` })))
    })
  }

  close() {
    this.ws?.close()
  }
}

// Every machine this window views, and their sessions as the window sees them.
class RemoteMachines {
  constructor({ getServer, getToken, emit, onSessions, dataDir = paths.ensure(paths.dataDir()), name = require('node:os').hostname() }) {
    Object.assign(this, { getServer, getToken, emit, onSessions, name })
    this.identityFile = path.join(dataDir, 'remote-identity.json') // the same key this device's host uses
    this.pinsFile = path.join(dataDir, 'remote-pins.json')
    this.machines = new Map() // machine id -> { machine, viewer, state, sessions, hidden }
  }

  async identity() {
    try {
      return await e2e.importIdentity(readJson(this.identityFile, null))
    } catch {
      const keys = await e2e.newSessionKeys()
      fs.writeFileSync(this.identityFile, JSON.stringify(await e2e.exportIdentity(keys)), { mode: 0o600 })
      return keys
    }
  }

  get pins() {
    const file = this.pinsFile
    return {
      get: (id) => readJson(file, {})[id],
      set: (id, key) => fs.writeFileSync(file, JSON.stringify({ ...readJson(file, {}), [id]: key }), { mode: 0o600 }),
    }
  }

  status() {
    return [...this.machines.values()].map((m) => ({ id: m.machine.id, name: m.machine.name, ...m.state, sessions: m.sessions.length }))
  }

  sessions() {
    const out = []
    for (const m of this.machines.values()) {
      for (const s of m.sessions) {
        if (m.hidden.has(s.id)) continue
        out.push({ ...s, id: `remote:${m.machine.id}:${s.id}`, name: `${m.machine.name}: ${s.name}`, remote: true, machine: m.machine.name, private: false })
      }
    }
    return out
  }

  async open(machine) {
    if (this.machines.get(machine.id)?.state.phase === 'open') return this.status()
    this.close(machine.id)
    const token = await this.getToken()
    if (!token) throw new Error('Sign in to your Eloterm account first.')
    const entry = { machine, viewer: null, state: { phase: 'connecting' }, sessions: [], hidden: new Set() }
    this.machines.set(machine.id, entry)
    const changed = () => this.emit({ t: 'machines', machines: this.status() })
    entry.viewer = new Viewer({
      server: this.getServer(),
      token,
      machine,
      identity: await this.identity(),
      pins: this.pins,
      name: this.name,
      onState: (state) => {
        entry.state = state
        if (state.phase === 'closed' || state.phase === 'denied') {
          const gone = this.sessions().filter((s) => s.id.startsWith(`remote:${machine.id}:`))
          entry.sessions = []
          for (const s of gone) this.emit({ t: 'exit', id: s.id, code: null })
          this.onSessions()
        }
        changed()
      },
      onEvent: (event) => this.fromMachine(entry, event),
    })
    changed()
    await entry.viewer.open()
    entry.sessions = await entry.viewer.request({ t: 'list' })
    this.onSessions()
    changed()
    return this.status()
  }

  close(machineId) {
    const entry = this.machines.get(machineId)
    if (!entry) return this.status()
    this.machines.delete(machineId)
    entry.viewer?.close()
    for (const s of entry.sessions) this.emit({ t: 'exit', id: `remote:${machineId}:${s.id}`, code: null })
    this.onSessions()
    this.emit({ t: 'machines', machines: this.status() })
    return this.status()
  }

  // Events from the other machine, with ids made local.
  fromMachine(entry, event) {
    if (event.t === 'sessions') {
      entry.sessions = event.sessions
      this.onSessions()
      return
    }
    if (event.t === 'remote') return // the other machine's own approval notices are not ours
    if (event.id) {
      if (entry.hidden.has(event.id)) return
      this.emit({ ...event, id: `remote:${entry.machine.id}:${event.id}` })
    }
  }

  // Requests the window makes for a remote session.
  async request(message) {
    const match = /^remote:([^:]+):(.+)$/.exec(String(message.id))
    const entry = match && this.machines.get(match[1])
    if (!entry) throw new Error('That machine is not connected.')
    const id = match[2]
    if (message.t === 'kill') {
      // closing a remote tab stops viewing it; the session keeps running on its own machine
      entry.hidden.add(id)
      await entry.viewer.request({ t: 'detach', id }).catch(() => {})
      this.emit({ t: 'exit', id: message.id, code: null })
      this.onSessions()
      return true
    }
    if (!REMOTE_REQUESTS.has(message.t)) throw new Error('That can only be done on the machine itself.')
    const forwarded = { ...message, id }
    try {
      return await entry.viewer.request(forwarded)
    } catch (error) {
      // typing takes control from whoever typed last (RFC 0009)
      if (message.t === 'input' && /Take control first/.test(error.message)) {
        await entry.viewer.request({ t: 'take', id })
        return entry.viewer.request(forwarded)
      }
      throw error
    }
  }
}

function register({ ipcMain, features, keychain, settings, emitHostEvent, sessionsChanged }) {
  const remoteMachines = new RemoteMachines({
    getServer: () => (process.env.ELOTERM_SERVER_URL || settings.get().account.server).replace(/\/$/, ''),
    getToken: () => keychain.getSecret('account.token'),
    emit: emitHostEvent,
    onSessions: sessionsChanged,
  })
  features.remoteMachines = remoteMachines
  ipcMain.handle('machines:list', async () => {
    const account = features.account
    if (!account) return []
    const status = await account.status()
    if (!status.signedIn) return []
    const hosts = await account.request('GET', '/hosts')
    return hosts.filter((h) => h.id !== status.deviceId)
  })
  ipcMain.handle('machines:status', () => remoteMachines.status())
  ipcMain.handle('machines:open', (_event, machine) => remoteMachines.open({ id: String(machine.id), name: String(machine.name || 'machine') }))
  ipcMain.handle('machines:close', (_event, id) => remoteMachines.close(String(id)))
}

module.exports = { RemoteMachines, Viewer, register }
