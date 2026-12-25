// Where Orbit Terminal keeps its files: XDG folders on Linux, Application Support on macOS, AppData on Windows
// (RFC 0002). Tests point these at temporary folders through ORBIT_CONFIG_DIR, ORBIT_DATA_DIR and ORBIT_RUNTIME_DIR.
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')

const home = os.homedir()

// The folder each system expects for an app's own files, when no XDG folder or override says otherwise.
function systemDir(kind, platform = process.platform, env = process.env) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Orbit Terminal')
  if (platform === 'win32') return path.join(kind === 'config' ? env.APPDATA || path.join(home, 'AppData', 'Roaming') : env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Orbit Terminal')
  return kind === 'config'
    ? path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orbit-terminal')
    : path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'orbit-terminal')
}

function configDir() {
  return process.env.ORBIT_CONFIG_DIR || systemDir('config')
}

function dataDir() {
  return process.env.ORBIT_DATA_DIR || systemDir('data')
}

function runtimeDir() {
  if (process.env.ORBIT_RUNTIME_DIR) return process.env.ORBIT_RUNTIME_DIR
  if (process.env.XDG_RUNTIME_DIR) return path.join(process.env.XDG_RUNTIME_DIR, 'orbit-terminal')
  return path.join(dataDir(), 'run')
}

// Folders are created private to the person (0700): the host socket and the databases live here.
function ensure(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

// The host listens on a Unix socket in the runtime folder; Windows has named pipes instead, one per runtime folder.
function socketPath(platform = process.platform) {
  if (platform === 'win32') {
    const id = require('node:crypto').createHash('sha256').update(runtimeDir()).digest('hex').slice(0, 16)
    return `\\\\.\\pipe\\orbit-terminal-${id}`
  }
  return path.join(ensure(runtimeDir()), 'host.sock')
}

module.exports = {
  systemDir,
  socketPath,
  configDir,
  dataDir,
  runtimeDir,
  ensure,
  historyDb: () => path.join(ensure(dataDir()), 'history.sqlite'),
  settingsFile: () => path.join(ensure(configDir()), 'settings.json'),
  hostConfigFile: () => path.join(ensure(dataDir()), 'host-config.json'),
  agentLog: () => path.join(ensure(dataDir()), 'agent-log.jsonl'),
  skillsDir: () => path.join(configDir(), 'skills'),
}
