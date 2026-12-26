// MCP client (RFC 0008): connects to the MCP servers the person added in Settings (local by stdio, remote by HTTP) and
// offers their tools to the assistant and agents. Each tool call asks first unless the tool is in the allowed list.
// Environment values a server needs (API tokens) come from the keychain as mcp.<server>.<NAME> (RFC 0010).
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport, getDefaultEnvironment } = require('@modelcontextprotocol/sdk/client/stdio.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')

const SEPARATOR = '__'

function toolName(server, tool) {
  return `mcp${SEPARATOR}${server}${SEPARATOR}${tool}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
}

class McpManager {
  // getExtraTools and callExtra: tools that VS Code extensions offer the assistant (RFC 0011); they are asked for like
  // MCP tools, under the server name "extension"
  constructor({ getServers, getSecret, getExtraTools = async () => [], callExtra = async () => { throw new Error('No extension offers that tool.') } }) {
    this.getServers = getServers
    this.getSecret = getSecret
    this.getExtraTools = getExtraTools
    this.callExtra = callExtra
    this.connections = new Map() // name -> { config, client, tools, error }
  }

  key(config) {
    return JSON.stringify([config.command, config.args, config.url, config.envKeys, config.env])
  }

  async connect(config) {
    const existing = this.connections.get(config.name)
    if (existing && existing.key === this.key(config) && (existing.client || existing.error)) return existing
    if (existing?.client) await existing.client.close().catch(() => {})
    const entry = { key: this.key(config), config, client: null, tools: [], error: null }
    this.connections.set(config.name, entry)
    try {
      let transport
      if (config.url) {
        transport = new StreamableHTTPClientTransport(new URL(config.url))
      } else {
        // values an extension's MCP server definition carries (RFC 0011); the person's own come from the keychain
        const env = { ...getDefaultEnvironment(), ...(config.env || {}) }
        for (const name of config.envKeys || []) {
          const value = await this.getSecret(`mcp.${config.name}.${name}`)
          if (value) env[name] = value
        }
        transport = new StdioClientTransport({ command: config.command, args: config.args || [], env, stderr: 'ignore' })
      }
      const client = new Client({ name: 'eloterm', version: '0.1.0' })
      await withTimeout(client.connect(transport), 15000, 'The MCP server did not answer in time.')
      const listed = await withTimeout(client.listTools(), 15000, 'The MCP server did not list its tools in time.')
      entry.client = client
      entry.tools = listed.tools || []
    } catch (error) {
      entry.error = error.message || String(error)
    }
    return entry
  }

  async refresh() {
    const servers = (this.getServers() || []).filter((s) => s.enabled)
    const names = new Set(servers.map((s) => s.name))
    for (const [name, entry] of this.connections) {
      if (!names.has(name)) {
        await entry.client?.close().catch(() => {})
        this.connections.delete(name)
      }
    }
    await Promise.all(servers.map((s) => this.connect(s)))
  }

  async status() {
    await this.refresh()
    return (this.getServers() || []).map((s) => {
      const entry = this.connections.get(s.name)
      if (!s.enabled || !entry) return { name: s.name, connected: false, tools: [] }
      return { name: s.name, connected: Boolean(entry.client), tools: entry.tools.map((t) => t.name), ...(entry.error ? { error: entry.error } : {}) }
    })
  }

  // Tools in the provider layer's shape, named mcp__<server>__<tool>.
  async tools() {
    await this.refresh()
    const out = []
    for (const [server, entry] of this.connections) {
      if (!entry.client) continue
      for (const tool of entry.tools) {
        out.push({
          name: toolName(server, tool.name),
          description: `[MCP server ${server}] ${tool.description || tool.name}`.slice(0, 1000),
          input_schema: tool.inputSchema || { type: 'object', properties: {} },
          mcp: { server, tool: tool.name },
        })
      }
    }
    for (const tool of await this.getExtraTools().catch(() => [])) {
      out.push({
        name: `ext${SEPARATOR}${tool.name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64),
        description: `[Extension ${tool.extension}] ${tool.description || tool.name}`.slice(0, 1000),
        input_schema: tool.inputSchema || { type: 'object', properties: {} },
        mcp: { server: 'extension', tool: tool.name },
      })
    }
    return out
  }

  async call(server, tool, input) {
    if (server === 'extension') return this.callExtra(tool, input)
    const entry = this.connections.get(server)
    if (!entry?.client) throw new Error(`The MCP server ${server} is not connected.`)
    const result = await withTimeout(entry.client.callTool({ name: tool, arguments: input || {} }), 120000, 'The MCP tool did not finish in time.')
    const text = (result.content || [])
      .map((c) => (c.type === 'text' ? c.text : c.type === 'resource' ? c.resource?.text || '' : `[${c.type}]`))
      .join('\n')
    return { text: text.slice(0, 30000), isError: Boolean(result.isError) }
  }

  async close() {
    for (const entry of this.connections.values()) await entry.client?.close().catch(() => {})
    this.connections.clear()
  }
}

function withTimeout(promise, ms, message) {
  let timer
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ])
}

module.exports = { McpManager, toolName }
