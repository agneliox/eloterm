// One terminal session in the host: a shell on a pseudo-terminal (RFC 0002), its scrollback for
// reattaching from the window or another device (RFC 0009), and the command records that shell
// integration produces (RFC 0006).
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const pty = require('node-pty')
const { OscScanner, stripAnsi } = require('../lib/osc.cjs')
const { currentBranch } = require('../lib/git-head.cjs')

const SCROLLBACK_LIMIT = 2 * 1024 * 1024
const OUTPUT_TAIL_LIMIT = 16 * 1024
const integrationDir = path.join(__dirname, '..', 'shell-integration')

function defaultShell() {
  return process.env.SHELL || os.userInfo().shell || '/bin/bash'
}

// Builds the command line and environment that load shell integration for the shell, when it is on.
function shellLaunch(shell, { integration, privateSession }) {
  const name = path.basename(shell)
  const env = {
    ...process.env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    TERM_PROGRAM: 'OrbitTerminal',
  }
  delete env.ELECTRON_RUN_AS_NODE
  if (privateSession) {
    // A private tab records nothing: not in Orbit's history, not in the shell's own history file.
    env.HISTFILE = '/dev/null'
    env.ORBIT_PRIVATE = '1'
  }
  let args = []
  let integrated = false
  if (integration && name === 'bash') {
    args = ['--rcfile', path.join(integrationDir, 'orbit.bash'), '-i']
    integrated = true
  } else if (integration && name === 'zsh') {
    env.ORBIT_USER_ZDOTDIR = process.env.ZDOTDIR || os.homedir()
    env.ZDOTDIR = path.join(integrationDir, 'zsh')
    args = ['-i']
    integrated = true
  } else if (integration && name === 'fish') {
    const script = path.join(integrationDir, 'orbit.fish').replace(/'/g, "\\'")
    args = ['--init-command', `source '${script}'`]
    integrated = true
  }
  // Fish keeps its own history file whatever HISTFILE says: private mode keeps nothing (RFC 0010).
  if (privateSession && name === 'fish') args.unshift('--private')
  return { args, env, integrated }
}

class Session extends EventEmitter {
  constructor(options) {
    super()
    this.id = options.id || crypto.randomUUID()
    this.name = options.name || 'shell'
    this.shell = options.shell || defaultShell()
    // a saved folder may be gone, or belong to another machine (RFC 0003): start in the home folder instead
    this.cwd = isDirectory(options.cwd) ? options.cwd : os.homedir()
    this.cols = options.cols || 80
    this.rows = options.rows || 24
    this.privateSession = Boolean(options.private)
    this.createdAt = Date.now()
    this.exited = false
    this.exitCode = null
    this.controller = null
    this.scrollback = []
    this.scrollbackSize = 0
    this.scanner = new OscScanner()
    this.current = null
    this.pendingCommand = undefined
    this.lastCommand = null
    this.oscHost = os.hostname()
    this.agent = Boolean(options.agent)

    const launch = shellLaunch(this.shell, { integration: options.integration !== false, privateSession: this.privateSession })
    this.integrated = launch.integrated
    this.pty = pty.spawn(this.shell, launch.args, {
      name: 'xterm-256color',
      cols: this.cols,
      rows: this.rows,
      cwd: this.cwd,
      env: launch.env,
    })
    this.pid = this.pty.pid
    this.pty.onData((data) => this.handleData(data))
    this.pty.onExit(({ exitCode }) => {
      this.exited = true
      this.exitCode = exitCode
      this.emit('exit', exitCode)
    })
  }

  handleData(data) {
    this.scrollback.push(data)
    this.scrollbackSize += data.length
    while (this.scrollbackSize > SCROLLBACK_LIMIT && this.scrollback.length > 1) {
      this.scrollbackSize -= this.scrollback.shift().length
    }
    if (this.current && this.current.capturing) {
      this.current.output += data
      if (this.current.output.length > OUTPUT_TAIL_LIMIT * 2) this.current.output = this.current.output.slice(-OUTPUT_TAIL_LIMIT * 2)
    }
    for (const event of this.scanner.push(data)) {
      this.handleMark(event)
      if (event.type === 'output-start' && this.current) {
        // The output often arrives in the same chunk as the mark: keep what follows the mark.
        const mark = data.lastIndexOf('\x1b]133;C')
        if (mark !== -1) this.current.output = data.slice(mark + '\x1b]133;C'.length + 1)
      }
    }
    this.emit('data', data)
  }

  handleMark(event) {
    switch (event.type) {
      case 'command-line':
        this.pendingCommand = event.command
        break
      case 'command-unrecorded':
        this.pendingCommand = null
        break
      case 'output-start':
        this.current = {
          command: this.pendingCommand,
          recorded: typeof this.pendingCommand === 'string' && this.pendingCommand.trim() !== '',
          startedAt: Date.now(),
          cwd: this.cwd,
          output: '',
          capturing: true,
        }
        this.pendingCommand = undefined
        this.emit('command-start', { command: this.current.recorded ? this.current.command : null, cwd: this.cwd })
        break
      case 'command-end': {
        if (!this.current) break
        const finished = this.current
        this.current = null
        // The next prompt often arrives in the same chunk as the end mark: keep only what came before it. Zsh and Fish
        // also print an end-of-line mark (%, # or ⏎, spaces, then a carriage return) just before it (RFC 0006).
        const end = finished.output.lastIndexOf('\x1b]133;D')
        const raw = end === -1 ? finished.output : finished.output.slice(0, end)
        const outputTail = stripAnsi(raw).replace(/[%#⏎] {2,}\r[^\n]*$/, '').slice(-OUTPUT_TAIL_LIMIT)
        const entry = {
          id: crypto.randomUUID(),
          command: finished.recorded ? finished.command : null,
          recorded: finished.recorded && !this.privateSession,
          cwd: finished.cwd,
          startedAt: finished.startedAt,
          durationMs: Date.now() - finished.startedAt,
          exitCode: event.exitCode,
          sessionId: this.id,
          tabTitle: this.name,
          device: os.hostname(),
          host: this.oscHost,
          branch: currentBranch(finished.cwd),
          outputTail,
        }
        this.lastCommand = entry
        this.emit('command', entry)
        break
      }
      case 'cwd':
        this.oscHost = event.host || this.oscHost
        if (event.cwd && event.cwd !== this.cwd) {
          this.cwd = event.cwd
          this.emit('cwd', this.cwd)
        }
        break
      default:
        break
    }
  }

  write(data) {
    if (!this.exited) this.pty.write(data)
  }

  resize(cols, rows) {
    if (this.exited) return
    const c = Math.max(2, Math.min(1000, Math.floor(cols)))
    const r = Math.max(1, Math.min(500, Math.floor(rows)))
    if (c === this.cols && r === this.rows) return
    this.cols = c
    this.rows = r
    this.pty.resize(c, r)
  }

  snapshot() {
    return this.scrollback.join('')
  }

  kill() {
    if (!this.exited) {
      try {
        this.pty.kill()
      } catch {
        // already gone
      }
    }
  }

  describe() {
    return {
      id: this.id,
      name: this.name,
      shell: path.basename(this.shell),
      cwd: this.cwd,
      pid: this.pid,
      cols: this.cols,
      rows: this.rows,
      private: this.privateSession,
      integrated: this.integrated,
      createdAt: this.createdAt,
      exited: this.exited,
      exitCode: this.exitCode,
      controller: this.controller,
      running: Boolean(this.current),
      agent: this.agent,
    }
  }
}

function isDirectory(folder) {
  try {
    return typeof folder === 'string' && folder !== '' && fs.statSync(folder).isDirectory()
  } catch {
    return false
  }
}

module.exports = { Session, defaultShell }
