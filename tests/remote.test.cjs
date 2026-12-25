// Live sessions from another device (RFC 0009 part B), end to end: a real Orbit host with Bash on a pseudo-terminal
// connects to the relay of an Orbit server in this process; a second device of the same account asks to attach, is
// approved, sees only non-private sessions, types (one typist at a time) and cannot do what only the local window may.
// Frames are end-to-end encrypted; a replayed frame ends the connection; a changed key needs approval again.
// Run under Electron's Node (npm run test:host), because node-pty is built for Electron.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const WebSocket = require('ws')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('remote')
process.env.HOME = path.join(root, 'home')
fs.mkdirSync(process.env.HOME, { recursive: true })
process.env.SHELL = '/bin/bash'
process.env.ORBIT_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const e2e = require('../electron/lib/e2e.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { RemoteAccess } = require('../electron/host/remote.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')
const { OrbitServer } = require('../server/index.cjs')

let server
let url
let host
let client
let hostDevice
let viewerDevice
const localEvents = []

test.before(async () => {
  server = new OrbitServer({ dbFile: path.join(root, 'server.sqlite') })
  url = `http://127.0.0.1:${await server.listen(0)}`
  const accountId = server.store.signInIdentity({ provider: 'dev', subject: 'lin', name: 'Lin' })
  hostDevice = server.store.createDevice(accountId, 'workstation')
  viewerDevice = server.store.createDevice(accountId, 'tablet')
  host = new Host()
  serveLocal(host, paths.socketPath())
  host.remote = new RemoteAccess(host)
  client = new HostClient()
  client.on('event', (e) => localEvents.push(e))
  await client.connect({ spawnIfMissing: false })
})

test.after(async () => {
  host.remote.disconnect()
  client.close()
  for (const s of host.sessions.values()) s.kill()
  await waitFor(() => host.sessions.size === 0).catch(() => {})
  host.server.close()
  clearTimeout(host.idleTimer)
  host.history.close()
  server.close()
})

// A viewer device speaking the relay protocol with electron/lib/e2e.cjs.
async function viewer({ identity, token = viewerDevice.token } = {}) {
  identity = identity || (await e2e.newSessionKeys())
  const ws = new WebSocket(`${url.replace('http', 'ws')}/relay`)
  const v = { ws, identity, plain: [], events: [], replies: new Map(), channel: null, frames: [], closed: null, rid: 1 }
  const nonce = e2e.nonce()
  ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token, role: 'viewer', host: hostDevice.id })))
  ws.on('close', (code, reason) => { v.closed = { code, reason: String(reason) } })
  ws.on('message', async (raw) => {
    const m = JSON.parse(raw)
    if (m.t === 'ready') return ws.send(JSON.stringify({ t: 'data', payload: JSON.stringify({ t: 'hello', publicKey: identity.publicKey, nonce, name: 'tablet' }) }))
    if (m.t !== 'data') return
    if (m.payload.startsWith('e:')) {
      const data = JSON.parse(await v.channel.decrypt(m.payload.slice(2)))
      if (data.t === 'reply') v.replies.set(data.rid, data)
      else v.events.push(data)
      return
    }
    const hello = JSON.parse(m.payload)
    v.plain.push(hello)
    if (hello.t === 'welcome') {
      v.hostKey = hello.publicKey
      v.channel = await e2e.sessionChannel({ privateKey: identity.privateKey, theirPublicKey: hello.publicKey, hostNonce: hello.nonce, viewerNonce: nonce, role: 'viewer' })
    }
  })
  v.send = async (message) => {
    const rid = v.rid++
    const frame = `e:${await v.channel.encrypt(JSON.stringify({ ...message, rid }))}`
    v.frames.push(frame)
    ws.send(JSON.stringify({ t: 'data', payload: frame }))
    return waitFor(() => v.replies.get(rid))
  }
  return v
}

test('a second device attaches after approval, sees only shared sessions, and types', async () => {
  await client.request({ t: 'remote:configure', enabled: true, server: url, token: hostDevice.token })
  await waitFor(() => host.remote.connected)
  assert.equal((await client.request({ t: 'remote:status' })).hostId, hostDevice.id)

  const shared = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME } })
  const hidden = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME, private: true } })
  await waitFor(() => host.sessions.get(shared.id)?.scrollback.join('').includes('\x1b]133;A'))

  const identity = await e2e.newSessionKeys()
  const v = await viewer({ identity })
  await waitFor(() => v.plain.some((m) => m.t === 'waiting'))
  // the local window is told someone waits, with the fingerprint to compare
  const notice = await waitFor(() => localEvents.find((e) => e.t === 'remote' && e.status.pending.length))
  assert.equal(notice.status.pending[0].name, 'tablet')
  assert.equal(notice.status.pending[0].fingerprint, e2e.fingerprint(identity.publicKey))

  await client.request({ t: 'remote:approve', id: viewerDevice.id })
  await waitFor(() => v.channel)

  const list = await v.send({ t: 'list' })
  assert.deepEqual(list.result.map((s) => s.id), [shared.id], 'private tabs are never offered')
  const hiddenAttach = await v.send({ t: 'attach', id: hidden.id })
  assert.equal(hiddenAttach.ok, false)

  const attached = await v.send({ t: 'attach', id: shared.id })
  assert.ok(attached.result.snapshot.length > 0)
  await v.send({ t: 'take', id: shared.id })
  const typed = await v.send({ t: 'input', id: shared.id, data: 'echo remote-$((40+2))\r' })
  assert.equal(typed.ok, true)
  await waitFor(() => v.events.some((e) => e.t === 'data' && String(e.data).includes('remote-42')))

  // only the local window may start sessions, run commands or read output tails
  for (const t of ['create', 'run', 'kill', 'last-command', 'tail', 'config']) {
    const r = await v.send({ t, id: shared.id, command: 'id', options: {} })
    assert.equal(r.ok, false, t)
  }

  // the relay saw only ciphertext
  assert.ok(!v.frames.some((f) => f.includes('remote-')))

  // a replayed frame ends the connection
  v.ws.send(JSON.stringify({ t: 'data', payload: v.frames[0] }))
  await waitFor(() => v.plain.some((m) => m.t === 'denied'))
  v.ws.close()

  // the same device and key comes back without asking; the host key is the same as before
  const again = await viewer({ identity })
  await waitFor(() => again.channel)
  assert.equal(again.hostKey, v.hostKey)
  assert.equal((await again.send({ t: 'list' })).ok, true)
  again.ws.close()

  // the same device with a different key must be approved again, flagged as a key change
  const changed = await viewer()
  await waitFor(() => changed.plain.some((m) => m.t === 'waiting'))
  const status = await client.request({ t: 'remote:status' })
  assert.equal(status.pending[0].keyChanged, true)
  await client.request({ t: 'remote:deny', id: viewerDevice.id })
  await waitFor(() => changed.plain.some((m) => m.t === 'denied'))
  changed.ws.close()

  // removing the device stops it attaching without approval
  await client.request({ t: 'remote:revoke', id: viewerDevice.id })
  assert.equal((await client.request({ t: 'remote:status' })).viewers.length, 0)

  // a device of another account cannot reach this host at all
  const otherAccount = server.store.signInIdentity({ provider: 'dev', subject: 'mallory', name: 'M' })
  const stranger = await viewer({ token: server.store.createDevice(otherAccount, 'x').token })
  await waitFor(() => stranger.closed)
  assert.equal(stranger.closed.code, 4004)
})
