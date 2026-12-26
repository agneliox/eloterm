// Eloterm for VS Code (RFC 0012) against a stand-in for VS Code's API: history from shell-integration events into the
// desktop app's history database (asked once, secrets masked, leading space skipped), Search history putting a command
// on the line, @eloterm prompts with masked data, the history tool, MCP servers without secrets, sign-in through the
// Accounts menu against a real Eloterm server, and a session opened as an extension terminal.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('vscode')

// ---- a small stand-in for the parts of the vscode module the extension uses ----
class EventEmitter {
  constructor() {
    this.listeners = new Set()
    this.event = (l) => {
      this.listeners.add(l)
      return { dispose: () => this.listeners.delete(l) }
    }
  }

  fire(v) {
    for (const l of [...this.listeners]) l(v)
  }

  dispose() {
    this.listeners.clear()
  }
}

function fakeVscode() {
  const registered = { commands: new Map(), auth: null, participant: null, tools: new Map(), mcp: null, messages: [], answers: [], picks: [], inputs: [], clipboard: [], sent: [], config: {}, editorSessions: {} }
  const start = new EventEmitter()
  const end = new EventEmitter()
  const terminal = { name: 'bash', show() {}, sendText: (text, newline) => registered.sent.push([text, newline]) }
  return {
    registered,
    start,
    end,
    EventEmitter,
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Notification: 15 },
    Uri: { parse: (u) => ({ toString: () => u }), joinPath: (base, ...p) => ({ fsPath: path.join(base.fsPath, ...p) }) },
    LanguageModelChatMessage: { User: (text) => ({ role: 'user', text }) },
    LanguageModelToolResult: class { constructor(content) { this.content = content } },
    LanguageModelTextPart: class { constructor(value) { this.value = value } },
    McpStdioServerDefinition: class { constructor(label, command, args, env) { Object.assign(this, { label, command, args, env }) } },
    commands: { registerCommand: (id, fn) => (registered.commands.set(id, fn), { dispose() {} }) },
    workspace: {
      getConfiguration: () => ({
        get: (key) => registered.config[key],
        update: async (key, value) => { registered.config[key] = value },
      }),
    },
    window: {
      onDidStartTerminalShellExecution: start.event,
      onDidEndTerminalShellExecution: end.event,
      activeTerminal: terminal,
      showInformationMessage: async (message, ...items) => {
        registered.messages.push({ message, items })
        return registered.answers.shift()
      },
      showWarningMessage: async (message) => registered.messages.push({ message }),
      showErrorMessage: async (message) => registered.messages.push({ message }),
      createQuickPick: () => {
        const accept = new EventEmitter()
        const hide = new EventEmitter()
        const change = new EventEmitter()
        const pick = {
          items: [],
          selectedItems: [],
          onDidAccept: accept.event,
          onDidHide: hide.event,
          onDidChangeValue: change.event,
          show() { registered.pick = { pick, accept, change } },
          hide() { hide.fire() },
          dispose() {},
        }
        return pick
      },
      createTerminal: (options) => ({ ...options, show() {} }),
      showQuickPick: async (items) => {
        const wanted = registered.picks.shift()
        return items.find((i) => i.provider === wanted)
      },
      showInputBox: async () => registered.inputs.shift(),
    },
    env: { openExternal: async () => true, clipboard: { writeText: async (text) => void registered.clipboard.push(text) } },
    authentication: {
      registerAuthenticationProvider: (id, label, provider) => ((registered.auth = { id, label, provider }), { dispose() {} }),
      getSession: async (id) => registered.editorSessions[id],
    },
    chat: { createChatParticipant: (id, handler) => (registered.participant = { id, handler }) },
    lm: {
      registerTool: (name, tool) => (registered.tools.set(name, tool), { dispose() {} }),
      registerMcpServerDefinitionProvider: (id, provider) => ((registered.mcp = { id, provider }), { dispose() {} }),
      selectChatModels: async () => [],
    },
  }
}

const vscode = fakeVscode()
const originalLoad = Module._load
Module._load = function load(request, parent, isMain) {
  if (request === 'vscode') return vscode
  return originalLoad.call(this, request, parent, isMain)
}

const secrets = new Map()
const context = {
  subscriptions: [],
  globalStorageUri: { fsPath: path.join(root, 'storage') },
  extensionUri: { fsPath: path.join(__dirname, '..', 'apps', 'vscode') },
  secrets: { get: async (k) => secrets.get(k), store: async (k, v) => void secrets.set(k, v), delete: async (k) => void secrets.delete(k) },
}

const extension = require('../apps/vscode/src/extension.cjs')
let api

test.after(() => {
  for (const d of context.subscriptions) d?.dispose?.()
})

test('activates and registers its commands, the Accounts entry, @eloterm, the history tool and MCP servers', () => {
  api = extension.activate(context)
  assert.deepEqual([...vscode.registered.commands.keys()].sort(), ['eloterm.attach', 'eloterm.searchHistory', 'eloterm.signIn', 'eloterm.signOut', 'eloterm.sync.enterKey', 'eloterm.sync.now', 'eloterm.sync.turnOff', 'eloterm.sync.turnOn'])
  assert.equal(vscode.registered.auth.id, 'eloterm')
  assert.equal(vscode.registered.participant.id, 'eloterm.chat')
  assert.ok(vscode.registered.tools.has('eloterm_history'))
  assert.equal(vscode.registered.mcp.id, 'eloterm.mcp')
  // what the manifest promises is what activate registers
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'vscode', 'package.json'), 'utf8'))
  assert.deepEqual(manifest.contributes.commands.map((c) => c.command).sort(), [...vscode.registered.commands.keys()].sort())
  assert.deepEqual(manifest.contributes.languageModelTools.map((t) => t.name), ['eloterm_history', 'eloterm_skills'])
  assert.ok(vscode.registered.tools.has('eloterm_skills'))
  assert.deepEqual(manifest.contributes.chatParticipants.map((p) => p.id), ['eloterm.chat'])
})

function execution(command, { output = '', confidence = 2 } = {}) {
  return {
    commandLine: { value: command, confidence },
    cwd: { fsPath: '/work/project' },
    startedAt: Date.now() - 1500,
    read: async function* read() { if (output) yield output },
  }
}

test('history: asked once, recorded in the desktop app\'s database with secrets masked; a leading space keeps it out', async () => {
  vscode.registered.answers.push('Record')
  const first = execution('curl -H "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789" https://api.example.test')
  vscode.start.fire({ execution: first, terminal: { name: 'bash' } })
  vscode.end.fire({ execution: first, exitCode: 0, terminal: { name: 'bash' } })
  await waitFor(() => api.recorder.recent().length === 1)
  assert.match(vscode.registered.messages[0].message, /Record the commands you run/)
  assert.equal(vscode.registered.config['history.enabled'], true)
  const [entry] = api.recorder.recent()
  assert.doesNotMatch(entry.command, /ghp_abcdefghijklmnopqrstuvwxyz/)
  assert.equal(entry.cwd, '/work/project')
  assert.equal(entry.exitCode, 0)
  assert.equal(entry.tabTitle, 'bash')
  assert.ok(entry.durationMs >= 1000)
  // the database is the desktop app's (RFC 0006)
  assert.ok(fs.existsSync(path.join(process.env.ELOTERM_DATA_DIR, 'history.sqlite')))

  vscode.end.fire({ execution: execution(' echo hidden'), exitCode: 0 })
  vscode.end.fire({ execution: execution('echo low-confidence', { confidence: 0 }), exitCode: 0 })
  const failed = execution('make test', { output: 'error: missing target\n' })
  vscode.start.fire({ execution: failed })
  await new Promise((r) => setTimeout(r, 20))
  vscode.end.fire({ execution: failed, exitCode: 2 })
  await waitFor(() => api.recorder.recent().length === 2)
  assert.equal(api.recorder.recent()[0].command, 'make test')
  assert.equal(api.recorder.lastFailure.exitCode, 2)
  assert.match(api.recorder.lastFailure.output, /missing target/)
  assert.equal(vscode.registered.messages.length, 1) // asked once
})

test('history: with secretAction "drop", a command holding a secret is not recorded at all', async () => {
  vscode.registered.config['history.secretAction'] = 'drop'
  const result = await api.recorder.ended({ execution: execution('export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789'), exitCode: 0 })
  assert.equal(result, null)
  assert.equal(api.recorder.recent().length, 2)
  delete vscode.registered.config['history.secretAction']
})

test('Search history puts the chosen command on the line, without running it', async () => {
  const done = vscode.registered.commands.get('eloterm.searchHistory')()
  const { pick, accept, change } = vscode.registered.pick
  change.fire('make')
  assert.deepEqual(pick.items.map((i) => i.label), ['make test'])
  pick.selectedItems = [pick.items[0]]
  accept.fire()
  assert.equal(await done, 'make test')
  assert.deepEqual(vscode.registered.sent.at(-1), ['make test', false])
})

test('@eloterm: /explain sends the last failure as data with the fix prompt; replies stream from the chosen model', async () => {
  const sent = []
  const model = { sendRequest: async (messages) => { sent.push(...messages); return { text: (async function* () { yield 'The target '; yield 'is missing.' })() } } }
  const parts = []
  await vscode.registered.participant.handler({ command: 'explain', prompt: '', model }, {}, { markdown: (t) => parts.push(t) }, {})
  assert.equal(parts.join(''), 'The target is missing.')
  assert.match(sent[0].text, /<terminal_data[^>]*last failed command[\s\S]*make test[\s\S]*missing target/)
  const none = []
  await vscode.registered.participant.handler({ command: 'command', prompt: '', model }, {}, { markdown: (t) => none.push(t) }, {})
  assert.match(none.join(''), /Tell me what the command should do/)
  const noModel = []
  await vscode.registered.participant.handler({ prompt: 'hi' }, {}, { markdown: (t) => noModel.push(t) }, {})
  assert.match(noModel.join(''), /No language model/)
})

test('the history tool answers VS Code\'s agents with masked history', async () => {
  const result = await vscode.registered.tools.get('eloterm_history').invoke({ input: { text: 'curl' } })
  const text = result.content[0].value
  assert.match(text, /curl/)
  assert.doesNotMatch(text, /ghp_abcdefghijklmnopqrstuvwxyz/)
  const empty = await vscode.registered.tools.get('eloterm_history').invoke({ input: { text: 'nothing-like-this' } })
  assert.match(empty.content[0].value, /No matching commands/)
})

test('@eloterm with the person\'s Eloterm AI settings: the provider and model chosen in the app answer', async () => {
  const http = require('node:http')
  const bodies = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      bodies.push(JSON.parse(body))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'From your ' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'local model.' }, finish_reason: 'stop' }] })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const paths = require('../electron/lib/paths.cjs')
  try {
    vscode.registered.config['chat.models'] = 'eloterm'
    // no provider chosen in the app yet: it says where to choose one
    fs.writeFileSync(paths.settingsFile(), JSON.stringify({ ai: { provider: null } }))
    const first = []
    await vscode.registered.participant.handler({ prompt: 'what did I run?' }, {}, { markdown: (t) => first.push(t) }, {})
    assert.match(first.join(''), /Choose an AI provider in the Eloterm app/)
    // the app's choice: a local model through Ollama, no key needed
    fs.writeFileSync(paths.settingsFile(), JSON.stringify({ ai: { provider: 'ollama', models: { ollama: 'qwen3.5:2b' }, baseUrls: { ollama: `http://127.0.0.1:${server.address().port}/v1` } } }))
    const parts = []
    await vscode.registered.participant.handler({ prompt: 'what did I run?' }, {}, { markdown: (t) => parts.push(t) }, { onCancellationRequested() {} })
    assert.equal(parts.join(''), 'From your local model.')
    assert.equal(bodies[0].model, 'qwen3.5:2b')
    const sent = JSON.stringify(bodies[0].messages)
    assert.match(sent, /make test/)
    assert.doesNotMatch(sent, /ghp_abcdefghijklmnopqrstuvwxyz/)
  } finally {
    delete vscode.registered.config['chat.models']
    fs.rmSync(paths.settingsFile(), { force: true })
    server.close()
  }
})

test('the skills tool lists the person\'s Eloterm skills and reads one for VS Code\'s agents', async () => {
  const paths = require('../electron/lib/paths.cjs')
  const dir = path.join(paths.skillsDir(), 'release')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: release\ndescription: Cut a release of this project\n---\nRun the checks, then tag vX.Y.Z and push the tag.\n')
  const tool = vscode.registered.tools.get('eloterm_skills')
  const list = (await tool.invoke({ input: {} })).content[0].value
  assert.match(list, /- release \(personal\): Cut a release of this project/)
  const one = (await tool.invoke({ input: { name: 'release' } })).content[0].value
  assert.match(one, /^# release/)
  assert.match(one, /tag vX\.Y\.Z/)
  assert.match((await tool.invoke({ input: { name: 'nope' } })).content[0].value, /No Eloterm skill is called "nope"/)
})

test('MCP servers: the person\'s servers that need no secret, never one whose values are in the keychain', () => {
  const { definitions } = require('../apps/vscode/src/mcp.cjs')
  const settingsFile = path.join(root, 'desktop-settings.json')
  fs.writeFileSync(settingsFile, JSON.stringify({ ai: { mcpServers: [
    { name: 'files', command: 'npx', args: ['-y', 'files-mcp'], enabled: true },
    { name: 'github', command: 'gh-mcp', envKeys: ['GITHUB_TOKEN'], enabled: true },
    { name: 'off', command: 'x', enabled: false },
  ] } }))
  const list = definitions({ vscode, program: null, settingsFile })
  assert.deepEqual(list.map((d) => [d.label, d.command, d.args]), [['Eloterm: files', 'npx', ['-y', 'files-mcp']]])
})

test('sign-in: the Accounts entry reads the device kept in VS Code\'s secret storage, against a real server', async () => {
  const { ElotermServer } = require('../server/index.cjs')
  const server = new ElotermServer({ dbFile: path.join(root, 'server.sqlite') })
  const url = `http://127.0.0.1:${await server.listen(0)}`
  try {
    vscode.registered.config.server = url
    const provider = vscode.registered.auth.provider
    assert.deepEqual(await provider.getSessions(), [])
    const accountId = server.store.signInIdentity({ provider: 'dev', subject: 'lin', name: 'Lin' })
    const device = server.store.createDevice(accountId, 'VS Code')
    secrets.set('account.token', device.token)
    fs.writeFileSync(path.join(context.globalStorageUri.fsPath, 'account.json'), JSON.stringify({ server: url, deviceId: device.id, account: { name: 'Lin' } }))
    const [session] = await provider.getSessions()
    assert.equal(session.account.label, 'Lin')
    assert.equal(session.accessToken, '') // the token stays inside the extension
    assert.equal(api.auth.client.server(), url)
    await provider.removeSession()
    assert.equal(secrets.has('account.token'), false)
    assert.deepEqual(await provider.getSessions(), [])
  } finally {
    server.close()
  }
})

test('a session opens as an extension terminal: snapshot, typing after taking control, the end of the session', async () => {
  const { sessionPty } = require('../apps/vscode/src/sessions.cjs')
  const requests = []
  const listeners = new Set()
  const source = {
    request: async (m) => {
      requests.push(m.t)
      return m.t === 'attach' ? { snapshot: 'old screen\r\n$ ' } : true
    },
    onEvent: (l) => (listeners.add(l), () => listeners.delete(l)),
  }
  const pty = sessionPty({ vscode, source, sessionId: 's1' })
  const written = []
  let closed = null
  pty.onDidWrite((t) => written.push(t))
  pty.onDidClose((code) => (closed = code))
  await pty.open({ columns: 100, rows: 30 })
  assert.equal(written[0], 'old screen\r\n$ ')
  assert.deepEqual(requests, ['attach', 'take', 'resize'])
  await pty.handleInput('ls\r')
  assert.equal(requests.at(-1), 'input')
  listeners.forEach((l) => l({ t: 'control', id: 's1' })) // someone else typed
  await pty.handleInput('x')
  assert.deepEqual(requests.slice(-3), ['take', 'resize', 'input'])
  listeners.forEach((l) => l({ t: 'data', id: 's1', data: 'output' }))
  listeners.forEach((l) => l({ t: 'data', id: 'other', data: 'not mine' }))
  assert.equal(written.at(-1), 'output')
  listeners.forEach((l) => l({ t: 'exit', id: 's1', code: 0 }))
  assert.equal(closed, 0)
  pty.close()
  assert.equal(requests.at(-1), 'detach')
  assert.equal(listeners.size, 0)
})

// ---- sign-in with the accounts VS Code already has, and sync (RFC 0012) ----
const http = require('node:http')
const crypto = require('node:crypto')

function listen(handler) {
  const server = http.createServer(handler)
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })))
}

const VSCODE_GITHUB = '01ab8ac9400c4e429b23'
const VSCODE_MICROSOFT = 'aebc6443-996d-45c2-90f0-388ff96faa56'
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
let github
let microsoft
let eloterm

function idToken(claims, key = privateKey) {
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const input = `${encode({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${encode(claims)}`
  return `${input}.${crypto.sign('sha256', Buffer.from(input), key).toString('base64url')}`
}

const tid = '72f988bf-86f1-41af-91ab-2d7cd011db47'
const msClaims = (extra = {}) => ({ iss: `${microsoft.url}/${tid}/v2.0`, aud: VSCODE_MICROSOFT, tid, oid: 'c0ffee00-0000-4000-8000-000000000001', sub: 'pairwise-for-vscode', name: 'Lin', exp: Math.floor(Date.now() / 1000) + 600, ...extra })

test('sign-in with VS Code\'s GitHub and Microsoft accounts: only what VS Code\'s own applications were given counts', async () => {
  github = await listen((req, res) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '')
    const client = { 'vscode-token': VSCODE_GITHUB, 'other-app-token': 'some-other-app' }[token]
    if (!client) return res.writeHead(401).end('{}')
    res.writeHead(200, { 'content-type': 'application/json', 'x-oauth-client-id': client })
    res.end(JSON.stringify(req.url === '/user' ? { id: 42, login: 'lin', name: 'Lin', email: 'lin@example.test' } : []))
  })
  microsoft = await listen((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] }))
  })
  process.env.ELOTERM_GITHUB_API = github.url
  process.env.ELOTERM_MICROSOFT_LOGIN = microsoft.url
  const { ElotermServer } = require('../server/index.cjs')
  eloterm = new ElotermServer({ dbFile: path.join(root, 'editor-server.sqlite') })
  const url = `http://127.0.0.1:${await eloterm.listen(0)}`
  vscode.registered.config.server = url
  const provider = vscode.registered.auth.provider

  // a token another application holds signs no one in
  vscode.registered.editorSessions.github = { accessToken: 'other-app-token' }
  vscode.registered.picks.push('github')
  await assert.rejects(provider.createSession(), /not made by VS Code/)

  vscode.registered.editorSessions.github = { accessToken: 'vscode-token' }
  vscode.registered.picks.push('github')
  const session = await provider.createSession()
  assert.equal(session.account.label, 'Lin')
  assert.equal(session.accessToken, '')
  const githubAccount = (await api.auth.client.status()).account.id
  await provider.removeSession()

  // Microsoft: the ID token must be signed by Microsoft's published key, for VS Code's application, and current
  const { fromEditor } = require('../server/providers.cjs')
  await assert.rejects(fromEditor('microsoft', idToken(msClaims({ aud: 'another-app' }))), /not made by VS Code/)
  await assert.rejects(fromEditor('microsoft', idToken(msClaims(), crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey)), /bad signature/)
  await assert.rejects(fromEditor('microsoft', idToken(msClaims({ exp: Math.floor(Date.now() / 1000) - 10 }))), /expired/)
  await assert.rejects(fromEditor('microsoft', idToken(msClaims({ iss: 'https://elsewhere.test/v2.0' }))), /another issuer/)

  vscode.registered.editorSessions.microsoft = { accessToken: 'graph-token', idToken: idToken(msClaims()) }
  vscode.registered.picks.push('microsoft')
  await provider.createSession()
  const microsoftAccount = (await api.auth.client.status()).account.id
  assert.notEqual(microsoftAccount, githubAccount)
  assert.deepEqual((await api.auth.client.status()).account.providers, ['microsoft'])

  // the usual Microsoft sign-in (Eloterm's own application, another sub) reaches the same account through the object ID
  const again = eloterm.store.signInIdentity({ provider: 'microsoft', subject: 'pairwise-for-eloterm', name: 'Lin', also: [`oid:${tid}:c0ffee00-0000-4000-8000-000000000001`] })
  assert.equal(again, microsoftAccount)
  // and the other way round: an account made by the usual sign-in is found from VS Code
  const first = eloterm.store.signInIdentity({ provider: 'microsoft', subject: 'pairwise-sam', name: 'Sam', also: [`oid:${tid}:5a5a5a5a-0000-4000-8000-000000000002`] })
  const fromVsCode = await fromEditor('microsoft', idToken(msClaims({ oid: '5a5a5a5a-0000-4000-8000-000000000002', name: 'Sam' })))
  assert.equal(eloterm.store.signInIdentity(fromVsCode), first)
  assert.deepEqual(eloterm.store.account(first).providers, ['microsoft'])
})

test('sync from VS Code: history reaches another device end to end encrypted, with the recovery key', async () => {
  // the editor is signed in (Microsoft, above); turning sync on makes a key and shows it once
  vscode.registered.answers.push('Copy the recovery key')
  await vscode.registered.commands.get('eloterm.sync.turnOn')()
  const recovery = vscode.registered.clipboard.at(-1)
  assert.match(recovery, /^ELOTERM-/)
  assert.equal(vscode.registered.config['sync.enabled'], true)
  await api.sync.engine.now()
  assert.equal((await api.sync.engine.status()).pending, 0)

  // the server holds ciphertext only
  const remote = await api.auth.client.request('GET', '/sync?since=0')
  assert.ok(remote.items.some((i) => i.kind === 'history'))
  assert.ok(remote.items.every((i) => !String(i.blob || '').includes('make test')))

  // a second device on the same account reads the history after entering the recovery key
  const { AccountClient } = require('../electron/features/account.cjs')
  const { SyncEngine } = require('../electron/features/sync.cjs')
  const { HistoryStore } = require('../electron/lib/history.cjs')
  const { KINDS } = require('../apps/vscode/src/sync.cjs')
  const laptopDir = path.join(root, 'laptop')
  fs.mkdirSync(laptopDir, { recursive: true })
  const secretsOf = () => {
    const m = new Map()
    return { getSecret: async (k) => m.get(k) ?? null, setSecret: async (k, v) => void m.set(k, v), deleteSecret: async (k) => void m.delete(k) }
  }
  const account = new AccountClient({ settings: { get: () => ({ account: { server: vscode.registered.config.server } }) }, keychain: secretsOf(), openExternal: () => {}, cacheFile: path.join(laptopDir, 'account.json') })
  const status = await api.auth.client.status()
  const device = eloterm.store.createDevice(status.account.id, 'laptop')
  await account.save({ token: device.token, deviceId: device.id, account: status.account })
  const history = new HistoryStore(path.join(laptopDir, 'history.sqlite'))
  let enabled = false
  const laptop = new SyncEngine({ settings: { get: () => ({ sync: { enabled, kinds: KINDS } }), update: (p) => { if (p.sync) enabled = p.sync.enabled } }, keychain: secretsOf(), account, getHistory: () => history, dataDir: laptopDir, skillsDir: path.join(laptopDir, 'skills') })
  await laptop.useRecoveryKey(recovery)
  const found = history.search({ text: 'make test' })
  assert.equal(found.length, 1)
  assert.equal(found[0].exitCode, 2)
  assert.doesNotMatch(history.search({ text: 'curl' })[0].command, /ghp_abcdefghijklmnopqrstuvwxyz/)
  history.close()

  // signing out turns sync off on this editor
  await vscode.registered.commands.get('eloterm.signOut')()
  await waitFor(() => vscode.registered.config['sync.enabled'] === false)
})

test.after(() => {
  api?.sync?.dispose()
  eloterm?.close()
  github?.server.close()
  microsoft?.server.close()
})
