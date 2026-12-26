// The `vscode` module extensions get in Eloterm's extension host (RFC 0011): the part of VS Code's API that makes sense
// in a terminal. Commands, settings, the status bar, messages, quick picks and input boxes, output channels, terminals,
// terminal profile providers, storage and secrets, and, for the assistant, language-model tools and MCP servers.
// Everything that needs a code editor throws a clear error naming what is missing, never fails silently.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const EDITOR_MESSAGE = 'Eloterm is a terminal, not a code editor (RFC 0011)'

class NotInEloterm extends Error {
  constructor(what) {
    super(`${what} is not available in Eloterm: ${EDITOR_MESSAGE}.`)
    this.name = 'NotInEloterm'
  }
}

// A namespace whose every function throws NotInEloterm, for parts of the API that need the editor.
function unsupported(namespace, keep = {}) {
  return new Proxy(keep, {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (typeof prop === 'symbol' || prop === 'then') return undefined
      return () => {
        throw new NotInEloterm(`vscode.${namespace}.${String(prop)}`)
      }
    },
  })
}

// ---- plain types ----

class Disposable {
  constructor(callOnDispose = () => {}) {
    this.callOnDispose = callOnDispose
  }

  static from(...items) {
    return new Disposable(() => items.forEach((d) => d?.dispose?.()))
  }

  dispose() {
    const call = this.callOnDispose
    this.callOnDispose = () => {}
    call()
  }
}

class EventEmitter {
  constructor() {
    this.listeners = new Set()
    this.event = (listener, thisArgs, disposables) => {
      const bound = thisArgs ? listener.bind(thisArgs) : listener
      this.listeners.add(bound)
      const d = new Disposable(() => this.listeners.delete(bound))
      if (Array.isArray(disposables)) disposables.push(d)
      return d
    }
  }

  fire(value) {
    for (const listener of [...this.listeners]) {
      try {
        listener(value)
      } catch (error) {
        process.stderr.write(`extension listener failed: ${error.stack || error}\n`)
      }
    }
  }

  dispose() {
    this.listeners.clear()
  }
}

const never = new EventEmitter().event

class Uri {
  constructor(scheme, authority, uriPath, query, fragment) {
    this.scheme = scheme
    this.authority = authority || ''
    this.path = uriPath || '/'
    this.query = query || ''
    this.fragment = fragment || ''
  }

  static file(file) {
    const resolved = path.resolve(file).replace(/\\/g, '/')
    return new Uri('file', '', resolved.startsWith('/') ? resolved : `/${resolved}`)
  }

  static parse(value) {
    const url = new URL(String(value))
    return new Uri(url.protocol.replace(/:$/, ''), url.host, decodeURIComponent(url.pathname), url.search.replace(/^\?/, ''), url.hash.replace(/^#/, ''))
  }

  static joinPath(base, ...parts) {
    return base.with({ path: path.posix.join(base.path, ...parts) })
  }

  static from({ scheme, authority, path: p, query, fragment }) {
    return new Uri(scheme, authority, p, query, fragment)
  }

  get fsPath() {
    return process.platform === 'win32' ? this.path.replace(/^\//, '').replace(/\//g, '\\') : this.path
  }

  with(change) {
    return new Uri(change.scheme ?? this.scheme, change.authority ?? this.authority, change.path ?? this.path, change.query ?? this.query, change.fragment ?? this.fragment)
  }

  toString() {
    const query = this.query ? `?${this.query}` : ''
    const fragment = this.fragment ? `#${this.fragment}` : ''
    return `${this.scheme}://${this.authority}${encodeURI(this.path)}${query}${fragment}`
  }

  toJSON() {
    return { scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment }
  }
}

class CancellationTokenSource {
  constructor() {
    const emitter = new EventEmitter()
    this.emitter = emitter
    this.token = { isCancellationRequested: false, onCancellationRequested: emitter.event }
  }

  cancel() {
    if (this.token.isCancellationRequested) return
    this.token.isCancellationRequested = true
    this.emitter.fire()
  }

  dispose() {
    this.emitter.dispose()
  }
}

class ThemeColor {
  constructor(id) {
    this.id = id
  }
}

class ThemeIcon {
  constructor(id, color) {
    this.id = id
    this.color = color
  }
}
ThemeIcon.File = new ThemeIcon('file')
ThemeIcon.Folder = new ThemeIcon('folder')

class MarkdownString {
  constructor(value = '', supportThemeIcons = false) {
    this.value = value
    this.supportThemeIcons = supportThemeIcons
  }

  appendText(text) {
    this.value += String(text).replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&')
    return this
  }

  appendMarkdown(text) {
    this.value += text
    return this
  }

  appendCodeblock(code, language = '') {
    this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`
    return this
  }
}

class TerminalProfile {
  constructor(options) {
    this.options = options
  }
}

class LanguageModelTextPart {
  constructor(value) {
    this.value = value
  }
}

class LanguageModelToolResult {
  constructor(content) {
    this.content = content
  }
}

class McpStdioServerDefinition {
  constructor(label, command, args = [], env = {}, version) {
    Object.assign(this, { label, command, args, env, version })
  }
}

class McpHttpServerDefinition {
  constructor(label, uri, headers = {}, version) {
    Object.assign(this, { label, uri, headers, version })
  }
}

const enums = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
  TerminalLocation: { Panel: 1, Editor: 2 },
  TerminalExitReason: { Unknown: 0, Shutdown: 1, Process: 2, User: 3, Extension: 4 },
  UIKind: { Desktop: 1, Web: 2 },
  ExtensionKind: { UI: 1, Workspace: 2 },
  LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
  EndOfLine: { LF: 1, CRLF: 2 },
}

// A small key-value store kept in a JSON file (globalState, workspaceState).
class Memento {
  constructor(file) {
    this.file = file
    try {
      this.values = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      this.values = {}
    }
  }

  get(key, fallback) {
    return key in this.values ? this.values[key] : fallback
  }

  keys() {
    return Object.keys(this.values)
  }

  async update(key, value) {
    if (value === undefined) delete this.values[key]
    else this.values[key] = value
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify(this.values), { mode: 0o600 })
  }

  setKeysForSync() {}
}

// ---- the API, one instance per extension ----

// `bridge` talks to the Electron main process: call(method, ...args) returns a promise. `shared` is what every
// extension in this host sees: commands, terminals, tools, MCP providers, configuration.
function createApi({ extension, bridge, shared, storageDir }) {
  const id = extension.id
  const manifest = extension.manifest

  const commands = {
    registerCommand(command, callback, thisArg) {
      if (shared.commands.has(command)) throw new Error(`The command ${command} is already registered.`)
      shared.commands.set(command, { extension: id, run: thisArg ? callback.bind(thisArg) : callback })
      bridge.notify('commands', [...shared.commands.keys()])
      return new Disposable(() => {
        shared.commands.delete(command)
        bridge.notify('commands', [...shared.commands.keys()])
      })
    },
    registerTextEditorCommand(command) {
      throw new NotInEloterm(`vscode.commands.registerTextEditorCommand (${command})`)
    },
    async executeCommand(command, ...args) {
      return shared.execute(command, args)
    },
    async getCommands() {
      return [...shared.commands.keys()]
    },
  }

  const messageItems = (items) => {
    let options = {}
    if (items[0] && typeof items[0] === 'object' && !('title' in items[0])) options = items.shift()
    return { options, items }
  }
  const showMessage = (level) => async (message, ...rest) => {
    const { options, items } = messageItems(rest)
    const titles = items.map((i) => (typeof i === 'string' ? i : String(i.title)))
    const chosen = await bridge.call('message', { extension: id, level, message: String(message), detail: options.detail ? String(options.detail) : null, modal: Boolean(options.modal), items: titles })
    return typeof chosen === 'number' ? items[chosen] : undefined
  }

  const statusItems = new Map()
  const createStatusBarItem = (...args) => {
    const itemId = typeof args[0] === 'string' ? args.shift() : `${id}.${crypto.randomUUID()}`
    const [alignment = enums.StatusBarAlignment.Left, priority = 0] = args
    let visible = false
    const state = { text: '', tooltip: '', command: null, name: manifest.displayName || id }
    const push = () => {
      if (!visible) return bridge.notify('status-item', { id: itemId, remove: true })
      const command = typeof state.command === 'string' ? state.command : state.command?.command ?? null
      const args = typeof state.command === 'object' && state.command?.arguments ? state.command.arguments : []
      bridge.notify('status-item', { id: itemId, extension: id, text: String(state.text ?? ''), tooltip: typeof state.tooltip === 'string' ? state.tooltip : state.tooltip?.value ?? '', command, args, alignment, priority, name: state.name })
    }
    const item = {
      id: itemId,
      alignment,
      priority,
      show() {
        visible = true
        push()
      },
      hide() {
        visible = false
        push()
      },
      dispose() {
        visible = false
        push()
        statusItems.delete(itemId)
      },
    }
    for (const key of ['text', 'tooltip', 'command', 'name', 'color', 'backgroundColor', 'accessibilityInformation']) {
      Object.defineProperty(item, key, {
        get: () => state[key],
        set: (value) => {
          state[key] = value
          push()
        },
        enumerable: true,
      })
    }
    statusItems.set(itemId, item)
    return item
  }

  const createOutputChannel = (name, options) => {
    const channel = `${id}:${name}`
    const write = (text) => bridge.notify('output', { channel, name: String(name), extension: id, text })
    const log = (level) => (message, ...args) => write(`${new Date().toISOString()} [${level}] ${String(message)}${args.length ? ` ${args.map((a) => (a instanceof Error ? a.message : JSON.stringify(a))).join(' ')}` : ''}\n`)
    const out = {
      name,
      append: (text) => write(String(text)),
      appendLine: (text) => write(`${text}\n`),
      replace: (text) => bridge.notify('output', { channel, name: String(name), extension: id, text: String(text), replace: true }),
      clear: () => bridge.notify('output', { channel, name: String(name), extension: id, text: '', replace: true }),
      show: () => bridge.notify('output-show', { channel }),
      hide: () => {},
      dispose: () => {},
    }
    if (options && typeof options === 'object' && options.log) {
      Object.assign(out, { logLevel: enums.LogLevel.Info, onDidChangeLogLevel: never, trace: log('trace'), debug: log('debug'), info: log('info'), warn: log('warning'), error: log('error') })
    }
    return out
  }

  // Terminals are sessions in the Eloterm host, opened as tabs in the window (RFC 0002).
  const createTerminal = async (options) => {
    if (options.pty) throw new NotInEloterm('A terminal drawn by the extension (ExtensionTerminalOptions.pty)')
    const session = await bridge.call('terminal-create', {
      extension: id,
      name: options.name ? String(options.name) : manifest.displayName || 'shell',
      cwd: options.cwd ? (typeof options.cwd === 'string' ? options.cwd : options.cwd.fsPath) : undefined,
      shell: options.shellPath ? String(options.shellPath) : undefined,
      args: Array.isArray(options.shellArgs) ? options.shellArgs.map(String) : typeof options.shellArgs === 'string' ? [options.shellArgs] : undefined,
      env: { ...shared.environment(id), ...(options.env || {}) },
    })
    return session
  }

  const terminalObject = (session, options = {}) => {
    const existing = shared.terminals.get(session.id)
    if (existing) return existing
    const terminal = {
      name: session.name,
      processId: Promise.resolve(session.pid),
      creationOptions: options,
      exitStatus: undefined,
      state: { isInteractedWith: false },
      shellIntegration: undefined,
      sendText(text, addNewLine = true) {
        bridge.notify('terminal-send', { id: session.id, text: `${text}${addNewLine ? '\r' : ''}` })
      },
      show() {
        bridge.notify('terminal-show', { id: session.id })
      },
      hide() {},
      dispose() {
        bridge.notify('terminal-dispose', { id: session.id })
      },
    }
    shared.terminals.set(session.id, terminal)
    return terminal
  }
  shared.terminalObject = terminalObject

  const window = unsupported('window', {
    showInformationMessage: showMessage('info'),
    showWarningMessage: showMessage('warning'),
    showErrorMessage: showMessage('error'),
    async showQuickPick(items, options = {}) {
      const list = await items
      const entries = list.map((i) => (typeof i === 'string' ? { label: i } : { label: String(i.label), description: i.description ? String(i.description) : '', detail: i.detail ? String(i.detail) : '', separator: i.kind === enums.QuickPickItemKind.Separator, picked: Boolean(i.picked) }))
      const chosen = await bridge.call('quick-pick', { extension: id, items: entries, title: options.title ? String(options.title) : '', placeholder: options.placeHolder ? String(options.placeHolder) : '', canPickMany: Boolean(options.canPickMany) })
      if (chosen === null || chosen === undefined) return undefined
      return Array.isArray(chosen) ? chosen.map((i) => list[i]) : list[chosen]
    },
    async showInputBox(options = {}) {
      const value = await bridge.call('input-box', { extension: id, title: options.title ? String(options.title) : '', prompt: options.prompt ? String(options.prompt) : '', placeholder: options.placeHolder ? String(options.placeHolder) : '', value: options.value ? String(options.value) : '', password: Boolean(options.password) })
      if (value === null || value === undefined) return undefined
      if (options.validateInput) {
        const problem = await options.validateInput(value)
        if (problem) {
          await showMessage('warning')(typeof problem === 'string' ? problem : problem.message)
          return undefined
        }
      }
      return value
    },
    createStatusBarItem,
    setStatusBarMessage(text, hideAfter) {
      const item = createStatusBarItem(enums.StatusBarAlignment.Left, -1000)
      item.text = String(text)
      item.show()
      if (typeof hideAfter === 'number') setTimeout(() => item.dispose(), hideAfter).unref?.()
      else if (hideAfter?.then) hideAfter.then(() => item.dispose(), () => item.dispose())
      return new Disposable(() => item.dispose())
    },
    createOutputChannel,
    async withProgress(options, task) {
      const source = new CancellationTokenSource()
      const item = createStatusBarItem(enums.StatusBarAlignment.Left, -1000)
      item.text = `$(sync~spin) ${options.title || manifest.displayName || id}`
      item.show()
      try {
        return await task({ report: ({ message }) => { if (message) item.text = `${options.title || ''} ${message}`.trim() } }, source.token)
      } finally {
        item.dispose()
      }
    },
    createTerminal(nameOrOptions, shellPath, shellArgs) {
      const options = typeof nameOrOptions === 'object' && nameOrOptions !== null ? nameOrOptions : { name: nameOrOptions, shellPath, shellArgs }
      if (options.pty) throw new NotInEloterm('A terminal drawn by the extension (ExtensionTerminalOptions.pty)')
      // VS Code returns the terminal at once; the session starts in the host and text sent before it is ready waits
      let resolveSession
      const ready = new Promise((r) => (resolveSession = r))
      const queue = []
      const terminal = {
        name: options.name || manifest.displayName || 'shell',
        processId: ready.then((s) => s?.pid),
        creationOptions: options,
        exitStatus: undefined,
        state: { isInteractedWith: false },
        shellIntegration: undefined,
        sendText(text, addNewLine = true) {
          queue.push(`${text}${addNewLine ? '\r' : ''}`)
          ready.then((s) => { if (s) while (queue.length) bridge.notify('terminal-send', { id: s.id, text: queue.shift() }) })
        },
        show() {
          ready.then((s) => s && bridge.notify('terminal-show', { id: s.id }))
        },
        hide() {},
        dispose() {
          ready.then((s) => s && bridge.notify('terminal-dispose', { id: s.id }))
        },
      }
      createTerminal(options).then((session) => {
        shared.terminals.set(session.id, terminal)
        resolveSession(session)
      }, (error) => {
        resolveSession(null)
        showMessage('error')(`${manifest.displayName || id} could not open a terminal: ${error.message}`)
      })
      return terminal
    },
    get terminals() {
      return [...shared.terminals.values()]
    },
    get activeTerminal() {
      return shared.activeTerminal
    },
    onDidOpenTerminal: shared.events.openTerminal.event,
    onDidCloseTerminal: shared.events.closeTerminal.event,
    onDidChangeActiveTerminal: shared.events.activeTerminal.event,
    onDidChangeTerminalState: never,
    onDidStartTerminalShellExecution: shared.events.commandStart.event,
    onDidEndTerminalShellExecution: shared.events.commandEnd.event,
    onDidChangeTerminalShellIntegration: never,
    registerTerminalProfileProvider(profileId, provider) {
      shared.profileProviders.set(profileId, { extension: id, provider })
      return new Disposable(() => shared.profileProviders.delete(profileId))
    },
    registerTerminalLinkProvider() {
      throw new Error('vscode.window.registerTerminalLinkProvider is not in Eloterm yet (RFC 0011).')
    },
    registerUriHandler() {
      return new Disposable()
    },
    activeTextEditor: undefined,
    visibleTextEditors: [],
    onDidChangeActiveTextEditor: never,
    onDidChangeVisibleTextEditors: never,
    onDidChangeTextEditorSelection: never,
    onDidChangeActiveColorTheme: never,
    onDidChangeWindowState: never,
    state: { focused: true, active: true },
    activeColorTheme: { kind: 2 },
    tabGroups: { all: [], activeTabGroup: { tabs: [] }, onDidChangeTabs: never, onDidChangeTabGroups: never },
  })

  const configuration = (section) => {
    const prefix = section ? `${section}.` : ''
    const full = (key) => `${prefix}${key}`
    const value = (key) => shared.config.get(full(key))
    return {
      get(key, fallback) {
        const found = value(key)
        return found === undefined ? fallback : found
      },
      has(key) {
        return value(key) !== undefined
      },
      inspect(key) {
        return { key: full(key), defaultValue: shared.config.defaults[full(key)], globalValue: shared.config.values[full(key)] }
      },
      async update(key, newValue) {
        await bridge.call('config-update', { key: full(key), value: newValue === undefined ? null : newValue })
        shared.config.set(full(key), newValue)
      },
    }
  }

  const fileSystem = {
    async stat(uri) {
      const s = await fs.promises.stat(uri.fsPath)
      return { type: s.isDirectory() ? 2 : s.isSymbolicLink() ? 64 : 1, ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size }
    },
    async readFile(uri) {
      return new Uint8Array(await fs.promises.readFile(uri.fsPath))
    },
    async writeFile(uri, content) {
      await fs.promises.mkdir(path.dirname(uri.fsPath), { recursive: true })
      await fs.promises.writeFile(uri.fsPath, content)
    },
    async readDirectory(uri) {
      const list = await fs.promises.readdir(uri.fsPath, { withFileTypes: true })
      return list.map((d) => [d.name, d.isDirectory() ? 2 : 1])
    },
    async createDirectory(uri) {
      await fs.promises.mkdir(uri.fsPath, { recursive: true })
    },
    async delete(uri, options = {}) {
      await fs.promises.rm(uri.fsPath, { recursive: Boolean(options.recursive), force: true })
    },
    async rename(from, to) {
      await fs.promises.rename(from.fsPath, to.fsPath)
    },
    async copy(from, to) {
      await fs.promises.cp(from.fsPath, to.fsPath, { recursive: true })
    },
  }

  const workspace = unsupported('workspace', {
    getConfiguration: configuration,
    onDidChangeConfiguration: shared.events.configuration.event,
    get workspaceFolders() {
      return shared.folder ? [{ uri: Uri.file(shared.folder), name: path.basename(shared.folder), index: 0 }] : undefined
    },
    get rootPath() {
      return shared.folder || undefined
    },
    name: undefined,
    workspaceFile: undefined,
    fs: fileSystem,
    isTrusted: true,
    onDidGrantWorkspaceTrust: never,
    onDidChangeWorkspaceFolders: never,
    textDocuments: [],
    onDidOpenTextDocument: never,
    onDidCloseTextDocument: never,
    onDidChangeTextDocument: never,
    onDidSaveTextDocument: never,
    getWorkspaceFolder: (uri) => (shared.folder && uri.fsPath.startsWith(shared.folder) ? { uri: Uri.file(shared.folder), name: path.basename(shared.folder), index: 0 } : undefined),
    asRelativePath: (p) => {
      const file = typeof p === 'string' ? p : p.fsPath
      return shared.folder && file.startsWith(shared.folder) ? path.relative(shared.folder, file) : file
    },
  })

  const env = {
    appName: 'Eloterm',
    appHost: 'desktop',
    appRoot: path.join(__dirname, '..', '..'),
    language: 'en',
    machineId: crypto.createHash('sha256').update(`${os.hostname()}:${os.userInfo().username}`).digest('hex'),
    sessionId: shared.sessionId,
    shell: process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : '/bin/sh'),
    uriScheme: 'eloterm',
    uiKind: enums.UIKind.Desktop,
    remoteName: undefined,
    isTelemetryEnabled: false, // Eloterm collects no statistics (RFC 0010)
    onDidChangeTelemetryEnabled: never,
    onDidChangeShell: never,
    isNewAppInstall: false,
    logLevel: enums.LogLevel.Info,
    clipboard: {
      readText: () => bridge.call('clipboard-read', {}),
      writeText: (text) => bridge.call('clipboard-write', { text: String(text) }),
    },
    openExternal: (uri) => bridge.call('open-external', { url: uri.toString() }).then(() => true, () => false),
    asExternalUri: async (uri) => uri,
    createTelemetryLogger: () => ({ logUsage() {}, logError() {}, dispose() {}, isUsageEnabled: false, isErrorsEnabled: false, onDidChangeEnableStates: never }),
  }

  const lm = {
    registerTool(name, tool) {
      shared.tools.set(name, { extension: id, tool })
      return new Disposable(() => shared.tools.delete(name))
    },
    get tools() {
      return shared.toolInfo()
    },
    async invokeTool(name, options, token) {
      return shared.invokeTool(name, options?.input ?? {}, token)
    },
    registerMcpServerDefinitionProvider(providerId, provider) {
      shared.mcpProviders.set(providerId, { extension: id, provider })
      bridge.notify('mcp-changed', {})
      const listener = provider.onDidChangeMcpServerDefinitions?.(() => bridge.notify('mcp-changed', {}))
      return new Disposable(() => {
        shared.mcpProviders.delete(providerId)
        listener?.dispose?.()
        bridge.notify('mcp-changed', {})
      })
    },
    // Eloterm does not lend its models to extensions; VS Code answers the same when none is available
    selectChatModels: async () => [],
    onDidChangeChatModels: never,
  }

  const extensions = {
    getExtension: (extId) => shared.extensionObject(String(extId).toLowerCase()),
    get all() {
      return shared.allExtensions()
    },
    onDidChange: never,
  }

  const authentication = unsupported('authentication', {
    getSession: async () => undefined,
    onDidChangeSessions: never,
  })

  return {
    version: '1.96.0',
    commands,
    window,
    workspace,
    env,
    lm,
    extensions,
    authentication,
    languages: unsupported('languages'),
    debug: unsupported('debug', { onDidStartDebugSession: never, onDidTerminateDebugSession: never, activeDebugSession: undefined }),
    notebooks: unsupported('notebooks'),
    scm: unsupported('scm'),
    tests: unsupported('tests'),
    tasks: unsupported('tasks', { onDidStartTask: never, onDidEndTask: never, taskExecutions: [] }),
    comments: unsupported('comments'),
    chat: unsupported('chat'),
    l10n: { t: (message, ...args) => String(typeof message === 'object' ? message.message : message).replace(/\{(\d+)\}/g, (_, i) => String(args[i] ?? '')), bundle: undefined, uri: undefined },
    Disposable,
    EventEmitter,
    Uri,
    CancellationTokenSource,
    CancellationError: class CancellationError extends Error { constructor() { super('Canceled') } },
    ThemeColor,
    ThemeIcon,
    MarkdownString,
    TerminalProfile,
    LanguageModelTextPart,
    LanguageModelToolResult,
    McpStdioServerDefinition,
    McpHttpServerDefinition,
    ...enums,
    Position: class Position { constructor(line, character) { this.line = line; this.character = character } },
    Range: class Range { constructor(start, end) { this.start = start; this.end = end } },
    Selection: class Selection { constructor(anchor, active) { this.anchor = anchor; this.active = active } },
    RelativePattern: class RelativePattern { constructor(base, pattern) { this.base = base; this.pattern = pattern } },
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    // the extension's own context, made once
    _context: () => createContext({ extension, bridge, storageDir }),
  }
}

function createContext({ extension, bridge, storageDir }) {
  const global = path.join(storageDir, 'global', extension.id)
  const changed = new EventEmitter()
  const secretKey = (key) => `ext.${extension.id}.${key}`
  const variables = new Map()
  const collection = {
    persistent: true,
    description: undefined,
    replace: (name, value) => variables.set(name, { value, type: 1 }),
    append: (name, value) => variables.set(name, { value, type: 2 }),
    prepend: (name, value) => variables.set(name, { value, type: 3 }),
    get: (name) => variables.get(name),
    forEach: (callback) => variables.forEach((v, k) => callback(k, v, collection)),
    delete: (name) => variables.delete(name),
    clear: () => variables.clear(),
    getScoped: () => collection,
    [Symbol.iterator]: () => variables.entries(),
  }
  return {
    subscriptions: [],
    extensionPath: extension.dir,
    extensionUri: Uri.file(extension.dir),
    extension: { id: extension.id, extensionPath: extension.dir, extensionUri: Uri.file(extension.dir), packageJSON: extension.manifest, extensionKind: 2, isActive: true },
    extensionMode: enums.ExtensionMode.Production,
    globalState: new Memento(path.join(global, 'state.json')),
    workspaceState: new Memento(path.join(global, 'workspace-state.json')),
    secrets: {
      get: (key) => bridge.call('secret-get', { key: secretKey(key) }).then((v) => v ?? undefined),
      store: async (key, value) => {
        await bridge.call('secret-set', { key: secretKey(key), value: String(value) })
        changed.fire({ key })
      },
      delete: async (key) => {
        await bridge.call('secret-set', { key: secretKey(key), value: null })
        changed.fire({ key })
      },
      keys: async () => [],
      onDidChange: changed.event,
    },
    globalStoragePath: global,
    globalStorageUri: Uri.file(global),
    storagePath: global,
    storageUri: Uri.file(global),
    logPath: path.join(global, 'logs'),
    logUri: Uri.file(path.join(global, 'logs')),
    environmentVariableCollection: collection,
    asAbsolutePath: (relative) => path.join(extension.dir, relative),
    // terminals this extension creates get its variables (applied when the terminal starts)
    _variables: variables,
  }
}

module.exports = { createApi, NotInEloterm, EventEmitter, Disposable, Uri, CancellationTokenSource, Memento }
