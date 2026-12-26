// Eloterm: Attach to session (RFC 0012, RFC 0009 part B): a session running in an Eloterm host opens as a VS Code
// terminal tab, drawn through an extension terminal (window.createTerminal({ pty })). Sessions on this computer come
// from its host's socket; sessions on the person's other machines come through the relay, end to end encrypted, after
// that machine allows this one (the desktop app's viewer). Closing the tab only stops viewing; the session keeps running.
const fs = require('node:fs')
const path = require('node:path')
const { HostClient } = require('../../../electron/lib/host-client.cjs')

// The pseudoterminal for one session, over any source that answers host requests and sends host events.
function sessionPty({ vscode, source, sessionId }) {
  const write = new vscode.EventEmitter()
  const close = new vscode.EventEmitter()
  let size = null
  let takeNext = true
  const take = () => source.request({ t: 'take', id: sessionId }).catch(() => {})
  const resize = () => size && source.request({ t: 'resize', id: sessionId, cols: size.columns, rows: size.rows }).catch(() => {})
  const offEvent = source.onEvent((event) => {
    if (event.id !== sessionId) return
    if (event.t === 'data') write.fire(event.data)
    else if (event.t === 'exit') {
      write.fire(`\r\n[The session ended${typeof event.code === 'number' ? ` with exit code ${event.code}` : ''}.]\r\n`)
      close.fire(typeof event.code === 'number' ? event.code : undefined)
    } else if (event.t === 'control') takeNext = true
  })
  return {
    onDidWrite: write.event,
    onDidClose: close.event,
    async open(dimensions) {
      size = dimensions ?? null
      try {
        const { snapshot } = await source.request({ t: 'attach', id: sessionId })
        write.fire(snapshot)
        await take()
        await resize()
        takeNext = false
      } catch (error) {
        write.fire(`\r\n[Could not open the session: ${error.message}]\r\n`)
        close.fire(1)
      }
    },
    close() {
      offEvent()
      source.request({ t: 'detach', id: sessionId }).catch(() => {})
    },
    async handleInput(data) {
      // the session follows the size of whoever typed last (RFC 0013), and a viewer types only after taking control
      if (takeNext) {
        takeNext = false
        await take()
        await resize()
      }
      source.request({ t: 'input', id: sessionId, data }).catch((error) => write.fire(`\r\n[${error.message}]\r\n`))
    },
    setDimensions(dimensions) {
      size = dimensions
      resize()
    },
  }
}

// This computer's Eloterm host, if it is running. The extension never starts one: the host's terminal library is built
// for the Eloterm app, not for VS Code (start the app, or run eloterm new).
async function localSource() {
  const client = new HostClient()
  await client.connect({ spawnIfMissing: false, attempts: 1 })
  return {
    kind: 'local',
    request: (message) => client.request(message),
    onEvent: (listener) => {
      client.on('event', listener)
      return () => client.off('event', listener)
    },
    close: () => client.close(),
  }
}

// Another machine of the person's, through the relay, as the desktop app opens it (RFC 0009).
async function remoteSource({ server, token, machine, storageDir, name, onState }) {
  const { Viewer } = require('../../../electron/features/remote-machines.cjs')
  const e2e = require('../../../electron/lib/e2e.cjs')
  const identityFile = path.join(storageDir, 'viewer-identity.json')
  const pinsFile = path.join(storageDir, 'viewer-pins.json')
  let identity
  try {
    identity = await e2e.importIdentity(JSON.parse(fs.readFileSync(identityFile, 'utf8')))
  } catch {
    identity = await e2e.newSessionKeys()
    fs.mkdirSync(storageDir, { recursive: true })
    fs.writeFileSync(identityFile, JSON.stringify(await e2e.exportIdentity(identity)), { mode: 0o600 })
  }
  const saved = (() => { try { return JSON.parse(fs.readFileSync(pinsFile, 'utf8')) } catch { return {} } })()
  const pins = {
    get: (id) => saved[id],
    set: (id, key) => {
      saved[id] = key
      fs.writeFileSync(pinsFile, JSON.stringify(saved), { mode: 0o600 })
    },
  }
  const listeners = new Set()
  const viewer = new Viewer({
    server,
    token,
    machine,
    identity,
    pins,
    name,
    onState,
    onEvent: (event) => listeners.forEach((l) => l(event)),
  })
  return {
    kind: 'remote',
    viewer,
    open: () => viewer.open(),
    request: (message) => viewer.request(message),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: () => viewer.close(),
  }
}

module.exports = { sessionPty, localSource, remoteSource }
