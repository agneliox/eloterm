// Updates (RFC 0002, RFC 0010): installed builds look for a new version on the project's GitHub Releases through
// electron-updater, only after the person agrees (asked once, like shell integration) or when they choose Help → Check
// for Updates. The AppImage, the macOS app and the Windows installer download the update and install it on restart;
// a .deb (or any other install) is updated by the system's package manager, so it only says a new version exists.
const RELEASES = 'https://github.com/agneliox/eterminal/releases'
const FIRST_CHECK_MS = 30 * 1000
const EVERY_MS = 6 * 60 * 60 * 1000

// How this copy was installed decides what an update can do.
function installKind({ packaged, platform, env }) {
  if (!packaged) return 'development'
  if (platform === 'win32' || platform === 'darwin') return 'self'
  if (platform === 'linux' && env.APPIMAGE) return 'self'
  return 'package-manager'
}

class UpdateManager {
  constructor({ updater, settings, kind, version, notify = () => {}, onState = () => {} }) {
    this.updater = updater
    this.settings = settings
    this.kind = kind
    this.version = version
    this.notify = notify
    this.onState = onState
    this.state = { phase: 'idle', current: version, kind }
    this.timer = null
    this.firstTimer = null
    this.told = null // the version a "ready" notice was shown for
    if (!updater) return
    updater.autoDownload = kind === 'self'
    updater.autoInstallOnAppQuit = kind === 'self'
    updater.logger = null
    updater.on('checking-for-update', () => this.set({ phase: 'checking' }))
    updater.on('update-not-available', () => this.set({ phase: 'latest', checkedAt: Date.now() }))
    updater.on('update-available', (info) => {
      this.set(kind === 'self'
        ? { phase: 'downloading', next: info.version, percent: 0 }
        : { phase: 'available', next: info.version, url: `${RELEASES}/tag/v${info.version}` })
    })
    updater.on('download-progress', (p) => this.set({ phase: 'downloading', next: this.state.next, percent: Math.round(p.percent || 0) }))
    updater.on('update-downloaded', (info) => {
      this.set({ phase: 'ready', next: info.version })
      if (this.told !== info.version) {
        this.told = info.version
        this.notify(`Orbit Terminal ${info.version} is ready`, 'Restart Orbit Terminal to finish updating.')
      }
    })
    updater.on('error', (error) => this.set({ phase: 'error', message: friendly(error) }))
  }

  set(patch) {
    this.state = { current: this.version, kind: this.kind, ...patch }
    this.onState(this.state)
  }

  allowed() {
    return this.settings.get().updates?.auto === true
  }

  // manual: the person asked (the menu or Settings), so it runs even with automatic checks off
  async check(manual = false) {
    if (!manual && !this.allowed()) return this.state
    if (!this.updater || this.kind === 'development') {
      this.set({ phase: 'unsupported', message: 'Updates apply to installed builds. This is a development copy.' })
      return this.state
    }
    if (['checking', 'downloading', 'ready'].includes(this.state.phase)) return this.state
    try {
      await this.updater.checkForUpdates()
    } catch (error) {
      this.set({ phase: 'error', message: friendly(error) })
    }
    return this.state
  }

  install() {
    if (this.state.phase !== 'ready') throw new Error('No update is ready to install.')
    this.updater.quitAndInstall(false, true)
    return true
  }

  // Automatic checks: shortly after start, then every six hours, while the person allows them.
  start() {
    this.stop()
    if (!this.allowed() || this.kind === 'development') return
    this.firstTimer = setTimeout(() => this.check(), FIRST_CHECK_MS)
    this.timer = setInterval(() => this.check(), EVERY_MS)
    this.firstTimer.unref?.()
    this.timer.unref?.()
  }

  stop() {
    clearTimeout(this.firstTimer)
    clearInterval(this.timer)
    this.firstTimer = null
    this.timer = null
  }
}

function friendly(error) {
  const text = String(error?.message || error)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR_/.test(text)) return 'Could not reach GitHub to look for updates.'
  if (/404|latest.*\.yml/.test(text)) return 'No release with update information was found.'
  return text.split('\n')[0].slice(0, 200)
}

function register({ ipcMain, settings, send, features }) {
  const { app, Notification } = require('electron')
  const kind = installKind({ packaged: app.isPackaged, platform: process.platform, env: process.env })
  let updater = null
  if (kind !== 'development') {
    try {
      updater = require('electron-updater').autoUpdater
    } catch {
      updater = null
    }
  }
  const manager = new UpdateManager({
    updater,
    settings,
    kind,
    version: app.getVersion(),
    onState: (state) => send('updates:state', state),
    notify: (title, body) => {
      if (Notification.isSupported()) new Notification({ title, body }).show()
    },
  })
  features.updates = manager
  let allowed = manager.allowed()
  settings.onChange(() => {
    if (manager.allowed() === allowed) return
    allowed = manager.allowed()
    manager.start()
  })
  features.on('ready', () => manager.start())
  ipcMain.handle('updates:state', () => manager.state)
  ipcMain.handle('updates:check', () => manager.check(true))
  ipcMain.handle('updates:install', () => manager.install())
}

module.exports = { register, UpdateManager, installKind, RELEASES }
