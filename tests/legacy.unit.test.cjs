// The rename from Orbit Terminal to Eloterm (RFC 0001): old ORBIT_* settings stand in for unset ELOTERM_* ones, old
// folders move to the new names once, recovery keys written as ORBIT-… still open sync, and the keychain reads an entry
// saved under the old service name.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { adoptOldEnv, adoptOldFolders } = require('../electron/lib/legacy.cjs')
const paths = require('../electron/lib/paths.cjs')
const e2e = require('../electron/lib/e2e.cjs')
const { backend, SERVICE, OLD_SERVICE } = require('../electron/lib/keychain.cjs')

test('ORBIT_* settings stand in for unset ELOTERM_* ones', () => {
  const env = adoptOldEnv({ ORBIT_SERVER_URL: 'https://old.example', ORBIT_DATA_DIR: '/old', ELOTERM_DATA_DIR: '/new' })
  assert.equal(env.ELOTERM_SERVER_URL, 'https://old.example')
  assert.equal(env.ELOTERM_DATA_DIR, '/new')
})

test('old folders move to the new names once, never over new ones', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-legacy-'))
  const from = path.join(root, 'orbit-terminal'), to = path.join(root, 'eloterm')
  fs.mkdirSync(from)
  fs.writeFileSync(path.join(from, 'settings.json'), '{}')
  assert.equal(adoptOldFolders([[from, to]]).length, 1)
  assert.ok(fs.existsSync(path.join(to, 'settings.json')))
  fs.mkdirSync(from)
  assert.equal(adoptOldFolders([[from, to]]).length, 0)
  assert.ok(fs.existsSync(from))
  fs.rmSync(root, { recursive: true, force: true })
  // the old names each system used
  const linux = paths.oldDirs('linux', { XDG_CONFIG_HOME: '/c', XDG_DATA_HOME: '/d' })
  assert.deepEqual(linux, [['/c/orbit-terminal', '/c/eloterm'], ['/d/orbit-terminal', '/d/eloterm']])
  const mac = paths.oldDirs('darwin', {})
  assert.equal(mac.length, 1)
  assert.match(mac[0][0], /Orbit Terminal$/)
  assert.deepEqual(paths.oldDirs('linux', { ELOTERM_CONFIG_DIR: '/x', ELOTERM_DATA_DIR: '/y' }), [])
})

test('recovery keys say ELOTERM- now, and ORBIT- keys still work', () => {
  const key = e2e.newSyncKey()
  const shown = e2e.recoveryKey(key)
  assert.match(shown, /^ELOTERM-/)
  assert.deepEqual(Buffer.from(e2e.parseRecoveryKey(shown)), Buffer.from(key))
  const before = shown.replace(/^ELOTERM-/, 'ORBIT-')
  assert.deepEqual(Buffer.from(e2e.parseRecoveryKey(before)), Buffer.from(key))
})

test('the keychain backend uses the service it is given', async () => {
  assert.equal(SERVICE, 'eloterm')
  assert.equal(OLD_SERVICE, 'orbit-terminal')
  const calls = []
  const run = async (program, args) => { calls.push(args); return 'value' }
  await backend('linux', run, undefined, OLD_SERVICE).get('ai.anthropic')
  await backend('linux', run).get('ai.anthropic')
  assert.deepEqual(calls.map((a) => a[2]), ['orbit-terminal', 'eloterm'])
})

test('the service address moves from the old defaults to terminal.nkuvu.com, and a typed one is kept', () => {
  const { currentServer, SERVER, DEFAULTS } = require('../electron/lib/settings.cjs')
  assert.equal(SERVER, 'https://terminal.nkuvu.com')
  assert.equal(DEFAULTS.account.server, SERVER)
  assert.equal(currentServer('https://orbit.nkuvu.com', false), SERVER, 'the old name, in any build')
  assert.equal(currentServer('http://localhost:8787', true), SERVER, 'the local address in an installed build')
  assert.equal(currentServer('http://localhost:8787', false), 'http://localhost:8787', 'kept in a development copy')
  assert.equal(currentServer('https://eloterm.example.com', true), 'https://eloterm.example.com')
})
