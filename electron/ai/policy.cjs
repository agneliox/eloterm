// Decides whether an agent's command may run without asking (RFC 0008, RFC 0010).
//
// Modes: 'ask' (every command asks), 'safe' (read-only commands run, everything else asks) and 'folder' (anything runs
// inside the chosen folder). In every mode, commands that delete, overwrite, push, use sudo or reach the network outside
// the allowed list always ask. When in doubt the answer is "ask": a wrong "ask" costs a click, a wrong "run" can cost
// the person's files.
const path = require('node:path')
const os = require('node:os')

const READ_ONLY = new Set([
  'ls', 'cat', 'head', 'tail', 'less', 'pwd', 'echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'wc', 'sort', 'uniq',
  'cut', 'tr', 'diff', 'cmp', 'stat', 'file', 'du', 'df', 'tree', 'which', 'type', 'whoami', 'id', 'date', 'uname',
  'basename', 'dirname', 'realpath', 'readlink', 'true', 'false', 'test', 'jq', 'column', 'nl', 'md5sum', 'sha256sum',
  'ps', 'free', 'uptime', 'hostname', 'lsblk', 'node', 'python3', 'python',
])
// Interpreters are only read-only with a version or help flag.
const INTERPRETERS = new Set(['node', 'python3', 'python'])
const GIT_READ_ONLY = new Set(['status', 'log', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'ls-files', 'blame', 'describe', 'tag', 'shortlog', 'reflog'])

const NETWORK = new Set(['curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet', 'ftp', 'http', 'https'])
const DESTRUCTIVE = new Set(['rm', 'rmdir', 'shred', 'dd', 'mkfs', 'fdisk', 'parted', 'truncate', 'kill', 'killall', 'pkill', 'reboot', 'shutdown', 'halt', 'poweroff', 'chown', 'chgrp', 'crontab'])
const ELEVATE = new Set(['sudo', 'su', 'doas', 'pkexec'])

// Splits a command line into simple commands at ; && || | and newlines, keeping quoted text together.
function splitCommands(line) {
  const parts = []
  let current = ''
  let quote = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      current += c
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"' && i + 1 < line.length) current += line[++i]
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      current += c
    } else if (c === ';' || c === '\n' || c === '|' || c === '&') {
      if (c === '&' && line[i + 1] !== '&' && line[i - 1] !== '&') current += c // a lone & (background) stays visible
      else {
        if (current.trim()) parts.push(current.trim())
        current = ''
        if ((c === '|' || c === '&') && line[i + 1] === c) i++
      }
    } else current += c
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

function words(simple) {
  const out = []
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g
  let m
  while ((m = re.exec(simple))) out.push(m[1] ?? m[2] ?? m[3])
  // leading VAR=value assignments are not the program
  while (out.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0])) out.shift()
  return out
}

function hostsIn(simple) {
  const hosts = []
  for (const m of simple.matchAll(/\b(?:https?|ftp|ssh|git):\/\/([^/\s:'"]+)/g)) hosts.push(m[1].toLowerCase())
  for (const m of simple.matchAll(/\b[\w.-]+@([\w.-]+\.[a-z]{2,})(?::|\s|$)/gi)) hosts.push(m[1].toLowerCase())
  return hosts
}

function hostAllowed(host, allow) {
  return allow.some((a) => {
    const entry = String(a).toLowerCase().trim()
    return entry && (host === entry || host.endsWith(`.${entry}`))
  })
}

function expandHome(p) {
  return p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p
}

function inside(child, parent) {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

// Returns { decision: 'run' } or { decision: 'ask', reason }.
function classify(command, { mode = 'ask', cwd, folder, networkAllow = [], allowedPrograms = new Set() } = {}) {
  const line = String(command || '').trim()
  if (!line) return { decision: 'ask', reason: 'Empty command.' }

  // Always-ask rules, checked first so no mode can skip them.
  if (/\$\(|`|<\(|>\(/.test(line)) return { decision: 'ask', reason: 'Runs a command inside another command.' }
  const unquoted = line.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""')
  for (const m of unquoted.matchAll(/\d*>{1,2}\|?(&\d+|&-|\s*([^\s;&|]+))/g)) {
    if (m[1].startsWith('&') || m[2] === '/dev/null') continue
    return { decision: 'ask', reason: 'Writes to a file (overwrites or appends).' }
  }
  const simples = splitCommands(line)
  let allReadOnly = true
  let allAllowed = simples.length > 0
  for (const simple of simples) {
    const w = words(simple)
    if (!w.length) continue
    const program = path.basename(w[0])
    const args = w.slice(1)
    if (ELEVATE.has(program)) return { decision: 'ask', reason: 'Uses administrator rights.' }
    if (DESTRUCTIVE.has(program)) return { decision: 'ask', reason: `Deletes or changes things that are hard to undo (${program}).` }
    if (program === 'mv' || (program === 'cp' && args.some((a) => /^-[a-zA-Z]*f/.test(a)))) {
      return { decision: 'ask', reason: 'Moves or overwrites files.' }
    }
    if (program === 'chmod' && args.some((a) => /^-[a-zA-Z]*R/.test(a))) return { decision: 'ask', reason: 'Changes permissions recursively.' }
    if (program === 'find' && args.some((a) => a === '-delete' || a === '-exec' || a === '-execdir' || a === '-ok')) {
      return { decision: 'ask', reason: 'find deletes or runs commands.' }
    }
    if (program === 'git') {
      const sub = args.find((a) => !a.startsWith('-'))
      if (sub === 'push') return { decision: 'ask', reason: 'Pushes to a remote.' }
      if (sub === 'reset' && args.includes('--hard')) return { decision: 'ask', reason: 'Discards changes (git reset --hard).' }
      if (sub === 'clean') return { decision: 'ask', reason: 'Deletes untracked files (git clean).' }
      if (sub === 'checkout' && args.includes('--')) return { decision: 'ask', reason: 'Discards changes to files.' }
      if (sub === 'branch' && args.some((a) => a === '-D' || a === '--delete' || a === '-d')) return { decision: 'ask', reason: 'Deletes a branch.' }
      if (!GIT_READ_ONLY.has(sub)) allReadOnly = false
      if (!allowedPrograms.has(`git ${sub}`)) allAllowed = false
      continue
    }
    if (/^(npm|pnpm|yarn)$/.test(program) && args[0] === 'publish') return { decision: 'ask', reason: 'Publishes a package.' }
    const hosts = hostsIn(simple)
    if (NETWORK.has(program) || hosts.length) {
      const outside = hosts.filter((h) => !hostAllowed(h, networkAllow))
      if (NETWORK.has(program) && !hosts.length) return { decision: 'ask', reason: `Reaches the network (${program}).` }
      if (outside.length) return { decision: 'ask', reason: `Reaches ${outside[0]}, which is not in the allowed list.` }
    }
    if (!allowedPrograms.has(program)) allAllowed = false
    if (INTERPRETERS.has(program)) {
      if (!(args.length === 1 && /^(--version|-v|-V|--help)$/.test(args[0]))) allReadOnly = false
    } else if (!READ_ONLY.has(program) && !allowedPrograms.has(program)) allReadOnly = false

    // paths outside the folder, for 'folder' mode
    if (mode === 'folder') {
      if (!folder) return { decision: 'ask', reason: 'No folder is chosen for "Allow in this folder".' }
      const root = path.resolve(expandHome(folder))
      if (!cwd || !inside(path.resolve(cwd), root)) return { decision: 'ask', reason: 'The terminal is outside the allowed folder.' }
      if (program === 'cd') {
        const target = args[0] ? path.resolve(cwd, expandHome(args[0])) : os.homedir()
        if (!inside(target, root)) return { decision: 'ask', reason: 'Leaves the allowed folder.' }
      }
      for (const a of args) {
        if (a.startsWith('-')) continue
        if (a.startsWith('/') || a.startsWith('~') || a.includes('..')) {
          const target = path.resolve(cwd, expandHome(a))
          if (!inside(target, root)) return { decision: 'ask', reason: `Touches ${a}, outside the allowed folder.` }
        }
      }
    }
  }

  if (mode === 'folder' || allAllowed) return { decision: 'run' }
  if (mode === 'safe' && allReadOnly) return { decision: 'run' }
  return { decision: 'ask', reason: mode === 'safe' ? 'Not a read-only command.' : 'Every command asks first.' }
}

// The names "Always allow" remembers for a command: each program, and `git <sub>` for git.
function programsOf(command) {
  return splitCommands(String(command)).map((simple) => {
    const w = words(simple)
    if (!w.length) return null
    const program = path.basename(w[0])
    if (program === 'git') return `git ${w.slice(1).find((a) => !a.startsWith('-')) || ''}`.trim()
    return program
  }).filter(Boolean)
}

module.exports = { classify, splitCommands, programsOf, words }
