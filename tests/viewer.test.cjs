// Opening another machine's sessions from the desktop app (RFC 0009 part B): this device's RemoteMachines connects to a
// real Eloterm host through the relay of an Eloterm server in this process, waits for approval, lists the shared sessions as
// `remote:` tabs, types (taking control by itself), and closing a remote tab only stops viewing it.
// Run under Electron's Node (npm run test:host), because node-pty is built for Electron.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('viewer')
process.env.HOME = path.join(root, 'home')
fs.mkdirSync(process.env.HOME, { recursive: true })
process.env.SHELL = '/bin/bash'
process.env.ELOTERM_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { RemoteAccess } = require('../electron/host/remote.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')
const { ElotermServer } = require('../server/index.cjs')
const { RemoteMachines } = require('../electron/features/remote-machines.cjs')

let server
let url
let host
let client
let hostDevice
let viewerDevice

test.before(async () => {
  server = new ElotermServer({ dbFile: path.join(root, 'server.sqlite') })
  url = `http://127.0.0.1:${await server.listen(0)}`
  const accountId = server.store.signInIdentity({ provider: 'dev', subject: 'lin', name: 'Lin' })
  hostDevice = server.store.createDevice(accountId, 'workstation')
  viewerDevice = server.store.createDevice(accountId, 'laptop')
  host = new Host()
  serveLocal(host, paths.socketPath())
  host.remote = new RemoteAccess(host)
  client = new HostClient()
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

test('the desktop app opens another machine, types in its session and closes the tab without ending it', async () => {
  await client.request({ t: 'remote:configure', enabled: true, server: url, token: hostDevice.token })
  await waitFor(() => host.remote.connected)
  const shared = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME } })
  await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME, private: true } })
  await waitFor(() => host.sessions.get(shared.id)?.scrollback.join('').includes('\x1b]133;A'))

  const events = []
  let sessionsChanged = 0
  const viewerData = path.join(root, 'laptop-data')
  fs.mkdirSync(viewerData, { recursive: true })
  const machines = new RemoteMachines({
    getServer: () => url,
    getToken: async () => viewerDevice.token,
    emit: (e) => events.push(e),
    onSessions: () => sessionsChanged++,
    dataDir: viewerData,
    name: 'laptop',
  })

  const opening = machines.open({ id: hostDevice.id, name: 'workstation' })
  const waiting = await waitFor(() => events.find((e) => e.t === 'machines' && e.machines[0]?.phase === 'waiting'))
  assert.ok(waiting.machines[0].theirFingerprint && waiting.machines[0].myFingerprint)
  await client.request({ t: 'remote:approve', id: viewerDevice.id })
  await opening
  assert.equal(machines.status()[0].phase, 'open')

  // only the shared session, as a remote tab named after its machine
  const tabs = machines.sessions()
  assert.equal(tabs.length, 1, 'private tabs are never offered')
  const tabId = `remote:${hostDevice.id}:${shared.id}`
  assert.equal(tabs[0].id, tabId)
  assert.match(tabs[0].name, /^workstation: /)
  assert.equal(tabs[0].remote, true)
  assert.ok(sessionsChanged > 0)

  const attached = await machines.request({ t: 'attach', id: tabId })
  assert.ok(attached.snapshot.length > 0)
  // typing takes control without a separate step
  await machines.request({ t: 'input', id: tabId, data: 'echo viewer-$((40+2))\r' })
  await waitFor(() => events.some((e) => e.t === 'data' && e.id === tabId && String(e.data).includes('viewer-42')))

  // only what a viewer may do
  await assert.rejects(machines.request({ t: 'run', id: tabId, command: 'id' }), /machine itself/)

  // closing the tab hides it here; the session keeps running there
  await machines.request({ t: 'kill', id: tabId })
  assert.ok(events.some((e) => e.t === 'exit' && e.id === tabId))
  assert.equal(machines.sessions().length, 0)
  assert.ok(host.sessions.has(shared.id))

  // the other machine's key is pinned after the first welcome
  const pins = JSON.parse(fs.readFileSync(path.join(viewerData, 'remote-pins.json'), 'utf8'))
  assert.ok(pins[hostDevice.id])

  machines.close(hostDevice.id)
  assert.equal(machines.status().length, 0)
})
