// Updating a .deb install (RFC 0002, RFC 0010): the release's .deb is found with GitHub's checksum, downloaded only
// when it matches, and installed through pkexec and apt, with plain reasons when the prompt is closed or apt fails.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { EventEmitter } = require('node:events')
const deb = require('../electron/features/deb-update.cjs')

const URL_BASE = 'https://github.com/agneliox/eloterm/releases/download/v0.2.0/'
const body = Buffer.from('a .deb, in short')
const sha = crypto.createHash('sha256').update(body).digest('hex')

function release(asset) {
  return async (url) => {
    assert.equal(url, 'https://api.github.com/repos/agneliox/eloterm/releases/tags/v0.2.0')
    return { ok: true, json: async () => ({ assets: [{ name: 'eloterm-0.2.0-x86_64.AppImage' }, asset] }) }
  }
}

test('the .deb for this computer, with its checksum', async () => {
  assert.equal(deb.debName('0.2.0', 'x64'), 'eloterm-0.2.0-amd64.deb')
  assert.equal(deb.debName('0.2.0', 'arm64'), 'eloterm-0.2.0-arm64.deb')
  assert.equal(deb.debName('0.2.0', 'ia32'), null)
  const good = { name: 'eloterm-0.2.0-amd64.deb', size: body.length, digest: `sha256:${sha}`, browser_download_url: `${URL_BASE}eloterm-0.2.0-amd64.deb` }
  assert.deepEqual(await deb.findAsset({ version: '0.2.0', arch: 'x64', fetch: release(good) }),
    { name: good.name, url: good.browser_download_url, size: body.length, sha256: sha })
  await assert.rejects(deb.findAsset({ version: '0.2.0', arch: 'x64', fetch: release({ ...good, digest: null }) }), /no checksum/)
  await assert.rejects(deb.findAsset({ version: '0.2.0', arch: 'x64', fetch: release({ ...good, browser_download_url: 'https://example.com/x.deb' }) }), /not on the project/)
  await assert.rejects(deb.findAsset({ version: '0.2.0', arch: 'x64', fetch: release({ ...good, name: 'other.deb' }) }), /has no eloterm-0\.2\.0-amd64\.deb/)
  await assert.rejects(deb.findAsset({ version: '0.2.0', arch: 'x64', fetch: async () => ({ ok: false }) }), /Could not read the release/)
})

test('a download keeps its name only when it matches the checksum', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'eloterm-deb-'))
  try {
    const serve = async () => ({ ok: true, status: 200, body: (async function* () { yield body.subarray(0, 4); yield body.subarray(4) })() })
    const seen = []
    const asset = { name: 'eloterm-0.2.0-amd64.deb', url: `${URL_BASE}eloterm-0.2.0-amd64.deb`, size: body.length, sha256: sha }
    const file = await deb.download({ asset, folder, fetch: serve, onProgress: (p) => seen.push(p) })
    assert.equal(file, path.join(folder, asset.name))
    assert.deepEqual(fs.readFileSync(file), body)
    assert.equal(seen.at(-1), 100)
    fs.rmSync(file)
    await assert.rejects(deb.download({ asset: { ...asset, sha256: '0'.repeat(64) }, folder, fetch: serve }), /does not match its checksum/)
    assert.deepEqual(fs.readdirSync(folder), [], 'a file that does not match is deleted')
    await assert.rejects(deb.download({ asset, folder, fetch: async () => ({ ok: false, status: 404 }) }), /download failed \(404\)/)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

test('installing asks for the password through pkexec and reads the result plainly', async () => {
  assert.deepEqual(deb.installCommand('/d/e.deb', () => true), { program: '/usr/bin/pkexec', args: ['/usr/bin/apt-get', 'install', '-y', '/d/e.deb'] })
  assert.deepEqual(deb.installCommand('/d/e.deb', () => false), { program: '/usr/bin/pkexec', args: ['/usr/bin/dpkg', '-i', '/d/e.deb'] })
  const spawned = []
  const fakeSpawn = (code, stderr = '') => (program, args) => {
    spawned.push([program, ...args])
    const child = new EventEmitter()
    child.stderr = new EventEmitter()
    setImmediate(() => { if (stderr) child.stderr.emit('data', stderr); child.emit('close', code) })
    return child
  }
  await deb.install({ file: '/d/e.deb', spawn: fakeSpawn(0), exists: () => true })
  assert.deepEqual(spawned[0], ['/usr/bin/pkexec', '/usr/bin/apt-get', 'install', '-y', '/d/e.deb'])
  await assert.rejects(deb.install({ file: '/d/e.deb', spawn: fakeSpawn(126), exists: () => true }), /password prompt was closed/)
  await assert.rejects(deb.install({ file: '/d/e.deb', spawn: fakeSpawn(100, 'E: Could not get lock /var/lib/dpkg/lock-frontend\nN: note\n'), exists: () => true }),
    /code 100\): E: Could not get lock/)
  assert.equal(deb.isDebInstall(() => false), false)
  assert.equal(deb.isDebInstall(() => true), true)
})
