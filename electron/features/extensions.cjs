// VS Code extensions (RFC 0011), for the window: the Extensions panel's channels, the questions extension code asks
// (messages, quick picks, input boxes, shown in the window and answered there), installing from Open VSX or from a
// .vsix file, and the extension host's start once the window is ready.
const path = require('node:path')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')
const { ExtensionManager } = require('../extensions/manager.cjs')

function register({ ipcMain, settings, host, keychain, send, features, getWindow }) {
  const { dialog, clipboard, shell } = require('electron')
  const prompts = new Map() // prompt id -> resolve

  // A question from extension code waits for the person's answer in the window; a closed window answers "nothing".
  const ask = (kind) => (payload) => new Promise((resolve) => {
    const window = getWindow()
    if (!window || window.isDestroyed()) {
      resolve(null)
      return
    }
    const id = crypto.randomUUID()
    prompts.set(id, resolve)
    send('extensions:event', { type: 'prompt', prompt: { id, kind, ...payload } })
  })

  const manager = new ExtensionManager({
    dir: path.join(paths.ensure(paths.dataDir()), 'extensions'),
    settings,
    host,
    keychain,
    openExternal: (url) => shell.openExternal(url),
    clipboard: { read: () => clipboard.readText(), write: (text) => clipboard.writeText(text) },
    ui: {
      message: ask('message'),
      quickPick: ask('quick-pick'),
      inputBox: ask('input-box'),
      event: (event) => send('extensions:event', event),
    },
  })
  features.extensions = manager

  let timer = null
  manager.on('changed', () => {
    clearTimeout(timer)
    timer = setTimeout(() => send('extensions:event', { type: 'changed', status: manager.status() }), 50)
  })
  manager.on('mcp', () => features.emit('extensions-mcp'))
  manager.on('changed', () => features.emit('extensions-mcp'))

  let lastSettings = JSON.stringify(settings.get().extensions?.settings ?? {})
  settings.onChange((values) => {
    const now = JSON.stringify(values.extensions?.settings ?? {})
    if (now !== lastSettings) {
      lastSettings = now
      manager.configChanged()
    }
  })

  const id = (value) => {
    const text = String(value || '').toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9._-]*$/.test(text)) throw new Error('Not an extension id.')
    return text
  }

  ipcMain.handle('extensions:status', () => manager.status())
  ipcMain.handle('extensions:search', (_event, query) => manager.search(String(query || '').slice(0, 200)))
  ipcMain.handle('extensions:details', (_event, extension) => manager.details(id(extension)))
  ipcMain.handle('extensions:install', (_event, extension) => manager.installFromRegistry(id(extension)))
  ipcMain.handle('extensions:install-file', async () => {
    const window = getWindow()
    const picked = await dialog.showOpenDialog(window, { title: 'Install an extension from a file', filters: [{ name: 'VS Code extension', extensions: ['vsix'] }], properties: ['openFile'] })
    if (picked.canceled || !picked.filePaths[0]) return null
    return manager.installFile(picked.filePaths[0])
  })
  ipcMain.handle('extensions:uninstall', (_event, extension) => manager.uninstall(id(extension)))
  ipcMain.handle('extensions:set-enabled', (_event, extension, enabled) => manager.setEnabled(id(extension), Boolean(enabled)))
  ipcMain.handle('extensions:restart', () => manager.restart())
  ipcMain.handle('extensions:output', (_event, channel) => manager.output(String(channel)))
  // only commands that an extension contributes or registered can be run from the window
  ipcMain.handle('extensions:run', (_event, command, args) => {
    const name = String(command)
    const status = manager.status()
    if (!status.commands.some((c) => c.command === name) && !manager.commandsRegistered.includes(name) && !status.statusItems.some((s) => s.command === name)) {
      throw new Error('That is not a command of an installed extension.')
    }
    return manager.run(name, Array.isArray(args) ? args.slice(0, 8) : [])
  })
  ipcMain.handle('extensions:answer', (_event, promptId, value) => {
    const resolve = prompts.get(String(promptId))
    if (!resolve) return false
    prompts.delete(String(promptId))
    resolve(value ?? null)
    return true
  })
  // A terminal profile an extension contributes: it says how to start the shell, the host starts it (RFC 0002)
  ipcMain.handle('extensions:open-profile', async (_event, profileId) => {
    const options = await manager.provideProfile(String(profileId))
    const profile = { id: `ext-${Date.now().toString(36)}`, name: String(options.name || 'shell').slice(0, 80), kind: 'shell', shell: options.shell || null, args: options.args || [], cwd: options.cwd || null }
    return host.request({ t: 'create', options: { name: profile.name, cwd: options.cwd, env: options.env, ...(options.shell || options.args?.length ? { profile } : {}) } })
  })

  features.on('ready', () => {
    manager.start().catch((error) => {
      manager.error = error.message
      send('extensions:event', { type: 'changed', status: manager.status() })
    })
  })
}

module.exports = { register }
