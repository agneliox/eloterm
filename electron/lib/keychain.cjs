// Secrets (API keys, tokens) live in the system keychain, never in settings files, history, logs or
// sync (RFC 0010). On Linux this is the Secret Service through libsecret's `secret-tool`; on macOS the login keychain
// through `security`; on Windows a file in the data folder whose values are encrypted with DPAPI for the person's
// Windows account. Secrets always travel through a program's input, never its command line, where other programs
// could read them. Plain command-line tools work in the Eloterm host too, which runs without Electron's APIs.
// Tests use ELOTERM_KEYCHAIN=memory.
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const SERVICE = 'eloterm'
const OLD_SERVICE = 'orbit-terminal' // before the rename (RFC 0001); read once, then copied to SERVICE
const memory = new Map()

function execRun(program, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(program, args, { timeout: 15000, windowsHide: true }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

// `security -i` reads commands from its input; values are quoted for its parser.
const securityQuote = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

// One backend per system. `run(program, args, input)` is replaceable for tests.
function backend(platform = process.platform, run = execRun, dataDir = () => require('./paths.cjs').ensure(require('./paths.cjs').dataDir()), service = SERVICE) {
  if (platform === 'darwin') {
    return {
      async get(name) {
        try {
          return (await run('security', ['find-generic-password', '-s', service, '-a', name, '-w'])).replace(/\n$/, '')
        } catch {
          return null
        }
      },
      set: (name, value) => run('security', ['-i'], `add-generic-password -U -s ${service} -a ${securityQuote(name)} -l ${securityQuote(`Eloterm: ${name}`)} -w ${securityQuote(value)}\n`),
      remove: (name) => run('security', ['delete-generic-password', '-s', service, '-a', name]).catch(() => {}),
    }
  }
  if (platform === 'win32') {
    const file = () => path.join(dataDir(), 'secrets.dpapi.json')
    const read = () => {
      try {
        return JSON.parse(fs.readFileSync(file(), 'utf8'))
      } catch {
        return {}
      }
    }
    const write = (all) => fs.writeFileSync(file(), JSON.stringify(all), { mode: 0o600 })
    // PowerShell reads the value from its input and answers in base64, so neither appears on a command line
    const dpapi = (direction, input) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Add-Type -AssemblyName System.Security; $in = [Console]::In.ReadToEnd().Trim(); $bytes = [Convert]::FromBase64String($in); ` +
      `$out = [Security.Cryptography.ProtectedData]::${direction}($bytes, $null, 'CurrentUser'); [Convert]::ToBase64String($out)`], input).then((out) => out.trim())
    return {
      async get(name) {
        const sealed = read()[name]
        if (!sealed) return null
        try {
          return Buffer.from(await dpapi('Unprotect', sealed), 'base64').toString('utf8')
        } catch {
          return null
        }
      },
      async set(name, value) {
        const sealed = await dpapi('Protect', Buffer.from(String(value), 'utf8').toString('base64'))
        write({ ...read(), [name]: sealed })
      },
      async remove(name) {
        const all = read()
        delete all[name]
        write(all)
      },
    }
  }
  return {
    async get(name) {
      try {
        const value = await run('secret-tool', ['lookup', 'service', service, 'key', name])
        return value === '' ? null : value
      } catch {
        return null
      }
    },
    set: (name, value) => run('secret-tool', ['store', `--label=Eloterm: ${name}`, 'service', service, 'key', name], value),
    remove: (name) => run('secret-tool', ['clear', 'service', service, 'key', name]).catch(() => {}),
  }
}

const inMemory = () => process.env.ELOTERM_KEYCHAIN === 'memory'
let system = null
let old = null
const keychain = () => (system ??= backend())
const oldKeychain = () => (old ??= backend(process.platform, execRun, undefined, OLD_SERVICE))

async function getSecret(name) {
  if (inMemory()) return memory.get(name) ?? null
  const value = await keychain().get(name)
  if (value !== null || process.platform === 'win32') return value
  const before = await oldKeychain().get(name)
  if (before !== null) await keychain().set(name, before).catch(() => {})
  return before
}

async function setSecret(name, value) {
  if (inMemory()) {
    memory.set(name, value)
    return
  }
  try {
    await keychain().set(name, value)
  } catch (error) {
    // the .deb depends on libsecret-tools; an AppImage cannot, so say what to install (RFC 0002)
    const linuxHint = 'secret-tool is not installed; install libsecret-tools (Debian, Ubuntu) or libsecret (Fedora, Arch)'
    const missing = error.code === 'ENOENT' ? ({ darwin: 'security is not installed', win32: 'PowerShell is not installed' }[process.platform] || linuxHint) : error.message
    throw new Error(`Could not save to the system keychain (${missing}).`)
  }
}

async function deleteSecret(name) {
  if (inMemory()) {
    memory.delete(name)
    return
  }
  await keychain().remove(name)
}

async function hasSecret(name) {
  return (await getSecret(name)) !== null
}

module.exports = { getSecret, setSecret, deleteSecret, hasSecret, backend, SERVICE, OLD_SERVICE }
