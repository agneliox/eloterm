// Connects the window (Electron main process) to the Eloterm host, starting the host if it is not
// running (RFC 0002, RFC 0009 part B).
const net = require('node:net')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { EventEmitter } = require('node:events')
const paths = require('./paths.cjs')
const ndjson = require('./ndjson.cjs')

const hostScript = path.join(__dirname, '..', 'host', 'host.cjs')

function connectOnce(socketPath) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath)
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
  })
}

function startHost() {
  // The Electron binary runs as plain Node with ELECTRON_RUN_AS_NODE, so node-pty's build matches.
  const child = spawn(process.execPath, [hostScript], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.unref()
}

class HostClient extends EventEmitter {
  constructor() {
    super()
    this.socket = null
    this.nextRid = 1
    this.pending = new Map()
  }

  async connect({ spawnIfMissing = true, attempts = 50 } = {}) {
    const socketPath = paths.socketPath()
    let started = false
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        this.socket = await connectOnce(socketPath)
        break
      } catch {
        if (!spawnIfMissing) throw new Error('The Eloterm host is not running.')
        if (!started) {
          startHost()
          started = true
        }
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    if (!this.socket) throw new Error('Could not start the Eloterm host.')
    ndjson.attachReader(this.socket, (message) => this.receive(message))
    this.socket.on('close', () => {
      for (const { reject } of this.pending.values()) reject(new Error('The Eloterm host closed the connection.'))
      this.pending.clear()
      this.emit('disconnect')
    })
    this.socket.on('error', () => {})
    return this.request({ t: 'hello' })
  }

  receive(message) {
    if (message.t === 'reply') {
      const waiter = this.pending.get(message.rid)
      if (!waiter) return
      this.pending.delete(message.rid)
      if (message.ok) waiter.resolve(message.result)
      else waiter.reject(new Error(message.error))
      return
    }
    this.emit('event', message)
  }

  request(message) {
    return new Promise((resolve, reject) => {
      const rid = this.nextRid++
      this.pending.set(rid, { resolve, reject })
      if (!ndjson.write(this.socket, { ...message, rid })) {
        this.pending.delete(rid)
        reject(new Error('Not connected to the Eloterm host.'))
      }
    })
  }

  close() {
    if (this.socket) this.socket.end()
  }
}

module.exports = { HostClient, startHost }
