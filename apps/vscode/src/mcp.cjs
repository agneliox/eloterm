// Eloterm's MCP servers for VS Code's AI (RFC 0012, RFC 0008): Eloterm's own MCP server (the person's terminals, with
// the approval rules of RFC 0008) when the Eloterm app is installed, and the stdio MCP servers the person added in the
// desktop app's settings that need no secret. Servers whose values live in the keychain are left to the app, so no
// secret is copied into VS Code (RFC 0010).
const fs = require('node:fs')
const path = require('node:path')
const paths = require('../../../electron/lib/paths.cjs')

// Where the Eloterm app is installed, by system; null when it is not.
function appProgram(platform = process.platform, exists = fs.existsSync) {
  const candidates = {
    linux: ['/opt/Eloterm/eloterm', '/usr/bin/eloterm'],
    darwin: ['/Applications/Eloterm.app/Contents/MacOS/Eloterm'],
    win32: [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Eloterm', 'Eloterm.exe')],
  }[platform] || []
  return candidates.find((file) => exists(file)) ?? null
}

function definitions({ vscode, program = appProgram(), settingsFile = paths.settingsFile() }) {
  const list = []
  if (program) {
    const resources = process.platform === 'darwin' ? path.join(path.dirname(program), '..', 'Resources') : path.join(path.dirname(fs.realpathSync(program)), 'resources')
    list.push(new vscode.McpStdioServerDefinition('Eloterm terminals', program, [path.join(resources, 'app.asar', 'electron', 'mcp-server.cjs')], { ELECTRON_RUN_AS_NODE: '1' }))
  }
  let servers = []
  try {
    servers = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).ai?.mcpServers ?? []
  } catch {
    // no desktop settings
  }
  for (const s of servers) {
    if (!s?.enabled || !s.command || s.url || (s.envKeys && s.envKeys.length)) continue
    list.push(new vscode.McpStdioServerDefinition(`Eloterm: ${s.name}`, String(s.command), (s.args || []).map(String), {}))
  }
  return list
}

function registerMcp({ vscode, context }) {
  if (!vscode.lm.registerMcpServerDefinitionProvider) return
  const changed = new vscode.EventEmitter()
  context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider('eloterm.mcp', {
    onDidChangeMcpServerDefinitions: changed.event,
    provideMcpServerDefinitions: async () => definitions({ vscode }),
  }))
}

module.exports = { registerMcp, definitions, appProgram }
