// The app was called Orbit Terminal until 26 December 2026 (RFC 0001). Settings made under the old name keep working:
// ORBIT_* environment variables stand in for ELOTERM_* ones that are not set, and folders made by the old name are
// moved to the new ones the first time Eloterm starts (only when nothing exists under the new name yet).
const fs = require('node:fs')

function adoptOldEnv(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('ORBIT_')) continue
    const name = `ELOTERM_${key.slice('ORBIT_'.length)}`
    if (env[name] === undefined) env[name] = value
  }
  return env
}

// pairs: [oldPath, newPath]; returns the pairs that were moved
function adoptOldFolders(pairs) {
  const moved = []
  for (const [from, to] of pairs) {
    try {
      if (fs.existsSync(from) && !fs.existsSync(to)) {
        fs.renameSync(from, to)
        moved.push([from, to])
      }
    } catch {
      // a folder that cannot be moved (another disk, permissions) is left alone; Eloterm starts fresh
    }
  }
  return moved
}

adoptOldEnv()

module.exports = { adoptOldEnv, adoptOldFolders }
