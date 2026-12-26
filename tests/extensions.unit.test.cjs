// VS Code extensions in Eloterm (RFC 0011): packages, compatibility before install, colour themes, the installed list,
// Open VSX (against a fake registry), and a real extension host process running a sample extension's code with the
// supported part of the vscode API, clear errors for the rest, and a restart after a crash.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { EventEmitter } = require('node:events')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('extensions')
const zip = require('../electron/extensions/zip.cjs')
const { compatibility } = require('../electron/extensions/manifest.cjs')
const { parseJsonc } = require('../electron/extensions/themes.cjs')
const { ExtensionStore } = require('../electron/extensions/store.cjs')
const { OpenVsx } = require('../electron/extensions/openvsx.cjs')
const { ExtensionManager, flatKeys, nested } = require('../electron/extensions/manager.cjs')
const { Settings } = require('../electron/lib/settings.cjs')

const vsix = (manifest, files = {}) => zip.createZip({
  'extension.vsixmanifest': '<PackageManifest/>',
  'extension/package.json': JSON.stringify(manifest),
  ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`extension/${k}`, v])),
})

const themeExtension = () => vsix(
  { name: 'night', publisher: 'someone', version: '1.2.0', displayName: '%name%', contributes: { themes: [{ label: 'Night Owl', uiTheme: 'vs-dark', path: './themes/night.json' }] } },
  {
    'package.nls.json': JSON.stringify({ name: 'Night Theme' }),
    'themes/base.json': '{ "colors": { "editor.background": "#101010", "terminal.ansiRed": "#aa0000" } }',
    'themes/night.json': `{
      // comments and trailing commas, as theme files are written
      "$schema": "vscode://schemas/color-theme",
      "include": "./base.json",
      "colors": { "terminal.background": "#011627", "terminal.foreground": "#d6deeb", "terminal.ansiBrightRed": "#ef5350", "button.background": "#7e57c2", },
    }`,
  },
)

test('packages: zip entries round-trip; unsafe names are refused', () => {
  const list = zip.entries(zip.createZip({ 'a/b.txt': 'hello', 'c.txt': 'x'.repeat(5000) }))
  assert.deepEqual(list.map((e) => e.name), ['a/b.txt', 'c.txt'])
  assert.equal(list[0].read().toString(), 'hello')
  assert.equal(list[1].read().length, 5000)
  assert.throws(() => zip.entries(zip.createZip({ '../evil': 'x' })), /unsafe file name/)
  assert.throws(() => zip.entries(Buffer.from('not a zip at all, sorry')), /not a zip archive/)
})

test('compatibility from package.json: Works, Works in part, Does not work in Eloterm', () => {
  assert.equal(compatibility({ name: 't', publisher: 'p', contributes: { themes: [{}] } }).verdict, 'works')
  const code = compatibility({ name: 'tools', publisher: 'p', main: './out/x.js', contributes: { commands: [{ command: 'a' }] } })
  assert.equal(code.verdict, 'works')
  assert.equal(code.level, 2)
  const mixed = compatibility({ name: 'm', publisher: 'p', main: 'x.js', contributes: { commands: [{ command: 'a' }], views: { explorer: [] } } })
  assert.equal(mixed.verdict, 'partial')
  assert.deepEqual(mixed.missing, ['side bar views'])
  const language = compatibility({ name: 'lang', publisher: 'p', contributes: { languages: [{ id: 'x' }], grammars: [{}] } })
  assert.equal(language.verdict, 'none')
  assert.equal(compatibility({ name: 'vscode-pylance', publisher: 'ms-python', main: 'x.js' }).verdict, 'none')
  assert.equal(compatibility({ name: 'copilot-chat', publisher: 'GitHub', main: 'x.js' }).verdict, 'none')
  assert.equal(compatibility({ name: 'mcp', publisher: 'p', main: 'x.js', contributes: { mcpServerDefinitionProviders: [{ id: 'x' }] } }).level, 3)
})

test('JSON with comments and trailing commas; strings keep their slashes', () => {
  assert.deepEqual(parseJsonc('{ "a": "http://x//y", /* c */ "b": [1, 2,], // end\n }'), { a: 'http://x//y', b: [1, 2] })
})

test('the store installs, maps colour themes onto the terminal and interface colours, and uninstalls', () => {
  const store = new ExtensionStore(path.join(root, 'store'))
  const entry = store.install(themeExtension(), { kind: 'file', file: 'night.vsix' })
  assert.equal(entry.id, 'someone.night')
  assert.equal(entry.name, 'Night Theme') // %name% from package.nls.json
  const [theme] = store.contributions().themes
  assert.equal(theme.id, 'ext:someone.night/Night Owl')
  assert.equal(theme.dark, true)
  assert.equal(theme.terminal.background, '#011627')
  assert.equal(theme.terminal.red, '#aa0000') // from the included file
  assert.equal(theme.terminal.brightRed, '#ef5350')
  assert.equal(theme.interface.accent, '#7e57c2')
  assert.equal(theme.interface.terminal, '#011627')
  assert.throws(() => store.install(vsix({ name: 'lang', publisher: 'p', contributes: { languages: [{ id: 'x' }] } })), /does not work in Eloterm: language support/)
  store.setEnabled('someone.night', false)
  assert.equal(store.contributions().themes.length, 0)
  assert.equal(store.uninstall('someone.night'), true)
  assert.equal(store.index().length, 0)
})

test('Open VSX: search leaves out Microsoft-only extensions; compatibility before install; downloads are checked', async () => {
  const pkg = themeExtension()
  const sha = crypto.createHash('sha256').update(pkg).digest('hex')
  let wrong = false
  const routes = {
    '/api/-/search': { extensions: [{ namespace: 'someone', name: 'night', version: '1.2.0', displayName: 'Night' }, { namespace: 'ms-python', name: 'vscode-pylance', version: '1' }] },
    '/api/someone/night': { namespace: 'someone', name: 'night', version: '1.2.0', verified: true, publishedBy: { loginName: 'someone' }, files: { download: 'https://registry.test/night.vsix', manifest: 'https://registry.test/night.json', sha256: 'https://registry.test/night.sha256' } },
    '/night.json': { name: 'night', publisher: 'someone', contributes: { themes: [{}] } },
  }
  const fetchImpl = async (url) => {
    const { pathname } = new URL(url)
    if (pathname === '/night.vsix') return new Response(pkg)
    if (pathname === '/night.sha256') return new Response(`${wrong ? '0'.repeat(64) : sha}  night.vsix\n`)
    if (routes[pathname]) return Response.json(routes[pathname])
    return new Response('{}', { status: 404 })
  }
  const registry = new OpenVsx({ registry: 'https://registry.test', fetchImpl })
  const found = await registry.search('night')
  assert.deepEqual(found.map((e) => e.id), ['someone.night'])
  const details = await registry.details('someone.night')
  assert.equal(details.verified, true)
  assert.equal(details.compat.verdict, 'works')
  const { bytes, checked } = await registry.download(details)
  assert.equal(checked, true)
  assert.equal(bytes.length, pkg.length)
  wrong = true
  await assert.rejects(registry.download(details), /does not match the one Open VSX published/)
})

test('extension settings are kept nested by their dots, so they sync field by field', () => {
  assert.deepEqual(nested('demo.greeting.text', 'hi'), { demo: { greeting: { text: 'hi' } } })
  assert.deepEqual(flatKeys({ demo: { greeting: { text: 'hi' }, off: null } }), { 'demo.greeting.text': 'hi' })
})

// A sample extension that uses the supported API, calls an editor-only part, and can crash on purpose.
const SAMPLE = `
const vscode = require('vscode')
exports.activate = async (context) => {
  const output = vscode.window.createOutputChannel('Demo')
  output.appendLine('started')
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 5)
  item.text = '$(rocket) demo'
  item.command = 'demo.hello'
  item.show()
  context.subscriptions.push(vscode.commands.registerCommand('demo.hello', async (who) => {
    const answer = await vscode.window.showInformationMessage('Hello ' + who, 'Yes', 'No')
    return answer
  }))
  context.subscriptions.push(vscode.commands.registerCommand('demo.config', async () => {
    const config = vscode.workspace.getConfiguration('demo')
    const before = config.get('greeting')
    await config.update('greeting', 'changed', vscode.ConfigurationTarget.Global)
    return [before, vscode.workspace.getConfiguration('demo').get('greeting')]
  }))
  context.subscriptions.push(vscode.commands.registerCommand('demo.secret', async () => {
    await context.secrets.store('token', 's3cret')
    return context.secrets.get('token')
  }))
  context.subscriptions.push(vscode.commands.registerCommand('demo.terminal', () => {
    const terminal = vscode.window.createTerminal({ name: 'demo terminal', env: { DEMO: '1' } })
    terminal.sendText('echo hi')
    return terminal.processId
  }))
  context.subscriptions.push(vscode.commands.registerCommand('demo.editor', () => {
    vscode.languages.registerCompletionItemProvider('js', {})
  }))
  context.subscriptions.push(vscode.commands.registerCommand('demo.crash', () => { setTimeout(() => process.exit(3), 10) }))
  vscode.lm.registerTool('demo_upper', { invoke: async (options) => new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(String(options.input.text).toUpperCase())]) })
  vscode.lm.registerMcpServerDefinitionProvider('demo.mcp', { provideMcpServerDefinitions: async () => [new vscode.McpStdioServerDefinition('Demo MCP', 'node', ['server.js'], { DEMO: '1' })] })
  return { ready: true }
}
`

test('the extension host runs extension code with the supported API and clear errors for the rest', { timeout: 30000 }, async () => {
  const settings = new Settings(path.join(root, 'settings.json'))
  const secrets = new Map()
  const asked = []
  const created = []
  const typed = []
  const host = Object.assign(new EventEmitter(), {
    request: async (m) => {
      if (m.t === 'create') {
        const session = { id: `s${created.length + 1}`, name: m.options.name, pid: 4242 }
        created.push(m.options)
        return session
      }
      if (m.t === 'input') typed.push(m.data)
      return true
    },
  })
  const manager = new ExtensionManager({
    dir: path.join(root, 'installed'),
    settings,
    host,
    keychain: { getSecret: async (k) => secrets.get(k) ?? null, setSecret: async (k, v) => secrets.set(k, v), deleteSecret: async (k) => secrets.delete(k) },
    ui: { message: async (p) => (asked.push(p), 0), quickPick: async () => null, inputBox: async () => null, event: () => {} },
  })
  const file = path.join(root, 'demo.vsix')
  fs.writeFileSync(file, vsix({
    name: 'demo', publisher: 'tester', version: '0.0.1', main: './extension.js', activationEvents: ['onStartupFinished'],
    contributes: {
      commands: [{ command: 'demo.hello', title: 'Say hello' }],
      configuration: { properties: { 'demo.greeting': { type: 'string', default: 'hello' } } },
      languageModelTools: [{ name: 'demo_upper', modelDescription: 'Upper-cases text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }],
      mcpServerDefinitionProviders: [{ id: 'demo.mcp', label: 'Demo' }],
    },
  }, { 'extension.js': SAMPLE }))
  try {
    await manager.installFile(file)
    await waitFor(() => manager.status().installed[0]?.state === 'active', 10000)
    const status = manager.status()
    assert.equal(status.commands[0].ready, true)
    assert.equal(status.statusItems[0].text, '$(rocket) demo')
    assert.match(manager.output('tester.demo:Demo'), /started/)

    assert.equal(await manager.run('demo.hello', ['Lin']), 'Yes')
    assert.equal(asked[0].message, 'Hello Lin')
    assert.deepEqual(asked[0].items, ['Yes', 'No'])
    assert.equal(asked[0].name, 'demo')

    assert.deepEqual(await manager.run('demo.config'), ['hello', 'changed'])
    assert.deepEqual(settings.get().extensions.settings, { demo: { greeting: 'changed' } })

    assert.equal(await manager.run('demo.secret'), 's3cret')
    assert.deepEqual([...secrets.keys()], ['ext.tester.demo.token']) // only under its own name (RFC 0010)

    assert.equal(await manager.run('demo.terminal'), 4242)
    assert.equal(created[0].name, 'demo terminal')
    assert.equal(created[0].env.DEMO, '1')
    await waitFor(() => typed.includes('echo hi\r'))

    await assert.rejects(manager.run('demo.editor'), /vscode\.languages\.registerCompletionItemProvider is not available in Eloterm/)
    await assert.rejects(manager.run('nobody.has.this'), /not available in Eloterm/)

    const tools = await manager.tools()
    assert.equal(tools[0].name, 'demo_upper')
    assert.equal((await manager.invokeTool('demo_upper', { text: 'shout' })).text, 'SHOUT')
    const servers = await manager.mcpServers()
    assert.deepEqual(servers.map((s) => [s.label, s.command, s.args, s.env]), [['Demo MCP', 'node', ['server.js'], { DEMO: '1' }]])

    // a crash ends only the extension host, which starts again
    await manager.run('demo.crash')
    await waitFor(() => manager.error && /exit code 3/.test(manager.error), 5000)
    await waitFor(() => manager.status().running && manager.status().installed[0].state === 'active', 10000)

    await manager.setEnabled('tester.demo', false)
    assert.equal(manager.status().running, false)
    assert.equal(manager.status().installed[0].state, 'off')
  } finally {
    await manager.stop()
  }
})
