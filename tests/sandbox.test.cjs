// Agents in a sandbox (RFC 0008, RFC 0010), with a real Bash under bubblewrap: the agent's shell writes only in its
// folder, has no network, cannot see ~/.ssh (even when its folder is the home folder) and cannot reach the Eloterm host's
// socket. Runs where bwrap is installed. Run under Electron's Node (npm run test:host).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDirs, waitFor } = require('./helpers.cjs')

let bwrap = null
try {
  bwrap = execFileSync('sh', ['-c', 'command -v bwrap'], { encoding: 'utf8' }).trim() || null
} catch {
  bwrap = null
}

const root = tempDirs('sandbox')
process.env.HOME = path.join(root, 'home')
const project = path.join(process.env.HOME, 'project')
fs.mkdirSync(project, { recursive: true })
fs.mkdirSync(path.join(process.env.HOME, '.ssh'))
fs.writeFileSync(path.join(process.env.HOME, '.ssh', 'id_ed25519'), 'PRIVATE KEY')
process.env.SHELL = '/bin/bash'
process.env.ELOTERM_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')

let host
let client
let listener

test.after(async () => {
  if (!host) return
  client.close()
  listener?.close()
  for (const s of host.sessions.values()) s.kill()
  await waitFor(() => host.sessions.size === 0).catch(() => {})
  host.server.close()
  clearTimeout(host.idleTimer)
  host.history.close()
})

async function sandboxed(cwd) {
  const s = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd, sandbox: true, agent: true, integration: true } })
  await waitFor(() => host.sessions.get(s.id).scrollback.join('').includes('\x1b]133;A'))
  return s
}

const run = (s, command) => client.request({ t: 'run', id: s.id, command })

test('the agent sandbox: folder only, no network, keys and the host hidden', { timeout: 30000, skip: bwrap ? false : 'bwrap is not installed' }, async () => {
  host = new Host()
  serveLocal(host, paths.socketPath())
  client = new HostClient()
  await client.connect({ spawnIfMissing: false })
  let connections = 0
  listener = net.createServer((socket) => { connections += 1; socket.end() })
  const port = await new Promise((resolve) => listener.listen(0, '127.0.0.1', () => resolve(listener.address().port)))

  const s = await sandboxed(project)
  assert.equal(s.sandboxed, true)
  assert.equal((await run(s, 'touch inside.txt')).exitCode, 0)
  assert.ok(fs.existsSync(path.join(project, 'inside.txt')), 'writes in its folder')
  // the test home lives under /tmp, which is the sandbox's own empty /tmp: a write there lands nowhere real
  await run(s, `touch ${process.env.HOME}/outside.txt`)
  assert.ok(!fs.existsSync(path.join(process.env.HOME, 'outside.txt')), 'cannot write outside it')
  const probe = path.join(__dirname, `.sandbox-probe-${process.pid}`)
  assert.notEqual((await run(s, `touch ${probe}`)).exitCode, 0, 'the rest of the system is read-only')
  assert.ok(!fs.existsSync(probe))
  assert.notEqual((await run(s, `exec 3<>/dev/tcp/127.0.0.1/${port}`)).exitCode, 0)
  assert.equal(connections, 0, 'no network')
  assert.notEqual((await run(s, `test -S ${paths.socketPath()}`)).exitCode, 0, "the host's socket is hidden")
  assert.notEqual((await run(s, `cat ${process.env.HOME}/.ssh/id_ed25519`)).exitCode, 0, '~/.ssh is hidden')

  // the home folder as the agent's folder: writable, but keys stay hidden
  const h = await sandboxed(process.env.HOME)
  assert.equal((await run(h, 'touch at-home.txt')).exitCode, 0)
  const keys = await run(h, 'ls -A ~/.ssh | wc -l')
  assert.equal(keys.outputTail.trim(), '0')
  assert.equal(fs.readFileSync(path.join(process.env.HOME, '.ssh', 'id_ed25519'), 'utf8'), 'PRIVATE KEY', 'the real key is untouched')
})
