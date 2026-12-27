// Updates (RFC 0002, RFC 0010): installed builds look for a new version on the project's GitHub Releases through
// electron-updater, only after the person agrees (asked once, like shell integration) or when they choose Help → Check
// for Updates. A new version is offered, never fetched on its own: the person chooses Download. The AppImage, the
// macOS app and the Windows installer then install it on restart; a .deb install downloads the release's .deb, checks
// it, and installs it through apt after the system asks for the password (deb-update.cjs). Other installs link to the
// release.
const RELEASES = 'https://github.com/agneliox/eloterm/releases'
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
  // deb: { findAsset(version), download(asset, onProgress), install(file) } when this copy came from the .deb
  constructor({ updater, settings, kind, version, deb = null, relaunch = () => {}, notify = () => {}, onState = () => {} }) {
    this.updater = updater
    this.settings = settings
    this.kind = kind
    this.version = version
    this.notify = notify
    this.onState = onState
    this.deb = kind === 'package-manager' ? deb : null
    this.relaunch = relaunch
    this.state = { phase: 'idle', current: version, kind }
    this.timer = null
    this.firstTimer = null
    this.told = null // the version a "ready" notice was shown for
    if (!updater) return
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = kind === 'self'
    updater.logger = null
    updater.on('checking-for-update', () => this.set({ phase: 'checking' }))
    updater.on('update-not-available', () => this.set({ phase: 'latest', checkedAt: Date.now() }))
    updater.on('update-available', (info) => {
      this.set({ phase: 'available', next: info.version, url: `${RELEASES}/tag/v${info.version}`, canDownload: kind === 'self' || Boolean(this.deb) })
    })
    updater.on('download-progress', (p) => this.set({ phase: 'downloading', next: this.state.next, percent: Math.round(p.percent || 0) }))
    updater.on('update-downloaded', (info) => {
      this.set({ phase: 'ready', next: info.version })
      this.tell(info.version, 'Restart Eloterm to finish updating.')
    })
    updater.on('error', (error) => this.set({ phase: 'error', message: friendly(error) }))
  }

  set(patch) {
    this.state = { current: this.version, kind: this.kind, ...patch }
    this.onState(this.state)
  }

  tell(version, body) {
    if (this.told === version) return
    this.told = version
    this.notify(`Eloterm ${version} is ready`, body)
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
    if (['checking', 'downloading', 'ready', 'installing', 'installed'].includes(this.state.phase)) return this.state
    try {
      await this.updater.checkForUpdates()
    } catch (error) {
      this.set({ phase: 'error', message: friendly(error) })
    }
    return this.state
  }

  // The person chose Download on an available update.
  async download() {
    const { phase, next, url } = this.state
    if (phase !== 'available' || !this.state.canDownload) throw new Error('No update can be downloaded.')
    this.set({ phase: 'downloading', next, url, percent: 0 })
    if (this.kind === 'self') {
      try {
        await this.updater.downloadUpdate()
      } catch (error) {
        this.set({ phase: 'error', message: friendly(error) })
      }
      return this.state
    }
    try {
      const asset = await this.deb.findAsset(next)
      const file = await this.deb.download(asset, (percent) => this.set({ phase: 'downloading', next, url, percent }))
      this.set({ phase: 'ready', next, url, file })
      this.tell(next, 'Install it from the Eloterm window; the system asks for your password.')
    } catch (error) {
      this.set({ phase: 'available', next, url, canDownload: true, message: friendly(error) })
    }
    return this.state
  }

  // Self installs restart into the new version; a .deb is installed through apt, then the person restarts.
  async install() {
    if (this.state.phase !== 'ready') throw new Error('No update is ready to install.')
    if (this.kind === 'self') {
      this.updater.quitAndInstall(false, true)
      return true
    }
    const { next, url, file } = this.state
    this.set({ phase: 'installing', next, url, file })
    try {
      await this.deb.install(file)
      this.set({ phase: 'installed', next })
      return true
    } catch (error) {
      this.set({ phase: 'ready', next, url, file, message: friendly(error) })
      return false
    }
  }

  restart() {
    if (this.state.phase !== 'installed') throw new Error('No update was installed.')
    this.relaunch()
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
  const { app, Notification, shell } = require('electron')
  const debUpdate = require('./deb-update.cjs')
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
    deb: kind === 'package-manager' && debUpdate.isDebInstall() ? {
      findAsset: (version) => debUpdate.findAsset({ version, arch: process.arch, fetch }),
      download: (asset, onProgress) => debUpdate.download({ asset, folder: app.getPath('downloads'), fetch, onProgress }),
      install: (file) => debUpdate.install({ file, spawn: require('node:child_process').spawn }),
    } : null,
    // the new files are on disk; the sessions keep running in the host and the new window finds them (RFC 0002)
    relaunch: () => { app.relaunch(); app.exit(0) },
    onState: (state) => {
      send('updates:state', state)
      features.emit('updates:state', state)
    },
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
  ipcMain.handle('updates:download', () => manager.download())
  ipcMain.handle('updates:restart', () => manager.restart())
  ipcMain.handle('updates:show-file', () => { if (manager.state.file) shell.showItemInFolder(manager.state.file) })
}

module.exports = { register, UpdateManager, installKind, RELEASES }
