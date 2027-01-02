// Eloterm as an MCP server (RFC 0008), end to end: a real MCP client starts electron/mcp-server.cjs over stdio; the server
// talks to a real Eloterm host with Bash on a pseudo-terminal. Off by default; the agent waits for the person to allow it;
// then it lists terminals (never private ones), reads output with secrets masked, opens a terminal and puts a command on
// the line, which does not run. Run under Electron's Node (npm run test:host), because node-pty is built for Electron.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tempDirs, waitFor } = require('./helpers.cjs')

const root = tempDirs('agents')
process.env.HOME = path.join(root, 'home')
fs.mkdirSync(process.env.HOME, { recursive: true })
process.env.SHELL = '/bin/bash'
process.env.ELOTERM_HOST_IDLE_MS = '600000'

const paths = require('../electron/lib/paths.cjs')
const { Host, serveLocal } = require('../electron/host/host.cjs')
const { HostClient } = require('../electron/lib/host-client.cjs')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')

const host = new Host()
serveLocal(host, paths.socketPath())
const window = new HostClient() // stands in for the Eloterm window
const windowEvents = []
window.on('event', (e) => windowEvents.push(e))
const agents = []

function agent(name) {
  const client = new Client({ name, version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, '..', 'electron', 'mcp-server.cjs')],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stderr: 'ignore',
  })
  agents.push(client)
  return client.connect(transport).then(() => client)
}

const textOf = (result) => result.content.map((c) => c.text).join('')

test.after(async () => {
  for (const a of agents) await a.close().catch(() => {})
  window.close()
  for (const s of host.sessions.values()) s.kill()
  await waitFor(() => host.sessions.size === 0).catch(() => {})
  host.server.close()
  clearTimeout(host.idleTimer)
  host.history.close()
})

test('outside agents: off by default, allowed per agent, read and propose but never run', { timeout: 40000 }, async () => {
  await window.connect({ spawnIfMissing: false })
  const shell = await window.request({ t: 'create', options: { name: 'work', cols: 100, rows: 30, cwd: process.env.HOME } })
  const secret = await window.request({ t: 'create', options: { name: 'diary', private: true, cols: 100, rows: 30, cwd: process.env.HOME } })
  await waitFor(() => host.sessions.get(shell.id).scrollback.join('').includes('\x1b]133;A'))
  await window.request({ t: 'run', id: shell.id, command: 'echo "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 done"' })

  const claude = await agent('claude-code')
  const tools = (await claude.listTools()).tools.map((t) => t.name).sort()
  assert.deepEqual(tools, ['list_terminals', 'open_terminal', 'propose_command', 'read_terminal'])

  // off by default
  const off = await claude.callTool({ name: 'list_terminals', arguments: {} })
  assert.equal(off.isError, true)
  assert.match(textOf(off), /does not let outside agents in/)

  // on: the agent waits until the person answers in the window; Deny refuses it
  await window.request({ t: 'agents:configure', enabled: true })
  const denied = claude.callTool({ name: 'list_terminals', arguments: {} })
  await waitFor(() => windowEvents.some((e) => e.t === 'agents' && e.status.pending.includes('claude-code')))
  await window.request({ t: 'agents:deny', name: 'claude-code' })
  assert.match(textOf(await denied), /declined/)

  // Allow lets it in, and the name is remembered
  const allowed = claude.callTool({ name: 'list_terminals', arguments: {} })
  await waitFor(() => host.agents.pending.has('claude-code'))
  await window.request({ t: 'agents:approve', name: 'claude-code' })
  const list = JSON.parse(textOf(await allowed))
  assert.deepEqual(list.map((s) => s.name), ['work'], 'private tabs are not shown')
  assert.equal((await window.request({ t: 'agents:status' })).approved[0], 'claude-code')

  // reading: secrets masked; private tabs refused
  const read = textOf(await claude.callTool({ name: 'read_terminal', arguments: { id: shell.id, lines: 20 } }))
  assert.match(read, /token .* done/)
  assert.ok(!read.includes('ghp_abcdef'), 'secrets are masked')
  const hidden = await claude.callTool({ name: 'read_terminal', arguments: { id: secret.id } })
  assert.equal(hidden.isError, true)

  // proposing puts the command on the line and does not run it
  const before = host.history.search({ sessionId: shell.id }).length
  const proposed = await claude.callTool({ name: 'propose_command', arguments: { id: shell.id, command: 'touch proposed-file' } })
  assert.match(textOf(proposed), /on the line/)
  await new Promise((r) => setTimeout(r, 600))
  assert.ok(!fs.existsSync(path.join(process.env.HOME, 'proposed-file')), 'nothing ran')
  assert.equal(host.history.search({ sessionId: shell.id }).length, before)
  assert.ok(host.sessions.get(shell.id).snapshot().includes('touch proposed-file'), 'the command is on the line')
  const sneaky = await claude.callTool({ name: 'propose_command', arguments: { id: shell.id, command: 'ls\rrm -rf ~' } })
  assert.equal(sneaky.isError, true, 'no control characters, so nothing can press Enter')
  await window.request({ t: 'input', id: shell.id, data: '\x05\x15' }) // the person clears the line

  // opening a terminal gives the window a new session named after the agent
  const opened = JSON.parse(textOf(await claude.callTool({ name: 'open_terminal', arguments: { name: 'tests', cwd: process.env.HOME } })))
  assert.equal(opened.name, 'claude-code: tests')
  assert.ok(host.sessions.has(opened.id))

  // the agent never gets the event stream (command text, folders)
  const agentClient = [...host.clients].find((c) => c.kind === 'agent')
  assert.equal(agentClient.agent, 'claude-code')
  assert.ok(windowEvents.length > 0)

  // only the window can do window things: an agent client is refused anything outside its list
  await assert.rejects(host.handle(agentClient, { t: 'run', id: shell.id, command: 'id' }), /cannot do that/)
  await assert.rejects(host.handle(agentClient, { t: 'input', id: shell.id, data: 'x' }), /cannot do that/)
  await assert.rejects(host.handle(agentClient, { t: 'agents:approve', name: 'other' }), /cannot do that/)

  // removing the agent disconnects it; the next call asks again
  await window.request({ t: 'agents:revoke', name: 'claude-code' })
  await waitFor(() => ![...host.clients].some((c) => c.kind === 'agent'))
  const ask = async () => {
    const answer = await claude.callTool({ name: 'list_terminals', arguments: {} })
    // a call made before the server saw its connection close gets that as an error, and the agent calls again
    return /closed the connection|Not connected/.test(textOf(answer)) ? ask() : answer
  }
  const again = ask()
  await waitFor(() => host.agents.pending.has('claude-code'))
  await window.request({ t: 'agents:configure', enabled: false })
  assert.equal((await again).isError, true)
})
