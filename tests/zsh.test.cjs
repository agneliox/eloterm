// Zsh shell integration (RFC 0006), end to end with a real Zsh on a pseudo-terminal: the person's own .zshenv and
// .zshrc still load; commands are recorded with exit code and folder; a leading space keeps a command out; folders with
// spaces and commands with semicolons survive the escaping; `run` returns the output without the next prompt.
// Runs when Zsh is on PATH, or ELOTERM_TEST_ZSH names one; ELOTERM_TEST_ZSH_MODULES and FPATH help an unpacked copy find its
// modules and functions. Run under Electron's Node (npm run test:host), because node-pty is built for Electron.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDirs, waitFor } = require('./helpers.cjs')

function findZsh() {
  if (process.env.ELOTERM_TEST_ZSH) return process.env.ELOTERM_TEST_ZSH
  try {
    return execFileSync('sh', ['-c', 'command -v zsh'], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

const zsh = findZsh()
const root = tempDirs('zsh')
process.env.HOME = path.join(root, 'home')
fs.mkdirSync(path.join(process.env.HOME, 'sub dir'), { recursive: true })
const modules = process.env.ELOTERM_TEST_ZSH_MODULES ? `module_path=(${process.env.ELOTERM_TEST_ZSH_MODULES})\n` : ''
fs.writeFileSync(path.join(process.env.HOME, '.zshenv'), `${modules}export FROM_USER_ZSHENV=1\n`)
fs.writeFileSync(path.join(process.env.HOME, '.zshrc'), 'PROMPT="zsh-prompt%# "\nexport FROM_USER_ZSHRC=1\n')
if (zsh) process.env.SHELL = zsh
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

test('zsh: history, exit codes, hidden commands, folders and run', { timeout: 30000, skip: zsh ? false : 'no zsh on this machine (set ELOTERM_TEST_ZSH)' }, async () => {
  host = new Host()
  serveLocal(host, paths.socketPath())
  client = new HostClient()
  client.on('event', (e) => events.push(e))
  await client.connect({ spawnIfMissing: false })
  const s = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME } })
  await client.request({ t: 'attach', id: s.id })
  assert.equal(s.shell, 'zsh')
  assert.equal(s.integrated, true)
  await waitFor(() => host.sessions.get(s.id).scrollback.join('').includes('\x1b]133;A'))

  const type = async (line, count) => {
    await client.request({ t: 'input', id: s.id, data: `${line}\r` })
    await waitFor(() => commandsFor(s.id).length >= count)
  }
  await type('echo user=$FROM_USER_ZSHENV$FROM_USER_ZSHRC', 1)
  await type('false', 2)
  await type(' echo hidden', 3)
  await type('cd "sub dir"', 4)
  await type('echo "a;b"', 5)
  const result = await client.request({ t: 'run', id: s.id, command: 'printf "run-ok\\n"; (exit 4)' })

  const c = commandsFor(s.id)
  assert.equal(c[0].command, 'echo user=$FROM_USER_ZSHENV$FROM_USER_ZSHRC')
  assert.ok(host.sessions.get(s.id).snapshot().includes('user=11'), "the person's own .zshenv and .zshrc load")
  assert.equal(c[1].exitCode, 1)
  assert.equal(c[2].recorded, false)
  assert.equal(c[2].command, null)
  assert.equal(c[4].command, 'echo "a;b"')
  assert.equal(c[4].cwd, path.join(process.env.HOME, 'sub dir'))
  assert.equal(result.exitCode, 4)
  assert.equal(result.outputTail.trim(), 'run-ok')
  assert.deepEqual(host.history.search({ sessionId: s.id }).map((e) => e.command).reverse(), ['echo user=$FROM_USER_ZSHENV$FROM_USER_ZSHRC', 'false', 'cd "sub dir"', 'echo "a;b"', 'printf "run-ok\\n"; (exit 4)'])
})
