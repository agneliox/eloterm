// Fish shell integration (RFC 0006), end to end with a real Fish on a pseudo-terminal: the person's own config.fish
// still loads; commands are recorded with exit code and folder; a leading space keeps a command out; folders with
// spaces and commands with semicolons survive the escaping; a private terminal leaves no Fish history file.
// Runs when Fish is on PATH, or ELOTERM_TEST_FISH names one. Run under Electron's Node (npm run test:host).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDirs, waitFor } = require('./helpers.cjs')

function findFish() {
  if (process.env.ELOTERM_TEST_FISH) return process.env.ELOTERM_TEST_FISH
  try {
    return execFileSync('sh', ['-c', 'command -v fish'], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

const fish = findFish()
const root = tempDirs('fish')
process.env.HOME = path.join(root, 'home')
process.env.XDG_CONFIG_HOME = path.join(process.env.HOME, '.config')
process.env.XDG_DATA_HOME = path.join(process.env.HOME, '.local', 'share')
fs.mkdirSync(path.join(process.env.HOME, 'sub dir'), { recursive: true })
fs.mkdirSync(path.join(process.env.XDG_CONFIG_HOME, 'fish'), { recursive: true })
fs.writeFileSync(path.join(process.env.XDG_CONFIG_HOME, 'fish', 'config.fish'), 'set -gx FROM_USER_CONFIG 1\nfunction fish_prompt; printf "fish-prompt> "; end\n')
if (fish) process.env.SHELL = fish
process.env.ELOTERM_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')

let host
let client
const events = []
const commandsFor = (id) => events.filter((e) => e.t === 'command' && e.id === id).map((e) => e.entry)

test.after(async () => {
  if (!host) return
  client.close()
  for (const s of host.sessions.values()) s.kill()
  await waitFor(() => host.sessions.size === 0).catch(() => {})
  host.server.close()
  clearTimeout(host.idleTimer)
  host.history.close()
})

test('fish: history, exit codes, hidden commands, folders, run and private mode', { timeout: 30000, skip: fish ? false : 'no fish on this machine (set ELOTERM_TEST_FISH)' }, async (t) => {
  host = new Host()
  serveLocal(host, paths.socketPath())
  client = new HostClient()
  client.on('event', (e) => events.push(e))
  await client.connect({ spawnIfMissing: false })
  const s = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME } })
  await client.request({ t: 'attach', id: s.id })
  assert.equal(s.shell, 'fish')
  assert.equal(s.integrated, true)
  await waitFor(() => host.sessions.get(s.id).scrollback.join('').includes('\x1b]133;A'))

  const type = async (line, count) => {
    await client.request({ t: 'input', id: s.id, data: `${line}\r` })
    await waitFor(() => commandsFor(s.id).length >= count)
  }
  await type('echo user=$FROM_USER_CONFIG', 1)
  await type('false', 2)
  await type(' echo hidden', 3)
  await type('cd "sub dir"', 4)
  await type('echo "a;b"', 5)
  const result = await client.request({ t: 'run', id: s.id, command: 'printf "run-ok\\n"; false' })

  const c = commandsFor(s.id)
  assert.equal(c[0].command, 'echo user=$FROM_USER_CONFIG')
  // An unpacked copy of Fish that cannot find its own files refuses to read any config.fish; that is Fish, not Eloterm.
  const fishReadsConfig = !host.sessions.get(s.id).snapshot().includes('cannot find its asset files')
  if (fishReadsConfig) assert.ok(host.sessions.get(s.id).snapshot().includes('user=1'), "the person's own config.fish loads")
  else t.diagnostic('this Fish cannot find its asset files, so config.fish loading was not checked')
  assert.equal(c[1].exitCode, 1)
  assert.equal(c[2].recorded, false)
  assert.equal(c[4].command, 'echo "a;b"')
  assert.equal(c[4].cwd, path.join(process.env.HOME, 'sub dir'))
  assert.equal(result.exitCode, 1)
  assert.equal(result.outputTail.trim(), 'run-ok')

  // a private terminal: nothing in Eloterm's history, nothing in Fish's own history file
  const historyFile = path.join(process.env.XDG_DATA_HOME, 'fish', 'fish_history')
  const before = fs.existsSync(historyFile) ? fs.readFileSync(historyFile, 'utf8') : ''
  const p = await client.request({ t: 'create', options: { private: true, cols: 100, rows: 30, cwd: process.env.HOME } })
  await client.request({ t: 'attach', id: p.id })
  await waitFor(() => host.sessions.get(p.id).scrollback.join('').includes('\x1b]133;A'))
  await client.request({ t: 'input', id: p.id, data: 'echo private-zebra\r' })
  await waitFor(() => commandsFor(p.id).length >= 1)
  await client.request({ t: 'kill', id: p.id })
  await waitFor(() => !host.sessions.has(p.id))
  const after = fs.existsSync(historyFile) ? fs.readFileSync(historyFile, 'utf8') : ''
  assert.ok(!after.includes('private-zebra'), 'fish kept nothing')
  assert.equal(after.length >= before.length, true)
  assert.equal(host.history.search({ text: 'private-zebra' }).length, 0)
})
