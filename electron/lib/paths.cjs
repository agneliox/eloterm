// Where Orbit Terminal keeps its files (XDG folders on Linux). Tests point these at temporary folders
// through ORBIT_CONFIG_DIR, ORBIT_DATA_DIR and ORBIT_RUNTIME_DIR.
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')

const home = os.homedir()

function configDir() {
  return process.env.ORBIT_CONFIG_DIR
    || path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'orbit-terminal')
}

function dataDir() {
  return process.env.ORBIT_DATA_DIR
    || path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'orbit-terminal')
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

module.exports = {
  configDir,
  dataDir,
  runtimeDir,
  ensure,
  socketPath: () => path.join(ensure(runtimeDir()), 'host.sock'),
  historyDb: () => path.join(ensure(dataDir()), 'history.sqlite'),
  settingsFile: () => path.join(ensure(configDir()), 'settings.json'),
  hostConfigFile: () => path.join(ensure(dataDir()), 'host-config.json'),
  agentLog: () => path.join(ensure(dataDir()), 'agent-log.jsonl'),
  skillsDir: () => path.join(configDir(), 'skills'),
}
