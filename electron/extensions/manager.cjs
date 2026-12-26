// Runs extensions for the main process (RFC 0011): keeps the installed list (store.cjs), talks to Open VSX
// (openvsx.cjs), starts the extension host process (host.cjs) and answers what extension code asks: messages, quick
// picks and input boxes go to the window; terminals are sessions in the Eloterm host; secrets go to the keychain under
// ext.<extension>.<key> only. Plain Node, so it is tested without Electron.
const path = require('node:path')
const fs = require('node:fs')
const { fork } = require('node:child_process')
const { EventEmitter } = require('node:events')
const { ExtensionStore } = require('./store.cjs')
const { OpenVsx, DEFAULT_REGISTRY } = require('./openvsx.cjs')

const HOST_SCRIPT = path.join(__dirname, 'host.cjs')

// Extension settings are kept nested by the dots in their names ({ myExt: { option } }), so they sync field by field
// like Eloterm's own (RFC 0009); null means not set.
function flatKeys(value, prefix = '', out = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) flatKeys(v, prefix ? `${prefix}.${k}` : k, out)
  } else if (prefix && value !== null && value !== undefined) out[prefix] = value
  return out
}

function nested(key, value) {
  return key.split('.').reduceRight((inner, part) => ({ [part]: inner }), value)
}
const OUTPUT_LIMIT = 200000

class ExtensionManager extends EventEmitter {
  constructor({ dir, settings, host, keychain, ui, openExternal = async () => {}, clipboard = { read: () => '', write: () => {} }, fetchImpl, execPath = process.execPath }) {
    super()
    this.store = new ExtensionStore(dir)
    this.storageDir = path.join(dir, '.storage')
    this.settings = settings
    this.host = host // the Eloterm host client (sessions)
    this.keychain = keychain
    this.ui = ui // { message, quickPick, inputBox, event }
    this.openExternal = openExternal
    this.clipboard = clipboard
    this.fetchImpl = fetchImpl
    this.execPath = execPath
    this.child = null
    this.nextRid = 1
    this.pending = new Map()
    this.states = new Map() // extension id -> { state, error }
    this.commandsRegistered = []
    this.statusItems = new Map()
    this.outputs = new Map()
    this.crashes = []
    this.error = null
    this.stopping = false
    this.sessionIds = new Set()
    this.onHostEvent = (event) => this.hostEvent(event)
  }

  values() {
    return this.settings.get().extensions || { registry: DEFAULT_REGISTRY, settings: {}, wanted: [] }
  }

  registry() {
    return new OpenVsx({ registry: this.values().registry || DEFAULT_REGISTRY, fetchImpl: this.fetchImpl })
  }

  // ---- the extension host process ----

  enabled() {
    return this.store.index().filter((e) => e.enabled).map((e) => ({ id: e.id, dir: path.join(this.store.dir, e.dir), manifest: this.store.manifest(e) })).filter((e) => e.manifest)
  }

  configuration() {
    const defaults = {}
    for (const c of this.store.contributions().configuration) defaults[c.key] = c.default
    const values = flatKeys(this.values().settings || {})
    return { defaults, values }
  }

  async start() {
    this.stopping = false
    const list = this.enabled()
    if (!list.length || this.child) return this.status()
    fs.mkdirSync(this.storageDir, { recursive: true })
    const child = fork(HOST_SCRIPT, [], {
      execPath: this.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELOTERM_EXTENSION_STORAGE: this.storageDir },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      serialization: 'json',
    })
    this.child = child
    child.stdout.on('data', (d) => this.log('host', String(d)))
    child.stderr.on('data', (d) => this.log('host', String(d)))
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The extension host did not start.')), 15000)
      child.once('message', (m) => {
        clearTimeout(timer)
        if (m?.t === 'ready') resolve()
        else reject(new Error('The extension host did not start.'))
      })
    })
    child.on('message', (m) => this.receive(m).catch((e) => this.log('host', `${e.message}\n`)))
    child.on('exit', (code, signal) => this.exited(child, code, signal))
    await ready
    this.host?.on?.('event', this.onHostEvent)
    await this.request('start', { list, config: this.configuration() })
    for (const e of list) this.states.set(e.id, { state: 'idle', error: null })
    this.error = null
    this.emit('changed')
    this.request('activate', { event: 'onStartupFinished' }).catch(() => {})
    return this.status()
  }

  async stop() {
    this.stopping = true
    const child = this.child
    if (!child) return
    await Promise.race([this.request('stop', {}).catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
    if (this.child === child) child.kill()
  }

  async restart() {
    await this.stop()
    await new Promise((r) => setTimeout(r, 50))
    return this.start()
  }

  exited(child, code, signal) {
    if (this.child !== child) return
    this.child = null
    this.host?.off?.('event', this.onHostEvent)
    for (const { reject } of this.pending.values()) reject(new Error('The extension host stopped.'))
    this.pending.clear()
    this.statusItems.clear()
    this.commandsRegistered = []
    this.emit('changed')
    if (this.stopping) return
    // a crash ends only this process; start it again, unless it keeps crashing (RFC 0011)
    const now = Date.now()
    this.crashes = [...this.crashes.filter((t) => now - t < 60000), now]
    this.error = `The extension host stopped (${signal || `exit code ${code}`}).`
    if (this.crashes.length > 3) {
      this.error += ' It stopped too often; turn off the extension that causes it, then start it again from Extensions.'
      this.emit('changed')
      return
    }
    setTimeout(() => this.start().catch((e) => { this.error = e.message; this.emit('changed') }), 1000).unref?.()
  }

  request(method, payload) {
    return new Promise((resolve, reject) => {
      if (!this.child) {
        reject(new Error('No extension is running.'))
        return
      }
      const rid = this.nextRid++
      this.pending.set(rid, { resolve, reject })
      this.child.send({ t: 'request', rid, method, payload })
    })
  }

  log(channel, text) {
    const key = `eloterm:${channel}`
    const out = this.outputs.get(key) || { channel: key, name: 'Extension host', extension: null, text: '' }
    out.text = (out.text + text).slice(-OUTPUT_LIMIT)
    this.outputs.set(key, out)
  }

  async receive(message) {
    if (message.t === 'reply') {
      const waiter = this.pending.get(message.rid)
      if (!waiter) return
      this.pending.delete(message.rid)
      if (message.ok) waiter.resolve(message.result)
      else waiter.reject(new Error(message.error))
      return
    }
    if (message.t === 'notify') return this.notified(message.method, message.payload || {})
    if (message.t === 'call') {
      let reply
      try {
        reply = { t: 'reply', rid: message.rid, ok: true, result: (await this.called(message.method, message.payload || {})) ?? null }
      } catch (error) {
        reply = { t: 'reply', rid: message.rid, ok: false, error: error.message }
      }
      this.child?.send(reply)
    }
  }

  // What extension code asks of Eloterm, with an answer.
  async called(method, p) {
    switch (method) {
      case 'message':
        return this.ui.message({ ...p, name: this.nameOf(p.extension) })
      case 'quick-pick':
        return this.ui.quickPick({ ...p, name: this.nameOf(p.extension) })
      case 'input-box':
        return this.ui.inputBox({ ...p, name: this.nameOf(p.extension) })
      case 'terminal-create': {
        const profile = { id: `ext-${Date.now().toString(36)}`, name: String(p.name || 'shell').slice(0, 80), kind: 'shell', shell: p.shell || null, args: p.args || [], cwd: p.cwd || null }
        const options = { name: profile.name, cwd: p.cwd, env: p.env, ...(p.shell || p.args?.length ? { profile } : {}) }
        const session = await this.host.request({ t: 'create', options })
        this.sessionIds.add(session.id)
        return session
      }
      case 'config-update': {
        const key = String(p.key)
        if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(key)) throw new Error('That setting name is not valid.')
        this.settings.update({ extensions: { settings: nested(key, p.value ?? null) } })
        return true
      }
      case 'secret-get':
      case 'secret-set': {
        const key = String(p.key)
        // an extension reaches only its own secrets, never Eloterm's (RFC 0010)
        if (!/^ext\.[a-z0-9][a-z0-9._-]*\.[A-Za-z0-9._:/@-]{1,200}$/.test(key)) throw new Error('That secret name is not allowed.')
        if (method === 'secret-get') return this.keychain.getSecret(key)
        if (p.value === null || p.value === undefined) await this.keychain.deleteSecret(key)
        else await this.keychain.setSecret(key, String(p.value))
        return true
      }
      case 'clipboard-read':
        return this.clipboard.read()
      case 'clipboard-write':
        this.clipboard.write(String(p.text))
        return true
      case 'open-external':
        if (!/^(https?:|mailto:)/.test(String(p.url))) throw new Error('Only web and mail links can be opened.')
        await this.openExternal(String(p.url))
        return true
      default:
        throw new Error(`Unknown call: ${method}`)
    }
  }

  notified(method, p) {
    switch (method) {
      case 'commands':
        this.commandsRegistered = p
        break
      case 'status-item':
        if (p.remove) this.statusItems.delete(p.id)
        else this.statusItems.set(p.id, p)
        break
      case 'output': {
        const out = this.outputs.get(p.channel) || { channel: p.channel, name: p.name, extension: p.extension, text: '' }
        out.text = (p.replace ? p.text : out.text + p.text).slice(-OUTPUT_LIMIT)
        this.outputs.set(p.channel, out)
        break
      }
      case 'output-show':
        this.ui.event({ type: 'show-output', channel: p.channel })
        return
      case 'terminal-send':
        this.host.request({ t: 'input', id: String(p.id), data: String(p.text) }).catch(() => {})
        return
      case 'terminal-show':
        this.ui.event({ type: 'show-terminal', id: String(p.id) })
        return
      case 'terminal-dispose':
        this.host.request({ t: 'kill', id: String(p.id) }).catch(() => {})
        return
      case 'activated':
        this.states.set(p.id, { state: 'active', error: null })
        break
      case 'activation-failed':
        this.states.set(p.id, { state: 'failed', error: p.error })
        this.log('host', `${p.id} failed to start: ${p.stack || p.error}\n`)
        break
      case 'mcp-changed':
        this.emit('mcp')
        return
      default:
        return
    }
    this.emit('changed')
  }

  // Sessions opening and closing, for window.terminals and onDidOpenTerminal / onDidCloseTerminal.
  hostEvent(event) {
    if (!this.child) return
    if (event.t === 'sessions') {
      const now = new Set(event.sessions.map((s) => s.id))
      for (const s of event.sessions) if (!this.sessionIds.has(s.id) && !s.private) {
        this.sessionIds.add(s.id)
        this.request('terminal', { event: 'open', session: s }).catch(() => {})
      }
      for (const id of [...this.sessionIds]) if (!now.has(id)) {
        this.sessionIds.delete(id)
        this.request('terminal', { event: 'close', session: { id } }).catch(() => {})
      }
    } else if (event.t === 'exit') {
      this.request('terminal', { event: 'close', session: { id: event.id, code: event.code } }).catch(() => {})
    }
  }

  nameOf(id) {
    return this.store.get(id)?.name || id
  }

  // ---- for the window ----

  status() {
    const contributions = this.store.contributions()
    return {
      registry: this.values().registry || DEFAULT_REGISTRY,
      running: Boolean(this.child),
      error: this.error,
      installed: this.store.index().map((e) => ({ ...e, state: e.enabled ? this.states.get(e.id)?.state ?? 'idle' : 'off', error: e.enabled ? this.states.get(e.id)?.error ?? null : null })),
      themes: contributions.themes,
      profiles: contributions.profiles,
      keybindings: contributions.keybindings,
      commands: contributions.commands.map((c) => ({ ...c, ready: this.commandsRegistered.includes(c.command) })),
      problems: contributions.errors,
      statusItems: [...this.statusItems.values()],
      outputs: [...this.outputs.values()].map((o) => ({ channel: o.channel, name: o.name, extension: o.extension })),
      wanted: (this.values().wanted || []).filter((id) => !this.store.get(id)),
    }
  }

  output(channel) {
    return this.outputs.get(String(channel))?.text ?? ''
  }

  search(query) {
    return this.registry().search(query)
  }

  details(id) {
    return this.registry().details(id)
  }

  async installFromRegistry(id) {
    const registry = this.registry()
    const details = await registry.details(id)
    if (details.compat?.verdict === 'none') throw new Error(`${details.displayName} does not work in Eloterm: ${details.compat.missing.join(', ')}.`)
    const { bytes, sha256, checked } = await registry.download(details)
    const entry = this.store.install(bytes, { kind: 'open-vsx', registry: registry.registry, verified: details.verified, sha256, checked })
    const wanted = new Set(this.values().wanted || [])
    wanted.add(entry.id)
    this.settings.update({ extensions: { wanted: [...wanted] } })
    await this.restart()
    return entry
  }

  async installFile(file) {
    const entry = this.store.install(fs.readFileSync(file), { kind: 'file', file: path.basename(file) })
    await this.restart()
    return entry
  }

  async uninstall(id) {
    this.store.uninstall(id)
    this.states.delete(id)
    this.settings.update({ extensions: { wanted: (this.values().wanted || []).filter((w) => w !== id) } })
    await this.restart()
    return true
  }

  async setEnabled(id, enabled) {
    this.store.setEnabled(id, enabled)
    if (!enabled) this.states.delete(id)
    await this.restart()
    return true
  }

  async run(command, args = []) {
    if (!this.child) await this.start()
    return this.request('execute', { command: String(command), args })
  }

  async configChanged() {
    if (this.child) await this.request('config', this.configuration()).catch(() => {})
  }

  // ---- for the assistant (level 3, RFC 0008) ----

  async tools() {
    if (!this.child) return []
    return this.request('tools', {}).catch(() => [])
  }

  invokeTool(name, input) {
    return this.request('invoke-tool', { name: String(name), input: input || {} })
  }

  async mcpServers() {
    if (!this.child) return []
    const list = await this.request('mcp-servers', {}).catch(() => [])
    return list.filter((s) => !s.error)
  }

  provideProfile(id) {
    return this.request('provide-profile', { id: String(id) })
  }
}

module.exports = { ExtensionManager, flatKeys, nested }
