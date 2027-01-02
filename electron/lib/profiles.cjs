// Terminal profiles (RFC 0003): a named way to start a terminal, either a shell (a program, its arguments and a folder)
// or an SSH connection run by the person's own `ssh`. Eloterm never holds SSH passwords or keys: `ssh` asks for them in
// the terminal, and a key file is only a path. Profiles sync with the settings (RFC 0009); nothing in them is secret.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const HOST = /^[A-Za-z0-9_.:%[\]-]{1,253}$/
const USER = /^[A-Za-z0-9_.@-]{1,64}$/

// Checks a profile from the window or from synced settings before anything is started with it.
function validate(profile) {
  if (!profile || typeof profile !== 'object') throw new Error('Not a profile.')
  const name = String(profile.name || '').trim().slice(0, 80)
  if (!name) throw new Error('A profile needs a name.')
  const id = String(profile.id || '')
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new Error('A profile needs an id.')
  const production = profile.production === true ? { production: true } : {} // the production guard (RFC 0003)
  if (profile.kind === 'ssh') {
    const host = String(profile.host || '').trim()
    // a value starting with "-" would be read by ssh as an option
    if (!HOST.test(host) || host.startsWith('-')) throw new Error('That host name is not valid.')
    const user = profile.user ? String(profile.user).trim() : ''
    if (user && (!USER.test(user) || user.startsWith('-'))) throw new Error('That user name is not valid.')
    const port = profile.port ? Number(profile.port) : null
    if (port !== null && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('The port must be a number from 1 to 65535.')
    const identityFile = profile.identityFile ? String(profile.identityFile).trim() : ''
    if (identityFile && identityFile.startsWith('-')) throw new Error('That key file is not valid.')
    return { id, name, kind: 'ssh', host, user: user || null, port, identityFile: identityFile || null, ...production }
  }
  const shell = profile.shell ? String(profile.shell).trim() : ''
  if (shell && !path.isAbsolute(shell) && !/^[A-Za-z0-9_.+-]+$/.test(shell)) throw new Error('The shell must be a program name or a full path.')
  const args = Array.isArray(profile.args) ? profile.args.slice(0, 32).map(String) : []
  const cwd = profile.cwd ? String(profile.cwd).trim() : ''
  return { id, name, kind: 'shell', shell: shell || null, args, cwd: cwd || null, ...production }
}

function expandHome(file) {
  return file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file
}

// The command line for an SSH profile. The destination comes last, after "--", so it can never be read as an option.
function sshCommand(profile) {
  const p = validate(profile)
  if (p.kind !== 'ssh') throw new Error('Not an SSH profile.')
  const args = []
  if (p.port) args.push('-p', String(p.port))
  if (p.identityFile) args.push('-i', expandHome(p.identityFile))
  args.push('--', p.user ? `${p.user}@${p.host}` : p.host)
  return { file: 'ssh', args, destination: p.user ? `${p.user}@${p.host}` : p.host }
}

// Hosts named in an OpenSSH config file, for "Import from ~/.ssh/config". Patterns (*, ?, !) are skipped; settings
// after a Host line belong to it until the next Host or Match line.
function parseSshConfig(text) {
  const hosts = []
  let current = []
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const match = /^(\S+)\s*=?\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const value = match[2].trim().replace(/^"(.*)"$/, '$1')
    if (key === 'host') {
      current = value.split(/\s+/).filter((h) => h && !/[*?!]/.test(h)).map((alias) => ({ alias, host: alias, user: null, port: null, identityFile: null }))
      hosts.push(...current)
    } else if (key === 'match') {
      current = []
    } else {
      for (const h of current) {
        if (key === 'hostname') h.host = value
        else if (key === 'user') h.user = value
        else if (key === 'port') h.port = Number(value) || null
        else if (key === 'identityfile' && !h.identityFile) h.identityFile = value
      }
    }
  }
  return hosts
}

function readSshHosts(file = path.join(os.homedir(), '.ssh', 'config')) {
  try {
    return parseSshConfig(fs.readFileSync(file, 'utf8'))
  } catch {
    return []
  }
}

module.exports = { validate, sshCommand, parseSshConfig, readSshHosts }
