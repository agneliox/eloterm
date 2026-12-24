// Secrets (API keys, tokens) live in the system keychain, never in settings files, history, logs or
// sync (RFC 0010). On Linux this is the Secret Service through libsecret's `secret-tool`.
// Tests use ORBIT_KEYCHAIN=memory.
const { execFile } = require('node:child_process')

const SERVICE = 'orbit-terminal'
const memory = new Map()

function run(args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('secret-tool', args, { timeout: 10000 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
    if (input !== undefined) {
      child.stdin.write(input)
      child.stdin.end()
    }
  })
}

const inMemory = () => process.env.ORBIT_KEYCHAIN === 'memory'

async function getSecret(name) {
  if (inMemory()) return memory.get(name) ?? null
  try {
    const value = await run(['lookup', 'service', SERVICE, 'key', name])
    return value === '' ? null : value
  } catch {
    return null
  }
}

async function setSecret(name, value) {
  if (inMemory()) {
    memory.set(name, value)
    return
  }
  try {
    await run(['store', `--label=Orbit Terminal: ${name}`, 'service', SERVICE, 'key', name], value)
  } catch (error) {
    throw new Error(`Could not save to the system keychain (${error.code === 'ENOENT' ? 'secret-tool is not installed' : error.message}).`)
  }
}

async function deleteSecret(name) {
  if (inMemory()) {
    memory.delete(name)
    return
  }
  try {
    await run(['clear', 'service', SERVICE, 'key', name])
  } catch {
    // nothing stored
  }
}

async function hasSecret(name) {
  return (await getSecret(name)) !== null
}

module.exports = { getSecret, setSecret, deleteSecret, hasSecret }
