// Records a terminal to a file (RFC 0015): what it showed and when, never the keys pressed. Started by the person, one
// session at a time, in the host, so it goes on while the window is closed. The file is asciicast v2 (JSON lines), which
// other players read too; "x" lines hold the exit codes and are left out of exports.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const paths = require('../lib/paths.cjs')
const { maskSecrets } = require('../lib/secrets.cjs')

const LIMIT = Number(process.env.ELOTERM_RECORDING_LIMIT) || 50 * 1024 * 1024

class Recorder {
  constructor(session, { onStop = () => {}, dir = paths.ensure(paths.recordingsDir()) } = {}) {
    if (session.privateSession) throw new Error('A private terminal is never recorded.')
    this.session = session
    this.onStop = onStop
    this.id = crypto.randomUUID()
    this.startedAt = Date.now()
    this.size = 0
    this.fd = fs.openSync(path.join(dir, `${this.id}.cast`), 'wx', 0o600)
    this.write({ version: 2, width: session.cols, height: session.rows, timestamp: Math.floor(this.startedAt / 1000), title: session.name })
    // the prompt already on screen, so the first command does not start in an empty corner
    const shown = session.current ? '' : session.snapshot()
    const prompt = shown.lastIndexOf('\x1b]133;A')
    if (prompt !== -1 && shown.length - prompt < 8192) this.event('o', shown.slice(prompt))
    this.listeners = {
      data: (data) => this.event('o', data),
      resize: (cols, rows) => this.event('r', `${cols}x${rows}`),
      'command-start': ({ command }) => this.event('m', command === null ? '' : maskSecrets(command).text),
      command: (entry) => this.event('x', String(entry.exitCode ?? '')),
      exit: () => this.stop('ended'),
    }
    for (const [name, listener] of Object.entries(this.listeners)) session.on(name, listener)
  }

  event(kind, data) {
    if (this.fd === null) return
    this.write([(Date.now() - this.startedAt) / 1000, kind, data])
    if (this.size > LIMIT) this.stop('full')
  }

  write(value) {
    const line = `${JSON.stringify(value)}\n`
    try {
      fs.writeSync(this.fd, line)
      this.size += Buffer.byteLength(line)
    } catch {
      this.stop('disk') // a full disk ends the recording, never the terminal
    }
  }

  stop(reason = 'person') {
    if (this.fd === null) return
    const fd = this.fd
    this.fd = null
    for (const [name, listener] of Object.entries(this.listeners ?? {})) this.session.off(name, listener)
    try {
      fs.closeSync(fd)
    } catch {
      // the disk said no; what was written stays
    }
    this.onStop(reason)
  }
}

module.exports = { Recorder }
