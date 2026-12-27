// Updates (RFC 0002, RFC 0010): how an install kind is told apart, and the update manager against a fake
// electron-updater: no automatic check before the person agrees, a manual check always runs, self installs download
// while a package-manager install only hears of the new version, the ready notice is shown once, and errors read well.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { UpdateManager, installKind, RELEASES } = require('../electron/features/updates.cjs')
const { DEFAULTS } = require('../electron/lib/settings.cjs')

function fakeUpdater(script = () => {}) {
  const updater = new EventEmitter()
  updater.checks = 0
  updater.installs = []
  updater.checkForUpdates = async () => {
    updater.checks++
    await script(updater)
  }
  updater.quitAndInstall = (...args) => updater.installs.push(args)
  updater.downloads = 0
  updater.downloadUpdate = async () => {
    updater.downloads++
    updater.emit('download-progress', { percent: 41.6 })
    updater.emit('update-downloaded', { version: '0.2.0' })
    updater.emit('update-downloaded', { version: '0.2.0' })
  }
  return updater
}

function settingsWith(auto) {
  return { get: () => ({ updates: { auto } }) }
}

function manager(opts = {}) {
  const states = []
  const notices = []
  const m = new UpdateManager({
    updater: opts.updater ?? fakeUpdater(),
    settings: opts.settings ?? settingsWith(null),
    kind: opts.kind ?? 'self',
    version: '0.1.0',
    deb: opts.deb,
    relaunch: opts.relaunch,
    notify: (title, body) => notices.push({ title, body }),
    onState: (s) => states.push(s),
  })
  return { m, states, notices }
}

test('install kind: development, self (AppImage, macOS, Windows) or package manager', () => {
  assert.equal(installKind({ packaged: false, platform: 'linux', env: {} }), 'development')
  assert.equal(installKind({ packaged: true, platform: 'linux', env: { APPIMAGE: '/x.AppImage' } }), 'self')
  assert.equal(installKind({ packaged: true, platform: 'linux', env: {} }), 'package-manager')
  assert.equal(installKind({ packaged: true, platform: 'darwin', env: {} }), 'self')
  assert.equal(installKind({ packaged: true, platform: 'win32', env: {} }), 'self')
})

test('updates are not checked automatically until the person agrees', async () => {
  assert.equal(DEFAULTS.updates.auto, null)
  const updater = fakeUpdater()
  for (const auto of [null, false]) {
    const { m } = manager({ updater, settings: settingsWith(auto) })
    await m.check()
    m.start()
    assert.equal(m.timer, null)
    m.stop()
  }
  assert.equal(updater.checks, 0)
  const { m } = manager({ updater, settings: settingsWith(true) })
  m.start()
  assert.ok(m.timer)
  m.stop()
  await m.check(true)
  assert.equal(updater.checks, 1)
})

test('a manual check runs with automatic checks off, and says latest', async () => {
  const updater = fakeUpdater((u) => { u.emit('checking-for-update'); u.emit('update-not-available', { version: '0.1.0' }) })
  const { m, states } = manager({ updater })
  const state = await m.check(true)
  assert.equal(state.phase, 'latest')
  assert.deepEqual(states.map((s) => s.phase), ['checking', 'latest'])
  assert.equal(state.current, '0.1.0')
})

test('a self install offers the update, downloads when asked, notifies once when ready, and installs on request', async () => {
  const updater = fakeUpdater((u) => u.emit('update-available', { version: '0.2.0' }))
  const { m, states, notices } = manager({ updater })
  assert.equal(updater.autoDownload, false)
  await assert.rejects(m.install(), /No update is ready/)
  await assert.rejects(m.download(), /No update can be downloaded/)
  const offered = await m.check(true)
  assert.equal(offered.phase, 'available')
  assert.equal(offered.canDownload, true)
  assert.equal(updater.downloads, 0, 'nothing is downloaded before the person asks')
  await m.download()
  assert.deepEqual(states.map((s) => s.phase), ['available', 'downloading', 'downloading', 'ready', 'ready'])
  assert.equal(states[2].percent, 42)
  assert.equal(notices.length, 1)
  assert.match(notices[0].title, /0\.2\.0/)
  // a check while an update waits does not start another
  await m.check(true)
  assert.equal(updater.checks, 1)
  await m.install()
  assert.deepEqual(updater.installs, [[false, true]])
})

test('a package-manager install that is not from the .deb only links to the release', async () => {
  const updater = fakeUpdater((u) => u.emit('update-available', { version: '0.2.0' }))
  const { m } = manager({ updater, kind: 'package-manager' })
  assert.equal(updater.autoDownload, false)
  assert.equal(updater.autoInstallOnAppQuit, false)
  const state = await m.check(true)
  assert.equal(state.phase, 'available')
  assert.equal(state.canDownload, false)
  assert.equal(state.url, `${RELEASES}/tag/v0.2.0`)
  await assert.rejects(m.download(), /No update can be downloaded/)
})

test('a .deb install downloads, installs through apt after the password, and restarts on request', async () => {
  const calls = []
  let installResult = new Error('The password prompt was closed or refused, so nothing was installed.')
  const deb = {
    findAsset: async (version) => { calls.push(['find', version]); return { name: `eloterm-${version}-amd64.deb` } },
    download: async (asset, onProgress) => { onProgress(50); onProgress(100); return `/home/me/Downloads/${asset.name}` },
    install: async (file) => { calls.push(['install', file]); if (installResult) throw installResult },
  }
  let relaunched = 0
  const updater = fakeUpdater((u) => u.emit('update-available', { version: '0.2.0' }))
  const { m, states, notices } = manager({ updater, kind: 'package-manager', deb, relaunch: () => relaunched++ })
  assert.equal((await m.check(true)).canDownload, true)
  assert.equal(calls.length, 0, 'nothing is fetched before the person asks')
  const ready = await m.download()
  assert.equal(ready.phase, 'ready')
  assert.equal(ready.file, '/home/me/Downloads/eloterm-0.2.0-amd64.deb')
  assert.deepEqual(states.filter((s) => s.phase === 'downloading').map((s) => s.percent), [0, 50, 100])
  assert.equal(notices.length, 1)
  assert.throws(() => m.restart(), /No update was installed/)
  // a closed password prompt leaves the file ready, with the reason
  assert.equal(await m.install(), false)
  assert.equal(m.state.phase, 'ready')
  assert.match(m.state.message, /password prompt/)
  installResult = null
  assert.equal(await m.install(), true)
  assert.equal(m.state.phase, 'installed')
  assert.deepEqual(states.filter((s) => s.phase === 'installing').length, 2)
  await m.check(true)
  assert.equal(updater.checks, 1, 'no new check once installed')
  m.restart()
  assert.equal(relaunched, 1)
  assert.deepEqual(calls, [['find', '0.2.0'], ['install', ready.file], ['install', ready.file]])
})

test('a failed .deb download keeps the offer and says why', async () => {
  const deb = { findAsset: async () => { throw new Error('GitHub gives no checksum for this file') }, download: async () => '', install: async () => {} }
  const updater = fakeUpdater((u) => u.emit('update-available', { version: '0.2.0' }))
  const { m } = manager({ updater, kind: 'package-manager', deb })
  await m.check(true)
  const state = await m.download()
  assert.equal(state.phase, 'available')
  assert.equal(state.canDownload, true)
  assert.match(state.message, /no checksum/)
})

test('a development copy says updates do not apply; errors read plainly', async () => {
  const { m } = manager({ updater: null, kind: 'development' })
  assert.equal((await m.check(true)).phase, 'unsupported')
  const offline = fakeUpdater(async () => { throw new Error('getaddrinfo ENOTFOUND api.github.com') })
  const a = manager({ updater: offline })
  assert.equal((await a.m.check(true)).message, 'Could not reach GitHub to look for updates.')
  const missing = fakeUpdater(async () => { throw new Error('Cannot find latest-linux.yml in the latest release artifacts (404)') })
  const b = manager({ updater: missing })
  assert.equal((await b.m.check(true)).message, 'No release with update information was found.')
})
