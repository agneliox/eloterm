#!/usr/bin/env node
// Eloterm as an MCP server (RFC 0008). An outside agent (Claude Code, Codex, any MCP client) starts this over stdio; it
// talks to the running Eloterm host, which asks the person to allow the agent the first time and enforces the limits:
// list terminals, read recent output (secrets masked), open a terminal, put a command on the line. Nothing is ever run
// or typed for the agent, and private tabs stay invisible (RFC 0010). Needs no native modules, so plain Node or
// Electron with ELECTRON_RUN_AS_NODE=1 both work.
require('./lib/legacy.cjs') // ORBIT_* settings from before the rename (RFC 0001)
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { z } = require('zod')
const { HostClient } = require('./lib/host-client.cjs')

const server = new McpServer({ name: 'eloterm', version: '0.1.0' }, {
  instructions: 'Tools for the terminals open in Eloterm on this machine. You can read what a terminal shows and put a command on its line, but the person decides whether to run it: nothing runs until they press Enter. Private tabs are not visible.',
})

let host = null
let connecting = null
function connect() {
  // calls that arrive together share one connection and one approval request
  connecting ??= open().finally(() => {
    connecting = null
  })
  return host ? Promise.resolve(host) : connecting
}

async function open() {
  const client = new HostClient()
  try {
    await client.connect({ spawnIfMissing: false, attempts: 3 })
  } catch {
    throw new Error('Eloterm is not running on this machine. Open it and try again.')
  }
  client.on('disconnect', () => {
    if (host === client) host = null
  })
  const agent = server.server.getClientVersion()?.name || process.env.ELOTERM_AGENT_NAME || 'unnamed agent'
  try {
    await client.request({ t: 'agent:hello', agent }) // waits until the person allows or declines in the window
  } catch (error) {
    client.close() // a declined or unanswered agent starts afresh next time
    throw error
  }
  host = client
  return client
}

async function call(message) {
  const client = await connect()
  return client.request(message)
}

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const safely = (fn) => async (args) => {
  try {
    return await fn(args)
  } catch (error) {
    return { ...text(error.message), isError: true }
  }
}

server.registerTool('list_terminals', {
  description: 'List the terminals open in Eloterm (private tabs are not shown): id, name, folder, shell, and whether a command is running.',
  annotations: { readOnlyHint: true },
}, safely(async () => text(await call({ t: 'list' }))))

server.registerTool('read_terminal', {
  description: 'Read the last lines a terminal shows, as plain text. Secrets are masked.',
  inputSchema: { id: z.string().describe('Terminal id from list_terminals'), lines: z.number().int().min(1).max(500).optional().describe('How many lines, 60 by default') },
  annotations: { readOnlyHint: true },
}, safely(async ({ id, lines }) => text(await call({ t: 'agent:read', id, lines }))))

server.registerTool('open_terminal', {
  description: 'Open a new terminal tab in Eloterm, optionally in a folder. Returns its id.',
  inputSchema: { name: z.string().max(60).optional().describe('Tab title'), cwd: z.string().optional().describe('Absolute folder to start in') },
}, safely(async ({ name, cwd }) => text(await call({ t: 'agent:open', name, cwd }))))

server.registerTool('propose_command', {
  description: 'Put a one-line command on a terminal\'s command line without running it. The person reads it and decides whether to press Enter. Fails while a command is running in that terminal.',
  inputSchema: { id: z.string().describe('Terminal id from list_terminals'), command: z.string().min(1).max(4000).describe('One line, no newlines') },
}, safely(async ({ id, command }) => text(await call({ t: 'agent:propose', id, command }))))

server.connect(new StdioServerTransport()).catch((error) => {
  process.stderr.write(`eloterm mcp server: ${error.message}\n`)
  process.exit(1)
})
