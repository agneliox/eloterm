// Importing the shell's own history into Eloterm's (RFC 0006): ~/.bash_history (with or without timestamps),
// ~/.zsh_history (plain or extended) and Fish's fish_history. Run once on request; nothing is read otherwise.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function sources(home = os.homedir(), env = process.env) {
  const dataHome = env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  const candidates = [
    { shell: 'bash', path: env.HISTFILE && /bash/.test(env.SHELL || '') ? env.HISTFILE : path.join(home, '.bash_history') },
    { shell: 'zsh', path: path.join(env.ZDOTDIR || home, '.zsh_history') },
    { shell: 'zsh', path: path.join(home, '.histfile') },
    { shell: 'fish', path: path.join(dataHome, 'fish', 'fish_history') },
  ]
  const seen = new Set()
  return candidates.filter((c) => {
    if (seen.has(c.path)) return false
    seen.add(c.path)
    try {
      return fs.statSync(c.path).isFile()
    } catch {
      return false
    }
  })
}

// Returns [{ command, startedAt }] oldest first. Lines without a time get the file's time, spaced 1 ms apart.
function parse(shell, text, fileTime = Date.now()) {
  const out = []
  if (shell === 'fish') {
    let current = null
    for (const line of text.split('\n')) {
      const cmd = line.match(/^- cmd: (.*)$/)
      if (cmd) {
        if (current) out.push(current)
        current = { command: cmd[1].replace(/\\(\\|n)/g, (_, c) => (c === 'n' ? '\n' : '\\')), startedAt: null }
        continue
      }
      const when = line.match(/^ {2}when: (\d+)/)
      if (when && current) current.startedAt = Number(when[1]) * 1000
    }
    if (current) out.push(current)
  } else if (shell === 'zsh') {
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i]
      while (line.endsWith('\\') && i + 1 < lines.length) line = `${line.slice(0, -1)}\n${lines[++i]}`
      const extended = line.match(/^: (\d+):\d+;([\s\S]*)$/)
      if (extended) out.push({ command: extended[2], startedAt: Number(extended[1]) * 1000 })
      else out.push({ command: line, startedAt: null })
    }
  } else {
    let stamp = null
    for (const line of text.split('\n')) {
      const time = line.match(/^#(\d{9,11})$/)
      if (time) {
        stamp = Number(time[1]) * 1000
        continue
      }
      out.push({ command: line, startedAt: stamp })
      stamp = null
    }
  }
  const kept = out.filter((e) => e.command.trim() && !e.command.startsWith(' '))
  return kept.map((e, i) => ({ command: e.command, startedAt: e.startedAt ?? fileTime - (kept.length - i) }))
}

module.exports = { sources, parse }
