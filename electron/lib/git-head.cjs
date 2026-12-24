// Fast, read-only lookup of the current git branch for a folder (no git process), used to tag
// history entries with their branch (RFC 0006). Full git status lives in git.cjs (RFC 0007).
const fs = require('node:fs')
const path = require('node:path')

function findGitDir(start) {
  let dir = start
  for (let i = 0; i < 64 && dir; i += 1) {
    const candidate = path.join(dir, '.git')
    try {
      const stat = fs.statSync(candidate)
      if (stat.isDirectory()) return candidate
      if (stat.isFile()) {
        const match = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(candidate, 'utf8'))
        if (match) return path.resolve(dir, match[1].trim())
      }
    } catch {
      // not here; go up
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

function currentBranch(cwd) {
  if (!cwd) return null
  const gitDir = findGitDir(cwd)
  if (!gitDir) return null
  try {
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim()
    const match = /^ref: refs\/heads\/(.+)$/.exec(head)
    return match ? match[1] : head.slice(0, 7)
  } catch {
    return null
  }
}

module.exports = { currentBranch, findGitDir }
