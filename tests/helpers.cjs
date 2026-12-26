// Shared test helpers: private temporary folders for config, data and the host socket.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function tempDirs(label) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `eloterm-${label}-`))
  process.env.ELOTERM_CONFIG_DIR = path.join(root, 'config')
  process.env.ELOTERM_DATA_DIR = path.join(root, 'data')
  process.env.ELOTERM_RUNTIME_DIR = path.join(root, 'run')
  return root
}

function waitFor(predicate, timeoutMs = 8000, intervalMs = 25) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      let value
      try {
        value = predicate()
      } catch (error) {
        reject(error)
        return
      }
      if (value) resolve(value)
      else if (Date.now() - started > timeoutMs) reject(new Error('Timed out waiting'))
      else setTimeout(tick, intervalMs)
    }
    tick()
  })
}

module.exports = { tempDirs, waitFor }
