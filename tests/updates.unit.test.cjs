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

test('a self install downloads, notifies once when ready, and installs on request', async () => {
  const updater = fakeUpdater((u) => {
    u.emit('update-available', { version: '0.2.0' })
    u.emit('download-progress', { percent: 41.6 })
    u.emit('update-downloaded', { version: '0.2.0' })
    u.emit('update-downloaded', { version: '0.2.0' })
  })
  const { m, states, notices } = manager({ updater })
  assert.equal(updater.autoDownload, true)
  assert.throws(() => m.install(), /No update is ready/)
  await m.check(true)
  assert.deepEqual(states.map((s) => s.phase), ['downloading', 'downloading', 'ready', 'ready'])
  assert.equal(states[1].percent, 42)
  assert.equal(notices.length, 1)
  assert.match(notices[0].title, /0\.2\.0/)
  // a check while an update waits does not start another
  await m.check(true)
  assert.equal(updater.checks, 1)
  m.install()
  assert.deepEqual(updater.installs, [[false, true]])
})

test('a package-manager install only links to the release', async () => {
  const updater = fakeUpdater((u) => u.emit('update-available', { version: '0.2.0' }))
  const { m } = manager({ updater, kind: 'package-manager' })
  assert.equal(updater.autoDownload, false)
  assert.equal(updater.autoInstallOnAppQuit, false)
  const state = await m.check(true)
  assert.equal(state.phase, 'available')
  assert.equal(state.url, `${RELEASES}/tag/v0.2.0`)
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
