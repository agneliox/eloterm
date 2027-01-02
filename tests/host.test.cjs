// End-to-end host tests with a real bash on a pseudo-terminal. Run under Electron's Node
// (npm run test:host), because node-pty is built for Electron.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('host')
process.env.HOME = path.join(root, 'home') // no personal ~/.bashrc in tests
fs.mkdirSync(process.env.HOME, { recursive: true })
process.env.SHELL = '/bin/bash'
process.env.ELOTERM_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')

const host = new Host()
serveLocal(host, paths.socketPath())
const client = new HostClient()
const events = []
client.on('event', (e) => events.push(e))

test.after(async () => {
  client.close()
  for (const s of host.sessions.values()) s.kill()
  await waitFor(() => host.sessions.size === 0).catch(() => {})
  host.server.close()
  clearTimeout(host.idleTimer)
  host.history.close()
})

async function newSession(options = {}) {
  const session = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME, ...options } })
  await client.request({ t: 'attach', id: session.id })
  // wait for the first prompt (shell integration sends a cwd mark with each prompt)
  await waitFor(() => host.sessions.get(session.id)?.scrollback.join('').includes('\x1b]133;A'))
  return session
}

function commandsFor(id) {
  return events.filter((e) => e.t === 'command' && e.id === id).map((e) => e.entry)
}

test('connects and creates a bash session with shell integration', { timeout: 15000 }, async () => {
  const hello = await client.connect({ spawnIfMissing: false })
  assert.ok(hello.hostId)
  assert.ok('version' in hello) // the window compares it with its own after an update (RFC 0002)
  const session = await newSession({ name: 'first' })
  assert.equal(session.shell, 'bash')
  assert.equal(session.integrated, true)
  const list = await client.request({ t: 'list' })
  assert.equal(list.length, 1)
})

test('records a terminal on request, and never a private one', { timeout: 15000 }, async () => {
  const session = await newSession()
  const { id } = await client.request({ t: 'record:start', id: session.id })
  assert.equal((await client.request({ t: 'list' })).find((s) => s.id === session.id).recording, true)
  await client.request({ t: 'input', id: session.id, data: 'echo on-tape-$((1+1)); false\r' })
  await waitFor(() => commandsFor(session.id).length >= 1)
  await client.request({ t: 'record:stop', id: session.id })
  const file = path.join(paths.recordingsDir(), `${id}.cast`)
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(lines[0].version, 2)
  assert.ok(lines.slice(1).some((e) => e[1] === 'o' && e[2].includes('on-tape-2')))
  assert.ok(lines.slice(1).some((e) => e[1] === 'x' && e[2] === '1'), 'the exit code is kept')
  assert.ok(!lines.slice(1).some((e) => e[1] === 'i'), 'keys are not recorded')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const secret = await newSession({ private: true })
  await assert.rejects(client.request({ t: 'record:start', id: secret.id }), /[Pp]rivate/)
})

test('records commands with exit code, folder and duration; ignores a leading space', { timeout: 15000 }, async () => {
  const session = await newSession()
  await client.request({ t: 'input', id: session.id, data: 'echo hello-eloterm\r' })
  await waitFor(() => commandsFor(session.id).length >= 1)
  await client.request({ t: 'input', id: session.id, data: 'false\r' })
  await waitFor(() => commandsFor(session.id).length >= 2)
  await client.request({ t: 'input', id: session.id, data: ' echo secret-hidden\r' })
  await waitFor(() => commandsFor(session.id).length >= 3)
  await client.request({ t: 'input', id: session.id, data: 'mkdir -p sub && cd sub\r' })
  await waitFor(() => events.some((e) => e.t === 'cwd' && e.id === session.id && e.cwd.endsWith('/sub')))

  const [first, second, third] = commandsFor(session.id)
  assert.equal(first.command, 'echo hello-eloterm')
  assert.equal(first.exitCode, 0)
  assert.equal(first.cwd, process.env.HOME)
  assert.ok(first.outputTail.includes('hello-eloterm'))
  assert.equal(second.command, 'false')
  assert.equal(second.exitCode, 1)
  assert.equal(third.recorded, false)
  assert.equal(third.command, null)

  const saved = host.history.search({ sessionId: session.id })
  assert.deepEqual(saved.map((e) => e.command).sort(), ['echo hello-eloterm', 'false', 'mkdir -p sub && cd sub'])
})

test('masks secrets before saving to history', { timeout: 15000 }, async () => {
  const session = await newSession()
  await client.request({ t: 'input', id: session.id, data: 'export MY_API_TOKEN=abc123456789 && true\r' })
  await waitFor(() => commandsFor(session.id).length >= 1)
  const [entry] = host.history.search({ sessionId: session.id })
  assert.equal(entry.command, 'export MY_API_TOKEN=•••• && true')
})

test('a private session records nothing', { timeout: 15000 }, async () => {
  const session = await newSession({ private: true })
  await client.request({ t: 'input', id: session.id, data: 'echo private-run\r' })
  await waitFor(() => commandsFor(session.id).length >= 1)
  assert.equal(commandsFor(session.id)[0].recorded, false)
  assert.equal(host.history.search({ sessionId: session.id }).length, 0)
})

test('a folder that no longer exists starts the shell in the home folder', { timeout: 15000 }, async () => {
  const session = await newSession({ cwd: path.join(root, 'gone-away') })
  assert.equal(session.cwd, process.env.HOME)
  const result = await client.request({ t: 'run', id: session.id, command: 'pwd' })
  assert.ok(result.outputTail.includes(process.env.HOME))
})

test('runs a command visibly and returns its result', { timeout: 15000 }, async () => {
  const session = await newSession()
  const result = await client.request({ t: 'run', id: session.id, command: 'printf "run-ok\\n"; exit_code_test() { return 3; }; exit_code_test' })
  assert.equal(result.exitCode, 3)
  assert.equal(result.outputTail.trim(), 'run-ok', 'the output only, without the next prompt')
})

test('reports processes, memory and the foreground process', { timeout: 15000 }, async () => {
  const session = await newSession()
  await client.request({ t: 'input', id: session.id, data: 'sleep 30\r' })
  await waitFor(() => events.some((e) => e.t === 'command-start' && e.id === session.id))
  await new Promise((r) => setTimeout(r, 200))
  const stats = await client.request({ t: 'stats', id: session.id })
  assert.ok(stats.processes.some((p) => p.name === 'sleep'))
  assert.equal(stats.foreground.name, 'sleep')
  assert.ok(stats.memory > 0)
  await client.request({ t: 'input', id: session.id, data: '\x03' })
})

test('without shell integration, the folder follows cd (RFC 0003)', { timeout: 15000 }, async () => {
  const session = await client.request({ t: 'create', options: { cols: 100, rows: 30, cwd: process.env.HOME, integration: false } })
  await client.request({ t: 'attach', id: session.id })
  await new Promise((r) => setTimeout(r, 500))
  await client.request({ t: 'input', id: session.id, data: `cd ${root}\r` })
  let stats
  for (let i = 0; i < 40; i++) {
    stats = await client.request({ t: 'stats', id: session.id })
    if (stats.cwd === root) break
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.equal(stats.cwd, root)
  await client.request({ t: 'kill', id: session.id })
})

test('reattaching returns the scrollback; killing ends the session', { timeout: 15000 }, async () => {
  const session = await newSession()
  await client.request({ t: 'input', id: session.id, data: 'echo keep-me\r' })
  await waitFor(() => commandsFor(session.id).length >= 1)
  const second = new HostClient()
  await second.connect({ spawnIfMissing: false })
  const attached = await second.request({ t: 'attach', id: session.id })
  assert.ok(attached.snapshot.includes('keep-me'))
  second.close()
  await client.request({ t: 'kill', id: session.id })
  await waitFor(() => events.some((e) => e.t === 'exit' && e.id === session.id))
})

test('a command cannot be run over one that is still running', { timeout: 15000 }, async () => {
  const session = await newSession()
  await client.request({ t: 'input', id: session.id, data: 'sleep 5\r' })
  await waitFor(() => host.sessions.get(session.id)?.current)
  await assert.rejects(client.request({ t: 'run', id: session.id, command: 'git status' }), /still running/)
  await client.request({ t: 'input', id: session.id, data: '\x03' })
})

test('profiles: an SSH profile runs ssh with the destination after "--"; a shell profile runs its own program', { timeout: 15000 }, async () => {
  // a stand-in for ssh that prints what it was given and waits
  const bin = path.join(root, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'ssh'), '#!/bin/sh\necho "fake-ssh $*"\nsleep 30\n', { mode: 0o755 })
  const savedPath = process.env.PATH
  process.env.PATH = `${bin}:${savedPath}`
  try {
    const profile = { id: 'p-build', name: 'build', kind: 'ssh', host: 'build.example.com', user: 'ada', port: 2222, identityFile: '~/.ssh/id_test' }
    const ssh = await client.request({ t: 'create', options: { cols: 100, rows: 30, profile } })
    assert.equal(ssh.ssh, 'ada@build.example.com')
    assert.equal(ssh.profile, 'build')
    assert.equal(ssh.integrated, false)
    await waitFor(() => host.sessions.get(ssh.id)?.scrollback.join('').includes('fake-ssh'))
    const line = host.sessions.get(ssh.id).scrollback.join('')
    assert.match(line, new RegExp(`fake-ssh -p 2222 -i ${path.join(process.env.HOME, '.ssh/id_test')} -- ada@build.example.com`))
    await client.request({ t: 'kill', id: ssh.id })

    // a host that looks like an option is refused before anything starts
    await assert.rejects(client.request({ t: 'create', options: { profile: { ...profile, host: '-oProxyCommand=id' } } }), /host name/)

    const shell = await client.request({ t: 'create', options: { cols: 100, rows: 30, profile: { id: 'p-sh', name: 'plain sh', kind: 'shell', shell: '/bin/sh', args: ['-c', 'echo profile-$((20+1)); sleep 30'] } } })
    assert.equal(shell.shell, 'sh')
    await waitFor(() => host.sessions.get(shell.id)?.scrollback.join('').includes('profile-21'))
    await client.request({ t: 'kill', id: shell.id })
  } finally {
    process.env.PATH = savedPath
  }
})

test('a paste larger than the socket buffer is sent, not reported as a lost connection', { timeout: 15000 }, async () => {
  const session = await newSession()
  const written = []
  // kept away from the real shell for good: half a megabyte on its line would clog it
  host.sessions.get(session.id).write = (data) => written.push(data)
  await client.request({ t: 'input', id: session.id, data: 'x'.repeat(500000) })
  assert.equal(written.join('').length, 500000)
})

test('panes hear when the device in control leaves', { timeout: 15000 }, async () => {
  const session = await newSession()
  const tablet = { id: 'remote-test', kind: 'remote', send: () => {} }
  host.addClient(tablet)
  await host.handle(tablet, { t: 'take', id: session.id })
  const controls = () => events.filter((e) => e.t === 'control' && e.id === session.id)
  await waitFor(() => controls().at(-1)?.kind === 'remote')
  host.removeClient(tablet)
  await waitFor(() => controls().at(-1)?.controller === null)
})
