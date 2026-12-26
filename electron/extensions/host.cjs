// The extension host (RFC 0011): a separate Node.js process, started by the Electron main process with
// ELECTRON_RUN_AS_NODE, that runs extension code. It is never the window (RFC 0002); a crash here ends only this
// process, which the main process starts again, and the terminal keeps running. Extensions start on their activation
// events, as in VS Code, and reach the rest of Eloterm only through messages to the main process.
const Module = require('node:module')
const path = require('node:path')
const crypto = require('node:crypto')
const { createApi, EventEmitter, CancellationTokenSource } = require('./vscode-api.cjs')

const send = (message) => process.send?.(message)

// ---- calls to the main process ----
let nextRid = 1
const waiting = new Map()
const bridge = {
  call(method, payload) {
    return new Promise((resolve, reject) => {
      const rid = nextRid++
      waiting.set(rid, { resolve, reject })
      send({ t: 'call', rid, method, payload })
    })
  },
  notify(method, payload) {
    send({ t: 'notify', method, payload })
  },
}

// ---- what every extension in this host shares ----
const shared = {
  sessionId: crypto.randomUUID(),
  folder: process.env.HOME || null,
  commands: new Map(), // command -> { extension, run }
  terminals: new Map(), // session id -> Terminal
  activeTerminal: undefined,
  tools: new Map(), // tool name -> { extension, tool }
  mcpProviders: new Map(), // provider id -> { extension, provider }
  profileProviders: new Map(), // profile id -> { extension, provider }
  contexts: new Map(), // extension id -> ExtensionContext
  events: {
    openTerminal: new EventEmitter(),
    closeTerminal: new EventEmitter(),
    activeTerminal: new EventEmitter(),
    configuration: new EventEmitter(),
    commandStart: new EventEmitter(),
    commandEnd: new EventEmitter(),
  },
  config: {
    defaults: {},
    values: {},
    get(key) {
      return key in this.values ? this.values[key] : this.defaults[key]
    },
    set(key, value) {
      if (value === undefined || value === null) delete this.values[key]
      else this.values[key] = value
    },
  },
}

const extensions = new Map() // id -> { id, dir, manifest, state: 'idle' | 'activating' | 'active' | 'failed', exports, module, error }

shared.environment = (id) => {
  const variables = shared.contexts.get(id)?._variables
  const env = {}
  for (const [name, { value, type }] of variables || []) {
    const before = process.env[name] || ''
    env[name] = type === 1 ? value : type === 2 ? `${before}${value}` : `${value}${before}`
  }
  return env
}

shared.extensionObject = (id) => {
  const ext = extensions.get(id)
  if (!ext) return undefined
  return {
    id: ext.id,
    extensionPath: ext.dir,
    packageJSON: ext.manifest,
    get isActive() {
      return ext.state === 'active'
    },
    get exports() {
      return ext.exports
    },
    activate: () => activate(ext.id).then(() => ext.exports),
  }
}
shared.allExtensions = () => [...extensions.keys()].map((id) => shared.extensionObject(id))

// Commands contributed in package.json activate their extension the first time they run (onCommand).
async function execute(command, args = []) {
  if (!shared.commands.has(command)) {
    const owner = [...extensions.values()].find((e) => activatesOn(e, `onCommand:${command}`))
    if (owner) await activate(owner.id)
  }
  const found = shared.commands.get(command)
  if (found) return found.run(...args)
  if (command === 'setContext') return undefined // context keys only steer the editor's menus
  if (command === 'vscode.open' && args[0]) return bridge.call('open-external', { url: String(args[0]) })
  throw new Error(`The command ${command} is not available in Eloterm.`)
}
shared.execute = execute

// Language-model tools, from package.json (contributes.languageModelTools) and the code that registers them.
shared.toolInfo = () => {
  const list = []
  for (const ext of extensions.values()) {
    for (const tool of ext.manifest.contributes?.languageModelTools || []) {
      if (!tool?.name) continue
      list.push({ name: String(tool.name), extension: ext.id, description: String(tool.modelDescription || tool.userDescription || tool.displayName || tool.name), inputSchema: tool.inputSchema || { type: 'object', properties: {} }, tags: tool.tags || [] })
    }
  }
  return list
}

shared.invokeTool = async (name, input, token) => {
  if (!shared.tools.has(name)) {
    const owner = [...extensions.values()].find((e) => activatesOn(e, `onLanguageModelTool:${name}`))
    if (owner) await activate(owner.id)
  }
  const found = shared.tools.get(name)
  if (!found) throw new Error(`No extension offers the tool ${name}.`)
  const source = new CancellationTokenSource()
  const options = { input, toolInvocationToken: undefined, tokenizationOptions: undefined }
  const prepared = found.tool.prepareInvocation ? await found.tool.prepareInvocation({ input }, token || source.token) : null
  const result = await found.tool.invoke(options, token || source.token)
  const parts = result?.content || []
  const text = parts.map((p) => (typeof p?.value === 'string' ? p.value : JSON.stringify(p?.value ?? p))).join('\n')
  return { text: text.slice(0, 30000), message: prepared?.invocationMessage ? String(prepared.invocationMessage?.value ?? prepared.invocationMessage) : null }
}

function activatesOn(ext, event) {
  const events = new Set(ext.manifest.activationEvents || [])
  const contributes = ext.manifest.contributes || {}
  // implied by package.json since VS Code 1.74
  for (const c of contributes.commands || []) if (c?.command) events.add(`onCommand:${c.command}`)
  for (const t of contributes.languageModelTools || []) if (t?.name) events.add(`onLanguageModelTool:${t.name}`)
  for (const p of contributes.terminal?.profiles || []) if (p?.id) events.add(`onTerminalProfile:${p.id}`)
  for (const m of contributes.mcpServerDefinitionProviders || []) if (m?.id) events.add(`onMcpCollection:${m.id}`)
  if (events.has('*')) return true
  if (event === 'onStartupFinished' && events.has('onStartupFinished')) return true
  return events.has(event)
}

// Loads an extension's code with this host's `vscode` module and runs its activate().
async function activate(id) {
  const ext = extensions.get(id)
  if (!ext) throw new Error(`The extension ${id} is not installed or not turned on.`)
  if (ext.state === 'active') return ext.exports
  if (ext.activating) return ext.activating
  ext.activating = (async () => {
    ext.state = 'activating'
    try {
      if (!ext.manifest.main) {
        ext.state = 'active' // a declarative extension has nothing to run
        return undefined
      }
      const main = require.resolve(path.resolve(ext.dir, ext.manifest.main))
      if (!main.startsWith(path.resolve(ext.dir) + path.sep)) throw new Error('Its main file is outside its folder.')
      const api = createApi({ extension: ext, bridge, shared, storageDir: process.env.ELOTERM_EXTENSION_STORAGE })
      ext.api = api
      const context = api._context()
      shared.contexts.set(id, context)
      ext.context = context
      const loaded = require(main)
      ext.module = loaded
      ext.exports = typeof loaded.activate === 'function' ? await loaded.activate(context) : undefined
      ext.state = 'active'
      send({ t: 'notify', method: 'activated', payload: { id } })
      return ext.exports
    } catch (error) {
      ext.state = 'failed'
      ext.error = error.message || String(error)
      send({ t: 'notify', method: 'activation-failed', payload: { id, error: ext.error, stack: String(error.stack || '').slice(0, 4000) } })
      throw error
    } finally {
      ext.activating = null
    }
  })()
  return ext.activating
}

// `require('vscode')` from an extension's files gets that extension's own API object.
const originalLoad = Module._load
Module._load = function load(request, parent, isMain) {
  if (request === 'vscode') {
    const file = parent?.filename || ''
    const owner = [...extensions.values()].find((e) => file.startsWith(path.resolve(e.dir) + path.sep))
    if (!owner) throw new Error('The vscode module is only for extensions.')
    if (!owner.api) owner.api = createApi({ extension: owner, bridge, shared, storageDir: process.env.ELOTERM_EXTENSION_STORAGE })
    return owner.api
  }
  return originalLoad.call(this, request, parent, isMain)
}

async function activateAll(event) {
  const results = []
  for (const ext of extensions.values()) {
    if (ext.state !== 'idle' || !activatesOn(ext, event)) continue
    results.push(activate(ext.id).catch(() => {}))
  }
  await Promise.all(results)
}

async function mcpServers() {
  const out = []
  for (const [providerId, { extension, provider }] of shared.mcpProviders) {
    const source = new CancellationTokenSource()
    try {
      const list = (await provider.provideMcpServerDefinitions(source.token)) || []
      for (let def of list) {
        if (provider.resolveMcpServerDefinition) def = (await provider.resolveMcpServerDefinition(def, source.token)) || def
        if (def.command) out.push({ extension, provider: providerId, label: String(def.label), command: String(def.command), args: (def.args || []).map(String), env: Object.fromEntries(Object.entries(def.env || {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)])) })
        else if (def.uri) out.push({ extension, provider: providerId, label: String(def.label), url: def.uri.toString() })
      }
    } catch (error) {
      out.push({ extension, provider: providerId, error: error.message })
    }
  }
  return out
}

// ---- messages from the main process ----
const handlers = {
  async start({ list, config }) {
    for (const item of list) extensions.set(item.id, { ...item, state: 'idle', exports: undefined })
    shared.config.defaults = config.defaults || {}
    shared.config.values = config.values || {}
    return { loaded: list.length }
  },
  activate: ({ event }) => activateAll(event).then(() => true),
  execute: ({ command, args }) => execute(command, args || []),
  status: () => [...extensions.values()].map((e) => ({ id: e.id, state: e.state, error: e.error || null })),
  tools: () => shared.toolInfo(),
  'invoke-tool': ({ name, input }) => shared.invokeTool(name, input),
  'mcp-servers': async () => {
    // providers register when their extension starts: start the ones that offer MCP collections first
    for (const ext of extensions.values()) {
      for (const m of ext.manifest.contributes?.mcpServerDefinitionProviders || []) if (m?.id && ext.state === 'idle') await activate(ext.id).catch(() => {})
    }
    return mcpServers()
  },
  async 'provide-profile'({ id }) {
    if (!shared.profileProviders.has(id)) {
      const owner = [...extensions.values()].find((e) => activatesOn(e, `onTerminalProfile:${id}`))
      if (owner) await activate(owner.id)
    }
    const found = shared.profileProviders.get(id)
    if (!found) throw new Error(`No extension provides the terminal profile ${id}.`)
    const profile = await found.provider.provideTerminalProfile(new CancellationTokenSource().token)
    const options = profile?.options || {}
    if (options.pty) throw new Error('That profile draws its own terminal, which Eloterm cannot show yet.')
    return {
      name: options.name ? String(options.name) : id,
      shell: options.shellPath ? String(options.shellPath) : undefined,
      args: Array.isArray(options.shellArgs) ? options.shellArgs.map(String) : undefined,
      cwd: options.cwd ? (typeof options.cwd === 'string' ? options.cwd : options.cwd.fsPath) : undefined,
      env: { ...shared.environment(found.extension), ...(options.env || {}) },
    }
  },
  config({ values }) {
    const before = { ...shared.config.values }
    shared.config.values = values || {}
    const changed = new Set([...Object.keys(before), ...Object.keys(shared.config.values)].filter((k) => before[k] !== shared.config.values[k]))
    shared.events.configuration.fire({ affectsConfiguration: (section) => [...changed].some((k) => k === section || k.startsWith(`${section}.`)) })
    return true
  },
  terminal({ event, session }) {
    if (event === 'open') {
      const terminal = shared.terminalObject ? shared.terminalObject(session) : null
      if (terminal) shared.events.openTerminal.fire(terminal)
    } else if (event === 'close') {
      const terminal = shared.terminals.get(session.id)
      if (terminal) {
        terminal.exitStatus = { code: session.code ?? undefined, reason: 2 }
        shared.terminals.delete(session.id)
        shared.events.closeTerminal.fire(terminal)
      }
    } else if (event === 'active') {
      shared.activeTerminal = shared.terminals.get(session.id)
      shared.events.activeTerminal.fire(shared.activeTerminal)
    }
    return true
  },
  async stop() {
    for (const ext of extensions.values()) {
      if (ext.state !== 'active') continue
      try {
        await ext.module?.deactivate?.()
      } catch {
        // an extension that fails to stop is stopped anyway
      }
      for (const d of ext.context?.subscriptions || []) {
        try {
          d?.dispose?.()
        } catch {
          // as above
        }
      }
    }
    setImmediate(() => process.exit(0))
    return true
  },
}

process.on('message', async (message) => {
  if (message?.t === 'reply') {
    const waiter = waiting.get(message.rid)
    if (!waiter) return
    waiting.delete(message.rid)
    if (message.ok) waiter.resolve(message.result)
    else waiter.reject(new Error(message.error))
    return
  }
  if (message?.t !== 'request') return
  try {
    const handler = handlers[message.method]
    if (!handler) throw new Error(`Unknown request: ${message.method}`)
    const result = await handler(message.payload || {})
    send({ t: 'reply', rid: message.rid, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result ?? null)) })
  } catch (error) {
    send({ t: 'reply', rid: message.rid, ok: false, error: error.message || String(error) })
  }
})

// a rejected promise in one extension must not end the others
process.on('unhandledRejection', (error) => process.stderr.write(`extension error: ${error?.stack || error}\n`))
process.on('disconnect', () => process.exit(0))
send({ t: 'ready' })
