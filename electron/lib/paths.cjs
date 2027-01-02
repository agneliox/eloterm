// Where Eloterm keeps its files: XDG folders on Linux, Application Support on macOS, AppData on Windows
// (RFC 0002). Tests point these at temporary folders through ELOTERM_CONFIG_DIR, ELOTERM_DATA_DIR and ELOTERM_RUNTIME_DIR.
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')

const home = os.homedir()

// The folder each system expects for an app's own files, when no XDG folder or override says otherwise.
function systemDir(kind, platform = process.platform, env = process.env) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Eloterm')
  if (platform === 'win32') return path.join(kind === 'config' ? env.APPDATA || path.join(home, 'AppData', 'Roaming') : env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Eloterm')
  return kind === 'config'
    ? path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'eloterm')
    : path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'eloterm')
}

// The folders of the app's old name, Orbit Terminal (RFC 0001), moved to the new ones on first start.
function oldDirs(platform = process.platform, env = process.env) {
  const rename = (dir) => (platform === 'darwin' || platform === 'win32' ? dir.replace(/Eloterm$/, 'Orbit Terminal') : dir.replace(/eloterm$/, 'orbit-terminal'))
  const pairs = []
  if (!env.ELOTERM_CONFIG_DIR) pairs.push([rename(systemDir('config', platform, env)), systemDir('config', platform, env)])
  if (!env.ELOTERM_DATA_DIR && !(platform === 'darwin')) pairs.push([rename(systemDir('data', platform, env)), systemDir('data', platform, env)])
  return pairs
}

function adoptOldFolders() {
  return require('./legacy.cjs').adoptOldFolders(oldDirs())
}

function configDir() {
  return process.env.ELOTERM_CONFIG_DIR || systemDir('config')
}

function dataDir() {
  return process.env.ELOTERM_DATA_DIR || systemDir('data')
}

// Agents' copies of repositories (RFC 0008), beside the data folder and not in it: a sandboxed agent works in its copy,
// and must not see Eloterm's data.
function worktreesDir() {
  return `${dataDir().replace(/[\\/]+$/, '')}-worktrees`
}

// Recordings of terminals (RFC 0015).
function recordingsDir() {
  return path.join(dataDir(), 'recordings')
}

function runtimeDir() {
  if (process.env.ELOTERM_RUNTIME_DIR) return process.env.ELOTERM_RUNTIME_DIR
  if (process.env.XDG_RUNTIME_DIR) return path.join(process.env.XDG_RUNTIME_DIR, 'eloterm')
  return path.join(dataDir(), 'run')
}

// A file other programs open (a shell reading its start-up script) must not be inside the app's archive: Electron reads
// app.asar like a folder, bash and the others cannot. The files they need are packaged unpacked next to it, in
// app.asar.unpacked (package.json asarUnpack, RFC 0002).
function unpacked(file) {
  return file.replace(/([\\/])app\.asar(?=[\\/])/, '$1app.asar.unpacked')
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
    return `\\\\.\\pipe\\eloterm-${id}`
  }
  return path.join(ensure(runtimeDir()), 'host.sock')
}

module.exports = {
  recordingsDir,
  systemDir,
  unpacked,
  oldDirs,
  adoptOldFolders,
  socketPath,
  configDir,
  dataDir,
  worktreesDir,
  runtimeDir,
  ensure,
  historyDb: () => path.join(ensure(dataDir()), 'history.sqlite'),
  settingsFile: () => path.join(ensure(configDir()), 'settings.json'),
  hostConfigFile: () => path.join(ensure(dataDir()), 'host-config.json'),
  agentLog: () => path.join(ensure(dataDir()), 'agent-log.jsonl'),
  skillsDir: () => path.join(configDir(), 'skills'),
}
